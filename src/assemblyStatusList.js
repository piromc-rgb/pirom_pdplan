// Assembly Tree legend: double click a status row to list its PDs (status + latest work center), with PDF export.

const STATUS_META = {
  done: { short: 'Closed', label: 'Closed / Completed', color: '#5b21b6', bg: '#ede9fe' },
  active: { short: 'Active', label: 'Active (In Production)', color: '#166534', bg: '#dcfce7' },
  released: { short: 'Released', label: 'Released (Not Started)', color: '#854d0e', bg: '#fef9c3' },
  waiting: { short: 'Waiting', label: 'Waiting / Scheduled', color: '#991b1b', bg: '#fee2e2' }
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Latest work center of a PD: the operation running now, else the last completed one (plus the next one),
// else the first operation waiting to start. Operations are merged by step number from every source.
export function getLatestStation(state, pdId) {
  const steps = new Map();
  const put = (stepNum, name, machine, status) => {
    const n = Number(stepNum);
    if (!Number.isFinite(n)) return;
    const cur = steps.get(n) || { name: '', machine: '', status: '' };
    steps.set(n, { name: name || cur.name, machine: machine || cur.machine, status: status || cur.status });
  };
  // Weakest source first, the live Board last
  Object.values(state.dwgToPdMap || {}).forEach(info => {
    [info, ...(info?.candidates || [])].forEach(c => {
      if (c?.pdId === pdId) (c.operations || []).forEach(o => put(o.stepNum, o.name, o.machine, o.status));
    });
  });
  (state.planMaterials?.[pdId] || []).forEach(m => put(m.stepNum, m.operDesc, m.wc, m.operStatus));
  (state.workOrders || []).find(w => w.id === pdId)?.steps?.forEach(s => put(s.stepNum, s.name, s.machine, s.opStatus));
  (state.scheduledJobs || []).filter(j => (j.woId || j.id) === pdId)
    .forEach(j => put(j.stepNum, j.stepName || j.name, j.machine, j.status));
  // The imported Status Overview operation status wins
  Object.entries(state.pdOpStatusMap?.[pdId] || {}).forEach(([k, v]) => { if (/^\d+$/.test(k)) put(k, '', '', v); });

  const list = [...steps.entries()].sort((a, b) => a[0] - b[0]).map(([stepNum, s]) => ({ stepNum, ...s }));
  if (list.length === 0) return '-';
  const is = (s, ...names) => names.includes(String(s.status || '').trim().toLowerCase());
  const isDone = (s) => is(s, 'completed', 'complete');
  const text = (s) => {
    const wc = s.machine ? state.getMachineDisplayName(s.machine) : '';
    const op = s.name && s.name !== s.machine && !wc.includes(s.name) ? s.name : '';
    return `OP${s.stepNum} ${[wc, op].filter(Boolean).join(' · ')}`.trim();
  };

  const running = list.find(s => is(s, 'active', 'running', 'setup', 'paused'));
  if (running) return `กำลังทำ: ${text(running)}`;
  const lastDone = list.filter(isDone).pop();
  const next = list.find(s => !isDone(s) && (!lastDone || s.stepNum > lastDone.stepNum));
  if (!lastDone) return `รอเริ่ม: ${text(next || list[0])}`;
  return next ? `เสร็จ: ${text(lastDone)} → ถัดไป: ${text(next)}` : `เสร็จ: ${text(lastDone)}`;
}

function buildRows(state, nodes, status) {
  const unique = new Map();
  nodes.filter(n => n.visual === status).forEach(n => { if (!unique.has(n.id)) unique.set(n.id, n); });
  return [...unique.values()]
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(n => ({
      id: n.id,
      dwgNo: n.dwgNo || '-',
      partName: n.partName || '-',
      qty: n.qty ?? '-',
      station: getLatestStation(state, n.id)
    }));
}

// Table columns in order; `key` is the row field the column sorts by ('seq' = the original order)
const COLUMNS = [['#', 'seq'], ['PD', 'id'], ['Item / DWG No.', 'dwgNo'], ['Part Name', 'partName'], ['Qty', 'qty'], ['สถานะ', 'status'], ['สถานีงานล่าสุด', 'station']];

function sortRows(rows, { key, dir }) {
  const compare = (a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'th', { numeric: true });
  return [...rows].sort((a, b) => (compare(a, b) || a.seq - b.seq) * dir);
}

// `sort` marks the sorted column on screen; the PDF is built without it
function tableHtml(rows, meta, sort = null) {
  const cell = 'padding:5px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;';
  const head = COLUMNS.map(([label, key]) => {
    const mark = sort && sort.key === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : '';
    const click = sort ? ` data-sort="${key}" title="คลิกเพื่อเรียงข้อมูล"` : '';
    return `<th${click} style="${cell}background:#f1f5f9;text-align:left;position:sticky;top:0;white-space:nowrap;user-select:none;${sort ? 'cursor:pointer;' : ''}">${label}${mark}</th>`;
  }).join('');
  const body = rows.map((r, i) => `<tr>
      <td style="${cell}">${i + 1}</td>
      <td style="${cell}font-weight:700;white-space:nowrap;${sort ? 'cursor:pointer;' : ''}"${sort ? ` data-pd="${esc(r.id)}" title="ดับเบิลคลิกเพื่อดูรายละเอียด PD"` : ''}>${esc(r.id)}</td>
      <td style="${cell}white-space:nowrap;${sort && r.dwgNo !== '-' ? 'cursor:pointer;' : ''}"${sort && r.dwgNo !== '-' ? ` data-dwg="${esc(r.dwgNo)}" title="ดับเบิลคลิกเพื่อเปิดแบบงาน PDF"` : ''}>${esc(r.dwgNo)}</td>
      <td style="${cell}">${esc(r.partName)}</td>
      <td style="${cell}text-align:right;">${esc(r.qty)}</td>
      <td style="${cell}"><span style="display:inline-block;padding:1px 7px;border-radius:8px;font-weight:700;color:${meta.color};background:${meta.bg};">${meta.short}</span></td>
      <td style="${cell}">${esc(r.station)}</td>
    </tr>`).join('');
  return `<table style="border-collapse:collapse;width:100%;font-size:11px;color:#0f172a;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function openPdf(heading, subheading, table, onBlocked) {
  const win = window.open('', '_blank');
  if (!win) { onBlocked(); return; }
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(heading)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: system-ui, "Sarabun", Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      h1 { font-size: 16px; margin: 0 0 4px; } .meta { font-size: 11px; color: #475569; margin-bottom: 8px; }
      th { position: static !important; } thead { display: table-header-group; } tr { page-break-inside: avoid; }
      .noprint { margin-bottom: 8px; } @media print { .noprint { display: none; } }
    </style></head><body>
    <div class="noprint"><button onclick="window.print()" style="padding:6px 14px;">🖨 พิมพ์ / Save as PDF</button></div>
    <h1>${esc(heading)}</h1>
    <div class="meta">${esc(subheading)} · แสดงรายงานเมื่อ ${esc(new Date().toLocaleString('th-TH'))}</div>
    ${table}
    <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 400); });<\/script>
    </body></html>`);
  win.document.close();
}

export function showStatusPdList({ state, nodes, status, setTitle, sort: initialSort }) {
  const meta = STATUS_META[status];
  if (!meta) return;
  const rows = buildRows(state, nodes, status).map((r, i) => ({ ...r, seq: i + 1, status: meta.short }));
  let sort = initialSort || { key: 'seq', dir: 1 };
  const heading = `รายการ PD: ${meta.label} (${rows.length} PD)`;
  const table = rows.length
    ? tableHtml(sortRows(rows, sort), meta, sort)
    : '<div style="padding:30px;text-align:center;color:#64748b;font-size:12px;">ไม่มี PD ในสถานะนี้</div>';

  document.getElementById('asm-status-list-modal')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'asm-status-list-modal';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div style="background:#fff;color:#0f172a;border-radius:10px;width:min(1000px,95vw);max-height:88vh;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(0,0,0,0.4);">
      <div style="display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #e2e8f0;">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:800;font-size:14px;color:${meta.color};">${esc(heading)}</div>
          <div style="font-size:11px;color:#475569;">${esc(setTitle)}</div>
        </div>
        <button type="button" data-act="pdf" ${rows.length ? '' : 'disabled'} style="padding:6px 14px;font-size:12px;font-weight:700;border:1px solid #1d4ed8;background:#eff6ff;color:#1d4ed8;border-radius:6px;cursor:pointer;">📄 PDF</button>
        <button type="button" data-act="close" title="ปิด" style="border:none;background:none;font-size:22px;line-height:1;color:#64748b;cursor:pointer;">&times;</button>
      </div>
      <div data-role="list" style="overflow:auto;padding:0 8px 8px;">${table}</div>
    </div>`;
  overlay.addEventListener('click', (e) => {
    const key = e.target.closest('[data-sort]')?.dataset.sort;
    if (key) {
      sort = { key, dir: sort.key === key ? -sort.dir : 1 };
      overlay.querySelector('[data-role="list"]').innerHTML = tableHtml(sortRows(rows, sort), meta, sort);
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close' || e.target === overlay) overlay.remove();
    else if (act === 'pdf') openPdf(heading, setTitle, tableHtml(sortRows(rows, sort), meta), () => state.ganttController?.showToast?.('⚠️ เบราว์เซอร์บล็อกหน้าต่างใหม่ กรุณาอนุญาต Pop-up', 'error'));
  });
  // Double click a PD -> its detail window (the list closes and comes back when the window is closed);
  // double click an Item / DWG No. -> the drawing PDF
  overlay.addEventListener('dblclick', (e) => {
    const pd = e.target.closest('[data-pd]')?.dataset.pd;
    if (pd) {
      window.getSelection?.()?.removeAllRanges();
      overlay.remove();
      window.dispatchEvent(new CustomEvent('open-pd-modal', {
        detail: { woId: pd, returnCallback: () => showStatusPdList({ state, nodes, status, setTitle, sort }) }
      }));
      return;
    }
    const dwg = e.target.closest('[data-dwg]')?.dataset.dwg;
    if (dwg) {
      window.getSelection?.()?.removeAllRanges();
      if (typeof window.openDwgPdfViewer === 'function') window.openDwgPdfViewer(dwg);
    }
  });
  document.body.appendChild(overlay);
}
