/* 在临时浏览器资料和临时数据库中验证真实扩展，不触碰用户日常浏览器。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{const h=await harness();const {root,base,contexts,errors,browser:startBrowser,login}=h;try{
 const a=await startBrowser('a');await login(a.page);
 await a.page.getByRole('button',{name:'订阅账本',exact:true}).click();await a.page.getByRole('button',{name:'＋ 新增'}).click();await a.page.getByLabel('名称',{exact:true}).fill('跨设备联调示例');await a.page.getByLabel('每期金额').fill('20');await a.page.getByLabel('币种',{exact:true}).selectOption('USD');await a.page.getByLabel('到期日期').fill('2026-12-01');await a.page.getByRole('button',{name:'保存',exact:true}).click();await a.page.getByRole('heading',{name:'跨设备联调示例'}).waitFor();
 const b=await startBrowser('b');await login(b.page);await b.page.getByRole('button',{name:'订阅账本',exact:true}).click();await b.page.getByRole('heading',{name:'跨设备联调示例'}).waitFor();
 await a.page.screenshot({path:path.join(root,'output/playwright/real-extension.png'),fullPage:true});
 await a.page.getByRole('button',{name:'首页',exact:true}).click();
 await a.page.getByRole('button',{name:'收藏夹',exact:true}).click();await a.page.getByLabel('搜索本机书签').waitFor();
 await a.page.getByRole('button',{name:'关闭收藏夹',exact:true}).click();
 // 两台设备同时编辑同一记录，第二次保存必须显式解决冲突且保留输入。
 await a.page.getByRole('button',{name:'订阅账本',exact:true}).click();
 await a.page.getByRole('button',{name:'编辑',exact:true}).click();
 await b.page.getByRole('button',{name:'编辑',exact:true}).click();
 await a.page.getByLabel('每期金额').fill('25');
 await a.page.getByRole('button',{name:'保存',exact:true}).click();
 await a.page.locator('dialog').waitFor({state:'detached'});
 await b.page.getByLabel('每期金额').fill('30');
 const conflict=b.page.waitForEvent('dialog').then(d=>d.accept());
 await b.page.getByRole('button',{name:'保存',exact:true}).click();await conflict;
 assert.equal(await b.page.getByLabel('每期金额').inputValue(),'30');
 await b.page.getByRole('button',{name:'保存',exact:true}).click();
 await b.page.locator('dialog').waitFor({state:'detached'});
 await a.page.getByRole('button',{name:'刷新',exact:true}).click();
 await a.page.getByText('USD 30.00 / 每月',{exact:true}).waitFor();
 // 第二台设备打开旧表单后，第一台补录实付；旧表单必须拒绝覆盖并可刷新读取最新合计。
 await b.page.getByRole('button',{name:'编辑',exact:true}).click();
 await a.page.getByText('补录实付',{exact:true}).click();
 await a.page.getByLabel('截至今天累计实付').fill('90.15');
 await a.page.getByText('确认保存').click();
 await a.page.getByText('历史总投入 · USD 90.15').waitFor();
 await b.page.getByRole('button',{name:'保存',exact:true}).click();
 await b.page.getByText(/另一台设备已修改累计实付/).waitFor();
 await b.page.getByRole('button',{name:'取消',exact:true}).click();
 await b.page.getByRole('button',{name:'刷新',exact:true}).click();
 await b.page.getByText('历史总投入 · USD 90.15').waitFor();
 // 断网快照只读，但必须保留主动重连入口，恢复后能继续编辑。
 await a.ctx.route(base+'/api/**',route=>route.abort('internetdisconnected'));
 await a.page.getByRole('button',{name:'刷新',exact:true}).click();
 await a.page.locator('.cloud-notice').filter({hasText:'离线只读快照'}).waitFor();
 assert.equal(await a.page.getByRole('button',{name:'编辑',exact:true}).isDisabled(),true);
 assert.equal(await a.page.getByRole('button',{name:'刷新',exact:true}).isEnabled(),true,'离线时应允许刷新重连');
 await a.ctx.unroute(base+'/api/**');
 await a.page.getByRole('button',{name:'刷新',exact:true}).click();
 await a.page.locator('.cloud-notice').filter({hasText:'已从云端读取'}).waitFor();
 assert.equal(await a.page.getByRole('button',{name:'编辑',exact:true}).isEnabled(),true);
 // 远程撤销会话后清除该设备的敏感缓存，不得继续把旧列表显示为已登录。
 await b.page.evaluate(async()=>{const {cloudConnection:c}=await chrome.storage.local.get('cloudConnection');await fetch(c.url+'/api/logout',{method:'POST',headers:{Authorization:'Bearer '+c.token}});});
 await b.page.getByRole('button',{name:'刷新',exact:true}).click();
 await b.page.waitForFunction(async()=>!(await chrome.storage.local.get('cloudConnection')).cloudConnection?.token);
 await b.page.getByRole('heading',{name:'跨设备联调示例'}).waitFor({state:'detached'});
 assert.equal(await b.page.getByRole('heading',{name:'跨设备联调示例'}).count(),0);
 assert.equal(await b.page.evaluate(async()=>Object.keys(await chrome.storage.local.get(null)).filter(k=>k.startsWith('cloudCache:')).length),0);
 // 同一浏览器的新标签页共享登录/退出状态；退出时另一页的编辑表单也关闭。
 const mirror=await a.ctx.newPage();await mirror.goto('chrome-extension://'+a.id+'/index.html');
 await mirror.getByRole('button',{name:'订阅账本',exact:true}).click();
 await mirror.getByRole('button',{name:'编辑',exact:true}).click();
 await a.page.getByRole('button',{name:'设置',exact:true}).click();
 await a.page.getByRole('button',{name:'退出当前设备',exact:true}).click();
 await mirror.locator('dialog').waitFor({state:'detached'});
 await mirror.getByRole('heading',{name:'跨设备联调示例'}).waitFor({state:'detached'});
 assert.equal(await mirror.getByRole('heading',{name:'跨设备联调示例'}).count(),0);
 await login(a.page);
 await mirror.getByRole('heading',{name:'跨设备联调示例'}).waitFor();
 await mirror.close();
 // 通过受控网页创建真正的 Chrome 标签，验证旧功能及外部标题转义。
 await a.ctx.route('https://tab-test.invalid/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>&lt;img id="injected-title"&gt; 测试标签</title><p>fixture</p>'}));
 const t1=await a.ctx.newPage();await t1.goto('https://tab-test.invalid/same');const t2=await a.ctx.newPage();await t2.goto('https://tab-test.invalid/same');
 await a.page.reload({waitUntil:'domcontentloaded'});await a.page.getByRole('button',{name:'标签页',exact:true}).click();await a.page.locator('[data-action="dedup-keep-one"]').click();
 await a.page.waitForFunction(async()=> (await chrome.tabs.query({})).filter(t=>t.url==='https://tab-test.invalid/same').length===1);
 if(await a.page.locator('#injected-title').count())throw Error('标签标题被当作 HTML 解析');
 await a.page.locator('[data-action="defer-single-tab"][data-tab-url="https://tab-test.invalid/same"]').click();
 await a.page.waitForFunction(async()=> (await chrome.tabs.query({})).filter(t=>t.url==='https://tab-test.invalid/same').length===0);
 await a.page.locator('.deferred-title').first().waitFor();
 if(await a.page.locator('#injected-title').count())throw Error('稍后查看标题被当作 HTML 解析');
 // 分组关闭只能影响当前浏览器的该域名，另一域名和其他设备保持打开。
 await a.ctx.route('https://other-test.invalid/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>保留标签</title>'}));
 const group1=await a.ctx.newPage();await group1.goto('https://tab-test.invalid/group-a');
 const group2=await a.ctx.newPage();await group2.goto('https://tab-test.invalid/group-b');
 const keep=await a.ctx.newPage();await keep.goto('https://other-test.invalid/keep');
 await a.page.reload({waitUntil:'domcontentloaded'});await a.page.getByRole('button',{name:'标签页',exact:true}).click();
 await a.page.locator('[data-action="close-domain-tabs"][data-domain-id="domain-tab-test-invalid"]').click();
 await a.page.waitForFunction(async()=> (await chrome.tabs.query({})).filter(t=>t.url?.startsWith('https://tab-test.invalid/')).length===0);
 assert.equal(keep.isClosed(),false);assert.equal(b.page.isClosed(),false);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({result:'PASS',checks:['分组关闭作用域','冲突输入保留及恢复','离线只读与重连','撤销会话清理缓存','多标签登录态联动','真实标签去重/稍后查看/标题转义','真实扩展加载','真实后台登录','订阅保存','两份独立浏览器资料读取同一数据','真实 bookmarks API（测试包预授予权限）'],errors}));
 }catch(e){for(const ctx of contexts){for(const page of ctx.pages()){if(page.url().startsWith('chrome-extension:')){console.log('diagnostic',await page.evaluate(async()=>({hasConnection:!!(await chrome.storage.local.get('cloudConnection')).cloudConnection?.token,permissions:await chrome.permissions.getAll()})));console.log((await page.locator('body').innerText()).slice(0,2000));await page.screenshot({path:path.join(root,'output/playwright/e2e-failure.png')});}}}console.error(e.message.replace(/Bearer [\w-]+/g,'Bearer [redacted]'));process.exitCode=1;}
 finally{await h.close();}})().catch(error=>{console.error(error.message);process.exitCode=1;});
