"""个人工作台 API。所有共享数据在服务端校验身份与版本，扩展仅持有设备会话。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import base64, hashlib, hmac, json, math, os, secrets, sqlite3, threading, time, uuid
from datetime import date
from urllib.parse import urlparse
from contextlib import contextmanager, asynccontextmanager
from monitoring import fetch_target, validate_metrics, canonical_bookmark, network_rates, SERVER_REFRESH_SECONDS
from cryptography.fernet import Fernet
from fastapi import FastAPI, Request, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB=os.getenv('TAB_DATABASE','data/dashboard.db')
MASTER=os.environ.get('TAB_MASTER_KEY','')
PASSWORD=os.environ.get('TAB_PASSWORD','')
USERNAME=os.getenv('TAB_USERNAME','admin')
if len(MASTER)<32 or len(PASSWORD)<12:
    raise RuntimeError('请设置至少 32 字符 TAB_MASTER_KEY 和至少 12 字符 TAB_PASSWORD')
os.makedirs(os.path.dirname(os.path.abspath(DB)),exist_ok=True)
CIPHER=Fernet(base64.urlsafe_b64encode(hashlib.sha256(MASTER.encode()).digest()))
# 启动时散列部署密码，认证时恒定时间比较，数据库只保存会话令牌的摘要。
SALT=hashlib.sha256((MASTER+'password').encode()).digest()
PASSWORD_HASH=hashlib.scrypt(PASSWORD.encode(),salt=SALT,n=16384,r=8,p=1)
@asynccontextmanager
async def lifespan(application):
    # 独立采集循环让所有电脑共享一份状态；页面关闭后仍继续刷新。
    async def collect():
        while True:
            try:await asyncio.to_thread(collect_once)
            except Exception:pass  # 单轮失败不终止后续采集，各数据源自行保留错误状态。
            await asyncio.sleep(60)
    task=asyncio.create_task(collect())
    yield
    task.cancel()
    try:await task
    except asyncio.CancelledError:pass

app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan)
app.add_middleware(CORSMiddleware,allow_origin_regex=r'chrome-extension://[a-p]{32}',allow_methods=['GET','POST','PUT','DELETE'],allow_headers=['Authorization','Content-Type'])

@contextmanager
def database():
    c=sqlite3.connect(DB,timeout=10)
    c.row_factory=sqlite3.Row
    try:
        yield c
        c.commit()
    except Exception:
        c.rollback(); raise
    finally: c.close()

with database() as c:
    c.executescript('''PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,expires REAL);
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,kind TEXT,data TEXT,version INTEGER,updated REAL);
    CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY,hash TEXT,metrics TEXT,received REAL);
    CREATE TABLE IF NOT EXISTS secrets(name TEXT PRIMARY KEY,value TEXT);
    ''')
    # 可重复运行的版本迁移；旧会话和业务记录无需删除或导出重建。
    columns={r['name'] for r in c.execute('PRAGMA table_info(sessions)')}
    if 'label' not in columns:c.execute("ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT '旧设备'")
    if 'created' not in columns:c.execute('ALTER TABLE sessions ADD COLUMN created REAL NOT NULL DEFAULT 0')
    c.execute('CREATE TABLE IF NOT EXISTS checks(id TEXT PRIMARY KEY,result TEXT)')
    agent_columns={r['name'] for r in c.execute('PRAGMA table_info(agents)')}
    if 'previous_metrics' not in agent_columns:c.execute('ALTER TABLE agents ADD COLUMN previous_metrics TEXT')
    if c.execute('PRAGMA user_version').fetchone()[0]<4:
        # 保留现有主机指标与流量计数，只清理已经停用的线路数据。
        for column in ('metrics','previous_metrics'):
            c.execute(f"""UPDATE agents SET {column}=json_remove({column},'$.carrierProbes')
                WHERE json_type({column},'$.carrierProbes') IS NOT NULL""")
        c.execute('PRAGMA user_version=4')

@app.middleware('http')
async def size_limit(request,call_next):
    # 在 JSON 解析前限制正文，包括未声明 Content-Length 的分块请求。
    size=0; parts=[]
    async for part in request.stream():
        size+=len(part)
        if size>1_048_576:
            from fastapi.responses import JSONResponse
            return JSONResponse({'detail':'请求过大'},status_code=413)
        parts.append(part)
    request._body=b''.join(parts)
    response=await call_next(request)
    response.headers['Cache-Control']='no-store'
    response.headers['X-Content-Type-Options']='nosniff'
    return response

def digest(token): return hashlib.sha256(token.encode()).hexdigest()
def bearer(request):
    value=request.headers.get('authorization','')
    return value[7:] if value.startswith('Bearer ') else ''
def authenticated(request:Request):
    with database() as c:
        r=c.execute('SELECT expires FROM sessions WHERE hash=?',(digest(bearer(request)),)).fetchone()
    if not r or r['expires']<time.time(): raise HTTPException(401,'请重新登录')
    return True

class Login(BaseModel):
    label:str=Field(default='电脑扩展',max_length=100)
    username:str=Field(max_length=100)
    password:str=Field(max_length=1024)
login_attempts={}; login_lock=threading.Lock()
@app.post('/api/login')
def login(body:Login,request:Request):
    ip=request.client.host
    with login_lock:
        now=time.time()
        for old in list(login_attempts):
            login_attempts[old]=[t for t in login_attempts[old] if now-t<300]
            if not login_attempts[old]: del login_attempts[old]
        hits=login_attempts.setdefault(ip,[])
        if len(hits)>=10: raise HTTPException(429,'尝试过多，五分钟后重试')
        hits.append(now)
    candidate=hashlib.scrypt(body.password.encode(),salt=SALT,n=16384,r=8,p=1)
    if not hmac.compare_digest(candidate,PASSWORD_HASH) or body.username!=USERNAME:
        raise HTTPException(401,'账号或密码错误')
    token=secrets.token_urlsafe(32)
    with database() as c:
        c.execute('DELETE FROM sessions WHERE expires<?',(time.time(),))
        c.execute('INSERT INTO sessions(hash,expires,label,created) VALUES (?,?,?,?)',(digest(token),time.time()+30*86400,body.label,time.time()))
    return {'token':token,'username':USERNAME}
@app.get('/api/health')
def health(): return {'status':'ok'}
@app.get('/api/me',dependencies=[Depends(authenticated)])
def me(): return {'username':USERNAME}
@app.post('/api/logout',dependencies=[Depends(authenticated)])
def logout(request:Request):
    with database() as c: c.execute('DELETE FROM sessions WHERE hash=?',(digest(bearer(request)),))
    return {'ok':True}

LEGACY_KINDS={'subscriptions','bookmarks','servers'}
KINDS=LEGACY_KINDS|{'shortcuts'}
class RecordBody(BaseModel):
    data:dict
    version:int=0
    id:str|None=None

def validate(kind,data):
    if kind not in KINDS: raise HTTPException(404,'未知资源')
    allowed={'subscriptions':{'name','category','amount','currency','cycle','days','due','autoRenew','paidCents','archived','url','notes'},'bookmarks':{'name','url','folder'},'shortcuts':{'name','url','size','color'},'servers':{'name','group','url','notes','monitorMode','checkUrl'}}[kind]
    if not isinstance(data,dict):raise HTTPException(422,'记录应为对象')
    if set(data)-allowed: raise HTTPException(422,'存在未知字段')
    if not isinstance(data.get('name'),str) or not data['name'].strip(): raise HTTPException(422,'名称不能为空')
    if len(json.dumps(data))>16000: raise HTTPException(422,'记录过长')
    for k,v in data.items():
        if k not in {'amount','days','autoRenew','paidCents','archived'} and (not isinstance(v,str) or len(v)>2000): raise HTTPException(422,'文本字段不合法')
    u=data.get('url','')
    if u:
        try:
            p=urlparse(u);p.port
        except ValueError:raise HTTPException(422,'网址不合法')
        if p.scheme not in ('http','https') or not p.hostname or p.username or p.password: raise HTTPException(422,'仅支持 HTTP/HTTPS 地址')
    if kind=='bookmarks' and not u: raise HTTPException(422,'收藏地址不能为空')
    if kind=='shortcuts':
        if not u: raise HTTPException(422,'快捷方式网址不能为空')
        if data.get('size','medium') not in {'small','medium','large'}: raise HTTPException(422,'图标大小不合法')
        if data.get('color','blue') not in {'blue','green','slate','red'}: raise HTTPException(422,'图标颜色不合法')
    if kind=='subscriptions':
        # 历史实付以整数分保存。缺失或空值表示尚未核对，不能与确认实付为零混同。
        paid=data.get('paidCents')
        if paid is not None and (type(paid) is not int or not 0<=paid<=10**14):
            raise HTTPException(422,'累计实付金额不合法')
        if 'archived' in data and type(data['archived']) is not bool:
            raise HTTPException(422,'停订标记不合法')
        amount=data.get('amount',0)
        if type(amount) not in (int,float) or not math.isfinite(amount) or amount<0 or amount>1e12: raise HTTPException(422,'金额不合法')
        if data.get('currency','CNY') not in {'CNY','USD','HKD','EUR','JPY','GBP'}: raise HTTPException(422,'币种不合法')
        if data.get('cycle','monthly') not in {'monthly','quarterly','yearly','days','once'}: raise HTTPException(422,'周期不合法')
        if data.get('cycle')=='days' and (type(data.get('days')) is not int or not 1<=data['days']<=36500): raise HTTPException(422,'自定义周期不合法')
        if 'autoRenew' in data and type(data['autoRenew']) is not bool: raise HTTPException(422,'续费标记不合法')
        try:
            if data.get('due') and date.fromisoformat(data['due']).isoformat()!=data['due']:raise ValueError('到期日必须使用 YYYY-MM-DD')
        except ValueError: raise HTTPException(422,'到期日不合法')
    if kind=='servers':
        mode=data.get('monitorMode','agent')
        if mode not in {'agent','http','json'}:raise HTTPException(422,'监控方式不合法')
        if mode!='agent':
            try:
                target=urlparse(data.get('checkUrl',''));target.port
            except ValueError:raise HTTPException(422,'检查地址不合法')
            if target.scheme not in {'https','http'} or not target.hostname or target.username or target.password or target.fragment:raise HTTPException(422,'检查地址不合法')
    return data

def unpack(r): return {'id':r['id'],'data':json.loads(r['data']),'version':r['version'],'updated':r['updated']}


@app.get('/api/records/{kind}',dependencies=[Depends(authenticated)])
def records(kind:str):
    if kind not in KINDS: raise HTTPException(404)
    with database() as c:
        # 快捷方式按创建顺序排列，编辑名称或大小不会挪动首页上的其他图标。
        order='rowid' if kind=='shortcuts' else 'updated DESC'
        items=[unpack(r) for r in c.execute(f'SELECT * FROM records WHERE kind=? ORDER BY {order}',(kind,))]
        if kind=='servers':
            for item in items:
                a=c.execute('SELECT metrics,received,previous_metrics FROM agents WHERE id=?',(item['id'],)).fetchone()
                item['metrics']=json.loads(a['metrics']) if a and a['metrics'] else None
                item['received']=a['received'] if a else None
                item['networkRates']=network_rates(json.loads(a['previous_metrics']) if a and a['previous_metrics'] else None,item['metrics'])
                check=c.execute('SELECT result FROM checks WHERE id=?',(item['id'],)).fetchone()
                item['check']=json.loads(check['result']) if check else None
                if item['data'].get('monitorMode','agent')=='json':
                    item['metrics']=item['check'].get('metrics') if item['check'] else None
                    item['received']=item['check'].get('sampleReceived') if item['check'] else None
                    item['networkRates']=network_rates(item['check'].get('previousMetrics') if item['check'] else None,item['metrics'])
    return {'items':items,'fetchedAt':time.time()}
@app.post('/api/records/{kind}',dependencies=[Depends(authenticated)])
def create(kind:str,body:RecordBody):
    data=validate(kind,body.data); rid=body.id or str(uuid.uuid4())
    try: uuid.UUID(rid)
    except ValueError: raise HTTPException(422,'记录 ID 不合法')
    with database() as c:
        c.execute('BEGIN IMMEDIATE')
        old=c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone()
        if old:
            if old['kind']==kind and json.loads(old['data'])==data: return unpack(old)
            raise HTTPException(409,'记录 ID 冲突')
        c.execute('INSERT INTO records VALUES (?,?,?,?,?)',(rid,kind,json.dumps(data),1,time.time()))
        return unpack(c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone())
@app.put('/api/records/{kind}/{rid}',dependencies=[Depends(authenticated)])
def update(kind:str,rid:str,body:RecordBody):
    data=validate(kind,body.data)
    with database() as c:
        c.execute('BEGIN IMMEDIATE')
        previous=c.execute('SELECT data FROM records WHERE id=?',(rid,)).fetchone()
        if kind=='subscriptions' and previous:
            # 旧版扩展编辑时不发送新增字段，保留原值，防止跨设备操作清空实付或恢复已停订预算。
            old=json.loads(previous['data'])
            for key in ('paidCents','archived'):
                if key in old:
                    data.setdefault(key,old[key])
            if old.get('paidCents') and old.get('currency','CNY')!=data.get('currency','CNY'):
                raise HTTPException(422,'已有实付记录，请另建订阅以使用其他币种')
        cur=c.execute('UPDATE records SET data=?,version=version+1,updated=? WHERE id=? AND kind=? AND version=?',(json.dumps(data),time.time(),rid,kind,body.version))
        if not cur.rowcount: raise HTTPException(409,'记录已在另一设备更新，请刷新后重试；当前输入尚未保存')
        if kind=='servers' and previous:
            old=json.loads(previous['data'])
            if (old.get('monitorMode','agent'),old.get('checkUrl'))!=(data.get('monitorMode','agent'),data.get('checkUrl')):
                c.execute('DELETE FROM checks WHERE id=?',(rid,))
                c.execute('DELETE FROM secrets WHERE name=?',('monitor:'+rid,))
                c.execute('DELETE FROM agents WHERE id=?',(rid,))
        return unpack(c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone())
@app.delete('/api/records/{kind}/{rid}',dependencies=[Depends(authenticated)])
def delete(kind:str,rid:str,version:int):
    with database() as c:
        cur=c.execute('DELETE FROM records WHERE id=? AND kind=? AND version=?',(rid,kind,version))
        if not cur.rowcount: raise HTTPException(409,'记录已变化，请刷新后重试')
        c.execute('DELETE FROM agents WHERE id=?',(rid,))
        c.execute('DELETE FROM checks WHERE id=?',(rid,))
        c.execute('DELETE FROM secrets WHERE name=?',('monitor:'+rid,))
    return {'ok':True}
@app.post('/api/agents/{rid}/token',dependencies=[Depends(authenticated)])
def agent_token(rid:str):
    token=secrets.token_urlsafe(32)
    with database() as c:
        r=c.execute("SELECT data FROM records WHERE id=? AND kind='servers'",(rid,)).fetchone()
        if not r:raise HTTPException(404)
        if json.loads(r['data']).get('monitorMode','agent')!='agent':raise HTTPException(422,'当前记录不是主动探针模式')
        c.execute('INSERT INTO agents(id,hash) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash',(rid,digest(token)))
    return {'token':token}
@app.post('/api/agents/{rid}/report')
def report(rid:str,request:Request,data:dict):
    with database() as c:
        c.execute('BEGIN IMMEDIATE')
        a=c.execute('SELECT hash,metrics FROM agents WHERE id=?',(rid,)).fetchone()
        if not a or not hmac.compare_digest(a['hash'],digest(bearer(request))): raise HTTPException(401)
        try:validate_metrics(data)
        except ValueError as error:raise HTTPException(422,str(error))
        if a['metrics'] and data['sampledAt']<=json.loads(a['metrics']).get('sampledAt',0): raise HTTPException(409,'采样时间早于已接收数据')
        if data['sampledAt']>time.time()+300: raise HTTPException(422,'采样时钟超前')
        for used,total in [('memoryUsed','memoryTotal'),('diskUsed','diskTotal')]:
            if data[used]>data[total]: raise HTTPException(422,'已用值超过总量')
        c.execute('UPDATE agents SET previous_metrics=metrics,metrics=?,received=? WHERE id=?',(json.dumps(data),time.time(),rid))
    return {'ok':True}

@app.post('/api/import',dependencies=[Depends(authenticated)])
def import_records(payload:dict):
    # 整批预检后在单个事务内导入，任意一项非法均不会留下半份数据。
    kinds=payload.get('records')
    if payload.get('schemaVersion')!=1 or not isinstance(kinds,dict) or set(kinds) not in (LEGACY_KINDS,KINDS): raise HTTPException(422,'备份格式不合法')
    validated=[];ids=set()
    for kind,items in kinds.items():
        if not isinstance(items,list): raise HTTPException(422,'备份记录应为数组')
        for index,row in enumerate(items):
            try:
                rid=str(uuid.UUID(row['id']));data=validate(kind,row['data'])
                if rid in ids: raise ValueError('重复 ID')
                ids.add(rid);validated.append((rid,kind,json.dumps(data)))
            except (KeyError,TypeError,AttributeError,ValueError,HTTPException): raise HTTPException(422,f'{kind} 第 {index+1} 项不合法，未导入任何记录')
    if len(validated)>2000: raise HTTPException(422,'单次最多导入 2000 项')
    with database() as c:
        c.execute('BEGIN IMMEDIATE')
        c.execute('CREATE TABLE IF NOT EXISTS import_backups(created REAL,data TEXT)')
        snapshot=json.dumps([dict(r) for r in c.execute('SELECT * FROM records')])
        c.execute('INSERT INTO import_backups VALUES (?,?)',(time.time(),snapshot))
        c.execute('DELETE FROM import_backups WHERE rowid NOT IN (SELECT rowid FROM import_backups ORDER BY created DESC LIMIT 5)')
        added=0
        seen={canonical_bookmark(json.loads(r['data'])) for r in c.execute("SELECT data FROM records WHERE kind='bookmarks'")}
        for rid,kind,data in validated:
            if kind=='bookmarks':
                identity=canonical_bookmark(json.loads(data))
                if identity in seen:continue
                seen.add(identity)
            added+=c.execute('INSERT OR IGNORE INTO records VALUES (?,?,?,?,?)',(rid,kind,data,1,time.time())).rowcount
    return {'added':added,'skipped':len(validated)-added}

@app.get('/api/sessions',dependencies=[Depends(authenticated)])
def sessions(request:Request):
    current=digest(bearer(request))
    with database() as c:
        return {'items':[{'id':r['hash'],'label':r['label'],'created':r['created'],'expires':r['expires'],'current':r['hash']==current} for r in c.execute('SELECT * FROM sessions WHERE expires>? ORDER BY created DESC',(time.time(),))]}

@app.delete('/api/sessions/{sid}',dependencies=[Depends(authenticated)])
def revoke(sid:str):
    with database() as c:c.execute('DELETE FROM sessions WHERE hash=?',(sid,))
    return {'ok':True}

class SecretBody(BaseModel):
    # 每个 HTTPS 监控目标各自保存访问令牌，前端读取设备列表时不会收到令牌。
    key:str=Field(min_length=8,max_length=1024)

@app.put('/api/checks/{rid}/key',dependencies=[Depends(authenticated)])
def check_key(rid:str,body:SecretBody):
    with database() as c:
        r=c.execute("SELECT data FROM records WHERE id=? AND kind='servers'",(rid,)).fetchone()
        if not r:raise HTTPException(404)
        data=json.loads(r['data'])
        if data.get('monitorMode','agent')=='agent' or not data.get('checkUrl','').startswith('https://'):raise HTTPException(422,'令牌仅支持 HTTPS 采集接口')
        c.execute('INSERT OR REPLACE INTO secrets VALUES (?,?)',('monitor:'+rid,CIPHER.encrypt(body.key.encode()).decode()))
        c.execute('DELETE FROM checks WHERE id=?',(rid,))
    return {'configured':True}

check_registry_lock=threading.Lock()
check_locks={}
check_slots=threading.BoundedSemaphore(4)

@contextmanager
def target_lock(rid):
    # 同一目标串行防止乱序写入，不同目标各自采集；引用归零移除锁，避免删除记录后残留。
    with check_registry_lock:
        entry=check_locks.setdefault(rid,[threading.Lock(),0]);entry[1]+=1
    try:
        with entry[0]:yield
    finally:
        with check_registry_lock:
            entry[1]-=1
            if entry[1]==0:del check_locks[rid]


def run_check(rid, *, minimum_interval=30):
    with target_lock(rid):
        with database() as c:
            row=c.execute("SELECT data,version FROM records WHERE id=? AND kind='servers'",(rid,)).fetchone()
            if not row:raise HTTPException(404)
            data=json.loads(row['data']);version=row['version']
            if data.get('monitorMode','agent')=='agent':raise HTTPException(422,'主动探针无需拉取')
            cached=c.execute('SELECT result FROM checks WHERE id=?',(rid,)).fetchone()
            previous=json.loads(cached['result']) if cached else {}
            if time.time()-previous.get('checked',0)<minimum_interval:return previous
            secret=c.execute('SELECT value FROM secrets WHERE name=?',('monitor:'+rid,)).fetchone()
        result=dict(previous);result.update(checked=time.time(),ok=False,error=None,status=None,latencyMs=None)
        try:
            token=CIPHER.decrypt(secret['value'].encode()).decode() if secret else ''
            if not check_slots.acquire(timeout=1):raise TimeoutError('采集任务繁忙')
            try:status,body,latency=fetch_target(data['checkUrl'],token)
            finally:check_slots.release()
            result.update(status=status,latencyMs=latency)
            if not 200<=status<300:raise ValueError('接口返回非成功状态')
            if data['monitorMode']=='json':
                metrics=validate_metrics(json.loads(body))
                old_metrics=previous.get('metrics')
                if old_metrics and metrics['sampledAt']<old_metrics['sampledAt']:raise ValueError('采样时间回退')
                if not old_metrics or metrics['sampledAt']>old_metrics['sampledAt']:
                    result.update(previousMetrics=old_metrics,metrics=metrics,sampleReceived=time.time())
            result['ok']=True
        except Exception:
            # 不返回包含 URL 查询参数或认证头的原始异常，避免错误信息泄漏凭据。
            result['error']='采集失败：检查地址、网络、访问令牌及响应格式；旧指标仅供参考'
        with database() as c:
            current=c.execute('SELECT version FROM records WHERE id=?',(rid,)).fetchone()
            if current and current['version']==version:c.execute('INSERT OR REPLACE INTO checks VALUES (?,?)',(rid,json.dumps(result)))
        return result

@app.post('/api/checks/{rid}/refresh',dependencies=[Depends(authenticated)])
def refresh_check(rid:str):return run_check(rid)

def collect_once():
    # 调度器只轮询已配置的 HTTP 与 JSON 目标。每台主机按自己的上次检查时间节流，
    # 由 Linux 探针主动上报的主机不会触发后台外连。
    with database() as c:
        ids=[r['id'] for r in c.execute("SELECT id,data FROM records WHERE kind='servers'") if json.loads(r['data']).get('monitorMode','agent')!='agent']
    def collect_target(rid):
        try:run_check(rid,minimum_interval=SERVER_REFRESH_SECONDS)
        except Exception:pass
    # 一个接口失败不串行拖住后面的所有服务器；出站总并发仍由 check_slots 限制。
    with ThreadPoolExecutor(max_workers=4,thread_name_prefix='monitor-check') as pool:
        list(pool.map(collect_target,ids))
