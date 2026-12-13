/* The document object owns parsed tables and aborts stale UI work on replacement. */
let mineruAvailable = false;

async function receiveMineru(input, doc, signal, pageOffset=0) {
  const records = MinerUTables.records(input,doc.pdf.numPages,doc.scope,pageOffset);
  if (!records.length) throw Error('该结果没有可定位的编号表格。请确认 JSON 和所选 PDF 对应。');
  const result = [];
  const sheets = new Map();
  for (const record of records) {
    signal.throwIfAborted();
    if (!sheets.has(record.page)) {
      const page = await doc.pdf.getPage(record.page);
      const content = await page.getTextContent();
      sheets.set(record.page,TableReader.geometry(content,page.getViewport({scale:1}),record.page));
    }
    const candidate = MinerUTables.locate(record,sheets.get(record.page));
    if (!candidate) continue;
    const anchors = candidate.columns.some(col => Object.keys(col.boxes).length >= 2);
    const keyed = input?.format === 'PaperClaim-MinerU-v1';
    if (!keyed && !anchors && !candidate.captionMatches) continue;
    result.push({...candidate,mineru:true});
  }
  signal.throwIfAborted();
  if (!result.length) throw Error('没有找到能与当前 PDF 对齐的可核算列。请检查是否选错文件、PDF 起始页或表格单位。');
  doc.mineruTables = result;
  return result;
}

async function mineruJob(doc, load, message, pageOffset=0) {
  if (local !== doc || scanJob) return;
  const controller = new AbortController();
  const ticket = scanJob = {controller};
  $('scan').textContent = '取消识别';
  $('scanStatus').textContent = message;
  $('runMineru').disabled = $('importMineru').disabled = true;
  const timer = setTimeout(() => controller.abort(),315000);
  try {
    const input = await load(controller.signal);
    if (local !== doc || scanJob !== ticket) return;
    $('scanStatus').textContent = '正在与 PDF 页码、表题和单元格对齐…';
    const tables = await receiveMineru(input,doc,controller.signal,pageOffset);
    if (local !== doc || scanJob !== ticket) return;
    $('scanStatus').textContent = 'MinerU 返回 '+tables.length+' 张可选表。请核对指标列和单位。';
    selectTable(tables,doc.page);
  } catch (e) {
    if (local === doc && scanJob === ticket)
      $('scanStatus').textContent = controller.signal.aborted ? '已停止等待 MinerU。' : e.message;
  } finally {
    clearTimeout(timer);
    if (scanJob === ticket) {
      scanJob = null;
      $('scan').textContent = '识别并选择表格';
      $('runMineru').disabled = $('importMineru').disabled = false;
    }
  }
}

on('importMineru', () => {
  if (!local || scanJob) return;
  const source = openLab('导入 MinerU 表格结果','解析来源');
  info(source,'选择同一 PDF 的 content_list 或 content_list_v2 JSON。整篇解析保留第 1 页。只解析了几页时，请填写该批在原 PDF 中的起始页。');
  const label = add(source,'label','原 PDF 起始页 ');
  const start = add(label,'input','');
  start.id = 'mineruStart';start.type = 'number';start.min = '1';start.max = String(local.pdf.numPages);start.value = '1';
  const doc = local;
  makeButton(source,'chooseMineruFile','选择 JSON','primary',() => {
    const page = Number(start.value);
    if (local !== doc || !Number.isInteger(page) || page < 1 || page > doc.pdf.numPages) {
      $('labMsg').textContent = '请输入原 PDF 的有效起始页。';
      return;
    }
    const pick = $('mineruFile');
    pick.value = '';
    pick.onchange = () => {
      const file = pick.files[0];
      if (!file || local !== doc) return;
      $('lab').close();
      mineruJob(doc,async () => {
        if (file.size > 20*1024*1024) throw Error('JSON 必须小于或等于 20 MiB。');
        try { return JSON.parse(await file.text()); }
        catch { throw Error('文件不是有效的 JSON。'); }
      },'正在读取 MinerU 结果…',page-1);
    };
    pick.click();
  });
});

on('runMineru', () => {
  if (!local || !mineruAvailable || scanJob) return;
  const doc = local;
  if (!doc.scope) {
    $('scanStatus').textContent = '当前页面无法计算 PDF 摘要，请从本机服务地址打开。';
    return;
  }
  const source = openLab('选择 MinerU 解析范围','本机解析');
  info(source,'PDF 交给本机 MinerU。单页解析更快，适合已经知道表格页码的情况。');
  function run(page) {
    if(local!==doc)return;
    $('lab').close();
    mineruJob(doc,async signal => {
      const headers = {'Content-Type':'application/pdf'};
      if (page !== null) headers['X-PaperClaim-Page'] = String(page);
      const response = await fetch(BRIDGE+'/mineru',{method:'POST',headers,
        body:doc.file,signal,credentials:'omit',redirect:'error'});
      const body = await response.json();
      if (!response.ok) throw Error(body.error || '本机 MinerU 未返回结果。');
      return body;
    },'本机 MinerU 正在解析 '+(page===null?'PDF 前 80 页':'第 '+page+' 页')+'。首次加载模型可能需要一些时间。');
  }
  const actions = line(source);
  makeButton(actions,'parseCurrent','只解析第 '+doc.page+' 页','primary',()=>run(doc.page));
  makeButton(actions,'parseAll','解析前 '+Math.min(doc.pdf.numPages,80)+' 页','',()=>run(null));
});
