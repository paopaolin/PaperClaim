// Simulated transport, using the production request and upload functions.
const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm'),path=require('node:path');
const bridge='http://127.0.0.1:8765/local',team='https://team.invalid/v1';
const pdf={numPages:2,getPage:async i=>({getTextContent:async()=>({items:[{str:'test'},{str:String(i)}]})})};
const ctx=vm.createContext({FormData,Blob,local:{pdf},docId:'paper2'});
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','api.js'),'utf8'),ctx);
const response=(obj,status=200)=>({ok:status>=200&&status<300,json:async()=>obj,status});
const mock=(...args)=>{ctx.fetch=async()=>response(...args)};
async function run(){
 const f=new Blob(['pdf']);f.name='new.pdf';
 for(const base of [bridge,team]){
  ctx.fetch=async(url,o)=>{
   assert.equal(url,base+'/documents');assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');
   if(base===team)assert.equal(o.body.get('file').name,'new.pdf');
   else assert.deepEqual(JSON.parse(o.body),{pages:['test 1','test 2']});
   return response({document_id:'paper2',status:'ready'},201)
  };
  assert.equal(await ctx.uploadDocument(base,f),'paper2');
  ctx.fetch=async(url,o)=>{
   assert.equal(url,base+'/ask');assert.deepEqual(JSON.parse(o.body),{question:'hello',document_id:'paper2'});
   return response({document_id:'paper2',answer:'OK',evidence:{page:2}})
  };
  assert.equal((await ctx.request(base,'ask','hello')).answer,'OK');
  mock({document_id:'old',answer:'OK'});await assert.rejects(ctx.request(base,'ask','ask'),/ID/);
  for(const page of [0,3,'1',true,1.5]){
   mock({document_id:'paper2',answer:'ok',evidence:{page}});
   await assert.rejects(ctx.request(base,'ask','test'),/页/);
  }
  mock({},202);await assert.rejects(ctx.uploadDocument(base,f),/就绪/);
  mock({status:'pending'});await assert.rejects(ctx.uploadDocument(base,f),/就绪/);
  mock({});await assert.rejects(ctx.uploadDocument(base,f),/document_id/);
  mock({document_id:'paper2',verdict:{status:'支持',reason:'ok'}});
  assert.equal((await ctx.request(base,'verify','hello')).status,'证据不足');
  mock({document_id:'paper2',verdict:{status:'支持',reason:'ok',evidence:{page:1}}});
  const v=await ctx.request(base,'verify','hello');
  assert.equal(v.status,'支持');assert.equal(v.review,true);
  assert.equal((await ctx.request(base,'verify','至少高 6 个百分点')).requires_table,true);
  mock({document_id:'paper2',status:'yes',reason:'ok'});await assert.rejects(ctx.request(base,'verify','s'),/格式/);
  mock({error:'bad provider'},503);await assert.rejects(ctx.request(base,'verify','s'),/bad provider|503/);
 }
 mock({answer:'OK'});await assert.rejects(ctx.request(bridge,'ask','abc'),/ID/);
 assert.equal((await ctx.request(team,'ask','abc')).answer,'OK');
 const c=new AbortController();c.abort();await assert.rejects(ctx.uploadDocument(bridge,f,c.signal),/abort/i);
 console.log('PASS simulated local text and team multipart, IDs, pages, verdicts, HTTP errors and cancellation');
}
run().catch(err=>{console.error(err);process.exitCode=1});
