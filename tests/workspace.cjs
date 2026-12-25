/* 只在隔离浏览器与临时数据库内构造示例，验证实际扩展在桌面尺寸和深浅色下的操作。 */
const {harness}=require('./harness.cjs');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
  const h=await harness();
  try{
    const {page:p,ctx}=await h.browser('workspace');
    const click=name=>p.getByRole('button',{name,exact:true}).click();
    const snap=async name=>{
      await p.evaluate(()=>document.fonts.ready);
      await p.screenshot({path:path.join(h.root,'output/playwright', 'ui-'+name+'.png'),animations:'disabled'});
    };
    await p.setViewportSize({width:1280,height:800});
    await p.emulateMedia({colorScheme:'light'});
    const centered=()=>p.locator('.home-grid').evaluate(grid=>{
      const left=grid.firstElementChild.getBoundingClientRect().left;
      const right=grid.lastElementChild.getBoundingClientRect().right;
      return Math.abs((left+right)-innerWidth)<3;
    });
    await p.locator('.home-grid button').first().waitFor();
    assert.ok(await centered(),'未登录快捷方式居中');
    await click('订阅账本');await click('前往设置');
    await p.getByRole('heading',{name:'连接你的云端'}).waitFor();
    await h.login(p);
    // 验证桌面导航与设置只包含通用功能。
    assert.deepEqual(await p.locator('.cloud-nav button').allTextContents(),['首页','标签页','订阅账本','服务器']);
    assert.equal(await p.locator('.settings-grid>section').count(),3);
    await snap('01-settings');
    const add=(kind,data)=>h.api(p,'/records/'+kind,'POST',{data});
    for(const [name,url,color] of [['ChatGPT','chatgpt.com','green'],['GitHub','github.com','slate'],['飞书','feishu.cn','blue'],['YouTube','youtube.com','red']]){
      await add('shortcuts',{name,url:'https://'+url,color});
    }
    await p.evaluate(async()=>{
      const root=(await chrome.bookmarks.getTree())[0].children.find(f=>!f.url);
      for(const [name,urls] of [['常用工具',['chatgpt.com','github.com','figma.com']],['开发文档',['developer.chrome.com','developer.mozilla.org']],['设计灵感',['dribbble.com','behance.net']]]){
        const dir=await chrome.bookmarks.create({parentId:root.id,title:name});
        for(const host of urls)await chrome.bookmarks.create({parentId:dir.id,title:host.split('.')[0],url:'https://'+host});
      }
    });
    await click('首页');await p.getByRole('link',{name:'ChatGPT'}).waitFor();await snap('02-home');
    assert.ok(await centered(),'整排快捷方式居中');
    await click('添加网址');await p.getByLabel('名称',{exact:true}).fill('示例');
    await p.getByLabel('网址',{exact:true}).fill('example.org');
    await p.getByLabel('图标颜色',{exact:true}).selectOption('red');
    await p.locator('.shortcut-preview [data-color=red]').waitFor();
    await p.getByLabel('图标颜色',{exact:true}).focus();
    assert.equal(await p.getByLabel('网址',{exact:true}).inputValue(),'https://example.org');
    await click('取消');
    await click('收藏夹');await p.getByLabel('搜索本机书签').waitFor();await snap('03-bookmarks');await click('关闭收藏夹');
    for(const [name,category,currency,amount,paidCents,days,cycle] of [
      ['ChatGPT Plus','AI 工具','USD',20,24000,3,'monthly'],['云服务器 · 节点 B','云服务','CNY',388,77600,75,'yearly'],['X Premium','社交','USD',8,9600,12,'monthly'],
      ['阿里云盘','存储','CNY',25,30000,24,'monthly'],['在线课程','学习','USD',12,7200,5,'monthly'],['视频会员','娱乐','CNY',138,null,130,'yearly']]){
      const due=new Date(Date.now()+days*86400000).toISOString().slice(0,10);
      await add('subscriptions',{name,category,currency,amount,paidCents,cycle,due,autoRenew:days===3});
    }
    await click('订阅账本');await p.getByText('ChatGPT Plus',{exact:true}).waitFor();await snap('04-ledger');
    await p.keyboard.press('/');
    const find=p.locator('.list-search input');
    assert.ok(await find.evaluate(el=>el===document.activeElement));
    await find.fill('未匹配');await p.getByText(/没有匹配的订阅/).waitFor();
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await click('清空筛选');
    assert.equal(await p.locator('.ledger-grid article').count(),6);
    await p.getByLabel('到期筛选').selectOption('missing');
    assert.equal(await p.locator('.ledger-grid article').count(),1);
    await click('清空筛选');
    await click('＋ 新增');await snap('05-editor');
    const days=p.getByLabel('自定义周期（天）');
    assert.equal(await days.isVisible(),false);
    await p.getByLabel('付费周期').selectOption('days');
    assert.ok(await days.isVisible());
    await days.fill('0');
    await p.getByLabel('付费周期').selectOption('monthly');
    assert.ok(await days.isDisabled());
    await p.setViewportSize({width:900,height:580});
    const save=p.getByRole('button',{name:'保存',exact:true});
    const box=await save.boundingBox();
    assert.ok(box.y+box.height<=580);
    await click('取消');await p.setViewportSize({width:1280,height:800});
    // 模拟监控数据并核对打开服务器页时只读取服务器记录。
    const requests=[];
    p.on('request',req=>{if(req.url().startsWith(h.base+'/api/'))requests.push(new URL(req.url()).pathname);});
    await p.route(h.base+'/api/records/servers',route=>route.fulfill({json:{items:['节点 A','节点 B'].map((name,i)=>({id:'test'+i,version:1,data:{name,group:'云服务器'},received:Date.now()/1000,networkRates:{rx:3700,tx:1500},metrics:{sampledAt:Date.now()/1000,cpu:i?12:36,memoryTotal:4294967296,memoryUsed:2300000000,diskTotal:50000000000,diskUsed:i?42500000000:12500000000,rxBytes:23950000000,txBytes:12670000000,uptime:345600,networkScope:'eth0',hostSpecs:{cpuModel:'Intel Xeon Platinum',logicalCpus:4,os:'Ubuntu 24.04 LTS',architecture:'x86_64',kernel:'6.8.0'}}}))}}));
    await click('服务器');await p.locator('.server-card').first().waitFor();assert.deepEqual(requests,['/api/records/servers']);await snap('06-servers');
    await p.locator('.server-menu summary').first().click();
    await p.keyboard.press('Escape');assert.equal(await p.locator('.server-menu[open]').count(),0);
    await find.fill('ubuntu');assert.equal(await p.locator('.server-card').count(),2);
    await ctx.route('https://*.invalid/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>项目开发文档</title>'}));
    for(const host of ['docs','work','docs']){const t=await ctx.newPage();await t.goto('https://'+host+'.invalid/'+ctx.pages().length);}
    await p.bringToFront();await p.reload();await click('标签页');await p.locator('[data-action="defer-single-tab"]').first().waitFor();await snap('07-tabs');
    await p.emulateMedia({colorScheme:'dark'});await click('首页');await p.getByRole('link',{name:'ChatGPT'}).waitFor();await snap('08-dark');
    // 验证有大量快捷方式时底栏仍不压住最后一项，切到管理页顶部也能直接返回。
    for(let i=0;i<11;i++)await add('shortcuts',{name:'工具 '+i,url:'https://example.org/'+i});
    for(const width of [850,1024,1440]){
      await p.setViewportSize({width,height:650});
      await click('订阅账本');await p.locator('.ledger-grid').waitFor();
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await click('首页');await p.getByText('工具 10',{exact:true}).waitFor();
      const addTile=p.getByRole('button',{name:'添加网址',exact:true});
      await click('下一屏快捷方式');
      await p.waitForFunction(()=>document.querySelector('.home-grid').scrollTop>0);
      await click('上一屏快捷方式');
      await p.waitForFunction(()=>document.querySelector('.home-grid').scrollTop===0);
      await addTile.scrollIntoViewIfNeeded();
      assert.ok(await p.locator('.home-grid').evaluate(el=>el.scrollTop%130===0),'滚动后图标要完整显示');
      if(width===1024)await p.screenshot({path:path.join(h.root,'output/playwright/ui-many.png')});
      const tileBox=await addTile.boundingBox(),navBox=await p.locator('.cloud-nav').boundingBox();
      assert.ok(tileBox.y+tileBox.height<=navBox.y);
    }
    await ctx.route('https://example.org/**',route=>route.fulfill({body:'示例网址'}));
    await p.getByLabel('搜索关键词').fill('example.org/test');
    await Promise.all([p.waitForURL('https://example.org/test'),click('搜索')]);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 工作台展示与主题');
  }finally{await h.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
