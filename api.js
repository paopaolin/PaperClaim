// The Kit's two protocols remain separate. No model token enters the page.
const BRIDGE='http://127.0.0.1:8765/local';
const question='DocBench 上，RAGAnything 的 Overall 准确率比 LightRAG 高多少？';
async function jsonPost(url,data,signal){
 const res=await fetch(url,{method:'POST',signal,credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(!res.ok)throw Error((res.json?(await res.json().catch(()=>({}))).error:null)||'HTTP '+res.status);
 if(res.status===202)throw Error('文档未就绪');
 return res.json()
}
async function request(base,task,text,signal){
 if(!base){
  if(task==='ask') return text===question?{answer:'RAGAnything 为 63.4%，LightRAG 为 58.4%，相差 5.0 个百分点。',evidence:cards[0].verdict.evidence}:null;
  return null
 }
 const wanted=docId;
 const raw=await jsonPost(base+'/'+task,{document_id:wanted,[task==='ask'?'question':'claim']:text},signal);
 if((base===BRIDGE||raw?.document_id!=null)&&raw?.document_id!==wanted)throw Error('论文 ID 不符');
 const v=raw?.verdict??raw;
 if(task==='ask'?typeof v?.answer!=='string'||!v.answer.trim():!['支持','不支持','证据不足'].includes(v?.status)||typeof v.reason!=='string'||!v.reason.trim())throw Error('响应格式不匹配');
 if(v.evidence?.page!=null&&(!Number.isInteger(v.evidence.page)||v.evidence.page<1||
         (typeof local!=='undefined'&&local&&v.evidence.page>local.pdf.numPages)))throw Error('证据页超出当前 PDF 范围');
 if(task==='verify'){
   if(v.status!=='证据不足'&&!v.evidence?.page)
     return {status:'证据不足',reason:'服务未返回可定位的页码，请核对原文。',review:true};
   if(v.status!=='证据不足'&&(/(?:table\s*\d+|表\s*\d+|百分点|%|至少[高低]|[高低]于|[高低]\s*\d+|相对(?:增长|下降)|准确率|均分|\boverall\b|\d+(?:\.\d+)?\s*(?:倍|分|个))/i.test(text.normalize('NFKC'))||/\d/.test(v.reason.normalize('NFKC'))))
     return {status:'证据不足',reason:'涉及表格或数值，请确认指标列后按原始单元格核算。',review:true,requires_table:true,evidence:v.evidence};
   return {...v,review:true}
 }
 return v
}
async function uploadDocument(endpoint,file,signal){
 let data;
 if(endpoint===BRIDGE){
  const pages=[],pdf=local.pdf;
  for(let i=1;i<=pdf.numPages;i++){
   signal?.throwIfAborted();
   const page=await pdf.getPage(i);
   pages.push((await page.getTextContent()).items.map(t=>t.str).join(' '));
  }
  signal?.throwIfAborted();data=await jsonPost(endpoint+'/documents',{pages},signal)
 }else{
  const body=new FormData();body.append('file',file,file.name);
  const r=await fetch(endpoint+'/documents',{method:'POST',body,signal,credentials:'omit',redirect:'error'});
  if(!r.ok)throw Error('HTTP '+r.status);
  if(r.status===202)throw Error('文档未就绪');
  data=await r.json()
 }
 if(!['ready','completed',undefined].includes(data?.status))throw Error('文档未就绪，请使用同步返回的服务');
 if(typeof data?.document_id!=='string'||!data.document_id.trim())throw Error('缺少 document_id');
 return data.document_id;
}
