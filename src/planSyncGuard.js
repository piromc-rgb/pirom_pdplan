// ==============================================================================
// Keeps an open app in step with Plan.json on the Cloud (it is shared by desktop and
// mobile, and every Save replaces the whole file):
//  - watches the file's updatedAt and reloads the plan when another device saved it
//  - asks before a Save would overwrite a plan newer than the one loaded here
// Mixed into StorageSyncManager.prototype.
// ==============================================================================

const WATCH_INTERVAL_MS = 60000;
const MIN_CHECK_GAP_MS = 15000;
const STAMP_TIMEOUT_MS = 25000;

export const planSyncGuard = {
  // updatedAt of Plan.json on the Cloud, or null when it cannot be read
  async fetchRemotePlanStamp() {
    const endpoint = this.getEndpointUrl();
    if (!endpoint || !endpoint.startsWith('http') || endpoint.includes('drive.google.com')) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), STAMP_TIMEOUT_MS);
    try {
      const sep = endpoint.includes('?') ? '&' : '?';
      const res = await fetch(`${endpoint}${sep}action=check-cloud-status&t=${Date.now()}`, { signal: ctrl.signal, cache: 'no-cache' });
      const json = res.ok ? await res.json() : null;
      return (json && json.status === 'success' && json.files?.planJson?.updatedAt) || null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  },

  // Remember which Cloud version the plan on screen came from
  setPlanBaseStamp(stampOrPromise) {
    this._planBase = Promise.resolve(stampOrPromise);
  },

  getPlanBaseStamp() {
    return this._planBase || Promise.resolve(null);
  },

  startPlanWatcher() {
    if (typeof window === 'undefined' || this._planWatcher) return;
    window.addEventListener('pointerdown', () => { this._pointerDown = true; }, true);
    ['pointerup', 'pointercancel', 'blur'].forEach(type => window.addEventListener(type, () => { this._pointerDown = false; }, true));
    const checkSoon = () => {
      if (Date.now() - (this._lastPlanCheck || 0) >= MIN_CHECK_GAP_MS) this.checkForNewerPlan();
    };
    window.addEventListener('focus', checkSoon);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkSoon(); });
    this._planWatcher = setInterval(() => this.checkForNewerPlan(), WATCH_INTERVAL_MS);
  },

  // True while reloading the plan would pull the data out from under the user
  isUserBusy() {
    if (typeof document === 'undefined') return false;
    if (this._pointerDown) return true;
    const el = document.activeElement;
    if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(el.type)))) return true;
    return Boolean(document.querySelector('.modal-overlay:not(.hidden), #mm-step-sheet'));
  },

  async checkForNewerPlan() {
    if (this._checkingPlan || !this.isAutoSyncEnabled() || this._pushInFlight || this.isSavingToCloud) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this._checkingPlan = true;
    this._lastPlanCheck = Date.now();
    try {
      const pushesBefore = this._pushCount || 0;
      const remote = await this.fetchRemotePlanStamp();
      if (!remote || remote === await this.getPlanBaseStamp()) return;
      const canApply = () => !this.hasUnsavedChanges && !this._pushInFlight && (this._pushCount || 0) === pushesBefore && !this.isUserBusy();
      if (this.hasUnsavedChanges) {
        if (this._warnedStamp !== remote) {
          this._warnedStamp = remote;
          this.showToast('⚠️ มีแผนใหม่กว่าบน Cloud แต่เครื่องนี้มีการแก้ไขที่ยังไม่ Save จึงไม่โหลดทับ', 'error');
        }
        return;
      }
      if (!canApply()) return; // next tick
      if (await this.pullFromCloud(true, { auto: true, stamp: remote, canApply })) {
        this.showToast('🔄 โหลดแผนล่าสุดจาก Cloud แล้ว', 'info');
      }
    } finally {
      this._checkingPlan = false;
    }
  },

  // Runs one Cloud save at a time. Resolves false when the user declined to overwrite a newer plan.
  runGuardedPush(send) {
    this._pushInFlight = (this._pushInFlight || 0) + 1;
    this._pushCount = (this._pushCount || 0) + 1;
    const run = async () => {
      try {
        const remote = await this.fetchRemotePlanStamp();
        if (remote && remote !== await this.getPlanBaseStamp() && !this.confirmOverwrite(remote)) {
          this.onOverwriteDeclined();
          return false;
        }
        await send();
        this.setPlanBaseStamp(await this.fetchRemotePlanStamp());
        return true;
      } finally {
        this._pushInFlight -= 1;
      }
    };
    const result = (this._pushChain || Promise.resolve()).then(run);
    this._pushChain = result.catch(() => {});
    return result;
  },

  confirmOverwrite(remoteStamp) {
    const when = new Date(remoteStamp).toLocaleString('th-TH');
    return window.confirm(`⚠️ แผนบน Cloud ถูกบันทึกจากที่อื่น (${when}) และใหม่กว่าแผนที่เปิดอยู่\n\nกด OK = บันทึกทับ (การแก้ไขจากที่อื่นจะหาย)\nกด Cancel = ไม่บันทึก`);
  },

  onOverwriteDeclined() {
    if (this.getUserMode() === 'plan') {
      this.hasUnsavedChanges = true;
      this.updateSaveButtonUI();
      this.updateStatusBadge();
      this.showToast('ไม่ได้บันทึก: เปิดแอปใหม่เพื่อโหลดแผนล่าสุด (การแก้ไขที่ยังไม่ Save จะหาย)', 'error');
      return;
    }
    // View mode keeps no draft: drop the rejected change by loading the Cloud plan again
    this.showToast('ไม่ได้บันทึก: กำลังโหลดแผนล่าสุด กรุณาทำรายการใหม่', 'error');
    setTimeout(() => this.pullFromCloud(true, { auto: true }), 0);
  }
};
