from test_api import client, headers, reset_test_state
import pytest, json, uuid

def test_duplicate_import_is_atomic_across_different_ids():
    h=headers()
    for url in ['https://EXAMPLE.com:443','https://example.com/']:
        result=client.post('/api/import',headers=h,json={'schemaVersion':1,'records':{'subscriptions':[],'servers':[],'bookmarks':[{'id':str(uuid.uuid4()),'data':{'name':'Example','url':url,'folder':'work'}}]}})
        assert result.status_code==200
    assert len(client.get('/api/records/bookmarks',headers=h).json()['items'])==1

def test_device_revocation():
    a=headers();b=headers()
    items=client.get('/api/sessions',headers=a).json()['items']
    assert len(items)==2
    other=next(r for r in items if not r['current'])
    client.delete('/api/sessions/'+other['id'],headers=a)
    assert client.get('/api/me',headers=b).status_code==401
    assert client.get('/api/me',headers=a).status_code==200

def test_monitor_failure_preserves_sample_and_target_change_clears_it(monkeypatch):
    import app as m, time
    h=headers()
    data={'name':'json','monitorMode':'json','checkUrl':'https://example.com/metrics'}
    rec=client.post('/api/records/servers',headers=h,json={'data':data}).json()
    metrics={'cpu':1,'memoryUsed':1,'memoryTotal':2,'diskUsed':1,'diskTotal':2,'uptime':1,'sampledAt':time.time()}
    monkeypatch.setattr(m,'fetch_target',lambda *a:(200,json.dumps(metrics).encode(),42))
    assert client.post('/api/checks/'+rec['id']+'/refresh',headers=h).json()['ok']
    with m.database() as c:
        result=json.loads(c.execute('SELECT result FROM checks WHERE id=?',(rec['id'],)).fetchone()['result']);result['checked']=0
        c.execute('UPDATE checks SET result=? WHERE id=?',(json.dumps(result),rec['id']))
    monkeypatch.setattr(m,'fetch_target',lambda *a:(_ for _ in ()).throw(ValueError()))
    result=client.post('/api/checks/'+rec['id']+'/refresh',headers=h).json()
    assert not result['ok'] and result['metrics']==metrics
    data['checkUrl']='https://example.org/metrics'
    assert client.put('/api/records/servers/'+rec['id'],headers=h,json={'version':1,'data':data}).status_code==200
    assert client.get('/api/records/servers',headers=h).json()['items'][0]['check'] is None

def test_background_collection_without_page(monkeypatch):
    import app as m
    h = headers()
    calls = []
    monkeypatch.setattr(m, 'run_check', lambda rid, *, minimum_interval: calls.append((rid, minimum_interval)))

    # 只有主动上报的探针或手工记录的订阅时，后台不应向外请求任何数据。
    client.post('/api/records/servers', headers=h, json={'data': {'name':'agent'}}).raise_for_status()
    client.post('/api/records/subscriptions', headers=h, json={'data': {'name':'monthly'}}).raise_for_status()
    m.collect_once()
    assert calls == []

    expected = []
    for mode in ('http', 'json'):
        data = {'name':mode, 'monitorMode':mode, 'checkUrl':'https://example.org/' + mode}
        rid = client.post('/api/records/servers', headers=h, json={'data':data}).json()['id']
        expected.append((rid, 3600))
    m.collect_once()
    assert sorted(calls) == sorted(expected)

def test_malformed_url_and_import_return_validation_error():
    h=headers()
    for url in ['https://[broken','https://example.org:bad/']:
        response=client.post('/api/records/bookmarks',headers=h,json={'data':{'name':'bad','url':url}})
        assert response.status_code==422
    response=client.post('/api/import',headers=h,json={'schemaVersion':1,'records':{'subscriptions':[],'servers':[],'bookmarks':[{'id':123,'data':{}}]}})
    assert response.status_code==422

@pytest.mark.parametrize('due',['20261201','2026-W49-2','2026-02-29','2026-04-31'])
def test_subscription_rejects_noncanonical_or_impossible_dates(due):
    h=headers()
    result=client.post('/api/records/subscriptions',headers=h,json={'data':{'name':'calendar','due':due}})
    assert result.status_code==422


def test_subscription_accepts_leap_day_and_month_end():
    h=headers()
    for due in ['2028-02-29','2026-04-30','2026-12-31']:
        assert client.post('/api/records/subscriptions',headers=h,json={'data':{'name':'calendar','due':due}}).status_code==200

def test_slow_target_does_not_block_another_check(monkeypatch):
    import app as module, threading
    from concurrent.futures import ThreadPoolExecutor
    from test_api import client,headers
    h=headers();ids=[]
    for host in ['slow.example','fast.example']:
        ids.append(client.post('/api/records/servers',headers=h,json={'data':{'name':host,'monitorMode':'http','checkUrl':'https://'+host}}).json()['id'])
    blocked=threading.Event();release=threading.Event()
    def fetch(url,token):
        if 'slow.' in url:blocked.set();release.wait(3)
        return 200,b'{}',1
    monkeypatch.setattr(module,'fetch_target',fetch)
    with ThreadPoolExecutor(max_workers=2) as pool:
        slow=pool.submit(module.run_check,ids[0]);assert blocked.wait(1)
        fast=pool.submit(module.run_check,ids[1])
        try:assert fast.result(timeout=.5)['ok']
        finally:release.set();slow.result(timeout=2)
