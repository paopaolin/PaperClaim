const $=id=>document.getElementById(id),on=(id,f)=>$(id).onclick=f;
let local=null,docId='2510.12323v1',askDraft='';
let base='',preferred='',task='verify',saved=cards[0].claim,job,bridgeMode='';
function add(parent,tag,text,cls='',fn){
 const a=document.createElement(tag);a.textContent=text;a.className=cls;if(fn)a.onclick=fn;parent.append(a);return a;
}
$('pic').src=$('big').src=photo;
function source(show,msg='当前结果没有可定位的原表'){
 if(local)return;
 $('source').hidden=$('expand').hidden=!show;$('empty').hidden=show;$('empty').textContent=msg;$('page').textContent=show?'PDF 第 8 页 · Table 2':'';
}
function zoom(){ $('big').style.width='100%';$('scale').textContent='放大 2×';$('zoom').showModal()}
on('expand',zoom);on('pic',zoom);on('scale',()=>{const b=$('big');b.style.width=b.style.width==='100%'?'200%':'100%';$('scale').textContent=b.style.width==='100%'?'放大 2×':'还原'});
function ready(){
 return local?!!docId||(task==='verify'&&(!!labState()||!!$('draft').value.trim())):true
}
function clear(){
 job?.abort();job=null;$('result').replaceChildren();$('notice').textContent='';
 $('markA').hidden=$('markB').hidden=true;$('chart').parentElement.hidden=false;
 if(local){local.highlight=null;paintMarks()}
 $('send').disabled=!ready();
 $('send').textContent=task==='ask'?'发送问题  →':(labState()||local&&!docId)?'核查这句话  →':'提交模型复核  →';
 $('previous').hidden=true;source(!base,'提交后显示对应证据');
}
function start(t='verify',value){
 task=t;clear();const ask=t==='ask';
 $('mode').textContent=base?'接口模式 · '+new URL(base).host:'示例论文 · 本地';
 $('verify').className=ask?'':'on';$('ask').className=ask?'on':'';
 $('title').textContent=ask?'想了解论文里的什么？':'这句话，原论文支持吗？';
 $('sub').textContent=base?'当前文档为 RAG-Anything v1。':ask?'预写问答示例，可返回核查草稿。':'选择示例或输入定量比较。';
 $('samples').hidden=!!base||ask||!!local;
 if(local){
   $('mode').textContent=docId?'实时接口 · '+new URL(base).host:'本地阅读';
   $('sub').textContent=ask?'回答来自你连接的模型，请核对原文。':'输入主张检索原文，或指定表号、指标和两行核算数值。';
   $('draft').placeholder=ask?'输入关于当前论文的问题':'例如，方法 A 比方法 B 至少高 5 个百分点。';
   $('draft').value=ask?askDraft:saved;
 }else{
   $('draft').value=value??(ask?question:saved);
   if(!base)plot('RAGAnything','LightRAG');
 }
 $('send').disabled=!ready();syncLab()
}
$('draft').oninput=()=>{clear();if(task==='verify')saved=$('draft').value;else askDraft=$('draft').value};
on('verify',()=>start());on('ask',()=>start('ask'));on('first',()=>start('verify',saved=cards[0].claim));on('third',()=>start('verify',saved=cards[2].claim));
function reset(){askDraft='';saved=local?'':cards[0].claim;start('verify')}
on('reset',reset);
on('settings',()=>{$('url').value=base||preferred;$('warning').textContent='';$('config').showModal()});
function change(x){
 if(local)disconnect(true);
 preferred=base=x;$('config').close();
 if(local){disconnect();start(task)}else reset();
 if($('work').hidden)homeMode()
}
on('offline',()=>change(''));
on('connect',()=>{try{const u=new URL($('url').value.trim());if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))||u.username||u.password||u.search||u.hash)throw Error();change(u.href.replace(/\/+$/,''))}catch{$('warning').textContent='请使用 HTTPS 或本地 HTTP 地址，不含凭据或查询参数。'}});
function show(v,text){
 const out=$('result'),ask=task==='ask';
 if(!v){source(false,'未匹配到存档');add(out,'div','当前演示未收录这句话。草稿已保留，可返回示例。','box gray');add(out,'button','返回示例','link',()=>ask?start('ask'):reset());return}
 const e=v.evidence,match=!local&&Number(e?.page)===8&&String(e?.table_number)==='2';
 source(match);const box=add(out,'div','','box '+(v.status==='不支持'?'bad':v.status==='证据不足'?'gray':''));
 add(box,'b',ask?(base?'模型回答':'预写问答'):(v.review?'待复核 · ':'')+v.status);
 add(box,'div',ask?v.answer:v.reason);
 if(base&&!e?.page)info(box,'没有可定位的来源，不能直接作为引文。');
 if(e?.quote&&typeof e.quote==='string'){
   const d=add(out,'details','','pcCell');add(d,'summary','原文摘录 · 第 '+e.page+' 页');
   add(d,'div',e.quote,'pcTrace');info(d,base===BRIDGE&&e.quote_matched?'已匹配页内摘录，仍需核对上下文、行列和条件。':'服务返回的引文，请回到 PDF 核对。');
 }
 const ref=e?.page?'第 '+e.page+' 页'+(e.table_number?' · Table '+e.table_number:''):'';
 if(local&&e?.page)add(out,'button','定位原文 · '+ref,'link',()=>render(e.page));
 else if(match)add(out,'button','查看原表 · '+ref+' ↗','link',zoom);
 else if(ref)add(out,'p',ref+'（仅文字定位）');
 if(ask)add(out,'button','核查我的草稿','primary',()=>start());
 else if(local&&v.requires_table)makeButton(out,'modelTable','从原文选择表格并核算','primary',()=>chooseTable(e?.page));
}
on('send',async()=>{
 if(!ready())return;
 const text=$('draft').value.trim();if(!text){$('notice').textContent='请先输入内容';return}
 if(task==='verify'&&labState()){clear();resultCard(labState(),text);syncLab();return}
 if(local&&task==='verify'&&!docId)return verifyDocument(text);
 const j=job=new AbortController(),timer=setTimeout(()=>j.abort(),110000);
 $('send').disabled=true;$('result').replaceChildren();$('notice').textContent='正在读取…';source(false,'正在读取…');
 try{const v=await request(base,task,text,j.signal);if(job!==j)return;$('notice').textContent='';show(v,text)}
 catch(err){if(job!==j)return;source(false,'未收到有效结果');$('notice').textContent='请求失败，请检查地址、跨域设置或返回格式后重试。'+err.message}
 finally{clearTimeout(timer);if(job===j){job=null;$('send').disabled=!ready()}}
});
