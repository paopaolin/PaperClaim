// Narrow renderer for REPORT.md, with page breaks at horizontal rules.
const {chromium}=require(process.env.PC_PLAYWRIGHT||'playwright');
const path=require('node:path'),fs=require('node:fs'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),url='https://github.com/paopaolin/PaperClaim';
const source=fs.readFileSync(path.join(root,'REPORT.md'),'utf8');
const rubrics=['案例与结论','原文解析','候选链接','决策与迭代','演示与分工'];
const prose=s=>s.replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\[(.+?)\]\((.*?)\)/g,(_,label,href)=>
 '<a href="'+(href.startsWith('https://')?href:url+(href.endsWith('/')?'/tree/':'/blob/')+'main/'+href)+'">'+label+'</a>');
function part(s,k){
 let table=false,html='',n=0;
 for(const line of s.trim().split('\n')){
  if(line.startsWith('|')){
   if(/^\|[-:| ]+$/.test(line))continue;
   if(!table){html+='<table>';table=true;n=0}
   const row=line.slice(1,-1).split('|').map(c=>'<td>'+c.trim()+'</td>').join('');
   html+='<tr class="'+((k===1&&n===8||k===2&&n===8||k===3&&n===2||k===0&&n===2)?'key':'')+'">'+row+'</tr>';n++;
   continue
  }
  if(table){html+='</table>';table=false}
  if(!line)continue;
  const m=line.match(/^!\[(.*?)\]\((.*)\)$/);
  if(m){html+='<figure><img src="'+m[2]+'"><figcaption>'+m[1]+'</figcaption></figure>';continue}
  const tag=line.startsWith('### ')?'h3':line.startsWith('## ')?'h2':line.startsWith('# ')?'h1':line.startsWith('> ')?'blockquote':line.startsWith('- ')?'li':'p';
  html+='<'+tag+'>'+prose(line.replace(/^(?:#{1,3}|>|-) /,''))+'</'+tag+'>'
 }
 return '<section class="p'+k+'"><header><span><i>✓</i> PaperClaim</span><b>RESEARCH　/　01　　 '+rubrics[k]+'</b></header><article>'+html+'</article><footer><a href="'+url+'">github.com/paopaolin/PaperClaim</a><span>2026.12.13　　 0'+(k+1)+'　/　05</span></footer></section>'
}
const css=String.raw`@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font:14.2px/1.62 "PingFang SC","Arial",sans-serif;color:#203840}section{width:210mm;height:296.8mm;padding:13mm 15mm;position:relative;break-after:page;--green:#00776a}section:last-child{break-after:auto}header,footer{display:flex;justify-content:space-between;align-items:center}header{border-bottom:1px solid #a9c8c3;padding-bottom:11px;margin-bottom:23px;color:var(--green);letter-spacing:.5px;font-size:12px}header span{font:700 22px Georgia;color:#12373c;letter-spacing:0}i{font:700 19px Arial;background:var(--green);border-radius:6px;color:white;display:inline-block;width:26px;text-align:center;padding:2px}footer{position:absolute;bottom:10mm;left:15mm;right:15mm;font:12px Arial;color:#42646a;border-top:1px solid #cdddd9;padding-top:10px}h1,h2,h3{color:#123b42;line-height:1.35;margin:0 0 14px;letter-spacing:-.3px}h1{font-size:30px}h2{font-size:26px}h3,.p0 h2{font-size:18px;color:#026a60;margin:18px 0 7px}p{margin:8px 0}li{margin:6px 0;list-style-position:inside}li::marker{color:var(--green)}a{color:#067567;text-decoration:none;font-weight:500}table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums;margin:15px 0}td{padding:6px 9px;border-bottom:1px solid #dbe8e5;text-align:right}td:first-child{text-align:left;white-space:nowrap}tr:first-child{background:#123c43;color:white;font-weight:600}tr.key{background:#dff3ec;color:#006359;font-weight:700}.p4 td{text-align:left;padding:11px}blockquote{background:#eaf6f3;border-left:4px solid var(--green);margin:15px 0;padding:13px 16px;color:#13554e;font-weight:500}figure{margin:12px auto 0;text-align:center}img{border:1px solid #dce7e4;max-height:420px;max-width:100%}figcaption{font-size:12px;color:#5f757b}.p0 article>p:first-of-type{color:#496766;font-size:13px}.p4 p{margin:10px 0}`;
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const p=await browser.newPage();
 await p.goto(pathToFileURL(path.join(root,'REPORT.md')).href);
 await p.setContent('<html lang="zh-CN"><meta charset="utf-8"><title>PaperClaim · 研究报告 v1</title><style>'+css+'</style>'+source.split(/\n---\n/).map(part).join('')+'</html>');
 const sizes=await p.evaluate(async()=>{
   await document.fonts.ready;
   if(!document.querySelector('img').naturalWidth)throw Error('Missing screenshot');
   return [...document.querySelectorAll('section')].map(el=>{
     const article=el.querySelector('article'),limit=el.querySelector('footer').getBoundingClientRect().top-18;
     let size=14.2;
     while(article.getBoundingClientRect().bottom>limit&&size>12){
       size-=.2;article.style.fontSize=size+'px';
     }
     return [size,Math.round(limit-article.getBoundingClientRect().bottom)]
   })
 });
 console.log(sizes);
 if(sizes.length!==5||sizes.some(x=>x[1]<0))throw Error('Check page overflow');
 await p.pdf({path:path.join(root,'docs','report-v1.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true});
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
