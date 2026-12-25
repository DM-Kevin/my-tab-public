/* 背景只保存在当前浏览器。选中的在线图片也编码为本地副本，后续打开新标签页可离线显示。 */
(() => {
  'use strict';
  const storageKey='workspaceWallpaper';
  const galleryOrigin='https://picsum.photos';
  const galleryPageSize=12;
  let revision=0;
  function apply(value){
    const image=typeof value==='string'&&value.startsWith('data:image/jpeg;base64,')?value:'';
    document.documentElement.classList.toggle('custom-wallpaper',!!image);
    document.documentElement.style.setProperty('--wallpaper',image?'url("'+image+'")':'none');
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes[storageKey]){revision++;apply(changes[storageKey].newValue);}
  });
  const initial=revision;
  chrome.storage.local.get(storageKey).then(data=>{if(initial===revision)apply(data[storageKey]);});
  function renderSettings(panel){
    const section=document.createElement('section');section.className='wallpaper-settings';
    const title=document.createElement('h2');title.textContent='新标签页背景';
    const caption=document.createElement('p');caption.className='cloud-muted';caption.textContent='浅色模式显示所选图片，切换到深色时隐藏自定义背景。';
    const controls=document.createElement('div');controls.className='cloud-toolbar';
    const status=document.createElement('small');status.role='status';
    const choices=document.createElement('div');choices.className='wallpaper-choices';
    let request=0;
    // 解码后缩放并重新编码，同时限制体积，避免高分辨率图片耗尽浏览器存储额度。
    async function save(blob,ticket){
      if(blob.size>16*1024*1024)throw Error('请选择 16 MB 以内的图片');
      const bitmap=await createImageBitmap(blob);
      try{
        const ratio=Math.min(1,1920/bitmap.width,1200/bitmap.height);
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
        canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
        if(ticket!==request)return;
        await chrome.storage.local.set({[storageKey]:canvas.toDataURL('image/jpeg',0.82)});
        if(ticket===request)status.textContent='背景已保存';
      }finally{bitmap.close();}
    }
    async function choose(getBlob){
      const ticket=++request;status.textContent='正在载入图片…';
      try{await save(await getBlob(),ticket);}catch(e){if(ticket===request)status.textContent='图片载入失败，可重新选择或上传本地图片。'+(e.message.includes('16 MB')?e.message:'');}
    }
    const file=document.createElement('input');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/avif';file.hidden=true;
    file.onchange=()=>{const chosen=file.files[0];file.value='';if(chosen)choose(()=>chosen);};
    function control(label,fn){const b=document.createElement('button');b.type='button';b.className='cloud-button';b.textContent=label;b.onclick=fn;return b;}
    controls.append(control('上传图片',()=>file.click()),control('恢复默认背景',async()=>{++request;await chrome.storage.local.remove(storageKey);status.textContent='已恢复默认背景';}),status);
    const gallery=document.createElement('div');
    gallery.hidden=true;
    const galleryStatus=document.createElement('small');
    galleryStatus.role='status';
    const pages=document.createElement('div');
    pages.className='cloud-toolbar';
    let currentPage=0;
    let loadingPage=false;
    const previous=control('上一页',()=>loadPage(currentPage-1));
    const next=control('下一页',()=>loadPage(currentPage+1));
    pages.append(previous,galleryStatus,next);
    gallery.append(choices,pages);

    function photo({id,author}){
      const base=galleryOrigin+'/id/'+id;
      const label=author||'图片 '+id;
      const item=control(label,()=>choose(async()=>{
        const res=await fetch(base+'/1920/1080',{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000)});
        if(!res.ok)throw Error('图片站暂不可用');
        return res.blob();
      }));
      item.className='wallpaper-choice';
      item.setAttribute('aria-label','设为背景：'+label+'（'+id+'）');
      const img=document.createElement('img');
      img.alt='';
      img.loading='lazy';
      img.referrerPolicy='no-referrer';
      img.src=base+'/320/180';
      item.prepend(img);
      return item;
    }

    async function loadPage(page){
      if(loadingPage||page<1)return;
      loadingPage=true;
      previous.disabled=true;
      next.disabled=true;
      galleryStatus.textContent='正在加载图库…';
      try{
        // 只从固定图库分页读取，图片地址由数字 ID 构造，避免信任远程响应中的任意 URL。
        const response=await fetch(galleryOrigin+'/v2/list?page='+page+'&limit='+galleryPageSize,{
          credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)
        });
        if(!response.ok)throw Error('图库不可用');
        const result=await response.json();
        const images=result.filter(item=>item&&/^\d{1,10}$/.test(item.id));
        choices.replaceChildren(...images.map(photo));
        currentPage=page;
        galleryStatus.textContent=images.length?'第 '+page+' 页':'这一页没有图片';
        const links=response.headers.get('Link');
        next.disabled=links ? !/rel="next"/i.test(links) : result.length<galleryPageSize;
      }catch{
        galleryStatus.textContent='图库加载失败，点击重试。';
        next.disabled=false;
        next.textContent='重试';
        next.onclick=()=>loadPage(page);
        return;
      }finally{
        loadingPage=false;
        previous.disabled=currentPage<=1;
      }
      next.textContent='下一页';
      next.onclick=()=>loadPage(currentPage+1);
    }

    const browse=control('浏览在线图库',()=>{
      gallery.hidden=!gallery.hidden;
      browse.textContent=gallery.hidden?'浏览在线图库':'收起在线图库';
      browse.setAttribute('aria-expanded',String(!gallery.hidden));
      if(!gallery.hidden&&!currentPage)loadPage(1);
    });
    browse.setAttribute('aria-expanded','false');
    const credit=document.createElement('a');
    credit.href=galleryOrigin+'/images';
    credit.target='_blank';
    credit.rel='noopener noreferrer';
    credit.textContent='在 Lorem Picsum 网站查看图库';
    controls.prepend(browse);
    // 预览直接引用当前设备的 CSS 背景变量，无须重新下载图片；跟随系统外观切换。
    const preview=document.createElement('div');preview.className='wallpaper-preview';
    preview.setAttribute('role','img');preview.setAttribute('aria-label','当前首页背景预览');
    section.append(title,caption,preview,controls,file,gallery,credit);
    panel.append(section);
  }
  window.tabOutAppearance={renderSettings};
})();
