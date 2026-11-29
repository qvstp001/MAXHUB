// Start tests/desktop_fixture.py first. Only fictional desktop data is used.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
  let page;
  try{
    for(const width of [1440,1100]){
      const context=await browser.newContext({viewport:{width,height:width===1440?1000:800},colorScheme:'light',reducedMotion:'reduce'});
      page=await context.newPage();
      const errors=[],writes=[],movieCalls=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
      page.on('request',r=>{
        const path=new URL(r.url()).pathname;
        if(path.startsWith('/api/')&&r.method()!=='GET')writes.push(path);
        if(path==='/api/movies')movieCalls.push(r.url());
      });
      const loaded=()=>page.locator('.movie-card').first().waitFor();
      await page.goto(process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099');await loaded();
      assert.equal(await page.locator('.top-actions .icon-button').count(),0);
      assert.equal(await page.locator('[data-action="filter"]').count(),0);
      assert.equal(await page.locator('#content [data-action="layout"]').count(),0);
      const toggle=page.locator('#library-layout');
      const box=await toggle.boundingBox();assert(box.x+box.width>=width-25&&box.y<64);
      const first=page.locator('.poster-open').first(),cover=await first.locator('img').getAttribute('src');
      await page.waitForLoadState('networkidle');
      const requests=movieCalls.length;
      await toggle.getByRole('button',{name:'海报',exact:true}).click();
      assert.equal(await toggle.getByRole('button',{name:'海报',exact:true}).getAttribute('aria-pressed'),'true');
      const poster=await first.locator('img').getAttribute('src');assert.notEqual(poster,cover);
      let art=await first.boundingBox();assert(Math.abs(art.width/art.height-2/3)<.01);
      await page.reload();await loaded();
      assert.equal(await toggle.getByRole('button',{name:'海报',exact:true}).getAttribute('aria-pressed'),'true');
      await page.waitForLoadState('networkidle');
      const afterReload=movieCalls.length;
      await toggle.getByRole('button',{name:'横幅',exact:true}).click();
      art=await first.boundingBox();assert(Math.abs(art.width/art.height-16/9)<.01);
      assert.equal(await first.locator('img').getAttribute('src'),cover);
      assert.equal(movieCalls.length,afterReload);assert(requests>0);
      await page.screenshot({path:`artifacts/library-clean-${width}.png`});
      await page.locator('.sidebar a[href="#settings"]').click();
      await page.locator('#appearance').waitFor();assert.equal(await toggle.isVisible(),false);
      assert.equal(await page.locator('.theme-option').count(),9);
      assert(await page.locator('[data-value="peach"] .theme-preview').evaluate(el=>getComputedStyle(el).backgroundColor==='rgb(255, 247, 244)'));
      const backgrounds=new Set();
      for(const [id,mode] of [['light','light'],['dark','dark'],['peach','light'],['ivory','light'],['sage','light'],['lavender','light'],['ocean','dark'],['midnight','dark']]){
        const button=page.locator(`[data-action="theme-choice"][data-value="${id}"]`);
        await button.focus();await page.keyboard.press('Enter');
        assert.equal(await page.locator('html').getAttribute('data-theme'),mode);
        assert.equal(await page.locator('html').getAttribute('data-palette'),id);
        assert.equal(await page.locator('.theme-option[aria-pressed=true]').count(),1);
        backgrounds.add(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      assert.equal(backgrounds.size,8);
      await page.reload();await page.locator('#appearance').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-palette'),'midnight');
      assert.equal(await page.locator('[data-value="midnight"]').getAttribute('aria-pressed'),'true');
      await page.locator('[data-action="theme-choice"][data-value="system"]').click();
      await page.emulateMedia({colorScheme:'dark'});
      await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
      await page.locator('[data-action="theme-choice"][data-value="peach"]').click();
      await page.emulateMedia({colorScheme:'light'});await page.emulateMedia({colorScheme:'dark'});
      assert.equal(await page.locator('html').getAttribute('data-palette'),'peach');
      assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
      await page.locator('#density').selectOption('dense');
      await page.reload();await page.locator('#appearance').waitFor();
      assert.equal(await page.locator('#density').inputValue(),'dense');
      await page.screenshot({path:`artifacts/appearance-peach-${width}.png`});
      await page.locator('.sidebar .nav-link[href="#library"]').click();await loaded();
      assert.equal(await toggle.isVisible(),true);
      assert.equal(await page.locator('body').getAttribute('data-density'),'dense');
      await page.screenshot({path:`artifacts/library-peach-${width}.png`});
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
      await context.close();
      console.log(`PASS appearance ${width}: clean header, artwork/ratio switching, persistence, nine theme choices, system changes, density, zero API writes`);
    }
  }catch(error){if(page&&!page.isClosed())await page.screenshot({path:'artifacts/appearance-failure.png',fullPage:true});throw error;}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
