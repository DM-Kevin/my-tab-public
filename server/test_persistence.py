"""在独立子进程中验证旧库升级、重启及 SQLite 在线备份恢复。"""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import uuid
import hashlib


def test_old_database_survives_migration_restart_and_backup(tmp_path):
    db=tmp_path/'old.db';rid=str(uuid.uuid4());token='migration-test-token'
    with sqlite3.connect(db) as c:
        c.executescript('CREATE TABLE sessions(hash TEXT PRIMARY KEY,expires REAL); CREATE TABLE records(id TEXT PRIMARY KEY,kind TEXT,data TEXT,version INTEGER,updated REAL); CREATE TABLE agents(id TEXT PRIMARY KEY,hash TEXT,metrics TEXT,received REAL); PRAGMA user_version=1;')
        c.execute('INSERT INTO sessions VALUES (?,?)',(hashlib.sha256(token.encode()).hexdigest(),time.time()+3600))
        c.execute('INSERT INTO records VALUES (?,?,?,?,?)',(rid,'bookmarks',json.dumps({'name':'迁移前收藏','url':'https://example.org'}),7,time.time()))
        c.execute('INSERT INTO agents VALUES (?,?,?,?)',('old-agent','hash',json.dumps({
            'cpu':5,'sampledAt':time.time(),'carrierProbes':{},
        }),time.time()))
    env={**os.environ,'TAB_DATABASE':str(db),'TAB_PASSWORD':'migration-test-password','TAB_MASTER_KEY':'migration-test-key-at-least-32-characters'}
    script="""
import app, json
from fastapi.testclient import TestClient
client=TestClient(app.app)
r=client.get('/api/records/bookmarks',headers={'Authorization':'Bearer migration-test-token'})
assert r.status_code==200
assert r.json()['items'][0]['data']['name']=='迁移前收藏'
assert r.json()['items'][0]['version']==7
with app.database() as c:
    assert c.execute('PRAGMA user_version').fetchone()[0]>=4
    assert c.execute('SELECT label FROM sessions').fetchone()[0]=='旧设备'
    assert 'previous_metrics' in {r['name'] for r in c.execute('PRAGMA table_info(agents)')}
    metrics=json.loads(c.execute('SELECT metrics FROM agents').fetchone()[0])
    assert metrics['cpu']==5 and set(metrics)=={'cpu','sampledAt'}
print('migration-ok')
"""
    for _ in range(2):
        result=subprocess.run([sys.executable,'-c',script],cwd=Path(__file__).parent,env=env,capture_output=True,text=True,timeout=20)
        assert result.returncode==0,result.stderr
        assert result.stdout.strip()=='migration-ok'
    # SQLite backup 包含 WAL 中的已提交记录；恢复库仍可读取同一业务记录和设备会话。
    backup=tmp_path/'restore.db'
    with sqlite3.connect(db) as source,sqlite3.connect(backup) as target:source.backup(target)
    result=subprocess.run([sys.executable,'-c',script],cwd=Path(__file__).parent,env={**env,'TAB_DATABASE':str(backup)},capture_output=True,text=True,timeout=20)
    assert result.returncode==0,result.stderr
