import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PhoneCall,
  CheckCircle2,
  Clock,
  RotateCcw,
  Download,
  Printer,
  Filter,
  Calendar,
  TrendingUp,
  TrendingDown,
  X,
  Send,
  AlertCircle,
  Loader2,
  Eye,
  Users,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  AdmissionTrendReportType,
  AdmissionTrendResult,
  CallSourceFilter,
  CallingAnalyticsKpiDetailItem,
  MentorCallTrackingRow,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  exportAssignCallXLSX,
  exportBatchAssignedXLSX,
  exportCompleteCallingReportXLSX,
  exportDailyCallXLSX,
  exportMentorCallTrackingXLSX,
  exportPendingCallXLSX,
} from '../../services/excelIngestion';
import { formatISTDateTime, getTodayCalendarDate, shiftISTDate } from '../../services/antiCheat';
import { ManualReminderRequest } from '../common/NotificationCenter';
import { SpatialModal } from '../common/SpatialModal';

interface CallingAnalyticsDashboardProps {
  currentUser: User;
  activeSessionId?: string;
  onRequestManualReminder?: (req: Omit<ManualReminderRequest, 'ts'>) => void;
}

export const CallingAnalyticsDashboard: React.FC<CallingAnalyticsDashboardProps> = ({
  activeSessionId,
  onRequestManualReminder,
}) => {
  const todayIST = getTodayCalendarDate();
  const sevenDaysAgoIST = shiftISTDate(todayIST, -6);
  const thirtyDaysAgoIST = shiftISTDate(todayIST, -29);

  // Live refresh ticker triggered on crmDb mutations
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setRefreshTick((t) => t + 1));
    return unsub;
  }, [activeSessionId]);

  // Global Reporting Period (Top 4 KPI Cards only)
  const [gFromInput, setGFromInput] = useState<string>(sevenDaysAgoIST);
  const [gToInput, setGToInput] = useState<string>(todayIST);
  const [gAppliedFrom, setGAppliedFrom] = useState<string>(sevenDaysAgoIST);
  const [gAppliedTo, setGAppliedTo] = useState<string>(todayIST);

  // Section 01: Assign Call Independent Filters
  const [aFrom, setAFrom] = useState<string>(thirtyDaysAgoIST);
  const [aTo, setATo] = useState<string>(todayIST);
  const [aSource, setASource] = useState<CallSourceFilter>('ALL');
  const [aSourceRecord, setASourceRecord] = useState<string>('ALL');
  const [aMentor, setAMentor] = useState<string>('ALL');

  // Section 02: Batch Assigned Independent Master-Detail & History Filters
  const [selectedBatchName, setSelectedBatchName] = useState<string>('');
  const [bhFrom, setBhFrom] = useState<string>(thirtyDaysAgoIST);
  const [bhTo, setBhTo] = useState<string>(todayIST);
  const [bhBatch, setBhBatch] = useState<string>('ALL');
  const [bhMentor, setBhMentor] = useState<string>('ALL');
  const [bhStatus, setBhStatus] = useState<'ALL' | 'Done' | 'Pending' | 'Partial'>('ALL');

  // Section 03: Pending Call Independent Filters (Graph-only)
  const [pFrom, setPFrom] = useState<string>(sevenDaysAgoIST);
  const [pTo, setPTo] = useState<string>(todayIST);
  const [pMode, setPMode] = useState<'ALL' | 'SINGLE'>('ALL');
  const [pMentor, setPMentor] = useState<string>('ALL');

  // Section 04: Daily Call Independent Filters (Graph-only)
  const [dFrom, setDFrom] = useState<string>(sevenDaysAgoIST);
  const [dTo, setDTo] = useState<string>(todayIST);
  const [dMode, setDMode] = useState<'ALL' | 'SINGLE'>('ALL');
  const [dMentor, setDMentor] = useState<string>('ALL');

  // Section 05: Mentor Call Tracking Independent Filters
  const [tCallFrom, setTCallFrom] = useState<string>(thirtyDaysAgoIST);
  const [tCallTo, setTCallTo] = useState<string>(todayIST);
  const [tAssignFrom, setTAssignFrom] = useState<string>('');
  const [tAssignTo, setTAssignTo] = useState<string>('');
  const [tMentor, setTMentor] = useState<string>('ALL');
  const [tCallStatus, setTCallStatus] = useState<'ALL' | 'Yes' | 'No'>('ALL');

  // Interactive Modals & Export Feedback
  const [kpiModal, setKpiModal] = useState<{
    title: string;
    subtitle: string;
    items: CallingAnalyticsKpiDetailItem[];
  } | null>(null);

  // Admission Trend Analysis State (V4 Single Dynamic Chart)
  const admissionBounds = useMemo(
    () => crmDb.getAdmissionTrendDateBounds(activeSessionId),
    [refreshTick, activeSessionId]
  );
  const [admFrom, setAdmFrom] = useState<string>(() => crmDb.getAdmissionTrendDateBounds(activeSessionId).minDate);
  const [admTo, setAdmTo] = useState<string>(() => crmDb.getAdmissionTrendDateBounds(activeSessionId).maxDate);
  const [admBatch, setAdmBatch] = useState<string>('none');
  const [admMentor, setAdmMentor] = useState<string>('none');
  const [admPeriod, setAdmPeriod] = useState<AdmissionTrendReportType>('monthly');
  const lastAdmissionBarClickRef = useRef<number>(0);

  const admDateError =
    admFrom && admTo && admFrom > admTo ? 'Date From cannot be later than Date To.' : '';

  const admissionTrendState = useMemo<{
    data: AdmissionTrendResult | null;
    error: string | null;
  }>(() => {
    try {
      const result = crmDb.getAdmissionTrendAnalytics({
        fromDate: admFrom,
        toDate: admTo,
        batchFilter: admBatch,
        mentorFilter: admMentor,
        reportType: admPeriod,
        sessionId: activeSessionId,
      });
      return { data: result, error: null };
    } catch (err: any) {
      return {
        data: null,
        error: err?.message || 'Unable to load admission trend analytics from CRM database.',
      };
    }
  }, [admFrom, admTo, admBatch, admMentor, admPeriod, refreshTick, activeSessionId]);

  const admissionTrend = admissionTrendState.data;

  const openAdmissionDrilldown = (
    bucketKey: string,
    bucketLabel: string,
    seriesKey: string,
    seriesLabel: string
  ) => {
    if (!admissionTrend) return;
    const cellKey = `${bucketKey}::${seriesKey}`;
    const matchingStudents = admissionTrend.matchedStudentsByCell[cellKey] || [];
    const contextParts = [bucketLabel];
    if (admissionTrend.mode === 'MENTOR_WISE') {
      contextParts.push(`Mentor: ${seriesLabel}`);
      if (admBatch !== 'none' && admBatch !== 'all') contextParts.push(`Batch: ${admBatch}`);
    } else if (admissionTrend.mode === 'BATCH_WISE') {
      contextParts.push(`Batch: ${seriesLabel}`);
      if (admMentor !== 'none' && admMentor !== 'all') contextParts.push(`Mentor: ${admMentor}`);
    } else if (admissionTrend.mode === 'COMBINED_TREND') {
      contextParts.push(`${admBatch} · ${admMentor}`);
    }

    setChartDrilldown({
      title: `${contextParts.join(' · ')} · Admission Details`,
      subtitle: `${matchingStudents.length} matching admission record${matchingStudents.length === 1 ? '' : 's'}`,
      columns: ['Admission Date', 'Student ID', 'Student Name', 'Mentor Name', 'Batch Name'],
      rows: matchingStudents.map((st) => [
        st.admissionDate,
        st.studentId,
        st.studentName,
        st.mentorName,
        st.batchName,
      ]),
    });
  };

  const [chartDrilldown, setChartDrilldown] = useState<{
    title: string;
    subtitle: string;
    columns: string[];
    rows: (string | number)[][];
  } | null>(null);

  const [selectedTrackerRow, setSelectedTrackerRow] = useState<MentorCallTrackingRow | null>(null);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [dashNotice, setDashNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setDashNotice({ text, type });
    setTimeout(() => setDashNotice(null), 4000);
  };

  // Fetch All Mentors (for Section 03, 04, 05 dropdowns)
  const allMentors = useMemo(() => crmDb.getMentors(), [refreshTick]);

  // 1. Global KPI Data
  const kpiData = useMemo(
    () =>
      crmDb.getCallingAnalyticsKPIs({
        fromDate: gAppliedFrom,
        toDate: gAppliedTo,
      }),
    [gAppliedFrom, gAppliedTo, refreshTick, activeSessionId]
  );

  // 2. Section 01: Assign Call Data
  const assignData = useMemo(
    () =>
      crmDb.getAssignCallAnalytics({
        fromDate: aFrom,
        toDate: aTo,
        callSource: aSource,
        sourceRecordName: aSourceRecord,
        mentorId: aMentor,
      }),
    [aFrom, aTo, aSource, aSourceRecord, aMentor, refreshTick, activeSessionId]
  );

  // Sync dynamic Source Record / Mentor selections if filtered options narrow
  useEffect(() => {
    if (aSourceRecord !== 'ALL' && !assignData.sourceRecordOptions.includes(aSourceRecord)) {
      setASourceRecord('ALL');
    }
  }, [assignData.sourceRecordOptions]);

  useEffect(() => {
    if (aMentor !== 'ALL' && !assignData.mentorOptions.some((m) => m.id === aMentor)) {
      setAMentor('ALL');
    }
  }, [assignData.mentorOptions]);

  // 3. Section 02: Batch Assigned Data
  const batchData = useMemo(
    () =>
      crmDb.getBatchAssignedAnalytics({
        historyFrom: bhFrom,
        historyTo: bhTo,
        historyBatch: bhBatch,
        historyMentorId: bhMentor,
        historyStatus: bhStatus,
      }),
    [bhFrom, bhTo, bhBatch, bhMentor, bhStatus, refreshTick, activeSessionId]
  );

  const activeBatchName = useMemo(() => {
    if (
      selectedBatchName &&
      batchData.batchSummary.some((b) => b.batchName === selectedBatchName)
    ) {
      return selectedBatchName;
    }
    return batchData.batchSummary[0]?.batchName || '';
  }, [selectedBatchName, batchData.batchSummary]);

  const activeBatchMentors = activeBatchName
    ? batchData.mentorsByBatch[activeBatchName] || []
    : [];

  // 4. Section 03: Pending Call Trend Data (Graph-only)
  const pendingData = useMemo(
    () =>
      crmDb.getPendingCallTrend({
        fromDate: pFrom,
        toDate: pTo,
        mode: pMode,
        mentorId: pMode === 'SINGLE' ? pMentor : 'ALL',
      }),
    [pFrom, pTo, pMode, pMentor, refreshTick, activeSessionId]
  );

  // 5. Section 03A: Call Back / Call After Some Time Data
  const callbackRows = useMemo(
    () => crmDb.getCallBackScheduleRows({}),
    [refreshTick, activeSessionId]
  );

  // 6. Section 04: Daily Call Activity Data (Graph-only)
  const dailyData = useMemo(
    () =>
      crmDb.getDailyCallActivity({
        fromDate: dFrom,
        toDate: dTo,
        mode: dMode,
        mentorId: dMode === 'SINGLE' ? dMentor : 'ALL',
      }),
    [dFrom, dTo, dMode, dMentor, refreshTick, activeSessionId]
  );

  // 7. Section 05: Mentor Call Tracking Data
  const trackerData = useMemo(
    () =>
      crmDb.getMentorCallTracking({
        callFrom: tCallFrom,
        callTo: tCallTo,
        assignFrom: tAssignFrom,
        assignTo: tAssignTo,
        mentorId: tMentor,
        callStatus: tCallStatus,
      }),
    [tCallFrom, tCallTo, tAssignFrom, tAssignTo, tMentor, tCallStatus, refreshTick, activeSessionId]
  );

  // Dynamic Label for Section 01 Source Record Dropdown
  const sourceItemLabel =
    aSource === 'Batch'
      ? 'Batch Name'
      : aSource === 'Campaign'
      ? 'Campaign Name'
      : aSource === 'Internal Data'
      ? 'Internal Data Name'
      : aSource === 'External Lead'
      ? 'External Lead Name'
      : 'Source Record';

  // Section 01 Chart Data
  const assignChartData = useMemo(
    () =>
      assignData.mentorSummary.map((m) => ({
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        shortName: m.mentorName.length > 15 ? `${m.mentorName.slice(0, 13)}..` : m.mentorName,
        Assigned: m.assigned,
        Done: m.done,
        Pending: m.pending,
        completionRatio: m.completionRatio,
      })),
    [assignData.mentorSummary]
  );

  // Helper for safe single-function XLSX export feedback
  const runExport = (key: string, label: string, fn: () => void) => {
    setExportBusy(key);
    try {
      fn();
      notify(`${label} downloaded (.xlsx).`, 'success');
    } catch (err: any) {
      notify(err?.message || `Failed to export ${label}.`, 'error');
    } finally {
      setTimeout(() => setExportBusy(null), 300);
    }
  };

  const handleCompleteReportDownload = () => {
    runExport('complete', 'Complete 11-Sheet Calling Report', () =>
      exportCompleteCallingReportXLSX({
        assign: assignData,
        batch: batchData,
        pending: pendingData,
        daily: dailyData,
        tracking: trackerData,
        generatedAtIST: formatISTDateTime(new Date()),
      })
    );
  };

  const renderDeltaBadge = (pct: number | null) => {
    if (pct === null) return null;
    const isUp = pct >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
          isUp ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
        }`}
      >
        {isUp ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />}
        {pct > 0 ? `+${pct}%` : `${pct}%`}
      </span>
    );
  };

  const applyGlobalPreset = (daysBack: number) => {
    const start = shiftISTDate(todayIST, -daysBack);
    setGFromInput(start);
    setGToInput(todayIST);
    setGAppliedFrom(start);
    setGAppliedTo(todayIST);
  };

  const openAssignMentorDrilldown = (mentorId: string, mentorName: string) => {
    const matching = assignData.studentDetails.filter((s) => s.mentorId === mentorId);
    setChartDrilldown({
      title: `Assigned Students · ${mentorName}`,
      subtitle: `${matching.length} assigned records (${assignData.fromDate} to ${assignData.toDate})`,
      columns: ['Assignment Date', 'Call Source', 'Source Record', 'Student ID', 'Student Name', 'Status', 'Attempts'],
      rows: matching.map((s) => [
        s.assignmentDate,
        s.callSource,
        s.sourceRecordName,
        s.studentId,
        s.studentName,
        s.callStatus,
        s.attempts,
      ]),
    });
  };

  const openPendingPointDrilldown = (dateStr: string) => {
    const matching = pendingData.studentRows.filter((s) => s.assignmentDate === dateStr);
    setChartDrilldown({
      title: `Pending Calls · ${dateStr}`,
      subtitle: `${matching.length} open pending calls on ${dateStr}`,
      columns: ['Assignment Date', 'Source', 'Source Record', 'Mentor', 'Student ID', 'Student Name', 'Phone'],
      rows: matching.map((s) => [
        s.assignmentDate,
        s.callSource,
        s.sourceRecordName,
        s.mentorName,
        s.studentId,
        s.studentName,
        s.phone,
      ]),
    });
  };

  const openDailyPointDrilldown = (dateStr: string) => {
    const matching = dailyData.studentCallDetails.filter((d) => d.callDate === dateStr);
    setChartDrilldown({
      title: `Daily Call Activity · ${dateStr}`,
      subtitle: `${matching.length} contacted student records on ${dateStr}`,
      columns: ['Call Date', 'Mentor', 'Student ID', 'Student Name', 'Batch / Campaign', 'Attempts', 'Duration (s)'],
      rows: matching.map((d) => [
        d.callDate,
        d.mentorName,
        d.studentId,
        d.studentName,
        d.batchOrCampaign,
        d.attempts,
        d.durationSec,
      ]),
    });
  };

  return (
    <div className="space-y-5 text-[#102044]">
      {/* Floating Status Toast */}
      {dashNotice && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-lg shadow-xl border flex items-center gap-2 text-xs font-semibold ${
            dashNotice.type === 'error'
              ? 'bg-rose-950 text-white border-rose-700'
              : 'bg-[#071b45] text-white border-slate-700'
          }`}
        >
          {dashNotice.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          )}
          <span>{dashNotice.text}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* EXECUTIVE INTRO & COMPLETE 11-SHEET EXCEL EXPORT                      */}
      {/* ===================================================================== */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#2463eb]">
              Operations Intelligence
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[#102044] mt-0.5">
              Calling Analytics
            </h1>
            <p className="text-xs text-[#71809b] mt-0.5">
              Assignment visibility, mentor productivity, batch progress, and real-time calling audit.
            </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            disabled={exportBusy === 'complete'}
            onClick={handleCompleteReportDownload}
            className="np-clay-v px-4 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
          >
            {exportBusy === 'complete' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Download Complete Report (11 Sheets .xlsx)</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="np-chip px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Dashboard</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* GLOBAL REPORTING PERIOD BAR (Applies strictly to Top 4 KPI Cards)     */}
      {/* ===================================================================== */}
      <div className="np-glass-card px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Calendar className="w-4 h-4 text-[#7c5cff] shrink-0" />
          <div>
            <div className="text-xs font-extrabold text-[#102044]">
              Global Reporting Period · applies to all four KPI cards
            </div>
            <div className="text-[10px] font-semibold text-[#71809b]">
              Active Window: <span className="font-mono font-bold text-[#102044]">{kpiData.fromDate}</span> to{' '}
              <span className="font-mono font-bold text-[#102044]">{kpiData.toDate}</span> (IST)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2.5 text-xs">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyGlobalPreset(0)}
              className={`np-chip px-3 py-1.5 font-bold text-[11px] cursor-pointer ${
                gAppliedFrom === todayIST && gAppliedTo === todayIST ? 'on' : ''
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyGlobalPreset(6)}
              className={`np-chip px-3 py-1.5 font-bold text-[11px] cursor-pointer ${
                gAppliedFrom === sevenDaysAgoIST && gAppliedTo === todayIST ? 'on' : ''
              }`}
            >
              Last 7 Days
            </button>
            <button
              type="button"
              onClick={() => applyGlobalPreset(29)}
              className={`np-chip px-3 py-1.5 font-bold text-[11px] cursor-pointer ${
                gAppliedFrom === thirtyDaysAgoIST && gAppliedTo === todayIST ? 'on' : ''
              }`}
            >
              Last 30 Days
            </button>
          </div>

          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
              Date From
            </label>
            <input
              type="date"
              value={gFromInput}
              onChange={(e) => setGFromInput(e.target.value)}
              className="np-neu h-9 px-3 text-[11px] font-mono"
            />
          </div>

          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
              Date To
            </label>
            <input
              type="date"
              value={gToInput}
              onChange={(e) => setGToInput(e.target.value)}
              className="np-neu h-9 px-3 text-[11px] font-mono"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setGAppliedFrom(gFromInput);
              setGAppliedTo(gToInput);
            }}
            className="np-clay h-9 px-4 font-extrabold text-[11px] cursor-pointer"
          >
            Apply Period
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TOP 4 CLICKABLE KPI CARDS (Glassmorphism + Bento Hot/Risk Highlights) */}
      {/* ===================================================================== */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" id="overview">
        {/* Card 1: Call Assign */}
        <button
          type="button"
          onClick={() =>
            setKpiModal({
              title: 'Call Assign · Detailed Records',
              subtitle: `${kpiData.callAssign} assigned calls in period (${kpiData.fromDate} to ${kpiData.toDate})`,
              items: kpiData.items.assign,
            })
          }
          className="text-left np-tile hover:-translate-y-0.5 flex items-center gap-3.5 transition-all cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#d4c8ff] text-[#4a2eb0] flex items-center justify-center shrink-0 shadow-xs">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#5b6784]">
                Call Assign
              </span>
              {renderDeltaBadge(kpiData.deltas.callAssignPct)}
            </div>
            <div className="text-3xl font-extrabold text-[#14213d] tabular-nums mt-0.5">
              {kpiData.callAssign}
            </div>
            <div className="text-[10px] font-semibold text-[#5b6784] group-hover:text-[#7c5cff] truncate">
              Total assigned calls · Click to inspect
            </div>
          </div>
        </button>

        {/* Card 2: Call Complete (Bento Hot Emerald Tile) */}
        <button
          type="button"
          onClick={() =>
            setKpiModal({
              title: 'Call Complete · Detailed Records',
              subtitle: `${kpiData.callComplete} completed calls in period (${kpiData.fromDate} to ${kpiData.toDate})`,
              items: kpiData.items.complete,
            })
          }
          className="text-left np-tile np-tile-hot hover:-translate-y-0.5 flex items-center gap-3.5 transition-all cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#b9f0d9] text-[#0a6b4f] flex items-center justify-center shrink-0 shadow-xs">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#5b6784]">
                Call Complete
              </span>
              {renderDeltaBadge(kpiData.deltas.callCompletePct)}
            </div>
            <div className="text-3xl font-extrabold text-[#0f9d78] tabular-nums mt-0.5">
              {kpiData.callComplete}
            </div>
            <div className="text-[10px] font-semibold text-[#5b6784] group-hover:text-[#0f9d78] truncate">
              Completed calls · Click to inspect
            </div>
          </div>
        </button>

        {/* Card 3: Call Pending */}
        <button
          type="button"
          onClick={() =>
            setKpiModal({
              title: 'Call Pending · Detailed Records',
              subtitle: `${kpiData.callPending} pending open calls in period (${kpiData.fromDate} to ${kpiData.toDate})`,
              items: kpiData.items.pending,
            })
          }
          className="text-left np-tile hover:-translate-y-0.5 flex items-center gap-3.5 transition-all cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#ffd9bd] text-[#9a4a0a] flex items-center justify-center shrink-0 shadow-xs">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#5b6784]">
                Call Pending
              </span>
              {renderDeltaBadge(kpiData.deltas.callPendingPct)}
            </div>
            <div className="text-3xl font-extrabold text-[#e58a21] tabular-nums mt-0.5">
              {kpiData.callPending}
            </div>
            <div className="text-[10px] font-semibold text-[#5b6784] group-hover:text-[#e58a21] truncate">
              Open assigned calls · Click to inspect
            </div>
          </div>
        </button>

        {/* Card 4: Call Back (Bento Risk Pink/Rose Tile) */}
        <button
          type="button"
          onClick={() =>
            setKpiModal({
              title: 'Call Back · Scheduled Callbacks',
              subtitle: `${kpiData.callBack} scheduled callbacks in period (${kpiData.fromDate} to ${kpiData.toDate})`,
              items: kpiData.items.callback,
            })
          }
          className="text-left np-tile np-tile-risk hover:-translate-y-0.5 flex items-center gap-3.5 transition-all cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#ffedef] text-[#c33e50] flex items-center justify-center shrink-0 shadow-xs">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#5b6784]">
                Call Back
              </span>
              {renderDeltaBadge(kpiData.deltas.callBackPct)}
            </div>
            <div className="text-3xl font-extrabold text-[#c33e50] tabular-nums mt-0.5">
              {kpiData.callBack}
            </div>
            <div className="text-[10px] font-semibold text-[#5b6784] group-hover:text-[#c33e50] truncate">
              Scheduled callbacks · Click to inspect
            </div>
          </div>
        </button>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 01: ASSIGN CALL                                               */}
      {/* ===================================================================== */}
      <section id="assign" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
              01 / Assignment Analysis
            </div>
            <h2 className="text-sm font-bold text-[#102044] mt-0.5">Assign Call</h2>
            <p className="text-[11px] text-[#71809b]">
              Filter by Date, Call Source, dynamic Source Record, and view ONLY Mentors assigned to that source record.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              runExport('assign', 'Assign Call Report', () => exportAssignCallXLSX(assignData))
            }
            className="px-3 py-1.5 rounded-lg bg-[#f0fbf5] hover:bg-[#e1f6eb] text-[#138153] border border-[#c8edda] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Assign Call Filter Strip */}
          <div className="p-3 bg-[#f7f9fd] border border-[#e8eef7] rounded-lg flex flex-wrap items-end gap-2.5 text-xs">
            <div className="flex flex-col gap-1 min-w-[130px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Date From
              </label>
              <input
                type="date"
                value={aFrom}
                onChange={(e) => setAFrom(e.target.value)}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[130px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Date To
              </label>
              <input
                type="date"
                value={aTo}
                onChange={(e) => setATo(e.target.value)}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[140px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Source
              </label>
              <select
                value={aSource}
                onChange={(e) => {
                  setASource(e.target.value as CallSourceFilter);
                  setASourceRecord('ALL');
                  setAMentor('ALL');
                }}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
              >
                <option value="ALL">All Sources</option>
                <option value="Batch">Batch</option>
                <option value="Campaign">Campaign</option>
                <option value="Internal Data">Internal Data</option>
                <option value="External Lead">External Lead</option>
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-[175px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                {sourceItemLabel}
              </label>
              <select
                value={aSourceRecord}
                onChange={(e) => {
                  setASourceRecord(e.target.value);
                  setAMentor('ALL');
                }}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
              >
                <option value="ALL">
                  All {aSource === 'ALL' ? 'Source Records' : `${sourceItemLabel}s`} ({assignData.sourceRecordOptions.length})
                </option>
                {assignData.sourceRecordOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-[165px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Mentor Name
              </label>
              <select
                value={aMentor}
                onChange={(e) => setAMentor(e.target.value)}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
              >
                <option value="ALL">
                  All Assigned Mentors ({assignData.mentorOptions.length})
                </option>
                {assignData.mentorOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setAFrom(thirtyDaysAgoIST);
                setATo(todayIST);
                setASource('ALL');
                setASourceRecord('ALL');
                setAMentor('ALL');
              }}
              className="h-8 px-3 rounded-md border border-[#dbe4f0] bg-white hover:bg-slate-50 text-[#334563] font-bold text-[11px] cursor-pointer"
            >
              Reset
            </button>

            <div className="ml-auto text-[10px] text-[#63738f] flex items-center gap-1">
              <Filter className="w-3 h-3" />
              <span>
                {assignData.studentDetails.length} records · {assignData.mentorSummary.length} mentors
              </span>
            </div>
          </div>

          {/* Chart + Summary Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Grouped BarChart */}
            <div className="lg:col-span-7 border border-white/15 rounded-xl p-3.5 bg-[#0d152c]/60">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-[#e8eeff]">Mentor-Wise Calling Allocation</h3>
                <span className="text-[10px] text-[#b4bfe0]">Click any mentor bar to drill down</span>
              </div>
              {assignChartData.length === 0 ? (
                <div className="h-[240px] flex flex-col items-center justify-center text-xs text-[#b4bfe0]">
                  <Users className="w-6 h-6 mb-1 opacity-40" />
                  <span>No call assignments match selected filters.</span>
                </div>
              ) : (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={assignChartData}
                      margin={{ top: 8, right: 14, left: -12, bottom: 4 }}
                      onClick={(state: any) => {
                        const idx = Number(state?.activeTooltipIndex);
                        if (!isNaN(idx) && assignChartData[idx]) {
                          openAssignMentorDrilldown(
                            assignChartData[idx].mentorId,
                            assignChartData[idx].mentorName
                          );
                        }
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(201, 211, 245, 0.14)" />
                      <XAxis dataKey="shortName" stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                      <YAxis allowDecimals={false} stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                      <Tooltip
                        cursor={{ fill: 'rgba(143, 123, 255, 0.14)' }}
                        contentStyle={{
                          backgroundColor: '#101f3e',
                          border: 'none',
                          borderRadius: '8px',
                          color: '#fff',
                          fontSize: '11px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="Assigned" fill="#8e75ff" radius={[12, 12, 8, 8]} cursor="pointer" />
                      <Bar dataKey="Done" fill="#34d3a3" radius={[12, 12, 8, 8]} cursor="pointer" />
                      <Bar dataKey="Pending" fill="#ffb88a" radius={[12, 12, 8, 8]} cursor="pointer" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* 5-Column Summary Table */}
            <div className="lg:col-span-5 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-[#102044]">Mentor Assignment Summary</h3>
                <span className="text-[10px] text-[#71809b]">{assignData.mentorSummary.length} mentors</span>
              </div>
              <div className="border border-[#e2e9f4] rounded-xl overflow-hidden flex-1">
                <div className="overflow-x-auto max-h-[268px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                      <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                        <th className="py-2.5 px-3">Mentor Name</th>
                        <th className="py-2.5 px-2 text-center">Assigned</th>
                        <th className="py-2.5 px-2 text-center">Done</th>
                        <th className="py-2.5 px-2 text-center">Pending</th>
                        <th className="py-2.5 px-3 text-right">Completion Ratio</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e2e9f4]">
                      {assignData.mentorSummary.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-[#71809b]">
                            No records match selected Assign Call filters.
                          </td>
                        </tr>
                      ) : (
                        assignData.mentorSummary.map((m) => (
                          <tr
                            key={m.mentorId}
                            onClick={() => openAssignMentorDrilldown(m.mentorId, m.mentorName)}
                            className="hover:bg-[#f5f8ff] cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-3 font-bold text-[#102044]">{m.mentorName}</td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums">{m.assigned}</td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[#169b62] font-bold">
                              {m.done}
                            </td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[#e58a21] font-bold">
                              {m.pending}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#169b62]">
                              {m.completionRatio}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 02: BATCH ASSIGNED (Independent of Assign Call Filters)       */}
      {/* ===================================================================== */}
      <section id="batch" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
              02 / Batch &amp; Mentor Mapping
            </div>
            <h2 className="text-sm font-bold text-[#102044] mt-0.5">Batch Assigned</h2>
            <p className="text-[11px] text-[#71809b]">
              Independent batch breakdown and historical assignment snapshot. Assign Call filters above never alter this section.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              runExport('batch', 'Batch Assigned Report', () => exportBatchAssignedXLSX(batchData))
            }
            className="px-3 py-1.5 rounded-lg bg-[#f0fbf5] hover:bg-[#e1f6eb] text-[#138153] border border-[#c8edda] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-5">
          {/* Master-Detail Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: All Batches */}
            <div className="lg:col-span-7 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-[#102044]">All Batches</h3>
                <span className="text-[10px] text-[#71809b]">{batchData.batchSummary.length} batches · Click row to inspect mentors</span>
              </div>
              <div className="border border-[#e2e9f4] rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-[280px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                      <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                        <th className="py-2.5 px-3">Batch Name</th>
                        <th className="py-2.5 px-2 text-center">Students</th>
                        <th className="py-2.5 px-2 text-center">Assigned</th>
                        <th className="py-2.5 px-2 text-center">Done</th>
                        <th className="py-2.5 px-2 text-center">Pending</th>
                        <th className="py-2.5 px-3 text-center">Attempts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e2e9f4]">
                      {batchData.batchSummary.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#71809b]">
                            No batches available in active session.
                          </td>
                        </tr>
                      ) : (
                        batchData.batchSummary.map((b) => {
                          const isSelected = b.batchName === activeBatchName;
                          return (
                            <tr
                              key={b.batchName}
                              onClick={() => setSelectedBatchName(b.batchName)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-[#fff9e9]' : 'hover:bg-[#f5f8ff]'
                              }`}
                            >
                              <td className="py-2.5 px-3 font-bold text-[#102044]">{b.batchName}</td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">{b.studentsCount}</td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums font-bold text-[#2463eb]">
                                {b.assigned}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums font-bold text-[#169b62]">
                                {b.done}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums font-bold text-[#e58a21]">
                                {b.pending}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono tabular-nums">{b.attempts}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right: Mentors for Selected Batch */}
            <div className="lg:col-span-5 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-[#102044] truncate">
                  Mentors · {activeBatchName || 'None Selected'}
                </h3>
                <span className="text-[10px] text-[#71809b]">{activeBatchMentors.length} mentors</span>
              </div>
              <div className="border border-[#e2e9f4] rounded-xl overflow-hidden flex-1">
                <div className="overflow-x-auto max-h-[280px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                      <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                        <th className="py-2.5 px-3">Mentor Name</th>
                        <th className="py-2.5 px-2 text-center">Assigned</th>
                        <th className="py-2.5 px-2 text-center">Done</th>
                        <th className="py-2.5 px-2 text-center">Pending</th>
                        <th className="py-2.5 px-3 text-center">Attempts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e2e9f4]">
                      {activeBatchMentors.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[#71809b]">
                            No mentor assignments recorded for this batch.
                          </td>
                        </tr>
                      ) : (
                        activeBatchMentors.map((m) => (
                          <tr key={`${m.batchName}-${m.mentorId}`} className="hover:bg-[#f5f8ff]">
                            <td className="py-2.5 px-3 font-bold text-[#102044]">{m.mentorName}</td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums">{m.assigned}</td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[#169b62] font-bold">
                              {m.done}
                            </td>
                            <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[#e58a21] font-bold">
                              {m.pending}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono tabular-nums">{m.attempts}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Batch Assigned – Assignment History */}
          <div className="pt-2 border-t border-[#e2e9f4] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h3 className="text-xs font-bold text-[#102044]">
                Batch Assigned – Assignment History
              </h3>
              <span className="text-[10px] text-[#71809b]">
                Historical assignments preserving original assignment date with live Done/Pending counts
              </span>
            </div>

            <div className="p-3 bg-[#f7f9fd] border border-[#e8eef7] rounded-lg flex flex-wrap items-end gap-2.5 text-xs">
              <div className="flex flex-col gap-1 min-w-[130px]">
                <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                  Date From
                </label>
                <input
                  type="date"
                  value={bhFrom}
                  onChange={(e) => setBhFrom(e.target.value)}
                  className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-1 min-w-[130px]">
                <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                  Date To
                </label>
                <input
                  type="date"
                  value={bhTo}
                  onChange={(e) => setBhTo(e.target.value)}
                  className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-1 min-w-[165px]">
                <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                  Batch Name
                </label>
                <select
                  value={bhBatch}
                  onChange={(e) => setBhBatch(e.target.value)}
                  className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Batches</option>
                  {batchData.availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1 min-w-[155px]">
                <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                  Mentor Name
                </label>
                <select
                  value={bhMentor}
                  onChange={(e) => setBhMentor(e.target.value)}
                  className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Mentors</option>
                  {batchData.availableMentors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1 min-w-[135px]">
                <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                  Assignment Status
                </label>
                <select
                  value={bhStatus}
                  onChange={(e) => setBhStatus(e.target.value as any)}
                  className="h-8 px-2.5 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Done">Done</option>
                  <option value="Pending">Pending</option>
                  <option value="Partial">Partial</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBhFrom(thirtyDaysAgoIST);
                  setBhTo(todayIST);
                  setBhBatch('ALL');
                  setBhMentor('ALL');
                  setBhStatus('ALL');
                }}
                className="h-8 px-3 rounded-md border border-[#dbe4f0] bg-white hover:bg-slate-50 text-[#334563] font-bold text-[11px] cursor-pointer"
              >
                Reset
              </button>
            </div>

            <div className="border border-[#e2e9f4] rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                    <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                      <th className="py-2.5 px-3">Assignment Date</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Mentor</th>
                      <th className="py-2.5 px-2 text-center">Assigned</th>
                      <th className="py-2.5 px-2 text-center">Done</th>
                      <th className="py-2.5 px-2 text-center">Pending</th>
                      <th className="py-2.5 px-2 text-center">Attempts</th>
                      <th className="py-2.5 px-2 text-center">Total Student</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e2e9f4]">
                    {batchData.assignmentHistory.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-[#71809b]">
                          No historical batch assignments match filters.
                        </td>
                      </tr>
                    ) : (
                      batchData.assignmentHistory.map((h) => (
                        <tr
                          key={`${h.assignmentDate}-${h.batchName}-${h.mentorId}`}
                          className="hover:bg-[#f5f8ff]"
                        >
                          <td className="py-2 px-3 font-mono">{h.assignmentDate}</td>
                          <td className="py-2 px-3 font-bold text-[#102044]">{h.batchName}</td>
                          <td className="py-2 px-3">{h.mentorName}</td>
                          <td className="py-2 px-2 text-center font-mono">{h.assignedCount}</td>
                          <td className="py-2 px-2 text-center font-mono text-[#169b62] font-bold">
                            {h.doneCount}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-[#e58a21] font-bold">
                            {h.pendingCount}
                          </td>
                          <td className="py-2 px-2 text-center font-mono">{h.attemptsCount}</td>
                          <td className="py-2 px-2 text-center font-mono">{h.totalStudentsInBatch}</td>
                          <td className="py-2 px-3 text-right">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                                h.status === 'Done'
                                  ? 'bg-[#e9f8f0] text-[#138153]'
                                  : h.status === 'Partial'
                                  ? 'bg-[#fff4e7] text-[#b4690e]'
                                  : 'bg-[#f1f3f7] text-[#68758c]'
                              }`}
                            >
                              {h.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTIONS 03 & 04 (SIDE-BY-SIDE GRAPH-ONLY PANELS) + 03A CALLBACK      */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* SECTION 03: PENDING CALL (Graph-Only) */}
        <section id="pending" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
                03 / Pending Call Trend
              </div>
              <h2 className="text-sm font-bold text-[#102044] mt-0.5">Pending Call</h2>
              <p className="text-[11px] text-[#71809b]">
                Graph-only view · Click any point to inspect pending students.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runExport('pending', 'Pending Call Report', () => exportPendingCallXLSX(pendingData))
              }
              className="px-3 py-1.5 rounded-lg bg-[#f0fbf5] hover:bg-[#e1f6eb] text-[#138153] border border-[#c8edda] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>

          <div className="p-4 space-y-3">
            <div className="p-2.5 bg-[#f7f9fd] border border-[#e8eef7] rounded-lg flex flex-wrap items-end gap-2 text-xs">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">From</label>
                <input
                  type="date"
                  value={pFrom}
                  onChange={(e) => setPFrom(e.target.value)}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">To</label>
                <input
                  type="date"
                  value={pTo}
                  onChange={(e) => setPTo(e.target.value)}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">Mode</label>
                <select
                  value={pMode}
                  onChange={(e) => {
                    const m = e.target.value as 'ALL' | 'SINGLE';
                    setPMode(m);
                    if (m === 'ALL') setPMentor('ALL');
                    else if (pMentor === 'ALL' && allMentors[0]) setPMentor(allMentors[0].id);
                  }}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Mentors</option>
                  <option value="SINGLE">Single Mentor</option>
                </select>
              </div>
              {pMode === 'SINGLE' && (
                <div className="flex flex-col gap-0.5 min-w-[140px]">
                  <label className="text-[9px] font-extrabold uppercase text-[#697994]">Mentor</label>
                  <select
                    value={pMentor}
                    onChange={(e) => setPMentor(e.target.value)}
                    className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                  >
                    {allMentors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="h-[245px] border border-white/15 rounded-xl p-3 bg-[#0d152c]/60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={pendingData.series}
                  margin={{ top: 8, right: 16, left: -14, bottom: 4 }}
                  onClick={(state: any) => {
                    const idx = Number(state?.activeTooltipIndex);
                    if (!isNaN(idx) && pendingData.series[idx]) {
                      openPendingPointDrilldown(pendingData.series[idx].date);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(201, 211, 245, 0.14)" />
                  <XAxis dataKey="label" stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <YAxis allowDecimals={false} stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#101f3e',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '11px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    dataKey="pendingCount"
                    name="Pending Calls"
                    stroke="#2463eb"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#2463eb', cursor: 'pointer' }}
                    activeDot={{
                      r: 6,
                      cursor: 'pointer',
                      onClick: (_e: any, payload: any) => {
                        if (payload?.payload?.date) openPendingPointDrilldown(payload.payload.date);
                      },
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* SECTION 04: DAILY CALL (Graph-Only) */}
        <section id="daily" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
                04 / Daily Call Activity
              </div>
              <h2 className="text-sm font-bold text-[#102044] mt-0.5">Daily Call</h2>
              <p className="text-[11px] text-[#71809b]">
                Graph-only view · Calls Made vs Unique Contacted.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runExport('daily', 'Daily Call Report', () => exportDailyCallXLSX(dailyData))
              }
              className="px-3 py-1.5 rounded-lg bg-[#f0fbf5] hover:bg-[#e1f6eb] text-[#138153] border border-[#c8edda] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>

          <div className="p-4 space-y-3">
            <div className="p-2.5 bg-[#f7f9fd] border border-[#e8eef7] rounded-lg flex flex-wrap items-end gap-2 text-xs">
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">From</label>
                <input
                  type="date"
                  value={dFrom}
                  onChange={(e) => setDFrom(e.target.value)}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">To</label>
                <input
                  type="date"
                  value={dTo}
                  onChange={(e) => setDTo(e.target.value)}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-extrabold uppercase text-[#697994]">Mode</label>
                <select
                  value={dMode}
                  onChange={(e) => {
                    const m = e.target.value as 'ALL' | 'SINGLE';
                    setDMode(m);
                    if (m === 'ALL') setDMentor('ALL');
                    else if (dMentor === 'ALL' && allMentors[0]) setDMentor(allMentors[0].id);
                  }}
                  className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Mentors</option>
                  <option value="SINGLE">Single Mentor</option>
                </select>
              </div>
              {dMode === 'SINGLE' && (
                <div className="flex flex-col gap-0.5 min-w-[140px]">
                  <label className="text-[9px] font-extrabold uppercase text-[#697994]">Mentor</label>
                  <select
                    value={dMentor}
                    onChange={(e) => setDMentor(e.target.value)}
                    className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                  >
                    {allMentors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="h-[245px] border border-white/15 rounded-xl p-3 bg-[#0d152c]/60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={dailyData.series}
                  margin={{ top: 8, right: 16, left: -14, bottom: 4 }}
                  onClick={(state: any) => {
                    const idx = Number(state?.activeTooltipIndex);
                    if (!isNaN(idx) && dailyData.series[idx]) {
                      openDailyPointDrilldown(dailyData.series[idx].date);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(201, 211, 245, 0.14)" />
                  <XAxis dataKey="label" stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <YAxis allowDecimals={false} stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#101f3e',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '11px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    dataKey="callsMade"
                    name="Calls Made"
                    stroke="#2463eb"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#2463eb', cursor: 'pointer' }}
                    activeDot={{
                      r: 6,
                      cursor: 'pointer',
                      onClick: (_e: any, payload: any) => {
                        if (payload?.payload?.date) openDailyPointDrilldown(payload.payload.date);
                      },
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="uniqueContacted"
                    name="Unique Contacted"
                    stroke="#169b62"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#169b62', cursor: 'pointer' }}
                    activeDot={{
                      r: 6,
                      cursor: 'pointer',
                      onClick: (_e: any, payload: any) => {
                        if (payload?.payload?.date) openDailyPointDrilldown(payload.payload.date);
                      },
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 03A: CALL BACK / CALL AFTER SOME TIME                         */}
      {/* ===================================================================== */}
      <section id="callback" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
              03A / Mentor Portal Callbacks
            </div>
            <h2 className="text-sm font-bold text-[#102044] mt-0.5">
              Call Back / Call After Some Time
            </h2>
            <p className="text-[11px] text-[#71809b]">
              Reads callbacks scheduled by mentors in Mentor Portal. Reminders deliver strictly via in-CRM notifications (no SMS/WhatsApp/Email).
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-[#f1edff] text-[#7654d6] border border-[#dcd2fb] self-start sm:self-auto">
            CRM Notification Channel Only
          </span>
        </div>

        <div className="p-4">
          <div className="border border-[#e2e9f4] rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                  <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                    <th className="py-2.5 px-3">Callback Date &amp; Time</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Mentor Name</th>
                    <th className="py-2.5 px-3">Remark / Reason</th>
                    <th className="py-2.5 px-3">Reminder Status</th>
                    <th className="py-2.5 px-3 text-right">CRM Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2e9f4]">
                  {callbackRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#71809b]">
                        No pending mentor-scheduled callbacks at this moment.
                      </td>
                    </tr>
                  ) : (
                    callbackRows.map((cb) => (
                      <tr key={cb.id} className="hover:bg-[#f5f8ff]">
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          {cb.callbackDateTime}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-[#102044]">{cb.studentName}</td>
                        <td className="py-2.5 px-3">{cb.mentorName}</td>
                        <td className="py-2.5 px-3 text-[#4b5b78] max-w-[260px] truncate" title={cb.remark}>
                          {cb.remark}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                              cb.isOverdue
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : cb.isDueSoon
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-[#e9f8f0] text-[#138153]'
                            }`}
                          >
                            {cb.reminderStatus}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {onRequestManualReminder && (
                            <button
                              type="button"
                              onClick={() =>
                                onRequestManualReminder({
                                  mentorId: cb.mentorId,
                                  reminderKind: 'CALLBACK',
                                  studentId: cb.studentId,
                                  studentName: cb.studentName,
                                  entityType: 'CALLBACK',
                                  entityId: cb.callLogId,
                                  batchOrSource: cb.batchOrSource,
                                  dueAt: cb.callbackDateTime,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-[#eaf1ff] hover:bg-[#dce8ff] text-[#2463eb] font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Send className="w-3 h-3" />
                              <span>Send CRM Reminder</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* ADMISSION TREND ANALYSIS SECTION (Single Dynamic Chart · Cases A–F)   */}
      {/* ===================================================================== */}
      <section className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden" id="admission-trend">
        <div className="px-5 py-4 border-b border-[#e2e9f4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#2463eb]">
              Admission Analytics · Single Dynamic Chart
            </div>
            <h2 className="text-base font-extrabold text-[#102044] mt-0.5">
              Admission Trend Analysis
            </h2>
            <p className="text-xs text-[#71809b]">
              Filter independently by Batch, Mentor, and Report Type. Click any bar to inspect matching admissions.
            </p>
          </div>
          {admissionTrend && (
            <span className="self-start sm:self-auto px-2.5 py-1 rounded-md text-[10px] font-bold bg-[#eaf1ff] text-[#2463eb] border border-[#d4e2ff]">
              {admissionTrend.mode === 'MENTOR_WISE'
                ? 'Mentor-wise Admission Chart'
                : admissionTrend.mode === 'BATCH_WISE'
                ? 'Batch-wise Admission Chart'
                : admissionTrend.mode === 'COMBINED_TREND'
                ? 'Filtered Admission Trend'
                : 'Overall Admission Trend'}
            </span>
          )}
        </div>

        <div className="p-5 space-y-4">
          {/* Filters Strip */}
          <div className="p-3.5 bg-[#f7f9fd] border border-[#e8eef7] rounded-xl flex flex-wrap items-end gap-3 text-xs">
            <div className="flex flex-col gap-1 min-w-[130px] flex-1">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Date From
              </label>
              <input
                type="date"
                value={admFrom}
                onChange={(e) => setAdmFrom(e.target.value)}
                className="h-9 px-2.5 border border-[#dbe4f0] rounded-lg bg-white text-[11px] font-mono focus:outline-none focus:border-[#2463eb]"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[130px] flex-1">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Date To
              </label>
              <input
                type="date"
                value={admTo}
                onChange={(e) => setAdmTo(e.target.value)}
                className="h-9 px-2.5 border border-[#dbe4f0] rounded-lg bg-white text-[11px] font-mono focus:outline-none focus:border-[#2463eb]"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[170px] flex-1">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Batch Filter
              </label>
              <select
                aria-label="Batch Filter"
                value={admBatch}
                onChange={(e) => setAdmBatch(e.target.value)}
                className="h-9 px-2.5 border border-[#dbe4f0] rounded-lg bg-white text-[11px] font-semibold cursor-pointer focus:outline-none focus:border-[#2463eb]"
              >
                <option value="none">None</option>
                <option value="all">All Batches</option>
                {(admissionTrend?.availableBatches || []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-[170px] flex-1">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Mentor Filter
              </label>
              <select
                aria-label="Mentor Filter"
                value={admMentor}
                onChange={(e) => setAdmMentor(e.target.value)}
                className="h-9 px-2.5 border border-[#dbe4f0] rounded-lg bg-white text-[11px] font-semibold cursor-pointer focus:outline-none focus:border-[#2463eb]"
              >
                <option value="none">None</option>
                <option value="all">All Mentors</option>
                {(admissionTrend?.availableMentors || []).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAdmFrom(admissionBounds.minDate);
                  setAdmTo(admissionBounds.maxDate);
                  setAdmBatch('none');
                  setAdmMentor('none');
                  setAdmPeriod('monthly');
                }}
                className="h-9 px-3.5 rounded-lg border border-[#dbe4f1] bg-white hover:bg-slate-50 text-[#334563] text-xs font-bold cursor-pointer"
              >
                Reset
              </button>
            </div>
          </div>

          {admDateError && (
            <div className="px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{admDateError}</span>
            </div>
          )}

          {admissionTrendState.error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{admissionTrendState.error}</span>
            </div>
          )}

          {/* Summary & Scope */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="bg-[#f0f5ff] border border-[#e0eaff] rounded-xl px-4 py-2.5 min-w-[160px]">
                <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#71809b] block">
                  Total Admissions
                </span>
                <strong className="text-2xl font-extrabold text-[#2463eb] tabular-nums">
                  {(admissionTrend?.totalAdmissions ?? 0).toLocaleString()}
                </strong>
              </div>
              <div className="bg-[#f7f9fd] border border-[#e2e9f4] rounded-xl px-4 py-2.5 min-w-[140px]">
                <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#71809b] block">
                  Unique Students
                </span>
                <strong className="text-2xl font-extrabold text-[#102044] tabular-nums">
                  {(admissionTrend?.uniqueStudents ?? 0).toLocaleString()}
                </strong>
              </div>
            </div>

            <div className="text-xs text-[#667793] font-medium">
              {admBatch === 'none'
                ? 'Batch: None'
                : admBatch === 'all'
                ? 'Batch: All Batches'
                : `Batch: ${admBatch}`}{' '}
              ·{' '}
              {admMentor === 'none'
                ? 'Mentor: None'
                : admMentor === 'all'
                ? 'Mentor: All Mentors'
                : `Mentor: ${admMentor}`}
            </div>
          </div>

          {/* Chart Controls & Report Type (Directly above chart; never resets filters) */}
          <div className="flex items-center justify-between flex-wrap gap-3 pt-1">
            <div className="flex items-center gap-2">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Report Type
              </label>
              <select
                aria-label="Report Type"
                value={admPeriod}
                onChange={(e) => setAdmPeriod(e.target.value as AdmissionTrendReportType)}
                className="h-8 px-2.5 border border-[#dbe4f0] rounded-lg bg-white text-xs font-semibold cursor-pointer focus:outline-none focus:border-[#2463eb]"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div className="text-xs text-[#71809b]">
              {admissionTrend?.mode === 'MENTOR_WISE'
                ? `Mentor-wise admissions for ${admBatch} (${admPeriod})`
                : admissionTrend?.mode === 'BATCH_WISE'
                ? `Batch-wise admissions for ${admMentor} (${admPeriod})`
                : admissionTrend?.mode === 'COMBINED_TREND'
                ? `Combined admission trend · ${admBatch} & ${admMentor} (${admPeriod})`
                : `Overall admission trend (${admPeriod})`}
            </div>
          </div>

          {/* Single Dynamic Recharts Bar Chart */}
          <div className="h-[340px] border border-white/15 rounded-xl p-4 bg-[#0d152c]/70">
            {admDateError ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-rose-300 gap-1">
                <AlertCircle className="w-5 h-5" />
                <span>Adjust date range so Date From is on or before Date To.</span>
              </div>
            ) : !admissionTrend || admissionTrend.chartRows.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-[#b4bfe0] gap-1">
                <Users className="w-6 h-6 opacity-40" />
                <span>No admission records match the selected filters.</span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={admissionTrend.chartRows}
                  margin={{ top: 10, right: 16, left: -10, bottom: 6 }}
                  onClick={(state: any) => {
                    if (Date.now() - lastAdmissionBarClickRef.current < 80) return;
                    if (admissionTrend.series.length === 1 && state?.activePayload?.length) {
                      const rowPayload = state.activePayload[0].payload;
                      const onlySeries = admissionTrend.series[0];
                      openAdmissionDrilldown(
                        String(rowPayload.bucketKey),
                        String(rowPayload.label),
                        onlySeries.key,
                        onlySeries.label
                      );
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(201, 211, 245, 0.14)" />
                  <XAxis dataKey="shortLabel" stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <YAxis allowDecimals={false} stroke="#a3adc9" tick={{ fontSize: 10, fill: '#c9d3f5' }} />
                  <Tooltip
                    cursor={{ fill: 'rgba(143, 123, 255, 0.14)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const rowData = payload[0]?.payload as Record<string, any>;
                      const nonZero = payload.filter((p) => Number(p.value) > 0);
                      const items = nonZero.length > 0 ? nonZero : payload.slice(0, 1);
                      return (
                        <div className="bg-[#101f3e] text-white rounded-lg px-3 py-2 text-[11px] shadow-xl max-w-[280px] space-y-1">
                          <div className="font-bold text-[#ffad16] border-b border-white/15 pb-1">
                            {rowData?.label || rowData?.shortLabel}
                          </div>
                          <div className="space-y-0.5 max-h-40 overflow-y-auto">
                            {items.map((entry: any) => (
                              <div key={String(entry.dataKey)} className="flex items-center justify-between gap-3">
                                <span className="flex items-center gap-1.5 truncate">
                                  <span
                                    className="w-2 h-2 rounded-xs shrink-0"
                                    style={{ backgroundColor: entry.color || '#2463eb' }}
                                  />
                                  <span className="truncate">{entry.name}:</span>
                                </span>
                                <span className="font-mono font-bold shrink-0">
                                  {Number(entry.value || 0)}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="text-[9px] text-slate-300 pt-0.5">
                            Click bar for matching student records
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '8px' }} />
                  {admissionTrend.series.map((s) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      fill={s.color}
                      radius={[12, 12, 8, 8]}
                      cursor="pointer"
                      onClick={(barItem: any) => {
                        lastAdmissionBarClickRef.current = Date.now();
                        const rowPayload = barItem?.payload || barItem;
                        if (rowPayload?.bucketKey) {
                          openAdmissionDrilldown(
                            String(rowPayload.bucketKey),
                            String(rowPayload.label || rowPayload.bucketKey),
                            s.key,
                            s.label
                          );
                        }
                      }}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="text-[10px] text-[#71809b] text-center italic">
            Hover for exact counts. Click any bar to inspect matching Admission Date, Student ID, Student Name, Mentor Name, and Batch Name.
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 05: MENTOR CALL TRACKING (EXACT 6 COLUMNS, NO REMARK COLUMN)  */}
      {/* ===================================================================== */}
      <section id="tracker" className="bg-white border border-[#e2e9f4] rounded-xl shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e2e9f4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.12em] uppercase text-[#8795ad]">
              05 / Student Call Tracking
            </div>
            <h2 className="text-sm font-bold text-[#102044] mt-0.5">Mentor Call Tracking</h2>
            <p className="text-[11px] text-[#71809b]">
              Click any student row to inspect Call Assigned Date, Call Assignment, and Call Remark inside the detail modal.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              runExport('tracker', 'Mentor Call Tracking Report', () =>
                exportMentorCallTrackingXLSX(trackerData)
              )
            }
            className="px-3 py-1.5 rounded-lg bg-[#f0fbf5] hover:bg-[#e1f6eb] text-[#138153] border border-[#c8edda] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5">
          {/* Independent Tracker Filter Strip */}
          <div className="p-3 bg-[#f7f9fd] border border-[#e8eef7] rounded-lg flex flex-wrap items-end gap-2.5 text-xs">
            <div className="flex flex-col gap-1 min-w-[125px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Date From
              </label>
              <input
                type="date"
                value={tCallFrom}
                onChange={(e) => setTCallFrom(e.target.value)}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[125px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Date To
              </label>
              <input
                type="date"
                value={tCallTo}
                onChange={(e) => setTCallTo(e.target.value)}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[125px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Assigned From
              </label>
              <input
                type="date"
                value={tAssignFrom}
                onChange={(e) => setTAssignFrom(e.target.value)}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[125px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Assigned To
              </label>
              <input
                type="date"
                value={tAssignTo}
                onChange={(e) => setTAssignTo(e.target.value)}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-mono"
              />
            </div>

            <div className="flex flex-col gap-1 min-w-[155px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Mentor Name
              </label>
              <select
                value={tMentor}
                onChange={(e) => setTMentor(e.target.value)}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
              >
                <option value="ALL">All Mentors</option>
                {allMentors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-[130px]">
              <label className="text-[9px] font-extrabold uppercase tracking-wider text-[#697994]">
                Call Status
              </label>
              <select
                value={tCallStatus}
                onChange={(e) => setTCallStatus(e.target.value as 'ALL' | 'Yes' | 'No')}
                className="h-8 px-2 border border-[#dbe4f0] rounded-md bg-white text-[11px] font-semibold cursor-pointer"
              >
                <option value="ALL">All Calls</option>
                <option value="Yes">Call Made · Yes</option>
                <option value="No">Call Made · No</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setTCallFrom(thirtyDaysAgoIST);
                setTCallTo(todayIST);
                setTAssignFrom('');
                setTAssignTo('');
                setTMentor('ALL');
                setTCallStatus('ALL');
              }}
              className="h-8 px-3 rounded-md border border-[#dbe4f0] bg-white hover:bg-slate-50 text-[#334563] font-bold text-[11px] cursor-pointer"
            >
              Reset
            </button>
          </div>

          {/* EXACT 6-COLUMN TABLE (Strictly NO Remark Column!) */}
          <div className="border border-[#e2e9f4] rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-[11px]" data-testid="mentor-call-tracking-table">
                <thead className="sticky top-0 bg-[#f1f5fb] z-10">
                  <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                    <th className="py-2.5 px-3">Call Date</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Mentor Name</th>
                    <th className="py-2.5 px-3">Call Made</th>
                    <th className="py-2.5 px-3">Batch Name</th>
                    <th className="py-2.5 px-3">Call Assignment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2e9f4]">
                  {trackerData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[#71809b]">
                        No call tracking records match selected filters.
                      </td>
                    </tr>
                  ) : (
                    trackerData.rows.slice(0, 250).map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedTrackerRow(row)}
                        className="hover:bg-[#f5f8ff] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">{row.callDate}</td>
                        <td className="py-2.5 px-3 font-bold text-[#1c4e9b] flex items-center gap-1.5">
                          <span>{row.studentName}</span>
                          <Eye className="w-3 h-3 opacity-50" />
                        </td>
                        <td className="py-2.5 px-3">{row.mentorName}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                              row.callMade === 'Yes'
                                ? 'bg-[#e9f8f0] text-[#138153]'
                                : 'bg-[#f1f3f7] text-[#68758c]'
                            }`}
                          >
                            {row.callMade}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#4b5b78]">{row.batchName}</td>
                        <td className="py-2.5 px-3">
                          {/* Neutral styling for both Assigned and Not Assigned — Not Assigned is valid voluntary calling */}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                              row.callAssignment === 'Assigned'
                                ? 'bg-[#eaf1ff] text-[#2463eb]'
                                : 'bg-[#f1f3f7] text-[#68758c]'
                            }`}
                          >
                            {row.callAssignment}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* MODAL 1: KPI CARD DRILLDOWN (Spatial 3D Glass Popup)                  */}
      {/* ===================================================================== */}
      {kpiModal && (
        <SpatialModal onClose={() => setKpiModal(null)} maxWidthClass="max-w-4xl">
          <div className="flex flex-col max-h-[82vh] overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm text-white">{kpiModal.title}</h3>
                <p className="text-[11px] text-[#cdd7ff]">{kpiModal.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setKpiModal(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-auto p-4">
              <div className="np-table-solid">
                <table className="w-full text-left border-collapse text-[11px] text-[#14213d]">
                  <thead className="bg-[#f1f5fb]">
                    <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Source</th>
                      <th className="py-2 px-3">Source Record / Batch</th>
                      <th className="py-2 px-3">Student Name</th>
                      <th className="py-2 px-3">Mentor</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e2e9f4]">
                    {kpiModal.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-[#71809b]">
                          No records in selected period.
                        </td>
                      </tr>
                    ) : (
                      kpiModal.items.slice(0, 200).map((it) => (
                        <tr key={it.id} className="hover:bg-[#f5f8ff]">
                          <td className="py-2 px-3 font-mono">{it.date}</td>
                          <td className="py-2 px-3">{it.source}</td>
                          <td className="py-2 px-3 text-[#4b5b78]">{it.sourceRecordName}</td>
                          <td className="py-2 px-3 font-bold text-[#102044]">{it.studentName}</td>
                          <td className="py-2 px-3">{it.mentorName}</td>
                          <td className="py-2 px-3">
                            <span className="np-badge b text-[9px]">
                              {it.statusLabel}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: CHART POINT DRILLDOWN (Spatial 3D Glass Popup)               */}
      {/* ===================================================================== */}
      {chartDrilldown && (
        <SpatialModal onClose={() => setChartDrilldown(null)} maxWidthClass="max-w-4xl">
          <div className="flex flex-col max-h-[82vh] overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm text-white">{chartDrilldown.title}</h3>
                <p className="text-[11px] text-[#cdd7ff]">{chartDrilldown.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setChartDrilldown(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-auto p-4">
              <div className="np-table-solid">
                <table className="w-full text-left border-collapse text-[11px] text-[#14213d]">
                  <thead className="bg-[#f1f5fb]">
                    <tr className="text-[#61718d] font-extrabold uppercase text-[9px] tracking-wider">
                      {chartDrilldown.columns.map((c) => (
                        <th key={c} className="py-2 px-3">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e2e9f4]">
                    {chartDrilldown.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={chartDrilldown.columns.length}
                          className="py-8 text-center text-[#71809b]"
                        >
                          No underlying records for this point.
                        </td>
                      </tr>
                    ) : (
                      chartDrilldown.rows.slice(0, 200).map((r, idx) => (
                        <tr key={idx} className="hover:bg-[#f5f8ff]">
                          {r.map((val, cIdx) => (
                            <td key={cIdx} className="py-2 px-3">
                              {val}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: STUDENT CALL DETAIL MODAL (Spatial 3D Popup + Remark)        */}
      {/* ===================================================================== */}
      {selectedTrackerRow && (
        <SpatialModal onClose={() => setSelectedTrackerRow(null)} maxWidthClass="max-w-2xl">
          <div className="overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill mb-1.5">Call Detail</span>
                <h3 className="font-extrabold text-base text-white">
                  {selectedTrackerRow.studentName} · Call Details
                </h3>
                <p className="text-[11px] text-[#cdd7ff]">
                  Private Audit Inspection · Complete Call Remark
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTrackerRow(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="np-table-solid overflow-hidden">
                <table className="w-full text-left border-collapse text-[11px] text-[#e8eeff]">
                  <tbody className="divide-y divide-white/10">
                    <tr>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold w-36">
                        Student ID
                      </th>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#e8eeff]">
                        {selectedTrackerRow.studentId}
                      </td>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold w-36">
                        Phone
                      </th>
                      <td className="py-2.5 px-3 font-mono text-[#e8eeff]">{selectedTrackerRow.phone}</td>
                    </tr>
                    <tr>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Mentor
                      </th>
                      <td className="py-2.5 px-3 font-bold text-[#e8eeff]">{selectedTrackerRow.mentorName}</td>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Batch / Campaign
                      </th>
                      <td className="py-2.5 px-3 text-[#e8eeff]">{selectedTrackerRow.batchName}</td>
                    </tr>
                    <tr>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Call Date
                      </th>
                      <td className="py-2.5 px-3 font-mono text-[#e8eeff]">{selectedTrackerRow.callDate}</td>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Call Made
                      </th>
                      <td className="py-2.5 px-3">
                        <span
                          className={`np-badge text-[9px] ${
                            selectedTrackerRow.callMade === 'Yes' ? 'g' : 'y'
                          }`}
                        >
                          {selectedTrackerRow.callMade}
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Call Assigned Date
                      </th>
                      <td className="py-2.5 px-3 font-mono text-[#e8eeff]">
                        {selectedTrackerRow.callAssignedDate || 'Not assigned'}
                      </td>
                      <th className="py-2.5 px-3 bg-[#0d152c] text-[#c9d3f5] uppercase text-[9px] font-extrabold">
                        Call Assignment
                      </th>
                      <td className="py-2.5 px-3">
                        <span
                          className={`np-badge text-[9px] ${
                            selectedTrackerRow.callAssignment === 'Assigned' ? 'b' : 'v'
                          }`}
                        >
                          {selectedTrackerRow.callAssignment}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div>
                <h4 className="text-[10px] font-extrabold uppercase tracking-wider text-[#cdd7ff] mb-1.5">
                  Call Remark
                </h4>
                <div className="np-spatial-inner-card p-3.5 text-xs leading-relaxed">
                  {selectedTrackerRow.completeRemark || 'No remark recorded.'}
                </div>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}
    </div>
  );
};
