/* 覆盖固定本机目录、云端同名目录和展开直属网页。所有批量打开的网页都由本机临时站点提供。 */
const assert=require('node:assert/strict');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness();
  // 扩展创建的后台标签可能早于浏览器测试框架的请求拦截，使用真正的本机站点消除这个时间差。
  const site=require('node:http').createServer((req,res)=>res.end('<title>example</title>'));
  try {
    await new Promise((resolve,reject)=>{site.on('error',reject);site.listen(0,'127.0.0.1',resolve);});
    const base='http://127.0.0.1:'+site.address().port+'/';
    const {page:p}=await h.browser('folders');
    const click=name=>p.getByRole('button',{name,exact:true}).click();
    const library=p.locator('.bookmarks-dialog');
    const localPin=p.locator('[data-folder-source=local]');
    const cloudPin=p.locator('[data-folder-source=cloud]');
    const openPages=()=>p.evaluate(async base=>(await chrome.tabs.query({})).filter(t=>t.url.startsWith(base)).map(t=>t.url),base);
    await p.setViewportSize({width:1280,height:800});
    await p.emulateMedia({colorScheme:'light'});
    const folder=await p.evaluate(async base=>{
      const root=(await chrome.bookmarks.getTree())[0].children.find(node=>!node.url);
      const entry=(parentId,title,url)=>chrome.bookmarks.create({parentId,title,url});
      const dir=await entry(root.id,'设计资料');
      const child=await entry(dir.id,'设计归档');
      await entry(child.id,'历史案例',base+'hidden');
      await entry(dir.id,'设计规范',base+'design');
      await entry(dir.id,'设计规范副本',base+'design');
      await entry(dir.id,'资源清单',base+'resources');
      await entry(dir.id,'书签程序','javascript:alert(1)');
      return dir.id;
    },base);
    await click('收藏夹');
    await library.getByRole('button',{name:/设计资料 4/}).click();
    await click('固定到首页');
    await library.getByRole('button',{name:'取消固定'}).waitFor();
    await click('关闭收藏夹');
    await localPin.waitFor();
    await p.reload();
    await localPin.click();
    await library.locator('.bookmark-row').first().waitFor();
    assert.equal(await library.locator('.bookmark-row').count(),4);
    assert.equal(await library.getByText('历史案例',{exact:true}).count(),0);
    await click('打开本组 (2)');
    await library.getByText('已在后台打开 2 个网址').waitFor();
    await p.waitForFunction(async base=> (await chrome.tabs.query({})).filter(t=>t.url.startsWith(base) && t.status==='complete').length===2,base);
    assert.deepEqual((await openPages()).sort(),[base+'design',base+'resources']);
    await library.getByLabel('搜索本机书签').fill('资源');
    await click('打开匹配项 (1)');
    await library.getByText('已在后台打开 1 个网址').waitFor();
    await click('关闭收藏夹');
    await p.evaluate(id=>chrome.bookmarks.update(id,{title:'项目资料'}),folder);
    await localPin.filter({hasText:'项目资料'}).waitFor();
    await h.login(p);
    for (const [name,dir] of [['用研报告','项目资料'],['排期表','项目资料 / 计划'],['外部案例','其他 / 项目资料']]) {
      await h.api(p,'/records/bookmarks','POST',{data:{name,folder:dir,url:base+encodeURIComponent(name)}});
    }
    await click('首页');await click('收藏夹');await click('云端收藏');
    await library.getByRole('button',{name:'项目资料',exact:true}).click();
    await click('固定到首页');await library.getByRole('button',{name:'取消固定'}).waitFor();
    await click('关闭收藏夹');
    await cloudPin.waitFor();
    await p.reload();
    await cloudPin.click();
    await library.getByText('用研报告',{exact:true}).waitFor();
    assert.equal(await library.locator('.bookmark-row').count(),1);
    assert.equal(await library.getByRole('button',{name:'云端收藏'}).getAttribute('aria-pressed'),'true');
    await click('关闭收藏夹');
    await localPin.click();
    await library.getByText('设计规范',{exact:true}).waitFor();
    assert.equal(await library.locator('.bookmark-row').count(),4);
    await click('取消固定');
    await library.getByRole('button',{name:'固定到首页'}).waitFor();
    await click('关闭收藏夹');
    await localPin.waitFor({state:'hidden'});
    assert.equal(await p.evaluate(async id=>(await chrome.bookmarks.getChildren(id)).length,folder),5);
    await click('设置');await click('退出当前设备');
    await p.getByText('连接你的云端',{exact:true}).waitFor();
    await click('首页');
    assert.equal(await cloudPin.count(),0);
    assert.equal(await p.evaluate(async()=>Object.keys(await chrome.storage.local.get(null)).filter(k=>k.startsWith('cloudCache:')).length),0);
    assert.deepEqual(h.errors,[]);
    console.log('PASS 双来源固定、同名目录隔离、直属网页去重打开、筛选、重命名、取消固定、退出清理');
  }finally{await h.close();site.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
