'use strict';
// A control surface for the browser's video element. The signed URL is passed
// straight to video.src; controls never fetch, rewrite or persist media URLs.
globalThis.NativePlayer=class NativePlayer {
  static markup(icon) {
    const button=(action,label,glyph)=>`<button type="button" data-video-action="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
    return `<div class="native-player" tabindex="0" aria-label="视频播放器，空格播放或暂停，左右方向键快进后退">
      <video controls playsinline preload="none" aria-label="影片播放"></video>
      <div class="video-heading"><span class="video-title"></span><span>空格 播放/暂停 · ← → 10 秒</span></div>
      <button type="button" class="video-center" data-video-action="toggle" aria-label="播放">${icon('play')}</button>
      <span class="video-spinner" aria-label="正在缓冲" hidden></span>
      <div class="video-notice" role="status" hidden></div>
      <div class="video-controls" role="group" aria-label="播放控制">
        <div class="video-timeline"><div class="video-buffer" aria-hidden="true"></div><input class="video-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="播放进度" disabled><output class="video-preview" hidden></output></div>
        <div class="video-control-row">${button('toggle','播放','play')}${button('back','后退 10 秒','back10')}${button('forward','快进 10 秒','forward10')}<span class="video-time"><span class="video-elapsed">00:00</span><span>/</span><span class="video-duration">00:00</span></span><span class="video-spacer"></span>
        <div class="video-volume-group">${button('mute','静音','volume')}<input class="video-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="音量"></div>
        <select class="video-rate" aria-label="播放速度" title="播放速度">${[.5,.75,1,1.25,1.5,1.75,2].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n}×</option>`).join('')}</select>
        ${button('subtitles','字幕设置','subtitles')}${button('pip','画中画','pip')}${button('fullscreen','全屏','fullscreen')}
        </div>
      </div>
    </div><p class="browser-status" role="status">点击「网页播放」后加载视频。</p>`;
  }
  constructor(root,options) {
    this.root=root;this.options=options;this.frame=root.querySelector('.native-player');this.video=root.querySelector('video');
    this.epoch=0;this.active=false;this.failed=false;this.dragging=false;this.lastVolume=1;
    this.ui=new AbortController();const signal=this.ui.signal;
    this.restorePreferences();
    root.addEventListener('click',event=>{
      const button=event.target.closest('[data-video-action]');
      if(button){this.action(button.dataset.videoAction);return;}
      if(event.target===this.video){clearTimeout(this.clickTimer);if(event.detail===1)this.clickTimer=setTimeout(()=>this.toggle(),220);}
    },{signal});
    this.video.addEventListener('dblclick',event=>{event.preventDefault();clearTimeout(this.clickTimer);this.action('fullscreen');},{signal});
    this.frame.addEventListener('keydown',event=>this.key(event),{signal});
    this.frame.addEventListener('pointermove',()=>this.showControls(),{signal});
    this.frame.addEventListener('focusin',()=>this.showControls(),{signal});
    this.frame.addEventListener('pointerleave',()=>this.hideLater(),{signal});
    document.addEventListener('fullscreenchange',()=>this.sync(),{signal});
    this.seekInput=root.querySelector('.video-seek');
    this.seekInput.addEventListener('input',()=>{this.dragging=true;this.showControls();this.paintPosition(this.duration()*Number(this.seekInput.value)/1000);},{signal});
    this.seekInput.addEventListener('change',()=>{const target=this.duration()*Number(this.seekInput.value)/1000;this.dragging=false;this.seek(target);},{signal});
    this.seekInput.addEventListener('pointercancel',()=>{this.dragging=false;this.sync();},{signal});
    this.seekInput.addEventListener('pointermove',event=>{
      if(!this.duration())return;const bounds=this.seekInput.getBoundingClientRect(),ratio=Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width));
      const label=root.querySelector('.video-preview');label.textContent=this.time(this.duration()*ratio);label.style.left=(Math.max(.06,Math.min(.94,ratio))*100)+'%';label.hidden=false;
    },{signal});
    this.seekInput.addEventListener('pointerleave',()=>{root.querySelector('.video-preview').hidden=true;},{signal});
    root.querySelector('.video-volume').addEventListener('input',event=>{const volume=Number(event.target.value);this.video.volume=volume;this.video.muted=volume===0;if(volume>0)this.lastVolume=volume;},{signal});
    root.querySelector('.video-rate').addEventListener('change',event=>{const rate=Number(event.target.value);this.video.defaultPlaybackRate=rate;this.video.playbackRate=rate;},{signal});
    for(const name of ['volumechange','ratechange'])this.video.addEventListener(name,()=>{this.savePreferences();this.sync();},{signal});
    // Native controls stay available until the custom controller is mounted.
    this.video.controls=false;this.frame.classList.add('is-enhanced');this.sync();
  }
  restorePreferences(){
    try{
      const raw=localStorage.getItem('maxhub.video-preferences');if(!raw||raw.length>256)return;
      const value=JSON.parse(raw);
      if(typeof value.volume==='number'&&Number.isFinite(value.volume)&&value.volume>=0&&value.volume<=1)this.video.volume=value.volume;
      if(typeof value.muted==='boolean')this.video.muted=value.muted;
      if([.5,.75,1,1.25,1.5,1.75,2].includes(value.rate)){this.video.defaultPlaybackRate=value.rate;this.video.playbackRate=value.rate;}
      if(this.video.volume>0)this.lastVolume=this.video.volume;
    }catch{}
  }
  savePreferences(){try{localStorage.setItem('maxhub.video-preferences',JSON.stringify({volume:this.video.volume,muted:this.video.muted,rate:this.video.playbackRate}));}catch{}}
  time(value){if(!Number.isFinite(value)||value<0)return '00:00';const n=Math.floor(value),h=Math.floor(n/3600);return (h?h+':':'')+String(Math.floor(n/60)%60).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
  duration(){return Number.isFinite(this.video.duration)?Math.max(0,this.video.duration):0;}
  status(message){this.root.querySelector('.browser-status').textContent=message;}
  loading(value){this.frame.classList.toggle('is-loading',value);this.root.querySelector('.video-spinner').hidden=!value;if(value)this.root.querySelector('.video-center').hidden=true;}
  paintPosition(value){
    const duration=this.duration();this.root.querySelector('.video-elapsed').textContent=this.time(value);
    this.seekInput.style.setProperty('--played',(duration?Math.min(100,value/duration*100):0)+'%');
    this.seekInput.setAttribute('aria-valuetext',this.time(value)+' / '+this.time(duration));
  }
  sync(){
    const video=this.video,duration=this.duration(),paused=video.paused||video.ended||this.failed,buffered=video.buffered;
    this.frame.classList.toggle('is-paused',paused);this.frame.classList.toggle('is-error',this.failed);
    this.root.querySelector('.video-title').textContent=this.options.title||'影片播放';
    for(const button of this.root.querySelectorAll('[data-video-action="toggle"]')){
      const label=this.failed?'重新播放':paused?'播放':'暂停';button.setAttribute('aria-label',label);button.title=label;button.innerHTML=this.options.icon(paused||this.failed?'play':'pause');button.disabled=!this.active;
    }
    this.root.querySelector('.video-center').hidden=!this.active||!paused||this.frame.classList.contains('is-loading');
    this.seekInput.disabled=!this.active||!duration||this.failed;
    if(!this.dragging){this.seekInput.value=duration?Math.round(video.currentTime/duration*1000):0;this.paintPosition(video.currentTime);}
    this.root.querySelector('.video-duration').textContent=this.time(duration);
    this.root.querySelector('.video-buffer').replaceChildren(...Array.from({length:Math.min(buffered.length,16)},(_,i)=>{
      const span=document.createElement('span');span.style.left=(duration?buffered.start(i)/duration*100:0)+'%';span.style.width=(duration?(buffered.end(i)-buffered.start(i))/duration*100:0)+'%';return span;
    }));
    const mute=this.root.querySelector('[data-video-action="mute"]'),muted=video.muted||video.volume===0;
    mute.innerHTML=this.options.icon(muted?'muted':'volume');mute.setAttribute('aria-label',muted?'取消静音':'静音');mute.title=muted?'取消静音':'静音';mute.setAttribute('aria-pressed',String(muted));
    this.root.querySelector('.video-volume').value=video.muted?0:video.volume;this.root.querySelector('.video-rate').value=String(video.playbackRate);
    for(const action of ['back','forward'])this.root.querySelector(`[data-video-action="${action}"]`).disabled=!this.active||!duration||this.failed;
    const pip=this.root.querySelector('[data-video-action="pip"]');pip.hidden=!document.pictureInPictureEnabled||typeof video.requestPictureInPicture!=='function';pip.disabled=!this.active||video.readyState<2||this.failed;
    const fullscreen=this.root.querySelector('[data-video-action="fullscreen"]');fullscreen.hidden=!document.fullscreenEnabled;fullscreen.setAttribute('aria-label',document.fullscreenElement===this.frame?'退出全屏':'全屏');fullscreen.title=fullscreen.getAttribute('aria-label');
    const notice=this.root.querySelector('.video-notice');notice.hidden=!this.failed;notice.textContent=this.failed?'暂时无法播放，请重试或使用外部播放器。':'';
  }
  showControls(){this.frame.classList.remove('controls-hidden');this.hideLater();}
  hideLater(){
    clearTimeout(this.hideTimer);if(!this.active||this.video.paused||this.dragging||this.failed)return;
    this.hideTimer=setTimeout(()=>{if(!this.video.paused&&!this.dragging&&!this.failed&&!this.root.querySelector('.video-controls').contains(document.activeElement))this.frame.classList.add('controls-hidden');},2600);
  }
  async start(url){
    this.stop();this.active=true;const epoch=this.epoch;this.failed=false;
    this.media=new AbortController();const signal=this.media.signal,current=()=>epoch===this.epoch&&this.active;
    for(const name of ['loadedmetadata','durationchange','timeupdate','progress','loadeddata'])this.video.addEventListener(name,()=>{if(current())this.sync();},{signal});
    for(const name of ['waiting','seeking'])this.video.addEventListener(name,()=>{if(current()&&!this.failed){this.loading(true);this.status(name==='seeking'?'正在跳转…':'正在缓冲…');}},{signal});
    for(const name of ['playing','pause','ended','seeked'])this.video.addEventListener(name,()=>{if(current()){this.loading(false);this.sync();this.hideLater();if(!this.failed)this.status(name==='ended'?'播放结束。':this.video.paused?'已暂停 · 空格继续播放。':'空格暂停 · 左右方向键快进后退 10 秒 · 双击画面全屏');}},{signal});
    this.video.addEventListener('error',()=>{if(current())this.fail();},{signal});
    this.loading(true);this.status('正在连接视频…');this.video.src=url;this.options.attachSubtitles();this.sync();this.showControls();this.frame.focus({preventScroll:true});
    try{await this.video.play();}
    catch(error){if(!current()||error.name==='AbortError')return;if(this.video.error)this.fail();else{this.loading(false);this.status('点击画面中的播放按钮继续播放。');this.sync();}}
  }
  fail(){
    this.failed=true;this.loading(false);this.showControls();this.status(this.video.error?.code===2?'视频连接失败，请检查播放入口、STRM 令牌或网络，也可改用 PotPlayer。':'浏览器无法解码或读取此视频，请改用 PotPlayer 或 mpv。');this.sync();
  }
  async toggle(){
    if(!this.active)return;if(this.failed){this.options.retry();return;}
    if(!this.video.paused){this.video.pause();return;}
    const epoch=this.epoch;
    try{await this.video.play();}catch(error){if(epoch===this.epoch&&error.name!=='AbortError'){if(this.video.error)this.fail();else this.status('未能开始播放，请重试网页播放。');}}
  }
  seek(value){if(!this.active||!this.duration()||this.failed)return;try{this.video.currentTime=Math.max(0,Math.min(this.duration()-.05,value));this.paintPosition(this.video.currentTime);this.showControls();}catch{this.status('暂时无法跳转到此位置，请稍后重试。');}}
  key(event){
    if(event.key==='Escape'&&document.fullscreenElement===this.frame){event.preventDefault();event.stopPropagation();document.exitFullscreen().catch(()=>{});return;}
    if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing||/INPUT|SELECT|TEXTAREA|BUTTON|A/.test(event.target.tagName))return;
    const action={' ':'toggle',k:'toggle',ArrowLeft:'back',ArrowRight:'forward',m:'mute',f:'fullscreen',p:'pip'}[event.key];
    if(action){event.preventDefault();event.stopPropagation();this.action(action);}
  }
  async action(action){
    this.showControls();if(action==='toggle')return this.toggle();
    if(action==='back'||action==='forward')return this.seek(this.video.currentTime+(action==='back'?-10:10));
    if(action==='mute'){const muted=this.video.muted||this.video.volume===0;this.video.muted=!muted;if(muted&&this.video.volume===0)this.video.volume=this.lastVolume;return;}
    if(action==='subtitles'){const tools=this.root.closest('.detail-shell')?.querySelector('.subtitle-tools');if(tools){tools.open=true;tools.scrollIntoView({block:'nearest'});tools.querySelector('select')?.focus();}return;}
    try{
      if(action==='fullscreen'){if(document.fullscreenElement===this.frame)await document.exitFullscreen();else await this.frame.requestFullscreen();}
      if(action==='pip'&&document.pictureInPictureEnabled&&this.video.readyState>=2){if(document.pictureInPictureElement===this.video)await document.exitPictureInPicture();else await this.video.requestPictureInPicture();}
    }catch{this.status('当前浏览器暂时无法开启此显示模式。');}
  }
  stop(){
    this.epoch++;this.active=false;this.failed=false;this.dragging=false;this.media?.abort();clearTimeout(this.hideTimer);clearTimeout(this.clickTimer);
    this.video.pause();this.options.clearSubtitles();
    if(this.video.hasAttribute('src')){this.video.removeAttribute('src');this.video.load();}
    if(document.pictureInPictureElement===this.video)document.exitPictureInPicture().catch(()=>{});
    if(document.fullscreenElement===this.frame)document.exitFullscreen().catch(()=>{});
    this.frame.classList.remove('controls-hidden');this.loading(false);this.root.querySelector('.video-preview').hidden=true;this.status('点击「网页播放」后加载视频。');this.sync();
  }
  destroy(){this.stop();this.ui.abort();}
};
