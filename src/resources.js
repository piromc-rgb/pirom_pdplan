import { getPriorityWeight, computeHybridFlow, HYBRID_MIN_DAYS, HYBRID_DAY_HOURS } from './scheduler.js';
import { getJobPriority, isJobPriorityVisible, isJobProjectVisible, isJobCustomerVisible, isJobPdRangeVisible, isPdMatchingRange } from './gantt.js';

function parseColorToHex(colorStr) {
  if (!colorStr) return '#0284c7';
  if (colorStr.startsWith('#')) {
    if (colorStr.length === 4) {
      return '#' + colorStr[1] + colorStr[1] + colorStr[2] + colorStr[2] + colorStr[3] + colorStr[3];
    }
    return colorStr.slice(0, 7);
  }
  const s = String(colorStr).toLowerCase();
  if (s.includes('red') || s.includes('ef4444')) return '#ef4444';
  if (s.includes('teal') || s.includes('0284c7')) return '#0284c7';
  if (s.includes('green') || s.includes('16a34a')) return '#16a34a';
  if (s.includes('orange') || s.includes('ea580c')) return '#ea580c';
  if (s.includes('purple') || s.includes('7c3aed')) return '#7c3aed';
  if (s.includes('secondary') || s.includes('64748b')) return '#64748b';
  return '#0284c7';
}

export class ResourcesController {
  constructor(state) {
    this.state = state;
    this.activeToolTab = 'nest'; // 'nest' | 'split'
    this.activeRightTab = 'resources'; // 'resources' | 'priority' | 'project' | 'pdrange' | 'customer'
    this.showingPieView = false;
    this.customerSearchQuery = '';
    this.projectSearchQuery = '';

    this.initElements();
    this.bindEvents();
  }

  initElements() {
    this.oeeList = document.getElementById('oee-list');
    this.oeePieView = document.getElementById('oee-pie-view');

    // Tools tabs
    this.toolTabNest = document.getElementById('tool-tab-nest');
    this.toolTabSplit = document.getElementById('tool-tab-split');
    this.nestPanel = document.getElementById('nest-tool-panel');
    this.splitPanel = document.getElementById('split-tool-panel');
    
    // Nest Tool UI
    this.nestCandidatesList = document.getElementById('nest-candidates-list');
    this.btnCreateNest = document.getElementById('btn-create-nest');

    // Split Tool UI
    this.splitJobSelect = document.getElementById('split-job-select');
    this.splitPreviewBox = document.getElementById('split-preview-box');
    this.splitOrigQty = document.getElementById('split-orig-qty');
    this.splitNewQty = document.getElementById('split-new-qty');
    this.splitOrigHours = document.getElementById('split-orig-hours');
    this.splitNewHours = document.getElementById('split-new-hours');
    this.btnExecuteSplit = document.getElementById('btn-execute-split');

    // Sidebar Right Tabs
    this.tabRightResources = document.getElementById('tab-right-resources');
    this.tabRightPriority = document.getElementById('tab-right-priority');
    this.tabRightProject = document.getElementById('tab-right-project');
    this.tabRightGenka = document.getElementById('tab-right-pdrange');
    this.tabRightCustomer = document.getElementById('tab-right-customer');
    this.panelRightResources = document.getElementById('panel-right-resources');
    this.panelRightPriority = document.getElementById('panel-right-priority');
    this.panelRightProject = document.getElementById('panel-right-project');
    this.panelRightGenka = document.getElementById('panel-right-pdrange');
    this.panelRightCustomer = document.getElementById('panel-right-customer');

    // Dynamic Priority Filters Container
    this.priorityFiltersContainer = document.getElementById('priority-filters-container');
    this.projectFiltersContainer = document.getElementById('project-filters-container');
    this.projectSearchInput = document.getElementById('project-search-input');
    this.customerFiltersContainer = document.getElementById('customer-filters-container');
    this.customerSearchInput = document.getElementById('customer-search-input');
  }

  bindEvents() {
    this.toolTabNest.addEventListener('click', () => this.switchToolTab('nest'));
    this.toolTabSplit.addEventListener('click', () => this.switchToolTab('split'));
    
    // Nest actions
    this.btnCreateNest.addEventListener('click', () => this.executeNesting());
    
    // Split actions
    this.splitJobSelect.addEventListener('change', () => this.previewSplit());
    this.btnExecuteSplit.addEventListener('click', () => this.executeSplit());

    // Sidebar Right Tab actions
    this.tabRightResources.addEventListener('click', () => this.switchRightTab('resources'));
    if (this.tabRightPriority) {
      this.tabRightPriority.addEventListener('click', () => this.switchRightTab('priority'));
    }
    if (this.tabRightProject) {
      this.tabRightProject.addEventListener('click', () => this.switchRightTab('project'));
    }
    this.tabRightGenka.addEventListener('click', () => this.switchRightTab('pdrange'));
    if (this.tabRightCustomer) {
      this.tabRightCustomer.addEventListener('click', () => this.switchRightTab('customer'));
    }

    // Resource usage pie chart - toggles the sidebar between the OEE list and the pie view
    this.btnResourcePie = document.getElementById('btn-resource-pie');
    if (this.btnResourcePie) {
      this.btnResourcePie.addEventListener('click', () => {
        this.showingPieView = !this.showingPieView;
        this.renderOEE();
      });
    }

    // PD Range Filter Events
    const btnAddPdRange = document.getElementById('btn-add-pdrange');
    const inputPdRange = document.getElementById('input-pdrange');
    if (btnAddPdRange && inputPdRange) {
      btnAddPdRange.addEventListener('click', () => {
        const val = inputPdRange.value.trim().toUpperCase();
        if (!val) return;
        
        let start = val, end = null;
        if (val.includes('-')) {
          const parts = val.split('-');
          start = parts[0].trim();
          end = parts[1].trim();
        }
        
        // Prevent duplicate exact same ranges
        const exists = this.state.activePdRanges.some(r => r.start === start && r.end === end);
        if (!exists) {
          this.state.activePdRanges.push({ start, end, enabled: true, favorite: false });
          inputPdRange.value = '';
          this.state.notify();
        }
      });
      inputPdRange.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') btnAddPdRange.click();
      });
    }

    document.getElementById('btn-pdrange-select-all')?.addEventListener('click', () => {
      this.state.activePdRanges.forEach(r => r.enabled = true);
      this.state.persistStarredPdRanges();
      this.state.notify();
    });
    document.getElementById('btn-pdrange-deselect-all')?.addEventListener('click', () => {
      this.state.activePdRanges.forEach(r => r.enabled = false);
      this.state.persistStarredPdRanges();
      this.state.notify();
    });
    document.getElementById('btn-pdrange-clear-all')?.addEventListener('click', () => {
      this.state.activePdRanges = [];
      this.state.persistStarredPdRanges();
      this.state.notify();
    });

    document.getElementById('btn-pdrange-mark-completed')?.addEventListener('click', () => {
      const pdIds = this.getPdIdsInEnabledRanges();
      if (pdIds.length === 0) return;
      const confirmed = window.confirm(`ยืนยันผลิตเสร็จแล้ว ${pdIds.length} PD?\nรายการจะถูกลบออกจากบอร์ดและบันทึกเป็น PD ที่ผลิตเสร็จแล้ว`);
      if (!confirmed) return;
      this.state.markPdsCompletedAndRemoveBulk(pdIds);
    });

    // Priority filter Select All / Deselect All
    document.getElementById('btn-priority-select-all')?.addEventListener('click', () => {
      if (this.state.ganttMode === 'assembly') { this.state.ganttController?.showToast?.('⚠️ โหมด Assembly Set เลือก Priority ได้ครั้งละ 1 ชุด (Single select)', 'error'); return; }
      const shown = this._shownPriorities;
      Object.keys(this.state.activePriorities).forEach(k => { if (!shown || shown.has(k)) this.state.activePriorities[k] = true; });
      this.state.notify();
    });
    document.getElementById('btn-priority-deselect-all')?.addEventListener('click', () => {
      const shown = this._shownPriorities;
      Object.keys(this.state.activePriorities).forEach(k => { if (!shown || shown.has(k)) this.state.activePriorities[k] = false; });
      this.state.notify();
    });

    document.getElementById('btn-wc-ready-to-start')?.addEventListener('click', () => this.showReadyToStart());

    // Project filter Select All / Deselect All
    document.getElementById('btn-project-summary')?.addEventListener('click', () => this.showProjectSummary());
    document.getElementById('btn-project-fast-track')?.addEventListener('click', () => this.showFastTrack());
    document.getElementById('btn-project-set-priority')?.addEventListener('click', () => this.applySummaryPriorities());
    document.getElementById('btn-project-select-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeProjects).forEach(k => { this.state.activeProjects[k] = true; });
      this.state.notify();
    });
    document.getElementById('btn-project-deselect-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeProjects).forEach(k => { this.state.activeProjects[k] = false; });
      this.state.notify();
    });

    // Customer filter Select All / Deselect All
    document.getElementById('btn-customer-select-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeCustomers).forEach(k => { this.state.activeCustomers[k] = true; });
      this.state.notify();
    });
    document.getElementById('btn-customer-deselect-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeCustomers).forEach(k => { this.state.activeCustomers[k] = false; });
      this.state.notify();
    });
    document.getElementById('btn-customer-select-filtered')?.addEventListener('click', () => {
      // Isolate the search results: turn on every customer matching the current
      // search box text and turn off everything else (an empty query matches all,
      // same as "เลือกทั้งหมด").
      const query = (this.customerSearchQuery || '').trim().toLowerCase();
      Object.keys(this.state.activeCustomers).forEach(k => {
        this.state.activeCustomers[k] = !query || k.toLowerCase().includes(query);
      });
      this.state.notify();
    });
    if (this.customerSearchInput) {
      this.customerSearchInput.addEventListener('input', () => {
        this.customerSearchQuery = this.customerSearchInput.value;
        this.renderCustomerFilters();
      });
    }
    if (this.projectSearchInput) {
      this.projectSearchInput.addEventListener('input', () => {
        this.projectSearchQuery = this.projectSearchInput.value;
        this.renderProjectFilters();
      });
    }

    // Work Center filter Select All / Deselect All
    document.getElementById('btn-wc-select-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeWorkCenters).forEach(k => { this.state.activeWorkCenters[k] = true; });
      this.state.notify();
    });
    document.getElementById('btn-wc-deselect-all')?.addEventListener('click', () => {
      Object.keys(this.state.activeWorkCenters).forEach(k => { this.state.activeWorkCenters[k] = false; });
      this.state.notify();
    });
    document.getElementById('btn-wc-deselect-zero')?.addEventListener('click', () => {
      Object.keys(this.state.activeWorkCenters).forEach(k => {
        if (this.state.getMachineOEE(k).oee === 0) {
          this.state.activeWorkCenters[k] = false;
        }
      });
      this.state.notify();
    });

    // Events for dynamic priority/project filters are bound during dynamic rendering
  }

  switchToolTab(tab) {
    this.activeToolTab = tab;
    if (tab === 'nest') {
      this.toolTabNest.classList.add('active');
      this.toolTabSplit.classList.remove('active');
      this.nestPanel.classList.remove('hidden');
      this.splitPanel.classList.add('hidden');
    } else {
      this.toolTabNest.classList.remove('active');
      this.toolTabSplit.classList.add('active');
      this.nestPanel.classList.add('hidden');
      this.splitPanel.classList.remove('hidden');
    }
  }

  switchRightTab(tab) {
    this.activeRightTab = tab;
    const tabs = [this.tabRightResources, this.tabRightPriority, this.tabRightProject, this.tabRightGenka, this.tabRightCustomer];
    const panels = [this.panelRightResources, this.panelRightPriority, this.panelRightProject, this.panelRightGenka, this.panelRightCustomer];

    tabs.forEach(t => { if (t) t.classList.remove('active'); });
    panels.forEach(p => { if (p) p.classList.add('hidden'); });

    if (tab === 'resources') {
      this.tabRightResources.classList.add('active');
      this.panelRightResources.classList.remove('hidden');
    } else if (tab === 'priority') {
      if (this.tabRightPriority) this.tabRightPriority.classList.add('active');
      if (this.panelRightPriority) this.panelRightPriority.classList.remove('hidden');
    } else if (tab === 'project') {
      if (this.tabRightProject) this.tabRightProject.classList.add('active');
      if (this.panelRightProject) this.panelRightProject.classList.remove('hidden');
    } else if (tab === 'pdrange') {
      this.tabRightGenka.classList.add('active');
      this.panelRightGenka.classList.remove('hidden');
    } else if (tab === 'customer') {
      if (this.tabRightCustomer) this.tabRightCustomer.classList.add('active');
      if (this.panelRightCustomer) this.panelRightCustomer.classList.remove('hidden');
    }
    this.render();
  }

  renderPriorityFilters() {
    if (!this.priorityFiltersContainer) return;
    
    // 1. Get all unique priorities from state.scheduledJobs and state.workOrders.
    // The list only shows priorities of the Projects ticked in the Project tab (`shown`); `priorities` keeps every
    // priority so the visibility state of the hidden ones is not thrown away.
    const projActive = (obj) => this.state.activeProjects[obj.project || 'General'] !== false;
    const priorities = new Set();
    const shown = new Set();
    this.state.scheduledJobs.forEach(job => {
      const p = getJobPriority(job, this.state);
      priorities.add(p);
      if (projActive(job)) shown.add(p);
    });
    this.state.workOrders.forEach(wo => {
      const p = (wo.priority !== undefined && wo.priority !== null && String(wo.priority).trim() !== '') ? String(wo.priority).trim() : 'Normal';
      priorities.add(p);
      if (projActive(wo)) shown.add(p);
    });
    this._shownPriorities = shown;
    // When the list is narrowed by the Project tab the Project / Customer name is redundant, so it is not shown
    const projectFiltered = Object.keys(this.state.activeProjects || {}).some(k => this.state.activeProjects[k] === false);
    
    // Sort priorities by numeric priority weight ascending (lower numbers first)
    const sortedAll = Array.from(priorities).sort((a, b) => {
      const pA = getPriorityWeight(a);
      const pB = getPriorityWeight(b);
      if (pA !== pB) return pA - pB;
      return a.localeCompare(b);
    });
    
    // 2. Count distinct PDs for each priority (a PD on the board has one job per routing step, so counting jobs over-counts)
    const pdSets = {};
    sortedAll.forEach(p => pdSets[p] = new Set());
    this.state.scheduledJobs.forEach(job => {
      if (!projActive(job)) return;
      const p = getJobPriority(job, this.state);
      pdSets[p].add(job.woId || job.id);
    });
    this.state.workOrders.forEach(wo => {
      if (!projActive(wo)) return;
      const p = (wo.priority !== undefined && wo.priority !== null && String(wo.priority).trim() !== '') ? String(wo.priority).trim() : 'Normal';
      pdSets[p].add(wo.id);
    });
    const counts = {};
    sortedAll.forEach(p => counts[p] = pdSets[p].size);
    const sortedPriorities = sortedAll.filter(p => shown.has(p));
    
    // 3. Update state.activePriorities keys. If a key is new, default to true.
    sortedAll.forEach(p => {
      if (this.state.activePriorities[p] === undefined) {
        this.state.activePriorities[p] = true;
      }
    });
    
    // Clean up old priorities that are no longer in scheduledJobs or workOrders
    Object.keys(this.state.activePriorities).forEach(p => {
      if (!priorities.has(p)) {
        delete this.state.activePriorities[p];
      }
    });

    // Summary Project Order gives the machine / work detail of each Priority NO (e.g. "AMW-4-1 Chain Conveyor Straight L1500"),
    // shown after the Customer name. Loaded once in the background, then the list is drawn again.
    if (!this.state.projectPrioritySummary && !this._summaryPriLoading && this.state.storageSync?.loadSummaryProjectOrder) {
      this._summaryPriLoading = true;
      this.state.storageSync.loadSummaryProjectOrder().then(sum => { if (sum) this.state.notify(); }).catch(() => {});
    }
    const summaryDetailFor = (p) => {
      const sum = this.state.projectPrioritySummary;
      if (!sum || !/^\d+$/.test(String(p).trim())) return '';
      const n = Number(p);
      const projs = new Set();
      this.state.scheduledJobs.forEach(j => { if (projActive(j) && getJobPriority(j, this.state) === String(p).trim()) projs.add(String(j.project || 'General').trim()); });
      (this.state.workOrders || []).forEach(w => { if (projActive(w) && String(w.priority ?? '').trim() === String(p).trim()) projs.add(String(w.project || 'General').trim()); });
      const names = [];
      projs.forEach(proj => (sum[proj] || []).forEach(e => {
        if (String(e.status).trim().toLowerCase() === 'active' && Math.floor(Number(e.priority)) === n && e.name && !names.includes(e.name)) names.push(e.name);
      }));
      return names.join(', ');
    };
    // PD range(s) (Start-End) of a Priority from the same Summary rows (Active only)
    const summaryRangeFor = (p) => {
      const sum = this.state.projectPrioritySummary;
      if (!sum || !/^\d+$/.test(String(p).trim())) return '';
      const n = Number(p);
      const projs = new Set();
      this.state.scheduledJobs.forEach(j => { if (projActive(j) && getJobPriority(j, this.state) === String(p).trim()) projs.add(String(j.project || 'General').trim()); });
      (this.state.workOrders || []).forEach(w => { if (projActive(w) && String(w.priority ?? '').trim() === String(p).trim()) projs.add(String(w.project || 'General').trim()); });
      const ranges = [];
      projs.forEach(proj => (sum[proj] || []).forEach(e => {
        if (String(e.status).trim().toLowerCase() === 'active' && Math.floor(Number(e.priority)) === n) {
          const r = e.start === e.end ? e.start : `${e.start}-${e.end}`;
          if (!ranges.includes(r)) ranges.push(r);
        }
      }));
      return ranges.join(', ');
    };

    // Delivery target of a Priority = earliest เป้าส่งเครื่อง (Setup รายการเครื่องจักร) among the machines of that Priority
    // (machine -> Priority from the Summary Project Order ranges), looked at only in the Projects ticked in the filter.
    const deliveryTargetFor = (p) => {
      if (!/^\d+$/.test(String(p).trim())) return null;
      const n = Number(p);
      let best = null;
      Object.keys(this.state.projectMachineLists || {}).forEach(proj => {
        if (this.state.activeProjects[proj] === false) return;
        (this.state.projectMachineLists[proj] || []).forEach(r => {
          const m = String(r.targetDate || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          if (!m || !r.itemCode) return;
          const pi = this.state.getProjectItemPriority(proj, String(r.itemCode).trim());
          if (!pi || pi.priority !== n) return;
          const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
          if (!best || d < best) best = d;
        });
      });
      return best;
    };
    if (!document.getElementById('priority-delivery-blink-style')) {
      const st = document.createElement('style');
      st.id = 'priority-delivery-blink-style';
      st.textContent = '@keyframes priority-delivery-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.15; } } .priority-delivery-late { color: #dc2626; font-weight: 800; animation: priority-delivery-blink 1s infinite; } .priority-delivery-ok { color: #166534; font-weight: 800; }';
      document.head.appendChild(st);
    }

    // 4. Generate HTML elements
    this.priorityFiltersContainer.innerHTML = '';
    
    if (sortedPriorities.length === 0) {
      this.priorityFiltersContainer.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">No priorities found.</div>';
      return;
    }
    
    sortedPriorities.forEach(p => {
      const label = document.createElement('label');
      label.style.cssText = 'display: flex; align-items: flex-start; gap: 8px; cursor: pointer; user-select: none; margin-bottom: 6px; padding: 4px 6px; border-radius: 6px; transition: background 0.2s;';
      
      const isChecked = this.state.activePriorities[p] !== false;
      const count = counts[p] || 0;
      
      // Select bullet color based on priority name or custom priorityColors
      let dotColor = 'var(--text-secondary)';
      let shadow = '';
      const pLower = p.toLowerCase();
      if (this.state.priorityColors && this.state.priorityColors[p]) {
        dotColor = this.state.priorityColors[p];
        shadow = `box-shadow: 0 0 8px ${dotColor};`;
      } else if (pLower.includes('hot') || pLower.includes('ด่วน') || pLower.includes('urgent') || pLower.includes('critical')) {
        dotColor = 'var(--accent-red)';
        shadow = 'box-shadow: 0 0 8px var(--accent-red);';
      } else if (pLower.includes('normal') || pLower.includes('ปกติ') || pLower.includes('medium')) {
        dotColor = 'var(--accent-teal)';
        shadow = 'box-shadow: 0 0 8px var(--accent-teal);';
      } else if (pLower.includes('low') || pLower.includes('ต่ำ')) {
        dotColor = 'var(--text-secondary)';
      } else {
        // Generate a pseudo-random color based on hash of name
        let hash = 0;
        for (let i = 0; i < p.length; i++) {
          hash = p.charCodeAt(i) + ((hash << 5) - hash);
        }
        const c = (hash & 0x00FFFFFF).toString(16).toUpperCase();
        dotColor = '#' + '00000'.substring(0, 6 - c.length) + c;
      }
      const hexColor = parseColorToHex(dotColor);

      // Find customer(s) associated with this priority
      const pCustomers = new Set();
      this.state.scheduledJobs.forEach(j => {
        if (!projActive(j)) return;
        const jobP = String(j.priority || this.state.workOrders?.find(wo => wo.id === j.woId)?.priority || 'Normal').trim();
        if (jobP === String(p).trim()) {
          const cust = j.customer || this.state.workOrders?.find(wo => wo.id === j.woId)?.customer;
          if (cust && cust.trim() && cust !== 'Unknown') pCustomers.add(cust.trim());
        }
      });
      if (this.state.workOrders) {
        this.state.workOrders.forEach(wo => {
          if (!projActive(wo)) return;
          const woP = String(wo.priority || 'Normal').trim();
          if (woP === String(p).trim()) {
            if (wo.customer && wo.customer.trim() && wo.customer !== 'Unknown') pCustomers.add(wo.customer.trim());
          }
        });
      }
      const customerList = Array.from(pCustomers);
      const summaryDetail = summaryDetailFor(p);
      const summaryRange = summaryRangeFor(p);
      const customerStr = customerList.length > 0 ? customerList.join(', ') : '';

      // Calculate production date range & find the last task for this priority from scheduled jobs
      // (jobs on a Work Center hidden via the Resources tab checkboxes don't count towards Finish Date)
      const priorityJobs = this.state.scheduledJobs.filter(j => {
        const jobP = String(j.priority || this.state.workOrders?.find(wo => wo.id === j.woId)?.priority || 'Normal').trim();
        return jobP === String(p).trim() && projActive(j) && typeof j.startHour === 'number' && !isNaN(j.startHour) && this.state.activeWorkCenters[j.machine] !== false;
      });
      let dateRangeStr = '-';
      let planEnd = null;
      let lastTaskStr = 'ยังไม่มีงานบนกระดาน';
      let fullTooltip = `Priority: ${p}${customerStr ? ' (' + customerStr + ')' : ''} - ยังไม่มีแผนงานผลิต`;
      let minStartHour = Infinity;
      let maxFinishHour = -Infinity;
      let lastJob = null;

      if (priorityJobs.length > 0) {
        priorityJobs.forEach(j => {
          const est = (typeof j.estHours === 'number' && j.estHours > 0) ? j.estHours : 1.0;
          const finish = j.startHour + est;
          if (j.startHour < minStartHour) minStartHour = j.startHour;
          if (finish > maxFinishHour) {
            maxFinishHour = finish;
            lastJob = j;
          }
        });

        const dStart = this.state.workingHourToDate(minStartHour);
        const dEnd = this.state.workingHourToDate(maxFinishHour);
        if (dStart && !isNaN(dStart.getTime()) && dEnd && !isNaN(dEnd.getTime())) {
          const sDay = dStart.getDate();
          const sMonth = dStart.getMonth() + 1;
          const sYear = String(dStart.getFullYear()).slice(-2);
          const sTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
          
          const eDay = dEnd.getDate();
          const eMonth = dEnd.getMonth() + 1;
          const eYear = String(dEnd.getFullYear()).slice(-2);
          const eTime = `${String(dEnd.getHours()).padStart(2, '0')}:${String(dEnd.getMinutes()).padStart(2, '0')}`;

          const startDayMidnight = new Date(dStart.getFullYear(), dStart.getMonth(), dStart.getDate());
          const endDayMidnight = new Date(dEnd.getFullYear(), dEnd.getMonth(), dEnd.getDate());
          planEnd = endDayMidnight;
          const calDays = Math.max(1, Math.round((endDayMidnight - startDayMidnight) / (1000 * 60 * 60 * 24)) + 1);
          const daySuffix = calDays === 1 ? '1 วัน' : `${calDays} วัน`;
          
          dateRangeStr = `${sDay}/${sMonth}/${sYear} - ${eDay}/${eMonth}/${eYear} (${daySuffix})`;
          lastTaskStr = `Last Task: ${eDay}/${sMonth}/${eYear} ${eTime}`;
          const lastTaskDetail = lastJob ? `\n• Last Task: ${lastJob.woId || lastJob.id} - ${lastJob.stepName || lastJob.name || lastJob.partName || ''} (${this.state.getMachineDisplayName(lastJob.machine)})` : '';
          fullTooltip = `Priority: ${p}${customerStr ? ' (Customer: ' + customerStr + ')' : ''}\n• แผนการผลิต: ${sDay}/${sMonth}/${dStart.getFullYear()} ${sTime} ถึง ${eDay}/${eMonth}/${dEnd.getFullYear()} ${eTime} (รวม ${calDays} วัน)${lastTaskDetail}\n(คลิกที่วันเสร็จเพื่อเลื่อน Gantt ไปยัง Last Task)`;
        }
      }
      
      // เป้าส่งเครื่อง: red blinking when the last planned day is later than the target, dark green (steady) when on time
      const dTarget = deliveryTargetFor(p);
      let deliveryHtml = '';
      let deliveryTitle = '';
      if (dTarget) {
        const tStr = `${dTarget.getDate()}/${dTarget.getMonth() + 1}/${String(dTarget.getFullYear()).slice(-2)}`;
        const late = planEnd ? planEnd > dTarget : null;
        const cls = late === null ? '' : (late ? 'priority-delivery-late' : 'priority-delivery-ok');
        deliveryTitle = `\n• เป้าส่งเครื่อง: ${tStr}${late === null ? ' (ยังไม่มีแผนบนกระดาน)' : (late ? ' — แผนวันสุดท้ายช้ากว่าเป้า' : ' — ทันเป้า')}`;
        deliveryHtml = `<span class="${cls}" style="white-space: nowrap; font-size: 9px;${late === null ? ' color: var(--text-secondary); font-weight: 700;' : ''}">🎯 ส่งเครื่อง ${tStr}</span>`;
      }
      label.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px; flex-shrink: 0; margin-top: 2px;">
          <input type="checkbox" style="width: auto; margin: 0; cursor: pointer;" ${isChecked ? 'checked' : ''} title="Hide / Unhide Priority (ซ่อน/แสดง)">
          <div style="position: relative; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">
            <input type="color" class="priority-color-input" data-priority="${p}" value="${hexColor}" style="position: absolute; opacity: 0; width: 100%; height: 100%; cursor: pointer; left: 0; top: 0; padding: 0; margin: 0; border: none; z-index: 2;">
            <span class="color-swatch-icon" style="display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 3px; background-color: ${dotColor}; color: #ffffff; font-size: 8px; border: 1px solid rgba(255,255,255,0.4); box-shadow: 0 1px 3px rgba(0,0,0,0.3); pointer-events: none;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">🎨</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; min-width: 0; flex: 1; margin-left: 2px;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px;">
            <div style="display: flex; flex-wrap: wrap; align-items: baseline; min-width: 0; flex: 1;" title="${p}${customerStr ? ' - ' + customerStr : ''}">
              <span style="font-weight: bold; color: ${dotColor}; font-size: 11.5px; flex-shrink: 0;">${p}</span>
              ${summaryRange ? `<span style="font-size: 9.5px; font-family: monospace; color: var(--text-secondary); margin-left: 6px; min-width: 0; line-height: 1.25;" title="PD Range: ${summaryRange}">${summaryRange.split(', ').map(r => `<span style="white-space: nowrap;">${r}</span>`).join(', ')}</span>` : ''}
              ${customerStr && !projectFiltered ? `<span style="font-size: 10px; color: var(--text-primary); opacity: 0.85; margin-left: ${summaryRange ? '0' : '4px'}; min-width: 0; ${summaryRange ? 'flex-basis: 100%;' : ''} white-space: normal; overflow-wrap: anywhere; line-height: 1.25;">${customerStr}</span>` : ''}
            </div>
            <span style="font-size: 10px; color: var(--text-secondary); flex-shrink: 0; margin-left: 4px;">(${count})</span>
          </div>
          ${summaryDetail ? `<div style="font-size: 10px; font-weight: 600; color: var(--text-primary); opacity: 0.8; margin-top: 2px; white-space: normal; overflow-wrap: anywhere; line-height: 1.25;" title="${summaryDetail}">${summaryDetail}</div>` : ''}
          <div style="font-size: 8px; color: var(--text-secondary); margin-top: 1px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px;" title="${fullTooltip}${deliveryTitle}">
            <span style="white-space: nowrap;">${dateRangeStr}</span>${deliveryHtml}
          </div>
        </div>
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px; margin-left: 6px; align-self: flex-start;">
          <button class="edit-btn" title="แก้ไขชื่อ Priority นี้" style="background: none; border: none; color: var(--accent-teal); cursor: pointer; padding: 2px; display: flex; align-items: center; justify-content: center; transition: opacity 0.2s;">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-teal);">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
          </button>
          <button class="delete-btn" title="Force close: ปิด PD ทั้งหมดที่มี Priority นี้ (ขึ้นหน้ายืนยันก่อน)" style="background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 2px; display: flex; align-items: center; justify-content: center; transition: color 0.2s;">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="icon-force-close" style="color: var(--accent-red); filter: drop-shadow(0 0 2px rgba(255, 51, 51, 0.25));">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>
            </svg>
          </button>
        </div>
      `;

      // Bind click on Last Task badge to navigate Gantt chart
      const lastTaskBtn = label.querySelector('.priority-last-task-btn');
      if (lastTaskBtn && maxFinishHour > -Infinity) {
        lastTaskBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const config = this.state.ganttController ? this.state.ganttController.getScaleConfig(this.state.activeScale) : { totalHours: 48, snapHours: 1 };
          const targetOffset = maxFinishHour - config.totalHours / 2;
          const snap = config.snapHours || 1;
          const snappedOffset = Math.round(targetOffset / snap) * snap;
          this.state.setTimelineOffset(snappedOffset);
        });
      }

      // Bind color picker input event listener
      const colorInput = label.querySelector('.priority-color-input');
      if (colorInput) {
        colorInput.addEventListener('input', (e) => {
          e.stopPropagation();
          const newColor = e.target.value;
          if (!this.state.priorityColors) this.state.priorityColors = {};
          this.state.priorityColors[p] = newColor;
          this.state.savePlanToFile();
          this.state.notify();
        });
      }
      
      // Bind event listener to checkbox
      const checkbox = label.querySelector('input[type="checkbox"]');
      if (checkbox) {
        checkbox.addEventListener('change', () => {
          // Assembly Set mode: single select - ticking a Priority unticks all the others
          if (this.state.ganttMode === 'assembly' && checkbox.checked) {
            for (const k in this.state.activePriorities) this.state.activePriorities[k] = false;
          }
          this.state.activePriorities[p] = checkbox.checked;
          for (const k in this.state.activePriorities) {
            if (String(k).trim() === String(p).trim()) {
              this.state.activePriorities[k] = checkbox.checked;
            }
          }
          this.state.notify();
        });
      }

      // Bind edit button event listener
      const editBtn = label.querySelector('.edit-btn');
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();

        const newName = prompt(`แก้ไขชื่อ Priority "${p}" เป็น:`, p);
        if (newName === null) return;
        const trimmed = newName.trim();
        if (!trimmed || trimmed === p) return;

        // 1. Rename on scheduledJobs
        this.state.scheduledJobs.forEach(j => {
          if (j.priority === p) j.priority = trimmed;
        });
        // 2. Rename on workOrders
        this.state.workOrders.forEach(w => {
          if (w.priority === p) w.priority = trimmed;
        });
        // 3. Carry over active/visibility state and custom color to the new name
        if (this.state.activePriorities[p] !== undefined) {
          this.state.activePriorities[trimmed] = this.state.activePriorities[p];
          delete this.state.activePriorities[p];
        }
        if (this.state.priorityColors && this.state.priorityColors[p]) {
          this.state.priorityColors[trimmed] = this.state.priorityColors[p];
          delete this.state.priorityColors[p];
        }

        // 4. Save files
        this.state.savePlanToFile();
        this.state.saveWorkOrdersToFile();

        // 5. Notify to re-render
        this.state.notify();
      });

      // Bind delete button event listener
      const deleteBtn = label.querySelector('.delete-btn');
      this.applyForceCloseVisibility(deleteBtn);
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!this.isEditMode()) { this.state.ganttController?.showToast?.('⚠️ ปุ่ม Force close ใช้งานได้เฉพาะโหมด EDIT (สลับโหมดที่ปุ่มโหมดผู้ใช้งานด้านบน)', 'error'); return; }

        // The popup lists the PDs that will be force-closed and asks for the confirmation
        this.confirmClosePds(j => j.priority === p, w => w.priority === p, `Priority: ${p}`);
      });

      // EDIT mode: drag a Priority row onto another one to swap the two Priority numbers (all their PDs)
      label.draggable = true;
      label.dataset.priority = p;
      label.addEventListener('dragstart', (e) => {
        if (!this.isEditMode()) { e.preventDefault(); return; }
        this._dragPriority = p;
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', p); } catch (err) { /* ignore */ }
        label.style.opacity = '0.45';
      });
      label.addEventListener('dragend', () => {
        this._dragPriority = null;
        label.style.opacity = '';
        this.priorityFiltersContainer.querySelectorAll('label').forEach(l => { l.style.outline = ''; });
      });
      label.addEventListener('dragover', (e) => {
        if (this._dragPriority === null || this._dragPriority === undefined || this._dragPriority === p) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        label.style.outline = '2px dashed #2563eb';
      });
      label.addEventListener('dragleave', () => { label.style.outline = ''; });
      label.addEventListener('drop', (e) => {
        e.preventDefault();
        label.style.outline = '';
        const from = this._dragPriority;
        this._dragPriority = null;
        if (from === null || from === undefined || from === p || !this.isEditMode()) return;
        this.swapPriorities(from, p);
      });

      this.priorityFiltersContainer.appendChild(label);
    });
  }

  // Swap two Priority numbers: every Board / Backlog PD of Priority a becomes b and vice versa. Undoable.
  swapPriorities(a, b) {
    const st = this.state;
    const A = String(a).trim(), B = String(b).trim();
    const jobsA = [], jobsB = [], wosA = [], wosB = [];
    (st.scheduledJobs || []).forEach(j => { const pr = getJobPriority(j, st); if (pr === A) jobsA.push(j); else if (pr === B) jobsB.push(j); });
    (st.workOrders || []).forEach(w => { const pr = String(w.priority || 'Normal').trim(); if (pr === A) wosA.push(w); else if (pr === B) wosB.push(w); });
    const nA = new Set([...jobsA.map(j => j.woId || j.id), ...wosA.map(w => w.id)]).size;
    const nB = new Set([...jobsB.map(j => j.woId || j.id), ...wosB.map(w => w.id)]).size;
    if (!confirm(`สลับลำดับ Priority\n\nPriority ${A} (${nA} PD)  ⇄  Priority ${B} (${nB} PD)\n\nPD ของ ${A} จะเป็น ${B} และ PD ของ ${B} จะเป็น ${A}\n(ย้อนกลับได้ด้วย Undo) ยืนยันหรือไม่?`)) return;
    st.saveStateToHistory();
    [...jobsA, ...wosA].forEach(o => { o.priority = B; });
    [...jobsB, ...wosB].forEach(o => { o.priority = A; });
    // The visibility tick and custom colour stay with the Priority number, as before
    st.savePlanToFile();
    st.saveWorkOrdersToFile();
    st.notify();
    st.dispatchHistoryEvent?.();
    st.ganttController?.showToast?.(`✅ สลับ Priority ${A} ⇄ ${B} แล้ว — กด Undo เพื่อย้อนกลับได้`, 'success');
  }

  // Force close buttons of the Project / Priority lists: hidden unless the Option "แสดงปุ่ม Force close" is on, and they only work in EDIT mode
  isEditMode() {
    const sy = this.state.storageSync;
    return Boolean(sy && typeof sy.getUserMode === 'function' && sy.getUserMode() === 'plan');
  }

  applyForceCloseVisibility(btn) {
    if (!btn) return;
    btn.style.display = this.state.showForceCloseButtons === true ? 'flex' : 'none';
    const edit = this.isEditMode();
    btn.style.opacity = edit ? '' : '0.35';
    btn.title = btn.title.replace(/ · ใช้งานได้เฉพาะโหมด EDIT$/, '') + (edit ? '' : ' · ใช้งานได้เฉพาะโหมด EDIT');
  }

  // "▶ Ready to Start": PDs (and quantities) whose Operation at a Work Center is Ready to Start, grouped by Work Center
  showReadyToStart() {
    const state = this.state;
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fmtQty = (v) => v === null || v === undefined ? '-' : Number(Number(v).toFixed(2)).toLocaleString('en-US');
    const data = state.getReadyToStartByWorkCenter();
    // Only the Work Centers ticked in the Resources list (Work Center Load & OEE checkboxes)
    const allWcCount = data.size;
    const groups = [...data.entries()].filter(([wc]) => state.activeWorkCenters[wc] !== false)
      .map(([wc, rows]) => ({ wc, rows, qty: rows.reduce((a, r) => a + (Number(r.qty) || 0), 0) }))
      .sort((a, b) => b.rows.length - a.rows.length || a.wc.localeCompare(b.wc));
    const totalPd = new Set(groups.flatMap(g => g.rows.map(r => r.pdId))).size;
    const old = document.getElementById('ready-to-start-popup');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'ready-to-start-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:1100px;width:100%;max-height:90vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12.5px;">
        <div style="padding:14px 18px 6px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div style="font-size:15px;font-weight:700;">▶ Production Order ที่ Ready to Start ตาม Work Center ที่เลือก</div>
            <div style="color:#64748b;font-size:11.5px;margin-top:3px;">เฉพาะ Work Center ที่เลือก ${groups.length} จาก ${allWcCount} · ${totalPd} PD · จากไฟล์ Status Overview (ไม่รวม PD ที่ Closed / แจ้งยกเลิก / Complete ครบแล้ว) · QTY = จำนวนชิ้นของ PD</div>
          </div>
          <button type="button" id="rts-x" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:4px 18px 8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input id="rts-search" type="text" placeholder="ค้นหา Work Center / เลข PD / ชื่องาน / โครงการ..." style="flex:1;min-width:220px;padding:7px 10px;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;">
          <button type="button" id="rts-expand" style="padding:6px 12px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;font-size:11.5px;">ขยายทั้งหมด</button>
          <button type="button" id="rts-collapse" style="padding:6px 12px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;font-size:11.5px;">ยุบทั้งหมด</button>
          <button type="button" id="rts-export" style="padding:6px 12px;border:1px solid #16a34a;border-radius:6px;background:#f0fdf4;color:#15803d;font-weight:700;cursor:pointer;font-size:11.5px;" title="ส่งออกรายการที่แสดงอยู่เป็นไฟล์ CSV">📥 Export to CSV</button>
        </div>
        <div id="rts-body" style="padding:0 18px 12px;overflow:auto;display:flex;flex-direction:column;gap:8px;"></div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;border-top:1px solid #e2e8f0;"><button type="button" id="rts-close" style="padding:6px 18px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;">ปิด</button></div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#rts-x').addEventListener('click', close);
    overlay.querySelector('#rts-close').addEventListener('click', close);
    const body = overlay.querySelector('#rts-body');
    const whereStyle = { Board: 'background:#dcfce7;color:#166534;', Backlog: 'background:#ede9fe;color:#5b21b6;', '-': 'background:#f1f5f9;color:#64748b;' };
    const render = () => {
      const q = overlay.querySelector('#rts-search').value.trim().toLowerCase();
      const html = groups.map(g => {
        const wcLabel = state.getMachineDisplayName(g.wc);
        const wcMatch = q && wcLabel.toLowerCase().includes(q);
        const rows = q && !wcMatch ? g.rows.filter(r => `${r.pdId} ${r.description} ${r.project} ${r.dwgNo}`.toLowerCase().includes(q)) : g.rows;
        if (rows.length === 0) return '';
        const qty = rows.reduce((a, r) => a + (Number(r.qty) || 0), 0);
        const rowsHtml = rows.map(r => {
          const inPlan = r.where !== '-';
          return `<tr style="border-top:1px solid #f1f5f9;">
            <td style="padding:4px 8px;font-family:monospace;font-weight:700;white-space:nowrap;${inPlan ? 'color:#2563eb;cursor:pointer;' : ''}" ${inPlan ? `class="rts-pd" data-pd="${esc(r.pdId)}" title="คลิกเพื่อเปิดรายละเอียด PD"` : ''}>${esc(r.pdId)}</td>
            <td style="padding:4px 8px;">${esc(r.description || '-')}<div style="color:#94a3b8;font-size:10.5px;font-family:monospace;">${esc(r.dwgNo)}</div></td>
            <td style="padding:4px 8px;white-space:nowrap;">${esc(r.project || '-')}</td>
            <td style="padding:4px 8px;text-align:center;white-space:nowrap;">${esc(r.stepNum ?? '-')}${r.opName ? ` <span style="color:#64748b;">${esc(r.opName)}</span>` : ''}</td>
            <td style="padding:4px 8px;text-align:right;font-weight:700;">${fmtQty(r.qty)}</td>
            <td style="padding:4px 8px;text-align:center;"><span style="font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:10px;${whereStyle[r.where]}">${r.where === '-' ? 'นอกแผน' : r.where}</span></td>
          </tr>`;
        }).join('');
        return `<details class="rts-group" ${q ? 'open' : ''} style="border:1px solid #e2e8f0;border-radius:8px;">
          <summary style="cursor:pointer;padding:8px 12px;display:flex;gap:14px;align-items:center;list-style-position:inside;"><b>${esc(wcLabel)}</b><span style="color:#15803d;font-weight:700;">${rows.length} PD</span><span style="color:#475569;">QTY รวม ${fmtQty(qty)}</span></summary>
          <div style="padding:0 12px 8px;overflow:auto;"><table style="border-collapse:collapse;width:100%;font-size:12px;">
            <thead><tr style="background:#f1f5f9;text-align:left;"><th style="padding:5px 8px;">PD</th><th style="padding:5px 8px;">ชื่องาน / Dwg</th><th style="padding:5px 8px;">โครงการ</th><th style="padding:5px 8px;text-align:center;">Op ที่ Ready</th><th style="padding:5px 8px;text-align:right;">QTY</th><th style="padding:5px 8px;text-align:center;">สถานะในแผน</th></tr></thead>
            <tbody>${rowsHtml}</tbody></table></div>
        </details>`;
      }).join('');
      body.innerHTML = html || `<div style="padding:30px;text-align:center;color:#94a3b8;">${groups.length === 0 ? 'ไม่มี Work Center ที่เลือกที่มี Operation Ready to Start (ติ๊กเลือก Work Center ในรายการ Work Center Load & OEE)' : 'ไม่พบ Operation ที่ Ready to Start'}</div>`;
      body.querySelectorAll('.rts-pd').forEach(el => el.addEventListener('click', () => {
        const pdModal = document.getElementById('pd-plan-modal');
        if (pdModal) pdModal.style.zIndex = '100001';
        window.dispatchEvent(new CustomEvent('open-pd-modal', { detail: { woId: el.dataset.pd } }));
      }));
    };
    // Export the rows currently shown (selected Work Centers, after the search filter) to CSV
    overlay.querySelector('#rts-export').addEventListener('click', () => {
      const q = overlay.querySelector('#rts-search').value.trim().toLowerCase();
      const qcell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['Work Center', 'ชื่อ Work Center', 'Production Order', 'Dwg No', 'ชื่องาน', 'โครงการ', 'Op ที่ Ready', 'ชื่อ Operation', 'QTY', 'สถานะในแผน'].map(qcell).join(',')];
      let n = 0;
      groups.forEach(g => {
        const wcMatch = q && state.getMachineDisplayName(g.wc).toLowerCase().includes(q);
        g.rows.filter(r => !q || wcMatch || `${r.pdId} ${r.description} ${r.project} ${r.dwgNo}`.toLowerCase().includes(q)).forEach(r => {
          n++;
          lines.push([g.wc, state.workCenters[g.wc]?.name || '', r.pdId, r.dwgNo, r.description, r.project, r.stepNum ?? '', r.opName, r.qty ?? '', r.where === '-' ? 'นอกแผน' : r.where].map(qcell).join(','));
        });
      });
      if (n === 0) { state.ganttController?.showToast?.('ไม่มีรายการให้ Export', 'error'); return; }
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ready_to_Start_by_WorkCenter_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      state.ganttController?.showToast?.(`📥 Export ${n} รายการเป็น CSV แล้ว`, 'success');
    });
    overlay.querySelector('#rts-search').addEventListener('input', render);
    overlay.querySelector('#rts-expand').addEventListener('click', () => body.querySelectorAll('details.rts-group').forEach(d => { d.open = true; }));
    overlay.querySelector('#rts-collapse').addEventListener('click', () => body.querySelectorAll('details.rts-group').forEach(d => { d.open = false; }));
    render();
  }

  // "Fast Track" button of the Project filter: only usable while exactly one project is ticked
  getSingleSelectedProject() {
    const keys = Object.keys(this.state.activeProjects || {}).filter(k => this.state.activeProjects[k] !== false);
    return keys.length === 1 ? keys[0] : null;
  }

  updateFastTrackButton() {
    const btn = document.getElementById('btn-project-fast-track');
    if (!btn) return;
    const ok = this.getSingleSelectedProject() !== null;
    btn.disabled = !ok;
    btn.style.opacity = ok ? '' : '0.45';
    btn.style.cursor = ok ? 'pointer' : 'not-allowed';
  }

  // PDs of one project (Board + Backlog) whose total production time - excluding painting, adjusting and
  // assembly steps - exceeds hybridMinDays x hybridDayHours AND that have a welding step. Same rule as the
  // Hybrid Production Flow (computeHybridFlow), limited to the given project.
  getFastTrackPds(project, thresholdHours) {
    const state = this.state;
    const norm = (p) => String(p || 'General').trim() || 'General';
    const jobs = [];
    const seen = new Set();
    const add = (id, woId, machine, stepName, estHours) => {
      if (seen.has(id)) return;
      seen.add(id);
      jobs.push({ woId, machine, stepName, estHours: Number(estHours) || 0 });
    };
    (state.scheduledJobs || []).forEach(j => { if (norm(j.project) === project) add(j.id, j.woId || j.id, j.machine || j.originalMachine, j.stepName || j.name, j.estHours); });
    (state.workOrders || []).forEach(w => { if (norm(w.project) === project) (w.steps || []).forEach(st => add(st.id || `${w.id}-${st.stepNum}`, w.id, st.machine, st.name || st.stepName, st.estHours)); });
    // Operations already Completed in the Status Overview never reach the Backlog, but their hours still count
    const stepKey = (woId, machine, name) => `${woId}|${String(machine || '').toUpperCase()}|${String(name || '').trim().toLowerCase()}`;
    const present = new Set(jobs.map(j => stepKey(j.woId, j.machine, j.stepName)));
    [...new Set(jobs.map(j => j.woId))].forEach(woId => {
      ((state.pdDoneOps || {})[woId] || []).forEach(op => {
        const key = stepKey(woId, op.machine, op.name);
        if (present.has(key)) return;
        present.add(key);
        jobs.push({ woId, machine: op.machine, stepName: op.name, estHours: Number(op.estHours) || 0 });
      });
    });
    const dayHours = Number(state.hybridDayHours) > 0 ? Number(state.hybridDayHours) : HYBRID_DAY_HOURS;
    const minDays = Number(state.hybridMinDays) > 0 ? Number(state.hybridMinDays) : HYBRID_MIN_DAYS;
    const threshold = Number(thresholdHours) > 0 ? Number(thresholdHours) : minDays * dayHours;
    const { roots } = computeHybridFlow(jobs, new Map(), threshold);
    const hoursByWo = new Map();
    const isExcluded = (j) => {
      const m = String(j.machine || '').toUpperCase();
      if (['DEB021', 'DEA062', 'DEC001', 'DED001'].includes(m)) return true;
      const n = String(j.stepName || '').toLowerCase();
      return n.includes('ทำสี') || n.includes('ปรับแต่ง') || n.includes('assy') || n.includes('ประกอบ');
    };
    jobs.forEach(j => { if (!isExcluded(j)) hoursByWo.set(j.woId, (hoursByWo.get(j.woId) || 0) + j.estHours); });
    const info = new Map();
    (state.workOrders || []).forEach(w => { if (norm(w.project) === project) info.set(w.id, { partName: w.partName, qty: w.qty, where: 'Backlog' }); });
    (state.scheduledJobs || []).forEach(j => { if (norm(j.project) === project) info.set(j.woId || j.id, { partName: j.partName, qty: j.qty, where: 'Board' }); });
    return roots.map(id => {
      const hours = hoursByWo.get(id) || 0;
      const i = info.get(id) || {};
      const st = state.getPdOrderStatusDisplay ? state.getPdOrderStatusDisplay(id) : null;
      return { pdId: id, partName: i.partName || '', qty: i.qty, where: i.where || '-', hours, days: hours / dayHours, status: st ? st.label : '-', statusColor: st ? st.color : '#64748b' };
    }).sort((a, b) => b.hours - a.hours || a.pdId.localeCompare(b.pdId));
  }

  // The displayed Fast Track PDs plus every sub-PD below them (id prefix "PD-xx", assembly links and Plan+Mat
  // child PDs, recursively). Parents of the displayed PDs are never included (only downward traversal).
  getFastTrackFamily(rootIds) {
    const st = this.state;
    const all = new Set();
    (st.scheduledJobs || []).forEach(j => all.add(j.woId || j.id));
    (st.workOrders || []).forEach(w => all.add(w.id));
    const kids = new Map();
    const link = (p, c) => { if (!p || !c || p === c || !all.has(p) || !all.has(c)) return; if (!kids.has(p)) kids.set(p, new Set()); kids.get(p).add(c); };
    all.forEach(id => { let i = id.indexOf('-'); while (i !== -1) { link(id.substring(0, i), id); i = id.indexOf('-', i + 1); } });
    (st.assemblyLinks || []).forEach(l => {
      const p = (l.to || '').split('-')[0], c = (l.from || '').split('-')[0];
      if (!st.isLinkOutsideBom(p, c, l)) link(p, c);
    });
    all.forEach(pid => {
      ((st.planMaterials || {})[pid] || []).forEach(m => link(pid, st.getChildPdIdForMat(String(m.mat || '').trim(), pid)));
    });
    const out = new Set();
    const stack = [...rootIds];
    while (stack.length) {
      const id = stack.pop();
      if (out.has(id)) continue;
      out.add(id);
      (kids.get(id) || []).forEach(c => stack.push(c));
    }
    return out;
  }

  showFastTrack() {
    const project = this.getSingleSelectedProject();
    if (!project) {
      this.state.ganttController?.showToast?.('⚠️ Fast Track ใช้ได้เมื่อเลือก 1 โครงการเท่านั้น', 'error');
      return;
    }
    this.askFastTrackHours(project);
  }

  // Asks for the minimum PD production hours (default 16) before listing the Fast Track PDs
  askFastTrackHours(project) {
    const def = (Number(this.state.hybridDayHours) > 0 ? Number(this.state.hybridDayHours) : HYBRID_DAY_HOURS) * (Number(this.state.hybridMinDays) > 0 ? Number(this.state.hybridMinDays) : HYBRID_MIN_DAYS);
    let last = def;
    try { const v = Number(localStorage.getItem('chaken_fast_track_hours')); if (v > 0) last = v; } catch (e) { /* ignore */ }
    document.getElementById('fast-track-ask')?.remove();
    const ov = document.createElement('div');
    ov.id = 'fast-track-ask';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:10px;width:320px;max-width:100%;padding:16px 18px;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:13px;">
      <div style="font-size:15px;font-weight:700;margin-bottom:6px;">⚡ Fast Track</div>
      <div style="color:#64748b;font-size:12px;margin-bottom:10px;">แสดง PD ที่เวลาผลิตรวม (ไม่รวมทำสี/ปรับแต่ง/Assembly) เกินกี่ชั่วโมง (ค่าเริ่มต้น ${def})</div>
      <input id="ft-hours" type="number" min="0.1" step="0.5" value="${last}" style="width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;">
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" id="ft-ask-cancel" style="padding:6px 14px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;">ยกเลิก</button>
        <button type="button" id="ft-ask-ok" style="padding:6px 16px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;">ตกลง</button>
      </div></div>`;
    document.body.appendChild(ov);
    const input = ov.querySelector('#ft-hours');
    input.focus(); input.select();
    const close = () => ov.remove();
    const ok = () => {
      const v = Number(input.value);
      if (!(v > 0)) { input.style.borderColor = '#dc2626'; return; }
      try { localStorage.setItem('chaken_fast_track_hours', String(v)); } catch (e) { /* ignore */ }
      close();
      this.renderFastTrack(project, v);
    };
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    ov.querySelector('#ft-ask-cancel').addEventListener('click', close);
    ov.querySelector('#ft-ask-ok').addEventListener('click', ok);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); else if (e.key === 'Escape') close(); });
  }

  renderFastTrack(project, thresholdHours) {
    const state = this.state;
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const rows = this.getFastTrackPds(project, thresholdHours);
    const dayHours = Number(state.hybridDayHours) > 0 ? Number(state.hybridDayHours) : HYBRID_DAY_HOURS;
    const minDays = Number(state.hybridMinDays) > 0 ? Number(state.hybridMinDays) : HYBRID_MIN_DAYS;
    const old = document.getElementById('fast-track-popup');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'fast-track-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    const bodyRows = rows.length === 0
      ? '<tr><td colspan="7" style="padding:14px;color:#94a3b8;text-align:center;">ไม่พบ PD ที่เข้าเงื่อนไขในโครงการนี้</td></tr>'
      : rows.map((r, i) => `<tr style="border-top:1px solid #f1f5f9;">
          <td style="padding:5px 8px;text-align:center;color:#64748b;">${i + 1}</td>
          <td class="ft-pd" data-pd="${esc(r.pdId)}" title="คลิกเพื่อเปิดรายละเอียด PD" style="padding:5px 8px;font-family:monospace;font-weight:700;white-space:nowrap;color:#2563eb;cursor:pointer;">${esc(r.pdId)}</td>
          <td style="padding:5px 8px;">${esc(r.partName || '-')}</td>
          <td style="padding:5px 8px;text-align:right;">${r.qty ?? '-'}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;">${r.hours.toFixed(1)}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#b91c1c;">${r.days.toFixed(1)}</td>
          <td style="padding:5px 8px;white-space:nowrap;"><span style="color:${r.statusColor};font-weight:600;">${esc(r.status)}</span> <span style="color:#94a3b8;font-size:10.5px;">${esc(r.where)}</span></td>
        </tr>`).join('');
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:900px;width:100%;max-height:90vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12.5px;">
        <div style="padding:14px 18px 6px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div style="font-size:15px;font-weight:700;">⚡ Fast Track · โครงการ ${esc(project)}</div>
            <div style="color:#64748b;font-size:11.5px;margin-top:3px;">PD ที่เวลาผลิตรวมเกิน ${thresholdHours} ชม. (${(thresholdHours / dayHours).toFixed(1)} วัน @ ${dayHours} ชม./วัน) ไม่รวมทำสี / ปรับแต่ง / Assembly และมี process เชื่อม · ${rows.length} PD · นับจาก PD ที่อยู่ใน Board + Backlog</div>
          </div>
          <button type="button" id="ft-x" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:4px 18px 12px;overflow:auto;">
          <table style="border-collapse:collapse;width:100%;font-size:12px;">
            <thead><tr style="background:#f1f5f9;text-align:left;"><th style="padding:6px 8px;text-align:center;">#</th><th style="padding:6px 8px;">PD</th><th style="padding:6px 8px;">ชื่องาน</th><th style="padding:6px 8px;text-align:right;">QTY</th><th style="padding:6px 8px;text-align:right;">เวลารวม (ชม.)</th><th style="padding:6px 8px;text-align:right;">วัน</th><th style="padding:6px 8px;">สถานะ</th></tr></thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid #e2e8f0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="font-size:12px;color:#475569;">Priority ปัจจุบัน: <b id="ft-cur-p" style="color:#0f172a;"></b></span>
            <input id="ft-new-p" type="text" placeholder="Priority ใหม่" style="width:110px;padding:5px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;">
            <button type="button" id="ft-apply-p" style="padding:5px 12px;border:none;border-radius:6px;background:#0d9488;color:#fff;font-weight:700;cursor:pointer;">ปรับ</button>
          </div>
          <button type="button" id="ft-close" style="padding:6px 18px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;">ปิด</button></div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#ft-x').addEventListener('click', close);
    overlay.querySelector('#ft-close').addEventListener('click', close);
    overlay.querySelectorAll('.ft-pd').forEach(el => el.addEventListener('click', () => {
      const pdModal = document.getElementById('pd-plan-modal');
      if (pdModal) pdModal.style.zIndex = '100001';
      window.dispatchEvent(new CustomEvent('open-pd-modal', { detail: { woId: el.dataset.pd } }));
    }));

    // Priority of the listed PDs + all their sub-PDs (parents of the listed PDs are untouched)
    const family = this.getFastTrackFamily(rows.map(r => r.pdId));
    const famJobs = () => (state.scheduledJobs || []).filter(j => family.has(j.woId || j.id));
    const famWos = () => (state.workOrders || []).filter(w => family.has(w.id));
    const curEl = overlay.querySelector('#ft-cur-p');
    const newInput = overlay.querySelector('#ft-new-p');
    const refreshCur = () => {
      const counts = {};
      [...famJobs().map(j => j.priority), ...famWos().map(w => w.priority)].forEach(p => { const k = String(p ?? 'Normal'); counts[k] = (counts[k] || 0) + 1; });
      const keys = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      curEl.textContent = keys.length === 0 ? '-' : (keys.length > 3 ? `${keys.slice(0, 3).join(', ')} …` : keys.join(', '));
      curEl.title = `${family.size} PD (รวมลูกย่อย) · ${keys.join(', ')}`;
      if (!newInput.value) newInput.value = keys[0] || '';
    };
    refreshCur();
    overlay.querySelector('#ft-apply-p').addEventListener('click', () => {
      const newP = newInput.value.trim();
      if (!newP) return;
      const jobs = famJobs(), wos = famWos();
      if (jobs.length + wos.length === 0) return;
      if (!confirm(`ตั้ง Priority เป็น "${newP}" ให้ PD ที่แสดง ${rows.length} PD และลูกย่อยทั้งหมด (รวม ${family.size} PD)
PD แม่ของ PD ที่แสดงจะไม่ถูกปรับ (ย้อนกลับได้ด้วย Undo)

ยืนยันหรือไม่?`)) return;
      state.saveStateToHistory();
      jobs.forEach(j => { j.priority = newP; });
      wos.forEach(w => { w.priority = newP; });
      if (state.activePriorities[newP] === undefined) state.activePriorities[newP] = true;
      state.savePlanToFile();
      state.saveWorkOrdersToFile();
      state.notify();
      state.dispatchHistoryEvent?.();
      newInput.value = '';
      refreshCur();
      state.ganttController?.showToast?.(`✅ ตั้ง Priority เป็น "${newP}" ให้ ${family.size} PD (Fast Track + ลูกย่อย) แล้ว — กด Undo เพื่อย้อนกลับได้`, 'success');
    });
  }

  // "Priority ตาม Summary": set PD Priority (Board + Backlog) to the integer Priority NO of the Summary Project Order
  // file for Projects with Active status. Asks for confirmation with a per-project preview; undoable.
  async applySummaryPriorities() {
    const st = this.state;
    const toast = (m, t) => st.ganttController?.showToast?.(m, t);
    toast('⏳ กำลังอ่านไฟล์ Summary Project Order...', 'info');
    const sum = await st.storageSync.loadSummaryProjectOrder({ force: true });
    if (!sum) { toast('⚠️ ไม่พบไฟล์ Summary Project Order ใน folder Status Overview', 'error'); return; }
    const plan = st.getSummaryPriorityPlan();
    const changing = plan.filter(c => c.pdIds.size > 0);
    if (plan.length === 0) { toast('⚠️ ไม่มีโครงการที่มีสถานะ Active ใน Summary ตรงกับ PD ในระบบ', 'error'); return; }
    if (changing.length === 0) { toast(`✅ Priority ของ ${plan.length} โครงการ (Active) ตรงกับ Summary อยู่แล้ว`, 'success'); return; }
    const fmt = (c) => `${c.project}  →  ${c.priorities.length > 3 ? c.priorities[0] + '–' + c.priorities[c.priorities.length - 1] : c.priorities.join(', ')}  (${c.pdIds.size} PD${c.unmatched ? `, ไม่อยู่ใน range ${c.unmatched} PD ไม่แตะ` : ''})`;
    const lines = changing.slice(0, 25).map(fmt).join('\n') + (changing.length > 25 ? `\n… อีก ${changing.length - 25} โครงการ` : '');
    const totalPd = changing.reduce((n, c) => n + c.pdIds.size, 0);
    if (!confirm(`ตั้ง Priority เป็นเลขจำนวนเต็มตาม Summary Project Order (เฉพาะโครงการ Active)\n${changing.length} โครงการ · ${totalPd} PD จะเปลี่ยน\n\n${lines}\n\n(ย้อนกลับได้ด้วย Undo) ยืนยันหรือไม่?`)) return;
    st.saveStateToHistory();
    changing.forEach(c => {
      [...c.jobs, ...c.wos].forEach(({ obj, to }) => { obj.priority = to; if (st.activePriorities[to] === undefined) st.activePriorities[to] = true; });
    });
    st.savePlanToFile();
    st.saveWorkOrdersToFile();
    st.notify();
    st.dispatchHistoryEvent?.();
    toast(`✅ ตั้ง Priority ตาม Summary แล้ว: ${changing.length} โครงการ · ${totalPd} PD — กด Undo เพื่อย้อนกลับได้`, 'success');
  }

  // "สรุปภาพรวมโครงการที่เลือก": popup for the projects currently ticked in the Project filter.
  showProjectSummary() {
    const keys = Object.keys(this.state.activeProjects || {}).filter(k => this.state.activeProjects[k] !== false);
    if (keys.length === 0) {
      this.state.ganttController?.showToast?.('⚠️ ยังไม่ได้เลือกโครงการ (ติ๊กเลือกในตัวกรองก่อน)', 'error');
      return;
    }
    const sum = this.state.buildProjectSummary(keys);
    const o = sum.overall;
    let showLists = false;
    try { showLists = localStorage.getItem('chaken_project_summary_lists') === '1'; } catch (e) { /* ignore */ }
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const num = (n, color) => `<span style="font-weight:800;color:${color || '#0f172a'};white-space:nowrap;">${n} PD</span>`;
    // Project details shown at the top of each block: customer(s) and the planned production period on the Gantt
    const fmtD = (d) => `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(-2)}`;
    const projectInfo = (proj) => {
      const custs = new Set();
      (this.state.scheduledJobs || []).forEach(j => { if ((j.project || 'General') === proj && j.customer && j.customer !== 'General') custs.add(j.customer); });
      (this.state.workOrders || []).forEach(w => { if ((w.project || 'General') === proj && w.customer && w.customer !== 'General') custs.add(w.customer); });
      const jobs = (this.state.scheduledJobs || []).filter(j => (j.project || 'General') === proj && typeof j.startHour === 'number' && !isNaN(j.startHour));
      let period = '';
      if (jobs.length > 0) {
        const dS = this.state.workingHourToDate(Math.min(...jobs.map(j => j.startHour)));
        const dE = this.state.workingHourToDate(Math.max(...jobs.map(j => j.startHour + ((typeof j.estHours === 'number' && j.estHours > 0) ? j.estHours : 1))));
        if (dS && dE && !isNaN(dS.getTime()) && !isNaN(dE.getTime())) {
          const days = Math.round((new Date(dE.getFullYear(), dE.getMonth(), dE.getDate()) - new Date(dS.getFullYear(), dS.getMonth(), dS.getDate())) / 86400000) + 1;
          period = `${fmtD(dS)} - ${fmtD(dE)} (${days} วัน)`;
        }
      }
      const row = (k, v) => `<div style="display:flex;gap:8px;font-size:11.5px;color:#334155;"><span style="color:#64748b;min-width:92px;">${k}</span><span style="font-weight:600;">${v}</span></div>`;
      return `<div style="margin:2px 0 8px;display:flex;flex-direction:column;gap:2px;">${row('ลูกค้า', custs.size ? esc([...custs].join(', ')) : '-')}${row('แผนผลิตบน Gantt', period || 'ยังไม่มีแผนงานผลิต')}</div>`;
    };
    // One summary row; the PD numbers behind it can be expanded ("ดูรายการ PD") and opened with a click
    const line = (label, n, color, indent = false, ids = null) => `<div style="padding:5px 0;border-bottom:1px solid #f1f5f9;${indent ? 'padding-left:22px;color:#475569;' : ''}">
      <div style="display:flex;justify-content:space-between;gap:16px;"><span>${indent ? '↳ ' : '• '}${label}</span>${num(n, color)}</div>
      ${ids && ids.length ? `<details class="ps-list" style="margin-top:3px;${showLists ? '' : 'display:none;'}"><summary style="cursor:pointer;font-size:11px;color:#2563eb;">ดูรายการ PD (${ids.length})</summary><div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;">${[...ids].sort().map(id => `<span class="project-summary-pd" data-pd="${esc(id)}" title="คลิกเพื่อเปิดรายละเอียด PD" style="font-size:11px;font-family:monospace;padding:2px 7px;border-radius:4px;background:#f1f5f9;border:1px solid #cbd5e1;color:#1e3a8a;cursor:pointer;">${esc(id)}</span>`).join('')}</div></details>` : ''}
    </div>`;
    // Donut chart: exclusive split of the project's PDs (finished / in production = Board / waiting = Backlog / other) with %
    const PIE = [
      ['done', 'ผลิตเสร็จแล้ว', '#15803d', (b) => b.pie.complete + b.pie.completedList],
      ['board', 'กำลังผลิต', '#eab308', (b) => b.pie.board],
      ['backlog', 'รอผลิต', '#dc2626', (b) => b.pie.backlog],
      ['cancelled', 'ยกเลิกการผลิต', '#78716c', (b) => b.pie.cancelled],
      ['other', 'อื่นๆ', '#94a3b8', (b) => b.pie.other]
    ];
    const donut = (b) => {
      const total = b.total || 0;
      const r = 42, c = 2 * Math.PI * r;
      let offset = 0;
      const arcs = total > 0 ? PIE.filter(([, , , get]) => get(b) > 0).map(([, , col, get]) => {
        const len = get(b) / total * c;
        const el = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${col}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 60 60)"></circle>`;
        offset += len;
        return el;
      }).join('') : '';
      const legend = PIE.filter(([, , , get]) => get(b) > 0).map(([, label, col, get]) => `<div style="display:flex;align-items:center;gap:6px;font-size:11px;white-space:nowrap;"><span style="width:10px;height:10px;border-radius:2px;background:${col};flex-shrink:0;"></span><span style="flex:1;">${label}</span><span style="font-weight:700;">${(get(b) / total * 100).toFixed(1)}%</span><span style="color:#64748b;min-width:48px;text-align:right;white-space:nowrap;">${get(b)} PD</span></div>`).join('');
      return `<div style="display:flex;flex-direction:column;align-items:center;gap:8px;min-width:210px;">
        <svg viewBox="0 0 120 120" width="130" height="130" role="img" aria-label="สัดส่วน PD"><circle cx="60" cy="60" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="18"></circle>${arcs}<text x="60" y="58" text-anchor="middle" font-size="16" font-weight="800" fill="#0f172a">${total}</text><text x="60" y="73" text-anchor="middle" font-size="8.5" fill="#64748b">PD ทั้งหมด</text></svg>
        <div style="display:flex;flex-direction:column;gap:3px;width:100%;">${legend}</div>
      </div>`;
    };
    const breakdownRows = (b) => [
      line('จำนวน PD ทั้งหมด (ดูจากไฟล์ Status Overview)', b.total, '#2563eb'),
      line('จำนวน PD ที่ทุก Operation Complete', b.allComplete, '#15803d'),
      line('จำนวน PD ที่อยู่ในแผน (อยู่ใน Board)', b.board, '#0d9488', false, b.ids.board),
      line('จำนวน PD ที่อยู่ใน Backlog', b.backlog, '#7c3aed', false, b.ids.backlog),
      line('อยู่ใน Backlog ที่ Mat ยังไม่พร้อม (อย่างเดียว)', b.backlogMatNotReady, b.backlogMatNotReady ? '#b91c1c' : '#475569', true, b.ids.matNotReady),
      line('อยู่ใน Backlog ที่รอ PD ลูกเสร็จ (อย่างเดียว)', b.backlogWaitChild, b.backlogWaitChild ? '#b45309' : '#475569', true, b.ids.waitChild),
      line('อยู่ใน Backlog ที่ Mat ยังไม่พร้อม และรอ PD ลูกเสร็จ (ทั้งสองอย่าง)', b.backlogBoth, b.backlogBoth ? '#9a3412' : '#475569', true, b.ids.both),
      b.backlogReady ? line('อยู่ใน Backlog ที่พร้อมวางแผน (Mat พร้อม และไม่รอ PD ลูก)', b.backlogReady, '#15803d', true, b.ids.ready) : '',
      b.inCompletedList ? line('อยู่ในรายการ "Production Order ที่ผลิตเสร็จแล้ว" (Op ใน Status Overview ยังไม่ Complete ทั้งหมด)', b.inCompletedList, '#15803d', false, b.ids.inCompletedList) : '',
      b.cancelled ? line('แจ้งยกเลิกการผลิต (นำออกจากระบบวางแผนแล้ว)', b.cancelled, '#78716c', false, b.ids.cancelled) : '',
      b.other ? line('ยังไม่ Complete แต่ไม่อยู่ใน Board / Backlog / รายการผลิตเสร็จแล้ว', b.other, '#92400e', false, b.ids.other) : ''
    ].join('');
    const breakdown = (b) => `<div style="display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap;"><div style="flex:1;min-width:360px;">${breakdownRows(b)}</div>${donut(b)}</div>`;
    // Second page of the popup ("📋 Progress แยกเครื่อง"): production progress of every machine in the project's machine
    // list, earliest delivery target first (machines without a target date last), with a button back to the first page.
    const machineDetail = () => {
      const projects = sum.perProject.map(r => r.project);
      const multi = projects.length > 1;
      const parseD = (txt) => {
        const m = String(txt || '').trim().match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/);
        if (!m) return null;
        const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
        const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
        return isNaN(d.getTime()) ? null : d;
      };
      // Rows marked "ส่งแล้ว" (Setup รายการเครื่องจักร) are left out of this report in VIEW ONLY mode;
      // EDIT mode still shows them so the Setup list and this report stay easy to cross-check.
      const rows = projects.flatMap(pr => this.state.getProjectMachineProgress(pr))
        .filter(r => this.isEditMode() || !r.shipped)
        .map((r, idx) => ({ ...r, _d: parseD(r.targetDate), _idx: idx }))
        .sort((x, y) => (x._d && y._d) ? (x._d - y._d || x._idx - y._idx) : (x._d ? -1 : y._d ? 1 : x._idx - y._idx));
      const COLORS = { done: '#15803d', working: '#eab308', waiting: '#dc2626' };
      const legend = [['done', 'ผลิตเสร็จแล้ว'], ['working', 'กำลังผลิต'], ['waiting', 'รอผลิต']].map(([k, t]) => `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;"><span style="width:10px;height:10px;border-radius:2px;background:${COLORS[k]};"></span>${t}</span>`).join('');
      // Delivery lots: rows with the same target date form one lot, numbered from the earliest date. Each lot gets its own
      // pale row tint (lot 1 = light red) so the numbers and text stay easy to read.
      const LOT_TINTS = ['#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#fce7f3', '#e0f2fe'];
      const lotOf = new Map();
      rows.forEach(r => { if (r._d && !lotOf.has(r._d.getTime())) lotOf.set(r._d.getTime(), lotOf.size); });
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const fmtDate = (d) => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '-';
      // Priority of the machine's root PD (Board job first, then Backlog); '-' when the PD is in neither
      const prioWeight = (pdId) => {
        const job = pdId ? (this.state.scheduledJobs || []).find(j => (j.woId || j.id) === pdId) : null;
        const wo = pdId ? (this.state.workOrders || []).find(w => w.id === pdId) : null;
        return (job || wo) ? getPriorityWeight(getJobPriority(job || { woId: pdId }, this.state)) : 1e9; // no priority sorts last
      };
      const prioCell = (pdId) => {
        if (!pdId) return '<span style="color:#94a3b8;">-</span>';
        const job = (this.state.scheduledJobs || []).find(j => (j.woId || j.id) === pdId);
        const wo = (this.state.workOrders || []).find(w => w.id === pdId);
        if (!job && !wo) return '<span style="color:#94a3b8;">-</span>';
        const pr = getJobPriority(job || { woId: pdId }, this.state);
        const col = (this.state.priorityColors || {})[pr];
        return `<span style="font-weight:700;${col ? `color:${esc(col)};` : ''}">${esc(pr)}</span>`;
      };
      const bodyRows = rows.length === 0
        ? '<tr><td colspan="11" style="padding:14px;color:#94a3b8;text-align:center;">ยังไม่ได้ Setup รายการเครื่องจักรของโครงการ (ดับเบิลคลิกเลขโครงการในตัวกรองเพื่อ Setup)</td></tr>'
        : rows.map((r, i) => {
          const t = r.total || 0;
          const pc = (n) => t > 0 ? n / t * 100 : 0;
          const seg = (k, n) => pc(n) > 0 ? `<div title="${n} จาก ${t} PD" style="width:${pc(n).toFixed(2)}%;background:${COLORS[k]};color:${k === 'working' ? '#422006' : '#fff'};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;overflow:hidden;white-space:nowrap;">${pc(n) >= 7 ? pc(n).toFixed(0) + '%' : ''}</div>` : '';
          const bar = t > 0
            ? `<div style="display:flex;height:18px;border-radius:4px;overflow:hidden;background:#e2e8f0;">${seg('done', r.done)}${seg('working', r.working)}${seg('waiting', r.waiting)}</div>`
            : `<div style="height:18px;border-radius:4px;background:#f1f5f9;color:#94a3b8;font-size:10px;display:flex;align-items:center;justify-content:center;">ไม่พบ PD ของเครื่องนี้</div>`;
          const late = r._d && r._d < today && pc(r.done) < 100;
          const pct = (n, col) => t > 0 ? `<span style="color:${col};font-weight:700;">${pc(n).toFixed(1)}%</span>` : '-';
          const lot = r._d ? lotOf.get(r._d.getTime()) : undefined;
          const tint = lot !== undefined ? `background:${LOT_TINTS[lot % LOT_TINTS.length]};` : '';
          return `<tr data-i="${i}" style="border-top:1px solid #e2e8f0;${tint}">
            <td style="padding:5px 8px;text-align:center;color:#64748b;">${i + 1}</td>
            <td class="ps-prio-col" data-v="${prioWeight(r.pdId)}" style="padding:5px 8px;white-space:nowrap;display:none;">${prioCell(r.pdId)}</td>
            <td style="padding:5px 8px;white-space:nowrap;">${multi ? `<span style="color:#64748b;">${esc(r.project)}</span> ` : ''}<span class="ps-item-code" data-code="${esc(r.itemCode)}" title="Double click = เปิดไฟล์แบบ PDF" style="font-family:monospace;font-weight:700;cursor:pointer;">${esc(r.itemCode)}</span></td>
            <td style="padding:5px 8px;color:#334155;">${esc(r.description)}</td>
            <td data-v="${r.qty ?? ''}" style="padding:5px 8px;text-align:right;">${r.qty ?? '-'}</td>
            <td data-v="${r._d ? r._d.getTime() : ''}" style="padding:5px 8px;white-space:nowrap;${late ? 'color:#b91c1c;font-weight:700;' : ''}" title="${late ? 'เลยกำหนดส่งมอบแล้ว แต่ยังผลิตไม่เสร็จ' : ''}">${fmtDate(r._d)}</td>
            <td data-v="${t}" style="padding:5px 8px;text-align:right;">${t}</td>
            <td data-v="${t > 0 ? pc(r.done) + pc(r.working) / 1000 : ''}" style="padding:5px 8px;min-width:200px;width:34%;">${bar}</td>
            <td data-v="${t > 0 ? pc(r.done) : ''}" style="padding:5px 8px;text-align:right;white-space:nowrap;" title="${r.done} PD">${pct(r.done, '#15803d')}</td>
            <td data-v="${t > 0 ? pc(r.working) : ''}" style="padding:5px 8px;text-align:right;white-space:nowrap;" title="${r.working} PD">${pct(r.working, '#a16207')}</td>
            <td data-v="${t > 0 ? pc(r.waiting) : ''}" style="padding:5px 8px;text-align:right;white-space:nowrap;" title="${r.waiting} PD">${pct(r.waiting, '#dc2626')}</td>
          </tr>`;
        }).join('');
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <button type="button" id="btn-ps-back" style="padding:6px 14px;border:1px solid #2563eb;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-weight:700;cursor:pointer;">← กลับหน้าแรก</button>
          <span style="display:flex;gap:14px;">${legend}</span>
        </div>
        <div style="color:#64748b;font-size:11.5px;">เรียงตามเป้าการส่งมอบ (ส่งก่อนอยู่บน) · เป้าส่งมอบวันเดียวกันใช้สีพื้นแถวเดียวกัน วันที่ต่างกันสีต่างกัน (ส่งก่อนสุด = แดงอ่อน) · ไม่มีเป้าส่งมอบอยู่ท้ายสุด · % = สัดส่วน PD ในช่วง PD (Start-End) ของเครื่องนั้นจากไฟล์ Summary Project Order (ถ้าไม่พบช่วง ใช้ชุดประกอบ BOM แทน)</div>
        <div style="overflow:auto;border:1px solid #e2e8f0;border-radius:8px;">
          <table style="border-collapse:collapse;width:100%;font-size:12px;">
            <thead><tr class="ps-sort-head" style="background:#f1f5f9;text-align:left;cursor:pointer;user-select:none;" title="คลิกหัวคอลัมน์เพื่อเรียงลำดับ (คลิกซ้ำ = สลับน้อย→มาก / มาก→น้อย)"><th style="padding:6px 8px;text-align:center;">#</th><th class="ps-prio-col" style="padding:6px 8px;display:none;">Priority</th><th style="padding:6px 8px;">Item Code</th><th style="padding:6px 8px;">Description</th><th style="padding:6px 8px;text-align:right;">QTY</th><th style="padding:6px 8px;">เป้าส่งมอบ</th><th style="padding:6px 8px;text-align:right;">PD</th><th style="padding:6px 8px;">Progress</th><th style="padding:6px 8px;text-align:right;">เสร็จ</th><th style="padding:6px 8px;text-align:right;">กำลังผลิต</th><th style="padding:6px 8px;text-align:right;">รอผลิต</th></tr></thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>`;
    };

    // Two side-by-side boxes under the summary: PD type by Operation Work Center (left) and the 6 busiest Work Centers (right)
    const extraBoxes = (b) => {
      const total = b.total || 0;
      const pctOf = (n) => total > 0 ? (n / total * 100).toFixed(1) + '%' : '-';
      const typeRow = (label, n, color) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:3px 0;border-bottom:1px solid #f1f5f9;"><span style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:2px;background:${color};flex-shrink:0;"></span>${label}</span><span style="white-space:nowrap;"><span style="font-weight:800;">${n} PD</span> <span style="color:#64748b;font-size:11px;min-width:44px;display:inline-block;text-align:right;">${pctOf(n)}</span></span></div>`;
      const left = `<div style="flex:1;min-width:280px;border:1px solid #e2e8f0;border-radius:8px;padding:8px 12px;font-size:11.5px;">
        <div style="font-weight:700;margin-bottom:2px;">จำนวน PD ที่มี Operation</div>
        ${typeRow(`<b>${esc(this.state.getMachineDisplayName('DEC001'))}</b> อย่างเดียว`, b.opTypes.dec, '#0ea5e9')}
        ${typeRow(`<b>${esc(this.state.getMachineDisplayName('DED001'))}</b> อย่างเดียว`, b.opTypes.ded, '#8b5cf6')}
        ${typeRow('ที่เหลือ เป็นผลิต Part', b.opTypes.part, '#16a34a')}
        ${b.opTypes.unknown ? typeRow('ไม่มีข้อมูล Operation', b.opTypes.unknown, '#94a3b8') : ''}
        <div style="color:#94a3b8;font-size:10.5px;margin-top:6px;">รวม ${total} PD</div>
      </div>`;
      const top = Object.entries(b.wcHours || {}).sort((x, y) => y[1] - x[1]).slice(0, 10);
      const maxH = top.length ? top[0][1] : 0;
      const fmtH = (h) => Number(h.toFixed(1)).toLocaleString('en-US');
      const wcRows = top.map(([wc, h], i) => `<div style="padding:2px 0;border-bottom:1px solid #f1f5f9;">
          <div style="display:flex;justify-content:space-between;gap:12px;"><span>${i + 1}. ${esc(this.state.getMachineDisplayName(wc))}</span><span style="font-weight:800;white-space:nowrap;">${fmtH(h)} ชม.</span></div>
          <div style="height:4px;border-radius:2px;background:#e2e8f0;margin-top:2px;"><div style="height:4px;border-radius:2px;background:#2563eb;width:${maxH > 0 ? (h / maxH * 100).toFixed(1) : 0}%;"></div></div>
        </div>`).join('');
      const right = `<div style="flex:1;min-width:280px;border:1px solid #e2e8f0;border-radius:8px;padding:8px 12px;font-size:11.5px;">
        <div style="font-weight:700;margin-bottom:2px;">จำนวน ชม. ที่ใช้ของ Work Center 10 อันดับแรก</div>
        ${wcRows || '<div style="color:#94a3b8;padding:8px 0;">ยังไม่มีข้อมูลชั่วโมงงานใน Board / Backlog</div>'}
        <div style="color:#94a3b8;font-size:10.5px;margin-top:6px;">ชม. Est ของงานใน Board + Backlog</div>
      </div>`;
      return `<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:stretch;">${left}${right}</div>`;
    };
    const projectBlocks = sum.perProject.map(r => `
      <div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px 14px;">
        <div style="font-weight:700;margin-bottom:2px;">โครงการ ${esc(r.project)}</div>
        ${projectInfo(r.project)}
        ${breakdown(r)}
      </div>`).join('');
    const old = document.getElementById('project-summary-popup');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'project-summary-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:1275px;width:100%;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12.5px;">
        <div style="padding:14px 18px 6px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div id="ps-title" style="font-size:15px;font-weight:700;">📊 สรุปภาพรวมโครงการที่เลือก (${sum.perProject.length} โครงการ${sum.perProject.length <= 3 ? ': ' + sum.perProject.map(r => esc(r.project)).join(', ') : ''})</div>
            <div style="color:#64748b;font-size:11.5px;margin-top:3px;">นับจาก PD ทั้งหมดในไฟล์ Status Overview ของ SO / โครงการที่ติ๊กอยู่ในตัวกรอง เทียบกับสถานะใน Board / Backlog ปัจจุบัน</div>
            <div style="color:#64748b;font-size:11.5px;margin-top:2px;white-space:nowrap;">แสดงรายงานเมื่อ ${esc(new Date().toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric' }))} ${esc(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</div>
          </div>
          <div id="ps-header-actions" style="display:flex;align-items:flex-start;gap:14px;flex-shrink:0;">
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
            <label style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:#334155;cursor:pointer;user-select:none;" title="เปิด = แสดงบรรทัด ดูรายการ PD (ยุบไว้ กดเพื่อขยาย) · ปิด = ซ่อนบรรทัด ดูรายการ PD"><span>แสดงรายการ PD</span><span class="ios-toggle"><input type="checkbox" id="chk-project-summary-lists"${showLists ? ' checked' : ''}><span class="ios-toggle-slider"></span></span></label>
              <button type="button" id="btn-ps-machine-view" style="padding:4px 10px;border:1px solid #2563eb;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap;" title="ดู Progress การผลิตแยกเครื่อง เรียงตามเป้าการส่งมอบ">📋 Progress แยกเครื่อง</button>
            </div>
            <div id="ps-machine-actions" style="display:none;flex-direction:column;align-items:flex-end;gap:6px;">
              <button type="button" id="btn-ps-machine-pdf" style="padding:5px 12px;border:1px solid #15803d;border-radius:6px;background:#f0fdf4;color:#166534;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;" title="สรุป Progress การผลิตแยกเครื่องเป็น PDF (พิมพ์ / Save as PDF)">🖨 สรุป Progress เป็น PDF</button>
              <div style="display:flex;align-items:center;gap:14px;">
                <label style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:#334155;cursor:pointer;user-select:none;" title="เปิด = แสดงคอลัมน์ Priority (ของ PD แม่ของเครื่อง) หน้า Item Code ทั้งในหน้านี้และรายงาน PDF"><span>Priority</span><span class="ios-toggle"><input type="checkbox" id="chk-ps-show-prio"><span class="ios-toggle-slider"></span></span></label>
                <label style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:#334155;cursor:pointer;user-select:none;" title="เปิด = รายงาน PDF มีคอลัมน์แบบงาน (รูป Drawing + ลิงก์ไฟล์) ต่อจาก Item Code"><span>แบบงาน</span><span class="ios-toggle"><input type="checkbox" id="chk-ps-pdf-dwg"><span class="ios-toggle-slider"></span></span></label>
              </div>
            </div>
            <button type="button" id="btn-close-project-summary" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
          </div>
        </div>
        <div style="padding:6px 18px 12px;overflow:auto;display:flex;flex-direction:column;gap:14px;">
          <div id="ps-main-view" style="display:flex;flex-direction:column;gap:14px;">
          <div style="border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:10px 14px;">
            <div style="font-weight:700;margin-bottom:4px;">${sum.perProject.length === 1 ? `โครงการ ${esc(sum.perProject[0].project)}` : `รวมทุกโครงการที่เลือก (${sum.perProject.length} โครงการ)`}</div>
            ${sum.perProject.length === 1 ? projectInfo(sum.perProject[0].project) : ''}
            ${breakdown(o)}
          </div>
          ${extraBoxes(o)}
          ${sum.perProject.length > 1 ? `<div style="font-weight:700;">แยกรายโครงการ</div>${projectBlocks}` : ''}
          ${Object.keys(this.state.dwgToPdMap || {}).length === 0 ? '<div style="padding:8px 12px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:11.5px;">⚠️ ยังไม่ได้โหลดไฟล์ Status Overview — "จำนวน PD ทั้งหมด" จึงนับได้เฉพาะ PD ที่อยู่ใน Board / Backlog เท่านั้น (ตัวเลขอาจไม่ครบ)</div>' : ''}
          <div style="color:#94a3b8;font-size:10.5px;">บรรทัดย่อยของ Backlog แยกกลุ่มไม่ซ้ำกัน รวมกันได้เท่ากับจำนวน PD ใน Backlog</div>
          </div>
          <div id="ps-machine-view" style="display:none;flex-direction:column;gap:12px;">${machineDetail()}</div>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;border-top:1px solid #e2e8f0;">
          <button type="button" id="btn-ok-project-summary" style="padding:6px 18px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;">ปิด</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#btn-close-project-summary').addEventListener('click', close);
    // Top-right switch: expand / collapse every PD list at once (remembered)
    overlay.querySelector('#chk-project-summary-lists')?.addEventListener('change', (e) => {
      const on = e.target.checked;
      overlay.querySelectorAll('details.ps-list').forEach(d => { d.style.display = on ? '' : 'none'; d.open = false; });
      try { localStorage.setItem('chaken_project_summary_lists', on ? '1' : '0'); } catch (err) { /* ignore */ }
    });
    overlay.querySelector('#btn-ok-project-summary').addEventListener('click', close);
    // Page switch: first page <-> per-machine progress page
    const mainView = overlay.querySelector('#ps-main-view');
    const machineView = overlay.querySelector('#ps-machine-view');
    const titleEl = overlay.querySelector('#ps-title');
    const actionsEl = overlay.querySelector('#ps-header-actions > div');
    const mainTitle = titleEl.textContent;
    const showPage = (machine) => {
      mainView.style.display = machine ? 'none' : 'flex';
      machineView.style.display = machine ? 'flex' : 'none';
      if (actionsEl) actionsEl.style.display = machine ? 'none' : 'flex';
      const machineActionsEl = overlay.querySelector('#ps-machine-actions');
      if (machineActionsEl) machineActionsEl.style.display = machine ? 'flex' : 'none';
      titleEl.textContent = machine ? `📋 Progress การผลิตแยกเครื่อง (${sum.perProject.length} โครงการ: ${sum.perProject.map(r => r.project).slice(0, 3).join(', ')}${sum.perProject.length > 3 ? '…' : ''})` : mainTitle;
    };
    overlay.querySelector('#btn-ps-machine-view')?.addEventListener('click', () => showPage(true));
    overlay.querySelector('#btn-ps-back')?.addEventListener('click', () => showPage(false));
    // Click a column head of the progress table to sort by it (click again = reverse); "#" restores the delivery-target order
    {
      const tbl = overlay.querySelector('#ps-machine-view table');
      const head = tbl && tbl.querySelector('thead tr');
      const tbody = tbl && tbl.querySelector('tbody');
      let sortCol = -1, sortDir = 1;
      head?.addEventListener('click', (e) => {
        const th = e.target.closest('th');
        if (!th || !tbody) return;
        const col = [...head.children].indexOf(th);
        const rowsEl = [...tbody.querySelectorAll('tr[data-i]')];
        if (rowsEl.length === 0) return;
        sortDir = (col === sortCol) ? -sortDir : 1;
        sortCol = col;
        const key = (tr) => {
          if (col === 0) return Number(tr.dataset.i);
          const td = tr.children[col];
          if (!td) return null;
          if (td.dataset.v !== undefined) return td.dataset.v === '' ? null : Number(td.dataset.v);
          return td.textContent.trim().toLowerCase();
        };
        rowsEl.sort((a, b) => {
          const ka = key(a), kb = key(b);
          if (ka === null && kb === null) return Number(a.dataset.i) - Number(b.dataset.i);
          if (ka === null) return 1;   // empty values always last
          if (kb === null) return -1;
          const c = (typeof ka === 'number' && typeof kb === 'number') ? ka - kb : String(ka).localeCompare(String(kb), 'th', { numeric: true });
          return (c * sortDir) || (Number(a.dataset.i) - Number(b.dataset.i));
        });
        rowsEl.forEach((tr, n) => { tbody.appendChild(tr); tr.children[0].textContent = String(n + 1); });
        head.querySelectorAll('.ps-sort-ind').forEach(x => x.remove());
        if (col !== 0) {
          const ind = document.createElement('span');
          ind.className = 'ps-sort-ind'; ind.style.cssText = 'font-size:9px;margin-left:3px;color:#2563eb;';
          ind.textContent = sortDir === 1 ? '▲' : '▼';
          th.appendChild(ind);
        }
      });
    }
    // Option "Priority": show / hide the Priority column (before Item Code) of the progress table; the PDF follows it
    overlay.querySelector('#chk-ps-show-prio')?.addEventListener('change', (e) => {
      overlay.querySelectorAll('#ps-machine-view .ps-prio-col').forEach(el => { el.style.display = e.target.checked ? '' : 'none'; });
    });
    // Progress summary as PDF (print window): clones the progress table; optional "แบบงาน" column = link to the drawing PDF of each item
    overlay.querySelector('#btn-ps-machine-pdf')?.addEventListener('click', async () => {
      const table = overlay.querySelector('#ps-machine-view table');
      const toast = (m, t) => this.state.ganttController?.showToast?.(m, t);
      if (!table) return;
      const win = window.open('', '_blank'); // opened synchronously so the browser does not block it
      if (!win) { toast('⚠️ เบราว์เซอร์บล็อกหน้าต่างใหม่ กรุณาอนุญาต Pop-up', 'error'); return; }
      win.document.write('<p style="font-family:sans-serif;padding:20px;">กำลังสร้างรายงาน... (ถ้าเลือกแสดงแบบงาน จะค้นไฟล์แบบจาก Drive ทีละ item อาจใช้เวลาสักครู่)</p>');
      const clone = table.cloneNode(true);
      const showPrio = !!overlay.querySelector('#chk-ps-show-prio')?.checked;
      if (!showPrio) clone.querySelectorAll('.ps-prio-col').forEach(el => el.remove());
      clone.querySelectorAll('.ps-sort-ind').forEach(el => el.remove());
      const dwgAt = showPrio ? 3 : 2; // the "แบบงาน" column goes right after Item Code
      clone.querySelectorAll('.ps-item-code').forEach(el => { el.style.cursor = 'default'; el.removeAttribute('title'); });
      // The report keeps the progress bar only: drop the last 3 columns (เสร็จ / กำลังผลิต / รอผลิต %)
      clone.querySelectorAll('tr').forEach(tr => {
        if (tr.children.length >= 9) for (let k = 0; k < 3; k++) tr.lastElementChild.remove();
      });
      if (overlay.querySelector('#chk-ps-pdf-dwg')?.checked) {
        const sync = this.state.storageSync;
        const ep = sync?.getEndpointUrl?.() || '';
        const folder = sync?.getDwgFolderId?.() || '';
        const lookup = async (code) => {
          if (!ep || !ep.startsWith('http')) return null;
          try {
            const sep = ep.includes('?') ? '&' : '?';
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 20000);
            const res = await fetch(`${ep}${sep}action=find-dwg-pdf&dwgNo=${encodeURIComponent(code)}&dwgFolderId=${encodeURIComponent(folder)}&t=${Date.now()}`, { signal: ctrl.signal });
            clearTimeout(timer);
            const d = res.ok ? await res.json() : null;
            if (d && d.status === 'success' && (d.fileId || d.viewUrl)) {
              return { url: d.fileId ? `https://drive.google.com/file/d/${d.fileId}/view` : d.viewUrl, name: d.filename || d.fileName || '' };
            }
          } catch (e) { /* not found / offline */ }
          return null;
        };
        const codes = [...new Set([...clone.querySelectorAll('.ps-item-code')].map(el => el.dataset.code).filter(Boolean))];
        const found = new Map();
        await Promise.all(codes.map(async c => found.set(c, await lookup(c))));
        const headRow = clone.querySelector('thead tr');
        const th = document.createElement('th');
        th.style.cssText = 'padding:6px 8px;'; th.textContent = 'แบบงาน';
        headRow.insertBefore(th, headRow.children[dwgAt]);
        clone.querySelectorAll('tbody tr').forEach(tr => {
          const td = document.createElement('td');
          td.style.cssText = 'padding:5px 8px;white-space:nowrap;';
          const code = tr.querySelector('.ps-item-code')?.dataset.code;
          const f = code ? found.get(code) : null;
          if (f) {
            // Drawing preview = Drive thumbnail of the PDF (loads with the viewer's own Google login) + link to the full file
            const fid = (String(f.url).match(/\/d\/([^/?#]+)/) || [])[1];
            const a = document.createElement('a'); a.href = f.url; a.target = '_blank'; a.style.cssText = 'color:#1d4ed8;font-size:10px;display:block;white-space:normal;max-width:230px;';
            if (fid) {
              const img = document.createElement('img');
              img.src = `https://drive.google.com/thumbnail?id=${fid}&sz=w700`;
              img.alt = f.name || 'แบบงาน';
              img.referrerPolicy = 'no-referrer';
              img.style.cssText = 'width:220px;max-height:170px;object-fit:contain;border:1px solid #cbd5e1;background:#fff;display:block;margin-bottom:2px;';
              img.setAttribute('onerror', "this.style.display='none'");
              a.appendChild(img);
            }
            a.appendChild(document.createTextNode(`📄 ${f.name || 'เปิดแบบ'}`));
            td.style.whiteSpace = 'normal';
            td.appendChild(a);
          }
          else if (code) { td.textContent = 'ไม่พบไฟล์แบบ'; td.style.color = '#94a3b8'; }
          if (tr.children.length > dwgAt && tr.children[dwgAt - 1]) tr.insertBefore(td, tr.children[dwgAt]); else tr.appendChild(td);
        });
      }
      const legendHtml = overlay.querySelector('#ps-machine-view span[style*="gap:14px"]')?.innerHTML || '';
      const title = overlay.querySelector('#ps-title')?.textContent || 'Progress การผลิตแยกเครื่อง';
      const stamp = new Date().toLocaleString('th-TH');
      win.document.open();
      win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
        <style>
          @page { size: A4 landscape; margin: 10mm; }
          body { font-family: system-ui, "Sarabun", Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          h1 { font-size: 16px; margin: 0 0 4px; } .meta { font-size: 11px; color: #475569; margin-bottom: 8px; display: flex; justify-content: space-between; gap: 12px; }
          table { border-collapse: collapse; width: 100%; font-size: 11px; } th { background: #f1f5f9; text-align: left; } td, th { border-bottom: 1px solid #e2e8f0; }
          tr { page-break-inside: avoid; } a { text-decoration: none; }
          .noprint { margin-bottom: 8px; } @media print { .noprint { display: none; } }
        </style></head><body>
        <div class="noprint"><button onclick="window.print()" style="padding:6px 14px;">🖨 พิมพ์ / Save as PDF</button></div>
        <h1>${title}</h1>
        <div class="meta"><span>แสดงรายงานเมื่อ ${stamp}</span><span style="display:flex;gap:14px;">${legendHtml}</span></div>
        ${clone.outerHTML}
        <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 400); });<\/script>
        </body></html>`);
      win.document.close();
    });
    // Double click an Item code (progress page) -> open the drawing PDF of that item
    overlay.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.ps-item-code');
      if (!el || !el.dataset.code) return;
      if (typeof window.openDwgPdfViewer === 'function') window.openDwgPdfViewer(el.dataset.code);
    });
    // Click a PD number to open its detail window on top of this popup
    overlay.querySelectorAll('.project-summary-pd').forEach(el => el.addEventListener('click', () => {
      const pdModal = document.getElementById('pd-plan-modal');
      if (pdModal) pdModal.style.zIndex = '100001';
      window.dispatchEvent(new CustomEvent('open-pd-modal', { detail: { woId: el.dataset.pd } }));
    }));
  }

  // Double-click on a project number: setup page for the machines (items) of that project.
  // Each row = one machine: Item code (item_5 of the Status Overview Data sheet), Description (looked up, not typed),
  // QTY (quantity ordered, from the file but editable) and the delivery-to-machine target date (d/m/y).
  openProjectMachineSetup(project) {
    const state = this.state;
    const proj = String(project || 'General').trim() || 'General';
    const catalog = state.getProjectItemCatalog(proj);
    const byCode = new Map(catalog.map(c => [c.itemCode, c]));
    const mode = state.storageSync && typeof state.storageSync.getUserMode === 'function' ? state.storageSync.getUserMode() : 'plan';
    const editable = mode === 'plan';
    const uid = () => 'm' + Math.random().toString(36).slice(2, 9);
    let rows = ((state.projectMachineLists || {})[proj] || []).map(r => ({ id: r.id || uid(), itemCode: r.itemCode || '', qty: r.qty ?? '', targetDate: r.targetDate || '', shipped: r.shipped === true, qtyAuto: false }));
    if (rows.length === 0 && editable) rows.push({ id: uid(), itemCode: '', qty: '', targetDate: '', qtyAuto: false });

    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const parseDate = (txt) => {
      const m = String(txt || '').trim().match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/);
      if (!m) return null;
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
      if (d.getFullYear() !== y || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[1])) return null;
      return `${String(Number(m[1])).padStart(2, '0')}/${String(Number(m[2])).padStart(2, '0')}/${y}`;
    };

    const old = document.getElementById('project-machine-setup-modal');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'project-machine-setup-modal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:1300px;width:100%;max-height:90vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12.5px;">
        <div style="padding:14px 18px 6px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div style="font-size:15px;font-weight:700;">⚙️ Setup รายการเครื่องจักร — SO / โครงการ <span style="color:#2563eb;">${esc(proj)}</span></div>
            <div style="color:#64748b;font-size:11.5px;margin-top:3px;">1 แถว = 1 รายการเครื่องจักร · Item Code ดึงจากชีต Data ของไฟล์ Status Overview (เลือกจากรายการของโครงการนี้ได้) · Description แสดงอัตโนมัติ · เป้าส่งเครื่องกรอกเป็น d/m/y</div>
            ${editable ? '' : '<div style="margin-top:6px;padding:4px 8px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:11.5px;display:inline-block;">โหมดดูแผน: ดูได้อย่างเดียว (สลับเป็นโหมดวางแผนเพื่อแก้ไขและบันทึก)</div>'}
          </div>
          <button type="button" id="pms-x" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:4px 18px 10px;overflow:auto;">
          <datalist id="pms-items">${catalog.map(c => `<option value="${esc(c.itemCode)}">${esc(c.description)}</option>`).join('')}</datalist>
          <table style="border-collapse:collapse;width:100%;font-size:12.5px;">
            <thead><tr style="background:#f1f5f9;text-align:center;">
              <th style="padding:6px 8px;width:34px;">#</th>
              <th class="pms-sort" data-sort="itemCode" title="คลิกเพื่อเรียงข้อมูล" style="padding:6px 8px;width:150px;cursor:pointer;user-select:none;">Item Code<span class="pms-arrow"></span></th>
              <th class="pms-sort" data-sort="desc" title="คลิกเพื่อเรียงข้อมูล" style="padding:6px 8px;min-width:340px;cursor:pointer;user-select:none;">Description<span class="pms-arrow"></span></th>
              <th class="pms-sort" data-sort="priority" title="คลิกเพื่อเรียงข้อมูล" style="padding:6px 8px;width:70px;cursor:pointer;user-select:none;">Priority<span class="pms-arrow"></span></th>
              <th style="padding:6px 8px;width:170px;" title="PD range จากไฟล์ Summary Project Order">PD range (Start-End)</th>
              <th style="padding:6px 8px;width:70px;" title="Priority ที่เรียงใหม่ตามเป้าส่งเครื่อง (กดปุ่ม ปรับ Priority) · แสดงอย่างเดียว ไม่บันทึก">Priority ใหม่</th>
              <th class="pms-sort" data-sort="qty" title="คลิกเพื่อเรียงข้อมูล" style="padding:6px 8px;width:90px;cursor:pointer;user-select:none;">QTY<span class="pms-arrow"></span></th>
              <th class="pms-sort" data-sort="targetDate" title="คลิกเพื่อเรียงข้อมูล" style="padding:6px 8px;width:130px;cursor:pointer;user-select:none;">เป้าส่งเครื่อง (d/m/y)<span class="pms-arrow"></span></th>
              <th style="padding:6px 8px;width:70px;" title="รายการที่ส่งแล้วจะไม่แสดงในรายงาน Progress แยกเครื่อง (โหมด VIEW ONLY)">ส่งแล้ว</th>
              <th style="padding:6px 8px;width:120px;text-align:center;">ย้าย / ลบ</th>
            </tr></thead>
            <tbody id="pms-body"></tbody>
          </table>
          ${editable ? '<button type="button" id="pms-add" style="margin-top:8px;padding:6px 14px;border:1px dashed #2563eb;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-weight:700;cursor:pointer;">＋ เพิ่มแถว</button>' : ''}
          <span id="pms-count" style="margin-left:10px;color:#64748b;font-size:11.5px;"></span>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;gap:8px;border-top:1px solid #e2e8f0;">
          ${editable ? `<div style="margin-right:auto;display:flex;gap:8px;">
            <button type="button" id="pms-import" title="นำเข้าไฟล์ .md (ตาราง Machine Code / Delivery date) มาต่อท้ายรายการ" style="padding:6px 14px;border:1px solid #2563eb;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-weight:700;cursor:pointer;">📥 Import MD</button>
            <button type="button" id="pms-adjust" title="เรียงแถวตามเป้าส่งเครื่อง (เท่ากัน = ตาม Priority เดิม) แล้วให้ Priority ใหม่ · ไม่แก้ไฟล์ Summary" style="padding:6px 14px;border:1px solid #15803d;border-radius:6px;background:#f0fdf4;color:#15803d;font-weight:700;cursor:pointer;">🎯 ปรับ Priority ตามเป้าส่ง</button>
            <button type="button" id="pms-clear" title="ล้างรายการ setup เก่าทั้งหมด (ต้องกดบันทึกเพื่อยืนยัน)" style="padding:6px 14px;border:1px solid #fecaca;border-radius:6px;background:#fff;color:#dc2626;font-weight:700;cursor:pointer;">🧹 Clear</button>
            <input type="file" id="pms-import-file" accept=".md,.markdown,.txt,text/markdown,text/plain" style="display:none;">
          </div>` : ''}
          <button type="button" id="pms-cancel" style="padding:6px 16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;">${editable ? 'ยกเลิก' : 'ปิด'}</button>
          ${editable ? '<button type="button" id="pms-save" style="padding:6px 18px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;">💾 บันทึก</button>' : ''}
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const body = overlay.querySelector('#pms-body');
    const dis = editable ? '' : ' disabled';
    const inputCss = 'width:100%;box-sizing:border-box;padding:4px 6px;border:1px solid #cbd5e1;border-radius:5px;font-size:12.5px;';

    const descFor = (code) => {
      const c = byCode.get(String(code || '').trim());
      if (!String(code || '').trim()) return '<span style="color:#94a3b8;">—</span>';
      return c && c.description ? esc(c.description) : '<span style="color:#b91c1c;">ไม่พบ Item code นี้ในโครงการ / ไฟล์ Status Overview</span>';
    };

    // Priority / PD range come from the Summary Project Order file (not stored with the list)
    const newPri = new Map(); // row id -> Priority re-ranked by target date (display only)
    const priOf = (code) => (String(code || '').trim() ? state.getProjectItemPriority(proj, String(code).trim()) : null);
    // Rows with the same target date share one pale background (earliest date = light red), same palette as the Progress page
    const LOT_TINTS = ['#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#fce7f3', '#e0f2fe'];
    const dateKey = (txt) => { const d = parseDate(txt); if (!d) return null; const [dd, mm, yy] = d.split('/'); return Number(yy) * 10000 + Number(mm) * 100 + Number(dd); };
    const tintMap = () => {
      const keys = [...new Set(rows.map(r => dateKey(r.targetDate)).filter(k => k !== null))].sort((a, b) => a - b);
      return new Map(keys.map((k, i) => [k, LOT_TINTS[i % LOT_TINTS.length]]));
    };
    const applyTints = () => {
      const tm = tintMap();
      body.querySelectorAll('tr[data-id]').forEach(tr => {
        const r = rows.find(x => x.id === tr.dataset.id);
        const k = r ? dateKey(r.targetDate) : null;
        tr.style.background = k !== null ? tm.get(k) : '';
      });
    };
    const render = () => {
      const tm = tintMap();
      body.innerHTML = rows.map((r, i) => `
        <tr data-id="${r.id}" ${editable ? 'draggable="true"' : ''} style="border-top:1px solid #e2e8f0;${dateKey(r.targetDate) !== null ? `background:${tm.get(dateKey(r.targetDate))};` : ''}">
          <td style="padding:5px 8px;color:#64748b;${editable ? 'cursor:grab;' : ''}" title="${editable ? 'ลากเพื่อย้ายลำดับ' : ''}">${editable ? '⋮⋮ ' : ''}${i + 1}</td>
          <td style="padding:4px 8px;position:relative;"><input class="pms-code" list="pms-items" value="${esc(r.itemCode)}" placeholder="Item Code" title="Double click = ดู Assembly view ของ Item code นี้" style="${inputCss}font-family:monospace;"${dis}>${editable ? '' : '<span class="pms-code-hit" style="position:absolute;inset:4px 8px;cursor:pointer;" title="Double click = ดู Assembly view ของ Item code นี้"></span>'}</td>
          <td class="pms-desc" style="padding:5px 8px;">${descFor(r.itemCode)}</td>
          <td class="pms-pri" style="padding:5px 8px;text-align:center;font-weight:700;">${priOf(r.itemCode) ? priOf(r.itemCode).priority : '<span style="color:#94a3b8;font-weight:400;">—</span>'}</td>
          <td class="pms-range" style="padding:5px 8px;font-size:11.5px;font-family:monospace;">${priOf(r.itemCode) ? priOf(r.itemCode).ranges.map(esc).join('<br>') : '<span style="color:#94a3b8;">—</span>'}</td>
          <td class="pms-newpri" style="padding:5px 8px;text-align:center;font-weight:700;color:#15803d;">${newPri.get(r.id) ?? '<span style="color:#94a3b8;font-weight:400;">—</span>'}</td>
          <td style="padding:4px 8px;"><input class="pms-qty" type="number" min="0" step="any" value="${esc(r.qty)}" style="${inputCss}text-align:right;"${dis}></td>
          <td style="padding:4px 8px;"><input class="pms-date" value="${esc(r.targetDate)}" placeholder="d/m/y" style="${inputCss}"${dis}></td>
          <td style="padding:4px 8px;text-align:center;"><input type="checkbox" class="pms-shipped" title="ส่งแล้ว (ไม่แสดงในรายงาน Progress แยกเครื่อง โหมด VIEW ONLY)" style="width:16px;height:16px;cursor:pointer;" ${r.shipped ? 'checked' : ''}${dis}></td>
          <td style="padding:4px 8px;text-align:center;white-space:nowrap;">
            <button type="button" class="pms-up" title="ย้ายขึ้น" style="border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;"${i === 0 || !editable ? ' disabled' : ''}>▲</button>
            <button type="button" class="pms-down" title="ย้ายลง" style="border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;"${i === rows.length - 1 || !editable ? ' disabled' : ''}>▼</button>
            <button type="button" class="pms-del" title="ลบแถว" style="border:1px solid #fecaca;border-radius:4px;background:#fff;color:#dc2626;cursor:pointer;"${dis}>🗑</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="10" style="padding:14px;text-align:center;color:#94a3b8;">ยังไม่มีรายการเครื่องจักร</td></tr>';
      overlay.querySelector('#pms-count').textContent = `${rows.length} รายการ · Item ในโครงการนี้ ${catalog.length} รายการ`;
    };
    render();

    // Load the Summary Project Order file once, then list the machines in Priority order
    if (state.storageSync && typeof state.storageSync.loadSummaryProjectOrder === 'function') {
      state.storageSync.loadSummaryProjectOrder().then(sum => {
        if (!sum || !document.body.contains(overlay)) return;
        rows.sort((a, b) => {
          const pa = priOf(a.itemCode), pb = priOf(b.itemCode);
          if (!pa && !pb) return 0;
          if (!pa) return 1;
          if (!pb) return -1;
          return pa.priority - pb.priority;
        });
        render();
      }).catch(() => {});
    }

    // Click a column header to sort the rows (click again to reverse). Rows are re-ordered in place,
    // so the saved list order follows the sort; empty values always go last.
    let sortKey = null;
    let sortDir = 1;
    const sortValue = (r, key) => {
      if (key === 'qty') return r.qty === '' || r.qty === null || r.qty === undefined ? null : Number(r.qty);
      if (key === 'priority') { const p = priOf(r.itemCode); return p ? p.priority : null; }
      if (key === 'desc') return String(byCode.get(String(r.itemCode || '').trim())?.description || '') || null;
      if (key === 'targetDate') {
        const d = parseDate(r.targetDate);
        if (!d) return null;
        const [dd, mm, yy] = d.split('/');
        return Number(yy) * 10000 + Number(mm) * 100 + Number(dd);
      }
      return String(r.itemCode || '').trim() || null;
    };
    overlay.querySelectorAll('.pms-sort').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        sortDir = sortKey === key ? -sortDir : 1;
        sortKey = key;
        rows.sort((a, b) => {
          const va = sortValue(a, key);
          const vb = sortValue(b, key);
          if (va === null && vb === null) return 0;
          if (va === null) return 1;
          if (vb === null) return -1;
          const c = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
          return c * sortDir;
        });
        overlay.querySelectorAll('.pms-sort .pms-arrow').forEach(a => { a.textContent = ''; });
        th.querySelector('.pms-arrow').textContent = sortDir === 1 ? ' ▲' : ' ▼';
        render();
      });
    });

    const rowOf = (el) => rows.find(r => r.id === el.closest('tr')?.dataset.id);
    // Double click an Item code -> open the Assembly view of that item's PD
    body.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.pms-code, .pms-code-hit');
      if (!el) return;
      const tr = el.closest('tr');
      const code = String(tr?.querySelector('.pms-code')?.value || '').trim();
      const toast = (m, t) => state.ganttController?.showToast?.(m, t);
      if (!code) return;
      const pdId = state.dwgToPdMap?.[code]?.pdId;
      if (!pdId) { toast(`ไม่พบ PD ของ Item code ${code} ในไฟล์ Status Overview`, 'error'); return; }
      close();
      state.setGanttMode('assembly');
      const tree = window.assemblyTree;
      if (tree) tree.selectAssembly(pdId);
    });

    body.addEventListener('input', (e) => {
      const r = rowOf(e.target);
      if (!r) return;
      const tr = e.target.closest('tr');
      if (e.target.classList.contains('pms-code')) {
        r.itemCode = e.target.value.trim();
        tr.querySelector('.pms-desc').innerHTML = descFor(r.itemCode);
        const pi = priOf(r.itemCode);
        tr.querySelector('.pms-pri').innerHTML = pi ? pi.priority : '<span style="color:#94a3b8;font-weight:400;">—</span>';
        tr.querySelector('.pms-range').innerHTML = pi ? pi.ranges.map(esc).join('<br>') : '<span style="color:#94a3b8;">—</span>';
        const c = byCode.get(r.itemCode);
        const qtyInput = tr.querySelector('.pms-qty');
        // QTY follows the Status Overview (Quantity Ordered) until the user types their own number
        if (c && c.qty !== null && c.qty !== undefined && (r.qtyAuto || r.qty === '' || r.qty === null)) {
          r.qty = c.qty;
          r.qtyAuto = true;
          qtyInput.value = c.qty;
        }
      } else if (e.target.classList.contains('pms-qty')) {
        r.qty = e.target.value === '' ? '' : Number(e.target.value);
        r.qtyAuto = false;
      } else if (e.target.classList.contains('pms-date')) {
        r.targetDate = e.target.value;
        e.target.style.borderColor = '#cbd5e1';
      }
    });
    body.addEventListener('change', (e) => {
      // normalise d/m/y once the user leaves the date field
      if (e.target.classList.contains('pms-date')) {
        const r = rowOf(e.target);
        if (!r) return;
        const n = parseDate(e.target.value);
        if (e.target.value.trim() === '') { r.targetDate = ''; applyTints(); return; }
        if (n) { r.targetDate = n; e.target.value = n; e.target.style.borderColor = '#cbd5e1'; }
        else { e.target.style.borderColor = '#dc2626'; }
        applyTints();
      } else if (e.target.classList.contains('pms-shipped')) {
        const r = rowOf(e.target);
        if (r) r.shipped = e.target.checked;
      }
    });
    body.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const r = rowOf(btn);
      if (!r) return;
      const i = rows.indexOf(r);
      if (btn.classList.contains('pms-del')) rows.splice(i, 1);
      else if (btn.classList.contains('pms-up') && i > 0) [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]];
      else if (btn.classList.contains('pms-down') && i < rows.length - 1) [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]];
      else return;
      render();
    });
    // drag a row to a new position
    let dragId = null;
    body.addEventListener('dragstart', (e) => { const tr = e.target.closest && e.target.closest('tr'); dragId = tr ? tr.dataset.id : null; if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; });
    body.addEventListener('dragover', (e) => { if (dragId) e.preventDefault(); });
    body.addEventListener('drop', (e) => {
      e.preventDefault();
      const tr = e.target.closest && e.target.closest('tr');
      if (!dragId || !tr || tr.dataset.id === dragId) { dragId = null; return; }
      const from = rows.findIndex(r => r.id === dragId);
      const to = rows.findIndex(r => r.id === tr.dataset.id);
      if (from < 0 || to < 0) { dragId = null; return; }
      const [moved] = rows.splice(from, 1);
      rows.splice(to, 0, moved);
      dragId = null;
      render();
    });

    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#pms-x').addEventListener('click', close);
    overlay.querySelector('#pms-cancel').addEventListener('click', close);
    overlay.querySelector('#pms-add')?.addEventListener('click', () => {
      rows.push({ id: uid(), itemCode: '', qty: '', targetDate: '', qtyAuto: false });
      render();
      body.querySelector('tr:last-child .pms-code')?.focus();
    });
    // Adjust Priority: order rows by delivery target (ties keep the old Priority order) and re-rank. Machines with the
    // same target date and the same old Priority share one new number. Display only; the row order is saved with the list.
    overlay.querySelector('#pms-adjust')?.addEventListener('click', () => {
      const toast = (m, t) => state.ganttController?.showToast?.(m, t);
      const dateKey = (r) => { const d = parseDate(r.targetDate); if (!d) return null; const [dd, mm, yy] = d.split('/'); return Number(yy) * 10000 + Number(mm) * 100 + Number(dd); };
      const oldKey = (r) => { const p = priOf(r.itemCode); return p ? p.priority : null; };
      const cmp = (x, y) => (x === null && y === null) ? 0 : x === null ? 1 : y === null ? -1 : x - y;
      const idx = new Map(rows.map((r, i) => [r.id, i]));
      rows.sort((a, b) => cmp(dateKey(a), dateKey(b)) || cmp(oldKey(a), oldKey(b)) || idx.get(a.id) - idx.get(b.id));
      newPri.clear();
      let n = 0, last = null;
      rows.forEach(r => {
        const dk = dateKey(r);
        if (dk === null) return;
        const k = dk + '|' + oldKey(r);
        if (k !== last) { n++; last = k; }
        newPri.set(r.id, n);
      });
      sortKey = null;
      overlay.querySelectorAll('.pms-sort .pms-arrow').forEach(a => { a.textContent = ''; });
      render();
      toast(`🎯 เรียงตามเป้าส่งเครื่องแล้ว — Priority ใหม่ 1–${n} (แถวที่ไม่มีเป้าส่งอยู่ท้าย) · กดบันทึกเพื่อเก็บลำดับแถว`, 'success');
    });
    // Clear: drop every row of the old setup (nothing is stored until "บันทึก" is pressed)
    overlay.querySelector('#pms-clear')?.addEventListener('click', () => {
      if (rows.length > 0 && !confirm(`ล้างรายการเครื่องจักรทั้งหมด (${rows.length} แถว) ของ ${proj} ?\n(ข้อมูลจะถูกลบจริงเมื่อกดบันทึก)`)) return;
      rows = [{ id: uid(), itemCode: '', qty: '', targetDate: '', qtyAuto: false }];
      sortKey = null;
      overlay.querySelectorAll('.pms-sort .pms-arrow').forEach(a => { a.textContent = ''; });
      render();
    });
    // Import MD: table of "Machine Code (No Hyphen) | Delivery date (d/m, "-" = none)" appended to the list
    const importFile = overlay.querySelector('#pms-import-file');
    overlay.querySelector('#pms-import')?.addEventListener('click', () => { importFile.value = ''; importFile.click(); });
    importFile?.addEventListener('change', async () => {
      const file = importFile.files && importFile.files[0];
      if (!file) return;
      const toast = (m, t) => state.ganttController?.showToast?.(m, t);
      const text = await file.text();
      const year = new Date().getFullYear();
      const parsed = [];
      text.split(/\r?\n/).forEach(line => {
        const t = line.trim();
        if (!t) return;
        const cells = (t.includes('|') ? t.split('|') : t.split(/[\t,]+|\s{2,}/)).map(c => c.trim()).filter((c, i, a) => !(c === '' && (i === 0 || i === a.length - 1)));
        if (cells.length === 0) return;
        if (/^:?-+:?$/.test(cells[0]) || /machine|item\s*code/i.test(cells[0])) return;
        const code = cells[0].replace(/[\s*`-]/g, '');
        if (!/^[A-Za-z0-9]+$/.test(code)) return;
        const raw = (cells[1] || '').replace(/[*`]/g, '').trim();
        let date = '';
        const m = raw.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2}|\d{4}))?$/);
        if (m) date = parseDate(`${m[1]}/${m[2]}/${m[3] || year}`) || '';
        const qtyTxt = (cells[2] || '').replace(/[*`,\s]/g, '');
        parsed.push({ code, date, qty: /^\d+(\.\d+)?$/.test(qtyTxt) ? Number(qtyTxt) : null });
      });
      if (parsed.length === 0) { toast('⚠️ ไม่พบรายการในไฟล์ (ต้องเป็นตาราง Machine Code | Delivery date)', 'error'); return; }
      rows = rows.filter(r => String(r.itemCode || '').trim() || (r.qty !== '' && r.qty !== null) || String(r.targetDate || '').trim());
      parsed.forEach(p => {
        const c = byCode.get(p.code);
        const hasQty = !!(c && c.qty !== null && c.qty !== undefined);
        rows.push({ id: uid(), itemCode: p.code, qty: p.qty !== null ? p.qty : (hasQty ? c.qty : ''), targetDate: p.date, qtyAuto: p.qty === null && hasQty });
      });
      render();
      const unknown = parsed.filter(p => !byCode.has(p.code)).length;
      toast(`📥 Import ${parsed.length} รายการจาก ${file.name}${unknown ? ` (ไม่พบใน Status Overview ${unknown} รายการ)` : ''} — กดบันทึกเพื่อยืนยัน`, 'success');
    });
    // Markdown table of the list on screen (same layout Import MD reads back), downloaded when the list is saved
    const downloadMd = () => {
      const list = rows.filter(r => String(r.itemCode || '').trim());
      if (list.length === 0) return null;
      const cell = (v) => String(v ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
      const lines = [
        `# Setup รายการเครื่องจักร — ${proj}`,
        '',
        '| Machine Code (No Hyphen) | Delivery date | QTY | Description |',
        '|---|---|---|---|',
        ...list.map(r => {
          const code = String(r.itemCode).trim();
          const c = byCode.get(code);
          return `| ${cell(code)} | ${cell(parseDate(r.targetDate) || '-')} | ${r.qty === '' || r.qty === null ? '' : cell(r.qty)} | ${cell(c ? c.description : '')} |`;
        }),
        ''
      ];
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), lines.join('\r\n')], { type: 'text/markdown;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Machine_Setup_${proj.replace(/[^\w.-]+/g, '_')}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { name: a.download, count: list.length };
    };
    overlay.querySelector('#pms-save')?.addEventListener('click', () => {
      const toast = (m, t) => state.ganttController?.showToast?.(m, t);
      const cleaned = [];
      let bad = null;
      rows.forEach((r, i) => {
        const empty = !String(r.itemCode || '').trim() && (r.qty === '' || r.qty === null) && !String(r.targetDate || '').trim();
        if (empty) return;
        if (!String(r.itemCode || '').trim()) { bad = bad || `แถวที่ ${i + 1}: ยังไม่ได้ใส่ Item code`; return; }
        let date = '';
        if (String(r.targetDate || '').trim()) {
          date = parseDate(r.targetDate);
          if (!date) { bad = bad || `แถวที่ ${i + 1}: เป้าส่งเครื่องต้องเป็นวันที่ d/m/y เช่น 15/11/2026`; return; }
        }
        cleaned.push({ id: r.id, itemCode: String(r.itemCode).trim(), qty: r.qty === '' || r.qty === null ? null : Number(r.qty), targetDate: date, shipped: r.shipped === true });
      });
      if (bad) { toast(`⚠️ ${bad}`, 'error'); return; }
      if (!state.projectMachineLists) state.projectMachineLists = {};
      if (cleaned.length > 0) state.projectMachineLists[proj] = cleaned;
      else delete state.projectMachineLists[proj];
      // Commit to the cloud (like the main Save button); a draft-only save is replaced by the cloud Plan on the next open
      state.savePlanToFile(true);
      state.notify();
      const md = downloadMd();
      toast(`💾 บันทึกรายการเครื่องจักรของ ${proj} แล้ว (${cleaned.length} รายการ) และส่งขึ้น Cloud${md ? ` · ไฟล์สำรอง: ${md.name} — ดึงคืนด้วยปุ่ม Import MD` : ''}`, 'success');
    });
  }

  // Which PDs a trash action would force-close: the PDs of the list entry (board + backlog) and the child PDs that
  // are still open. Pure preview, nothing is changed.
  previewForceClose(matchJob, matchWo, extraIds = []) {
    const ids = new Set(extraIds);
    this.state.scheduledJobs.forEach(j => { if (matchJob(j)) ids.add(j.woId || j.id); });
    this.state.workOrders.forEach(w => { if (matchWo(w)) ids.add(w.id); });
    const direct = [...ids].sort();
    const directSet = new Set(direct);
    const allChildren = direct.length > 0 ? (this.state.getDescendantPdIds(direct) || []).filter(id => !directSet.has(id)).sort() : [];
    // Only the child PDs that are still open are force-closed; the rest were already Closed before
    const children = allChildren.filter(id => !this.state.isPdInCompletedHistory(id));
    return { direct, children, alreadyClosedChildren: allChildren.length - children.length };
  }

  // Trash button of the Priority / Project lists: every Production Order inside (board + backlog) is recorded as
  // Closed (completed list, together with its child PDs), all its Operations become Complete, and it is taken off
  // the plan so it does not come back from the next Status Overview import or get planned again.
  closePdsAndRemove(matchJob, matchWo, preview = null, label = '') {
    const { direct, children } = preview || this.previewForceClose(matchJob, matchWo);
    // Every Operation of the force-closed PDs becomes Complete (and stays Complete when a newer Status Overview is loaded)
    const opsMarked = this.state.forceCompleteOps([...direct, ...children]);
    if (direct.length > 0) this.state.markPdsCompletedAndRemoveBulk([...direct, ...children]);
    // Anything still matching (e.g. entries without a PD id) is removed as before
    this.state.scheduledJobs = this.state.scheduledJobs.filter(j => !matchJob(j));
    this.state.workOrders = this.state.workOrders.filter(w => !matchWo(w));
    this.state.savePlanToFile();
    this.state.saveWorkOrdersToFile();
    this.state.notify();
    return { closed: direct.length + children.length, opsMarked };
  }

  // Popup that lists the PDs about to be force-closed; nothing happens until "ยืนยันลบ" is pressed.
  confirmClosePds(matchJob, matchWo, label = '', extraIds = [], onDone = null) {
    const preview = this.previewForceClose(matchJob, matchWo, extraIds);
    this.showForceClosePopup({
      label,
      ...preview,
      onConfirm: () => {
        const r = this.closePdsAndRemove(matchJob, matchWo, preview, label);
        this.state.ganttController?.showToast?.(`✅ ยืนยันลบแล้ว: Force close ${r.closed} PD และตั้ง ${r.opsMarked} Operation เป็น Complete`, 'success');
        if (typeof onDone === 'function') onDone(r);
      }
    });
  }

  showForceClosePopup({ label, direct, children, alreadyClosedChildren = 0, onConfirm }) {
    const old = document.getElementById('force-closed-popup');
    if (old) old.remove();
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const chips = (ids, bg, border, color) => ids.length === 0
      ? '<div style="color:#94a3b8;font-size:11px;">ไม่มี</div>'
      : `<div style="display:flex;flex-wrap:wrap;gap:6px;">${ids.map(id => `<span style="font-size:11px;font-family:monospace;padding:3px 8px;border-radius:4px;background:${bg};border:1px solid ${border};color:${color};">${esc(id)}</span>`).join('')}</div>`;
    const total = direct.length + children.length;
    const overlay = document.createElement('div');
    overlay.id = 'force-closed-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100002;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:760px;width:100%;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12.5px;">
        <div style="padding:14px 18px 8px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div style="font-size:15px;font-weight:700;">⛔ ยืนยัน Force Close Production Order (${total} PD)</div>
            <div style="color:#64748b;font-size:11.5px;margin-top:3px;">${esc(label)} · จะปิด ${direct.length} PD ของรายการนี้${children.length ? ` + PD ลูก ${children.length} PD` : ''} และนำออกจาก Backlog / Gantt</div>
          </div>
          <button type="button" id="btn-close-force-closed" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:6px 18px 10px;overflow:auto;display:flex;flex-direction:column;gap:12px;">
          <div>
            <div style="font-weight:700;color:#b91c1c;margin-bottom:6px;">1) PD ของรายการนี้ที่จะถูก Force close (${direct.length})</div>
            ${chips(direct, 'rgba(185,28,28,0.08)', 'rgba(185,28,28,0.35)', '#7f1d1d')}
          </div>
          <div>
            <div style="font-weight:700;color:#b45309;margin-bottom:6px;">2) PD ลูกที่จะถูก Force close ตามไปด้วย (${children.length})${alreadyClosedChildren ? ` <span style="font-weight:400;color:#64748b;">· ไม่นับ PD ลูก ${alreadyClosedChildren} PD ที่ Closed อยู่แล้ว</span>` : ''}</div>
            ${chips(children, 'rgba(245,158,11,0.12)', 'rgba(245,158,11,0.4)', '#92400e')}
          </div>
          <div style="color:#0f766e;font-size:11.5px;font-weight:600;">✔ Operation ทุกขั้นตอนของ PD เหล่านี้จะถูกตั้งเป็น Complete และจะไม่ถูกอัปเดตกลับตาม Status Overview ที่ดึงมาใหม่</div>
          <div style="color:#64748b;font-size:11px;">จะบันทึกเป็น Closed ในรายการผลิตเสร็จแล้ว ไม่ถูกนำเข้า Backlog หรือวางแผนอีก (ส่งขึ้น Drive/Cloud เมื่อกด Save ในโหมดวางแผน) การลบนี้ไม่สามารถยกเลิกได้ครบทุกส่วน</div>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;gap:8px;border-top:1px solid #e2e8f0;">
          <button type="button" id="btn-cancel-force-closed" style="padding:6px 16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;">ยกเลิก</button>
          <button type="button" id="btn-confirm-force-closed" style="padding:6px 18px;border:none;border-radius:6px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;">🗑️ ยืนยันลบ</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#btn-close-force-closed').addEventListener('click', close);
    overlay.querySelector('#btn-cancel-force-closed').addEventListener('click', close);
    overlay.querySelector('#btn-confirm-force-closed').addEventListener('click', () => {
      close();
      if (typeof onConfirm === 'function') onConfirm();
    });
  }

  renderProjectFilters() {
    if (!this.projectFiltersContainer) return;
    
    // 1. Get all unique projects from state.scheduledJobs and state.workOrders
    const projects = new Set();
    this.state.scheduledJobs.forEach(job => {
      const proj = job.project || 'General';
      projects.add(proj);
    });
    this.state.workOrders.forEach(wo => {
      const proj = wo.project || 'General';
      projects.add(proj);
    });
    
    // Sort them so the list is stable
    const sortedProjects = Array.from(projects).sort();
    
    // 2. Count jobs for each project
    // Count distinct PDs (a PD on the board has one scheduled job per routing step, so
    // counting jobs would over-count multi-step PDs), both on the board and in the backlog.
    const pdSets = {};
    sortedProjects.forEach(proj => pdSets[proj] = new Set());
    this.state.scheduledJobs.forEach(job => {
      const proj = job.project || 'General';
      pdSets[proj].add(job.woId || job.id);
    });
    this.state.workOrders.forEach(wo => {
      const proj = wo.project || 'General';
      pdSets[proj].add(wo.id);
    });
    // Closed PDs are left out of the count while the Option hides them
    Object.values(pdSets).forEach(set => set.forEach(id => { if (this.state.isPdHiddenAsClosed(id)) set.delete(id); }));
    const counts = {};
    sortedProjects.forEach(proj => counts[proj] = pdSets[proj].size);

    // 2b. Collect which customer(s) each project belongs to, for display next
    // to the project number - most projects map to a single customer, but show
    // all of them (comma-separated) on the rare case a project spans a few.
    const projectCustomers = {};
    sortedProjects.forEach(proj => projectCustomers[proj] = new Set());
    this.state.scheduledJobs.forEach(job => {
      const proj = job.project || 'General';
      if (job.customer) projectCustomers[proj]?.add(job.customer);
    });
    this.state.workOrders.forEach(wo => {
      const proj = wo.project || 'General';
      if (wo.customer) projectCustomers[proj]?.add(wo.customer);
    });
    
    // 3. Update state.activeProjects keys. If a key is new, default to true.
    sortedProjects.forEach(proj => {
      if (this.state.activeProjects[proj] === undefined) {
        this.state.activeProjects[proj] = true;
      }
    });
    
    // Clean up old projects that are no longer in scheduledJobs or workOrders
    Object.keys(this.state.activeProjects).forEach(proj => {
      if (!projects.has(proj)) {
        delete this.state.activeProjects[proj];
      }
    });

    this.updateFastTrackButton();

    // 4. Filter the list by the search box (matches against activeProjects/counts
    // computed above from the full list, so select-all/deselect-all still act on
    // every project even while a search narrows what's shown).
    const query = (this.projectSearchQuery || '').trim().toLowerCase();
    const visibleProjects = query ? sortedProjects.filter(p => p.toLowerCase().includes(query)) : sortedProjects;

    // 5. Generate HTML elements
    this.projectFiltersContainer.innerHTML = '';

    if (sortedProjects.length === 0) {
      this.projectFiltersContainer.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">No projects found.</div>';
      return;
    }
    if (visibleProjects.length === 0) {
      this.projectFiltersContainer.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">ไม่พบโครงการที่ตรงกับคำค้นหา</div>';
      return;
    }

    visibleProjects.forEach(proj => {
      const label = document.createElement('label');
      label.style.cssText = 'display: flex; align-items: flex-start; gap: 8px; cursor: pointer; user-select: none; margin-bottom: 6px; padding: 4px 6px; border-radius: 6px; transition: background 0.2s;';
      
      const isChecked = this.state.activeProjects[proj] !== false;
      const isLocked = this.state.isProjectLocked(proj);
      const count = counts[proj] || 0;
      
      // Generate a pseudo-random color based on hash of name or custom projectColors
      let dotColor = 'var(--accent-teal)';
      if (this.state.projectColors && this.state.projectColors[proj]) {
        dotColor = this.state.projectColors[proj];
      } else {
        let hash = 0;
        for (let i = 0; i < proj.length; i++) {
          hash = proj.charCodeAt(i) + ((hash << 5) - hash);
        }
        const c = (hash & 0x00FFFFFF).toString(16).toUpperCase();
        dotColor = '#' + '00000'.substring(0, 6 - c.length) + c;
      }
      const hexColor = parseColorToHex(dotColor);
      
      const lockIconSvg = isLocked
        ? `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`
        : `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>`;
      const lockTitle = isLocked
        ? `โครงการ "${proj}" ถูกล็อคแผนงานไว้ (คลิกเพื่อปลดล็อค / Unlock)`
        : `คลิกเพื่อล็อคแผนงานโครงการ "${proj}" ป้องกันการขยับแผน (Lock Project)`;
      const lockStyle = isLocked
        ? 'margin-left: 6px; background: rgba(239, 68, 68, 0.15); border: none; color: var(--accent-red); cursor: pointer; padding: 2px; border-radius: 4px; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 0 2px rgba(255, 51, 51, 0.25));'
        : 'margin-left: 6px; background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 2px; border-radius: 4px; display: flex; align-items: center; justify-content: center; opacity: 0.6; transition: opacity 0.2s;';

      // Calculate production date range for this project from scheduled jobs
      // (jobs on a Work Center hidden via the Resources tab checkboxes don't count towards Finish Date)
      const projJobs = this.state.scheduledJobs.filter(j => (j.project || 'General') === proj && typeof j.startHour === 'number' && !isNaN(j.startHour) && this.state.activeWorkCenters[j.machine] !== false);
      let dateRangeStr = '-';
      let fullTooltip = 'ยังไม่มีแผนงานผลิต';
      if (projJobs.length > 0) {
        const minStartHour = Math.min(...projJobs.map(j => j.startHour));
        const maxFinishHour = Math.max(...projJobs.map(j => j.startHour + ((typeof j.estHours === 'number' && j.estHours > 0) ? j.estHours : 1.0)));
        const dStart = this.state.workingHourToDate(minStartHour);
        const dEnd = this.state.workingHourToDate(maxFinishHour);
        if (dStart && !isNaN(dStart.getTime()) && dEnd && !isNaN(dEnd.getTime())) {
          const sDay = dStart.getDate();
          const sMonth = dStart.getMonth() + 1;
          const sYear = String(dStart.getFullYear()).slice(-2);
          const sTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;
          
          const eDay = dEnd.getDate();
          const eMonth = dEnd.getMonth() + 1;
          const eYear = String(dEnd.getFullYear()).slice(-2);
          const eTime = `${String(dEnd.getHours()).padStart(2, '0')}:${String(dEnd.getMinutes()).padStart(2, '0')}`;

          const startDayMidnight = new Date(dStart.getFullYear(), dStart.getMonth(), dStart.getDate());
          const endDayMidnight = new Date(dEnd.getFullYear(), dEnd.getMonth(), dEnd.getDate());
          const calDays = Math.max(1, Math.round((endDayMidnight - startDayMidnight) / (1000 * 60 * 60 * 24)) + 1);
          const daySuffix = calDays === 1 ? '1 Day' : `${calDays} Days`;
          
          dateRangeStr = `${sDay}/${sMonth}/${sYear} - ${eDay}/${eMonth}/${eYear} (${daySuffix})`;
          fullTooltip = `ช่วงเวลาผลิต: ${sDay}/${sMonth}/${dStart.getFullYear()} ${sTime} ถึง ${eDay}/${eMonth}/${dEnd.getFullYear()} ${eTime} (รวม ${calDays} วัน)`;
        }
      }

      const customerLabel = Array.from(projectCustomers[proj] || []).join(', ');

      label.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px; flex-shrink: 0; margin-top: 2px;">
          <input type="checkbox" style="width: auto; margin: 0; cursor: pointer;" ${isChecked ? 'checked' : ''} title="Hide / Unhide Project (ซ่อน/แสดง)">
          <div style="position: relative; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">
            <input type="color" class="project-color-input" data-project="${proj}" value="${hexColor}" style="position: absolute; opacity: 0; width: 100%; height: 100%; cursor: pointer; left: 0; top: 0; padding: 0; margin: 0; border: none; z-index: 2;">
            <span class="color-swatch-icon" style="display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 3px; background-color: ${dotColor}; color: #ffffff; font-size: 8px; border: 1px solid rgba(255,255,255,0.4); box-shadow: 0 1px 3px rgba(0,0,0,0.3); pointer-events: none;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">🎨</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; min-width: 0; flex: 1; margin-left: 2px;">
          <span style="font-weight: bold; color: ${dotColor}; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${proj}">${proj}</span>
          ${customerLabel ? `<span style="font-size: 9px; color: var(--text-secondary); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${customerLabel}">${customerLabel}</span>` : ''}
          <span style="font-size: 8.5px; color: var(--text-secondary); margin-top: 1px; white-space: nowrap;" title="${fullTooltip}">
            <strong style="color: ${dateRangeStr === '-' ? 'var(--text-secondary)' : 'var(--accent-teal)'};">${dateRangeStr}</strong>
          </span>
        </div>
        <span style="font-size: 10px; color: var(--text-secondary); margin-left: 4px; align-self: center;">(${count})</span>
        <button class="edit-priority-btn" title="แก้ไข Priority ของ PD ทั้งหมดในโครงการ ${proj}" style="margin-left: 4px; align-self: center; background: none; border: none; color: var(--accent-teal); cursor: pointer; padding: 2px; display: flex; align-items: center; justify-content: center; transition: opacity 0.2s;">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-teal);">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
          </svg>
        </button>
        ${isLocked ? `<button class="lock-btn" style="${lockStyle} align-self: center;" title="${lockTitle}">${lockIconSvg}</button>` : ''}
        <button class="setup-btn" title="Setup รายการเครื่องจักรของโครงการ ${proj}" style="margin-left: 6px; background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 2px; border-radius: 4px; display: flex; align-items: center; justify-content: center; opacity: 0.85; align-self: center;">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
        </button>
        <button class="delete-btn" title="Force close: ปิด PD ทั้งหมดของ Project นี้ (ขึ้นหน้ายืนยันก่อน)" style="margin-left: 4px; align-self: center; background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 2px; display: flex; align-items: center; justify-content: center; transition: color 0.2s;">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="icon-force-close" style="color: var(--accent-red); filter: drop-shadow(0 0 2px rgba(255, 51, 51, 0.25));">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>
          </svg>
        </button>
      `;
      
      // Bind color picker input event listener
      const colorInput = label.querySelector('.project-color-input');
      if (colorInput) {
        colorInput.addEventListener('input', (e) => {
          e.stopPropagation();
          const newColor = e.target.value;
          if (!this.state.projectColors) this.state.projectColors = {};
          this.state.projectColors[proj] = newColor;
          this.state.savePlanToFile();
          this.state.notify();
        });
      }
      
      // Bind event listener to checkbox
      const checkbox = label.querySelector('input');
      checkbox.addEventListener('change', () => {
        this.state.activeProjects[proj] = checkbox.checked;
        this.state.notify();
      });

      // Bind lock button event listener
      const lockBtn = label.querySelector('.lock-btn');
      if (lockBtn) {
        lockBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          this.state.toggleProjectLock(proj);
        });
      }

      // Gear button: machine setup page of this project
      // ✏️ Edit Priority of every PD in this project (Board + Backlog), like the edit button of the Priority tab
      label.querySelector('.edit-priority-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const st = this.state;
        const norm = (p) => String(p || 'General').trim() || 'General';
        const jobs = (st.scheduledJobs || []).filter(j => norm(j.project) === proj);
        const wos = (st.workOrders || []).filter(w => norm(w.project) === proj);
        const pdIds = new Set([...jobs.map(j => j.woId || j.id), ...wos.map(w => w.id)]);
        if (pdIds.size === 0) { st.ganttController?.showToast?.(`⚠️ โครงการ ${proj} ไม่มี PD ใน Board / Backlog ให้แก้ไข Priority`, 'error'); return; }
        const counts = {};
        [...jobs.map(j => j.priority), ...wos.map(w => w.priority)].forEach(p => { const k = String(p ?? 'Normal'); counts[k] = (counts[k] || 0) + 1; });
        const current = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
        const shown = current.length > 8 ? `${current.slice(0, 8).join(', ')} … (รวม ${current.length} ค่า)` : current.join(', ');
        const input = prompt(`แก้ไข Priority ของ PD ทั้งหมดในโครงการ "${proj}" (${pdIds.size} PD)\nPriority ปัจจุบัน: ${shown}\n\nระบุ Priority ใหม่:`, current[0] || '');
        if (input === null) return;
        const newP = input.trim();
        if (!newP) return;
        if (current.length === 1 && current[0] === newP) return;
        // Several different Priority values in one project (per-PD priorities) would all be overwritten: ask first
        if (current.length > 1 && !confirm(`โครงการ "${proj}" มี Priority ต่างกัน ${current.length} ค่า\nการตั้งเป็น "${newP}" จะเขียนทับ Priority ของ ${pdIds.size} PD ทั้งหมดเป็นค่าเดียว (ย้อนกลับได้ด้วย Undo)\n\nยืนยันหรือไม่?`)) return;
        st.saveStateToHistory();
        jobs.forEach(j => { j.priority = newP; });
        wos.forEach(w => { w.priority = newP; });
        if (st.activePriorities[newP] === undefined) st.activePriorities[newP] = true;
        st.savePlanToFile();
        st.saveWorkOrdersToFile();
        st.notify();
        st.dispatchHistoryEvent?.();
        st.ganttController?.showToast?.(`✅ ตั้ง Priority ของโครงการ ${proj} เป็น "${newP}" (${pdIds.size} PD) แล้ว — กด Undo เพื่อย้อนกลับได้`, 'success');
      });

      label.querySelector('.setup-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.openProjectMachineSetup(proj);
      });

      // Bind delete button event listener
      const deleteBtn = label.querySelector('.delete-btn');
      this.applyForceCloseVisibility(deleteBtn);
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!this.isEditMode()) { this.state.ganttController?.showToast?.('⚠️ ปุ่ม Force close ใช้งานได้เฉพาะโหมด EDIT (สลับโหมดที่ปุ่มโหมดผู้ใช้งานด้านบน)', 'error'); return; }
        
        // The popup lists the PDs that will be force-closed and asks for the confirmation
        this.confirmClosePds(j => (j.project || 'General') === proj, w => (w.project || 'General') === proj, `SO / Project: ${proj}`);
      });
      
      this.projectFiltersContainer.appendChild(label);
    });
  }

  renderCustomerFilters() {
    if (!this.customerFiltersContainer) return;

    // 1. Get all unique customers from state.scheduledJobs and state.workOrders
    const customers = new Set();
    this.state.scheduledJobs.forEach(job => {
      const cust = job.customer || 'General';
      customers.add(cust);
    });
    this.state.workOrders.forEach(wo => {
      const cust = wo.customer || 'General';
      customers.add(cust);
    });

    // Sort them so the list is stable
    const sortedCustomers = Array.from(customers).sort();

    // 2. Count jobs for each customer
    const counts = {};
    sortedCustomers.forEach(cust => counts[cust] = 0);
    this.state.scheduledJobs.forEach(job => {
      const cust = job.customer || 'General';
      counts[cust]++;
    });
    this.state.workOrders.forEach(wo => {
      const cust = wo.customer || 'General';
      counts[cust]++;
    });

    // 3. Update state.activeCustomers keys. If a key is new, default to true.
    sortedCustomers.forEach(cust => {
      if (this.state.activeCustomers[cust] === undefined) {
        this.state.activeCustomers[cust] = true;
      }
    });

    // Clean up old customers that are no longer in scheduledJobs or workOrders
    Object.keys(this.state.activeCustomers).forEach(cust => {
      if (!customers.has(cust)) {
        delete this.state.activeCustomers[cust];
      }
    });

    // 4. Filter the list by the search box (matches against activeCustomers/counts
    // computed above from the full list, so select-all/deselect-all still act on
    // every customer even while a search narrows what's shown).
    const query = (this.customerSearchQuery || '').trim().toLowerCase();
    const visibleCustomers = query ? sortedCustomers.filter(c => c.toLowerCase().includes(query)) : sortedCustomers;

    // 5. Generate HTML elements
    this.customerFiltersContainer.innerHTML = '';

    if (sortedCustomers.length === 0) {
      this.customerFiltersContainer.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">No customers found.</div>';
      return;
    }
    if (visibleCustomers.length === 0) {
      this.customerFiltersContainer.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">ไม่พบลูกค้าที่ตรงกับคำค้นหา</div>';
      return;
    }

    visibleCustomers.forEach(cust => {
      const label = document.createElement('label');
      label.style.cssText = 'display: flex; align-items: flex-start; gap: 8px; cursor: pointer; user-select: none; margin-bottom: 6px; padding: 4px 6px; border-radius: 6px; transition: background 0.2s;';

      const isChecked = this.state.activeCustomers[cust] !== false;
      const count = counts[cust] || 0;

      // Generate a pseudo-random color based on hash of name or custom customerColors
      let dotColor = 'var(--accent-teal)';
      if (this.state.customerColors && this.state.customerColors[cust]) {
        dotColor = this.state.customerColors[cust];
      } else {
        let hash = 0;
        for (let i = 0; i < cust.length; i++) {
          hash = cust.charCodeAt(i) + ((hash << 5) - hash);
        }
        const c = (hash & 0x00FFFFFF).toString(16).toUpperCase();
        dotColor = '#' + '00000'.substring(0, 6 - c.length) + c;
      }
      const hexColor = parseColorToHex(dotColor);

      // Calculate production date range for this customer from scheduled jobs
      const custJobs = this.state.scheduledJobs.filter(j => (j.customer || 'General') === cust && typeof j.startHour === 'number' && !isNaN(j.startHour) && this.state.activeWorkCenters[j.machine] !== false);
      let dateRangeStr = '-';
      let fullTooltip = 'ยังไม่มีแผนงานผลิต';
      if (custJobs.length > 0) {
        const minStartHour = Math.min(...custJobs.map(j => j.startHour));
        const maxFinishHour = Math.max(...custJobs.map(j => j.startHour + ((typeof j.estHours === 'number' && j.estHours > 0) ? j.estHours : 1.0)));
        const dStart = this.state.workingHourToDate(minStartHour);
        const dEnd = this.state.workingHourToDate(maxFinishHour);
        if (dStart && !isNaN(dStart.getTime()) && dEnd && !isNaN(dEnd.getTime())) {
          const sDay = dStart.getDate();
          const sMonth = dStart.getMonth() + 1;
          const sYear = String(dStart.getFullYear()).slice(-2);
          const sTime = `${String(dStart.getHours()).padStart(2, '0')}:${String(dStart.getMinutes()).padStart(2, '0')}`;

          const eDay = dEnd.getDate();
          const eMonth = dEnd.getMonth() + 1;
          const eYear = String(dEnd.getFullYear()).slice(-2);
          const eTime = `${String(dEnd.getHours()).padStart(2, '0')}:${String(dEnd.getMinutes()).padStart(2, '0')}`;

          const startDayMidnight = new Date(dStart.getFullYear(), dStart.getMonth(), dStart.getDate());
          const endDayMidnight = new Date(dEnd.getFullYear(), dEnd.getMonth(), dEnd.getDate());
          const calDays = Math.max(1, Math.round((endDayMidnight - startDayMidnight) / (1000 * 60 * 60 * 24)) + 1);
          const daySuffix = calDays === 1 ? '1 Day' : `${calDays} Days`;

          dateRangeStr = `${sDay}/${sMonth}/${sYear} - ${eDay}/${eMonth}/${eYear} (${daySuffix})`;
          fullTooltip = `ช่วงเวลาผลิต: ${sDay}/${sMonth}/${dStart.getFullYear()} ${sTime} ถึง ${eDay}/${eMonth}/${dEnd.getFullYear()} ${eTime} (รวม ${calDays} วัน)`;
        }
      }

      label.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px; flex-shrink: 0; margin-top: 2px;">
          <input type="checkbox" style="width: auto; margin: 0; cursor: pointer;" ${isChecked ? 'checked' : ''} title="Hide / Unhide Customer (ซ่อน/แสดง)">
          <div style="position: relative; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">
            <input type="color" class="customer-color-input" data-customer="${cust}" value="${hexColor}" style="position: absolute; opacity: 0; width: 100%; height: 100%; cursor: pointer; left: 0; top: 0; padding: 0; margin: 0; border: none; z-index: 2;">
            <span class="color-swatch-icon" style="display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 3px; background-color: ${dotColor}; color: #ffffff; font-size: 8px; border: 1px solid rgba(255,255,255,0.4); box-shadow: 0 1px 3px rgba(0,0,0,0.3); pointer-events: none;" title="Change Task Bar Color (คลิกเปลี่ยนสีแถบงาน)">🎨</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; min-width: 0; flex: 1; margin-left: 2px;">
          <span style="font-weight: bold; color: ${dotColor}; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${cust}">${cust}</span>
          <span style="font-size: 8.5px; color: var(--text-secondary); margin-top: 1px; white-space: nowrap;" title="${fullTooltip}">
            <strong style="color: ${dateRangeStr === '-' ? 'var(--text-secondary)' : 'var(--accent-teal)'};">${dateRangeStr}</strong>
          </span>
        </div>
        <span style="font-size: 10px; color: var(--text-secondary); margin-left: 4px; align-self: center;">(${count})</span>
      `;

      // Bind color picker input event listener
      const colorInput = label.querySelector('.customer-color-input');
      if (colorInput) {
        colorInput.addEventListener('input', (e) => {
          e.stopPropagation();
          const newColor = e.target.value;
          if (!this.state.customerColors) this.state.customerColors = {};
          this.state.customerColors[cust] = newColor;
          this.state.savePlanToFile();
          this.state.notify();
        });
      }

      // Bind event listener to checkbox
      const checkbox = label.querySelector('input[type="checkbox"]');
      checkbox.addEventListener('change', () => {
        this.state.activeCustomers[cust] = checkbox.checked;
        this.state.notify();
      });

      this.customerFiltersContainer.appendChild(label);
    });
  }

  render() {
    this.renderPriorityFilters();
    this.renderProjectFilters();
    this.renderCustomerFilters();
    if (this.activeRightTab === 'resources') {
      this.renderOEE();
      this.renderNestingCandidates();
      this.renderSplitDropdown();
    } else if (this.activeRightTab === 'priority') {
      // Handled by renderPriorityFilters() above
    } else if (this.activeRightTab === 'project') {
      // Handled by renderProjectFilters() above
    } else if (this.activeRightTab === 'pdrange') {
      this.renderFavoritePDs();
      this.renderPdRangeFilters();
    } else if (this.activeRightTab === 'customer') {
      // Handled by renderCustomerFilters() above
    }
  }

  // Work centers currently visible on the board: either all of them (if the
  // "show all" toggle is on), or only ones with a job actually shown right now -
  // respecting the Priority/Project filters, so a machine whose only jobs are
  // hidden by those filters doesn't show up either. Does NOT account for the
  // manual per-Work-Center checkboxes - use getVisibleMachines() for that.
  getAutoVisibleMachines() {
    let machines = Object.keys(this.state.workCenters);
    if (!this.state.showAllWorkCenters) {
      const usedMachines = new Set(
        this.state.scheduledJobs
          .filter(j => isJobPriorityVisible(j, this.state) && isJobProjectVisible(j, this.state) && isJobCustomerVisible(j, this.state) && isJobPdRangeVisible(j, this.state))
          .map(j => j.machine)
          .filter(Boolean)
      );
      this.state.workOrders.forEach(wo => {
        wo.steps.forEach(step => {
          if (step.machine) usedMachines.add(step.machine);
        });
      });
      machines = machines.filter(m => usedMachines.has(m));
    }
    return machines;
  }

  // Work centers actually shown on the Gantt board: auto-visible ones, further
  // narrowed down by the manual Work Center Filter checkboxes in the Resources tab.
  getVisibleMachines() {
    return this.getAutoVisibleMachines().filter(m => this.state.activeWorkCenters[m] !== false);
  }

  // Render Machine OEE list
  renderOEE() {
    if (this.btnResourcePie) {
      this.btnResourcePie.textContent = this.showingPieView ? '📋' : '🥧';
      this.btnResourcePie.title = this.showingPieView ? 'กลับไปแสดงลิสต์ Work Center' : 'สัดส่วนการใช้งาน Resource (Pie Chart)';
    }
    if (this.showingPieView) {
      this.oeeList.classList.add('hidden');
      this.oeePieView.classList.remove('hidden');
      this.renderResourcePie();
      return;
    }
    this.oeeList.classList.remove('hidden');
    this.oeePieView.classList.add('hidden');

    this.oeeList.innerHTML = '';

    let machines = this.getAutoVisibleMachines();
    // Highest load first
    machines.sort((a, b) => this.state.getMachineOEE(b).util - this.state.getMachineOEE(a).util);

    // Sync activeWorkCenters keys against the full Work Center roster (not just the
    // auto-visible ones) so a manual choice survives a machine being auto-hidden later.
    Object.keys(this.state.workCenters).forEach(m => {
      if (this.state.activeWorkCenters[m] === undefined) {
        this.state.activeWorkCenters[m] = true;
      }
    });
    Object.keys(this.state.activeWorkCenters).forEach(m => {
      if (!this.state.workCenters[m]) {
        delete this.state.activeWorkCenters[m];
      }
    });

    let maxUtilVal = -1;
    machines.forEach(machine => {
      const oeeData = this.state.getMachineOEE(machine);
      if (oeeData.util > maxUtilVal) {
        maxUtilVal = oeeData.util;
      }
    });

    const subHeader = document.createElement('div');
    subHeader.style.cssText = 'display: flex; align-items: center; gap: 6px; font-size: 8.5px; font-weight: 800; color: var(--text-secondary); text-transform: uppercase; border-bottom: 1.5px solid var(--border-glass); padding-bottom: 4px; margin-bottom: 8px; letter-spacing: 0.5px;';
    subHeader.innerHTML = `
      <span style="width: 14px; flex-shrink: 0;"></span>
      <span style="flex: 1; display: flex; justify-content: space-between;">
        <span>Work Center</span>
        <span style="display: flex; gap: 8px;" title="เทียบเวลา Setup/Run จริง (จากปุ่ม Start Setup / Start Run / Complete Job) กับเวลาตามแผน - เฉลี่ยจากงานที่ Completed แล้วเท่านั้น">
          <span style="width: 34px; text-align: right;">%Setup</span>
          <span style="width: 34px; text-align: right; padding-right: 5px;">%Run</span>
        </span>
      </span>
    `;
    this.oeeList.appendChild(subHeader);

    machines.forEach(machine => {
      const oeeData = this.state.getMachineOEE(machine);
      const setupRunData = this.state.getMachineSetupRunPerformance(machine);
      const item = document.createElement('div');
      item.className = 'oee-item';
      item.style.cursor = 'pointer';
      item.style.userSelect = 'none';

      let statusClass = 'active-idle';
      if (oeeData.active === 'Running') statusClass = 'active-running';
      else if (oeeData.active === 'Blocked') statusClass = 'active-blocked';
      else if (oeeData.active === 'Scheduled') statusClass = 'active-scheduled';
      else if (oeeData.active === 'Overtime') statusClass = 'active-overtime';
      else if (oeeData.active === 'Overcap') statusClass = 'active-overcap';

      // Below plan = red/orange (took longer than planned), at/above plan = green, no data yet = dim dash
      const perfColor = (pct) => pct === null ? 'var(--text-secondary)' : pct >= 100 ? 'var(--accent-green)' : pct >= 80 ? 'var(--accent-orange)' : 'var(--accent-red)';
      const perfText = (pct) => pct === null ? '–' : `${pct}%`;

      const isMaxUtil = oeeData.util === maxUtilVal && maxUtilVal > 0;
      const barStyleOverride = isMaxUtil ? 'background: var(--accent-red) !important; box-shadow: 0 0 8px rgba(255, 51, 51, 0.4);' : '';

      const isWcChecked = this.state.activeWorkCenters[machine] !== false;
      item.style.display = 'flex';
      item.style.flexDirection = 'row';
      item.style.alignItems = 'center';
      item.style.gap = '6px';
      item.innerHTML = `
        <input type="checkbox" class="wc-visibility-checkbox" style="width: auto; margin: 0; cursor: pointer; flex-shrink: 0;" ${isWcChecked ? 'checked' : ''} title="Hide / Unhide Work Center บนบอร์ด Gantt (ซ่อน/แสดง)">
        <div style="flex: 1; min-width: 0;">
          <div class="oee-info">
            <span class="oee-name">${this.state.getMachineDisplayName(machine)}</span>
            <span style="display: flex; gap: 8px;">
              <span class="oee-percent" style="width: 34px; text-align: right; color: ${perfColor(setupRunData.setupPct)};" title="Setup Performance: แผน Setup Time ÷ Setup Time จริง ของงานที่ Completed แล้ว">${perfText(setupRunData.setupPct)}</span>
              <span class="oee-percent" style="width: 34px; text-align: right; color: ${perfColor(setupRunData.runPct)};" title="Run Performance: แผน Run Time ÷ Run Time จริง ของงานที่ Completed แล้ว">${perfText(setupRunData.runPct)}</span>
            </span>
          </div>
          <div class="oee-bar-bg" title="Machine Capacity Load: ${oeeData.util}%">
            <div class="oee-bar-fill ${statusClass}" style="width: ${Math.min(100, oeeData.util)}%; ${barStyleOverride}"></div>
          </div>
        </div>
      `;

      const wcCheckbox = item.querySelector('.wc-visibility-checkbox');
      wcCheckbox.addEventListener('click', (e) => e.stopPropagation());
      wcCheckbox.addEventListener('change', () => {
        this.state.activeWorkCenters[machine] = wcCheckbox.checked;
        this.state.notify();
      });

      item.addEventListener('dblclick', () => {
        this.showSetupRunReport(machine);
      });
      
      this.oeeList.appendChild(item);
    });
  }

  // Per-PD Setup/Run actual-vs-planned detail for one Work Center (double click a row in
  // "Work Center Load & OEE"). Same Completed-jobs-with-usable-cycle-data filter as
  // getMachineSetupRunPerformance(), so the rows here explain that aggregate %Setup/%Run; a job
  // that used more than one Setup/Run cycle (see state.js getJobCycleState) shows the sum of all of them.
  // editingJobId: id of the one row currently showing editable Real Setup/Run inputs (EDIT mode only).
  // Editing collapses the job's cycles into a single one carrying just the edited totals, so a
  // corrected row still feeds getMachineSetupRunPerformance() the same way a kiosk-captured one would.
  showSetupRunReport(machine, editingJobId = null) {
    const old = document.getElementById('setup-run-report-popup');
    if (old) old.remove();

    const editMode = this.isEditMode();
    const jobs = this.state.scheduledJobs
      .filter(j => j.machine === machine && j.status === 'Completed' && this.state.getJobSetupRunTotals(j).cycleCount > 0)
      .map(job => ({ job, totals: this.state.getJobSetupRunTotals(job) }))
      .sort((a, b) => (b.totals.lastActivityAt || 0) - (a.totals.lastActivityAt || 0));

    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fmtMin = (m) => m === null ? '–' : m.toFixed(1);
    const perfColor = (pct) => pct === null ? '#64748b' : pct >= 100 ? '#16a34a' : pct >= 80 ? '#d97706' : '#dc2626';
    const perfText = (pct) => pct === null ? '–' : `${pct}%`;
    const colCount = editMode ? 11 : 10;

    const rows = jobs.map(({ job, totals }) => {
      const setupStdMin = job.setupMinutes || 0;
      const setupRealMin = totals.actualSetupMin || 0;
      const setupPct = setupStdMin > 0 && setupRealMin > 0 ? Math.round((setupStdMin / setupRealMin) * 100) : null;
      const runStdMin = (job.cycleMinutes || 0) * (job.qty || 1);
      const runRealMin = totals.actualRunMin || 0;
      const runPct = runStdMin > 0 && runRealMin > 0 ? Math.round((runStdMin / runRealMin) * 100) : null;
      const pause = this.state.getJobPauseBreakdown(job);
      return { job, setupStdMin, setupRealMin, setupPct, runStdMin, runRealMin, runPct, cycleCount: totals.cycleCount, pauseTotalMin: pause.totalMin, pauseByReason: pause.byReason };
    });

    const overlay = document.createElement('div');
    overlay.id = 'setup-run-report-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100002;display:flex;align-items:center;justify-content:center;padding:16px;';
    const tableRows = rows.length === 0
      ? `<tr><td colspan="${colCount}" style="padding:20px;text-align:center;color:#94a3b8;">ยังไม่มี PD ที่ Completed ด้วย timestamp จริง (Start Setup/Start Run/Complete Job) บนเครื่องนี้</td></tr>`
      : rows.map(r => {
        const isEditingRow = editMode && r.job.id === editingJobId;
        const setupRealCell = isEditingRow
          ? `<input type="number" class="edit-setup-real-input" min="0" step="0.1" value="${r.setupRealMin.toFixed(1)}" style="width:64px;text-align:right;padding:2px 4px;border:1px solid #cbd5e1;border-radius:4px;font-family:monospace;">`
          : fmtMin(r.setupRealMin);
        const runRealCell = isEditingRow
          ? `<input type="number" class="edit-run-real-input" min="0" step="0.1" value="${r.runRealMin.toFixed(1)}" style="width:64px;text-align:right;padding:2px 4px;border:1px solid #cbd5e1;border-radius:4px;font-family:monospace;">`
          : fmtMin(r.runRealMin);
        const actionCell = !editMode ? '' : isEditingRow
          ? `<td style="padding:7px 8px;text-align:right;white-space:nowrap;">
              <button type="button" class="btn-save-setuprun" data-job-id="${esc(r.job.id)}" style="padding:3px 10px;border:none;border-radius:4px;background:#16a34a;color:#fff;font-weight:700;cursor:pointer;">💾 Save</button>
              <button type="button" class="btn-cancel-setuprun-edit" style="padding:3px 8px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;margin-left:4px;">Cancel</button>
            </td>`
          : `<td style="padding:7px 8px;text-align:right;">
              <button type="button" class="btn-edit-setuprun" data-job-id="${esc(r.job.id)}" style="padding:3px 10px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;">✏️ Edit</button>
            </td>`;
        return `
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td class="setup-run-pd-cell" data-job-id="${esc(r.job.id)}" style="padding:7px 8px;font-weight:700;white-space:nowrap;cursor:pointer;text-decoration:underline dotted;" title="ดับเบิลคลิกเพื่อเปิดดูรายละเอียด PD นี้">${esc(r.job.woId || r.job.id)}${r.job.stepNum ? ` [${r.job.stepNum}]` : ''}${r.cycleCount > 1 ? ` <span style="font-weight:400;color:#64748b;font-size:10.5px;">(×${r.cycleCount} cycles)</span>` : ''}</td>
          <td class="setup-run-itemno-cell" data-dwg="${esc(r.job.dwgNo || '')}" style="padding:7px 8px;white-space:nowrap;font-family:monospace;${r.job.dwgNo ? 'cursor:pointer;text-decoration:underline dotted;color:#0284c7;' : 'color:#94a3b8;'}" title="${r.job.dwgNo ? 'ดับเบิลคลิกเพื่อเปิดแบบ PDF' : ''}">${esc(r.job.dwgNo || '–')}</td>
          <td style="padding:7px 8px;white-space:nowrap;">${esc(r.job.partName || '')}</td>
          <td style="padding:7px 8px;text-align:right;font-family:monospace;">${fmtMin(r.setupStdMin)}</td>
          <td style="padding:7px 8px;text-align:right;">${setupRealCell}</td>
          <td style="padding:7px 8px;text-align:right;font-weight:700;color:${perfColor(r.setupPct)};">${perfText(r.setupPct)}</td>
          <td style="padding:7px 8px;text-align:right;font-family:monospace;">${fmtMin(r.runStdMin)}</td>
          <td style="padding:7px 8px;text-align:right;">${runRealCell}</td>
          <td style="padding:7px 8px;text-align:right;font-weight:700;color:${perfColor(r.runPct)};">${perfText(r.runPct)}</td>
          <td class="pause-delay-cell" data-job-id="${esc(r.job.id)}" style="padding:7px 8px;text-align:right;font-family:monospace;${r.pauseTotalMin > 0 ? 'color:#dc2626;cursor:pointer;text-decoration:underline dotted;' : 'color:#94a3b8;'}" title="${r.pauseTotalMin > 0 ? 'ดับเบิลคลิกเพื่อดูรายละเอียดสาเหตุ' : ''}">${r.pauseTotalMin > 0 ? r.pauseTotalMin.toFixed(1) : '–'}</td>
          ${actionCell}
        </tr>`;
      }).join('');
    overlay.innerHTML = `
      <div style="background:#fff;color:#0f172a;border-radius:10px;max-width:${editMode ? 1220 : 1100}px;width:100%;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12px;">
        <div style="padding:14px 18px 10px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;border-bottom:1px solid #e2e8f0;">
          <div>
            <div style="font-size:15px;font-weight:700;">📊 Setup / Run Performance: ${esc(this.state.getMachineDisplayName(machine))}</div>
            <div style="color:#64748b;font-size:11px;margin-top:3px;">เทียบเวลาจริง (จากปุ่ม Start Setup / Start Run / Complete Job) กับแผน เฉพาะ PD ที่ Completed แล้ว (${rows.length} รายการ)${editMode ? ' · แก้ไข Real time ได้ (โหมด EDIT)' : ''}</div>
          </div>
          <button type="button" id="btn-close-setup-run-report" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:10px 18px;overflow:auto;flex:1;">
          <table style="width:100%;border-collapse:collapse;text-align:left;">
            <thead>
              <tr style="border-bottom:1.5px solid #cbd5e1;font-weight:700;color:#0f172a;">
                <th style="padding:7px 8px;min-width:170px;">PD / Step</th>
                <th style="padding:7px 8px;min-width:100px;">Item No</th>
                <th style="padding:7px 8px;min-width:360px;">Part Name</th>
                <th style="padding:7px 8px;text-align:right;">Setup Std (m)</th>
                <th style="padding:7px 8px;text-align:right;">Setup Real (m)</th>
                <th style="padding:7px 8px;text-align:right;">%Eff Setup</th>
                <th style="padding:7px 8px;text-align:right;">Run Std (m)</th>
                <th style="padding:7px 8px;text-align:right;">Run Real (m)</th>
                <th style="padding:7px 8px;text-align:right;">%Eff Run</th>
                <th style="padding:7px 8px;text-align:right;">Pause/Delay (m)</th>
                ${editMode ? '<th style="padding:7px 8px;text-align:right;"></th>' : ''}
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;gap:8px;border-top:1px solid #e2e8f0;">
          <button type="button" id="btn-cancel-setup-run-report" style="padding:6px 16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;">Close</button>
          <button type="button" id="btn-export-setup-run-csv" ${rows.length === 0 ? 'disabled' : ''} style="padding:6px 18px;border:none;border-radius:6px;background:#0284c7;color:#fff;font-weight:700;cursor:pointer;${rows.length === 0 ? 'opacity:0.5;cursor:not-allowed;' : ''}">📥 Export CSV</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { close(); return; }
      const editBtn = e.target.closest('.btn-edit-setuprun');
      if (editBtn) { this.showSetupRunReport(machine, editBtn.dataset.jobId); return; }
      const cancelBtn = e.target.closest('.btn-cancel-setuprun-edit');
      if (cancelBtn) { this.showSetupRunReport(machine); return; }
      const saveBtn = e.target.closest('.btn-save-setuprun');
      if (saveBtn) {
        const jobId = saveBtn.dataset.jobId;
        const job = this.state.scheduledJobs.find(j => j.id === jobId);
        const row = saveBtn.closest('tr');
        const setupInput = row.querySelector('.edit-setup-real-input');
        const runInput = row.querySelector('.edit-run-real-input');
        const newSetupMin = parseFloat(setupInput.value);
        const newRunMin = parseFloat(runInput.value);
        if (!job || !isFinite(newSetupMin) || newSetupMin < 0 || !isFinite(newRunMin) || newRunMin < 0) {
          alert('กรุณาใส่ตัวเลขที่ถูกต้อง (>= 0)');
          return;
        }
        // Collapses however many cycles the job actually used into one, carrying just the edited
        // totals - %Eff Setup/Run only ever needs the sum, per cycle timing no longer matters once corrected.
        const runEnd = Date.now();
        const runStart = runEnd - newRunMin * 60000;
        const setupStart = runStart - newSetupMin * 60000;
        job.setupCycles = [{ setupStart, runStart, runEnd, manual: true }];
        delete job.actualSetupStartAt;
        delete job.actualRunStartAt;
        delete job.actualCompletedAt;
        this.state.notify();
        this.showSetupRunReport(machine);
      }
    });
    overlay.addEventListener('dblclick', (e) => {
      const pauseCell = e.target.closest('.pause-delay-cell');
      if (pauseCell) {
        const row = rows.find(r => r.job.id === pauseCell.dataset.jobId);
        if (row && row.pauseTotalMin > 0) this.showPauseBreakdownPopup(row.job, row.pauseByReason);
        return;
      }
      const pdCell = e.target.closest('.setup-run-pd-cell');
      if (pdCell) {
        const row = rows.find(r => r.job.id === pdCell.dataset.jobId);
        if (row) this.state.ganttController?.openPdPlanModal?.(row.job.woId || row.job.id);
        return;
      }
      const itemNoCell = e.target.closest('.setup-run-itemno-cell');
      if (itemNoCell && itemNoCell.dataset.dwg && typeof window.openDwgPdfViewer === 'function') {
        window.openDwgPdfViewer(itemNoCell.dataset.dwg);
      }
    });
    overlay.querySelector('#btn-close-setup-run-report').addEventListener('click', close);
    overlay.querySelector('#btn-cancel-setup-run-report').addEventListener('click', close);
    if (rows.length > 0) {
      overlay.querySelector('#btn-export-setup-run-csv').addEventListener('click', () => {
        this.exportSetupRunReportToCSV(machine, rows);
      });
    }
  }

  // Breakdown of a job's total Pause/Delay time by reason, opened by double-clicking its
  // "Pause/Delay (m)" cell in the Setup/Run Performance popup.
  showPauseBreakdownPopup(job, byReason) {
    const old = document.getElementById('pause-breakdown-popup');
    if (old) old.remove();
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const total = byReason.reduce((s, r) => s + r.min, 0);
    const sorted = [...byReason].sort((a, b) => b.min - a.min);
    const rowsHtml = sorted.map(r => `
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:6px 8px;">${esc(r.reason)}</td>
        <td style="padding:6px 8px;text-align:right;font-family:monospace;">${r.min.toFixed(1)}</td>
        <td style="padding:6px 8px;text-align:right;color:#64748b;">${total > 0 ? Math.round((r.min / total) * 100) : 0}%</td>
      </tr>`).join('');
    const overlay = document.createElement('div');
    overlay.id = 'pause-breakdown-popup';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.45);z-index:100003;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = `
      <div id="pause-breakdown-panel" style="background:#fff;color:#0f172a;border-radius:10px;max-width:420px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.3);font-size:12px;">
        <div id="pause-breakdown-dragheader" style="padding:14px 18px 10px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;border-bottom:1px solid #e2e8f0;cursor:move;user-select:none;">
          <div>
            <div style="font-size:14px;font-weight:700;">⏸️ Pause/Delay: ${esc(job.woId || job.id)}${job.stepNum ? ` [${job.stepNum}]` : ''}</div>
            <div style="color:#64748b;font-size:11px;margin-top:3px;">รวม ${total.toFixed(1)} นาที แยกตามสาเหตุ</div>
          </div>
          <button type="button" id="btn-close-pause-breakdown" style="border:none;background:transparent;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div style="padding:10px 18px;overflow:auto;flex:1;">
          <table style="width:100%;border-collapse:collapse;text-align:left;">
            <thead>
              <tr style="border-bottom:1.5px solid #cbd5e1;font-weight:700;color:#0f172a;">
                <th style="padding:6px 8px;">สาเหตุ</th>
                <th style="padding:6px 8px;text-align:right;">นาที</th>
                <th style="padding:6px 8px;text-align:right;">%</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <div style="padding:10px 18px 14px;display:flex;justify-content:flex-end;border-top:1px solid #e2e8f0;">
          <button type="button" id="btn-close-pause-breakdown-footer" style="padding:6px 16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;">Close</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    // Drag-to-move by the header, since this popup can open on top of the (also fixed-centered)
    // Setup/Run Performance popup and may need to be moved aside to compare both.
    const panel = overlay.querySelector('#pause-breakdown-panel');
    const dragHandle = overlay.querySelector('#pause-breakdown-dragheader');
    let dragging = false, offsetX = 0, offsetY = 0;
    const onDragMove = (e) => {
      if (!dragging) return;
      panel.style.left = `${e.clientX - offsetX}px`;
      panel.style.top = `${e.clientY - offsetY}px`;
    };
    const onDragEnd = () => { dragging = false; };
    dragHandle.addEventListener('mousedown', (e) => {
      if (e.target.closest('#btn-close-pause-breakdown')) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      overlay.style.alignItems = 'flex-start';
      overlay.style.justifyContent = 'flex-start';
      panel.style.position = 'fixed';
      panel.style.margin = '0';
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      e.preventDefault();
    });
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);

    const close = () => {
      document.removeEventListener('mousemove', onDragMove);
      document.removeEventListener('mouseup', onDragEnd);
      overlay.remove();
    };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('#btn-close-pause-breakdown').addEventListener('click', close);
    overlay.querySelector('#btn-close-pause-breakdown-footer').addEventListener('click', close);
  }

  exportSetupRunReportToCSV(machine, rows) {
    const headers = ['pd_id', 'step', 'item_no', 'part_name', 'setup_std_time', 'setup_real_time', '%setup', 'run_std_time', 'run_real_time', '%run', 'pause_delay_time'];
    const csvRows = rows.map(r => [
      r.job.woId || r.job.id,
      r.job.stepNum || '',
      r.job.dwgNo || '',
      r.job.partName || '',
      r.setupStdMin.toFixed(1),
      r.setupRealMin.toFixed(1),
      r.setupPct === null ? '' : r.setupPct,
      r.runStdMin.toFixed(1),
      r.runRealMin.toFixed(1),
      r.runPct === null ? '' : r.runPct,
      r.pauseTotalMin.toFixed(1)
    ]);
    const csvContent = [
      headers.join(','),
      ...csvRows.map(row => row.map(val => {
        let cell = val.toString().replace(/"/g, '""');
        if (cell.includes(',') || cell.includes('"') || cell.includes('\n')) cell = `"${cell}"`;
        return cell;
      }).join(','))
    ].join('\n');
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `SetupRun_${machine.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // Build the pie chart of each visible work center's share of total scheduled
  // hours (i.e. how the current workload is distributed across machines), drawn
  // in-place in the sidebar (toggled with the OEE list via renderOEE()).
  renderResourcePie() {
    const container = this.oeePieView;
    if (!container) return;

    const machines = this.getVisibleMachines();
    const hoursByMachine = machines.map(m => {
      const hours = this.state.scheduledJobs
        .filter(j => j.machine === m && isJobPriorityVisible(j, this.state) && isJobProjectVisible(j, this.state) && isJobCustomerVisible(j, this.state) && isJobPdRangeVisible(j, this.state))
        .reduce((sum, j) => sum + (j.estHours > 0 ? j.estHours : 0), 0);
      return { machine: m, name: this.state.getMachineDisplayName(m), hours };
    }).filter(m => m.hours > 0).sort((a, b) => b.hours - a.hours);

    const totalHours = hoursByMachine.reduce((s, m) => s + m.hours, 0);

    if (totalHours <= 0) {
      container.innerHTML = '<div style="padding: 20px 5px; text-align: center; color: var(--text-secondary); font-size: 11px;">ไม่มีงานที่กำลังแสดงอยู่บนบอร์ดตอนนี้</div>';
      return;
    }

    const palette = ['#00f2fe', '#a855f7', '#f472b6', '#fbbf24', '#34d399', '#60a5fa', '#f97316', '#ef4444', '#22c55e', '#818cf8', '#e879f9', '#94a3b8'];

    const cx = 100, cy = 100, r = 90;
    let angleStart = -Math.PI / 2;
    const slices = hoursByMachine.map((m, i) => {
      const fraction = m.hours / totalHours;
      const angleEnd = angleStart + fraction * Math.PI * 2;
      const x1 = cx + r * Math.cos(angleStart);
      const y1 = cy + r * Math.sin(angleStart);
      const x2 = cx + r * Math.cos(angleEnd);
      const y2 = cy + r * Math.sin(angleEnd);
      const largeArc = (angleEnd - angleStart) > Math.PI ? 1 : 0;
      const color = palette[i % palette.length];
      const path = fraction >= 0.9995
        ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" />`
        : `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}">
             <title>${m.name}: ${m.hours.toFixed(1)}h (${(fraction * 100).toFixed(1)}%)</title>
           </path>`;
      angleStart = angleEnd;
      return { html: path, color, m, fraction };
    });

    const legendHtml = slices.map(s => `
      <div style="display: flex; align-items: center; gap: 6px; font-size: 10.5px; padding: 3px 0;">
        <span style="width: 9px; height: 9px; border-radius: 2px; background: ${s.color}; flex-shrink: 0;"></span>
        <span style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary);">${s.m.name}</span>
        <span style="font-weight: bold; color: var(--text-secondary);">${(s.fraction * 100).toFixed(1)}%</span>
      </div>
    `).join('');

    container.innerHTML = `
      <div style="display: flex; justify-content: center; margin-bottom: 10px;">
        <svg viewBox="0 0 200 200" width="150" height="150">
          ${slices.map(s => s.html).join('')}
        </svg>
      </div>
      <div style="max-height: 280px; overflow-y: auto;">
        ${legendHtml}
      </div>
      <div style="margin-top: 8px; font-size: 9px; color: var(--text-secondary); text-align: center; border-top: 1px solid var(--border-glass); padding-top: 6px;">รวม ${totalHours.toFixed(1)} ชั่วโมง จาก ${hoursByMachine.length} เครื่องจักรที่แสดงอยู่</div>
    `;
  }

  // Render Nesting Candidates checklist (step-based)
  renderNestingCandidates() {
    this.nestCandidatesList.innerHTML = '';
    
    // Find all laser cutting steps in backlog
    const backlogLaserSteps = [];
    this.state.workOrders.forEach(wo => {
      wo.steps.forEach(s => {
        if (s.machine === 'Lasercut') {
          backlogLaserSteps.push({ id: s.id, desc: `${s.id} (${wo.customer}) - ${s.estHours}h` });
        }
      });
    });

    // Find all scheduled laser cutting steps
    const scheduledLaser = this.state.scheduledJobs.filter(j => j.machine === 'Lasercut' && !j.isNest);

    const candidates = [
      ...backlogLaserSteps,
      ...scheduledLaser.map(j => ({ id: j.id, desc: `${j.id} (${j.customer}) - ${j.estHours}h` }))
    ];

    if (candidates.length === 0) {
      this.nestCandidatesList.innerHTML = '<div class="empty-list-hint" style="font-size: 10px; color: var(--text-secondary);">No laser cutting operations found.</div>';
      this.btnCreateNest.disabled = true;
      return;
    }

    candidates.forEach(cand => {
      const item = document.createElement('div');
      item.className = 'nest-candidate';
      item.innerHTML = `
        <input type="checkbox" id="nest-chk-${cand.id}" data-id="${cand.id}" class="nest-chk">
        <label for="nest-chk-${cand.id}">
          <span>${cand.id}</span>
          <span>${cand.desc.split(' - ')[1]}</span>
        </label>
      `;

      item.querySelector('.nest-chk').addEventListener('change', () => this.updateNestButtonState());
      this.nestCandidatesList.appendChild(item);
    });

    this.updateNestButtonState();
  }

  updateNestButtonState() {
    const checked = this.nestCandidatesList.querySelectorAll('.nest-chk:checked');
    this.btnCreateNest.disabled = checked.length < 2;
  }

  executeNesting() {
    const checked = this.nestCandidatesList.querySelectorAll('.nest-chk:checked');
    const ids = Array.from(checked).map(chk => chk.getAttribute('data-id'));
    if (this.state.nestJobs(ids)) {
      this.render();
    }
  }

  // Render Split Dropdown selection (step-based)
  renderSplitDropdown() {
    const currentVal = this.splitJobSelect.value;
    this.splitJobSelect.innerHTML = '<option value="">-- Choose Work Order Step --</option>';

    // Load candidate steps with parent Qty > 1 (excluding nests)
    const backlogCandidates = [];
    this.state.workOrders.forEach(wo => {
      if (wo.qty > 1) {
        wo.steps.forEach(s => {
          backlogCandidates.push({ id: s.id, label: `${s.id} - ${wo.customer} (${wo.qty} pcs, ${s.estHours}h)` });
        });
      }
    });

    const scheduledCandidates = this.state.scheduledJobs.filter(j => j.qty > 1 && !j.isNest);

    const candidates = [
      ...backlogCandidates,
      ...scheduledCandidates.map(j => ({ id: j.id, label: `${j.id} - ${j.customer} (${j.qty} pcs, ${j.estHours}h)` }))
    ];

    candidates.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.label;
      this.splitJobSelect.appendChild(opt);
    });

    if (candidates.some(c => c.id === currentVal)) {
      this.splitJobSelect.value = currentVal;
    } else {
      this.splitJobSelect.value = '';
      this.previewSplit();
    }
  }

  previewSplit() {
    const val = this.splitJobSelect.value;
    if (!val) {
      this.splitPreviewBox.classList.add('hidden');
      this.btnExecuteSplit.disabled = true;
      return;
    }

    // Find step
    let step = null;
    let qty = 0;
    let estHours = 0;

    // Check backlog
    for (let wo of this.state.workOrders) {
      const s = wo.steps.find(step => step.id === val);
      if (s) {
        step = s;
        qty = wo.qty;
        estHours = s.estHours;
        break;
      }
    }

    // Check scheduled
    if (!step) {
      const s = this.state.scheduledJobs.find(j => j.id === val);
      if (s) {
        step = s;
        qty = s.qty;
        estHours = s.estHours;
      }
    }

    if (step) {
      const qty1 = Math.floor(qty / 2);
      const qty2 = qty - qty1;
      const hours1 = parseFloat((estHours / 2).toFixed(1));
      const hours2 = parseFloat((estHours - hours1).toFixed(1));

      this.splitOrigQty.textContent = `${qty} pcs`;
      this.splitNewQty.textContent = `${qty1} / ${qty2} pcs`;
      this.splitOrigHours.textContent = `${estHours}h`;
      this.splitNewHours.textContent = `${hours1}h / ${hours2}h`;

      this.splitPreviewBox.classList.remove('hidden');
      this.btnExecuteSplit.disabled = false;
    }
  }

  executeSplit() {
    const jobId = this.splitJobSelect.value;
    if (jobId) {
      if (this.state.splitJob(jobId)) {
        this.splitJobSelect.value = '';
        this.previewSplit();
        this.render();
      }
    }
  }

  renderFavoritePDs() {
    const container = document.getElementById('pdrange-favorites-container');
    if (!container) return;

    const pdIds = Object.keys(this.state.favoritePDs || {}).sort();

    if (pdIds.length === 0) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'flex';
    container.innerHTML = '';

    const heading = document.createElement('div');
    heading.textContent = `PD รายการโปรด (${pdIds.length})`;
    heading.style = 'font-size: 10px; font-weight: bold; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px;';
    container.appendChild(heading);

    const list = document.createElement('div');
    list.style = 'display: flex; flex-direction: column; gap: 6px; padding: 8px; background: var(--bg-darkest); border-radius: 8px; border: 1px solid var(--border-glass); max-height: 160px; overflow-y: auto;';

    pdIds.forEach(pdId => {
      const row = document.createElement('div');
      row.style = 'display: flex; align-items: center; justify-content: space-between; padding: 4px 6px; background: rgba(255, 213, 74, 0.08); border-radius: 4px; border: 1px solid rgba(255, 213, 74, 0.3);';

      const leftDiv = document.createElement('div');
      leftDiv.style = 'display: flex; align-items: center; gap: 8px; cursor: pointer;';
      leftDiv.title = 'เปิดรายละเอียด PD นี้';
      leftDiv.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('open-pd-modal', { detail: { woId: pdId } }));
      });

      const star = document.createElement('span');
      star.innerHTML = '&#9733;';
      star.style = 'font-size: 12px; color: #ffd54a;';

      const label = document.createElement('span');
      label.textContent = pdId;
      label.style = 'font-size: 11px; color: var(--text-primary); font-family: monospace;';

      leftDiv.appendChild(star);
      leftDiv.appendChild(label);

      const btnRemove = document.createElement('button');
      btnRemove.innerHTML = '&times;';
      btnRemove.title = 'เอาออกจากรายการโปรด';
      btnRemove.style = 'background: none; border: none; color: var(--accent-red); cursor: pointer; font-size: 14px; font-weight: bold; padding: 0 4px;';
      btnRemove.addEventListener('click', () => {
        this.state.togglePdFavorite(pdId);
      });

      row.appendChild(leftDiv);
      row.appendChild(btnRemove);
      list.appendChild(row);
    });

    container.appendChild(list);
  }

  // PD ids (job.woId / workOrder.id) that fall inside any currently-checked
  // (enabled) PD Range Filter entry - same range-matching rule as
  // isJobPdRangeVisible() in gantt.js, applied directly to PD number strings.
  getPdIdsInEnabledRanges() {
    const enabledRanges = (this.state.activePdRanges || []).filter(r => r.enabled);
    if (enabledRanges.length === 0) return [];

    const matches = (pd) => enabledRanges.some(range => isPdMatchingRange(pd, range));

    const pdIds = new Set();
    (this.state.scheduledJobs || []).forEach(job => {
      const pd = String(job.woId || job.id || '').trim();
      if (pd && matches(pd)) pdIds.add(job.woId || pd.split('-')[0]);
    });
    (this.state.workOrders || []).forEach(wo => {
      const pd = String(wo.id || '').trim();
      if (pd && matches(pd)) pdIds.add(pd.split('-')[0]);
    });

    return Array.from(pdIds);
  }

  updatePdRangeMarkCompletedButton() {
    const btn = document.getElementById('btn-pdrange-mark-completed');
    if (!btn) return;
    const pdIds = this.getPdIdsInEnabledRanges();
    if (pdIds.length === 0) {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    btn.textContent = `✓ ผลิตเสร็จแล้ว (${pdIds.length} PD)`;
  }

  renderPdRangeFilters() {
    const container = document.getElementById('pdrange-filters-container');
    if (!container) return;

    container.innerHTML = '';
    this.updatePdRangeMarkCompletedButton();

    if (this.state.activePdRanges.length === 0) {
      container.innerHTML = '<div style="font-size: 10px; color: var(--text-secondary); text-align: center; padding: 10px;">ไม่มีรายการช่วง PD ที่กำหนด<br>แสดงผลทั้งหมด</div>';
      return;
    }
    
    const ordered = this.state.activePdRanges
      .map((range, idx) => ({ range, idx }))
      .sort((a, b) => (b.range.favorite ? 1 : 0) - (a.range.favorite ? 1 : 0));

    ordered.forEach(({ range, idx }) => {
      const row = document.createElement('div');
      row.style = 'display: flex; align-items: center; justify-content: space-between; padding: 6px; background: rgba(0,0,0,0.2); border-radius: 4px; border: 1px solid var(--border-glass);';

      const leftDiv = document.createElement('div');
      leftDiv.style = 'display: flex; align-items: center; gap: 8px;';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = range.enabled;
      cb.style = 'cursor: pointer;';
      cb.addEventListener('change', (e) => {
        range.enabled = e.target.checked;
        this.state.persistStarredPdRanges();
        this.state.notify();
      });

      const btnStar = document.createElement('button');
      btnStar.innerHTML = range.favorite ? '&#9733;' : '&#9734;';
      btnStar.title = range.favorite ? 'เอาออกจากรายการโปรด' : 'เพิ่มเป็นรายการโปรด (จำค่าไว้ใช้ครั้งถัดไป)';
      btnStar.style = `background: none; border: none; cursor: pointer; font-size: 13px; padding: 0 2px; color: ${range.favorite ? '#ffd54a' : 'var(--text-secondary)'};`;
      btnStar.addEventListener('click', () => {
        range.favorite = !range.favorite;
        this.state.persistStarredPdRanges();
        this.state.notify();
      });

      const label = document.createElement('label');
      label.textContent = range.end ? `${range.start} - ${range.end}` : range.start;
      label.style = 'font-size: 11px; cursor: pointer; color: var(--text-primary); font-family: monospace;';
      label.addEventListener('click', () => { cb.click(); });

      leftDiv.appendChild(cb);
      leftDiv.appendChild(btnStar);
      leftDiv.appendChild(label);

      const rightDiv = document.createElement('div');
      rightDiv.style = 'display: flex; align-items: center; gap: 2px;';

      const btnEditPriority = document.createElement('button');
      btnEditPriority.innerHTML = '&#9998;';
      btnEditPriority.title = 'แก้ไข Priority ของ PD ในช่วงนี้';
      btnEditPriority.style = 'background: none; border: none; color: var(--accent-teal); cursor: pointer; font-size: 12px; padding: 0 4px;';
      btnEditPriority.addEventListener('click', () => this.editPriorityForPdRange(range));

      const btnDel = document.createElement('button');
      btnDel.innerHTML = '&times;';
      btnDel.style = 'background: none; border: none; color: var(--accent-red); cursor: pointer; font-size: 14px; font-weight: bold; padding: 0 4px;';
      btnDel.title = 'ลบช่วงนี้';
      btnDel.addEventListener('click', () => {
        this.state.activePdRanges.splice(idx, 1);
        this.state.persistStarredPdRanges();
        this.state.notify();
      });

      rightDiv.appendChild(btnEditPriority);
      rightDiv.appendChild(btnDel);

      row.appendChild(leftDiv);
      row.appendChild(rightDiv);
      container.appendChild(row);
    });
  }

  // ✏️ Edit Priority of every PD (Board + Backlog) that falls inside this one PD Range row,
  // same pattern as the project list's edit-priority button.
  editPriorityForPdRange(range) {
    const st = this.state;
    const matches = (pd) => isPdMatchingRange(pd, range);
    const jobs = (st.scheduledJobs || []).filter(j => matches(String(j.woId || j.id || '').trim()));
    const wos = (st.workOrders || []).filter(w => matches(String(w.id || '').trim()));
    const pdIds = new Set([...jobs.map(j => j.woId || j.id), ...wos.map(w => w.id)]);
    const label = range.end ? `${range.start} - ${range.end}` : range.start;
    if (pdIds.size === 0) { st.ganttController?.showToast?.(`⚠️ ช่วง PD ${label} ไม่มี PD ใน Board / Backlog ให้แก้ไข Priority`, 'error'); return; }

    const counts = {};
    [...jobs.map(j => j.priority), ...wos.map(w => w.priority)].forEach(p => { const k = String(p ?? 'Normal'); counts[k] = (counts[k] || 0) + 1; });
    const current = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const shown = current.length > 8 ? `${current.slice(0, 8).join(', ')} … (รวม ${current.length} ค่า)` : current.join(', ');
    const input = prompt(`แก้ไข Priority ของ PD ในช่วง "${label}" (${pdIds.size} PD)\nPriority ปัจจุบัน: ${shown}\n\nระบุ Priority ใหม่:`, current[0] || '');
    if (input === null) return;
    const newP = input.trim();
    if (!newP) return;
    if (current.length === 1 && current[0] === newP) return;
    // Several different Priority values within this range would all be overwritten: ask first
    if (current.length > 1 && !confirm(`ช่วง PD "${label}" มี Priority ต่างกัน ${current.length} ค่า\nการตั้งเป็น "${newP}" จะเขียนทับ Priority ของ ${pdIds.size} PD ทั้งหมดเป็นค่าเดียว (ย้อนกลับได้ด้วย Undo)\n\nยืนยันหรือไม่?`)) return;

    st.saveStateToHistory();
    jobs.forEach(j => { j.priority = newP; });
    wos.forEach(w => { w.priority = newP; });
    if (st.activePriorities[newP] === undefined) st.activePriorities[newP] = true;
    st.savePlanToFile();
    st.saveWorkOrdersToFile();
    st.notify();
    st.dispatchHistoryEvent?.();
    st.ganttController?.showToast?.(`✅ ตั้ง Priority ของช่วง PD ${label} เป็น "${newP}" (${pdIds.size} PD) แล้ว — กด Undo เพื่อย้อนกลับได้`, 'success');
  }

}
