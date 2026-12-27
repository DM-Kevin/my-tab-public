/* 搜索匹配均在扩展页内完成。不会向联想、拼音、图标服务或自托管后台发送搜索词。 */
'use strict';
window.installHomeSearch = function ({search, input, engine, engines, element, shortcuts, cloudBooks, report}) {
  const commands = {
    gh:['GitHub', 'https://github.com/search', 'q'],
    yt:['YouTube', 'https://www.youtube.com/results', 'search_query'],
    b:engines.baidu, g:engines.google
  };
  const command = text => /^(gh|yt|b|g)\s+(.+)$/i.exec(text.trim());
  const hints = 'gh 搜 GitHub · yt 搜 YouTube · b 搜百度 · g 搜 Google';
  input.placeholder = '搜索标签页、收藏、快捷方式或输入网址';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.title = hints;
  const list = element('div', 'search-results');
  list.id = 'homeSearchResults';
  list.setAttribute('role','listbox');
  list.setAttribute('aria-label','匹配结果');
  list.hidden = true;
  input.setAttribute('aria-controls',list.id);
  input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-haspopup','listbox');
  search.append(list);
  let options = [], active = -1, request = 0, composing = false, timer;
  let nativeBooks = null, cloudRequest = null, redraw = null;
  let pendingDirection = 0, pendingVisit = false;
  // 借助 Chrome 内置的中文拼音排序，对常用汉字按首字母边界二分查找。
  // 不打包整本词典，也不需要外部接口。多音词对常见场景补充读音。
  const {compare} = new Intl.Collator('zh-Hans-u-co-pinyin');
  const boundaries = Array.from('吖丷嚓咑妸发旮哈丌咔垃呣拏喔妑七呥仨他屲夕丫帀');
  const letters = 'abcdefghjklmnopqrstwxyz';
  const initials = new Map();
  function initial(char) {
    if (initials.has(char)) return initials.get(char);
    let low = 0, high = boundaries.length;
    while (low < high) {
      const mid = (low+high) >> 1;
      if (compare(char, boundaries[mid]) >= 0) low = mid+1;
      else high = mid;
    }
    const value = letters[Math.max(0, low-1)];
    initials.set(char, value);
    return value;
  }
  function abbreviation(text) {
    // 支持「飞书文档」→ fswd、「GitHub」→ gh、「AI 工具」→ aigj。
    const fixed = text.replace(/重庆/g,'cq').replace(/银行/g,'yh').replace(/音乐/g,'yy')
      .replace(/长([沙春安江城])/g,'c$1');
    const spelling = fixed.replace(/\p{Script=Han}/gu, initial).replace(/[^a-z0-9]/gi,'').toLowerCase();
    const capitals = (fixed.match(/\p{Script=Han}|[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z0-9]+/gu) || [])
      .map(part => /\p{Script=Han}/u.test(part) ? initial(part) : part[0]).join('').toLowerCase();
    return [spelling, capitals];
  }
  function safePage(raw) {
    try {
      const parsed = new URL(raw);
      if (['http:','https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed;
    } catch {}
    return null;
  }
  function direct(text) {
    return /^https?:\/\//i.test(text) || /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(text);
  }
  function submitWeb(text) {
    const match = command(text);
    if (!match && direct(text)) {
      const url = safePage(/^https?:\/\//i.test(text) ? text : 'https://'+text);
      if (!url) { report(Error('请检查网址格式并移除账号和密码')); return; }
      location.assign(url.href);
      return;
    }
    const [, address, parameter] = match ? commands[match[1].toLowerCase()] : engines[engine.value];
    const url = new URL(address);
    url.searchParams.set(parameter, match ? match[2].trim() : text);
    location.assign(url.href);
  }
  async function readNative() {
    // 只在已有权限的情况下读取，不因键入关键词弹出授权框。
    if (!await chrome.permissions.contains({permissions:['bookmarks']})) return [];
    const books = [];
    function walk(nodes) {
      for (const node of nodes) {
        if (node.url) books.push({name:node.title || node.url, url:node.url});
        else walk(node.children || []);
      }
    }
    walk(await chrome.bookmarks.getTree());
    return books;
  }
  function clear() {
    clearTimeout(timer);
    request++;
    list.hidden = true;
    list.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    options = []; active = -1;
    redraw = null; pendingDirection = 0; pendingVisit = false;
  }
  function reset() {
    clear();
    nativeBooks = cloudRequest = null;
  }
  function highlight(index) {
    active = index;
    Array.from(list.children).forEach((row,i) => row.setAttribute('aria-selected', String(i === index)));
    const selected = list.children[index];
    if (selected) {
      input.setAttribute('aria-activedescendant', selected.id);
      selected.scrollIntoView({block:'nearest'});
    } else input.removeAttribute('aria-activedescendant');
  }
  async function visit(item) {
    const text = input.value.trim();
    reset();
    if (!item || item.web) {
      if (text) submitWeb(text);
      return;
    }
    // 在点击前最后确认一次已有页面，防止搜索过程中页面关闭、跳转，或另一窗口刚打开同一网址。
    const matches = (await chrome.tabs.query({})).filter(t => t.url === item.url && !t.incognito);
    const live = matches.find(t => t.id === item.tabId) || matches[0];
    if (live) {
      await chrome.tabs.update(live.id, {active:true});
      await chrome.windows.update(live.windowId, {focused:true});
      input.value = '';
    } else if (safePage(item.url)) location.assign(item.url);
  }
  function present(items) {
    const previous = options[active];
    options = items;
    const rows = items.map((item, i) => {
      const row = element('div','search-result');
      row.id = 'homeMatch' + i;
      row.setAttribute('role','option');
      const mark = element('span','result-mark', item.web ? '↗' : item.tabId ? '↪' : Array.from(item.name)[0]?.toUpperCase());
      mark.setAttribute('aria-hidden','true');
      const name = element('span','result-name');
      name.append(element('span','',item.name));
      row.title = item.name;
      if (item.host) name.append(element('small','',item.host));
      row.append(mark, name, element('span','result-source',item.source));
      if (item.tabId) row.classList.add('is-open');
      if (item.web) row.classList.add('is-web');
      row.addEventListener('mousedown', e => e.preventDefault());
      row.addEventListener('click', () => visit(item).catch(report));
      return row;
    });
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
    const top = search.getBoundingClientRect().bottom;
    list.style.maxHeight = Math.max(100, innerHeight - top - 24)+'px';
    // 云端数据迟到时按网址保留键盘选项，绝不让同一个下标被换成另一个网址。
    const index = previous ? items.findIndex(item => item.url === previous.url && item.web === previous.web) : -1;
    highlight(pendingDirection ? (pendingDirection>0 ? 0 : items.length-1) : index);
    pendingDirection = 0;
    // 若用户在本机查询结束前连按方向键和回车，等真实候选出现再执行，避免误把站内关键词发给搜索网站。
    if (pendingVisit && active >= 0 && !items[active].web) visit(items[active]).catch(report);
    pendingVisit = false;
  }
  function find(text, tabs, device, cloud) {
    const q = text.toLowerCase();
    const opened = new Map();
    const found = new Map();
    const isLetters = /^[a-z0-9]{2,}$/i.test(q);
    for (const tab of tabs) if (!tab.incognito && !opened.has(tab.url)) opened.set(tab.url,tab);
    function add(name, raw, source, rank) {
      const url = safePage(raw);
      if (!url || found.has(url.href)) return;
      const title = name || url.hostname;
      const key = title.toLowerCase();
      const score = key === q ? 0 : key.startsWith(q) ? 1 : key.includes(q) ? 2 :
        isLetters && abbreviation(title.slice(0,256)).some(v => v.includes(q)) ? 3 :
        url.href.toLowerCase().includes(q) ? 4 : -1;
      if (score === -1) return;
      const tab = opened.get(url.href);
      found.set(url.href, {url:url.href, name:title, host:url.host, score, rank:tab ? 0 : rank,
        tabId:tab?.id, source:tab ? '切换到标签页' : source});
    }
    for (const tab of opened.values()) add(tab.title, tab.url, '', 0);
    for (const item of device) add(item.name,item.url,'本机书签',1);
    for (const {data} of cloud) add(data.name,data.url,'云端收藏',2);
    for (const {data} of shortcuts()) if (data) add(data.name,data.url,'快捷方式',3);
    const matches = [...found.values()].sort((a,b) => a.rank-b.rank || a.score-b.score);
    const page = matches.slice(0,8);
    const selected = options[active];
    // 较慢的来源补齐后，即使新增结果超过可见上限，也把已选中的网址留在列表内。
    if (selected?.url && found.has(selected.url) && !page.some(row=>row.url===selected.url)) {
      page[page.length-1] = found.get(selected.url);
    }
    return page;
  }
  function update() {
    clear();
    const text = input.value.trim();
    if (composing || !text || document.activeElement !== input) return;
    const ticket = request;
    const match = command(text);
    const label = match ? commands[match[1].toLowerCase()][0] : engines[engine.value][0];
    const web = {web:true, name:match ? match[2] : text,
      source:!match && direct(text) ? '打开网址' : '在 '+label+' 搜索'};
    if (match) { present([web]); return; }
    // 本机候选不等待网络。输入法组词、切换页面、失焦和旧请求返回均不会顶掉当前选择。
    timer = setTimeout(async () => {
      try {
        nativeBooks ||= readNative().catch(() => []);
        cloudRequest ||= cloudBooks().catch(() => []);
        const [tabs, local] = await Promise.all([chrome.tabs.query({}),nativeBooks]);
        const current = () => request === ticket && document.activeElement === input && !composing;
        if (!current()) return;
        let books = [];
        redraw = () => { if (current()) present([...find(text,tabs,local,books),web]); };
        redraw();
        books = await cloudRequest;
        if (current() && books?.length) redraw();
      } catch (error) { if (ticket === request) report(error); }
    },65);
  }
  input.addEventListener('focus',update);
  input.addEventListener('blur',reset);
  input.addEventListener('input',update);
  input.addEventListener('compositionstart',()=>{composing=true;clear();});
  input.addEventListener('compositionend',()=>{composing=false;update();});
  input.addEventListener('keydown',event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === 'Escape' && options.length) {
      event.preventDefault(); clear();
    }
    if (['ArrowDown','ArrowUp'].includes(event.key) && input.value.trim()) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      // 刚按 Esc 收起过列表时重新查询，避免方向键一直等待一个已取消的请求。
      if (!options.length) update();
      if (!options.length) {
        pendingDirection = step;
        return;
      }
      highlight(active < 0 && step < 0 ? options.length-1 : (active+step+options.length)%options.length);
    }
  });
  search.addEventListener('submit', event => {
    event.preventDefault();
    if (composing) return;
    if (pendingDirection) { pendingVisit = true; return; }
    visit(options[active]).catch(report);
  });
  chrome.permissions.onRemoved.addListener(info => {
    if (info.permissions?.includes('bookmarks')) reset();
  });
  return {reset,refresh:()=>redraw?.()};
};
