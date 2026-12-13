// Count candidate tables, without assuming the candidates or units are correct.
const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
async function run(){
 const sources=process.argv.slice(2);
 assert.ok(sources.length,'Supply paths to one or more PDFs');
 const browser=await chromium.launch({headless:true});
 try{
  const pg=await browser.newPage(),errors=[];
  pg.on('pageerror',e=>errors.push(e.message));
  await pg.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort()});
  await pg.goto(pathToFileURL(path.join(__dirname,'..','PaperClaim_Upload.html')).href);
  for(const pdf of sources){
   await pg.setInputFiles('#pick',path.resolve(pdf));
   await pg.waitForSelector('#paperView canvas',{timeout:25000});
   const result=await pg.evaluate(async()=>{
     const start=performance.now();
     await chooseTable();
     return {sha256:local.scope,pages:local.pdf.numPages,scanned:local.tables.size,
       ms:Math.round(performance.now()-start),tables:[...local.tables.values()].flat().map(t=>({
       page:t.page,table:t.table,percentHint:t.percent,columns:t.columns.map(c=>c.metric),rows:Object.keys(t.columns[0].values).length}))}
   });
   console.log(JSON.stringify({file:path.basename(pdf),...result}));
   if(await pg.locator('#lab').isVisible())await pg.click('#labClose');
   await pg.click('#remove');
  }
  assert.deepEqual(errors,[])
 }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
