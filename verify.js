/* On-device sentence retrieval. Overlap alone never authorizes support. */
const PaperSearch=(()=>{
 const clean=s=>s.normalize('NFC').replace(/[\u00ad\u200b]/g,'').replace(/\s+/g,' ').replace(/\s+([,.;:!?。！？])/g,'$1').trim();
 const plain=s=>clean(s).replace(/[.。]$/,'');
 const stop=new Set('the this that which and with into have has from for are was were its our these their than can'.split(' '));
 function tokens(s){
   const words=new Set();
   for(const x of s.toLowerCase().match(/\p{Script=Han}+|[a-zà-žα-ωа-я]+|\d+(?:\.\d+)?/gu)||[]){
     if(/\p{Script=Han}/u.test(x)){for(let i=1;i<x.length;i++)words.add(x.slice(i-1,i+1))}
     else if(!stop.has(x)&&(x.length>1||/\d/.test(x)))words.add(x)
   }
   return words
 }
 async function search(doc,text,signal,progress){
   const terms=tokens(text),freq=new Map(),hits=[],target=plain(text);
   const table=/^(?:Table|表)\s*(\d+)\b/i.exec(text);
   let total=0;
   for(let n=1;n<=doc.pdf.numPages;n++){
     signal.throwIfAborted();
     progress(n);
     const page=await doc.pdf.getPage(n),content=await page.getTextContent();
     signal.throwIfAborted();
     if(table&&!doc.tables.has(n))doc.tables.set(n,TableReader.extract(TableReader.geometry(content,page.getViewport({scale:1}),n)));
     const raw=content.items.map(x=>x.str||'').join(' ');
     const sentences=clean(raw).split(/(?<=[.!?])\s+|(?<=[。！？])/u);
     for(const sentence of sentences){
       if(sentence.length<5)continue;
       total++;
       const shared=[...tokens(sentence)].filter(x=>terms.has(x));
       for(const x of shared)freq.set(x,1+(freq.get(x)||0));
       const exact=target.length>=15&&terms.size>=3&&plain(sentence)===target&&/[.。]$/.test(sentence)&&!/[?!？！]/.test(text);
       if(shared.length||exact)hits.push({page:n,sentence,shared,exact})
     }
   }
   for(const h of hits){
     h.score=h.shared.reduce((a,x)=>a+Math.log(1+total/freq.get(x)),0)/(1+h.sentence.length/650);
   }
   hits.sort((a,b)=>b.exact-a.exact||b.score-a.score);
   return {hits:hits.slice(0,3),table:table?+table[1]:null,total}
 }
 return {search}
})();
async function verifyDocument(text){
 clear();
 const doc=local,j=job=new AbortController(),out=$('result');
 $('send').disabled=true;
 try{
   const {hits,table,total}=await PaperSearch.search(doc,text,j.signal,n=>{
     $('notice').textContent='正在本机检索第 '+n+' / '+doc.pdf.numPages+' 页…'
   });
   if(j!==job||doc!==local)return;
   $('notice').textContent='';
   const found=table?[...(doc.mineruTables||[]),...[...doc.tables.values()].flat()].filter(t=>t.table===table):[];
   const candidates=found.some(t=>t.mineru)?found.filter(t=>t.mineru):found;
   if(candidates.length&&/比|至少|百分点/.test(text)){
     add(out,'div','已找到 Table '+table+'。请对照原文确认指标和单位，确认后自动核算。','box');
     makeButton(out,'checkColumn','核对原表','primary',()=>selectTable(candidates,candidates[0].page));
     selectTable(candidates,candidates[0].page);
     return
   }
   const exact=hits[0]?.exact;
   const box=add(out,'div','','pcAnswer '+(exact?'':'gap'));
   add(box,'b',exact?'原文逐句匹配':'证据不足');
   add(box,'div',exact?'这句话出现在原文中。引用前请核对上下文、适用条件及原作者归属。':
      !total?'未读到可检索的文字。扫描件可尝试本机 MinerU 解析表格。':
      hits.length?'下方按关键词列出可能相关的原句。改写、翻译或推论需要模型或人工复核。':'未检索到相同关键词。尝试使用论文中的术语或连接模型。');
   for(const [i,h] of hits.entries()){
     const d=add(out,'details','','pcCell');d.open=i===0;
     add(d,'summary','第 '+h.page+' 页 · '+(h.exact?'逐句匹配':'候选原文 '+(i+1)));
     const start=Math.max(0,h.sentence.toLowerCase().indexOf(h.shared[0]||'')-130);
     add(d,'div',(start?'…':'')+h.sentence.slice(start,start+680)+(h.sentence.length>start+680?'…':''),'pcTrace');
     add(d,'button','定位原页 ↗','link',()=>render(h.page))
   }
   if(hits.length)render(hits[0].page);
   if(!exact)makeButton(out,'goTables','核对表格中的数字','primary',()=>chooseTable(hits[0]?.page));
   if(!exact&&!base)info(out,'全文语义复核可使用本机服务。浏览器检索不上传 PDF。')
 }catch(e){
   if(job===j)$('notice').textContent='检索未完成，请检查文件或尝试选择表格。'
 }finally{if(job===j){job=null;$('send').disabled=!ready()}}
}
