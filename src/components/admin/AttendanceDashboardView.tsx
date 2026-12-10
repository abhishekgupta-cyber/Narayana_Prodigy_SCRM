import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  History,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  AttendanceAdvancedStatus,
  AttendanceBatchSummary,
  AttendanceClassSession,
  AttendanceJoinInterval,
  AttendanceReportLevel,
  AttendanceReportPeriod,
  AttendanceRulesConfig,
  EvaluatedAttendanceRecord,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  buildAttendanceReportData,
  classifyAttendanceAttendee,
  computeBatchSummaries,
  evaluateJoinIntervals,
  formatDurationLabel,
  getPeriodDateRange,
} from '../../services/attendanceEngine';
import { formatISTDateTime, getTodayCalendarDate } from '../../services/antiCheat';
import { trackClientAudit } from '../../services/auditTracker';
import { SpatialModal } from '../common/SpatialModal';

interface AttendanceDashboardViewProps {
  currentUser: User;
  activeSessionId?: string;
  onDataMutated?: () => void;
}

type SectionKey =
  | 'overview'
  | 'analysis'
  | 'sessions'
  | 'records'
  | 'history'
  | 'reports'
  | 'settings';

const STATUS_BADGE_MAP: Record<AttendanceAdvancedStatus, string> = {
  Present: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Late: 'bg-amber-50 text-amber-800 border-amber-200',
  Partial: 'bg-orange-50 text-orange-800 border-orange-200',
  Absent: 'bg-rose-50 text-rose-700 border-rose-200',
};

function escapeCsvCell(val: unknown): string {
  return `"${String(val ?? '').replace(/"/g, '""')}"`;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]) {
  const csvBody = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n');
  const blob = new Blob(['\ufeff' + csvBody], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

export const AttendanceDashboardView: React.FC<AttendanceDashboardViewProps> = ({
  currentUser,
  activeSessionId,
  onDataMutated,
}) => {
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setRefreshTick((t) => t + 1));
    return unsub;
  }, []);

  const todayIST = getTodayCalendarDate();
  const crmSessions = useMemo(() => crmDb.getSessions(), [refreshTick]);
  const allUsers = useMemo(() => crmDb.getUsers(), [refreshTick]);
  const allStudents = useMemo(
    () => crmDb.getAllStudents().filter((s) => !s.deleted_at),
    [refreshTick]
  );
  const storedRules = useMemo(() => crmDb.getAttendanceRules(), [refreshTick]);
  const conductedSessions = useMemo(() => crmDb.getAttendanceSessions(), [refreshTick]);
  const overrideAudits = useMemo(() => crmDb.getAttendanceOverrideAudits(), [refreshTick]);

  // Inline banner feedback (no window.alert)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const showNotice = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Collapsible section state inside ONE unified Attendance Dashboard
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    overview: true,
    analysis: true,
    sessions: true,
    records: true,
    history: true,
    reports: true,
    settings: true,
  });

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const jumpToSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: true }));
    window.setTimeout(() => {
      const el = document.getElementById(`att-section-${key}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  // Global Overview & Analysis Filters
  const [scopeAcademicSession, setScopeAcademicSession] = useState<string>(
    activeSessionId && activeSessionId !== 'ALL'
      ? activeSessionId
      : crmDb.getActiveSession().id
  );
  useEffect(() => {
    if (activeSessionId) setScopeAcademicSession(activeSessionId);
  }, [activeSessionId]);

  const [overviewPeriod, setOverviewPeriod] = useState<AttendanceReportPeriod>('Monthly');
  const initialRange = getPeriodDateRange('Monthly');
  const [overviewFrom, setOverviewFrom] = useState<string>(initialRange.fromDate);
  const [overviewTo, setOverviewTo] = useState<string>(initialRange.toDate);
  const [overviewBatch, setOverviewBatch] = useState<string>('ALL');
  const [overviewSubject, setOverviewSubject] = useState<string>('ALL');
  const [overviewClassId, setOverviewClassId] = useState<string>('ALL');
  const [overviewChartMode, setOverviewChartMode] = useState<'batch' | 'student'>('batch');
  const [analysisChartMode, setAnalysisChartMode] = useState<'batch' | 'student'>('batch');

  const handleOverviewPeriodChange = (p: AttendanceReportPeriod) => {
    setOverviewPeriod(p);
    setRepPeriod(p);
    if (p !== 'Custom') {
      const range = getPeriodDateRange(p);
      setOverviewFrom(range.fromDate);
      setOverviewTo(range.toDate);
      setRepFrom(range.fromDate);
      setRepTo(range.toDate);
    }
  };

  // Evaluated Bundle from CRM Engine
  const evaluatedBundle = useMemo(
    () => crmDb.getEvaluatedAttendanceBundle(scopeAcademicSession),
    [scopeAcademicSession, refreshTick]
  );

  // Live Batch & Subject Options
  const availableBatches = useMemo(() => {
    const set = new Set<string>();
    allStudents.forEach((s) => {
      if (s.batch_name) set.add(s.batch_name);
    });
    evaluatedBundle.studentRecords.forEach((r) => {
      if (r.batch) set.add(r.batch);
    });
    conductedSessions.forEach((s) => {
      if (s.batch) set.add(s.batch);
    });
    return Array.from(set).sort();
  }, [allStudents, evaluatedBundle, conductedSessions]);

  const availableCourses = useMemo(() => {
    const set = new Set<string>(['Foundation', 'IIT-JEE', 'NEET']);
    allStudents.forEach((s) => {
      if (s.course_name) set.add(s.course_name);
    });
    conductedSessions.forEach((s) => {
      if (s.course) set.add(s.course);
    });
    return Array.from(set).sort();
  }, [allStudents, conductedSessions]);

  const availableSubjects = useMemo(() => {
    const set = new Set<string>();
    evaluatedBundle.studentRecords.forEach((r) => {
      if (r.subject) set.add(r.subject);
    });
    conductedSessions.forEach((s) => {
      if (s.subject) set.add(s.subject);
    });
    return Array.from(set).sort();
  }, [evaluatedBundle, conductedSessions]);

  // Scoped Overview Records
  const overviewFilteredRecords = useMemo(() => {
    return evaluatedBundle.studentRecords.filter((r) => {
      if (overviewFrom && r.classDate < overviewFrom) return false;
      if (overviewTo && r.classDate > overviewTo) return false;
      if (overviewBatch !== 'ALL' && r.batch !== overviewBatch) return false;
      if (overviewSubject !== 'ALL' && r.subject !== overviewSubject) return false;
      if (overviewClassId !== 'ALL' && r.sessionId !== overviewClassId) return false;
      return true;
    });
  }, [
    evaluatedBundle.studentRecords,
    overviewFrom,
    overviewTo,
    overviewBatch,
    overviewSubject,
    overviewClassId,
  ]);

  const batchSummaries = useMemo(
    () => computeBatchSummaries(overviewFilteredRecords, allStudents),
    [overviewFilteredRecords, allStudents]
  );

  const overviewKpis = useMemo(() => {
    const batchesCount = batchSummaries.length;
    const enrolledTotal = batchSummaries.reduce((sum, b) => sum + b.enrolledCount, 0);
    const classesHeldTotal = new Set(overviewFilteredRecords.map((r) => r.sessionId)).size;
    const weightedPct =
      overviewFilteredRecords.length > 0
        ? Math.round(
            (overviewFilteredRecords.reduce((s, r) => s + r.attendancePercentage, 0) /
              overviewFilteredRecords.length) *
              10
          ) / 10
        : 0;
    return { batchesCount, enrolledTotal, classesHeldTotal, weightedPct };
  }, [batchSummaries, overviewFilteredRecords]);

  // Student-level aggregated bars for chart when chartMode === 'student'
  const studentChartBars = useMemo(() => {
    const byStu = new Map<
      string,
      { adm: string; name: string; batch: string; totalPct: number; count: number }
    >();
    overviewFilteredRecords.forEach((r) => {
      const ex = byStu.get(r.admissionNo) || {
        adm: r.admissionNo,
        name: r.studentName,
        batch: r.batch,
        totalPct: 0,
        count: 0,
      };
      ex.totalPct += r.attendancePercentage;
      ex.count += 1;
      byStu.set(r.admissionNo, ex);
    });
    return Array.from(byStu.values())
      .map((s) => ({
        key: s.adm,
        label: s.name.split(/\s+/)[0] || s.name,
        fullName: s.name,
        batch: s.batch,
        pct: Math.round((s.totalPct / Math.max(1, s.count)) * 10) / 10,
      }))
      .slice(0, 14);
  }, [overviewFilteredRecords]);

  // Status Mix for Analysis
  const statusMix = useMemo(() => {
    const counts: Record<AttendanceAdvancedStatus, number> = {
      Present: 0,
      Late: 0,
      Partial: 0,
      Absent: 0,
    };
    overviewFilteredRecords.forEach((r) => {
      counts[r.status] = (counts[r.status] || 0) + 1;
    });
    return counts;
  }, [overviewFilteredRecords]);

  // ---------------------------------------------------------------------------
  // SECTION 3: CLASS / SESSION MANAGEMENT + ATTENDEE ENTRY (NO FILE UPLOAD UI)
  // ---------------------------------------------------------------------------
  const [sessAcademicId, setSessAcademicId] = useState<string>(
    scopeAcademicSession && scopeAcademicSession !== 'ALL'
      ? scopeAcademicSession
      : crmDb.getActiveSession().id
  );
  const [sessCourse, setSessCourse] = useState<string>(availableCourses[0] || 'Foundation');
  const [sessBatch, setSessBatch] = useState<string>(availableBatches[0] || '');
  const [sessSubject, setSessSubject] = useState<string>('Physics');
  const [sessClassName, setSessClassName] = useState<string>('Lecture 01');
  const [sessDate, setSessDate] = useState<string>(todayIST);
  const [sessStart, setSessStart] = useState<string>('17:00');
  const [sessEnd, setSessEnd] = useState<string>('17:55');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [confirmDeleteSessId, setConfirmDeleteSessId] = useState<string | null>(null);

  useEffect(() => {
    if (!sessBatch && availableBatches.length > 0) setSessBatch(availableBatches[0]);
  }, [availableBatches, sessBatch]);

  // Selected session for logging attendee intervals
  const [activeLogSessionId, setActiveLogSessionId] = useState<string>('');
  useEffect(() => {
    if (!activeLogSessionId && conductedSessions.length > 0) {
      setActiveLogSessionId(conductedSessions[0].id);
    }
  }, [conductedSessions, activeLogSessionId]);

  const activeLogSession = useMemo(
    () => conductedSessions.find((s) => s.id === activeLogSessionId) || null,
    [conductedSessions, activeLogSessionId]
  );

  const [entryStudentAdm, setEntryStudentAdm] = useState<string>('');
  const [entryRawName, setEntryRawName] = useState<string>('');
  const [entryRawEmail, setEntryRawEmail] = useState<string>('');
  const [entryRawAdm, setEntryRawAdm] = useState<string>('');
  const [entryIntervals, setEntryIntervals] = useState<AttendanceJoinInterval[]>([
    { joinTime: '17:00', exitTime: '17:55' },
  ]);

  const batchRosterForEntry = useMemo(() => {
    if (!activeLogSession) return [];
    return allStudents
      .filter(
        (s) => (s.batch_name || '').trim().toLowerCase() === activeLogSession.batch.trim().toLowerCase()
      )
      .sort((a, b) => a.user_name.localeCompare(b.user_name));
  }, [activeLogSession, allStudents]);

  const liveEntryClassification = useMemo(() => {
    return classifyAttendanceAttendee(
      {
        rawName: entryRawName,
        rawEmail: entryRawEmail,
        rawAdmissionNo: entryRawAdm,
      },
      allUsers,
      allStudents
    );
  }, [entryRawName, entryRawEmail, entryRawAdm, allUsers, allStudents]);

  const liveEntryEval = useMemo(() => {
    if (!activeLogSession) return null;
    return evaluateJoinIntervals(
      entryIntervals,
      activeLogSession.scheduledStart,
      activeLogSession.scheduledEnd,
      storedRules
    );
  }, [entryIntervals, activeLogSession, storedRules]);

  const handleSaveClassSession = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessBatch.trim() || !sessSubject.trim() || !sessClassName.trim() || !sessDate) {
      showNotice('error', 'Batch, Subject, Class / Lecture Name, and Class Date are required.');
      return;
    }
    if (!sessStart || !sessEnd || sessEnd <= sessStart) {
      showNotice('error', 'Scheduled End Time must be later than Scheduled Start Time.');
      return;
    }
    const saved = crmDb.upsertAttendanceSession(
      {
        id: editingSessionId || undefined,
        academicSessionId: sessAcademicId,
        course: sessCourse || sessBatch,
        batch: sessBatch,
        subject: sessSubject,
        className: sessClassName,
        classDate: sessDate,
        scheduledStart: sessStart,
        scheduledEnd: sessEnd,
      },
      currentUser
    );
    setActiveLogSessionId(saved.id);
    setEntryIntervals([{ joinTime: saved.scheduledStart, exitTime: saved.scheduledEnd }]);
    setEditingSessionId(null);
    showNotice(
      'success',
      `Scheduled session "${saved.className}" (${saved.scheduledStart}–${saved.scheduledEnd}) saved.`
    );
    onDataMutated?.();
  };

  const handleSaveAttendeeEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLogSession) {
      showNotice('error', 'Create or select a Scheduled Class Session first.');
      return;
    }
    if (!entryRawName.trim() && !entryRawEmail.trim() && !entryRawAdm.trim()) {
      showNotice('error', 'Enter a student/attendee name, Admission Number, or Email ID.');
      return;
    }
    const validIntervals = entryIntervals.filter((iv) => iv.joinTime && iv.exitTime);
    const saved = crmDb.recordAttendanceSessionLog({
      sessionId: activeLogSession.id,
      rawName: entryRawName.trim(),
      rawEmail: entryRawEmail.trim() || undefined,
      rawAdmissionNo: entryRawAdm.trim() || undefined,
      joinIntervals: validIntervals,
    });
    if (saved.classification === 'ADMIN_HOST') {
      showNotice(
        'success',
        `Identified ${saved.matchedEmail || saved.rawName} as CRM-verified Admin/Host (excluded from student attendance counts).`
      );
    } else if (saved.classification === 'NEEDS_VERIFICATION') {
      showNotice(
        'error',
        `Record marked "Needs Verification" (${saved.matchMethod === 'NSP_NES_UNVERIFIED' ? 'NSP/NES email not found in CRM Admin/Staff list' : 'Not matched to CRM student/staff'}). Review in Detailed Records.`
      );
    } else {
      showNotice(
        'success',
        `Recorded attendance for ${saved.matchedStudentName} (#${saved.matchedStudentAdmissionNo}).`
      );
    }
    setEntryStudentAdm('');
    setEntryRawName('');
    setEntryRawEmail('');
    setEntryRawAdm('');
    onDataMutated?.();
  };

  // ---------------------------------------------------------------------------
  // SECTION 4: DETAILED ATTENDANCE RECORDS
  // ---------------------------------------------------------------------------
  const [recBatch, setRecBatch] = useState<string>('ALL');
  const [recSubject, setRecSubject] = useState<string>('ALL');
  const [recStatus, setRecStatus] = useState<string>('ALL');
  const [recScope, setRecScope] = useState<'STUDENTS' | 'NEEDS_VERIFICATION' | 'ADMIN_HOST'>('STUDENTS');
  const [recSearch, setRecSearch] = useState<string>('');

  const filteredDetailedRecords = useMemo(() => {
    const sourceList =
      recScope === 'ADMIN_HOST'
        ? evaluatedBundle.adminHostRecords
        : recScope === 'NEEDS_VERIFICATION'
        ? evaluatedBundle.needsVerificationRecords
        : evaluatedBundle.studentRecords;
    const q = recSearch.trim().toLowerCase();
    return sourceList.filter((r) => {
      if (recBatch !== 'ALL' && r.batch !== recBatch) return false;
      if (recSubject !== 'ALL' && r.subject !== recSubject) return false;
      if (recScope === 'STUDENTS' && recStatus !== 'ALL' && r.status !== recStatus) return false;
      if (
        q &&
        !r.studentName.toLowerCase().includes(q) &&
        !r.admissionNo.toLowerCase().includes(q) &&
        !r.email.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [evaluatedBundle, recScope, recBatch, recSubject, recStatus, recSearch]);

  // Review / Override / Batch Detail Modals
  const [selectedBatchDetail, setSelectedBatchDetail] = useState<AttendanceBatchSummary | null>(null);
  const [reviewRecord, setReviewRecord] = useState<EvaluatedAttendanceRecord | null>(null);
  const [overrideStatusInput, setOverrideStatusInput] = useState<AttendanceAdvancedStatus>('Present');
  const [overrideReasonInput, setOverrideReasonInput] = useState<string>('');
  const [verifyMapAdmInput, setVerifyMapAdmInput] = useState<string>('');

  const openReviewModal = (rec: EvaluatedAttendanceRecord) => {
    setReviewRecord(rec);
    setOverrideStatusInput(rec.status);
    setOverrideReasonInput(rec.overrideReason || '');
    setVerifyMapAdmInput('');
  };

  const handleApplyOverride = () => {
    if (!reviewRecord) return;
    if (!overrideReasonInput.trim()) {
      showNotice('error', 'Please enter a reason before applying an Admin override.');
      return;
    }
    try {
      crmDb.applyAttendanceManualOverride({
        logId: reviewRecord.logId,
        sessionId: reviewRecord.sessionId,
        studentAdmissionNo: reviewRecord.admissionNo,
        correctedStatus: overrideStatusInput,
        reason: overrideReasonInput.trim(),
        adminUser: currentUser,
      });
      setReviewRecord(null);
      showNotice(
        'success',
        `Override applied for ${reviewRecord.studentName} (${reviewRecord.status} → ${overrideStatusInput}) and logged in audit history.`
      );
      onDataMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to apply override.');
    }
  };

  const handleResolveVerification = (action: 'MARK_ADMIN_HOST' | 'MAP_STUDENT') => {
    if (!reviewRecord?.logId) return;
    try {
      crmDb.verifyAttendanceLog(
        reviewRecord.logId,
        { action, studentAdmissionNo: verifyMapAdmInput },
        currentUser
      );
      setReviewRecord(null);
      showNotice(
        'success',
        action === 'MARK_ADMIN_HOST'
          ? 'Record verified as Admin/Host and excluded from student calculations.'
          : 'Record mapped to CRM student.'
      );
      onDataMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Verification failed.');
    }
  };

  // ---------------------------------------------------------------------------
  // SECTION 5: STUDENT ATTENDANCE HISTORY (Batch + Search + Student Selector)
  // ---------------------------------------------------------------------------
  const [histBatch, setHistBatch] = useState<string>('ALL');
  const [histSearch, setHistSearch] = useState<string>('');
  const [histSelectedAdm, setHistSelectedAdm] = useState<string>('ALL');
  const [histPeriod, setHistPeriod] = useState<'ALL' | 'Weekly' | 'Monthly' | 'Yearly'>('ALL');

  const historyCandidateStudents = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    const map = new Map<string, { admissionNo: string; name: string; batch: string; email: string }>();

    // Include enrolled students matching Batch + Search
    allStudents.forEach((s) => {
      if (histBatch !== 'ALL' && s.batch_name !== histBatch) return;
      if (
        q &&
        !s.user_name.toLowerCase().includes(q) &&
        !s.admission_no.toLowerCase().includes(q) &&
        !(s.email || '').toLowerCase().includes(q)
      ) {
        return;
      }
      map.set(s.admission_no, {
        admissionNo: s.admission_no,
        name: s.user_name,
        batch: s.batch_name,
        email: s.email || '',
      });
    });

    // Also include students present in evaluated records matching Batch + Search
    evaluatedBundle.studentRecords.forEach((r) => {
      if (histBatch !== 'ALL' && r.batch !== histBatch) return;
      if (
        q &&
        !r.studentName.toLowerCase().includes(q) &&
        !r.admissionNo.toLowerCase().includes(q) &&
        !r.email.toLowerCase().includes(q)
      ) {
        return;
      }
      if (!map.has(r.admissionNo)) {
        map.set(r.admissionNo, {
          admissionNo: r.admissionNo,
          name: r.studentName,
          batch: r.batch,
          email: r.email,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allStudents, evaluatedBundle.studentRecords, histBatch, histSearch]);

  // Reset selected student if no longer in current Batch/Search scope
  useEffect(() => {
    if (
      histSelectedAdm !== 'ALL' &&
      !historyCandidateStudents.some((s) => s.admissionNo === histSelectedAdm)
    ) {
      setHistSelectedAdm('ALL');
    }
  }, [historyCandidateStudents, histSelectedAdm]);

  const historyRecords = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    const periodBounds =
      histPeriod !== 'ALL' ? getPeriodDateRange(histPeriod) : null;

    return evaluatedBundle.studentRecords.filter((r) => {
      if (histBatch !== 'ALL' && r.batch !== histBatch) return false;
      if (
        q &&
        !r.studentName.toLowerCase().includes(q) &&
        !r.admissionNo.toLowerCase().includes(q) &&
        !r.email.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (histSelectedAdm !== 'ALL' && r.admissionNo !== histSelectedAdm) return false;
      if (periodBounds) {
        if (r.classDate < periodBounds.fromDate || r.classDate > periodBounds.toDate) {
          return false;
        }
      }
      return true;
    });
  }, [evaluatedBundle.studentRecords, histBatch, histSearch, histSelectedAdm, histPeriod]);

  const historyKpis = useMemo(() => {
    const sessionsCount = historyRecords.length;
    const avgPct =
      sessionsCount > 0
        ? Math.round(
            (historyRecords.reduce((s, r) => s + r.attendancePercentage, 0) / sessionsCount) * 10
          ) / 10
        : 0;
    const lateCount = historyRecords.filter(
      (r) => r.lateMinutes > storedRules.lateGraceMinutes
    ).length;
    const overrideCount = historyRecords.filter((r) => r.isOverridden).length;
    return { sessionsCount, avgPct, lateCount, overrideCount };
  }, [historyRecords, storedRules.lateGraceMinutes]);

  // ---------------------------------------------------------------------------
  // SECTION 6: ATTENDANCE REPORTS (ALL + BATCH / SUBJECT / CLASS / STUDENT)
  // ---------------------------------------------------------------------------
  const [repLevel, setRepLevel] = useState<AttendanceReportLevel>('All');
  const [repPeriod, setRepPeriod] = useState<AttendanceReportPeriod>('Monthly');
  const repInit = getPeriodDateRange('Monthly');
  const [repFrom, setRepFrom] = useState<string>(repInit.fromDate);
  const [repTo, setRepTo] = useState<string>(repInit.toDate);
  const [repBatch, setRepBatch] = useState<string>('ALL');
  const [repSubject, setRepSubject] = useState<string>('ALL');

  const handleRepPeriodChange = (p: AttendanceReportPeriod) => {
    setRepPeriod(p);
    if (p !== 'Custom') {
      const range = getPeriodDateRange(p);
      setRepFrom(range.fromDate);
      setRepTo(range.toDate);
    }
  };

  const reportFilteredRecords = useMemo(() => {
    return evaluatedBundle.studentRecords.filter((r) => {
      if (repFrom && r.classDate < repFrom) return false;
      if (repTo && r.classDate > repTo) return false;
      if (repBatch !== 'ALL' && r.batch !== repBatch) return false;
      if (repSubject !== 'ALL' && r.subject !== repSubject) return false;
      return true;
    });
  }, [evaluatedBundle.studentRecords, repFrom, repTo, repBatch, repSubject]);

  const reportSummary = useMemo(
    () => buildAttendanceReportData(reportFilteredRecords, repLevel),
    [reportFilteredRecords, repLevel]
  );

  const handleExportReport = (format: 'xls' | 'csv') => {
    if (reportSummary.rows.length === 0) {
      showNotice('error', 'No attendance report records match the selected filters and period.');
      return;
    }

    const headers =
      repLevel === 'All'
        ? [
            'Student Name',
            'Admission Number',
            'Batch',
            'Subject',
            'Class / Lecture Name',
            'Class Date',
            'Scheduled Class Time',
            'Actual Attendance Duration',
            'Attendance Percentage',
            'Late Minutes',
            'Early Leaving Minutes',
            'Attendance Status',
          ]
        : repLevel === 'Student-wise'
        ? [
            'Student Name',
            'Admission Number',
            'Batch',
            'Subjects',
            'Classes Held',
            'Attended Duration',
            'Present Equivalent',
            'Absent Equivalent',
            'Attendance %',
          ]
        : repLevel === 'Class-wise'
        ? [
            'Class / Lecture Name',
            'Class Date',
            'Scheduled Time',
            'Batch',
            'Subject',
            'Enrolled Students',
            'Present Equivalent',
            'Absent Equivalent',
            'Attendance %',
          ]
        : [
            'Batch',
            'Subject(s)',
            'Classes Held',
            'Enrolled Students',
            'Present Equivalent',
            'Absent Equivalent',
            'Attendance %',
          ];

    const dataRows = reportSummary.rows.map((r) =>
      repLevel === 'All'
        ? [
            r.studentName,
            r.admissionNo,
            r.batch,
            r.subject,
            r.className,
            r.classDate,
            r.scheduledWindow,
            r.attendedDurationLabel,
            `${r.attendancePercentage}%`,
            r.lateMinutes,
            r.earlyLeavingMinutes,
            r.status,
          ]
        : repLevel === 'Student-wise'
        ? [
            r.studentName,
            r.admissionNo,
            r.batch,
            r.subject,
            r.classesHeld,
            r.attendedDurationLabel,
            r.presentEquivalent,
            r.absentEquivalent,
            `${r.attendancePercentage}%`,
          ]
        : repLevel === 'Class-wise'
        ? [
            r.className,
            r.classDate,
            r.scheduledWindow,
            r.batch,
            r.subject,
            r.enrolledOrSlots,
            r.presentEquivalent,
            r.absentEquivalent,
            `${r.attendancePercentage}%`,
          ]
        : [
            r.batch,
            r.subject,
            r.classesHeld,
            r.enrolledOrSlots,
            r.presentEquivalent,
            r.absentEquivalent,
            `${r.attendancePercentage}%`,
          ]
    );

    const slug = `${repLevel.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${repPeriod.toLowerCase()}_${repFrom}_to_${repTo}`;
    const filterSummary = `Level: ${repLevel} · Period: ${repPeriod} (${repFrom} to ${repTo}) · Batch: ${repBatch} · Subject: ${repSubject}`;
    if (format === 'csv') {
      const fileName = `Narayana_Attendance_Report_${slug}.csv`;
      downloadCsvFile(fileName, headers, dataRows);
      trackClientAudit({
        activityType: 'Report Generated',
        module: 'Attendance',
        description: `Exported Attendance CSV report (${repLevel}, ${dataRows.length} rows)`,
        fileName,
        fileType: 'CSV',
        reportName: `Attendance Report (${repLevel})`,
        format: 'CSV',
        filtersUsed: filterSummary,
        totalRecords: dataRows.length,
        isReportDownload: true,
        userId: currentUser.id,
        userName: currentUser.name,
        userRole: currentUser.role,
      });
      showNotice('success', `Downloaded CSV report (${dataRows.length} rows).`);
      return;
    }

    const sheetObjects = dataRows.map((arr) =>
      Object.fromEntries(headers.map((h, i) => [h, arr[i]]))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetObjects), 'Attendance Report');
    const fileName = `Narayana_Attendance_Report_${slug}.xls`;
    const xlsBytes = XLSX.write(wb, { bookType: 'biff8', type: 'array' });
    const xlsBlob = new Blob([xlsBytes], { type: 'application/vnd.ms-excel' });
    triggerBlobDownload(xlsBlob, fileName);
    trackClientAudit({
      activityType: 'Report Generated',
      module: 'Attendance',
      description: `Exported Attendance Excel (.xls) report (${repLevel}, ${dataRows.length} rows)`,
      fileName,
      fileType: 'Excel',
      reportName: `Attendance Report (${repLevel})`,
      format: 'Excel',
      filtersUsed: filterSummary,
      totalRecords: dataRows.length,
      isReportDownload: true,
      userId: currentUser.id,
      userName: currentUser.name,
      userRole: currentUser.role,
    });
    showNotice('success', `Downloaded Excel (.xls) report (${dataRows.length} rows).`);
  };

  // ---------------------------------------------------------------------------
  // SECTION 7: RULES & SETTINGS
  // ---------------------------------------------------------------------------
  const [rulesDraft, setRulesDraft] = useState<AttendanceRulesConfig>(storedRules);
  useEffect(() => {
    setRulesDraft(storedRules);
  }, [storedRules]);

  const handleSaveRules = (e: React.FormEvent) => {
    e.preventDefault();
    crmDb.updateAttendanceRules(rulesDraft, currentUser);
    showNotice('success', 'Attendance duration thresholds & punctuality grace settings saved.');
    onDataMutated?.();
  };

  // Reusable Bar Chart SVG renderer
  const renderBarChart = (mode: 'batch' | 'student') => {
    const items =
      mode === 'batch'
        ? batchSummaries.map((b) => ({
            key: b.batch,
            label: b.batch.length > 14 ? `${b.batch.slice(0, 13)}…` : b.batch,
            pct: b.attendancePercentage,
            batchObj: b,
          }))
        : studentChartBars.map((s) => ({
            key: s.key,
            label: s.label,
            pct: s.pct,
            adm: s.key,
          }));

    if (items.length === 0) {
      return (
        <div className="h-56 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
          No conducted class sessions or attendance records in the selected filter range yet.
        </div>
      );
    }

    const w = 720;
    const h = 250;
    const L = 40;
    const R = 14;
    const T = 22;
    const B = 42;
    const ph = h - T - B;
    const pw = w - L - R;
    const step = pw / items.length;

    return (
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full min-w-[480px] h-60 select-none">
          <defs>
            <linearGradient id="npClayBarBlue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d4c8ff" />
              <stop offset="100%" stopColor="#7c5cff" />
            </linearGradient>
            <linearGradient id="npClayBarMint" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#b9f0d9" />
              <stop offset="100%" stopColor="#0f9d78" />
            </linearGradient>
            <linearGradient id="npClayBarPeach" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffd9bd" />
              <stop offset="100%" stopColor="#e58a21" />
            </linearGradient>
          </defs>
          {[0, 25, 50, 75, 100].map((v) => {
            const y = T + ph - (v / 100) * ph;
            return (
              <g key={v}>
                <path d={`M${L} ${y}H${w - R}`} stroke="rgba(120,135,170,0.22)" strokeDasharray="3 3" />
                <text x={L - 8} y={y + 3} textAnchor="end" fontSize="10" fill="#5b6784">
                  {v}%
                </text>
              </g>
            );
          })}

          {items.map((d, i) => {
            const bw = Math.min(48, step * 0.55);
            const x = L + i * step + (step - bw) / 2;
            const bh = Math.max(8, (d.pct / 100) * ph);
            const y = T + ph - bh;
            const fill =
              d.pct < 75
                ? 'url(#npClayBarPeach)'
                : i % 2 === 0
                ? 'url(#npClayBarMint)'
                : 'url(#npClayBarBlue)';
            return (
              <g
                key={d.key}
                className="cursor-pointer hover:opacity-85 transition-opacity"
                onClick={() => {
                  if (mode === 'batch' && 'batchObj' in d && d.batchObj) {
                    setSelectedBatchDetail(d.batchObj);
                  } else {
                    const matched = overviewFilteredRecords.find((r) => r.admissionNo === d.key);
                    if (matched) openReviewModal(matched);
                  }
                }}
              >
                <rect x={x} y={y} width={bw} height={bh} rx={12} fill={fill} />
                <text
                  x={x + bw / 2}
                  y={y - 6}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="800"
                  fill="#14213d"
                >
                  {d.pct}%
                </text>
                <text x={x + bw / 2} y={h - 14} textAnchor="middle" fontSize="10" fontWeight="700" fill="#5b6784">
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Inline Notification Banner */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xs ${
            notice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Unified Attendance Dashboard Header + Quick-Jump Bar */}
      <div className="np-glass-card p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#102044] tracking-tight">
              Unified Attendance Dashboard
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Scheduled time-based attendance tracking, CRM-verified host exclusion, student history, deduplicated reports, and override audits in one workspace.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setOpenSections({
                  overview: true,
                  analysis: true,
                  sessions: true,
                  records: true,
                  history: true,
                  reports: true,
                  settings: true,
                })
              }
              className="np-chip px-3.5 py-2 text-xs font-bold cursor-pointer"
            >
              Expand All Sections
            </button>
            <button
              type="button"
              onClick={() => jumpToSection('sessions')}
              className="np-clay-v inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Schedule Class Session
            </button>
            <button
              type="button"
              onClick={() => handleExportReport('xls')}
              className="np-clay inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel (.xls)
            </button>
          </div>
        </div>

        {/* Clean Quick-Jump Navigation Inside Unified Page (Liquid Glass Bar) */}
        <div className="np-liquid-tab-bar p-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'overview', label: '1. Overview' },
              { id: 'analysis', label: '2. Analysis' },
              { id: 'sessions', label: '3. Class / Session Management' },
              { id: 'records', label: '4. Detailed Records' },
              { id: 'history', label: '5. Student History' },
              { id: 'reports', label: '6. Attendance Reports' },
              { id: 'settings', label: '7. Rules & Audit Settings' },
            ] as { id: SectionKey; label: string }[]
          ).map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => jumpToSection(sec.id)}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                openSections[sec.id]
                  ? 'np-liquid-tab-on'
                  : 'text-slate-600 hover:bg-white/40 hover:text-[#14213d]'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 1: ATTENDANCE OVERVIEW                                        */}
      {/* ===================================================================== */}
      <section
        id="att-section-overview"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('overview')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-4 h-4 text-[#2463eb]" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                1. Batch Attendance Overview
              </h3>
              <p className="text-[11px] text-slate-500">
                Separate batch attendance percentages calculated with full enrolled rosters in the denominator.
              </p>
            </div>
          </div>
          {openSections.overview ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.overview && (
          <div className="p-5 space-y-5">
            {/* Overview Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Academic Session
                </label>
                <select
                  value={scopeAcademicSession}
                  onChange={(e) => setScopeAcademicSession(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Sessions</option>
                  {crmSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Period
                </label>
                <select
                  value={overviewPeriod}
                  onChange={(e) => handleOverviewPeriodChange(e.target.value as AttendanceReportPeriod)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                  <option value="Yearly">Yearly</option>
                  <option value="Custom">Custom Range</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Batch
                </label>
                <select
                  value={overviewBatch}
                  onChange={(e) => {
                    setOverviewBatch(e.target.value);
                    setRepBatch(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Batches</option>
                  {availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Subject
                </label>
                <select
                  value={overviewSubject}
                  onChange={(e) => {
                    setOverviewSubject(e.target.value);
                    setRepSubject(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Subjects</option>
                  {availableSubjects.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Class / Lecture
                </label>
                <select
                  value={overviewClassId}
                  onChange={(e) => setOverviewClassId(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Classes</option>
                  {evaluatedBundle.allConductedSessions.map((sess) => (
                    <option key={sess.id} value={sess.id}>
                      {sess.className} ({sess.classDate})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  From
                </label>
                <input
                  type="date"
                  value={overviewFrom}
                  onChange={(e) => {
                    setOverviewPeriod('Custom');
                    setOverviewFrom(e.target.value);
                    setRepPeriod('Custom');
                    setRepFrom(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  To
                </label>
                <input
                  type="date"
                  value={overviewTo}
                  onChange={(e) => {
                    setOverviewPeriod('Custom');
                    setOverviewTo(e.target.value);
                    setRepPeriod('Custom');
                    setRepTo(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
            </div>

            {/* Bento Grid Overview (1.45fr 1fr 1fr): Chart Hero + 4 KPI Tiles */}
            <div className="np-bento">
              <div className="np-tile np-bento-wide flex flex-col justify-between space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold text-[#102044]">
                      Attendance Performance Chart
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Click any bar to inspect batch breakdown or student attendance detail.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setOverviewChartMode('batch')}
                      className={`np-chip px-3 py-1.5 font-bold cursor-pointer ${
                        overviewChartMode === 'batch' ? 'on' : ''
                      }`}
                    >
                      Batch-wise
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverviewChartMode('student')}
                      className={`np-chip px-3 py-1.5 font-bold cursor-pointer ${
                        overviewChartMode === 'student' ? 'on' : ''
                      }`}
                    >
                      Student-wise
                    </button>
                  </div>
                </div>
                {renderBarChart(overviewChartMode)}
              </div>

              <div className="np-tile flex flex-col justify-between">
                <div className="text-[11px] font-bold text-slate-500">Batches in Scope</div>
                <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {overviewKpis.batchesCount}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Separate batch reporting
                </div>
              </div>

              <div
                className={`np-tile flex flex-col justify-between ${
                  overviewKpis.weightedPct >= 75 ? 'np-tile-hot' : 'np-tile-risk'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-500">Weighted Attendance</div>
                <div
                  className={`text-2xl font-extrabold mt-1 tabular-nums ${
                    overviewKpis.weightedPct >= 75 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {overviewKpis.weightedPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Excludes Admin/Host &amp; unverified logs
                </div>
              </div>

              <div className="np-tile flex flex-col justify-between">
                <div className="text-[11px] font-bold text-slate-500">Enrolled Students</div>
                <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {overviewKpis.enrolledTotal}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Verified student roster only
                </div>
              </div>

              <div className="np-tile flex flex-col justify-between">
                <div className="text-[11px] font-bold text-slate-500">Classes Conducted</div>
                <div className="text-2xl font-extrabold text-[#7c5cff] mt-1 tabular-nums">
                  {overviewKpis.classesHeldTotal}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Actual conducted sessions
                </div>
              </div>
            </div>

            {/* Batch Cards (Neumorphic Pressed Tracks + Clay Fills) */}
            {batchSummaries.length > 0 && (
              <div>
                <h4 className="text-xs font-extrabold text-[#102044] mb-2">
                  Batch-wise Attendance Performance (Click any batch card for detail)
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {batchSummaries.map((b) => (
                    <button
                      key={b.batch}
                      type="button"
                      onClick={() => setSelectedBatchDetail(b)}
                      className="np-glass-card text-left p-4 hover:scale-[1.01] transition-transform cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-[#102044] truncate">
                          {b.batch}
                        </span>
                        <span className="np-badge v">
                          {b.classesHeld} class{b.classesHeld === 1 ? '' : 'es'}
                        </span>
                      </div>
                      <div
                        className={`text-2xl font-extrabold mt-2 tabular-nums ${
                          b.attendancePercentage < 75 ? 'text-rose-600' : 'text-[#0f9d78]'
                        }`}
                      >
                        {b.attendancePercentage.toFixed(1)}%
                      </div>
                      <div className="np-neu-track my-2">
                        <div
                          className="np-clay-fill"
                          style={{
                            width: `${Math.min(100, b.attendancePercentage)}%`,
                            background:
                              b.attendancePercentage < 75
                                ? 'linear-gradient(90deg, #ffc9dc, #e2457f)'
                                : 'linear-gradient(90deg, #b9f0d9, #0f9d78)',
                          }}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.enrolledCount} enrolled · {b.presentEquivalent} present-eq ·{' '}
                        {b.absentEquivalent} absent-eq
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Subject-wise Attendance (Neumorphic Tracks) */}
            <div className="np-glass-card p-4 space-y-3">
              <div>
                <h4 className="text-xs font-extrabold text-[#102044]">
                  Subject-wise Attendance
                </h4>
                <p className="text-[11px] text-slate-500">
                  Actual conducted class count by batch
                </p>
              </div>
              {batchSummaries.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">
                  No subject attendance recorded yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-64 overflow-y-auto pr-1">
                  {batchSummaries.flatMap((b) =>
                    b.subjects.map((subj) => (
                      <div key={`${b.batch}-${subj.subject}`} className="space-y-1.5 text-xs p-2.5 rounded-2xl bg-white/40 border border-white/50">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#102044] truncate">
                            {subj.subject}
                          </span>
                          <span className="font-mono font-bold text-[#0f9d78]">
                            {subj.attendancePercentage}%
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {b.batch} · {subj.classesHeld} class{subj.classesHeld === 1 ? '' : 'es'}
                        </div>
                        <div className="np-neu-track">
                          <div
                            className="np-clay-fill"
                            style={{
                              width: `${Math.min(100, subj.attendancePercentage)}%`,
                              background: 'linear-gradient(90deg, #d4c8ff, #7c5cff)',
                            }}
                          />
                        </div>
                      </div>
                    ))
                    )}
                  </div>
                )}
              </div>

            {/* Batch-wise Attendance Summary Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold text-slate-900">
                    Batch-wise Attendance Summary
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Roster denominator includes absentees across all conducted classes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsvFile(
                      `Narayana_Batch_Attendance_${todayIST}.csv`,
                      [
                        'Batch',
                        'Enrolled',
                        'Classes Held',
                        'Student-Class Slots',
                        'Present Equivalent',
                        'Absent Equivalent',
                        'Attendance %',
                      ],
                      batchSummaries.map((b) => [
                        b.batch,
                        b.enrolledCount,
                        b.classesHeld,
                        b.studentClassSlots,
                        b.presentEquivalent,
                        b.absentEquivalent,
                        `${b.attendancePercentage}%`,
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3 text-right">Enrolled</th>
                      <th className="py-2.5 px-3 text-right">Classes Held</th>
                      <th className="py-2.5 px-3 text-right">Student-Class Slots</th>
                      <th className="py-2.5 px-3 text-right">Present Equivalent</th>
                      <th className="py-2.5 px-3 text-right">Absent Equivalent</th>
                      <th className="py-2.5 px-3 text-right">Attendance %</th>
                      <th className="py-2.5 px-3 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {batchSummaries.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-400">
                          No batch attendance data in the active filter range. Schedule a class session below to start tracking.
                        </td>
                      </tr>
                    ) : (
                      batchSummaries.map((b) => (
                        <tr key={b.batch} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-[#174ca8]">{b.batch}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{b.enrolledCount}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{b.classesHeld}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{b.studentClassSlots}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700 font-semibold">
                            {b.presentEquivalent}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-rose-700 font-semibold">
                            {b.absentEquivalent}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-extrabold text-slate-900">
                            {b.attendancePercentage.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedBatchDetail(b)}
                              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                            >
                              View Detail
                            </button>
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
      </section>

      {/* ===================================================================== */}
      {/* SECTION 2: ATTENDANCE ANALYSIS                                        */}
      {/* ===================================================================== */}
      <section
        id="att-section-analysis"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('analysis')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                2. Attendance Analysis &amp; Status Distribution
              </h3>
              <p className="text-[11px] text-slate-500">
                Compare batch vs student attendance alongside punctuality, partial attendance, and CRM host exclusions.
              </p>
            </div>
          </div>
          {openSections.analysis ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.analysis && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Comparison Chart ({analysisChartMode === 'batch' ? 'Batch-wise' : 'Student-wise'})
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setAnalysisChartMode('batch')}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                    analysisChartMode === 'batch'
                      ? 'bg-white text-[#174ca8] shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Batch-wise
                </button>
                <button
                  type="button"
                  onClick={() => setAnalysisChartMode('student')}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                    analysisChartMode === 'student'
                      ? 'bg-white text-[#174ca8] shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Student-wise
                </button>
              </div>
            </div>
            {renderBarChart(analysisChartMode)}

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              {(['Present', 'Late', 'Partial', 'Absent'] as AttendanceAdvancedStatus[]).map((st) => (
                <div key={st} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                  <div className="text-[11px] font-bold text-slate-600">{st}</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {statusMix[st]}
                  </div>
                </div>
              ))}
              <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/50">
                <div className="text-[11px] font-bold text-indigo-800">
                  Admin/Host Excluded
                </div>
                <div className="text-xl font-extrabold text-indigo-950 mt-1 tabular-nums">
                  {evaluatedBundle.adminHostRecords.length}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/60">
                <div className="text-[11px] font-bold text-amber-800">
                  Needs Verification
                </div>
                <div className="text-xl font-extrabold text-amber-950 mt-1 tabular-nums">
                  {evaluatedBundle.needsVerificationRecords.length}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* SECTION 3: CLASS / SESSION MANAGEMENT (NO FILE UPLOAD INTERFACE)      */}
      {/* ===================================================================== */}
      <section
        id="att-section-sessions"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('sessions')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                3. Class / Session Management &amp; Scheduled Time Tracking
              </h3>
              <p className="text-[11px] text-slate-500">
                Define official Scheduled Start/End Time windows and record student/attendee intervals with automatic CRM Admin &amp; NSP/NES verification.
              </p>
            </div>
          </div>
          {openSections.sessions ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.sessions && (
          <div className="p-5 space-y-5 text-xs">
            {/* Scheduled Session Form */}
            <form
              onSubmit={handleSaveClassSession}
              className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-slate-900">
                  {editingSessionId ? 'Edit Scheduled Class Session' : 'Create Scheduled Class Session'}
                </h4>
                {editingSessionId && (
                  <button
                    type="button"
                    onClick={() => setEditingSessionId(null)}
                    className="text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Academic Session *
                  </label>
                  <select
                    value={sessAcademicId}
                    onChange={(e) => setSessAcademicId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    {crmSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Course *
                  </label>
                  <select
                    value={sessCourse}
                    onChange={(e) => setSessCourse(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    {availableCourses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Batch *
                  </label>
                  <select
                    value={sessBatch}
                    onChange={(e) => setSessBatch(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    <option value="">Select Batch</option>
                    {availableBatches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Subject *
                  </label>
                  <input
                    type="text"
                    value={sessSubject}
                    onChange={(e) => setSessSubject(e.target.value)}
                    placeholder="e.g. Physics, Mathematics, InPho Class"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Class / Lecture Name *
                  </label>
                  <input
                    type="text"
                    value={sessClassName}
                    onChange={(e) => setSessClassName(e.target.value)}
                    placeholder="e.g. Lecture 01 - Kinematics"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Class Date *
                  </label>
                  <input
                    type="date"
                    value={sessDate}
                    onChange={(e) => setSessDate(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Scheduled Start Time *
                  </label>
                  <input
                    type="time"
                    value={sessStart}
                    onChange={(e) => setSessStart(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Scheduled End Time *
                  </label>
                  <input
                    type="time"
                    value={sessEnd}
                    onChange={(e) => setSessEnd(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  Attendance duration, late arrival, and early exit are calculated strictly within [{sessStart}–{sessEnd}].
                </span>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#102044] hover:bg-slate-800 text-white font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {editingSessionId ? 'Update Class Session' : 'Save Class Session'}
                </button>
              </div>
            </form>

            {/* Conducted Sessions + Live Attendee Logger */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Scheduled Sessions List */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-extrabold text-slate-900">
                  Scheduled Class Sessions ({conductedSessions.length})
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {conductedSessions.length === 0 ? (
                    <div className="p-6 text-center text-slate-400">
                      No scheduled class sessions created yet. Create one using the form above.
                    </div>
                  ) : (
                    conductedSessions.map((s) => {
                      const selected = s.id === activeLogSessionId;
                      return (
                        <div
                          key={s.id}
                          onClick={() => {
                            setActiveLogSessionId(s.id);
                            setEntryIntervals([{ joinTime: s.scheduledStart, exitTime: s.scheduledEnd }]);
                          }}
                          className={`p-3 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                            selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {s.className} · {s.subject}
                            </div>
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              {s.batch} · {s.course} · <span className="font-mono">{s.classDate}</span> ·{' '}
                              <span className="font-mono font-bold">
                                {s.scheduledStart}–{s.scheduledEnd}
                              </span>
                            </div>
                          </div>
                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSessionId(s.id);
                                setSessAcademicId(s.academicSessionId);
                                setSessCourse(s.course);
                                setSessBatch(s.batch);
                                setSessSubject(s.subject);
                                setSessClassName(s.className);
                                setSessDate(s.classDate);
                                setSessStart(s.scheduledStart);
                                setSessEnd(s.scheduledEnd);
                              }}
                              className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[10px] font-bold text-slate-700 cursor-pointer"
                            >
                              Edit
                            </button>
                            {confirmDeleteSessId === s.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  crmDb.deleteAttendanceSession(s.id);
                                  setConfirmDeleteSessId(null);
                                  showNotice('success', 'Scheduled session deleted.');
                                }}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSessId(s.id)}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Delete session"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Record Attendee Join/Exit Intervals */}
              <form
                onSubmit={handleSaveAttendeeEntry}
                className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="font-extrabold text-slate-900">
                      Record Attendee Time Intervals
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      {activeLogSession
                        ? `${activeLogSession.className} · ${activeLogSession.batch} · Window ${activeLogSession.scheduledStart}–${activeLogSession.scheduledEnd}`
                        : 'Select a scheduled class session on the left.'}
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                    Quick Pick Student from Batch Roster
                  </label>
                  <select
                    value={entryStudentAdm}
                    onChange={(e) => {
                      const adm = e.target.value;
                      setEntryStudentAdm(adm);
                      const st = batchRosterForEntry.find((x) => x.admission_no === adm);
                      if (st) {
                        setEntryRawName(st.user_name);
                        setEntryRawAdm(st.admission_no);
                        setEntryRawEmail(st.email || '');
                      }
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    <option value="">-- Select enrolled student or enter details manually --</option>
                    {batchRosterForEntry.map((st) => (
                      <option key={st.admission_no} value={st.admission_no}>
                        {st.user_name} (#{st.admission_no}) {st.email ? `· ${st.email}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                      Attendee Name
                    </label>
                    <input
                      type="text"
                      value={entryRawName}
                      onChange={(e) => setEntryRawName(e.target.value)}
                      placeholder="Student / Staff Name"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                      Admission No.
                    </label>
                    <input
                      type="text"
                      value={entryRawAdm}
                      onChange={(e) => setEntryRawAdm(e.target.value)}
                      placeholder="Optional if Email given"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                      Email ID
                    </label>
                    <input
                      type="email"
                      value={entryRawEmail}
                      onChange={(e) => setEntryRawEmail(e.target.value)}
                      placeholder="Verified email / NSP / NES"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Live CRM Email Identification Preview */}
                {(entryRawEmail.trim() || entryRawAdm.trim()) && (
                  <div
                    className={`p-2.5 rounded-lg border text-[11px] flex items-center gap-2 ${
                      liveEntryClassification.classification === 'ADMIN_HOST'
                        ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                        : liveEntryClassification.classification === 'NEEDS_VERIFICATION'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    {liveEntryClassification.classification === 'ADMIN_HOST' ? (
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                    ) : liveEntryClassification.classification === 'NEEDS_VERIFICATION' ? (
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                    ) : (
                      <UserCheck className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {liveEntryClassification.classification === 'ADMIN_HOST'
                        ? `CRM Verified Admin/Staff (${liveEntryClassification.matchedAdminUser?.name}) → Classified as Admin/Host & excluded from student calculations.`
                        : liveEntryClassification.classification === 'NEEDS_VERIFICATION'
                        ? liveEntryClassification.matchMethod === 'NSP_NES_UNVERIFIED'
                          ? 'Contains NSP/NES but NOT found in CRM verified Admin/Staff list → Marked as "Needs Verification".'
                          : 'Unmatched student/staff → Marked as "Needs Verification".'
                        : `Matched CRM Student: ${liveEntryClassification.matchedStudent?.user_name} (#${liveEntryClassification.matchedStudent?.admission_no}) via ${liveEntryClassification.matchMethod}.`}
                    </span>
                  </div>
                )}

                {/* Join / Exit Intervals */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-slate-700 uppercase">
                      Join &amp; Exit Intervals (Rejoins &amp; Overlaps Auto-Merged)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEntryIntervals((prev) => [
                          ...prev,
                          {
                            joinTime: activeLogSession?.scheduledStart || '17:00',
                            exitTime: activeLogSession?.scheduledEnd || '17:55',
                          },
                        ])
                      }
                      className="text-[11px] font-bold text-[#2463eb] hover:underline cursor-pointer"
                    >
                      + Add Rejoin Interval
                    </button>
                  </div>
                  {entryIntervals.map((iv, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="time"
                        value={iv.joinTime}
                        onChange={(e) =>
                          setEntryIntervals((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, joinTime: e.target.value } : row
                            )
                          )
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                      <span className="text-slate-400">to</span>
                      <input
                        type="time"
                        value={iv.exitTime}
                        onChange={(e) =>
                          setEntryIntervals((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, exitTime: e.target.value } : row
                            )
                          )
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                      />
                      {entryIntervals.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEntryIntervals((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {liveEntryEval && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
                    <span>
                      Merged: <strong className="font-mono">{liveEntryEval.mergedIntervalsText}</strong>
                    </span>
                    <span>
                      Attended: <strong>{formatDurationLabel(liveEntryEval.attendedMinutes)}</strong> ({liveEntryEval.attendancePercentage}%)
                    </span>
                    <span>
                      Late: <strong>{liveEntryEval.lateMinutes}m</strong>
                    </span>
                    <span>
                      Early Leave: <strong>{liveEntryEval.earlyLeavingMinutes}m</strong>
                    </span>
                    <span>
                      Status: <strong>{liveEntryEval.computedStatus}</strong>
                    </span>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!activeLogSession}
                    className="px-4 py-2 rounded-lg bg-[#2463eb] hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold cursor-pointer"
                  >
                    Record Session Attendance
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* SECTION 4: DETAILED ATTENDANCE RECORDS                                */}
      {/* ===================================================================== */}
      <section
        id="att-section-records"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('records')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-amber-600" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                4. Detailed Attendance Records &amp; Verification Queue
              </h3>
              <p className="text-[11px] text-slate-500">
                Session-level duration, clipped intervals, late/early exit flags, Admin/Host exclusions, NSP/NES verification, and manual status overrides.
              </p>
            </div>
          </div>
          {openSections.records ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.records && (
          <div className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-slate-50 border border-slate-200 p-3.5 rounded-xl">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Record View
                </label>
                <select
                  value={recScope}
                  onChange={(e) => setRecScope(e.target.value as any)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="STUDENTS">
                    Verified Students ({evaluatedBundle.studentRecords.length})
                  </option>
                  <option value="NEEDS_VERIFICATION">
                    Needs Verification ({evaluatedBundle.needsVerificationRecords.length})
                  </option>
                  <option value="ADMIN_HOST">
                    Excluded Admin/Host ({evaluatedBundle.adminHostRecords.length})
                  </option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Batch
                </label>
                <select
                  value={recBatch}
                  onChange={(e) => setRecBatch(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Batches</option>
                  {availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Subject
                </label>
                <select
                  value={recSubject}
                  onChange={(e) => setRecSubject(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Subjects</option>
                  {availableSubjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Status
                </label>
                <select
                  value={recStatus}
                  disabled={recScope !== 'STUDENTS'}
                  onChange={(e) => setRecStatus(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold disabled:opacity-50"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Present">Present</option>
                  <option value="Late">Late</option>
                  <option value="Partial">Partial</option>
                  <option value="Absent">Absent</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Search
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="search"
                    value={recSearch}
                    onChange={(e) => setRecSearch(e.target.value)}
                    placeholder="Name / Adm No / Email"
                    className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left whitespace-nowrap">
                <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                  <tr>
                    <th className="py-2.5 px-3">Student / Attendee</th>
                    <th className="py-2.5 px-3">Admission No.</th>
                    <th className="py-2.5 px-3">Batch</th>
                    <th className="py-2.5 px-3">Subject · Class</th>
                    <th className="py-2.5 px-3">Scheduled Window</th>
                    <th className="py-2.5 px-3">Merged Intervals</th>
                    <th className="py-2.5 px-3 text-right">Attended</th>
                    <th className="py-2.5 px-3 text-right">Late</th>
                    <th className="py-2.5 px-3 text-right">Early Leave</th>
                    <th className="py-2.5 px-3 text-right">Attendance %</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredDetailedRecords.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-8 text-center text-slate-400">
                        No records matching current filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredDetailedRecords.slice(0, 150).map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          <div>{r.studentName}</div>
                          <div className="text-[10px] font-normal text-slate-500">{r.email}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{r.admissionNo}</td>
                        <td className="py-2.5 px-3">{r.batch}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-800">{r.subject}</div>
                          <div className="text-[10px] text-slate-500">
                            {r.className} · {r.classDate}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{r.scheduledWindow}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">{r.mergedIntervalsText}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">
                          {r.attendedDurationLabel}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">{r.lateMinutes}m</td>
                        <td className="py-2.5 px-3 text-right font-mono">{r.earlyLeavingMinutes}m</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold">
                          {r.attendancePercentage}%
                        </td>
                        <td className="py-2.5 px-3">
                          {r.classification === 'ADMIN_HOST' ? (
                            <span className="inline-block px-2 py-0.5 rounded border text-[10px] font-bold bg-indigo-50 text-indigo-800 border-indigo-200">
                              Admin/Host (Excluded)
                            </span>
                          ) : r.classification === 'NEEDS_VERIFICATION' ? (
                            <span className="inline-block px-2 py-0.5 rounded border text-[10px] font-bold bg-amber-50 text-amber-800 border-amber-200">
                              Needs Verification
                            </span>
                          ) : (
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${
                                STATUS_BADGE_MAP[r.status]
                              }`}
                            >
                              {r.status}
                              {r.isOverridden ? ' · Overridden' : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => openReviewModal(r)}
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                          >
                            {r.classification === 'NEEDS_VERIFICATION' ? 'Verify' : 'Review'}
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
      </section>

      {/* ===================================================================== */}
      {/* SECTION 5: STUDENT ATTENDANCE HISTORY (Batch + Search + Selector)     */}
      {/* ===================================================================== */}
      <section
        id="att-section-history"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('history')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <History className="w-4 h-4 text-teal-600" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                5. Student Attendance History
              </h3>
              <p className="text-[11px] text-slate-500">
                Filter jointly by Batch and Student Name / Admission No. / Email ID, or select a student for their complete timeline.
              </p>
            </div>
          </div>
          {openSections.history ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.history && (
          <div className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 p-3.5 rounded-xl">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Batch Filter
                </label>
                <select
                  value={histBatch}
                  onChange={(e) => setHistBatch(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Batches</option>
                  {availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Student Search (Name / Admission No. / Email)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="search"
                    value={histSearch}
                    onChange={(e) => setHistSearch(e.target.value)}
                    placeholder="Search student, admission no., email..."
                    className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Select Student ({historyCandidateStudents.length} matching)
                </label>
                <select
                  value={histSelectedAdm}
                  onChange={(e) => setHistSelectedAdm(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Matching Students</option>
                  {historyCandidateStudents.slice(0, 300).map((s) => (
                    <option key={s.admissionNo} value={s.admissionNo}>
                      {s.name} (#{s.admissionNo}) · {s.batch}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Period
                </label>
                <select
                  value={histPeriod}
                  onChange={(e) => setHistPeriod(e.target.value as any)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All time</option>
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                  <option value="Yearly">Yearly</option>
                </select>
              </div>
            </div>

            {/* 4 History KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Displayed Sessions</div>
                <div className="text-xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {historyKpis.sessionsCount}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Average Attendance %</div>
                <div className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                  {historyKpis.avgPct.toFixed(1)}%
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Late Arrivals</div>
                <div className="text-xl font-extrabold text-amber-700 mt-1 tabular-nums">
                  {historyKpis.lateCount}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Manual Overrides</div>
                <div className="text-xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                  {historyKpis.overrideCount}
                </div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="font-extrabold text-slate-900">
                  Student Attendance History Table
                </span>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsvFile(
                      `Narayana_Student_Attendance_History_${todayIST}.csv`,
                      [
                        'Student Name',
                        'Admission Number',
                        'Batch',
                        'Subject',
                        'Class / Lecture Name',
                        'Class Date',
                        'Scheduled Class Time',
                        'Actual Attendance Duration',
                        'Attendance Percentage',
                        'Late Minutes',
                        'Early Leaving Minutes',
                        'Attendance Status',
                      ],
                      historyRecords.map((r) => [
                        r.studentName,
                        r.admissionNo,
                        r.batch,
                        r.subject,
                        r.className,
                        r.classDate,
                        r.scheduledWindow,
                        r.attendedDurationLabel,
                        `${r.attendancePercentage}%`,
                        r.lateMinutes,
                        r.earlyLeavingMinutes,
                        r.status,
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download History
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left whitespace-nowrap">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">Admission Number</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Subject</th>
                      <th className="py-2.5 px-3">Class / Lecture Name</th>
                      <th className="py-2.5 px-3">Class Date</th>
                      <th className="py-2.5 px-3">Scheduled Class Time</th>
                      <th className="py-2.5 px-3 text-right">Actual Attendance Duration</th>
                      <th className="py-2.5 px-3 text-right">Attendance Percentage</th>
                      <th className="py-2.5 px-3 text-right">Late Minutes</th>
                      <th className="py-2.5 px-3 text-right">Early Leaving Minutes</th>
                      <th className="py-2.5 px-3">Attendance Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {historyRecords.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-8 text-center text-slate-400">
                          No attendance history found for the selected batch and search filters.
                        </td>
                      </tr>
                    ) : (
                      historyRecords.slice(0, 200).map((r) => (
                        <tr key={r.key} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900">{r.studentName}</td>
                          <td className="py-2.5 px-3 font-mono">{r.admissionNo}</td>
                          <td className="py-2.5 px-3">{r.batch}</td>
                          <td className="py-2.5 px-3">{r.subject}</td>
                          <td className="py-2.5 px-3">{r.className}</td>
                          <td className="py-2.5 px-3 font-mono">{r.classDate}</td>
                          <td className="py-2.5 px-3 font-mono">{r.scheduledWindow}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold">
                            {r.attendedDurationLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {r.attendancePercentage}%
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">{r.lateMinutes}m</td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {r.earlyLeavingMinutes}m
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${
                                STATUS_BADGE_MAP[r.status]
                              }`}
                            >
                              {r.status}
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
        )}
      </section>

      {/* ===================================================================== */}
      {/* SECTION 6: ATTENDANCE REPORTS (WITH ALL OPTION + EXCEL/CSV EXPORT)    */}
      {/* ===================================================================== */}
      <section
        id="att-section-reports"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('reports')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-4 h-4 text-purple-600" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                6. Attendance Reports &amp; Excel Export
              </h3>
              <p className="text-[11px] text-slate-500">
                Deduplicated reports across All, Batch-wise, Subject-wise, Class-wise, and Student-wise scopes.
              </p>
            </div>
          </div>
          {openSections.reports ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.reports && (
          <div className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 p-3.5 rounded-xl">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Report Level
                </label>
                <select
                  value={repLevel}
                  onChange={(e) => setRepLevel(e.target.value as AttendanceReportLevel)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="All">All</option>
                  <option value="Batch-wise">Batch-wise</option>
                  <option value="Subject-wise">Subject-wise</option>
                  <option value="Class-wise">Class-wise</option>
                  <option value="Student-wise">Student-wise</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Period
                </label>
                <select
                  value={repPeriod}
                  onChange={(e) => handleRepPeriodChange(e.target.value as AttendanceReportPeriod)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="Weekly">Weekly Report</option>
                  <option value="Monthly">Monthly Report</option>
                  <option value="Yearly">Yearly Report</option>
                  <option value="Custom">Custom Date Range</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Batch Filter
                </label>
                <select
                  value={repBatch}
                  onChange={(e) => setRepBatch(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Batches</option>
                  {availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  Subject Filter
                </label>
                <select
                  value={repSubject}
                  onChange={(e) => setRepSubject(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Subjects</option>
                  {availableSubjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  From
                </label>
                <input
                  type="date"
                  value={repFrom}
                  onChange={(e) => {
                    setRepPeriod('Custom');
                    setRepFrom(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                  To
                </label>
                <input
                  type="date"
                  value={repTo}
                  onChange={(e) => {
                    setRepPeriod('Custom');
                    setRepTo(e.target.value);
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-600">
                Active Scope: <strong>{repLevel}</strong> · <strong>{repPeriod}</strong> ({repFrom} to{' '}
                {repTo}) · Zero double-counting applied
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportReport('xls')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel (.xls)
                </button>
                <button
                  type="button"
                  onClick={() => handleExportReport('csv')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel-compatible CSV
                </button>
              </div>
            </div>

            {/* Report KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Batches</div>
                <div className="text-xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {reportSummary.totalBatches}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Classes Held</div>
                <div className="text-xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {reportSummary.totalClassesHeld}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Unique Students</div>
                <div className="text-xl font-extrabold text-[#102044] mt-1 tabular-nums">
                  {reportSummary.totalUniqueStudents}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <div className="text-[11px] font-bold text-slate-500">Weighted Attendance %</div>
                <div className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                  {reportSummary.weightedPercentage.toFixed(1)}%
                </div>
              </div>
            </div>

            {/* Report Preview Table */}
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left whitespace-nowrap">
                <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                  {repLevel === 'All' ? (
                    <tr>
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">Admission No.</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Subject</th>
                      <th className="py-2.5 px-3">Class / Lecture</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Scheduled Time</th>
                      <th className="py-2.5 px-3 text-right">Attended</th>
                      <th className="py-2.5 px-3 text-right">Late</th>
                      <th className="py-2.5 px-3 text-right">Early Leave</th>
                      <th className="py-2.5 px-3 text-right">Attendance %</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  ) : repLevel === 'Student-wise' ? (
                    <tr>
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">Admission No.</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Subjects</th>
                      <th className="py-2.5 px-3 text-right">Classes Held</th>
                      <th className="py-2.5 px-3 text-right">Total Duration</th>
                      <th className="py-2.5 px-3 text-right">Present Eq</th>
                      <th className="py-2.5 px-3 text-right">Absent Eq</th>
                      <th className="py-2.5 px-3 text-right">Attendance %</th>
                    </tr>
                  ) : repLevel === 'Class-wise' ? (
                    <tr>
                      <th className="py-2.5 px-3">Class / Lecture Name</th>
                      <th className="py-2.5 px-3">Class Date</th>
                      <th className="py-2.5 px-3">Scheduled Window</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Subject</th>
                      <th className="py-2.5 px-3 text-right">Enrolled</th>
                      <th className="py-2.5 px-3 text-right">Present Eq</th>
                      <th className="py-2.5 px-3 text-right">Absent Eq</th>
                      <th className="py-2.5 px-3 text-right">Attendance %</th>
                    </tr>
                  ) : (
                    <tr>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3">Subject(s)</th>
                      <th className="py-2.5 px-3 text-right">Classes Held</th>
                      <th className="py-2.5 px-3 text-right">Enrolled</th>
                      <th className="py-2.5 px-3 text-right">Present Eq</th>
                      <th className="py-2.5 px-3 text-right">Absent Eq</th>
                      <th className="py-2.5 px-3 text-right">Attendance %</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reportSummary.rows.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-8 text-center text-slate-400">
                        No attendance report data in this date range and filter scope.
                      </td>
                    </tr>
                  ) : (
                    reportSummary.rows.slice(0, 200).map((row) =>
                      repLevel === 'All' ? (
                        <tr key={row.rowKey} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900">{row.studentName}</td>
                          <td className="py-2.5 px-3 font-mono">{row.admissionNo}</td>
                          <td className="py-2.5 px-3">{row.batch}</td>
                          <td className="py-2.5 px-3">{row.subject}</td>
                          <td className="py-2.5 px-3">{row.className}</td>
                          <td className="py-2.5 px-3 font-mono">{row.classDate}</td>
                          <td className="py-2.5 px-3 font-mono">{row.scheduledWindow}</td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {row.attendedDurationLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.lateMinutes}m</td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {row.earlyLeavingMinutes}m
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {row.attendancePercentage}%
                          </td>
                          <td className="py-2.5 px-3">{row.status}</td>
                        </tr>
                      ) : repLevel === 'Student-wise' ? (
                        <tr key={row.rowKey} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900">{row.studentName}</td>
                          <td className="py-2.5 px-3 font-mono">{row.admissionNo}</td>
                          <td className="py-2.5 px-3">{row.batch}</td>
                          <td className="py-2.5 px-3">{row.subject}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.classesHeld}</td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            {row.attendedDurationLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.presentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.absentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {row.attendancePercentage}%
                          </td>
                        </tr>
                      ) : repLevel === 'Class-wise' ? (
                        <tr key={row.rowKey} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900">{row.className}</td>
                          <td className="py-2.5 px-3 font-mono">{row.classDate}</td>
                          <td className="py-2.5 px-3 font-mono">{row.scheduledWindow}</td>
                          <td className="py-2.5 px-3">{row.batch}</td>
                          <td className="py-2.5 px-3">{row.subject}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.enrolledOrSlots}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.presentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.absentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {row.attendancePercentage}%
                          </td>
                        </tr>
                      ) : (
                        <tr key={row.rowKey} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900">{row.batch}</td>
                          <td className="py-2.5 px-3">{row.subject}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.classesHeld}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.enrolledOrSlots}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.presentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{row.absentEquivalent}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {row.attendancePercentage}%
                          </td>
                        </tr>
                      )
                    )
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* SECTION 7: RULES & SETTINGS + OVERRIDE AUDIT TRAIL                    */}
      {/* ===================================================================== */}
      <section
        id="att-section-settings"
        className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden"
      >
        <div
          onClick={() => toggleSection('settings')}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-slate-700" />
            <div>
              <h3 className="text-sm font-extrabold text-[#102044]">
                7. Attendance Rules, Data Integrity &amp; Override Audit Trail
              </h3>
              <p className="text-[11px] text-slate-500">
                Configure duration thresholds, late grace minutes, CRM-verified email rules, and inspect all manual status overrides.
              </p>
            </div>
          </div>
          {openSections.settings ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>

        {openSections.settings && (
          <div className="p-5 space-y-5 text-xs">
            <form onSubmit={handleSaveRules} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Present Threshold %
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={rulesDraft.presentThresholdPct}
                    onChange={(e) =>
                      setRulesDraft((p) => ({ ...p, presentThresholdPct: Number(e.target.value) || 90 }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Partial Threshold %
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={rulesDraft.partialThresholdPct}
                    onChange={(e) =>
                      setRulesDraft((p) => ({ ...p, partialThresholdPct: Number(e.target.value) || 50 }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Late Grace Minutes
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={rulesDraft.lateGraceMinutes}
                    onChange={(e) =>
                      setRulesDraft((p) => ({ ...p, lateGraceMinutes: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Absent Threshold %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={rulesDraft.absentThresholdPct}
                    onChange={(e) =>
                      setRulesDraft((p) => ({ ...p, absentThresholdPct: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-[11px] text-slate-600">
                  Present ≥ {rulesDraft.presentThresholdPct}% (or Late if first join &gt;{' '}
                  {rulesDraft.lateGraceMinutes}m after scheduled start) · Partial{' '}
                  {rulesDraft.absentThresholdPct}%–{(rulesDraft.presentThresholdPct - 0.1).toFixed(1)}% · Absent &lt;{' '}
                  {rulesDraft.absentThresholdPct}%.
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#102044] hover:bg-slate-800 text-white font-bold cursor-pointer"
                >
                  Save Rules &amp; Thresholds
                </button>
              </div>
            </form>

            {/* Data Integrity & CRM Email Rules */}
            <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 text-[11px] text-blue-950 space-y-1.5">
              <div className="font-extrabold flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[#2463eb]" />
                <span>CRM Verification &amp; Data Integrity Rules</span>
              </div>
              <div>
                • <strong>CRM-Verified Admin/Host Identification:</strong> Attendee email is checked first against CRM verified Admin/Staff accounts. Any email containing <code>NSP</code> or <code>NES</code> is verified against the CRM Admin/Staff list; if matched it is classified as Admin/Host (excluded from student metrics); if NOT matched it is flagged as <strong>Needs Verification</strong>.
              </div>
              <div>
                • <strong>Student Identity Matching:</strong> Non-staff records match verified CRM students by Admission Number first, then exact verified student Email ID.
              </div>
              <div>
                • <strong>Overlap Merging &amp; Clipping:</strong> All join intervals are clipped strictly to [Scheduled Start, Scheduled End], overlapping intervals are merged (zero double counting), and disconnected gaps are excluded.
              </div>
            </div>

            {/* Persistent Manual Override Audit History */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-extrabold text-slate-900">
                Manual Override Audit History ({overrideAudits.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Timestamp (IST)</th>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">Batch · Subject · Class</th>
                      <th className="py-2.5 px-3">Original → Corrected</th>
                      <th className="py-2.5 px-3">Reason</th>
                      <th className="py-2.5 px-3">Overridden By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {overrideAudits.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          No manual status overrides recorded yet.
                        </td>
                      </tr>
                    ) : (
                      overrideAudits.map((a) => (
                        <tr key={a.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatISTDateTime(a.overriddenAt)}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            {a.studentName} (#{a.studentId})
                          </td>
                          <td className="py-2.5 px-3">
                            {a.batch} · {a.subject} · {a.className} ({a.classDate})
                          </td>
                          <td className="py-2.5 px-3 font-bold">
                            {a.originalStatus} → {a.correctedStatus}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{a.reason}</td>
                          <td className="py-2.5 px-3 font-semibold">{a.overriddenBy}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* MODAL 1: BATCH DETAIL BREAKDOWN (Spatial UI 3D Glass Popup)           */}
      {/* ===================================================================== */}
      {selectedBatchDetail && (
        <SpatialModal onClose={() => setSelectedBatchDetail(null)} maxWidthClass="max-w-3xl">
          <div className="max-h-[88vh] flex flex-col overflow-hidden text-xs text-white">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">Batch Attendance 3D</span>
                <h3 className="text-sm font-extrabold text-white mt-0.5">
                  {selectedBatchDetail.batch} · Attendance Detail
                </h3>
                <p className="text-[11px] text-[#cdd7ff]">
                  Full enrolled batch roster included in denominator.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBatchDetail(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Batch Attendance</div>
                  <div className="text-xl font-extrabold text-emerald-300 mt-1">
                    {selectedBatchDetail.attendancePercentage.toFixed(1)}%
                  </div>
                </div>
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Enrolled Roster</div>
                  <div className="text-xl font-extrabold text-white mt-1">
                    {selectedBatchDetail.enrolledCount}
                  </div>
                </div>
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Classes Conducted</div>
                  <div className="text-xl font-extrabold text-white mt-1">
                    {selectedBatchDetail.classesHeld}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="font-extrabold text-[#cdd7ff] mb-2">Subject-wise Breakdown</h4>
                <div className="np-table-solid overflow-x-auto">
                  <table className="w-full text-left text-[#14213d]">
                    <thead className="bg-slate-100 text-[10px] uppercase text-slate-600 font-bold">
                      <tr>
                        <th className="py-2 px-3">Subject</th>
                        <th className="py-2 px-3 text-right">Classes Held</th>
                        <th className="py-2 px-3 text-right">Attendance %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {selectedBatchDetail.subjects.map((s) => (
                        <tr key={s.subject}>
                          <td className="py-2 px-3 font-semibold">{s.subject}</td>
                          <td className="py-2 px-3 text-right font-mono">{s.classesHeld}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold">
                            {s.attendancePercentage}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="font-extrabold text-[#cdd7ff] mb-2">Student Records in Scope</h4>
                <div className="np-table-solid max-h-60 overflow-auto">
                  <table className="w-full text-left text-[#14213d]">
                    <thead className="bg-slate-100 text-[10px] uppercase text-slate-600 font-bold sticky top-0">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Subject</th>
                        <th className="py-2 px-3 text-right">Attended</th>
                        <th className="py-2 px-3 text-right">%</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {overviewFilteredRecords
                        .filter((r) => r.batch === selectedBatchDetail.batch)
                        .slice(0, 100)
                        .map((r) => (
                          <tr key={r.key}>
                            <td className="py-2 px-3 font-bold">
                              {r.studentName} (#{r.admissionNo})
                            </td>
                            <td className="py-2 px-3">{r.subject}</td>
                            <td className="py-2 px-3 text-right font-mono">{r.attendedDurationLabel}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold">
                              {r.attendancePercentage}%
                            </td>
                            <td className="py-2 px-3">{r.status}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: REVIEW / VERIFY / ADMIN OVERRIDE MODAL (Spatial 3D Glass)    */}
      {/* ===================================================================== */}
      {reviewRecord && (
        <SpatialModal onClose={() => setReviewRecord(null)} maxWidthClass="max-w-2xl">
          <div className="max-h-[90vh] flex flex-col overflow-hidden text-xs text-white">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">Attendance Review</span>
                <h3 className="text-sm font-extrabold text-white mt-0.5">
                  {reviewRecord.studentName} · Attendance Review
                </h3>
                <p className="text-[11px] text-[#cdd7ff]">
                  {reviewRecord.batch} · {reviewRecord.subject} · {reviewRecord.className} ({reviewRecord.classDate})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewRecord(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Attendance %</div>
                  <div className="text-xl font-extrabold text-white mt-1">
                    {reviewRecord.attendancePercentage}%
                  </div>
                </div>
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Attended</div>
                  <div className="text-xl font-extrabold text-white mt-1">
                    {reviewRecord.attendedDurationLabel}
                  </div>
                </div>
                <div className="p-3.5 np-spatial-inner-card">
                  <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Status</div>
                  <div className="text-xl font-extrabold text-emerald-300 mt-1">
                    {reviewRecord.classification === 'STUDENT'
                      ? reviewRecord.status
                      : reviewRecord.classification}
                  </div>
                </div>
              </div>

              <div className="p-3.5 np-spatial-inner-card space-y-1 text-[#eef2ff]">
                <div>
                  <strong>Admission No.:</strong> {reviewRecord.admissionNo} · <strong>Email:</strong>{' '}
                  {reviewRecord.email}
                </div>
                <div>
                  <strong>Scheduled Window:</strong> {reviewRecord.scheduledWindow} ({reviewRecord.scheduledMinutes}m) ·{' '}
                  <strong>Late:</strong> {reviewRecord.lateMinutes}m · <strong>Left Early:</strong>{' '}
                  {reviewRecord.earlyLeavingMinutes}m
                </div>
                <div>
                  <strong>Merged Join Intervals:</strong>{' '}
                  <span className="font-mono">{reviewRecord.mergedIntervalsText}</span>
                </div>
              </div>

              {reviewRecord.classification === 'NEEDS_VERIFICATION' ? (
                <div className="p-4 rounded-2xl border border-amber-300/40 bg-amber-400/20 space-y-3 text-amber-100">
                  <div className="font-extrabold">
                    Verification Required ({reviewRecord.matchMethod === 'NSP_NES_UNVERIFIED' ? 'NSP/NES email not verified in CRM Admin/Staff list' : 'Unmatched Attendee'})
                  </div>
                  <p className="text-[11px] opacity-90">
                    This attendee is currently excluded from student attendance percentages. Confirm whether this is an Admin/Host or map to a verified CRM student.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => handleResolveVerification('MARK_ADMIN_HOST')}
                      className="np-clay-v px-4 py-2 font-bold cursor-pointer"
                    >
                      Verify as Admin/Host (Exclude)
                    </button>
                    <select
                      value={verifyMapAdmInput}
                      onChange={(e) => setVerifyMapAdmInput(e.target.value)}
                      className="flex-1 px-2.5 py-2 font-semibold"
                    >
                      <option value="">-- Select CRM Student to Map --</option>
                      {allStudents.slice(0, 300).map((s) => (
                        <option key={s.admission_no} value={s.admission_no}>
                          {s.user_name} (#{s.admission_no}) · {s.batch_name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!verifyMapAdmInput}
                      onClick={() => handleResolveVerification('MAP_STUDENT')}
                      className="np-clay px-4 py-2 font-bold cursor-pointer disabled:opacity-50"
                    >
                      Map to Student
                    </button>
                  </div>
                </div>
              ) : reviewRecord.classification === 'STUDENT' && currentUser.role === 'SUPER_ADMIN' ? (
                <div className="p-4 np-spatial-inner-card space-y-3">
                  <div className="font-extrabold text-white">
                    Admin Manual Attendance Override (Audit Logged)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-[#cdd7ff] uppercase mb-1">
                        Corrected Status
                      </label>
                      <select
                        value={overrideStatusInput}
                        onChange={(e) =>
                          setOverrideStatusInput(e.target.value as AttendanceAdvancedStatus)
                        }
                        className="w-full px-2.5 py-2 font-bold"
                      >
                        <option value="Present">Present</option>
                        <option value="Late">Late</option>
                        <option value="Partial">Partial</option>
                        <option value="Absent">Absent</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold text-[#cdd7ff] uppercase mb-1">
                        Override Reason *
                      </label>
                      <input
                        type="text"
                        value={overrideReasonInput}
                        onChange={(e) => setOverrideReasonInput(e.target.value)}
                        placeholder="e.g. Network disconnect verified with mentor, approved medical exception..."
                        className="w-full px-2.5 py-2"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleApplyOverride}
                      className="np-clay-v px-5 py-2 font-bold cursor-pointer"
                    >
                      Apply Manual Override
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </SpatialModal>
      )}
    </div>
  );
};
