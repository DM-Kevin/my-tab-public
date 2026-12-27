/* 底栏只显示需要处理的数量。读取与详情页相同的快照，不触发探针、健康检查或额外采样。 */
'use strict';
window.createMyTabOverview = function ({buttons, session, api, dueDays, serverStaleSeconds, serverRefreshSeconds}) {
  const local = chrome.storage.local;
  const freshness = {servers:serverRefreshSeconds, subscriptions:60, bookmarks:60};
  const cacheKey = (user, kind) => 'cloudCache:' + user.url + ':' + user.username + ':' + kind;
  const matches = user => user.token && session().token === user.token && session().url === user.url;
  let snapshots = {}, tabTimer, tabRun = 0;
  function badge(key, count, description, muted=false) {
    const item = buttons[key];
    let mark = item.querySelector('.nav-count');
    if (!count) {
      mark?.remove();
      item.removeAttribute('aria-description');
      item.removeAttribute('title');
      return;
    }
    if (!mark) {
      mark = document.createElement('span');
      mark.className = 'nav-count';
      mark.setAttribute('aria-hidden','true');
      item.append(mark);
    }
    mark.classList.toggle('outdated', muted);
    mark.textContent = count > 99 ? '99+' : String(count);
    item.title = description;
    item.setAttribute('aria-description',description);
  }
  function draw() {
    const subs = snapshots.subscriptions?.items || [];
    const soon = subs.filter(({data}) => {
      const days = dueDays(data.due);
      return !data.archived && days !== null && days >= 0 && days <= 7;
    }).length;
    badge('subscriptions',soon,'今天至未来 7 天内到期 '+soon+' 项');
    const now = Date.now()/1000;
    const stale = value => !value || now - value > serverStaleSeconds;
    let failed = 0, expired = 0;
    for (const {data,check,metrics,received} of snapshots.servers?.items || []) {
      // 未开始采集的主机没有上一次状态。HTTP、JSON 和探针各自只检查适用的时间戳。
      const mode = data.monitorMode || 'agent';
      const checked = mode !== 'agent' && check;
      if (checked && !stale(check.checked) && check.ok === false) failed++;
      else if ((checked && stale(check.checked)) ||
        (mode !== 'http' && (metrics || received) && (stale(received) || stale(metrics?.sampledAt)))) expired++;
    }
    badge('servers',failed+expired,'检查异常 '+failed+' 台，数据过期 '+expired+' 台',failed === 0);
  }

  async function duplicates() {
    const run = ++tabRun;
    if (document.hidden) return;
    const tabs = await chrome.tabs.query({});
    if (run !== tabRun) return;
    // 与去重按钮共用保护规则，只统计能安全移除的重复副本，不重复计算工作台本身。
    const web = tabs.filter(tab => /^(https?|file):/i.test(tab.url));
    const count = batchTargets(web,true).length;
    badge('tabs',count,'所有窗口可去重 '+count+' 页');
  }
  function queueTabs() {
    clearTimeout(tabTimer);
    if (!document.hidden) tabTimer = setTimeout(() => duplicates().catch(()=>{}),120);
  }
  chrome.tabs.onCreated.addListener(queueTabs);
  chrome.tabs.onRemoved.addListener(queueTabs);
  chrome.tabs.onUpdated.addListener((id,changes) => {
    if ('url' in changes || 'pinned' in changes || 'audible' in changes) queueTabs();
  });

  function share(user, kind, snapshot) {
    if (!matches(user) || kind === 'bookmarks') return;
    snapshots[kind] = snapshot;
    draw();
  }
  async function read(kind) {
    const user = session();
    if (!user.token) return [];
    const key = cacheKey(user, kind);
    // 新标签页共享同一份快照。锁内复查时间，快速连续打开多个新标签页也只需请求一次。
    return navigator.locks.request('my-tab-preview-'+kind, async () => {
      const cached = (await local.get(key))[key];
      if (!matches(user)) return [];
      if (cached) {
        share(user,kind,cached);
        if (Date.now()-cached.time < freshness[kind]*1000) return cached.items;
      }
      try {
        const response = await api('/records/'+kind);
        if (!matches(user)) return [];
        const snapshot = {items:response.items,time:Date.now()};
        await navigator.locks.request('tab-out-cloud-session',async () => {
          const current = (await local.get('cloudConnection')).cloudConnection;
          if (!matches(user) || current?.token !== user.token || current?.url !== user.url) return;
          // 详情页可能在后台请求期间刚做过编辑，不用更早发出的预览覆盖刚更新过的列表。
          const newest = (await local.get(key))[key];
          if (newest && newest.time !== cached?.time) {
            Object.assign(snapshot,newest);
            return;
          }
          await local.set({[key]:snapshot});
        });
        share(user,kind,snapshot);
        return matches(user) ? snapshot.items : [];
      } catch (error) {
        return matches(user) && error.network && cached ? cached.items : [];
      }
    });
  }
  function refresh() {
    draw();
    queueTabs();
    if (!session().token || document.hidden || document.body.dataset.view !== 'home' ||
        document.querySelector('dialog[open]')) return;
    for (const kind of ['subscriptions','servers']) read(kind).catch(()=>{});
  }
  function reset() {
    snapshots = {};
    draw();
  }
  chrome.storage.onChanged.addListener((changes,area) => {
    const user = session();
    if (area !== 'local' || !user.token || changes.cloudConnection) return;
    for (const kind of ['subscriptions','servers']) {
      const change = changes[cacheKey(user,kind)];
      if (change) share(user,kind,change.newValue);
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); },60000);
  return {refresh,reset,cloudBooks:()=>read('bookmarks')};
};
