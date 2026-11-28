'use strict';
globalThis.MovieDetail=class MovieDetail {
  constructor(options) {
    this.options=options;this.subtitles=new SubtitleControls(options);this.dialog=document.querySelector('#detail');this.photo=document.querySelector('#lightbox');
    this.version=0;this.playVersion=0;this.resources=new Map();this.queue=[];this.player='browser';
    this.dialog.onclick=event=>{
      if(event.target===this.dialog){this.close();return;}
      const button=event.target.closest('[data-detail-action]');if(button)this.action(button);
    };
    this.dialog.addEventListener('close',()=>this.cancel());
    window.addEventListener('resize',()=>this.measurePlot());
    this.photo.onclick=event=>{
      if(event.target===this.photo){this.photo.close();return;}
      const button=event.target.closest('[data-photo-action]');if(!button)return;
      const action=button.dataset.photoAction;if(action==='close')this.photo.close();else this.showPhoto(this.photoIndex+(action==='next'?1:-1));
    };
    this.photo.addEventListener('close',()=>{this.photo.innerHTML='';});
    document.addEventListener('keydown',event=>{
      if(document.querySelector('#collection-dialog')?.open)return;
      if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing||/INPUT|TEXTAREA|SELECT|VIDEO/.test(event.target.tagName))return;
      if(this.photo.open&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();this.showPhoto(this.photoIndex+(event.key==='ArrowRight'?1:-1));}
      else if(this.dialog.open&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();this.move(event.key==='ArrowRight'?1:-1);}
    });
  }
  cancel(){this.subtitles.cancel();this.stopVideo();this.version++;this.playVersion++;this.controller?.abort();this.playController?.abort();this.data=null;this.links=null;if(this.photo.open)this.photo.close();}
  close(){this.cancel();this.dialog.close();}
  toolbar() {
    const {esc,icon}=this.options,index=this.queue.indexOf(this.id);
    return `<header class="detail-toolbar"><span class="detail-toolbar-label">${esc(this.data?.code||'影片详情')}</span><div class="detail-page-controls"><button class="icon-button" data-detail-action="previous" aria-label="上一部影片" ${index<=0?'disabled':''}>${icon('left')}</button><span>${index>=0?'本页 '+(index+1)+' / '+this.queue.length:''}</span><button class="icon-button" data-detail-action="next" aria-label="下一部影片" ${index<0||index>=this.queue.length-1?'disabled':''}>${icon('arrow')}</button></div><button class="icon-button" data-detail-action="close" aria-label="关闭详情">${icon('close')}</button></header>`;
  }
  async open(id,queue) {
    this.subtitles.cancel();this.stopVideo();
    this.controller?.abort();this.playController?.abort();if(this.photo.open)this.photo.close();
    const version=++this.version;this.playVersion++;this.id=id;this.data=null;this.links=null;
    if(queue)this.queue=[...new Set(queue)];if(!this.queue.includes(id))this.queue=[id];
    this.dialog.innerHTML=this.toolbar()+'<div class="detail-status" role="status">正在读取本地资料…</div>';
    if(!this.dialog.open)this.dialog.showModal();
    this.controller=new AbortController();
    try {
      const data=await this.options.api('/api/movies/'+encodeURIComponent(id),undefined,this.controller.signal);
      if(version!==this.version||!this.dialog.open)return;
      this.data=data;this.render();
    } catch(error){if(error.name!=='AbortError'&&version===this.version&&this.dialog.open)this.dialog.innerHTML=this.toolbar()+`<div class="detail-status"><p class="error" role="alert">${this.options.esc(error.message)}</p><button class="button" data-detail-action="retry">重试</button></div>`;}
  }
  move(step){const index=this.queue.indexOf(this.id),next=this.queue[index+step];if(next)this.open(next);}
  link(kind,name,content,cls='chip') {
    const {esc,profileHref,filterHref}=this.options;
    return `<a class="${cls}" href="${esc(['actor','studio'].includes(kind)?profileHref(kind,name):filterHref(kind,name))}">${content||esc(name)}</a>`;
  }
  render() {
    const m=this.data,{esc,icon}=this.options;
    this.art=m.cover?'cover':'poster';this.galleryShown=0;
    const remembered=this.resources.get(m.id);
    this.selected=m.resources.find(r=>r.id===remembered&&r.available)||m.resources.find(r=>r.available)||m.resources[0]||null;
    const disabled=!this.selected?.available?'disabled':'';
    const gallery=m.samples.length?`<details class="detail-gallery"><summary>本地剧照 <span>${m.samples.length}</span></summary><div class="detail-thumbnails"></div><button class="button gallery-more" data-detail-action="more-photos" hidden>加载更多剧照</button></details>`:'';
    this.dialog.innerHTML=this.toolbar()+`
      <div class="detail-shell">
        <main class="detail-main">
          <div class="detail-hero">
          <section class="detail-media" aria-label="封面与播放">
            <section id="detail-browser" class="detail-browser" aria-label="网页播放器" hidden><video controls playsinline preload="none" aria-label="影片播放"></video><p class="browser-status" role="status">点击「网页播放」后加载视频。</p></section>
            <a class="detail-art-main" data-art="${this.art}" ${m[this.art]?`href="${esc(m[this.art])}" target="_blank" rel="noopener"`:''} aria-label="查看影片原图"><span class="detail-art-placeholder">${icon('film')}<span>${m[this.art]?'正在读取封面…':'暂无本地封面'}</span></span>${m[this.art]?`<img id="detail-image" src="${esc(m[this.art])}" alt="${esc(m.title)}" decoding="async">`:''}</a>
            <div class="detail-art-controls"><div class="layout-toggle"><button data-detail-action="art" data-art="cover" ${!m.cover?'disabled':''} class="${this.art==='cover'?'selected':''}">横幅</button><button data-detail-action="art" data-art="poster" ${!m.poster?'disabled':''} class="${this.art==='poster'?'selected':''}">海报</button></div><a id="detail-original" class="text-link" target="_blank" rel="noopener" ${m[this.art]?`href="${esc(m[this.art])}"`: 'hidden'}>查看原图 ${icon('external')}</a></div>
          </section>
            <div class="detail-intro">
          <div class="detail-heading">
            <span class="detail-eyebrow">${esc(m.code||'本地影片')}</span>
            <h2 id="detail-title">${esc(m.title)}</h2>
            ${m.original_title&&m.original_title!==m.title?`<p class="detail-original-title">${esc(m.original_title)}</p>`:''}
          </div>
          <dl class="detail-facts">${[[m.date||m.year,'发行日期'],[m.runtime?m.runtime+' 分钟':'','时长'],[m.score?Number(m.score).toFixed(1):'','评分']].map(([value,label])=>`<div><dt>${label}</dt><dd>${esc(value||'未记录')}</dd></div>`).join('')}</dl>
            </div>
          </div>
          <div class="detail-information">
            ${m.actors.length?`<section class="detail-cast"><h3>出演演员 <span>${m.actors.length}</span></h3><div class="actor-chips">${m.actors.map(a=>this.link('actor',a.name,`<span class="mini-avatar">${a.thumb?`<img src="${esc(a.thumb)}${a.thumb.includes('?')?'&':'?'}size=avatar" alt="" loading="lazy" decoding="async">`:esc([...a.name][0])}</span><span>${esc(a.name)}${a.role?`<small>${esc(a.role)}</small>`:''}</span>`,'actor-chip')).join('')}</div></section>`:''}
            ${m.plot?`<section class="detail-plot"><h3>剧情简介</h3><p>${esc(m.plot)}</p><button class="text-link detail-plot-toggle" data-detail-action="plot" aria-expanded="false" hidden>展开全文</button></section>`:''}
            ${m.tags.length?`<section class="detail-tags"><h3>影片标签</h3><div class="chips">${m.tags.map(t=>this.link('tag',t)).join('')}</div></section>`:''}
          </div>
          ${gallery}
        </main>
        <aside class="detail-summary" aria-label="播放与影片资料">
          <section class="detail-playback" aria-label="资源与播放">
            <div class="detail-playback-heading"><h3>开始观看</h3><div class="detail-save-actions"><button class="button" data-detail-action="save-list">${icon('list')} 加入清单</button></div></div>
            <label>播放资源 <span>${m.resources.length} 个版本</span><select id="detail-resource" aria-label="选择播放资源" ${!m.available?'disabled':''}>${m.resources.map(r=>`<option value="${r.id}" ${this.selected?.id===r.id?'selected':''} ${!r.available?'disabled':''}>${esc(r.name)}${!r.available?' · 不可用':''}</option>`).join('')}</select></label>
            <div class="detail-play-actions"><button class="button primary detail-play-main" data-detail-action="browser" ${disabled}>${icon('play')}<span>网页播放</span></button><div class="detail-external-players" aria-label="外部播放器"><button class="button" data-detail-action="potplayer" ${disabled}>PotPlayer ${icon('external')}</button><button class="button" data-detail-action="mpv" ${disabled}>mpv ${icon('external')}</button></div><div class="detail-link-actions"><button data-detail-action="copy" ${disabled}>复制播放链接</button><span aria-hidden="true">·</span><button data-detail-action="m3u" ${disabled}>下载 M3U</button></div></div>
            <p class="detail-play-error error" role="alert" hidden></p>
            <details class="detail-source"><summary>资源位置</summary><div class="detail-resource-location"></div></details>
          </section>
          ${(m.studio||m.series||m.director)?`<section class="detail-relations"><h3>影片资料</h3>${m.studio?`<div><span>厂商</span>${this.link('studio',m.studio)}</div>`:''}${m.series?`<div><span>系列</span>${this.link('series',m.series)}</div>`:''}${m.director?`<div><span>导演</span><strong>${esc(m.director)}</strong></div>`:''}</section>`:''}
          <p class="detail-play-note">网页无法播放时，可使用外部播放器。</p>
        </aside>
      </div>`;
    this.dialog.setAttribute('aria-label',m.title);
    this.dialog.scrollTop=0;
    this.dialog.querySelector('#detail-resource').onchange=event=>this.selectResource(event.target.value);
    this.paintResource();this.mountSubtitles();this.imageFallbacks(this.dialog);
    requestAnimationFrame(()=>this.measurePlot());
    const galleryElement=this.dialog.querySelector('.detail-gallery');if(galleryElement)galleryElement.ontoggle=()=>{if(galleryElement.open&&!this.galleryShown)this.morePhotos();};
    this.dialog.querySelector('[aria-label="关闭详情"]').focus({preventScroll:true});
  }
  measurePlot(){
    const plot=this.dialog.querySelector('.detail-plot');if(!this.dialog.open||!plot||plot.classList.contains('is-expanded'))return;
    const text=plot.querySelector('p');plot.querySelector('button').hidden=text.scrollHeight<=text.clientHeight+1;
  }
  selectResource(id) {
    const resource=this.data.resources.find(r=>r.id===id&&r.available);if(!resource)return;
    this.stopVideo();this.dialog.querySelector('#detail-browser').hidden=true;
    this.selected=resource;this.resources.set(this.id,id);if(this.resources.size>100)this.resources.delete(this.resources.keys().next().value);
    this.playVersion++;this.playController?.abort();this.links=null;
    this.setPlayBusy(false);this.dialog.querySelector('.detail-play-error').hidden=true;this.paintResource();this.mountSubtitles();
  }
  mountSubtitles() {
    let target=this.dialog.querySelector('.detail-subtitles');
    if(!target){target=document.createElement('div');target.className='detail-subtitles';this.dialog.querySelector('.detail-playback').after(target);}
    this.subtitles.mount(target,this.data,this.selected,this.dialog.querySelector('video'));
  }
  paintResource() {
    const r=this.selected,{esc,icon,folderHref}=this.options,target=this.dialog.querySelector('.detail-resource-location');
    target.innerHTML=r?`<span>${esc(r.root)}${r.folder?'/'+esc(r.folder):''}</span>${r.folder!==null?`<a class="text-link" href="${esc(folderHref(r))}">${icon('folder')} 在目录中查看</a>`:''}`:'<span>暂无资源</span>';
  }
  setPlayBusy(busy) {
    const actions=this.dialog.querySelector('.detail-play-actions');if(!actions)return;
    actions.setAttribute('aria-busy',String(busy));
    actions.querySelectorAll('button').forEach(button=>{button.disabled=busy||!this.selected?.available;});
    actions.querySelector('.detail-play-main span').textContent=busy?'正在准备…':'网页播放';
  }
  async prepare(action='browser') {
    const resource=this.selected;if(!resource?.available)return;
    const version=++this.playVersion,id=this.id,errorBox=this.dialog.querySelector('.detail-play-error');
    if(['browser','potplayer','mpv'].includes(action)){this.stopVideo();this.dialog.querySelector('#detail-browser').hidden=true;}
    this.setPlayBusy(true);errorBox.hidden=true;this.playController?.abort();this.playController=new AbortController();
    try {
      if(!this.links||Date.now()>=this.expires||['browser','potplayer','mpv'].includes(action)){
        const links=await this.options.api(`/api/movies/${encodeURIComponent(id)}/play`,{resource_id:resource.id},this.playController.signal);
        if(version!==this.playVersion||id!==this.id||resource.id!==this.selected?.id||!this.dialog.open)return;
        this.links=links;this.expires=Date.now()+links.expires_in*1000;
      }
      await this.launch(action);
    } catch(error){if(error.name!=='AbortError'&&version===this.playVersion&&this.dialog.open){errorBox.textContent=error.message;errorBox.hidden=false;}}
    finally{if(version===this.playVersion&&this.dialog.open)this.setPlayBusy(false);}
  }
  async launch(action) {
    if(action==='browser'){
      this.player='browser';this.dialog.querySelector('#detail-browser').hidden=false;this.playVideo();
    }else if(action==='potplayer'||action==='mpv'){
      this.player=action;
      const anchor=document.createElement('a');anchor.href=this.links[action];anchor.click();
    }else if(action==='copy')await this.options.copy(this.links.url);
    else if(action==='m3u'){
      const url=URL.createObjectURL(new Blob(['#EXTM3U\n'+this.links.url+'\n'],{type:'audio/x-mpegurl'})),anchor=document.createElement('a');
      anchor.href=url;anchor.download=(this.data.code||'maxhub')+'.m3u';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
  }
  stopVideo() {
    this.videoVersion=(this.videoVersion||0)+1;
    const video=this.dialog.querySelector('#detail-browser video');if(!video)return;
    video.onloadedmetadata=video.onerror=null;video.pause();
    if(video.hasAttribute('src')){video.removeAttribute('src');video.load();}
    this.dialog.querySelector('.browser-status').textContent='点击「网页播放」后加载视频。';
  }
  playVideo() {
    const video=this.dialog.querySelector('#detail-browser video'),status=this.dialog.querySelector('.browser-status');
    const videoVersion=this.videoVersion,id=this.id,resource=this.selected?.id;
    const current=()=>videoVersion===this.videoVersion&&id===this.id&&resource===this.selected?.id&&this.dialog.open&&this.player==='browser';
    const failed=()=>{if(!current())return;status.textContent=video.error?.code===2?'视频连接失败，请检查播放入口、STRM 令牌或网络，也可改用 PotPlayer。':'浏览器无法解码或读取此视频，请改用 PotPlayer；本应用不转码。';};
    video.onerror=failed;video.onloadedmetadata=()=>{if(current())status.textContent='可使用视频控制条暂停、拖动进度和全屏。';};
    status.textContent='正在连接视频…';video.src=this.links.url;this.subtitles.attach();
    video.play().catch(error=>{if(current()&&error.name!=='AbortError'){if(video.error)failed();else status.textContent='浏览器未开始播放，请点击视频控制条的播放按钮。';}});
    video.scrollIntoView({block:'nearest'});
  }
  action(button) {
    const action=button.dataset.detailAction;
    if(action==='close')this.close();else if(action==='retry')this.open(this.id);
    else if(action==='next'||action==='previous')this.move(action==='next'?1:-1);
    else if(['browser','potplayer','mpv','copy','m3u'].includes(action))this.prepare(action);
    else if(action==='save-list'&&this.data)this.options.saveToList(this.data);
    else if(action==='art')this.showArt(button.dataset.art);
    else if(action==='more-photos')this.morePhotos();
    else if(action==='plot'){const expanded=button.closest('.detail-plot').classList.toggle('is-expanded');button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?'收起简介':'展开全文';if(!expanded)this.measurePlot();}
    else if(action==='photo')this.showPhoto(Number(button.dataset.index));

  }
  showArt(kind) {
    if(!this.data?.[kind])return;this.art=kind;
    const image=this.dialog.querySelector('#detail-image'),frame=this.dialog.querySelector('.detail-art-main');frame.dataset.art=kind;frame.href=this.data[kind];
    if(image){frame.classList.remove('is-loaded');image.hidden=false;image.src=this.data[kind];}this.dialog.querySelector('#detail-original').href=this.data[kind];
    this.dialog.querySelectorAll('[data-detail-action="art"]').forEach(b=>b.classList.toggle('selected',b.dataset.art===kind));
  }
  morePhotos() {
    const {esc}=this.options,end=Math.min(this.galleryShown+12,this.data.samples.length),target=this.dialog.querySelector('.detail-thumbnails');
    target.insertAdjacentHTML('beforeend',this.data.samples.slice(this.galleryShown,end).map((src,i)=>`<button class="gallery-thumb" data-detail-action="photo" data-index="${this.galleryShown+i}" aria-label="查看剧照 ${this.galleryShown+i+1}"><img src="${esc(src)}?size=preview" alt="剧照 ${this.galleryShown+i+1}" loading="lazy" decoding="async"></button>`).join(''));
    this.galleryShown=end;this.dialog.querySelector('.gallery-more').hidden=end>=this.data.samples.length;this.imageFallbacks(target);
  }
  showPhoto(index) {
    if(!this.data||!Number.isInteger(index)||index<0||index>=this.data.samples.length)return;
    const {esc,icon}=this.options;this.photoIndex=index;
    this.photo.innerHTML=`<div class="photo-toolbar"><span>剧照 ${index+1} / ${this.data.samples.length}</span><a href="${esc(this.data.samples[index])}" target="_blank" rel="noopener">查看原图</a><button class="icon-button" data-photo-action="close" aria-label="关闭图片">${icon('close')}</button></div><div class="photo-stage"><button class="icon-button" data-photo-action="previous" aria-label="上一张图片" ${index===0?'disabled':''}>${icon('left')}</button><div class="photo-image"><span hidden>图片不可用</span><img src="${esc(this.data.samples[index])}" alt="剧照 ${index+1}" decoding="async"></div><button class="icon-button" data-photo-action="next" aria-label="下一张图片" ${index===this.data.samples.length-1?'disabled':''}>${icon('arrow')}</button></div>`;
    this.imageFallbacks(this.photo);if(!this.photo.open)this.photo.showModal();
  }
  imageFallbacks(root){
    root.querySelectorAll('img').forEach(image=>{
      const frame=image.closest('.detail-art-main');
      image.onload=()=>frame?.classList.add('is-loaded');
      if(image.complete&&image.naturalWidth)frame?.classList.add('is-loaded');
      image.onerror=()=>{
        image.hidden=true;frame?.classList.remove('is-loaded');
        const placeholder=frame?.querySelector('.detail-art-placeholder span');if(placeholder)placeholder.textContent='封面暂不可用';
        const message=image.closest('.photo-image')?.querySelector('span');if(message)message.hidden=false;
      };
    });
  }
};
