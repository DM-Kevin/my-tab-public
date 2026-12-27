/* 使用两份独立的 Chromium 资料与临时后台。确认登录本身不会上传本机图标。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const {harness} = require('./harness.cjs');
(async ()=>{
  const h = await harness();
  try {
    const {page:p,ctx} = await h.browser('shortcuts-a');
    await p.setViewportSize({width:1280,height:800});
    const click = (page,name)=>page.getByRole('button',{name,exact:true}).click();
    const tile = (name,page=p)=>page.getByRole('link',{name,exact:true});
    const order = ()=>p.locator('.home-grid a .home-tile-label').allTextContents();
    const add = async (name,url,storage)=>{
      await click(p,'添加网址');
      if (storage) await p.getByLabel('保存位置').selectOption(storage);
      await p.getByLabel('名称',{exact:true}).fill(name);
      await p.getByLabel('网址',{exact:true}).fill(url);
      await click(p,'保存');
      await tile(name).waitFor();
    };
    await add('项目文档','docs.example.org');
    await add('设计协作','https://design.example.org/');
    await add('团队日历','https://calendar.example.org/');
    assert.deepEqual(await order(),['项目文档','设计协作','团队日历']);
    await tile('团队日历').dragTo(tile('项目文档'));
    await p.waitForFunction(()=>document.querySelector('.home-grid a .home-tile-label')?.textContent==='团队日历');
    await p.reload();
    await tile('团队日历').waitFor();
    assert.deepEqual(await order(),['团队日历','项目文档','设计协作']);
    await tile('设计协作').press('Alt+ArrowLeft');
    await p.waitForFunction(()=>document.querySelectorAll('.home-grid a .home-tile-label')[1]?.textContent==='设计协作');
    await tile('项目文档').click({button:'right'});
    await p.getByLabel('名称',{exact:true}).fill('本机文档');
    await click(p,'保存');await tile('本机文档').waitFor();
    assert.deepEqual(await order(),['团队日历','设计协作','本机文档']);

    // 两个页面都打开了同一条本机记录时，后保存的旧表单不可覆盖另一页刚写入的修改。
    const another=await ctx.newPage();
    await another.goto(p.url());
    await tile('团队日历',another).click({button:'right'});
    await p.bringToFront();
    await tile('团队日历').click({button:'right'});
    await p.getByLabel('名称',{exact:true}).fill('团队排期');
    await click(p,'保存');await tile('团队排期').waitFor();
    await another.bringToFront();
    await click(another,'保存');
    await another.getByText(/另一页已修改/).waitFor();
    await another.close();await p.bringToFront();

    await click(p,'添加网址');
    await p.getByLabel('名称',{exact:true}).fill('不应保存');
    await p.getByLabel('网址',{exact:true}).fill('javascript:alert(1)');
    await click(p,'保存');
    await p.locator('dialog .cloud-error:not(:empty)').waitFor();
    await click(p,'取消');
    assert.equal((await order()).length,3);
    await h.login(p);await click(p,'首页');
    await tile('本机文档').waitFor();
    await add('仅本机测试','local.example.org','device');
    assert.equal((await h.api(p,'/records/shortcuts')).items.length,0);
    await add('GitHub','https://github.com/','cloud');
    await click(p,'管理快捷方式');
    await p.getByRole('button',{name:'同步到云端 设计协作'}).waitFor();
    await p.screenshot({animations:'disabled',path:path.join(h.root,'output/playwright/shortcuts-24.png')});
    // 后台拒绝请求时，失败信息可见、原图标还在、仍可重试。
    await p.route(h.base+'/api/records/shortcuts',route=>route.abort('internetdisconnected'));
    p.once('dialog',d=>d.accept());
    await click(p,'同步到云端 设计协作');
    await p.getByText(/无法连接后台/).waitFor();
    await p.unroute(h.base+'/api/records/shortcuts');
    await p.route(h.base+'/api/records/shortcuts', route => route.request().method()==='POST' ?
      route.fulfill({status:503,json:{detail:'暂时不可写'}}) : route.continue());
    p.once('dialog',d=>d.accept());
    await click(p,'同步到云端 设计协作');
    await p.locator('.shortcut-manager .cloud-error').filter({hasText:'暂时不可写'}).waitFor();
    assert.equal(await p.locator('.shortcut-manager .cloud-error').textContent(),'暂时不可写');
    assert.equal(await p.evaluate(async()=> (await chrome.storage.local.get('myTabDesktop')).myTabDesktop.links.length),4);
    await p.unroute(h.base+'/api/records/shortcuts');
    p.once('dialog',d=>d.accept());
    await click(p,'同步到云端 设计协作');
    await p.getByRole('button',{name:'同步到云端 设计协作'}).waitFor({state:'hidden'});
    await click(p,'关闭');
    await tile('设计协作').waitFor();
    assert.deepEqual((await h.api(p,'/records/shortcuts')).items.map(x=>x.data.name),['GitHub','设计协作']);
    assert.equal(await tile('设计协作').count(),1);
    const b=await h.browser('shortcuts-b');
    await h.login(b.page);await click(b.page,'首页');await tile('设计协作',b.page).waitFor();
    assert.deepEqual(await b.page.locator('.home-grid a .home-tile-label').allTextContents(),['GitHub','设计协作']);
    await p.bringToFront();await click(p,'设置');await click(p,'退出当前设备');
    await p.getByText('连接你的云端',{exact:true}).waitFor();
    await click(p,'首页');await tile('本机文档').waitFor();
    assert.deepEqual(await order(),['团队排期','本机文档','仅本机测试']);
    await click(p,'管理快捷方式');
    p.once('dialog',d=>d.accept());
    await click(p,'移除 仅本机测试');
    await click(p,'关闭');await p.reload();
    await tile('本机文档').waitFor();
    assert.deepEqual(await order(),['团队排期','本机文档']);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 本机增删改、真实拖拽与键盘排序、并发冲突、拒绝危险链接、按项同步、失败保留本机及双资料隔离');
  } finally {await h.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
