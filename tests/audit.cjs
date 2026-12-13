// node tests/audit.cjs PDF_DIRECTORY MINERU_OUTPUT_DIRECTORY
const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const {pathToFileURL}=require('node:url'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
async function run(){
 const [dir,parsed]=process.argv.slice(2);
 const browser=await chromium.launch({headless:true}),rows=[];
 try{
  const pg=await browser.newPage(),errors=[];
  pg.on('pageerror',e=>errors.push(e.message));
  await pg.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort()});
  await pg.goto(pathToFileURL(path.join(__dirname,'..','PaperClaim_Upload.html')).href);
  for(const file of fs.readdirSync(dir).filter(x=>x.endsWith('.pdf')).sort()){
   const name=file.slice(0,-4),pdf=path.resolve(dir,file);
   const data=JSON.parse(fs.readFileSync(path.join(parsed,name,'auto',name+'_content_list.json'))).filter(i=>i.type==='table');
   const sha256=crypto.createHash('sha256').update(fs.readFileSync(pdf)).digest('hex');
   await pg.setInputFiles('#pick',pdf);
   await pg.waitForSelector('#paperView canvas',{timeout:25000});
   const result=await pg.evaluate(async input=>{
     if(local.scope!==input.sha256)throw Error('PDF changed');
     const describe=t=>({page:t.page,table:t.table,columns:t.columns.map(c=>({
        metric:c.metric,values:c.values,rows:Object.keys(c.values).length,anchors:Object.keys(c.boxes).length,header:!!c.header}))});
     const start=performance.now();
     await chooseTable();
     const direct=[...local.tables.values()].flat().map(describe);
     if($('lab').open)$('lab').close();
     const mid=performance.now();
     let mineru=[],note='';
     try{mineru=(await receiveMineru(input,local,new AbortController().signal)).map(describe)}
     catch(e){if(!e.message.startsWith('该结果')&&!e.message.startsWith('没有找到'))throw e;note=e.message}
     return {pages:local.pdf.numPages,scanned:local.tables.size,directMs:Math.round(mid-start),direct,
      raw:input.content_list.length,alignMs:Math.round(performance.now()-mid),mineru,note}
   },{format:'PaperClaim-MinerU-v1',sha256,content_list:data});
   console.log(name,result.pages,result.direct.length,result.raw,result.mineru.length,result.mineru.filter(t=>t.columns.some(c=>c.header&&c.anchors>=2)).length);
   const sources=require('../experiments/pdf/sources.json');
   const claims=fs.readFileSync(path.resolve(__dirname,'../experiments/decision/data/claims.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
   const gold=claims.filter(x=>x.paper===sources[file][0]&&x.variant==='canonical'&&x.gold!=='证据不足');
   // Match by table, metric and exact row labels before inspecting either value.
   const key=s=>s.normalize('NFKC').toLowerCase().replace(/\s/g,'');
   const audit=(tables,g)=>{
    const t=tables.filter(t=>t.table===Number(g.table_id.split('_t')[1])&&(!g.page||g.page===t.page));
    if(t.length!==1)return 'table';
    const cols=t[0].columns.filter(c=>c.metric.split(' / ').some(m=>key(m)===key(g.column)||key(m.replace(/ [0-9.]+k$/i,''))===key(g.column)));
    if(cols.length!==1)return 'column';
    const lookup=name=>Object.entries(cols[0].values).filter(([k])=>key(k)===key(name));
    const a=lookup(g.row);
    if(g.baseline_row===null)return a.length!==1?'row':+a[0][1]===+g.target_value?'hit':'value';
    const b=lookup(g.baseline_row);
    if(a.length!==1||b.length!==1)return 'row';
    return +a[0][1]===+g.target_value&&+b[0][1]===+g.baseline_value?'hit':'value'
   };
   result.targets=gold.map(g=>({id:g.base_claim_id,direct:audit(result.direct,g.gold_evidence),mineru:audit(result.mineru,g.gold_evidence)}));
   for(const t of [...result.direct,...result.mineru])for(const c of t.columns)delete c.values;
   rows.push({file,sha256,...result});
   await pg.click('#remove');
  }
  assert.deepEqual(errors,[]);assert.ok(rows.length);
  fs.writeFileSync(path.resolve(__dirname,'../experiments/pdf/audit.json'),JSON.stringify(rows,null,2)+'\n');
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
