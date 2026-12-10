import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ActivityAuditEvent,
  ActivityAuditType,
  AuditSharedFile,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import { trackClientAudit } from '../../services/auditTracker';
import {
  formatISTDateTime,
  getTodayCalendarDate,
  istDay,
} from '../../services/antiCheat';
import {
  OFFICIAL_LOGO_ASPECT_RATIO,
  loadOfficialLogoBytes,
} from '../../assets/officialLogo';
import { SpatialModal } from '../common/SpatialModal';

interface AdminActivityAuditCenterProps {
  currentUser: User;
  activeSessionId?: string;
}

type AuditSubTab =
  | 'overview'
  | 'activity'
  | 'files'
  | 'reports'
  | 'uploads'
  | 'changes'
  | 'security';

type DatePreset = 'ALL' | 'TODAY' | '7D' | '30D' | 'CUSTOM';

const PAGE_SIZE = 25;

const STANDARD_MODULES = [
  'Auth',
  'CRM',
  'Dashboard',
  'Mentor Tracking',
  'Student Directory',
  'Attendance',
  'Upload Center',
  'Campaigns',
  'Cross-Batch',
  'External Leads',
  'Exam Analysis',
  'Reports & Audit',
  'Users & Settings',
];

const ALL_ACTIVITY_TYPES: ActivityAuditType[] = [
  'Login',
  'Logout',
  'Failed Login',
  'Password Change',
  'Permission Change',
  'Account Status',
  'Upload',
  'Import',
  'Download',
  'Share',
  'Replace',
  'Delete',
  'Report Generated',
  'Add',
  'Edit',
  'Restore',
  'Bulk Update',
  'Security Alert',
];

function shiftISTCalendarDate(baseYmd: string, deltaDays: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number);
  if (!y || !m || !d) return baseYmd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatShortDayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
  });
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getInitials(name?: string): string {
  const parts = String(name || 'CR')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CR';
  return parts
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function getTypeBadgeClass(type: ActivityAuditType): string {
  switch (type) {
    case 'Login':
    case 'Add':
    case 'Report Generated':
      return 'bg-blue-50 text-[#3657bd] border-blue-200';
    case 'Upload':
    case 'Import':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'Download':
    case 'Edit':
    case 'Bulk Update':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'Share':
    case 'Restore':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'Replace':
    case 'Password Change':
    case 'Permission Change':
    case 'Account Status':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Delete':
    case 'Failed Login':
    case 'Security Alert':
      return 'bg-rose-50 text-[#c33e50] border-rose-200';
    case 'Logout':
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

function StatusBadge({ status }: { status: 'Success' | 'Failed' }) {
  return status === 'Success' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f6ef] text-[#16865b] px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap">
      <CheckCircle2 className="w-3 h-3" />
      Success
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#ffedef] text-[#c33e50] px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap">
      <AlertTriangle className="w-3 h-3" />
      Failed
    </span>
  );
}

export const AdminActivityAuditCenter: React.FC<AdminActivityAuditCenterProps> = ({
  currentUser,
  activeSessionId,
}) => {
  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';

  const [subTab, setSubTab] = useState<AuditSubTab>('overview');
  const [events, setEvents] = useState<ActivityAuditEvent[]>(() =>
    crmDb.getActivityAuditLogs(currentUser.role)
  );
  const [sharedFiles, setSharedFiles] = useState<AuditSharedFile[]>(() =>
    crmDb.getAuditSharedFiles(currentUser)
  );
  const [staffUsers, setStaffUsers] = useState<User[]>(() => crmDb.getUsers());

  // Common Filters
  const [datePreset, setDatePreset] = useState<DatePreset>('ALL');
  const [customFromDate, setCustomFromDate] = useState<string>('');
  const [customToDate, setCustomToDate] = useState<string>('');
  const [userFilter, setUserFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Success' | 'Failed'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  // Modals & Inline Actions
  const [detailEvent, setDetailEvent] = useState<ActivityAuditEvent | null>(null);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareFileName, setShareFileName] = useState('');
  const [shareSourceModule, setShareSourceModule] = useState('Reports & Audit');
  const [shareFormat, setShareFormat] = useState<'PDF' | 'Excel' | 'CSV' | 'JSON'>('Excel');
  const [shareRecipientId, setShareRecipientId] = useState('');
  const [shareNote, setShareNote] = useState('');
  const [shareFileContent, setShareFileContent] = useState('');
  const [shareFileSize, setShareFileSize] = useState<number | undefined>(undefined);
  const [sharingInProgress, setSharingInProgress] = useState(false);
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setBannerNotice({ text, type });
    setTimeout(() => setBannerNotice(null), 4000);
  };

  useEffect(() => {
    const syncState = () => {
      setEvents(crmDb.getActivityAuditLogs(currentUser.role));
      setSharedFiles(crmDb.getAuditSharedFiles(currentUser));
      setStaffUsers(crmDb.getUsers());
    };
    syncState();
    const unsub = crmDb.subscribe(syncState);
    return () => {
      unsub();
    };
  }, [currentUser.id, currentUser.role]);

  useEffect(() => {
    setPage(1);
  }, [
    subTab,
    datePreset,
    customFromDate,
    customToDate,
    userFilter,
    roleFilter,
    moduleFilter,
    typeFilter,
    statusFilter,
    searchQuery,
  ]);

  const todayIST = getTodayCalendarDate();

  const resolvedDateRange = useMemo(() => {
    if (datePreset === 'TODAY') {
      return { from: todayIST, to: todayIST };
    }
    if (datePreset === '7D') {
      return { from: shiftISTCalendarDate(todayIST, -6), to: todayIST };
    }
    if (datePreset === '30D') {
      return { from: shiftISTCalendarDate(todayIST, -29), to: todayIST };
    }
    if (datePreset === 'CUSTOM') {
      return {
        from: customFromDate || undefined,
        to: customToDate || undefined,
      };
    }
    return { from: undefined, to: undefined };
  }, [datePreset, todayIST, customFromDate, customToDate]);

  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    staffUsers.forEach((u) => {
      if (u.name) map.set(u.name, u.name);
    });
    events.forEach((e) => {
      if (e.userName) map.set(e.userName, e.userName);
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [staffUsers, events]);

  const moduleOptions = useMemo(() => {
    const set = new Set<string>(STANDARD_MODULES);
    events.forEach((e) => {
      if (e.module) set.add(e.module);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      const evDay = istDay(ev.timestamp);
      if (resolvedDateRange.from && evDay < resolvedDateRange.from) return false;
      if (resolvedDateRange.to && evDay > resolvedDateRange.to) return false;
      if (userFilter !== 'ALL' && ev.userName !== userFilter) return false;
      if (roleFilter !== 'ALL' && ev.userRole !== roleFilter) return false;
      if (moduleFilter !== 'ALL' && ev.module !== moduleFilter) return false;
      if (typeFilter !== 'ALL' && ev.activityType !== typeFilter) return false;
      if (statusFilter !== 'ALL' && ev.status !== statusFilter) return false;

      if (q) {
        const haystack = [
          ev.id,
          ev.userName,
          ev.userRole,
          ev.activityType,
          ev.module,
          ev.description,
          ev.status,
          ev.fileName,
          ev.reportName,
          ev.recipient,
          ev.recordId,
          ev.fieldName,
          ev.previousValue,
          ev.newValue,
          isSuperAdmin ? ev.ipAddress : '',
          ev.device,
          ev.browser,
          ev.filtersUsed,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    events,
    resolvedDateRange,
    userFilter,
    roleFilter,
    moduleFilter,
    typeFilter,
    statusFilter,
    searchQuery,
    isSuperAdmin,
  ]);

  const fileAuditEvents = useMemo(
    () =>
      filteredEvents.filter(
        (e) =>
          ['Upload', 'Import', 'Download', 'Share', 'Replace', 'Delete'].includes(
            e.activityType
          ) ||
          (e.activityType === 'Report Generated' && Boolean(e.fileName))
      ),
    [filteredEvents]
  );

  const reportHistoryEvents = useMemo(
    () =>
      filteredEvents.filter(
        (e) =>
          e.activityType === 'Report Generated' ||
          (e.activityType === 'Download' && Boolean(e.reportName))
      ),
    [filteredEvents]
  );

  const uploadHistoryEvents = useMemo(
    () =>
      filteredEvents.filter(
        (e) => e.activityType === 'Upload' || e.activityType === 'Import'
      ),
    [filteredEvents]
  );

  const dataChangeEvents = useMemo(
    () =>
      filteredEvents.filter((e) =>
        ['Add', 'Edit', 'Delete', 'Restore', 'Bulk Update'].includes(e.activityType)
      ),
    [filteredEvents]
  );

  const securityEvents = useMemo(
    () =>
      filteredEvents.filter((e) =>
        [
          'Login',
          'Logout',
          'Failed Login',
          'Password Change',
          'Permission Change',
          'Account Status',
          'Security Alert',
          'Restore',
        ].includes(e.activityType)
      ),
    [filteredEvents]
  );

  const currentTabEvents = useMemo(() => {
    switch (subTab) {
      case 'activity':
        return filteredEvents;
      case 'files':
        return fileAuditEvents;
      case 'reports':
        return reportHistoryEvents;
      case 'uploads':
        return uploadHistoryEvents;
      case 'changes':
        return dataChangeEvents;
      case 'security':
        return securityEvents;
      case 'overview':
      default:
        return filteredEvents;
    }
  }, [
    subTab,
    filteredEvents,
    fileAuditEvents,
    reportHistoryEvents,
    uploadHistoryEvents,
    dataChangeEvents,
    securityEvents,
  ]);

  const totalPages = Math.max(1, Math.ceil(currentTabEvents.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => currentTabEvents.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [currentTabEvents, safePage]
  );

  // Dashboard KPI Calculations from genuine recorded events
  const kpiStats = useMemo(() => {
    const todayEvents = filteredEvents.filter((e) => istDay(e.timestamp) === todayIST);
    const loginEventsToday = todayEvents.filter(
      (e) => e.activityType === 'Login' || e.activityType === 'Failed Login'
    );
    const totalLoginEvents = filteredEvents.filter(
      (e) => e.activityType === 'Login' || e.activityType === 'Failed Login'
    );
    const loginSuccessToday = loginEventsToday.filter(
      (e) => e.activityType === 'Login' && e.status === 'Success'
    ).length;
    const loginFailedToday = loginEventsToday.filter(
      (e) => e.activityType === 'Failed Login' || e.status === 'Failed'
    ).length;

    const uploadEvents = filteredEvents.filter(
      (e) => e.activityType === 'Upload' || e.activityType === 'Import'
    );
    const uploadsSuccess = uploadEvents.filter((e) => e.status === 'Success').length;
    const uploadsFailed = uploadEvents.filter((e) => e.status === 'Failed').length;

    const downloads = filteredEvents.filter((e) => e.activityType === 'Download');
    const downloadsToday = downloads.filter((e) => istDay(e.timestamp) === todayIST).length;

    const shared = filteredEvents.filter((e) => e.activityType === 'Share');

    const reports = filteredEvents.filter((e) => e.activityType === 'Report Generated');
    const pdfReports = reports.filter((e) => e.format === 'PDF').length;
    const spreadsheetReports = reports.filter(
      (e) => e.format === 'Excel' || e.format === 'CSV'
    ).length;

    const dataMods = filteredEvents.filter((e) =>
      ['Add', 'Edit', 'Delete', 'Restore', 'Bulk Update'].includes(e.activityType)
    );

    const failed = filteredEvents.filter((e) => e.status === 'Failed');

    return {
      total: filteredEvents.length,
      today: todayEvents.length,
      loginsToday: loginEventsToday.length,
      totalLogins: totalLoginEvents.length,
      loginSuccessToday,
      loginFailedToday,
      uploads: uploadEvents.length,
      uploadsSuccess,
      uploadsFailed,
      downloads: downloads.length,
      downloadsToday,
      shared: shared.length,
      reports: reports.length,
      pdfReports,
      spreadsheetReports,
      dataMods: dataMods.length,
      failed: failed.length,
    };
  }, [filteredEvents, todayIST]);

  // Real 7-day Activity Trend computed in IST
  const trendBars = useMemo(() => {
    const days: { ymd: string; label: string; count: number; failedCount: number }[] = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const ymd = shiftISTCalendarDate(todayIST, offset);
      const dayEvents = filteredEvents.filter((e) => istDay(e.timestamp) === ymd);
      days.push({
        ymd,
        label: formatShortDayLabel(ymd),
        count: dayEvents.length,
        failedCount: dayEvents.filter((e) => e.status === 'Failed').length,
      });
    }
    const maxCount = Math.max(1, ...days.map((d) => d.count));
    return days.map((d) => ({
      ...d,
      heightPct: d.count === 0 ? 4 : Math.max(12, Math.round((d.count / maxCount) * 100)),
    }));
  }, [filteredEvents, todayIST]);

  const activeFiltersSummary = useMemo(() => {
    const parts: string[] = [];
    if (datePreset !== 'ALL') {
      parts.push(
        datePreset === 'CUSTOM'
          ? `Dates: ${customFromDate || '...'} to ${customToDate || '...'}`
          : `Range: ${datePreset}`
      );
    }
    if (userFilter !== 'ALL') parts.push(`User: ${userFilter}`);
    if (roleFilter !== 'ALL') parts.push(`Role: ${roleFilter}`);
    if (moduleFilter !== 'ALL') parts.push(`Module: ${moduleFilter}`);
    if (typeFilter !== 'ALL') parts.push(`Type: ${typeFilter}`);
    if (statusFilter !== 'ALL') parts.push(`Status: ${statusFilter}`);
    if (searchQuery.trim()) parts.push(`Search: "${searchQuery.trim()}"`);
    return parts.length > 0 ? parts.join(' · ') : 'All Dates · All Modules · All Users';
  }, [
    datePreset,
    customFromDate,
    customToDate,
    userFilter,
    roleFilter,
    moduleFilter,
    typeFilter,
    statusFilter,
    searchQuery,
  ]);

  const clearAllFilters = () => {
    setDatePreset('ALL');
    setCustomFromDate('');
    setCustomToDate('');
    setUserFilter('ALL');
    setRoleFilter('ALL');
    setModuleFilter('ALL');
    setTypeFilter('ALL');
    setStatusFilter('ALL');
    setSearchQuery('');
  };

  const tabMeta: Record<AuditSubTab, { title: string; subtitle: string; exportName: string }> = {
    overview: {
      title: 'Activity Dashboard Overview',
      subtitle: 'Real-time operational telemetry calculated from genuine recorded CRM events',
      exportName: 'Activity_Overview_Log',
    },
    activity: {
      title: 'Complete Activity Log',
      subtitle: 'Immutable audit trail with Activity ID, user, role, module, timestamp and outcome',
      exportName: 'Complete_Activity_Log',
    },
    files: {
      title: 'File Management Audit & Shared Vault',
      subtitle: 'Track every file upload, import, download, share, replacement and deletion',
      exportName: 'File_Management_Audit',
    },
    reports: {
      title: 'Reports Generated History',
      subtitle: 'Every generated PDF, Excel and CSV report with applied filters and download audit',
      exportName: 'Reports_Generated_History',
    },
    uploads: {
      title: 'Data Upload & Import History',
      subtitle: 'Total, successful, failed and duplicate record counts for every data ingestion batch',
      exportName: 'Data_Upload_Import_History',
    },
    changes: {
      title: 'Data Change History',
      subtitle: 'Before-and-after field audit for Add, Edit, Delete, Restore and Bulk Update events',
      exportName: 'Data_Change_History',
    },
    security: {
      title: 'User Login & Security History',
      subtitle: 'Successful/failed logins, logouts, session durations, IP addresses and security alerts',
      exportName: 'User_Login_Security_History',
    },
  };

  const handleExportExcel = () => {
    if (!isSuperAdmin) return;
    const rowsToExport = currentTabEvents;
    const wb = XLSX.utils.book_new();
    const sheetRows = rowsToExport.map((e) => ({
      'Activity ID': e.id,
      'Date & Time (IST)': formatISTDateTime(e.timestamp),
      'User Name': e.userName,
      'User Role': e.userRole,
      'Activity Type': e.activityType,
      Module: e.module,
      Description: e.description,
      Status: e.status,
      'File / Report Name': e.fileName || e.reportName || '—',
      Format: e.format || e.fileType || '—',
      'File Size': formatBytes(e.fileSize),
      Recipient: e.recipient || '—',
      'Filters Used': e.filtersUsed || '—',
      'Total Records': e.totalRecords ?? '—',
      'Success Records': e.successfulRecords ?? '—',
      'Failed Records': e.failedRecords ?? '—',
      'Duplicate Records': e.duplicateRecords ?? '—',
      'Record ID': e.recordId || '—',
      'Field Changed': e.fieldName || '—',
      'Before Value': e.previousValue || '—',
      'After Value': e.newValue || '—',
      'Device / Browser': [e.device, e.browser].filter(Boolean).join(' · ') || '—',
      'IP Address': isSuperAdmin ? e.ipAddress || '—' : 'Restricted',
      'Session Duration': e.sessionDuration || '—',
      'Error Details': e.errorMessage || '—',
    }));

    const ws = XLSX.utils.json_to_sheet(
      sheetRows.length > 0 ? sheetRows : [{ Notice: 'No matching audit events for selected filters.' }]
    );
    XLSX.utils.book_append_sheet(wb, ws, 'Audit Report');
    const fileName = `Narayana_${tabMeta[subTab].exportName}_${todayIST}.xlsx`;
    XLSX.writeFile(wb, fileName);

    let byteLen: number | undefined;
    try {
      const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
      byteLen = out instanceof ArrayBuffer ? out.byteLength : out?.byteLength;
    } catch {}

    trackClientAudit({
      activityType: 'Report Generated',
      module: 'Reports & Audit',
      description: `Exported ${tabMeta[subTab].title} (${rowsToExport.length} events) to Excel`,
      fileName,
      fileType: 'Excel',
      fileSize: byteLen,
      reportName: tabMeta[subTab].title,
      format: 'Excel',
      filtersUsed: activeFiltersSummary,
      totalRecords: rowsToExport.length,
      isReportDownload: true,
    });
    showNotice(`Exported ${rowsToExport.length} audit records to ${fileName}.`);
  };

  const handleExportPDF = async () => {
    if (!isSuperAdmin) return;
    const rowsToExport = currentTabEvents;
    const logoBytes = await loadOfficialLogoBytes();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = 297;
    const marginX = 14;

    // White branding header strip preserving official logo aspect ratio (min 9mm print height)
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, 18, 'F');
    const logoH = 10.5;
    const logoW = logoH * OFFICIAL_LOGO_ASPECT_RATIO;
    if (logoBytes) {
      doc.addImage(logoBytes, 'PNG', marginX, 3.75, logoW, logoH);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(17, 29, 70);
    doc.text(
      `Admin Activity & Audit Center · ${tabMeta[subTab].title}`,
      pageW - marginX,
      8.5,
      { align: 'right' }
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(95, 110, 138);
    doc.text(
      `Generated by ${currentUser.name} (${currentUser.role}) · Session ${activeSessionId || 'Current'} · ${formatISTDateTime(new Date().toISOString())}`,
      pageW - marginX,
      13.5,
      { align: 'right' }
    );
    doc.setDrawColor(17, 29, 70);
    doc.setLineWidth(0.5);
    doc.line(0, 18, pageW, 18);

    // Filter summary strip
    doc.setFillColor(244, 246, 251);
    doc.rect(marginX, 22, pageW - marginX * 2, 10, 'F');
    doc.setFontSize(8);
    doc.setTextColor(24, 35, 61);
    doc.text(
      `Filters: ${activeFiltersSummary}   |   Matched Records: ${rowsToExport.length}`,
      marginX + 3,
      28.2
    );

    // Table header
    let y = 37;
    const drawTableHeader = (yPos: number) => {
      doc.setFillColor(16, 26, 60);
      doc.rect(marginX, yPos, pageW - marginX * 2, 7.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.text('ACTIVITY ID', marginX + 2, yPos + 5);
      doc.text('DATE & TIME (IST)', marginX + 34, yPos + 5);
      doc.text('USER & ROLE', marginX + 74, yPos + 5);
      doc.text('TYPE', marginX + 118, yPos + 5);
      doc.text('MODULE', marginX + 148, yPos + 5);
      doc.text('DESCRIPTION', marginX + 182, yPos + 5);
      doc.text('STATUS', pageW - marginX - 2, yPos + 5, { align: 'right' });
      return yPos + 7.5;
    };

    y = drawTableHeader(y);
    const maxPdfRows = Math.min(rowsToExport.length, 250);
    for (let idx = 0; idx < maxPdfRows; idx++) {
      const ev = rowsToExport[idx];
      if (y > 192) {
        doc.addPage();
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, pageW, 14, 'F');
        const pLogoH = 9.2;
        if (logoBytes) {
          doc.addImage(
            logoBytes,
            'PNG',
            marginX,
            2.4,
            pLogoH * OFFICIAL_LOGO_ASPECT_RATIO,
            pLogoH
          );
        }
        doc.setDrawColor(17, 29, 70);
        doc.line(0, 14, pageW, 14);
        y = drawTableHeader(18);
      }
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 253);
        doc.rect(marginX, y, pageW - marginX * 2, 6.8, 'F');
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(24, 35, 61);
      doc.text(String(ev.id).slice(0, 20), marginX + 2, y + 4.7);
      doc.text(formatISTDateTime(ev.timestamp).slice(0, 22), marginX + 34, y + 4.7);
      doc.text(`${ev.userName} (${ev.userRole})`.slice(0, 26), marginX + 74, y + 4.7);
      doc.text(ev.activityType.slice(0, 18), marginX + 118, y + 4.7);
      doc.text(ev.module.slice(0, 20), marginX + 148, y + 4.7);
      doc.text(ev.description.slice(0, 56), marginX + 182, y + 4.7);
      doc.setTextColor(ev.status === 'Success' ? 22 : 195, ev.status === 'Success' ? 134 : 62, ev.status === 'Success' ? 91 : 80);
      doc.text(ev.status, pageW - marginX - 2, y + 4.7, { align: 'right' });
      y += 6.8;
    }

    const fileName = `Narayana_${tabMeta[subTab].exportName}_${todayIST}.pdf`;
    doc.save(fileName);
    const sizeBytes = doc.output('arraybuffer').byteLength;

    trackClientAudit({
      activityType: 'Report Generated',
      module: 'Reports & Audit',
      description: `Exported ${tabMeta[subTab].title} (${maxPdfRows} events) as branded PDF`,
      fileName,
      fileType: 'PDF',
      fileSize: sizeBytes,
      reportName: `${tabMeta[subTab].title} PDF`,
      format: 'PDF',
      filtersUsed: activeFiltersSummary,
      totalRecords: rowsToExport.length,
      isReportDownload: true,
    });
    showNotice(`Exported branded PDF audit report (${fileName}).`);
  };

  const handleOpenShareModal = (prefill?: {
    fileName?: string;
    module?: string;
    format?: 'PDF' | 'Excel' | 'CSV' | 'JSON';
  }) => {
    const defaultRecipient =
      staffUsers.find((u) => u.id !== currentUser.id && u.status !== 'INACTIVE') ||
      staffUsers[0];
    setShareFileName(prefill?.fileName || `CRM_Report_${todayIST}.xlsx`);
    setShareSourceModule(prefill?.module || 'Reports & Audit');
    setShareFormat(prefill?.format || 'Excel');
    setShareRecipientId(defaultRecipient?.id || '');
    setShareNote('');
    setShareFileContent('');
    setShareFileSize(undefined);
    setIsShareModalOpen(true);
  };

  const handleShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareFileName.trim() || !shareRecipientId) {
      showNotice('Please enter a file name and choose a recipient.', 'error');
      return;
    }
    setSharingInProgress(true);
    try {
      const saved = await crmDb.shareAuditFileAsync(
        {
          fileName: shareFileName.trim(),
          fileType: shareFormat,
          fileSize: shareFileSize,
          sourceModule: shareSourceModule,
          format: shareFormat,
          recipientId: shareRecipientId,
          note: shareNote,
          contentText:
            shareFileContent ||
            `Shared File Metadata\nFile: ${shareFileName.trim()}\nModule: ${shareSourceModule}\nFormat: ${shareFormat}\nShared By: ${currentUser.name}\nDate (IST): ${formatISTDateTime(new Date().toISOString())}\nNote: ${shareNote || '—'}\n`,
        },
        currentUser
      );
      setIsShareModalOpen(false);
      showNotice(`Shared "${saved.fileName}" with ${saved.recipientName}.`);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to share file.', 'error');
    } finally {
      setSharingInProgress(false);
    }
  };

  const handleDownloadSharedFile = async (file: AuditSharedFile) => {
    try {
      const updated = await crmDb.recordSharedFileDownloadAsync(file.id, currentUser);
      const bodyText =
        updated?.contentText ||
        file.contentText ||
        `Narayana Prodigy CRM Shared File\nFile: ${file.fileName}\nSource Module: ${file.sourceModule}\nShared By: ${file.sharedByName}\nRecipient: ${file.recipientName}\nShared At: ${formatISTDateTime(file.sharedAt)}\n`;
      const blob = new Blob([bodyText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.click();
      URL.revokeObjectURL(url);
      showNotice(`Downloaded "${file.fileName}" and recorded audit entry.`);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to download shared file.', 'error');
    }
  };

  const handleReplaceSharedFile = async (
    file: AuditSharedFile,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    try {
      const lower = picked.name.toLowerCase();
      const textPreview =
        lower.endsWith('.csv') || lower.endsWith('.json') || lower.endsWith('.txt')
          ? await picked.text()
          : `Replaced binary attachment: ${picked.name} (${picked.size} bytes)`;
      await crmDb.replaceAuditSharedFileAsync(
        {
          sharedFileId: file.id,
          fileName: picked.name,
          fileType: picked.type || file.fileType,
          fileSize: picked.size,
          contentText: textPreview,
        },
        currentUser
      );
      showNotice(`Replaced "${file.fileName}" with "${picked.name}".`);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to replace shared file.', 'error');
    }
  };

  const handleDeleteSharedFile = async (fileId: string) => {
    try {
      await crmDb.deleteAuditSharedFileAsync(fileId, currentUser);
      setConfirmDeleteFileId(null);
      showNotice('Shared file removed and deletion logged in File Audit.');
    } catch (err: any) {
      showNotice(err?.message || 'Failed to delete shared file.', 'error');
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="space-y-4">
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] p-5 flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#c33e50] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-bold text-[#18233d]">
              Admin Activity &amp; Audit Center — Super Admin Access Only
            </h2>
            <p className="text-xs text-[#71809d] mt-1">
              System-wide activity logs, IP addresses, and security histories are restricted to Super Administrators. You can access files shared directly with your account below.
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-[#18233d]">Your Shared Files</h3>
              <p className="text-[11px] text-[#71809d]">
                Files shared with {currentUser.name}
              </p>
            </div>
          </div>
          {sharedFiles.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#71809d]">
              No shared files assigned to your account yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f8f9fc] text-[#73809b] text-[11px] font-bold border-b border-[#e3e8f2]">
                    <th className="py-2.5 px-3">FILE NAME</th>
                    <th className="py-2.5 px-3">MODULE</th>
                    <th className="py-2.5 px-3">SHARED BY</th>
                    <th className="py-2.5 px-3">SHARED AT (IST)</th>
                    <th className="py-2.5 px-3">ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef1f6]">
                  {sharedFiles.map((f) => (
                    <tr key={f.id}>
                      <td className="py-2.5 px-3 font-semibold text-[#18233d]">{f.fileName}</td>
                      <td className="py-2.5 px-3 text-[#53617c]">{f.sourceModule}</td>
                      <td className="py-2.5 px-3 text-[#53617c]">{f.sharedByName}</td>
                      <td className="py-2.5 px-3 font-mono text-[#71809d]">
                        {formatISTDateTime(f.sharedAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleDownloadSharedFile(f)}
                          className="text-[#3657bd] font-bold hover:underline cursor-pointer"
                        >
                          Download
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-[#18233d]">
      {bannerNotice && (
        <div
          className={`rounded-lg px-4 py-2.5 text-xs font-semibold flex items-center justify-between border ${
            bannerNotice.type === 'error'
              ? 'bg-[#ffedef] border-rose-200 text-[#c33e50]'
              : 'bg-[#e8f6ef] border-emerald-200 text-[#16865b]'
          }`}
        >
          <span>{bannerNotice.text}</span>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Intro Card */}
      <div className="np-glass-card px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-extrabold text-[#111d46] tracking-tight">
            Admin Activity &amp; Audit Center
          </h1>
          <p className="text-xs text-[#71809d] mt-0.5">
            Complete visibility of user logins, file operations, report generation, data imports and every tracked change across your CRM.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenShareModal()}
            className="np-clay-v px-4 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share File</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="np-clay px-4 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="np-clay-amber px-4 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* 7 Required Sub-Tabs (Liquid Glass Bar) */}
      <div className="np-liquid-tab-bar p-1.5 flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'overview', label: '01 · Overview' },
            { id: 'activity', label: '02 · Activity Log' },
            { id: 'files', label: '03 · File Audit' },
            { id: 'reports', label: '04 · Reports' },
            { id: 'uploads', label: '05 · Uploads' },
            { id: 'changes', label: '06 · Data Changes' },
            { id: 'security', label: '07 · Login & Security' },
          ] as { id: AuditSubTab; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
              subTab === tab.id
                ? 'np-liquid-tab-on'
                : 'rounded-xl text-[#53617c] hover:bg-white/40 hover:text-[#111d46]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Common Filter Strip */}
      <div className="bg-white border border-[#e3e8f2] rounded-[8px] p-2.5 flex flex-wrap items-center gap-2">
        <select
          aria-label="Date range filter"
          value={datePreset}
          onChange={(e) => setDatePreset(e.target.value as DatePreset)}
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All dates</option>
          <option value="TODAY">Today (IST)</option>
          <option value="7D">Last 7 days</option>
          <option value="30D">Last 30 days</option>
          <option value="CUSTOM">Custom range</option>
        </select>

        {datePreset === 'CUSTOM' && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="From date"
              value={customFromDate}
              onChange={(e) => setCustomFromDate(e.target.value)}
              className="border border-[#dce3ef] rounded-[6px] px-2 py-1.5 bg-white text-xs text-[#35415d] outline-none"
            />
            <span className="text-xs text-[#71809d]">to</span>
            <input
              type="date"
              aria-label="To date"
              value={customToDate}
              onChange={(e) => setCustomToDate(e.target.value)}
              className="border border-[#dce3ef] rounded-[6px] px-2 py-1.5 bg-white text-xs text-[#35415d] outline-none"
            />
          </div>
        )}

        <select
          aria-label="User filter"
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All users</option>
          {userOptions.map((uName) => (
            <option key={uName} value={uName}>
              {uName}
            </option>
          ))}
        </select>

        <select
          aria-label="Role filter"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All roles</option>
          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
          <option value="MENTOR">MENTOR</option>
          <option value="SYSTEM">SYSTEM</option>
        </select>

        <select
          aria-label="Module filter"
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All modules</option>
          {moduleOptions.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          aria-label="Activity type filter"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All activity types</option>
          {ALL_ACTIVITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          aria-label="Status filter"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'ALL' | 'Success' | 'Failed')
          }
          className="border border-[#dce3ef] rounded-[6px] px-2.5 py-2 bg-white text-xs text-[#35415d] font-medium focus:border-[#718bd8] outline-none"
        >
          <option value="ALL">All statuses</option>
          <option value="Success">Success</option>
          <option value="Failed">Failed</option>
        </select>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#71809d] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search activity ID, user, file, report, record ID, IP..."
            className="w-full pl-8 pr-3 py-2 border border-[#dce3ef] rounded-[6px] bg-white text-xs text-[#35415d] focus:border-[#718bd8] outline-none"
          />
        </div>

        <button
          type="button"
          onClick={clearAllFilters}
          className="px-3 py-2 rounded-[6px] bg-white hover:bg-[#f8f9fc] text-[#344362] border border-[#e3e8f2] text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          Clear Filters
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 01: ACTIVITY DASHBOARD OVERVIEW                                   */}
      {/* ===================================================================== */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {/* Bento Grid: Featured 7-Day Clay Bar Chart + 4 Core Bento Tiles */}
          <div className="np-bento">
            <div className="np-tile np-bento-wide flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-extrabold text-[#18233d]">
                    Activity Trend
                  </h2>
                  <p className="text-[11px] text-[#71809d]">
                    Live recorded activity volume · Last 7 days (IST)
                  </p>
                </div>
                <span className="np-badge v">
                  Live Audit Feed
                </span>
              </div>
              <div className="np-clay-bars">
                {trendBars.map((bar, idx) => {
                  const clayGradients = [
                    'linear-gradient(180deg, #d4f7e8, #8fe3bf)',
                    'linear-gradient(180deg, #e4dcff, #b4a2ff)',
                    'linear-gradient(180deg, #ffe6d2, #ffb88a)',
                    'linear-gradient(180deg, #d6edff, #8fcaff)',
                    'linear-gradient(180deg, #ffdce8, #ff9fc0)',
                  ];
                  return (
                    <div
                      key={bar.ymd}
                      title={`${bar.ymd}: ${bar.count} actions (${bar.failedCount} failed)`}
                      className="np-clay-bar"
                    >
                      <span className="text-[10px] font-mono font-extrabold text-[#14213d] tabular-nums">
                        {bar.count}
                      </span>
                      <i
                        className="np-clay-bar-pill"
                        style={{
                          height: `${Math.max(12, bar.heightPct)}%`,
                          background:
                            bar.failedCount > 0
                              ? 'linear-gradient(180deg, #ffdce8, #ff7eb4)'
                              : clayGradients[idx % clayGradients.length],
                        }}
                      />
                      <span className="text-[10px] font-bold text-[#5b6784] whitespace-nowrap">
                        {bar.label}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#71809d] mt-3 pt-2 border-t border-white/40">
                <span>
                  Total recorded in 7-day window:{' '}
                  <strong className="text-[#18233d] font-mono tabular-nums">
                    {trendBars.reduce((acc, b) => acc + b.count, 0)}
                  </strong>
                </span>
                <span>Updated automatically on every CRM action</span>
              </div>
            </div>

            <div className="np-tile relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#d4c8ff] text-[#4a2eb0] grid place-items-center">
                <Clock className="w-4 h-4" />
              </span>
              <small className="text-[11px] font-bold text-[#5b6784] block mb-1">
                Total Activities
              </small>
              <strong className="text-3xl font-extrabold tracking-tight tabular-nums text-[#18233d] block">
                {kpiStats.total.toLocaleString('en-IN')}
              </strong>
              <em className="not-italic block text-[#0f9d78] font-bold text-[11px] mt-1 tabular-nums">
                {kpiStats.today} recorded today (IST)
              </em>
            </div>

            <div className="np-tile np-tile-hot relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#b9f0d9] text-[#0a6b4f] grid place-items-center">
                <FileText className="w-4 h-4" />
              </span>
              <small className="text-[11px] font-bold text-[#5b6784] block mb-1">
                Reports Generated
              </small>
              <strong className="text-3xl font-extrabold tracking-tight tabular-nums text-[#0f9d78] block">
                {kpiStats.reports.toLocaleString('en-IN')}
              </strong>
              <em className="not-italic block text-[#0f9d78] font-bold text-[11px] mt-1 tabular-nums">
                {kpiStats.pdfReports} PDF · {kpiStats.spreadsheetReports} Excel/CSV
              </em>
            </div>

            <div className="np-tile relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#bfe3ff] text-[#0f4c81] grid place-items-center">
                <UserCheck className="w-4 h-4" />
              </span>
              <small className="text-[11px] font-bold text-[#5b6784] block mb-1">
                User Logins Today
              </small>
              <strong className="text-3xl font-extrabold tracking-tight tabular-nums text-[#18233d] block">
                {kpiStats.loginsToday.toLocaleString('en-IN')}
              </strong>
              <em className="not-italic block text-[#0f9d78] font-bold text-[11px] mt-1 tabular-nums">
                {kpiStats.loginSuccessToday} successful · {kpiStats.loginFailedToday} failed ({kpiStats.totalLogins} total)
              </em>
            </div>

            <div className="np-tile np-tile-risk relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#ffedef] text-[#c33e50] grid place-items-center">
                <ShieldAlert className="w-4 h-4" />
              </span>
              <small className="text-[11px] font-bold text-[#5b6784] block mb-1">
                Failed Activities
              </small>
              <strong className="text-3xl font-extrabold tracking-tight tabular-nums text-[#c33e50] block">
                {kpiStats.failed.toLocaleString('en-IN')}
              </strong>
              <em className="not-italic block text-[#c33e50] font-bold text-[11px] mt-1">
                {kpiStats.failed > 0 ? 'Require admin review' : 'No failures in view'}
              </em>
            </div>
          </div>

          {/* Remaining 4 Operations KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="np-glass-card p-4 relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#b9f0d9] text-[#0a6b4f] grid place-items-center">
                <Download className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold text-[#71809d] block mb-1">
                Files Downloaded
              </span>
              <strong className="text-2xl font-extrabold tracking-tight tabular-nums text-[#18233d]">
                {kpiStats.downloads.toLocaleString('en-IN')}
              </strong>
              <small className="block text-[#8a96ad] text-[11px] mt-1 tabular-nums">
                {kpiStats.downloadsToday} downloaded today
              </small>
            </div>

            <div className="np-glass-card p-4 relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#bfe3ff] text-[#0f4c81] grid place-items-center">
                <Upload className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold text-[#71809d] block mb-1">
                Files Uploaded
              </span>
              <strong className="text-2xl font-extrabold tracking-tight tabular-nums text-[#18233d]">
                {kpiStats.uploads.toLocaleString('en-IN')}
              </strong>
              <small className="block text-[#8a96ad] text-[11px] mt-1 tabular-nums">
                {kpiStats.uploadsSuccess} successful · {kpiStats.uploadsFailed} failed
              </small>
            </div>

            <div className="np-glass-card p-4 relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#ffd9bd] text-[#9a4a0a] grid place-items-center">
                <Pencil className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold text-[#71809d] block mb-1">
                Data Modifications
              </span>
              <strong className="text-2xl font-extrabold tracking-tight tabular-nums text-[#18233d]">
                {kpiStats.dataMods.toLocaleString('en-IN')}
              </strong>
              <small className="block text-[#8a96ad] text-[11px] mt-1">
                Add · Edit · Delete · Restore
              </small>
            </div>

            <div className="np-glass-card p-4 relative">
              <span className="float-right w-8 h-8 rounded-xl bg-[#d4c8ff] text-[#4a2eb0] grid place-items-center">
                <Share2 className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold text-[#71809d] block mb-1">
                Files Shared
              </span>
              <strong className="text-2xl font-extrabold tracking-tight tabular-nums text-[#18233d]">
                {kpiStats.shared.toLocaleString('en-IN')}
              </strong>
              <small className="block text-[#8a96ad] text-[11px] mt-1 tabular-nums">
                {sharedFiles.length} active shared vault items
              </small>
            </div>
          </div>

          {/* Recent Activity Feed */}
          <div className="grid grid-cols-1 gap-3 items-stretch">

            <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-[#e3e8f2] flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-bold text-[#18233d]">
                    Recent Activity
                  </h2>
                  <p className="text-[11px] text-[#71809d] mt-0.5">
                    Latest tracked events across the CRM
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('activity')}
                  className="text-[#3657bd] text-xs font-bold hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>View all</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <div className="px-4 py-1 flex-1">
                {filteredEvents.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#71809d]">
                    No matching activity recorded yet for the selected filters.
                  </div>
                ) : (
                  filteredEvents.slice(0, 6).map((ev) => (
                    <div
                      key={ev.id}
                      onClick={() => setDetailEvent(ev)}
                      className="grid grid-cols-[30px_1fr_auto] gap-2.5 items-center py-2.5 border-b border-[#f0f2f7] last:border-b-0 cursor-pointer hover:bg-[#fbfcff] -mx-2 px-2 rounded"
                    >
                      <div className="w-7 h-7 rounded-full bg-[#edf1ff] text-[#3c56aa] grid place-items-center text-[10px] font-bold">
                        {getInitials(ev.userName)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <b className="text-xs text-[#18233d] truncate">{ev.userName}</b>
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getTypeBadgeClass(
                              ev.activityType
                            )}`}
                          >
                            {ev.activityType}
                          </span>
                          {ev.status === 'Failed' && (
                            <span className="inline-block rounded-full bg-[#ffedef] text-[#c33e50] px-2 py-0.5 text-[10px] font-bold">
                              Failed
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#71809d] truncate mt-0.5">
                          {ev.description}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-[#71809d] whitespace-nowrap">
                        {formatISTDateTime(ev.timestamp).split(', ')[1] ||
                          formatISTDateTime(ev.timestamp)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 02: COMPLETE ACTIVITY LOG                                         */}
      {/* ===================================================================== */}
      {subTab === 'activity' && (
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-[#18233d]">
                Complete Activity Log ({currentTabEvents.length})
              </h2>
              <p className="text-[11px] text-[#71809d] mt-0.5">
                Every tracked CRM event with unique Activity ID, user role, module, timestamp and status
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[900px]">
              <thead>
                <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                  <th className="py-2.5 px-3">ACTIVITY ID</th>
                  <th className="py-2.5 px-3">DATE &amp; TIME (IST)</th>
                  <th className="py-2.5 px-3">USER</th>
                  <th className="py-2.5 px-3">ACTIVITY</th>
                  <th className="py-2.5 px-3">MODULE</th>
                  <th className="py-2.5 px-3">DESCRIPTION</th>
                  <th className="py-2.5 px-3">STATUS</th>
                  <th className="py-2.5 px-3">DETAILS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6] text-xs">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#71809d]">
                      No matching activity found for current filters.
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#fbfcff]">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap">
                        {ev.id}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                        {formatISTDateTime(ev.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-[#eef1ff] text-[#4059b4] grid place-items-center text-[10px] font-bold shrink-0">
                            {getInitials(ev.userName)}
                          </span>
                          <div>
                            <div className="font-semibold text-[#18233d]">{ev.userName}</div>
                            <div className="text-[10px] text-[#71809d]">{ev.userRole}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getTypeBadgeClass(
                            ev.activityType
                          )}`}
                        >
                          {ev.activityType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[#35415d] whitespace-nowrap">{ev.module}</td>
                      <td className="py-2.5 px-3 text-[#18233d] max-w-[340px] truncate" title={ev.description}>
                        {ev.description}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusBadge status={ev.status} />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailEvent(ev)}
                          className="text-[#3657bd] font-bold text-xs hover:underline cursor-pointer"
                        >
                          View details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 03: FILE MANAGEMENT AUDIT & SHARED FILES VAULT                    */}
      {/* ===================================================================== */}
      {subTab === 'files' && (
        <div className="space-y-3">
          <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-[#18233d]">
                  File Management Audit ({currentTabEvents.length})
                </h2>
                <p className="text-[11px] text-[#71809d] mt-0.5">
                  Upload, import, download, share, replace and delete audit trail
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenShareModal()}
                  className="px-3 py-1.5 rounded-[6px] bg-[#3657bd] hover:bg-[#2b469b] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share File / Report</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[940px]">
                <thead>
                  <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                    <th className="py-2.5 px-3">DATE &amp; TIME (IST)</th>
                    <th className="py-2.5 px-3">FILE NAME</th>
                    <th className="py-2.5 px-3">TYPE / SIZE</th>
                    <th className="py-2.5 px-3">OPERATION</th>
                    <th className="py-2.5 px-3">USER</th>
                    <th className="py-2.5 px-3">SOURCE MODULE</th>
                    <th className="py-2.5 px-3">RECIPIENT</th>
                    <th className="py-2.5 px-3">STATUS</th>
                    <th className="py-2.5 px-3">DETAILS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef1f6] text-xs">
                  {pagedRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-[#71809d]">
                        No file operations found for current filters.
                      </td>
                    </tr>
                  ) : (
                    pagedRows.map((ev) => (
                      <tr key={ev.id} className="hover:bg-[#fbfcff]">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                          {formatISTDateTime(ev.timestamp)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#18233d] max-w-[240px] truncate" title={ev.fileName || ev.reportName || ev.description}>
                          {ev.fileName || ev.reportName || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap font-mono text-[11px]">
                          {[ev.fileType || ev.format, formatBytes(ev.fileSize)]
                            .filter((x) => x && x !== '—')
                            .join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getTypeBadgeClass(
                              ev.activityType
                            )}`}
                          >
                            {ev.activityType}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#18233d] whitespace-nowrap">
                          {ev.userName}
                        </td>
                        <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                          {ev.module}
                        </td>
                        <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                          {ev.recipient || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusBadge status={ev.status} />
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailEvent(ev)}
                            className="text-[#3657bd] font-bold text-xs hover:underline cursor-pointer"
                          >
                            View details
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Shared Files Vault (Interactive Share / Download / Replace / Delete) */}
          <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#e3e8f2] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#18233d]">
                  Shared Files Vault ({sharedFiles.length})
                </h3>
                <p className="text-[11px] text-[#71809d] mt-0.5">
                  Live internal file shares with tracked downloads, replacements and deletions
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                    <th className="py-2.5 px-3">SHARED AT (IST)</th>
                    <th className="py-2.5 px-3">FILE NAME</th>
                    <th className="py-2.5 px-3">FORMAT / SIZE</th>
                    <th className="py-2.5 px-3">SHARED BY</th>
                    <th className="py-2.5 px-3">RECIPIENT</th>
                    <th className="py-2.5 px-3">DOWNLOADS</th>
                    <th className="py-2.5 px-3">ACTIONS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef1f6] text-xs">
                  {sharedFiles.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#71809d]">
                        No shared files yet. Click &ldquo;Share File / Report&rdquo; to distribute a tracked file to staff.
                      </td>
                    </tr>
                  ) : (
                    sharedFiles.map((f) => (
                      <tr key={f.id} className="hover:bg-[#fbfcff]">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap">
                          {formatISTDateTime(f.sharedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#18233d]">
                          <div>{f.fileName}</div>
                          {f.note && (
                            <div className="text-[10px] text-[#71809d] font-normal truncate max-w-[240px]">
                              {f.note}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap">
                          {f.format} · {formatBytes(f.fileSize)}
                        </td>
                        <td className="py-2.5 px-3 text-[#18233d] whitespace-nowrap">
                          {f.sharedByName}
                        </td>
                        <td className="py-2.5 px-3 text-[#3657bd] font-semibold whitespace-nowrap">
                          {f.recipientName}
                        </td>
                        <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap tabular-nums">
                          {f.downloadCount}
                          {f.lastDownloadedBy ? ` (${f.lastDownloadedBy})` : ''}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDownloadSharedFile(f)}
                              className="text-[#16865b] font-bold hover:underline cursor-pointer flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              Download
                            </button>
                            <label className="text-[#3657bd] font-bold hover:underline cursor-pointer flex items-center gap-1">
                              <RefreshCw className="w-3 h-3" />
                              Replace
                              <input
                                type="file"
                                className="hidden"
                                onChange={(e) => handleReplaceSharedFile(f, e)}
                              />
                            </label>
                            {confirmDeleteFileId === f.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSharedFile(f.id)}
                                  className="px-2 py-0.5 rounded bg-[#c33e50] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFileId(null)}
                                  className="text-[10px] text-[#71809d] hover:underline cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFileId(f.id)}
                                className="text-[#c33e50] font-bold hover:underline cursor-pointer flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 04: REPORTS GENERATED HISTORY                                     */}
      {/* ===================================================================== */}
      {subTab === 'reports' && (
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-[#18233d]">
                Reports Generated History ({currentTabEvents.length})
              </h2>
              <p className="text-[11px] text-[#71809d] mt-0.5">
                Report name, creator, applied filters, format, download tracking and sharing
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                  <th className="py-2.5 px-3">GENERATED AT (IST)</th>
                  <th className="py-2.5 px-3">REPORT / FILE NAME</th>
                  <th className="py-2.5 px-3">GENERATED BY</th>
                  <th className="py-2.5 px-3">MODULE</th>
                  <th className="py-2.5 px-3">FILTERS USED</th>
                  <th className="py-2.5 px-3">FORMAT</th>
                  <th className="py-2.5 px-3">DOWNLOAD STATUS</th>
                  <th className="py-2.5 px-3">ACTIONS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6] text-xs">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#71809d]">
                      No generated reports found for current filters.
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#fbfcff]">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                        {formatISTDateTime(ev.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#18233d] max-w-[260px] truncate" title={ev.reportName || ev.fileName}>
                        {ev.reportName || ev.fileName || ev.description}
                      </td>
                      <td className="py-2.5 px-3 text-[#18233d] whitespace-nowrap">
                        {ev.userName}
                      </td>
                      <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                        {ev.module}
                      </td>
                      <td className="py-2.5 px-3 text-[#53617c] max-w-[240px] truncate" title={ev.filtersUsed}>
                        {ev.filtersUsed || 'Default / Unfiltered'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-block rounded-full bg-[#eef2ff] text-[#405bb4] px-2.5 py-0.5 text-[10px] font-bold">
                          {ev.format || ev.fileType || 'Excel'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={ev.status} />
                          {ev.downloadHistory && ev.downloadHistory.length > 0 && (
                            <span className="text-[10px] font-mono text-[#71809d]">
                              ({ev.downloadHistory.length}x)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenShareModal({
                                fileName:
                                  ev.fileName ||
                                  `${(ev.reportName || 'CRM_Report').replace(/\s+/g, '_')}.${
                                    ev.format === 'PDF' ? 'pdf' : 'xlsx'
                                  }`,
                                module: ev.module,
                                format: ev.format || 'Excel',
                              })
                            }
                            className="text-[#16865b] font-bold hover:underline cursor-pointer"
                          >
                            Share
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailEvent(ev)}
                            className="text-[#3657bd] font-bold hover:underline cursor-pointer"
                          >
                            View details
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 05: DATA UPLOAD & IMPORT HISTORY                                  */}
      {/* ===================================================================== */}
      {subTab === 'uploads' && (
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-[#18233d]">
                Data Upload &amp; Import History ({currentTabEvents.length})
              </h2>
              <p className="text-[11px] text-[#71809d] mt-0.5">
                Import counts, successful rows, duplicates, failed rows and ingestion status
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                  <th className="py-2.5 px-3">DATE &amp; TIME (IST)</th>
                  <th className="py-2.5 px-3">FILE NAME</th>
                  <th className="py-2.5 px-3">UPLOADED BY</th>
                  <th className="py-2.5 px-3">MODULE</th>
                  <th className="py-2.5 px-3 text-right">TOTAL</th>
                  <th className="py-2.5 px-3 text-right">SUCCESS</th>
                  <th className="py-2.5 px-3 text-right">FAILED</th>
                  <th className="py-2.5 px-3 text-right">DUPLICATES</th>
                  <th className="py-2.5 px-3">STATUS</th>
                  <th className="py-2.5 px-3">DETAILS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6] text-xs">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-[#71809d]">
                      No upload or import records found for current filters.
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#fbfcff]">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                        {formatISTDateTime(ev.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#18233d] max-w-[240px] truncate" title={ev.fileName || ev.description}>
                        {ev.fileName || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[#18233d] whitespace-nowrap">
                        {ev.userName}
                      </td>
                      <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                        {ev.module}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {ev.totalRecords ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#16865b] font-bold">
                        {ev.successfulRecords ?? '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                          (ev.failedRecords || 0) > 0 ? 'text-[#c33e50]' : 'text-[#53617c]'
                        }`}
                      >
                        {ev.failedRecords ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#a66b12]">
                        {ev.duplicateRecords ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusBadge status={ev.status} />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailEvent(ev)}
                          className="text-[#3657bd] font-bold hover:underline cursor-pointer"
                        >
                          View details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 06: DATA CHANGE HISTORY                                           */}
      {/* ===================================================================== */}
      {subTab === 'changes' && (
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-[#18233d]">
                Data Change History ({currentTabEvents.length})
              </h2>
              <p className="text-[11px] text-[#71809d] mt-0.5">
                Before-and-after field values for Add, Edit, Delete, Restore and Bulk Update events
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[940px]">
              <thead>
                <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                  <th className="py-2.5 px-3">DATE &amp; TIME (IST)</th>
                  <th className="py-2.5 px-3">USER</th>
                  <th className="py-2.5 px-3">MODULE</th>
                  <th className="py-2.5 px-3">RECORD ID</th>
                  <th className="py-2.5 px-3">ACTION</th>
                  <th className="py-2.5 px-3">FIELD</th>
                  <th className="py-2.5 px-3">BEFORE VALUE</th>
                  <th className="py-2.5 px-3">AFTER VALUE</th>
                  <th className="py-2.5 px-3">DETAILS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6] text-xs">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-[#71809d]">
                      No data changes found for current filters.
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((ev) => {
                    const primaryChange = ev.changes?.[0];
                    const fName = ev.fieldName || primaryChange?.fieldName || 'Record';
                    const prevVal = ev.previousValue || primaryChange?.previousValue || '—';
                    const nextVal = ev.newValue || primaryChange?.newValue || '—';
                    return (
                      <tr key={ev.id} className="hover:bg-[#fbfcff]">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                          {formatISTDateTime(ev.timestamp)}
                        </td>
                        <td className="py-2.5 px-3 text-[#18233d] whitespace-nowrap font-medium">
                          {ev.userName}
                        </td>
                        <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                          {ev.module}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap">
                          {ev.recordId || ev.id}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getTypeBadgeClass(
                              ev.activityType
                            )}`}
                          >
                            {ev.activityType}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#35415d] whitespace-nowrap">
                          {fName}
                          {ev.changes && ev.changes.length > 1 && (
                            <span className="ml-1 text-[10px] text-[#71809d]">
                              (+{ev.changes.length - 1})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[180px] truncate">
                          <span className="inline-block rounded bg-[#ffedef] text-[#c33e50] px-2 py-0.5 font-mono text-[11px]">
                            {prevVal}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 max-w-[180px] truncate">
                          <span className="inline-block rounded bg-[#e8f6ef] text-[#16865b] px-2 py-0.5 font-mono text-[11px]">
                            {nextVal}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailEvent(ev)}
                            className="text-[#3657bd] font-bold hover:underline cursor-pointer"
                          >
                            View details
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 07: USER LOGIN & SECURITY HISTORY                                 */}
      {/* ===================================================================== */}
      {subTab === 'security' && (
        <div className="bg-white border border-[#e3e8f2] rounded-[9px] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e3e8f2] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-[#18233d]">
                User Login &amp; Security History ({currentTabEvents.length})
              </h2>
              <p className="text-[11px] text-[#71809d] mt-0.5">
                Logins, failed attempts, logouts, session durations, IP addresses (Super Admin only) and security events
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-[6px] bg-[#16865b] hover:bg-[#126d4a] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[940px]">
              <thead>
                <tr className="bg-[#f8f9fc] text-[#73809b] text-[10px] font-bold uppercase tracking-wider border-b border-[#e3e8f2]">
                  <th className="py-2.5 px-3">DATE &amp; TIME (IST)</th>
                  <th className="py-2.5 px-3">USER</th>
                  <th className="py-2.5 px-3">EVENT</th>
                  <th className="py-2.5 px-3">DEVICE / BROWSER</th>
                  <th className="py-2.5 px-3">IP ADDRESS</th>
                  <th className="py-2.5 px-3">SESSION DURATION</th>
                  <th className="py-2.5 px-3">STATUS</th>
                  <th className="py-2.5 px-3">DETAILS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6] text-xs">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#71809d]">
                      No login or security events found for current filters.
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((ev) => (
                    <tr
                      key={ev.id}
                      className={
                        ev.status === 'Failed' || ev.activityType === 'Security Alert'
                          ? 'bg-rose-50/40 hover:bg-rose-50/70'
                          : 'hover:bg-[#fbfcff]'
                      }
                    >
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap tabular-nums">
                        {formatISTDateTime(ev.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold text-[#18233d]">{ev.userName}</div>
                        <div className="text-[10px] text-[#71809d]">{ev.userRole}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${getTypeBadgeClass(
                            ev.activityType
                          )}`}
                        >
                          {ev.activityType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[#53617c] whitespace-nowrap">
                        {[ev.device, ev.browser].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#35415d] whitespace-nowrap">
                        {isSuperAdmin ? ev.ipAddress || '—' : 'Restricted'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#53617c] whitespace-nowrap">
                        {ev.sessionDuration || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusBadge status={ev.status} />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailEvent(ev)}
                          className="text-[#3657bd] font-bold hover:underline cursor-pointer"
                        >
                          View details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination Bar (for Tabs 02-07) */}
      {subTab !== 'overview' && currentTabEvents.length > 0 && (
        <div className="bg-white border border-[#e3e8f2] rounded-[8px] px-4 py-2.5 flex items-center justify-between text-xs text-[#53617c]">
          <span className="tabular-nums">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–
            {Math.min(safePage * PAGE_SIZE, currentTabEvents.length)} of{' '}
            <strong className="text-[#18233d]">{currentTabEvents.length}</strong> records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-[#dce3ef] bg-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="font-mono text-[11px] tabular-nums">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-[#dce3ef] bg-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW DETAILS MODAL (Spatial 3D Glass Popup)                           */}
      {/* ===================================================================== */}
      {detailEvent && (
        <SpatialModal onClose={() => setDetailEvent(null)} maxWidthClass="max-w-2xl">
          <div className="overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">
                  Activity Record · {detailEvent.id}
                </span>
                <h3 className="text-sm font-extrabold text-white mt-0.5">
                  {detailEvent.activityType} — {detailEvent.module}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailEvent(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-white">
              {detailEvent.status === 'Failed' && (
                <div className="rounded-2xl bg-rose-500/20 border border-rose-300/40 px-3.5 py-2.5 text-rose-100">
                  <strong className="block">Failure / Security Reason</strong>
                  <span>{detailEvent.errorMessage || detailEvent.description}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 np-spatial-inner-card p-4">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    User &amp; Role
                  </span>
                  <strong className="text-white">
                    {detailEvent.userName} · {detailEvent.userRole}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Date &amp; Time (IST)
                  </span>
                  <strong className="font-mono text-white">
                    {formatISTDateTime(detailEvent.timestamp)}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Activity Type
                  </span>
                  <strong className="text-white">{detailEvent.activityType}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Status
                  </span>
                  <div className="mt-0.5">
                    <StatusBadge status={detailEvent.status} />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Description
                  </span>
                  <strong className="text-white">{detailEvent.description}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Record / Entity ID
                  </span>
                  <strong className="font-mono text-white">
                    {detailEvent.recordId || '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    File / Report
                  </span>
                  <strong className="text-white">
                    {detailEvent.fileName || detailEvent.reportName || '—'}
                    {detailEvent.fileSize ? ` (${formatBytes(detailEvent.fileSize)})` : ''}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Recipient / Format
                  </span>
                  <strong className="text-white">
                    {detailEvent.recipient || '—'} / {detailEvent.format || detailEvent.fileType || '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Filters Used
                  </span>
                  <strong className="text-white">
                    {detailEvent.filtersUsed || '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    Device &amp; Browser
                  </span>
                  <strong className="text-white">
                    {[detailEvent.device, detailEvent.browser].filter(Boolean).join(' · ') || '—'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#cdd7ff] block">
                    IP Address &amp; Session
                  </span>
                  <strong className="font-mono text-white">
                    {isSuperAdmin ? detailEvent.ipAddress || '—' : 'Restricted'} ·{' '}
                    {detailEvent.sessionDuration || '—'}
                  </strong>
                </div>
              </div>

              {(detailEvent.totalRecords !== undefined ||
                detailEvent.successfulRecords !== undefined) && (
                <div className="border-t border-white/15 pt-3 grid grid-cols-4 gap-2 text-center">
                  <div className="np-spatial-inner-card p-2.5">
                    <span className="text-[10px] text-[#cdd7ff] block">Total</span>
                    <strong className="font-mono text-sm text-white">
                      {detailEvent.totalRecords ?? 0}
                    </strong>
                  </div>
                  <div className="rounded-2xl p-2.5 bg-emerald-500/20 border border-emerald-300/35 text-emerald-200">
                    <span className="text-[10px] block">Success</span>
                    <strong className="font-mono text-sm">
                      {detailEvent.successfulRecords ?? 0}
                    </strong>
                  </div>
                  <div className="rounded-2xl p-2.5 bg-rose-500/20 border border-rose-300/35 text-rose-200">
                    <span className="text-[10px] block">Failed</span>
                    <strong className="font-mono text-sm">
                      {detailEvent.failedRecords ?? 0}
                    </strong>
                  </div>
                  <div className="rounded-2xl p-2.5 bg-amber-500/20 border border-amber-300/35 text-amber-200">
                    <span className="text-[10px] block">Duplicates</span>
                    <strong className="font-mono text-sm">
                      {detailEvent.duplicateRecords ?? 0}
                    </strong>
                  </div>
                </div>
              )}

              {(detailEvent.changes?.length || detailEvent.fieldName) && (
                <div className="border-t border-white/15 pt-3 space-y-2">
                  <span className="text-[11px] font-bold text-[#cdd7ff] block">
                    Before / After Field Changes
                  </span>
                  <div className="np-table-solid overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs text-[#14213d]">
                      <thead>
                        <tr className="bg-[#f1f5fb] text-[#5b6784] text-[10px] font-bold">
                          <th className="py-2 px-3">FIELD</th>
                          <th className="py-2 px-3">BEFORE VALUE</th>
                          <th className="py-2 px-3">AFTER VALUE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#eef1f6]">
                        {(detailEvent.changes && detailEvent.changes.length > 0
                          ? detailEvent.changes
                          : [
                              {
                                fieldName: detailEvent.fieldName || 'Value',
                                previousValue: detailEvent.previousValue || '—',
                                newValue: detailEvent.newValue || '—',
                              },
                            ]
                        ).map((chg, idx) => (
                          <tr key={`${chg.fieldName}-${idx}`}>
                            <td className="py-2 px-3 font-semibold">
                              {chg.fieldName}
                            </td>
                            <td className="py-2 px-3 font-mono text-[#c33e50]">
                              {chg.previousValue}
                            </td>
                            <td className="py-2 px-3 font-mono text-[#0f9d78]">
                              {chg.newValue}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {detailEvent.downloadHistory && detailEvent.downloadHistory.length > 0 && (
                <div className="border-t border-white/15 pt-3 space-y-2">
                  <span className="text-[11px] font-bold text-[#cdd7ff] block">
                    Report Download History
                  </span>
                  <div className="space-y-1.5">
                    {detailEvent.downloadHistory.map((dl, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between np-spatial-inner-card px-3 py-2 text-[11px]"
                      >
                        <span className="font-semibold text-white">
                          {dl.downloadedBy} ({dl.downloadedByRole})
                        </span>
                        <span className="font-mono text-[#cdd7ff]">
                          {formatISTDateTime(dl.downloadedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </SpatialModal>
      )}

      {/* ===================================================================== */}
      {/* SHARE FILE / REPORT MODAL (Spatial 3D Glass Popup)                    */}
      {/* ===================================================================== */}
      {isShareModalOpen && (
        <SpatialModal onClose={() => setIsShareModalOpen(false)} maxWidthClass="max-w-lg">
          <form onSubmit={handleShareSubmit} className="overflow-hidden">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Share File / Report with Staff
                </h3>
                <p className="text-[11px] text-[#cdd7ff]">
                  Records an audited share event and adds the file to the recipient&apos;s Shared Files Vault
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsShareModalOpen(false)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-white">
              <div>
                <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                  Attach Local File (optional — fills name &amp; size automatically)
                </label>
                <input
                  type="file"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setShareFileName(f.name);
                    setShareFileSize(f.size);
                    const low = f.name.toLowerCase();
                    if (low.endsWith('.pdf')) setShareFormat('PDF');
                    else if (low.endsWith('.csv')) setShareFormat('CSV');
                    else if (low.endsWith('.json')) setShareFormat('JSON');
                    else setShareFormat('Excel');
                    if (low.endsWith('.csv') || low.endsWith('.json') || low.endsWith('.txt')) {
                      setShareFileContent(await f.text());
                    }
                  }}
                  className="w-full border border-white/25 bg-white/10 text-white rounded-xl p-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                    File Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={shareFileName}
                    onChange={(e) => setShareFileName(e.target.value)}
                    placeholder="e.g. Exam_Summary.xlsx"
                    className="w-full px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                    Format
                  </label>
                  <select
                    value={shareFormat}
                    onChange={(e) =>
                      setShareFormat(e.target.value as 'PDF' | 'Excel' | 'CSV' | 'JSON')
                    }
                    className="w-full px-2.5 py-2"
                  >
                    <option value="Excel">Excel</option>
                    <option value="PDF">PDF</option>
                    <option value="CSV">CSV</option>
                    <option value="JSON">JSON</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                    Source Module
                  </label>
                  <select
                    value={shareSourceModule}
                    onChange={(e) => setShareSourceModule(e.target.value)}
                    className="w-full px-2.5 py-2"
                  >
                    {moduleOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                    Recipient Staff *
                  </label>
                  <select
                    required
                    value={shareRecipientId}
                    onChange={(e) => setShareRecipientId(e.target.value)}
                    className="w-full px-2.5 py-2"
                  >
                    {staffUsers
                      .filter((u) => u.status !== 'INACTIVE')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#cdd7ff] mb-1">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={shareNote}
                  onChange={(e) => setShareNote(e.target.value)}
                  placeholder="Context for recipient..."
                  className="w-full px-2.5 py-2"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/15 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsShareModalOpen(false)}
                className="px-4 py-2 rounded-full border border-white/25 bg-white/10 text-xs font-bold text-white hover:bg-white/20 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sharingInProgress}
                className="np-clay-v px-5 py-2 text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {sharingInProgress ? 'Sharing...' : 'Share & Record Audit'}
              </button>
            </div>
          </form>
        </SpatialModal>
      )}
    </div>
  );
};
