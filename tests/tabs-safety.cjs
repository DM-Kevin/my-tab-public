/* 三个真实 Chromium 窗口演练批量关闭。网页全部由本机提供，扩展只使用正式权限。
 * 只在禁用音频输出的隔离浏览器中运行，播放页额外静音。是否有声由 Chromium 自行判定。 */
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {harness} = require('./harness.cjs');

(async () => {
  const h = await harness({pregrant:false, browserArgs:['--disable-audio-output','--autoplay-policy=no-user-gesture-required']});
  // 由扩展新建的窗口可能在 Playwright 接管之前就发出首个请求，直接使用本机临时站点，
  // 确保原始标签和重新打开的标签都能获得相同标题，且不会访问任何外部网站。
  const site = createServer((req,res) => {
    const title = req.url.slice(1).replace(/[^a-z-]/g,'');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<!doctype html><title>'+title+'</title>');
  });
  try {
    await new Promise((resolve,reject)=>{ site.once('error',reject); site.listen(0,'127.0.0.1',resolve); });
    const {page, ctx} = await h.browser('tabs-safety');
    const origin = 'http://127.0.0.1:'+site.address().port+'/';
    // 浏览器窗口和网页加载会分批完成。每次都等待一次完整的 tabs 查询，避免拿到加载中的新标签。
    const query = () => page.evaluate(async origin => (await chrome.tabs.query({})).filter(t => t.url.startsWith(origin)), origin);
    async function waitTabs(test, message) {
      const until = Date.now()+10000;
      do {
        const tabs = await query();
        if (test(tabs)) return tabs;
        await new Promise(resolve=>setTimeout(resolve,50));
      } while (Date.now()<until);
      assert.fail(message);
    }
    const waitCount = count => waitTabs(tabs => tabs.length===count && tabs.every(t=>t.status==='complete'),
      '等待 '+count+' 个测试标签加载完成超时');

    const player = await ctx.newPage();
    await player.goto(origin+'audio');
    await player.bringToFront();
    const playerId = await page.evaluate(async url => {
      const audio = (await chrome.tabs.query({})).find(t => t.url===url);
      await chrome.tabs.update(audio.id, {muted:true});
      return audio.id;
    }, origin+'audio');
    assert.ok((await query()).find(t=>t.id===playerId).mutedInfo.muted);
    await player.evaluate(async () => {
      // 持续生成一小段本地随机噪声，不使用外部音频，不修改系统音量。
      const audio = window.testAudio = new AudioContext();
      await audio.resume();
      const buffer = audio.createBuffer(1, 2048, audio.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i=0; i<samples.length; i++) samples[i] = (Math.random()-0.5)*0.2;
      const signal = audio.createBufferSource();
      signal.buffer = buffer;
      signal.loop = true;
      signal.connect(audio.destination);
      signal.start();
    });
    await waitTabs(tabs=>tabs.some(t=>t.id===playerId && t.audible), '等待 Chromium 标记播放标签超时');
    // 将普通副本放在音频页前面。仅按网址保留第一份的错误去重逻辑会把有声页关掉。
    const ids = await page.evaluate(async origin => {
      const main = (await chrome.tabs.getCurrent()).windowId;
      const create = (name, pinned=false) => chrome.tabs.create({windowId:main, url:origin+name, active:false, pinned});
      const fixed = await create('pinned', true);
      await create('pinned');
      await chrome.tabs.create({windowId:main, url:origin+'audio', index:1, active:false});
      await create('task-a');
      await create('other');
      const second = await chrome.windows.create({url:origin+'task-b', focused:false});
      const fixedB = await chrome.tabs.create({windowId:second.id, url:origin+'keep-b', active:false, pinned:true});
      // 第三个窗口仅有一个网页，全部关闭后窗口本身会消失。
      const third = await chrome.windows.create({url:origin+'task-c', focused:false});
      return {main, fixed:fixed.id, second:second.id, fixedB:fixedB.id, third:third.id};
    }, origin);
    ids.audio = playerId;
    const protectedIds = [ids.fixed, ids.audio, ids.fixedB];
    const checkProtected = async () => {
      const tabs = await query();
      for (const id of protectedIds) assert.ok(tabs.some(t=>t.id===id), '批量操作必须保留原始固定页和有声页');
      assert.ok(tabs.find(t=>t.id===ids.audio).audible);
    };
    const urls = tabs => tabs.map(t=>t.url).sort();
    const before = await waitCount(9);
    assert.equal(before.filter(t=>t.windowId===ids.main).length,6);
    await page.bringToFront();
    await page.getByRole('button',{name:'标签页',exact:true}).click();
    const scope = page.locator('#tabWindowScope');
    const search = page.locator('#tabsSearch');
    const action = name => page.locator('[data-action="'+name+'"]');
    const batch = action('close-all-open-tabs');
    const group = action('close-domain-tabs');
    const reopen = page.getByRole('button',{name:'重新打开',exact:true}).last();
    const chip = name => page.locator('.chip-focus[data-tab-url="'+origin+name+'"]');
    await chip('task-c').waitFor();
    assert.equal(await scope.inputValue(),'all');
    assert.match(await batch.innerText(),/\(6\)/);

    // 切换窗口时保留搜索字词。其他窗口里同域且匹配搜索的页面不可混入本窗口的操作。
    await search.fill('task-');
    assert.equal(await page.locator('.chip-focus').count(),3);
    await scope.selectOption('current');
    // 切换期间面板会先清空旧范围，等目标窗口结果真正出现后再统计。
    await chip('task-a').waitFor();
    await chip('task-b').waitFor({state:'hidden'});
    assert.equal(await search.inputValue(),'task-');
    assert.equal(await page.locator('.chip-focus').count(),1);
    assert.match(await batch.innerText(),/\(1\)/);
    await search.fill('');
    await action('dedup-keep-one').click();
    await waitCount(7);
    await checkProtected();
    assert.equal((await query()).filter(t=>t.url===origin+'audio').length,1);
    await reopen.click();
    await waitCount(9);
    assert.deepEqual(urls(await query()),urls(before));

    // 本组有六页，批量仅关闭其中四页。没有可关闭的网页时，不能继续误触。
    // 新页面的 URL 和标题可能分批到达，等异步重绘完成再点击，避免误用中间帧的数量。
    await group.filter({hasText:/\(4\)/}).waitFor();
    await group.click();
    await waitCount(5);
    await checkProtected();
    assert.ok((await query()).some(t=>t.url===origin+'task-b'));
    await page.locator('[data-action="close-all-open-tabs"]:disabled').waitFor();
    assert.ok(await group.isDisabled());
    await reopen.click();
    await waitCount(9);
    await group.filter({hasText:/\(4\)/}).waitFor();
    assert.equal(await scope.inputValue(),'current');

    // 存储配额只在测试资料中占用。先让一次整组写入真实失败，确认没有关页，再释放空间重试。
    const later = action('defer-domain-tabs');
    await page.evaluate(async()=>{
      const area=chrome.storage.local;
      const remain=area.QUOTA_BYTES-await area.getBytesInUse(null);
      await area.set({testReserve:' '.repeat(remain-32)});
    });
    page.once('dialog',d=>d.accept());
    await later.click();
    await page.getByText('保存失败，未关闭任何标签页').waitFor();
    await waitCount(9);
    await page.evaluate(()=>chrome.storage.local.remove('testReserve'));
    let groupText='';
    page.once('dialog',d=>{groupText=d.message();return d.accept();});
    await later.click();
    assert.match(groupText,/4 个网址.*关闭 4 个标签页.*跳过 2 个/);
    await waitCount(5);
    await checkProtected();
    await page.waitForFunction(()=>document.querySelectorAll('.deferred-title').length===4);
    const saved = await page.evaluate(async()=>(await chrome.storage.local.get('deferred')).deferred);
    assert.equal(new Set(saved.map(r=>r.id)).size,4);
    assert.deepEqual(urls(saved),['audio','other','pinned','task-a'].map(name=>origin+name));
    await reopen.click();
    await waitCount(9);
    await group.filter({hasText:/\(4\)/}).waitFor();
    // 选择同一网址的两个普通副本再保存，已有网址不重复写入，其他关键词和窗口的标签不受影响。
    await page.evaluate(url=>chrome.tabs.create({url,active:false}),origin+'task-a');
    await waitCount(10);
    await action('refresh-open-tabs').click();
    await search.fill('task-a');
    await group.filter({hasText:/\(2\)/}).waitFor();
    page.once('dialog',d=>{groupText=d.message();return d.accept();});
    await later.click();
    assert.match(groupText,/匹配项.*1 个网址.*关闭 2 个标签页/);
    await waitCount(8);
    assert.equal(await page.locator('.deferred-title').count(),4);
    assert.ok((await query()).some(t=>t.url===origin+'task-b'));
    await reopen.click();
    await waitCount(10);
    await page.evaluate(async url=>{
      const tabs=(await chrome.tabs.query({})).filter(t=>t.url===url);
      await chrome.tabs.remove(tabs[1].id);
    },origin+'task-a');
    await waitCount(9);
    await search.fill('');

    // 跨窗口恢复时比对网址的多重集合、原窗口和保护页 ID，不能额外创建受保护页面的副本。
    await scope.selectOption('all');
    await chip('task-c').waitFor();
    let confirmText = '';
    page.once('dialog', d => { confirmText=d.message(); return d.accept(); });
    await batch.click();
    assert.match(confirmText,/所有窗口.*6 个标签页.*跳过 3 个/);
    await waitCount(3);
    await checkProtected();
    await reopen.waitFor();
    assert.ok(await page.evaluate(async id => !(await chrome.windows.getAll()).some(w=>w.id===id), ids.third));
    await reopen.click();
    await waitCount(9);
    const restored = await query();
    assert.deepEqual(urls(restored),urls(before));
    for (const windowId of [ids.main,ids.second]) {
      assert.deepEqual(urls(restored.filter(t=>t.windowId===windowId)),urls(before.filter(t=>t.windowId===windowId)));
    }
    const rebuilt = restored.find(t=>t.url===origin+'task-c').windowId;
    assert.ok(![ids.main,ids.second,ids.third].includes(rebuilt),'原窗口已关闭的网页应单独恢复在新窗口');
    await checkProtected();
    await page.bringToFront();
    await chip('keep-b').waitFor();
    // 手动逐页关闭仍然允许用户明确关闭一张固定页。
    await chip('keep-b').locator('..').locator('[data-action="close-single-tab"]').click();
    await waitCount(8);
    assert.ok(!(await query()).some(t=>t.id===ids.fixedB));
    await reopen.click();
    await waitCount(9);
    assert.ok((await query()).some(t=>t.url===origin+'keep-b' && t.pinned && t.windowId===ids.second));

    // 最后再执行一次组关闭。使用真实时间检验按钮不会沿用旧的 2.5 秒提示时长，也不会一直可点。
    await search.fill('task-');
    await group.filter({hasText:/\(3\)/}).waitFor();
    await group.click();
    await waitCount(6);
    await reopen.waitFor();
    const started = Date.now();
    await reopen.waitFor({state:'hidden',timeout:12500});
    assert.ok(Date.now()-started>=9000,'批量关闭的重新打开入口应持续约 10 秒');
    assert.deepEqual(h.errors,[]);
    console.log('PASS 多窗口筛选、原生固定和有声保护、整组稍后看与真实配额不足保护、去重、批量关闭、按窗口重新打开、单独关闭、10 秒过期');
  } finally {
    site.close();
    await h.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
