/* 临时数据库、测试账号和独立浏览器资料统一在此管理，测试结束只清理自身创建的资源。 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const assets = ['manifest.json', 'index.html', 'app.js', 'background.js', 'dashboard.js', 'home-store.js', 'home-search.js', 'overview.js', 'home.js', 'home.css', 'appearance.js', 'style.css', 'dashboard.css', 'icons'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function harness({ pregrant = true, origins = [], browserArgs = [] } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-out-e2e-'));
  const extensionPath = path.join(temp, 'extension');
  fs.mkdirSync(extensionPath);
  for (const name of assets) fs.cpSync(path.join(root, name), path.join(extensionPath, name), { recursive: true });
  // 仅测试副本预授予原生权限；发布包仍在用户点击时申请，避免自动化误操作系统级弹窗。
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionPath, 'manifest.json')));
  if (pregrant) {
    manifest.permissions.push('bookmarks');
    manifest.host_permissions = ['http://127.0.0.1/*', ...origins];
  }
  fs.writeFileSync(path.join(extensionPath, 'manifest.json'), JSON.stringify(manifest));
  fs.mkdirSync(path.join(root, 'output/playwright'), { recursive: true });
  const socket = net.createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const contexts = [], errors = [];
  const python = process.env.TAB_TEST_PYTHON || path.join(root, 'server/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const backend = spawn(python, ['-m', 'uvicorn', 'app:app', '--app-dir', path.join(root, 'server'), '--host', '127.0.0.1', '--port', String(port), '--no-access-log'], {
    env: { ...process.env, TAB_DATABASE: path.join(temp, 'test.db'), TAB_PASSWORD: 'local-test-password', TAB_MASTER_KEY: 'local-test-master-key-32-characters', TAB_USERNAME: 'admin', TAB_MONITOR_ALLOW_CIDRS: '127.0.0.1/32' },
    stdio: 'ignore'
  });
  let launchError;
  backend.on('error', error => { launchError = error; });
  const exited = new Promise(resolve => { backend.once('exit', resolve); backend.once('error', resolve); });
  async function close() {
    for (const context of contexts) await context.close().catch(() => {});
    if (backend.exitCode === null && !launchError) { backend.kill('SIGTERM'); await exited; }
    fs.rmSync(temp, { recursive: true, force: true });
  }
  try {
    let ready = false;
    for (let i = 0; i < 150; i++) {
      if (launchError || backend.exitCode !== null) throw Error('测试后台启动失败，请先安装 server/.venv 依赖');
      try { ready = (await fetch(base + '/api/health')).ok; } catch {}
      if (ready) break;
      await pause(100);
    }
    if (!ready) throw Error('测试后台启动超时');
  } catch (error) { await close(); throw error; }
  async function browser(name) {
    const context = await chromium.launchPersistentContext(path.join(temp, name), {
      headless: process.env.HEADED !== '1',
      channel: process.env.CHROMIUM_EXECUTABLE ? undefined : 'chromium',
      executablePath: process.env.CHROMIUM_EXECUTABLE,
      // 声音保护用例单独禁用音频输出设备。避免 Playwright 的全局静音参数抑制浏览器的有声标志。
      ignoreDefaultArgs: browserArgs.includes('--disable-audio-output')
        ? ['--disable-extensions', '--mute-audio'] : ['--disable-extensions'],
      args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath, ...browserArgs],
      viewport: { width: 1440, height: 1000 }
    });
    contexts.push(context);
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto('chrome-extension://' + id + '/index.html', { waitUntil: 'domcontentloaded' });
    return { ctx: context, page, id, worker };
  }
  async function login(page) {
    if (await page.locator('.bookmarks-dialog[open]').count()) await page.getByRole('button', { name: '关闭收藏夹', exact: true }).click();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByLabel('后台地址').fill(base);
    await page.getByLabel('密码', { exact: true }).fill('local-test-password');
    await page.getByRole('button', { name: '连接并登录' }).click();
    await page.getByText('云端已连接', { exact: true }).waitFor();
  }
  async function api(page, endpoint, method = 'GET', body) {
    return page.evaluate(async ({ endpoint, method, body }) => {
      const { cloudConnection: c } = await chrome.storage.local.get('cloudConnection');
      const response = await fetch(c.url + '/api' + endpoint, { method, headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw Error('测试 API 请求失败：' + response.status);
      return result;
    }, { endpoint, method, body });
  }
  return { root, base, contexts, errors, browser, login, api, close };
}
module.exports = { harness };
