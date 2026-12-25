import os, tempfile
os.environ['TAB_DATABASE'] = tempfile.mktemp()
os.environ['TAB_PASSWORD'] = 'test-password-12345'
os.environ['TAB_MASTER_KEY'] = 'test-master-key-at-least-32-characters'
from fastapi.testclient import TestClient
from app import app
client = TestClient(app)
import pytest
@pytest.fixture(autouse=True)
def reset_test_state():
    import app as module
    module.login_attempts.clear()
    with module.database() as c:
        for table in ('records','agents','secrets','sessions','checks'):c.execute('DELETE FROM '+table)


def headers():
    r = client.post('/api/login', json={'username':'admin','password':os.environ['TAB_PASSWORD']})
    assert r.status_code == 200
    return {'Authorization': 'Bearer '+r.json()['token']}

def test_auth_and_crud_conflict():
    assert client.get('/api/records/subscriptions').status_code == 401
    h=headers()
    r=client.post('/api/records/subscriptions',headers=h,json={'data':{'name':'X','amount':10,'currency':'USD','cycle':'monthly','due':'2026-12-01'}})
    assert r.status_code == 200
    rec=r.json()
    assert client.put('/api/records/subscriptions/'+rec['id'],headers=h,json={'version':0,'data':rec['data']}).status_code == 409
    assert client.put('/api/records/subscriptions/'+rec['id'],headers=h,json={'version':1,'data':rec['data']}).status_code == 200
    assert client.delete('/api/records/subscriptions/'+rec['id']+'?version=1',headers=h).status_code == 409
    assert client.delete('/api/records/subscriptions/'+rec['id']+'?version=2',headers=h).status_code == 200

def test_input_and_logout():
    h=headers()
    assert client.post('/api/records/bookmarks',headers=h,json={'data':{'name':'evil','url':'javascript:alert(1)'}}).status_code == 422
    assert client.post('/api/records/subscriptions',headers=h,json={'data':{'name':'bad','amount':-1}}).status_code == 422
    assert client.post('/api/logout',headers=h).status_code == 200
    assert client.get('/api/me',headers=h).status_code == 401

def test_agent_token_is_scoped():
    h=headers()
    r=client.post('/api/records/servers',headers=h,json={'data':{'name':'test'}}).json()
    key=client.post('/api/agents/'+r['id']+'/token',headers=h).json()['token']
    ah={'Authorization':'Bearer '+key}
    assert client.get('/api/records/subscriptions',headers=ah).status_code == 401
    assert client.post('/api/agents/'+r['id']+'/report',headers=ah,json={'cpu':12,'memoryUsed':1,'memoryTotal':2,'diskUsed':1,'diskTotal':2,'uptime':3,'sampledAt':__import__('time').time()}).status_code == 200
    assert client.post('/api/agents/wrong/report',headers=ah,json={}).status_code == 401
    data=client.get('/api/records/servers',headers=h).json()['items']
    assert 'token' not in str(data)
    assert data[0]['metrics']['cpu'] == 12

def test_api_route_groups():
    # 公开版提供通用的账号、数据同步和服务器监控接口，核对整个应用实际注册的路由。
    groups = {route.path.split('/')[2] for route in app.routes if route.path.startswith('/api/')}
    assert groups == {'health', 'login', 'logout', 'me', 'sessions', 'records', 'import', 'agents', 'checks'}

def test_import_atomic_and_idempotent():
    import uuid
    h=headers();rid=str(uuid.uuid4())
    backup={'schemaVersion':1,'records':{'servers':[],'subscriptions':[],'bookmarks':[{'id':rid,'data':{'name':'valid','url':'https://example.com'}},{'id':str(uuid.uuid4()),'data':{'name':'bad','url':'javascript:bad'}}]}}
    assert client.post('/api/import',headers=h,json=backup).status_code==422
    assert rid not in str(client.get('/api/records/bookmarks',headers=h).json())
    backup['records']['bookmarks'].pop()
    assert client.post('/api/import',headers=h,json=backup).json()['added']==1
    assert client.post('/api/import',headers=h,json=backup).json()['skipped']==1


def test_agent_rejects_missing_and_future_metrics():
    h=headers()
    r=client.post('/api/records/servers',headers=h,json={'data':{'name':'invalid-metrics'}}).json()
    token=client.post('/api/agents/'+r['id']+'/token',headers=h).json()['token']
    ah={'Authorization':'Bearer '+token}
    assert client.post('/api/agents/'+r['id']+'/report',headers=ah,json={}).status_code==422
    data={'cpu':1,'memoryUsed':1,'memoryTotal':2,'diskUsed':1,'diskTotal':2,'uptime':1,'sampledAt':9999999999}
    assert client.post('/api/agents/'+r['id']+'/report',headers=ah,json=data).status_code==422

def test_two_devices_share_data_and_revoke_independently():
    a=headers();b=headers()
    rec=client.post('/api/records/bookmarks',headers=a,json={'data':{'name':'shared','url':'https://example.org'}}).json()
    assert rec['id'] in str(client.get('/api/records/bookmarks',headers=b).json())
    client.post('/api/logout',headers=a)
    assert client.get('/api/me',headers=b).status_code==200

def test_agent_rejects_replayed_samples():
    h=headers()
    r=client.post('/api/records/servers',headers=h,json={'data':{'name':'ordered'}}).json()
    token=client.post('/api/agents/'+r['id']+'/token',headers=h).json()['token']
    ah={'Authorization':'Bearer '+token}
    data={'cpu':1,'memoryUsed':1,'memoryTotal':2,'diskUsed':1,'diskTotal':2,'uptime':1,'sampledAt':__import__('time').time()}
    assert client.post('/api/agents/'+r['id']+'/report',headers=ah,json=data).status_code==200
    data['sampledAt']-=30
    assert client.post('/api/agents/'+r['id']+'/report',headers=ah,json=data).status_code==409

def test_paid_history_preserved_on_legacy_update():
    h=headers()
    path='/api/records/subscriptions'
    for bad in [-1, True, 0.1, 10**14+1]:
        assert client.post(path,headers=h,json={'data':{'name':'X','paidCents':bad}}).status_code==422
    row=client.post(path,headers=h,json={'data':{'name':'X','paidCents':123,'archived':True}}).json()
    path+='/'+row['id']
    legacy={'version':1,'data':{'name':'Y'}}
    updated=client.put(path,headers=h,json=legacy).json()
    assert updated['data']=={'name':'Y','paidCents':123,'archived':True}
    assert client.put(path,headers=h,json=legacy).status_code==409
    assert client.put(path,headers=h,json={'version':2,'data':{'name':'Y','currency':'USD'}}).status_code==422
