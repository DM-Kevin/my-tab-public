/* 首页在本机保存网址、目录入口和图标顺序。云端网址继续用原记录接口，
 * 本机数据不进入定时同步。只有用户明确选择同步的单个网址才会离开浏览器。 */
'use strict';
window.createHomeStore = function ({account, api, changed, report}) {
  const local = chrome.storage.local;
  const deviceKey = 'myTabDesktop';
  const lock = 'my-tab-home-write';
  const folderKey = owner => owner && 'cloudCache:' + owner + ':folderPins';
  let desktop = {links:[], folders:[], order:[]};
  let pinned = [], resolved = [], generation = 0, owner = '';
  const getDevice = data => data[deviceKey] || {links:[], folders:[], order:[]};

  // 本机目录只存 Chrome ID，名称随重命名更新。权限撤销后不再显示旧名称，
  // 同名目录也不会被当作已删除目录的替代品。
  async function resolveFolders(folders) {
    if (!folders.length || !await chrome.permissions.contains({permissions:['bookmarks']})) return [];
    return Promise.all(folders.map(async item => {
      let node;
      try { [node] = await chrome.bookmarks.get(item.folder); } catch {}
      return {...item, name:node && !node.url ? node.title || '未命名文件夹' : '目录已移除', missing:!node || !!node.url};
    }));
  }

  async function reload() {
    const ticket = ++generation;
    const user = account();
    if (user !== owner) {
      owner = user;
      pinned = [];
      changed();
    }
    const data = await local.get([deviceKey, folderKey(user)].filter(Boolean));
    const device = getDevice(data);
    const folders = await resolveFolders(device.folders);
    if (ticket !== generation || user !== account()) return;
    desktop = device;
    resolved = folders;
    pinned = user ? data[folderKey(user)] || [] : [];
    changed();
  }
  // 锁中重新读取，避免两个新标签页互相覆盖。网络请求在锁外完成，不阻塞本机使用。
  async function change(fn) {
    await navigator.locks.request(lock, async () => {
      const device = getDevice(await local.get(deviceKey));
      fn(device);
      await local.set({[deviceKey]:device});
    });
    await reload();
  }
  function checkVersion(device, record) {
    const index = device.links.findIndex(item => item.id === record.id);
    if (index < 0 || device.links[index].version !== record.version) {
      throw Error('另一页已修改或移除此网址，请重新打开编辑。');
    }
    return index;
  }
  function saveLocal(record, id, data) {
    return change(device => {
      const next = {id, data, version:(record?.version || 0) + 1, local:true};
      if (record) device.links[checkVersion(device, record)] = next;
      else device.links.push(next);
    });
  }
  function removeLocal(record, keepPosition=false) {
    return change(device => {
      device.links.splice(checkVersion(device, record), 1);
      if (!keepPosition) device.order = device.order.filter(id => id !== record.id);
    });
  }
  async function upload(record, cloud) {
    const user = account();
    checkVersion(getDevice(await local.get(deviceKey)), record);
    if (!user || account() !== user) throw Error('账号已变化，请重试');
    if (cloud.some(item => item.id !== record.id && new URL(item.data.url).href === record.data.url)) {
      throw Error('云端已有相同网址，已保留本机版本。');
    }
    // 稳定 ID 使断网重试不会多插一条。只有后台确认同一条记录且期间未被编辑，才移除本机副本。
    const saved = await api('/records/shortcuts', 'POST', {id:record.id, data:record.data});
    if (saved.id !== record.id) throw Error('未确认云端记录，本机副本已保留。');
    await removeLocal(record, true);
  }
  function entries(cloud) {
    const order = new Map(desktop.order.map((id, i) => [id, i]));
    const localIds = new Set(desktop.links.map(r => r.id));
    const items = [...desktop.links, ...cloud.filter(r => !localIds.has(r.id)), ...resolved,
      ...(account() && owner === account() ? pinned : [])];
    return items.sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  }
  function reorder(items, id, target) {
    const ids = items.map(item => item.id);
    const from = ids.indexOf(id), to = ids.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    return change(device => {
      // 暂未加载的云端或无权限的目录仍保留其相对位置，只交换可见图标。
      const visible = new Set(ids);
      let position = 0;
      device.order = device.order.map(key => visible.has(key) ? ids[position++] : key)
        .concat(ids.slice(position));
    });
  }
  function hasFolder(source, folder) {
    return (source === 'local' ? desktop.folders : owner === account() ? pinned : [])
      .some(item => item.folder === folder);
  }
  async function setFolder(source, folder, keep) {
    if (!folder) return;
    const update = (folders, device) => {
      const entry = folders.find(item => item.folder === folder);
      if (keep && !entry) {
        const item = {id:crypto.randomUUID(), source, folder};
        if (source === 'cloud') item.name = folder.split(' / ').at(-1);
        folders.push(item);
      } else if (!keep && entry) {
        folders.splice(folders.indexOf(entry), 1);
        device.order = device.order.filter(id => id !== entry.id);
      }
    };
    if (source === 'local') return change(device => update(device.folders, device));
    // 云端路径可能包含私人名称。它只随当前账号缓存存在，退出时由会话清理逻辑删除。
    const user = account(), key = folderKey(user);
    if (!user) throw Error('请先连接云端');
    await navigator.locks.request('tab-out-cloud-session', () => navigator.locks.request(lock, async () => {
      const data = await local.get([key, deviceKey, 'cloudConnection']);
      const conn = data.cloudConnection;
      if (!conn?.token || conn.url + ':' + conn.username !== user || account() !== user) throw Error('账号已变化，请重试');
      const device = getDevice(data), folders = data[key] || [];
      update(folders, device);
      await local.set({[key]:folders, [deviceKey]:device});
    }));
    await reload();
  }
  const sync = () => reload().catch(report);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[deviceKey] || changes[folderKey(account())])) sync();
  });
  chrome.permissions.onRemoved.addListener(info => {
    if (info.permissions?.includes('bookmarks')) { resolved = []; changed(); sync(); }
  });
  chrome.permissions.onAdded.addListener(info => {
    if (info.permissions?.includes('bookmarks')) sync();
  });
  // bookmarks 是可选权限，运行中授权时才会出现相应的事件接口。
  let listening = false;
  function watchFolders() {
    if (!chrome.bookmarks || listening) return;
    listening = true;
    for (const event of [chrome.bookmarks.onChanged, chrome.bookmarks.onRemoved]) {
      event.addListener(id => { if (desktop.folders.some(item => item.folder === id)) sync(); });
    }
  }
  watchFolders();
  chrome.permissions.onAdded.addListener(watchFolders);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && desktop.folders.length) sync();
  });
  return {reload, entries, saveLocal, removeLocal, upload, reorder, hasFolder, setFolder};
};
