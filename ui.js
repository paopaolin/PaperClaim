/* UI additions for the offline PaperClaim experiment. The external service paths are unchanged. */
const labSample=EvidenceLab.create({...PC_SAMPLE,scope:PC_SAMPLE.image_hash});
const aliasExample='Table 2 中 RAG-Anything 的 DocBench Overall 准确率比 LightRAG 至少高 5 个百分点。';
const followExample='RAGAnything 比 Light RAG 相对至少增长 8%。';
const riskExample='RAG-Anything-v2 比 LightRAG 至少高 5 个百分点。';
const labState=()=>local?(local.useTable?local.bound:null):base?null:labSample;
const labVersion=s=>s?.stack.at(-1)?.id||0;
const labTag=(s)=>'本地策略 v'+labVersion(s);
const label=(t)=>'第 '+t.page+' 页 · Table '+t.table+' · '+t.metric;
const sampleText=s=>{
 const [a,b]=Object.keys(s.table.values);
 return a+' 比 '+b+' 至少高 1 '+EvidenceLab.differenceUnit(s.table)+'。'
};
function syncLab(){
 const s=labState(),active=s&&!$('work').hidden;
 $('labLog').hidden=!active;$('labVer').textContent='v'+labVersion(s);
 $('labManual').hidden=!local||task!=='verify';
 $('uploadPanel').hidden=!local||(!base&&task==='verify');
   $('manualLabel').textContent=local&&s?(s.table.manual?'手动录入 · ':s.table.mineru?'MinerU · ':'PDF 提取 · ')+label(s.table):'从 PDF 或 MinerU 结果选择指标列。';
 $('manualBtn').textContent=s?'重新录入':'手动录入';
 $('boundRows').hidden=!s||!local;
 $('route').hidden=!local?.bound;
 $('route').textContent=s?(docId?'切换到模型复核':'返回全文检索'):'切换到本地表格';
 if(!active)return;
 if(!local){
   $('mode').textContent='示例论文 · 本地';
   $('labSample').textContent=s.stack.length?'再试一个别名':'名称不一致';
   if(task==='verify')$('sub').textContent='核对 Table 2 的 Overall 列，支持大小、百分点和相对变化。';
 }else if(task==='verify'){
   $('send').disabled=false;
   $('mode').textContent=s.table.manual?'本地核算 · 手录':'本地核算 · 原表';
   $('sub').textContent=s.table.manual?'仅按手录数据计算。':'将按已选原表核算，行名变化可在本表复核。';
   if(!$('draft').value&&s.table.manual)$('draft').value=saved=sampleText(s);
 }
}
function openLab(title,kicker='PAPERCLAIM　/　RSI'){
 $('labTitle').textContent=title;$('labKicker').textContent=kicker;
 $('labBody').replaceChildren();$('labMsg').textContent='';
 if(!$('lab').open)$('lab').showModal();$('lab').scrollTop=0;
 return $('labBody')
}
function makeButton(target,id,text,cls,fn){
 const b=add(target,'button',text,cls,fn);if(id)b.id=id;return b
}
function tag(parent,text,cls=''){return add(parent,'span',text,'pcCount '+cls)}
function info(parent,text){return add(parent,'div',text,'pcSmall')}
function line(parent){return add(parent,'div','','pcLine')}
function panel(parent,title,text){
 const d=add(parent,'div','','pcBanner');add(d,'b',title);info(d,text);return d
}
function rerun(text){start('verify',saved=text);$('send').click()}
function plot(a,b){
 const chart=$('chart'); chart.replaceChildren();
 for(const [i,name] of [a,b].entries()){
  const row=add(chart,'div','','strip'),n=labSample.table.values[name];
  add(row,'span',name);const bar=add(add(row,'div','','track'),'i','');bar.style.width=n+'%';
  if(i)bar.style.background='#94a9b4';add(row,'b',n+'%');
 }
}
function resultCard(s,text){
 const t=s.table,v=EvidenceLab.verify(s,text),out=$('result');
 source(true);
 if(!local){
   $('chart').parentElement.hidden=!v.a;
   if(v.a){
      plot(v.a,v.b);
      const centers=[50.6,64.1,77.3,90.9];
      for(const [id,name] of [['markA',v.a],['markB',v.b]]){
         const marker=$(id);marker.hidden=false;
         marker.style.top=centers[Object.keys(t.values).indexOf(name)]+'%';
      }
   }
 }
 if(local&&v.a){
   $('targetRow').value=v.a;$('baseRow').value=v.b;
   highlight(t,v);
 }
 const cls=v.status==='支持'?'':v.status==='不支持'?'no':'gap';
 const box=add(out,'div','','pcAnswer '+cls),top=line(box);
 add(top,'b',v.status);add(top,'span',labTag(s),'pcSmall');
 add(box,'div',v.reason,'pcMath');
 if(v.a){
   const cols=add(out,'div','','pcCols');
   for(const [role,name,n] of [['目标',v.a,v.x],['基准',v.b,v.y]]){
     const cell=add(cols,'div','');add(cell,'span',role+' · '+name);add(cell,'b',EvidenceLab.displayValue(t,n))
   }
 }
 const refs=line(out);
 makeButton(refs,'viewRef',(local?(t.manual?'定位手录页':'定位原文'):'查看原表')+' · '+label(t)+' ↗','link',()=>local?render(t.page):zoom());
 if(v.unmatched)makeButton(out,'pcFix','核对「'+v.unmatched+'」对应的行　→','',()=>mapRow(s,text,v));
 if(!v.parsed)makeButton(out,'pcTemplate','填入可计算的示例','link',()=>start('verify',saved=local?sampleText(s):cards[0].claim));
 if(!local&&text===cards[0].claim)makeButton(out,'pcChange','改为 5 个百分点　→','primary',()=>{
   start('verify',saved=cards[1].claim);$('previous').hidden=false;$('previous').textContent='原句 · '+text+'　修订稿待复核 ↓';$('send').textContent='复核修订句  →';$('draft').focus();
 });
 if(v.status==='支持'){
   const msg=text+'（'+t.source+'，PDF '+label(t)+'，'+(t.manual?'手录核算':'本地表格核算')+'）';
   makeButton(out,'pcCopy','复制含出处结论','primary',async()=>{
     try{await navigator.clipboard.writeText(msg);$('notice').textContent='已复制含出处结论'}
     catch{const el=add(out,'p',msg,'pcNote');getSelection().selectAllChildren(el);$('notice').textContent='已选中，请手动复制'}
   });
 }
 if(t.manual)info(out,'仅核算手动录入的值。请回到 PDF 确认行列和单位。');
 if(t.mineru&&v.a&&!(t.header&&t.boxes?.[v.a]&&t.boxes?.[v.b]))info(out,'PDF 中部分位置由你确认。点击「定位原文」可回看整张表。');
 const actions=add(out,'div','','pcLine pcActions');
 makeButton(actions,'reportIssue','记录待复核','link',()=>saveIssue(s,text,v));
 if(!local&&s.stack.length){
   if(!s.stack.some(v=>v.patch.name==='LightRAG'))makeButton(actions,'pcNext','下一轮 · Light RAG →','link',()=>rerun(followExample));
   else makeButton(actions,'pcRisk','测试近邻版本 →','link',()=>rerun(riskExample));
 }else if(!local&&!v.unmatched)makeButton(actions,'pcAlias','试一次名称纠错 →','link',()=>rerun(aliasExample));
 makeButton(actions,'pcRecord','改进记录','link',()=>logPanel(s));
}
function mapRow(s,text,v){
 const t=s.table,b=openLab('「'+v.unmatched+'」对应哪一行？','01　/　核对原表');
 info(b,label(t)+' · 选择原始行名。只允许对齐空格、连字符或大小写的差异。');
 const sel=add(b,'select','');sel.id='bindName';sel.setAttribute('aria-label','原表行名');
 const likely=Object.keys(t.values).find(x=>EvidenceLab.canon(x)===EvidenceLab.canon(v.unmatched));
 add(sel,'option','请选择…').value='';
 for(const [name,n] of Object.entries(t.values))add(sel,'option',name+'　·　'+EvidenceLab.displayValue(t,n)).value=name;
 sel.value=likely||'';
 if(likely)info(b,'按名称格式预选了 '+likely+'，请对照原表确认。');
 else info(b,'没有格式相符的行。若版本不同，请保留证据不足。');
 suggestRow(s,v,b,sel);
 if(!local){const pic=add(b,'img','');pic.alt='对照 Table 2 的行名与 Overall 列';pic.src=photo;pic.style.cssText='width:100%;margin-top:12px'}
 makeButton(b,'pcRun','确认行名，回放检查　→','primary',()=>{
   try{const report=EvidenceLab.experiment(s,text,sel.value);trialsPanel(s,report)}
   catch(err){$('labMsg').textContent=err.message}
 });
 makeButton(b,null,'无对应行，记入待复核','link',()=>saveIssue(s,text,v));
}
function trialItem(b,t,win){
 const d=add(b,'details','','pcCell'),sum=add(d,'summary',''),head=line(sum);
 add(head,'b',EvidenceLab.title[t.kind]);
 tag(head,t===win?'建议采用':t.pass?'可用':'已拦截',t===win?'':t.pass?'wait':'no');
 const detail=add(sum,'div','','counts');
 for(const str of [t.before+' → '+t.after+' / '+t.n+' 通过','修复 '+t.fixed.length,'退步 '+t.broken.length,'新增误支持 '+t.falseSupport.length])add(detail,'span',str);
 if(t.kind==='prefix')info(d,'前缀匹配可能吞掉版本后缀，禁止应用。');
 for(const [name,items] of [['退步',t.broken],['新增误支持',t.falseSupport],['修复',t.fixed]]){
    if(items.length)add(d,'div',name+'　'+items.join('、'),'pcTrace');
 }
}
function trialsPanel(s,rec){
 const b=openLab('回放结果','02　/　比较候选策略'),win=rec.win;
 info(b,rec.alias+'  →  '+rec.name+'　·　'+label(s.table));
 if(win){
   const v=rec.preview;
   panel(b,'应用后 · '+v.status,v.reason);
 }
 const stack=add(b,'div','','pcStack');
 for(const t of rec.trials)trialItem(stack,t,win);
 add(b,'div',rec.trials.length===1?'根据历史记录优先尝试了上次表现最好的策略。本轮全部通过，提前停止。':'按修复数排序。出现退步或新增错误支持的方案不能采用。','pcNote');
 add(b,'div','这些检查由本表自动生成，覆盖边界值、角色互换和近邻版本。通过只说明本地回归通过，不能推断新论文效果。','pcNote');
 if(win&&rec.nextPlan[0]!==rec.rank[0])info(b,'采用后，下次先试「'+EvidenceLab.title[rec.nextPlan[0]]+'」。');
 if(win)makeButton(b,'pcApply','仅在这张表应用并复核　→','primary',()=>{
   try{EvidenceLab.adopt(s,rec);$('lab').close();rerun(rec.input)}
   catch(err){$('labMsg').textContent=err.message}
 });
 makeButton(b,'pcCancel','保留当前版本','link',()=>$('lab').close());
}
function saveIssue(s,text,v){
 const b=openLab('标记待复核','PAPERCLAIM　/　反馈');
 info(b,label(s.table)+'　·　'+v.status);
 const sel=add(b,'select','');sel.id='issueType';sel.setAttribute('aria-label','问题类型');
 for(const k of ['方法或版本不符','目标与基准反了','表号或指标列不符','数值或单位不符','条件不全','其他'])add(sel,'option',k);
 const note=add(b,'textarea','');note.maxLength=400;note.placeholder='可选，记录正确证据或不确定之处';note.setAttribute('aria-label','复核备注');
 info(b,'记录只保留在当前页面，可导出。未仲裁反馈不参与策略更新。');
 makeButton(b,'saveIssue','记录到本地','primary',()=>{
   s.journal.push({action:'pending',kind:sel.value,claim:text,verdict:v,note:note.value.trim(),page:s.table.page,table:s.table.table});
   logPanel(s)
 });
}
function logPanel(s){
 const b=openLab('改进记录','PAPERCLAIM　/　RSI');
 info(b,label(s.table)+'　·　'+labTag(s));
 const pending=s.journal.filter(x=>x.action==='pending');
 const priority=EvidenceLab.priorities(s).map(k=>EvidenceLab.title[k]);
 panel(b,'本表生效 '+s.stack.length+' 条　·　待复核 '+pending.length+' 条','下次尝试顺序　'+priority.join(' → '));
 if(!s.history.length&&!pending.length){
   info(b,'暂无改进记录。可在“证据不足”时核对方法名。');
   if(!local)makeButton(b,'logTry','体验一次纠错　→','primary',()=>{$('lab').close();rerun(aliasExample)});
 }
 const stack=add(b,'div','','pcStack');
 for(const item of [...s.journal].reverse()){
   if(item.action==='apply'){
     const row=s.history.find(x=>x.id===item.id);
     const d=add(stack,'details','','pcCell'),sum=add(d,'summary','');
     add(sum,'b','v'+item.id+'　'+item.patch.alias+' → '+item.patch.name);
     const count=row.trials.length;
     info(sum,EvidenceLab.title[item.patch.kind]+' · '+count+' 次尝试 · '+(s.stack.some(x=>x.id===item.id)?'生效中':'已撤回'));
     for(const trial of row.trials)trialItem(d,trial,row.trials.find(x=>x.kind===item.patch.kind));
   }else{
     const c=add(stack,'div','','pcCell');
     if(item.action==='rollback')info(c,'撤回 v'+item.from+'　→　v'+item.to);
     else {add(c,'b','待复核 · '+item.kind);info(c,item.claim);if(item.note)info(c,item.note)}
   }
 }
 const act=add(b,'div','','pcLine pcActions');
 if(s.stack.length)makeButton(act,'pcUndo','撤回上次应用','',()=>{
   EvidenceLab.undo(s);$('lab').close();syncLab();
   if(task==='verify'&&$('draft').value.trim())rerun($('draft').value);
 });
 if(s.table.scope)makeButton(act,'pcImport','导入并重验','',()=>importReview(s));
 if(s.journal.length)makeButton(act,'pcExport','导出本表记录 ↓','',()=>{
   const file=new Blob([JSON.stringify({format:'PaperClaim-local-review-v2',...s},null,2)],{type:'application/json'});
   const url=URL.createObjectURL(file),link=add(b,'a','');link.href=url;link.download='PaperClaim-review-v'+labVersion(s)+'.json';
   link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),6000)
 });
 add(b,'div','撤回同时恢复原策略和尝试顺序，保留审计记录。刷新后可用导出的 JSON 在同一文件、同一表和同一列重验恢复。导出含主张、行名和数值，不含 PDF 文件。','pcNote');
}
on('labClose',()=>$('lab').close());
on('labLog',()=>{const s=labState();if(s)logPanel(s)});
on('labTry',()=>{$('sample').click();rerun(aliasExample)});
on('labSample',()=>rerun(labSample.stack.some(x=>x.patch.name==='RAGAnything')?
     (labSample.stack.some(x=>x.patch.name==='LightRAG')?riskExample:followExample):aliasExample));
on('regClose',()=>$('register').close());
on('manualBtn',()=>{
 if(!local)return;
 $('regForm').reset();$('regMsg').textContent='';
 $('regPage').textContent='手动录入　/　第 '+local.page+' 页';
 if(local.bound)$('regMsg').textContent='修改数据将切换证据范围，建议先导出当前记录。';
 $('register').showModal()
});
$('regForm').onsubmit=event=>{
 event.preventDefault();
 if(!local)return;
 const f=new FormData(event.target),get=k=>String(f.get(k)).normalize('NFKC').trim();
 try{
   const a=get('rowa'),b=get('rowb'),metric=get('metric');
   if(!metric||!EvidenceLab.token(a)||!EvidenceLab.token(b))throw Error('请填写列名和有效行名。行名可含中英文、数字、空格、括号、点、加号和连字符。');
   const state=bindState({manual:true,scope:local.scope,source:local.file.name,table:Number(get('table')),metric,page:local.page,values:{[a]:get('xa'),[b]:get('xb')}});
   $('register').close();$('scanStatus').textContent='';rerun(sampleText(state));
 }catch(err){$('regMsg').textContent=err.message}
};
