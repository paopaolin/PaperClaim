let lib,seq=0,paint=0,search=0,transfer,opened=false,loading;
function homeMode(){$('labLog').hidden=true;$('mode').textContent=base?'已配置 · '+new URL(base).host:'本地优先';$('reset').hidden=true}
function home(){
 if(local){cancelScan();job?.abort();job=null}
 $('home').hidden=false;$('work').hidden=true;$('back').hidden=!opened;$('filemsg').textContent='';homeMode()
}
function work(){
 seq++;opened=true;$('home').hidden=true;$('work').hidden=false;$('reset').hidden=false;
 $('reader').hidden=$('uploadPanel').hidden=!local;$('archive').hidden=!!local;
 $('name').textContent=local?local.file.name:'RAG-Anything';
 $('meta').textContent=local?local.pdf.numPages+' 页 · '+(local.file.size/1048576).toFixed(2)+' MB':'arXiv · 2510.12323v1';
 reset()
}
function disconnect(forget=false){
 if(forget&&local&&docId&&base===BRIDGE)jsonPost(BRIDGE+'/forget',{document_id:docId}).catch(()=>{});

 transfer?.abort();transfer=null;docId=null;
 $('upload').disabled=false;$('upload').hidden=false;
 $('uploadState').textContent=base?'仅本地预览。上传后可向 '+base+' 提问或核查。':'论文已在本地打开，可翻页和查找。连接模型服务后可上传并提问。';
 $('upload').textContent=base?'上传并启用问答':'配置模型接口'
}
function release(){
 clear();seq++;search++;paint++;loading?.destroy();loading=null;disconnect(true);
 if(local){cancelScan();URL.revokeObjectURL(local.url);local.pdf.destroy()}
 local=null;docId='2510.12323v1';$('paperView').replaceChildren();$('original').removeAttribute('href');$('query').value='';$('hits').textContent='';opened=false;
}
on('remove',()=>{release();base=preferred;reset();home()});on('replace',home);
on('back',()=>{seq++;loading?.destroy();loading=null;$('work').hidden=false;$('home').hidden=true;$('reset').hidden=false;const val=$('draft').value;start(task,val);if(local)render(local.page)});
on('sample',()=>{release();base='';work()});
on('drop',()=>$('pick').click());$('pick').onchange=e=>{loadFile(e.target.files);e.target.value=''};
for(const ev of ['dragover','drop'])window.addEventListener(ev,e=>e.preventDefault());
$('drop').ondragover=()=> $('drop').classList.add('over');
$('drop').ondragleave=()=> $('drop').classList.remove('over');
$('drop').ondrop=e=>{$('drop').ondragleave();loadFile(e.dataTransfer.files)};
async function engine(){
 if(!lib){
 const m=await import('./pdf.min.mjs');m.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',location.href).href;lib=m
 }
 return lib
}
async function loadFile(files){
 const id=++seq,file=files[0],msg=$('filemsg');loading?.destroy();loading=null;
 if(files.length!==1||!file.name.toLowerCase().endsWith('.pdf')){msg.textContent='请一次选择一份 PDF 文件。';return}
 msg.textContent='正在本地打开论文…';
 try{
 const sig=await file.slice(0,1024).text();if(!sig.includes('%PDF-'))throw Error('format');
 const m=await engine(),data=await file.arrayBuffer();if(seq!==id)return;
 const hash=globalThis.crypto?.subtle?await crypto.subtle.digest('SHA-256',data):null;
 const scope=hash?Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join(''):'';
 if(seq!==id)return;
 const handle=loading=m.getDocument({data,isEvalSupported:false,useWasm:false,useSystemFonts:true});
 const pdf=await handle.promise;if(seq!==id)return;
 loading=null;release();base=preferred;local={file,pdf,url:URL.createObjectURL(file),page:1,scale:1,scope,tables:new Map(),sessions:new Map(),useTable:false};docId=null;$('scanStatus').textContent='';
 $('original').href=local.url;$('num').max=pdf.numPages;$('total').textContent='/ '+pdf.numPages;work();disconnect();render(1)
 }catch(e){if(id===seq)msg.textContent=e.name==='PasswordException'?'文件已加密，请选择已解锁的 PDF。':'无法打开。请确认是完整 PDF，并使用新版 Chrome 或 Edge。'}
}
async function render(n){
 const a=local;if(!a)return;const id=++paint,box=$('paperView');
 n=a.page=Math.min(a.pdf.numPages,Math.max(1,Math.floor(n)||1));$('num').value=n;
 $('prev').disabled=n===1;$('next').disabled=n===a.pdf.numPages;$('fit').textContent=Math.round(a.scale*100)+'%';
 box.textContent='加载第 '+n+' 页…';
 try{
 const page=await a.pdf.getPage(n);if(id!==paint)return;
 const width=Math.max(250,box.clientWidth-26)*a.scale,unit=page.getViewport({scale:1});
 const vp=page.getViewport({scale:Math.min(width*1.8/unit.width,3800/Math.max(unit.width,unit.height))});
 const c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;c.style.width=width+'px';
 await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
 if(id===paint&&a===local){
   const layer=document.createElement('div');layer.className='pcCanvas';layer.style.width=width+'px';layer.append(c);
   box.replaceChildren(layer);box.scrollTo(0,0);paintMarks(true)
 }
 }catch{if(id===paint)box.textContent='该页无法显示，请点击“打开原件”。'}
}
on('prev',()=>render(local.page-1));on('next',()=>render(local.page+1));$('num').onchange=e=>render(+e.target.value);
for(const [key,d] of [['minus',-.25],['plus',.25],['fit',0]])on(key,()=>{local.scale=d?Math.max(.5,Math.min(3,local.scale+d)):1;render(local.page)});
on('find',async()=>{
 const a=local,id=++search,q=$('query').value.trim().toLowerCase(),msg=$('hits');if(!q){msg.textContent='请输入关键词';return}
 const start=a.page-1+(a.last===q?1:0);a.last=q;
 try{for(let i=0;i<a.pdf.numPages;i++){
 const n=(start+i)%a.pdf.numPages+1;msg.textContent='正在查找 '+n;
 const page=await a.pdf.getPage(n),data=await page.getTextContent();if(id!==search)return;
 if(data.items.map(t=>t.str).join(' ').toLowerCase().replace(/\s/g,'').includes(q.replace(/\s/g,''))){msg.textContent='第 '+n+' 页匹配';render(n);return}
 }msg.textContent='未找到可检索文字'}catch{if(id===search)msg.textContent='查找失败'}
});
$('query').onkeydown=e=>{if(e.key==='Enter')$('find').click()};
on('upload',async()=>{
 if(!base){$('settings').click();return}
 if(transfer){disconnect();return}
 if(!confirm(base===BRIDGE?(bridgeMode==='gguf'?'提取的论文文字将在本机暂存并由本机 GGUF 处理。确认继续？':'全文文字将在本机临时保存。提问或模型复核会向终端配置的模型服务发送输入和论文摘录，行名建议会发送别名和候选行名。确认继续？'):'将完整 PDF “'+local.file.name+'”发送到 '+base+'/documents。请确认你信任该服务并有权上传。'))return;
 const j=transfer=new AbortController(),timer=setTimeout(()=>j.abort(),120000);
 $('uploadState').textContent='正在上传并等待文档就绪…';$('upload').textContent='取消上传';
 try{const id=await uploadDocument(base,local.file,j.signal);if(transfer!==j)return;
 docId=id;$('uploadState').textContent='论文已就绪 · '+new URL(base).host;$('upload').hidden=true;start(task)
 }catch(e){if(transfer===j){$('uploadState').textContent='上传失败，仍可本地阅读。'+e.message;$('upload').textContent='重新上传'}}
 finally{clearTimeout(timer);if(transfer===j)transfer=null}
});

async function initBridge(){
 if(location.origin!=='http://127.0.0.1:8765')return;
 try{
   const r=await fetch(BRIDGE+'/status',{credentials:'omit',redirect:'error'});
   if(!r.ok)return;
   const state=await r.json();
   mineruAvailable=state.mineru===true;
   $('runMineru').hidden=!mineruAvailable;
   bridgeMode=state.mode;
   if(!['api','gguf'].includes(bridgeMode)||preferred||opened)return;
   preferred=base=BRIDGE;homeMode();
   $('mode').textContent=bridgeMode==='gguf'?'已连接本机模型':'已连接本机适配器'
 }catch{}
}
