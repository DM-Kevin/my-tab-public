/* 本地构造四类候选，在隔离资料里切换真实标签。所有外站导航都拦截后在本机返回。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const {harness} = require('./harness.cjs');

(async () => {
  const h = await harness();
  try {
    const {page,ctx} = await h.browser('search');
    const snap = name=>page.screenshot({animations:'disabled',path:path.join(h.root,'output/playwright/'+name+'.png')});
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const input=page.getByLabel('搜索关键词',{exact:true});
    const results=page.locator('.search-results');
    const choices=results.getByRole('option');
    await page.setViewportSize({width:1280,height:800});
    await page.emulateMedia({colorScheme:'light'});
    const requests=[];
    await ctx.route('https://**/*', route=>{
      requests.push(route.request().url());
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>飞书 · 项目周报</title>'});
    });
    await h.login(page);
    await h.api(page,'/records/shortcuts','POST',{data:{name:'飞书',url:'https://www.feishu.cn/'}});
    await h.api(page,'/records/shortcuts','POST',{data:{name:'GitHub',url:'https://github.com/'}});
    await h.api(page,'/records/bookmarks','POST',{data:{name:'飞书 · 设计文档',url:'https://design.example.org/',folder:'团队'}});
    await page.evaluate(async()=>{
      const root=(await chrome.bookmarks.getTree())[0].children.find(node=>!node.url);
      const entries=[
        ['飞书开放平台','https://open.feishu.cn/'],
        ['飞书项目周报','https://weekly.example.org/'],
        ['产品设计部门','https://sample.example.org/'],
        ['<button id="forged">特殊书签</button>','https://sample.example.org/test'],
        ['禁止脚本','javascript:alert(1)']
      ];
      for (const [title,url] of entries) await chrome.bookmarks.create({parentId:root.id,title,url});
    });
    const opened=await ctx.newPage();
    await opened.goto('https://weekly.example.org/');
    await page.bringToFront();
    await click('首页');
    await page.getByRole('link',{name:'飞书',exact:true}).waitFor();
    // 刻意延迟云端收藏，先用键盘选择快捷方式，再核对结果插队时所选网址没有变化。
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    await page.route(h.base+'/api/records/bookmarks',async route=>{
      const response=await route.fetch();
      await gate;
      await route.fulfill({response});
    });
    const start=requests.length;
    await page.keyboard.press('/');
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    await input.fill('fs');
    await results.getByText('快捷方式').waitFor();
    for(let i=0;i<3;i++)await input.press('ArrowDown');
    const selected=results.locator('[aria-selected=true] .result-source');
    assert.equal(await selected.textContent(),'快捷方式');
    release();
    await results.getByText('云端收藏').waitFor();
    assert.equal(await selected.textContent(),'快捷方式');
    await page.unroute(h.base+'/api/records/bookmarks');
    assert.deepEqual(await results.locator('.result-source').allTextContents(),
      ['切换到标签页','本机书签','云端收藏','快捷方式','在 Google 搜索']);
    assert.equal(requests.length,start,'输入关键词时不能向外站发起网络请求');
    await input.press('ArrowDown');
    await input.press('ArrowDown');
    assert.equal(await choices.first().getAttribute('aria-selected'),'true');
    await snap('home-search');
    await input.press('Enter');
    await opened.waitForFunction(()=>!document.hidden);
    assert.equal(await page.evaluate(async()=> (await chrome.tabs.query({url:'https://weekly.example.org/'})).length),1);
    await page.bringToFront();
    await input.fill('cpsj');
    await results.getByText('本机书签').waitFor();
    await input.press('Escape');
    assert.ok(await results.isHidden());
    await input.press('ArrowDown');
    await selected.waitFor();
    assert.equal(await selected.textContent(),'本机书签');
    await input.fill('特殊书签');
    await results.getByText('本机书签').waitFor();
    assert.equal(await page.locator('#forged').count(),0);
    await input.fill('禁止脚本');
    await results.getByText('在 Google 搜索').waitFor();
    assert.equal(await choices.count(),1);
    await input.fill('gh');
    await results.getByText('快捷方式').waitFor();
    await input.press('ArrowUp');
    assert.equal(await choices.last().getAttribute('aria-selected'),'true');
    // 模拟中文输入法开始、选择候选并结束，不能把组词时的方向键带到网址列表。
    await input.dispatchEvent('compositionstart');
    await input.fill('飞书');
    assert.ok(await results.isHidden());
    await input.dispatchEvent('compositionend');
    await results.getByText('本机书签').waitFor();
    await input.press('Escape');
    await click('进入极简模式');
    await page.locator('.minimal-home').waitFor();
    for (const selector of ['.home-search','.home-shortcuts','.cloud-nav','.workspace-header','.home-date']) {
      assert.ok(await page.locator(selector).isHidden(),selector);
    }
    await snap('minimal');
    await page.keyboard.press('Escape');
    assert.ok(await input.isVisible());
    await click('进入极简模式');
    await click('退出极简模式');
    await page.getByLabel('搜索引擎').selectOption('bing');
    const original=page.url();
    for (const [cmd,host,param] of [['gh','github.com','q'],['yt','www.youtube.com','search_query'],
      ['b','www.baidu.com','wd'],['g','www.google.com','q'],['','www.bing.com','q']]) {
      const query='网页 & 设计 #1';
      await page.waitForFunction(()=>document.querySelector('.home-search select')?.value==='bing');
      await input.fill((cmd ? cmd+' ' : '')+query);
      await Promise.all([page.waitForURL('https://'+host+'/**'),input.press('Enter')]);
      assert.equal(new URL(page.url()).searchParams.get(param),query);
      await page.goto(original);
    }
    await input.fill('设计文档');
    await results.getByText('云端收藏').waitFor();
    await Promise.all([page.waitForURL('https://design.example.org/'),results.getByText('云端收藏').click()]);
    await page.goto(original);
    await input.fill('https://user:secret@example.org/');
    await input.press('Enter');
    await page.getByText(/请检查网址格式/).waitFor();
    assert.equal(page.url(),original);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 四类候选、拼音与缩写、去重切换、危险链接过滤、输入法与键盘、极简模式、四种快捷指令和默认引擎');
  } finally {await h.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
