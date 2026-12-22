// Mobile Mode: read-only portrait view for a ~6 inch phone.
// Screens: Work Center list -> daily schedule of one Work Center -> PD detail (+ drawing PDF).
import { DSC_ICON_READY, DSC_ICON_ACTIVE, DSC_ICON_WAIT, DSC_CARD_BG } from './dailySchedule.js';

const esc =(v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');

const OP_STYLES = {
  completed: { label: 'Completed', bg: '#dcfce7', fg: '#166534' },
  active: { label: 'Active', bg: '#dbeafe', fg: '#1d4ed8' },
  running: { label: 'Active', bg: '#dbeafe', fg: '#1d4ed8' },
  'ready to start': { label: 'Ready to Start', bg: '#fef9c3', fg: '#854d0e' },
  planned: { label: 'Planned', bg: '#e2e8f0', fg: '#475569' }
};
const MAT_TONES = { ok: '#15803d', warn: '#b45309', info: '#0369a1', old: '#5b21b6', notready: '#b91c1c', ready: '#15803d' };
const TERMINAL_STATUS_COLORS = {
  Scheduled: { bg: '#e2e8f0', fg: '#475569' },
  Setup: { bg: '#ede9fe', fg: '#5b21b6' },
  Running: { bg: '#fef9c3', fg: '#854d0e' },
  Paused: { bg: '#ffedd5', fg: '#c2410c' },
  Completed: { bg: '#dcfce7', fg: '#166534' },
  Blocked: { bg: '#fee2e2', fg: '#b91c1c' }
};

export class MobileModeController {
  constructor(state) {
    this.state = state;
    this.active = false;
    this.editUnlocked = false;
    this.stack = [{ screen: 'wc' }];
    this.date = new Date();
    this.btn = document.getElementById('btn-mobile-mode');
    this.build();
    if (this.btn) this.btn.addEventListener('click', () => (this.active ? this.exit() : this.enter()));
    this.state.subscribe(() => { if (this.active) this.render(); });
    // Opened on a phone: start in Mobile Mode (unless the user left it during this browser session)
    if (this.isPhone() && !this.optedOut()) this.enter();
  }

  isPhone() {
    try {
      const ua = /Android.+Mobile|iPhone|iPod|Windows Phone/i.test(navigator.userAgent || '');
      const smallTouch = window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 600;
      return ua || smallTouch;
    } catch (e) { return false; }
  }

  optedOut() { try { return sessionStorage.getItem('mm-desktop') === '1'; } catch (e) { return false; } }
  setOptedOut(v) { try { v ? sessionStorage.setItem('mm-desktop', '1') : sessionStorage.removeItem('mm-desktop'); } catch (e) { /* storage blocked */ } }

  build() {
    const el = document.createElement('div');
    el.id = 'mobile-mode-overlay';
    el.className = 'hidden';
    el.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#f1f5f9;color:#0f172a;display:flex;flex-direction:column;font-family:inherit;';
    el.innerHTML = `
      <div id="mm-bar" style="flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:10px 12px;background:#0f3d5e;color:#fff;">
        <button type="button" id="mm-back" style="border:none;background:rgba(255,255,255,0.15);color:#fff;font-size:18px;width:36px;height:36px;border-radius:8px;">‹</button>
        <div id="mm-title" style="flex:1;min-width:0;font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>
        <button type="button" id="mm-search" title="ค้นหา PD / สแกน QR Code" style="border:none;background:rgba(255,255,255,0.15);color:#fff;width:36px;height:36px;border-radius:8px;display:flex;align-items:center;justify-content:center;"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/></svg></button>
        <button type="button" id="mm-refresh" title="ดึงข้อมูลล่าสุด" aria-label="ดึงข้อมูลล่าสุด" style="border:none;background:rgba(255,255,255,0.15);color:#fff;width:36px;height:36px;border-radius:8px;font-size:18px;line-height:1;">⟳</button>
        <button type="button" id="mm-save" title="Save ขึ้น Cloud" aria-label="Save ขึ้น Cloud" style="display:none;border:none;background:rgba(255,255,255,0.15);color:#fff;width:36px;height:36px;border-radius:8px;font-size:18px;line-height:1;">💾</button>
        <button type="button" id="mm-exit" style="border:none;background:rgba(255,255,255,0.15);color:#fff;font-size:12px;font-weight:700;padding:0 10px;height:36px;border-radius:8px;">✕ ออก</button>
      </div>
      <div id="mm-stamp" style="flex:0 0 auto;display:none;padding:3px 12px;background:#e2e8f0;color:#475569;font-size:11px;text-align:right;"></div>
      <div id="mm-body" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 24px;"></div>`;
    document.body.appendChild(el);
    // The desktop layout is wider than a phone and would stretch the viewport: hide it while Mobile Mode is on
    const css = document.createElement('style');
    css.textContent = 'body.mm-active > *:not(#mobile-mode-overlay):not(script):not(style){display:none !important;}';
    document.head.appendChild(css);
    this.el = el;
    this.body = el.querySelector('#mm-body');
    this.title = el.querySelector('#mm-title');
    this.backBtn = el.querySelector('#mm-back');
    this.backBtn.addEventListener('click', () => this.back());
    el.querySelector('#mm-exit').addEventListener('click', () => this.exit());
    el.querySelector('#mm-search').addEventListener('click', () => this.openSearch());
    el.querySelector('#mm-refresh').addEventListener('click', () => this.refreshData());
    el.querySelector('#mm-save').addEventListener('click', () => this.commitPlan());
  }

  // "ข้อมูลแผน ณ ..." line: when the plan on screen was last read from the Cloud
  updateStamp() {
    const line = this.el.querySelector('#mm-stamp');
    const at = this.state.storageSync && this.state.storageSync.lastSyncTime;
    const d = at ? new Date(at) : null;
    const ok = d && !isNaN(d.getTime());
    const data = ok ? `ข้อมูลแผน ณ ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '';
    const text = [this.saveNote(), data].filter(Boolean).join(' · ');
    line.style.display = text ? 'block' : 'none';
    line.textContent = text;
  }

  // Sends the plan to the Cloud and keeps the result for the Terminal's Save bar. Until it succeeds the change
  // counts as unsaved, so the background reload of a newer Cloud plan does not wipe it.
  async commitPlan() {
    const s = this.state;
    const sync = s.storageSync;
    if (!sync || typeof sync.pushToCloud !== 'function') { s.savePlanToFile?.(true); return; }
    const run = (this._saveRun || 0) + 1;
    this._saveRun = run;
    sync.hasUnsavedChanges = true;
    this._saveState = 'saving';
    this.updateSaveBar();
    let result = 'saved';
    try {
      if ((await sync.pushToCloud(s.buildPlanPayload(false), true, false, true)) === false) result = 'declined';
    } catch (e) {
      console.warn('Mobile plan save failed:', e);
      result = 'failed';
    }
    if (run !== this._saveRun) return; // a newer save reports instead
    this._saveState = result;
    this._savedAt = new Date();
    this.updateSaveBar();
    if (result === 'failed') this.showStepToast('⚠️ บันทึกขึ้น Cloud ไม่สำเร็จ กด Save อีกครั้ง');
  }

  // Work Center Terminal screens show 💾 where the other screens show "✕ ออก"; its colour and the line under the
  // header tell whether the last change reached the Cloud
  updateSaveBar() {
    const btn = this.el.querySelector('#mm-save');
    const exit = this.el.querySelector('#mm-exit');
    if (!btn || !exit) return;
    const cur = this.stack && this.stack[this.stack.length - 1];
    const onTerminal = Boolean(cur && (cur.screen === 'terminal' || cur.screen === 'terminal-job'));
    btn.style.display = onTerminal ? '' : 'none';
    exit.style.display = onTerminal ? 'none' : '';
    const unsaved = Boolean(this.state.storageSync && this.state.storageSync.hasUnsavedChanges);
    const state = this._saveState || (unsaved ? 'unsaved' : 'idle');
    btn.textContent = state === 'saving' ? '⏳' : '💾';
    btn.disabled = state === 'saving';
    btn.style.background = { failed: '#dc2626', declined: '#d97706', unsaved: '#d97706', saved: '#16a34a' }[state] || 'rgba(255,255,255,0.15)';
    this.updateStamp();
  }

  // Text about the last save, for the line under the header (Terminal screens only)
  saveNote() {
    const cur = this.stack && this.stack[this.stack.length - 1];
    if (!cur || (cur.screen !== 'terminal' && cur.screen !== 'terminal-job')) return '';
    const t = this._savedAt ? `${pad2(this._savedAt.getHours())}:${pad2(this._savedAt.getMinutes())}` : '';
    return {
      saving: '⏳ กำลังบันทึก...',
      saved: `✓ บันทึกขึ้น Cloud แล้ว ${t}`,
      failed: '⚠️ ส่งไม่ถึง Cloud กด 💾 อีกครั้ง',
      declined: '⚠️ ไม่ได้บันทึก: มีแผนใหม่กว่าจากเครื่องอื่น'
    }[this._saveState] || (this.state.storageSync && this.state.storageSync.hasUnsavedChanges ? '⚠️ ยังไม่บันทึก' : '');
  }

  // Refresh button: read Plan.json and the Status Overview again without leaving the current screen
  async refreshData() {
    const sync = this.state.storageSync;
    if (!sync || this._refreshing) return;
    if (sync.hasUnsavedChanges && !window.confirm('มีการแก้ไขที่ยังไม่ Save ถ้าดึงข้อมูลใหม่ การแก้ไขนี้จะหาย ต้องการดึงต่อไหม?')) return;
    const btn = this.el.querySelector('#mm-refresh');
    this._refreshing = true;
    btn.disabled = true;
    btn.textContent = '⏳';
    try {
      const ok = await sync.pullFromCloud(false, { auto: true });
      if (ok && typeof sync.checkStatusOverviewUpdate === 'function') await sync.checkStatusOverviewUpdate();
      this.render();
      this.showStepToast(ok ? '✓ ดึงข้อมูลล่าสุดแล้ว' : '⚠️ ดึงข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง');
    } catch (e) {
      console.warn('Mobile refresh failed:', e);
      this.showStepToast('⚠️ ดึงข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      this._refreshing = false;
      btn.disabled = false;
      btn.textContent = '⟳';
    }
  }

  enter() {
    this.setOptedOut(false);
    this.active = true;
    this.stack = [{ screen: 'mode-select' }];
    this.date = new Date();
    this.el.classList.remove('hidden');
    document.body.classList.add('mm-active');
    if (this.btn) this.btn.classList.add('mm-on');
    this.render();
  }

  exit() {
    this.setOptedOut(true);
    this.active = false;
    this.editUnlocked = false;
    this.el.classList.add('hidden');
    document.body.classList.remove('mm-active');
    if (this.btn) this.btn.classList.remove('mm-on');
    // Desktop's renderAll() was skipped for as long as this was active - catch it up now instead
    // of leaving it stale until the next unrelated state change.
    this.state.notify();
  }

  push(entry) { this.stack.push(entry); this.render(true); }
  back() { if (this.stack.length > 1) { this.stack.pop(); this.render(true); } }

  render(resetScroll = false) {
    this.updateSaveBar();
    const cur = this.stack[this.stack.length - 1];
    this.backBtn.style.visibility = this.stack.length > 1 ? 'visible' : 'hidden';
    const scroll = this.body.scrollTop;
    const draw = () => {
      if (cur.screen === 'mode-select') this.renderModeSelect();
      else if (cur.screen === 'wc') this.renderWorkCenters();
      else if (cur.screen === 'daily') this.renderDaily(cur);
      else if (cur.screen === 'pd') this.renderPd(cur);
      else if (cur.screen === 'terminal') this.renderTerminal(cur);
      else if (cur.screen === 'terminal-job') this.renderTerminalJob(cur);
      // renderTerminal already scrolled to the highlighted card itself - don't stomp on that
      if (!(cur.screen === 'terminal' && cur.highlightJobId)) {
        this.body.scrollTop = resetScroll ? 0 : scroll;
      }
    };
    // Entering a Work Center's own data (Daily schedule / Terminal queue) filters and builds
    // cards for every one of its jobs, which can take a perceptible moment on a slow phone -
    // show a loading state first so the tap feels responsive instead of silently freezing.
    // A background data refresh (resetScroll=false) re-draws in place and skips this.
    if (resetScroll && (cur.screen === 'daily' || cur.screen === 'terminal')) {
      const label = cur.screen === 'daily' ? this.state.getMachineDisplayName(cur.machine) : 'Terminal';
      this.showMmLoading(`กำลังโหลดข้อมูล ${label}...`);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        draw();
        this.flashMmLoaded();
      }));
    } else {
      draw();
    }
  }

  showMmLoading(msg) {
    let ov = this.el.querySelector('#mm-loading-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'mm-loading-overlay';
      ov.style.cssText = 'position:absolute;inset:0;z-index:50;background:rgba(241,245,249,0.95);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;';
      ov.innerHTML = `<div class="mm-loading-spin" style="width:32px;height:32px;border:3px solid #cbd5e1;border-top-color:#0f3d5e;border-radius:50%;animation:mm-spin 0.7s linear infinite;"></div><div class="mm-loading-msg" style="font-size:13.5px;font-weight:700;color:#0f3d5e;"></div>`;
      this.el.appendChild(ov);
      if (!document.getElementById('mm-spin-keyframes')) {
        const st = document.createElement('style');
        st.id = 'mm-spin-keyframes';
        st.textContent = '@keyframes mm-spin{to{transform:rotate(360deg);}}';
        document.head.appendChild(st);
      }
    }
    ov.querySelector('.mm-loading-msg').textContent = msg;
    const spinner = ov.querySelector('.mm-loading-spin');
    if (spinner) spinner.style.display = '';
    ov.style.display = 'flex';
  }

  flashMmLoaded() {
    const ov = this.el.querySelector('#mm-loading-overlay');
    if (!ov) return;
    const msgEl = ov.querySelector('.mm-loading-msg');
    const spinner = ov.querySelector('.mm-loading-spin');
    if (spinner) spinner.style.display = 'none';
    if (msgEl) msgEl.textContent = '✓ โหลดเสร็จแล้ว';
    setTimeout(() => { if (ov) ov.style.display = 'none'; }, 350);
  }

  // ---- Screen 0: pick Work Center Overview (read-only schedule) or Work Center Terminal (clock in/out) --------
  renderModeSelect() {
    const versionStr = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
    this.title.textContent = versionStr ? `Mobile Mode V${versionStr}` : 'Mobile Mode';
    this.body.innerHTML = `
      <div style="text-align:center;color:#64748b;font-size:13px;margin:12px 0 18px;">เลือกโหมดการทำงาน</div>
      <div class="mm-mode-btn" data-mode="terminal" style="background:#fff;border-radius:14px;padding:22px 16px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,0.08);text-align:center;cursor:pointer;">
        <div style="font-size:30px;">🖥️</div>
        <div style="font-size:16px;font-weight:800;margin-top:8px;color:#0f172a;">Terminal</div>
        <div style="font-size:12.5px;color:#64748b;margin-top:4px;">เลือกสถานี ดู Active Queue และบันทึกเวลาเริ่ม/หยุด/จบงาน</div>
      </div>
      <div class="mm-mode-btn" data-mode="wc" style="background:#fff;border-radius:14px;padding:22px 16px;box-shadow:0 1px 3px rgba(0,0,0,0.08);text-align:center;cursor:pointer;">
        <div style="font-size:30px;">📊</div>
        <div style="font-size:16px;font-weight:800;margin-top:8px;color:#0f172a;">Work Center Overview</div>
        <div style="font-size:12.5px;color:#64748b;margin-top:4px;">ดูตารางงานและรายละเอียด PD ของแต่ละ Work Center</div>
      </div>
    `;
    this.body.querySelectorAll('.mm-mode-btn').forEach(el => el.addEventListener('click', () => {
      const mode = el.dataset.mode;
      if (mode === 'wc') { this.date = new Date(); this.push({ screen: 'wc' }); }
      else if (mode === 'terminal') this.push({ screen: 'terminal' });
    }));
  }

  // ---- Work Center Terminal: Select Station + Active Queue ------------------------------------
  getTerminalMachines() {
    const s = this.state;
    return (s.workCenterOrder || []).filter(m => s.workCenters[m]);
  }

  renderTerminal(cur = {}) {
    const s = this.state;
    this.title.textContent = 'Terminal';
    const highlightId = cur.highlightJobId;
    const machines = this.getTerminalMachines();
    if (machines.length && !machines.includes(s.kioskMachine)) s.kioskMachine = machines[0];
    const options = machines.map(m => `<option value="${esc(m)}" ${m === s.kioskMachine ? 'selected' : ''}>${esc(s.getMachineDisplayName(m))}</option>`).join('');
    // Completed jobs don't belong in an "Active Queue" - only what's still outstanding at this station
    const jobs = (s.scheduledJobs || []).filter(j => j.machine === s.kioskMachine && j.status !== 'Completed').sort((a, b) => a.startHour - b.startHour);
    // PDs whose Operation at this station is "Ready to Start" per the Status Overview, but that have
    // not been dragged onto this machine's schedule yet - they never show up as a card below.
    const rtsRows = (s.getReadyToStartByWorkCenter().get(s.kioskMachine) || []).filter(r => r.where !== 'Board');
    const rtsBanner = rtsRows.length === 0 ? '' : `
      <details open style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:10px;margin-bottom:12px;overflow:hidden;">
        <summary style="cursor:pointer;padding:9px 12px;font-size:12.5px;font-weight:700;color:#92400e;">⚠️ ${rtsRows.length} PD พร้อมเริ่มงานที่สถานีนี้แต่ยังไม่ได้จัดคิว</summary>
        <div style="padding:2px 12px 10px;">
          ${rtsRows.map(r => `<div class="mm-rts-row" data-pd="${esc(r.pdId)}" style="padding:6px 0;border-top:1px solid #fde68a;cursor:pointer;">
            <b style="font-size:12.5px;">${esc(r.pdId)}${r.stepNum ? ` [${r.stepNum}]` : ''}</b> - ${esc(r.description || '')}
            <div style="font-size:11px;color:#92400e;">QTY: ${r.qty ?? '-'} · แตะเพื่อดูรายละเอียด</div>
          </div>`).join('')}
        </div>
      </details>`;
    const cards = jobs.map(job => {
      const blocked = s.isStepBlocked(job.id);
      const tag = blocked ? 'Blocked' : (job.status || 'Scheduled');
      const col = TERMINAL_STATUS_COLORS[tag] || TERMINAL_STATUS_COLORS.Scheduled;
      const a = s.workingHourToDate(job.startHour);
      const stepLabel = job.stepNum ? `[${job.stepNum}]` : '';
      const isHighlight = job.id === highlightId;
      const bg = isHighlight ? '#fee2e2' : (DSC_CARD_BG[tag] || '#fff');
      const border = isHighlight ? '#dc2626' : col.fg;
      // Force Complete - the same manual override the PD Plan Modal's own Status dropdown uses
      // (setManualOpStatus), regardless of the job's current status, without opening the detail
      // screen first.
      return `<div class="mm-tq-job" data-job="${esc(job.id)}" style="background:${bg};border-radius:10px;padding:10px 12px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,0.08);border-left:5px solid ${border};display:flex;align-items:flex-start;">
        <div style="flex:1;min-width:0;">
          <b style="font-size:14px;">${esc(job.woId || job.id)} ${stepLabel} - ${esc(job.partName || '')}</b> <span style="font-size:12px;font-weight:700;color:${col.fg};">- ${esc(tag)}</span>
          <div style="font-size:12.5px;color:#475569;margin-top:2px;">${esc(job.stepName || '')}</div>
          <div style="font-size:11.5px;color:#64748b;margin-top:4px;">Customer: ${esc(job.customer || '-')} · Est: ${Number(job.estHours || 0).toFixed(2)}h (Start: ${pad2(a.getDate())}/${pad2(a.getMonth() + 1)}/${a.getFullYear()} ${pad2(a.getHours())}:${pad2(a.getMinutes())})</div>
        </div>
        <div style="flex:0 0 auto;display:flex;flex-direction:column;align-items:stretch;gap:6px;margin:-4px -4px -4px 4px;">
          <div class="mm-tq-drag" style="padding:4px 6px;font-size:20px;line-height:1;color:#94a3b8;touch-action:none;cursor:grab;text-align:center;">⠿</div>
          <button type="button" class="mm-tq-quick-complete" data-job="${esc(job.id)}" title="Force Complete" style="border:none;border-radius:6px;padding:4px 8px;font-size:10.5px;font-weight:700;white-space:nowrap;background:#d97706;color:#fff;">⚠️ Force</button>
        </div>
      </div>`;
    }).join('');

    this.body.innerHTML = `
      <div style="background:#fff;border-radius:10px;padding:12px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;">1. Select Station</div>
        <select id="mm-tq-station" style="width:100%;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;">${options}</select>
      </div>
      ${rtsBanner}
      <div style="font-size:13px;font-weight:700;color:#334155;margin:4px 0 8px;">Active Queue (Current Schedule)</div>
      ${cards || '<div style="text-align:center;color:#64748b;padding:40px 0;">ไม่มีงานในคิวของสถานีนี้</div>'}
    `;
    const sel = this.body.querySelector('#mm-tq-station');
    if (sel) sel.addEventListener('change', (e) => { s.setKioskMachine(e.target.value); this.render(true); });
    this.body.querySelectorAll('.mm-rts-row').forEach(el => el.addEventListener('click', () => this.push({ screen: 'pd', pdId: el.dataset.pd })));
    this.body.querySelectorAll('.mm-tq-job').forEach(el => el.addEventListener('click', (e) => {
      if (e.target.closest('.mm-tq-drag') || e.target.closest('.mm-tq-quick-complete')) return;
      this.push({ screen: 'terminal-job', jobId: el.dataset.job });
    }));
    this.body.querySelectorAll('.mm-tq-quick-complete').forEach(btn => btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const job = (s.scheduledJobs || []).find(j => j.id === btn.dataset.job);
      if (!job) return;
      const doComplete = () => {
        s.saveStateToHistory();
        s.setManualOpStatus(job.woId || job.id, job.stepNum, 'Completed');
        s.notify();
        this.commitPlan();
        this.showStepToast('✓ Completed');
        this.render(false);
      };
      const label = `${job.woId || job.id}${job.stepNum ? ` [${job.stepNum}]` : ''} - ${job.partName || ''}`;
      const confirmMsg = `⚠️ Force Complete ${label} (สถานะปัจจุบัน: ${job.status || 'Scheduled'}) ใช่หรือไม่?`;
      if (this.editUnlocked) { if (window.confirm(confirmMsg)) doComplete(); return; }
      this.openEditPasswordSheet(doComplete, '🔑 กรอก Password เพื่อ Force Complete', `⚠️ Force Complete: <b>${esc(label)}</b>`);
    }));
    this.initQueueReorder(s.kioskMachine);
    if (highlightId) {
      const target = this.body.querySelector(`.mm-tq-job[data-job="${CSS.escape(highlightId)}"]`);
      if (target) target.scrollIntoView({ block: 'center' });
    }
  }

  // Tapping a card's "⠿" handle asks to confirm, then jumps that job straight to a chosen queue position of
  // this station (defaulting to position 1, ahead of every other not-yet-completed job here) - simpler and
  // more reliable on a touchscreen than free dragging.
  initQueueReorder(machine) {
    this.body.querySelectorAll('.mm-tq-drag').forEach(handle => {
      handle.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const card = handle.closest('.mm-tq-job');
        if (card) this.openMoveQueueSheet(machine, card.dataset.job);
      });
    });
  }

  openMoveQueueSheet(machine, jobId) {
    this.closeStepSheet();
    const s = this.state;
    const job = (s.scheduledJobs || []).find(j => j.id === jobId);
    if (!job) return;
    const others = (s.scheduledJobs || [])
      .filter(j => j.machine === machine && j.status !== 'Completed' && j.id !== jobId)
      .sort((a, b) => a.startHour - b.startHour)
      .map(j => j.id);
    const total = others.length + 1;
    const posOptions = Array.from({ length: total }, (_, i) => i + 1)
      .map(n => `<option value="${n}" ${n === 1 ? 'selected' : ''}>${n}</option>`).join('');
    const stepLabel = job.stepNum ? `[${job.stepNum}]` : '';
    const box = document.createElement('div');
    box.id = 'mm-step-sheet';
    box.style.cssText = 'position:absolute;inset:0;z-index:6;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;';
    box.innerHTML = `<div style="width:100%;background:#fff;padding:14px 12px 18px;border-radius:14px 14px 0 0;box-shadow:0 -8px 24px rgba(0,0,0,0.3);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b style="font-size:15px;">🔀 ย้ายคิวงาน</b><button type="button" id="mm-mf-close" style="border:none;background:#e2e8f0;border-radius:8px;width:34px;height:34px;font-size:16px;">✕</button></div>
      <div style="font-size:13px;color:#334155;margin-bottom:14px;">ย้าย <b>${esc(job.woId || job.id)} ${stepLabel} - ${esc(job.partName || '')}</b> ไปเรียงเป็นคิวที่
        <select id="mm-mf-pos" style="display:inline-block;width:auto;font-size:13px;font-weight:700;padding:3px 8px;border:1.5px solid #94a3b8;border-radius:6px;margin:0 2px;">${posOptions}</select>
        ของสถานีนี้ ใช่หรือไม่?</div>
      <button type="button" id="mm-mf-confirm" style="width:100%;border:none;background:#2563eb;color:#fff;font-weight:700;font-size:14px;border-radius:8px;padding:11px;">ยืนยัน</button>
    </div>`;
    this.el.appendChild(box);
    const close = () => this.closeStepSheet();
    box.querySelector('#mm-mf-close').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.querySelector('#mm-mf-confirm').addEventListener('click', () => {
      const pos = parseInt(box.querySelector('#mm-mf-pos').value, 10) || 1;
      const idx = Math.min(Math.max(pos - 1, 0), others.length);
      const newOrder = [...others.slice(0, idx), jobId, ...others.slice(idx)];
      const moved = s.reorderMachineQueue(machine, newOrder);
      if (moved) {
        this.commitPlan();
        this.showStepToast(`🔀 ย้ายไปคิวที่ ${pos} แล้ว`);
      } else {
        this.showStepToast(`ℹ️ อยู่คิวที่ ${pos} อยู่แล้ว`);
      }
      close();
      this.render(false);
    });
  }

  // ---- Work Center Terminal: job detail + Start Setup / Start Run / Pause-Delay / Complete Job -------------
  renderTerminalJob(cur) {
    const s = this.state;
    const job = (s.scheduledJobs || []).find(j => j.id === cur.jobId);
    if (!job) { this.back(); return; }
    this.title.textContent = `${job.woId || job.id} Step [${job.stepNum || ''}]`;
    const blocked = s.isStepBlocked(job.id);
    const tag = blocked ? 'Blocked' : (job.status || 'Scheduled');
    const col = TERMINAL_STATUS_COLORS[tag] || TERMINAL_STATUS_COLORS.Scheduled;

    const a = s.workingHourToDate(job.startHour);
    const b = s.workingHourToDate(job.startHour + job.estHours);
    const dueHour = typeof s.getScaledDueHour === 'function' ? s.getScaledDueHour(job) : null;
    const due = dueHour != null ? s.workingHourToDate(dueHour) : null;
    const fmtD = (d) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
    const fmtDT = (d) => `${fmtD(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

    // Up to MAX_SETUP_RUN_CYCLES Setup/Run cycle rows per job (see state.js getJobCycleState) -
    // only the current row is actionable, so Setup/Run are pressed strictly in order per cycle
    // and can't be skipped ahead, but Complete Job can fire after any cycle's Run has started.
    const cycleState = s.getJobCycleState(job, blocked);
    const btn = (id, label, enabled, done) => `<button type="button" id="${id}" ${enabled ? '' : 'disabled'} style="padding:14px 8px;border:none;border-radius:10px;font-size:13.5px;font-weight:700;background:${enabled ? '#2563eb' : (done ? '#dcfce7' : '#e2e8f0')};color:${enabled ? '#fff' : (done ? '#15803d' : '#94a3b8')};">${label}</button>`;
    const cycleRowsHtml = cycleState.rows.map(row =>
      `${btn(`mm-tq-setup-${row.n}`, `Start Setup ${row.n}`, row.setupEnabled, row.done)}${btn(`mm-tq-run-${row.n}`, `Start Run ${row.n}`, row.runEnabled, row.done)}`
    ).join('');

    const jobCardBg = DSC_CARD_BG[tag] || '#fff';
    this.body.innerHTML = `
      <div style="background:${jobCardBg};border-radius:10px;padding:12px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <b style="font-size:15px;">${esc(job.partName || '')}${job.stepName ? ' - ' + esc(job.stepName) : ''}</b>
          <span style="background:${col.bg};color:${col.fg};font-size:11px;font-weight:700;border-radius:10px;padding:3px 10px;white-space:nowrap;">${esc(tag.toUpperCase())}</span>
        </div>
        <div style="font-size:12.5px;color:#475569;margin-top:6px;">Customer: <b>${esc(job.customer || '-')}</b> | Qty: <b>${esc(job.qty)} pcs</b></div>
        <div style="font-size:12.5px;color:#475569;margin-top:2px;">Router Machine Station: <b>${esc(s.getMachineDisplayName(job.machine) || job.machine)}</b></div>
        <div style="font-size:12.5px;color:#475569;margin-top:2px;">Est Operation Time: <b>${Number(job.estHours || 0).toFixed(2)} hours</b></div>
        <div style="font-size:12.5px;color:#475569;margin-top:2px;">Start: <b>${fmtDT(a)}</b> | Est Finish: <b>${fmtDT(b)}</b>${due ? ` | Due: <b style="color:#b91c1c;">${fmtD(due)}</b>` : ''}</div>
        ${blocked ? '<div style="font-size:12px;color:#b91c1c;font-weight:700;margin-top:8px;">⚠️ BLOCKED: รอขั้นตอนก่อนหน้าให้เสร็จก่อน</div>' : ''}
        ${job.delayReason ? `<div style="font-size:12px;color:#b45309;margin-top:8px;">⚠️ Hold Reason: <b>${esc(job.delayReason)}</b></div>` : ''}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px;">
        ${cycleRowsHtml}
        ${btn('mm-tq-pause', 'Pause / Delay', cycleState.pauseEnabled, false)}
        ${btn('mm-tq-complete', 'Complete Job', cycleState.completeEnabled, false)}
      </div>
      <button type="button" id="mm-tq-pdf" ${job.dwgNo ? '' : 'disabled'} style="width:100%;margin-top:14px;border:none;border-radius:10px;padding:14px;font-size:14px;font-weight:700;background:${job.dwgNo ? '#0f172a' : '#e2e8f0'};color:${job.dwgNo ? '#fff' : '#94a3b8'};">📄 ดูแบบ PDF${job.dwgNo ? ` (${esc(job.dwgNo)})` : ''}</button>
    `;
    const act = (status, reason) => {
      s.updateJobStatus(job.id, status, reason);
      this.commitPlan();
      this.showStepToast(`✓ ${status}`);
      this.render(false);
    };
    const on = (id, fn) => { const el = this.body.querySelector(id); if (el) el.addEventListener('click', fn); };
    cycleState.rows.forEach(row => {
      on(`#mm-tq-setup-${row.n}`, () => { if (row.setupEnabled) act('Setup'); });
      on(`#mm-tq-run-${row.n}`, () => { if (row.runEnabled) act('Running'); });
    });
    on('#mm-tq-pause', () => { if (cycleState.pauseEnabled) this.openTerminalPauseSheet(job.id); });
    on('#mm-tq-complete', () => { if (cycleState.completeEnabled) { act('Completed'); this.back(); } });
    on('#mm-tq-pdf', () => { if (job.dwgNo && typeof window.openDwgPdfViewer === 'function') window.openDwgPdfViewer(job.dwgNo); });
  }

  openTerminalPauseSheet(jobId) {
    this.closeStepSheet();
    const box = document.createElement('div');
    box.id = 'mm-step-sheet';
    box.style.cssText = 'position:absolute;inset:0;z-index:6;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;';
    const REASONS = [
      ['แทรกงานด่วน', 'แทรกงานด่วน'],
      ['OJT/Setup เครื่องอื่น', 'OJT/Setup เครื่องอื่น'],
      ['ใบมีด/เครื่องมือ CNC เสียหาย', 'ใบมีด/เครื่องมือ CNC เสียหาย'],
      ['วัตถุดิบขาด / ล่าช้า', 'วัตถุดิบขาด / ล่าช้า'],
      ['เครื่องจักรขัดข้อง', 'เครื่องจักรขัดข้อง'],
      ['รอ QC ตรวจสอบ/อนุมัติ', 'รอ QC ตรวจสอบ/อนุมัติ'],
      ['เคลื่อนย้ายงาน', 'เคลื่อนย้ายงาน'],
      ['เลิกงาน/วันหยุด/ลา', 'เลิกงาน/วันหยุด/ลา']
    ];
    const optsHtml = REASONS.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    box.innerHTML = `<div style="width:100%;background:#fff;padding:14px 12px 18px;border-radius:14px 14px 0 0;box-shadow:0 -8px 24px rgba(0,0,0,0.3);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;"><b style="font-size:15px;">⏸️ ระบุเหตุผลการหยุด/ดีเลย์</b><button type="button" id="mm-tp-close" style="border:none;background:#e2e8f0;border-radius:8px;width:34px;height:34px;font-size:16px;">✕</button></div>
      <select id="mm-tp-reason" style="width:100%;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;">${optsHtml}</select>
      <button type="button" id="mm-tp-confirm" style="width:100%;margin-top:14px;border:none;background:#dc2626;color:#fff;font-weight:700;font-size:14px;border-radius:8px;padding:12px;">ยืนยันหยุดงาน</button>
    </div>`;
    this.el.appendChild(box);
    const close = () => this.closeStepSheet();
    box.querySelector('#mm-tp-close').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.querySelector('#mm-tp-confirm').addEventListener('click', () => {
      const reason = box.querySelector('#mm-tp-reason').value;
      const s = this.state;
      s.updateJobStatus(jobId, 'Paused', reason);
      this.commitPlan();
      close();
      this.showStepToast('⏸️ บันทึกการหยุดงานแล้ว');
      this.render(false);
    });
  }

  // ---- PD search: type a PD number or scan its barcode ---------------------------------------
  normalizePd(text) {
    const t = String(text || '').trim().toUpperCase();
    const m = t.match(/PD\d+[A-Z]?/);
    if (m) return m[0];
    const d = t.match(/\d{5,}/);
    return d ? `PD${d[0]}` : t;
  }

  pdExists(id) {
    const s = this.state;
    return (s.workOrders || []).some(w => w.id === id) || (s.scheduledJobs || []).some(j => (j.woId || j.id) === id)
      || Boolean(s.pdOpStatusMap && s.pdOpStatusMap[id]) || Boolean(s.pdDoneOps && s.pdDoneOps[id]);
  }

  openSearch() {
    this.closeSearch();
    const box = document.createElement('div');
    box.id = 'mm-search-sheet';
    box.style.cssText = 'position:absolute;inset:0;z-index:5;background:rgba(15,23,42,0.55);display:flex;align-items:flex-start;';
    box.innerHTML = `<div style="width:100%;background:#fff;padding:14px 12px 16px;border-radius:0 0 14px 14px;box-shadow:0 8px 24px rgba(0,0,0,0.3);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b style="font-size:15px;">ค้นหา PD</b><button type="button" id="mm-s-close" style="border:none;background:#e2e8f0;border-radius:8px;width:34px;height:34px;font-size:16px;">✕</button></div>
      <div style="display:flex;gap:8px;">
        <input id="mm-s-input" type="text" inputmode="text" autocapitalize="characters" autocomplete="off" placeholder="กรอกเลข PD เช่น PD2611484" style="flex:1;min-width:0;font-size:16px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;">
        <button type="button" id="mm-s-go" style="border:none;background:#2563eb;color:#fff;font-weight:700;font-size:14px;border-radius:8px;padding:0 16px;">ค้นหา</button>
      </div>
      <button type="button" id="mm-s-scan" style="width:100%;margin-top:10px;border:1.5px solid #2563eb;background:#eff6ff;color:#1d4ed8;font-weight:700;font-size:14px;border-radius:8px;padding:11px;">📷 สแกน QR Code</button>
      <div id="mm-s-msg" style="font-size:12.5px;color:#b91c1c;margin-top:8px;min-height:16px;"></div>
      <div id="mm-s-cam" style="display:none;margin-top:8px;"><video id="mm-s-video" playsinline muted style="width:100%;border-radius:8px;background:#000;max-height:280px;object-fit:cover;"></video></div>
    </div>`;
    this.el.appendChild(box);
    const input = box.querySelector('#mm-s-input');
    box.querySelector('#mm-s-close').addEventListener('click', () => this.closeSearch());
    box.addEventListener('click', (e) => { if (e.target === box) this.closeSearch(); });
    const go = () => this.goToPd(input.value);
    box.querySelector('#mm-s-go').addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.querySelector('#mm-s-scan').addEventListener('click', () => this.startScan());
    setTimeout(() => input.focus(), 50);
  }

  closeSearch() {
    this.stopScan();
    const box = this.el.querySelector('#mm-search-sheet');
    if (box) box.remove();
  }

  // The step currently Active (or Running), else whichever job's scheduled window contains right now,
  // else the first Ready to Start step, else the earliest not-yet-completed step: same priority order as
  // the desktop PD search's "active station" lookup (gantt.js showPdSearchModal).
  findActivePdJob(woId) {
    const s = this.state;
    const opMap = (s.pdOpStatusMap && s.pdOpStatusMap[woId]) || {};
    const jobs = (s.scheduledJobs || []).filter(j => (j.woId || j.id) === woId).sort((a, b) => a.stepNum - b.stepNum);
    if (!jobs.length) return null;
    const statusOf = (j) => String(opMap[String(j.stepNum)] || j.status || '').trim().toLowerCase();
    let hit = jobs.find(j => ['active', 'running'].includes(statusOf(j)));
    if (hit) return hit;
    const nowWH = typeof s.dateToWorkingHour === 'function' ? s.dateToWorkingHour(new Date()) : null;
    if (nowWH !== null) {
      hit = jobs.find(j => j.status !== 'Completed' && nowWH >= j.startHour && nowWH <= j.startHour + (j.estHours || 0));
      if (hit) return hit;
    }
    hit = jobs.find(j => statusOf(j) === 'ready to start');
    if (hit) return hit;
    return jobs.find(j => j.status !== 'Completed') || jobs[0];
  }

  goToPd(text) {
    const box = this.el.querySelector('#mm-search-sheet');
    const msg = box && box.querySelector('#mm-s-msg');
    const id = this.normalizePd(text);
    if (!id) { if (msg) msg.textContent = 'กรุณากรอกเลข PD'; return false; }
    if (!this.pdExists(id)) { if (msg) msg.textContent = `ไม่พบ ${id}`; return false; }
    this.closeSearch();
    // In Work Center Terminal, jump straight to that PD's active station queue (highlighted) instead of
    // the generic read-only PD detail screen, so the operator can act on it from where they already are.
    const inTerminal = this.stack.some(e => e.screen === 'terminal' || e.screen === 'terminal-job');
    if (inTerminal) {
      const job = this.findActivePdJob(id);
      if (job) {
        this.state.setKioskMachine(job.machine);
        this.push({ screen: 'terminal', highlightJobId: job.id });
        return true;
      }
    }
    this.push({ screen: 'pd', pdId: id });
    return true;
  }

  async startScan() {
    const box = this.el.querySelector('#mm-search-sheet');
    const msg = box.querySelector('#mm-s-msg');
    msg.style.color = '#b91c1c';
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg.textContent = 'เบราว์เซอร์นี้ไม่รองรับการสแกน QR Code กรุณากรอกเลข PD (หรือใช้ Chrome บน Android)';
      return;
    }
    try {
      this._stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    } catch (e) {
      msg.textContent = 'เปิดกล้องไม่ได้ กรุณาอนุญาตการใช้กล้อง';
      return;
    }
    const video = box.querySelector('#mm-s-video');
    box.querySelector('#mm-s-cam').style.display = 'block';
    video.srcObject = this._stream;
    await video.play().catch(() => {});
    msg.style.color = '#475569';
    msg.textContent = 'ส่องกล้องไปที่ QR Code ของ PD';
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    this._scanning = true;
    const tick = async () => {
      if (!this._scanning) return;
      try {
        const codes = await detector.detect(video);
        for (const c of codes) {
          const id = this.normalizePd(c.rawValue);
          if (id && this.pdExists(id)) { this.goToPd(id); return; }
        }
        if (codes.length) { msg.style.color = '#b91c1c'; msg.textContent = `ไม่พบ PD จาก QR Code: ${codes[0].rawValue}`; }
      } catch (e) { /* frame not ready */ }
      setTimeout(tick, 250);
    };
    tick();
  }

  stopScan() {
    this._scanning = false;
    if (this._stream) { this._stream.getTracks().forEach(t => t.stop()); this._stream = null; }
  }

  // ---- Screen 1: Work Centers ------------------------------------------------------------
  getMachines() {
    const s = this.state;
    const rc = s.resourcesController;
    let machines = rc && typeof rc.getVisibleMachines === 'function' ? rc.getVisibleMachines() : [...new Set((s.scheduledJobs || []).map(j => j.machine).filter(Boolean))];
    const order = (s.workCenterOrder || []);
    const idx = (m) => { const i = order.indexOf(m); return i < 0 ? 9999 : i; };
    return machines.filter(m => s.workCenters[m]).sort((a, b) => idx(a) - idx(b) || a.localeCompare(b));
  }

  renderWorkCenters() {
    const s = this.state;
    const versionStr = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
    this.title.textContent = versionStr ? `Work Center V${versionStr}` : 'Work Center';
    const machines = this.getMachines();
    const rows = machines.map(m => {
      const wc = s.workCenters[m] || {};
      const hpd = wc.workHoursPerDay !== undefined ? wc.workHoursPerDay : 8;
      const util = s.getMachineOEE(m).util || 0;
      // Same as the Gantt row labels, 25% each: yellow, green, light red, dark red
      const color = 'linear-gradient(to right, #facc15 0 25%, #16a34a 25% 50%, #f87171 50% 75%, #991b1b 75% 100%)';
      return `<div class="mm-wc" data-m="${esc(m)}" style="background:#fff;border-radius:10px;padding:12px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
          <span style="font-size:15px;font-weight:700;">${esc(s.getMachineDisplayName(m))}</span>
          <span style="font-size:12px;font-weight:700;color:#3b82f6;white-space:nowrap;">${Number(hpd.toFixed(1))} h/d</span>
        </div>
        <div style="height:6px;border-radius:3px;background:#e2e8f0;margin-top:8px;overflow:hidden;"><div style="width:100%;height:100%;background:${color};clip-path:inset(0 ${100 - Math.min(100, util)}% 0 0);"></div></div>
      </div>`;
    }).join('');
    this.body.innerHTML = rows || '<div style="text-align:center;color:#64748b;padding:40px 0;">ไม่มี Work Center</div>';
    this.body.querySelectorAll('.mm-wc').forEach(el => el.addEventListener('click', () => {
      this.date = new Date();
      this.push({ screen: 'daily', machine: el.dataset.m });
    }));
  }

  // ---- Screen 2: daily schedule ------------------------------------------------------------
  stepLabel(st) { return (st && (st.name || st.stepName || st.partName)) || 'Operation'; }

  getSortedSteps(woId) {
    const s = this.state;
    const wo = (s.workOrders || []).find(w => w.id === woId);
    if (wo && wo.steps && wo.steps.length) return [...wo.steps].sort((a, b) => a.stepNum - b.stepNum);
    return (s.scheduledJobs || []).filter(j => (j.woId || j.id) === woId).sort((a, b) => a.stepNum - b.stepNum);
  }

  renderDaily(cur) {
    const s = this.state;
    const machine = cur.machine;
    const dsc = s.dailyScheduleController;
    this.title.textContent = s.getMachineDisplayName(machine);
    // Every not-yet-closed PD at this station, in production plan order - not limited to one day
    const jobs = (s.scheduledJobs || []).filter(j => j.machine === machine && j.status !== 'Completed').sort((a, b) => a.startHour - b.startHour);
    // PDs whose Operation at this station is "Ready to Start" per the Status Overview, but that have
    // not been dragged onto this machine's schedule yet - they never show up as a card below.
    const rtsRows = (s.getReadyToStartByWorkCenter().get(machine) || []).filter(r => r.where !== 'Board');
    const rtsBanner = rtsRows.length === 0 ? '' : `
      <details open style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:10px;margin-bottom:12px;overflow:hidden;">
        <summary style="cursor:pointer;padding:9px 12px;font-size:12.5px;font-weight:700;color:#92400e;">⚠️ ${rtsRows.length} PD พร้อมเริ่มงานที่สถานีนี้แต่ยังไม่ได้จัดคิว</summary>
        <div style="padding:2px 12px 10px;">
          ${rtsRows.map(r => `<div class="mm-rts-row" data-pd="${esc(r.pdId)}" style="padding:6px 0;border-top:1px solid #fde68a;cursor:pointer;">
            <b style="font-size:12.5px;">${esc(r.pdId)}${r.stepNum ? ` [${r.stepNum}]` : ''}</b> - ${esc(r.description || '')}
            <div style="font-size:11px;color:#92400e;">QTY: ${r.qty ?? '-'} · แตะเพื่อดูรายละเอียด</div>
          </div>`).join('')}
        </div>
      </details>`;
    const nav = `<div style="font-size:13px;font-weight:700;color:#334155;margin:4px 0 8px;">PD ที่ยังไม่ Close (${jobs.length})</div>`;

    const cards = jobs.map(job => {
      const a = s.workingHourToDate(job.startHour);
      const b = s.workingHourToDate(job.startHour + job.estHours);
      const steps = this.getSortedSteps(job.woId);
      const i = steps.findIndex(x => x.stepNum === job.stepNum);
      // Status figures as on the desktop cards: crouching = Ready to Start, running = Active, red seated = first Operation still Planned
      const opSt = dsc && dsc.getOpStatusSteps ? dsc.getOpStatusSteps(job.woId) : new Map();
      const firstPlanned = dsc && dsc.isFirstStepPlanned ? dsc.isFirstStepPlanned(job.woId, steps[0]) : false;
      const icon = (idx) => {
        const st = steps[idx];
        if (!st) return '';
        const tag = opSt.get(st.stepNum);
        if (tag === 'active') return DSC_ICON_ACTIVE + ' ';
        if (tag === 'ready') return `<span style="color:#a16207;">${DSC_ICON_READY}</span> `;
        return firstPlanned && idx === 0 ? DSC_ICON_WAIT + ' ' : '';
      };
      const prev = i > 0 ? this.stepLabel(steps[i - 1]) : '';
      const next = i >= 0 && i < steps.length - 1 ? this.stepLabel(steps[i + 1]) : '';
      const cur = this.stepLabel(steps[i] || job) || job.stepName || job.name;
      const chain = [prev && `<span style="color:#15803d;">${icon(i - 1)}${esc(prev)}</span>`, `<b style="border:1.5px solid #16a34a;border-radius:4px;padding:0 4px;">${icon(i)}${esc(cur)}</b>`, next && `<span>${icon(i + 1)}${esc(next)}</span>`].filter(Boolean).join(' › ');
      const iss = s.getStepMaterialIssueSummary(job.woId, job.stepNum);
      const mat = iss ? `<div style="font-size:12px;margin-top:4px;">📦 <b style="color:${MAT_TONES[iss.tone] || '#0369a1'};">${esc(iss.label)}</b></div>` : '';
      const fmtDT = (x) => `${pad2(x.getDate())}/${pad2(x.getMonth() + 1)} ${pad2(x.getHours())}:${pad2(x.getMinutes())}`;
      const execTag = job.status || 'Scheduled';
      const execCol = TERMINAL_STATUS_COLORS[execTag] || TERMINAL_STATUS_COLORS.Scheduled;
      const execChip = `<span style="background:${execCol.bg};color:${execCol.fg};font-size:10.5px;font-weight:700;border-radius:10px;padding:2px 8px;white-space:nowrap;">${esc(execTag)}</span>`;
      const cardBg = DSC_CARD_BG[execTag] || '#fff';
      return `<div class="mm-job" data-pd="${esc(job.woId)}" style="background:${cardBg};border-radius:10px;border-left:5px solid #0ea5e9;padding:10px 12px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <b style="font-size:14px;">${fmtDT(a)} - ${fmtDT(b)}</b>
          ${execChip}
        </div>
        <div style="font-size:11.5px;color:#64748b;margin-top:2px;">${job.estHours.toFixed(2)} h</div>
        <div style="margin-top:4px;"><span class="mm-pd" style="color:#2563eb;font-weight:700;text-decoration:underline;font-size:14px;">${s.isFastTrackPd(job.woId) ? '⚡ ' : ''}${esc(job.woId)}</span> <span style="font-size:12px;color:#64748b;">· ${esc(job.qty)} pcs · ${esc(job.project || '')}</span></div>
        <div style="font-size:13px;margin-top:2px;">${esc(job.partName || '')}</div>
        ${mat}
        <div style="font-size:12px;margin-top:6px;color:#475569;">${chain}</div>
      </div>`;
    }).join('');

    this.body.innerHTML = rtsBanner + nav + (cards || '<div style="text-align:center;color:#64748b;padding:40px 0;">ไม่มีงานที่ยังไม่ Close ของสถานีนี้</div>');
    this.body.querySelectorAll('.mm-job').forEach(el => el.addEventListener('click', () => this.push({ screen: 'pd', pdId: el.dataset.pd })));
    this.body.querySelectorAll('.mm-rts-row').forEach(el => el.addEventListener('click', () => this.push({ screen: 'pd', pdId: el.dataset.pd })));
  }

  // Plan + Mat rows of a PD (same rules as the PD modal's "รายการวัสดุ / ชิ้นส่วนประกอบงานเชื่อม" table):
  // 14-char codes are child PDs (status of the child), 10-char codes are warehouse raw materials (issue status).
  getMatRows(woId) {
    const s = this.state;
    const unique = new Map();
    ((s.planMaterials && s.planMaterials[woId]) || []).forEach(item => {
      const code = String(item.mat || '').trim();
      if (!code) return;
      if (s.isMatRowOutsideParentSummaryRange && s.isMatRowOutsideParentSummaryRange(woId, code)) return; // outside the Summary PD range
      const op = { stepNum: item.stepNum, operDesc: item.operDesc, wc: item.wc, operStatus: item.operStatus };
      const ex = unique.get(code);
      if (!ex) { unique.set(code, { ...item, operations: [op] }); return; }
      if (item.estimatedQty > ex.estimatedQty) ex.estimatedQty = item.estimatedQty;
      if ((item.actualQty || 0) > (ex.actualQty || 0)) ex.actualQty = item.actualQty;
      if ((item.toIssue || 0) > (ex.toIssue || 0)) ex.toIssue = item.toIssue;
      if (item.operStatus && !ex.operStatus) ex.operStatus = item.operStatus;
      if (!ex.operations.some(o => o.stepNum === item.stepNum)) ex.operations.push(op);
    });
    const GREEN = { fg: '#15803d', bg: '#dcfce7' }, AMBER = { fg: '#b45309', bg: '#fef3c7' }, BLUE = { fg: '#0369a1', bg: '#e0f2fe' };
    const RED = { fg: '#b91c1c', bg: '#fee2e2' }, PURPLE = { fg: '#5b21b6', bg: '#ede9fe' }, GREY = { fg: '#475569', bg: '#e2e8f0' };
    const toneColor = { ok: GREEN, warn: AMBER, info: BLUE, notready: RED, old: PURPLE, ready: GREEN };
    return [...unique.values()].map(item => {
      const code = String(item.mat || '').trim();
      const row = { code, desc: item.matDesc || '', qty: item.estimatedQty, childPd: '', kind: 'raw', status: '', color: GREY, pendingOp: '' };
      if (code.length === 14) {
        row.kind = 'child';
        const c = typeof s.getChildPdInfo === 'function' ? s.getChildPdInfo(code, woId) : null;
        if (c && c.found && !c.isRawMat) {
          row.childPd = c.pdId; row.status = c.statusLabel; row.color = c.isClosed ? GREEN : AMBER; row.pendingOp = c.pendingOp;
        } else row.status = 'ไม่พบ PD';
      } else if (code.length === 10) {
        row.kind = 'stock';
        const ops = (item.operations || []).slice().sort((a, b) => (Number(a.stepNum) || 0) - (Number(b.stepNum) || 0));
        const readiness = s.getMatReadinessStatus ? s.getMatReadinessStatus(ops[0]?.operStatus, item.orderStatus) : null;
        const usedOld = s.isOldMaterialUsed ? s.isOldMaterialUsed(ops.map(o => ({ ...o, actualQty: item.actualQty, toIssue: item.toIssue }))) : false;
        const issue = s.getMaterialIssueStatus ? s.getMaterialIssueStatus(item) : null;
        if (readiness) { row.status = readiness.label; row.color = readiness.tone === 'notready' ? RED : GREEN; }
        else if (usedOld) { row.status = '♻️ ใช้วัสดุเก่า'; row.color = PURPLE; }
        else if (issue) { row.status = issue.label; row.color = toneColor[issue.tone] || BLUE; }
        else if (item.toIssue === 0 && (item.actualQty > 0 || item.estimatedQty > 0)) { row.status = '✓ จ่ายครบแล้ว'; row.color = GREEN; }
        else if (item.toIssue > 0) { row.status = `⏳ รอเบิกจ่าย (${item.toIssue})`; row.color = AMBER; }
        else if (item.operStatus) { row.status = item.operStatus; row.color = BLUE; }
        else { row.status = '✓ พร้อมใช้งาน'; row.color = GREEN; }
        const unfinished = ops.filter(o => !['completed', 'closed'].includes(String(o.operStatus || '').toLowerCase()));
        const target = unfinished[0] || ops[ops.length - 1];
        if (ops.length && !unfinished.length) row.pendingOp = '✓ เสร็จสิ้น';
        else if (target) row.pendingOp = String(target.operDesc || s.workCenters?.[target.wc]?.name || target.wc || '').replace(/\s*\([A-Za-z0-9_-]+\)\s*/g, ' ').trim();
      } else row.status = 'วัตถุดิบ';
      return row;
    });
  }

  // ---- Screen 3: PD detail ----------------------------------------------------------------
  renderPd(cur) {
    const s = this.state;
    const pdId = cur.pdId;
    this.title.textContent = (s.isFastTrackPd(pdId) ? '⚡ ' : '') + pdId;
    const wo = (s.workOrders || []).find(w => w.id === pdId);
    const jobs = (s.scheduledJobs || []).filter(j => (j.woId || j.id) === pdId);
    const head = wo || jobs[0] || {};
    const st = s.getPdOrderStatusDisplay ? s.getPdOrderStatusDisplay(pdId) : null;
    const opMap = (s.pdOpStatusMap && s.pdOpStatusMap[pdId]) || {};

    // Routing: Backlog steps or Board jobs, plus Completed operations kept from the Status Overview
    const rows = new Map();
    (wo && wo.steps ? wo.steps : []).forEach(x => rows.set(x.stepNum, { stepNum: x.stepNum, name: this.stepLabel(x), machine: x.machine, estHours: x.estHours, status: x.opStatus || x.status, job: null }));
    jobs.forEach(j => rows.set(j.stepNum, { stepNum: j.stepNum, name: j.stepName || j.name || this.stepLabel(j), machine: j.machine, estHours: j.estHours, status: j.status, job: j }));
    ((s.pdDoneOps || {})[pdId] || []).forEach(x => { if (!rows.has(x.stepNum)) rows.set(x.stepNum, { stepNum: x.stepNum, name: x.name, machine: x.machine, estHours: x.estHours, status: 'Completed', job: null }); });
    const steps = [...rows.values()].sort((a, b) => a.stepNum - b.stepNum);

    const opChip = (r) => {
      const raw = String(opMap[String(r.stepNum)] || (r.status === 'Completed' ? 'Completed' : '') || r.status || 'Planned').trim();
      const o = OP_STYLES[raw.toLowerCase()] || { label: raw, bg: '#e2e8f0', fg: '#475569' };
      return `<span style="background:${o.bg};color:${o.fg};font-size:11px;font-weight:700;border-radius:10px;padding:2px 8px;white-space:nowrap;">${esc(o.label)}</span>`;
    };
    const stepHtml = steps.map(r => {
      let when = '';
      if (r.job && r.job.startHour != null) {
        const a = s.workingHourToDate(r.job.startHour);
        const b = s.workingHourToDate(r.job.startHour + r.job.estHours);
        when = `<div style="font-size:11.5px;color:#64748b;margin-top:2px;">${pad2(a.getDate())}/${pad2(a.getMonth() + 1)} ${pad2(a.getHours())}:${pad2(a.getMinutes())}-${pad2(b.getHours())}:${pad2(b.getMinutes())}</div>`;
      }
      const mins = Number(r.estHours) > 0 ? Math.round(r.estHours * 60) : 0;
      // Step title uses the Work Center's own name (from Work Center setup), not the operation's
      // Operation Name field, since the two can drift apart (e.g. re-routed to a different machine).
      const wcName = s.workCenters?.[r.machine]?.name || r.name || r.machine || '';
      return `<div class="mm-step" data-step="${esc(r.stepNum)}" style="padding:8px 0;border-top:1px solid #e2e8f0;cursor:pointer;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><b style="font-size:13px;">${esc(r.stepNum)} · ${esc(wcName)}</b>${opChip(r)}</div>
        <div style="font-size:12px;color:#475569;margin-top:2px;">${esc(s.getMachineDisplayName(r.machine) || r.machine || '')}${mins ? ` · ${mins} นาที` : ''} <span style="color:#94a3b8;">✎</span></div>${when}</div>`;
    }).join('');

    const matRows = this.getMatRows(pdId);
    const matHtml = matRows.map(m => `<div style="padding:8px 0;border-top:1px solid #e2e8f0;">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;"><span style="font-family:monospace;font-weight:800;font-size:12px;color:#0284c7;word-break:break-all;">${esc(m.code)}</span><b style="font-size:12px;color:#c2410c;white-space:nowrap;">Qty ${esc(m.qty ?? '-')}</b></div>
        <div style="font-size:13px;font-weight:600;margin-top:2px;">${esc(m.desc || '-')}</div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:5px;">
          ${m.childPd ? `<span class="mm-child" data-pd="${esc(m.childPd)}" style="color:#2563eb;font-weight:700;text-decoration:underline;font-size:12.5px;">🔍 ${esc(m.childPd)}</span>` : (m.kind === 'stock' ? '<span style="font-size:11.5px;color:#475569;">📦 วัตถุดิบคลัง</span>' : '')}
          ${m.status ? `<span style="background:${m.color.bg};color:${m.color.fg};font-size:11px;font-weight:700;border-radius:10px;padding:2px 8px;">${esc(m.status)}</span>` : ''}
          ${m.pendingOp ? `<span style="font-size:11.5px;color:#475569;">Op: <b>${esc(m.pendingOp)}</b></span>` : ''}
        </div></div>`).join('');

    const field = (label, value) => `<div style="margin-top:8px;"><div style="font-size:11px;color:#64748b;">${label}</div><div style="font-size:14px;font-weight:600;word-break:break-word;">${esc(value || '-')}</div></div>`;
    const dwg = head.dwgNo || '';
    this.body.innerHTML = `
      <div style="background:#fff;border-radius:10px;padding:12px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        ${st ? `<span style="background:${st.color};color:#fff;font-size:11.5px;font-weight:700;border-radius:10px;padding:3px 10px;">${esc(st.label)}</span>` : ''}
        ${field('ชื่อชิ้นงาน', head.partName)}
        ${field('SO / Project', head.project)}
        ${field('Customer', head.customer)}
        <div style="display:flex;gap:16px;">${field('จำนวน', head.qty)}${field('Priority', head.priority)}</div>
        <div style="margin-top:8px;"><div style="font-size:11px;color:#64748b;">Dwg No</div>
          <div style="display:flex;align-items:center;gap:8px;"><span style="font-size:14px;font-weight:600;word-break:break-all;">${esc(dwg || '-')}</span>
            ${dwg ? '<button type="button" id="mm-pdf" style="border:none;background:#2563eb;color:#fff;font-weight:700;font-size:13px;border-radius:8px;padding:8px 16px;">PDF</button>' : ''}</div></div>
      </div>
      <div style="background:#fff;border-radius:10px;padding:8px 12px;margin-top:10px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="font-size:13px;font-weight:700;padding:4px 0;">ขั้นตอนการผลิต (${steps.length})</div>${stepHtml || '<div style="color:#64748b;padding:8px 0;">ไม่มีข้อมูล</div>'}
      </div>
      ${matRows.length ? `<div style="background:#fff;border-radius:10px;padding:8px 12px;margin-top:10px;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
        <div style="font-size:13px;font-weight:700;padding:4px 0;color:#d97706;">⚡ รายการวัสดุ / ชิ้นส่วนประกอบย่อย (${matRows.length})</div>${matHtml}
      </div>` : ''}`;
    this.body.querySelectorAll('.mm-child').forEach(el => el.addEventListener('click', () => this.push({ screen: 'pd', pdId: el.dataset.pd })));
    const pdf = this.body.querySelector('#mm-pdf');
    if (pdf) pdf.addEventListener('click', () => { if (typeof window.openDwgPdfViewer === 'function') window.openDwgPdfViewer(dwg); });
    this.body.querySelectorAll('.mm-step').forEach(el => el.addEventListener('click', () => {
      const stepNum = parseInt(el.dataset.step, 10);
      const row = steps.find(x => x.stepNum === stepNum);
      if (row) this.onStepTap(pdId, row);
    }));
  }

  // ---- Station edit (EDIT password required) ----------------------------------------------
  onStepTap(pdId, row) {
    if (this.editUnlocked) { this.openStepEditSheet(pdId, row); return; }
    this.openEditPasswordSheet(() => this.openStepEditSheet(pdId, row));
  }

  closeStepSheet() {
    const sheet = this.el.querySelector('#mm-step-sheet');
    if (sheet) sheet.remove();
  }

  openEditPasswordSheet(onSuccess, title = '🔑 กรอก Password เพื่อแก้ไขสถานีงาน', subtitle = '') {
    this.closeStepSheet();
    const box = document.createElement('div');
    box.id = 'mm-step-sheet';
    box.style.cssText = 'position:absolute;inset:0;z-index:6;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;';
    box.innerHTML = `<div style="width:100%;background:#fff;padding:14px 12px 18px;border-radius:14px 14px 0 0;box-shadow:0 -8px 24px rgba(0,0,0,0.3);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><b style="font-size:15px;">${esc(title)}</b><button type="button" id="mm-ep-close" style="border:none;background:#e2e8f0;border-radius:8px;width:34px;height:34px;font-size:16px;">✕</button></div>
      ${subtitle ? `<div style="font-size:13px;color:#334155;margin-bottom:10px;">${subtitle}</div>` : ''}
      <input id="mm-ep-input" type="password" inputmode="numeric" autocomplete="off" placeholder="Password" style="width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;letter-spacing:2px;font-family:monospace;">
      <div id="mm-ep-msg" style="font-size:12.5px;color:#b91c1c;margin-top:8px;min-height:16px;"></div>
      <button type="button" id="mm-ep-go" style="width:100%;margin-top:4px;border:none;background:#16a34a;color:#fff;font-weight:700;font-size:14px;border-radius:8px;padding:11px;">ตกลง</button>
    </div>`;
    this.el.appendChild(box);
    const input = box.querySelector('#mm-ep-input');
    const msg = box.querySelector('#mm-ep-msg');
    const close = () => this.closeStepSheet();
    box.querySelector('#mm-ep-close').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    const submit = () => {
      const expected = (localStorage.getItem('PDPLAN_EDIT_PASSWORD') || '1122').trim();
      if (input.value.trim() === expected) {
        this.editUnlocked = true;
        // The mobile edit password only gates the UI; saveWorkOrdersToFile/savePlanToFile() require the app's
        // main user mode to be "plan" or they silently no-op (data stays in memory until the page reloads and
        // the change is lost). Both gates already share the same password, so unlocking one unlocks the other.
        if (this.state.storageSync && typeof this.state.storageSync.setUserMode === 'function' && this.state.storageSync.getUserMode() !== 'plan') {
          this.state.storageSync.setUserMode('plan');
        }
        this.closeStepSheet();
        onSuccess();
      } else {
        msg.textContent = '❌ รหัสผ่านไม่ถูกต้อง';
        input.value = '';
        input.focus();
      }
    };
    box.querySelector('#mm-ep-go').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    setTimeout(() => input.focus(), 50);
  }

  openStepEditSheet(pdId, row) {
    this.closeStepSheet();
    const s = this.state;
    const opMap = (s.pdOpStatusMap && s.pdOpStatusMap[pdId]) || {};
    const curStatusRaw = String(opMap[String(row.stepNum)] || (row.status === 'Completed' ? 'Completed' : '') || row.status || 'Planned').trim();
    const STATUS_OPTS = ['Planned', 'Ready to Start', 'Active', 'Completed'];
    const curStatus = STATUS_OPTS.find(o => o.toLowerCase() === curStatusRaw.toLowerCase()) || 'Planned';
    const statusOptionsHtml = STATUS_OPTS.map(o => `<option value="${o}" ${o === curStatus ? 'selected' : ''}>${o}</option>`).join('');
    const machines = s.workCenterOrder && s.workCenterOrder.length ? s.workCenterOrder : Object.keys(s.workCenters || {});
    const machineOptionsHtml = machines.map(m => {
      const name = s.workCenters[m]?.name || m;
      const selected = m === row.machine || String(m).toLowerCase() === String(row.machine || '').toLowerCase();
      return `<option value="${esc(m)}" ${selected ? 'selected' : ''}>${esc(m)} - ${esc(name)}</option>`;
    }).join('');

    const box = document.createElement('div');
    box.id = 'mm-step-sheet';
    box.style.cssText = 'position:absolute;inset:0;z-index:6;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;';
    box.innerHTML = `<div style="width:100%;background:#fff;padding:14px 12px 18px;border-radius:14px 14px 0 0;box-shadow:0 -8px 24px rgba(0,0,0,0.3);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;"><b style="font-size:15px;">แก้ไข ${esc(row.stepNum)} · ${esc(row.name)}</b><button type="button" id="mm-es-close" style="border:none;background:#e2e8f0;border-radius:8px;width:34px;height:34px;font-size:16px;">✕</button></div>
      <label style="display:block;font-size:11.5px;color:#64748b;margin-bottom:4px;">สถานะ</label>
      <select id="mm-es-status" style="width:100%;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;margin-bottom:12px;">${statusOptionsHtml}</select>
      <label style="display:block;font-size:11.5px;color:#64748b;margin-bottom:4px;">เครื่องจักร</label>
      <select id="mm-es-machine" style="width:100%;box-sizing:border-box;font-size:15px;padding:10px 12px;border:1.5px solid #94a3b8;border-radius:8px;">${machineOptionsHtml}</select>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button type="button" id="mm-es-delete" style="flex:0 0 auto;border:1.5px solid #dc2626;background:#fff;color:#dc2626;font-weight:700;font-size:15px;border-radius:8px;padding:12px 16px;">🗑️ Delete</button>
        <button type="button" id="mm-es-save" style="flex:1;border:none;background:#2563eb;color:#fff;font-weight:700;font-size:15px;border-radius:8px;padding:12px;">💾 Save</button>
      </div>
    </div>`;
    this.el.appendChild(box);
    const close = () => this.closeStepSheet();
    box.querySelector('#mm-es-close').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    box.querySelector('#mm-es-save').addEventListener('click', () => {
      const newStatus = box.querySelector('#mm-es-status').value;
      const newMachine = box.querySelector('#mm-es-machine').value;
      this.saveStepEdit(pdId, row.stepNum, newStatus, newMachine);
      close();
      this.render(false); // back to the same PD page with the updated values
    });
    box.querySelector('#mm-es-delete').addEventListener('click', () => {
      if (!window.confirm(`ลบสถานีงาน ${row.stepNum} · ${row.name} ออกจาก ${pdId} ใช่หรือไม่?`)) return;
      this.deleteStep(pdId, row);
      close();
      this.render(false); // back to the same PD page with the station removed
    });
  }

  saveStepEdit(pdId, stepNum, newStatus, newMachine) {
    const s = this.state;
    s.saveStateToHistory();
    const shown = (s.pdOpStatusMap && s.pdOpStatusMap[pdId] && s.pdOpStatusMap[pdId][String(stepNum)]) || '';

    const job = (s.scheduledJobs || []).find(j => (j.woId || j.id) === pdId && j.stepNum === stepNum);
    if (job) {
      if (job.machine !== newMachine) job.manualMachine = true;
      job.machine = newMachine;
      job.originalMachine = newMachine;
    } else {
      const wo = (s.workOrders || []).find(w => w.id === pdId);
      const step = wo && wo.steps && wo.steps.find(st => st.stepNum === stepNum);
      if (step && step.machine !== newMachine) { step.machine = newMachine; step.manualMachine = true; }
    }
    // Saving only a machine change must not pin the status by hand
    const jobDone = Boolean(job && job.status === 'Completed');
    const unchanged = String(shown).toLowerCase() === newStatus.toLowerCase() || (!shown && newStatus === (jobDone ? 'Completed' : 'Planned'));
    if (!unchanged) s.setManualOpStatus(pdId, stepNum, newStatus);
    s.notify();
    // Mobile has no separate desktop-style "💾 Save" header button to commit a draft to Cloud later - this
    // Save button IS the final action, so push straight to Cloud now instead of leaving it as a local-only
    // draft that Cloud sync would silently overwrite back to the old value on the next load.
    if (typeof s.savePlanToFile === 'function') s.savePlanToFile(true);
    if (typeof s.saveWorkOrdersToFile === 'function') s.saveWorkOrdersToFile(true);
    this.showStepToast('✓ บันทึกการแก้ไขสถานีงานแล้ว');
  }

  deleteStep(pdId, row) {
    const s = this.state;
    s.saveStateToHistory();

    // Remember this exact (machine, name) station of this PD so a future Excel
    // import or app reload never brings it back - same rule the desktop PD
    // modal's Routing Steps table uses when a row is removed there.
    if (typeof s.getStepIdentityKey === 'function') {
      const key = s.getStepIdentityKey(pdId, row.machine, row.name);
      if (!s.removedStepHistory) s.removedStepHistory = {};
      s.removedStepHistory[key] = true;
    }

    s.scheduledJobs = (s.scheduledJobs || []).filter(j => !((j.woId || j.id) === pdId && j.stepNum === row.stepNum));
    const wo = (s.workOrders || []).find(w => w.id === pdId);
    if (wo && wo.steps) wo.steps = wo.steps.filter(st => st.stepNum !== row.stepNum);
    if (s.pdOpStatusMap && s.pdOpStatusMap[pdId]) delete s.pdOpStatusMap[pdId][String(row.stepNum)];
    if (s.pdDoneOps && s.pdDoneOps[pdId]) s.pdDoneOps[pdId] = s.pdDoneOps[pdId].filter(x => x.stepNum !== row.stepNum);

    s.notify();
    // Same reasoning as saveStepEdit(): commit straight to Cloud since mobile offers no other Save step.
    if (typeof s.savePlanToFile === 'function') s.savePlanToFile(true);
    if (typeof s.saveWorkOrdersToFile === 'function') s.saveWorkOrdersToFile(true);
    this.showStepToast('🗑️ ลบสถานีงานแล้ว');
  }

  showStepToast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:absolute;left:50%;bottom:16px;transform:translateX(-50%);background:#0f172a;color:#fff;font-size:12.5px;font-weight:600;padding:9px 16px;border-radius:20px;z-index:20;box-shadow:0 4px 14px rgba(0,0,0,0.3);';
    this.el.appendChild(t);
    setTimeout(() => t.remove(), 1800);
  }
}
