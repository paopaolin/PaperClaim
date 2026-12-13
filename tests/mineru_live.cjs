const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict');
const url='http://127.0.0.1:8765/';
async function run(){
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1380,height:970}});
  const external=[],errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(/^https?:/,r=>{
   if(r.request().url().startsWith(url))return r.continue();
   external.push(r.request().url());return r.abort();
  });
  await page.goto(url);
  await page.setInputFiles('#pick',process.argv[2]);
  await page.waitForSelector('#paperView canvas');
  await page.locator('#num').fill('23');
  await page.locator('#num').press('Tab');
  await page.locator('#runMineru').click();
  const pending=page.waitForResponse(url+'local/mineru',{timeout:325000});
  const start=Date.now();
  await page.locator('#parseCurrent').click();
  const response=await pending;
  assert.equal(response.status(),200,await page.innerText('#scanStatus'));
  console.log('PASS external MinerU process, '+(Date.now()-start)+' ms');
  await page.waitForFunction(()=>document.querySelector('#lab').open||document.querySelector('#scanStatus').textContent.includes('没有找到'));
  assert.ok(await page.locator('#tableChoice').isVisible(),await page.innerText('#scanStatus'));
  const choices=await page.locator('#tableChoice option').allTextContents();
  const i=choices.findIndex(x=>x.startsWith('第 23 页 · Table 16　'));
  assert.ok(i>=0,JSON.stringify(choices));
  await page.selectOption('#tableChoice',String(i));
  await page.selectOption('#columnChoice',{label:'MNLI(m)-392K'});
  await page.waitForSelector('#sourceRegion canvas');
  await page.selectOption('#columnUnit','percent');
  await page.check('#confirmColumn');await page.locator('#useColumn').click();
  await page.locator('#draft').fill('Table 16 中 GPT-3 (LoRA) 的 MNLI(m)-392K 比 GPT-3 (Fine-Tune) 至少高 2 个百分点。');
  await page.locator('#send').click();
  const result=await page.innerText('#result');
  assert.match(result,/^支持/);
  assert.match(result,/91\.7 − 89\.5 = 2\.2/);
  await page.waitForSelector('#paperView .pcMarker');
  assert.equal(await page.locator('#paperView .pcMarker').count(),3);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS fresh LoRA p23 Table 16, printed cells match, +2.2 pp, 3 marks; no external page requests');
 }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
