'use strict';
globalThis.SubtitleControls=class SubtitleControls {
  constructor(options){this.options=options;this.version=0;this.searchVersion=0;this.pickVersion=0;}
  cancel(){this.version++;this.searchVersion++;this.pickVersion++;this.controller?.abort();this.searchController?.abort();this.pickController?.abort();this.removeTrack();}
  removeTrack(){if(this.track){this.track.onload=this.track.onerror=null;this.track.track.mode='disabled';this.track.remove();this.track=null;}}
  mount(target,movie,resource,video){
    this.cancel();this.target=target;this.movie=movie;this.resource=resource;this.video=video;this.saved=null;
    if(!resource){target.innerHTML='';return;}
    const {esc}=this.options;
    target.innerHTML=`<details class="subtitle-tools"><summary>字幕 <span class="subtitle-summary">未开启</span></summary><div class="subtitle-body"><label>已保存字幕<select class="subtitle-saved" aria-label="已保存字幕"><option value="">关闭字幕</option></select></label><div class="subtitle-adjust"><label>字幕偏移（秒）<input class="subtitle-delay" type="number" min="-120" max="120" step="0.5" value="0" aria-label="字幕偏移（秒）"></label><a class="text-link subtitle-download" hidden>下载字幕</a></div><p class="subtitle-status" role="status">正在读取已保存字幕…</p><form class="subtitle-search"><label>在线字幕来源<select name="source" aria-label="在线字幕来源"><option value="xunlei">迅雷字幕库</option><option value="subtitlecat">SubtitleCat</option></select></label><label>番号或片名<input name="q" value="${esc((movie.code||movie.title).slice(0,200))}" minlength="2" maxlength="200" required aria-label="字幕搜索词"></label><button class="button" type="submit">搜索字幕</button></form><div class="subtitle-results"></div><p class="subtitle-hint">选择后缓存到应用数据中。外部播放器可下载字幕后加载；匹配不准时可修改关键词或调整时间偏移。</p></div></details>`;
    const form=target.querySelector('form');
    try{const source=localStorage.getItem('maxhub.subtitle-source');if(['xunlei','subtitlecat'].includes(source))form.elements.source.value=source;}catch{}
    form.onsubmit=e=>{e.preventDefault();this.search(0);};
    form.elements.source.onchange=()=>{this.searchVersion++;this.searchController?.abort();target.querySelector('.subtitle-results').innerHTML='';try{localStorage.setItem('maxhub.subtitle-source',form.elements.source.value);}catch{}};
    target.querySelector('.subtitle-saved').onchange=e=>this.select(e.target.value?{saved_id:e.target.value,delay:Number(target.querySelector('.subtitle-delay').value)}:{off:true});
    target.querySelector('.subtitle-delay').onchange=()=>{if(this.saved?.selected)this.select({saved_id:this.saved.selected,delay:Number(target.querySelector('.subtitle-delay').value)});};
    const version=this.version,pick=this.pickVersion;this.controller=new AbortController();
    this.options.api(this.endpoint()+'?'+new URLSearchParams({resource_id:resource.id}),undefined,this.controller.signal).then(data=>{if(this.current(version)&&pick===this.pickVersion){this.saved=data;this.paintSaved();this.attach();}}).catch(error=>{if(error.name!=='AbortError'&&this.current(version)&&pick===this.pickVersion)this.status(error.message,true);});
  }
  endpoint(){return '/api/movies/'+encodeURIComponent(this.movie.id)+'/subtitles';}
  current(version){return version===this.version&&this.target.isConnected;}
  status(message,error=false){const box=this.target.querySelector('.subtitle-status');box.textContent=message;box.classList.toggle('error',error);}
  paintSaved(){
    const {esc}=this.options,data=this.saved,selected=data.items.find(r=>r.id===data.selected);
    this.target.querySelector('.subtitle-saved').innerHTML='<option value="">关闭字幕</option>'+data.items.map(r=>`<option value="${r.id}" ${r.id===data.selected?'selected':''}>${esc(r.language+' · '+r.title)}</option>`).join('');
    this.target.querySelector('.subtitle-delay').value=data.delay;
    this.target.querySelector('.subtitle-summary').textContent=selected?selected.language:'未开启';
    const download=this.target.querySelector('.subtitle-download');download.hidden=!selected;if(selected)download.href=selected.download;
    this.status(selected?'已选择 '+selected.language+'，网页播放时自动加载。':'字幕已关闭，可从下方搜索并选择。');
  }
  attach(){
    this.removeTrack();
    const selected=this.saved?.items.find(r=>r.id===this.saved.selected);if(!selected||!this.video?.hasAttribute('src'))return;
    const version=this.version,track=document.createElement('track');this.track=track;
    track.kind='subtitles';track.label=selected.language;track.srclang=selected.language.includes('中文')||selected.language.includes('繁體')?'zh':'und';track.src=selected.url;track.default=true;
    track.onload=()=>{
      if(!this.current(version)||track!==this.track)return;
      const delay=this.saved.delay||0;
      for(const cue of Array.from(track.track.cues||[])){const start=Math.max(0,cue.startTime+delay);cue.endTime=Math.max(start+.001,cue.endTime+delay);cue.startTime=start;cue.line=-4;}
      track.track.mode='showing';this.status('字幕已加载。正数延后，负数提前。');
    };
    track.onerror=()=>{if(this.current(version)&&track===this.track)this.status('字幕加载失败，可重新选择或下载后检查。',true);};
    this.video.append(track);track.track.mode='showing';
  }
  async select(values){
    const version=this.version,pick=++this.pickVersion;this.controller?.abort();this.pickController?.abort();this.pickController=new AbortController();this.status('正在保存字幕…');
    try{
      const data=await this.options.api(this.endpoint(),{resource_id:this.resource.id,...values},this.pickController.signal);
      if(!this.current(version)||pick!==this.pickVersion)return;
      this.saved=data;this.paintSaved();this.attach();
    }catch(error){if(error.name!=='AbortError'&&this.current(version)&&pick===this.pickVersion)this.status(error.message,true);}
  }
  async search(offset){
    const version=this.version,search=++this.searchVersion,form=this.target.querySelector('form'),source=form.elements.source.value,q=form.elements.q.value;
    this.searchController?.abort();this.searchController=new AbortController();const box=this.target.querySelector('.subtitle-results'),{esc}=this.options;
    box.innerHTML='<p role="status">正在搜索字幕…</p>';
    try{
      const data=await this.options.api('/api/subtitles/search?'+new URLSearchParams({source,q,offset}),undefined,this.searchController.signal);
      if(!this.current(version)||search!==this.searchVersion)return;
      box.innerHTML=data.results.map((r,i)=>`<div class="subtitle-result"><strong>${esc(r.title)}</strong><small>${esc(r.language)} · ${esc(r.format)}</small><button class="button" data-subtitle-result="${i}">选择语言</button><div class="subtitle-files"></div></div>`).join('')+(data.more?'<button class="button subtitle-more">下一页</button>':'')+(!data.results.length?'<p class="muted">未找到字幕，可修改关键词或切换来源。</p>':'');
      box.querySelectorAll('[data-subtitle-result]').forEach(button=>button.onclick=async()=>{
        const row=data.results[Number(button.dataset.subtitleResult)],files=button.nextElementSibling;button.disabled=true;
        try{
          const result=await this.options.api('/api/subtitles/files?'+new URLSearchParams({source,id:row.id}),undefined,this.searchController.signal);
          if(!this.current(version)||search!==this.searchVersion)return;
          files.innerHTML=result.files.map(r=>`<button class="button" data-subtitle-file="${r.index}">使用${esc(r.language)}</button>`).join('')||'<p>没有可用的语言字幕。</p>';
          files.querySelectorAll('button').forEach(b=>b.onclick=()=>this.select({source,id:row.id,index:Number(b.dataset.subtitleFile)}));
        }catch(error){if(error.name!=='AbortError'&&this.current(version)&&search===this.searchVersion)files.textContent=error.message;}
        finally{button.disabled=false;}
      });
      const more=box.querySelector('.subtitle-more');if(more)more.onclick=()=>this.search(offset+6);
    }catch(error){if(error.name!=='AbortError'&&this.current(version)&&search===this.searchVersion)box.innerHTML='<p class="error" role="alert">'+esc(error.message)+'</p>';}
  }
};
