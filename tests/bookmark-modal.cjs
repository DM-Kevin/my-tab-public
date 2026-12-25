/* 收藏弹窗与列表的真实扩展验收：不依赖用户浏览器、不上传真实收藏。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{
 const h=await harness();
 try{
  const {page:p}=await h.browser('bookmark-modal');
  await p.evaluate(async()=>{
   const parent=(await chrome.bookmarks.getTree())[0].children.find(n=>!n.url);
   const folder=await chrome.bookmarks.create({parentId:parent.id,title:'开发文档'});
   const child=await chrome.bookmarks.create({parentId:folder.id,title:'项目资料'});
   const grandchild=await chrome.bookmarks.create({parentId:child.id,title:'归档资料'});
   await chrome.bookmarks.create({parentId:child.id,title:'项目书签',url:'https://example.org/project'});
   await chrome.bookmarks.create({parentId:grandchild.id,title:'归档书签',url:'https://example.org/archive'});
   await chrome.bookmarks.create({parentId:folder.id,title:'示例文档',url:'https://example.org/docs'});
   await chrome.bookmarks.create({parentId:folder.id,title:'<img id="unsafe-title"> 安全示例',url:'https://example.org/safe'});
  });
  await p.getByRole('button',{name:'收藏夹',exact:true}).click();
  const modal=p.getByRole('dialog',{name:'收藏夹',exact:true});
  await modal.waitFor();
  const localSearch=modal.getByLabel('搜索本机书签');
  await localSearch.waitFor();
  assert.equal(await localSearch.evaluate(el=>document.activeElement===el),true);
  // 真实鼠标点在列表的留白处，或从列表内拖出，都不应丢掉当前浏览状态。
  const listBox=await modal.locator('.bookmark-list').boundingBox();
  const inside=[listBox.x+listBox.width/2,listBox.y+listBox.height-20];
  const outside=[12,12];
  await p.mouse.click(...inside);
  assert.ok(await modal.isVisible());
  await p.mouse.down();
  await p.mouse.move(...outside,{steps:6});
  await p.mouse.up();
  assert.ok(await modal.isVisible());
  // 点遮罩关闭，必须复用关闭按钮和 Esc 的清理流程。再次打开时仍然显示本机书签。
  await p.mouse.click(...outside);
  await modal.waitFor({state:'detached'});
  await p.getByRole('button',{name:'收藏夹',exact:true}).click();
  await localSearch.waitFor();
  // 无账号仍能本机搜索，来源切换有明确登录入口，切回后不会丢失已选项。
  await modal.getByLabel('选择 项目书签').check();
  await modal.getByRole('button',{name:'云端收藏',exact:true}).click();
  await modal.getByRole('button',{name:'前往设置登录'}).waitFor();
  await modal.getByRole('button',{name:'查看本机收藏'}).click();
  assert.equal(await modal.getByLabel('选择 项目书签').isChecked(),true);
  await modal.getByRole('button',{name:'取消选择'}).click();
  assert.equal(await modal.locator('.bookmark-row input:checked').count(),0);
  // 文件夹支持方向键导航，搜索无结果时可以扩大到全部书签，再一键清除。
  await modal.getByRole('button',{name:/开发文档/}).click();
  await p.keyboard.press('ArrowDown');
  assert.deepEqual(await modal.locator('.bookmark-title').allTextContents(),['项目书签']);
  await p.keyboard.press('/');
  assert.equal(await localSearch.evaluate(el=>document.activeElement===el),true);
  await localSearch.fill('归档书签');
  await modal.getByText('没有匹配的书签').waitFor();
  await modal.getByRole('button',{name:'在全部书签中搜索'}).click();
  assert.deepEqual(await modal.locator('.bookmark-title').allTextContents(),['归档书签']);
  await modal.getByRole('button',{name:'清除搜索'}).click();
  assert.equal(await modal.locator('.bookmark-title').count(),4);
  await modal.getByRole('button',{name:/开发文档/}).click();
  assert.equal(await modal.locator('ul.bookmark-list > li.bookmark-row').count(),2);
  assert.equal(await modal.locator('.cloud-grid,.cloud-card,#unsafe-title').count(),0);
  await modal.getByPlaceholder('搜索收藏或文件夹').fill('示例文档');
  assert.equal(await modal.locator('li.bookmark-row').count(),1);
  await modal.getByPlaceholder('搜索收藏或文件夹').fill('');
  for(const [folder,title] of [['项目资料','项目书签'],['归档资料','归档书签']]){
   const dir=modal.getByRole('button',{name:new RegExp(folder)});
   assert.equal(await dir.locator('small').textContent(),'1');
   await dir.click();
   assert.deepEqual(await modal.locator('.bookmark-row .bookmark-title').allTextContents(),[title]);
  }
  await modal.getByRole('button',{name:/全部书签/}).click();
  assert.equal(await modal.locator('li.bookmark-row').count(),4);
  await modal.getByRole('button',{name:/开发文档/}).click();
  assert.equal(await modal.getByRole('button',{name:/开发文档/}).locator('small').textContent(),'2');
  await p.screenshot({path:path.join(h.root,'output/playwright/local-bookmarks.png')});
  await p.keyboard.press('Escape');await modal.waitFor({state:'detached'});
  await h.login(p);
  await h.api(p,'/records/bookmarks','POST',{data:{name:'云端归档',url:'https://example.com/archive',folder:'工作 / 项目 / 归档'}});
  await p.getByRole('button',{name:'首页',exact:true}).click();
  await p.getByRole('button',{name:'收藏夹',exact:true}).click();
  await modal.getByRole('button',{name:'云端收藏',exact:true}).click();
  await modal.getByRole('button',{name:'＋ 新增'}).click();
  const editor=p.getByRole('dialog',{name:'新增记录',exact:true});
  await editor.getByLabel('名称',{exact:true}).fill('云端收藏示例');
  // 编辑弹窗在最上层时，点击其外部不能误关底下的收藏夹或丢失未保存内容。
  await p.mouse.click(...outside);
  assert.equal(await editor.getByLabel('名称',{exact:true}).inputValue(),'云端收藏示例');
  assert.ok(await modal.isVisible());
  await editor.getByLabel('收藏网址').fill('https://example.com/cloud');
  await editor.getByLabel('文件夹',{exact:true}).fill('工作 / 项目');
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await editor.waitFor({state:'detached'});
  await modal.getByRole('link',{name:'云端收藏示例',exact:true}).waitFor();
  const cloudParent=modal.getByRole('button',{name:'工作',exact:true});
  await cloudParent.click();
  assert.equal(await modal.locator('li.bookmark-row').count(),0);
  assert.equal(await cloudParent.locator('small').textContent(),'0');
  await modal.getByRole('button',{name:'工作 / 项目 / 归档',exact:true}).click();
  assert.deepEqual(await modal.locator('.bookmark-row .bookmark-title').allTextContents(),['云端归档']);
  await modal.getByRole('button',{name:'工作 / 项目',exact:true}).click();
  assert.deepEqual(await modal.locator('.bookmark-row .bookmark-title').allTextContents(),['云端收藏示例']);
  await modal.getByPlaceholder('搜索云端收藏').fill('无匹配文本');
  await modal.getByText('没有匹配的书签').waitFor();
  await modal.getByRole('button',{name:'清除搜索'}).click();
  await modal.getByRole('button',{name:'＋ 新增'}).click();
  assert.equal(await editor.getByLabel('文件夹',{exact:true}).inputValue(),'工作 / 项目');
  await p.keyboard.press('Escape');await editor.waitFor({state:'detached'});
  await modal.getByRole('button',{name:'编辑',exact:true}).click();
  const edit=p.getByRole('dialog',{name:'编辑记录',exact:true});
  await edit.getByLabel('名称',{exact:true}).fill('已编辑收藏');
  await edit.getByRole('button',{name:'保存',exact:true}).click();
  await modal.getByRole('link',{name:'已编辑收藏',exact:true}).waitFor();
  await p.setViewportSize({width:1024,height:768});
  assert.equal(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await p.screenshot({path:path.join(h.root,'output/playwright/bookmarks-modal.png'),fullPage:true});
  // 窄窗口配合长目录及指定导入路径，工具栏应换行，目录名可以省略，但完整路径保存在提示中。
  await p.evaluate(async()=>{
    const root=(await chrome.bookmarks.getTree())[0].children.find(n=>!n.url);
    const folder=await chrome.bookmarks.create({parentId:root.id,title:'长名称目录'.repeat(20)});
    await chrome.bookmarks.create({parentId:folder.id,title:'手册'.repeat(32),url:'https://example.org/book'});
  });
  await p.emulateMedia({colorScheme:'dark'});
  await modal.getByRole('button',{name:'查看本机收藏'}).click();
  await modal.getByRole('button',{name:/长名称目录/}).click();
  await modal.getByLabel('全选',{exact:true}).check();
  await modal.getByLabel('导入位置').selectOption('custom');
  await modal.getByLabel('云端文件夹名称').waitFor();
  assert.ok((await modal.locator('.library-path').getAttribute('title')).includes('长名称目录'.repeat(20)));
  assert.equal(await modal.evaluate(el=>[el,...el.querySelectorAll('.library-tools,.library-folders,.bookmark-list')].every(node=>node.scrollWidth<=node.clientWidth)),true);
  await p.screenshot({path:path.join(h.root,'output/playwright/bookmarks-dark.png')});
  await p.emulateMedia({colorScheme:'light'});
  await modal.getByRole('button',{name:'关闭收藏夹',exact:true}).click();
  await modal.waitFor({state:'detached'});
  await p.getByRole('heading',{name:'云端快捷方式',exact:true}).waitFor();
  // 保存响应迟到时，连续 ESC 关闭两个弹窗，不能把收藏内容写回已恢复的首页。
  let releasePost,releaseRestore,postStarted,restoreStarted;
  const postGate=new Promise(r=>releasePost=r),restoreGate=new Promise(r=>releaseRestore=r);
  const postReady=new Promise(r=>postStarted=r),restoreReady=new Promise(r=>restoreStarted=r);
  await p.route(h.base+'/api/records/bookmarks',async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();postStarted();await postGate;await route.fulfill({response});
  });
  await p.getByRole('button',{name:'收藏夹',exact:true}).click();
  await modal.getByRole('button',{name:'云端收藏',exact:true}).click();
  await modal.getByRole('button',{name:'＋ 新增'}).click();
  const lateEditor=p.getByRole('dialog',{name:'新增记录',exact:true});
  await lateEditor.getByLabel('名称',{exact:true}).fill('延迟保存');
  await lateEditor.getByLabel('收藏网址').fill('https://example.org/late');
  await lateEditor.getByRole('button',{name:'保存',exact:true}).click();await postReady;
  await p.route(h.base+'/api/records/shortcuts',async route=>{
   const response=await route.fetch();restoreStarted();await restoreGate;await route.fulfill({response});
  });
  await p.keyboard.press('Escape');await lateEditor.waitFor({state:'detached'});
  await p.keyboard.press('Escape');await modal.waitFor({state:'detached'});await restoreReady;
  releasePost();await p.waitForTimeout(200);releaseRestore();
  await p.getByRole('heading',{name:'云端快捷方式',exact:true}).waitFor();
  assert.equal(await p.getByRole('heading',{name:'云端收藏',exact:true}).count(),0);
  await p.unroute(h.base+'/api/records/bookmarks');await p.unroute(h.base+'/api/records/shortcuts');
  // 远程撤销在收藏弹窗中发生时，弹窗与旧账号列表必须一起清除。
  await p.getByRole('button',{name:'收藏夹',exact:true}).click();
  await modal.getByRole('button',{name:'云端收藏',exact:true}).click();
  await modal.getByRole('link',{name:'已编辑收藏',exact:true}).waitFor();
  await h.api(p,'/logout','POST');
  await modal.getByRole('button',{name:'刷新',exact:true}).click();
  await modal.waitFor({state:'detached'});
  await p.getByRole('heading',{name:'连接你的云端',exact:true}).waitFor();
  assert.equal(await p.getByRole('link',{name:'已编辑收藏',exact:true}).count(),0);
  assert.deepEqual(h.errors,[]);
  console.log(JSON.stringify({result:'PASS',checks:['收藏弹窗/列表','遮罩关闭和拖动保护','本机搜索/安全文字','嵌套编辑/保存','文件夹筛选','关闭恢复原页面','1024px布局','弹窗内会话撤销','方向键和快捷搜索','来源切换保留勾选','搜索范围放宽和清除','新增默认当前目录'],errors:h.errors}));
 }finally{await h.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
