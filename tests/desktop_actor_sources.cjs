// Fictional actor providers; real HTTP, image decoding, bindings and desktop controls.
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
  const child=spawn(python,['tests/desktop_fixture.py'],{env:{...process.env,MAXHUB_FIXTURE_NAME:name,MAXHUB_FIXTURE_PORT:'0',MAXHUB_FIXTURE_PORTRAITS:'1',PYTHONIOENCODING:'utf-8'},windowsHide:true,stdio:['ignore','pipe','pipe']});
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
      const service=await fixture(width),page=await browser.newPage({viewport:{width,height:width===1440?1000:800},reducedMotion:'reduce'});
      const errors=[],external=[],searches=[],writes=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(service.base+'/'))external.push(r.url());if(r.url().endsWith('/api/portraits')&&r.method()==='POST')writes.push(r.postDataJSON());});
      await page.route('**/api/portraits/search?**',async route=>{
        searches.push(new URL(route.request().url()).searchParams.get('q'));
        const response=await route.fetch();
        if(searches.at(-1)==='旧查询')await new Promise(r=>setTimeout(r,800));
        await route.fulfill({response}).catch(()=>{});
      });
      const entity=async()=>await(await page.request.get(service.base+'/api/entities?kind=actor&name='+encodeURIComponent('演员甲'))).json();
      const tools=()=>page.locator('.portrait-tools');
      const open=async()=>{if(!await tools().getAttribute('open'))await tools().locator('summary').click();};
      try{
        await page.goto(service.base+'/#actors?actor='+encodeURIComponent('演员甲'));await tools().waitFor();
        assert.equal(searches.length,0);assert.equal(writes.length,0);
        await open();await page.locator('[name=portrait-source]').selectOption('gfriends');
        await page.locator('[name=portrait-name]').fill('架空结衣');
        await page.getByRole('button',{name:'搜索候选',exact:true}).click();
        await page.locator('.portrait-candidate strong').filter({hasText:'架空結衣'}).waitFor();
        await page.waitForFunction(()=>document.querySelector('.portrait-candidate-image')?.naturalWidth>0);
        assert.equal(writes.length,0);assert.equal((await entity()).portrait_match,undefined);
        assert.equal(await page.locator('.portrait-candidate img').getAttribute('src').then(s=>s.startsWith('/api/portraits/preview?')),true);
        await page.screenshot({path:`artifacts/actor-source-candidates-${width}.png`});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.getByRole('button',{name:'使用此头像并记住匹配',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('.entity-portrait img')?.getAttribute('src').startsWith('/api/portraits/'));
        let data=await entity();assert.equal(data.portrait_match.label,'架空結衣');assert.equal(data.portrait_match.query,'架空结衣');
        await page.reload();await tools().waitFor();await open();
        await page.getByRole('button',{name:'清除匹配规则',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('[data-portrait-forget]'));
        assert.equal((await entity()).portrait_match,undefined);assert.equal((await entity()).thumb,data.thumb);
        await open();await page.locator('[name=portrait-source]').selectOption('gfriends');
        await page.locator('[name=portrait-name]').fill('架空結衣x');await page.getByRole('button',{name:'搜索候选',exact:true}).click();
        await page.getByText('gfriends · 近似姓名，请核对',{exact:true}).waitFor();
        assert.equal((await entity()).portrait_match,undefined);
        await page.locator('[name=portrait-name]').fill('旧查询');await page.getByRole('button',{name:'搜索候选',exact:true}).click();
        await page.waitForTimeout(100);await page.locator('[name=portrait-name]').fill('虚构译名');
        await page.locator('[name=portrait-source]').selectOption('avbase');await page.getByRole('button',{name:'搜索候选',exact:true}).click();
        await page.getByText('avbase · 姓名匹配',{exact:true}).waitFor();await page.waitForTimeout(900);
        assert.equal(await page.locator('.portrait-candidate').count(),1);assert.equal(await page.locator('[name=portrait-name]').inputValue(),'虚构译名');
        await page.getByRole('button',{name:'使用此头像并记住匹配',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('.portrait-tools[open]'));
        data=await entity();assert.equal(data.portrait_source,'AVBase');assert.equal(data.portrait_match.query,'虚构译名');
        await open();await page.getByText('当前头像来自 AVBase。',{exact:true}).waitFor();
        await page.getByRole('button',{name:'获取头像',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('.portrait-tools[open]'));
        assert.equal((await entity()).portrait_match.source,'avbase');
        await page.goto(service.base+'/#actors');await page.locator('[data-portraits-source]').selectOption('avbase');
        await page.locator('[data-portraits-mode]').selectOption('all');
        const [jobRequest]=await Promise.all([page.waitForRequest(r=>r.url().endsWith('/api/portraits/job')&&r.method()==='POST'),page.getByRole('button',{name:'批量刮削头像',exact:true}).click()]);
        assert.equal(jobRequest.postDataJSON().source,'avbase');
        await page.waitForFunction(()=>!document.querySelector('[data-portraits-start]').disabled);
        assert.match(await page.locator('.portrait-job-status').innerText(),/更新 1/);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log(`PASS actor sources ${width}: Chinese lookup, same-origin previews, explicit fuzzy choice, saved matching/clear/reload, stale searches, AVBase and source-aware bulk`);
      }catch(error){await page.screenshot({path:`artifacts/actor-sources-failure-${width}.png`,fullPage:true});throw error;}
      finally{await page.close();service.child.kill();}
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
