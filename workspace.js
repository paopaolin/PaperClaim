/* Local document workspace. Document switching invalidates all pending work. */
let scanJob=null,openingRecipe=null;
function cancelScan(){
 scanJob?.controller?.abort();
 scanJob=null;$('scan').textContent='识别并选择表格';$('scanStatus').textContent='';
 $('runMineru').disabled=$('importMineru').disabled=false;
}
function paintMarks(scroll=false){
 const a=local,box=$('paperView'),layer=box.querySelector('.pcCanvas');
 if(!a||!layer)return;
 layer.querySelectorAll('.pcMarker').forEach(el=>el.remove());
 const h=a.highlight;if(!h||h.page!==a.page)return;
 for(const [i,rect] of h.boxes.entries()){
  if(!rect)continue;
  const [x,y,w,height]=rect;
  const m=add(layer,'span','','pcMarker n'+i);
  m.style.cssText='left:'+x*100+'%;top:'+y*100+'%;width:'+w*100+'%;height:'+height*100+'%';
 }
 if(scroll&&h.boxes[0]){
   const [x,y]=h.boxes[0];
   box.scrollTo(Math.max(0,x*layer.clientWidth-box.clientWidth*.55),Math.max(0,y*layer.clientHeight-box.clientHeight*.34))
 }
}
function highlight(t,v){
 if(!local||!v.a||(!t.boxes&&!t.region))return;
 const boxes=[t.boxes?.[v.a],t.boxes?.[v.b],t.header];
 if(t.mineru&&boxes.some(box=>!box)&&t.region){
    const [left,top,right,bottom]=t.region;
    boxes.unshift([left,top,right-left,bottom-top])
 }
 local.highlight={page:t.page,boxes};
 if(local.page!==t.page)render(t.page);else paintMarks(true)
}
function stateKey(table){
 return JSON.stringify([table.page,table.table,table.metric,!!table.manual,!!table.mineru,table.unit||'percent',table.values])
}
function bindState(t,replace=false){
 const k=stateKey(t);
 if(!local.sessions.has(k)||replace)local.sessions.set(k,EvidenceLab.create(t));
 local.bound=local.sessions.get(k);local.useTable=true;
 populateRows(local.bound);
 return local.bound
}
function populateRows(s){
 const names=Object.keys(s.table.values);
 for(const id of ['targetRow','baseRow']){
  const sel=$(id);sel.replaceChildren();
  for(const name of names)add(sel,'option',name+' · '+EvidenceLab.displayValue(s.table,s.table.values[name])).value=name;
 }
 $('targetRow').value=names.at(-1);$('baseRow').value=names[0]
}
function pairDraft(){
 const a=$('targetRow').value,b=$('baseRow').value;
 if(!a||!b||a===b){$('notice').textContent='请选择两个不同的方法。';return}
 const s=local.bound;
 start('verify',saved='Table '+s.table.table+' 中 '+a+' 的 '+s.table.metric+' 比 '+b+' 至少高 1 '+EvidenceLab.differenceUnit(s.table)+'。');
 $('draft').focus();
}
on('fillClaim',pairDraft);
on('route',()=>{
 if(!local?.bound)return;
 local.useTable=!local.useTable;
 start('verify');
});
on('scan',()=>scanJob?cancelScan():chooseTable());
async function chooseTable(prefer){
 if(!local||scanJob)return;
 if(local.mineruTables?.length){selectTable(local.mineruTables,prefer||local.page);return;}
 const a=local,ticket=scanJob={};
 const startPage=Number.isInteger(prefer)?prefer:a.page;
 const pages=[...Array(a.pdf.numPages)].map((_,i)=>i+1);
 // Read the current page and at most 79 others, keeping memory bounded.
 const order=[startPage,...pages.filter(n=>n!==startPage)].slice(0,80);
 $('scan').textContent='取消识别';
 const status=$('scanStatus');
 try{
   const found=[];
   for(const [i,n] of order.entries()){
     if(a!==local||scanJob!==ticket)return;
     status.textContent='本机读取第 '+n+' 页　'+(i+1)+' / '+order.length;
     if(!a.tables.has(n)){
       const pg=await a.pdf.getPage(n);
       const content=await pg.getTextContent();
       if(a!==local||scanJob!==ticket)return;
       const lines=TableReader.geometry(content,pg.getViewport({scale:1}),n);
       a.tables.set(n,TableReader.extract(lines))
     }
     found.push(...a.tables.get(n))
   }
   if(a!==local||scanJob!==ticket)return;
   const cap=pages.length>80?'本次扫描 80 页，其余页面可翻到该页再扫描。':'';
   status.textContent=found.length?'找到 '+found.length+' 张候选表。'+cap:'未找到适合核算的文字表，可改为手动录入。'+cap;
   if(found.length)selectTable(found,startPage);
 }catch(err){if(a===local&&scanJob===ticket)status.textContent='读取表格失败，可改用手动录入。'}
 finally{if(scanJob===ticket){scanJob=null;$('scan').textContent='识别并选择表格'}}
}
// Render the actual page once per selection dialog. Do not reconstruct a PDF image from the parsed values.
async function originalPage(pdf,n){
 const page=await pdf.getPage(n),size=page.getViewport({scale:1});
 const viewport=page.getViewport({scale:Math.min(3,2200/Math.max(size.width,size.height))});
 const canvas=document.createElement('canvas');
 canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
 await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
 return canvas
}
function selectTable(found,page){
 const b=openLab('选择待核查的指标列','本地识别　/　核对证据');
 info(b,found.some(t=>t.mineru)?'对照原表核对指标、数值和单位，再选用这一列。':'请对照 PDF 确认列名、百分数单位和行值。缺失、合并或跨页单元格可能无法识别。');
 const selector=add(b,'select','');selector.id='tableChoice';selector.setAttribute('aria-label','候选表');
 const sorted=found.slice().sort((a,b)=>a.page-b.page||a.table-b.table);
 for(const [i,t] of sorted.entries())add(selector,'option','第 '+t.page+' 页 · Table '+t.table+'　'+t.caption.replace(/^(?:Table|表)\s*\d+\s*[:.]?\s*/i,'').slice(0,39)).value=i;
 const claimed=saved.match(/^(?:Table|表)\s*(\d+)/i);
 let pick=sorted.findIndex(t=>t.page===page&&claimed&&t.table===+claimed[1]);
 if(pick<0&&claimed)pick=sorted.findIndex(t=>t.table===+claimed[1]);
 if(pick<0)pick=sorted.findIndex(t=>t.page===page);
 selector.selectedIndex=Math.max(0,pick);
 const caption=info(b,''),col=add(b,'select','');col.id='columnChoice';col.setAttribute('aria-label','指标列');
 const sourceBox=add(b,'div','','sourceRegion');sourceBox.id='sourceRegion';
 const anchors=info(b,'');anchors.id='anchorStatus';
 const list=add(b,'div','','tablePreview');
 const unitLabel=add(b,'label','原表单位 ');
 const unit=add(unitLabel,'select','');unit.id='columnUnit';unit.setAttribute('aria-label','原表单位');
 for(const [value,name] of [['','选择已核对的单位'],['percent','百分数（0–100）'],['score','分值（如 BLEU）']])
    add(unit,'option',name).value=value;
 const consent=add(b,'label','','checked');
 let pageNumber,bitmap,revision=0;
 async function previewOriginal(t,c){
   const id=++revision;
   sourceBox.textContent='正在读取 PDF 原表…';
   try{
     if(pageNumber!==t.page){
       pageNumber=t.page;bitmap=originalPage(local.pdf,t.page)
     }
     const image=await bitmap;
     if(id!==revision||!sourceBox.isConnected||!$('lab').open)return;
     const [l,y,r,end]=t.region,[w,h]=[image.width,image.height];
     const crop=document.createElement('canvas');
     crop.width=Math.round((r-l)*w);crop.height=Math.round((end-y)*h);
     crop.setAttribute('aria-label','第 '+t.page+' 页 Table '+t.table+' 原文'+(c.header?'，标出 '+c.metric+' 列':''));
     const pen=crop.getContext('2d');
     pen.drawImage(image,l*w,y*h,crop.width,crop.height,0,0,crop.width,crop.height);
     const cells=[c.header,...Object.values(c.boxes)].filter(Boolean);
     pen.fillStyle='rgba(0,156,128,.12)';pen.strokeStyle='#007a6b';pen.lineWidth=2.5;
     if(c.header&&!t.mineru){
       const left=Math.min(...cells.map(a=>a[0])),right=Math.max(...cells.map(a=>a[0]+a[2]));
       const top=Math.min(...cells.map(a=>a[1])),bottom=Math.max(...cells.map(a=>a[1]+a[3]));
       const rect=[(left-l)*w-5,(top-y)*h-4,(right-left)*w+10,(bottom-top)*h+10];
       pen.fillRect(...rect);pen.strokeRect(...rect);
     }else for(const [x,top,width,height] of cells){
       const rect=[(x-l)*w-2,(top-y)*h-2,width*w+4,height*h+4];
       pen.fillRect(...rect);pen.strokeRect(...rect);
     }
     sourceBox.replaceChildren(crop);
     sourceBox.scrollTop=0;
     sourceBox.scrollLeft=Math.max(0,((cells[0]?.[0]??l)-l)/(r-l)*crop.clientWidth-sourceBox.clientWidth*.55)
   }catch{
     if(id===revision){pageNumber=null;sourceBox.textContent='无法预览局部，请返回 PDF 核对该页。'}
   }
 }
 const cb=add(consent,'input','');cb.type='checkbox';cb.id='confirmColumn';
 const consentText=add(consent,'span','');
 const bind=makeButton(b,'useColumn','使用这一列　→','primary',()=>{
   if(!cb.checked||!unit.value)return;
   const table=sorted[+selector.value],c=table.columns[+col.value];
   try{
     const t={...c,page:table.page,table:table.table,source:local.file.name,scope:local.scope,
              region:table.region,mineru:!!table.mineru,unit:unit.value,
              dataset:table.caption.match(/\bon\s+([A-Za-z][\w-]+)/i)?.[1]||'',caption:table.caption,extracted:true};
     const state=bindState(t);
     $('lab').close();
     if(saved.trim()){rerun(saved)}
     else {pairDraft();$('notice').textContent='已填入示例，请确认比较对象和阈值。'}
     if(local.page!==t.page)render(t.page);
     $('scanStatus').textContent=Object.keys(state.table.values).length+' 行已就绪。可输入另一条主张，或重新选列。'
   }catch(e){$('labMsg').textContent=e.message}
 });
 cb.onchange=()=>{bind.disabled=!cb.checked||!unit.value};
 unit.onchange=()=>{cb.checked=false;bind.disabled=true};
 function preview(){
   const table=sorted[+selector.value],c=table.columns[+col.value];
   cb.checked=false;bind.disabled=true;list.replaceChildren();
   unitLabel.hidden=!table.mineru;
   unit.value=table.mineru?c.unitHint:'percent';
   unit.disabled=!!c.explicitPercent;
   consentText.textContent=table.mineru?' 已对照原图确认表号、指标、单位和本列数值':' 已对照原文确认表号、指标列和数值，单位为百分数（0–100）';
   const matched=Object.keys(c.boxes).length;
   anchors.hidden=!table.mineru;
   anchors.textContent=table.mineru?'PDF 已匹配 '+matched+' / '+Object.keys(c.values).length+' 个数值位置'+(c.header?'，表头已定位。':'。请对照原图确认表头。'):'';
   previewOriginal(table,c);
   for(const [key,val] of Object.entries(c.values)){
     const row=line(list);add(row,'span',key);add(row,'b',val+((table.mineru?c.explicitPercent:table.percent)?'%':''))
   }
   caption.textContent=table.caption+(table.mineru||table.percent?'':'　未识别到明确的百分数单位。若是分值、比率或其他单位，请勿使用本列。');
 }
 function changeTable(){
   const t=sorted[+selector.value];col.replaceChildren();
   for(const [j,c] of t.columns.entries())add(col,'option',c.metric).value=j;
   const requested=t.columns.filter(c=>saved.includes(' '+c.metric+' '));
   const best=requested.length===1?requested[0]:t.columns.find(c=>/^overall$/i.test(c.metric));
   if(best)col.selectedIndex=t.columns.indexOf(best);
   preview();
 }
 makeButton(b,'viewPage','返回 PDF 查看该页','link',()=>{
    const n=sorted[+selector.value].page;$('lab').close();render(n)
 });
 if(found.some(t=>t.mineru))makeButton(b,'browserScan','改用浏览器快速识别','link',()=>{
   $('lab').close();
   const doc=local, keep=doc.mineruTables;doc.mineruTables=null;
   chooseTable(page).finally(()=>{if(local===doc&&!doc.mineruTables)doc.mineruTables=keep});
 });
 selector.onchange=changeTable;col.onchange=preview;changeTable()
}
function importReview(s){
 if(s.stack.length||s.journal.length){
   if(!confirm('导入成功后将替换本表当前记录。需要保留时请先取消并导出。是否继续？'))return
 }
 openingRecipe=s;$('recipe').value='';$('recipe').click()
}
$('recipe').onchange=async e=>{
 const f=e.target.files[0],s=openingRecipe;
 if(!f||!s)return;
 try{
   if(f.size>4000000)throw Error('记录文件过大。');
   const obj=JSON.parse(await f.text());
   if(labState()!==s||!$('lab').open)throw Error('当前文档已更换。');
   const fresh=EvidenceLab.restore(s,obj);
   Object.assign(s,fresh);syncLab();logPanel(s);
   $('labMsg').textContent='已按本表重验并恢复 '+s.stack.length+' 条策略。';
   if(task==='verify'&&$('draft').value.trim())rerun($('draft').value)
 }catch(err){$('labMsg').textContent='未导入。'+err.message}
};
function suggestRow(s,v,b,selector){
 if(!(local&&base===BRIDGE&&docId&&s.table.extracted))return;
 const askModel=makeButton(b,'suggestRow','让已连接的模型建议行名','link',async()=>{
   const doc=docId,ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),105000);
   const rows=Object.keys(s.table.values);
   askModel.disabled=true;$('labMsg').textContent='模型正在匹配行名…';
   try{
      const ans=await jsonPost(BRIDGE+'/link',{document_id:doc,page:s.table.page,rows,alias:v.unmatched},ctrl.signal);
      if(labState()!==s||docId!==doc||!selector.isConnected)return;
      if(ans.document_id!==doc||!Number.isInteger(ans.id)||ans.id<1||ans.id>rows.length||
         EvidenceLab.canon(v.unmatched)!==EvidenceLab.canon(rows[ans.id-1])){
           $('labMsg').textContent='没有通过格式检查的候选，保留原判。';return
      }
      selector.value=rows[ans.id-1];$('labMsg').textContent='模型建议 '+selector.value+'，请对照原表确认。'
   }catch(e){if(selector.isConnected)$('labMsg').textContent='未取得建议。'+e.message}
   finally{clearTimeout(timer);askModel.disabled=false}
 });
}
