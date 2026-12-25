/* 覆盖新首页的正常入口和独立浏览器资料之间的快捷方式同步。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const {harness} = require('./harness.cjs');

(async () => {
  const h = await harness();
  try {
    const a = await h.browser('home-a');
    const b = await h.browser('home-b');
    const nav = (page, name) => page.getByRole('button', {name, exact:true});
    const tile = (page, name) => page.getByRole('link', {name, exact:true});
    assert.match(await a.page.locator('.home-clock').textContent(), /^\d\d:\d\d$/);
    await nav(a.page,'收藏夹').click();
    await a.page.getByLabel('搜索本机书签').waitFor();
    await nav(a.page,'关闭收藏夹').click();
    await a.page.getByRole('heading',{name:'云端快捷方式'}).waitFor();
    await h.login(a.page);
    await h.login(b.page);
    await nav(a.page,'首页').click();
    for (const [name,url] of [['GitHub','https://github.com/'],['YouTube','https://www.youtube.com/']]) {
      await nav(a.page,'添加网址').click();
      await a.page.getByLabel('名称',{exact:true}).fill(name);
      await a.page.getByLabel('网址',{exact:true}).fill(url);
      await nav(a.page,'保存').click();
      await tile(a.page,name).waitFor();
    }
    const github=(await h.api(a.page,'/records/shortcuts')).items.find(({data})=>data.name==='GitHub');
    await h.api(a.page,'/records/shortcuts/'+github.id,'PUT',{version:github.version,data:{...github.data,size:'large'}});
    await nav(b.page,'首页').click();
    await tile(b.page,'GitHub').waitFor();
    assert.deepEqual(await b.page.locator('.home-grid a').allTextContents(),['GitHub','YouTube']);
    assert.equal(await b.page.locator('.home-grid summary').count(),0);
    assert.deepEqual(await b.page.locator('.home-grid a .home-tile-mark').evaluateAll(items=>items.map(item=>item.clientWidth)),[70,70]);
    await b.page.emulateMedia({colorScheme:'light'});
    for(const target of ['.cloud-nav','.home-tile-mark']){
      assert.equal(await b.page.locator(target).first().evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 255, 255)');
    }
    await nav(b.page,'管理快捷方式').click();
    await nav(b.page,'编辑 GitHub').click();
    assert.equal(await b.page.getByLabel('图标大小',{exact:true}).count(),0);
    await b.page.getByLabel('名称',{exact:true}).fill('GitHub 工作台');
    await nav(b.page,'保存').click();
    await tile(b.page,'GitHub 工作台').waitFor();
    await nav(a.page,'首页').click();
    await tile(a.page,'GitHub 工作台').waitFor();
    await nav(b.page,'服务器').click();
    await b.page.getByRole('heading',{name:'服务器',exact:true}).waitFor();
    await nav(b.page,'首页').click();
    await tile(b.page,'GitHub 工作台').waitFor();
    await b.page.setViewportSize({width:1440,height:900});
    await b.page.screenshot({path:path.join(h.root,'output/playwright/home.png')});
    await b.page.setViewportSize({width:1024,height:768});
    assert.equal(await b.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await a.page.getByLabel('搜索引擎').selectOption('bing');
    await a.page.waitForFunction(async()=> (await chrome.storage.local.get('homeSearchEngine')).homeSearchEngine==='bing');
    await a.page.reload();
    await a.page.waitForFunction(()=>document.querySelector('.home-search select')?.value==='bing');
    await a.ctx.route('https://www.bing.com/search?**',route=>route.fulfill({body:'搜索测试'}));
    await a.page.getByLabel('搜索关键词').fill('我的测试 & 文档');
    await Promise.all([a.page.waitForURL('https://www.bing.com/search?**'),nav(a.page,'搜索').click()]);
    assert.equal(new URL(a.page.url()).searchParams.get('q'),'我的测试 & 文档');
    assert.deepEqual(h.errors,[]);
    console.log('PASS 首页时钟、搜索、收藏夹、返回首页、浅色白底、旧尺寸兼容与双资料管理同步');
  } finally {await h.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
