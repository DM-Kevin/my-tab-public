/* 首页只负责布局和交互，身份、离线缓存及记录版本继续由工作台管理。 */
'use strict';
window.createMyTabHome = function ({button, link, dialog, field, api, refresh, navigate, openBookmarks, account, cloudBooks, report}) {
  const engines = {
    google: ['Google', 'https://www.google.com/search', 'q'],
    bing: ['Bing', 'https://www.bing.com/search', 'q'],
    baidu: ['百度', 'https://www.baidu.com/s', 'wd'],
    duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/', 'q'],
  };
  const colors = [['blue', '蓝色'], ['green', '绿色'], ['slate', '石板灰'], ['red', '红色']];
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name) {
    const img = element('img');
    img.src = 'icons/home-' + name + '.svg';
    img.alt = '';
    return img;
  }
  const section = element('section', 'my-home');
  section.setAttribute('aria-label', 'My Tab 首页');
  const clockSwitch = element('button', 'home-clock-switch');
  clockSwitch.type = 'button';
  const clock = element('time', 'home-clock');
  clockSwitch.append(clock);
  // 极简模式只属于当前标签页。保留时钟作为原位返回按钮，键盘用户也能按 Esc 退出。
  function minimal(on) {
    document.body.classList.toggle('minimal-home',on);
    clockSwitch.setAttribute('aria-pressed',String(on));
    clockSwitch.title = on ? '点击或按 Esc 退出极简模式' : '点击进入极简模式';
    clockSwitch.setAttribute('aria-label',on ? '退出极简模式' : '进入极简模式');
    if (on) resetSearch();
  }
  minimal(false);
  clockSwitch.addEventListener('click',()=>minimal(!document.body.classList.contains('minimal-home')));
  document.addEventListener('keydown',e=>{
    if (!e.isComposing && e.key === 'Escape' && document.body.classList.contains('minimal-home')) {
      e.preventDefault();
      minimal(false);
    }
  });
  const date = element('p', 'home-date');
  function tick() {
    const now = new Date();
    clock.textContent = now.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
    clock.dateTime = now.toISOString();
    const weekday = now.toLocaleDateString('zh-CN', {weekday:'long'});
    date.textContent = (now.getMonth()+1) + ' 月 ' + now.getDate() + ' 日  ·  ' + weekday;
  }
  tick();
  // 多个新标签页同时打开时，仅可见页面在分钟变化时刷新时钟。
  let clockTimer;
  function syncClock(){
    clearTimeout(clockTimer);
    if(document.hidden)return;
    tick();
    clockTimer=setTimeout(syncClock,60000-Date.now()%60000+20);
  }
  document.addEventListener('visibilitychange',syncClock);
  syncClock();

  const search = element('form', 'home-search');
  search.setAttribute('role','search');
  const engine = element('select');
  engine.setAttribute('aria-label','搜索引擎');
  for (const [key, [name]] of Object.entries(engines)) engine.add(new Option(name, key));
  const input = element('input');
  input.type = 'search';
  input.required = true;
  input.placeholder = '搜索或输入网址';
  const hint=element('kbd','search-key','/');
  hint.title='按 / 聚焦搜索框';
  hint.setAttribute('aria-hidden','true');
  input.setAttribute('aria-label','搜索关键词');
  const submit = element('button','home-search-button');
  submit.type = 'submit';
  submit.setAttribute('aria-label','搜索');
  submit.append(icon('search'));
  search.append(engine,input,hint,submit);
  let engineChanged = false;
  chrome.storage.local.get('homeSearchEngine').then(({homeSearchEngine}) => {
    if (!engineChanged && Object.hasOwn(engines,homeSearchEngine)) engine.value = homeSearchEngine;
  }).catch(report);
  engine.addEventListener('change', () => {
    engineChanged = true;
    chrome.storage.local.set({homeSearchEngine:engine.value}).catch(report);
  });
  let entries = [];
  const {reset:resetSearch,refresh:updateResults} = window.installHomeSearch({
    search,input,engine,engines,element,shortcuts:()=>entries,cloudBooks,report
  });

  const shortcuts = element('section', 'home-shortcuts');
  const heading = element('h2', '', '快捷方式');
  const state = element('span','home-state');
  state.setAttribute('role','status');
  const header = element('div','home-shortcuts-heading');
  const actions = element('div','home-shortcuts-tools');
  actions.append(state);
  header.append(heading,actions);
  const grid = element('div','home-grid');
  const viewport=element('div','shortcut-viewport');
  const pager=element('div','shortcut-pager');
  const move=direction=>grid.scrollBy({top:direction*grid.clientHeight});
  const previous=button('↑',()=>move(-1),'home-manage-button');
  const next=button('↓',()=>move(1),'home-manage-button');
  previous.setAttribute('aria-label','上一屏快捷方式');
  next.setAttribute('aria-label','下一屏快捷方式');
  pager.append(previous,next);
  function syncPager(){
    const limit=grid.scrollHeight-grid.clientHeight;
    pager.hidden=limit<=1;
    previous.disabled=grid.scrollTop<=1;
    next.disabled=grid.scrollTop>=limit-1;
  }
  grid.addEventListener('scroll',syncPager,{passive:true});
  new ResizeObserver(syncPager).observe(grid);
  viewport.append(grid);
  shortcuts.append(header,viewport);
  section.append(clockSwitch,date,search,shortcuts);

  let cloud = [], connected = false, readOnly = false, loading = false;
  let lastGrid, lastOwner, dragId;
  const store = window.createHomeStore({account,api,changed:draw,report});
  async function save(record, data, id, onDevice) {
    if (onDevice) return store.saveLocal(record,id,data);
    await api(record ? '/records/shortcuts/'+record.id : '/records/shortcuts',
      record ? 'PUT' : 'POST', {id,version:record?.version||0,data});
  }

  function edit(record) {
    const data = record?.data || {};
    const available = connected && !readOnly;
    const owner = account();
    const [modal, form] = dialog(record ? '编辑快捷方式' : '添加网址');
    form.className='compact-form';
    const scope = !record && connected ? field(form,'scope','保存位置',available?'cloud':'device','text',
      [['device','仅本机'],['cloud','云端 · 在已登录的电脑间同步']]) : null;
    if (scope && !available) scope.disabled = true;
    if (!scope) form.append(element('small','shortcut-scope',record && !record.local ? '云端 · 在已登录的电脑间同步' : '仅保存在本机'));
    const name = field(form,'name','名称',data.name||'');
    name.required = true;
    name.maxLength = 80;
    const url = field(form,'url','网址',data.url||'','url');
    url.required = true;
    url.placeholder = 'example.com';
    url.maxLength = 2000;
    // 自动补充常见的裸域名前缀，保留用户明确填写的协议和内网端口。
    const normalize=()=>{
      const value=url.value.trim();
      const hasScheme=/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z\d.-]+:\d+(?:[/?#]|$)/i.test(value);
      if(value&&!hasScheme&&!/\s/.test(value))url.value='https://'+value;
    };
    url.addEventListener('change',normalize);
    url.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)normalize();});
    const color=field(form,'color','图标颜色',data.color||'blue','text',colors);
    // 同一个预览复用实际快捷方式的绘制规则，颜色和图案与保存后保持一致。
    const preview=element('div','shortcut-preview');
    form.prepend(preview);
    const updatePreview=()=>{
      let symbol=null;
      try{symbol=websiteIcon(new URL(url.value.includes('://')?url.value:'https://'+url.value));}catch{}
      const sample=tile(element('div'),name.value.trim()||'新网址',symbol,color.value);
      preview.replaceChildren(sample);
    };
    form.addEventListener('input',updatePreview);
    updatePreview();
    const error = element('p','cloud-error');
    error.setAttribute('role','alert');
    const submit = element('button','cloud-button primary','保存');
    submit.type = 'submit';
    form.append(error,submit,button('取消',()=>modal.close()));
    const id = record?.id || crypto.randomUUID();
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.textContent = '';
      try {
        const next = {name:name.value.trim(),url:url.value.trim(),color:color.value};
        if (!next.name) throw Error('请输入名称');
        const parsed = new URL(next.url);
        if (!['https:','http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
          throw Error('请使用不含账号和密码的 HTTP 或 HTTPS 网址');
        }
        next.url = parsed.href;
        if (next.url.length>2000) throw Error('网址过长，请使用更短的链接');
        const onDevice = record ? record.local : scope?.value !== 'cloud';
        if (!onDevice && (!owner || owner !== account())) throw Error('账号已变化，请重新添加');
        await save(record,next,id,onDevice);
        modal.close();
        if (!onDevice) await refresh();
        else showToast('已保存到本机');
      } catch (err) {
        error.textContent = err.status===409 ? '此快捷方式已在其他设备更新，请重新打开编辑。' : err.message;
      } finally {
        submit.disabled = false;
      }
    });
  }

  function tile(control, name, symbol, color='blue') {
    control.className = 'home-tile';
    control.dataset.color = color;
    const mark = element('span','home-tile-mark');
    mark.setAttribute('aria-hidden','true');
    mark.append(symbol ? icon(symbol) : Array.from(name)[0]?.toUpperCase()||'·');
    if(symbol)mark.dataset.symbol=symbol;
    const caption = element('span','home-tile-label',name);
    caption.title = name;
    control.replaceChildren(mark,caption);
    return control;
  }

  function websiteIcon(url) {
    const host = new URL(url).hostname.replace(/^www\./,'');
    if (host==='github.com') return 'github';
    if (host==='feishu.cn' || host.endsWith('.feishu.cn')) return 'feishu';
    if (host==='chatgpt.com') return 'chatgpt';
    if (host==='youtube.com' || host==='youtu.be') return 'youtube';
    return null;
  }

  function manage(records) {
    const [modal, form] = dialog('管理快捷方式');
    modal.classList.add('shortcut-manager');
    const list = element('ul','home-manage-list');
    const error = element('p','cloud-error');
    error.setAttribute('role','alert');
    const owner = account();
    const tip = element('small','manage-tip','首页拖动图标可排序，右键编辑网址。排序和固定的目录仅在本机生效。');
    for (const record of records) {
      const row = element('li','home-manage-row');
      const description = element('div','home-manage-description');
      const folder = !!record.folder;
      const {name,url} = folder ? record : record.data;
      const onDevice = folder ? record.source === 'local' : record.local;
      const label = (onDevice ? '本机' : '云端') + (folder ? '目录' : '');
      const source = element('span','manage-source',label);
      description.append(element('strong','',name),element('small','',folder ? '收藏夹' : url));
      row.append(source, description);
      const guard = async task => {
        if (list.inert) return;
        list.inert = true;
        error.textContent = '';
        try {
          if (account() !== owner) throw Error('账号已变化，请重新打开管理。');
          await task();
          row.remove();
          if (!list.children.length) modal.close();
        } catch (err) {
          error.textContent = err.status===409 ? '数据已变化，请刷新后核对此网址。本机修改已保留。' : err.message;
          if (err.status===409) await refresh();
        } finally { list.inert = false; }
      };
      if (record.local && connected && !readOnly && !loading) {
        const sync = button('同步到云端',()=> {
          if (!confirm('将「'+name+'」同步到当前云端账号？同步后将在已登录的电脑间共享，首页只保留云端这一份。')) return;
          return guard(async () => {
            await store.upload(record,cloud);
            await refresh();
            showToast('已同步到云端');
          });
        });
        sync.setAttribute('aria-label','同步到云端 '+name);
        row.append(sync);
      }
      if (!folder) {
        const editButton = button('编辑',() => { modal.close(); edit(record); });
        editButton.setAttribute('aria-label','编辑 '+name);
        editButton.disabled = !onDevice && readOnly;
        row.append(editButton);
      }
      const remove = button(folder ? '取消固定' : '移除',() => {
        if (!folder && !confirm('移除'+label+'快捷方式「'+name+'」？')) return;
        return guard(async () => {
          if (folder) return store.setFolder(record.source,record.folder,false);
          if (record.local) return store.removeLocal(record);
          await api('/records/shortcuts/'+record.id+'?version='+record.version,'DELETE');
          await refresh();
        });
      });
      remove.setAttribute('aria-label',(folder ? '取消固定 ' : '移除 ')+name);
      remove.disabled = !folder && !onDevice && readOnly;
      row.append(remove);
      list.append(row);
    }
    form.append(tip,error,list,button('关闭',()=>modal.close()));
  }

  function stopDrag() {
    dragId = null;
    for (const el of grid.querySelectorAll('.drag-source,.drop-before,.drop-after')) {
      el.classList.remove('drag-source','drop-before','drop-after');
    }
  }
  grid.addEventListener('dragend',stopDrag);
  // 只允许重排扩展自己创建的条目，忽略从其他页面或操作系统拖进来的网址、文本和文件。
  function attachMove(control, record, index) {
    control.draggable = true;
    control.dataset.item = record.id;
    control.setAttribute('aria-description', '拖动或按 Alt 加左右方向键排序，顺序只保存在本机');
    control.addEventListener('dragstart', event => {
      dragId = record.id;
      event.dataTransfer.clearData();
      event.dataTransfer.setData('application/x-my-tab-tile','move');
      event.dataTransfer.effectAllowed = 'move';
      control.classList.add('drag-source');
    });
    control.addEventListener('dragover', event => {
      if (!dragId || dragId === record.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const from = entries.findIndex(item => item.id === dragId);
      control.classList.add(index < from ? 'drop-before' : 'drop-after');
    });
    control.addEventListener('dragleave', event => {
      if (!control.contains(event.relatedTarget)) control.classList.remove('drop-before','drop-after');
    });
    control.addEventListener('drop', event => {
      if (!dragId || event.dataTransfer.getData('application/x-my-tab-tile') !== 'move') return;
      event.preventDefault();
      const from = dragId;
      stopDrag();
      store.reorder(entries,from,record.id)?.catch(report);
    });
    control.addEventListener('keydown', async event => {
      if (!event.altKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const target = entries[index + (event.key === 'ArrowLeft' ? -1 : 1)];
      if (!target) return;
      try {
        await store.reorder(entries,record.id,target.id);
        const current = [...grid.children].find(el=>el.dataset.item===record.id);
        current?.focus(); current?.scrollIntoView({block:'nearest'});
      } catch (err) { report(err); }
    });
  }
  function shortcut(record,index) {
    let control;
    if (record.folder) {
      const action = () => record.missing ? manage(entries) : openBookmarks(record);
      control = tile(button(record.name,action),record.name,'folder','green');
      control.title = record.missing ? '点击管理失效的目录' :
        (record.source === 'local' ? '本机书签' : '云端收藏') + ' · ' + record.name;
      control.dataset.folderSource = record.source;
    } else {
      const {name,url,color} = record.data;
      const anchor = link(url,name);
      control = tile(anchor,name,anchor.tagName==='A' ? websiteIcon(anchor.href) : null,color);
      control.title = (record.local ? '仅本机' : '云端') + ' · ' + name + ' · 右键编辑';
      control.addEventListener('contextmenu',e=>{
        if (e.shiftKey) return;
        e.preventDefault();
        if (!record.local && readOnly) { showToast('离线时云端快捷方式只读'); return; }
        edit(record);
      });
    }
    attachMove(control,record,index);
    return control;
  }
  function draw() {
    const items = store.entries(cloud);
    // 定时同步未带来变化时保留原控件，防止操作过程中焦点和滚动位置被重置。
    const signature = JSON.stringify([items,connected,readOnly,loading]);
    if (signature === lastGrid) return;
    stopDrag();
    entries = items;
    updateResults();
    lastGrid = signature;
    state.textContent = loading ? '正在同步…' : readOnly ? '云端只读' : connected ? '' : '仅本机';
    actions.replaceChildren(state,pager);
    if (items.length) actions.append(button('管理快捷方式',()=>manage(entries),'home-manage-button'));
    const folder = tile(button('收藏夹',()=>navigate('bookmarks')),'收藏夹','folder');
    const add = tile(button('添加网址',()=>edit()),'添加网址','plus','slate');
    const focus = document.activeElement?.dataset.item;
    grid.replaceChildren(folder,...items.map(shortcut),add);
    if (focus) [...grid.children].find(el=>el.dataset.item===focus)?.focus({preventScroll:true});
    grid.classList.toggle('multi-row',items.length>4);
    syncPager();
  }
  function render(records,flags) {
    cloud = records;
    connected = flags.connected;
    readOnly = !!flags.readOnly;
    loading = !!flags.loading;
    if (account() !== lastOwner) {
      lastOwner = account();
      resetSearch();
      store.reload().catch(report);
    }
    draw();
  }
  function reset() {
    resetSearch();
    input.value = '';
    minimal(false);
    cloud = [];
    connected = readOnly = loading = false;
    lastOwner = undefined;
    draw();
  }
  return {section,render,reset,hasFolder:store.hasFolder,setFolder:store.setFolder};
};
