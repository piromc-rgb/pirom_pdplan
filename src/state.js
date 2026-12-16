// MIE Trak Pro - Production Scheduling Central State
import { Scheduler, getPriorityWeight, computeHybridFlow } from './scheduler.js';
import { manualOpStatusMethods } from './manualOpStatus.js';
import { isJobPriorityVisible, isJobProjectVisible, isJobPdRangeVisible } from './gantt.js';

// Shop Floor Kiosk / mobile Work Center Terminal: how many Setup/Run cycles a job may go through
// (e.g. re-fixturing partway through a run) before it must be marked Complete.
export const MAX_SETUP_RUN_CYCLES = 3;

class CentralState {
  constructor() {
    this.subscribers = [];
    
    // Configurable scheduling model: 'whiteboard' | 'finite' | 'infinite' | 'amw' (TOC DBR, Drum = CNC VF4/VF7) | 'amw-weld' (TOC DBR, Drum = Welding)
    // Default plan strategy: AMW DBR (Drum: CNC VF4/VF7) with the 'efficiency' mode
    this.schedulingModel = 'amw';
    // AMW strategy mode (weight set of the Composite Score): 'balanced' | 'delivery' | 'efficiency' | 'protect'
    this.amwMode = 'efficiency';
    // The mode is NOT remembered between sessions: every start uses the default above (a value saved by an older
    // version is removed so it cannot override it)
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem('chaken_amw_mode'); } catch (e) {}
    // Fast Track (Project filter): a PD qualifies when its production time (excl. paint/adjust/assembly) exceeds hybridMinDays x hybridDayHours and it has a welding step
    this.hybridMinDays = 2;
    this.hybridDayHours = 8;
    
    // Active time scale: 'hr' | 'day' | 'week' | 'month'
    this.activeScale = 'day';
    
    // Whether to show all Work Centers or only active ones
    this.showAllWorkCenters = false;

    // Gantt display mode: 'wc' (Work Center) | 'pd' (Production Order)
    this.ganttMode = 'wc';
    
    // Active priority filters (defaults to true for all keys)
    this.activePriorities = {};
    this.priorityColors = {};
    
    // Active project/SO filters (defaults to true for all keys)
    this.activeProjects = {};
    this.projectColors = {};

    // Active customer filters (defaults to true for all keys)
    this.activeCustomers = {};
    this.customerColors = {};

    // Active PD Ranges — ranges the user starred are restored here on every app load
    // (see loadStarredPdRanges/persistStarredPdRanges); un-starred ranges are session-only,
    // same as the other board filters.
    this.activePdRanges = this.loadStarredPdRanges();

    // Manually selected Work Centers to show on the board (defaults to true for all keys)
    this.activeWorkCenters = {};

    // PD IDs marked "ผลิตจริงเสร็จแล้ว" (actually completed in production) - these
    // are excluded from Excel imports and filtered back out on every app load, so a
    // finished PD never comes back onto the board just because it's still in the
    // source Excel file or an old backlog snapshot.
    this.completedPdHistory = {};
    this.completedOpHistory = {}; // PD -> { step: true } operations force-completed by the user
    this.manualOpStatus = {}; // PD -> { step: { status, overridesDone } } set by hand, see manualOpStatus.js
    // PDs cancelled (production cancelled by a notice): PD -> { reason, noticeNo, noticeDate, cancelledAt, partName, project, customer }.
    // They are taken out of the plan and never pulled back in from a newer Status Overview.
    this.cancelledPds = {};
    // Drawing revision notices (ปรับปรุง Rev แบบ): PD -> [ { rev, noticeNo, noticeDate, recordedAt, dwgNo, partName, project } ] (oldest first).
    // The PD stays in the plan; the latest Rev is shown beside "Dwg No" in the PD window.
    this.revisionNotices = {};

    // PD IDs marked as favorite (starred) by the user
    this.favoritePDs = {};

    // User notes / memos for PDs, stored keyed by PD ID (e.g. { "PD2605364": "ใช้กับ SD Telescopic Fork" })
    this.pdMemos = {};

    // Step IDs (e.g. "PD2605309-30") manually removed from a PD's Routing Steps
    // table in the edit modal - same idea as completedPdHistory but at the single
    // step level. Excluded from Excel imports and filtered back out on every app
    // load, so a step someone crossed off doesn't reappear just because the source
    // Excel file or an old snapshot still has it.
    this.removedStepHistory = {};

    // Whether overlapping same-priority task bars collapse into a single summary
    // bar when zoomed out (day scale and wider) to keep panning smooth. Off shows
    // every job individually at every scale, same as before that feature existed.
    this.mergeBarsEnabled = true;

    // Whether the small Priority number badge in the top-right corner of each
    // task bar is shown.
    this.showPriorityBadge = false;

    // Whether the Gantt legend bar is shown (default: false / hide)
    this.showGanttLegend = false;

    // Whether the scheduler is allowed to offload a job onto a work center's
    // configured alt machine(s) to keep it running when the original machine
    // is busy. Off restricts every job to strictly its own machine.
    this.allowMachineOffload = false;

    // Strategy option: group same item (DWG No. / Part Name) together across different PDs
    // to run consecutively / simultaneously on machines, reducing setup changeovers.
    this.groupSameItem = true;
    this.groupMat = false;
    this.onlyScheduleMatReadyOp1 = false; // AI Auto-Optimize: only plan PDs whose Op01 Mat is ready (default off)
    this.requireChildPdsClosed = false; // Gear option: plan a PD only after all its child PDs are Closed
    // Per project (SO): the machine list keyed in on the project setup page [{ id, itemCode, qty, targetDate 'dd/mm/yyyy' }]
    this.projectMachineLists = {};

    // Whether the Assembly Set list (left sidebar) only shows assemblies that still
    // have at least one job passing the current Priority/Project/Customer/Work
    // Center filters. Off lists every assembly regardless of those filters.
    this.assemblyListFollowsFilters = true;

    // Work mode: 'planning' (normal drag/edit of the plan) or 'terminal' - in
    // terminal mode, clicking a task bar immediately opens the MIE Shop Floor Kiosk
    // Simulator instead of just selecting the card.
    this.workMode = 'planning';

    // Locked projects to prevent moving or rescheduling
    this.lockedProjects = {};
    
    // Initial Quotes (ready to be converted to Work Orders)
    this.quotes = [
      { 
        id: 'Q-901', 
        customer: 'Aerospace Dynamics', 
        partName: 'Titanium Flange', 
        qty: 150, 
        priority: 'Normal', 
        price: '$4,500',
        steps: [
          { stepNum: 10, name: 'Laser Profile Cut', machine: 'DEA012', estHours: 1.5 },
          { stepNum: 20, name: 'Precision CNC Turn', machine: 'DEA021', estHours: 2.5 }
        ]
      },
      { 
        id: 'Q-902', 
        customer: 'Tesla Motors', 
        partName: 'Battery Bracket', 
        qty: 500, 
        priority: 'Normal', 
        price: '$2,800',
        steps: [
          { stepNum: 10, name: 'Nest Sheet Cut', machine: 'DEA012', estHours: 2.0 }
        ]
      },
      { 
        id: 'Q-903', 
        customer: 'Quantum Medical', 
        partName: 'Surgical Pivot', 
        qty: 80, 
        priority: 'Hot', 
        price: '$6,200',
        steps: [
          { stepNum: 10, name: 'Laser Cut', machine: 'DEA012', estHours: 1.0 },
          { stepNum: 20, name: 'CNC Precision Mill', machine: 'DEA023', estHours: 2.0 }
        ]
      }
    ];

    // Work Orders Backlog (Unscheduled)
    this.workOrders = [];

    // Scheduled Work Order Steps (Initially Scheduled)
    this.scheduledJobs = [];

    // Nesting groups (Work Orders grouped together for Laser Cutting)
    this.nests = {};

    // Work Centers / Machines metadata
    this.workCenters = {
      'DEA012': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'CNC Laser', altMachines: 'DEA016', transferMinutes: 10, leadTimeDays: 0 },
      'DEA016': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'CNC Laser 2', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA021': { capacity: 1, workHoursPerDay: 10, color: 'var(--accent-cyan)', name: 'CNC TL2 2', altMachines: 'DEA022', transferMinutes: 14, leadTimeDays: 0 },
      'DEA022': { capacity: 1, workHoursPerDay: 10, color: 'var(--accent-red)', name: 'CNC ST30', altMachines: 'DEA021', transferMinutes: 10, leadTimeDays: 0 },
      'DEA023': { capacity: 1, workHoursPerDay: 10, color: 'var(--accent-orange)', name: 'CNC VF7', altMachines: 'DEA024', transferMinutes: 10, leadTimeDays: 0 },
      'DEA024': { capacity: 1, workHoursPerDay: 20, color: 'var(--accent-magenta)', name: 'CNC VF4', altMachines: 'DEA023', transferMinutes: 20, leadTimeDays: 0 },
      'DEA025': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'CNC HDT1870', altMachines: '', transferMinutes: 20, leadTimeDays: 0 },
      'DEA026': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'CNC TM3', altMachines: '', transferMinutes: 8, leadTimeDays: 0 },
      'DEA027': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'CNC CK6', altMachines: '', transferMinutes: 6, leadTimeDays: 0 },
      'DEA013': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'CNC ตัดแก๊ส', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA042': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'เครื่องอัดไฮดรอลิก RAS306 30T', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA051': { capacity: 2, workHoursPerDay: 8, color: 'var(--accent-blue)', name: 'เจาะ', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA052': { capacity: 2, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'TAP', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA062': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-red)', name: 'ปรับแต่ง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEB013': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-orange)', name: 'เชื่อม CO2 WD', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEB021': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-magenta)', name: 'ทำสี', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEB011': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'เชื่อม ROBOT WD', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEC001': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'ASSY ประกอบแมคคานิก', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA011': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'เลื่อย', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA032': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-blue)', name: 'กัดเฟือง - HOB', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA031': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'พับ', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB036': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-red)', name: 'หุ้มยาง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA041': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-orange)', name: 'เครื่องอัดไฮดรอลิก ไฟฟ่า 100T', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA033': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-magenta)', name: 'ชุบแข็ง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB002': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'ชุบแข็ง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB002-2': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'รมดำ', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB038': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'ชุบชิงค์', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB029': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-blue)', name: 'ชุบชิงค์', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEB012': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'เชื่อม ARGON WD', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB031': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-red)', name: 'หุ้มยาง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA015': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-orange)', name: 'Plasma Cutting', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB020': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-magenta)', name: 'จ้างผลิตชิ้นงาน(ไม่รวมMAT)', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB020-2': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'กัดเฟือง (HOB)', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DED001': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'ASSY ประกอบไฟฟ้า', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA017': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'เลื่อย 2', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB027': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-blue)', name: 'WIRE CUT', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB027-2': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'กัดเฟือง (HOB)', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB027-3': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-red)', name: 'ชุบแข็ง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB001': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-orange)', name: 'ชุบชิงค์', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB007': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-magenta)', name: 'หุ้มยาง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB005': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'หุ้มยาง', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB026': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'งานกลึง-ภายนอก', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB043': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-purple)', name: 'Color Powder Coat', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB044': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-blue)', name: 'ตัด(ภายนอก)', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEB014': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-cyan)', name: 'เชื่อมไฟฟ้า WD', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB004': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-red)', name: 'เจียรไน', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB004-2': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-orange)', name: 'WIRE CUT', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DM0001': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-magenta)', name: 'Install machine', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'DEA061': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-green)', name: 'พ่นทราย', altMachines: '', transferMinutes: 10, leadTimeDays: 0 },
      'SUB039': { capacity: 1, workHoursPerDay: 8, color: 'var(--accent-teal)', name: 'ชุบ Hot Dip Galvanized', altMachines: '', transferMinutes: 10, leadTimeDays: 0 }
    };

    this.defaultWorkCenters = JSON.parse(JSON.stringify(this.workCenters));

    this.workCenterOrder = [
      'DEA012', 'DEA016', 'DEA021', 'DEA022', 'DEA023', 'DEA024', 'DEA025', 'DEA026', 'DEA027', 'DEA013',
      'DEA042', 'DEA051', 'DEA052', 'DEA062', 'DEB013', 'DEB021', 'DEB011', 'DEC001', 'DEA011', 'DEA032',
      'DEA031', 'SUB036', 'DEA041', 'DEA033', 'SUB002', 'SUB002-2', 'SUB038', 'SUB029', 'DEB012', 'SUB031',
      'DEA015', 'SUB020', 'SUB020-2', 'DED001', 'DEA017', 'SUB027', 'SUB027-2', 'SUB027-3', 'SUB001', 'SUB007',
      'SUB005', 'SUB026', 'SUB043', 'SUB044', 'DEB014', 'SUB004', 'SUB004-2', 'DM0001', 'DEA061', 'SUB039'
    ];

    // Restore Work Center Settings from dedicated local cache if present
    try {
      if (typeof localStorage !== 'undefined') {
        const savedWc = localStorage.getItem('pdplan_machine_settings');
        if (savedWc) {
          const parsed = JSON.parse(savedWc);
          if (parsed && parsed.workCenters && parsed.workCenterOrder) {
            this.workCenters = this.sanitizeWorkCenters(parsed.workCenters);
            this.workCenterOrder = parsed.workCenterOrder;
          }
        }
      }
    } catch (e) {}

    // The Work Center order the user arranged last (drag on the board / Setup) wins over older copies
    this.wcOrderUpdatedAt = 0;

    // Option "แสดง PD ที่ Closed": Closed Production Orders are hidden from the Board by default
    this.showClosedPds = false;
    try { this.showClosedPds = typeof localStorage !== 'undefined' && localStorage.getItem('chaken_show_closed_pd') === '1'; } catch (e) {}

    // Option "แสดงปุ่ม Force close": the Force close buttons of the Project / Priority filter lists are hidden by default
    this.showForceCloseButtons = false;
    try { this.showForceCloseButtons = typeof localStorage !== 'undefined' && localStorage.getItem('chaken_show_force_close') === '1'; } catch (e) {}
    try {
      if (typeof localStorage !== 'undefined') {
        const savedOrder = JSON.parse(localStorage.getItem('chaken_wc_order') || 'null');
        if (savedOrder && Array.isArray(savedOrder.order) && savedOrder.order.length > 0) {
          this.workCenterOrder = this.normalizeWorkCenterOrder(savedOrder.order);
          this.wcOrderUpdatedAt = Number(savedOrder.t) || 0;
        }
      }
    } catch (e) {}

    // Employees with their skills
    this.employees = [
      { name: 'John Doe', activeMachine: 'DEA023', skills: { 'DEA023': 'Expert', 'DEA012': 'Intermediate' }, status: 'Active' },
      { name: 'Sarah Connor', activeMachine: 'DEA025', skills: { 'DEA025': 'Expert', 'DEA026': 'Expert' }, status: 'Active' },
      { name: 'Marcus Wright', activeMachine: 'DEA012', skills: { 'DEA012': 'Expert' }, status: 'Active' },
      { name: 'Ellen Ripley', activeMachine: 'DEA026', skills: { 'DEA026': 'Expert', 'DEA027': 'Intermediate' }, status: 'Active' },
      { name: 'Kyle Reese', activeMachine: 'DEA024', skills: { 'DEA024': 'Intermediate' }, status: 'Active' }
    ];

    // Active Kiosk Machine filter (which machine is viewed at the Shop Floor Kiosk)
    this.kioskMachine = 'DEA012';

    // History stacks for Undo/Redo (limit 3 steps)
    this.undoStack = [];
    this.redoStack = [];
    this.timelineOffset = 0.0;
    this.assemblyLinks = [];
    this.showDependencyLines = false;
    this.planMaterials = {};
    this.dwgToPdMap = {};
    this.pdDoneOps = {}; // PD -> [{ stepNum, name, machine, estHours }] Completed operations from the Status Overview (counted by Fast Track)

    // Load backlog and plan on startup
    this.loadWorkOrdersFromFile();
    this.loadPlanFromFile();
  }

  toggleDependencyLines() {
    this.showDependencyLines = !this.showDependencyLines;
    this.notify();
  }

  getMachineRate(machine) {
    const rates = {
      'DEA012': 100,
      'DEA023': 120,
      'DEA025': 80,
      'DEA026': 50,
      'DEA024': 60,
      'DEA027': 70
    };
    return rates[machine] || 50;
  }

  calculatePlannedCost(item) {
    const qty = item.qty || 100;
    const materialCost = qty * 5;
    const stepsCost = (item.steps || []).reduce((sum, step) => sum + (step.estHours * this.getMachineRate(step.machine)), 0);
    return materialCost + stepsCost;
  }

  calculateRevenue(item) {
    if (item.revenue) return item.revenue;
    if (item.price) {
      return parseFloat(item.price.replace(/[^0-9.]/g, '')) || 2500;
    }
    return (item.qty || 100) * 25;
  }

  calculateJobActualCost(job) {
    const totalSteps = job.totalStepsCount || 2;
    const materialCost = (job.qty * 5) / totalSteps;
    const machineRate = this.getMachineRate(job.machine);
    const actualHours = (job.elapsedMinutes || 0) / 60;
    const scrapCost = (job.scrapQty || 0) * 15;
    return materialCost + (actualHours * machineRate) + scrapCost;
  }

  findEarliestAvailableSlot(machine, duration, minStart, scale) {
    const jobs = this.scheduledJobs.filter(j => j.machine === machine);
    const intervals = jobs.map(j => ({
      start: j.startHour,
      end: j.startHour + j.estHours
    })).sort((a, b) => a.start - b.start);

    let t = minStart;
    let i = 0;
    while (i < intervals.length) {
      // Adjust t to working hours
      const adjusted = Scheduler.adjustToWorkingHours(t, duration, false, scale);
      if (adjusted !== t) {
        t = adjusted;
        i = 0; // Restart check
        continue;
      }

      const inv = intervals[i];
      // Check if [t, t + duration] overlaps with inv
      if (!(t + duration <= inv.start || t >= inv.end)) {
        t = inv.end;
        i = 0; // Restart check
        continue;
      }
      i++;
    }
    return parseFloat(t.toFixed(1));
  }

  simulateQuoteImpact(quoteId) {
    const quote = this.quotes.find(q => q.id === quoteId);
    if (!quote) return null;

    const scale = this.activeScale;
    const config = this.getScaleConfig(scale);
    const startOffset = config.startOffset;

    let currentMinStart = startOffset;
    const simulatedQuoteJobs = [];

    quote.steps.forEach(step => {
      const startHour = this.findEarliestAvailableSlot(step.machine, step.estHours, currentMinStart, scale);
      const simulatedJob = {
        id: `${quote.id}-${step.stepNum}`,
        woId: quote.id,
        customer: quote.customer,
        partName: quote.partName,
        qty: quote.qty,
        estHours: step.estHours,
        priority: quote.priority,
        machine: step.machine,
        startHour: startHour,
        status: 'Scheduled',
        elapsedMinutes: 0,
        stepNum: step.stepNum,
        stepName: step.name,
        originalMachine: step.machine
      };
      simulatedQuoteJobs.push(simulatedJob);
      currentMinStart = startHour + step.estHours;
    });

    const combinedJobs = [
      ...this.scheduledJobs.map(j => ({ ...j })),
      ...simulatedQuoteJobs
    ];

    const workloadsBefore = {};
    const workloadsAfter = {};

    Object.keys(this.workCenters).forEach(machine => {
      const beforeHours = this.scheduledJobs.filter(j => j.machine === machine).reduce((sum, j) => sum + j.estHours, 0);
      const afterHours = combinedJobs.filter(j => j.machine === machine).reduce((sum, j) => sum + j.estHours, 0);

      let capacity = (scale === 'hr' ? 12.0 : config.totalHours);
      
      workloadsBefore[machine] = Math.round((beforeHours / capacity) * 100);
      workloadsAfter[machine] = Math.round((afterHours / capacity) * 100);
    });

    const bottlenecks = Object.keys(workloadsAfter).filter(m => workloadsAfter[m] > 100);

    let estFinishHour = 0;
    if (simulatedQuoteJobs.length > 0) {
      estFinishHour = Math.max(...simulatedQuoteJobs.map(j => j.startHour + j.estHours));
    }

    return {
      quote,
      workloadsBefore,
      workloadsAfter,
      bottlenecks,
      estFinishHour
    };
  }

  reportActualProgress(jobId, status, elapsedMinutes, actualQty, scrapQty) {
    this.saveStateToHistory();
    const job = this.scheduledJobs.find(j => j.id === jobId);
    if (!job) return false;

    job.status = status;
    job.elapsedMinutes = parseInt(elapsedMinutes) || 0;
    job.scrapQty = parseInt(scrapQty) || 0;
    
    job.actualCost = this.calculateJobActualCost(job);

    this.notify();
    this.dispatchHistoryEvent();
    return true;
  }

  // Subscribe to state changes
  subscribe(callback) {
    this.subscribers.push(callback);
  }

  getMachineDisplayName(machine) {
    const wc = this.workCenters[machine];
    if (wc && wc.name) {
      return `${machine} - ${wc.name}`;
    }
    return machine;
  }

  sanitizeWorkCenters(wcs) {
    if (!wcs || typeof wcs !== 'object') return wcs;
    for (const [key, wc] of Object.entries(wcs)) {
      if (!wc) continue;
      if (typeof wc.name === 'string' && (wc.name.includes('\uFFFD') || wc.name.includes(''))) {
        if (this.defaultWorkCenters && this.defaultWorkCenters[key]?.name) {
          wc.name = this.defaultWorkCenters[key].name;
        } else if (key === 'DEA017') {
          wc.name = 'เลื่อย 2';
        } else if (key === 'SUB007') {
          wc.name = 'หุ้มยาง';
        }
      }
    }
    return wcs;
  }

  updateWorkCenters(newWorkCenters, newOrder) {
    this.saveStateToHistory();
    this.workCenters = this.sanitizeWorkCenters(newWorkCenters);
    this.workCenterOrder = newOrder;
    this.persistWorkCenterOrder();

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pdplan_machine_settings', JSON.stringify({
          workCenters: this.workCenters,
          workCenterOrder: this.workCenterOrder
        }));
      }
    } catch (e) {}
    
    // Recalculate estHours for all scheduled jobs based on the updated machine capacities
    this.scheduledJobs.forEach(job => {
      const cap = this.workCenters[job.machine]?.capacity || 1;
      const setup = job.setupMinutes !== undefined ? job.setupMinutes : 0;
      const cycle = job.cycleMinutes !== undefined ? job.cycleMinutes : 1;
      job.estHours = parseFloat(((setup + job.qty * cycle) / 60.0 / cap).toFixed(2)) || 0.1;
    });

    // Recalculate estHours for all backlog steps based on the updated machine capacities
    this.workOrders.forEach(wo => {
      wo.steps.forEach(step => {
        const cap = this.workCenters[step.machine]?.capacity || 1;
        const setup = step.setupMinutes !== undefined ? step.setupMinutes : 0;
        const cycle = step.cycleMinutes !== undefined ? step.cycleMinutes : 1;
        step.estHours = parseFloat(((setup + wo.qty * cycle) / 60.0 / cap).toFixed(2)) || 0.1;
      });
    });

    this.savePlanToFile();
    if (this.storageSync) {
      this.storageSync.pushToCloud(this.buildPlanPayload(), true);
    }
    this.notify();
  }

  // Fast Track PD: production hours (excl. paint/adjust/assembly) above hybridMinDays x hybridDayHours (default 16 h)
  // and a welding step - same rule as the Fast Track popup. Cached until the next notify().
  isFastTrackPd(woId) {
    const key = `${(this.scheduledJobs || []).length}|${(this.workOrders || []).length}`;
    if (!this._ftCache || this._ftCache.key !== key) {
      const jobs = [];
      const seen = new Set();
      const add = (id, wo, machine, name, h) => { if (seen.has(id)) return; seen.add(id); jobs.push({ woId: wo, machine, stepName: name, estHours: Number(h) || 0 }); };
      (this.scheduledJobs || []).forEach(j => add(j.id, j.woId || j.id, j.machine || j.originalMachine, j.stepName || j.name, j.estHours));
      (this.workOrders || []).forEach(w => (w.steps || []).forEach(st => add(st.id || `${w.id}-${st.stepNum}`, w.id, st.machine, st.name || st.stepName, st.estHours)));
      const sk = (wo, m, n) => `${wo}|${String(m || '').toUpperCase()}|${String(n || '').trim().toLowerCase()}`;
      const present = new Set(jobs.map(j => sk(j.woId, j.machine, j.stepName)));
      [...new Set(jobs.map(j => j.woId))].forEach(wo => {
        ((this.pdDoneOps || {})[wo] || []).forEach(op => {
          const k = sk(wo, op.machine, op.name);
          if (present.has(k)) return;
          present.add(k);
          jobs.push({ woId: wo, machine: op.machine, stepName: op.name, estHours: Number(op.estHours) || 0 });
        });
      });
      const dayH = Number(this.hybridDayHours) > 0 ? Number(this.hybridDayHours) : 8;
      const minD = Number(this.hybridMinDays) > 0 ? Number(this.hybridMinDays) : 2;
      let roots = [];
      try { roots = computeHybridFlow(jobs, new Map(), minD * dayH).roots; } catch (e) { roots = []; }
      this._ftCache = { key, set: new Set(roots) };
    }
    return this._ftCache.set.has(woId);
  }

  // Notify all subscribers
  notify() {
    this._ftCache = null;
    this._oeeCache = null;
    this._setupRunCache = null;
    this._childBlockCache = null;
    this._closedPdCache = null;
    // One failing subscriber (e.g. a render error) must not stop the others, nor skip the debounced save below
    this.subscribers.forEach(callback => {
      try { callback(this); } catch (err) { console.error('[state.notify] subscriber failed:', err); }
    });
    
    // Debounced save to Temp folder (pd.md and Plan.json in OS Temp) when in EDIT mode
    if (this._isLoadingData) return;
    if (this._saveTimeout) clearTimeout(this._saveTimeout);
    this._saveTimeout = setTimeout(() => {
      this.saveWorkOrdersToFile(false);
      this.savePlanToFile(false);
    }, 500);
  }

  // AMW (TOC / Drum-Buffer-Rope) family: 'amw' (Drum = CNC VF4/VF7) and 'amw-weld' (Drum = Welding)
  isAmwModel() {
    return this.schedulingModel === 'amw' || this.schedulingModel === 'amw-weld';
  }

  // Switch scheduling model
  setSchedulingModel(model) {
    this.schedulingModel = model === 'hybrid' ? 'finite' : model; // Hybrid Production Flow was removed
    this.notify();
  }

  // Switch Gantt display mode
  setGanttMode(mode) {
    this.ganttMode = mode;
    this.notify();
  }

  // Set active time scale
  setActiveScale(scale, shouldRecompute = true, silent = false) {
    this.activeScale = scale;

    // A double-click-expanded merge group only stays expanded "temporarily" - once
    // the zoom level changes, groups re-form fresh at the new scale anyway.
    if (this.ganttController) this.ganttController.expandedMergeGroups.clear();

    // Auto-scroll timeline view to center on the current working hour for the new time scale
    const now = new Date();
    const nowWorkingHour = this.dateToWorkingHour(now);

    // Recalculate scheduledJobs to fit the new scale bounds if requested and not in manual whiteboard mode
    if (shouldRecompute) {
      if (this.schedulingModel === 'infinite') {
        this.scheduledJobs = Scheduler.applyBackwardsInfinite(this.scheduledJobs, scale);
      } else if (this.schedulingModel === 'finite' || this.isAmwModel()) {
        this.scheduledJobs = this.runForwardsFinite(this.scheduledJobs, scale, nowWorkingHour);
      }
    }

    const config = this.getScaleConfig(scale);
    const targetOffset = nowWorkingHour - config.totalHours / 3;
    const snap = config.snapHours;
    this.timelineOffset = Math.round(targetOffset / snap) * snap;

    if (!silent) {
      this.notify();
    }
  }

  // Forwards Finite pass over the given jobs
  runForwardsFinite(jobs, scale, nowWorkingHour) {
    // AMW (TOC / Drum-Buffer-Rope) = Welding is the drum; same inputs as Forwards Finite, plus the Drum / Rope rules
    const run = this.isAmwModel() ? Scheduler.applyAmwDbr.bind(Scheduler) : Scheduler.applyForwardsFinite.bind(Scheduler);
    const result = run(jobs, scale, nowWorkingHour, this.workCenters, this.allowMachineOffload, this.groupSameItem, {
      planMaterials: this.planMaterials,
      groupMat: this.groupMat === true,
      dwgToPdMap: this.dwgToPdMap,
      assemblyLinks: this.assemblyLinks,
      amwVariant: this.schedulingModel,
      amwMode: this.amwMode
    });
    this.amwReport = this.isAmwModel() ? Scheduler.lastAmwReport : null;
    return result;
  }

  // Re-runs the Forward Finite / Backward Infinite pass over the current board
  // without touching the time scale or timeline offset - for when something
  // that affects the schedule changed (Priority, Work Center lead/transfer
  // time or capacity, Lock/Unlock Project) but the scale itself didn't, so
  // setActiveScale() never re-fired on its own.
  recomputeSchedule() {
    if (this.ganttController) this.ganttController.expandedMergeGroups.clear();

    const now = new Date();
    const nowWorkingHour = this.dateToWorkingHour(now);

    if (this.schedulingModel === 'infinite') {
      this.scheduledJobs = Scheduler.applyBackwardsInfinite(this.scheduledJobs, this.activeScale);
    } else if (this.schedulingModel === 'finite' || this.isAmwModel()) {
      this.scheduledJobs = this.runForwardsFinite(this.scheduledJobs, this.activeScale, nowWorkingHour);
    }

    this.notify();
  }

  // Keep only existing Work Centers; any Work Center missing from the order goes to the end
  normalizeWorkCenterOrder(order) {
    const keys = Object.keys(this.workCenters || {});
    const out = (order || []).filter((k, i, a) => keys.includes(k) && a.indexOf(k) === i);
    keys.forEach(k => { if (!out.includes(k)) out.push(k); });
    return out;
  }

  // Remember the order (this browser) and stamp it so the newest arrangement wins when the plan is loaded again
  persistWorkCenterOrder(stamp = true) {
    if (stamp) this.wcOrderUpdatedAt = Date.now();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('chaken_wc_order', JSON.stringify({ order: this.workCenterOrder, t: this.wcOrderUpdatedAt }));
      }
    } catch (e) {}
  }

  // Order that came with a plan loaded from the cloud / file: used only when it is newer than the one remembered here
  applyRemoteWorkCenterOrder(order, at) {
    if (!Array.isArray(order) || order.length === 0) return;
    const t = Number(at) || 0;
    if (this.wcOrderUpdatedAt && t < this.wcOrderUpdatedAt) return; // the order remembered here is newer
    this.workCenterOrder = this.normalizeWorkCenterOrder(order);
    if (t) this.wcOrderUpdatedAt = t;
    this.persistWorkCenterOrder(false);
  }

  reorderWorkCenters(draggedName, targetName) {
    const fromIdx = this.workCenterOrder.indexOf(draggedName);
    const toIdx = this.workCenterOrder.indexOf(targetName);
    if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
      this.saveStateToHistory();
      this.workCenterOrder.splice(fromIdx, 1);
      this.workCenterOrder.splice(toIdx, 0, draggedName);
      this.persistWorkCenterOrder();
      this.notify();
    }
  }

  // Set timeline horizontal scroll offset
  setTimelineOffset(offset, silent = false) {
    this.timelineOffset = offset;
    if (!silent) {
      this.notify();
    }
  }

  // Reset timeline scroll offset to 0
  resetTimelineOffset() {
    this.timelineOffset = 0.0;
    this.notify();
  }

  // Update a Work Order's Delivery Target (dueHour) and propagate to all its steps and scheduled jobs
  updateWorkOrderDueHour(woId, dueHour) {
    this.saveStateToHistory();
    
    // 1. Update in backlog workOrders
    const wo = this.workOrders.find(w => w.id === woId);
    if (wo) {
      wo.dueHour = dueHour;
      wo.steps.forEach(step => {
        step.dueHour = dueHour;
      });
    }
    
    // 2. Update in scheduledJobs
    this.scheduledJobs.forEach(job => {
      if (job.woId === woId) {
        job.dueHour = dueHour;
      }
    });
    
    this.notify();
    this.dispatchHistoryEvent();
  }

  // Import a complete production plan
  importPlan(planData) {
    this.saveStateToHistory();
    
    if (planData.scheduledJobs) this.scheduledJobs = planData.scheduledJobs;
    if (planData.workOrders) this.workOrders = planData.workOrders;
    if (planData.nests) this.nests = planData.nests;
    // The Scheduling Model is not taken from a saved plan any more: every session starts with the default strategy (AMW DBR) unless the user changes it.
    if (planData.activeScale) this.activeScale = planData.activeScale;
    if (planData.timelineOffset !== undefined) this.timelineOffset = planData.timelineOffset;
    if (planData.priorityColors) this.priorityColors = planData.priorityColors;
    if (planData.projectColors) this.projectColors = planData.projectColors;
    if (planData.customerColors) this.customerColors = planData.customerColors;

    this.notify();
    this.dispatchHistoryEvent();
  }

  // Helper to parse step ID and return parent WO ID and step number
  parseStepId(stepId) {
    const parts = stepId.split('-');
    if (parts[0].startsWith('PD')) {
      return { woId: parts[0], stepNum: parseInt(parts[1]) };
    } else if (parts[0] === 'WO' || parts[0] === 'Q') {
      return { woId: `${parts[0]}-${parts[1]}`, stepNum: parseInt(parts[2]) };
    } else {
      return { woId: parts[0], stepNum: parseInt(parts[1]) || 10 };
    }
  }

  // Convert Quote to Production Order
  convertQuote(quoteId) {
    const idx = this.quotes.findIndex(q => q.id === quoteId);
    if (idx !== -1) {
      const quote = this.quotes[idx];
      this.quotes.splice(idx, 1);
      
      const newWOId = 'PD' + String(310 + Math.floor(Math.random() * 500)).padStart(7, '0');
      const newWO = {
        id: newWOId,
        customer: quote.customer,
        partName: quote.partName,
        qty: quote.qty,
        priority: quote.priority,
        status: 'Unscheduled',
        delayReason: '',
        dueHour: 72.0, // Default due hour
        revenue: this.calculateRevenue(quote),
        plannedCost: this.calculatePlannedCost(quote),
        totalStepsCount: quote.steps.length,
        steps: quote.steps.map(step => ({
          id: `${newWOId}-${step.stepNum}`,
          stepNum: step.stepNum,
          name: step.name,
          machine: step.machine,
          estHours: step.estHours,
          status: 'Unscheduled',
          startHour: null,
          plannedCost: (quote.qty * 5 / quote.steps.length) + (step.estHours * this.getMachineRate(step.machine))
        }))
      };
      this.workOrders.push(newWO);
      this.notify();
      return newWO;
    }
    return null;
  }

  // Check if a step's prior operations are incomplete (blocks start in Kiosk)
  isStepBlocked(stepId) {
    const { woId, stepNum } = this.parseStepId(stepId);

    // Find any scheduled prior step that is NOT Completed
    const priorScheduled = this.scheduledJobs.some(j => 
      j.woId === woId && j.stepNum < stepNum && j.status !== 'Completed'
    );

    // Find if there is any prior step still sitting in the backlog
    const parentWO = this.workOrders.find(wo => wo.id === woId);
    const priorUnscheduled = parentWO ? parentWO.steps.some(s => s.stepNum < stepNum) : false;

    return priorScheduled || priorUnscheduled;
  }

  // Check if a step can be scheduled on Gantt board based on routing sequence
  canScheduleStep(stepId) {
    // If it's already scheduled, it is allowed to be rescheduled (moved)
    if (this.scheduledJobs.some(j => j.id === stepId)) {
      return true;
    }
    
    const { woId, stepNum } = this.parseStepId(stepId);
    
    const parentWO = this.workOrders.find(wo => wo.id === woId);
    if (!parentWO) return true;
    
    // Check if there is any step in this WO's backlog that has a lower stepNum
    const hasPriorInBacklog = parentWO.steps.some(s => s.stepNum < stepNum);
    return !hasPriorInBacklog;
  }

  // Find the lowest step number in the backlog for this step's parent WO
  getLowestBacklogStepNum(stepId) {
    const { woId } = this.parseStepId(stepId);
    const parentWO = this.workOrders.find(wo => wo.id === woId);
    if (!parentWO) return null;
    
    let minStepNum = Infinity;
    parentWO.steps.forEach(s => {
      if (s.stepNum < minStepNum) {
        minStepNum = s.stepNum;
      }
    });
    return minStepNum === Infinity ? null : minStepNum;
  }

  // Get the maximum step number of a WO across backlog and scheduled
  getLastStepNum(woId) {
    let maxStep = 0;
    this.scheduledJobs.forEach(j => {
      if (j.woId === woId && j.stepNum > maxStep) {
        maxStep = j.stepNum;
      }
    });
    const wo = this.workOrders.find(w => w.id === woId);
    if (wo) {
      wo.steps.forEach(s => {
        if (s.stepNum > maxStep) {
          maxStep = s.stepNum;
        }
      });
    }
    return maxStep;
  }

  getBaseDate() {
    return new Date(2026, 5, 22, 8, 0, 0); // Fixed epoch: Mon June 22 2026 8:00
  }

  getStartOfDayBase() {
    const bd = this.getBaseDate();
    return new Date(bd.getFullYear(), bd.getMonth(), bd.getDate(), 0, 0, 0);
  }

  workingHourToDate(workingHour) {
    const baseDate = this.getBaseDate();
    const weeks = Math.floor(workingHour / 48);
    const remInWeek = workingHour - (weeks * 48); // Always non-negative (48h/week = 6 days * 8h)
    const days = Math.floor(remInWeek / 8);
    const hours = remInWeek - (days * 8);
    const calendarDays = weeks * 7 + days;
    
    // Shift: 8:00-12:00 (0-4h), Break: 12:00-13:00 (skip +1h), Afternoon: 13:00-17:00 (4-8h), OT: >17:00 (>8h)
    const clockHour = hours < 4.0 ? (8.0 + hours) : (9.0 + hours);
    const timeMs = baseDate.getTime() + calendarDays * 24 * 60 * 60 * 1000 + (clockHour - 8.0) * 60 * 60 * 1000;
    return new Date(timeMs);
  }

  dateToWorkingHour(date) {
    const baseDate = this.getBaseDate();
    const dayMs = 24 * 60 * 60 * 1000;
    const startOfDayBase = this.getStartOfDayBase();
    const startOfDayDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0);
    const diffDays = Math.floor((startOfDayDate - startOfDayBase) / dayMs);
    const weeks = Math.floor(diffDays / 7);
    const dayOfWeek = diffDays - (weeks * 7); // Always 0 to 6
    
    let workingDays = weeks * 6;
    if (dayOfWeek < 6) {
      workingDays += dayOfWeek;
    } else {
      workingDays += 5;
    }
    
    const hour = date.getHours() + date.getMinutes() / 60;
    let workHoursInDay = 0.0;
    if (dayOfWeek < 6) {
      if (hour < 8.0) {
        workHoursInDay = 0.0;
      } else if (hour < 12.0) {
        workHoursInDay = hour - 8.0;
      } else if (hour < 13.0) {
        workHoursInDay = 4.0; // Lunch break 12:00-13:00
      } else {
        workHoursInDay = hour - 9.0; // 13:00-17:00 and OT after 17:00
      }
    } else {
      workHoursInDay = 0.0;
    }
    return workingDays * 8.0 + workHoursInDay;
  }

  // Get the scaled due hour based on active scale
  getScaledDueHour(jobOrWo) {
    if (jobOrWo.dueHour === null || jobOrWo.dueHour === undefined || jobOrWo.dueHour === '') return null;
    return jobOrWo.dueHour;
  }

  updateWorkOrderDueHour(woId, newDueHour) {
    this.saveStateToHistory();
    // 1. Update in backlog workOrders
    const wo = this.workOrders.find(w => w.id === woId);
    if (wo) {
      if (wo.originalDueHour === undefined) {
        wo.originalDueHour = wo.dueHour;
      }
      wo.dueHour = newDueHour;
    }
    // 2. Update in scheduledJobs for all steps of this WO
    this.scheduledJobs.forEach(j => {
      if (j.woId === woId || j.id === woId) {
        if (j.originalDueHour === undefined) {
          j.originalDueHour = j.dueHour;
        }
        j.dueHour = newDueHour;
      }
    });
    this.notify();
  }

  getDayNameAndDate(hourFloat) {
    const dObj = this.workingHourToDate(hourFloat);
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayLabel = days[dObj.getDay()];
    const d = dObj.getDate();
    const m = dObj.getMonth() + 1;
    const y = dObj.getFullYear();
    const dd = d.toString().padStart(2, '0');
    const mm = m.toString().padStart(2, '0');
    return `${dayLabel}, ${dd}/${mm}/${y}`;
  }

  // Get scale configurations (totalHours, startOffset, snapHours)
  getScaleConfig(scale) {
    switch (scale) {
      case 'min1':
        return { totalHours: 15.0 / 60.0, startOffset: 0.0, snapHours: 1.0 / 60.0 };
      case 'min5':
        return { totalHours: 1.0, startOffset: 0.0, snapHours: 5.0 / 60.0 };
      case 'min15':
        return { totalHours: 2.0, startOffset: 0.0, snapHours: 15.0 / 60.0 };
      case 'min30':
        return { totalHours: 4.0, startOffset: 0.0, snapHours: 0.5 };
      case 'hr4':
        return { totalHours: 32.0, startOffset: 0.0, snapHours: 4.0 };
      case 'day':
        return { totalHours: 48.0, startOffset: 0.0, snapHours: 1.0 };
      case 'week':
        return { totalHours: 192.0, startOffset: 0.0, snapHours: 8.0 };
      case 'month':
        return { totalHours: 576.0, startOffset: 0.0, snapHours: 16.0 };
      case 'quarter':
        return { totalHours: 1728.0, startOffset: 0.0, snapHours: 48.0 };
      case 'year':
        return { totalHours: 6912.0, startOffset: 0.0, snapHours: 192.0 };
      case 'hr':
      default:
        return { totalHours: 8.0, startOffset: 0.0, snapHours: 0.5 };
    }
  }

  // Simulated Forwards Finite scheduling pass
  simulateForwardsFinite(jobs) {
    const scale = this.activeScale;
    const startOffset = (scale === 'hr' ? 8.0 : 0.0);
    const machineTime = {};
    const woTime = {};

    const sortedJobs = [...jobs].sort((a, b) => {
      const pA = getPriorityWeight(a.priority);
      const pB = getPriorityWeight(b.priority);
      if (pA !== pB) return pA - pB;
      if (a.woId && b.woId && a.woId === b.woId) {
        return a.stepNum - b.stepNum;
      }
      if (a.startHour !== b.startHour) {
        return a.startHour - b.startHour;
      }
      return a.id.localeCompare(b.id);
    });

    const result = sortedJobs.map(j => {
      const mTime = machineTime[j.machine] || startOffset;
      const wTime = j.woId ? (woTime[j.woId] || startOffset) : startOffset;

      const start = Math.max(j.startHour, mTime, wTime);
      const end = start + j.estHours;
      
      machineTime[j.machine] = end;
      if (j.woId) {
        woTime[j.woId] = end;
      }
      
      return {
        ...j,
        startHour: parseFloat(start.toFixed(1))
      };
    });

    return result;
  }

  // Find the earliest valid start hour for a job and apply the shifted schedule
  findEarliestStartHourAndSchedule(tempJob, startHourCandidate) {
    const scale = this.activeScale;
    const config = this.getScaleConfig(scale);
    const startOffset = config.startOffset;
    const totalHours = config.totalHours;
    const snapHours = config.snapHours;

    // Determine minStart (timeline start offset or after preceding scheduled steps of the same WO)
    let minStart = Math.max(startOffset, startHourCandidate);
    if (tempJob.woId) {
      const priorSteps = this.scheduledJobs.filter(j => j.woId === tempJob.woId && j.stepNum < tempJob.stepNum);
      if (priorSteps.length > 0) {
        const priorEnd = Math.max(...priorSteps.map(j => j.startHour + j.estHours));
        minStart = Math.max(minStart, priorEnd);
      }
    }
    
    // Keep exact startHourCandidate for contiguous snapping
    minStart = Math.max(startOffset, minStart);

    // Apply standard working hours & overtime shifting (blocking past 20:00, asking for Sunday)
    const adjustedStart = Scheduler.adjustToWorkingHours(minStart, tempJob.estHours, true, scale);
    const shifted = (adjustedStart !== minStart);
    minStart = adjustedStart;

    // Overtime cutoff scales with the machine's own workHoursPerDay instead of a flat
    // 20:00 for everyone - a station configured to run longer per day (e.g. 14h/20h)
    // should be allowed to be scheduled correspondingly later before being blocked.
    const machineWorkHours = (this.workCenters[tempJob.machine]?.workHoursPerDay > 0) ? parseFloat(this.workCenters[tempJob.machine].workHoursPerDay) : 8.0;
    const overtimeCutoff = 12.0 + machineWorkHours; // = 20.0 for the standard 8h/day case

    const dayIndex = Math.floor(minStart / 24);
    const maxHour = (scale === 'hr' ? (dayIndex * 24 + overtimeCutoff) : startOffset + totalHours);

    if (shifted) {
      const dateStr = this.getDayNameAndDate(minStart);
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId: tempJob.id, error: `Shifted: Scheduled on ${dateStr} at 08:00 (Next Working Day).` }
      });
      window.dispatchEvent(event);
    }

    if (this.schedulingModel === 'whiteboard') {
      if (scale === 'hr' && (minStart % 24) + tempJob.estHours > overtimeCutoff) {
        const event = new CustomEvent('scheduling-blocked', {
          detail: { stepId: tempJob.id, error: `Cannot schedule past ${overtimeCutoff.toFixed(0)}:00 (Overtime limit reached)!` }
        });
        window.dispatchEvent(event);
        return false;
      }

      const candidateJob = { ...tempJob, startHour: minStart };
      this.scheduledJobs = [...this.scheduledJobs.filter(j => j.id !== tempJob.id), candidateJob];
      this.notify();
      return true;
    }

    if (scale === 'hr' && (minStart % 24) + tempJob.estHours > overtimeCutoff) {
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId: tempJob.id, error: `Cannot schedule past ${overtimeCutoff.toFixed(0)}:00 (Overtime limit reached)!` }
      });
      window.dispatchEvent(event);
      return false;
    }

    let bestHour = null;
    let bestSchedule = null;

    // Scan candidate start hours from minStart upwards
    for (let t = minStart; t <= maxHour - tempJob.estHours; t += snapHours) {
      t = parseFloat(t.toFixed(1));
      
      const candidateJob = { ...tempJob, startHour: t };
      const simulatedJobs = [...this.scheduledJobs.filter(j => j.id !== tempJob.id), candidateJob];
      
      const scheduledSim = this.simulateForwardsFinite(simulatedJobs);
      
      // Validate if any job exceeds its due date or is pushed past its original late finish
      let isValid = true;
      for (const simJob of scheduledSim) {
        const scaledDue = this.getScaledDueHour(simJob);
        const finish = simJob.startHour + simJob.estHours;
        
        const origJob = this.scheduledJobs.find(j => j.id === simJob.id);
        const origFinish = origJob ? (origJob.startHour + origJob.estHours) : 0;
        
        const limit = Math.max(origFinish, scaledDue);
        if (finish > limit) {
          isValid = false;
          break;
        }

        const dayIdx = Math.floor(simJob.startHour / 24);
        const simJobWorkHours = (this.workCenters[simJob.machine]?.workHoursPerDay > 0) ? parseFloat(this.workCenters[simJob.machine].workHoursPerDay) : 8.0;
        const simJobOvertimeCutoff = 12.0 + simJobWorkHours;
        if (scale === 'hr' && finish > (dayIdx * 24 + simJobOvertimeCutoff)) {
          isValid = false;
          break;
        }
      }
      
      if (isValid) {
        bestHour = t;
        bestSchedule = scheduledSim;
        break; // Found the earliest valid slot!
      }
    }

    if (bestSchedule) {
      this.scheduledJobs = bestSchedule;
      this.notify();
      return true;
    }

    // Fallback: If no valid slot was found (because of due date constraints),
    // find the first slot that does not cause any overlap at all (a clean gap)
    for (let t = minStart; t <= maxHour - tempJob.estHours; t += snapHours) {
      t = parseFloat(t.toFixed(1));
      const hasOverlap = this.scheduledJobs.some(j => 
        j.id !== tempJob.id && 
        j.machine === tempJob.machine && 
        !(t + tempJob.estHours <= j.startHour || t >= j.startHour + j.estHours)
      );
      if (!hasOverlap) {
        const candidateJob = { ...tempJob, startHour: t };
        this.scheduledJobs = [...this.scheduledJobs.filter(j => j.id !== tempJob.id), candidateJob];
        this.notify();
        return true;
      }
    }

    // Ultimate fallback: Just place it at minStart and push overlapping jobs forward
    const candidateJob = { ...tempJob, startHour: minStart };
    const simulated = this.simulateForwardsFinite([...this.scheduledJobs.filter(j => j.id !== tempJob.id), candidateJob]);
    
    if (scale === 'hr') {
      const exceeds = simulated.some(j => {
        return j.startHour + j.estHours > 9.0;
      });
      if (exceeds) {
        const event = new CustomEvent('scheduling-blocked', {
          detail: { stepId: tempJob.id, error: `Cannot schedule: pushes tasks past 17:00 capacity limit!` }
        });
        window.dispatchEvent(event);
        return false;
      }
    }

    this.scheduledJobs = simulated;
    this.notify();
    return true;
  }

  // Helper to schedule a single routing step
  scheduleSingleStep(stepId, machine, startHour) {
    // Find the step in backlog
    let foundWO = null;
    let foundStepIdx = -1;

    for (let wo of this.workOrders) {
      const idx = wo.steps.findIndex(s => s.id === stepId);
      if (idx !== -1) {
        foundWO = wo;
        foundStepIdx = idx;
        break;
      }
    }

    if (foundWO && foundStepIdx !== -1) {
      const step = foundWO.steps[foundStepIdx];
      foundWO.steps.splice(foundStepIdx, 1);
      
      // If parent WO has no steps left in backlog, remove it
      if (foundWO.steps.length === 0) {
        const woIdx = this.workOrders.indexOf(foundWO);
        this.workOrders.splice(woIdx, 1);
      }

      const tempJob = {
        id: step.id,
        woId: foundWO.id,
        customer: foundWO.customer,
        partName: foundWO.partName,
        dwgNo: foundWO.dwgNo || '',
        qty: step.qty !== undefined ? step.qty : foundWO.qty,
        estHours: step.estHours,
        cycleMinutes: step.cycleMinutes || 0.0,
        setupMinutes: step.setupMinutes || 0.0,
        priority: foundWO.priority,
        project: foundWO.project || '',
        machine: machine,
        startHour: startHour,
        status: 'Scheduled',
        elapsedMinutes: 0,
        stepNum: step.stepNum,
        stepName: step.name,
        delayReason: '',
        dueHour: foundWO.dueHour || 9.0,
        originalDueHour: foundWO.originalDueHour !== undefined ? foundWO.originalDueHour : foundWO.dueHour,
        originalMachine: step.machine,
        totalStepsCount: foundWO.totalStepsCount || foundWO.steps.length + (this.scheduledJobs.filter(j => j.woId === foundWO.id).length || 0) || 2,
        revenue: foundWO.revenue || this.calculateRevenue({ ...foundWO, qty: step.qty !== undefined ? step.qty : foundWO.qty }),
        plannedCost: step.plannedCost || ((step.qty !== undefined ? step.qty : foundWO.qty) * 5 / 2) + (step.estHours * this.getMachineRate(machine)),
        actualCost: ((step.qty !== undefined ? step.qty : foundWO.qty) * 5 / 2),
        scrapQty: 0
      };
      
      return this.findEarliestStartHourAndSchedule(tempJob, startHour);
    }

    // If it was already scheduled, update its position on Gantt
    const scheduledIdx = this.scheduledJobs.findIndex(j => j.id === stepId);
    if (scheduledIdx !== -1) {
      const job = this.scheduledJobs[scheduledIdx];
      
      const tempJob = {
        ...job,
        machine: machine,
        startHour: startHour
      };
      
      return this.findEarliestStartHourAndSchedule(tempJob, startHour);
    }
    return false;
  }

  // Schedule a specific routing step or an entire Work Order
  scheduleJob(stepId, machine, startHour) {
    this.saveStateToHistory();
    const success = this.executeScheduleJob(stepId, machine, startHour);
    if (!success) {
      const snapshot = this.undoStack.pop();
      if (snapshot) {
        this.scheduledJobs = snapshot.scheduledJobs;
        this.workOrders = snapshot.workOrders;
        this.nests = snapshot.nests;
      }
      this.dispatchHistoryEvent();
    } else {
      this.notify();
      this.dispatchHistoryEvent();
    }
    return success;
  }

  executeScheduleJob(stepId, machine, startHour) {
    const isEntireOrder = (stepId.startsWith('PD') && !stepId.includes('-')) || 
                          (stepId.startsWith('WO') && stepId.split('-').length === 2);
    
    // Check if this is a new task being scheduled from the backlog
    const isNewTask = isEntireOrder || !this.scheduledJobs.some(j => j.id === stepId);
    
    const targetWoId = isEntireOrder ? stepId : this.parseStepId(stepId).woId;
    const childMatch = targetWoId.match(/^(.*)-(\d+)$/);
    if (!childMatch && isNewTask) {
      const parentWoId = targetWoId;
      const hasChildInBacklog = this.workOrders.some(wo => {
        const m = wo.id.match(/^(.*)-(\d+)$/);
        return m && m[1] === parentWoId && wo.steps.length > 0;
      });
      if (hasChildInBacklog) {
        const event = new CustomEvent('scheduling-blocked', {
          detail: { stepId, error: `ต้องวางงานตัวลูกทั้งหมดก่อนวางงานตัวแม่ (${parentWoId})! / Must schedule all Child parts first!` }
        });
        window.dispatchEvent(event);
        return false;
      }
    }

        if (isNewTask && this.isPdBlockedByChildren(targetWoId)) {
      const kids = this.getOpenChildPdsForPlanning(targetWoId).map(c => c.pdId);
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId, error: `${targetWoId} ยังมี PD ลูกที่ไม่ Closed (${kids.slice(0, 4).join(', ')}${kids.length > 4 ? ' ...' : ''}) ต้อง Closed ทั้งหมดก่อนจึงวางแผนลง Board ได้` }
      });
      window.dispatchEvent(event);
      return false;
    }

    // Enforce no scheduling in the past
    const nowWorkingHour = this.dateToWorkingHour(new Date());
    if (startHour < nowWorkingHour - 0.01) {
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId, error: `Cannot schedule in the past! Must be placed after the current time.` }
      });
      window.dispatchEvent(event);
      return false;
    }

    // 1. Dragging an entire Production Order
    if (isEntireOrder) {
      const woId = stepId;
      const parentWO = this.workOrders.find(wo => wo.id === woId);
      if (!parentWO) return false;

      // Copy steps so we don't iterate over a mutating array
      const stepsToSchedule = [...parentWO.steps];
      let currentStartHour = startHour;

      for (const step of stepsToSchedule) {
        const success = this.scheduleSingleStep(step.id, step.machine, currentStartHour);
        if (success) {
          currentStartHour += step.estHours;
        } else {
          return false; // If any step fails to schedule, revert the whole WO!
        }
      }
      return true;
    }

    // 2. Dragging a single step
    // Enforce drag restriction: must schedule first step first
    if (!this.canScheduleStep(stepId)) {
      const lowestStep = this.getLowestBacklogStepNum(stepId) || 10;
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId, error: `Must schedule Step ${lowestStep} first!` }
      });
      window.dispatchEvent(event);
      return false;
    }

    // Enforce matching work center restriction
    let requiredMachine = null;
    for (let wo of this.workOrders) {
      const s = wo.steps.find(step => step.id === stepId);
      if (s) { requiredMachine = s.machine; break; }
    }
    if (!requiredMachine) {
      const sched = this.scheduledJobs.find(j => j.id === stepId);
      if (sched) {
        requiredMachine = sched.originalMachine || sched.machine;
      }
    }

    if (requiredMachine && machine !== requiredMachine) {
      const event = new CustomEvent('scheduling-blocked', {
        detail: { stepId, error: `Must schedule this step on ${requiredMachine}!` }
      });
      window.dispatchEvent(event);
      return false;
    }

    return this.scheduleSingleStep(stepId, machine, startHour);
  }

  // Backlog PDs that can go onto the plan now: not in a locked project and no Op1 raw material flagged
  // "ไม่พร้อมผลิต" (same readiness rule the AI "Mat ready only" option uses). Returns Production Order ids.
  findReadyBacklogPdIds() {
    const ids = [];
    (this.workOrders || []).forEach(wo => {
      if (!wo.steps || wo.steps.length === 0) return;
      if (this.isProjectLocked(wo.project)) return;
      if (this.isPdClosedForPlanning(wo.id)) return;
      if (this.isPdBlockedByChildren(wo.id)) return;
      const op1 = Math.min(...wo.steps.map(st => Number(st.stepNum) || 10));
      const mats = this.getStepMaterialsList(wo.id, op1) || [];
      if (mats.some(m => m.status && m.status.tone === 'notready')) return;
      ids.push(wo.id);
    });
    return ids;
  }

  // Every Backlog PD that can go onto the plan now, regardless of Op1 Mat readiness
  // (still excludes locked projects, PDs closed for planning, and PDs blocked by open child PDs).
  findAllBacklogPdIds() {
    const ids = [];
    (this.workOrders || []).forEach(wo => {
      if (!wo.steps || wo.steps.length === 0) return;
      if (this.isProjectLocked(wo.project)) return;
      if (this.isPdClosedForPlanning(wo.id)) return;
      if (this.isPdBlockedByChildren(wo.id)) return;
      ids.push(wo.id);
    });
    return ids;
  }

  // Unschedule a specific step (returns it back to parent backlog WO)
  unscheduleJob(stepId) {
    this.saveStateToHistory();
    this.executeUnscheduleJob(stepId);
    this.notify();
    this.dispatchHistoryEvent();
  }

  executeUnscheduleJob(stepId) {
    const idx = this.scheduledJobs.findIndex(j => j.id === stepId);
    if (idx !== -1) {
      const step = this.scheduledJobs[idx];
      this.scheduledJobs.splice(idx, 1);
      
      if (step.nestId) {
        this.executeDissolveNest(step.nestId);
      }

      const backlogStep = {
        id: step.id,
        stepNum: step.stepNum,
        name: step.stepName,
        machine: step.machine,
        estHours: step.estHours,
        status: 'Unscheduled',
        startHour: null
      };

      let parentWO = this.workOrders.find(wo => wo.id === step.woId);
      if (parentWO) {
        parentWO.steps.push(backlogStep);
        parentWO.steps.sort((a, b) => a.stepNum - b.stepNum);
      } else {
        this.workOrders.push({
          id: step.woId,
          customer: step.customer,
          partName: step.partName,
          qty: step.qty,
          priority: step.priority,
          status: 'Unscheduled',
          delayReason: '',
          steps: [backlogStep]
        });
      }
      
      // Renumber steps to ensure they are sequential and unique!
      this.renumberWorkOrderSteps(step.woId);
    }
  }

  // Split a specific routing step (splits quantities)
  splitJob(stepId) {
    this.saveStateToHistory();
    const success = this.executeSplitJob(stepId);
    if (!success) {
      const snapshot = this.undoStack.pop();
      if (snapshot) {
        this.scheduledJobs = snapshot.scheduledJobs;
        this.workOrders = snapshot.workOrders;
        this.nests = snapshot.nests;
      }
      this.dispatchHistoryEvent();
    } else {
      this.notify();
      this.dispatchHistoryEvent();
    }
    return success;
  }

  executeSplitJob(stepId) {
    let stepToSplit = null;
    let fromScheduled = false;
    
    // Find step
    let backlogWO = null;
    let backlogStepIdx = -1;
    for (let wo of this.workOrders) {
      const idx = wo.steps.findIndex(s => s.id === stepId);
      if (idx !== -1) {
        backlogWO = wo;
        backlogStepIdx = idx;
        stepToSplit = wo.steps[idx];
        break;
      }
    }

    let scheduledIdx = -1;
    if (!stepToSplit) {
      scheduledIdx = this.scheduledJobs.findIndex(j => j.id === stepId);
      if (scheduledIdx !== -1) {
        stepToSplit = this.scheduledJobs[scheduledIdx];
        fromScheduled = true;
      }
    }

    if (stepToSplit && !stepToSplit.nestId) {
      // Split qty
      const qty = fromScheduled ? stepToSplit.qty : backlogWO.qty;
      if (qty <= 1) return false;

      const qty1 = Math.floor(qty / 2);
      const qty2 = qty - qty1;
      const hours1 = parseFloat((stepToSplit.estHours / 2).toFixed(1));
      const hours2 = parseFloat((stepToSplit.estHours - hours1).toFixed(1));

      const baseId = stepId.endsWith('A') || stepId.endsWith('B') ? stepId.slice(0, -1) : stepId;

      if (fromScheduled) {
        // Remove old scheduled step
        this.scheduledJobs.splice(scheduledIdx, 1);
        
        // Add A and B scheduled steps
        const sub1 = {
          ...stepToSplit,
          id: `${baseId}A`,
          qty: qty1,
          estHours: hours1,
          partName: `${stepToSplit.partName} (Split A)`,
          status: 'Scheduled'
        };
        const sub2 = {
          ...stepToSplit,
          id: `${baseId}B`,
          qty: qty2,
          estHours: hours2,
          partName: `${stepToSplit.partName} (Split B)`,
          startHour: stepToSplit.startHour + hours1,
          status: 'Scheduled'
        };
        this.scheduledJobs.push(sub1, sub2);
      } else {
        // Remove from backlog parent steps
        backlogWO.steps.splice(backlogStepIdx, 1);
        
        const sub1 = {
          id: `${baseId}A`,
          stepNum: stepToSplit.stepNum,
          name: `${stepToSplit.name} (Split A)`,
          machine: stepToSplit.machine,
          estHours: hours1,
          status: 'Unscheduled',
          startHour: null,
          qty: qty1
        };
        const sub2 = {
          id: `${baseId}B`,
          stepNum: stepToSplit.stepNum,
          name: `${stepToSplit.name} (Split B)`,
          machine: stepToSplit.machine,
          estHours: hours2,
          status: 'Unscheduled',
          startHour: null,
          qty: qty2
        };

        backlogWO.steps.push(sub1, sub2);
        
        // Auto-schedule both split parts onto the board consecutively!
        const minStart = this.dateToWorkingHour(new Date());
        const startHour1 = this.findEarliestAvailableSlot(stepToSplit.machine, hours1, minStart, this.activeScale);
        
        this.scheduleSingleStep(sub1.id, sub1.machine, startHour1);
        this.scheduleSingleStep(sub2.id, sub2.machine, startHour1 + hours1);
      }

      // Renumber steps to ensure they are sequential and unique!
      const { woId } = this.parseStepId(stepId);
      this.renumberWorkOrderSteps(woId);
      return true;
    }
    return false;
  }

  // Nest multiple sheet-metal steps
  nestJobs(stepIds) {
    this.saveStateToHistory();
    const success = this.executeNestJobs(stepIds);
    if (!success) {
      this.undoStack.pop();
      this.dispatchHistoryEvent();
    } else {
      this.notify();
      this.dispatchHistoryEvent();
    }
    return success;
  }

  executeNestJobs(stepIds) {
    if (stepIds.length < 2) return false;

    const selectedSteps = [];
    const fromBacklog = []; // tuples of [woIndex, stepIndex]
    const fromScheduled = [];

    stepIds.forEach(id => {
      // Look in backlog
      let found = false;
      for (let i = 0; i < this.workOrders.length; i++) {
        const wo = this.workOrders[i];
        const sIdx = wo.steps.findIndex(s => s.id === id);
        if (sIdx !== -1) {
          selectedSteps.push({ ...wo.steps[sIdx], woId: wo.id, customer: wo.customer, priority: wo.priority, qty: wo.qty, partName: wo.partName });
          fromBacklog.push({ woIdx: i, stepIdx: sIdx });
          found = true;
          break;
        }
      }

      if (!found) {
        const sIdx = this.scheduledJobs.findIndex(j => j.id === id);
        if (sIdx !== -1) {
          selectedSteps.push(this.scheduledJobs[sIdx]);
          fromScheduled.push(sIdx);
        }
      }
    });

    // Make sure all target Laser Cutting
    const valid = selectedSteps.every(step => step.machine === 'Laser Cutting');
    if (!valid) return false;

    // Create nest ID
    const nestId = 'NEST-' + (100 + Math.floor(Math.random() * 900));
    const estNestHours = parseFloat((Math.max(...selectedSteps.map(s => s.estHours)) + 0.5).toFixed(1));

    // Remove from sources
    const idsToRemove = selectedSteps.map(s => s.id);
    this.workOrders.forEach(wo => {
      wo.steps = wo.steps.filter(s => !idsToRemove.includes(s.id));
    });
    // Remove empty backlog WOs
    this.workOrders = this.workOrders.filter(wo => wo.steps.length > 0);

    // Scheduled: remove directly
    fromScheduled.sort((a, b) => b - a).forEach(idx => this.scheduledJobs.splice(idx, 1));

    // Create nest group
    this.nests[nestId] = {
      id: nestId,
      name: `Laser Nest ${nestId.split('-')[1]}`,
      jobIds: selectedSteps.map(s => s.id),
      jobs: selectedSteps,
      estHours: estNestHours,
      machine: 'Laser Cutting',
      startHour: 8.0,
      status: 'Scheduled',
      elapsedMinutes: 0
    };

    // Add Nest card on Gantt
    const nestJobCard = {
      id: nestId,
      customer: 'MERGED NEST',
      partName: `Multi-Step Nest (${selectedSteps.map(s => s.id).join(', ')})`,
      qty: selectedSteps.reduce((acc, s) => acc + s.qty, 0),
      estHours: estNestHours,
      priority: selectedSteps.some(s => s.priority === 'Hot') ? 'Hot' : 'Normal',
      machine: 'Laser Cutting',
      startHour: 9.0,
      status: 'Scheduled',
      elapsedMinutes: 0,
      isNest: true,
      nestId: nestId,
      delayReason: ''
    };

    this.scheduledJobs.push(nestJobCard);
    return true;
  }

  // Dissolve Nest
  dissolveNest(nestId) {
    this.saveStateToHistory();
    this.executeDissolveNest(nestId);
    this.notify();
    this.dispatchHistoryEvent();
  }

  executeDissolveNest(nestId) {
    const nest = this.nests[nestId];
    if (nest) {
      const cardIdx = this.scheduledJobs.findIndex(j => j.id === nestId);
      if (cardIdx !== -1) {
        this.scheduledJobs.splice(cardIdx, 1);
      }

      // Add steps back to Unscheduled Backlog
      nest.jobs.forEach(step => {
        const stepWoId = step.woId || step.id.split('-')[0];
        const stepId = step.id.includes('-') ? step.id : `${step.id}-10`;
        const backlogStep = {
          id: stepId,
          stepNum: step.stepNum || 10,
          name: step.stepName || step.name || 'Laser Cut',
          machine: step.machine || nest.machine || 'Lasercut',
          estHours: step.estHours,
          status: 'Unscheduled',
          startHour: null
        };

        let parentWO = this.workOrders.find(wo => wo.id === stepWoId);
        if (parentWO) {
          parentWO.steps.push(backlogStep);
          parentWO.steps.sort((a, b) => a.stepNum - b.stepNum);
        } else {
          this.workOrders.push({
            id: stepWoId,
            customer: step.customer,
            partName: step.partName,
            qty: step.qty,
            priority: step.priority,
            status: 'Unscheduled',
            delayReason: '',
            steps: [backlogStep]
          });
        }
      });

      delete this.nests[nestId];
    }
  }

  // Save/Restore State History and Clear Board Actions
  saveStateToHistory() {
    const snapshot = {
      scheduledJobs: JSON.parse(JSON.stringify(this.scheduledJobs)),
      workOrders: JSON.parse(JSON.stringify(this.workOrders)),
      nests: JSON.parse(JSON.stringify(this.nests)),
      assemblyLinks: JSON.parse(JSON.stringify(this.assemblyLinks || []))
    };
    
    this.undoStack.push(snapshot);
    if (this.undoStack.length > 3) {
      this.undoStack.shift();
    }
    
    // Clear redo stack on new action
    this.redoStack = [];
    this.dispatchHistoryEvent();
  }

  dispatchHistoryEvent() {
    const event = new CustomEvent('history-changed', {
      detail: {
        canUndo: this.undoStack.length > 0,
        canRedo: this.redoStack.length > 0
      }
    });
    window.dispatchEvent(event);
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    
    const currentSnapshot = {
      scheduledJobs: JSON.parse(JSON.stringify(this.scheduledJobs)),
      workOrders: JSON.parse(JSON.stringify(this.workOrders)),
      nests: JSON.parse(JSON.stringify(this.nests)),
      assemblyLinks: JSON.parse(JSON.stringify(this.assemblyLinks || []))
    };
    this.redoStack.push(currentSnapshot);
    if (this.redoStack.length > 3) {
      this.redoStack.shift();
    }
    
    const previousState = this.undoStack.pop();
    this.scheduledJobs = previousState.scheduledJobs;
    this.workOrders = previousState.workOrders;
    this.nests = previousState.nests;
    this.assemblyLinks = previousState.assemblyLinks || [];
    
    this.notify();
    this.dispatchHistoryEvent();
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    
    const currentSnapshot = {
      scheduledJobs: JSON.parse(JSON.stringify(this.scheduledJobs)),
      workOrders: JSON.parse(JSON.stringify(this.workOrders)),
      nests: JSON.parse(JSON.stringify(this.nests)),
      assemblyLinks: JSON.parse(JSON.stringify(this.assemblyLinks || []))
    };
    this.undoStack.push(currentSnapshot);
    if (this.undoStack.length > 3) {
      this.undoStack.shift();
    }
    
    const nextState = this.redoStack.pop();
    this.scheduledJobs = nextState.scheduledJobs;
    this.workOrders = nextState.workOrders;
    this.nests = nextState.nests;
    this.assemblyLinks = nextState.assemblyLinks || [];
    
    this.notify();
    this.dispatchHistoryEvent();
    return true;
  }

  clearBoard(option = 'backlog') {
    this.saveStateToHistory();
    if (option === 'backlog') {
      // Copy the scheduledJobs array to avoid mutating while iterating
      const jobs = [...this.scheduledJobs];
      jobs.forEach(job => {
        this.executeUnscheduleJob(job.id);
      });
      this.assemblyLinks = [];
    } else if (option === 'delete') {
      // Remove all scheduled jobs
      const parentWoIds = new Set(this.scheduledJobs.map(j => j.woId));
      this.scheduledJobs = [];
      this.nests = {};
      // Delete all Work Orders completely from the system/backlog
      this.workOrders = [];
      this.assemblyLinks = [];
    }
    this.notify();
    this.dispatchHistoryEvent();
  }

  updateProductionOrder(woId, data) {
    this.saveStateToHistory();

    const customer = data.customer !== undefined ? data.customer : 'General';
    const project = data.project !== undefined ? data.project : 'General';
    const dwgNo = data.dwgNo !== undefined ? data.dwgNo : '';
    const partName = data.partName !== undefined ? data.partName : '';
    const qty = parseInt(data.qty) || 1;
    const priority = data.priority !== undefined ? data.priority : 'Normal';
    const memo = data.memo !== undefined ? data.memo : '';
    if (memo) {
      this.pdMemos[woId] = memo;
    } else if (data.memo === '') {
      delete this.pdMemos[woId];
    }
    const dueHour = data.dueHour !== undefined ? data.dueHour : null;
    const steps = Array.isArray(data.steps) ? data.steps : [];

    // 1. Check existing backlog Work Order
    let backlogWO = this.workOrders.find(wo => wo.id === woId);

    // 2. Track kept scheduled jobs and new backlog steps
    const keptScheduledJobIds = new Set();
    const newBacklogSteps = [];

    steps.forEach((step, idx) => {
      const sNum = parseInt(step.stepNum) || (idx + 1) * 10;
      const stepId = step.id || `${woId}-${sNum}`;
      const machine = step.machine || 'DEA012';
      const name = step.name || this.workCenters[machine]?.name || machine;
      const setupMinutes = parseFloat(step.setupMinutes) >= 0 ? parseFloat(step.setupMinutes) : 0;
      const cycleMinutes = parseFloat(step.cycleMinutes) > 0 ? parseFloat(step.cycleMinutes) : 1;
      const cap = this.workCenters[machine]?.capacity || 1;
      const estHours = parseFloat(step.estHours) > 0 ? parseFloat(step.estHours) : parseFloat(((setupMinutes + qty * cycleMinutes) / 60 / cap).toFixed(2)) || 0.1;

      // Check if this step is currently scheduled
      const existingJob = this.scheduledJobs.find(j => j.id === stepId || (j.woId === woId && j.stepNum === sNum));
      if (existingJob) {
        existingJob.woId = woId;
        existingJob.customer = customer;
        existingJob.project = project;
        existingJob.dwgNo = dwgNo;
        existingJob.partName = partName;
        existingJob.qty = qty;
        existingJob.priority = priority;
        existingJob.memo = memo;
        existingJob.dueHour = dueHour;
        existingJob.stepNum = sNum;
        existingJob.stepName = name;
        existingJob.name = name;
        // Chosen by hand in the PD window (now or by an earlier Board move): the Status Overview must not take it back
        if (existingJob.machine !== machine || (existingJob.originalMachine && existingJob.originalMachine !== existingJob.machine)) existingJob.manualMachine = true;
        existingJob.machine = machine;
        existingJob.originalMachine = machine;
        existingJob.setupMinutes = setupMinutes;
        existingJob.cycleMinutes = cycleMinutes;
        existingJob.estHours = estHours;
        if (step.status) existingJob.status = step.status;
        if (step.opStatus) existingJob.opStatus = step.opStatus;
        keptScheduledJobIds.add(existingJob.id);
      } else {
        const prevBacklogStep = backlogWO?.steps?.find(bs => bs.id === stepId || bs.stepNum === sNum);
        const resolvedOpStatus = step.opStatus || prevBacklogStep?.opStatus || this.getStepOverviewStatus(woId, sNum, machine, dwgNo);
        // Step is in backlog
        const prevStep = backlogWO && (backlogWO.steps || []).find(x => x.id === stepId || Number(x.stepNum) === sNum);
        newBacklogSteps.push({
          ...(prevStep && (prevStep.manualMachine || prevStep.machine !== machine) ? { manualMachine: true } : {}),
          id: stepId,
          stepNum: sNum,
          name: name,
          machine: machine,
          setupMinutes: setupMinutes,
          cycleMinutes: cycleMinutes,
          estHours: estHours,
          status: 'Unscheduled',
          opStatus: (resolvedOpStatus && resolvedOpStatus !== 'Unscheduled' && resolvedOpStatus !== 'Scheduled') ? resolvedOpStatus : undefined,
          startHour: null,
          dueHour: dueHour
        });
      }
    });

    // Remember any scheduled step of this PD that the user manually removed from
    // the modal's Routing Steps table, so a future Excel import or app reload
    // never brings that exact step back onto the board. Keyed by (machine, name)
    // rather than step id, since renumberWorkOrderSteps() rewrites step ids/numbers
    // to close gaps on every load.
    this.scheduledJobs.forEach(j => {
      if ((j.woId === woId || j.id === woId) && !keptScheduledJobIds.has(j.id)) {
        const key = this.getStepIdentityKey(woId, j.machine, j.stepName || j.name);
        this.removedStepHistory[key] = true;
      }
    });

    // Remove any scheduled jobs of this PD that were deleted in the modal
    this.scheduledJobs = this.scheduledJobs.filter(j => {
      if (j.woId === woId || j.id === woId) {
        return keptScheduledJobIds.has(j.id);
      }
      return true;
    });

    // Update backlog workOrders
    if (newBacklogSteps.length > 0) {
      if (backlogWO) {
        backlogWO.customer = customer;
        backlogWO.project = project;
        backlogWO.dwgNo = dwgNo;
        backlogWO.partName = partName;
        backlogWO.qty = qty;
        backlogWO.priority = priority;
        backlogWO.memo = memo;
        backlogWO.dueHour = dueHour;
        backlogWO.steps = newBacklogSteps;
      } else {
        this.workOrders.push({
          id: woId,
          customer,
          project,
          dwgNo,
          partName,
          qty,
          priority,
          memo,
          status: 'Unscheduled',
          delayReason: '',
          dueHour,
          steps: newBacklogSteps
        });
      }
    } else {
      if (backlogWO) {
        this.workOrders = this.workOrders.filter(wo => wo.id !== woId);
      }
    }

    this.saveWorkOrdersToFile();
    this.savePlanToFile();
    this.notify();
    this.dispatchHistoryEvent();
  }

  deleteProductionOrder(woId) {
    if (!woId) return [];
    this.saveStateToHistory();
    const childPdIds = typeof this.getDescendantPdIds === 'function' ? this.getDescendantPdIds(woId) : [];
    const allIdsToDelete = new Set([woId, ...childPdIds]);

    this.scheduledJobs = this.scheduledJobs.filter(j => !allIdsToDelete.has(j.woId) && !allIdsToDelete.has(j.id));
    this.workOrders = this.workOrders.filter(wo => !allIdsToDelete.has(wo.id));
    if (this.pdMemos) {
      allIdsToDelete.forEach(id => {
        delete this.pdMemos[id];
      });
    }
    if (this.assemblyLinks) {
      this.assemblyLinks = this.assemblyLinks.filter(link => {
        const fromWo = this.parseStepId(link.from).woId;
        const toWo = this.parseStepId(link.to).woId;
        return !allIdsToDelete.has(fromWo) && !allIdsToDelete.has(toWo);
      });
    }
    this.saveWorkOrdersToFile();
    this.savePlanToFile();
    this.notify();
    this.dispatchHistoryEvent();
    return childPdIds;
  }

  setKioskMachine(machine) {
    this.kioskMachine = machine;
    this.notify();
  }

  updateJobStatus(jobId, newStatus, delayReason = '') {
    const idx = this.scheduledJobs.findIndex(j => j.id === jobId);
    if (idx !== -1) {
      const job = this.scheduledJobs[idx];
      // Up to MAX_SETUP_RUN_CYCLES Setup/Run passes per job (e.g. a part re-fixtured partway
      // through a run), each { setupStart, runStart, runEnd } in wall-clock ms, real timestamps from
      // the Shop Floor Kiosk / mobile Work Center Terminal buttons. "Start Setup" closes the previous
      // cycle's run (if still open) and opens a new one; "Start Run" starts the current cycle's run,
      // or (no-op, so resuming Running after a Pause doesn't move it) just confirms it's already
      // running; "Complete Job" closes the current cycle's run - a job may finish after using fewer
      // than MAX_SETUP_RUN_CYCLES cycles. getJobSetupRunTotals() sums these for the whole job; feeds
      // getMachineSetupRunPerformance()'s %Eff Setup / %Eff Run.
      if (!job.setupCycles) job.setupCycles = [];
      const cycles = job.setupCycles;
      const last = cycles[cycles.length - 1];
      if (newStatus === 'Setup') {
        if (last && last.runStart && !last.runEnd) last.runEnd = Date.now();
        if (!last || last.runEnd) cycles.push({ setupStart: Date.now(), runStart: null, runEnd: null });
      } else if (newStatus === 'Running') {
        if (!last || last.runEnd) {
          cycles.push({ setupStart: Date.now(), runStart: Date.now(), runEnd: null });
        } else if (!last.runStart) {
          last.runStart = Date.now();
        }
      } else if (newStatus === 'Completed') {
        if (last && last.runStart && !last.runEnd) last.runEnd = Date.now();
      }

      // Pause/Delay history: each entry { reason, start, end } in wall-clock ms. Opened when the job
      // is paused (reason comes from the Pause sheet), closed when it resumes (Setup/Running pressed
      // again) or is otherwise moved off 'Paused'. getJobPauseBreakdown() sums these per reason.
      if (!job.pauseHistory) job.pauseHistory = [];
      if (newStatus === 'Paused') {
        job.pauseHistory.push({ reason: delayReason || '(ไม่ระบุสาเหตุ)', start: Date.now(), end: null });
      } else if (job.status === 'Paused') {
        const lastPause = job.pauseHistory[job.pauseHistory.length - 1];
        if (lastPause && !lastPause.end) lastPause.end = Date.now();
      }

      job.status = newStatus;
      job.delayReason = delayReason;
      this.followManualOpStatus(job, newStatus);

      if (job.isNest && this.nests[job.id]) {
        this.nests[job.id].status = newStatus;
      }

      this.bringRunningJobsToFront();
      this.notify();
    }
  }

  // Manual drag-reorder (Work Center Terminal, mobile): resequence the given machine's not-yet-completed
  // jobs into orderedJobIds, repacking their startHour back-to-back from the earliest one's original start
  // so the new order becomes the execution sequence. No-op (returns false) if the order didn't change.
  reorderMachineQueue(machine, orderedJobIds) {
    const jobsById = new Map(
      (this.scheduledJobs || []).filter(j => j.machine === machine && j.status !== 'Completed').map(j => [j.id, j])
    );
    const ordered = (orderedJobIds || []).map(id => jobsById.get(id)).filter(Boolean);
    if (ordered.length < 2) return false;
    const unchanged = ordered.every((j, i, arr) => i === 0 || arr[i - 1].startHour <= j.startHour);
    if (unchanged) return false;

    this.saveStateToHistory();
    let cursor = Math.min(...ordered.map(j => j.startHour));
    ordered.forEach(j => {
      j.startHour = cursor;
      cursor += j.estHours || 0;
    });
    this.notify();
    this.dispatchHistoryEvent();
    return true;
  }

  // Calculate machine utility load (mock OEE based on scheduled hours and machine work hours/day)
  getMachineOEE(machine) {
    if (!this._oeeCache) {
      this._oeeCache = new Map();
    }
    if (this._oeeCache.has(machine)) {
      return this._oeeCache.get(machine);
    }

    // Only count jobs currently visible on the board (respecting the Priority/Project
    // filters) - a job hidden by those filters shouldn't count toward this machine's load.
    // Completed jobs stay on the board but are finished work, so they add no load either.
    const jobs = this.scheduledJobs.filter(j => j.machine === machine && j.status !== 'Completed' && isJobPriorityVisible(j, this) && isJobProjectVisible(j, this) && isJobPdRangeVisible(j, this));
    const wc = this.workCenters[machine] || {};
    const capacityCount = (wc.capacity !== undefined && wc.capacity > 0) ? parseInt(wc.capacity) : 1;
    let totalHours = jobs.reduce((sum, j) => sum + j.estHours * capacityCount, 0);
    
    const workHoursPerDay = (wc.workHoursPerDay !== undefined && wc.workHoursPerDay > 0) ? parseFloat(wc.workHoursPerDay) : 8.0;
    const dailyCap = workHoursPerDay * capacityCount;

    // Fixed reference horizon (21 working days ~= 1 month) so this % reads the same
    // no matter which timeline zoom (1H/1D/.../1Y) is currently selected - it used to
    // be recalculated per activeScale (up to an 864x swing between 1H and 1Y) even
    // though totalHours (the actual booked load) doesn't change with the view.
    const baseCapacity = dailyCap * 21.0;

    const utilization = Math.round((totalHours / baseCapacity) * 100);
    
    if (utilization === 0) {
      const res = { oee: 0, util: 0, active: 'Idle' };
      this._oeeCache.set(machine, res);
      return res;
    }
    
    const activeJob = jobs.find(j => j.status === 'Running');
    const isPaused = jobs.some(j => j.status === 'Paused');
    
    let status = 'Idle';
    if (activeJob) status = 'Running';
    else if (isPaused) status = 'Blocked';
    else if (jobs.length > 0) status = 'Scheduled';

    if (this.activeScale === 'hr') {
      if (totalHours > dailyCap * 1.5) {
        status = 'Overcap';
      } else if (totalHours > dailyCap) {
        status = 'Overtime';
      }
    }

    const oee = Math.round(utilization * 0.95);
    const result = {
      oee: Math.min(99, oee),
      util: utilization, // Allow exceeding 100% to represent overtime load visually
      active: status
    };
    this._oeeCache.set(machine, result);
    return result;
  }

  // %Setup / %Run for a machine: how its actual Setup / Run time (from the real Start Setup / Start
  // Run / Complete Job timestamps above) compares to what the plan allowed, averaged over every
  // Completed job on this machine that has both a plan (setupMinutes / cycleMinutes*qty) and actual
  // timestamps. 100% = on plan, below 100% = took longer than planned. null = no data yet.
  // Weighted by minutes (not a plain average of percentages) so one long job isn't drowned out by
  // several short ones. Shown in the Work Center Load & OEE sidebar in place of the old single OEE%.
  // Sums actual Setup / Run minutes for a job across however many Setup/Run cycles it used
  // (see updateJobStatus), falling back to the single legacy actualSetupStartAt/actualRunStartAt/
  // actualCompletedAt fields for jobs captured before cycles were tracked (pre-V5.256).
  getJobSetupRunTotals(job) {
    let cycles = job.setupCycles;
    if ((!cycles || cycles.length === 0) && job.actualSetupStartAt && job.actualRunStartAt) {
      cycles = [{ setupStart: job.actualSetupStartAt, runStart: job.actualRunStartAt, runEnd: job.actualCompletedAt || null }];
    }
    if (!cycles || cycles.length === 0) return { actualSetupMin: null, actualRunMin: null, cycleCount: 0, lastActivityAt: null };
    let actualSetupMin = 0, actualRunMin = 0, cycleCount = 0, lastActivityAt = null;
    // Time spent paused is not Setup or Run time. Cycles typed in by hand (manual) already are net figures.
    const workedMin = (c, from, to) => {
      const paused = c.manual ? 0 : (job.pauseHistory || []).reduce((sum, p) =>
        sum + (p.start ? Math.max(0, Math.min(to, p.end || to) - Math.max(from, p.start)) : 0), 0);
      return Math.max(0, to - from - paused) / 60000;
    };
    cycles.forEach(c => {
      if (c.setupStart && c.runStart) { actualSetupMin += workedMin(c, c.setupStart, c.runStart); cycleCount++; }
      if (c.runStart && c.runEnd) { actualRunMin += workedMin(c, c.runStart, c.runEnd); lastActivityAt = c.runEnd; }
    });
    return { actualSetupMin, actualRunMin, cycleCount, lastActivityAt };
  }

  // Sums a job's Pause/Delay history (set by updateJobStatus) into a total and a per-reason
  // breakdown, for the "Pause/Delay (m)" column and its detail popup in the Setup/Run report.
  getJobPauseBreakdown(job) {
    const entries = job.pauseHistory || [];
    let totalMin = 0;
    const byReason = new Map();
    entries.forEach(p => {
      if (p.start && p.end) {
        const min = (p.end - p.start) / 60000;
        totalMin += min;
        const key = p.reason || '(ไม่ระบุสาเหตุ)';
        byReason.set(key, (byReason.get(key) || 0) + min);
      }
    });
    return { totalMin, byReason: [...byReason.entries()].map(([reason, min]) => ({ reason, min })) };
  }

  // UI state for the Kiosk / Mobile Terminal's Setup/Run cycle buttons: of the MAX_SETUP_RUN_CYCLES
  // rows, only the current one is ever actionable, so the operator presses Setup->Run strictly in
  // order per cycle and can't skip ahead - but may Complete after any cycle's Run has started.
  getJobCycleState(job, blocked = false) {
    const cycles = job.setupCycles || [];
    const K = cycles.length;
    const status = job.status;
    const rows = [];
    for (let n = 1; n <= MAX_SETUP_RUN_CYCLES; n++) {
      const cyc = cycles[n - 1];
      const done = Boolean(cyc && cyc.runEnd);
      const current = n === K && !done;
      // The next (not-yet-started) slot opens up as soon as the job is fresh (Scheduled) or the
      // current cycle is Running - pressing its Setup or Run then closes the current cycle's run
      // (see updateJobStatus) and starts this one, so "Start Setup 2" is how cycle 1 is closed out.
      const isNextSlot = n === K + 1 && (status === 'Scheduled' || status === 'Running');
      const setupEnabled = !blocked && isNextSlot;
      const runEnabled = !blocked && (isNextSlot || (current && (status === 'Setup' || status === 'Paused')));
      rows.push({ n, done, current, setupEnabled, runEnabled });
    }
    return {
      rows,
      cycleCount: K,
      pauseEnabled: !blocked && (status === 'Setup' || status === 'Running'),
      completeEnabled: !blocked && status === 'Running'
    };
  }

  // Calculate machine's actual-vs-planned Setup/Run performance (sum of every Completed job's
  // actual minutes across all its cycles, vs. that job's single planned Setup/Run time from the PD).
  getMachineSetupRunPerformance(machine) {
    if (!this._setupRunCache) {
      this._setupRunCache = new Map();
    }
    if (this._setupRunCache.has(machine)) {
      return this._setupRunCache.get(machine);
    }

    const jobs = this.scheduledJobs.filter(j => j.machine === machine && j.status === 'Completed');

    let plannedSetupSum = 0, actualSetupSum = 0, plannedRunSum = 0, actualRunSum = 0;
    jobs.forEach(j => {
      const { actualSetupMin, actualRunMin } = this.getJobSetupRunTotals(j);
      const plannedSetupMin = j.setupMinutes || 0;
      const plannedRunMin = (j.cycleMinutes || 0) * (j.qty || 1);

      if (actualSetupMin > 0 && plannedSetupMin > 0) {
        plannedSetupSum += plannedSetupMin;
        actualSetupSum += actualSetupMin;
      }
      if (actualRunMin > 0 && plannedRunMin > 0) {
        plannedRunSum += plannedRunMin;
        actualRunSum += actualRunMin;
      }
    });

    const result = {
      setupPct: actualSetupSum > 0 ? Math.round((plannedSetupSum / actualSetupSum) * 100) : null,
      runPct: actualRunSum > 0 ? Math.round((plannedRunSum / actualRunSum) * 100) : null
    };
    this._setupRunCache.set(machine, result);
    return result;
  }

  renumberWorkOrderSteps(woId) {
    const parentWO = this.workOrders.find(wo => wo.id === woId);
    const backlogSteps = parentWO ? parentWO.steps : [];
    const scheduledJobsOfWO = this.scheduledJobs.filter(j => j.woId === woId);

    const allSteps = [];
    backlogSteps.forEach(s => allSteps.push({ type: 'backlog', ref: s, stepNum: s.stepNum, id: s.id }));
    scheduledJobsOfWO.forEach(j => allSteps.push({ type: 'scheduled', ref: j, stepNum: j.stepNum, id: j.id }));

    // Sort by stepNum, then by ID to keep Split A before Split B, etc.
    allSteps.sort((a, b) => {
      if (a.stepNum !== b.stepNum) {
        return a.stepNum - b.stepNum;
      }
      return a.id.localeCompare(b.id);
    });

    const seenNames = new Set();
    const keptSteps = [];
    const stepsToRemove = [];

    allSteps.forEach(item => {
      let currentName = item.type === 'scheduled' ? item.ref.stepName : item.ref.name;
      let baseName = (currentName || 'Operation').trim();

      // Strip existing sequence number suffix (e.g. "Laser Cut 2" -> "Laser Cut")
      // Do NOT strip the "(Split A)" or "(Split B)" suffix because split parts are valid separate tasks
      baseName = baseName.replace(/\s+\d+$/, '');

      if (!seenNames.has(baseName)) {
        seenNames.add(baseName);
        keptSteps.push(item);
      } else {
        stepsToRemove.push(item);
      }
    });

    // Remove the duplicates from state
    stepsToRemove.forEach(item => {
      if (item.type === 'backlog') {
        if (parentWO) {
          const idx = parentWO.steps.findIndex(s => s.id === item.id);
          if (idx !== -1) {
            parentWO.steps.splice(idx, 1);
          }
        }
      } else if (item.type === 'scheduled') {
        const idx = this.scheduledJobs.findIndex(j => j.id === item.id);
        if (idx !== -1) {
          this.scheduledJobs.splice(idx, 1);
        }
      }
    });

    // Only close numbering gaps (10,20,30 -> 10,20 after a middle step is gone)
    // when a real duplicate-name merge happened above. A step removed on its own
    // (e.g. marked "ผลิตจริงเสร็จแล้ว" and deleted from Routing Steps) is NOT a
    // duplicate - the remaining steps should keep their original step numbers so
    // they still match the source ERP numbering (step 20 stays 20 even once step
    // 10 is gone), instead of sliding down to fill the gap.
    const shouldCloseGaps = stepsToRemove.length > 0;

    keptSteps.forEach((item, index) => {
      // Clean name of any sequence number suffix
      let currentName = item.type === 'scheduled' ? item.ref.stepName : item.ref.name;
      let cleanName = (currentName || 'Operation').trim();
      cleanName = cleanName.replace(/\s+\d+$/, '');

      if (item.type === 'scheduled') {
        item.ref.stepName = cleanName;
      } else {
        item.ref.name = cleanName;
      }

      if (!shouldCloseGaps) return;

      const newStepNum = (index + 1) * 10;
      item.ref.stepNum = newStepNum;

      // Extract trailing letter suffix (like 'A' or 'B') if present
      const suffixMatch = item.id.match(/-[0-9]+(.*)$/);
      const suffix = suffixMatch ? suffixMatch[1] : '';
      item.ref.id = `${woId}-${newStepNum}${suffix}`;
    });

    if (parentWO) {
      parentWO.steps.sort((a, b) => a.stepNum - b.stepNum);
    }
  }

  deduplicateAllWorkOrders() {
    const allWoIds = new Set();
    this.workOrders.forEach(wo => allWoIds.add(wo.id));
    this.scheduledJobs.forEach(j => {
      if (j.woId) allWoIds.add(j.woId);
    });

    allWoIds.forEach(woId => {
      this.renumberWorkOrderSteps(woId);
    });
  }

  addAssemblyLink(fromId, toId) {
    if (!this.assemblyLinks) {
      this.assemblyLinks = [];
    }
    const exists = this.assemblyLinks.some(link => link.from === fromId && link.to === toId);
    if (!exists) {
      this.saveStateToHistory();
      this.assemblyLinks.push({ from: fromId, to: toId, manual: true }); // drawn by hand: kept even when the parent's BOM does not list the child
      this.savePlanToFile();
      this.notify();
      this.dispatchHistoryEvent();
      return true;
    }
    return false;
  }

  autoLinkAssemblies() {
    const allJobs = this.scheduledJobs || [];
    const links = [];
    const linkSet = new Set();

    const isAssyStep = (step) => {
      if (!step) return false;
      const m = (step.machine || '').toLowerCase();
      const name = (step.stepName || step.name || '').toLowerCase();
      return m.includes('assy') || m.includes('assembly') || m.startsWith('dec') || name.includes('assy') || name.includes('ประกอบ') || name.includes('weld') || name.includes('เชื่อม');
    };

    const getPartKey = (item) => {
      if (!item) return '';
      if (item.partName) {
        const match = item.partName.trim().match(/^([A-Za-z0-9_]+(-\d+)*)/);
        if (match && match[1] && (match[1].includes('-') || /^[A-Za-z0-9_]+$/.test(match[1]))) {
          return match[1];
        }
      }
      if (item.dwgNo) {
        const match = item.dwgNo.trim().match(/^([A-Za-z0-9_]+(-\d+)*)/);
        if (match && match[1]) return match[1];
      }
      return item.woId || item.id || '';
    };

    const getParentKey = (key) => {
      if (!key) return null;
      const match = key.match(/^(.+)-(\d+)$/);
      if (match) {
        const parent = match[1];
        if (/^[A-Za-z]+$/.test(parent)) return null;
        return parent;
      }
      return null;
    };

    // Group jobs by woId
    const woJobsMap = new Map();
    allJobs.forEach(j => {
      if (!j.woId) return;
      if (!woJobsMap.has(j.woId)) woJobsMap.set(j.woId, []);
      woJobsMap.get(j.woId).push(j);
    });

    // Map keys to woIds
    const keyToWoIdMap = new Map();
    woJobsMap.forEach((jobs, woId) => {
      const key = getPartKey(jobs[0]);
      if (key) keyToWoIdMap.set(key, woId);
    });

    const allWoIds = Array.from(woJobsMap.keys());

    // 1. Link by direct woId parent-child hierarchy (e.g. SR-268 -> SR-268-0 -> SR-268-0-1 or PD0000301-1 -> PD0000301)
    allWoIds.forEach(childWoId => {
      const parentWoId = getParentKey(childWoId);
      if (parentWoId && woJobsMap.has(parentWoId)) {
        const childSteps = [...woJobsMap.get(childWoId)].sort((a, b) => (b.stepNum || 0) - (a.stepNum || 0));
        const childFinalStep = childSteps[0];

        const parentSteps = [...woJobsMap.get(parentWoId)].sort((a, b) => (a.stepNum || 0) - (b.stepNum || 0));
        const parentAssyStep = parentSteps.find(isAssyStep) || parentSteps[0];

        if (childFinalStep && parentAssyStep) {
          const k = `${childFinalStep.id}->${parentAssyStep.id}`;
          if (!linkSet.has(k)) {
            linkSet.add(k);
            links.push({ from: childFinalStep.id, to: parentAssyStep.id });
          }
        }
      }
    });

    // 2. Link by part name / DWG key hierarchy (e.g. partName "SR-268-0-1..." -> partName "SR-268-0...")
    keyToWoIdMap.forEach((childWoId, childKey) => {
      const parentKey = getParentKey(childKey);
      if (parentKey && keyToWoIdMap.has(parentKey)) {
        const parentWoId = keyToWoIdMap.get(parentKey);
        // Part-name numbering ("04-00" under "04") is only a guess: a PD with a BOM gets its children from the BOM
        if (parentWoId !== childWoId && woJobsMap.has(parentWoId) && !this.hasBom(parentWoId)) {
          const childSteps = [...woJobsMap.get(childWoId)].sort((a, b) => (b.stepNum || 0) - (a.stepNum || 0));
          const childFinalStep = childSteps[0];

          const parentSteps = [...woJobsMap.get(parentWoId)].sort((a, b) => (a.stepNum || 0) - (b.stepNum || 0));
          const parentAssyStep = parentSteps.find(isAssyStep) || parentSteps[0];

          if (childFinalStep && parentAssyStep) {
            const k = `${childFinalStep.id}->${parentAssyStep.id}`;
            if (!linkSet.has(k)) {
              linkSet.add(k);
              links.push({ from: childFinalStep.id, to: parentAssyStep.id });
            }
          }
        }
      }
    });

    // 3. Link by planMaterials & dwgToPdMap (Welding assembly PDs -> Child component PDs)
    if (this.planMaterials) {
      allWoIds.forEach(parentWoId => {
        const mats = this.planMaterials[parentWoId] || [];
        if (mats.length === 0) return;

        const parentJobs = woJobsMap.get(parentWoId) || [];
        if (parentJobs.length === 0) return;

        const parentSteps = [...parentJobs].sort((a, b) => (a.stepNum || 0) - (b.stepNum || 0));
        const parentWeldStep = parentSteps.find(s => {
          const m = String(s.machine || '').toUpperCase();
          const n = String(s.stepName || s.name || '').toLowerCase();
          return m.startsWith('DEB01') || n.includes('เชื่อม') || n.includes('weld');
        }) || parentSteps.find(isAssyStep) || parentSteps[0];

        mats.forEach(item => {
          const matCode = String(item.mat || '').trim();
          if (!matCode) return;
          if (matCode.length === 10 && /^\d+$/.test(matCode)) return;

          let childWoId = this.getChildPdIdForMat(matCode, parentWoId);
          if (!childWoId && keyToWoIdMap.has(matCode)) childWoId = keyToWoIdMap.get(matCode);
          if (!childWoId && woJobsMap.has(matCode)) childWoId = matCode;

          if (childWoId && childWoId !== parentWoId && woJobsMap.has(childWoId)) {
            const childSteps = [...woJobsMap.get(childWoId)].sort((a, b) => (b.stepNum || 0) - (a.stepNum || 0));
            const childFinalStep = childSteps[0];

            const specificParentStep = item.stepNum ? parentSteps.find(s => s.stepNum === item.stepNum) : null;
            const targetParentStep = specificParentStep || parentWeldStep;

            if (childFinalStep && targetParentStep) {
              const k = `${childFinalStep.id}->${targetParentStep.id}`;
              if (!linkSet.has(k)) {
                linkSet.add(k);
                links.push({ from: childFinalStep.id, to: targetParentStep.id });
              }
            }
          }
        });
      });
    }

    // Preserve existing custom links
    const existing = this.assemblyLinks || [];
    existing.forEach(l => {
      // Drop links the parent's BOM does not back (name-based guesses and links to older PDs of the same drawing)
      if (this.isLinkOutsideBom(this.parseStepId(l.to).woId, this.parseStepId(l.from).woId, l)) return;
      const k = `${l.from}->${l.to}`;
      if (!linkSet.has(k)) {
        linkSet.add(k);
        links.push(l);
      }
    });

    this.assemblyLinks = links;
    return links;
  }

  removeAssemblyLink(fromId, toId) {
    if (!this.assemblyLinks) return false;
    const initialLength = this.assemblyLinks.length;
    this.saveStateToHistory();
    this.assemblyLinks = this.assemblyLinks.filter(link => !(link.from === fromId && link.to === toId));
    
    if (this.assemblyLinks.length !== initialLength) {
      this.savePlanToFile();
      this.notify();
      this.dispatchHistoryEvent();
      return true;
    }
    return false;
  }

  // Child PDs that are still open for a PD about to be planned: internal sub-PDs (PDxxxx-1, -2 ...) and the
  // sub-assemblies listed as 14-char materials on its Op1 (step 10). "Closed" = completed list / Order Status
  // Closed, or a sub-PD whose scheduled jobs are all completed. Returns [{ pdId, kind }].
  getOpenChildPdsForPlanning(woId) {
    if (!woId) return [];
    if (!this._childBlockCache) this._childBlockCache = new Map();
    if (this._childBlockCache.has(woId)) return this._childBlockCache.get(woId);

    const open = [];
    const seen = new Set();
    const isChildDone = (childId) => {
      if (this.isPdClosedForPlanning(childId)) return true;
      const inBacklog = (this.workOrders || []).some(w => w.id === childId && (w.steps || []).length > 0);
      if (inBacklog) return false;
      const jobs = (this.scheduledJobs || []).filter(j => (j.woId || j.id) === childId);
      return jobs.length > 0 && jobs.every(j => j.status === 'Completed');
    };

    // 1. Internal sub-PDs: PDxxxx-n for this PD (backlog or board)
    const childIds = new Set();
    (this.workOrders || []).forEach(w => { const m = String(w.id).match(/^(.*)-(\d+)$/); if (m && m[1] === woId) childIds.add(w.id); });
    (this.scheduledJobs || []).forEach(j => { const id = j.woId || j.id; const m = String(id).match(/^(.*)-(\d+)$/); if (m && m[1] === woId) childIds.add(id); });
    childIds.forEach(childId => {
      if (!isChildDone(childId)) { open.push({ pdId: childId, kind: 'sub' }); seen.add(childId); }
    });

    // 2. Sub-assemblies needed at Op1: 14-char material codes -> their own PD
    const rows = (this.planMaterials || {})[woId];
    if (Array.isArray(rows) && rows.length > 0) {
      const wo = (this.workOrders || []).find(w => w.id === woId);
      const stepNums = wo && (wo.steps || []).length > 0
        ? wo.steps.map(st => Number(st.stepNum) || 10)
        : rows.map(r => Number(r.stepNum) || 10);
      const op1 = Math.min(...stepNums);
      const mats = [...new Set(rows.filter(r => Number(r.stepNum) === op1).map(r => String(r.mat || '').trim()).filter(m => m.length === 14))];
      mats.forEach(mat => {
        const info = this.getChildPdInfo(mat, woId);
        if (info && info.found && !info.isRawMat && !info.isClosed && info.pdId && info.pdId !== woId && !seen.has(info.pdId)) {
          open.push({ pdId: info.pdId, kind: 'mat', mat });
          seen.add(info.pdId);
        }
      });
    }

    this._childBlockCache.set(woId, open);
    return open;
  }

  // PDs already on the Board that still wait for open child PDs (rule: plan a PD only after all its child
  // PDs are Closed). Skips PDs that are Closed/finished, have any completed job, or belong to a locked project.
  // Returns [{ woId, jobIds, children }].
  findBoardPdsWaitingForChildren() {
    if (this.requireChildPdsClosed !== true) return [];
    const byWo = new Map();
    (this.scheduledJobs || []).forEach(j => {
      const woId = j.woId || j.id;
      if (!byWo.has(woId)) byWo.set(woId, []);
      byWo.get(woId).push(j);
    });
    const result = [];
    byWo.forEach((jobs, woId) => {
      if (this.isPdClosedForPlanning(woId)) return;
      if (jobs.some(j => j.status === 'Completed' || (this.lockedProjects && this.lockedProjects[j.project || 'General']))) return;
      const children = this.getOpenChildPdsForPlanning(woId);
      if (children.length > 0) result.push({ woId, jobIds: jobs.map(j => j.id), children: children.map(c => c.pdId) });
    });
    return result;
  }

  // Takes those PDs off the Board and puts all their steps back into the Backlog (one undo step).
  moveWaitingPdsBackToBacklog() {
    const targets = this.findBoardPdsWaitingForChildren();
    if (targets.length === 0) return 0;
    this.saveStateToHistory();
    targets.forEach(t => t.jobIds.forEach(id => this.executeUnscheduleJob(id)));
    this.savePlanToFile();
    this.saveWorkOrdersToFile();
    this.notify();
    this.dispatchHistoryEvent();
    return targets.length;
  }

  // Option (Gear menu, default on): a PD with open child PDs stays in the Backlog until every child is Closed.
  isPdBlockedByChildren(woId) {
    if (this.requireChildPdsClosed !== true) return false;
    return this.getOpenChildPdsForPlanning(woId).length > 0;
  }

  // A PD is "Closed" for planning when it is in the completed-PD list or its imported Order Status is Closed.
  // Closed PDs never stay in the Backlog and are never planned onto the Board.
  isPdClosedForPlanning(pdId) {
    if (!pdId) return false;
    if (this.isPdCancelled(pdId)) return true;
    return String(this.getPdOrderStatus(pdId) || '').trim().toLowerCase() === 'closed';
  }

  // True when the "show Closed PD" option is off and this PD is Closed. Cached until the next notify()
  // because the Board asks once per task bar.
  isPdHiddenAsClosed(pdId) {
    if (this.showClosedPds || !pdId) return false;
    if (!this._closedPdCache) this._closedPdCache = new Map();
    let closed = this._closedPdCache.get(pdId);
    if (closed === undefined) {
      closed = String(this.getPdOrderStatus(pdId) || '').trim().toLowerCase() === 'closed';
      this._closedPdCache.set(pdId, closed);
    }
    return closed;
  }

  isPdCancelled(pdId) {
    return Boolean(pdId && this.cancelledPds && this.cancelledPds[pdId]);
  }

  // "ยกเลิกการผลิต": remove this one PD from the plan (Board + Backlog) and remember the cancellation notice. The
  // Operation statuses are NOT touched, and the PD is never imported again from a newer Status Overview.
  cancelPd(pdId, info = {}) {
    if (!pdId) return false;
    this.saveStateToHistory();
    const wo = (this.workOrders || []).find(w => w.id === pdId);
    const job = (this.scheduledJobs || []).find(j => (j.woId || j.id) === pdId);
    const src = wo || job || {};
    if (!this.cancelledPds) this.cancelledPds = {};
    this.cancelledPds[pdId] = {
      reason: String(info.reason || '').trim(),
      noticeNo: String(info.noticeNo || '').trim(),
      noticeDate: String(info.noticeDate || '').trim(),
      cancelledAt: Date.now(),
      partName: src.partName || '',
      project: src.project || '',
      customer: src.customer || ''
    };
    this.scheduledJobs = (this.scheduledJobs || []).filter(j => (j.woId || j.id) !== pdId);
    this.workOrders = (this.workOrders || []).filter(w => w.id !== pdId);
    if (this.assemblyLinks) {
      this.assemblyLinks = this.assemblyLinks.filter(link => {
        const fromWo = this.parseStepId(link.from).woId;
        const toWo = this.parseStepId(link.to).woId;
        return fromWo !== pdId && toWo !== pdId;
      });
    }
    this._childBlockCache = null;
    this.savePlanToFile();
    this.saveWorkOrdersToFile();
    this.notify();
    this.dispatchHistoryEvent();
    return true;
  }

  // "ปรับปรุง Rev แบบ": log a new drawing revision for a PD. The PD is NOT touched in the plan.
  addRevisionNotice(pdId, info = {}) {
    if (!pdId) return false;
    const wo = (this.workOrders || []).find(w => w.id === pdId);
    const job = (this.scheduledJobs || []).find(j => (j.woId || j.id) === pdId);
    const src = wo || job || {};
    if (!this.revisionNotices) this.revisionNotices = {};
    if (!Array.isArray(this.revisionNotices[pdId])) this.revisionNotices[pdId] = [];
    this.revisionNotices[pdId].push({
      rev: String(info.rev || '').trim(),
      noticeNo: String(info.noticeNo || '').trim(),
      noticeDate: String(info.noticeDate || '').trim(),
      recordedAt: Date.now(),
      dwgNo: src.dwgNo || '',
      partName: src.partName || '',
      project: src.project || ''
    });
    this.savePlanToFile();
    this.notify();
    return true;
  }

  // Remove one logged revision notice (e.g. entered by mistake)
  removeRevisionNotice(pdId, index) {
    const list = this.revisionNotices && this.revisionNotices[pdId];
    if (!Array.isArray(list) || index < 0 || index >= list.length) return false;
    list.splice(index, 1);
    if (list.length === 0) delete this.revisionNotices[pdId];
    this.savePlanToFile();
    this.notify();
    return true;
  }

  getLatestRevision(pdId) {
    const list = this.revisionNotices && this.revisionNotices[pdId];
    return Array.isArray(list) && list.length > 0 ? list[list.length - 1] : null;
  }

  // Take a PD off the cancelled list (it can be imported into the Backlog again)
  restoreCancelledPd(pdId) {
    if (!pdId || !this.cancelledPds || !this.cancelledPds[pdId]) return false;
    delete this.cancelledPds[pdId];
    this._childBlockCache = null;
    this.savePlanToFile();
    this.notify();
    return true;
  }

  // Drops Closed PDs from the Backlog. Returns the number removed (and notifies listeners when > 0).
  purgeClosedPdsFromBacklog() {
    const before = (this.workOrders || []).length;
    if (before === 0) return 0;
    this.workOrders = this.workOrders.filter(wo => !this.isPdClosedForPlanning(wo.id));
    const removed = before - this.workOrders.length;
    if (removed > 0) this.notify();
    return removed;
  }

  // Import default: a PD that is in the completed-PD list is "Closed" in the imported Status Overview data
  // too (Plan + Mat rows and Dwg->PD map), so every view that reads the imported Order Status shows
  // Closed / เสร็จสิ้น without having to check the list again. Returns the number of entries changed.
  markCompletedPdsClosed() {
    // PDs whose operations are all Completed are Closed
    const autoClosed = new Set();
    Object.keys(this.pdOpStatusMap || {}).forEach(pdId => { if (this.isPdAllOpsComplete(pdId)) autoClosed.add(pdId); });
    const isClosedPd = (pdId) => autoClosed.has(pdId);
    if (autoClosed.size === 0) return 0;
    let changed = 0;
    Object.keys(this.planMaterials || {}).forEach(pdId => {
      if (!isClosedPd(pdId)) return;
      (this.planMaterials[pdId] || []).forEach(r => {
        if (String(r.orderStatus || '').trim().toLowerCase() !== 'closed') { r.orderStatus = 'Closed'; changed++; }
      });
    });
    Object.values(this.dwgToPdMap || {}).forEach(entry => {
      if (!entry) return;
      if (isClosedPd(entry.pdId) && String(entry.orderStatus || '').trim().toLowerCase() !== 'closed') {
        entry.orderStatus = 'Closed';
        changed++;
      }
      (entry.candidates || []).forEach(c => {
        if (c && isClosedPd(c.pdId) && String(c.orderStatus || '').trim().toLowerCase() !== 'closed') {
          c.orderStatus = 'Closed';
          changed++;
        }
      });
    });
    return changed;
  }

  // RULE: a PD belongs to the completed list ("Production Order ที่ผลิตเสร็จแล้ว") only when EVERY Operation is
  // Complete (imported Status Overview status, or force-completed via Force close). It is derived from the
  // operation statuses, not from a stored list, so nothing can be pushed in by a parent / import guess.
  isPdInCompletedHistory(pdId) {
    return Boolean(pdId && this.isPdAllOpsComplete(pdId));
  }

  // Undo every Force close at once: the PDs lose their forced Complete Operations (they go back to Planned until the
  // next Status Overview load restores the real status). Returns the PD ids that were un-forced.
  clearAllForceClosed() {
    const ids = Object.keys(this.completedOpHistory || {}).filter(id => Object.keys(this.completedOpHistory[id] || {}).length > 0);
    ids.forEach(id => {
      const steps = Object.keys(this.completedOpHistory[id]);
      delete this.completedOpHistory[id];
      const ops = this.pdOpStatusMap && this.pdOpStatusMap[id];
      if (ops) steps.forEach(st => { ops[String(st)] = 'Planned'; });
    });
    if (ids.length > 0) {
      this.savePlanToFile();
      this.notify();
    }
    return ids;
  }

  // True only when the PD was closed explicitly (Force close): used to take such a PD off the Board. A PD that is merely
  // Complete in the Status Overview file stays on the Board as before (its bars show as Completed).
  isPdForceClosed(pdId) {
    return Boolean(pdId && this.completedOpHistory && this.completedOpHistory[pdId] && this.isPdAllOpsComplete(pdId));
  }

  // PD ids that are completed under the rule above
  getCompletedPdIds() {
    return Object.keys(this.pdOpStatusMap || {}).filter(id => this.isPdAllOpsComplete(id));
  }

  isPdFavorite(pdId) {
    return Boolean(pdId && this.favoritePDs[pdId]);
  }

  togglePdFavorite(pdId) {
    if (!pdId) return;
    if (this.favoritePDs[pdId]) {
      delete this.favoritePDs[pdId];
    } else {
      this.favoritePDs[pdId] = true;
    }
    this.savePlanToFile();
    this.notify();
  }

  // Starred PD Range Filter entries (browser-local, per user - not part of the shared
  // plan payload): restored into activePdRanges on every app load so they stay put
  // until the user removes them with the row's x button.
  loadStarredPdRanges() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const saved = JSON.parse(localStorage.getItem('pdplan_starred_pdranges') || '[]');
      if (!Array.isArray(saved)) return [];
      return saved
        .filter(r => r && r.start)
        .map(r => ({ start: String(r.start), end: r.end ? String(r.end) : null, enabled: r.enabled !== false, favorite: true }));
    } catch (e) {
      return [];
    }
  }

  persistStarredPdRanges() {
    try {
      if (typeof localStorage === 'undefined') return;
      const starred = (this.activePdRanges || [])
        .filter(r => r.favorite)
        .map(r => ({ start: r.start, end: r.end, enabled: r.enabled !== false }));
      localStorage.setItem('pdplan_starred_pdranges', JSON.stringify(starred));
    } catch (e) {}
  }

  // Step IDs are NOT stable across reloads - renumberWorkOrderSteps() re-sequences
  // stepNum (and the "-NN" suffix in the id) to close gaps every time it runs, so a
  // step that used to be "-30" can become "-20" once an earlier step is removed.
  // Track removed steps by (PD, machine, operation name) instead - the same triple
  // renumberWorkOrderSteps() itself uses to recognize "the same step".
  getStepIdentityKey(woId, machine, name) {
    const baseName = (name || 'Operation').trim().replace(/\s+\d+$/, '');
    return `${woId}::${machine || ''}::${baseName}`;
  }

  isStepIdentityRemoved(woId, machine, name) {
    const key = this.getStepIdentityKey(woId, machine, name);
    return Boolean(this.removedStepHistory[key]);
  }

  // Finds all descendant (child, grandchild, etc.) PD IDs of one or more Main/Parent PDs
  // across Plan + Mat (planMaterials & dwgToPdMap), assemblyLinks, and hierarchical dash suffixes.
  getDescendantPdIds(woIdOrList) {
    if (!woIdOrList) return [];
    const seeds = (Array.isArray(woIdOrList) ? woIdOrList : [woIdOrList]).filter(Boolean);
    if (seeds.length === 0) return [];

    const descendants = new Set();
    const visited = new Set(seeds);
    const queue = [...seeds];

    const dwgToWoIds = new Map();
    const dashPrefixToWoIds = new Map();
    const partKeyToWoIds = new Map();
    const woIdToPartKey = new Map();
    const parentToLinkedChildren = new Map();

    const extractPartKey = (item) => {
      if (!item) return '';
      if (item.partName) {
        const match = item.partName.trim().match(/^([A-Za-z0-9_]+(-\d+)*)/);
        if (match && match[1] && (match[1].includes('-') || /^[A-Za-z0-9_]+$/.test(match[1]))) {
          return match[1];
        }
      }
      if (item.dwgNo) {
        const match = item.dwgNo.trim().match(/^([A-Za-z0-9_]+(-\d+)*)/);
        if (match && match[1]) return match[1];
      }
      return '';
    };

    const registerWo = (id, sampleItem) => {
      if (!id) return;
      const dashIdx = id.lastIndexOf('-');
      if (dashIdx > 0) {
        const parentPrefix = id.slice(0, dashIdx);
        if (!dashPrefixToWoIds.has(parentPrefix)) dashPrefixToWoIds.set(parentPrefix, []);
        dashPrefixToWoIds.get(parentPrefix).push(id);
      }
      if (sampleItem) {
        const dwg = sampleItem.dwgNo ? sampleItem.dwgNo.trim() : '';
        if (dwg) {
          if (!dwgToWoIds.has(dwg)) dwgToWoIds.set(dwg, []);
          dwgToWoIds.get(dwg).push(id);
        }
        if (!woIdToPartKey.has(id)) {
          const key = extractPartKey(sampleItem);
          if (key) {
            woIdToPartKey.set(id, key);
            if (!partKeyToWoIds.has(key)) partKeyToWoIds.set(key, new Set());
            partKeyToWoIds.get(key).add(id);
          }
        }
      }
    };

    (this.scheduledJobs || []).forEach(j => registerWo(j.woId, j));
    (this.workOrders || []).forEach(w => registerWo(w.id, w));
    (this.assemblyLinks || []).forEach(link => {
      const fromWo = this.parseStepId(link.from).woId;
      const toWo = this.parseStepId(link.to).woId;
      if (toWo && fromWo && fromWo !== toWo && !this.isLinkOutsideBom(toWo, fromWo, link)) {
        if (!parentToLinkedChildren.has(toWo)) parentToLinkedChildren.set(toWo, []);
        parentToLinkedChildren.get(toWo).push(fromWo);
      }
    });

    while (queue.length > 0) {
      const curWoId = queue.shift();

      const addChild = (childId) => {
        if (!childId || childId === '📦 วัตถุดิบคลัง' || childId === '-') return;
        if (!visited.has(childId)) {
          visited.add(childId);
          descendants.add(childId);
          queue.push(childId);
        }
      };

      // 1. From planMaterials (Sheet "Plan + Mat") & dwgToPdMap / live jobs / backlog
      const mats = (this.planMaterials && this.planMaterials[curWoId]) || [];
      for (let i = 0; i < mats.length; i++) {
        const matCode = String(mats[i].mat || '').trim();
        if (!matCode) continue;
        if (matCode.length === 10 && /^\d+$/.test(matCode)) continue; // 10-digit raw material

        const dwgPdId = this.getChildPdIdForMat(matCode, curWoId);
        if (dwgPdId) {
          // The Status Overview knows this part: its PD is the child (not every older PD of the same drawing)
          addChild(dwgPdId);
          continue;
        }

        const matchedWos = dwgToWoIds.get(matCode);
        if (matchedWos) {
          for (let k = 0; k < matchedWos.length; k++) addChild(matchedWos[k]);
        }
        if (woIdToPartKey.has(matCode)) addChild(matCode);
      }

      // 2. From assemblyLinks (O(1) map lookup)
      const linkedChildren = parentToLinkedChildren.get(curWoId);
      if (linkedChildren) {
        for (let i = 0; i < linkedChildren.length; i++) addChild(linkedChildren[i]);
      }

      // 3. Direct woId dash-suffix children (O(1) map lookup)
      const dashChildren = dashPrefixToWoIds.get(curWoId);
      if (dashChildren) {
        for (let i = 0; i < dashChildren.length; i++) addChild(dashChildren[i]);
      }

      // 4. Part key dash-suffix children (e.g. SR-268-0-1 -> SR-268-0)
      const curPartKey = woIdToPartKey.get(curWoId);
      if (curPartKey && curPartKey.includes('-') && !/^\d+-\d+$/.test(curPartKey) && !this.hasBom(curWoId)) {
        partKeyToWoIds.forEach((woSet, candidateKey) => {
          if (candidateKey.startsWith(curPartKey + '-')) {
            const suffix = candidateKey.slice(curPartKey.length + 1);
            if (/^\d+(-\d+)*$/.test(suffix)) {
              woSet.forEach(cId => addChild(cId));
            }
          }
        });
      }
    }

    return Array.from(descendants);
  }

  // DISABLED: closing a parent PD used to close every child PD automatically. A child PD can be shared by
  // several parent PDs (and may still be open in the Status Overview), so that silently pushed PDs out of the
  // Backlog into the completed list. The completed list now only holds Closed PDs and PDs closed explicitly
  // (Force close, which shows the child PDs in its confirm popup first).
  cascadeCompletedPdsToChildren() {
    return false;
  }

  // Mark a PD finished = force-complete all its Operations; un-mark = drop that force-completion (only possible for a
  // PD that was force-completed here; Operations that are Completed in the Status Overview file stay Completed).
  markPdCompletedHistory(pdId, completed) {
    if (!pdId) return [];
    if (completed) {
      this.forceCompleteOps([pdId]);
    } else if (this.completedOpHistory && this.completedOpHistory[pdId]) {
      const steps = Object.keys(this.completedOpHistory[pdId]);
      delete this.completedOpHistory[pdId];
      const ops = this.pdOpStatusMap && this.pdOpStatusMap[pdId];
      if (ops) steps.forEach(st => { ops[String(st)] = 'Planned'; });
    }
    this.savePlanToFile();
    this.notify();
    return [];
  }

  // One-click "mark finished and take it off the board now" - same permanent
  // record as the "ผลิตจริงเสร็จแล้ว" checkbox in the PD edit modal, but also
  // pulls this PD's (and all its child PDs') steps out of scheduledJobs immediately.
  markPdCompletedAndRemove(pdId) {
    if (!pdId) return [];
    this.saveStateToHistory();
    const childPdIds = [];
    const idSet = new Set([pdId]);
    this.forceCompleteOps([...idSet]);
    this.scheduledJobs = this.scheduledJobs.filter(j => !idSet.has(j.woId));
    this.workOrders = this.workOrders.filter(wo => !idSet.has(wo.id));
    if (this.assemblyLinks) {
      this.assemblyLinks = this.assemblyLinks.filter(link => {
        const fromWo = this.parseStepId(link.from).woId;
        const toWo = this.parseStepId(link.to).woId;
        return !idSet.has(fromWo) && !idSet.has(toWo);
      });
    }
    this.savePlanToFile();
    this.notify();
    this.dispatchHistoryEvent();
    return childPdIds;
  }

  // Same as markPdCompletedAndRemove() but for many PDs at once (e.g. every PD
  // that falls inside a checked PD Range Filter entry) - one history snapshot
  // and one save/notify instead of one per PD.
  markPdsCompletedAndRemoveBulk(pdIds) {
    if (!pdIds || pdIds.length === 0) return;
    this.saveStateToHistory();
    // Only the PDs given are closed (all their Operations become Complete); child PDs are never touched here.
    const idSet = new Set(pdIds);
    this.forceCompleteOps([...idSet]);
    this.scheduledJobs = this.scheduledJobs.filter(j => !idSet.has(j.woId));
    this.workOrders = this.workOrders.filter(wo => !idSet.has(wo.id));
    if (this.assemblyLinks) {
      this.assemblyLinks = this.assemblyLinks.filter(link => {
        const fromWo = this.parseStepId(link.from).woId;
        const toWo = this.parseStepId(link.to).woId;
        return !idSet.has(fromWo) && !idSet.has(toWo);
      });
    }
    this.savePlanToFile();
    this.notify();
    this.dispatchHistoryEvent();
  }

  loadWorkOrdersFromFile() {
    fetch('/api/pd')
      .then(res => res.json())
      .then(data => {
        if (data && Array.isArray(data) && data.length > 0) {
          // Never bring back a PD that was already marked "ผลิตจริงเสร็จแล้ว" - it may
          // still be sitting in this backlog snapshot even though it's actually done.
          this.workOrders = data.filter(wo => !this.isPdInCompletedHistory(wo.id) && !this.isPdCancelled(wo.id));
          // Nor a single step someone manually crossed off in the PD edit modal.
          this.workOrders.forEach(wo => {
            wo.steps = (wo.steps || []).filter(step => !this.isStepIdentityRemoved(wo.id, step.machine, step.name));
          });
          this.deduplicateAllWorkOrders();
          this.notify();
        } else {
          // If file is empty, write current default mock workOrders to pd.md
          this.saveWorkOrdersToFile();
        }
      })
      .catch(err => console.error('Error loading PD from file:', err));
  }

  saveWorkOrdersToFile(commitCloud = false) {
    if (this._isLoadingData && !commitCloud) return;
    const isPlanMode = this.storageSync
      ? this.storageSync.getUserMode() === 'plan'
      : (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('PDPLAN_USER_MODE') === 'plan' : false);
    if (!isPlanMode && !commitCloud) return;
    const targetUrl = commitCloud ? '/api/pd?commitCloud=1' : '/api/pd?tempOnly=1';
    fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(this.workOrders)
    })
    .then(res => {
      if (!res.ok) console.error('Failed to save PD to file');
    })
    .catch(err => console.error('Error saving PD to file:', err));
  }

  isProjectLocked(proj) {
    const p = proj || 'General';
    return Boolean(this.lockedProjects[p]);
  }

  isJobLocked(job) {
    if (!job) return false;
    return this.isProjectLocked(job.project);
  }

  toggleProjectLock(proj) {
    const p = proj || 'General';
    this.lockedProjects[p] = !this.lockedProjects[p];
    this.savePlanToFile();
    this.notify();
  }

  unlockAllProjects() {
    this.lockedProjects = {};
    this.savePlanToFile();
    this.notify();
  }

  buildPlanPayload() {
    return {
      // PD Backlog travels with the plan so hosted pages (no local pd.md / /api/pd) can show it too
      workOrders: this.workOrders || [],
      scheduledJobs: this.scheduledJobs,
      nests: this.nests,
      assemblyLinks: this.assemblyLinks || [],
      lockedProjects: this.lockedProjects || {},
      priorityColors: this.priorityColors || {},
      projectColors: this.projectColors || {},
      customerColors: this.customerColors || {},
      workCenters: this.workCenters,
      workCenterOrder: this.workCenterOrder,
      workCenterOrderAt: this.wcOrderUpdatedAt || 0,
      timelineOffset: this.timelineOffset,
      activeScale: this.activeScale,
      groupSameItem: this.groupSameItem !== false,
      groupMat: this.groupMat === true,
      requireChildPdsClosed: this.requireChildPdsClosed === true,
      projectMachineLists: this.projectMachineLists || {},
      completedPdHistory: this.completedPdHistory || {},
      completedOpHistory: this.completedOpHistory || {},
      manualOpStatus: this.manualOpStatus || {},
      cancelledPds: this.cancelledPds || {},
      revisionNotices: this.revisionNotices || {},
      favoritePDs: this.favoritePDs || {},
      pdMemos: this.pdMemos || {},
      removedStepHistory: this.removedStepHistory || {},
      planMaterials: this.planMaterials || {},
      dwgToPdMap: this.dwgToPdMap || {},
      pdOpStatusMap: this.pdOpStatusMap || {},
      pdDoneOps: this.pdDoneOps || {}
    };
  }

  // Work Center of every Operation not yet Completed follows the Status Overview (Data sheet), with its setup /
  // cycle time. A Work Center chosen by hand is kept: a job moved on the Board (machine differs from its
  // originalMachine) or edited in the PD window / terminal (manualMachine). Priority is NOT taken from this file -
  // it is managed in the app ("Priority ตาม Summary" and manual changes). Returns the number of steps changed.
  applyOverviewRouting() {
    const map = this.dwgToPdMap;
    if (!map) return 0;
    const routing = new Map();
    Object.values(map).forEach(entry => {
      (entry && entry.candidates ? entry.candidates : [entry]).forEach(e => {
        if (e && e.pdId && Array.isArray(e.operations) && !routing.has(e.pdId)) routing.set(e.pdId, e.operations);
      });
    });
    const done = (v) => /^(completed|complete|closed)$/i.test(String(v || '').trim());
    let changed = 0;
    const apply = (pdId, step, target, qty, isJob) => {
      const op = (routing.get(pdId) || []).find(o => Number(o.stepNum) === Number(step.stepNum));
      const wc = String((op && op.machine) || '').trim();
      if (!wc || !this.workCenters[wc] || wc === step.machine) return;
      if (step.manualMachine || done(op.status) || done(step.status) || done(step.opStatus)) return;
      if ((this.completedOpHistory?.[pdId] || {})[step.stepNum]) return;
      if (isJob && (step.status === 'Running' || step.status === 'Setup' || (step.originalMachine && step.originalMachine !== step.machine))) return;
      const oldMachine = step.machine;
      target.machine = wc;
      if (isJob) target.originalMachine = wc;
      if (target.altCandidates && target.altCandidates.length === 1 && target.altCandidates[0] === oldMachine) target.altCandidates = [wc];
      if (op.name) { if (isJob) { target.stepName = op.name; if (target.name !== undefined) target.name = op.name; } else target.name = op.name; }
      if (Number(op.cycleMinutes) > 0) {
        const setup = Number(op.setupMinutes) >= 0 ? Number(op.setupMinutes) : 0;
        target.setupMinutes = setup;
        target.cycleMinutes = Number(op.cycleMinutes);
        const hours = (setup + (Number(qty) || 1) * target.cycleMinutes) / 60 / (this.workCenters[wc].capacity || 1);
        target.estHours = parseFloat(hours.toFixed(2)) || 0.1;
      }
      changed++;
    };
    (this.scheduledJobs || []).forEach(j => apply(j.woId || j.id, j, j, j.qty, true));
    (this.workOrders || []).forEach(wo => (wo.steps || []).forEach(s => apply(wo.id, s, s, s.qty !== undefined ? s.qty : wo.qty, false)));
    return changed;
  }

  syncOverviewStatusToJobs() {
    this.applyOverviewRouting();
    this.applyManualOpStatusToMap(this._pdOpStatusMap);
    this._syncImportedStatusToJobs();
    this.applyManualOpStatusToJobs();
    this.bringRunningJobsToFront();
  }

  // A job being worked on (status Running or Setup - the "Running" badge) heads its Work Center's queue: it takes
  // the queue's earliest start and the jobs that were ahead of it move later by its duration; jobs behind it stay.
  // On a Work Center that runs several jobs at once (capacity > 1) nothing else moves. A queue where this would move a
  // locked job is left alone. Returns the number of Work Centers re-ordered.
  bringRunningJobsToFront() {
    const queues = new Map();
    (this.scheduledJobs || []).forEach(j => {
      if (j.status === 'Completed' || !j.machine || !Number.isFinite(j.startHour)) return;
      if (!queues.has(j.machine)) queues.set(j.machine, []);
      queues.get(j.machine).push(j);
    });
    const isRunning = (j) => j.status === 'Running' || j.status === 'Setup';
    let changed = 0;
    queues.forEach((queue, machine) => {
      queue.sort((a, b) => a.startHour - b.startHour);
      const running = queue.filter(isRunning);
      if (running.length === 0 || running.every((j, i) => queue[i] === j)) return;
      const first = queue[0].startHour;
      const moves = [];
      if ((this.workCenters?.[machine]?.capacity || 1) > 1) {
        running.forEach((j, i) => moves.push([j, first - (running.length - i) * 0.001]));
      } else {
        let cursor = first;
        running.forEach(j => { moves.push([j, cursor]); cursor += j.estHours || 0; });
        const shift = cursor - first;
        const lastRunning = queue.indexOf(running[running.length - 1]);
        queue.slice(0, lastRunning).filter(j => !isRunning(j)).forEach(j => moves.push([j, j.startHour + shift]));
      }
      if (moves.some(([j]) => this.isJobLocked(j))) return;
      moves.forEach(([j, start]) => { j.startHour = start; });
      changed++;
    });
    return changed;
  }

  _syncImportedStatusToJobs() {
    const hasOpMap = this.pdOpStatusMap && Object.keys(this.pdOpStatusMap).length > 0;
    const hasMats = this.planMaterials && Object.keys(this.planMaterials).length > 0;
    const hasDwg = this.dwgToPdMap && Object.keys(this.dwgToPdMap).length > 0;
    if (!hasOpMap && !hasMats && !hasDwg) return;

    (this.scheduledJobs || []).forEach(j => {
      const woId = j.woId || j.id;
      // A step flagged as completed by the ERP must be re-evaluated from the latest file, not from its own forced status
      const probe = j.erpCompleted ? { ...j, status: j.statusBeforeErp || 'Scheduled' } : j;
      const st = this.getStepOverviewStatus(woId, j.stepNum, j.machine, j.dwgNo, probe);
      if (st && st !== 'Unscheduled' && st !== 'Scheduled') {
        j.opStatus = st;
      }
      this.applyErpCompletion(j, st);
    });
    (this.workOrders || []).forEach(wo => {
      (wo.steps || []).forEach(s => {
        const st = this.getStepOverviewStatus(wo.id, s.stepNum, s.machine, wo.dwgNo, s);
        if (st && st !== 'Unscheduled' && st !== 'Scheduled') {
          s.opStatus = st;
        }
      });
    });
  }

  // Issue status of a raw material from "Mat.To Issue by Warehouse" and "Mat.Actual Quantity".
  // Returns null when the warehouse column is unavailable (data from an older cache), so callers can fall back.
  getMaterialIssueStatus(item) {
    if (!item || item.toIssueWh === undefined || item.toIssueWh === null) return null;
    const warehouse = Number(item.toIssueWh) || 0;
    const actual = Number(item.actualQty) || 0;
    const remaining = Number(item.toIssue) || 0;
    // Already issued and nothing left to issue: the warehouse column drops to 0 afterwards, so check this first
    if (actual > 0 && remaining <= 0) return { label: 'เบิกแล้ว', tone: 'ok' };
    if (warehouse <= 0) return actual > 0 ? { label: 'เบิกบางส่วน', tone: 'info' } : { label: 'คลังยังไม่มีของให้เบิก', tone: 'warn' };
    if (actual <= 0) return { label: 'ของมาพร้อมเบิก', tone: 'info' };
    if (actual >= warehouse) return { label: 'เบิกแล้ว', tone: 'ok' };
    return { label: 'เบิกบางส่วน', tone: 'info' };
  }

  // Overall Mat readiness rule shared by the PD detail modal, Mat รอเบิก report, and Work Center
  // schedule/PDF: "ไม่พร้อมผลิต" when Op01 (the material's first operation) is still Planned and the
  // PD's Order Status is Printed; "พร้อมผลิต" when neither holds. Returns null for the two mixed
  // cases so callers fall back to their own (warehouse-stock-based) status.
  getMatReadinessStatus(op1Status, orderStatus) {
    const isOp1Planned = String(op1Status || '').trim().toLowerCase() === 'planned';
    const isOrderPrinted = String(orderStatus || '').trim().toLowerCase() === 'printed';
    if (isOp1Planned && isOrderPrinted) return { label: 'ไม่พร้อมผลิต', tone: 'notready' };
    if (!isOp1Planned && !isOrderPrinted) return { label: 'พร้อมผลิต', tone: 'ready' };
    return null;
  }

  // Per-material status + qty for the raw materials (10-char codes) used by one step of a PD.
  // Shared by getStepMaterialIssueSummary (worst-of collapse) and getStepMaterialsList (full detail).
  _getMatEntriesForStep(pdId, stepNum) {
    const rows = (this.planMaterials || {})[pdId];
    if (!Array.isArray(rows)) return [];
    const raw = rows.filter(r => String(r.mat || '').trim().length === 10);
    const matCodes = [...new Set(raw.filter(r => Number(r.stepNum) === Number(stepNum)).map(r => r.mat))];
    return matCodes.map(mat => {
      const matRows = raw.filter(r => r.mat === mat);
      const hasWh = matRows.some(r => r.toIssueWh !== undefined);
      const agg = {
        actualQty: Math.max(...matRows.map(r => Number(r.actualQty) || 0)),
        toIssue: Math.max(...matRows.map(r => Number(r.toIssue) || 0)),
        toIssueWh: hasWh ? Math.max(...matRows.map(r => Number(r.toIssueWh) || 0)) : undefined
      };
      const qty = Math.max(...matRows.map(r => Number(r.estimatedQty) || 0));
      const desc = matRows.find(r => r.matDesc)?.matDesc || '';
      const sortedForOp1 = matRows.slice().sort((a, b) => (Number(a.stepNum) || 0) - (Number(b.stepNum) || 0));
      let status = this.getMatReadinessStatus(sortedForOp1[0]?.operStatus, sortedForOp1[0]?.orderStatus);
      if (!status) {
        if (this.isOldMaterialUsed(matRows.map(r => ({ ...r, actualQty: agg.actualQty, toIssue: agg.toIssue })))) {
          status = { label: 'ใช้วัสดุเก่า', tone: 'old' };
        } else {
          status = this.getMaterialIssueStatus(agg);
        }
      }
      // "Allocation Date" column = planned production date from the shared Google Sheet
      // (Production Order + Material No. -> วันที่ที่จะผลิต), loaded by StorageSyncManager.fetchProductionDates().
      const allocationDate = (this.productionDates || {})[`${pdId}|${mat}`] || null;
      return { mat, desc, qty, status, allocationDate, warehouseQty: agg.toIssueWh };
    });
  }

  // Warehouse issue status of the raw materials (10-char codes) used by one step of a PD.
  // Several materials collapse into the least-ready one; returns null when the step has no raw material data.
  getStepMaterialIssueSummary(pdId, stepNum) {
    const entries = this._getMatEntriesForStep(pdId, stepNum);
    if (entries.length === 0) return null;
    const severity = { notready: 4, warn: 3, info: 2, ok: 1, old: 1, ready: 1 };
    const results = entries.filter(e => e.status).map(e => e.status);
    if (results.length === 0) return null;
    const worst = results.reduce((a, b) => (severity[b.tone] > severity[a.tone] ? b : a));
    const sameCount = results.filter(r => r.label === worst.label).length;
    return { label: worst.label, tone: worst.tone, count: sameCount, total: results.length };
  }

  // Raw materials (10-char codes) required at one specific step of a PD, deduped by mat code
  // (largest estimated qty wins), each with its own readiness/issue status. Used to list
  // Mat./Qty/Status for Op01 rows on the Work Center PDF.
  getStepMaterialsList(pdId, stepNum) {
    return this._getMatEntriesForStep(pdId, stepNum);
  }

  // A material with nothing issued (Actual Qty 0, still "to issue") whose first operation is no longer Planned (Ready to Start, Active, Completed, ...)
  // was evidently made from old (existing) stock: entries = rows of one material in one PD ({stepNum, operStatus, actualQty, toIssue})
  isOldMaterialUsed(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return false;
    const actual = Math.max(...entries.map(e => Number(e.actualQty) || 0));
    const toIssue = Math.max(...entries.map(e => Number(e.toIssue) || 0));
    if (actual > 0 || toIssue <= 0) return false;
    const first = [...entries].sort((a, b) => (Number(a.stepNum) || 0) - (Number(b.stepNum) || 0))[0];
    const st = String(first.operStatus || '').trim().toLowerCase();
    return st !== '' && st !== 'planned';
  }

  // ERP "Completed" steps are treated as done (status = Completed, bar hidden); undone again if a newer file says otherwise
  applyErpCompletion(job, overviewStatus) {
    const lowerStatus = String(overviewStatus || '').toLowerCase();
    if (lowerStatus === 'completed' || lowerStatus === 'closed') {
      if (job.status !== 'Completed') {
        job.erpCompleted = true;
        job.statusBeforeErp = job.status || 'Scheduled';
        job.status = 'Completed';
      }
    } else if (job.erpCompleted) {
      job.status = job.statusBeforeErp || 'Scheduled';
      delete job.erpCompleted;
      delete job.statusBeforeErp;
    }
  }

  // Operation status of one step exactly as the imported Status Overview reports it (Data / Plan + Mat sheets),
  // or null when the Overview has no record of that step.
  _lookupOverviewStepStatus(woId, sNum, mach, origMach, dwgNo, stepOrJob) {
    // 1. Check pdOpStatusMap (O(1) hash lookup from Status Overview Sheet 5 Data & Sheet 8 Plan + Mat)
    const pdOps = woId && this.pdOpStatusMap ? this.pdOpStatusMap[woId] : null;
    if (pdOps) {
      if (sNum && pdOps[String(sNum)]) {
        return pdOps[String(sNum)];
      }
      if (mach && pdOps[mach]) {
        return pdOps[mach];
      }
      if (origMach && pdOps[origMach]) {
        return pdOps[origMach];
      }
    }

    // 3. Check planMaterials (O(1) hash lookup from Sheet 8 Plan + Mat)
    const mats = woId && this.planMaterials ? this.planMaterials[woId] : null;
    if (Array.isArray(mats) && mats.length > 0) {
      if (sNum) {
        const byStep = mats.find(m => Number(m.stepNum) === sNum && m.operStatus && String(m.operStatus).trim());
        if (byStep) return String(byStep.operStatus).trim();
      }
      if (mach || origMach) {
        const matchWc = (wc) => {
          const w = String(wc || '').trim().toUpperCase();
          return (mach && w === mach) || (origMach && w === origMach);
        };
        const byMachActive = mats.find(m => matchWc(m.wc) && m.operStatus && String(m.operStatus).trim().toLowerCase() !== 'completed');
        if (byMachActive) return String(byMachActive.operStatus).trim();
        const byMachAny = mats.find(m => matchWc(m.wc) && m.operStatus && String(m.operStatus).trim());
        if (byMachAny) return String(byMachAny.operStatus).trim();
      }
    }

    // 4. Check dwgToPdMap (O(1) hash lookup via cached reverse map)
    if (this.dwgToPdMap) {
      const cleanDwg = String(dwgNo || stepOrJob?.dwgNo || '').trim();
      let dwgInfo = (cleanDwg && this.dwgToPdMap[cleanDwg]?.pdId === woId) ? this.dwgToPdMap[cleanDwg] : null;
      if (!dwgInfo && woId) {
        if (this._cachedDwgMapRef !== this.dwgToPdMap || !this._pdIdToDwgInfo) {
          this._cachedDwgMapRef = this.dwgToPdMap;
          this._pdIdToDwgInfo = new Map();
          for (const info of Object.values(this.dwgToPdMap)) {
            if (info && info.pdId) this._pdIdToDwgInfo.set(info.pdId, info);
            // PDs that share a Dwg with the default PD are looked up through the candidates list
            if (info && Array.isArray(info.candidates)) {
              info.candidates.forEach(c => { if (c && c.pdId && !this._pdIdToDwgInfo.has(c.pdId)) this._pdIdToDwgInfo.set(c.pdId, c); });
            }
          }
        }
        dwgInfo = this._pdIdToDwgInfo.get(woId) || null;
      }
      if (dwgInfo && Array.isArray(dwgInfo.operations)) {
        if (sNum) {
          const byStep = dwgInfo.operations.find(op => Number(op.stepNum) === sNum && op.status && String(op.status).trim());
          if (byStep) return String(byStep.status).trim();
        }
        if (mach || origMach) {
          const matchOpMc = (mc) => {
            const w = String(mc || '').trim().toUpperCase();
            return (mach && w === mach) || (origMach && w === origMach);
          };
          const byMachActive = dwgInfo.operations.find(op => matchOpMc(op.machine) && op.status && String(op.status).trim().toLowerCase() !== 'completed');
          if (byMachActive) return String(byMachActive.status).trim();
          const byMachAny = dwgInfo.operations.find(op => matchOpMc(op.machine) && op.status && String(op.status).trim());
          if (byMachAny) return String(byMachAny.status).trim();
        }
      }
    }

    return null;
  }

  getStepOverviewStatus(woId, stepNum, machine = '', dwgNo = '', stepOrJob = null) {
    if (woId && typeof this.isPdInCompletedHistory === 'function' && this.isPdInCompletedHistory(woId)) {
      // A PD in the completed list stays out of planning, but its steps show what the Status Overview really says
      // (e.g. Ready to Start / Planned); "Completed" is only the fallback when the Overview has no record of the step.
      const hSNum = Number(stepNum) || Number(stepOrJob?.stepNum) || 0;
      const hMach = String(machine || stepOrJob?.machine || stepOrJob?.originalMachine || '').trim().toUpperCase();
      const hOrig = String(stepOrJob?.originalMachine || '').trim().toUpperCase();
      return this._lookupOverviewStepStatus(woId, hSNum, hMach, hOrig, dwgNo, stepOrJob) || 'Completed';
    }
    if (stepOrJob) {
      const curSt = String(stepOrJob.status || '').trim();
      if (curSt === 'Completed' || curSt === 'Running' || curSt === 'Paused' || curSt === 'Setup') {
        return curSt;
      }
    }

    const sNum = Number(stepNum) || Number(stepOrJob?.stepNum) || 0;
    const mach = String(machine || stepOrJob?.machine || stepOrJob?.originalMachine || '').trim().toUpperCase();
    const origMach = String(stepOrJob?.originalMachine || '').trim().toUpperCase();

    // 1. Check pdOpStatusMap (O(1) hash lookup from Status Overview Sheet 5 Data & Sheet 8 Plan + Mat)
    const pdOps = woId && this.pdOpStatusMap ? this.pdOpStatusMap[woId] : null;
    if (pdOps) {
      if (sNum && pdOps[String(sNum)]) {
        return pdOps[String(sNum)];
      }
      if (mach && pdOps[mach]) {
        return pdOps[mach];
      }
      if (origMach && pdOps[origMach]) {
        return pdOps[origMach];
      }
    }

    // 2. Check opStatus stored directly on the step/job object
    if (stepOrJob && stepOrJob.opStatus && String(stepOrJob.opStatus).trim()) {
      const opSt = String(stepOrJob.opStatus).trim();
      if (opSt.toLowerCase() !== 'scheduled' && opSt.toLowerCase() !== 'unscheduled') {
        return opSt;
      }
    }

    // 3. Check planMaterials (O(1) hash lookup from Sheet 8 Plan + Mat)
    const mats = woId && this.planMaterials ? this.planMaterials[woId] : null;
    if (Array.isArray(mats) && mats.length > 0) {
      if (sNum) {
        const byStep = mats.find(m => Number(m.stepNum) === sNum && m.operStatus && String(m.operStatus).trim());
        if (byStep) return String(byStep.operStatus).trim();
      }
      if (mach || origMach) {
        const matchWc = (wc) => {
          const w = String(wc || '').trim().toUpperCase();
          return (mach && w === mach) || (origMach && w === origMach);
        };
        const byMachActive = mats.find(m => matchWc(m.wc) && m.operStatus && String(m.operStatus).trim().toLowerCase() !== 'completed');
        if (byMachActive) return String(byMachActive.operStatus).trim();
        const byMachAny = mats.find(m => matchWc(m.wc) && m.operStatus && String(m.operStatus).trim());
        if (byMachAny) return String(byMachAny.operStatus).trim();
      }
    }

    // 4. Check dwgToPdMap (O(1) hash lookup via cached reverse map)
    if (this.dwgToPdMap) {
      const cleanDwg = String(dwgNo || stepOrJob?.dwgNo || '').trim();
      let dwgInfo = (cleanDwg && this.dwgToPdMap[cleanDwg]?.pdId === woId) ? this.dwgToPdMap[cleanDwg] : null;
      if (!dwgInfo && woId) {
        if (this._cachedDwgMapRef !== this.dwgToPdMap || !this._pdIdToDwgInfo) {
          this._cachedDwgMapRef = this.dwgToPdMap;
          this._pdIdToDwgInfo = new Map();
          for (const info of Object.values(this.dwgToPdMap)) {
            if (info && info.pdId) this._pdIdToDwgInfo.set(info.pdId, info);
            // PDs that share a Dwg with the default PD are looked up through the candidates list
            if (info && Array.isArray(info.candidates)) {
              info.candidates.forEach(c => { if (c && c.pdId && !this._pdIdToDwgInfo.has(c.pdId)) this._pdIdToDwgInfo.set(c.pdId, c); });
            }
          }
        }
        dwgInfo = this._pdIdToDwgInfo.get(woId) || null;
      }
      if (dwgInfo && Array.isArray(dwgInfo.operations)) {
        if (sNum) {
          const byStep = dwgInfo.operations.find(op => Number(op.stepNum) === sNum && op.status && String(op.status).trim());
          if (byStep) return String(byStep.status).trim();
        }
        if (mach || origMach) {
          const matchOpMc = (mc) => {
            const w = String(mc || '').trim().toUpperCase();
            return (mach && w === mach) || (origMach && w === origMach);
          };
          const byMachActive = dwgInfo.operations.find(op => matchOpMc(op.machine) && op.status && String(op.status).trim().toLowerCase() !== 'completed');
          if (byMachActive) return String(byMachActive.status).trim();
          const byMachAny = dwgInfo.operations.find(op => matchOpMc(op.machine) && op.status && String(op.status).trim());
          if (byMachAny) return String(byMachAny.status).trim();
        }
      }
    }

    if (stepOrJob && stepOrJob.status && String(stepOrJob.status).trim()) {
      const rawSt = String(stepOrJob.status).trim();
      if (rawSt.toLowerCase() === 'scheduled' || rawSt.toLowerCase() === 'unscheduled') {
        return 'Planned';
      }
      return rawSt;
    }
    return 'Planned';
  }

  applyPlanData(data) {
    if (!data) return;
    if (data.scheduledJobs && Array.isArray(data.scheduledJobs)) {
      this.scheduledJobs = data.scheduledJobs;
      this.nests = data.nests || {};
      this.assemblyLinks = data.assemblyLinks || [];
      this.lockedProjects = data.lockedProjects || {};
      if (data.groupSameItem !== undefined) this.groupSameItem = Boolean(data.groupSameItem);
      if (data.groupMat !== undefined) this.groupMat = Boolean(data.groupMat);
      if (data.requireChildPdsClosed !== undefined) this.requireChildPdsClosed = Boolean(data.requireChildPdsClosed);
      if (data.projectMachineLists && typeof data.projectMachineLists === 'object') this.projectMachineLists = data.projectMachineLists;
      if (data.cancelledPds && typeof data.cancelledPds === 'object') this.cancelledPds = data.cancelledPds;
      if (data.revisionNotices && typeof data.revisionNotices === 'object') this.revisionNotices = data.revisionNotices;
      if (data.completedOpHistory && typeof data.completedOpHistory === 'object') {
        this.completedOpHistory = data.completedOpHistory;
        if (this._pdOpStatusMap) this._applyCompletedOpHistory(this._pdOpStatusMap);
      }
      if (data.manualOpStatus && typeof data.manualOpStatus === 'object') this.manualOpStatus = data.manualOpStatus;
      if (data.priorityColors) this.priorityColors = data.priorityColors;
      if (data.projectColors) this.projectColors = data.projectColors;
      if (data.customerColors) this.customerColors = data.customerColors;
      if (data.workCenters) this.workCenters = this.sanitizeWorkCenters(data.workCenters);
      if (data.workCenterOrder) this.applyRemoteWorkCenterOrder(data.workCenterOrder, data.workCenterOrderAt);
      if (data.timelineOffset !== undefined) this.timelineOffset = data.timelineOffset;
      if (data.activeScale) this.activeScale = data.activeScale;
      // RESET: the old stored completed-PD list is no longer used (completion is derived from Operation statuses),
      // so whatever an old plan / cloud copy still carries is dropped here and not written back on the next Save.
      this.completedPdHistory = {};
      if (data.favoritePDs) this.favoritePDs = data.favoritePDs;
      if (data.pdMemos) this.pdMemos = Object.assign({}, this.pdMemos || {}, data.pdMemos);
      if (data.removedStepHistory) this.removedStepHistory = data.removedStepHistory;
      if (data.planMaterials) this.planMaterials = data.planMaterials;
      if (data.dwgToPdMap) this.dwgToPdMap = data.dwgToPdMap;
      if (data.pdOpStatusMap) this.pdOpStatusMap = data.pdOpStatusMap;
      if (data.pdDoneOps && typeof data.pdDoneOps === 'object') this.pdDoneOps = data.pdDoneOps;
      this.cascadeCompletedPdsToChildren();
      this.syncOverviewStatusToJobs();

      this.scheduledJobs = this.scheduledJobs.filter(j => !this.isPdForceClosed(j.woId) && !this.isStepIdentityRemoved(j.woId, j.machine, j.stepName || j.name));
      this.workOrders = this.workOrders.filter(wo => !this.isPdInCompletedHistory(wo.id) && !this.isPdCancelled(wo.id));
      this.workOrders.forEach(wo => {
        wo.steps = wo.steps.filter(step => !this.isStepIdentityRemoved(wo.id, step.machine, step.name));
      });

      // Synchronize pdMemos bidirectionally across scheduledJobs and workOrders
      this.scheduledJobs.forEach(j => {
        if (j.woId && j.memo && !this.pdMemos[j.woId]) {
          this.pdMemos[j.woId] = j.memo;
        } else if (j.woId && this.pdMemos[j.woId]) {
          j.memo = this.pdMemos[j.woId];
        }
      });
      this.workOrders.forEach(wo => {
        if (this.pdMemos[wo.id]) {
          wo.memo = this.pdMemos[wo.id];
        } else if (wo.memo) {
          this.pdMemos[wo.id] = wo.memo;
        }
      });
      this.deduplicateAllWorkOrders();
      if (this.planMaterials && Object.keys(this.planMaterials).length > 0) {
        this.autoLinkAssemblies();
      }
      this.notify();
    }
  }

  // pdOpStatusMap (PD -> { step / work-center -> Operation status }) comes from the Status Overview. Whenever a newer
  // one is loaded, an operation that was already Completed stays Completed (it is not updated back to the new
  // Status Overview value), and operations force-completed by the user (completedOpHistory) are always Completed.
  get pdOpStatusMap() { return this._pdOpStatusMap; }
  set pdOpStatusMap(next) {
    const prev = this._pdOpStatusMap;
    if (next && typeof next === 'object') {
      if (prev && prev !== next) {
        const isDone = (v) => { const t = String(v || '').trim().toLowerCase(); return t === 'completed' || t === 'complete'; };
        for (const pdId of Object.keys(prev)) {
          const oldOps = prev[pdId];
          const newOps = next[pdId];
          if (!oldOps || !newOps) continue;
          for (const k of Object.keys(oldOps)) {
            if (isDone(oldOps[k]) && newOps[k] !== undefined && !isDone(newOps[k])) newOps[k] = 'Completed';
          }
        }
      }
      this._applyCompletedOpHistory(next);
      this.applyManualOpStatusToMap(next);
    }
    this._pdOpStatusMap = next;
  }

  _applyCompletedOpHistory(map) {
    const hist = this.completedOpHistory || {};
    Object.keys(hist).forEach(pdId => {
      if (!map[pdId]) map[pdId] = {};
      Object.keys(hist[pdId] || {}).forEach(step => { if (hist[pdId][step]) map[pdId][String(step)] = 'Completed'; });
    });
  }

  // Force-completes every operation of the given PDs (used when a PD is force-closed): recorded in
  // completedOpHistory so it survives reloads and newer Status Overview files. Returns the number of operations.
  forceCompleteOps(pdIds) {
    let marked = 0;
    (pdIds || []).forEach(pdId => {
      const steps = new Set();
      (this.scheduledJobs || []).forEach(j => { if ((j.woId || j.id) === pdId && j.stepNum) steps.add(Number(j.stepNum)); });
      const wo = (this.workOrders || []).find(w => w.id === pdId);
      if (wo) (wo.steps || []).forEach(s => { if (s.stepNum) steps.add(Number(s.stepNum)); });
      const ops = this.pdOpStatusMap && this.pdOpStatusMap[pdId];
      if (ops) Object.keys(ops).forEach(k => { if (/^\d+$/.test(k)) steps.add(Number(k)); });
      ((this.planMaterials || {})[pdId] || []).forEach(r => { if (r.stepNum) steps.add(Number(r.stepNum)); });
      if (steps.size === 0) return;
      if (!this.completedOpHistory) this.completedOpHistory = {};
      const rec = this.completedOpHistory[pdId] || (this.completedOpHistory[pdId] = {});
      steps.forEach(st => { if (!rec[st]) { rec[st] = true; marked++; } });
    });
    if (!this._pdOpStatusMap) this._pdOpStatusMap = {};
    this._applyCompletedOpHistory(this._pdOpStatusMap);
    return marked;
  }

  // Items (item_5) of a project with Description and Quantity Ordered, from the imported Status Overview
  // (Dwg map entries + candidates). The live plan (backlog / board) fills whatever the file does not give.
  // Returns [{ itemCode, description, qty }] sorted by item code.
  // Operations whose status is "Ready to Start", grouped by Work Center (from the Status Overview Dwg map). Each row is one PD at that
  // Work Center with its quantity. Closed / cancelled / finished PDs and operations force-completed by the user are left out.
  // `status` selects another Operation status with the same rules (the PD view label also uses 'active')
  getReadyToStartByWorkCenter(status = 'ready to start') {
    const byWc = new Map();
    const boardIds = new Set((this.scheduledJobs || []).map(j => j.woId || j.id));
    const backlogById = new Map((this.workOrders || []).map(w => [w.id, w]));
    const seen = new Set();
    const wanted = String(status || '').trim().toLowerCase();
    const isReady = (st) => String(st || '').trim().toLowerCase() === wanted;
    const take = (dwg, e) => {
      if (!e || !e.pdId) return;
      const pdId = e.pdId;
      if (this.isPdClosedForPlanning(pdId) || this.isPdAllOpsComplete(pdId)) return;
      const forced = (this.completedOpHistory || {})[pdId] || {};
      (e.operations || []).forEach(op => {
        if (!op || !isReady(op.status) || !op.machine) return;
        if (forced[op.stepNum]) return;
        const wc = String(op.machine).trim();
        const key = `${wc}|${pdId}`;
        if (seen.has(key)) return;
        seen.add(key);
        const wo = backlogById.get(pdId);
        const job = !wo && boardIds.has(pdId) ? (this.scheduledJobs || []).find(j => (j.woId || j.id) === pdId) : null;
        const qty = Number(e.qty ?? (wo && wo.qty) ?? (job && job.qty));
        if (!byWc.has(wc)) byWc.set(wc, []);
        byWc.get(wc).push({
          pdId, dwgNo: dwg, stepNum: op.stepNum, opName: op.name || '',
          description: e.description || (wo && wo.partName) || (job && job.partName) || '',
          project: e.project || (wo && wo.project) || (job && job.project) || '',
          qty: isNaN(qty) ? null : qty,
          where: wo ? 'Backlog' : (boardIds.has(pdId) ? 'Board' : '-')
        });
      });
    };
    Object.keys(this.dwgToPdMap || {}).forEach(dwg => {
      const entry = this.dwgToPdMap[dwg];
      if (!entry) return;
      take(dwg, entry);
      (entry.candidates || []).forEach(c => take(dwg, c));
    });
    byWc.forEach(list => list.sort((a, b) => a.pdId.localeCompare(b.pdId)));
    return byWc;
  }

  // Root PD of a machine Item code inside a project (Status Overview Dwg map, then the live plan)
  getProjectItemRootPd(project, code) {
    const proj = String(project || 'General').trim() || 'General';
    const norm = (p) => String(p || 'General').trim() || 'General';
    const e = (this.dwgToPdMap || {})[code];
    if (e && e.pdId && norm(e.project) === proj) return e.pdId;
    const c = e && (e.candidates || []).find(x => x && x.pdId && norm(x.project) === proj);
    if (c) return c.pdId;
    const wo = (this.workOrders || []).find(w => w.dwgNo === code && norm(w.project) === proj);
    if (wo) return wo.id;
    const j = (this.scheduledJobs || []).find(x => x.dwgNo === code && norm(x.project) === proj);
    return j ? (j.woId || j.id) : null;
  }

  // Plan to set the Priority of PDs (Board + Backlog) to the integer Priority NO of the Summary Project Order file,
  // only for Projects that have Active rows there (Closed rows are ignored). A project with a single Priority gets it
  // on all its PDs; a project with several (e.g. SO2600006 P11-P49) gives each PD the Priority of the range holding it,
  // PDs outside every range are left alone. Fractions are dropped (1.1 -> 1). Nothing is changed here.
  getSummaryPriorityPlan() {
    const sum = this.projectPrioritySummary || {};
    const norm = (p) => String(p || 'General').trim() || 'General';
    const num = (id) => parseInt(String(id).replace(/\D/g, ''), 10);
    const plan = [];
    Object.keys(sum).forEach(proj => {
      if (!/[A-Za-z]/.test(proj)) return; // "0" = rows without a project
      const active = (sum[proj] || []).filter(e => String(e.status).trim().toLowerCase() === 'active')
        .map(e => ({ pri: Math.floor(Number(e.priority)), a: num(e.start), b: num(e.end) }));
      if (active.length === 0) return;
      const ints = [...new Set(active.map(e => e.pri))];
      const jobs = (this.scheduledJobs || []).filter(j => norm(j.project) === proj);
      const wos = (this.workOrders || []).filter(w => norm(w.project) === proj);
      const targetOf = (pdId) => {
        if (ints.length === 1) return ints[0];
        const n = num(pdId);
        const hits = active.filter(e => n >= e.a && n <= e.b).map(e => e.pri);
        return hits.length ? Math.min(...hits) : null;
      };
      const change = { project: proj, priorities: ints.sort((x, y) => x - y), jobs: [], wos: [], pdIds: new Set(), total: new Set(), unmatched: 0 };
      const seen = new Set();
      const visit = (obj, id, list) => {
        change.total.add(id);
        const t = targetOf(id);
        if (t === null) { if (!seen.has(id)) { seen.add(id); change.unmatched++; } return; }
        if (String(obj.priority) !== String(t)) { list.push({ obj, to: String(t) }); change.pdIds.add(id); }
      };
      jobs.forEach(j => visit(j, j.woId || j.id, change.jobs));
      wos.forEach(w => visit(w, w.id, change.wos));
      if (change.total.size > 0) plan.push(change);
    });
    return plan.sort((a, b) => a.priorities[0] - b.priorities[0]);
  }

  // Priority + PD range(s) of a machine from the Summary Project Order file (state.projectPrioritySummary):
  // the entry whose PD range (Start-End) contains the machine's root PD; lowest Priority wins. null when unknown.
  // The Summary row (Priority + PD range) holding the machine's root PD; lowest range start wins on overlap. null when unknown.
  getProjectItemSummaryEntry(project, code) {
    const proj = String(project || 'General').trim() || 'General';
    const list = (this.projectPrioritySummary || {})[proj];
    if (!list || list.length === 0) return null;
    const pdId = this.getProjectItemRootPd(proj, code);
    const n = pdId ? parseInt(String(pdId).replace(/\D/g, ''), 10) : NaN;
    if (!Number.isFinite(n)) return null;
    return list.find(e => n >= parseInt(e.start.replace(/\D/g, ''), 10) && n <= parseInt(e.end.replace(/\D/g, ''), 10)) || null;
  }

  getProjectItemPriority(project, code) {
    const proj = String(project || 'General').trim() || 'General';
    const list = (this.projectPrioritySummary || {})[proj];
    if (!list || list.length === 0) return null;
    const pdId = this.getProjectItemRootPd(proj, code);
    const n = pdId ? parseInt(String(pdId).replace(/\D/g, ''), 10) : NaN;
    if (!Number.isFinite(n)) return null;
    const hit = list.find(e => n >= parseInt(e.start.replace(/\D/g, ''), 10) && n <= parseInt(e.end.replace(/\D/g, ''), 10));
    if (!hit) return null;
    return { priority: hit.priority, ranges: list.filter(e => e.priority === hit.priority).map(e => `${e.start}-${e.end}`) };
  }

  // Progress of each machine in the project's machine list (Setup รายการเครื่องจักร): the PDs of its assembly set
  // are split by the same status colours as the Assembly tree legend (green done / yellow in production / red waiting).
  getProjectMachineProgress(project) {
    const proj = String(project || 'General').trim() || 'General';
    const norm = (p) => String(p || 'General').trim() || 'General';
    const catalog = new Map(this.getProjectItemCatalog(proj).map(c => [c.itemCode, c]));
    const rootPdFor = (code) => this.getProjectItemRootPd(proj, code);
    return ((this.projectMachineLists || {})[proj] || []).filter(r => r && r.itemCode).map(r => {
      const pdId = rootPdFor(r.itemCode);
      const out = { project: proj, itemCode: r.itemCode, description: (catalog.get(r.itemCode) || {}).description || '', qty: r.qty, targetDate: r.targetDate || '', shipped: r.shipped === true, pdId, total: 0, done: 0, working: 0, waiting: 0, fromSummary: false };
      // Preferred source: the PD range (Start-End) of the machine's row in the Summary Project Order file. Parent / child
      // codes in the assembly tree do not match the real PD allocation 100%, so the range is the more accurate set.
      const hit = this.getProjectItemSummaryEntry(proj, r.itemCode);
      if (hit) {
        const num = (id) => { const m = String(id).match(/\d+/); return m ? parseInt(m[0], 10) : NaN; };
        const a = num(hit.start), b = num(hit.end);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          const ids = [];
          this.getPdProjectIndex().forEach((pj, id) => {
            if (norm(pj) !== proj) return;
            const n = num(id);
            if (n >= a && n <= b) ids.push(id);
          });
          if (ids.length > 0 && this.assemblyTree && typeof this.assemblyTree.buildAssemblyTree === 'function') {
            out.fromSummary = true;
            ids.forEach(id => {
              const node = (this.assemblyTree.buildAssemblyTree(id).allTreeNodes || [])[0];
              out.total++;
              const st = node && node.status;
              if (st === 'released') out.done++;
              else if (st === 'working') out.working++;
              else out.waiting++;
            });
            return out;
          }
        }
      }
      if (pdId && this.assemblyTree && typeof this.assemblyTree.buildAssemblyTree === 'function') {
        const { allTreeNodes } = this.assemblyTree.buildAssemblyTree(pdId);
        (allTreeNodes || []).filter(n => !n.isRawMat).forEach(n => {
          out.total++;
          if (n.status === 'released') out.done++;
          else if (n.status === 'working') out.working++;
          else out.waiting++;
        });
      }
      return out;
    });
  }

  getProjectItemCatalog(project) {
    const proj = String(project || 'General').trim() || 'General';
    const items = new Map();
    const add = (itemCode, description, qty) => {
      const code = String(itemCode || '').trim();
      if (!code) return;
      const cur = items.get(code) || { itemCode: code, description: '', qty: null };
      if (!cur.description && description) cur.description = String(description).trim();
      if ((cur.qty === null || cur.qty === undefined) && qty !== null && qty !== undefined && qty !== '') cur.qty = Number(qty);
      items.set(code, cur);
    };
    const norm = (p) => String(p || 'General').trim() || 'General';
    Object.keys(this.dwgToPdMap || {}).forEach(code => {
      const e = this.dwgToPdMap[code];
      if (!e) return;
      if (norm(e.project) === proj && e.project) add(code, e.description, e.qty);
      (e.candidates || []).forEach(c => { if (c && c.project && norm(c.project) === proj) add(code, c.description, c.qty); });
    });
    (this.workOrders || []).forEach(w => { if (norm(w.project) === proj && w.dwgNo) add(w.dwgNo, w.partName, w.qty); });
    (this.scheduledJobs || []).forEach(j => { if (norm(j.project) === proj && j.dwgNo) add(j.dwgNo, j.partName, j.qty); });
    return [...items.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  }

  // Fill the Dwg No of Backlog / Board PDs that have none, from the imported Status Overview (item_5).
  // Only blank dwgNo values are written: Priority, project and every other field stay as they are in the app.
  // A PD listed under more than one item code is ambiguous and is left blank.
  fillBlankDwgNoFromOverview() {
    const blank = [...(this.workOrders || []), ...(this.scheduledJobs || [])].filter(x => !String(x.dwgNo || '').trim());
    if (blank.length === 0) return [];
    const dwgOf = new Map(); // PD -> item code, or null when ambiguous
    Object.entries(this.dwgToPdMap || {}).forEach(([dwg, entry]) => {
      if (!entry) return;
      const list = entry.candidates && entry.candidates.length ? entry.candidates : [entry];
      list.forEach(c => {
        if (!c || !c.pdId) return;
        dwgOf.set(c.pdId, dwgOf.has(c.pdId) && dwgOf.get(c.pdId) !== dwg ? null : dwg);
      });
    });
    const filled = new Set();
    blank.forEach(x => {
      const pdId = x.woId || x.id;
      const dwg = dwgOf.get(pdId);
      if (!dwg) return;
      x.dwgNo = dwg;
      filled.add(pdId);
    });
    return [...filled];
  }

  // PD -> project (SO) for every PD of the imported Status Overview (Dwg map entries + candidates), completed with
  // the live plan (backlog / board) for PDs the Dwg map does not know.
  getPdProjectIndex() {
    if (this._pdProjectIndexRef === this.dwgToPdMap && this._pdProjectIndex && this._pdProjectIndexJobs === (this.scheduledJobs || []).length + ':' + (this.workOrders || []).length) {
      return this._pdProjectIndex;
    }
    const idx = new Map();
    Object.values(this.dwgToPdMap || {}).forEach(entry => {
      if (!entry) return;
      if (entry.pdId && entry.project) idx.set(entry.pdId, entry.project);
      (entry.candidates || []).forEach(c => { if (c && c.pdId && c.project) idx.set(c.pdId, c.project); });
    });
    (this.workOrders || []).forEach(w => { if (w.id && !idx.has(w.id)) idx.set(w.id, w.project || 'General'); });
    (this.scheduledJobs || []).forEach(j => { const id = j.woId || j.id; if (id && !idx.has(id)) idx.set(id, j.project || 'General'); });
    this._pdProjectIndexRef = this.dwgToPdMap;
    this._pdProjectIndexJobs = (this.scheduledJobs || []).length + ':' + (this.workOrders || []).length;
    this._pdProjectIndex = idx;
    return idx;
  }

  // Overview of the given projects (SO): PD totals, Assembly vs other PDs, Order Status split and PDs waiting for Mat.
  // "Assembly" = a PD that has child PDs (14-char sub-assembly materials); everything else is a part PD.
  buildProjectSummary(projectKeys) {
    const wanted = new Set((projectKeys || []).map(p => String(p || 'General').trim() || 'General'));
    const idx = this.getPdProjectIndex();
    const boardIds = new Set((this.scheduledJobs || []).map(j => j.woId || j.id));
    const backlogIds = new Set((this.workOrders || []).map(w => w.id));
    const blank = () => ({ total: 0, allComplete: 0, board: 0, backlog: 0, backlogMatNotReady: 0, backlogWaitChild: 0, backlogBoth: 0, backlogReady: 0, inCompletedList: 0, other: 0, cancelled: 0, opTypes: { dec: 0, ded: 0, part: 0, unknown: 0 }, wcHours: {}, pie: { complete: 0, board: 0, backlog: 0, completedList: 0, other: 0, cancelled: 0 }, ids: { board: [], backlog: [], matNotReady: [], waitChild: [], both: [], ready: [], inCompletedList: [], other: [], cancelled: [] } });
    const perProject = new Map();
    const overall = blank();
    idx.forEach((proj, pdId) => {
      const key = String(proj || 'General').trim() || 'General';
      if (!wanted.has(key)) return;
      const bucket = perProject.get(key) || perProject.set(key, blank()).get(key);
      const both = (fn) => [bucket, overall].forEach(fn);
      both(b => { b.total++; });
      // PD type by the Work Centers of its Operations: only DEC001 / only DED001 / anything else = Part production
      const wcSet = new Set(Object.keys((this.pdOpStatusMap || {})[pdId] || {}).filter(k => !/^\d+$/.test(k)).map(k => String(k).trim().toUpperCase()));
      if (wcSet.size === 0) {
        const woX = (this.workOrders || []).find(w => w.id === pdId);
        ((woX && woX.steps) || []).forEach(st => { if (st.machine) wcSet.add(String(st.machine).trim().split(/[\s-]+/)[0].toUpperCase()); });
        (this.scheduledJobs || []).forEach(j => { if ((j.woId || j.id) === pdId && j.machine) wcSet.add(String(j.machine).trim().split(/[\s-]+/)[0].toUpperCase()); });
      }
      const typeKey = wcSet.size === 0 ? 'unknown' : (wcSet.size === 1 && wcSet.has('DEC001')) ? 'dec' : (wcSet.size === 1 && wcSet.has('DED001')) ? 'ded' : 'part';
      both(b => { b.opTypes[typeKey]++; });
      const allComplete = this.isPdAllOpsComplete(pdId);
      if (allComplete) both(b => { b.allComplete++; });
      const onBoard = boardIds.has(pdId);
      const wo = backlogIds.has(pdId) ? (this.workOrders || []).find(w => w.id === pdId) : null;
      if (onBoard) both(b => { b.board++; b.ids.board.push(pdId); });
      if (wo && !onBoard) {
        both(b => { b.backlog++; b.ids.backlog.push(pdId); });
        const op1 = Math.min(...((wo.steps || []).map(st => Number(st.stepNum) || 10)));
        const mats = (wo.steps || []).length > 0 ? (this.getStepMaterialsList(pdId, op1) || []) : [];
        const matNot = mats.some(m => m.status && m.status.tone === 'notready');
        const waitChild = this.isPdBlockedByChildren(pdId);
        // The three Backlog sub-groups are mutually exclusive so they add up to the Backlog total
        if (matNot && waitChild) both(b => { b.backlogBoth++; b.ids.both.push(pdId); });
        else if (matNot) both(b => { b.backlogMatNotReady++; b.ids.matNotReady.push(pdId); });
        else if (waitChild) both(b => { b.backlogWaitChild++; b.ids.waitChild.push(pdId); });
        else both(b => { b.backlogReady++; b.ids.ready.push(pdId); });
      }
      // Exclusive split of the total for the pie chart (every PD lands in exactly one slice):
      // all Operations Complete > on the Board > in the Backlog > in the completed list > other
      const cancelled = this.isPdCancelled(pdId);
      const pieKey = cancelled ? 'cancelled' : allComplete ? 'complete' : onBoard ? 'board' : wo ? 'backlog' : this.isPdInCompletedHistory(pdId) ? 'completedList' : 'other';
      both(b => { b.pie[pieKey]++; });
      // Not all-ops-complete in the Status Overview and neither on the Board nor in the Backlog: it was
      // closed into the "Production Order ที่ผลิตเสร็จแล้ว" list, otherwise it simply is not imported yet
      if (cancelled) both(b => { b.cancelled++; b.ids.cancelled.push(pdId); });
      else if (!allComplete && !onBoard && !wo) {
        if (this.isPdInCompletedHistory(pdId)) both(b => { b.inCompletedList++; b.ids.inCompletedList.push(pdId); });
        else both(b => { b.other++; b.ids.other.push(pdId); });
      }
    });
    // Planned hours (Est) per Work Center for the PDs in the plan: Board tasks + Backlog steps of the selected projects
    const addHours = (proj, machine, hours) => {
      const key = String(proj || 'General').trim() || 'General';
      const b = perProject.get(key);
      if (!b || !machine || !(hours > 0)) return;
      const wc = String(machine).trim();
      [b, overall].forEach(x => { x.wcHours[wc] = (x.wcHours[wc] || 0) + hours; });
    };
    (this.scheduledJobs || []).forEach(j => addHours(j.project, j.machine, Number(j.estHours) || 0));
    (this.workOrders || []).forEach(w => (w.steps || []).forEach(st => addHours(w.project, st.machine, Number(st.estHours) || 0)));
    return { overall, perProject: [...perProject.entries()].map(([project, v]) => ({ project, ...v })).sort((a, b) => b.total - a.total || a.project.localeCompare(b.project)) };
  }

  // True when every operation of the PD is Completed in the imported Status Overview (numeric step keys of
  // pdOpStatusMap; work-center keys are duplicates of the same steps and are ignored).
  isPdAllOpsComplete(pdId) {
    const ops = this.pdOpStatusMap && this.pdOpStatusMap[pdId];
    if (!ops) return false;
    let steps = 0;
    for (const k of Object.keys(ops)) {
      if (!/^\d+$/.test(k)) continue;
      steps++;
      const st = String(ops[k] || '').trim().toLowerCase();
      if (st !== 'completed' && st !== 'complete') return false;
    }
    return steps > 0;
  }

  // PD ids present in the imported Status Overview (pdOpStatusMap) that are missing from both the Board
  // (scheduledJobs) and the Backlog (workOrders), and are not otherwise accounted for (all ops already
  // Completed, cancelled, or closed) - i.e. PDs that fell through the cracks of a previous import and should
  // be pulled into the Backlog. Used to auto top-up the Backlog on every Status Overview sync.
  getMissingOverviewPdIds() {
    const opMap = this.pdOpStatusMap || {};
    const onBoard = new Set((this.scheduledJobs || []).map(j => j.woId || j.id));
    const inBacklog = new Set((this.workOrders || []).map(w => w.id));
    const missing = [];
    Object.keys(opMap).forEach(pdId => {
      if (onBoard.has(pdId) || inBacklog.has(pdId)) return;
      if (this.isPdAllOpsComplete(pdId)) return;
      if (this.isPdCancelled(pdId)) return;
      if (this.isPdClosedForPlanning(pdId)) return;
      missing.push(pdId);
    });
    return missing;
  }

  // Order Status of a PD as imported from the Status Overview: completed-PD list first, then the
  // "Plan + Mat" rows (PD level, present even when the PD is missing from the Data sheet's Dwg map),
  // then the Data sheet entries. Returns '' when the PD is unknown.
  getPdOrderStatus(pdId) {
    if (!pdId) return '';
    if (typeof this.isPdInCompletedHistory === 'function' && this.isPdInCompletedHistory(pdId)) return 'Closed';
    // Rule: every operation Completed -> the Production Order is Closed automatically
    if (this.isPdAllOpsComplete(pdId)) return 'Closed';
    const rows = (this.planMaterials || {})[pdId];
    if (Array.isArray(rows)) {
      const statuses = rows.map(r => String(r.orderStatus || '').trim()).filter(Boolean);
      if (statuses.length > 0) return statuses.find(st => st.toLowerCase() === 'closed') || statuses[0];
    }
    const map = this.dwgToPdMap || {};
    for (const dwg of Object.keys(map)) {
      if (map[dwg] && map[dwg].pdId === pdId && map[dwg].orderStatus) return String(map[dwg].orderStatus).trim();
    }
    return '';
  }

  // Display-ready { label, color } for a PD's Production Order status: user-cancelled ("ยกเลิกการผลิต")
  // takes priority, then the raw imported Order Status (Created/Released/Printed/Active/Closed) mapped to a
  // Thai label + colour. Returns null when there is nothing to show (unknown PD, no status yet).
  getPdOrderStatusDisplay(pdId) {
    if (!pdId) return null;
    if (this.isPdCancelled(pdId)) return { label: 'ยกเลิกการผลิต', color: '#dc2626' };
    const raw = String(this.getPdOrderStatus(pdId) || '').trim();
    if (!raw) return null;
    const STYLES = {
      created: { label: 'Created (สร้างใบสั่ง)', color: '#64748b' },
      released: { label: 'Released (ปล่อยงาน)', color: '#0284c7' },
      printed: { label: 'Printed (พิมพ์ใบสั่งแล้ว)', color: '#b45309' },
      active: { label: 'Active (กำลังผลิต)', color: '#0891b2' },
      closed: { label: 'Closed (ปิดงาน)', color: '#15803d' }
    };
    return STYLES[raw.toLowerCase()] || { label: raw, color: '#64748b' };
  }

  // Project / SO of a PD as known by the live plan (backlog or board); '' when unknown.
  _pdProject(pdId) {
    const wo = (this.workOrders || []).find(w => w.id === pdId);
    const job = wo ? null : (this.scheduledJobs || []).find(j => (j.woId || j.id) === pdId);
    return String((wo && wo.project) || (job && job.project) || '').trim();
  }

  // A Dwg can belong to several PDs. For a given parent PD, the child is the PD of that Dwg numbered closest AFTER
  // the parent (same SO preferred, within 500 PD numbers); otherwise the map's default PD is used.
  // PD that makes `matCode` for a parent PD. A drawing can have several PDs (older jobs, other orders), so this uses
  // the same pick as the PD detail window: the closest PD numbered after the parent.
  getChildPdIdForMat(matCode, parentPdId) {
    return this._pickChildCandidate(this.dwgToPdMap ? this.dwgToPdMap[matCode] : null, parentPdId)?.pdId;
  }

  // A parent PD with a Plan + Mat BOM has exactly the child PDs that BOM lists. This is that set: the PD each
  // BOM line resolves to (same pick as the PD detail window), a BOM line that is itself a PD id, and - when the
  // Status Overview does not know the code - the first live PD with that drawing number.
  getBomChildSet(parentPdId) {
    const key = [this.planMaterials, this.dwgToPdMap, (this.scheduledJobs || []).length, (this.workOrders || []).length];
    if (!this._bomChildCache || this._bomChildCacheKey.some((v, i) => v !== key[i])) {
      this._bomChildCache = new Map();
      this._bomChildCacheKey = key;
      this._dwgFirstPd = null;
    }
    let set = this._bomChildCache.get(parentPdId);
    if (set) return set;
    set = new Set();
    const mats = this.planMaterials ? this.planMaterials[parentPdId] : null;
    (Array.isArray(mats) ? mats : []).forEach(m => {
      const code = String(m.mat || '').trim();
      if (!code) return;
      const picked = this.getChildPdIdForMat(code, parentPdId);
      if (picked) { set.add(picked); return; }
      set.add(code);
      if (!this._dwgFirstPd) {
        this._dwgFirstPd = new Map();
        (this.scheduledJobs || []).forEach(j => { const d = j.dwgNo && j.dwgNo.trim(); if (d && j.woId && !this._dwgFirstPd.has(d)) this._dwgFirstPd.set(d, j.woId); });
        (this.workOrders || []).forEach(w => { const d = w.dwgNo && w.dwgNo.trim(); if (d && w.id && !this._dwgFirstPd.has(d)) this._dwgFirstPd.set(d, w.id); });
      }
      if (this._dwgFirstPd.has(code)) set.add(this._dwgFirstPd.get(code));
    });
    this._bomChildCache.set(parentPdId, set);
    return set;
  }

  hasBom(parentPdId) {
    const mats = this.planMaterials ? this.planMaterials[parentPdId] : null;
    return Array.isArray(mats) && mats.length > 0;
  }

  // True when an assembly link makes `childPdId` a child of `parentPdId` although the parent's BOM does not list it
  // (a guess from part names, or a link to an older PD of the same drawing). Parents without a BOM keep all their
  // links, and so do links drawn by hand on the Board (flagged manual).
  isLinkOutsideBom(parentPdId, childPdId, link = null) {
    if (link && link.manual) return false;
    if (!parentPdId || !childPdId || childPdId === parentPdId || !this.hasBom(parentPdId)) return false;
    if (String(childPdId).startsWith(parentPdId + '-')) return false;
    return !this.getBomChildSet(parentPdId).has(childPdId);
  }

  // Dwg-map entry of one specific PD (its own Order Status / operations) when the drawing has several PDs
  getDwgInfoForPd(dwgNo, pdId) {
    const e = this.dwgToPdMap ? this.dwgToPdMap[dwgNo] : null;
    if (!e || !pdId || e.pdId === pdId) return e;
    const c = (e.candidates || []).find(x => x && x.pdId === pdId);
    return c ? { ...e, ...c } : e;
  }

  _pickChildCandidate(info, parentPdId) {
    const cands = info && info.candidates;
    if (!Array.isArray(cands) || cands.length < 2 || !parentPdId) return info;
    const num = (id) => { const m = String(id || '').match(/\d+/); return m ? parseInt(m[0], 10) : NaN; };
    const pNum = num(parentPdId);
    if (isNaN(pNum)) return info;
    const parentProject = this._pdProject(parentPdId);
    // The PD made for this parent is the one nearest its number: the closest one after it (within 500), else the
    // closest one before it (a child PD is often released before its parent; older PDs of the same drawing are
    // far away and belong to earlier jobs).
    const closest = (sameProjectOnly, after) => {
      let best = null;
      let bestDiff = Infinity;
      cands.forEach(c => {
        const d = after ? num(c.pdId) - pNum : pNum - num(c.pdId);
        if (!(d > 0) || d > (after ? 500 : 1000) || c.pdId === parentPdId) return;
        if (sameProjectOnly && String(c.project || '').trim() !== parentProject) return;
        if (d < bestDiff) { best = c; bestDiff = d; }
      });
      return best;
    };
    const best = (parentProject && closest(true, true)) || closest(false, true) || (parentProject && closest(true, false)) || closest(false, false);
    if (!best) return info;
    return { pdId: best.pdId, orderStatus: best.orderStatus, project: best.project, operations: best.operations, candidates: cands };
  }

  // PD ranges (Start-End) of the Priorities ticked in the Priority filter (right panel), from the Summary Project Order
  // (Active rows of the Projects ticked in the Project filter). Returns null when the Summary is not loaded or nothing
  // is ticked / matches, so callers can fall back to "no range limit".
  getPriorityFilterPdRanges() {
    const sum = this.projectPrioritySummary;
    if (!sum) return null;
    const num = (id) => { const m = String(id).match(/\d+/); return m ? parseInt(m[0], 10) : NaN; };
    const ticked = new Set(Object.keys(this.activePriorities || {}).filter(k => this.activePriorities[k] !== false && /^\d+$/.test(String(k).trim())).map(k => Number(k)));
    if (ticked.size === 0) return null;
    const ranges = [];
    Object.keys(sum).forEach(proj => {
      if ((this.activeProjects || {})[proj] === false) return;
      (sum[proj] || []).forEach(e => {
        if (String(e.status).trim().toLowerCase() !== 'active' || !ticked.has(Math.floor(Number(e.priority)))) return;
        const a = num(e.start), b = num(e.end);
        if (Number.isFinite(a) && Number.isFinite(b)) ranges.push({ a, b, priority: Math.floor(Number(e.priority)) });
      });
    });
    return ranges.length ? ranges : null;
  }

  // True when a child PD must NOT be shown under its parent: the parent PD sits inside a PD range (Start-End) of the
  // Summary Project Order file and the child PD number is outside every range of that same Priority. Parent / child
  // codes in Plan + Mat do not match the real PD allocation 100%, so the Summary range decides. False when unknown.
  isChildOutsideParentSummaryRange(parentPdId, childPdId) {
    const sum = this.projectPrioritySummary;
    if (!sum || !parentPdId || !childPdId) return false;
    // Every child PD the parent's BOM lists is shown, whatever its PD number (Assembly Level 1 = all BOM items)
    if (this.hasBom(parentPdId) && this.getBomChildSet(parentPdId).has(childPdId)) return false;
    const num = (id) => { const m = String(id).match(/\d+/); return m ? parseInt(m[0], 10) : NaN; };
    const pn = num(parentPdId), cn = num(childPdId);
    if (!Number.isFinite(pn) || !Number.isFinite(cn)) return false;
    const proj = this.getPdProjectIndex().get(parentPdId);
    const list = proj && sum[proj];
    if (!list || list.length === 0) return false;
    const inR = (e, n) => n >= num(e.start) && n <= num(e.end);
    const hit = list.find(e => inR(e, pn));
    if (!hit) return false;
    return !list.filter(e => e.priority === hit.priority).some(e => inR(e, cn));
  }

  // Same check for a Plan + Mat row: only 14-char codes (child PDs) are ever hidden; raw materials always stay.
  isMatRowOutsideParentSummaryRange(parentPdId, matCode) {
    const code = String(matCode || '').trim();
    if (code.length !== 14 || !this.projectPrioritySummary) return false;
    const c = this.getChildPdInfo(code, parentPdId);
    if (!c || !c.found || c.isRawMat || !c.pdId) return false;
    return this.isChildOutsideParentSummaryRange(parentPdId, c.pdId);
  }

  getChildPdInfo(matCode, parentPdId = null) {
    if (!matCode) return null;
    const trimmedMat = String(matCode).trim();
    if (trimmedMat.length === 10) {
      return {
        found: true,
        isRawMat: true,
        mat: trimmedMat,
        pdId: '📦 วัตถุดิบคลัง',
        status: 'วัตถุดิบคลัง',
        statusLabel: '📦 วัตถุดิบคลัง (Stock)',
        statusColor: '#0284c7',
        isClosed: false,
        pendingOp: 'พร้อมเบิกจ่ายจากคลัง'
      };
    }
    if (trimmedMat.length !== 14) return null;

    // 1. Check in dwgToPdMap (built from Excel Data sheet)
    const info = this._pickChildCandidate(this.dwgToPdMap ? this.dwgToPdMap[trimmedMat] : null, parentPdId);

    // 2. Also check scheduledJobs and workOrders for real-time schedule / status
    const liveJobs = (this.scheduledJobs || []).filter(j => 
      (j.dwgNo && j.dwgNo.trim() === trimmedMat) || j.woId === trimmedMat
    );
    const liveWO = (this.workOrders || []).find(w => 
      (w.dwgNo && w.dwgNo.trim() === trimmedMat) || w.id === trimmedMat
    );

    const childPdId = info ? info.pdId : (liveJobs[0]?.woId || liveWO?.id || null);

    if (!childPdId) {
      return {
        found: false,
        mat: trimmedMat,
        pdId: '-',
        status: 'ไม่พบใบสั่งผลิต',
        statusLabel: 'ไม่พบ PD',
        statusColor: '#94a3b8',
        isClosed: false,
        pendingOp: '-'
      };
    }

    const isCompletedHistory = typeof this.isPdInCompletedHistory === 'function' ? this.isPdInCompletedHistory(childPdId) : false;

    // Operations and status
    const allJobsForPd = (this.scheduledJobs || []).filter(j => j.woId === childPdId);
    const woForPd = (this.workOrders || []).find(w => w.id === childPdId);

    let orderStatus = info?.orderStatus || '';
    if (isCompletedHistory) orderStatus = 'Closed';
    else if (!orderStatus || info?.pdId !== childPdId) {
      // Child PD found only via the live plan/backlog (or not in the Dwg map): ask the imported Status Overview.
      // A PD whose Order Status is Closed shows "Closed" / "เสร็จสิ้น" by default.
      // (other statuses keep the previous Scheduled / Backlog / Active labels)
      const importedStatus = this.getPdOrderStatus(childPdId);
      if (importedStatus && importedStatus.toLowerCase() === 'closed') orderStatus = 'Closed';
    }
    if (!isCompletedHistory && !orderStatus) {
      if (allJobsForPd.length > 0) orderStatus = 'Scheduled';
      else if (woForPd) orderStatus = 'Backlog';
      else orderStatus = 'Active';
    }

    let pendingOps = [];
    let isAllDone = false;

    if (allJobsForPd.length > 0 || woForPd) {
      const allSteps = [
        ...allJobsForPd.map(j => ({
          stepNum: j.stepNum,
          name: j.stepName || j.name || j.machine,
          status: this.getStepOverviewStatus(childPdId, j.stepNum, j.machine, trimmedMat, j),
          machine: j.machine
        })),
        ...(woForPd?.steps || []).map(s => ({
          stepNum: s.stepNum,
          name: s.name || s.machine,
          status: this.getStepOverviewStatus(childPdId, s.stepNum, s.machine, trimmedMat, s),
          machine: s.machine
        }))
      ].sort((a, b) => (a.stepNum || 0) - (b.stepNum || 0));

      const unfinished = allSteps.filter(s => {
        const st = String(s.status || '').toLowerCase();
        return st !== 'completed' && st !== 'complete' && st !== 'closed';
      });
      if (unfinished.length === 0 && allSteps.length > 0) {
        isAllDone = true;
      } else {
        pendingOps = unfinished;
      }
    } else if (info && Array.isArray(info.operations)) {
      const unfinished = info.operations.filter(op => {
        const st = String(op.status || '').toLowerCase();
        return st !== 'completed' && st !== 'closed';
      });
      if (unfinished.length === 0 || String(info.orderStatus).toLowerCase() === 'closed') {
        isAllDone = true;
      } else {
        pendingOps = unfinished;
      }
    }

    if (isAllDone || String(orderStatus).toLowerCase() === 'closed') {
      return {
        found: true,
        mat: trimmedMat,
        pdId: childPdId,
        status: 'Closed',
        statusLabel: '✓ Closed',
        statusColor: '#15803d',
        isClosed: true,
        pendingOp: '✓ เสร็จสิ้น'
      };
    }

    // Determine pending operation string: show ONLY the latest incomplete operation name (e.g. "CNC Laser")
    let pendingOpText = '-';
    if (pendingOps.length > 0) {
      const first = pendingOps[0];
      let opName = first.name || this.workCenters?.[first.machine]?.name || first.machine || 'Operation';
      // Remove any trailing machine code or parenthesis, e.g. " (DEA016)" or "(DEA012)"
      opName = opName.replace(/\s*\([A-Za-z0-9_-]+\)\s*/g, ' ').trim();
      // If opName is just machine code, replace with work center name if available
      if (/^[A-Z]{3}\d{3}/i.test(opName) && this.workCenters?.[opName]?.name) {
        opName = this.workCenters[opName].name;
      }
      pendingOpText = opName;
    }

    let statusColor = '#b45309';
    if (orderStatus === 'Running') statusColor = '#16a34a';
    else if (orderStatus === 'Scheduled') statusColor = '#0284c7';

    return {
      found: true,
      mat: trimmedMat,
      pdId: childPdId,
      status: orderStatus,
      statusLabel: orderStatus,
      statusColor: statusColor,
      isClosed: false,
      pendingOp: pendingOpText
    };
  }

  loadPlanFromFile() {
    if (this.storageSync) {
      this.storageSync.pullFromCloud(true);
      return;
    }

    fetch('/api/plan')
      .then(res => res.json())
      .then(data => {
        if (data && data.scheduledJobs && Array.isArray(data.scheduledJobs)) {
          this.applyPlanData(data);
        }
      })
      .catch(err => {
        const cached = localStorage.getItem('pdplan_cached_plan');
        if (cached) {
          try {
            this.applyPlanData(JSON.parse(cached));
          } catch (e) {}
        }
      });
  }

  savePlanToFile(commitCloud = false) {
    if (this._isLoadingData && !commitCloud) return;
    const payload = this.buildPlanPayload(false);

    // 1. Delegate to StorageSyncManager (in EDIT mode writes to OS Temp folder & local cache; commits to Cloud when commitCloud=true)
    if (this.storageSync) {
      const saving = this.storageSync.pushToCloud(payload, commitCloud, false, commitCloud);
      saving?.catch?.(err => this.storageSync.showToast(`⚠️ บันทึกขึ้น Cloud ไม่สำเร็จ: ${err.message || err}`, 'error'));
      return;
    }

    try {
      const payloadStr = JSON.stringify(payload);
      if (payloadStr.length < 4 * 1024 * 1024) {
        localStorage.setItem('pdplan_cached_plan', payloadStr);
      }
    } catch (e) {}

    // 2. Fallback save to local dev server /api/plan if storageSync is not attached yet
    const isPlanMode = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('PDPLAN_USER_MODE') === 'plan' : false;
    if ((isPlanMode || commitCloud) && typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      const targetUrl = commitCloud ? '/api/plan?commitCloud=1' : '/api/plan?tempOnly=1';
      fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })
      .then(res => {
        if (!res.ok) console.warn('Failed to save Plan to local /api/plan');
      })
      .catch(err => console.warn('Error saving Plan to local /api/plan:', err));
    }
  }
}

Object.assign(CentralState.prototype, manualOpStatusMethods);

// Export a singleton state instance
export const state = new CentralState();
if (typeof window !== 'undefined') {
  window.state = state; // Expose to window for console debugging
}
