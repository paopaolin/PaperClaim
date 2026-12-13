const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
async function test(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1380,height:950}});
  const sentence='The orchard study monitored thirty trees during spring.';
  await page.setContent('<p>'+sentence+'</p><p>Workers recorded leaf counts on Mondays.</p>');
  const buffer=await page.pdf();
  const url=process.argv[3]||pathToFileURL(path.resolve(__dirname,'../docs/offline.html')).href;
  const unexpected=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const allowed=[url,new URL('pdf.min.mjs',url).href,new URL('pdf.worker.min.mjs',url).href];
  if(url==='http://127.0.0.1:8765/')allowed.push(url+'local/status');
  const chunks=require('node:fs').readdirSync(path.resolve(__dirname,'../docs/reader'));
  for(const chunk of chunks)for(const suffix of ['','?retry=1','?retry=2'])allowed.push(new URL('reader/'+chunk+suffix,url).href);
  await page.route(/^https?:/,r=>{
    if(allowed.includes(r.request().url())&&r.request().method()==='GET')return r.continue();
    unexpected.push(r.request().url());return r.abort()
  });
  await page.goto(url,{timeout:90000});page.setDefaultTimeout(process.argv[3]?150000:18000);
  const open=async file=>{await page.setInputFiles('#pick',file);await page.waitForSelector('#paperView canvas')};
  const run=async text=>{await page.fill('#draft',text);await page.click('#send')};
  await open({name:'orchard.pdf',mimeType:'application/pdf',buffer});
  await run(sentence);await page.waitForSelector('#result details');
  assert.match(await page.innerText('#result'),/原文逐句匹配/);
  await run(sentence.replace('thirty','forty'));await page.waitForSelector('#result details');
  assert.match(await page.innerText('#result'),/^证据不足/);
  await run('The orchard study monitored thirty trees.');await page.waitForSelector('#result details');
  assert.match(await page.innerText('#result'),/^证据不足/);
  await page.click('#remove');
  await open(process.argv[2]);
  await run('Table 2 中 RAGAnything 的 DocBench Overall 准确率比 LightRAG 至少高 6 个百分点。');
  await page.waitForSelector('#columnChoice');
  assert.equal(await page.innerText('#columnChoice option:checked'),'Overall');
  await page.check('#confirmColumn');await page.click('#useColumn');
  assert.match(await page.innerText('#result'),/^不支持[\s\S]*63\.4 − 58\.4 = 5\.0/);
  await page.click('#route');await run('The orchard study monitored thirty trees during spring.');
  await page.waitForSelector('#result .pcAnswer');
  assert.match(await page.innerText('#result'),/^证据不足/);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  console.log('PASS original synthetic PDF, altered number, partial match, document isolation, RAG-Anything Table 2, no data sent');
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
