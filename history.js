/* Descriptive replay only. Readers may inspect the threshold, never publish it. */
on('pcStudy',()=>{
 const b=openLab('哪些题值得请 Qwen 补查？','实验记录　/　历史回放');
 info(b,'三篇论文，60 条主张，使用旧多表候选和已保存的 9B 输出。按论文轮流留出，决策分数来自重拟合的小模型。只作试算，不改变核查策略。');
 const select=add(b,'select','');select.id='strategy';select.setAttribute('aria-label','历史比较方式');
 for(const [k,n] of Object.entries({threshold:'规则优先 · 由决策小模型选择补查',rules:'只用规则',always_qwen:'全部交给 Qwen 9B 链接',fixed:'固定顺序搜索 · 四次预算',adaptive:'按历史表现搜索 · 四次预算'}))add(select,'option',n).value=k;
 const controls=add(b,'div','');
 const head=line(controls);add(head,'b','补查门槛');const badge=tag(head,'0.50');
 const slider=add(controls,'input','');slider.id='cutoff';slider.type='range';slider.min=0;slider.max=100;slider.step=1;slider.value=50;slider.setAttribute('aria-label','补查分数门槛');
 info(controls,'分数达到门槛才补查。移到 0 可查看规则缺链接就调用模型的效果。');
 const panel=add(b,'div','','pcCols'),desc=add(b,'div','','pcSmall');
 const detail=add(b,'details','','pcCell');
 add(detail,'summary','具体错例　');
 const cases=add(detail,'div','');
 const note=add(b,'div','','pcNote');
 const draw=()=>{
   panel.replaceChildren();cases.replaceChildren();
   const key=select.value,threshold=Number(slider.value)/100;
   controls.hidden=key!=='threshold';badge.textContent=threshold.toFixed(2);
   const rows=PC_REPLAY.map(r=>{
      const route=key==='threshold'?(r.free&&r.score>=threshold?'always_qwen':'rules'):key;
      return {...r,chosen:r.arms[route]};
   });
   const hit=rows.filter(r=>r.chosen.joint).length;
   const evidence=rows.filter(r=>r.truth!=='证据不足'&&r.chosen.evidence).length;
   const fs=rows.filter(r=>r.truth!=='支持'&&r.chosen.label==='支持');
   const calls=rows.filter(r=>r.chosen.called).length;
   for(const [name,value] of [['结论与证据均正确',hit+' / 60'],['可判题证据正确',evidence+' / 47'],['错误支持',fs.length+' / 33'],['等效 9B 调用',calls+' / 60']]){
      const p=add(panel,'div','');add(p,'span',name);add(p,'b',value)
   }
   desc.textContent='相对纯规则，新增答对 '+rows.filter(r=>r.chosen.joint&&!r.arms.rules.joint).length+' 题，原本答对又丢掉 '+rows.filter(r=>!r.chosen.joint&&r.arms.rules.joint).length+' 题。';
   const wrong=rows.filter(r=>!r.chosen.joint);
   for(const row of [...fs,...wrong.filter(r=>!fs.includes(r))]){
     const c=add(cases,'div','','pcTrace');
     add(c,'b',row.id+'　'+(row.chosen.called?'Qwen 补查':'规则')+' · '+row.chosen.label+' / 参考 '+row.truth);
     add(c,'div',row.text);
     if(row.chosen.label===row.truth)info(c,'结论一致，但证据位置或角色不匹配。');
     if(row.free)info(c,'补查分数 '+row.score.toFixed(3));
   }
   note.textContent=key==='adaptive'||key==='fixed'?'两种搜索在三折中尝试了相同的四个候选，逐题选择相同。不能据此推断自改进带来额外收益。':'判对缺证也计为正确。错误支持的分母是 33 条不支持或缺证题。分数只用于排序，并非校准后的可信度。';
 };
 slider.oninput=draw;select.onchange=draw;draw()
});
