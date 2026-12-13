/* PaperClaim Kit RSI v3. Deterministic single-column comparator and local, bounded patch search.
   No execution of submitted code or persistent storage. Never learn numbers or verdicts. */
const EvidenceLab = (()=>{
  'use strict';
  const YES='支持', NO='不支持', GAP='证据不足';
  const title={literal:'只认这次写法',prefix:'允许名称前缀相同',format:'统一大小写、空格和连字符'};
  const order=Object.keys(title);
  const plain=x=>x.normalize('NFKC').trim();
  const canon=x=>plain(x).toLowerCase().replace(/[\s‐‑–—-]+/gu,'');
  const token=x=>/^[\p{L}\d][\p{L}\d.()[\]_+\/ \-‐‑–—]{0,79}$/u.test(x)&&!/[比，。]/.test(x);
  const value=x=>/^(?:100(?:\.0{1,4})?|(?:0|[1-9]\d?)(?:\.\d{1,4})?)$/.test(String(x));
  const scaled=x=>{const [a,b='']=String(x).split('.');return BigInt(a)*10000n+BigInt(b.padEnd(4,'0'))};
  const fmt=x=>{const n=Number(x)/10000;return Number.isInteger(n)?n.toFixed(1):String(n)};
  function create(doc) {
    const names=Object.keys(doc.values);
    if(names.length<2||names.some(n=>!token(n)||!value(doc.values[n])||n!==plain(n))||
       new Set(names.map(canon)).size!==names.length||!Number.isInteger(doc.table)||doc.table<1||
       !Number.isInteger(doc.page)||doc.page<1||typeof doc.metric!=='string'||!doc.metric.trim())throw Error('请检查行名、表号、指标和百分数。两行名称必须可区分。');
    const table=Object.freeze({...doc,unit:doc.unit||'percent',values:Object.freeze({...doc.values})});
    return {table,stack:[],journal:[],history:[],plan:[...order],next:1};
  }
  function parse(t,input){
    let text=plain(input).replace(/[。.]\s*$/,'').trim();
    const mark=text.match(/^(?:Table\s*|表\s*)(\d+)\s*(?:中|里|,)?\s*/i);
    if(mark&&Number(mark[1])!==t.table)return null;
    if(mark)text=text.slice(mark[0].length);
    const reverse=text.match(/^(?:以|把)\s*(.+?)\s*(?:当作|作为|为|当)\s*(?:参照|基线|基准|对照)\s*,\s*(.+?)\s*(至少[高低].+|相对至少(?:增长|下降).+|更?[高低])$/);
    if(reverse)text=reverse[2]+' 比 '+reverse[1]+' '+reverse[3];
    if(text.split('比').length!==2)return null;
    const reg=/^(.+?)\s*比\s*(.+?)\s*(?:至少(高|低)\s*(\d{1,3}(?:\.\d{1,4})?)\s*(个百分点|分)|相对至少(增长|下降)\s*(\d{1,3}(?:\.\d{1,4})?)\s*%|(更?高|更?低))$/;
    const eq=text.match(/^(.+?)\s*比\s*(.+?)\s*(?:恰好|正好)?(高|低)\s*(\d{1,3}(?:\.\d{1,4})?)\s*(个百分点|分)$/);
    const m=text.match(reg)||eq; if(!m)return null;
    if(m[5]&&m[5]!==differenceUnit(t))return null;
    let a=m[1].trim(),b=m[2].trim();
    const tail=[t.dataset,t.metric].filter(Boolean).join(' ');
    for(const label of new Set([tail+' 准确率',tail,t.metric+' 准确率',t.metric])){
      const end='的 '+label;
      if(a.endsWith(end)){a=a.slice(0,-end.length).trim();break}
    }
    if(!token(a)||!token(b))return null;
    const how=m[3]||m[6]||m[8];
    return {a,b,op:/低|下降/.test(how)?'down':'up',unit:m===eq?'exact':m[3]?'point':m[6]?'relative':'order',threshold:m[4]||m[7]||null};
  }
  function resolve(t,raw,patches){
    if(Object.hasOwn(t.values,raw))return raw;
    const hits=new Set();
    for(const p of patches){
      const key=canon(raw), target=canon(p.name);
      if((p.kind==='literal'&&raw===p.alias)||(p.kind==='format'&&key===target)||
         (p.kind==='prefix'&&key.startsWith(target)))hits.add(p.name)
    }
    return hits.size===1?[...hits][0]:null;
  }
  const differenceUnit=t=>t.unit==='score'?'分':'个百分点';
  const displayValue=(t,n)=>t.unit==='score'?String(n):n+'%';
  function evaluate(t,q,patches){
    if(!q)return {status:GAP,reason:'请按示例输入当前表中两行的比较，并确认指标和单位。'};
    const a=resolve(t,q.a,patches), b=resolve(t,q.b,patches);
    if(!a||!b)return {status:GAP,reason:'当前表无法唯一匹配「'+(!a?q.a:q.b)+'」。需要核对方法名或版本。',unmatched:!a?q.a:q.b};
    if(a===b)return {status:GAP,reason:'两个名称指向同一行。请选择不同的方法。'};
    const x=t.values[a],y=t.values[b],base=scaled(y),diff=scaled(x)-base;
    const oriented=q.op==='up'?diff:-diff,amount=q.threshold&&scaled(q.threshold);
    if(q.unit==='relative'&&base===0n)return {status:GAP,reason:'基准值为零，无法计算相对变化。'};
    const pass=q.unit==='order'?oriented>0n:q.unit==='exact'?oriented===amount:q.unit==='relative'?oriented*1000000n>=amount*base:oriented>=amount;
    let reason=x+' − '+y+' = '+fmt(diff)+' '+differenceUnit(t);
    if(q.unit==='relative')reason='('+x+' − '+y+') ÷ '+y+' ≈ '+(Number(diff)*100/Number(base)).toFixed(3)+'%';
    if(q.unit==='exact')reason+='，与声称的差值'+(pass?'相符':'不符');
    else if(q.threshold)reason+='，'+(pass?'达到':'未达到')+(q.op==='down'?'下降 ':'提升 ')+q.threshold+(q.unit==='point'?' '+differenceUnit(t):'%')+'的门槛';
    return {status:pass?YES:NO,a,b,x,y,reason:reason+'。',diff:fmt(diff),page:t.page,table:t.table,metric:t.metric};
  }
  const active=s=>s.stack.map(v=>v.patch);
  function verify(s,input){
    const parsed=parse(s.table,input);
    return {...evaluate(s.table,parsed,active(s)),parsed,version:s.stack.at(-1)?.id||0}
  }
  function variants(raw,name) {
    const key=canon(name);
    const splitAt=Math.max(1,Math.floor(key.length/2));
    return [...new Set([raw,raw.toLowerCase(),raw.toUpperCase(),name.toLowerCase(),
      key.slice(0,splitAt)+' '+key.slice(splitAt),key.slice(0,splitAt)+'-'+key.slice(splitAt)])].filter(x=>x!==name&&token(x)).slice(0,5)
  }
  // Test cases carry expected canonical roles. Old gains remain in the next round.
  function checks(s,alias,name){
    const t=s.table,items=[],names=Object.keys(t.values);
    const mk=(a,b,op='up',unit='order',threshold=null)=>({a,b,op,unit,threshold});
    const add=(label,q,expected)=>items.push({label,q,expected});
    const exact=(label,q)=>add(label,q,evaluate(t,q,[]));
    for(const a of names){
      const b=names.find(k=>k!==a);
      exact('标准行名 · '+a,mk(a,b));
      exact('方向互换 · '+a,mk(b,a,'down'));
      exact('同一行 · '+a,mk(a,a));
      exact('相对口径 · '+a,mk(a,b,'up','relative','1'));
      exact('近邻版本 · '+a,mk(a+'-v99',b));
    }
    for(const rec of [...s.stack.map(v=>v.patch),{alias,name}]){
      const row=rec.name,other=names.find(n=>n!==row);
      const diff=scaled(t.values[row])-scaled(t.values[other]);
      const orientation=diff<0n?'down':'up',gap=diff<0n?-diff:diff;
      for(const v of variants(rec.alias,row)){
        const pairs=[
          ['边界',mk(v,other,orientation,'point',fmt(gap))],
          ['提高阈值',mk(v,other,orientation,'point',fmt(gap+1000n))],
          ['交换角色',mk(other,v)],
        ];
        for(const [kind,q] of pairs){
          const want=evaluate(t,{...q,a:q.a===v?row:q.a,b:q.b===v?row:q.b},[]);
          add(kind+' · '+v,q,want)
        }
      }
      for(const suffix of ['-v2',' Plus','-XL']){
        if(!names.some(n=>canon(n)===canon(rec.alias+suffix)))
          add('未报告 · '+rec.alias+suffix,mk(rec.alias+suffix,other,orientation,'point','0'),{status:GAP})
      }
    }
    return items
  }
  const hit=(a,b)=>a.status===b.status&&(a.status===GAP||(a.a===b.a&&a.b===b.b&&a.metric===b.metric&&a.x===b.x&&a.y===b.y));
  function priorities(s){return [...s.plan]}
  function nextPlan(s,current){
    const scores=Object.fromEntries(order.map(x=>[x,[]]));
    for(const row of [...s.history.filter(h=>s.stack.some(v=>v.id===h.id)),{trials:current}])for(const trial of row.trials)
      scores[trial.kind].push(trial.pass?trial.fixed.length/trial.n:-1);
    const avg=k=>scores[k].length?scores[k].reduce((a,b)=>a+b,0)/scores[k].length:0;
    return priorities(s).sort((a,b)=>avg(b)-avg(a));
  }
  function experiment(s,input,name){
    const v=verify(s,input),alias=v.unmatched;
    if(!alias||!Object.hasOwn(s.table.values,name))throw Error('请先选择一个未匹配名称与表中的原始行。');
    if(canon(name)!==canon(alias))throw Error('名称或版本不一致。只能学习大小写、空格和连字符的差异。该建议可记入待复核，不会替换原始证据。');
    const t=s.table,old=active(s),suite=checks(s,alias,name),rank=priorities(s);
    const base=suite.map(c=>hit(evaluate(t,c.q,old),c.expected));
    const trials=[];
    for(const kind of rank){
      const patch={kind,alias,name},fixed=[],broken=[],falseSupport=[];
      suite.forEach((c,i)=>{
        const out=evaluate(t,c.q,[...old,patch]),correct=hit(out,c.expected);
        if(!base[i]&&correct)fixed.push(c.label);
        if(base[i]&&!correct)broken.push(c.label);
        if(c.expected.status!==YES&&out.status===YES)falseSupport.push(c.label);
      });
      const before=base.filter(Boolean).length,after=before+fixed.length-broken.length;
      const pass=kind!=='prefix'&&fixed.length>0&&!broken.length&&!falseSupport.length;
      trials.push({kind,patch,n:suite.length,fixed,broken,falseSupport,pass,before,after});
      if(pass&&after===suite.length)break
    }
    const win=trials.filter(t=>t.pass).sort((a,b)=>b.after-a.after)[0];
    const preview=win?evaluate(t,v.parsed,[...old,win.patch]):null;
    return {input,alias,name,rank,trials,win,preview,parent:v.version,nextPlan:nextPlan(s,trials)};
  }
  function adopt(s,run){
    if(!run.win||verify(s,run.input).version!==run.parent)throw Error('策略已变更，请重新回放。');
    const fresh=experiment(s,run.input,run.name);
    if(!fresh.win||fresh.win.kind!==run.win.kind)throw Error('候选需要重新验证。');
    const entry={id:s.next++,parent:run.parent,patch:fresh.win.patch,previousPlan:fresh.rank,nextPlan:fresh.nextPlan};
    s.plan=fresh.nextPlan.slice();
    s.stack.push(entry);
    s.history.push({id:entry.id,input:fresh.input,rank:fresh.rank,trials:fresh.trials});
    s.journal.push({action:'apply',...entry});
    return verify(s,run.input);
  }
  function undo(s){
    const prev=s.stack.pop(); if(!prev)return;
    s.plan=prev.previousPlan.slice();
    s.journal.push({action:'rollback',from:prev.id,to:prev.parent});
  }
  function restore(s,file){
    const t=s.table,r=file?.table;
    if(file?.format!=='PaperClaim-local-review-v2'||!r||!t.scope||t.scope!==r.scope||
       t.page!==r.page||t.table!==r.table||t.metric!==r.metric||!!t.manual!==!!r.manual||
       t.unit!==(r.unit||'percent')||
       JSON.stringify(Object.entries(t.values).sort())!==JSON.stringify(Object.entries(r.values||{}).sort()))
       throw Error('记录与本论文、表格、指标或原始数值不一致。');
    if(!Array.isArray(file.stack)||file.stack.length>80||!Array.isArray(file.history))throw Error('记录格式无效。');
    const next=create(t);
    for(const item of file.stack){
      const record=file.history.find(h=>h.id===item.id);
      if(typeof record?.input!=='string'||record.input.length>1800)throw Error('缺少原始纠正句。');
      const trial=experiment(next,record.input,item.patch.name);
      if(!trial.win||trial.alias!==item.patch.alias||trial.win.kind!==item.patch.kind)throw Error('策略未通过重新检查。');
      adopt(next,trial)
    }
    if(!Array.isArray(file.journal))throw Error('缺少复核记录。');
    for(const item of file.journal.filter(i=>i.action==='pending').slice(-200)){
      if(![item.claim,item.note,item.kind].every(x=>typeof x==='string')||item.claim.length>1800)throw Error('待复核条目格式错误。');
      next.journal.push({action:'pending',claim:item.claim,note:item.note.slice(0,400),kind:item.kind.slice(0,50),page:t.page,table:t.table})
    }
    return next;
  }
  return {restore,create,parse,verify,experiment,adopt,undo,priorities,token,value,title,canon,differenceUnit,displayValue};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=EvidenceLab;
