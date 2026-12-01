// Fictional artwork and metadata only; verifies the desktop detail composition.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
 try{
  for(const width of [1440,1100]){
   const page=await browser.newPage({viewport:{width,height:width===1440?1000:800}}),errors=[];
   page.on('pageerror',error=>errors.push(error.message));let variant='normal';
   await page.route('**/api/movies/*',async route=>{
    const response=await route.fetch(),data=await response.json();
    if(variant==='long'||variant==='dense'){
     if(variant==='long'){data.title='长标题与资料完整的桌面影片 '.repeat(20);data.original_title='A long original title '.repeat(8);}
     data.plot='这是一段用于验证阅读与滚动的虚构简介。'.repeat(70);
     data.actors=Array.from({length:8},(_,i)=>({...data.actors[0],name:'示例演员 '+(i+1)}));
     data.tags=Array.from({length:12},(_,i)=>'示例标签 '+(i+1));
    }else if(variant==='empty'){
     data.poster=data.cover=null;data.actors=[];data.tags=[];data.plot=data.studio=data.series=data.director=data.original_title='';
     data.available=false;data.resources=data.resources.map(r=>({...r,available:false}));
    }
    await route.fulfill({response,json:data});
   });
   const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
   await page.goto(base+'/#library');await page.locator('#search').fill('DESK-000');
   await page.waitForFunction(()=>document.querySelectorAll('.movie-card').length===1&&location.hash.includes('DESK-000'));
   const open=async()=>{await page.getByRole('button',{name:'查看 DESK-000',exact:true}).click();await page.locator('#detail-title').waitFor({timeout:10000}).catch(async error=>{console.error('Detail state:',await page.locator('#detail').innerText(),errors);throw error;});if(await page.locator('#detail-image').count())await page.locator('#detail-image').evaluate(image=>image.decode());};
   const close=()=>page.getByRole('button',{name:'关闭详情',exact:true}).click();
   const geometry=async()=>{
    const box=await page.locator('#detail').evaluate(d=>({scroll:d.scrollWidth,width:d.clientWidth}));assert(box.scroll<=box.width+1);
    const playButton=page.getByRole('button',{name:'网页播放',exact:true});await playButton.scrollIntoViewIfNeeded();
    const play=await playButton.boundingBox();assert(play.y>40&&play.y+play.height<page.viewportSize().height-20);
    const columns=await page.locator('.detail-shell').evaluate(d=>[...d.children].map(e=>e.getBoundingClientRect().toJSON()));assert(columns[0].right<columns[1].left);
   };
   const coverAndNfo=async()=>{
    const cover=await page.locator('.detail-art-main').boundingBox(),dialog=await page.locator('#detail').boundingBox();
    assert(cover.width>dialog.width*.6,'Cover should occupy most of the detail width');
    assert(cover.height>300&&cover.y>=40&&cover.y+cover.height<page.viewportSize().height-24);
    const summary=page.locator('.detail-summary');assert(await summary.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    for(const selector of ['.detail-cast','.detail-plot']){
     const section=page.locator(selector);await section.locator('h3').scrollIntoViewIfNeeded();
     const box=await section.locator('h3').boundingBox(),side=await summary.boundingBox();
     assert(box.y>=side.y&&box.y+box.height<=side.y+side.height+1,selector+' should be reachable within the NFO panel');
     assert(Math.abs((await page.locator('.detail-art-main').boundingBox()).y-cover.y)<1,'Reading NFO must not scroll the cover away');
    }
    await summary.evaluate(e=>{e.scrollTop=0;});
    await summary.focus();const title=await page.locator('#detail-title').textContent();
    await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#detail-title').textContent(),title);
    if(await summary.evaluate(e=>e.scrollHeight>e.clientHeight+1)){
     await page.keyboard.press('ArrowDown');await page.waitForFunction(()=>document.querySelector('.detail-summary').scrollTop>0);
    }
    await summary.evaluate(e=>{e.scrollTop=0;});await page.getByRole('button',{name:'关闭详情',exact:true}).focus();
   };
   await open();await geometry();await coverAndNfo();
   assert.equal(await page.locator('.detail-resource-location').isVisible(),false);
   assert.equal(await page.locator('video').getAttribute('src'),null);
   for(const theme of ['light','dark']){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    await page.screenshot({path:`artifacts/detail-redesign-${width}-${theme}.png`});
   }
   await page.locator('#detail').getByRole('button',{name:'海报',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('.detail-art-main').dataset.art==='poster');await geometry();
   await page.locator('.detail-source summary').click();assert(await page.locator('.detail-resource-location a').isVisible());
   await close();variant='dense';await open();await geometry();await coverAndNfo();
   const preview=await page.locator('.detail-plot p').boundingBox();
   await page.getByRole('button',{name:'展开全文',exact:true}).click();
   assert((await page.locator('.detail-plot p').boundingBox()).height>preview.height);
   await page.getByRole('button',{name:'收起简介',exact:true}).click();
   await page.locator('#detail').evaluate(d=>{d.scrollTop=0;});await coverAndNfo();
   await close();variant='long';await open();await geometry();
   await page.locator('.subtitle-tools summary').click();await page.getByRole('button',{name:'搜索字幕',exact:true}).scrollIntoViewIfNeeded();
   assert(await page.getByRole('button',{name:'搜索字幕',exact:true}).isVisible());
   await close();variant='empty';await open();await geometry();
   assert(await page.getByRole('button',{name:'网页播放',exact:true}).isDisabled());
   assert.equal(await page.locator('#detail-image').count(),0);assert(await page.locator('.detail-art-placeholder').isVisible());
   assert.equal(await page.locator('.detail-cast').count(),0);
   assert.deepEqual(errors,[]);await page.close();
   console.log('PASS '+width+'px: detail light/dark composition, visible primary action, long title, poster, source disclosure, empty artwork and unavailable resources');
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

