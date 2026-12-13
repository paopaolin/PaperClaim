const {chromium}=require(process.env.PC_PLAYWRIGHT||"playwright"),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const p=await browser.newPage();
 await p.setContent('<p>The orchard study monitored healthy apple trees during spring. Workers inspected the leaves on Mondays. The team did not collect any samples in winter.</p>');
 const buffer=await p.pdf();
 p.on('dialog',async d=>d.type()==='confirm'&&d.message().includes('本机 GGUF')?d.accept():d.dismiss());
 await p.goto('http://127.0.0.1:8765/');
 await p.waitForFunction(()=>document.querySelector('#mode').textContent.includes('本机模型'));
 await p.setInputFiles('#pick',{name:'orchard-new.pdf',mimeType:'application/pdf',buffer});
 await p.waitForSelector('#paperView canvas');await p.click('#upload');
 await p.waitForFunction(()=>document.querySelector('#uploadState').textContent.includes('已就绪'));
 for(const claim of ['果园研究在春天观察了健康的苹果树。','研究团队在冬季采集了样本。','果园位于法国。']){
  await p.fill('#draft',claim);const wait=p.waitForResponse('http://127.0.0.1:8765/local/verify',{timeout:110000});
  const start=Date.now();await p.click('#send');
  const v=(await (await wait).json()).verdict;
  console.log(JSON.stringify({claim,status:v.status,reason:v.reason,page:v.evidence?.page,elapsed_ms:Date.now()-start}))
 }
 await p.click('#remove')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
