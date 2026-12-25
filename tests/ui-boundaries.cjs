/* 在真实扩展中验证本机收藏不依赖登录、费用汇总、监控过期标识及旧请求认证竞态。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { harness } = require('./harness.cjs');

(async () => {
  const h = await harness();
  try {
    const a = await h.browser('boundaries');
    const p = a.page;
    await p.evaluate(async () => {
      const root = (await chrome.bookmarks.getTree())[0].children.find(n => !n.url);
      const folder = await chrome.bookmarks.create({ parentId: root.id, title: 'E2E 收藏' });
      await chrome.bookmarks.create({ parentId: folder.id, title: '<img id="bookmark-injected"> 文档', url: 'https://example.org/guide' });
    });
    await p.getByRole('button', { name: '收藏夹', exact: true }).click();
    await p.getByRole('link', { name: '<img id="bookmark-injected"> 文档', exact: true }).waitFor();
    assert.equal(await p.locator('#bookmark-injected').count(), 0);
    await h.login(p);
    await p.getByRole('button',{name:'首页',exact:true}).click();
    await p.getByRole('button', { name: '收藏夹', exact: true }).click();
    await p.getByPlaceholder('搜索收藏或文件夹').fill('E2E 收藏');
    await p.getByLabel('全选',{exact:true}).check();
    p.once('dialog', dialog => dialog.accept());
    await p.getByRole('button', { name: '批量导入' }).click();
    await p.locator('.cloud-notice').filter({ hasText: '导入完成' }).waitFor();
    const records = (await h.api(p, '/records/bookmarks')).items;
    assert.equal(records.length, 1);
    await h.api(p, '/records/bookmarks/' + records[0].id + '?version=1', 'DELETE');
    assert.equal(await p.evaluate(async () => (await chrome.bookmarks.search({ url: 'https://example.org/guide' })).length), 1, '云端删除不可改写原生收藏');

    await p.getByRole('button',{name:'关闭收藏夹',exact:true}).click();
    for (const data of [
      { name: '月付演示', category: '工具', currency: 'CNY', amount: 20, cycle: 'monthly', due: '2028-02-29' },
      { name: '季付演示', category: '云服务', currency: 'CNY', amount: 30, cycle: 'quarterly', due: '2026-12-31' },
      { name: '年付演示', category: '工具', currency: 'CNY', amount: 120, cycle: 'yearly' },
      { name: '一次性演示', category: '工具', currency: 'CNY', amount: 999, cycle: 'once', paidCents: 99900 },
      { name: '自定义演示', category: '代理', currency: 'USD', amount: 12, paidCents: 0, cycle: 'days', days: 30 }
    ]) await h.api(p, '/records/subscriptions', 'POST', { data });
    await p.getByRole('button', { name: '订阅账本', exact: true }).click();
    await p.getByText('CNY 40.00 / 月 · 480.00 / 年', { exact: true }).waitFor();
    await p.getByText('USD 12.17 / 月 · 146.10 / 年', { exact: true }).waitFor();
    const summary=p.locator('.cloud-summary');
    await summary.getByText('历史总投入 · CNY 999.00').waitFor();
    await summary.getByText('历史总投入 · USD 0.00').waitFor();
    await summary.getByText('3 项待补录').waitFor();
    const monthly=p.locator('.cloud-card').filter({hasText:'月付演示'});
    await monthly.getByText('补录实付').click();
    await p.getByLabel('截至今天累计实付',{exact:false}).fill('40.10');
    await p.getByText('确认保存').click();
    await summary.getByText('历史总投入 · CNY 1039.10').waitFor();
    await monthly.getByText('记一笔').click();
    await p.getByLabel('本次实付',{exact:false}).fill('0.20');
    await p.getByText('确认保存').click();
    await summary.getByText('历史总投入 · CNY 1039.30').waitFor();
    await monthly.getByText('编辑').click();
    await p.getByLabel('已停订（保留历史投入，移出预算）').check();
    await p.getByRole('button',{name:'保存',exact:true}).click();
    await summary.getByText('CNY 20.00 / 月 · 240.00 / 年').waitFor();
    await summary.getByText('历史总投入 · CNY 1039.30').waitFor();
    await p.getByLabel('分类筛选').selectOption('云服务');
    assert.equal(await p.locator('.cloud-card').count(), 1);
    await p.getByRole('heading', { name: '季付演示' }).waitFor();
    await p.getByLabel('分类筛选').selectOption('');
    await p.getByLabel('到期筛选').selectOption('unset');
    assert.equal(await p.locator('.cloud-card').count(), 3);
    await p.getByLabel('到期筛选').selectOption('');
    await p.setViewportSize({ width: 1024, height: 768 });
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await p.screenshot({ path: path.join(h.root, 'output/playwright/subscriptions-1024.png'), fullPage: true });

    const http = await h.api(p, '/records/servers', 'POST', { data: { name: '本地健康检查演示', monitorMode: 'http', checkUrl: h.base + '/api/health' } });
    await h.api(p, '/checks/' + http.id + '/refresh', 'POST');
    const metricsRecord = await h.api(p, '/records/servers', 'POST', { data: { name: '服务器指标演示', monitorMode: 'agent' } });
    const key = await h.api(p, '/agents/' + metricsRecord.id + '/token', 'POST');
    await p.evaluate(async ({ base, rid, token }) => {
      const stamp = Date.now() / 1000;
      for (const offset of [-4200, -600]) {
        const data = { schemaVersion: 1, cpu: 14.5, memoryUsed: 2147483648, memoryTotal: 8589934592, diskUsed: 10737418240, diskTotal: 53687091200, uptime: 86400 + offset, sampledAt: stamp + offset, networkScope: 'eth0', rxBytes: 10000000 + offset * 1000, txBytes: 20000000 + offset * 2000 };
        if (offset === -600) data.hostSpecs = { cpuModel: 'Demo CPU', logicalCpus: 4, os: 'Demo Linux', architecture: 'x86_64', kernel: '6.1.0' };
        const r = await fetch(base + '/api/agents/' + rid + '/report', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
        if (!r.ok) throw Error('探针测试上报失败');
      }
    }, { base: h.base, rid: metricsRecord.id, token: key.token });
    await p.getByRole('button', { name: '服务器', exact: true }).click();
    await p.getByText('平均接收速度 1.0 KB/s · 平均发送速度 2.0 KB/s', { exact: true }).waitFor();
    await p.getByText(/接口正常 · HTTP 200/).waitFor();
    await p.getByText('2 台服务器 · 每小时更新', { exact: true }).waitFor();
    await p.getByText('近期收到上报', { exact: true }).waitFor();
    const specs = p.locator('.server-specs');
    for (const value of ['Demo CPU', '4', 'Demo Linux', 'x86_64', '6.1.0', '8.6 GB', '53.7 GB']) {
      await specs.getByText(value, { exact: true }).waitFor();
    }
    assert.equal(await p.locator('.server-links').count(), 0);
    const stalePattern = h.base + '/api/records/servers';
    // 模拟后台停采后的历史快照，保留真实字段结构，仅改变检查/采样时间。
    await p.route(stalePattern, async route => {
      const response = await route.fetch(); const data = await response.json();
      for (const r of data.items) {
        if (r.check) r.check.checked -= 86400;
        if (r.metrics) r.metrics.sampledAt -= 86400;
      }
      await route.fulfill({ response, json: data });
    });
    await p.getByRole('button', { name: '刷新', exact: true }).click();
    await p.getByText(/接口状态已过期/).waitFor();
    await p.getByText('数据已过期', { exact: true }).waitFor();
    assert.equal(await p.getByText(/^接口正常/).count(), 0);
    await p.screenshot({ path: path.join(h.root, 'output/playwright/servers-1024.png'), fullPage: true });
    await p.unroute(stalePattern);
    assert.deepEqual(h.errors, []);
    console.log(JSON.stringify({ result: 'PASS', checks: ['本机收藏免登录/安全标题/导入/独立删除', '币种和周期预算', '分类及到期筛选', '1024px桌面布局', '真实HTTP健康检查', '真实探针接口网速展示', '过期状态'], errors: h.errors }));
  } finally { await h.close(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
