// Real two-table layout fixture. No PDF, model or server needed.
const assert=require('node:assert/strict');
const lab=require('../engine.js'),reader=require('../tables.js');
const fixture=require('./page8.json'),sample=require('../sample.json');
const clone=x=>JSON.parse(JSON.stringify(x));
const [t2,t3]=reader.extract(fixture);
assert.equal(t2.table,2);assert.equal(t2.columns.length,9);assert.equal(t2.percent,true);
assert.equal(t3.table,3);assert.equal(t3.columns.length,8);
const col=(t,n='Overall')=>t.columns.find(c=>c.metric===n);
assert.deepEqual(col(t2).values,sample.values);
assert.equal(col(t2,'Aca.').values.RAGAnything,'61.4');
assert.equal(col(t2,'Aca.').values.LightRAG,'53.8');
assert.ok([...Object.values(col(t2).boxes),col(t2).header].every(r=>r.every(x=>x>=0&&x<=1)));
const state=(t,metric='Overall')=>lab.create({page:t.page,table:t.table,...col(t,metric),scope:'test-doc',dataset:t.table===2?'DocBench':'MMLongBench'});
const s=state(t2), s3=state(t3);
const question='Table 2 中 RAGAnything 的 DocBench Overall 准确率比 LightRAG 至少高 6 个百分点。';
const alias=question.replace('RAGAnything','RAG-Anything');
assert.equal(lab.verify(s,question).status,'不支持');
assert.equal(lab.verify(state(t2,'Aca.'),question).status,'证据不足');
assert.equal(lab.verify(s3,question).status,'证据不足');
assert.equal(lab.verify(s3,'RAGAnything 比 LightRAG 至少高 5 个百分点').diff,'3.9');
assert.equal(lab.verify(s,'以 LightRAG 为基准，RAGAnything 至少高 5 个百分点。').status,'支持');
assert.equal(lab.verify(s,'RAGAnything 比 LightRAG 高 4 个百分点').status,'不支持');
assert.equal(lab.verify(s,'RAGAnything 比 LightRAG 恰好高 5 个百分点').status,'支持');
const ambig=clone(fixture);ambig.items.find(x=>x[0]==='Aca.')[0]='Overall';
assert.equal(col(reader.extract(ambig)[0]),undefined);
assert.deepEqual(reader.extract(null),[]);
assert.equal(reader.geometry({items:[]},{rotation:90},1),null);
function synthetic(lines){
  const items=lines.flatMap((line,i)=>line.map((text,j)=>[text,20+50*j,30+12*i,20,10]));
  return reader.extract({page:1,w:210,h:200,items})
}
const simple=[['Table 2: Evaluation'],['Method','A','B'],['M','10','20'],['N','30','40']];
assert.equal(synthetic(simple)[0].percent,false);
assert.deepEqual(synthetic([['K','30','31'],...simple,['Table 3: Next']]),[]);
assert.deepEqual(synthetic([...simple.slice(0,2),['M','0.1','0.2'],['N','0.3','0.4']]),[]);
assert.deepEqual(synthetic([...simple.slice(0,2),['Epoch','1','2'],...simple.slice(2)]),[]);
console.log('PASS PDF geometry, repeated header, wrong column, table isolation, point thresholds and baseline order');
const run=lab.experiment(s,alias,'RAGAnything');lab.adopt(s,run);
s.journal.push({action:'pending',claim:alias,note:'check',kind:'行名'});
const file=clone({format:'PaperClaim-local-review-v2',...s});
const restored=lab.restore(state(t2),file);
assert.equal(lab.verify(restored,alias).status,'不支持');
assert.equal(restored.journal.at(-1).note,'check');
lab.undo(restored);assert.equal(lab.verify(restored,alias).status,'证据不足');
assert.throws(()=>lab.restore(s3,file));
for(const mutate of [
  f=>f.format='v1', f=>f.table.scope='other',f=>f.table.page++,
  f=>f.table.table++, f=>f.table.metric='Other', f=>f.table.manual=true,
  f=>f.table.values.RAGAnything='65.4', f=>f.stack[0].patch.kind='prefix',
  f=>f.stack[0].patch.name='LightRAG',f=>f.stack[0].patch.alias='RAG-Anything-v2',
  f=>f.history=[],f=>f.history[0].input='RAG-Anything-v2 比 LightRAG 更高'
]){
  const bad=clone(file);mutate(bad);assert.throws(()=>lab.restore(state(t2),bad));
}
const fake=clone(file);fake.history[0].trials=[];fake.plan=['prefix'];fake.next=9999;
const clean=lab.restore(state(t2),fake);
assert.equal(clean.history[0].trials.length,3);assert.equal(clean.plan[0],'format');assert.equal(clean.next,2);
console.log('PASS import replay, pending feedback, undo and rejection of 13 incompatible or tampered records');
