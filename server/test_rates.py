"""验证网速按相邻有效采样计算，重启或切换统计范围时不产生虚假峰值。"""
import time
from test_api import client, headers, reset_test_state


def make_metrics(stamp, uptime, rx, tx, scope='eth0'):
    return dict(cpu=1, memoryUsed=1, memoryTotal=2, diskUsed=1, diskTotal=2,
                uptime=uptime, sampledAt=stamp, rxBytes=rx, txBytes=tx,
                networkScope=scope, schemaVersion=1)


def test_agent_rates_and_counter_reset():
    h=headers()
    rid=client.post('/api/records/servers',headers=h,json={'data':{'name':'rate-test'}}).json()['id']
    token=client.post('/api/agents/'+rid+'/token',headers=h).json()['token']
    ah={'Authorization':'Bearer '+token};start=time.time()-300
    def send(metrics):
        assert client.post('/api/agents/'+rid+'/report',headers=ah,json=metrics).status_code==200
        return client.get('/api/records/servers',headers=h).json()['items'][0].get('networkRates')
    assert send(make_metrics(start,1000,100,200)) is None
    assert send(make_metrics(start+10,1010,1100,2200))=={'rx':100,'tx':200}
    assert send(make_metrics(start+20,3,1200,2300)) is None  # 重启，即使累计值碰巧增加也不能跨重启计算。
    assert send(make_metrics(start+30,13,100,200)) is None  # 计数器回退。
    assert send(make_metrics(start+40,23,1100,2200,'ens3')) is None  # 网卡选择变化。
    assert send(make_metrics(start+50,33,2100,4200,'ens3'))=={'rx':100,'tx':200}
    assert send(make_metrics(start+60,2,3100,6200,'ens3')) is None


def test_json_rates_ignore_repeated_and_reject_older_samples(monkeypatch):
    import app as module, json
    h=headers();rid=client.post('/api/records/servers',headers=h,json={'data':{'name':'json-rate','monitorMode':'json','checkUrl':'https://example.com/metrics'}}).json()['id']
    start=time.time()-100;payload=make_metrics(start,500,0,0)
    monkeypatch.setattr(module,'fetch_target',lambda *args:(200,json.dumps(payload).encode(),1))
    def refresh():
        # 清除拉取节流时间，让每个输入采样都经过真实解析与持久化逻辑。
        with module.database() as c:
            row=c.execute('SELECT result FROM checks WHERE id=?',(rid,)).fetchone()
            if row:
                result=json.loads(row['result']);result['checked']=0
                c.execute('UPDATE checks SET result=? WHERE id=?',(json.dumps(result),rid))
        return client.post('/api/checks/'+rid+'/refresh',headers=h).json()
    assert refresh()['ok']
    payload=make_metrics(start+10,510,1000,2000)
    assert refresh()['ok']
    assert client.get('/api/records/servers',headers=h).json()['items'][0]['networkRates']=={'rx':100,'tx':200}
    assert refresh()['ok']  # 同一采样不覆盖前一对有效计数。
    assert client.get('/api/records/servers',headers=h).json()['items'][0]['networkRates']=={'rx':100,'tx':200}
    payload=make_metrics(start+5,505,999999,999999)
    assert not refresh()['ok']
    assert client.get('/api/records/servers',headers=h).json()['items'][0]['metrics']['rxBytes']==1000


def test_hourly_agent_samples_keep_average_network_rates():
    from monitoring import network_rates

    start = time.time() - 4000
    previous = make_metrics(start, 1000, 100, 200)
    current = make_metrics(start + 3600, 4600, 360100, 720200)
    assert network_rates(previous, current) == {'rx': 100, 'tx': 200}
    current['sampledAt'] += 3600
    current['uptime'] += 3600
    assert network_rates(previous, current) is None


def test_scheduled_http_check_reuses_the_hourly_result(monkeypatch):
    import app as module

    h = headers()
    rid = client.post('/api/records/servers', headers=h, json={'data': {
        'name': 'hourly', 'monitorMode': 'http', 'checkUrl': 'https://example.com/health',
    }}).json()['id']
    now = time.time()
    calls = []
    monkeypatch.setattr(module.time, 'time', lambda: now)
    monkeypatch.setattr(module, 'fetch_target', lambda *args: (calls.append(args) or 200, b'', 5))

    module.collect_once()
    now += 3599
    module.collect_once()
    assert len(calls) == 1
    now += 1
    module.collect_once()
    assert len(calls) == 2
    now += 30
    assert client.post('/api/checks/'+rid+'/refresh', headers=h).json()['ok']
    assert len(calls) == 3
