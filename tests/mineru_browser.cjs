const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const html=pathToFileURL(path.join(__dirname,'..','PaperClaim_Upload.html')).href;

async function run(){
 const files=process.argv.slice(2);
 assert.equal(files.length,6,'Pass PDF/JSON pairs for LoRA, Attention and QLoRA, in that order');
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1380,height:970}});
  page.setDefaultTimeout(15000);
  const errors=[],requests=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(/^https?:/,r=>{requests.push(r.request().url());return r.abort()});
  await page.goto(html);
  const click=id=>page.locator('#'+id).click();
  async function open(pdf) {
   await page.setInputFiles('#pick',pdf);
   await page.waitForSelector('#paperView canvas');
  }
  async function importJson(json, start=1) {
   await click('importMineru');
   await page.fill('#mineruStart',String(start));
   const chooser=page.waitForEvent('filechooser');
   await click('chooseMineruFile');
   await (await chooser).setFiles(json);
  }
  const getCandidates=()=>page.locator('#tableChoice option').allTextContents();
  async function selectTable(number,pdfPage) {
   await page.waitForSelector('#tableChoice');
   const labels=await getCandidates(),i=labels.findIndex(s=>s.startsWith('第 '+pdfPage+' 页 · Table '+number+'　'));
   assert.ok(i>=0,JSON.stringify(labels));
   await page.selectOption('#tableChoice',String(i));
   await page.waitForSelector('#sourceRegion canvas');
   return labels.length
  }
  async function bind(metric,unit) {
   await page.selectOption('#columnChoice',{label:metric});
   await page.waitForSelector('#sourceRegion canvas');
   await page.selectOption('#columnUnit',unit);
   await page.check('#confirmColumn');
   await click('useColumn');
  }
  async function verify(claim,verdict,calculation) {
   await page.fill('#draft',claim);
   await click('send');
   const result=await page.innerText('#result');
   assert.ok(result.startsWith(verdict),result);
   if(calculation)assert.ok(result.includes(calculation),result);
  }
  await open(files[0]);
  await click('scan');
  await page.waitForFunction(()=>document.querySelector('#scanStatus').textContent.includes('未找到'));
  await importJson(files[1]);
  const lora=await selectTable(16,23);
  await page.selectOption('#columnChoice',{label:'MNLI(m)-392K'});
  await page.waitForSelector('#sourceRegion canvas');
  await page.selectOption('#columnUnit','percent');
  assert.ok(await page.locator('#useColumn').isDisabled());
  await page.check('#confirmColumn');
  await page.selectOption('#columnChoice',{label:'MNLI(m)-10k'});
  assert.ok(await page.locator('#useColumn').isDisabled());
  await bind('MNLI(m)-392K','percent');
  await verify('Table 16 中 GPT-3 (LoRA) 的 MNLI(m)-392K 比 GPT-3 (Fine-Tune) 至少高 2 个百分点。','支持','91.7 − 89.5 = 2.2');
  await page.waitForSelector('#paperView .pcMarker');
  const markers=await page.locator('#paperView .pcMarker').count();
  if(process.env.PC_MINERU_CAPTURE)await page.screenshot({path:path.join(process.env.PC_MINERU_CAPTURE,'mineru-card.png'),fullPage:true});
  console.log('PASS LoRA fallback, candidates='+lora+', Table 16 p23, pp +2.2, PDF markers='+markers);
  await verify('Table 15 中 GPT-3 (LoRA) 比 GPT-3 (Fine-Tune) 更高。','证据不足');
  await verify('GPT-3 (LoRA) 比 GPT-3 (Fine-Tune) 至少高 2 分。','证据不足');
  await click('remove');
  await open(files[2]);
  const forged=Buffer.from(JSON.stringify({format:'PaperClaim-MinerU-v1',sha256:'edited',content_list:[]}));
  await importJson({name:'mismatch.json',mimeType:'application/json',buffer:forged});
  await page.waitForFunction(()=>document.querySelector('#scanStatus').textContent.includes('摘要'));
  await importJson(files[1]);
  // A different PDF must never reveal LoRA Table 16 as valid evidence.
  await page.waitForFunction(()=>document.querySelector('#scanStatus').textContent.includes('MinerU 返回')||
    document.querySelector('#scanStatus').textContent.includes('没有找到'));
  assert.equal((await getCandidates()).some(s=>s.includes('Table 16')),false);
  if(await page.locator('#lab').isVisible())await click('labClose');
  await importJson(files[3]);
  const att=await selectTable(2,8);
  await page.selectOption('#columnChoice',{label:'BLEU / EN-DE'});
  await page.waitForSelector('#sourceRegion canvas');
  if(process.env.PC_MINERU_CAPTURE)await page.screenshot({path:path.join(process.env.PC_MINERU_CAPTURE,'mineru-table.png'),fullPage:true});
  await bind('BLEU / EN-DE','score');
  await verify('Table 2 中 Transformer (big) 的 BLEU / EN-DE 比 Transformer (base model) 至少高 1 分。','支持','28.4 − 27.3 = 1.1 分');
  await verify('Transformer (big) 比 Transformer (base model) 至少高 1 个百分点。','证据不足');
  console.log('PASS Attention candidates='+att+', merged BLEU header, +1.1 score, wrong unit and wrong PDF rejected');
  await click('remove');
  await open(files[4]);
  await importJson(files[5]);
  const qlora=await selectTable(5,8);
  await bind('65B','percent');
  await verify('Table 5 中 LLaMA no tuning 的 65B 比 Self-Instruct 至少高 6.5 个百分点。','支持','63.4 − 56.7 = 6.7');
  console.log('PASS QLoRA candidates='+qlora+', Table 5 from dual-column layout, +6.7 pp');

  await click('remove');
  await open(files[0]);
  const content=JSON.parse(fs.readFileSync(files[1],'utf8'));
  assert.ok(Array.isArray(content[0]),'LoRA test requires page-grouped V2 JSON');
  const partial=Buffer.from(JSON.stringify([content[22]]));
  await importJson({name:'one-page.json',mimeType:'application/json',buffer:partial},23);
  await selectTable(16,23);
  await click('labClose');
  await page.reload();
  await page.setViewportSize({width:390,height:844});
  await open(files[2]);
  await importJson(files[3]);
  await selectTable(2,8);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('PASS sliced parse original page offset, 390px, no external requests or page errors');
 }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
