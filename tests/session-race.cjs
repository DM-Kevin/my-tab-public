/* 旧会话的响应正文迟到时，不得清除随后建立的新会话；仅延迟网络响应解析，不模拟 Chrome API。 */
const assert=require('node:assert/strict');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness();
  try{
    const {page:p}=await h.browser('race');await h.login(p);
    await h.api(p,'/logout','POST');
    await p.evaluate(()=>{
      const original=window.fetch;
      let delayed=false;
      const gate=new Promise(resolve=>{window.releaseOldResponse=resolve;});
      window.fetch=async(...args)=>{
        const response=await original(...args);
        if(!delayed&&String(args[0]).endsWith('/api/records/subscriptions')&&response.status===401){
          delayed=true;const parse=response.json.bind(response);
          response.json=async()=>{window.oldResponseWaiting=true;await gate;const body=await parse();window.oldResponseParsed=true;return body;};
        }
        return response;
      };
    });
    await p.getByRole('button',{name:'订阅账本',exact:true}).click();
    await p.waitForFunction(()=>window.oldResponseWaiting);
    await h.login(p);
    assert.equal(await p.evaluate(async()=>!!(await chrome.storage.local.get('cloudConnection')).cloudConnection?.token),true);
    await p.evaluate(()=>window.releaseOldResponse());
    await p.waitForFunction(()=>window.oldResponseParsed);
    // 等待认证失败处理中的 storage IPC 完成，覆盖正文已经抵达但清理尚未返回的窗口。
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(async()=>!!(await chrome.storage.local.get('cloudConnection')).cloudConnection?.token),true,'旧401不能注销新会话');
    assert.equal((await h.api(p,'/me')).username,'admin');assert.deepEqual(h.errors,[]);
    console.log(JSON.stringify({result:'PASS',checks:['旧401正文迟到不会清除新会话']}));
  }finally{await h.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
