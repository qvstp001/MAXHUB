// Real native decoding and controls over two redirects to a cross-origin server
// deliberately lacking CORS. No NAS, media Fetch, decoder library or extension.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http');
const {chromium}=require('playwright'),clip=require('./synthetic-controls-video.cjs');
const ranges=[],requests=[],errors=[],policy=[];let broken=false;
const cloud=http.createServer((req,res)=>{
 if(broken){res.writeHead(403).end();return;}
 const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
 const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(+range[2],clip.length-1):clip.length-1;
 ranges.push(req.headers.range||'');
 if(start>end){res.writeHead(416).end();return;}
 res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,...(range?{'Content-Range':`bytes ${start}-${end}/${clip.length}`}:{})});res.end(clip.subarray(start,end+1));
});
const gateway=http.createServer((req,res)=>{res.writeHead(302,{Location:`http://127.0.0.1:${cloud.address().port}/video.mp4`});res.end();});
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r)),close=s=>new Promise(r=>{s.closeAllConnections();s.close(r);});
(async()=>{
 await listen(cloud);await listen(gateway);
 const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});let page;
 try{
  page=await browser.newPage({viewport:{width:1440,height:1000}});let playPosts=0,streamRequests=0;
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{const url=new URL(request.url());if([cloud.address().port,gateway.address().port].includes(+url.port))requests.push(request.resourceType());if(request.method()==='POST'&&/\/play$/.test(url.pathname))playPosts++;});
  await page.addInitScript(()=>document.addEventListener('securitypolicyviolation',e=>(window.policyErrors||(window.policyErrors=[])).push(e.violatedDirective)));
  await page.route('**/Videos/*/stream?**',route=>{streamRequests++;return route.fulfill({status:302,headers:{Location:`http://127.0.0.1:${gateway.address().port}/redirect`}});});
  const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
  const open=async()=>{await page.getByRole('button',{name:'查看 DESK-000',exact:true}).click();await page.locator('#detail-resource').waitFor();};
  const start=()=>page.getByRole('button',{name:'网页播放',exact:true}).click();
  await page.goto(base+'/#library');await page.locator('#search').fill('DESK-000');await page.waitForFunction(()=>document.querySelectorAll('.movie-card').length===1&&location.hash.includes('DESK-000'));await open();
  assert.equal(streamRequests,0);assert.equal(await page.locator('video').getAttribute('src'),null);assert(await page.locator('.video-seek').isDisabled());
  await page.locator('video').evaluate(v=>v.muted=true);await start();
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v.videoWidth===640&&v.getVideoPlaybackQuality().totalVideoFrames>=2&&!v.paused;});
  assert(ranges.some(Boolean));assert(requests.every(type=>type==='media'),'Media must remain native requests, without a fetch/proxy pipeline');
  assert.equal(await page.locator('video').getAttribute('crossorigin'),null);
  const frame=page.locator('.native-player'),row=page.locator('.video-control-row'),seek=page.getByRole('slider',{name:'播放进度',exact:true});
  await frame.focus();await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('video').paused);
  const paused=await page.locator('video').evaluate(v=>v.currentTime),box=await seek.boundingBox();
  await page.mouse.move(box.x+4,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width*.65,box.y+box.height/2,{steps:12});
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);assert(Math.abs(await page.locator('video').evaluate(v=>v.currentTime)-paused)<.3,'Drag previews must not perform a seek until release');
  assert.match(await page.locator('.video-elapsed').textContent(),/00:2[56]/);
  await page.mouse.up();await page.waitForFunction(()=>document.querySelector('video').currentTime>24);
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true,'Paused drag stays paused');
  const target=await page.locator('video').evaluate(v=>v.currentTime);
  await row.getByRole('button',{name:'后退 10 秒',exact:true}).click();await page.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<.3,target-10);
  await row.getByRole('button',{name:'快进 10 秒',exact:true}).click();await page.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<.3,target);
  const title=await page.locator('#detail-title').textContent();await frame.focus();await page.keyboard.press('ArrowLeft');await page.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<.3,target-10);assert.equal(await page.locator('#detail-title').textContent(),title);
  await page.keyboard.press('ArrowRight');await page.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<.3,target);
  await page.getByRole('combobox',{name:'播放速度',exact:true}).selectOption('1.5');assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),1.5);
  await page.getByRole('slider',{name:'音量',exact:true}).evaluate(input=>{input.value='.4';input.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await page.locator('video').evaluate(v=>v.volume),.4);assert.equal(await page.locator('video').evaluate(v=>v.muted),false);
  await page.getByRole('slider',{name:'音量',exact:true}).focus();await page.keyboard.press('ArrowLeft');
  assert(Math.abs(await page.locator('video').evaluate(v=>v.volume)-.35)<.001);assert.equal(await page.locator('#detail-title').textContent(),title);
  await page.keyboard.press('ArrowRight');assert(Math.abs(await page.locator('video').evaluate(v=>v.volume)-.4)<.001);
  await row.getByRole('button',{name:'静音',exact:true}).click();assert.equal(await page.locator('video').evaluate(v=>v.muted),true);
  await row.getByRole('button',{name:'字幕设置',exact:true}).click();assert(await page.locator('.subtitle-tools').evaluate(e=>e.open));
  // Native WebVTT cues keep their delays and sit above the custom control bar.
  await page.route('**/controls.vtt',route=>route.fulfill({contentType:'text/vtt',body:'WEBVTT\n\n00:00:00.000 --> 00:00:39.000\nA QUIET MOMENT\n'}));
  await page.evaluate(()=>{movieDetail.subtitles.saved={selected:'synthetic',delay:.5,items:[{id:'synthetic',language:'中文',url:'/controls.vtt'}]};movieDetail.subtitles.attach();});
  await page.waitForFunction(()=>document.querySelector('video track')?.track.cues?.length>0);assert.equal(await page.locator('video').evaluate(v=>v.textTracks[0].cues[0].line),-4);
  assert.equal(await page.locator('video').evaluate(v=>v.textTracks[0].cues[0].startTime),.5);
  await row.getByRole('button',{name:'全屏',exact:true}).click();assert(await page.evaluate(()=>document.fullscreenElement?.classList.contains('native-player')));await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.fullscreenElement);assert(await page.locator('#detail').evaluate(d=>d.open));
  // Double click must enter fullscreen without also toggling pause.
  await page.locator('video').dblclick({position:{x:50,y:50}});await page.waitForFunction(()=>!!document.fullscreenElement);await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.fullscreenElement);assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  for(const viewport of [{width:1440,height:1000},{width:1100,height:800}]){
   await page.setViewportSize(viewport);await frame.focus();
   assert(await page.locator('#detail').evaluate(d=>d.scrollWidth<=d.clientWidth+1));assert(await row.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   await page.screenshot({path:`artifacts/native-player-${viewport.width}.png`});
  }
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');await page.screenshot({path:'artifacts/native-player-dark-1100.png'});await page.evaluate(()=>document.documentElement.dataset.theme='light');
  // Idle hides controls even as media timeupdate events keep arriving.
  await frame.focus();await page.keyboard.press('Space');await page.mouse.move(4,4);await page.waitForFunction(()=>document.querySelector('.native-player').classList.contains('controls-hidden'));
  await frame.focus();await page.keyboard.press('Space');assert.equal(await frame.evaluate(e=>e.classList.contains('controls-hidden')),false);
  await page.getByRole('button',{name:'关闭详情',exact:true}).click();assert.equal(await page.locator('video').getAttribute('src'),null);assert.equal(await page.locator('video track').count(),0);
  await open();assert.equal(await page.locator('video').evaluate(v=>v.volume),.4);assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),1.5);
  broken=true;await start();await page.waitForFunction(()=>document.querySelector('.native-player').classList.contains('is-error'));
  broken=false;const beforeRetry=playPosts;await row.getByRole('button',{name:'重新播放',exact:true}).click();await page.waitForFunction(()=>document.querySelector('video').readyState>=2&&!document.querySelector('.native-player').classList.contains('is-error'));assert.equal(playPosts,beforeRetry+1,'Retry must request a new signed link');
  await page.getByRole('button',{name:'关闭详情',exact:true}).click();
  const prefs=await page.evaluate(()=>JSON.parse(localStorage.getItem('maxhub.video-preferences')));assert.deepEqual(Object.keys(prefs).sort(),['muted','rate','volume']);assert.equal(await page.evaluate(()=>Object.values(localStorage).some(v=>v.includes('play_token=')||v.includes('MediaSourceId='))),false);
  assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.policyErrors||[]),[]);
  const report={success:true,native_h264_aac_decode:true,two_302_without_cors:true,range_requests:ranges.length,paused_drag_commit_on_release:true,keyboard_seek_stays_in_movie:true,preferences_preserved:true,native_webvtt_delay:true,fullscreen_escape:true,double_click_fullscreen:true,idle_controls_hide:true,two_desktop_widths:true,error_retry_fresh_ticket:true,no_playback_urls_stored:true,no_csp_changes:true};
  fs.writeFileSync('artifacts/native-player-check.json',JSON.stringify(report,null,2)+'\n');console.log('PASS',JSON.stringify(report));
 }catch(error){if(page)console.error('PLAYER STATE',await page.locator('.browser-status').textContent().catch(()=>''));throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await close(gateway);await close(cloud);});
