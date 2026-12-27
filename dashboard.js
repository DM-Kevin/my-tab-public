/* 云端工作台：保留 app.js 的标签页行为，新增功能在独立容器中渲染。
 * 所有外部文字使用 textContent；设备凭据只保存在本机，不参与导出。
 */
'use strict';
(async () => {
  const $ = (tag, text, cls) => { const e=document.createElement(tag); if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e; };
  const local=chrome.storage.local;
  await local.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'});
  let {cloudConnection:conn={}}=await local.get('cloudConnection');
  let view='home', rows=[], lastSync=0, loadGeneration=0, offline=false, bookmarkSource='cloud';
  const serverRefreshSeconds=60*60,serverStaleSeconds=serverRefreshSeconds+5*60;
  let serverReadAt=0;
  const filters={};
  const names={home:'首页',tabs:'标签页',subscriptions:'订阅账本',servers:'服务器'};
  const root=document.querySelector('.container'), nav=$('nav',undefined,'cloud-nav');
  const basePanel=$('section',undefined,'cloud-panel'),baseNotice=$('div','','cloud-notice');
  let panel=basePanel,notice=baseNotice,bookmarkDialog=null,bookmarkReturnView='home';notice.role='status';
  const tabs=document.getElementById('dashboardColumns');
  nav.setAttribute('aria-label','工作台导航');
  // 图标沿用系统前景色，导航文字保留为可读的按钮名称，离线也不请求字体或图片服务。
  function glyph(name){
    const paths={
      folder:'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
      home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
      tabs:'M3 8h18M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v4',
      subscriptions:'M20 9V6H5a2 2 0 0 1 0-4h12v4M3 4v14a2 2 0 0 0 2 2h15v-5M21 10h-5a2.5 2.5 0 0 0 0 5h5Z',
      servers:'M5 3h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 11h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2ZM7 6.5h.5M7 17.5h.5',
      globe:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM2.5 12h19M12 2.5c-5 5-5 14 0 19 5-5 5-14 0-19Z',
      settings:'M10 3h4l.7 2.2 2 .9 2.2-1 2 3.5-1.7 1.8v3.2l1.7 1.8-2 3.5-2.2-1-2 .9L14 21h-4l-.7-2.2-2-.9-2.2 1-2-3.5 1.7-1.8v-3.2L3.1 8.6l2-3.5 2.2 1 2-.9ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z',
      refresh:'M20 5v6h-6M20 11a8 8 0 1 0-2 6',
      search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6',
      close:'m6 6 12 12M18 6 6 18',up:'M12 20V4M5 11l7-7 7 7',down:'M12 4v16M5 13l7 7 7-7'
    };
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    svg.classList.add('ui-icon');path.setAttribute('d',paths[name]);svg.append(path);return svg;
  }
  root.append(nav);root.insertBefore(notice,tabs);root.insertBefore(panel,tabs);
  const buttons={};
  function message(text){notice.textContent=text;}
  function button(text,fn,cls='cloud-button'){const b=$('button',text,cls);b.type='button';b.addEventListener('click',()=>Promise.resolve(fn()).catch(e=>message(e.message)));return b;}
  for(const [key,name]of Object.entries(names)){buttons[key]=button(name,()=>switchView(key));buttons[key].prepend(glyph(key));nav.append(buttons[key]);}

  const header=root.querySelector('header');
  buttons.settings=button('设置',()=>switchView('settings'));
  buttons.settings.prepend(glyph('settings'));
  header.append(buttons.settings);
  // 不截获输入法、浏览器组合键和弹窗里的输入；斜杠始终指向当前页面的搜索框。
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented)return;
    if(e.key==='Escape')closeServerMenus(true);
    if(e.key!=='/'||e.target.closest('input,select,textarea,[contenteditable]')||document.querySelector('dialog[open]'))return;
    const search=[...root.querySelectorAll('input[type=search]')].find(el=>el.getClientRects().length);
    if(search){e.preventDefault();search.focus();search.select();}
  });
  function closeServerMenus(restoreFocus=false,except=null){
    for(const menu of root.querySelectorAll('.server-menu[open]')){
      if(menu===except)continue;
      menu.open=false;
      if(restoreFocus)menu.querySelector('summary').focus();
    }
  }
  document.addEventListener('click',e=>{
    if(e.target.closest('dialog'))return;
    closeServerMenus(false,e.target.closest('.server-menu summary')?.parentElement);
  });
  document.getElementById('homeBrand').addEventListener('click',()=>switchView('home'));
  const overview=window.createMyTabOverview({
    buttons,session:()=>({...conn}),api,dueDays,serverStaleSeconds,serverRefreshSeconds
  });
  const home=window.createMyTabHome({button,link,dialog,field,api,refresh:()=>load('shortcuts'),navigate:switchView,
    openBookmarks,account:()=>conn.token ? conn.url+':'+conn.username : '',cloudBooks:overview.cloudBooks,
    report:error=>message(error.message)});
  root.insertBefore(home.section,baseNotice);

  function link(url,label){let u;try{u=new URL(url);}catch{return $('span',label);}if(!['https:','http:'].includes(u.protocol))return $('span',label);const a=$('a',label);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}
  async function clearSession(session){
    // Web Locks 在同一扩展的所有标签页间共享；登录写入与认证清理互斥，避免 storage 异步读写误删新会话。
    return navigator.locks.request('tab-out-cloud-session',async()=>{
      const state=await local.get(null),current=state.cloudConnection||{};
      if(current.token!==session.token||current.url!==session.url)return false;
      conn={};rows=[];offline=false;loadGeneration++;panel.replaceChildren();home.reset();overview.reset();
      document.querySelectorAll('dialog').forEach(d=>d.close());
      await local.remove(Object.keys(state).filter(k=>k==='cloudConnection'||k.startsWith('cloudCache:')));
      return true;
    });
  }
  async function api(path,method='GET',body){
    if(offline&&method!=='GET'&&path!=='/logout')throw Error('离线快照只供查看，请先刷新连接');
    const session={...conn};
    if(!conn.url||!conn.token)throw Error('请先在设置中连接云端后台');
    let r;try{r=await fetch(conn.url+'/api'+path,{method,headers:{Authorization:'Bearer '+conn.token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000),redirect:'error'});}catch{const error=Error('无法连接后台，请检查网络；当前输入未保存');error.network=true;throw error;}
    if(session.token!==conn.token||session.url!==conn.url)throw Error('登录状态已变化，请重试');
    const d=await r.json();
    // 响应头与正文可能分批到达，正文解析后再核对会话，防止旧 401 撤销刚完成的新登录。
    if(session.token!==conn.token||session.url!==conn.url)throw Error('登录状态已变化，请重试');
    if(r.status===401){
      // 会话被远程撤销或过期后，清除本机凭据及缓存，并通知同浏览器的其他标签页。
      // 普通断网保留只读快照；明确的认证失败不再展示旧账号内容。
      if(await clearSession(session))await switchView('settings');
    }
    if(!r.ok){const err=Error(typeof d.detail==='string'?d.detail:'输入格式不正确');err.status=r.status;throw err;}return d;
  }
  function field(form,name,label,value='',type='text',options){const wrap=$('label',label);let i;if(options){i=$('select');for(const [v,t]of options){const o=$('option',t);o.value=v;i.append(o);}}else{i=$('input');i.type=type;}i.name=name;i.setAttribute('aria-label',label);if(type==='checkbox')i.checked=!!value;else i.value=value??'';wrap.append(i);form.append(wrap);return i;}
  function heading(title,description){panel.append($('h2',title),$('p',description,'cloud-muted'));}
  const cycles=[['monthly','每月'],['quarterly','每季'],['yearly','每年'],['days','自定义天数'],['once','一次性']];
  const currencies=['CNY','USD','HKD','EUR','JPY','GBP'];
  function monthly(d){const a=Number(d.amount)||0;return d.cycle==='yearly'?a/12:d.cycle==='quarterly'?a/3:d.cycle==='days'?a*365.2425/12/Number(d.days):d.cycle==='once'?0:a;}
  // 预算按周期折算，实付只计算手动确认的金额。按币种累加整数分，避免小数累加误差。
  function spendingSummary(){
    const totals=new Map(),summary=$('section',undefined,'cloud-summary');
    for(const {data:d} of rows){
      const currency=d.currency||'CNY';
      if(!totals.has(currency))totals.set(currency,{budget:0,paid:0,missing:0,count:0});
      const sum=totals.get(currency);
      if(!d.archived)sum.budget+=monthly(d);
      if(d.paidCents==null)sum.missing++;
      else{sum.paid+=d.paidCents;sum.count++;}
    }
    for(const [currency,{budget,paid,missing,count}] of totals){
      const row=$('div',undefined,'ledger-total');
      const money=$('strong','历史总投入 · '+currency+' '+(count?(paid/100).toFixed(2):'—'));
      const badge=$('small',missing?missing+' 项待补录':'已全部录入',missing?'pending':'');
      row.append(money,badge,$('div',currency+' '+budget.toFixed(2)+' / 月 · '+(budget*12).toFixed(2)+' / 年'));
      summary.append(row);
    }
    return summary;
  }
  function paymentField(f,label,initial){
    const input=field(f,'payment',label,initial,'number');
    input.min='0';input.max='1000000000000';input.step='0.01';
    return input;
  }
  function recordPayment(rec){
    const data=rec.data,first=data.paidCents==null,currency=data.currency||'CNY';
    const [d,f]=dialog((first?'补录实付':'记一笔')+' · '+data.name);
    f.className='compact-form';
    const input=paymentField(f,(first?'截至今天累计实付':'本次实付')+'（'+currency+'）',first?'':data.amount);
    input.required=true;
    if(first)f.append($('small','请填写历次付款合计，包含本期。尚未付款可填 0。'));
    else input.min='0.01';
    const preview=$('p'),error=$('p','','cloud-error'),save=$('button','确认保存','cloud-button primary');
    const total=()=>(data.paidCents??0)+Math.round(Number(input.value)*100);
    input.oninput=()=>{preview.textContent=input.value&&input.validity.valid?'保存后累计实付 '+currency+' '+(total()/100).toFixed(2):'';};
    input.oninput();f.append(preview,error,save,button('取消',()=>d.close()));
    // 用打开窗口时的版本写入绝对金额。重试或另一台电脑同时记账时拒绝覆盖，避免重复累计。
    f.onsubmit=async e=>{
      e.preventDefault();save.disabled=true;
      try{
        await api('/records/subscriptions/'+rec.id,'PUT',{data:{...data,paidCents:total()},version:rec.version});
        d.close();if(view==='subscriptions')await load(view);
      }catch(err){error.textContent=err.status===409?'账本已变化，请关闭窗口并刷新，核对累计金额后再记账。':err.message;}
      finally{save.disabled=false;}
    };
  }
  function dueDays(d){if(!d)return null;const now=new Date();return Math.round((Date.parse(d+'T00:00:00Z')-Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()))/86400000);}
  function dueLabel(d){const n=dueDays(d);return n===null?'未设到期日':n<0?`已过期 ${-n} 天`:n===0?'今天到期':`${n} 天后到期`;}
  function bytes(n){if(!Number.isFinite(n))return '—';const units=['B','KB','MB','GB','TB'];let i=0;while(n>=1000&&i<4){n/=1000;i++;}return n.toFixed(1)+' '+units[i];}
  function dialog(title){
    const d=$('dialog',undefined,'cloud-dialog');d.setAttribute('aria-label',title);
    const top=$('div',undefined,'dialog-top'),close=button('',()=>d.close(),'dialog-close');
    close.append(glyph('close'));close.setAttribute('aria-label','关闭窗口');close.title='关闭 (Esc)';
    top.append($('h2',title),close);
    const f=$('form');d.append(top,f);document.body.append(d);
    d.addEventListener('close',()=>d.remove());d.showModal();
    // 弹窗打开后调用方才会插入表单项。等本轮渲染完成再聚焦，避免焦点落在关闭按钮上。
    queueMicrotask(()=>{
      if(d.open)f.querySelector('input:not([disabled]),textarea')?.focus({preventScroll:true});
    });
    return [d,f];
  }
  function restoreBookmarkPage(){
    const previous=bookmarkReturnView,d=bookmarkDialog;
    bookmarkDialog=null;panel=basePanel;notice=baseNotice;loadGeneration++;
    if(d){d.close();d.remove();}
    return previous;
  }
  async function openBookmarks(entry){
    if(bookmarkDialog){bookmarkDialog.focus();return;}
    // 收藏浏览使用独立弹窗；底下仍保留打开前的模块，关闭后恢复该模块与筛选条件。
    bookmarkReturnView=view;const d=$('dialog',undefined,'cloud-dialog bookmarks-dialog');
    d.setAttribute('aria-label','收藏夹');bookmarkDialog=d;
    // 搜索条件和勾选仅在这次打开的弹窗内保留，关闭后重新从本机的全部书签开始。
    // 常规入口默认本机全部书签。固定入口直接定位到原来源和目录，不先闪现其他书签。
    filters.bookmarks={q:'',folder:entry?.source==='cloud' ? entry.folder : ''};
    filters.localBookmarks={q:'',folder:entry?.source==='local' ? entry.folder : '',selected:new Set()};
    const header=$('div',undefined,'bookmarks-header'),sources=$('div',undefined,'library-sources');
    sources.setAttribute('role','group');sources.setAttribute('aria-label','收藏来源');
    const device=button('本机书签',()=>{if(bookmarkSource!=='local')return showLocalBookmarks();});
    device.setAttribute('aria-label','查看本机收藏');device.dataset.source='local';
    const cloud=button('云端收藏',()=>{
      if(bookmarkSource==='cloud')return;
      panel.replaceChildren();return load('bookmarks');
    });
    cloud.dataset.source='cloud';
    sources.append(device,cloud);
    const close=button('',()=>d.close(),'library-close');
    close.append(glyph('close'));
    close.setAttribute('aria-label','关闭收藏夹');close.title='关闭收藏夹 (Esc)';
    header.append($('h2','收藏夹'),sources,close);
    // 原生 dialog 的遮罩和弹窗本身都会以 dialog 为事件目标，需要再用坐标区分两者。
    // 只有同一指针在遮罩上按下并完成点击才关闭，避免选中文字后拖出或点到内部留白时误关。
    function onBackdrop(e){
      if(e.target!==d||e.button!==0)return false;
      const rect=d.getBoundingClientRect();
      return e.clientX<rect.left||e.clientX>=rect.right||e.clientY<rect.top||e.clientY>=rect.bottom;
    }
    let backdropPointer=null;
    d.addEventListener('pointerdown',e=>{backdropPointer=onBackdrop(e)?e.pointerId:null;});
    d.addEventListener('pointercancel',()=>{backdropPointer=null;});
    d.addEventListener('click',e=>{
      if(backdropPointer===e.pointerId&&onBackdrop(e))d.close();
      backdropPointer=null;
    });
    d.addEventListener('keydown',e=>{
      if(e.key!=='/'||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,select,textarea,[contenteditable]'))return;
      const search=d.querySelector('.library-search input');
      if(search){e.preventDefault();search.focus();search.select();}
    });
    panel=$('section',undefined,'cloud-panel');notice=$('div','','cloud-notice');notice.role='status';
    d.append(header,notice,panel);document.body.append(d);
    d.addEventListener('close',()=>{
      if(bookmarkDialog!==d)return;
      const previous=restoreBookmarkPage();switchView(previous);
    });
    d.showModal();await switchView('bookmarks',entry?.source);
  }
  function setBookmarkSource(source){
    bookmarkSource=source;
    for(const tab of bookmarkDialog.querySelectorAll('.library-sources button')){
      tab.setAttribute('aria-pressed',String(tab.dataset.source===source));
    }
  }
  function bookmarkItem(data){
    // 本机/云端共用语义列表：标题、网址、目录逐行展示，不再生成网格卡片。
    const row=$('li',undefined,'bookmark-row'),main=$('div',undefined,'bookmark-main');
    const title=link(data.url,data.name);title.className='bookmark-title';title.title=data.name;
    const address=$('span',data.url,'bookmark-url');address.title=data.url;
    const icon=glyph('globe');icon.classList.add('site-mark');
    main.append(title,address);row.append(icon,main,$('span',data.folder||'未分类','bookmark-folder'));
    return row;
  }
  async function edit(kind,rec){
    const originBookmarkDialog=bookmarkDialog;
    const data=rec?.data||{},[d,f]=dialog(rec?'编辑记录':'新增记录');
    if(kind!=='bookmarks'){
      f.className='record-form';
      d.querySelector('h2').textContent=(rec?'编辑':'新增')+(kind==='subscriptions'?'订阅':'服务器');
    }
    field(f,'name','名称',data.name).required=true;
    if(kind==='subscriptions'){
      field(f,'category','分类',data.category||'工具');const amount=field(f,'amount','每期金额',data.amount??0,'number');amount.min='0';amount.step='0.01';
      field(f,'currency','币种',data.currency||'CNY','text',currencies.map(x=>[x,x]));

      const cycle=field(f,'cycle','付费周期',data.cycle||'monthly','text',cycles);
      const days=field(f,'days','自定义周期（天）',data.days||30,'number');days.min='1';days.max='36500';
      field(f,'due','到期日期',data.due||'','date');
      paymentField(f,'累计实付（含本期，留空待补录）',data.paidCents==null?'':(data.paidCents/100).toFixed(2));
      const flags=$('div',undefined,'record-flags');f.append(flags);
      const renew=field(flags,'autoRenew','自动续费',data.autoRenew,'checkbox');
      const archived=field(flags,'archived','已停订（保留历史投入，移出预算）',data.archived,'checkbox');
      // 隐藏的自定义天数也应退出表单校验，避免切到月付后被不可见的错误阻止提交。
      const updateCycle=()=>{
        days.parentElement.hidden=days.disabled=cycle.value!=='days';
        days.required=!days.disabled;
        renew.disabled=archived.checked||cycle.value==='once';
        if(renew.disabled)renew.checked=false;
      };
      cycle.onchange=archived.onchange=updateCycle;updateCycle();
    }
    if(kind==='bookmarks')field(f,'folder','文件夹',rec?(data.folder||''):(filters.bookmarks?.folder||''));
    if(kind==='servers'){
      field(f,'group','分组',data.group||'');
      const mode=field(f,'monitorMode','监控方式',data.monitorMode||'agent','text',[['agent','主动探针上报'],['http','HTTP 接口健康检查'],['json','JSON 指标接口']]);
      const target=field(f,'checkUrl','采集地址',data.checkUrl||'','url');
      const showTarget=()=>{target.parentElement.hidden=target.disabled=mode.value==='agent';target.required=!target.disabled;};mode.onchange=showTarget;showTarget();
    }
    const url=field(f,'url',kind==='bookmarks'?'收藏网址':'管理入口',data.url||'','url');url.required=kind==='bookmarks';
    if(kind!=='bookmarks')field(f,'notes','备注',data.notes||'');
    const error=$('p','', 'cloud-error');f.append(error);
    const save=$('button','保存','cloud-button primary');save.type='submit';
    const actions=$('div',undefined,'form-buttons');
    actions.append(button('取消',()=>d.close()),save);f.append(actions);error.role='alert';
    // 创建使用固定 UUID，可安全重试同一份表单，避免网络重试新增重复记录。
    const rid=rec?.id||crypto.randomUUID();
    f.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
      const value=Object.fromEntries(new FormData(f));
      if(kind==='subscriptions'){value.amount=Number(value.amount);value.days=Number(f.elements.days.value)||30;value.archived=f.elements.archived.checked;
        value.autoRenew=!value.archived&&f.elements.autoRenew.checked;
        value.paidCents=value.payment===''?null:Math.round(Number(value.payment)*100);delete value.payment;}
      await api('/records/'+kind+(rec?'/'+rid:''),rec?'PUT':'POST',{data:value,id:rid,version:rec?.version||0});d.close();
      // 保存可能在弹窗关闭后才完成；只刷新发起编辑的原视图，不能改写已恢复的其他模块。
      if(view===kind&&(kind!=='bookmarks'||bookmarkDialog===originBookmarkDialog))await load(kind);
    }catch(err){error.textContent=err.message;
      if(err.status===409&&rec){
        try{
          const current=(await api('/records/'+kind)).items.find(r=>r.id===rec.id);
          if(!current){error.textContent+=' 云端记录已删除，请复制当前输入后新建。';return;}
          // 普通字段冲突仍然可以保留本机输入；涉及实付的并发变更必须重新核对，不能直接覆盖。
          if(kind==='subscriptions'&&(current.data.paidCents??null)!==(data.paidCents??null)){
            error.textContent='另一台设备已修改累计实付，请复制当前输入并刷新，核对金额后再编辑。';return;
          }
          error.textContent+=' 云端最新内容：'+JSON.stringify(current.data);
          if(confirm('云端记录已变化。保留当前输入并基于最新版本重新编辑？下次点击保存将覆盖云端字段。'))rec.version=current.version;
        }catch{}
      }
    }finally{save.disabled=false;}};
  }
  function renderRows(kind,list,target){
    target.replaceChildren();
    if(!list.length){target.append($('p','还没有记录，点击新增开始。','cloud-empty'));return;}
    for(const rec of list){
      const d=rec.data,card=kind==='bookmarks'?bookmarkItem(d):$('article',undefined,'cloud-card');if(kind!=='bookmarks')card.append($('h3',d.name));
      if(kind==='subscriptions'){
        const days=dueDays(d.due);
        const top=$('div',undefined,'item-head');
        const badge=$('span',d.archived?'已停订':dueLabel(d.due),'due-badge');
        if(!d.archived&&days!=null&&days<=7)badge.classList.add(days<0?'expired':'pending');
        const title=$('div',undefined,'item-title');
        title.append(card.querySelector('h3'),$('small',d.category||'未分类'));
        const mark=$('span',Array.from(d.name.trim())[0].toUpperCase(),'item-mark');
        mark.setAttribute('aria-hidden','true');
        top.append(mark,title,badge);
        const price=$('div',undefined,'cloud-price');
        price.append((d.currency||'CNY')+' '+Number(d.amount||0).toFixed(2),$('span',' / '+(d.cycle==='days'?d.days+' 天':cycles.find(x=>x[0]===d.cycle)?.[1]||'每月')));
        card.append(top,price,$('div',d.paidCents==null?'累计实付 · 待补录':'累计实付 · '+(d.currency||'CNY')+' '+(d.paidCents/100).toFixed(2),'ledger-paid'));
        if(!d.archived&&(d.due||d.autoRenew))card.append($('small',[d.due,d.autoRenew?'自动续费':''].filter(Boolean).join(' · ')));
      }else if(kind==='servers'){
        const mode=d.monitorMode||'agent';
        const serverTitle=card.querySelector('h3');
        serverTitle.prepend(glyph('servers'));
        if(d.group)serverTitle.append($('small',d.group));
        if(mode!=='agent'){
          const check=rec.check;
          // 接口健康与主机指标使用各自的时间戳；历史 200 不能被呈现为当前仍然正常。
          const stale=check&&(!check.checked||Date.now()/1000-check.checked>serverStaleSeconds);
          const state=offline?'离线快照 · 上次检查':stale?'接口状态已过期 · 上次检查':check?.ok?'接口正常':'采集失败';
          card.append($('p',check?`${state}${offline||stale?(check.ok?'正常':'失败'):''} · HTTP ${check.status??'—'} · ${check.latencyMs??'—'} ms`:'尚未检查'));
          if(check?.checked)card.append($('small','检查于 '+new Date(check.checked*1000).toLocaleString()));
          if(check?.error)card.append($('p',check.error,'cloud-error'));
          card.append(button('立即检查',async()=>{await api('/checks/'+rec.id+'/refresh','POST');await load('servers');}),button('配置访问令牌',async()=>{
            const [dlg,f]=dialog('设置指标接口令牌');const key=field(f,'key','令牌（仅后台保存）','','password');const submit=$('button','保存','cloud-button');submit.type='submit';f.append(submit);const error=$('p','', 'cloud-error');f.append(error);
            f.onsubmit=async e=>{e.preventDefault();try{await api('/checks/'+rec.id+'/key','PUT',{key:key.value});dlg.close();}catch(err){error.textContent=err.message;}};
          }));
        }
        const m=rec.metrics,age=rec.received?Math.max(Date.now()/1000-rec.received,m?.sampledAt?Date.now()/1000-m.sampledAt:Infinity):Infinity;
        if(mode!=='http')card.append($('p',!m?(mode==='agent'?'等待探针上报':'等待指标采集'):offline?'离线快照 · 上次采样':age>serverStaleSeconds?'数据已过期':'近期收到上报',age>serverStaleSeconds?'cloud-muted':'cloud-good'));
        card.classList.add('server-card');
        if(m){
          const specs=m.hostSpecs||{};
          const config=$('section',undefined,'server-specs');
          const fields=$('dl');
          for(const [label,value] of [
            ['CPU 型号',specs.cpuModel],['逻辑核数',specs.logicalCpus],
            ['操作系统',specs.os],['系统架构',specs.architecture],['内核版本',specs.kernel],
            ['内存总容量',bytes(m.memoryTotal)],['根分区容量',bytes(m.diskTotal)]
          ]){
            if(value)fields.append($('dt',label),$('dd',String(value)));
          }
          config.append($('h4','服务器配置'),fields);

          const traffic=$('div',undefined,'traffic');
          for(const [label,total] of [['累计上传',m.txBytes],['累计下载',m.rxBytes]]){
            const tile=$('div'),caption=$('small',label);
            caption.prepend(glyph(label==='累计上传'?'up':'down'));tile.append(caption,$('strong',bytes(total)));traffic.append(tile);
          }
          card.append(traffic);
          const detail=$('div',undefined,'server-details');
          for(const [label,value,hint] of [
            ['CPU',m.cpu,''],
            ['内存',m.memoryTotal>0?100*m.memoryUsed/m.memoryTotal:null,bytes(m.memoryUsed)+' / '+bytes(m.memoryTotal)],
            ['磁盘',m.diskTotal>0?100*m.diskUsed/m.diskTotal:null,bytes(m.diskUsed)+' / '+bytes(m.diskTotal)]
          ]){
            const line=$('div',undefined,'metric-line');line.append($('span',label));
            const number=Number.isFinite(value)?value.toFixed(1)+'%':'—';
            line.append($('strong',number));
            const meter=$('progress');meter.max=100;meter.value=Number.isFinite(value)?value:0;
            meter.setAttribute('aria-label',label+' '+number);meter.title=hint||number;
            if(value>=90)meter.className='critical';else if(value>=70)meter.className='warning';
            line.append(meter);detail.append(line);
          }
          detail.append($('p',`${offline||age>serverStaleSeconds?'上次采样 · ':''}平均接收速度 ${rec.networkRates?bytes(rec.networkRates.rx)+'/s':'—'} · 平均发送速度 ${rec.networkRates?bytes(rec.networkRates.tx)+'/s':'—'}`));
          const uptime=Math.floor((m.uptime||0)/86400)+' 天 '+Math.floor(((m.uptime||0)%86400)/3600)+' 小时';
          detail.append($('small','运行 '+uptime+(m.networkScope?' · '+m.networkScope:'')),$('small','收到于 '+new Date(rec.received*1000).toLocaleString()));
          card.append(detail,config);
        }
        if(mode==='agent')card.append(button('配置探针',async()=>{
          if(!confirm('生成新令牌会使此服务器的旧探针令牌失效，继续？'))return;
          const result=await api('/agents/'+rec.id+'/token','POST');const [dlg,f]=dialog('探针配置（令牌仅显示本次）');
          const area=$('textarea');area.readOnly=true;area.rows=8;area.value=JSON.stringify({url:conn.url,id:rec.id,token:result.token,interval:serverRefreshSeconds},null,2);f.append(area,button('关闭',()=>dlg.close()));
        }));
      }
      if(d.url&&kind!=='bookmarks')card.append(link(d.url,'打开管理入口'));
      if(d.notes)card.append($('p',d.notes,'cloud-muted'));
      const actions=$('div',undefined,'cloud-actions');if(kind==='subscriptions')actions.append(button(d.paidCents==null?'补录实付':'记一笔',()=>recordPayment(rec)));
      actions.append(button('编辑',()=>edit(kind,rec)),button('删除',async()=>{if(confirm(`删除“${d.name}”？`+(d.paidCents?'此操作也会移除对应的历史投入。仅停止续费请在编辑中勾选已停订。':''))){await api('/records/'+kind+'/'+rec.id+'?version='+rec.version,'DELETE');await load(kind);}}));if(kind==='servers'){
        const menu=$('details',undefined,'server-menu'),trigger=$('summary','···');
        trigger.setAttribute('aria-label','管理 '+d.name);trigger.title='管理服务器';
        const controls=$('div',undefined,'server-controls');
        controls.append(...card.querySelectorAll(':scope > button'),actions);
        menu.append(trigger,controls);card.prepend(menu);
      }else card.append(actions);
      target.append(card);
    }
  }
  async function load(kind){
    // 删除、保存或检查请求的迟到回调也必须遵守当前视图归属。
    const onHome=kind==='shortcuts';
    const targetView=onHome?'home':kind;
    if(view!==targetView||(kind==='bookmarks'&&!bookmarkDialog))return;
    if(kind==='servers')serverReadAt=Date.now();
    if(kind==='bookmarks')setBookmarkSource('cloud');
    const generation=++loadGeneration,session={...conn};
    if(!onHome)message('正在读取云端数据…');
    const current=()=>view===targetView&&generation===loadGeneration&&conn.token===session.token&&conn.url===session.url;
    if(kind==='bookmarks'&&!panel.querySelector('.cloud-toolbar')){
      // 本机收藏完全由浏览器提供，初次配置或云端不可达时仍须有独立入口。
      panel.replaceChildren();heading('云端收藏','收藏可在已登录的电脑间共享。');
      if(!conn.token){
        panel.append(button('前往设置登录',()=>switchView('settings'),'cloud-button primary'));
        message('登录后即可查看和导入云端收藏。');return;
      }
      panel.append(button('重试云端收藏',()=>load('bookmarks')));
    }
    const key='cloudCache:'+session.url+':'+session.username+':'+kind;
    try{
      const result=await api('/records/'+kind);if(!current())return;
      offline=false;rows=result.items;lastSync=Date.now();
      await navigator.locks.request('tab-out-cloud-session',async()=>{
        const persisted=(await local.get('cloudConnection')).cloudConnection;
        if(current()&&persisted?.token===session.token&&persisted?.url===session.url)await local.set({[key]:{items:result.items,time:lastSync}});
      });
      // storage IPC 期间可能退出或切换页面，旧请求不能重新渲染列表或恢复已清理的缓存。
      if(!current())return;
      if(onHome){home.render(rows,{connected:true});message('');}
      else{renderList(kind);message('已从云端读取 · '+new Date(lastSync).toLocaleTimeString());}
    }catch(e){
      if(!current())return;
      const cache=(await local.get(key))[key];if(!current())return;
      if(onHome){
        offline=!!e.network;
        home.render(offline&&cache ? cache.items : [],{connected:true,readOnly:true});
        message(e.message);
      }else if(cache&&conn.token&&e.network){offline=true;rows=cache.items;renderList(kind);message('离线只读快照 · '+new Date(cache.time).toLocaleString()+' · '+e.message);}
      else{
        message(e.message);
        if(!panel.childElementCount)panel.append(button('重新加载',()=>load(kind)));
      }
    }
  }

  // 两个来源复用同一套目录导航和搜索。浏览器用目录 ID、云端用完整路径，
  // 都只比较当前目录本身，选中父目录时不能把子孙目录的书签一并列出。
  function createLibrary({state,folders,items,render}){
    const localSource=bookmarkSource==='local';
    const old=panel.querySelector('.library'),oldSearch=old?.querySelector('input[type=search]');
    const editing=oldSearch&&oldSearch===document.activeElement;
    const oldListTop=old?.querySelector('.bookmark-list').scrollTop;
    const oldDirsTop=old?.querySelector('.library-folders').scrollTop;
    const layout=$('div',undefined,'library'),side=$('aside',undefined,'library-side'),main=$('div',undefined,'library-main');
    const searchWrap=$('div',undefined,'library-search'),search=$('input');
    search.type='search';search.placeholder=localSource?'搜索收藏或文件夹':'搜索云端收藏';
    search.setAttribute('aria-label',localSource?'搜索本机书签':'搜索云端收藏');
    search.value=state.q;
    const clear=button('',()=>{search.value='';draw();search.focus();},'library-clear');
    clear.append(glyph('close'));
    clear.setAttribute('aria-label','清除搜索');clear.title='清除搜索';
    searchWrap.append(glyph('search'),search,clear);
    const dirs=$('div',undefined,'library-folders'),tools=$('div',undefined,'library-tools');
    dirs.setAttribute('role','group');dirs.setAttribute('aria-label','文件夹，用上下方向键切换');
    const path=$('strong',undefined,'library-path'),count=$('small');
    count.setAttribute('role','status');tools.append(path,count);
    const list=$('ul',undefined,'bookmark-list');
    const buttonsById=new Map();
    for(const folder of folders){
      const btn=button('',()=>{state.folder=folder.id;draw();},'library-folder');
      btn.title=folder.path||folder.name;
      if(!localSource)btn.setAttribute('aria-label',btn.title);
      btn.style.paddingInlineStart=(10+Math.min(5,folder.depth)*12)+'px';
      btn.append(glyph('folder'),$('span',folder.name),$('small',String(folder.count)));
      dirs.append(btn);buttonsById.set(folder.id,btn);
    }
    if(!buttonsById.has(state.folder)){
      // 固定目录被移除后，不可把“打开本组”错误地作用到全部书签。
      state.folder='';
      message('原文件夹已不存在。可在首页的管理快捷方式中取消固定。');
    }
    const source=localSource?'local':'cloud';
    let addresses=[];
    const pin=button('',async()=>{
      const folder=state.folder;
      if(!folder||pin.disabled)return;
      pin.disabled=true;
      const keep=!home.hasFolder(source,folder);
      try{
        await home.setFolder(source,folder,keep);
        if(pin.isConnected && state.folder===folder){
          drawPin();
          message(keep?'已固定到本机首页':'已从首页取消固定');
        }
      }finally{pin.disabled=false;}
    });
    function drawPin(){
      pin.hidden=!state.folder;
      const fixed=home.hasFolder(source,state.folder);
      pin.textContent=fixed?'取消固定':'固定到首页';
      pin.setAttribute('aria-pressed',String(fixed));
      pin.title='只调整这台电脑的首页，不修改收藏夹内容';
    }
    const launch=button('',async()=>{
      const urls=addresses.slice();
      if(!urls.length||launch.disabled)return;
      if(urls.length>10&&!confirm('将在后台打开 '+urls.length+' 个网址，继续吗？'))return;
      launch.disabled=true;
      let opened=0;
      // 不把书签程序、内部页面和带登录信息的链接交给批量操作。逐个创建以保持原顺序。
      for(const url of urls){
        if(!launch.isConnected)break;
        try{await chrome.tabs.create({url,active:false});opened++;}catch{}
      }
      if(launch.isConnected){
        launch.disabled=!addresses.length;
        message('已在后台打开 '+opened+' 个网址'+(opened===urls.length?'':'，其余网址未打开'));
      }
    });
    launch.title='只打开当前目录下匹配的网页，重复网址只打开一次';
    pin.classList.add('folder-pin');
    launch.classList.add('folder-launch');
    tools.append(pin,launch);
    const active=()=>buttonsById.get(state.folder);
    function draw(){
      state.q=search.value;
      const q=state.q.trim().toLowerCase();
      clear.hidden=!state.q;
      path.title=path.textContent=active().title;
      for(const [id,btn] of buttonsById){
        const current=id===state.folder;
        btn.setAttribute('aria-pressed',String(current));
        btn.tabIndex=current?0:-1;
      }
      const matches=items.filter(item=>{
        const data=localSource?item:item.data;
        return (!state.folder||(localSource?data.folderId:data.folder)===state.folder)
          &&(!q||[data.name,data.url,data.folder].some(value=>value?.toLowerCase().includes(q)));
      });
      drawPin();
      const urls=new Set();
      if(state.folder)for(const item of matches){
        try{
          const u=new URL((localSource?item:item.data).url);
          if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)urls.add(u.href);
        }catch{}
      }
      addresses=[...urls];
      launch.hidden=!state.folder;
      launch.disabled=!addresses.length;
      launch.textContent=(q?'打开匹配项':'打开本组')+' ('+addresses.length+')';
      count.textContent=(q?'匹配 ':'')+matches.length+' 项';
      list.replaceChildren();list.scrollTop=0;
      render(matches,list);
      if(!matches.length){
        const empty=$('li',undefined,'library-empty');
        empty.append($('strong',q?'没有匹配的书签':state.folder?'此文件夹没有直属书签':'暂无书签'));
        if(q&&state.folder){
          empty.append(button('在全部书签中搜索',()=>{
            state.folder='';draw();active().scrollIntoView({block:'nearest'});search.focus();
          }));
        }else if(q)empty.append(button('清空关键词',()=>clear.click()));
        else if(state.folder)empty.append($('span','可从左侧选择其他文件夹。'));
        else if(!localSource)empty.append($('span','可点击「新增」，或从本机书签批量导入。'));
        list.append(empty);
      }
    }
    // 目录只占一个 Tab 停靠点，避免必须穿过全部文件夹才能进入右侧操作区。
    dirs.onkeydown=e=>{
      const btn=active();
      const target={ArrowUp:btn.previousElementSibling,ArrowDown:btn.nextElementSibling,
        Home:dirs.firstElementChild,End:dirs.lastElementChild}[e.key];
      if(target instanceof HTMLButtonElement){e.preventDefault();target.click();target.focus();}
    };
    search.oninput=draw;
    search.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='ArrowDown'){e.preventDefault();active().focus();}
      if(e.key==='Escape'){e.preventDefault();bookmarkDialog?.close();}
    };
    side.append(searchWrap,dirs);main.append(tools,list);layout.append(side,main);
    // 在工具栏装配完后再渲染，云端定时刷新时保留阅读位置及正在输入的关键词和光标。
    function mount(){
      panel.replaceChildren(layout);draw();
      if(old){
        dirs.scrollTop=oldDirsTop;list.scrollTop=oldListTop;
        if(editing){search.focus();search.setSelectionRange(oldSearch.selectionStart,oldSearch.selectionEnd);}
      }else{
        active().scrollIntoView({block:'nearest'});search.focus({preventScroll:true});
      }
    }
    return {mount,draw,tools};
  }
  function renderCloudBookmarks(){
    const state=filters.bookmarks,counts=new Map([['',rows.length]]);
    for(const {data} of rows){
      const parts=(data.folder||'').split(' / ');
      if(!parts[0])continue;
      // 保留没有直属书签的上级目录入口，数量只计算完整路径相同的书签。
      for(let i=1;i<parts.length;i++){
        const path=parts.slice(0,i).join(' / ');
        if(!counts.has(path))counts.set(path,0);
      }
      counts.set(data.folder,(counts.get(data.folder)||0)+1);
    }
    const folders=[...counts.keys()].sort().map(path=>({
      id:path,path,name:path.split(' / ').at(-1)||'全部云端书签',
      count:counts.get(path),depth:path.split(' / ').length-1
    }));
    const library=createLibrary({state,folders,items:rows,render(matches,list){
      if(matches.length)renderRows('bookmarks',matches,list);
      if(offline)list.querySelectorAll('button').forEach(b=>b.disabled=true);
    }});
    const add=button('＋ 新增',()=>edit('bookmarks'),'cloud-button primary');add.disabled=offline;
    library.tools.classList.add('cloud-toolbar');
    library.tools.append(button('刷新',()=>load('bookmarks')),add);
    library.mount();
  }
  function pageTitle(title,description,reload){
    const line=$('div',undefined,'page-title'),labels=$('div');
    const refresh=button('刷新',reload);refresh.prepend(glyph('refresh'));
    labels.append($('h2',title),$('p',description,'cloud-muted'));
    line.append(labels,refresh);panel.append(line);return line;
  }
  function renderList(kind){
    if(kind==='bookmarks')return renderCloudBookmarks();
    const filter=filters[kind] ||= {q:'',category:'',due:''};
    const ledger=kind==='subscriptions';
    // 请求发出后用户可能才开始输入。保留最新的光标位置，不挪走焦点。
    const old=panel.querySelector('.list-search input'),editing=old&&old===document.activeElement;
    panel.replaceChildren();
    const description=ledger?'预算按周期折算，历史总投入只统计已录入的实付金额。':rows.length+' 台服务器 · 每小时更新';
    const title=pageTitle(names[kind],description,()=>load(kind));
    const add=button('＋ 新增',()=>edit(kind),'cloud-button primary');add.disabled=offline;title.append(add);
    if(ledger&&rows.length)panel.append(spendingSummary());
    const bar=$('div',undefined,'cloud-toolbar list-tools'),wrap=$('div',undefined,'list-search');
    const search=$('input');search.placeholder=ledger?'搜索名称、分类或备注':'搜索服务器、分组或配置';
    search.setAttribute('aria-label',search.placeholder);search.type='search';search.value=filter.q;
    wrap.append(glyph('search'),search);bar.append(wrap);
    function selector(label,entries,value){
      const el=$('select');el.setAttribute('aria-label',label);
      for(const [v,t]of entries)el.add(new Option(t,v));
      el.value=value;if(el.selectedIndex<0)el.selectedIndex=0;bar.append(el);return el;
    }
    let category,due;
    if(ledger){
      category=selector('分类筛选',[['','全部分类'],...Array.from(new Set(rows.map(r=>r.data.category||'未分类'))).sort().map(x=>[x,x])],filter.category);
      due=selector('到期筛选',[['','全部到期状态'],['archived','已停订'],['expired','已过期'],['soon','7 天内到期'],['month','30 天内到期'],['unset','未设到期日'],['missing','待补录实付']],filter.due);
    }
    const count=$('small');count.role='status';
    const reset=button('清空筛选',()=>{search.value='';if(ledger)category.value=due.value='';draw();search.focus();});
    bar.append(reset,count);
    const cards=$('div',undefined,ledger?'cloud-grid ledger-grid':'cloud-grid server-grid');panel.append(bar,cards);
    const draw=()=>{
      filter.q=search.value;filter.category=category?.value||'';filter.due=due?.value||'';
      const q=search.value.toLowerCase().trim();
      // 仅搜索用户可见的内容，不让内部字段名和数据库编码干扰结果。
      let filtered=rows.filter(({data:d,metrics})=>[d.name,d.category,d.group,d.notes,d.url,d.currency,d.due,...Object.values(metrics?.hostSpecs||{})]
        .some(value=>value!=null&&String(value).toLowerCase().includes(q)));
      if(category?.value)filtered=filtered.filter(r=>(r.data.category||'未分类')===category.value);
      if(due?.value)filtered=filtered.filter(({data:d})=>{
        if(due.value==='missing')return d.paidCents==null;
        if(due.value==='archived')return d.archived;
        if(d.archived)return false;
        const n=dueDays(d.due);
        return due.value==='unset'?n===null:due.value==='expired'?n!==null&&n<0:n!==null&&n>=0&&n<=(due.value==='soon'?7:30);
      });
      if(ledger)filtered.sort(({data:a},{data:b})=>Number(!!a.archived)-Number(!!b.archived)||(a.due||'9999').localeCompare(b.due||'9999'));
      reset.hidden=!(q||filter.category||filter.due);
      count.textContent=(reset.hidden?'共 ':filtered.length+' / ')+rows.length+(ledger?' 项':' 台');
      if(!filtered.length&&rows.length){
        cards.replaceChildren($('p','没有匹配的'+(ledger?'订阅':'服务器')+'，请更换关键词或清空筛选。','cloud-empty'));
      }else renderRows(kind,filtered,cards);
      if(offline)cards.querySelectorAll('button').forEach(b=>b.disabled=true);
    };
    for(const input of [search,category,due].filter(Boolean))input.addEventListener(input===search?'input':'change',draw);
    draw();
    if(editing){search.focus({preventScroll:true});search.setSelectionRange(old.selectionStart,old.selectionEnd);}
  }
  async function showLocalBookmarks(){
    setBookmarkSource('local');
    const generation=++loadGeneration;
    const current=()=>view==='bookmarks'&&bookmarkDialog&&generation===loadGeneration;
    message('');
    panel.replaceChildren();
    const retry=button('读取本机书签',showLocalBookmarks);
    panel.append(retry);
    // 读取权限只在打开收藏时申请。拒绝后可重新授权，也可以直接切换到云端。
    if(!await chrome.permissions.request({permissions:['bookmarks']})){
      if(current())message('未授权读取收藏，请点击读取本机书签授权。');
      return;
    }
    const tree=await chrome.bookmarks.getTree();
    if(!current())return;
    const books=[],directories=[];
    function walk(nodes,parents){
      for(const node of nodes){
        if(node.url){
          // 只记录直属目录用于展示，完整路径仍用于导入云端。
          const parent=parents.at(-1);
          if(parent)parent.count++;
          const path=parents.map(f=>f.name).join(' / ');
          books.push({id:node.id,name:node.title||node.url,url:node.url,folder:path,folderId:parent?.id});
        }else{
          // 同名或未命名的目录也按浏览器 ID 区分。
          const folder={id:node.id,name:node.title||'未命名文件夹',count:0,depth:parents.length};
          folder.path=[...parents.map(f=>f.name),folder.name].join(' / ');
          directories.push(folder);
          walk(node.children||[],[...parents,folder]);
        }
      }
    }
    // 跳过浏览器提供的虚拟根节点，保留书签栏及其下的实际目录。
    walk(tree.flatMap(root=>root.children||[]),[]);
    const state=filters.localBookmarks,selected=state.selected;
    const folders=[{id:'',name:'全部书签',count:books.length,depth:0},...directories];
    const eligible=books.filter(b=>/^https?:/i.test(b.url));
    const available=new Set(eligible.map(b=>b.id));
    for(const id of selected)if(!available.has(id))selected.delete(id);
    const {mount,draw,tools}=createLibrary({state,folders,items:books,render});
    const selectAll=$('input');selectAll.type='checkbox';
    const allLabel=$('label','全选');allLabel.prepend(selectAll);
    const dest=$('select');dest.setAttribute('aria-label','导入位置');
    for(const [value,label] of [['original','保留原文件夹'],['custom','指定云端文件夹']]){
      const opt=$('option',label);opt.value=value;dest.append(opt);
    }
    const destName=$('input');destName.placeholder='云端文件夹名称';destName.hidden=true;
    dest.onchange=()=>{destName.hidden=dest.value!=='custom';if(!destName.hidden)destName.focus();};
    destName.setAttribute('aria-label','云端文件夹名称');
    let visible=[],importing=false;
    const importButton=button('批量导入',async()=>{
      if(importing||!selected.size)return;
      const folder=destName.value.trim();
      if(dest.value==='custom'&&!folder){destName.focus();throw Error('请填写云端文件夹名称');}
      const items=books.filter(b=>selected.has(b.id)).map(b=>({name:b.name,url:b.url,folder:dest.value==='custom'?folder:b.folder}));
      if(!confirm('将 '+items.length+' 项书签复制到云端？'))return;
      importing=true;updateSelection();
      try{
        const existing=(await api('/records/bookmarks')).items;
        if(!current())return;
        const seen=new Set(existing.map(r=>JSON.stringify([r.data.folder||'',r.data.url])));
        const incoming=[];
        for(const data of items){
          const key=JSON.stringify([data.folder,data.url]);
          if(!seen.has(key)){seen.add(key);incoming.push({id:crypto.randomUUID(),data});}
        }
        const result=await api('/import','POST',{schemaVersion:1,records:{bookmarks:incoming,subscriptions:[],servers:[]}});
        if(current()){
          selected.clear();draw();
          const repeated=items.length-result.added;
          message('导入完成，新增 '+result.added+' 项'+(repeated?'，跳过重复 '+repeated+' 项':''));
        }
      }catch(error){if(current())message(error.message);}
      finally{importing=false;if(current())updateSelection();}
    },'cloud-button primary');
    const count=$('small',undefined,'library-selected');count.setAttribute('role','status');
    const clear=button('取消选择',()=>{selected.clear();draw();selectAll.focus();});
    const login=button('登录后导入',()=>switchView('settings'));
    login.hidden=true;
    tools.append(allLabel,count,clear,dest,destName,importButton,login);
    function updateSelection(){
      const importable=visible.filter(b=>available.has(b.id));
      const n=importable.filter(b=>selected.has(b.id)).length;
      selectAll.disabled=importing||!importable.length;
      selectAll.checked=!!n&&n===importable.length;selectAll.indeterminate=n>0&&n<importable.length;
      clear.hidden=count.hidden=!selected.size;
      dest.hidden=!selected.size||!conn.token;
      login.hidden=!selected.size||!!conn.token;
      importButton.hidden=!login.hidden;
      destName.hidden=dest.hidden||dest.value!=='custom';
      clear.disabled=dest.disabled=destName.disabled=importing;
      importButton.disabled=importing||!conn.token||!selected.size;
      importButton.textContent=importing?'导入中…':'批量导入';
      importButton.title=conn.token?'将已勾选的本机书签复制到云端':'请先在设置中登录云端';
      count.textContent='已选 '+selected.size+' 项';
      count.title='包含其他目录或筛选条件下选中的书签';
    }
    function render(matches,list){
      visible=matches;
      for(const b of visible){
        const row=bookmarkItem(b),check=$('input');check.type='checkbox';check.checked=selected.has(b.id);
        check.disabled=!available.has(b.id);check.setAttribute('aria-label','选择 '+b.name);
        if(check.disabled)check.title='只支持导入 HTTP 或 HTTPS 网址';
        check.onchange=()=>{
          if(importing){check.checked=selected.has(b.id);return;}
          if(check.checked)selected.add(b.id);else selected.delete(b.id);
          updateSelection();
        };
        row.prepend(check);list.append(row);
      }
      updateSelection();
    }
    selectAll.onchange=()=>{
      for(const b of visible)if(available.has(b.id)){
        if(selectAll.checked)selected.add(b.id);else selected.delete(b.id);
      }
      draw();
    };
    mount();
  }
  function settings(){
    const layout=$('div',undefined,'settings-grid');
    const account=$('section'),backup=$('section');
    panel.append(layout);
    window.tabOutAppearance.renderSettings(layout);
    layout.append(account);
    account.append($('h2',conn.token?'云端账号':'连接你的云端'),$('p',conn.token?'当前设备 · '+conn.label:'在各台电脑登录同一个账号，即可同步数据。','cloud-muted'));
    const f=$('form',undefined,'cloud-form');account.append(f);
    const url=field(f,'url','后台地址',conn.url||'','url');url.placeholder='https://dashboard.example.com';url.required=true;
    field(f,'label','设备名称',conn.label||'我的电脑');
    const username=field(f,'username','账号',conn.username||'admin');username.autocomplete='username';
    const password=field(f,'password','密码','','password');password.autocomplete='current-password';password.required=true;
    const submit=$('button','连接并登录','cloud-button primary');submit.type='submit';f.append(submit);
    f.onsubmit=async e=>{e.preventDefault();try{
      const u=new URL(url.value);if(u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('请填写后台的根地址');
      if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw Error('远程后台必须使用 HTTPS');
      const ok=await chrome.permissions.request({origins:[u.origin+'/*']});if(!ok)throw Error('需要授权访问该后台');
      submit.disabled=true;const r=await fetch(u.origin+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:username.value,password:password.value,label:f.elements.label.value}),signal:AbortSignal.timeout(20000),redirect:'error'});const d=await r.json();if(!r.ok)throw Error(d.detail||'登录失败');
      await navigator.locks.request('tab-out-cloud-session',async()=>{conn={url:u.origin,token:d.token,username:d.username,label:f.elements.label.value};await local.set({cloudConnection:conn});});password.value='';rows=[];message('云端已连接');
    }catch(err){message(err.message);}finally{submit.disabled=false;}};
    if(!conn.token)return;
    backup.className='backup-settings';
    layout.append(backup);
    const devices=$('div',undefined,'settings-actions');account.append(devices);
    devices.append(button('退出当前设备',async()=>{const session={...conn};let revokeError='';try{await api('/logout','POST');}catch(e){revokeError='后台未确认撤销；本机已退出。';}finally{if(await clearSession(session)){await switchView('settings');message(revokeError||'已退出当前设备');}}}));
    devices.prepend(button('查看并管理设备',async()=>{
      const result=await api('/sessions');const [dlg,f]=dialog('设备会话');
      for(const item of result.items){const row=$('div',undefined,'session-row');row.append($('p',item.label+(item.current?'（当前设备）':'')),button('撤销该设备',async()=>{const session={...conn};await api('/sessions/'+item.id,'DELETE');if(item.current){await clearSession(session);}row.remove();}));f.append(row);}f.append(button('关闭',()=>dlg.close()));
    }));
    backup.append($('h2','备份与迁移'),button('导出云端数据（不含凭据）',async()=>{
      const data={schemaVersion:1,exportedAt:new Date().toISOString(),records:{}};for(const kind of ['subscriptions','bookmarks','servers','shortcuts'])data.records[kind]=(await api('/records/'+kind)).items.map(r=>({id:r.id,data:r.data}));
      const a=$('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download='my-tab-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }));
    const file=$('input');file.type='file';file.accept='.json';file.setAttribute('aria-label','选择 JSON 备份');backup.append(file,button('导入所选备份',async()=>{
      if(!file.files[0]||file.files[0].size>1e6)throw Error('请选择小于 1 MB 的 JSON 文件');const data=JSON.parse(await file.files[0].text());if(data.schemaVersion!==1||!data.records)throw Error('备份版本不支持');
      let count=0;for(const kind of ['subscriptions','bookmarks','servers']){if(!Array.isArray(data.records[kind]))throw Error('备份格式不正确');count+=data.records[kind].length;}
      if(Object.hasOwn(data.records,'shortcuts')){
        if(!Array.isArray(data.records.shortcuts))throw Error('备份格式不正确');
        count+=data.records.shortcuts.length;
      }
      if(!confirm(`导入 ${count} 项记录？同 ID 已存在的记录保留云端版本。建议先导出当前备份。`))return;
      const result=await api('/import','POST',data);message(`导入完成，新增 ${result.added} 项，跳过 ${result.skipped} 项；原数据已在后台留存备份`);
    }));
  }
  async function switchView(next,source){
    if(next==='bookmarks'&&!bookmarkDialog)return openBookmarks();
    if(next!=='bookmarks'&&bookmarkDialog)restoreBookmarkPage();
    loadGeneration++;view=next;offline=false;
    if(next!=='bookmarks'){
      const changed=document.body.dataset.view!==next;
      document.body.dataset.view=next;
      // 首页保留独立底栏，管理页面把同一组按钮移入页首，防止遮住下方的操作。
      if(next==='home'&&nav.parentElement!==root)root.append(nav);
      if(next!=='home'&&nav.parentElement!==header)header.insertBefore(nav,buttons.settings);
      if(changed)window.scrollTo(0,0);
      for(const [key,item] of Object.entries(buttons)){
        item.classList.toggle('active',key===next);
        if(key===next)item.setAttribute('aria-current','page');
        else item.removeAttribute('aria-current');
      }
      home.section.hidden=next!=='home';
      tabs.hidden=next!=='tabs';
      basePanel.hidden=next==='tabs'||next==='home';
    }
    panel.replaceChildren();message('');
    if(!conn.token&&['subscriptions','servers'].includes(view)){
      const prompt=$('div',undefined,'connect-prompt');
      prompt.append(glyph(view),$('h2',names[view]),$('p','连接云端账号，即可在不同电脑上查看和管理数据。','cloud-muted'),
        button('前往设置',()=>switchView('settings'),'cloud-button primary'));
      panel.append(prompt);return;
    }
    if(view==='home'){
      home.render([],{connected:!!conn.token,loading:!!conn.token});
      overview.refresh();
      if(conn.token)await load('shortcuts');
    }else if(view==='settings')settings();else if(view==='bookmarks')await (source==='cloud'?load('bookmarks'):showLocalBookmarks());else if(view!=='tabs')await load(view);
  }
  // 打开服务器页或手动刷新仍可读取已有快照，定时与聚焦刷新共用一小时间隔。
  const refreshOpenList=()=>{
    // 不在搜索、选择筛选项或操作菜单期间重建 DOM，否则会丢失焦点、光标和中文输入法候选。
    if(!conn.token||document.visibilityState!=='visible'||document.querySelector('dialog:not(.bookmarks-dialog),.server-menu[open]')||
        panel.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea'))return;
    const serverDue=view==='servers'&&Date.now()-serverReadAt>=serverRefreshSeconds*1000;
    if(serverDue||view==='subscriptions'||(view==='bookmarks'&&bookmarkSource==='cloud'))load(view);
  };
  setInterval(refreshOpenList,60000);
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.cloudConnection){conn=changes.cloudConnection.newValue||{};home.reset();overview.reset();rows=[];offline=false;const next=bookmarkDialog?restoreBookmarkPage():view;document.querySelectorAll('dialog').forEach(d=>d.close());loadGeneration++;switchView(next);}});
  window.addEventListener('focus',refreshOpenList);
  // 聚焦或定时同步其他设备的更新，避开正在进行的图标操作。
  const refreshHome=()=>{
    if(view==='home'&&conn.token&&document.visibilityState==='visible'&&!document.querySelector('dialog[open]'))load('shortcuts');
  };
  window.addEventListener('focus',refreshHome);
  setInterval(refreshHome,60000);
  switchView('home');
})();
