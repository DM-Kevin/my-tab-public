#!/usr/bin/env python3
"""Linux 只读探针：从 /proc 获取指标，经 HTTPS 主动上报；不开放入站端口。"""
import json, os, sys, time, urllib.request, urllib.parse, shutil
from pathlib import Path
import platform


def cpu_ticks(proc_root=Path('/proc')):
    with (proc_root/'stat').open() as f:
        values=list(map(int,f.readline().split()[1:9]))
    return sum(values),values[3]+values[4]


def default_interfaces(proc_root):
    """只选择 IPv4/IPv6 默认路由接口，避免把 Docker 网桥和宿主网卡的同一流量重复相加。"""
    names=set()
    ipv4=proc_root/'net/route'
    if ipv4.exists():
        for line in ipv4.read_text().splitlines()[1:]:
            parts=line.split()
            if len(parts)>=8 and parts[1]=='00000000' and parts[7]=='00000000' and int(parts[3],16)&1:
                names.add(parts[0])
    ipv6=proc_root/'net/ipv6_route'
    if ipv6.exists():
        for line in ipv6.read_text().splitlines():
            parts=line.split()
            if len(parts)>=10 and parts[0]=='0'*32 and parts[1]=='00' and int(parts[8],16)&1:
                names.add(parts[9])
    return names-{'lo'}


def host_specs():
    # 只采集系统和硬件规格。虚拟机中的逻辑核数以操作系统看到的 CPU 数量为准。
    specs = {'architecture': platform.machine(), 'kernel': platform.release()}
    if cores := os.cpu_count():
        specs['logicalCpus'] = cores
    try:
        specs['os'] = platform.freedesktop_os_release().get('PRETTY_NAME', '')
    except OSError:
        specs['os'] = platform.system()
    try:
        for line in Path('/proc/cpuinfo').read_text(errors='replace').splitlines():
            key, _, value = line.partition(':')
            if key.strip() in {'model name', 'Hardware', 'Processor'} and value.strip():
                specs['cpuModel'] = value.strip()
                break
    except OSError:
        pass
    # 型号在部分架构上不可读，省略缺失字段仍能正常上报运行指标。
    return {key: value if isinstance(value, int) else value[:256] for key, value in specs.items() if value}


def sample(previous, interfaces=None, proc_root=Path('/proc')):
    current=cpu_ticks(proc_root);total=current[0]-previous[0];idle=current[1]-previous[1]
    memory={}
    with (proc_root/'meminfo').open() as f:
        for line in f:
            parts=line.split();memory[parts[0].rstrip(':')]=int(parts[1])*1024
    disk=shutil.disk_usage('/')
    counters={}
    with (proc_root/'net/dev').open() as f:
        for line in list(f)[2:]:
            name,fields=line.split(':');values=fields.split()
            counters[name.strip()]=(int(values[0]),int(values[8]))
    if interfaces is not None and (not isinstance(interfaces,list) or not interfaces or any(not isinstance(n,str) or not n for n in interfaces)):
        raise ValueError('interfaces 必须为非空网卡名称数组')
    selected=set(interfaces) if interfaces is not None else default_interfaces(proc_root)
    if selected-set(counters):raise ValueError('选择的网卡不存在')
    with (proc_root/'uptime').open() as f:uptime=float(f.read().split()[0])
    metrics={'schemaVersion':1,'cpu':round(max(0,min(100,(1-idle/total)*100)),1) if total>0 else 0,
             'memoryUsed':memory['MemTotal']-memory.get('MemAvailable',memory.get('MemFree',0)),
             'memoryTotal':memory['MemTotal'],'diskUsed':disk.used,'diskTotal':disk.total,
             'uptime':uptime,'sampledAt':time.time()}
    # 找不到默认路由时，网络指标缺失而非伪造为 0；用户可通过配置显式指定统计接口。
    if selected:
        metrics.update(rxBytes=sum(counters[n][0] for n in selected),txBytes=sum(counters[n][1] for n in selected),networkScope=','.join(sorted(selected)))
    return metrics,current

def main():
    if len(sys.argv)!=2: raise SystemExit('用法：python3 probe.py /path/to/config.json')
    path=sys.argv[1]
    if os.stat(path).st_mode & 0o077: raise SystemExit('配置包含令牌，请先 chmod 600 配置文件')
    with open(path) as f: config=json.load(f)
    interval=max(10,int(config.get('interval',3600)))
    url=config['url'].rstrip('/');p=urllib.parse.urlparse(url)
    if p.scheme!='https' and not (p.scheme=='http' and p.hostname in ('127.0.0.1','localhost')): raise SystemExit('远程后台必须使用 HTTPS')
    # 禁止重定向，防止令牌被转发至另一个主机。
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs): return None
    opener=urllib.request.build_opener(NoRedirect)
    previous=cpu_ticks()
    # 启动后先采一秒的 CPU 基线，随后立即上报，其余采样按配置间隔执行。
    time.sleep(1)
    while True:
        started=time.monotonic()
        try:
            data,previous=sample(previous,interfaces=config.get('interfaces'))
            data['hostSpecs'] = host_specs()
            req=urllib.request.Request(url+'/api/agents/'+config['id']+'/report',data=json.dumps(data).encode(),headers={'Authorization':'Bearer '+config['token'],'Content-Type':'application/json'},method='POST')
            with opener.open(req,timeout=15) as r: r.read(1024)
        except Exception as e:
            # 只记录错误类型，禁止把含令牌的请求对象写入日志。
            print('上报失败：'+type(e).__name__,flush=True)
        time.sleep(max(0,interval-(time.monotonic()-started)))
if __name__=='__main__':main()
