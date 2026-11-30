'use strict';
globalThis.PortraitControls=class PortraitControls {
  constructor(options){
    this.options=options;this.selected=new Set();this.dialogVersion=0;
    this.dialog=document.createElement('dialog');this.dialog.id='actor-dialog';this.dialog.setAttribute('aria-label','合并演员');document.body.append(this.dialog);
    this.dialog.addEventListener('close',()=>{this.dialogVersion++;this.controller?.abort();clearTimeout(this.searchTimer);});
    this.dialog.onclick=event=>{if(event.target===this.dialog)this.dialog.close();};
  }
  sourceOptions(){return '<option value="auto">自动补全（推荐）</option><option value="gfriends">Gfriends</option><option value="avbase">AVBase</option><option value="minnano">Minnano</option>';}
  profile(target,data,changed){
    const {esc,api}=this.options;
    if(data.aliases?.length)target.insertAdjacentHTML('beforeend',`<p class="actor-aliases">别名：${data.aliases.map(esc).join('、')}</p>`);
    target.insertAdjacentHTML('beforeend',`<details class="portrait-tools"><summary>更新演员头像</summary><div class="portrait-editor"><form class="portrait-fetch"><label>匹配姓名<input name="portrait-name" value="${esc(data.portrait_match?.query||data.name)}" maxlength="200" required></label><label>头像来源<select name="portrait-source">${this.sourceOptions()}</select></label><div><button class="button" type="submit">获取头像</button><button class="button" type="button" data-portrait-search>搜索候选</button>${data.portrait_source?'<button class="button" type="button" data-portrait-reset>恢复本地头像</button>':''}</div><p role="status">${data.portrait_source==='custom'?'当前使用自定义头像。':data.portrait_source?'当前头像来自 '+esc(data.portrait_source)+'。':'支持中文、日文与艺名；未命中时可搜索候选。'}</p>${data.portrait_match?`<small>已保存匹配：${esc(data.portrait_match.label)}（${esc(data.portrait_match.source)}）</small><button class="button" type="button" data-portrait-forget>清除匹配规则</button>`:''}<div class="portrait-candidates" aria-live="polite"></div></form><form class="portrait-upload"><label>自定义头像<input type="file" name="image" accept="image/jpeg,image/png,image/webp" required></label><img class="portrait-upload-preview" alt="待上传的头像预览" hidden><small>支持 JPEG、PNG、WebP，最大 6 MiB。图片保存在应用数据中。</small><button class="button" type="submit">上传头像</button><p role="status"></p></form></div></details><button class="button actor-merge-entry" type="button">合并同一演员</button>`);
    const tools=target.querySelector('.portrait-tools'),form=tools.querySelector('.portrait-fetch'),status=form.querySelector('[role=status]');
    let searchVersion=0,searchController;
    const candidates=form.querySelector('.portrait-candidates'),source=form.elements['portrait-source'];
    const invalidate=()=>{searchVersion++;searchController?.abort();search.disabled=false;candidates.innerHTML='';};
    form.elements['portrait-name'].oninput=invalidate;source.onchange=invalidate;
    const save=async (action={})=>{
      invalidate();tools.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);status.textContent=action.reset?'正在恢复头像…':action.forget?'正在清除匹配…':'正在获取头像…';status.classList.remove('error');
      try{await api('/api/portraits',{name:data.name,query:form.elements['portrait-name'].value,source:source.value,...action});if(target.isConnected)changed();}
      catch(error){if(target.isConnected){status.textContent=error.message;status.classList.add('error');}}
      finally{tools.querySelectorAll('button,input,select').forEach(b=>b.disabled=false);}
    };
    form.onsubmit=e=>{e.preventDefault();save();};
    const reset=form.querySelector('[data-portrait-reset]');if(reset)reset.onclick=()=>save({reset:true});
    const forget=form.querySelector('[data-portrait-forget]');if(forget)forget.onclick=()=>save({forget:true});
    const search=form.querySelector('[data-portrait-search]');
    search.onclick=async()=>{
      invalidate();const version=searchVersion,query=form.elements['portrait-name'].value;searchController=new AbortController();
      search.disabled=true;status.textContent='正在搜索候选…';status.classList.remove('error');
      try{
        const result=await api('/api/portraits/search?'+new URLSearchParams({name:data.name,q:query,source:source.value}),undefined,searchController.signal);
        if(!target.isConnected||version!==searchVersion)return;
        status.textContent=(result.results.length?'找到 '+result.results.length+' 个候选，请确认姓名与头像。':'没有候选，可换用其他艺名或上传头像。')+(result.errors.length?' '+result.errors.map(e=>e.source+'：'+e.error).join('；'):'');
        candidates.innerHTML=result.results.map(item=>`<article class="portrait-candidate"><img class="portrait-candidate-image" src="${esc(item.preview)}" alt="${esc(item.label)}头像" loading="lazy"><div><strong>${esc(item.label)}</strong><small>${esc(item.source)} · ${item.exact?'姓名匹配':'近似姓名，请核对'}</small><p>${item.aliases.map(esc).join('、')}</p><button type="button" class="button" data-portrait-candidate="${esc(item.candidate)}">使用此头像并记住匹配</button></div></article>`).join('');
        candidates.querySelectorAll('img').forEach(img=>img.onerror=()=>{img.hidden=true;});
        candidates.querySelectorAll('button').forEach(button=>button.onclick=()=>save({candidate:button.dataset.portraitCandidate}));
      }catch(error){if(error.name!=='AbortError'&&target.isConnected&&version===searchVersion){status.textContent=error.message;status.classList.add('error');}}
      finally{if(version===searchVersion)search.disabled=false;}
    };
    const upload=tools.querySelector('.portrait-upload'),file=upload.elements.image,preview=upload.querySelector('img');let fileVersion=0,encoded='';
    file.onchange=()=>{
      const version=++fileVersion,image=file.files[0],message=upload.querySelector('[role=status]');encoded='';preview.hidden=true;preview.removeAttribute('src');message.textContent='';message.classList.remove('error');
      if(!image)return;
      if(image.size>6*1024*1024){message.textContent='头像文件不能超过 6 MiB';message.classList.add('error');return;}
      const reader=new FileReader();reader.onload=()=>{if(version!==fileVersion||!target.isConnected)return;preview.onload=()=>{if(version!==fileVersion)return;preview.hidden=false;encoded=reader.result.split(',')[1];};preview.onerror=()=>{if(version!==fileVersion)return;encoded='';preview.hidden=true;message.textContent='头像文件无法读取，请选择 JPEG、PNG 或 WebP 图片';message.classList.add('error');};preview.src=reader.result;};
      reader.onerror=()=>{if(version===fileVersion)message.textContent='无法读取所选图片';};reader.readAsDataURL(image);
    };
    upload.onsubmit=async event=>{
      event.preventDefault();const message=upload.querySelector('[role=status]');if(!encoded){message.textContent='请选择有效图片，等待预览后再上传';return;}
      invalidate();tools.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);message.textContent='正在上传头像…';message.classList.remove('error');
      try{await api('/api/portraits/upload',{name:data.name,image:encoded});if(target.isConnected)changed();}
      catch(error){if(target.isConnected){message.textContent=error.message;message.classList.add('error');}}
      finally{tools.querySelectorAll('button,input,select').forEach(b=>b.disabled=false);}
    };
    target.querySelector('.actor-merge-entry').onclick=()=>this.mergeDialog([data.name]);
  }
  batch(target,changed){
    this.selected.clear();
    target.insertAdjacentHTML('beforeend',`<section class="actor-management" aria-label="演员批量管理"><div class="actor-management-title"><div><h2>演员批量管理</h2><p>支持中文姓名、多来源补全与已确认匹配。自定义头像会保留；同一演员可手动合并。</p></div><span class="actor-selection-count">已选 0 位</span></div><div class="actor-selection-actions"><button class="button" data-actors-select-page>选择本页</button><button class="button" data-actors-clear>清空选择</button><button class="button" data-actors-merge disabled>合并所选演员</button></div><div class="portrait-batch"><label>头像来源<select data-portraits-source>${this.sourceOptions()}</select></label><label>处理范围<select data-portraits-scope><option value="all">全部演员</option><option value="selected">已选演员</option></select></label><label>刮削方式<select data-portraits-mode><option value="missing">补全缺失头像</option><option value="all">更新已有头像</option></select></label><button class="button primary" data-portraits-start>批量刮削头像</button><button class="button" data-portraits-stop hidden>停止</button></div><p class="portrait-job-status" role="status"></p><details class="portrait-job-errors" hidden><summary>未匹配与失败明细</summary><ul></ul></details></section>`);
    this.box=target.querySelector('.actor-management');this.selectionChanged();
    const box=this.box,start=box.querySelector('[data-portraits-start]'),stop=box.querySelector('[data-portraits-stop]'),status=box.querySelector('[role=status]');
    const {api,esc}=this.options;let timer,wasRunning=false,requestVersion=0;
    const paint=data=>{
      if(!box.isConnected)return;
      start.disabled=data.running;stop.hidden=!data.running;box.querySelectorAll('select').forEach(s=>s.disabled=data.running);
      status.textContent=(data.running?'正在刮削 · ':data.processed?'已完成 · ':'')+`处理 ${data.processed}，更新 ${data.updated}，跳过 ${data.skipped||0}，未匹配 ${data.missing}`;
      const failures=box.querySelector('.portrait-job-errors');failures.hidden=!data.errors.length;failures.querySelector('ul').innerHTML=data.errors.map(e=>`<li>${esc(e.name||'来源')}：${esc(e.error)}</li>`).join('');
      if(wasRunning&&!data.running&&data.updated)changed();wasRunning=data.running;
      clearTimeout(timer);if(data.running)timer=setTimeout(poll,1200);
    };
    const poll=async()=>{if(!box.isConnected)return;try{const version=++requestVersion,data=await api('/api/portraits/job');if(version===requestVersion)paint(data);}catch(error){status.textContent=error.message;}};
    start.onclick=async()=>{
      const selected=box.querySelector('[data-portraits-scope]').value==='selected';
      if(selected&&!this.selected.size){status.textContent='请先勾选需要刮削的演员';return;}
      clearTimeout(timer);start.disabled=true;const version=++requestVersion;try{const data=await api('/api/portraits/job',{mode:box.querySelector('[data-portraits-mode]').value,source:box.querySelector('[data-portraits-source]').value,...(selected?{names:[...this.selected]}:{})});if(version===requestVersion)paint(data);}
      catch(error){status.textContent=error.message;start.disabled=false;}
    };
    stop.onclick=async()=>{clearTimeout(timer);stop.disabled=true;const version=++requestVersion;try{const data=await api('/api/portraits/job',{cancel:true});if(version===requestVersion)paint(data);}catch(error){status.textContent=error.message;}finally{stop.disabled=false;}};
    box.querySelector('[data-actors-select-page]').onclick=()=>{document.querySelectorAll('[data-actor-select]').forEach(input=>{if(this.selected.size<100)this.selected.add(input.value);});this.selectionChanged();};
    box.querySelector('[data-actors-clear]').onclick=()=>{this.selected.clear();this.selectionChanged();};
    box.querySelector('[data-actors-merge]').onclick=()=>this.mergeDialog([...this.selected]);poll();
  }
  cards(target,items){
    const {esc}=this.options;
    target.querySelectorAll('.actor-card').forEach((link,i)=>{
      const wrapper=document.createElement('article');wrapper.className='actor-select-card';link.replaceWith(wrapper);wrapper.append(link);
      wrapper.insertAdjacentHTML('beforeend',`<label class="actor-select"><input type="checkbox" data-actor-select value="${esc(items[i].name)}" aria-label="选择演员 ${esc(items[i].name)}"><span class="sr-only">选择演员</span></label>`);
      wrapper.querySelector('input').onchange=event=>{const input=event.target;if(input.checked){if(this.selected.size>=100){input.checked=false;this.options.toast('一次最多选择 100 位演员');return;}this.selected.add(input.value);}else this.selected.delete(input.value);this.selectionChanged();};
    });this.selectionChanged();
  }
  selectionChanged(){
    if(!this.box?.isConnected)return;
    this.box.querySelector('.actor-selection-count').textContent=`已选 ${this.selected.size} 位`;
    this.box.querySelector('[data-actors-merge]').disabled=this.selected.size<2;
    document.querySelectorAll('[data-actor-select]').forEach(input=>{input.checked=this.selected.has(input.value);input.closest('.actor-select-card').classList.toggle('is-selected',input.checked);});
  }
  mergeDialog(names){
    const {api,esc,icon}=this.options,dialog=this.dialog;this.controller?.abort();const version=++this.dialogVersion;let chosen=new Set(names),page=1,search='',searchVersion=0,busy=false;
    dialog.innerHTML=`<header class="saved-dialog-heading"><h2>合并同一演员</h2><button class="icon-button" aria-label="关闭合并窗口">${icon('close')}</button></header><div class="saved-dialog-body"><p class="muted">仅选择已确认属于同一人的姓名。选择保留姓名后，预览合并的影片范围。</p><div class="actor-merge-selected"></div><label>保留姓名<select class="actor-merge-primary"></select></label><label>搜索要合并的演员<input class="actor-merge-search" type="search" autocomplete="off"></label><div class="actor-merge-candidates"></div><div class="actor-merge-review" hidden></div><p class="error actor-merge-error" role="alert"></p><div class="actor-merge-actions"><button class="button" data-merge-cancel>取消</button><button class="button primary" data-merge-preview>预览合并</button></div></div>`;
    const selected=dialog.querySelector('.actor-merge-selected'),primary=dialog.querySelector('.actor-merge-primary'),review=dialog.querySelector('.actor-merge-review'),error=dialog.querySelector('.actor-merge-error');
    const valid=()=>version===this.dialogVersion&&dialog.open;
    const invalidate=()=>{review.hidden=true;review.innerHTML='';error.textContent='';};
    const paintSelected=()=>{
      const value=primary.value;selected.innerHTML=[...chosen].map(n=>`<button class="chip" type="button" data-merge-remove="${esc(n)}">${esc(n)} ×</button>`).join('');
      primary.innerHTML=[...chosen].map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');if(chosen.has(value))primary.value=value;
      dialog.querySelector('[data-merge-preview]').disabled=chosen.size<2;invalidate();
      selected.querySelectorAll('button').forEach(b=>b.onclick=()=>{if(busy)return;chosen.delete(b.dataset.mergeRemove);paintSelected();load();});
    };
    const load=async()=>{
      this.controller?.abort();this.controller=new AbortController();const current=++searchVersion,target=dialog.querySelector('.actor-merge-candidates');target.innerHTML='<p class="muted">正在读取演员…</p>';
      try{
        const data=await api('/api/facets?'+new URLSearchParams({kind:'actor',limit:20,page,search}),undefined,this.controller.signal);
        if(!valid()||current!==searchVersion)return;
        target.innerHTML=data.items.map(a=>`<label class="actor-merge-candidate"><input type="checkbox" value="${esc(a.name)}" ${chosen.has(a.name)?'checked':''}><span>${esc(a.name)}</span><small>${a.count} 部</small></label>`).join('')+(!data.total?'<p class="muted">没有匹配的演员</p>':'')+(data.total>20?`<div class="pagination"><button class="button" data-merge-page="-1" ${data.page===1?'disabled':''}>上一页</button><span>${data.page} / ${Math.ceil(data.total/20)}</span><button class="button" data-merge-page="1" ${data.page*20>=data.total?'disabled':''}>下一页</button></div>`:'');page=data.page;
        target.querySelectorAll('input').forEach(input=>input.onchange=()=>{if(busy)return;if(input.checked){if(chosen.size>=100){input.checked=false;error.textContent='一次最多选择 100 位演员';return;}chosen.add(input.value);}else chosen.delete(input.value);paintSelected();});
        target.querySelectorAll('[data-merge-page]').forEach(button=>button.onclick=()=>{if(busy)return;page+=Number(button.dataset.mergePage);load();});
      }catch(e){if(e.name!=='AbortError'&&valid()&&current===searchVersion)target.textContent=e.message;}
    };
    const close=()=>{if(!busy)dialog.close();};dialog.querySelector('header button').onclick=close;dialog.querySelector('[data-merge-cancel]').onclick=close;
    primary.onchange=invalidate;dialog.querySelector('.actor-merge-search').oninput=event=>{search=event.target.value;page=1;this.controller?.abort();searchVersion++;clearTimeout(this.searchTimer);this.searchTimer=setTimeout(load,220);};
    dialog.querySelector('[data-merge-preview]').onclick=async()=>{
      const target=primary.value,selection=[...chosen];error.textContent='';busy=true;dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=true);
      try{
        const data=await api('/api/actors/merge',{target,names:selection,preview:true});if(!valid())return;
        review.hidden=false;review.innerHTML=`<strong>保留：${esc(data.name)}</strong><p>${data.names.map(esc).join('、')} 将合并为同一位演员，共 ${data.movie_count} 部影片（重复影片只计一次）。收藏合并，优先保留该演员的头像，其他姓名保留为别名。</p><p class="muted">只更新应用内的演员关联，原始 NFO 和媒体文件保持原样。</p><button class="button primary" data-merge-confirm>确认合并</button>`;
        review.querySelector('button').onclick=async()=>{
          if(busy)return;busy=true;dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=true);
          try{const result=await api('/api/actors/merge',{target,names:selection});if(valid()){dialog.close();this.selected.clear();this.options.merged(result.name);}}
          catch(e){if(valid())error.textContent=e.message;}finally{busy=false;dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=false);}
        };
      }catch(e){if(valid())error.textContent=e.message;}finally{busy=false;dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=false);}
    };
    paintSelected();if(!dialog.open)dialog.showModal();load();
  }
};
