/* 由实际系统弹窗完成首次权限验收；仅启动全新的测试浏览器，失败/结束都会清理临时资料。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness({pregrant:false});
  try{
    const {page:p}=await h.browser('native-permissions');p.setDefaultTimeout(180000);
    await p.getByRole('button',{name:'收藏夹',exact:true}).click();
    console.log('STAGE 1: 请在原生收藏权限弹窗中选择拒绝');
    await p.locator('.cloud-notice').filter({hasText:'未授权读取收藏'}).waitFor();
    console.log('DENIAL PASS');
    await p.getByRole('button',{name:'读取本机书签'}).click();
    console.log('STAGE 2: 请在原生收藏权限弹窗中选择允许');
    await p.getByLabel('搜索本机书签').waitFor();
    assert.equal(await p.evaluate(()=>chrome.permissions.contains({permissions:['bookmarks']})),true);
    console.log('BOOKMARK GRANT PASS; STAGE 3: 允许访问测试后台');
    await h.login(p);
    assert.equal(await p.evaluate(async()=>!!(await chrome.storage.local.get('cloudConnection')).cloudConnection?.token),true);
    assert.deepEqual(h.errors,[]);
    await p.screenshot({path:path.join(h.root,'output/playwright/native-permissions.png'),fullPage:true});
    console.log(JSON.stringify({result:'PASS',checks:['正式manifest收藏权限拒绝后可继续使用','再次授权读取本机收藏','正式manifest后台站点授权后登录']}));
  }finally{await h.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
