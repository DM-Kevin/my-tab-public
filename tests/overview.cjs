/* 在真实扩展里提供确定的本机监控快照。测试只读取记录，不发送探针刷新或访问真实服务器。 */
const assert=require('node:assert/strict');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness();
  try{
    const {page:p,ctx}=await h.browser('overview');
    const nav=name=>p.getByRole('button',{name,exact:true});
    const badge=name=>nav(name).locator('.nav-count');
    const home=()=>nav('首页').click();
    const ledger=badge('订阅账本'),servers=badge('服务器'),duplicates=badge('标签页');
    const now=Date.now()/1000;
    const agent=(age=0)=>({received:now-age,metrics:{sampledAt:now-age}});
    const check=(age,ok)=>({check:{checked:now-age,ok}});
    let nodes=[
      {data:{monitorMode:'agent'}, ...agent(0)},
      {data:{monitorMode:'agent'}, ...agent(4200)},
      {data:{monitorMode:'agent'}},
      {data:{monitorMode:'http'}, ...check(60,false)},
      {data:{monitorMode:'http'}, ...check(120,true)},
      {data:{monitorMode:'json'}, ...check(6000,false), ...agent(6000)}
    ];
    const date=n=>{
      const d=new Date();
      return new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()+n)).toISOString().slice(0,10);
    };
    let bills=[[0,false],[7,false],[1,true],[8,false],[-1,false],[null,false]].map(([n,archived])=>({
      data:{due:n===null?null:date(n),archived}
    }));
    await h.login(p);
    const paths=[];
    await ctx.route(h.base+'/api/records/servers',route=>{
      paths.push('servers');return route.fulfill({json:{items:nodes}});
    });
    await ctx.route(h.base+'/api/records/subscriptions',route=>{
      paths.push('subscriptions');return route.fulfill({json:{items:bills}});
    });
    await ctx.route('https://docs.example.org/**',r=>r.fulfill({body:'<title>Document</title>'}));
    for(const name of ['one','one','one','two']){
      const tab=await ctx.newPage();
      await tab.goto('https://docs.example.org/'+name);
    }
    await p.bringToFront();
    await home();
    await ledger.waitFor();await servers.waitFor();await duplicates.waitFor();
    assert.equal(await ledger.innerText(),'2');
    assert.equal(await servers.innerText(),'3');
    assert.equal(await duplicates.innerText(),'2');
    assert.equal(await nav('服务器').getAttribute('title'),'检查异常 1 台，数据过期 2 台');
    assert.deepEqual(paths.slice().sort(),['servers','subscriptions']);
    // 另一张新标签页从同一扩展缓存取数，不为显示底栏再读一遍服务器列表。
    const another=await ctx.newPage();
    await another.goto(p.url());
    await another.locator('.nav-count').first().waitFor();
    await another.getByRole('button',{name:'服务器',exact:true}).locator('.nav-count').waitFor();
    await another.close();
    await p.bringToFront();
    await p.reload();
    await servers.waitFor();
    assert.deepEqual(paths.slice().sort(),['servers','subscriptions']);
    // 模拟旧快照已过期，刷新后服务器只剩历史采样，应采用灰色角标。没有到期订阅时隐藏。
    const expire=()=>p.evaluate(async()=>{
      const data=await chrome.storage.local.get(null);
      for(const [key,value] of Object.entries(data))if(key.startsWith('cloudCache:')&&/:(servers|subscriptions)$/.test(key)){
        await chrome.storage.local.set({[key]:{...value,time:Date.now()-3700000}});
      }
    });
    nodes=[nodes[1]];bills=[];
    await expire();await home();
    await p.locator('.nav-count.outdated').waitFor();
    await ledger.waitFor({state:'hidden'});
    assert.equal(await servers.innerText(),'1');
    assert.equal(paths.filter(v=>v==='servers').length,2);
    await p.evaluate(async()=>{
      const tabs=await chrome.tabs.query({url:'https://docs.example.org/one'});
      for(const {id} of tabs.slice(1))await chrome.tabs.remove(id);
    });
    await duplicates.waitFor({state:'hidden'});
    nodes=[];await expire();await home();
    await servers.waitFor({state:'hidden'});
    assert.equal(await p.locator('.nav-count').count(),0);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 7 天与停订边界、HTTP 异常和过期去重、重复标签实时变化、跨页共用快照、无事项隐藏');
  }finally{await h.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
