// Run from local_e2e.py. Deliberately restricted to the private loopback adapter.
const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict');
const url='http://127.0.0.1:8765/';
async function test(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1380,height:970}});
  page.setDefaultTimeout(18000);
  const errors=[],other=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,r=>{
    if(r.request().url().startsWith(url))return r.continue();
    other.push(r.request().url());return r.abort()
  });
  page.on('dialog',d=>d.type()==='confirm'&&d.message().includes('本机 GGUF')?d.accept():d.dismiss());
  const click=id=>page.locator('#'+id).click();
  const wait=task=>page.waitForResponse(url+'local/'+task,{timeout:115000});
  const get=async(task,btn)=>{
    const next=wait(task),begin=Date.now();await click(btn);
    const r=await next,body=await r.json();
    assert.equal(r.status(),200,body.error||task);
    console.log('HTTP',task,r.status(),Date.now()-begin,'ms');
    return body
  };
  const online=wait('status');await page.goto(url);
  assert.equal((await (await online).json()).mode,'gguf');
  await page.waitForFunction(()=>document.querySelector('#mode').textContent.includes('本机模型'));
  await page.setInputFiles('#pick',process.argv[2]);await page.waitForSelector('#paperView canvas');
  const doc=await get('documents','upload');
  assert.equal(doc.status,'ready');
  await page.waitForFunction(()=>document.querySelector('#uploadState').textContent.includes('已就绪'));
  const text='Table 2 中 RAGAnything 的 DocBench Overall 准确率比 LightRAG 至少高 6 个百分点。';
  await page.fill('#draft',text);
  const out=await get('verify','send');
  assert.equal(out.document_id,doc.document_id);
  const v=out.verdict;
  console.log('Full PDF model route',JSON.stringify({status:v.status,page:v.evidence?.page??null,reason:v.reason,suggestion:v.suggestion}));
  assert.equal(v.status,'证据不足');await page.waitForSelector('#result .box');
  assert.equal(await page.locator('#pcCopy').count(),0);
  await click(v.requires_table?'modelTable':'scan');await page.waitForSelector('#tableChoice',{timeout:30000});
  const options=await page.locator('#tableChoice option').allTextContents();
  await page.selectOption('#tableChoice',String(options.findIndex(x=>x.includes('第 8 页 · Table 2'))));
  assert.equal(await page.locator('#columnChoice option:checked').textContent(),'Overall');
  await page.check('#confirmColumn');await click('useColumn');
  const result=await page.innerText('#result');
  assert.match(result,/^不支持/);assert.match(result,/63\.4 − 58\.4 = 5\.0/);
  await page.fill('#draft',text.replace('RAGAnything','RAG-Anything'));
  await click('send');await click('pcFix');
  const link=await get('link','suggestRow');
  assert.equal(link.document_id,doc.document_id);assert.ok([0,4].includes(link.id));
  console.log('Full PDF model row id',link.id);
  assert.equal(await page.innerText('#labVer'),'v0');
  await click('pcRun');await click('pcApply');
  assert.equal(await page.innerText('#labVer'),'v1');
  assert.match(await page.innerText('#result'),/^不支持/);
  const forget=await get('forget','remove');assert.equal(forget.status,'removed');
  assert.deepEqual(errors,[]);assert.deepEqual(other,[]);
  console.log('PASS GGUF loopback, PDF upload, verify, local recompute, row hint, explicit apply, forget, no external page requests')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
