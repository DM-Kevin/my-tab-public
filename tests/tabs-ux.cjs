/* 使用独立的 Chromium 资料，所有网页均由本机拦截响应，不访问真实网站和日常标签。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const {harness} = require('./harness.cjs');
(async () => {
  const h = await harness();
  try {
    const {ctx, page} = await h.browser('tabs-ux');
    const pages = [
      ['github.com/', 'GitHub'], ['github.com/dev/spec', '产品需求与评审清单'],
      ['github.com/dev/notes', '设计规范与组件库'], ['github.com/dev/notes', '设计规范与组件库'],
      ['docs.example.org/today', '团队周会纪要'], ['docs.example.org/plan', '项目排期与任务分配'],
      ['news.example.com/article', '本周科技要闻'], ['calendar.google.com/week', '我的日历'],
      ['docs.example.org/hold', '稍后阅读的文档']
    ];
    await ctx.route('https://**/*', route => {
      const address = route.request().url().slice(8);
      const entry = pages.find(([url]) => url === address);
      return entry ? route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>'+entry[1]+'</title>'}) : route.abort();
    });
    for (const [url] of pages) {
      const tab = await ctx.newPage();
      await tab.goto('https://'+url);
    }
    // 示例中的日历长期固定，截图和计数都应能区分打开页数与可批量关闭页数。
    await page.evaluate(async () => {
      const calendar = (await chrome.tabs.query({})).find(t => t.url === 'https://calendar.google.com/week');
      await chrome.tabs.update(calendar.id, {pinned:true});
    });
    await page.bringToFront();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.setViewportSize({width:1280,height:860});
    await page.getByRole('button',{name:'标签页',exact:true}).click();
    await page.locator('[data-action="defer-single-tab"][data-tab-url$="/hold"]').click();
    await page.locator('.deferred-title').waitFor();
    await page.locator('#toast.visible').waitFor({state:'hidden'});
    await page.getByText('固定',{exact:true}).waitFor();
    assert.equal(await page.locator('#openTabsSectionCount').innerText(),'8 页 · 5 组 · 已保护 1 页');
    assert.equal(await page.locator('[data-action="close-all-open-tabs"]').innerText(),'全部关闭 (7)');
    await page.screenshot({animations:'disabled',path:path.join(h.root,'output/playwright/tabs-ux.png')});
    const search = page.getByRole('searchbox',{name:'搜索已打开的标签页'});
    await search.fill('找不到这个标题');
    await page.getByText('没有匹配的标签页').waitFor();
    await page.getByRole('button',{name:'清空搜索'}).click();
    assert.ok(await search.evaluate(el => el === document.activeElement));
    await search.fill('DOCS.EXAMPLE');
    assert.equal(await page.locator('.mission-card').count(),1);
    await search.press('Escape');
    assert.equal(await search.inputValue(),'');
    await search.fill('设计规范');
    await page.locator('[data-action="close-single-tab"]').click();
    await page.getByText('已关闭 1 个标签页',{exact:true}).waitFor();
    assert.equal(await page.locator('.chip-dupe-badge').count(),0);
    assert.equal(await page.locator('.chip-text').count(),1);
    await page.locator('[data-action="close-domain-tabs"]').click();
    await page.getByText('没有匹配的标签页').waitFor();
    await search.press('Escape');
    // 在搜索结果中关闭本组，只允许操作搜索匹配项，不能连带关闭同域名的首页与其他页面。
    const urls = await page.evaluate(async () => (await chrome.tabs.query({})).map(t => t.url));
    assert.ok(urls.includes('https://github.com/'));
    assert.ok(urls.includes('https://github.com/dev/spec'));
    assert.ok(!urls.includes('https://github.com/dev/notes'));
    await page.locator('.deferred-checkbox').check();
    await page.locator('#archiveToggle').click();
    await page.locator('#archiveSearch').fill('文');
    await page.locator('.archive-item-title').waitFor();
    await page.locator('#archiveSearch').fill('无');
    await page.getByText('没有匹配的归档').waitFor();
    await page.setViewportSize({width:850,height:620});
    await page.emulateMedia({colorScheme:'dark'});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#toast.visible').waitFor({state:'hidden'});
    await page.screenshot({animations:'disabled',path:path.join(h.root,'output/playwright/tabs-ux-dark.png')});
    // 批量关闭要先确认，取消后仍保留所有匹配页。接受后只关搜索结果内的两页。
    await search.fill('DOCS.EXAMPLE');
    const batch = page.getByRole('button',{name:'关闭匹配项 (2)'});
    page.once('dialog', d => d.dismiss());
    await batch.click();
    assert.equal(await page.locator('.chip-text').count(),2);
    page.once('dialog', d => d.accept());
    await batch.click();
    await page.getByText('没有匹配的标签页').waitFor();
    await search.press('Escape');
    await page.locator('[data-action="focus-tab"][data-tab-url$="/spec"]').waitFor();
    assert.equal(await page.locator('[data-tab-url*="docs.example.org"]').count(),0);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 标签页标题与域名筛选、清空与焦点、重复项计数、筛选关闭范围、归档、窄屏深色布局');
  } finally { await h.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
