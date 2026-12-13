// Included in the hosted build only. On slow links retry just the missed pieces.
// File names come from build.py. No user input enters the requests.
async function fetchReader(manifest){
 const work=manifest.flatMap(m=>m.parts.map((name,i)=>({m,name,i})));
 let pending=0,done=0;
 const status=$('filemsg');
 function show(){if(!local)status.textContent='正在加载阅读组件 '+done+' / '+work.length+'，论文保留在浏览器内。'}
 async function load(){
  while(pending<work.length){
   const {m,name,i}=work[pending++];
   for(let attempt=0;attempt<3;attempt++){
    try{
     const r=await fetch('./reader/'+name+(attempt?'?retry='+attempt:''),{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(16000)});
     if(!r.ok)throw Error('reader');
     (m.bytes??=[])[i]=await r.arrayBuffer();
     done++;show();break
    }catch(err){if(attempt===2)throw err}
   }
  }
 }
 show();
 await Promise.all(Array.from({length:6},load));
 return Promise.all(manifest.map(async m=>{
   const data=await new Response(new Blob(m.bytes).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
   if(sha!==m.sha256)throw Error('reader integrity');
   return URL.createObjectURL(new Blob([data],{type:'text/javascript'}))
 }))
}
let readerReady;
async function engine(){
 if(lib)return lib;
 if(!readerReady)readerReady=(async()=>{
   let src='./pdf.min.mjs',worker=new URL('./pdf.worker.min.mjs',location.href).href;
   if(globalThis.isSecureContext&&globalThis.DecompressionStream&&AbortSignal.timeout){
     try{[src,worker]=await fetchReader(PC_ASSETS)}
     catch{$('filemsg').textContent='网络较慢，正在重试完整阅读组件。也可从仓库下载 docs/offline.html。'}
   }
   const m=await import(src);
   m.GlobalWorkerOptions.workerSrc=worker;return m
 })().catch(err=>{readerReady=null;throw err});
 return lib=await readerReady
}
