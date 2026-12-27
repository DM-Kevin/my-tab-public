/* 使用原始权限清单打开真正的 Chrome 新标签页。未授权书签、没有账号时也能完成主要本机操作。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness({pregrant:false});
  try{
    const {page:p}=await h.browser('home-unconnected');
    await p.goto('chrome://newtab/');
    const click=name=>p.getByRole('button',{name,exact:true}).click();
    const search=p.getByRole('searchbox',{name:'搜索关键词'});
    const granted=()=>p.evaluate(()=>chrome.permissions.contains({permissions:['bookmarks']}));
    await search.waitFor();
    assert.equal(await granted(),false);
    await p.setViewportSize({width:1024,height:650});
    await click('添加网址');
    await p.getByLabel('名称',{exact:true}).fill('许昌办公 · '+'很长的站点标题'.repeat(10));
    await p.getByLabel('网址',{exact:true}).fill('localhost:8080/docs');
    await click('保存');
    const link=p.locator('.home-grid a');
    await link.waitFor();
    assert.equal(await link.getAttribute('href'),'https://localhost:8080/docs');
    await p.reload();
    await link.waitFor();
    for(const [width,height,theme] of [[1280,800,'light'],[850,650,'dark'],[900,580,'light']]){
      await p.emulateMedia({colorScheme:theme});
      await p.setViewportSize({width,height});
      await search.fill('xcbg');
      await p.locator('.search-result').filter({hasText:'快捷方式'}).waitFor();
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok(await p.locator('.search-results').evaluate(el=>{
        const b=el.getBoundingClientRect();
        return b.bottom<=innerHeight&&b.x>=0&&b.right<=innerWidth&&el.scrollWidth<=el.clientWidth;
      }),'候选应保持在可视区域内');
      await p.screenshot({path:path.join(h.root,'output/playwright','local-search-'+width+'.png')});
      await search.press('Escape');
      await search.fill('');
      assert.ok(await p.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect();
        return ['.home-clock-switch','.home-grid'].every(s=>Math.abs(rect(s).left+rect(s).right-innerWidth)<4)
          && rect('.home-grid a').bottom<=rect('.cloud-nav').top
          && rect('.home-shortcuts-heading').width>=document.querySelector('.home-shortcuts-heading').scrollWidth-1;
      }),'快捷方式和页头不能溢出或被底栏遮住');
      await p.screenshot({path:path.join(h.root,'output/playwright','local-home-'+width+'.png')});
    }
    assert.equal(await granted(),false);
    await click('进入极简模式');
    await p.reload();
    await search.waitFor();
    assert.deepEqual(h.errors,[]);
    console.log('PASS 原始权限、新标签页启动、免登录本机快捷方式和搜索、无权限弹窗、长标题与暗色短窗口');
  }finally{await h.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
