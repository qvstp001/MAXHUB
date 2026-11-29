// tests/desktop_fixture.py; settings and files are isolated fictional fixtures.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {mkdirSync,writeFileSync,readFileSync}=require('node:fs');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
  const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
  const extra=path.resolve('.test-data/settings-sources/测试 & 追加');
  mkdirSync(extra,{recursive:true});mkdirSync('artifacts',{recursive:true});
  const source='https://example.test/api/strm/play/1/settings-file/t/old-token/f/demo.mp4?x=a%2Fb';

  try{
    for(const width of [1440,1100]){
      const page=await browser.newPage({viewport:{width,height:width===1440?1000:800},reducedMotion:'reduce'});
      const errors=[],patches=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',r=>{if(new URL(r.url()).pathname==='/api/settings'&&r.method()==='POST')patches.push(r.postDataJSON());});
      const get=async()=> (await page.request.get(base+'/api/settings')).json();
      const put=async values=>{const r=await page.request.post(base+'/api/settings',{data:values});assert.equal(r.status(),200,r.status()===200?'':await r.text());return r.json();};
      const original=await get(),token='lpk_strm_synthetic_browser_token_12345';
      original.roots=original.roots.filter(root=>root!==extra);
      const strm=path.join(original.roots[0],'厂商甲','DESK-000-CD1.strm'),originalStrm=readFileSync(strm,'utf8');
      let releaseScan;
      const scanGate=new Promise(resolve=>{releaseScan=resolve;});let firstScan=true;
      await page.route('**/api/scan',async route=>{if(firstScan&&route.request().method()==='GET'){firstScan=false;await scanGate;}await route.continue();});
      try{
        writeFileSync(strm,source);
        await put({playback_mode:'direct',strm_token_origin:'https://example.test',strm_token:token,rewrite_from:'',rewrite_to:'',scan_interval:0,roots:original.roots});
        const firstStats=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stats');
        await page.goto(base+'/#settings');await firstStats;
        const input=page.getByLabel('媒体目录',{exact:true});await input.waitFor();
        await input.fill('draft-before-scan-status');
        const pollStats=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stats');releaseScan();await (await pollStats).finished();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(await input.inputValue(),'draft-before-scan-status');
        assert.equal(await page.locator('#sources-form textarea').count(),0);
        assert.equal(await page.locator('#settings-form input').count(),1);
        assert.equal(await page.locator('[name=strm_token],#api-key,[name=playback_mode],[name=proxy_url],[name=public_url]').count(),0);
        const add=async value=>{
          await input.fill(value);
          const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST'),input.press('Enter')]);
          await page.waitForFunction(()=>!document.querySelector('#source-path').disabled);return response;
        };
        assert.equal((await add('relative-folder')).status(),400);
        assert.match(await page.locator('#sources-feedback').innerText(),/绝对路径/);
        assert.equal(await input.inputValue(),'relative-folder');
        assert.deepEqual((await get()).roots,original.roots);
        assert.equal((await add(path.join(extra,'does-not-exist'))).status(),400);
        assert.equal((await add(extra)).status(),200);
        assert.deepEqual((await get()).roots,[...original.roots,extra]);
        assert.equal(await input.inputValue(),'');
        const count=patches.length;await input.fill(extra);await input.press('Enter');
        await page.getByText('该目录已添加',{exact:true}).waitFor();assert.equal(patches.length,count);
        await page.reload();await input.waitFor();
        assert.equal(await page.locator('.source-item').count(),original.roots.length+1);
        // Explicit scan imports the new source; adding itself never scans.
        await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/scan'&&r.request().method()==='POST'),page.getByRole('button',{name:'增量扫描',exact:true}).click()]);
        await page.waitForFunction(async()=>!(await (await fetch('/api/scan')).json()).running);
        let movies=await (await page.request.get(base+'/api/movies?search=DESK-000')).json();
        assert.equal(movies.total,1);
        const port=page.getByLabel('LitePan 端口',{exact:true});
        const savePort=async value=>{
          await port.fill(value);
          const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST'),page.getByRole('button',{name:'保存端口',exact:true}).click()]);
          assert.equal(response.status(),200);await page.getByText('播放端口已保存',{exact:true}).waitFor();return response.json();
        };
        let settings=await savePort('8443');
        assert.deepEqual(patches.at(-1),{rewrite_from:'https://example.test',rewrite_to:'https://example.test:8443/',strm_token_origin:'https://example.test:8443'});
        assert.equal(settings.strm_token_configured,true);assert.equal(settings.public_url,original.public_url);
        assert.equal(settings.proxy_url,original.proxy_url);assert.equal(settings.playback_mode,'direct');assert.equal(settings.api_key,original.api_key);
        assert(!JSON.stringify(settings).includes(token));
        const movie=await (await page.request.get(base+'/api/movies/'+movies.items[0].id)).json();
        const resource=movie.resources.find(r=>r.name==='DESK-000-CD1.strm');
        const played=await page.request.post(base+'/api/movies/'+movies.items[0].id+'/play',{data:{resource_id:resource.id}});
        assert.equal(played.status(),200);const links=await played.json(),url=new URL(links.url);
        const redirect=await page.request.get(base+url.pathname+url.search,{maxRedirects:0});
        assert.equal(redirect.status(),302);
        assert.equal(redirect.headers().location,source.replace('https://example.test','https://example.test:8443').replace('old-token',token));
        assert.equal(readFileSync(strm,'utf8'),source);
        await page.reload();await input.waitFor();assert.equal(await port.inputValue(),'8443');
        settings=await savePort('9443');assert.equal(settings.rewrite_from,'https://example.test');assert.equal(settings.strm_token_origin,'https://example.test:9443');
        await page.evaluate(()=>scrollTo(0,0));
        await page.screenshot({path:`artifacts/desktop-sources-${width}.png`,fullPage:true});
        await port.fill('65536');await page.getByRole('button',{name:'保存端口',exact:true}).click();
        assert.equal((await get()).rewrite_to,'https://example.test:9443');
        // A proxy configuration edits its own port, preserving IPv6, path and direct-mode settings.
        await put({playback_mode:'proxy',proxy_url:'https://[2001:db8::4]:19443/media%20route'});
        await page.reload();await input.waitFor();assert.equal(await port.inputValue(),'19443');
        settings=await savePort('20443');assert.deepEqual(patches.at(-1),{proxy_url:'https://[2001:db8::4]:20443/media%20route'});
        assert.equal(settings.playback_mode,'proxy');assert.equal(settings.strm_token_origin,'https://example.test:9443');
        assert.equal(settings.strm_token_configured,true);assert.equal(settings.rewrite_to,'https://example.test:9443');
        await put({playback_mode:'direct',strm_token:'',strm_token_origin:'',rewrite_from:'',rewrite_to:''});
        await page.reload();await input.waitFor();assert.equal(await port.isDisabled(),true);
        assert.equal(await page.getByRole('button',{name:'保存端口',exact:true}).isDisabled(),true);
        // Remove entries independently, including the final source; a failed save leaves the list intact.
        while(await page.locator('[data-source-remove]').count()){
          const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST'),page.locator('[data-source-remove]').last().click()]);
          assert.equal(response.status(),200);await page.waitForFunction(()=>!document.querySelector('#source-path').disabled);
        }
        await page.locator('#sources-empty').waitFor();assert.deepEqual((await get()).roots,[]);
        assert.equal(readFileSync(strm,'utf8'),source);
        for(const root of original.roots)assert.equal((await add(root)).status(),200);
        await page.reload();await input.waitFor();assert.deepEqual((await get()).roots,original.roots);
        await page.locator('#media-sources').scrollIntoViewIfNeeded();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.deepEqual(errors,[]);
        console.log(`PASS settings ${width}: add/remove/duplicate/invalid sources, draft/persistence, isolated port edits, token/URL preservation, signed 302 and unchanged STRM`);
      }catch(error){await page.screenshot({path:`artifacts/settings-failure-${width}.png`,fullPage:true});throw error;}finally{
        await page.waitForFunction(async()=>!(await (await fetch('/api/scan')).json()).running);
        releaseScan();writeFileSync(strm,originalStrm);
        const {version,api_key,strm_token_configured,...restore}=original;
        await put({...restore,strm_token:''});await page.close();
      }
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
