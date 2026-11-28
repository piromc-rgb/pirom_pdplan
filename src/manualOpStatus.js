// ==============================================================================
// Operation status set by hand (desktop PD popup, mobile PD page).
// pdOpStatusMap comes from the Status Overview and is not written to Plan.json, so the
// user's choice is kept in manualOpStatus (PD -> { step: { status, overridesDone } }),
// which is saved with the plan and applied on top of the imported statuses.
// Mixed into the state class.
// ==============================================================================

export const MANUAL_STATUS_OPTIONS = ['Planned', 'Ready to Start', 'Active', 'Completed'];

const isDone = (value) => ['completed', 'complete', 'closed'].includes(String(value || '').trim().toLowerCase());

const jobStatusFor = (status) => (status === 'Completed' ? 'Completed' : status === 'Active' ? 'Running' : 'Scheduled');

export const manualOpStatusMethods = {
  setManualOpStatus(pdId, stepNum, status) {
    if (!pdId || !stepNum || !MANUAL_STATUS_OPTIONS.includes(status)) return false;
    const step = String(stepNum);
    if (!this.manualOpStatus) this.manualOpStatus = {};
    if (!this.manualOpStatus[pdId]) this.manualOpStatus[pdId] = {};
    if (!this._pdOpStatusMap) this._pdOpStatusMap = {};
    const previous = this.manualOpStatus[pdId][step];
    const current = this._pdOpStatusMap[pdId]?.[step];
    const wasDone = isDone(current) || this._findPdStepJob(pdId, step)?.status === 'Completed';
    this.manualOpStatus[pdId][step] = {
      status,
      // Set when the user takes a finished step back: the Status Overview must not close it again
      overridesDone: status !== 'Completed' && (wasDone || Boolean(previous?.overridesDone))
    };
    // A Force close of this step would otherwise win over the choice
    if (status !== 'Completed' && this.completedOpHistory?.[pdId]) delete this.completedOpHistory[pdId][step];

    // The PD needs an entry for every step, or one Completed step would read as "all steps Completed"
    if (!this._pdOpStatusMap[pdId]) this._pdOpStatusMap[pdId] = {};
    const ops = this._pdOpStatusMap[pdId];
    this._pdSteps(pdId).forEach(s => {
      const key = String(s.stepNum);
      if (!ops[key]) ops[key] = s.status === 'Completed' ? 'Completed' : 'Planned';
    });
    ops[step] = status;

    const job = this._findPdStepJob(pdId, step);
    if (job) this._setJobFromManualStatus(job, status);
    const backlogStep = this.workOrders?.find(w => w.id === pdId)?.steps?.find(s => String(s.stepNum) === step);
    if (backlogStep) backlogStep.opStatus = status;
    return true;
  },

  // A status button of the Work Center Terminal is newer than an earlier hand-set value
  followManualOpStatus(job, jobStatus) {
    const pdId = job?.woId || job?.id;
    const step = String(job?.stepNum || '');
    if (!this.manualOpStatus?.[pdId]?.[step]) return;
    const status = jobStatus === 'Completed' ? 'Completed' : jobStatus === 'Running' ? 'Active' : null;
    if (status) this.manualOpStatus[pdId][step] = { status, overridesDone: false };
    else delete this.manualOpStatus[pdId][step];
    const ops = this._pdOpStatusMap?.[pdId];
    if (ops) ops[step] = status || 'Planned';
  },

  // Put the hand-set values on top of an imported Status Overview map
  applyManualOpStatusToMap(map) {
    if (!map) return;
    Object.entries(this.manualOpStatus || {}).forEach(([pdId, steps]) => {
      // Without the PD's other steps a single entry would be misread, so build them first
      if (!map[pdId]) {
        const known = this._pdSteps(pdId);
        if (known.length === 0) return;
        map[pdId] = {};
        known.forEach(s => { map[pdId][String(s.stepNum)] = s.status === 'Completed' ? 'Completed' : 'Planned'; });
      }
      Object.entries(steps || {}).forEach(([step, entry]) => {
        // ERP finishing a step later is newer than a hand-set "not finished" (unless the user reopened it)
        if (entry.status !== 'Completed' && !entry.overridesDone && isDone(map[pdId][step])) return;
        map[pdId][step] = entry.status;
      });
    });
  },

  applyManualOpStatusToJobs() {
    const manual = this.manualOpStatus || {};
    (this.scheduledJobs || []).forEach(job => {
      const pdId = job.woId || job.id;
      const entry = manual[pdId]?.[String(job.stepNum)];
      if (!entry) return;
      const mapped = this._pdOpStatusMap?.[pdId]?.[String(job.stepNum)];
      if (entry.status !== 'Completed' && !entry.overridesDone && isDone(mapped)) return;
      // Running / Paused / Setup are live shop-floor states of an unfinished step: keep them
      if (entry.status !== 'Completed' && ['Running', 'Paused', 'Setup'].includes(job.status)) return;
      this._setJobFromManualStatus(job, entry.status);
    });
  },

  _setJobFromManualStatus(job, status) {
    job.status = jobStatusFor(status);
    job.opStatus = status;
    delete job.erpCompleted;
    delete job.statusBeforeErp;
  },

  _findPdStepJob(pdId, step) {
    return (this.scheduledJobs || []).find(j => (j.woId || j.id) === pdId && String(j.stepNum) === String(step));
  },

  _pdSteps(pdId) {
    const backlog = this.workOrders?.find(w => w.id === pdId)?.steps || [];
    const jobs = (this.scheduledJobs || []).filter(j => (j.woId || j.id) === pdId);
    return [...backlog, ...jobs].filter(s => s.stepNum);
  }
};
