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
        assert.equal(await page.locator('#settings-form input').count(),2);
        assert.equal((await get()).strm_token_configured,true); // Opening settings keeps legacy playback intact.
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
        const port=page.getByLabel('反代端口',{exact:true}),address=page.getByLabel('Emby302 地址',{exact:true});
        const saveButton=page.getByRole('button',{name:'保存播放连接',exact:true});
        const saveConnection=async (value,number)=>{
          await address.fill(value);await port.fill(number);
          const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/settings'&&r.request().method()==='POST'),saveButton.click()]);
          assert.equal(response.status(),200);return response.json();
        };
        assert.equal(await address.inputValue(),'');assert.equal(await port.isDisabled(),false);
        let settings=await saveConnection('http://proxy.example:5211','11510');
        await page.getByText('播放连接已保存',{exact:true}).waitFor();
        assert.deepEqual(patches.at(-1),{playback_mode:'proxy',proxy_url:'http://proxy.example:11510/',rewrite_from:'',rewrite_to:'',strm_token_origin:'',strm_token:''});
        assert.equal(settings.strm_token_configured,false);assert.equal(settings.public_url,original.public_url);
        assert.equal(settings.api_key,original.api_key);assert.equal(settings.playback_mode,'proxy');
        const movie=await (await page.request.get(base+'/api/movies/'+movies.items[0].id)).json();
        const resource=movie.resources.find(r=>r.name==='DESK-000-CD1.strm');
        const play=async()=>{
          const response=await page.request.post(base+'/api/movies/'+movie.id+'/play',{data:{resource_id:resource.id}});
          assert.equal(response.status(),200);return response.json();
        };
        let links=await play(),url=new URL(links.url);
        assert.equal(url.origin,'http://proxy.example:11510');
        assert.equal(links.potplayer,'potplayer://'+links.url);
        const redirect=await page.request.get(base+url.pathname+url.search,{maxRedirects:0});
        assert.equal(redirect.status(),302);assert.equal(redirect.headers().location,source);
        assert.equal(readFileSync(strm,'utf8'),source);
        await page.reload();await input.waitFor();assert.equal(await port.inputValue(),'11510');
        assert.equal(await address.inputValue(),'http://proxy.example:11510/');
        await page.evaluate(()=>scrollTo(0,0));
        await page.screenshot({path:`artifacts/desktop-sources-${width}.png`,fullPage:true});
        // HTTPS, IPv6 and encoded path prefixes survive edits; the separate port takes precedence.
        settings=await saveConnection('https://[2001:db8::4]:19443/media%20route/','20443');
        assert.equal(settings.proxy_url,'https://[2001:db8::4]:20443/media%20route');
        links=await play();assert(links.url.startsWith(settings.proxy_url+'/Videos/'));
        assert(links.mpv.includes('scheme=https;'));
        settings=await saveConnection('https://proxy.example/gateway','443');
        assert.equal(settings.proxy_url,'https://proxy.example/gateway');
        await page.reload();await input.waitFor();assert.equal(await port.inputValue(),'443');
        const beforeInvalid=patches.length;
        for(const value of ['javascript:bad','http://user:pass@proxy.example','http://proxy.example/?key=bad','http://proxy.example/#bad','http://bad host','']){
          await address.fill(value);await port.fill('11510');await saveButton.click();
          await page.locator('#playback-feedback.error').waitFor();
          assert.equal(patches.length,beforeInvalid);
        }
        await address.fill('http://proxy.example');await port.fill('65536');await saveButton.click();
        assert.equal(patches.length,beforeInvalid);
        await port.fill('');await saveButton.click();await page.locator('#playback-feedback.error').waitFor();
        assert.equal(patches.length,beforeInvalid);
        // A local forwarding proxy stands in for any Emby302 implementation; no real provider contacted.
        const http=require('node:http'),proxyRequests=[];
        const proxy=http.createServer((request,response)=>{
          proxyRequests.push(request.url);
          const upstream=http.request(new URL(request.url.replace(/^\/gateway/,''),base),{method:request.method},incoming=>{
            response.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(response);
          });
          upstream.on('error',error=>response.destroy(error));request.pipe(upstream);
        });
        await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
        try{
          settings=await saveConnection('http://127.0.0.1/gateway',String(proxy.address().port));
          links=await play();
          for(const method of ['get','head']){
            const forwarded=await page.request[method](links.url,{maxRedirects:0});
            assert.equal(forwarded.status(),302);assert.equal(forwarded.headers().location,source);
          }
          assert.equal(proxyRequests.length,2);assert(proxyRequests.every(value=>value.startsWith('/gateway/Videos/')));
        }finally{await new Promise(resolve=>proxy.close(resolve));}
        settings=await saveConnection('','');await page.getByText('已恢复 STRM 原地址',{exact:true}).waitFor();
        assert.equal(settings.playback_mode,'direct');assert.equal(settings.proxy_url,'');
        assert.equal(settings.rewrite_to,'');assert.equal(settings.strm_token_configured,false);
        await page.reload();await input.waitFor();assert.equal(await port.isDisabled(),false);
        assert.equal(await address.inputValue(),'');assert.equal(await port.inputValue(),'');
        links=await play();assert.equal(new URL(links.url).origin,new URL(original.public_url).origin);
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
        console.log(`PASS settings ${width}: add/remove/duplicate/invalid sources, draft/persistence, generic address/port, provider switch, validation, forwarding proxy GET/HEAD signed 302, direct restore and unchanged STRM`);
      }catch(error){await page.screenshot({path:`artifacts/settings-failure-${width}.png`,fullPage:true});throw error;}finally{
        await page.waitForFunction(async()=>!(await (await fetch('/api/scan')).json()).running);
        releaseScan();writeFileSync(strm,originalStrm);
        const {version,api_key,strm_token_configured,...restore}=original;
        await put({...restore,strm_token:''});await page.close();
      }
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
