/* 在真实扩展资料中检查上传、系统外观切换和刷新持久化，图库联调由环境变量显式启用。 */
const assert=require('node:assert/strict');
const path=require('node:path');
const {harness}=require('./harness.cjs');
(async()=>{
  const h=await harness();
  try{
    const {page}=await h.browser('appearance');
    await page.emulateMedia({colorScheme:'light'});
    await page.getByRole('button',{name:'设置',exact:true}).click();
    await page.locator('.wallpaper-settings input[type=file]').setInputFiles(path.join(h.root,'icons/icon128.png'));
    await page.getByText('背景已保存',{exact:true}).waitFor();
    const wallpaper=()=>page.evaluate(()=>getComputedStyle(document.body,'::before').backgroundImage);
    const original=await wallpaper();
    assert.ok(original.includes('data:image/jpeg;base64,'));
    await page.emulateMedia({colorScheme:'dark'});
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body,'::before').display),'none');
    await page.reload();await page.getByRole('button',{name:'设置',exact:true}).click();
    await page.emulateMedia({colorScheme:'light'});assert.equal(await wallpaper(),original);
    if(process.env.TAB_TEST_GALLERY==='1'){
      await page.getByRole('button',{name:'浏览在线图库'}).click();
      await page.getByText('第 1 页',{exact:true}).waitFor({timeout:20000});
      const first=await page.locator('.wallpaper-choice').first().getAttribute('aria-label');
      await page.getByRole('button',{name:'下一页',exact:true}).click();
      await page.getByText('第 2 页',{exact:true}).waitFor({timeout:20000});
      assert.notEqual(await page.locator('.wallpaper-choice').first().getAttribute('aria-label'),first);
      await page.locator('.wallpaper-choice').first().click();
      await page.getByText('背景已保存',{exact:true}).waitFor({timeout:25000});
      assert.notEqual(await wallpaper(),original);
    }
    await page.getByRole('button',{name:'恢复默认背景'}).click();
    await page.waitForFunction(()=>getComputedStyle(document.body,'::before').backgroundImage==='none');
    assert.deepEqual(h.errors,[]);
    console.log('PASS 本地图片、深色隐藏、浅色恢复、刷新持久化及清除背景'+(process.env.TAB_TEST_GALLERY==='1'?'、真实公开图库选择':''));
  }finally{await h.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
