// Synthetic service fixtures and real browser text tracks; no remote requests.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const clip=require('./synthetic-video.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
 try{
  for(const width of [1440,1100]){
   const page=await browser.newPage({viewport:{width,height:width===1440?1000:800}}),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   let portrait=false,job=false,jobPolls=0,slow=false,fail=false,lateRead=true;const choices=new Map(),writes=[];
   const portraitURL='/api/portraits/'+'a'.repeat(64)+'.webp';
   await page.route('**/api/entities?**',async route=>{const response=await route.fetch(),data=await response.json();if(portrait&&data.kind==='actor'){data.thumb=portraitURL;data.portrait_source='Gfriends';}await route.fulfill({response,json:data});});
   await page.route('**/api/portraits',route=>{const body=route.request().postDataJSON();writes.push(body);portrait=!body.reset;return route.fulfill({json:{name:body.name,thumb:portrait?portraitURL:null}});});
   await page.route('**/api/portraits/*.webp',route=>route.fulfill({contentType:'image/png',body:png}));
   await page.route('**/api/portraits/job',route=>{
    const request=route.request();if(request.method()==='POST'){const body=request.postDataJSON();job=!body.cancel;jobPolls=0;}
    else if(job&&++jobPolls>1)job=false;
    return route.fulfill({json:{running:job,processed:jobPolls,updated:jobPolls,missing:0,errors:[]}});
   });
   await page.route('**/api/movies/*/subtitles*',async route=>{
    const req=route.request(),url=new URL(req.url()),body=req.method()==='POST'?req.postDataJSON():null,resource=body?.resource_id||url.searchParams.get('resource_id');
    let data=choices.get(resource)||{items:[],selected:null,delay:0};
    if(body){
     if(slow)await new Promise(resolve=>setTimeout(resolve,250));
     if(body.off)data={...data,selected:null,delay:0};
     else{
      const id=body.saved_id||(resource.replace(/[^a-f0-9]/g,'').slice(0,32).padEnd(32,'0'));
      if(!data.items.length)data.items=[{id,title:'合成在线字幕',language:'简体中文',format:'srt',source:'xunlei',url:'/api/subtitles/saved/'+id+'/track',download:'/api/subtitles/saved/'+id+'/download'}];
      data={...data,selected:id,delay:body.delay||0};
     }
     choices.set(resource,data);
    }
    if(!body&&lateRead){lateRead=false;await new Promise(resolve=>setTimeout(resolve,700));}
    await route.fulfill({json:data}).catch(()=>{});
   });
   await page.route('**/api/subtitles/search?**',route=>{
    if(fail)return route.fulfill({status:400,json:{error:'合成来源连接失败，请重试'}});
    const url=new URL(route.request().url());
    return route.fulfill({json:{results:[{id:'synthetic-id',title:url.searchParams.get('offset')==='6'?'下一页合成字幕':'DEMO-001 <img onerror=alert(1)>',language:'简体中文',format:'SRT'}],more:url.searchParams.get('offset')!=='6',source:url.searchParams.get('source')}});
   });
   await page.route('**/api/subtitles/files?**',route=>route.fulfill({json:{files:[{index:0,language:'简体中文',title:'合成字幕'}]}}));
   await page.route('**/api/subtitles/saved/*/track',route=>route.fulfill({contentType:'text/vtt',body:'WEBVTT\n\n00:00:00.500 --> 00:00:03.500\n合成在线字幕\n'}));
   await page.route('**/api/subtitles/saved/*/download',route=>route.fulfill({headers:{'Content-Disposition':'attachment; filename="subtitle.srt"'},body:'1\n00:00:00,500 --> 00:00:03,500\nSynthetic\n'}));
   await page.route('**/Videos/*/stream?**',route=>{
    const match=/bytes=(\d+)-(\d*)/.exec(route.request().headers().range||''),start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),clip.length-1):clip.length-1;
    return route.fulfill({status:match?206:200,contentType:'video/mp4',headers:{'Accept-Ranges':'bytes',...(match?{'Content-Range':`bytes ${start}-${end}/${clip.length}`}:{})},body:clip.subarray(start,end+1)});
   });
   const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
   await page.goto(base+'/#actors?actor='+encodeURIComponent('演员甲'));
   await page.locator('.portrait-tools summary').click();await page.locator('[name=portrait-name]').fill('合成艺名');
   await page.getByRole('button',{name:'获取头像',exact:true}).click();
   await page.locator('.entity-portrait img[src="'+portraitURL+'"]').waitFor();assert.equal(writes[0].query,'合成艺名');
   await page.locator('.portrait-tools summary').click();await page.getByRole('button',{name:'恢复本地头像',exact:true}).click();
   await page.waitForFunction(()=>!document.querySelector('.entity-portrait img')?.src.includes('/api/portraits/'));
   await page.locator('.sidebar a[href="#actors"]').click();await page.getByRole('button',{name:'批量刮削头像',exact:true}).click();
   await page.getByRole('button',{name:'停止',exact:true}).click();
   await page.getByRole('button',{name:'批量刮削头像',exact:true}).waitFor({state:'visible'});
   await page.goto(base+'/#library');await page.locator('#search').fill('DESK-000');await page.waitForFunction(()=>document.querySelectorAll('.movie-card').length===1&&location.hash.includes('DESK-000'));await page.getByRole('button',{name:'查看 DESK-000',exact:true}).click();
   await page.locator('.subtitle-tools summary').click();await page.getByRole('button',{name:'搜索字幕',exact:true}).click();
   await page.locator('[data-subtitle-result]').click();await page.getByRole('button',{name:'使用简体中文',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('.subtitle-summary').textContent==='简体中文');
   await page.waitForTimeout(750);assert.equal(await page.locator('.subtitle-summary').innerText(),'简体中文');
   assert.equal(await page.locator('video').getAttribute('src'),null);
   await page.locator('video').evaluate(v=>{v.muted=true;});await page.getByRole('button',{name:'网页播放',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('video').videoWidth===160&&document.querySelector('video track')?.readyState===2);
   await page.locator('video').evaluate(v=>{v.pause();v.currentTime=1.2;});
   await page.waitForFunction(()=>Array.from(document.querySelector('video').textTracks).some(t=>t.mode==='showing'&&t.activeCues?.[0]?.text==='合成在线字幕'));
   const delay=page.getByRole('spinbutton',{name:'字幕偏移（秒）',exact:true});await delay.fill('1.5');await delay.press('Tab');
   await page.waitForFunction(()=>document.querySelector('video track')?.track.cues?.[0]?.startTime===2);
   const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'下载字幕',exact:true}).click()]);assert.equal(download.suggestedFilename(),'subtitle.srt');
   await page.locator('.subtitle-saved').selectOption('');await page.waitForFunction(()=>document.querySelector('video track')===null);
   await page.locator('.subtitle-saved').selectOption({index:1});await page.waitForFunction(()=>document.querySelector('video track')?.readyState===2);
   await page.screenshot({path:`artifacts/desktop-extras-${width}.png`});
   assert(await page.locator('#detail').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
   await page.locator('.subtitle-more').click();await page.locator('.subtitle-result strong').filter({hasText:'下一页'}).waitFor();
   await page.getByRole('combobox',{name:'在线字幕来源',exact:true}).selectOption('subtitlecat');
   fail=true;await page.getByRole('button',{name:'搜索字幕',exact:true}).click();await page.locator('.subtitle-results .error').waitFor();
   fail=false;await page.getByRole('button',{name:'搜索字幕',exact:true}).click();await page.locator('[data-subtitle-result]').click();
   slow=true;await page.getByRole('button',{name:'使用简体中文',exact:true}).click();
   await page.locator('#detail-resource').selectOption({index:1});await page.waitForTimeout(350);
   assert.equal(await page.locator('video track').count(),0);assert.equal(await page.locator('video').getAttribute('src'),null);
   await page.getByRole('button',{name:'关闭详情',exact:true}).click();
   assert.equal(await page.evaluate(()=>Object.values(localStorage).some(v=>v.includes('play_token=')||v.includes('/api/subtitles/saved/'))),false);
   assert.deepEqual(errors,[]);await page.close();
   console.log('PASS '+width+'px: portraits fetch/reset/batch, subtitle search/providers/paging/download, real WebVTT cues and delay, off, no autoplay and stale resource cleanup');
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
