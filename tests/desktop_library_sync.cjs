// Deleted fictional STRM files are removed from the library; media outside .test-data is never touched.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync,unlinkSync,mkdirSync}=require('node:fs');
const path=require('node:path');
(async()=>{
 const base=process.env.MAXHUB_TEST_URL||'http://127.0.0.1:18099';
 const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL||undefined});
 mkdirSync('artifacts',{recursive:true});
 try{
  for(const width of [1440,1100]){
   const page=await browser.newPage({viewport:{width,height:width===1440?1000:800},reducedMotion:'reduce'}),errors=[];
   page.on('pageerror',error=>errors.push(error.name));
   const get=async endpoint=>(await page.request.get(base+endpoint)).json();
   const waitScan=async previous=>{
    for(let attempt=0;attempt<300;attempt++){
     const status=await get('/api/scan');
     if(!status.running&&(previous===undefined||status.finished!==previous))return status;
     await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw new Error('Fixture scan did not finish');
   };
   const scan=async()=>{
    const before=await waitScan();
    const response=await page.request.post(base+'/api/scan',{data:{}});assert.equal(response.status(),202);
    await waitScan(before.finished);
   };
   await page.goto(base+'/#library');await page.locator('.movie-card').first().waitFor();
   assert.equal(await page.locator('#sort').inputValue(),'title');
   assert.match(await page.locator('.movie-card').first().innerText(),/DESK-000/);
   await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/movies'&&new URL(r.url()).searchParams.get('sort')==='added'),page.locator('#sort').selectOption('added')]);
   await page.reload();await page.locator('.movie-card').first().waitFor();assert.equal(await page.locator('#sort').inputValue(),'added');
   await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/movies'&&new URL(r.url()).searchParams.get('sort')==='title'),page.locator('#sort').selectOption('title')]);
   const match=await get('/api/movies?search=DESK-001');assert.equal(match.total,1);
   const movie=await get('/api/movies/'+match.items[0].id),settings=await get('/api/settings'),resource=movie.resources[0];
   const file=path.resolve(settings.roots[0],resource.folder,resource.name),relative=path.relative(path.resolve('.test-data'),file);
   assert(!path.isAbsolute(relative)&&relative.split(path.sep)[0]!=='..'&&file.endsWith('DESK-001.strm'));
   const content=readFileSync(file);assert(content.toString().includes('example.test'));
   try{
    assert.equal((await page.request.post(base+'/api/movies/'+movie.id+'/state',{data:{favorite:true}})).status(),200);
    unlinkSync(file);
    await page.goto(base+'/#settings');await page.getByRole('button',{name:'增量扫描',exact:true}).waitFor();
    const previousScan=await waitScan();
    await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/scan'&&r.request().method()==='POST'),page.getByRole('button',{name:'增量扫描',exact:true}).click()]);
    await waitScan(previousScan.finished);
    await page.waitForFunction(()=>document.querySelector('#scan-status')?.textContent.includes('清理 1 部影片 / 1 个资源'));
    assert.equal((await get('/api/movies?search=DESK-001')).total,0);
    assert.equal((await page.request.get(base+'/api/movies/'+movie.id)).status(),404);
    assert.equal((await get('/api/movies?status=missing')).total,0);
    await page.goto(base+'/#library');
    await page.waitForFunction(()=>document.querySelector('#results .results-label>span')?.textContent.startsWith('79 部影片'));
    assert.equal(await page.locator('#sort').inputValue(),'title');assert.equal(await page.locator('.missing-badge').count(),0);
    assert(!await page.getByRole('button',{name:'查看 DESK-001',exact:true}).count());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:`artifacts/library-sync-${width}.png`,fullPage:true});
    assert.deepEqual(errors,[]);
   }finally{
    writeFileSync(file,content);await scan();
    const restored=await get('/api/movies/'+movie.id);assert.equal(restored.favorite,true);
    await page.request.post(base+'/api/movies/'+movie.id+'/state',{data:{favorite:movie.favorite}});
    await page.close();
   }
   console.log(`PASS library sync ${width}: default code order, explicit sort persistence, deleted item removed without unavailable card, cleanup count and stable reimport`);
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
