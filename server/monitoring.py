"""受限出站采集与指标契约。解析后的 IP 固定用于连接，避免 DNS 重绑定。"""
import http.client
import ipaddress
import json
import math
import os
import socket
import ssl
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit, urlunsplit


def canonical_bookmark(data):
    p=urlsplit(data['url'])
    host=p.hostname.lower()
    if ':' in host:host='['+host+']'
    port=p.port
    if port and not (p.scheme=='https' and port==443 or p.scheme=='http' and port==80):host+=':'+str(port)
    # 路径、查询和片段仍区分内容；只消除主机大小写、默认端口和空根路径差异。
    return data.get('folder','').strip()+'\n'+urlunsplit((p.scheme.lower(),host,p.path or '/',p.query,p.fragment))


SERVER_REFRESH_SECONDS = 60 * 60
SERVER_STALE_SECONDS = SERVER_REFRESH_SECONDS + 5 * 60


def validate_metrics(data):
    required={'cpu','memoryUsed','memoryTotal','diskUsed','diskTotal','uptime','sampledAt'}
    allowed=required|{'rxBytes','txBytes','networkScope','schemaVersion','hostSpecs'}
    if not isinstance(data,dict) or not required.issubset(data) or set(data)-allowed:raise ValueError('指标字段不合法')
    if 'schemaVersion' in data and (type(data['schemaVersion']) is not int or data['schemaVersion']!=1):raise ValueError('指标版本不支持')
    if 'networkScope' in data and (not isinstance(data['networkScope'],str) or len(data['networkScope'])>512):raise ValueError('网卡范围不合法')
    if 'hostSpecs' in data:
        specs = data['hostSpecs']
        text_fields = {'cpuModel', 'os', 'architecture', 'kernel'}
        if not isinstance(specs, dict) or set(specs) - (text_fields | {'logicalCpus'}):
            raise ValueError('主机配置字段不合法')
        for name in text_fields & specs.keys():
            value = specs[name]
            if not isinstance(value, str) or not value.strip() or len(value) > 256:
                raise ValueError('主机配置文本不合法')
        if 'logicalCpus' in specs and (type(specs['logicalCpus']) is not int or not 1 <= specs['logicalCpus'] <= 65536):
            raise ValueError('逻辑核数不合法')
    for name,value in data.items():
        if name in ('networkScope', 'hostSpecs'):continue
        if type(value) not in (int,float) or not math.isfinite(value) or value<0:raise ValueError('指标值不合法')
    if data['cpu']>100 or data['sampledAt']>time.time()+300:raise ValueError('指标范围或采样时间不合法')
    for used,total in [('memoryUsed','memoryTotal'),('diskUsed','diskTotal')]:
        if data[used]>data[total]:raise ValueError('已用值超过总量')
    return data


def network_rates(previous, current):
    """仅用同一次开机、同一网卡范围的相邻采样计算字节/秒；缺失或回退时留空。"""
    if not previous or not current:return None
    if previous.get('networkScope')!=current.get('networkScope'):return None
    elapsed=current['sampledAt']-previous['sampledAt']
    uptime_delta=current['uptime']-previous['uptime']
    # 两次采样最多间隔一小时加五分钟；停机、时钟跳变或重启不能被解释为瞬间高速流量。
    if not 0<elapsed<=SERVER_STALE_SECONDS or uptime_delta<=0 or abs(uptime_delta-elapsed)>max(5,elapsed*.1):return None
    rates={}
    for field,direction in [('rxBytes','rx'),('txBytes','tx')]:
        if field not in previous or field not in current or current[field]<previous[field]:return None
        rates[direction]=round((current[field]-previous[field])/elapsed,2)
    return rates


# DNS 系统调用不可被 Python 直接取消，因此限定最多四个解析任务；调用方仍按总 deadline 返回。
# 超时解析不占用采集锁，且不允许无限新增后台线程。
_resolvers=ThreadPoolExecutor(max_workers=4,thread_name_prefix='monitor-dns')
_resolver_slots=threading.BoundedSemaphore(4)


def fetch_target(url, token='', timeout=8):
    deadline=time.monotonic()+timeout
    def remaining():
        left=deadline-time.monotonic()
        if left<=0:raise TimeoutError('采集超过总时限')
        return left
    p=urlsplit(url)
    if p.scheme not in ('http','https') or not p.hostname or p.username or p.password or p.fragment:raise ValueError('检查地址不合法')
    if token and p.scheme!='https':raise ValueError('带令牌的指标接口必须使用 HTTPS')
    port=p.port or (443 if p.scheme=='https' else 80)
    allowed=[ipaddress.ip_network(x.strip()) for x in os.getenv('TAB_MONITOR_ALLOW_CIDRS','').split(',') if x.strip()]
    if not _resolver_slots.acquire(blocking=False):raise TimeoutError('解析任务繁忙')
    future=_resolvers.submit(socket.getaddrinfo,p.hostname,port,0,socket.SOCK_STREAM)
    future.add_done_callback(lambda _: _resolver_slots.release())
    addresses=future.result(timeout=remaining())
    ips=list(dict.fromkeys(x[4][0] for x in addresses))
    if not ips:raise ValueError('域名无地址')
    for ip in ips:
        addr=ipaddress.ip_address(ip)
        if not addr.is_global and not any(addr in net for net in allowed):raise ValueError('目标地址不在允许范围')
    host=p.hostname;ip=ips[0];active_socket=[None]
    class PinnedConnection(http.client.HTTPConnection):
        def connect(self):
            raw=socket.create_connection((ip,port),timeout=remaining())
            active_socket[0]=raw
            try:
                if p.scheme=='https':
                    raw=ssl.create_default_context().wrap_socket(raw,server_hostname=host)
                    active_socket[0]=raw
                raw.settimeout(remaining());self.sock=raw
            except Exception:raw.close();raise
    connection=PinnedConnection(host,port,timeout=remaining())
    host_header=('['+host+']' if ':' in host else host)
    if port!=(443 if p.scheme=='https' else 80):host_header+=':'+str(port)
    headers={'Host':host_header,'Accept':'application/json','User-Agent':'TabOut-Monitor/2'}
    if token:headers['Authorization']='Bearer '+token
    def abort():
        # 持续滴流不会触发 socket 空闲超时；到总时限主动 shutdown 中断头部、正文或 TLS 读取。
        # 保存实际 socket 引用，因为 HTTP/1.0 响应可能已从 connection 移交给 response。
        sock=active_socket[0]
        if sock:
            try:sock.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            sock.close()
    timer=threading.Timer(remaining(),abort);timer.daemon=True;timer.start()
    start=time.monotonic()
    try:
        connection.request('GET',urlunsplit(('','',p.path or '/',p.query,'')),headers=headers)
        response=connection.getresponse()
        body=response.read(65537)
        remaining()
        if len(body)>65536:raise ValueError('监控响应过大')
        return response.status,body,round((time.monotonic()-start)*1000)
    except Exception as error:
        if time.monotonic()>=deadline:raise TimeoutError('采集超过总时限') from error
        raise
    finally:
        timer.cancel();connection.close()
        if active_socket[0]:active_socket[0].close()
