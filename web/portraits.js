'use strict';
globalThis.PortraitControls=class PortraitControls {
  constructor(options){this.options=options;}
  profile(target,data,changed){
    const {esc,api}=this.options;
    target.insertAdjacentHTML('beforeend',`<details class="portrait-tools"><summary>更新演员头像</summary><form><label>匹配姓名<input name="portrait-name" value="${esc(data.name)}" maxlength="200" required></label><div><button class="button" type="submit">从 Gfriends 获取</button>${data.portrait_source?'<button class="button" type="button" data-portrait-reset>恢复本地头像</button>':''}</div><p role="status">${data.portrait_source?'当前头像来自 Gfriends。':'可使用日文名或其它艺名匹配。'}头像仅保存到应用数据中。</p></form></details>`);
    const form=target.querySelector('.portrait-tools form'),status=form.querySelector('[role=status]');
    const save=async reset=>{
      form.querySelectorAll('button').forEach(b=>b.disabled=true);status.textContent='正在获取头像…';
      try{await api('/api/portraits',{name:data.name,...(reset?{reset:true}:{query:form.elements['portrait-name'].value})});if(target.isConnected)changed();}
      catch(error){if(target.isConnected){status.textContent=error.message;status.classList.add('error');}}
      finally{form.querySelectorAll('button').forEach(b=>b.disabled=false);}
    };
    form.onsubmit=e=>{e.preventDefault();save(false);};
    const reset=form.querySelector('[data-portrait-reset]');if(reset)reset.onclick=()=>save(true);
  }
  batch(target,changed){
    target.insertAdjacentHTML('beforeend','<div class="portrait-batch"><button class="button" data-portraits-start>补全缺失头像</button><button class="button" data-portraits-stop hidden>停止</button><span role="status"></span></div>');
    const box=target.querySelector('.portrait-batch'),start=box.querySelector('[data-portraits-start]'),stop=box.querySelector('[data-portraits-stop]'),status=box.querySelector('[role=status]');
    const {api}=this.options;let timer,wasRunning=false;
    const paint=data=>{
      if(!box.isConnected)return;
      start.disabled=data.running;stop.hidden=!data.running;
      status.textContent=data.running?`已处理 ${data.processed}，补全 ${data.updated}`:data.processed?`已补全 ${data.updated}，未匹配 ${data.missing}`:data.errors.length?data.errors[0].error:'';
      if(wasRunning&&!data.running&&data.updated)changed();
      wasRunning=data.running;
      clearTimeout(timer);if(data.running)timer=setTimeout(poll,1200);
    };
    const poll=async()=>{if(!box.isConnected)return;try{paint(await api('/api/portraits/job'));}catch(error){status.textContent=error.message;}};
    start.onclick=async()=>{start.disabled=true;try{paint(await api('/api/portraits/job',{}));}catch(error){status.textContent=error.message;start.disabled=false;}};
    stop.onclick=async()=>{stop.disabled=true;try{paint(await api('/api/portraits/job',{cancel:true}));}finally{stop.disabled=false;}};
    poll();
  }
};
