// Synthetic blue/silent H.264/AAC clip, generated with FFmpeg; no NAS or cloud traffic.
// Mock only the initial stream redirect; server 302 authorization is covered by test_app.py.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http');
const clip=require('./synthetic-video.cjs');
(async()=>{
  const ranges=[];
  const media=http.createServer((req,res)=>{
    if(req.url==='/redirect'){res.writeHead(302,{Location:'/video.mp4'});res.end();return;}
    if(req.url==='/broken'){res.writeHead(403);res.end();return;}
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
    const start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),clip.length-1):clip.length-1;
    ranges.push(req.headers.range||'');
    res.writeHead(match?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,
      ...(match?{'Content-Range':`bytes ${start}-${end}/${clip.length}`}:{})});res.end(clip.subarray(start,end+1));
  });
  await new Promise(resolve=>media.listen(0,'127.0.0.1',resolve));
  const local=`http://127.0.0.1:${media.address().port}`;
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
  let page;
  try{
    page=await browser.newPage({viewport:{width:1440,height:1000}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    let broken=false,targets=0;
    await page.route('**/Videos/*/stream?**',route=>{targets++;return route.fulfill({status:302,headers:{Location:local+(broken?'/broken':'/redirect')}});});
    const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
    const open=async()=>{await page.getByRole('button',{name:'查看 DESK-000',exact:true}).click();await page.locator('#detail-resource').waitFor();};
    const start=()=>page.getByRole('button',{name:'网页播放',exact:true}).click();
    await page.goto(base+'/#library');await page.locator('#search').fill('DESK-000');await page.waitForFunction(()=>document.querySelectorAll('.movie-card').length===1&&location.hash.includes('DESK-000'));await open();
    await page.evaluate(()=>{
      localStorage.setItem('maxhub.player','potplayer');window.externalLinks=[];
      const original=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){if(/^(potplayer:|intent:)/.test(this.href)){window.externalLinks.push(this.href);return;}return original.call(this);};
    });
    assert.equal(await page.locator('#detail-player').count(),0);
    assert.equal(targets,0);assert.equal(await page.locator('video').getAttribute('src'),null);
    for(const name of ['网页播放','PotPlayer','mpv','复制播放链接','下载 M3U'])assert(await page.getByRole('button',{name,exact:true}).isVisible());
    await page.screenshot({path:'artifacts/desktop-playback-buttons-idle.png'});
    await page.locator('video').evaluate(video=>{video.muted=true;});
    await start();await page.waitForFunction(()=>{const v=document.querySelector('video');return v.videoWidth===160&&v.currentTime>0&&!v.paused;});
    assert.equal(await page.locator('.detail-art-main').isVisible(),false);
    assert(ranges.some(Boolean),'native playback requests ranges after redirects');
    const source=await page.locator('video').getAttribute('src');
    await page.evaluate(()=>{window.copied='';movieDetail.options.copy=async url=>{window.copied=url;};});
    await page.getByRole('button',{name:'复制播放链接',exact:true}).click();
    await page.waitForFunction(()=>window.copied.includes('play_token='));
    assert.equal(await page.locator('video').getAttribute('src'),source);
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载 M3U',exact:true}).click()]);
    assert.match(download.suggestedFilename(),/\.m3u$/);
    assert.equal(await page.locator('video').getAttribute('src'),source);
    await page.locator('video').evaluate(v=>{v.pause();v.currentTime=2;});
    await page.waitForFunction(()=>document.querySelector('video').currentTime>=2);
    assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
    for(const viewport of [{width:1440,height:1000},{width:1100,height:800}]){
      await page.setViewportSize(viewport);
      assert(await page.locator('#detail').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      assert(await page.locator('video').evaluate(v=>v.getBoundingClientRect().width<=v.parentElement.clientWidth));
      await page.screenshot({path:'artifacts/desktop-playback-'+viewport.width+'.png'});
    }
    await page.getByRole('button',{name:'PotPlayer',exact:true}).click();
    await page.waitForFunction(()=>window.externalLinks.length===1);
    assert.equal(await page.locator('video').getAttribute('src'),null);
    assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
    assert.equal(await page.locator('.detail-art-main').isVisible(),true);
    assert.match(await page.evaluate(()=>window.externalLinks[0]),/^potplayer:\/\/http/);
    await page.getByRole('button',{name:'mpv',exact:true}).click();
    await page.waitForFunction(()=>window.externalLinks.length===2);
    assert.match(await page.evaluate(()=>window.externalLinks[1]),/^intent:\/\//);
    await start();await page.waitForFunction(()=>document.querySelector('video').readyState>=1);
    const other=await page.locator('#detail-resource option').nth(1).getAttribute('value');
    await page.locator('#detail-resource').selectOption(other);
    assert.equal(await page.locator('video').getAttribute('src'),null);assert.equal(await page.locator('#detail-browser').isVisible(),false);
    broken=true;await start();
    await page.waitForFunction(()=>/改用 PotPlayer/.test(document.querySelector('.browser-status').textContent));
    broken=false;await start();await page.waitForFunction(()=>document.querySelector('video').readyState>=1);
    await page.getByRole('button',{name:'关闭详情',exact:true}).click();
    assert.equal(await page.locator('video').getAttribute('src'),null);assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
    await open();assert.equal(await page.locator('video').getAttribute('src'),null);
    await page.route('**/api/movies/*/play',route=>route.fulfill({status:400,json:{error:'合成播放连接错误'}}));
    await start();await page.locator('.detail-play-error:not([hidden])').waitFor();
    assert.match(await page.locator('.detail-play-error').innerText(),/合成播放连接错误/);
    assert(await page.getByRole('button',{name:'网页播放',exact:true}).isEnabled());
    assert.equal(await page.locator('video').getAttribute('src'),null);
    await page.unroute('**/api/movies/*/play');
    // Closing while a play link is pending must not recreate a video source.
    await page.route('**/api/movies/*/play',async route=>{await new Promise(resolve=>setTimeout(resolve,200));await route.continue().catch(()=>{});});
    await start();
    await page.getByRole('button',{name:'关闭详情',exact:true}).click();await page.waitForTimeout(350);
    assert.equal(await page.locator('video').getAttribute('src'),null);
    assert.equal(await page.evaluate(()=>Object.values(localStorage).some(v=>v.includes('play_token=')||v.includes('MediaSourceId='))),false);
    assert.deepEqual(errors,[]);
    console.log('PASS native desktop playback: real H.264/AAC decode, redirects, Range, seek/pause, error fallback, no autoplay, cleanup and stale requests');
  }catch(error){if(page)console.error('STATE',await page.locator('.browser-status').textContent().catch(()=>''),await page.locator('video').evaluate(v=>({error:v.error?.code,network:v.networkState,ready:v.readyState,time:v.currentTime})).catch(()=>null),{ranges});throw error;}finally{await browser.close();await new Promise(resolve=>media.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

