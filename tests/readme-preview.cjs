/* 生成 README 所需的示例截图，输出只写入 output，审阅后再挑选发布到 docs。
 * 所有书签、页面、监控与订阅均属一次性测试资料，扩展不访问用户的真实账号和日常浏览器。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness();
  try{
    const {page:p,ctx}=await h.browser('readme-preview');
    await p.setViewportSize({width:1280,height:800});
    await p.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});
    const click=name=>p.getByRole('button',{name,exact:true}).click();
    const snap=async name=>{
      await p.evaluate(()=>document.fonts.ready);
      await p.mouse.move(1,1);
      await p.screenshot({animations:'disabled',path:path.join(h.root,'output/playwright','preview-'+name+'.png')});
    };
    await ctx.route('https://**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<title>项目进度</title>'}));
    await p.evaluate(async()=>{
      const root=(await chrome.bookmarks.getTree())[0].children.find(b=>!b.url);
      for(const [title,links] of Object.entries({
        '工作常用':[['飞书文档','feishu.cn'],['GitHub','github.com'],['在线日历','calendar.google.com']],
        '开发文档':[['MDN Web Docs','developer.mozilla.org/zh-CN/'],['Chrome 扩展开发指南','developer.chrome.com/docs/extensions'],['TypeScript 手册','typescriptlang.org/docs/'],['React 中文文档','zh-hans.react.dev'],['Node.js API','nodejs.org/docs/latest/api/'],['GitHub 文档','docs.github.com/zh']],
        '阅读清单':[['产品周刊','example.org/news'],['设计观察','example.org/design']],
        '灵感图库':[['Pexels','pexels.com'],['Unsplash','unsplash.com']]
      })){
        const dir=await chrome.bookmarks.create({parentId:root.id,title});
        for(const [name,host]of links)await chrome.bookmarks.create({parentId:dir.id,title:name,url:'https://'+host});
      }
    });
    await click('添加网址');await p.getByLabel('名称',{exact:true}).fill('GitHub');
    await p.getByLabel('网址',{exact:true}).fill('github.com');
    await p.getByLabel('图标颜色',{exact:true}).selectOption('slate');await click('保存');
    await p.getByRole('link',{name:'GitHub'}).waitFor();
    await h.login(p);
    const add=(kind,data)=>h.api(p,'/records/'+kind,'POST',{data});
    await add('shortcuts',{name:'飞书',url:'https://www.feishu.cn/',color:'blue'});
    await add('shortcuts',{name:'YouTube',url:'https://www.youtube.com/',color:'red'});
    for(const [name,url] of [['Chrome 开发者文档','developer.chrome.com'],['GitHub 文档','docs.github.com'],['React 中文文档','zh-hans.react.dev'],['MDN Web Docs','developer.mozilla.org'],['TypeScript 手册','typescriptlang.org/docs/']]){
      await add('bookmarks',{name,url:'https://'+url,folder:'开发文档'});
    }
    for(const [name,days] of [['云存储',2],['订阅示例',4]]){
      await add('subscriptions',{name,amount:20,cycle:'monthly',due:new Date(Date.now()+days*86400000).toISOString().slice(0,10)});
    }
    const past=Date.now()/1000-5000;
    await ctx.route(h.base+'/api/records/servers',route=>route.fulfill({json:{items:[{
      id:'demo',data:{name:'演示节点',monitorMode:'agent'},metrics:{sampledAt:past},received:past
    }]}}));
    for(let i=0;i<2;i++){
      const tab=await ctx.newPage();await tab.goto('https://example.org/project');
    }
    await p.bringToFront();
    await click('首页');await p.getByRole('link',{name:'飞书'}).waitFor();
    await click('收藏夹');
    await p.locator('.library-folder').filter({hasText:'开发文档'}).click();
    await click('固定到首页');
    await p.getByRole('button',{name:'取消固定'}).waitFor();
    await click('关闭收藏夹');
    await p.locator('[data-folder-source=local]').click();
    for(const row of (await p.locator('.bookmark-row input').all()).slice(0,3))await row.check();
    await p.locator('#toast.visible').waitFor({state:'hidden'});
    await snap('bookmarks-local');
    await click('云端收藏');
    await p.locator('.library-folder').filter({hasText:'开发文档'}).click();
    await p.getByRole('link',{name:'React 中文文档'}).waitFor();
    await snap('bookmarks-cloud');
    await click('关闭收藏夹');
    await p.locator('.home-grid a').last().waitFor();
    await p.waitForFunction(()=>document.querySelectorAll('.nav-count').length===3);
    await p.locator('#toast.visible').waitFor({state:'hidden'});
    await snap('home');await click('管理快捷方式');await snap('shortcuts');await click('关闭');
    await p.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
    await snap('home-dark');
    assert.deepEqual(h.errors,[]);
    console.log('PASS README 首页、深色主题、导航提醒、混合快捷方式及双来源书签截图');
  }finally{await h.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
