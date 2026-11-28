// tests/desktop_fixture.py 提供虚构媒体；来源设置仅写入独立测试数据库。
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {mkdirSync}=require('node:fs');
(async()=>{
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
  const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
  mkdirSync('artifacts',{recursive:true});
  try {
    for(const width of [1440,1100]) {
      const page=await browser.newPage({viewport:{width,height:width===1440?1000:800},reducedMotion:'reduce'});
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('response',response=>{
        const url=new URL(response.url());
        if(response.status()>=400&&!(url.pathname==='/api/settings'&&response.status()===400))errors.push(response.status()+': '+url.pathname);
      });
      const original=(await (await page.request.get(base+'/api/settings')).json()).roots;
      let releaseScan;
      const scanGate=new Promise(resolve=>{releaseScan=resolve;});
      let firstScan=true;
      await page.route('**/api/scan',async route=>{
        if(firstScan&&route.request().method()==='GET'){firstScan=false;await scanGate;}
        await route.continue();
      });
      try {
        const firstStats=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/stats');
        await page.goto(base+'/#settings');
        await firstStats;
        const roots=page.getByLabel('媒体目录（每行一个）');
        await roots.waitFor();
        await roots.fill('draft-before-scan-status');
        const pollStats=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/stats');
        releaseScan();
        await (await pollStats).finished();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(await roots.inputValue(),'draft-before-scan-status');
        const save=async value=>{
          await roots.fill(value);
          const expected=value.split(/\r?\n/).map(path=>path.trim()).filter(Boolean);
          const [response]=await Promise.all([
            page.waitForResponse(response=>new URL(response.url()).pathname==='/api/settings'&&response.request().method()==='POST'&&JSON.stringify(response.request().postDataJSON().roots)===JSON.stringify(expected)),
            page.getByRole('button',{name:'保存媒体来源',exact:true}).click(),
          ]);
          if(response.status()===200)await page.waitForFunction(()=>document.querySelector('#sources-feedback')?.textContent==='媒体来源已保存'&&!document.querySelector('#sources-feedback')?.classList.contains('error'));
          return response;
        };
        assert.equal((await save('')).status(),200);
        await page.locator('#sources-empty').waitFor({state:'visible'});
        await page.reload(); await roots.waitFor();
        assert.equal(await roots.inputValue(),'');
        assert.equal((await save('relative-folder')).status(),400);
        await page.locator('#sources-feedback.error').waitFor();
        assert.match(await page.locator('#sources-feedback').innerText(),/绝对路径/);
        assert.deepEqual((await (await page.request.get(base+'/api/settings')).json()).roots,[]);
        assert.equal((await save(original.join('\n'))).status(),200);
        await page.reload(); await roots.waitFor();
        assert.equal(await roots.inputValue(),original.join('\n'));
        assert.equal(await roots.getAttribute('readonly'),null);
        await page.locator('summary').filter({hasText:'LitePan 旧令牌兼容'}).click();
        const token='lpk_strm_synthetic_browser_token_12345';
        await page.locator('[name=strm_token_origin]').fill('http://example.test:5211');
        await page.locator('[name=strm_token]').fill(token);
        const savePlayback=async()=>{
          const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST'),page.getByRole('button',{name:'保存设置',exact:true}).click()]);
          assert.equal(response.status(),200);return response.json();
        };
        let settings=await savePlayback();assert.equal(settings.strm_token_configured,true);assert(!JSON.stringify(settings).includes(token));
        await page.waitForFunction(()=>document.querySelector('[name=strm_token]').value==='');
        await page.reload();await roots.waitFor();
        assert.equal(await page.locator('[name=strm_token]').inputValue(),'');
        assert.match(await page.locator('[name=strm_token]').getAttribute('placeholder'),/已保存/);
        settings=await savePlayback();assert.equal(settings.strm_token_configured,true);
        await page.locator('summary').filter({hasText:'LitePan 旧令牌兼容'}).click();
        await page.locator('[name=clear_strm_token]').check();
        settings=await savePlayback();assert.equal(settings.strm_token_configured,false);
        const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
        assert(geometry.scroll<=geometry.width,JSON.stringify(geometry));
        assert.deepEqual(errors,[]);
        await page.screenshot({path:`artifacts/desktop-sources-${width}.png`,fullPage:true});
        console.log('PASS editable sources, validation, empty state and persistence at '+width);
      } finally {
        releaseScan();
        await page.request.post(base+'/api/settings',{data:{roots:original}});
        await page.request.post(base+'/api/settings',{data:{strm_token:'',strm_token_origin:''}});
        await page.close();
      }
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
