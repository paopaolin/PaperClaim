/* Convert MinerU assignments into candidates. Original PDF text supplies precise anchors when available. */
const MinerUTables = (() => {
  const numberLabel = /^(?:Table|表)\s*(\d{1,3})(?:\s*[:.：]|\s+|$)/i;
  const tidy = text => text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const compact = text => tidy(text).replace(/\s/g, '').toLowerCase();
  const fragments = xs => Array.isArray(xs)
    ? xs.map(x => typeof x === 'string' ? x : typeof x?.content === 'string' ? x.content : '').join(' ')
    : typeof xs === 'string' ? xs : '';
  function bboxRegion(box) {
    if (!Array.isArray(box) || box.length !== 4 || !box.every(x => Number.isFinite(x) && x >= 0 && x <= 1000)
        || box[2] <= box[0] || box[3] <= box[1]) return null;
    return box.map(x => x / 1000);
  }
  function records(input, pageCount, scope, pageOffset = 0) {
    if (input?.format === 'PaperClaim-MinerU-v1') {
      if (!scope || input.sha256 !== scope) throw Error('MinerU 结果的 PDF 摘要与当前文件不一致。');
      pageOffset = input.page_offset ?? 0;
      input = input.content_list;
    }
    if (!Array.isArray(input) || input.length > 100000 || !Number.isInteger(pageOffset) || pageOffset < 0)
      throw Error('请选择 MinerU 的 content_list 或 content_list_v2 JSON。');
    const candidates = [];
    const addRecord = (item, idx) => {
      if (item?.type !== 'table' || !Number.isInteger(idx)) return;
      const content = item.content || item;
      const caption = tidy(fragments(content.table_caption).replace(/<[^>]*>/g, ' '));
      const match = caption.match(numberLabel);
      const html = content.table_body ?? content.html;
      const page = idx + pageOffset + 1, region = bboxRegion(item.bbox);
      if (!match || +match[1] < 1 || page < 1 || page > pageCount || !region
          || typeof html !== 'string' || html.length > 250000) return;
      candidates.push({page, table: +match[1], caption, html, region});
    };
    if (input.length && Array.isArray(input[0])) {
      input.forEach((items, idx) => { if (Array.isArray(items)) items.forEach(item => addRecord(item, idx)); });
    } else {
      input.forEach(item => addRecord(item, item?.page_idx));
    }
    const seen = new Map();
    for (const t of candidates) {
      const key = t.page + '/' + t.table;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return candidates.filter(t => seen.get(t.page + '/' + t.table) === 1);
  }
  // A template has inert contents. No element or attribute from MinerU is added to the page.
  function grid(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const tables = template.content.querySelectorAll('table');
    if (tables.length !== 1) return [];
    const rows = [...tables[0].rows];
    if (rows.length < 3 || rows.length > 84) return [];
    const result = rows.map(() => []);
    for (const [i, row] of rows.entries()) {
      let j = 0;
      for (const cell of row.cells) {
        while (result[i][j]) j++;
        const rowSpan = cell.rowSpan, colSpan = cell.colSpan;
        if (!rowSpan || i + rowSpan > rows.length || j + colSpan > 40) return [];
        if (cell.querySelector('script,style,img,iframe,svg,object,embed,video,canvas')) return [];
        const ref = {text: tidy(cell.textContent), rowSpan, colSpan};
        for (let y = i; y < i + rowSpan; y++) {
          for (let x = j; x < j + colSpan; x++) {
            if (result[y][x]) return [];
            result[y][x] = ref;
          }
        }
        j += colSpan;
      }
    }
    return result;
  }
  function number(text) {
    const match = text.match(/^((?:0|[1-9]\d*)(?:\.\d{1,4})?)\s*(%)?$/);
    if (!match || !EvidenceLab.value(match[1])) return null;
    return {value: match[1], percent: !!match[2]};
  }
  const blank = /^(?:[-—–]|N\/A|NA|n\/a)?$/;
  function columns(rows, caption) {
    const firstData = rows.findIndex(row => row[0] && row[0].colSpan === 1
      && EvidenceLab.token(row[0].text) && row.slice(1).some(c => c && c.colSpan === 1 && number(c.text)));
    if (firstData < 1 || firstData > 6 || rows.length - firstData < 2) return [];
    const header = rows.slice(0, firstData), data = rows.slice(firstData);
    const width = Math.max(...rows.map(row => row.length));
    const output = [];
    for (let j = 1; j < width; j++) {
      const labels = [...new Set(header.map(row => row[j]?.text).filter(Boolean))];
      if (!labels.length || !header.at(-1)[j] || header.at(-1)[j].colSpan > 1) continue;
      const metric = labels.join(' / ');
      if (metric.length > 100 || metric.includes('比')) continue;
      const pairs = [];
      let percentCount = 0, invalid = false;
      for (const row of data) {
        const cell = row[j], label = row[0]?.text;
        if (!cell || blank.test(cell.text)) continue;
        const n = number(cell.text);
        if (!n || cell.colSpan !== 1 || cell.rowSpan !== 1 || row[0]?.rowSpan !== 1
            || row[0]?.colSpan !== 1 || !EvidenceLab.token(label)) {
          invalid = true;
          break;
        }
        percentCount += Number(n.percent);
        pairs.push([label, n.value]);
      }
      if (invalid || pairs.length < 2 || new Set(pairs.map(([k]) => EvidenceLab.canon(k))).size !== pairs.length
          || (percentCount !== 0 && percentCount !== pairs.length)) continue;
      // A percentage marker in a nearby explanatory clause may refer to something else.
      const percent = percentCount === pairs.length || /(?:\(\s*%\s*\)|百分比|（%）|accuracy\s+in\s+percent)/i.test(metric + ' ' + caption);
      output.push({metric, index: j, leaf: labels.at(-1), values: Object.fromEntries(pairs),
        unitHint: percent ? 'percent' : '', explicitPercent: percentCount === pairs.length});
    }
    return output.filter(c => output.filter(other => other.metric === c.metric).length === 1);
  }
  function makeLines(sheet, region) {
    const inside = ([,x,y,w,h]) => {
      const [l,t,r,b] = region;
      return (x+w/2)/sheet.w >= l-.013 && (x+w/2)/sheet.w <= r+.013
        && (y-h/2)/sheet.h >= t-.007 && (y-h/2)/sheet.h <= b+.007;
    };
    const items = sheet.items.filter(inside).sort((a,b) => a[2]-b[2] || a[1]-b[1]);
    const lines = [];
    for (const item of items) {
      const line = lines.at(-1);
      if (line && item[2] - line[0][2] <= Math.max(1.4,item[4]*.32)) line.push(item);
      else lines.push([item]);
    }
    return lines.map(line => line.sort((a,b) => a[1]-b[1]));
  }
  function rowAnchor(row, items, sheet) {
    // Match whole cell strings at text item boundaries, moving left to right.
    let start = 0;
    const positions = [];
    for (const [j, cell] of row.entries()) {
      const target = compact(cell?.text ?? '');
      if (!target || blank.test(target)) continue;
      let anchor;
      for (let i = start; i < items.length; i++) {
        let text = '';
        for (let k = i; k < items.length && k < i+12; k++) {
          text += compact(items[k][0]);
          if (!target.startsWith(text)) break;
          if (text === target) { anchor = [i,k]; break; }
        }
        if (anchor || j === 0) break;
      }
      if (!anchor) return null;
      const [i,k] = anchor;
      if (k > i && items[k][1] - items[i][1] > sheet.w*.24) return null;
      const [,x,y,,h] = items[i], [,lastX,,lastWidth] = items[k];
      positions[j] = [x/sheet.w,(y-h)/sheet.h,(lastX+lastWidth-x)/sheet.w,h/sheet.h];
      start = k+1;
    }
    return positions;
  }
  function locate(t, sheet) {
    const rows = grid(t.html);
    const options = columns(rows, t.caption);
    if (!options.length) return null;
    const lines = sheet ? makeLines(sheet, t.region) : [];
    const rowBoxes = new Map();
    if (sheet) {
      for (const row of rows) {
        const label = row[0]?.text;
        if (!label || rowBoxes.has(label) || !options.some(c => Object.hasOwn(c.values,label))) continue;
        const hits = lines.map(line => rowAnchor(row, line, sheet)).filter(Boolean);
        if (hits.length === 1) rowBoxes.set(label, hits[0]);
      }
    }
    // Make sure a bare imported result with a readable page refers to this PDF.
    const captionMatches = !!sheet && makeLines(sheet,[0,0,1,1]).some(line => {
      const m = tidy(line.map(i => i[0]).join(' ')).match(numberLabel);
      if (!m || +m[1] !== t.table) return false;
      const prefix = compact(t.caption.replace(numberLabel,'')).slice(0,18);
      return prefix.length >= 8 && compact(line.map(i => i[0]).join(' ')).includes(prefix);
    });
    return {...t, captionMatches, readable: !!sheet?.items.length,
      columns: options.map(({index,leaf,...option}) => {
        const boxes = {};
        for (const name of Object.keys(option.values)) {
          const box = rowBoxes.get(name)?.[index];
          if (box) Object.defineProperty(boxes, name, {value:box,enumerable:true});
        }
        const first = Object.values(boxes)[0];
        let header = null;
        if (first && sheet) {
          const found = lines.flat().filter(([s,x,y,w]) => compact(s) === compact(leaf)
            && y/sheet.h < first[1] && Math.abs((x+w/2)/sheet.w - (first[0]+first[2]/2)) < .024);
          if (found.length === 1) {
            const [,x,y,w,h] = found[0];
            header = [x/sheet.w,(y-h)/sheet.h,w/sheet.w,h/sheet.h];
          }
        }
        return {...option, boxes, header};
      })
    };
  }
  return {records, locate};
})();
