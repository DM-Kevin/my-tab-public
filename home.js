/* 首页只负责布局和交互，身份、离线缓存及记录版本继续由工作台管理。 */
'use strict';
window.createMyTabHome = function ({button, link, dialog, field, api, refresh, navigate, report}) {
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
  const clock = element('time', 'home-clock');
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
  search.addEventListener('submit', event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    // 只直接打开显式 HTTP(S) 或常见域名。危险协议与包含账号的地址不会被作为导航执行。
    const explicit=/^https?:\/\//i.test(query);
    if(explicit||/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(query)){
      try{
        const dest=new URL(explicit?query:'https://'+query);
        if(dest.username||dest.password){report(Error('请移除网址中的账号和密码'));return;}
        location.assign(dest.href);return;
      }catch{report(Error('网址格式有误，请检查后再试'));return;}
    }
    const [, address, parameter] = engines[engine.value];
    const url = new URL(address);
    url.searchParams.set(parameter,query);
    location.assign(url.href);
  });

  const shortcuts = element('section', 'home-shortcuts');
  const heading = element('h2', '', '云端快捷方式');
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
  section.append(clock,date,search,shortcuts);

  async function save(record, data, id) {
    await api(record ? '/records/shortcuts/'+record.id : '/records/shortcuts',
      record ? 'PUT' : 'POST', {id,version:record?.version||0,data});
  }

  function edit(record) {
    const data = record?.data || {};
    const [modal, form] = dialog(record ? '编辑快捷方式' : '添加网址');
    form.className='compact-form';
    const name = field(form,'name','名称',data.name||'');
    name.required = true;
    name.maxLength = 80;
    const url = field(form,'url','网址',data.url||'','url');
    url.required = true;
    url.placeholder = 'example.com';
    // 自动补充常见的裸域名前缀，保留用户明确填写的协议和内网端口。
    const normalize=()=>{
      const value=url.value.trim();
      if(value&&!value.includes('://')&&!/\s/.test(value))url.value='https://'+value;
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
        const next = Object.fromEntries(new FormData(form));
        next.name = next.name.trim();
        if (!next.name) throw Error('请输入名称');
        await save(record,next,id);
        modal.close();
        await refresh();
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
    const list = element('ul','home-manage-list');
    const error = element('p','cloud-error');
    error.setAttribute('role','alert');
    for (const record of records) {
      const row = element('li','home-manage-row');
      const description = element('div','home-manage-description');
      const {name,url} = record.data;
      description.append(element('strong','',name),element('small','',url));
      const editButton = button('编辑',() => {
        modal.close();
        edit(record);
      });
      editButton.setAttribute('aria-label','编辑 '+name);
      const remove = button('移除',async () => {
        if (!confirm('移除「'+name+'」快捷方式？')) return;
        remove.disabled = true;
        error.textContent = '';
        try {
          await api('/records/shortcuts/'+record.id+'?version='+record.version,'DELETE');
          row.remove();
          if (!list.children.length) modal.close();
          await refresh();
        } catch (err) {
          error.textContent = err.status===409 ? '此快捷方式已在其他设备更新，请关闭后重新打开管理。' : err.message;
          if (err.status===409) await refresh();
        } finally {
          remove.disabled = false;
        }
      });
      remove.setAttribute('aria-label','移除 '+name);
      row.append(description,editButton,remove);
      list.append(row);
    }
    form.append(list,error,button('关闭',()=>modal.close()));
  }

  let lastGrid;
  function render(records, {connected, readOnly=false, loading=false}) {
    // 定时同步未带来变化时保留原控件，防止操作过程中焦点和滚动位置被重置。
    const signature=JSON.stringify([records,connected,readOnly,loading]);
    if(signature===lastGrid)return;
    lastGrid=signature;
    state.textContent=loading?'正在同步…':readOnly?'离线只读':connected?'':'登录后可同步网址';
    actions.replaceChildren(state,pager);
    if(connected&&!readOnly&&records.length){
      actions.append(button('管理快捷方式',()=>manage(records),'home-manage-button'));
    }
    const folder=tile(button('收藏夹',()=>navigate('bookmarks')),'收藏夹','folder');
    const add=tile(button('添加网址',()=>connected?edit():navigate('settings')),'添加网址','plus','slate');
    add.disabled=readOnly||loading;
    const entries=records.map(({data:{name,url,color}})=>{
      const anchor=link(url,name);
      return tile(anchor,name,anchor.tagName==='A'?websiteIcon(anchor.href):null,color);
    });
    const focused=[...grid.children].indexOf(document.activeElement);
    grid.replaceChildren(folder,...entries,add);
    if(focused>=0)grid.children[Math.min(focused,grid.children.length-1)]?.focus({preventScroll:true});
    // 多行快捷方式的区域可以独立滚动，保留标题和底部导航的可见性。
    grid.classList.toggle('multi-row',entries.length>4);
    syncPager();
  }

  return {section, render};
};
