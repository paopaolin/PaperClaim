/* Extract conservative single-line numeric columns from position-bearing text.
   No OCR, no guessed missing cells, and no unit inferred from value magnitude. */
const TableReader=(()=>{
  const lab=typeof module!=='undefined'&&module.exports?require('./engine.js'):EvidenceLab;
  const tidy=x=>x.normalize('NFKC').replace(/\s+/g,' ').trim();
  const number=x=>lab.value(x.replace(/\s*%$/,''));
  const title=/^(?:Table|表)\s*(\d{1,3})(?:\s*[:.：]|\s+|$)/i;
  const center=x=>x.x+x.w/2;
  function geometry(content,vp,page){
    if(vp.rotation!==0||!vp.transform)return null;
    const items=[];
    for(const x of content.items){
      if(!x.str?.trim()||!x.transform||x.transform[0]<=0||Math.abs(x.transform[1])>.01)continue;
      const [, , , ,dx,dy]=vp.transform;
      items.push([x.str,dx+x.transform[4]*vp.transform[0],dy+x.transform[5]*vp.transform[3],
        x.width*Math.abs(vp.transform[0]),x.height*Math.abs(vp.transform[3])])
    }
    return {page,w:vp.width,h:vp.height,items}
  }
  function extract(sheet){
    if(!sheet||!sheet.w||!sheet.h||sheet.items.length>15000)return [];
    const lines=[];
    for(const item of sheet.items.map(([s,x,y,w,h])=>({s:tidy(s),x,y,w,h})).filter(t=>t.s&&t.w>0&&t.h>0).sort((a,b)=>a.y-b.y||a.x-b.x)){
      let line=lines.at(-1);
      if(!line||item.y-line.y>Math.max(1.2,item.h*.23)){
        line={y:item.y,parts:[]};lines.push(line);
      }
      line.parts.push(item);
    }
    for(const line of lines){
      line.parts.sort((a,b)=>a.x-b.x);
      line.text=line.parts.map(x=>x.s).join(' ');
    }
    const tables=[];
    const box=cell=>[cell.x/sheet.w,(cell.y-cell.h)/sheet.h,cell.w/sheet.w,cell.h/sheet.h];
    for(let i=0;i<lines.length;i++){
      const match=lines[i].text.match(title);
      if(!match||+match[1]<1)continue;
      const section=[];
      for(let k=i+1;k<lines.length&&section.length<95;k++){
        if(title.test(lines[k].text)||lines[k].y-lines[k-1].y>52)break;
        section.push(lines[k])
      }
      const parseRow=line=>{
        const parts=line.parts,at=parts.findIndex(p=>number(p.s));
        if(at<1||at>6||parts.length-at>32||!parts.slice(at).every(p=>number(p.s)))return null;
        const name=parts.slice(0,at).map(p=>p.s).join(' ');
        if(!lab.token(name))return null;
        return {name,y:line.y,cells:parts.slice(at)}
      };
      const begin=section.findIndex(line=>parseRow(line));
      if(begin<1||begin>14)continue;
      const rows=[];
      for(const line of section.slice(begin)){
        const row=parseRow(line);
        if(!row||rows.length&&row.y-rows.at(-1).y>2.4*row.cells[0].h)break;
        if(rows.length&&(row.cells.length!==rows[0].cells.length||
          row.cells.some((c,j)=>Math.abs(center(c)-center(rows[0].cells[j]))>Math.max(5,c.h*.72))))break;
        rows.push(row);
      }
      if(rows.length<2||rows.length>80||new Set(rows.map(x=>lab.canon(x.name))).size!==rows.length)continue;
      if(/^(?:epochs?|steps?|runs?|folds?|seeds?|轮次|步数)$/i.test(rows[0].name)&&
         rows[0].cells.every(c=>/^\d+$/.test(c.s)))continue;
      // Some publishers place captions below a table. Between two such tables
      // the previous caption is liable to be misread as the next table's title.
      const previous=lines[i-1],below=lines[i+1+begin+rows.length];
      const dataBefore=previous&&lines[i].y-previous.y<38&&
        /(?:^|\s)\d+(?:\.\d+)?%?\s+\d+(?:\.\d+)?%?$/.test(previous.text);
      const otherCaption=below&&title.test(below.text)&&below.y-rows.at(-1).y<38;
      if(dataBefore&&otherCaption)continue;
      const percent=/%|\bpercent(?:age)?\b|百分比/i.test(lines[i].text)||rows.every(r=>r.cells.every(c=>/%$/.test(c.s)));
      // A 0–1 scale without units might be a ratio or a hyperparameter.
      if(!percent&&rows.every(r=>r.cells.every(c=>Number(c.s)<=1)))continue;
      const headers=section.slice(0,begin).reverse().filter(h=>rows[0].y-h.y<3.6*rows[0].cells[0].h);
      const columns=[];
      for(const [j,c] of rows[0].cells.entries()){
        const mid=center(c);
        const near=Math.min(j?mid-center(rows[0].cells[j-1]):Infinity,
          j+1<rows[0].cells.length?center(rows[0].cells[j+1])-mid:Infinity);
        if(headers[0]?.parts.some(p=>number(p.s)&&Math.abs(center(p)-mid)<Math.min(near*.42,c.h*1.35)))continue;
        const head=headers.flatMap(l=>l.parts.filter(p=>p.s.length<=32&&!number(p.s)&&p.w<=near*1.22&&Math.abs(center(p)-mid)<Math.min(near*.42,c.h*1.35))
          .sort((a,b)=>Math.abs(center(a)-mid)-Math.abs(center(b)-mid)))[0];
        if(!head)continue;
        const values=Object.fromEntries(rows.map(r=>[r.name,r.cells[j].s.replace(/\s*%$/,'')]));
        const boxes=Object.fromEntries(rows.map(r=>[r.name,box(r.cells[j])]));
        columns.push({metric:head.s,values,boxes,header:box(head)});
      }
      const unique=columns.filter(c=>columns.filter(o=>o.metric===c.metric).length===1);
      if(!unique.length)continue;
      const ink=lines.slice(i,i+1+begin+rows.length).flatMap(l=>l.parts);
      const region=[Math.max(0,(Math.min(...ink.map(p=>p.x))-6)/sheet.w),
                    Math.max(0,(Math.min(...ink.map(p=>p.y-p.h))-5)/sheet.h),
                    Math.min(1,(Math.max(...ink.map(p=>p.x+p.w))+6)/sheet.w),
                    Math.min(1,(rows.at(-1).y+9)/sheet.h)];
      tables.push({table:+match[1],page:sheet.page,caption:lines[i].text.slice(0,180),columns:unique,percent,region})
    }
    return tables.filter(t=>tables.filter(o=>o.table===t.table).length===1)
  }
  return {geometry,extract};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=TableReader;
