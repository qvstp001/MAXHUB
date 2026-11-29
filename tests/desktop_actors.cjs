// Isolated fictional databases per viewport. Only Gfriends batch transport is mocked.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {existsSync,mkdirSync}=require('node:fs');
const path=require('node:path');
async function fixture(width){
  const name=`desktop-actors-${width}-${randomUUID()}`;
  const venv=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python';
  const python=process.env.MAXHUB_PYTHON||(existsSync(venv)?path.resolve(venv):'python');
  const child=spawn(python,['tests/desktop_fixture.py'],{env:{...process.env,MAXHUB_FIXTURE_NAME:name,MAXHUB_FIXTURE_PORT:'0',PYTHONIOENCODING:'utf-8'},windowsHide:true,stdio:['ignore','pipe','pipe']});
  try{
    const base=await new Promise((resolve,reject)=>{
      let output='',errors='';const timer=setTimeout(()=>reject(new Error('Actor fixture startup timed out: '+errors)),30000);
      child.stdout.on('data',data=>{output+=data;const match=/Desktop fixture ready: (http:\/\/127\.0\.0\.1:\d+)/.exec(output);if(match){clearTimeout(timer);resolve(match[1]);}});
      child.stderr.on('data',data=>{errors+=data;});child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Actor fixture exited ${code}: ${errors}`));});
    });
    return {base,child,avatar:path.resolve('.test-data',name,'media/actor.png')};
  }catch(error){child.kill();throw error;}
}
(async()=>{
  mkdirSync('artifacts',{recursive:true});
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
  try{
    for(const width of [1440,1100]){
      const service=await fixture(width),page=await browser.newPage({viewport:{width,height:width===1440?1000:800},colorScheme:'light',reducedMotion:'reduce'});
      const errors=[],jobs=[],external=[];let running=false;
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(service.base+'/'))external.push(r.url());});
      await page.route('**/api/portraits/job',route=>{
        const req=route.request();if(req.method()==='POST'){const body=req.postDataJSON();jobs.push(body);running=!body.cancel;}
        return route.fulfill({json:{running,processed:running?1:2,updated:0,skipped:0,missing:1,errors:[{name:'演员甲',error:'合成未匹配'}]}});
      });
      const goto=async hash=>{await page.goto(service.base+'/'+hash);};
      const actor=name=>page.locator('.actor-card').filter({has:page.locator('strong',{hasText:name})});
      const profile=async name=>{await goto('#actors?actor='+encodeURIComponent(name));await page.locator('.entity-name h1').waitFor();};
      try{
        await goto('#actors');await page.locator('[data-actor-select]').first().waitFor();assert.equal(jobs.length,0);
        await page.locator('[data-portraits-scope]').selectOption('selected');
        await page.getByRole('button',{name:'批量刮削头像',exact:true}).click();
        await page.getByText('请先勾选需要刮削的演员',{exact:true}).waitFor();assert.equal(jobs.length,0);
        await page.getByRole('button',{name:'选择本页',exact:true}).click();
        assert.equal(await page.locator('[data-actor-select]:checked').count(),2);
        await page.locator('[data-portraits-mode]').selectOption('all');
        await page.getByRole('button',{name:'批量刮削头像',exact:true}).click();
        await page.getByRole('button',{name:'停止',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('[data-portraits-start]').disabled);
        assert.deepEqual(new Set(jobs[0].names),new Set(['演员甲','演员乙']));assert.equal(jobs[0].mode,'all');assert.equal(jobs[1].cancel,true);assert.equal(await page.getByRole('button',{name:'停止',exact:true}).count(),0);
        await page.locator('.portrait-job-errors summary').click();await page.getByText('演员甲：合成未匹配',{exact:true}).waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.screenshot({path:`artifacts/actor-management-${width}.png`});
        await actor('演员甲').click();await page.locator('.entity-name h1').waitFor();
        await page.locator('.portrait-tools summary').click();await page.locator('.portrait-upload input').setInputFiles(service.avatar);
        await page.locator('.portrait-upload-preview:not([hidden])').waitFor();
        await page.getByRole('button',{name:'上传头像',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('.entity-portrait img')?.getAttribute('src').startsWith('/api/portraits/'));
        const thumb=await page.locator('.entity-portrait img').getAttribute('src');
        await page.reload();await page.locator('.entity-name h1').waitFor();assert.equal(await page.locator('.entity-portrait img').getAttribute('src'),thumb);
        await page.locator('.portrait-tools summary').click();
        await page.locator('.portrait-upload input').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid image')});
        await page.locator('.portrait-upload .error').waitFor();assert.equal(await page.locator('.entity-portrait img').getAttribute('src'),thumb);
        await profile('演员乙');await page.locator('.actor-favorite').click();
        await page.waitForFunction(()=>document.querySelector('.actor-favorite')?.getAttribute('aria-pressed')==='true');
        await goto('#actors');await page.locator('[data-actor-select]').first().waitFor();
        await page.getByRole('button',{name:'选择本页',exact:true}).click();await page.getByRole('button',{name:'合并所选演员',exact:true}).click();
        await page.locator('.actor-merge-primary').selectOption('演员甲');
        await page.getByRole('button',{name:'预览合并',exact:true}).click();
        await page.getByRole('button',{name:'确认合并',exact:true}).waitFor();assert.match(await page.locator('.actor-merge-review').innerText(),/80 部影片/);
        const before=await (await page.request.get(service.base+'/api/facets?kind=actor')).json();assert.equal(before.total,2);
        await page.screenshot({path:`artifacts/actor-merge-preview-${width}.png`});
        await page.getByRole('button',{name:'确认合并',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('.entity-name h1')?.textContent==='演员甲'&&document.querySelector('.entity-stats dd')?.textContent==='80');
        assert.equal(await page.locator('.entity-portrait img').getAttribute('src'),thumb);
        assert.equal(await page.locator('.actor-favorite').getAttribute('aria-pressed'),'true');assert.match(await page.locator('.actor-aliases').innerText(),/演员乙/);
        await page.screenshot({path:`artifacts/actor-merged-${width}.png`});
        await profile('演员乙');assert.equal(await page.locator('.entity-name h1').innerText(),'演员甲');
        await page.getByRole('button',{name:'合并同一演员',exact:true}).click();
        assert.equal(await page.getByRole('button',{name:'预览合并',exact:true}).isDisabled(),true);
        await page.getByRole('button',{name:'关闭合并窗口',exact:true}).click();
        const scan=await page.request.post(service.base+'/api/scan',{data:{full:true}});assert.equal(scan.status(),202);
        await page.waitForFunction(async()=>!(await (await fetch('/api/scan')).json()).running);
        const facets=await (await page.request.get(service.base+'/api/facets?kind=actor&search='+encodeURIComponent('演员乙'))).json();
        assert.equal(facets.total,1);assert.equal(facets.items[0].name,'演员甲');assert.equal(facets.items[0].count,80);
        const favorites=await (await page.request.get(service.base+'/api/favorites/actors')).json();assert.equal(favorites.total,1);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log(`PASS actors ${width}: explicit selected batch/stop/errors, real upload/invalid image/persistence, merge preview/confirmation, aliases/favorites/portrait and rescan`);
      }catch(error){await page.screenshot({path:`artifacts/actors-failure-${width}.png`,fullPage:true});throw error;}
      finally{await page.close();service.child.kill();}
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
