import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  MessageSquare,
  PhoneCall,
  PlusCircle,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  ExamCallRecord,
  ExamCallStatus,
  ExamCategory,
  ExamDefinition,
  ExamRulesConfig,
  ExamStudentGroup,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  computeExamDashboardMetrics,
  evaluateExamGroups,
  generateParentWhatsAppMessage,
  inferSubjectsForCourse,
  ParsedExamUploadResult,
  round1,
  validateAndParseExamUpload,
} from '../../services/examAnalysisEngine';
import { trackClientAudit } from '../../services/auditTracker';
import {
  downloadExamStudentPDF,
  downloadExamBatchSummaryPDF,
  downloadExamUploadTemplate,
  downloadSelectedExamStudentsPDF,
  exportAtRiskCallQueue,
  exportExamBatchMentorAnalysis,
  exportExamStudentResults,
  exportExamSubjectAnalysis,
} from '../../services/examPdfReport';
import { getTodayCalendarDate } from '../../services/antiCheat';
import { SpatialModal } from '../common/SpatialModal';

interface ExamAnalysisViewProps {
  currentUser: User;
  activeSessionId?: string;
  onDataMutated?: () => void;
}

type ExamSubTab =
  | 'dashboard'
  | 'students'
  | 'subjects'
  | 'batches'
  | 'insights'
  | 'calls'
  | 'management'
  | 'guide';

const CATEGORY_BADGE: Record<ExamCategory, string> = {
  Topper: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Good: 'bg-blue-50 text-blue-700 border-blue-200',
  Average: 'bg-amber-50 text-amber-800 border-amber-200',
  'At-Risk': 'bg-rose-50 text-rose-700 border-rose-200',
  Absent: 'bg-slate-100 text-slate-600 border-slate-300',
};

const CALL_STATUS_BADGE: Record<ExamCallStatus, string> = {
  Pending: 'bg-slate-100 text-slate-700 border-slate-300',
  Called: 'bg-blue-50 text-blue-700 border-blue-200',
  'Not Picked': 'bg-amber-50 text-amber-800 border-amber-200',
  Callback: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'Parent Spoke': 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

function getHeatmapCellStyle(pct: number | null): string {
  if (pct === null) return 'bg-slate-100 text-slate-500 border-slate-200';
  if (pct >= 85) return 'bg-emerald-100 text-emerald-900 border-emerald-300 font-bold';
  if (pct >= 70) return 'bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold';
  if (pct >= 55) return 'bg-amber-50 text-amber-900 border-amber-200 font-semibold';
  if (pct >= 40) return 'bg-orange-100 text-orange-900 border-orange-300 font-semibold';
  return 'bg-rose-100 text-rose-900 border-rose-300 font-bold';
}

function MiniSparkline({ points }: { points: { examName: string; percentage: number | null }[] }) {
  const valid = points.filter((p) => p.percentage !== null) as { examName: string; percentage: number }[];
  if (valid.length === 0) return <span className="text-slate-400 text-[10px]">—</span>;
  if (valid.length === 1) {
    return (
      <span className="text-[10px] font-mono font-bold text-slate-600">{valid[0].percentage}%</span>
    );
  }
  const w = 72;
  const h = 22;
  const pad = 3;
  const min = Math.min(...valid.map((v) => v.percentage), 20);
  const max = Math.max(...valid.map((v) => v.percentage), 95);
  const span = Math.max(10, max - min);
  const coords = valid.map((pt, i) => {
    const x = pad + (i / Math.max(1, valid.length - 1)) * (w - pad * 2);
    const y = h - pad - ((pt.percentage - min) / span) * (h - pad * 2);
    return { x, y, pct: pt.percentage };
  });
  const pathD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const last = coords[coords.length - 1];
  const prev = coords[coords.length - 2];
  const strokeColor = last.pct >= prev.pct ? '#10b981' : '#e11d48';

  return (
    <svg width={w} height={h} className="inline-block align-middle overflow-visible">
      <path d={pathD} fill="none" stroke={strokeColor} strokeWidth={1.8} strokeLinecap="round" />
      {coords.map((c, idx) => (
        <circle key={idx} cx={c.x} cy={c.y} r={2} fill={idx === coords.length - 1 ? strokeColor : '#64748b'} />
      ))}
    </svg>
  );
}

export const ExamAnalysisView: React.FC<ExamAnalysisViewProps> = ({
  currentUser,
  activeSessionId,
  onDataMutated,
}) => {
  const isAdmin = currentUser.role === 'SUPER_ADMIN';
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const unsub = crmDb.subscribe(() => setRefreshTick((t) => t + 1));
    return unsub;
  }, []);

  // Inline toast notice (never window.alert)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const showNotice = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Sub-tab navigation
  const [activeSubTab, setActiveSubTab] = useState<ExamSubTab>('dashboard');

  // Global Filters
  const crmSessions = useMemo(() => crmDb.getSessions(), [refreshTick]);
  const [scopeSession, setScopeSession] = useState<string>(
    activeSessionId && activeSessionId !== 'ALL' ? activeSessionId : crmDb.getActiveSession().id
  );
  useEffect(() => {
    if (activeSessionId) setScopeSession(activeSessionId);
  }, [activeSessionId]);

  const [examFilter, setExamFilter] = useState<string>('LATEST');
  const [courseFilter, setCourseFilter] = useState<string>('ALL');
  const [batchFilter, setBatchFilter] = useState<string>('ALL');
  const [mentorFilter, setMentorFilter] = useState<string>(isAdmin ? 'ALL' : currentUser.id);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Student Table controls
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Pass' | 'Fail' | 'Absent'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ExamCategory>('ALL');
  const [sortBy, setSortBy] = useState<'PCT_DESC' | 'PCT_ASC' | 'NAME_ASC' | 'RANK_ASC'>('PCT_DESC');
  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(new Set());

  // Drill-down Modals & Selected Items
  const [detailGroup, setDetailGroup] = useState<ExamStudentGroup | null>(null);
  const [selectedSubjectDrill, setSelectedSubjectDrill] = useState<string | null>(null);
  const [selectedBatchDrill, setSelectedBatchDrill] = useState<string | null>(null);

  // Insights Comparison & PDF Hub
  const [compareExamA, setCompareExamA] = useState<string>('');
  const [compareExamB, setCompareExamB] = useState<string>('');
  const [pdfSelectedStudentAdm, setPdfSelectedStudentAdm] = useState<string>('');
  const [pdfSelectedExamId, setPdfSelectedExamId] = useState<string>('');

  // At-Risk Calling Queue Controls
  const [callStatusFilter, setCallStatusFilter] = useState<'ALL' | ExamCallStatus>('ALL');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [whatsappModalGroup, setWhatsappModalGroup] = useState<ExamStudentGroup | null>(null);
  const [whatsappDraftText, setWhatsappDraftText] = useState<string>('');

  // Exam Management State (Admin)
  const [uploadExamId, setUploadExamId] = useState<string>('');
  const [uploadPreview, setUploadPreview] = useState<ParsedExamUploadResult | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [formExamName, setFormExamName] = useState('');
  const [formExamSession, setFormExamSession] = useState(scopeSession);
  const [formExamDate, setFormExamDate] = useState(getTodayCalendarDate());
  const [formExamCourse, setFormExamCourse] = useState('');
  const [formExamSubjects, setFormExamSubjects] = useState('Physics, Chemistry, Mathematics');
  const [formExamMaxMarks, setFormExamMaxMarks] = useState<number>(100);
  const [formExamPassPct, setFormExamPassPct] = useState<number>(35);
  const [confirmDeleteExamId, setConfirmDeleteExamId] = useState<string | null>(null);

  // Rules Form State
  const storedRules = useMemo(() => crmDb.getExamRules(), [refreshTick]);
  const [rulesDraft, setRulesDraft] = useState<ExamRulesConfig>(storedRules);
  useEffect(() => {
    setRulesDraft(storedRules);
  }, [storedRules]);

  // Base CRM Data
  const allUsers = useMemo(() => crmDb.getUsers(), [refreshTick]);
  const mentorsList = useMemo(() => crmDb.getMentors(), [refreshTick]);
  const allStudents = useMemo(() => crmDb.getAllStudents(), [refreshTick]);
  const examDefinitions = useMemo(() => crmDb.getExamDefinitions(), [refreshTick]);
  const examScores = useMemo(() => crmDb.getExamScores(), [refreshTick]);
  const examCallRecords = useMemo(() => crmDb.getExamCallRecords(), [refreshTick]);
  const attendancePctMap = useMemo(
    () => crmDb.getStudentAttendancePctMap(scopeSession),
    [scopeSession, refreshTick]
  );

  const callRecordMap = useMemo(() => {
    const m = new Map<string, ExamCallRecord>();
    examCallRecords.forEach((r) => m.set(r.key, r));
    return m;
  }, [examCallRecords]);

  // Scoped Exam Definitions by Academic Session
  const sessionExamDefs = useMemo(() => {
    return examDefinitions.filter(
      (e) => !scopeSession || scopeSession === 'ALL' || e.academicSessionId === scopeSession
    );
  }, [examDefinitions, scopeSession]);

  // Ensure uploadExamId defaults cleanly
  useEffect(() => {
    if (sessionExamDefs.length > 0 && !sessionExamDefs.some((e) => e.id === uploadExamId)) {
      setUploadExamId(sessionExamDefs[0].id);
    }
  }, [sessionExamDefs, uploadExamId]);

  // Full evaluation across session exams
  const evaluated = useMemo(
    () =>
      evaluateExamGroups({
        examDefinitions: sessionExamDefs,
        examScores,
        students: allStudents,
        users: allUsers,
        rules: storedRules,
        attendanceByStudent: attendancePctMap,
      }),
    [sessionExamDefs, examScores, allStudents, allUsers, storedRules, attendancePctMap]
  );

  // Role-restricted groups (Mentors only see their students / assigned call follow-ups)
  const roleScopedGroups = useMemo(() => {
    if (isAdmin) return evaluated.allGroups;
    return evaluated.allGroups.filter((g) => {
      const cr = callRecordMap.get(g.key);
      return g.mentorId === currentUser.id || cr?.assignedMentorId === currentUser.id;
    });
  }, [evaluated.allGroups, isAdmin, currentUser.id, callRecordMap]);

  // Filter options derived from real data
  const availableCourses = useMemo(() => {
    const set = new Set<string>();
    sessionExamDefs.forEach((e) => {
      if (e.course) set.add(e.course);
    });
    allStudents.forEach((s) => {
      if (s.course_name) set.add(s.course_name);
    });
    return Array.from(set).sort();
  }, [sessionExamDefs, allStudents]);

  const availableBatches = useMemo(() => {
    const set = new Set<string>();
    roleScopedGroups.forEach((g) => {
      if (courseFilter !== 'ALL' && g.exam.course !== courseFilter && g.student.course_name !== courseFilter) return;
      if (g.student.batch_name) set.add(g.student.batch_name);
    });
    return Array.from(set).sort();
  }, [roleScopedGroups, courseFilter]);

  useEffect(() => {
    if (!formExamCourse && availableCourses.length > 0) {
      setFormExamCourse(availableCourses[0]);
      setFormExamSubjects(inferSubjectsForCourse(availableCourses[0]).join(', '));
    }
  }, [availableCourses, formExamCourse]);

  // Shared trend scope (respects Course, Batch, Mentor, Search — ignores single Exam filter so trend chart always works)
  const trendScopeGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roleScopedGroups.filter((g) => {
      if (courseFilter !== 'ALL' && g.exam.course !== courseFilter && g.student.course_name !== courseFilter) {
        return false;
      }
      if (batchFilter !== 'ALL' && g.student.batch_name !== batchFilter) return false;
      if (isAdmin && mentorFilter !== 'ALL') {
        if (mentorFilter === 'UNASSIGNED') {
          if (g.mentorId && g.mentorName !== 'Unassigned') return false;
        } else if (g.mentorId !== mentorFilter) {
          return false;
        }
      }
      if (q) {
        const hay = `${g.student.user_name} ${g.student.admission_no} ${g.student.batch_name} ${g.mentorName} ${g.exam.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roleScopedGroups, courseFilter, batchFilter, mentorFilter, isAdmin, searchQuery]);

  // Active Scoped Groups (applies Exam filter: LATEST | ALL | specific examId)
  const scopedGroups = useMemo(() => {
    if (examFilter === 'ALL') return trendScopeGroups;
    if (examFilter === 'LATEST') {
      // Latest exam per student within trendScopeGroups
      const latestMap = new Map<string, ExamStudentGroup>();
      trendScopeGroups.forEach((g) => {
        const existing = latestMap.get(g.student.admission_no);
        if (
          !existing ||
          g.exam.date > existing.exam.date ||
          (g.exam.date === existing.exam.date && g.exam.name.localeCompare(existing.exam.name) > 0)
        ) {
          latestMap.set(g.student.admission_no, g);
        }
      });
      return Array.from(latestMap.values());
    }
    return trendScopeGroups.filter((g) => g.exam.id === examFilter);
  }, [trendScopeGroups, examFilter]);

  const metrics = useMemo(
    () =>
      computeExamDashboardMetrics({
        scopedGroups,
        trendScopeGroups,
        rules: storedRules,
      }),
    [scopedGroups, trendScopeGroups, storedRules]
  );

  // Student Results filtered & sorted rows
  const filteredStudentGroups = useMemo(() => {
    let list = scopedGroups.filter((g) => {
      if (statusFilter !== 'ALL' && g.resultStatus !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && g.category !== categoryFilter) return false;
      return true;
    });
    list = [...list].sort((a, b) => {
      if (sortBy === 'PCT_DESC') return (b.percentage ?? -1) - (a.percentage ?? -1);
      if (sortBy === 'PCT_ASC') return (a.percentage ?? 999) - (b.percentage ?? 999);
      if (sortBy === 'NAME_ASC') return a.student.user_name.localeCompare(b.student.user_name);
      return (a.rank ?? 99999) - (b.rank ?? 99999);
    });
    return list;
  }, [scopedGroups, statusFilter, categoryFilter, sortBy]);

  // Distinct exam names for Exam-to-Exam comparison
  const distinctExamNames = useMemo(() => {
    const map = new Map<string, { name: string; date: string }>();
    trendScopeGroups.forEach((g) => {
      if (!map.has(g.exam.name)) map.set(g.exam.name, { name: g.exam.name, date: g.exam.date });
    });
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [trendScopeGroups]);

  useEffect(() => {
    if (distinctExamNames.length >= 2) {
      if (!compareExamA || !distinctExamNames.some((e) => e.name === compareExamA)) {
        setCompareExamA(distinctExamNames[0].name);
      }
      if (!compareExamB || !distinctExamNames.some((e) => e.name === compareExamB)) {
        setCompareExamB(distinctExamNames[distinctExamNames.length - 1].name);
      }
    } else if (distinctExamNames.length === 1) {
      setCompareExamA(distinctExamNames[0].name);
      setCompareExamB(distinctExamNames[0].name);
    }
  }, [distinctExamNames, compareExamA, compareExamB]);

  // At-Risk + Absent Call Queue
  const atRiskQueue = useMemo(() => {
    return scopedGroups
      .filter((g) => g.category === 'At-Risk' || g.category === 'Absent')
      .map((g) => ({
        group: g,
        callRecord: callRecordMap.get(g.key),
      }))
      .filter(({ callRecord }) => {
        const st: ExamCallStatus = callRecord?.callStatus || 'Pending';
        if (callStatusFilter !== 'ALL' && st !== callStatusFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const aDone = a.callRecord?.callStatus === 'Called' || a.callRecord?.callStatus === 'Parent Spoke' ? 1 : 0;
        const bDone = b.callRecord?.callStatus === 'Called' || b.callRecord?.callStatus === 'Parent Spoke' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return (a.group.percentage ?? -1) - (b.group.percentage ?? -1);
      });
  }, [scopedGroups, callRecordMap, callStatusFilter]);

  const callQueueProgress = useMemo(() => {
    const allAtRisk = scopedGroups.filter((g) => g.category === 'At-Risk' || g.category === 'Absent');
    const completed = allAtRisk.filter((g) => {
      const st = callRecordMap.get(g.key)?.callStatus;
      return st === 'Called' || st === 'Parent Spoke';
    }).length;
    return {
      total: allAtRisk.length,
      completed,
      pct: allAtRisk.length > 0 ? Math.round((completed / allAtRisk.length) * 100) : 0,
    };
  }, [scopedGroups, callRecordMap]);

  // Handlers
  const toggleSelectGroup = (key: string) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    const visibleKeys = filteredStudentGroups.map((g) => g.key);
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedGroupKeys.has(k));
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleKeys.forEach((k) => next.delete(k));
      } else {
        visibleKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const handleDownloadSelectedPDF = async () => {
    const chosen = filteredStudentGroups.filter((g) => selectedGroupKeys.has(g.key));
    if (chosen.length === 0) {
      showNotice('error', 'Select at least one student row first.');
      return;
    }
    await downloadSelectedExamStudentsPDF(chosen, evaluated.byStudent);
    showNotice('success', `Generated Combined Parent PDF for ${chosen.length} student(s).`);
  };

  const handleCallRecordChange = (
    group: ExamStudentGroup,
    partial: Partial<ExamCallRecord>
  ) => {
    try {
      crmDb.updateExamCallRecord(
        {
          examId: group.exam.id,
          studentId: group.student.admission_no,
          ...partial,
        },
        currentUser
      );
      onDataMutated?.();
    } catch (err: any) {
      showNotice('error', err?.message || 'Unable to update call follow-up.');
    }
  };

  const handleOpenWhatsAppModal = (group: ExamStudentGroup) => {
    setWhatsappModalGroup(group);
    setWhatsappDraftText(generateParentWhatsAppMessage(group));
  };

  const handleCopyWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(whatsappDraftText);
      showNotice('success', 'Parent WhatsApp message copied to clipboard.');
    } catch {
      showNotice('error', 'Clipboard copy failed — please copy manually from the text box.');
    }
  };

  const handleFileUploadSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const targetExam = sessionExamDefs.find((ex) => ex.id === uploadExamId);
    if (!targetExam) {
      showNotice('error', 'Select a Target Exam before uploading marks.');
      return;
    }
    try {
      const parsed = await validateAndParseExamUpload(file, targetExam, allStudents, examScores);
      setUploadPreview(parsed);
      showNotice(
        parsed.errorCount > 0 ? 'error' : 'success',
        `Validated ${parsed.rows.length} rows (${parsed.validCount} valid, ${parsed.errorCount} errors).`
      );
    } catch (err: any) {
      const msg = err?.message || 'Unable to read Excel/CSV marks file.';
      trackClientAudit({
        activityType: 'Upload',
        module: 'Exam Analysis',
        description: `Exam marks upload failed for "${file.name}"`,
        status: 'Failed',
        errorMessage: msg,
        fileName: file.name,
        fileType: file.name.toLowerCase().endsWith('.csv') ? 'CSV' : 'Excel',
        fileSize: file.size,
        userId: currentUser.id,
        userName: currentUser.name,
        userRole: currentUser.role,
      });
      showNotice('error', msg);
    } finally {
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleConfirmUploadImport = () => {
    if (!uploadPreview || uploadPreview.validScores.length === 0) {
      showNotice('error', 'No valid rows available to import.');
      return;
    }
    const targetExam = sessionExamDefs.find((ex) => ex.id === uploadExamId);
    if (!targetExam) return;
    const res = crmDb.importExamScores(targetExam.id, uploadPreview.validScores, currentUser);
    setUploadPreview(null);
    setExamFilter(targetExam.id);
    onDataMutated?.();
    showNotice('success', `Imported ${res.imported} verified score entries into ${targetExam.name}.`);
  };

  const handleSaveExamDefinition = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formExamName.trim() || !formExamCourse.trim()) {
      showNotice('error', 'Exam Name and Course are required.');
      return;
    }
    const subjects = formExamSubjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const saved = crmDb.upsertExamDefinition(
      {
        id: editingExamId || undefined,
        name: formExamName.trim(),
        academicSessionId: formExamSession || scopeSession,
        date: formExamDate,
        course: formExamCourse.trim(),
        subjects: subjects.length > 0 ? subjects : inferSubjectsForCourse(formExamCourse),
        maxMarks: Number(formExamMaxMarks) || 100,
        passPct: Number(formExamPassPct) || 35,
      },
      currentUser
    );
    setEditingExamId(null);
    setFormExamName('');
    setUploadExamId(saved.id);
    onDataMutated?.();
    showNotice('success', `Saved exam "${saved.name}" (${saved.course}).`);
  };

  const handleStartEditExam = (ex: ExamDefinition) => {
    setEditingExamId(ex.id);
    setFormExamName(ex.name);
    setFormExamSession(ex.academicSessionId);
    setFormExamDate(ex.date);
    setFormExamCourse(ex.course);
    setFormExamSubjects(ex.subjects.join(', '));
    setFormExamMaxMarks(ex.maxMarks);
    setFormExamPassPct(ex.passPct);
  };

  const handleSaveRules = () => {
    crmDb.updateExamRules(rulesDraft, currentUser);
    onDataMutated?.();
    showNotice('success', 'Exam categorization & risk thresholds updated across CRM.');
  };

  const handleDownloadBackup = () => {
    const json = crmDb.exportExamModuleBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fileName = `Narayana_Exam_Analysis_Backup_${getTodayCalendarDate()}.json`;
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    trackClientAudit({
      activityType: 'Download',
      module: 'Exam Analysis',
      description: 'Downloaded Exam Analysis JSON module backup',
      fileName,
      fileType: 'JSON',
      fileSize: blob.size,
      format: 'JSON',
      userId: currentUser.id,
      userName: currentUser.name,
      userRole: currentUser.role,
    });
    showNotice('success', 'Exam Analysis JSON backup downloaded.');
  };

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = crmDb.restoreExamModuleBackup(text, currentUser);
      onDataMutated?.();
      showNotice('success', `Restored ${res.examsCount} exams and ${res.scoresCount} scores from backup.`);
    } catch (err: any) {
      const msg = err?.message || 'Invalid backup JSON file.';
      trackClientAudit({
        activityType: 'Restore',
        module: 'Exam Analysis',
        description: `Exam backup restore failed for "${file.name}"`,
        status: 'Failed',
        errorMessage: msg,
        fileName: file.name,
        fileType: 'JSON',
        fileSize: file.size,
        userId: currentUser.id,
        userName: currentUser.name,
        userRole: currentUser.role,
      });
      showNotice('error', msg);
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  // Unique students in scopedGroups for PDF Hub & Heatmap
  const uniqueScopedStudents = useMemo(() => {
    const map = new Map<string, ExamStudentGroup>();
    scopedGroups.forEach((g) => {
      if (!map.has(g.student.admission_no)) map.set(g.student.admission_no, g);
    });
    return Array.from(map.values()).sort((a, b) =>
      a.student.user_name.localeCompare(b.student.user_name)
    );
  }, [scopedGroups]);

  useEffect(() => {
    if (uniqueScopedStudents.length > 0 && !uniqueScopedStudents.some((g) => g.student.admission_no === pdfSelectedStudentAdm)) {
      setPdfSelectedStudentAdm(uniqueScopedStudents[0].student.admission_no);
    }
  }, [uniqueScopedStudents, pdfSelectedStudentAdm]);

  const pdfStudentHistory = useMemo(
    () => (pdfSelectedStudentAdm ? evaluated.byStudent.get(pdfSelectedStudentAdm) || [] : []),
    [evaluated.byStudent, pdfSelectedStudentAdm]
  );

  useEffect(() => {
    if (pdfStudentHistory.length > 0 && !pdfStudentHistory.some((h) => h.exam.id === pdfSelectedExamId)) {
      setPdfSelectedExamId(pdfStudentHistory[pdfStudentHistory.length - 1].exam.id);
    }
  }, [pdfStudentHistory, pdfSelectedExamId]);

  const currentExamLabel = useMemo(() => {
    if (examFilter === 'LATEST') return 'Latest Exam per Student';
    if (examFilter === 'ALL') return 'All Scheduled Exams';
    const ex = sessionExamDefs.find((e) => e.id === examFilter);
    return ex ? `${ex.name} (${ex.course})` : 'Selected Exam';
  }, [examFilter, sessionExamDefs]);

  // Sub-tabs config
  const subTabs: { id: ExamSubTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
    { id: 'students', label: 'Student Results', icon: Users, badge: filteredStudentGroups.length },
    { id: 'subjects', label: 'Subjects & Heatmap', icon: Layers },
    { id: 'batches', label: 'Batch & Mentor', icon: GraduationCap },
    { id: 'insights', label: 'Insights & Reports', icon: TrendingUp },
    { id: 'calls', label: 'At-Risk Call List', icon: PhoneCall, badge: metrics.needCallCount },
    ...(isAdmin ? [{ id: 'management' as ExamSubTab, label: 'Exam Setup & Upload', icon: Upload }] : []),
    { id: 'guide', label: 'Guide', icon: HelpCircle },
  ];

  // Category Donut SVG Segments
  const categoryDonutSegments = useMemo(() => {
    const order: { key: ExamCategory; color: string }[] = [
      { key: 'Topper', color: '#10b981' },
      { key: 'Good', color: '#2463eb' },
      { key: 'Average', color: '#f59e0b' },
      { key: 'At-Risk', color: '#e11d48' },
      { key: 'Absent', color: '#94a3b8' },
    ];
    const total = Math.max(1, scopedGroups.length);
    const circ = 2 * Math.PI * 38;
    let offset = 0;
    return order.map((item) => {
      const count = metrics.categoryCounts[item.key] || 0;
      const len = (count / total) * circ;
      const seg = { ...item, count, pct: Math.round((count / total) * 100), len, offset };
      offset += len;
      return seg;
    });
  }, [metrics.categoryCounts, scopedGroups.length]);

  const statusDonutSegments = useMemo(() => {
    const order: { key: 'Pass' | 'Fail' | 'Absent'; color: string }[] = [
      { key: 'Pass', color: '#10b981' },
      { key: 'Fail', color: '#e11d48' },
      { key: 'Absent', color: '#94a3b8' },
    ];
    const total = Math.max(1, scopedGroups.length);
    const circ = 2 * Math.PI * 38;
    let offset = 0;
    return order.map((item) => {
      const count = metrics.resultStatusCounts[item.key] || 0;
      const len = (count / total) * circ;
      const seg = { ...item, count, pct: Math.round((count / total) * 100), len, offset };
      offset += len;
      return seg;
    });
  }, [metrics.resultStatusCounts, scopedGroups.length]);

  // Exam Comparison Data
  const examComparisonData = useMemo(() => {
    if (!compareExamA || !compareExamB) return null;
    const groupsA = trendScopeGroups.filter((g) => g.exam.name === compareExamA);
    const groupsB = trendScopeGroups.filter((g) => g.exam.name === compareExamB);
    const appA = groupsA.filter((g) => g.percentage !== null);
    const appB = groupsB.filter((g) => g.percentage !== null);
    const avgA =
      appA.length > 0 ? round1(appA.reduce((s, g) => s + (g.percentage || 0), 0) / appA.length) : null;
    const avgB =
      appB.length > 0 ? round1(appB.reduce((s, g) => s + (g.percentage || 0), 0) / appB.length) : null;
    const passA = appA.length > 0 ? Math.round((appA.filter((g) => g.resultStatus === 'Pass').length / appA.length) * 100) : 0;
    const passB = appB.length > 0 ? Math.round((appB.filter((g) => g.resultStatus === 'Pass').length / appB.length) * 100) : 0;

    const mapA = new Map(groupsA.map((g) => [g.student.admission_no, g]));
    const studentDiffs = groupsB
      .map((gb) => {
        const ga = mapA.get(gb.student.admission_no);
        const delta =
          gb.percentage !== null && ga?.percentage !== null && ga?.percentage !== undefined
            ? round1(gb.percentage - ga.percentage)
            : null;
        return {
          student: gb.student,
          batch: gb.student.batch_name,
          pctA: ga?.percentage ?? null,
          pctB: gb.percentage,
          delta,
          groupB: gb,
        };
      })
      .sort((a, b) => (b.delta ?? -999) - (a.delta ?? -999));

    return {
      appearedA: appA.length,
      appearedB: appB.length,
      avgA,
      avgB,
      avgDelta: avgA !== null && avgB !== null ? round1(avgB - avgA) : null,
      passA,
      passB,
      passDelta: passB - passA,
      studentDiffs,
    };
  }, [trendScopeGroups, compareExamA, compareExamB]);

  // Attendance Risk Table
  const attendanceCorrelationRows = useMemo(() => {
    return scopedGroups
      .map((g) => {
        const att = g.attendancePct;
        const pct = g.percentage;
        let riskLevel: 'High Risk' | 'Watch' | 'OK' = 'OK';
        if (att !== null && att < 75 && (pct === null || pct < storedRules.goodMinPct)) {
          riskLevel = 'High Risk';
        } else if ((att !== null && att < 75) || (pct !== null && pct < storedRules.averageMinPct) || g.category === 'At-Risk') {
          riskLevel = 'Watch';
        }
        return { group: g, att, pct, riskLevel };
      })
      .sort((a, b) => {
        const rankMap = { 'High Risk': 0, Watch: 1, OK: 2 };
        return rankMap[a.riskLevel] - rankMap[b.riskLevel] || (a.pct ?? -1) - (b.pct ?? -1);
      });
  }, [scopedGroups, storedRules]);

  const heatmapSubjects = useMemo(() => {
    const s = new Set<string>();
    scopedGroups.forEach((g) => g.scores.forEach((sc) => s.add(sc.subject)));
    return Array.from(s);
  }, [scopedGroups]);

  return (
    <div className="space-y-5">
      {/* Inline Notification Banner */}
      {notice && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-xl border flex items-center gap-2.5 text-xs font-semibold ${
            notice.type === 'error'
              ? 'bg-rose-950 text-white border-rose-700'
              : 'bg-[#071b45] text-white border-blue-700'
          }`}
        >
          {notice.type === 'error' ? (
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Header Banner */}
      <div className="np-glass-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="np-badge b">
              <GraduationCap className="w-3.5 h-3.5" />
              <span>Exam Analysis Pro</span>
            </span>
            <span className="text-[11px] font-semibold text-slate-500">
              {isAdmin ? 'Master Academic Analytics & Calling Governance' : `Mentor Scope · ${currentUser.name}`}
            </span>
          </div>
          <h1 className="text-xl font-extrabold text-[#102044] mt-1.5 tracking-tight">
            Academic Exam Performance &amp; At-Risk Early Warning
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Track subject averages, class rank &amp; percentile, 2-exam declines, attendance correlation, parent-safe PDFs, and mentor follow-up calls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await downloadExamBatchSummaryPDF({
                examLabel: currentExamLabel,
                filterSummary: `Course: ${courseFilter} · Batch: ${batchFilter} · Records: ${scopedGroups.length}`,
                metrics,
                groups: filteredStudentGroups,
              });
              showNotice('success', 'Executive Exam Summary PDF downloaded.');
            }}
            className="np-clay-v px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-amber-200" />
            <span>Batch Summary PDF</span>
          </button>

          <button
            type="button"
            onClick={() => {
              exportExamStudentResults(filteredStudentGroups, 'xlsx');
              showNotice('success', 'Filtered exam results exported to Excel (.xlsx).');
            }}
            className="np-clay px-4 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Results Excel</span>
          </button>
        </div>
      </div>

      {/* Global Filter Bar */}
      <div className="bg-white border border-[#e2e9f4] rounded-2xl p-4 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Academic Session
            </label>
            <select
              value={scopeSession}
              onChange={(e) => {
                setScopeSession(e.target.value);
                setExamFilter('LATEST');
              }}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800"
            >
              {crmSessions.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              <option value="ALL">All Sessions</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Exam Scope
            </label>
            <select
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800"
            >
              <option value="LATEST">Latest Exam per Student</option>
              <option value="ALL">All Exam Records ({trendScopeGroups.length})</option>
              {sessionExamDefs.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} · {ex.course} ({ex.date})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Course
            </label>
            <select
              value={courseFilter}
              onChange={(e) => {
                setCourseFilter(e.target.value);
                setBatchFilter('ALL');
              }}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800"
            >
              <option value="ALL">All Courses</option>
              {availableCourses.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Batch
            </label>
            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800"
            >
              <option value="ALL">All Batches</option>
              {availableBatches.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Mentor
            </label>
            <select
              value={isAdmin ? mentorFilter : currentUser.id}
              disabled={!isAdmin}
              onChange={(e) => setMentorFilter(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800 disabled:bg-slate-100"
            >
              {isAdmin && <option value="ALL">All Mentors</option>}
              {isAdmin && <option value="UNASSIGNED">Unassigned Only</option>}
              {mentorsList.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Student / Adm #
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name or Adm No..."
                className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white font-medium text-slate-800"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 5 KPI Cards Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="np-tile">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Appeared</div>
          <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
            {metrics.appearedCount} <span className="text-sm font-semibold text-slate-400">/ {metrics.totalRecords}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {metrics.absentCount} marked absent
          </div>
        </div>

        <div className="np-tile">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Average Score</div>
          <div className="text-2xl font-extrabold text-[#7c5cff] mt-1 tabular-nums">
            {metrics.averagePct !== null ? `${metrics.averagePct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Absent excluded from mean
          </div>
        </div>

        <div className="np-tile np-tile-hot">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pass Percentage</div>
          <div className="text-2xl font-extrabold text-[#0f9d78] mt-1 tabular-nums">
            {metrics.passPct}%
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {metrics.resultStatusCounts.Pass} Pass · {metrics.resultStatusCounts.Fail} Fail
          </div>
        </div>

        <button
          type="button"
          onClick={() => metrics.topper && setDetailGroup(metrics.topper)}
          className="np-tile hover:scale-[1.01] text-left cursor-pointer transition-transform"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Topper</span>
            <Award className="w-3.5 h-3.5 text-[#f5a400]" />
          </div>
          <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
            {metrics.topper ? `${metrics.topper.percentage}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-600 font-semibold truncate mt-1">
            {metrics.topper ? `${metrics.topper.student.user_name} (#${metrics.topper.student.admission_no})` : 'No appeared records'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('calls')}
          className="np-tile np-tile-risk hover:scale-[1.01] text-left cursor-pointer transition-transform col-span-2 lg:col-span-1"
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>Need Call (At-Risk + AB)</span>
            <PhoneCall className="w-3.5 h-3.5 text-[#c33e50]" />
          </div>
          <div className="text-2xl font-extrabold text-[#c33e50] mt-1 tabular-nums">
            {metrics.needCallCount}
          </div>
          <div className="text-[11px] text-slate-500 font-semibold mt-1">
            {metrics.categoryCounts['At-Risk']} At-Risk · {metrics.categoryCounts.Absent} Absent →
          </div>
        </button>
      </div>

      {/* Sub-Tabs Navigation (Liquid Glass) */}
      <div className="np-liquid-tab-bar p-1.5 flex flex-wrap gap-1">
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                active
                  ? 'np-liquid-tab-on'
                  : 'text-slate-600 hover:bg-white/40 hover:text-[#102044]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#f5a400]' : ''}`} />
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-white/70 text-[#14213d]'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: DASHBOARD                                                      */}
      {/* ===================================================================== */}
      {activeSubTab === 'dashboard' && (
        <div className="space-y-5">
          {/* Bento Grid Hero (1.45fr 1fr 1fr): Puffy Claymorphism Bar Chart + 4 Automatic Insights */}
          <div className="np-bento">
            <div className="np-tile np-bento-wide flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-[#102044]">Average Score by Subject</h3>
                <p className="text-[11px] text-slate-500">Click any puffy clay bar to drill into subject marks</p>
              </div>
              {metrics.subjectSummaries.length === 0 ? (
                <div className="text-xs text-slate-400 py-12 text-center">No subject scores recorded in current filter.</div>
              ) : (
                <div className="np-clay-bars mt-3">
                  {metrics.subjectSummaries.slice(0, 7).map((sub, idx) => {
                    const clayGradients = [
                      'linear-gradient(180deg, #b9f0d9, #45d19e)',
                      'linear-gradient(180deg, #d4c8ff, #8e75ff)',
                      'linear-gradient(180deg, #ffd9bd, #ff9d5c)',
                      'linear-gradient(180deg, #bfe3ff, #54afff)',
                      'linear-gradient(180deg, #ffc9dc, #ff70a6)',
                    ];
                    const pctVal = Math.max(8, Math.min(100, sub.averagePct ?? 0));
                    return (
                      <button
                        key={sub.subject}
                        type="button"
                        onClick={() => {
                          setSelectedSubjectDrill(sub.subject);
                          setActiveSubTab('subjects');
                        }}
                        className="np-clay-bar cursor-pointer group"
                        title={`${sub.subject}: ${sub.averagePct ?? 0}%`}
                      >
                        <span className="text-[10px] font-extrabold text-[#102044] tabular-nums">
                          {sub.averagePct !== null ? `${sub.averagePct}%` : '—'}
                        </span>
                        <span
                          className="np-clay-bar-pill"
                          style={{
                            height: `${Math.round(pctVal * 1.25)}px`,
                            background: clayGradients[idx % clayGradients.length],
                          }}
                        />
                        <span className="truncate max-w-full text-[10px]">{sub.subject.slice(0, 10)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="np-tile flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold text-emerald-700 uppercase">
                <span>Most Improved</span>
                <ArrowUpRight className="w-4 h-4" />
              </div>
              {metrics.mostImproved ? (
                <button
                  type="button"
                  onClick={() => setDetailGroup(metrics.mostImproved)}
                  className="mt-2 text-left w-full cursor-pointer group"
                >
                  <div className="text-base font-extrabold text-[#102044] group-hover:text-[#7c5cff] truncate">
                    {metrics.mostImproved.student.user_name}
                  </div>
                  <div className="text-xs font-bold text-[#0f9d78] mt-1 tabular-nums">
                    +{metrics.mostImproved.deltaPts}% pts ({metrics.mostImproved.prevPercentage}% → {metrics.mostImproved.percentage}%)
                  </div>
                </button>
              ) : (
                <div className="text-xs text-slate-400 mt-2">Needs 2+ exams for delta</div>
              )}
            </div>

            <div className="np-tile np-tile-hot flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-emerald-700">
                <span>Weakest Subject Focus</span>
                <BookOpen className="w-4 h-4" />
              </div>
              {metrics.weakestSubjectOverall ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubjectDrill(metrics.weakestSubjectOverall!.subject);
                    setActiveSubTab('subjects');
                  }}
                  className="mt-2 text-left w-full cursor-pointer group"
                >
                  <div className="text-base font-extrabold text-[#102044] group-hover:text-[#7c5cff] truncate">
                    {metrics.weakestSubjectOverall.subject}
                  </div>
                  <div className="text-xs font-bold text-[#0f9d78] mt-1 tabular-nums">
                    Avg {metrics.weakestSubjectOverall.averagePct ?? '—'}% · {metrics.weakestSubjectOverall.needsAttention} below threshold
                  </div>
                </button>
              ) : (
                <div className="text-xs text-slate-400 mt-2">No subject scores</div>
              )}
            </div>

            <div className="np-tile flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold text-rose-700 uppercase">
                <span>Biggest Decline</span>
                <ArrowDownRight className="w-4 h-4" />
              </div>
              {metrics.biggestDecline ? (
                <button
                  type="button"
                  onClick={() => setDetailGroup(metrics.biggestDecline)}
                  className="mt-2 text-left w-full cursor-pointer group"
                >
                  <div className="text-base font-extrabold text-[#102044] group-hover:text-[#7c5cff] truncate">
                    {metrics.biggestDecline.student.user_name}
                  </div>
                  <div className="text-xs font-bold text-rose-600 mt-1 tabular-nums">
                    {metrics.biggestDecline.deltaPts}% pts ({metrics.biggestDecline.prevPercentage}% → {metrics.biggestDecline.percentage}%)
                  </div>
                </button>
              ) : (
                <div className="text-xs text-slate-400 mt-2">No declines detected</div>
              )}
            </div>

            <div className="np-tile np-tile-risk flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase text-rose-700">
                <span>2-Consecutive-Decline</span>
                <TrendingDown className="w-4 h-4" />
              </div>
              <button
                type="button"
                onClick={() => setActiveSubTab('insights')}
                className="mt-2 text-left w-full cursor-pointer"
              >
                <div className="text-3xl font-extrabold text-rose-700 tabular-nums leading-none">
                  {metrics.consecutiveDeclineGroups.length}
                </div>
                <div className="text-[11px] text-slate-500 mt-1.5 font-semibold">
                  Students declining across 2 exam steps →
                </div>
              </button>
            </div>
          </div>

          {/* Row 2: Claymorphism Category Split Donut + Top 3 Podium + Claymorphism Result Status Donut */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Category Split Donut (Claymorphism) */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Student Category Split</h3>
              <p className="text-[11px] text-slate-500 mb-4">Click a tier to inspect filtered students</p>
              <div className="flex items-center gap-5">
                {(() => {
                  const total = Math.max(1, scopedGroups.length);
                  let acc = 0;
                  const stops = categoryDonutSegments
                    .filter((s) => s.count > 0)
                    .map((s) => {
                      const start = acc;
                      const end = acc + (s.count / total) * 360;
                      acc = end;
                      return `${s.color} ${start.toFixed(1)}deg ${end.toFixed(1)}deg`;
                    });
                  const bg = stops.length > 0 ? `conic-gradient(${stops.join(', ')})` : 'conic-gradient(#cbd5e1 0deg 360deg)';
                  return (
                    <div className="np-clay-donut" style={{ background: bg }}>
                      <div className="np-clay-donut-hole">
                        <div className="text-center leading-tight">
                          <div className="text-lg font-extrabold tabular-nums">{scopedGroups.length}</div>
                          <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">RECORDS</div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex-1 space-y-1.5 text-xs">
                  {categoryDonutSegments.map((seg) => (
                    <button
                      key={seg.key}
                      type="button"
                      onClick={() => {
                        setCategoryFilter(seg.key);
                        setActiveSubTab('students');
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-white/50 cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-2 font-semibold text-slate-700">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
                        <span>{seg.key}</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {seg.count} <span className="text-slate-400 font-normal">({seg.pct}%)</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Top 3 Podium */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Top 3 Academic Podium</h3>
              <p className="text-[11px] text-slate-500 mb-3">Highest scorers in current exam filter</p>
              {metrics.top3Podium.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">No appeared student scores yet.</div>
              ) : (
                <div className="space-y-2.5">
                  {metrics.top3Podium.map((g, idx) => {
                    const medalColors = [
                      'bg-amber-50/80 border-amber-300 text-amber-800',
                      'bg-white/60 border-slate-300 text-slate-700',
                      'bg-orange-50/80 border-orange-200 text-orange-800',
                    ];
                    return (
                      <button
                        key={g.key}
                        type="button"
                        onClick={() => setDetailGroup(g)}
                        className={`w-full flex items-center justify-between p-2.5 rounded-2xl border text-left cursor-pointer hover:shadow-xs transition-shadow ${medalColors[idx]}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-full bg-white border border-current/20 flex items-center justify-center font-extrabold text-xs shrink-0">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#102044] truncate">
                              {g.student.user_name}
                            </div>
                            <div className="text-[10px] text-slate-600 truncate">
                              #{g.student.admission_no} · {g.student.batch_name}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <div className="text-sm font-extrabold text-[#0f9d78] tabular-nums">{g.percentage}%</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {g.obtainedMarks}/{g.maxMarks}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Result Status Donut (Claymorphism) */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Result Status Breakdown</h3>
              <p className="text-[11px] text-slate-500 mb-4">Absent is tracked separately &amp; never counted as 0</p>
              <div className="flex items-center gap-5">
                {(() => {
                  const total = Math.max(1, scopedGroups.length);
                  let acc = 0;
                  const stops = statusDonutSegments
                    .filter((s) => s.count > 0)
                    .map((s) => {
                      const start = acc;
                      const end = acc + (s.count / total) * 360;
                      acc = end;
                      return `${s.color} ${start.toFixed(1)}deg ${end.toFixed(1)}deg`;
                    });
                  const bg = stops.length > 0 ? `conic-gradient(${stops.join(', ')})` : 'conic-gradient(#cbd5e1 0deg 360deg)';
                  return (
                    <div className="np-clay-donut" style={{ background: bg }}>
                      <div className="np-clay-donut-hole">
                        <div className="text-center leading-tight">
                          <div className="text-lg font-extrabold text-[#0f9d78] tabular-nums">{metrics.passPct}%</div>
                          <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">PASS RATE</div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex-1 space-y-2 text-xs">
                  {statusDonutSegments.map((seg) => (
                    <button
                      key={seg.key}
                      type="button"
                      onClick={() => {
                        setStatusFilter(seg.key);
                        setActiveSubTab('students');
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-white/50 cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-2 font-semibold text-slate-700">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
                        <span>{seg.key}</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {seg.count} <span className="text-slate-400 font-normal">({seg.pct}%)</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Exam Trend Chart + Distribution Bands + Subject Averages (Neumorphic Pressed Tracks + Clay Fills) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Exam-wise Trend Chart */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Exam-wise Average Trend</h3>
              <p className="text-[11px] text-slate-500 mb-3">Chronological average % across exams</p>
              {metrics.examTrendSeries.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">No chronological trend data.</div>
              ) : (
                <div className="space-y-3">
                  {metrics.examTrendSeries.map((pt) => (
                    <div key={`${pt.examId}-${pt.examName}`} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800 truncate">{pt.examName}</span>
                        <span className="font-mono font-bold text-[#7c5cff]">
                          {pt.averagePct !== null ? `${pt.averagePct}%` : '—'} ·{' '}
                          <span className="text-[#0f9d78]">{pt.passPct}% pass</span>
                        </span>
                      </div>
                      <div className="np-neu-track">
                        <div
                          className="np-clay-fill"
                          style={{
                            width: `${Math.min(100, pt.averagePct || 0)}%`,
                            background: 'linear-gradient(90deg, #b9f0d9, #10b981)',
                          }}
                        />
                      </div>
                      <div className="text-[10px] text-slate-400 flex justify-between">
                        <span>{pt.date}</span>
                        <span>{pt.appeared} appeared</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Performance Distribution Bands */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Performance Distribution Bands</h3>
              <p className="text-[11px] text-slate-500 mb-3">Score brackets across appeared students</p>
              <div className="space-y-3">
                {metrics.bands.map((b, idx) => {
                  const barGrads = [
                    'linear-gradient(90deg, #ffc9dc, #f43f5e)',
                    'linear-gradient(90deg, #ffd9bd, #f59e0b)',
                    'linear-gradient(90deg, #d4c8ff, #7c5cff)',
                    'linear-gradient(90deg, #b9f0d9, #10b981)',
                  ];
                  return (
                    <div key={b.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700">{b.label}</span>
                        <span className="font-mono font-bold text-slate-900">
                          {b.count} students ({b.pct}%)
                        </span>
                      </div>
                      <div className="np-neu-track">
                        <div
                          className="np-clay-fill"
                          style={{
                            width: `${b.pct}%`,
                            background: barGrads[idx % barGrads.length],
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Subject-wise Average */}
            <div className="np-glass-card p-5">
              <h3 className="text-sm font-bold text-[#102044]">Subject-wise Average %</h3>
              <p className="text-[11px] text-slate-500 mb-3">Ordered weakest to strongest</p>
              <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                {metrics.subjectSummaries.map((sub) => (
                  <button
                    key={sub.subject}
                    type="button"
                    onClick={() => {
                      setSelectedSubjectDrill(sub.subject);
                      setActiveSubTab('subjects');
                    }}
                    className="w-full text-left space-y-1 hover:bg-white/40 p-1.5 rounded-xl cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800 truncate">{sub.subject}</span>
                      <span className="font-mono font-bold text-[#102044]">
                        {sub.averagePct !== null ? `${sub.averagePct}%` : '—'}
                      </span>
                    </div>
                    <div className="np-neu-track">
                      <div
                        className="np-clay-fill"
                        style={{
                          width: `${Math.min(100, sub.averagePct || 0)}%`,
                          background:
                            (sub.averagePct ?? 0) < storedRules.averageMinPct
                              ? 'linear-gradient(90deg, #ffc9dc, #f43f5e)'
                              : (sub.averagePct ?? 0) < storedRules.goodMinPct
                              ? 'linear-gradient(90deg, #ffd9bd, #f59e0b)'
                              : 'linear-gradient(90deg, #b9f0d9, #10b981)',
                        }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Row 4: Mentor Performance + Needs Attention Quick List */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="np-glass-card p-5 overflow-hidden">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#102044]">Mentor-wise Exam Overview</h3>
                  <p className="text-[11px] text-slate-500">Average % &amp; students below {storedRules.averageMinPct}% threshold</p>
                </div>
              </div>
              <div className="np-table-solid overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-y border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Mentor</th>
                      <th className="py-2 px-3 text-center">Students</th>
                      <th className="py-2 px-3 text-center">Avg %</th>
                      <th className="py-2 px-3 text-center">&lt; Threshold</th>
                      <th className="py-2 px-3 text-center">At-Risk / AB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {metrics.mentorSummaries.map((m) => (
                      <tr key={m.mentorName} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-bold text-slate-900">{m.mentorName}</td>
                        <td className="py-2 px-3 text-center font-mono">{m.studentsCount}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-[#2463eb]">
                          {m.averagePct !== null ? `${m.averagePct}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-center font-mono text-amber-700 font-bold">
                          {m.belowThresholdCount}
                        </td>
                        <td className="py-2 px-3 text-center font-mono text-rose-700 font-bold">
                          {m.atRiskCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#102044]">Needs Attention Quick List</h3>
                  <p className="text-[11px] text-slate-500">Immediate At-Risk &amp; Absent priority students</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('calls')}
                  className="text-xs font-bold text-[#2463eb] hover:underline cursor-pointer"
                >
                  Open Call Queue →
                </button>
              </div>
              {metrics.needsAttentionPreview.length === 0 ? (
                <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center font-semibold">
                  All students in current scope are above risk thresholds.
                </div>
              ) : (
                <div className="space-y-2">
                  {metrics.needsAttentionPreview.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => setDetailGroup(g)}
                      className="w-full flex items-center justify-between p-2.5 rounded-xl border border-slate-200 hover:border-rose-300 hover:bg-rose-50/30 text-left cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#102044] truncate">
                          {g.student.user_name}{' '}
                          <span className="text-slate-400 font-mono font-normal">#{g.student.admission_no}</span>
                        </div>
                        <div className="text-[10px] text-rose-700 truncate mt-0.5">
                          {g.reasons.join(' · ')}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ml-2 ${CATEGORY_BADGE[g.category]}`}>
                        {g.percentage === null ? 'Absent' : `${g.percentage}%`}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: STUDENT RESULTS                                                */}
      {/* ===================================================================== */}
      {activeSubTab === 'students' && (
        <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Statuses</option>
                <option value="Pass">Pass Only</option>
                <option value="Fail">Fail Only</option>
                <option value="Absent">Absent Only</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as any)}
                className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Categories</option>
                <option value="Topper">Topper (&ge;{storedRules.topperMinPct}%)</option>
                <option value="Good">Good (&ge;{storedRules.goodMinPct}%)</option>
                <option value="Average">Average (&ge;{storedRules.averageMinPct}%)</option>
                <option value="At-Risk">At-Risk</option>
                <option value="Absent">Absent</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="PCT_DESC">Sort: Highest %</option>
                <option value="PCT_ASC">Sort: Lowest %</option>
                <option value="NAME_ASC">Sort: Name A–Z</option>
                <option value="RANK_ASC">Sort: Rank #1 First</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleDownloadSelectedPDF}
                className="np-clay-v px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                disabled={selectedGroupKeys.size === 0}
              >
                <FileText className="w-3.5 h-3.5 text-amber-200" />
                <span>Download Selected PDF ({selectedGroupKeys.size})</span>
              </button>

              <button
                type="button"
                onClick={() => exportExamStudentResults(filteredStudentGroups, 'xlsx')}
                className="np-clay px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => exportExamStudentResults(filteredStudentGroups, 'csv')}
                className="np-chip px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                <tr>
                  <th className="py-3 px-3 w-8">
                    <input
                      type="checkbox"
                      checked={
                        filteredStudentGroups.length > 0 &&
                        filteredStudentGroups.every((g) => selectedGroupKeys.has(g.key))
                      }
                      onChange={handleToggleSelectAllVisible}
                      aria-label="Select all visible student rows"
                    />
                  </th>
                  <th className="py-3 px-3">Student &amp; Adm #</th>
                  <th className="py-3 px-3">Batch / Course</th>
                  <th className="py-3 px-3">Mentor</th>
                  <th className="py-3 px-3">Exam</th>
                  <th className="py-3 px-3">Subject Marks</th>
                  <th className="py-3 px-3 text-center">Score</th>
                  <th className="py-3 px-3 text-center">%</th>
                  <th className="py-3 px-3 text-center">Change</th>
                  <th className="py-3 px-3 text-center">Trend</th>
                  <th className="py-3 px-3 text-center">Rank / %ile</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3 text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudentGroups.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="py-10 text-center text-slate-400">
                      No exam records matched current filters.
                    </td>
                  </tr>
                ) : (
                  filteredStudentGroups.map((g) => (
                    <tr
                      key={g.key}
                      className="hover:bg-blue-50/30 cursor-pointer transition-colors"
                      onClick={() => setDetailGroup(g)}
                    >
                      <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedGroupKeys.has(g.key)}
                          onChange={() => toggleSelectGroup(g.key)}
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#102044]">{g.student.user_name}</div>
                        <div className="text-[10px] font-mono text-slate-500">#{g.student.admission_no}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800">{g.student.batch_name}</div>
                        <div className="text-[10px] text-slate-500">{g.student.course_name || g.exam.course}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{g.mentorName}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800">{g.exam.name}</div>
                        <div className="text-[10px] text-slate-400">{g.exam.date}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1 max-w-[230px]">
                          {g.scores.map((sc) => (
                            <span
                              key={sc.id}
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700 border border-slate-200"
                            >
                              {sc.subject.slice(0, 4)}:{' '}
                              <strong>{sc.status === 'Present' ? sc.obtainedMarks : 'AB'}</strong>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {g.percentage === null ? 'AB' : `${g.obtainedMarks}/${g.maxMarks}`}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-extrabold text-[#102044]">
                        {g.percentage === null ? 'AB' : `${g.percentage}%`}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">
                        {g.deltaPts === null ? (
                          <span className="text-slate-400">—</span>
                        ) : g.deltaPts >= 0 ? (
                          <span className="text-emerald-600">▲ +{g.deltaPts}%</span>
                        ) : (
                          <span className="text-rose-600">▼ {g.deltaPts}%</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <MiniSparkline points={g.sparkline} />
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {g.rank ? (
                          <div>
                            <div className="font-bold text-[#102044]">#{g.rank}/{g.appearedInExam}</div>
                            <div className="text-[10px] text-slate-500">{g.percentile}%ile</div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${CATEGORY_BADGE[g.category]}`}>
                          {g.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={async () => {
                            await downloadExamStudentPDF(g, evaluated.byStudent.get(g.student.admission_no) || [g]);
                            showNotice('success', `Downloaded Parent PDF for ${g.student.user_name}.`);
                          }}
                          className="px-2 py-1 bg-slate-100 hover:bg-[#071b45] hover:text-white text-slate-700 rounded font-bold text-[10px] cursor-pointer transition-colors"
                        >
                          PDF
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
      {/* TAB 3: SUBJECTS & HEATMAP                                             */}
      {/* ===================================================================== */}
      {activeSubTab === 'subjects' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Subject-Wise Performance Summary</h3>
                <p className="text-[11px] text-slate-500">
                  Click any subject row to view student-by-student subject marks below
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportExamSubjectAnalysis(metrics.subjectSummaries, scopedGroups);
                  showNotice('success', 'Subject analysis exported to Excel.');
                }}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Subject Excel</span>
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3 text-center">Appeared</th>
                    <th className="py-2.5 px-3 text-center">Absent</th>
                    <th className="py-2.5 px-3 text-center">Average %</th>
                    <th className="py-2.5 px-3 text-center">Highest %</th>
                    <th className="py-2.5 px-3 text-center">Lowest %</th>
                    <th className="py-2.5 px-3 text-center">Pass %</th>
                    <th className="py-2.5 px-3 text-center">Needs Attention</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.subjectSummaries.map((sub) => (
                    <tr
                      key={sub.subject}
                      onClick={() =>
                        setSelectedSubjectDrill((prev) => (prev === sub.subject ? null : sub.subject))
                      }
                      className={`cursor-pointer hover:bg-blue-50/40 ${
                        selectedSubjectDrill === sub.subject ? 'bg-blue-50/70' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 font-bold text-[#102044]">{sub.subject}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{sub.appeared}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-500">{sub.absent}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-[#2463eb]">
                        {sub.averagePct !== null ? `${sub.averagePct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-emerald-700 font-bold">
                        {sub.highestPct !== null ? `${sub.highestPct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-rose-700 font-bold">
                        {sub.lowestPct !== null ? `${sub.lowestPct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">{sub.passPct}%</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-rose-700">
                        {sub.needsAttention}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedSubjectDrill && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-[#102044]">
                    Drill-down: {selectedSubjectDrill} Student Scores
                  </h4>
                  <button
                    type="button"
                    onClick={() => setSelectedSubjectDrill(null)}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto">
                  {scopedGroups
                    .map((g) => ({
                      g,
                      sc: g.scores.find((s) => s.subject === selectedSubjectDrill),
                    }))
                    .filter((item) => Boolean(item.sc))
                    .sort(
                      (a, b) =>
                        (a.sc!.obtainedMarks ?? -1) - (b.sc!.obtainedMarks ?? -1)
                    )
                    .map(({ g, sc }) => (
                      <button
                        key={g.key}
                        type="button"
                        onClick={() => setDetailGroup(g)}
                        className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center justify-between text-xs hover:border-blue-300 cursor-pointer"
                      >
                        <div className="text-left truncate">
                          <div className="font-bold text-[#102044] truncate">{g.student.user_name}</div>
                          <div className="text-[10px] text-slate-500">{g.student.batch_name}</div>
                        </div>
                        <span className="font-mono font-bold text-slate-900 ml-2 shrink-0">
                          {sc!.status === 'Present' ? `${sc!.obtainedMarks}/${sc!.maxMarks}` : 'AB'}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          {/* Subject Performance Heatmap */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Subject Performance Heatmap</h3>
                <p className="text-[11px] text-slate-500">
                  Colour-coded subject percentage matrix (Absent shown as neutral AB)
                </p>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-bold">
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">&ge;85%</span>
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">70–84%</span>
                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900">55–69%</span>
                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900">&lt;40%</span>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500">AB</span>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[480px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Student</th>
                    <th className="py-2.5 px-3">Batch</th>
                    {heatmapSubjects.map((sub) => (
                      <th key={sub} className="py-2.5 px-3 text-center">{sub}</th>
                    ))}
                    <th className="py-2.5 px-3 text-center">Overall %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudentGroups.map((g) => (
                    <tr
                      key={g.key}
                      onClick={() => setDetailGroup(g)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-2 px-3 font-bold text-[#102044] whitespace-nowrap">
                        {g.student.user_name}
                      </td>
                      <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{g.student.batch_name}</td>
                      {heatmapSubjects.map((sub) => {
                        const sc = g.scores.find((s) => s.subject === sub);
                        const pct =
                          sc && sc.status === 'Present' && sc.obtainedMarks !== null
                            ? round1((sc.obtainedMarks / Math.max(1, sc.maxMarks)) * 100)
                            : null;
                        return (
                          <td key={sub} className="py-1.5 px-2 text-center">
                            {sc ? (
                              <span
                                className={`inline-block min-w-[54px] px-2 py-1 rounded-md border font-mono text-[11px] ${getHeatmapCellStyle(pct)}`}
                              >
                                {pct === null ? 'AB' : `${pct}%`}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2 px-3 text-center font-mono font-extrabold text-[#102044]">
                        {g.percentage === null ? 'AB' : `${g.percentage}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: BATCH & MENTOR                                                 */}
      {/* ===================================================================== */}
      {activeSubTab === 'batches' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Batch-Wise Comparison</h3>
                <p className="text-[11px] text-slate-500">Click any batch row to inspect batch student results below</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportExamBatchMentorAnalysis(metrics.batchSummaries, metrics.mentorSummaries);
                  showNotice('success', 'Batch & Mentor analysis exported to Excel.');
                }}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Batch &amp; Mentor Excel</span>
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Batch</th>
                    <th className="py-2.5 px-3 text-center">Students</th>
                    <th className="py-2.5 px-3 text-center">Appeared</th>
                    <th className="py-2.5 px-3 text-center">Average %</th>
                    <th className="py-2.5 px-3 text-center">Pass %</th>
                    <th className="py-2.5 px-3">Batch Topper</th>
                    <th className="py-2.5 px-3 text-center">At-Risk</th>
                    <th className="py-2.5 px-3 text-center">Absent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.batchSummaries.map((b) => (
                    <tr
                      key={b.batchName}
                      onClick={() =>
                        setSelectedBatchDrill((prev) => (prev === b.batchName ? null : b.batchName))
                      }
                      className={`cursor-pointer hover:bg-blue-50/40 ${
                        selectedBatchDrill === b.batchName ? 'bg-blue-50/70' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 font-bold text-[#102044]">{b.batchName}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{b.studentsCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{b.appearedCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-[#2463eb]">
                        {b.averagePct !== null ? `${b.averagePct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-emerald-700">{b.passPct}%</td>
                      <td className="py-2.5 px-3 text-slate-700">
                        {b.topperName}{' '}
                        {b.topperPct !== null && (
                          <span className="font-mono font-bold text-emerald-700">({b.topperPct}%)</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-rose-700">{b.atRiskCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-500">{b.absentCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedBatchDrill && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-[#102044]">
                    Batch Student Drill-down: {selectedBatchDrill}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setSelectedBatchDrill(null)}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {scopedGroups
                    .filter((g) => g.student.batch_name === selectedBatchDrill)
                    .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1))
                    .map((g) => (
                      <button
                        key={g.key}
                        type="button"
                        onClick={() => setDetailGroup(g)}
                        className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center justify-between text-xs hover:border-blue-300 cursor-pointer"
                      >
                        <div className="text-left truncate">
                          <div className="font-bold text-[#102044] truncate">{g.student.user_name}</div>
                          <div className="text-[10px] text-slate-500">
                            #{g.student.admission_no} · {g.mentorName}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${CATEGORY_BADGE[g.category]}`}>
                          {g.percentage === null ? 'AB' : `${g.percentage}%`}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
            <h3 className="text-sm font-bold text-[#102044]">Mentor Academic Accountability</h3>
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Mentor</th>
                    <th className="py-2.5 px-3 text-center">Assigned Records</th>
                    <th className="py-2.5 px-3 text-center">Appeared</th>
                    <th className="py-2.5 px-3 text-center">Average %</th>
                    <th className="py-2.5 px-3 text-center">Below {storedRules.averageMinPct}%</th>
                    <th className="py-2.5 px-3 text-center">Need Call (At-Risk + AB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.mentorSummaries.map((m) => (
                    <tr key={m.mentorName} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-bold text-[#102044]">{m.mentorName}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{m.studentsCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{m.appearedCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-[#2463eb]">
                        {m.averagePct !== null ? `${m.averagePct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-amber-700 font-bold">{m.belowThresholdCount}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-rose-700 font-bold">{m.atRiskCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: INSIGHTS, REPORTS, RULES & BACKUP                              */}
      {/* ===================================================================== */}
      {activeSubTab === 'insights' && (
        <div className="space-y-5">
          {/* Exam-to-Exam Comparison */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Exam-to-Exam Comparison</h3>
                <p className="text-[11px] text-slate-500">Compare cohort average, pass rate, and student-level deltas</p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <select
                  value={compareExamA}
                  onChange={(e) => setCompareExamA(e.target.value)}
                  className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {distinctExamNames.map((e) => (
                    <option key={e.name} value={e.name}>{e.name}</option>
                  ))}
                </select>
                <span className="font-bold text-slate-400">vs</span>
                <select
                  value={compareExamB}
                  onChange={(e) => setCompareExamB(e.target.value)}
                  className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {distinctExamNames.map((e) => (
                    <option key={e.name} value={e.name}>{e.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {examComparisonData && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Appeared Change</div>
                    <div className="text-lg font-extrabold text-[#102044] mt-0.5 font-mono">
                      {examComparisonData.appearedA} → {examComparisonData.appearedB}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Average % Shift</div>
                    <div className="text-lg font-extrabold text-[#2463eb] mt-0.5 font-mono">
                      {examComparisonData.avgA ?? '—'}% → {examComparisonData.avgB ?? '—'}%
                      {examComparisonData.avgDelta !== null && (
                        <span className={`ml-2 text-xs ${examComparisonData.avgDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          ({examComparisonData.avgDelta >= 0 ? '+' : ''}{examComparisonData.avgDelta}%)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Pass % Shift</div>
                    <div className="text-lg font-extrabold text-emerald-700 mt-0.5 font-mono">
                      {examComparisonData.passA}% → {examComparisonData.passB}%
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Continuous 2-Decline</div>
                    <div className="text-lg font-extrabold text-rose-700 mt-0.5 font-mono">
                      {metrics.consecutiveDeclineGroups.length} students
                    </div>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Batch</th>
                        <th className="py-2 px-3 text-center">{compareExamA}</th>
                        <th className="py-2 px-3 text-center">{compareExamB}</th>
                        <th className="py-2 px-3 text-center">Growth Delta</th>
                        <th className="py-2 px-3 text-center">Rank / %ile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {examComparisonData.studentDiffs.map((row) => (
                        <tr
                          key={row.student.admission_no}
                          onClick={() => setDetailGroup(row.groupB)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2 px-3 font-bold text-[#102044]">{row.student.user_name}</td>
                          <td className="py-2 px-3 text-slate-600">{row.batch}</td>
                          <td className="py-2 px-3 text-center font-mono">
                            {row.pctA !== null ? `${row.pctA}%` : 'AB'}
                          </td>
                          <td className="py-2 px-3 text-center font-mono font-bold">
                            {row.pctB !== null ? `${row.pctB}%` : 'AB'}
                          </td>
                          <td className="py-2 px-3 text-center font-mono font-bold">
                            {row.delta === null ? (
                              '—'
                            ) : row.delta >= 0 ? (
                              <span className="text-emerald-600">▲ +{row.delta}%</span>
                            ) : (
                              <span className="text-rose-600">▼ {row.delta}%</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center font-mono">
                            {row.groupB.rank ? `#${row.groupB.rank} (${row.groupB.percentile}%ile)` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Continuous 2-Exam Decline + Attendance & Academic Risk Correlation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
              <h3 className="text-sm font-bold text-[#102044]">Continuous 2-Exam Decline Alert</h3>
              {metrics.consecutiveDeclineGroups.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">
                  No students have 2 consecutive exam declines in current scope.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3 text-center">Progression</th>
                        <th className="py-2 px-3 text-center">Latest</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {metrics.consecutiveDeclineGroups.map((g) => (
                        <tr key={g.key} onClick={() => setDetailGroup(g)} className="hover:bg-rose-50/40 cursor-pointer">
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#102044]">{g.student.user_name}</div>
                            <div className="text-[10px] text-slate-500">{g.student.batch_name}</div>
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-[11px] text-rose-700">
                            {g.prev2Percentage}% → {g.prevPercentage}% → {g.percentage}%
                          </td>
                          <td className="py-2 px-3 text-center">
                            <MiniSparkline points={g.sparkline} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
              <h3 className="text-sm font-bold text-[#102044]">Attendance &amp; Academic Risk Correlation</h3>
              <p className="text-[11px] text-slate-500">Live CRM attendance vs latest exam percentage</p>
              <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Student</th>
                      <th className="py-2 px-3 text-center">Attendance %</th>
                      <th className="py-2 px-3 text-center">Exam %</th>
                      <th className="py-2 px-3 text-center">Risk Tier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {attendanceCorrelationRows.slice(0, 30).map(({ group: g, att, pct, riskLevel }) => (
                      <tr key={g.key} onClick={() => setDetailGroup(g)} className="hover:bg-slate-50 cursor-pointer">
                        <td className="py-2 px-3 font-bold text-[#102044]">{g.student.user_name}</td>
                        <td className="py-2 px-3 text-center font-mono">
                          {att !== null ? `${att}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-center font-mono font-bold">
                          {pct !== null ? `${pct}%` : 'AB'}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              riskLevel === 'High Risk'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : riskLevel === 'Watch'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {riskLevel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Parent-Safe PDF Reports Hub */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Parent-Safe Academic Report Cards (PDF)</h3>
                <p className="text-[11px] text-slate-500">
                  Official Narayana Prodigy branded reports — strictly excludes internal mentor calling remarks &amp; notes.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Student</label>
                <select
                  value={pdfSelectedStudentAdm}
                  onChange={(e) => setPdfSelectedStudentAdm(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {uniqueScopedStudents.map((g) => (
                    <option key={g.student.admission_no} value={g.student.admission_no}>
                      {g.student.user_name} (#{g.student.admission_no})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Examination</label>
                <select
                  value={pdfSelectedExamId}
                  onChange={(e) => setPdfSelectedExamId(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {pdfStudentHistory.map((h) => (
                    <option key={h.exam.id} value={h.exam.id}>
                      {h.exam.name} ({h.exam.date}) — {h.percentage === null ? 'Absent' : `${h.percentage}%`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const target = pdfStudentHistory.find((h) => h.exam.id === pdfSelectedExamId);
                    if (!target) return;
                    await downloadExamStudentPDF(target, pdfStudentHistory);
                    showNotice('success', `Downloaded Parent PDF for ${target.student.user_name}.`);
                  }}
                  className="flex-1 py-2 px-3 bg-[#071b45] hover:bg-[#102b66] text-white font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#f5a400]" />
                  <span>Individual Parent PDF</span>
                </button>
              </div>
            </div>
          </div>

          {/* Admin Rules & Backup/Restore */}
          {isAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#102044] flex items-center gap-1.5">
                    <Settings2 className="w-4 h-4 text-[#2463eb]" />
                    <span>Categorization &amp; Risk Thresholds</span>
                  </h3>
                  <button
                    type="button"
                    onClick={handleSaveRules}
                    className="px-3 py-1.5 bg-[#2463eb] hover:bg-blue-700 text-white rounded-lg font-bold cursor-pointer"
                  >
                    Save Thresholds
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Topper &ge; %</label>
                    <input
                      type="number"
                      min={50}
                      max={100}
                      value={rulesDraft.topperMinPct}
                      onChange={(e) => setRulesDraft({ ...rulesDraft, topperMinPct: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Good &ge; %</label>
                    <input
                      type="number"
                      min={30}
                      max={99}
                      value={rulesDraft.goodMinPct}
                      onChange={(e) => setRulesDraft({ ...rulesDraft, goodMinPct: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Average &ge; %</label>
                    <input
                      type="number"
                      min={10}
                      max={90}
                      value={rulesDraft.averageMinPct}
                      onChange={(e) => setRulesDraft({ ...rulesDraft, averageMinPct: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Drop Alert (pts)</label>
                    <input
                      type="number"
                      min={5}
                      max={80}
                      value={rulesDraft.dropAlertPts}
                      onChange={(e) => setRulesDraft({ ...rulesDraft, dropAlertPts: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3 text-xs">
                <h3 className="text-sm font-bold text-[#102044]">Exam Module Backup &amp; Restore (JSON)</h3>
                <p className="text-[11px] text-slate-500">
                  Export or restore all exam definitions, subject scores, thresholds, and at-risk call follow-ups.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    className="px-3.5 py-2 bg-[#071b45] hover:bg-[#102b66] text-white font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#f5a400]" />
                    <span>Download Backup JSON</span>
                  </button>
                  <label className="px-3.5 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold rounded-lg flex items-center gap-1.5 cursor-pointer">
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restore JSON Backup</span>
                    <input
                      ref={restoreInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleRestoreBackupFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: AT-RISK CALL LIST                                              */}
      {/* ===================================================================== */}
      {activeSubTab === 'calls' && (
        <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#102044]">At-Risk &amp; Absent Student Calling Queue</h3>
              <p className="text-[11px] text-slate-500">
                Auto-generated from scores below {storedRules.averageMinPct}%, drops &ge; {storedRules.dropAlertPts} pts, 2 consecutive declines, or exam absence.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={callStatusFilter}
                onChange={(e) => setCallStatusFilter(e.target.value as any)}
                className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Call Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Called">Called</option>
                <option value="Not Picked">Not Picked</option>
                <option value="Callback">Callback</option>
                <option value="Parent Spoke">Parent Spoke</option>
              </select>

              <button
                type="button"
                onClick={() => exportAtRiskCallQueue(atRiskQueue, 'xlsx')}
                className="np-clay px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => exportAtRiskCallQueue(atRiskQueue, 'csv')}
                className="np-chip px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {/* Call Progress Bar (Neumorphic Track + Clay Fill) */}
          <div className="bg-slate-50/70 border border-slate-200/70 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-[#102044]">
              <span>Outreach Progress (Called / Parent Spoke)</span>
              <span className="font-mono">
                {callQueueProgress.completed} / {callQueueProgress.total} ({callQueueProgress.pct}%)
              </span>
            </div>
            <div className="np-neu-track">
              <div
                className="np-clay-fill"
                style={{
                  width: `${callQueueProgress.pct}%`,
                  background: 'linear-gradient(90deg, #b9f0d9, #0f9d78)',
                }}
              />
            </div>
          </div>

          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                <tr>
                  <th className="py-3 px-3">Student</th>
                  <th className="py-3 px-3">Exam &amp; Score</th>
                  <th className="py-3 px-3">Talking Points</th>
                  <th className="py-3 px-3">Assigned Mentor</th>
                  <th className="py-3 px-3">Call Status</th>
                  <th className="py-3 px-3">Follow-up Date</th>
                  <th className="py-3 px-3">Mentor Notes</th>
                  <th className="py-3 px-3 text-right">Parent Msg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {atRiskQueue.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      No students in At-Risk call queue for current filters.
                    </td>
                  </tr>
                ) : (
                  atRiskQueue.map(({ group: g, callRecord }) => {
                    const currentStatus: ExamCallStatus = callRecord?.callStatus || 'Pending';
                    const currentMentorId = callRecord?.assignedMentorId ?? g.mentorId ?? '';
                    const noteVal =
                      noteDrafts[g.key] !== undefined ? noteDrafts[g.key] : callRecord?.notes || '';
                    return (
                      <tr key={g.key} className="hover:bg-slate-50 align-top">
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => setDetailGroup(g)}
                            className="font-bold text-[#102044] hover:text-blue-600 text-left cursor-pointer"
                          >
                            {g.student.user_name}
                          </button>
                          <div className="text-[10px] font-mono text-slate-500">
                            #{g.student.admission_no} · {g.student.batch_name}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">{g.exam.name}</div>
                          <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${CATEGORY_BADGE[g.category]}`}>
                            {g.percentage === null ? 'Absent' : `${g.percentage}%`} · {g.category}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 max-w-[260px]">
                          <div className="text-[11px] text-slate-700 leading-relaxed">
                            {g.talkingPoints}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <select
                            disabled={!isAdmin}
                            value={currentMentorId}
                            onChange={(e) => {
                              const mId = e.target.value;
                              const mObj = mentorsList.find((m) => m.id === mId);
                              handleCallRecordChange(g, {
                                assignedMentorId: mId,
                                assignedMentorName: mObj?.name || '',
                              });
                            }}
                            className="p-1.5 border border-slate-300 rounded-lg bg-white font-semibold text-xs disabled:bg-slate-100"
                          >
                            <option value="">Unassigned</option>
                            {mentorsList.map((m) => (
                              <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                          </select>
                        </td>

                        <td className="py-2.5 px-3">
                          <select
                            value={currentStatus}
                            onChange={(e) =>
                              handleCallRecordChange(g, {
                                callStatus: e.target.value as ExamCallStatus,
                              })
                            }
                            className={`p-1.5 border rounded-lg font-bold text-xs ${CALL_STATUS_BADGE[currentStatus]}`}
                          >
                            <option value="Pending">Pending</option>
                            <option value="Called">Called</option>
                            <option value="Not Picked">Not Picked</option>
                            <option value="Callback">Callback</option>
                            <option value="Parent Spoke">Parent Spoke</option>
                          </select>
                        </td>

                        <td className="py-2.5 px-3">
                          <input
                            type="date"
                            value={callRecord?.followUpDate || ''}
                            onChange={(e) =>
                              handleCallRecordChange(g, { followUpDate: e.target.value })
                            }
                            className="p-1.5 border border-slate-300 rounded-lg bg-white text-xs font-mono"
                          />
                        </td>

                        <td className="py-2.5 px-3 min-w-[200px]">
                          <div className="flex gap-1">
                            <input
                              type="text"
                              value={noteVal}
                              onChange={(e) =>
                                setNoteDrafts((prev) => ({ ...prev, [g.key]: e.target.value }))
                              }
                              onBlur={() => {
                                if (noteDrafts[g.key] !== undefined && noteDrafts[g.key] !== (callRecord?.notes || '')) {
                                  handleCallRecordChange(g, { notes: noteDrafts[g.key] });
                                }
                              }}
                              placeholder="Internal call remark..."
                              className="w-full p-1.5 border border-slate-300 rounded-lg text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                handleCallRecordChange(g, { notes: noteVal });
                                showNotice('success', `Saved call note for ${g.student.user_name}.`);
                              }}
                              className="px-2 py-1 bg-slate-100 hover:bg-[#071b45] hover:text-white rounded font-bold text-[10px] cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenWhatsAppModal(g)}
                            className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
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
      {/* TAB 7: EXAM SETUP & EXCEL/CSV IMPORT (Admin Only)                     */}
      {/* ===================================================================== */}
      {activeSubTab === 'management' && isAdmin && (
        <div className="space-y-5">
          {/* Upload Exam Marks */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#102044]">Upload Exam Marks (Excel / CSV)</h3>
                <p className="text-[11px] text-slate-500">
                  Supports both Long format (Admission No, Subject, Maximum Marks, Obtained Marks, Status) and Wide subject columns. Validates before import.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const ex = sessionExamDefs.find((e) => e.id === uploadExamId);
                  downloadExamUploadTemplate(ex);
                  showNotice('success', 'Sample Exam Marks Excel template downloaded.');
                }}
                className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .xlsx Template</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Target Examination
                </label>
                <select
                  value={uploadExamId}
                  onChange={(e) => {
                    setUploadExamId(e.target.value);
                    setUploadPreview(null);
                  }}
                  className="w-full p-2.5 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {sessionExamDefs.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name} · {ex.course} · {ex.date} (Subjects: {ex.subjects.join(', ')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="w-full py-2.5 px-4 bg-[#2463eb] hover:bg-blue-700 text-white rounded-lg font-bold flex items-center justify-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>Select .xlsx / .csv File</span>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileUploadSelect}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {uploadPreview && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-[#102044]">{uploadPreview.fileName}</span>
                    <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">
                      Format: {uploadPreview.formatDetected}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                      Valid: {uploadPreview.validCount}
                    </span>
                    {uploadPreview.errorCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">
                        Errors (Skipped): {uploadPreview.errorCount}
                      </span>
                    )}
                    {uploadPreview.conflictCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                        Overwrites: {uploadPreview.conflictCount}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setUploadPreview(null)}
                      className="px-3 py-1.5 border border-slate-300 bg-white rounded-lg font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={uploadPreview.validCount === 0}
                      onClick={handleConfirmUploadImport}
                      className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold cursor-pointer disabled:opacity-50"
                    >
                      Confirm Import Valid Rows ({uploadPreview.validCount})
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 bg-white rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 text-[10px] font-bold uppercase text-slate-600">
                      <tr>
                        <th className="py-2 px-2.5">Row</th>
                        <th className="py-2 px-2.5">Adm No</th>
                        <th className="py-2 px-2.5">Student</th>
                        <th className="py-2 px-2.5">Subject</th>
                        <th className="py-2 px-2.5 text-center">Marks</th>
                        <th className="py-2 px-2.5 text-center">Status</th>
                        <th className="py-2 px-2.5">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {uploadPreview.rows.map((r, i) => (
                        <tr key={i} className={r.isValid ? '' : 'bg-rose-50/70'}>
                          <td className="py-1.5 px-2.5 font-mono">{r.rowIndex}</td>
                          <td className="py-1.5 px-2.5 font-mono font-bold">{r.admissionNo}</td>
                          <td className="py-1.5 px-2.5">{r.studentName}</td>
                          <td className="py-1.5 px-2.5">{r.subject}</td>
                          <td className="py-1.5 px-2.5 text-center font-mono">
                            {r.status === 'Absent' ? 'AB' : `${r.obtainedMarks}/${r.maxMarks}`}
                          </td>
                          <td className="py-1.5 px-2.5 text-center">{r.status}</td>
                          <td className="py-1.5 px-2.5">
                            {r.isValid ? (
                              <span className="text-emerald-700 font-semibold">
                                Valid {r.warningMessage ? `(${r.warningMessage})` : ''}
                              </span>
                            ) : (
                              <span className="text-rose-700 font-bold">{r.errorMessage}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Create / Edit Exam Definition */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-[#102044]">
              {editingExamId ? 'Edit Examination Definition' : 'Create / Setup New Examination'}
            </h3>

            <form onSubmit={handleSaveExamDefinition} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs items-end">
              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Exam Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Unit Test 3 / Grand Mock"
                  value={formExamName}
                  onChange={(e) => setFormExamName(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Exam Date *</label>
                <input
                  type="date"
                  required
                  value={formExamDate}
                  onChange={(e) => setFormExamDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Course *</label>
                <input
                  type="text"
                  list="exam-course-options"
                  required
                  value={formExamCourse}
                  onChange={(e) => {
                    setFormExamCourse(e.target.value);
                    if (!editingExamId) {
                      setFormExamSubjects(inferSubjectsForCourse(e.target.value).join(', '));
                    }
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
                <datalist id="exam-course-options">
                  {availableCourses.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Max Marks</label>
                <input
                  type="number"
                  min={1}
                  value={formExamMaxMarks}
                  onChange={(e) => setFormExamMaxMarks(Number(e.target.value))}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Pass %</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={formExamPassPct}
                  onChange={(e) => setFormExamPassPct(Number(e.target.value))}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Subjects (comma-separated)
                </label>
                <input
                  type="text"
                  value={formExamSubjects}
                  onChange={(e) => setFormExamSubjects(e.target.value)}
                  placeholder="Physics, Chemistry, Mathematics"
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="lg:col-span-2 flex gap-2">
                {editingExamId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExamId(null);
                      setFormExamName('');
                    }}
                    className="px-3 py-2 border border-slate-300 rounded-lg font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  className="flex-1 py-2 px-4 bg-[#071b45] hover:bg-[#102b66] text-white font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4 text-[#f5a400]" />
                  <span>{editingExamId ? 'Update Exam' : 'Save Exam'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Examination Register */}
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-3">
            <h3 className="text-sm font-bold text-[#102044]">Examination Register ({sessionExamDefs.length})</h3>
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Exam Name</th>
                    <th className="py-2.5 px-3">Course</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Subjects</th>
                    <th className="py-2.5 px-3 text-center">Max / Pass %</th>
                    <th className="py-2.5 px-3 text-center">Score Rows</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessionExamDefs.map((ex) => {
                    const scoreCount = examScores.filter((sc) => sc.examId === ex.id).length;
                    return (
                      <tr key={ex.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-bold text-[#102044]">
                          {ex.name}
                          {ex.isDemo && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                              SEED
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{ex.course}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{ex.date}</td>
                        <td className="py-2.5 px-3 text-slate-600">{ex.subjects.join(', ')}</td>
                        <td className="py-2.5 px-3 text-center font-mono">
                          {ex.maxMarks} / {ex.passPct}%
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-[#2463eb]">
                          {scoreCount}
                        </td>
                        <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleStartEditExam(ex)}
                            className="text-blue-600 hover:underline font-bold cursor-pointer"
                          >
                            Edit
                          </button>
                          {confirmDeleteExamId === ex.id ? (
                            <span className="inline-flex items-center gap-1 ml-1">
                              <button
                                type="button"
                                onClick={() => {
                                  crmDb.deleteExamDefinition(ex.id, currentUser);
                                  setConfirmDeleteExamId(null);
                                  if (examFilter === ex.id) setExamFilter('LATEST');
                                  onDataMutated?.();
                                  showNotice('success', `Deleted exam "${ex.name}" and its scores.`);
                                }}
                                className="px-2 py-0.5 bg-rose-600 text-white rounded font-bold text-[10px] cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteExamId(null)}
                                className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded font-bold text-[10px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteExamId(ex.id)}
                              className="text-rose-600 hover:underline font-bold cursor-pointer"
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 8: GUIDE                                                          */}
      {/* ===================================================================== */}
      {activeSubTab === 'guide' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-[#102044]">5-Step Exam Analysis Operational Workflow</h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
              {[
                ['1. Setup Exam', 'Configure exam name, date, course, subjects, max marks, and pass %.'],
                ['2. Upload Marks', 'Download .xlsx template, upload Long or Wide sheet, inspect validation preview, and import valid rows.'],
                ['3. Review Analytics', 'Analyze KPI strip, category donut, top 3 podium, subject averages, and colour heatmap.'],
                ['4. Call At-Risk', 'Use auto talking points in At-Risk Call List, update status/notes, and copy parent WhatsApp update.'],
                ['5. Share PDFs', 'Download parent-safe Individual, Multi-Select, or Batch Summary PDFs without internal notes.'],
              ].map(([title, desc]) => (
                <div key={title} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="font-extrabold text-[#102044]">{title}</div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#e2e9f4] rounded-2xl p-5 shadow-2xs space-y-2 text-xs">
            <h3 className="text-sm font-bold text-[#102044]">Active Categorization &amp; Early-Warning Rules</h3>
            <ul className="list-disc pl-5 space-y-1 text-slate-700">
              <li><strong>Topper</strong>: Overall percentage &ge; {storedRules.topperMinPct}% (with no At-Risk triggers).</li>
              <li><strong>Good</strong>: {storedRules.goodMinPct}% to {(storedRules.topperMinPct - 0.1).toFixed(1)}%.</li>
              <li><strong>Average</strong>: {storedRules.averageMinPct}% to {(storedRules.goodMinPct - 0.1).toFixed(1)}%.</li>
              <li>
                <strong>At-Risk</strong>: Triggered if score &lt; {storedRules.averageMinPct}%, OR score dropped by &ge; {storedRules.dropAlertPts} percentage points vs previous exam, OR student declined across 2 consecutive exams.
              </li>
              <li><strong>Absent Integrity</strong>: Absent students/subjects are excluded from mean averages and never counted as 0.</li>
            </ul>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STUDENT EXAM DETAIL MODAL (Spatial UI 3D Glass Popup)                 */}
      {/* ===================================================================== */}
      {detailGroup && (
        <SpatialModal onClose={() => setDetailGroup(null)} maxWidthClass="max-w-3xl">
          <div className="overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">
                  Student Exam Detail · Adm #{detailGroup.student.admission_no}
                </span>
                <h3 className="text-base font-extrabold text-white mt-0.5">
                  {detailGroup.student.user_name} — {detailGroup.exam.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailGroup(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-white">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 np-spatial-inner-card p-3.5">
                <div>
                  <span className="text-[10px] text-[#cdd7ff] block font-bold uppercase">Score</span>
                  <span className="font-mono font-extrabold text-sm text-white">
                    {detailGroup.percentage === null ? 'Absent' : `${detailGroup.obtainedMarks}/${detailGroup.maxMarks} (${detailGroup.percentage}%)`}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[#cdd7ff] block font-bold uppercase">Rank / Percentile</span>
                  <span className="font-mono font-extrabold text-sm text-sky-300">
                    {detailGroup.rank ? `#${detailGroup.rank}/${detailGroup.appearedInExam} (${detailGroup.percentile}%ile)` : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[#cdd7ff] block font-bold uppercase">CRM Attendance</span>
                  <span className="font-mono font-extrabold text-sm text-white">
                    {detailGroup.attendancePct !== null ? `${detailGroup.attendancePct}%` : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[#cdd7ff] block font-bold uppercase">Category</span>
                  <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${CATEGORY_BADGE[detailGroup.category]}`}>
                    {detailGroup.category}
                  </span>
                </div>
              </div>

              {/* Subject Breakdown Bars */}
              <div className="space-y-2 np-spatial-inner-card p-4">
                <h4 className="font-bold text-white">Subject Breakdown</h4>
                {detailGroup.scores.map((sc) => {
                  const pct =
                    sc.status === 'Present' && sc.obtainedMarks !== null
                      ? round1((sc.obtainedMarks / Math.max(1, sc.maxMarks)) * 100)
                      : null;
                  return (
                    <div key={sc.id} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#eef2ff]">{sc.subject}</span>
                        <span className="font-mono font-bold text-white">
                          {pct === null ? 'Absent' : `${sc.obtainedMarks}/${sc.maxMarks} (${pct}%)`}
                        </span>
                      </div>
                      <div className="w-full h-3 bg-white/15 rounded-full overflow-hidden">
                        <div
                          className="np-clay-fill"
                          style={{
                            width: `${pct ?? 0}%`,
                            background:
                              pct === null
                                ? 'rgba(255,255,255,0.25)'
                                : pct >= 75
                                ? 'linear-gradient(90deg, #b9f0d9, #10b981)'
                                : pct >= 40
                                ? 'linear-gradient(90deg, #d4c8ff, #7c5cff)'
                                : 'linear-gradient(90deg, #ffc9dc, #f43f5e)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Historical Exam Progression (Solid Table) */}
              <div className="space-y-2">
                <h4 className="font-bold text-[#cdd7ff]">Historical Exam Progression</h4>
                <div className="np-table-solid overflow-x-auto">
                  <table className="w-full text-left text-xs text-[#14213d]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Exam</th>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3 text-center">Marks</th>
                        <th className="py-2 px-3 text-center">%</th>
                        <th className="py-2 px-3 text-center">Rank</th>
                        <th className="py-2 px-3">Category</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(evaluated.byStudent.get(detailGroup.student.admission_no) || [detailGroup]).map((h) => (
                        <tr key={h.key} className={h.exam.id === detailGroup.exam.id ? 'bg-violet-50 font-semibold' : ''}>
                          <td className="py-2 px-3">{h.exam.name}</td>
                          <td className="py-2 px-3 font-mono">{h.exam.date}</td>
                          <td className="py-2 px-3 text-center font-mono">
                            {h.percentage === null ? 'Absent' : `${h.obtainedMarks}/${h.maxMarks}`}
                          </td>
                          <td className="py-2 px-3 text-center font-mono font-bold">
                            {h.percentage === null ? 'AB' : `${h.percentage}%`}
                          </td>
                          <td className="py-2 px-3 text-center font-mono">{h.rank ? `#${h.rank}` : '—'}</td>
                          <td className="py-2 px-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${CATEGORY_BADGE[h.category]}`}>
                              {h.category}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {detailGroup.talkingPoints && (
                <div className="p-3 bg-amber-400/20 border border-amber-300/40 rounded-2xl text-amber-100">
                  <div className="font-bold text-[11px] uppercase mb-0.5">Internal Mentor Talking Points</div>
                  <div>{detailGroup.talkingPoints}</div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-white/15">
                <button
                  type="button"
                  onClick={() => handleOpenWhatsAppModal(detailGroup)}
                  className="np-clay px-4 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Parent WhatsApp Preview</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await downloadExamStudentPDF(
                      detailGroup,
                      evaluated.byStudent.get(detailGroup.student.admission_no) || [detailGroup]
                    );
                    showNotice('success', `Downloaded Parent-Safe PDF for ${detailGroup.student.user_name}.`);
                  }}
                  className="np-clay-v px-5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-amber-200" />
                  <span>Download Parent PDF</span>
                </button>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}

      {/* ===================================================================== */}
      {/* PARENT WHATSAPP PREVIEW & COPY MODAL (Spatial UI 3D Glass Popup)      */}
      {/* ===================================================================== */}
      {whatsappModalGroup && (
        <SpatialModal onClose={() => setWhatsappModalGroup(null)} maxWidthClass="max-w-lg">
          <div className="overflow-hidden">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">Parent Communication Draft</span>
                <h3 className="text-sm font-extrabold text-white mt-0.5">
                  WhatsApp Message Preview — {whatsappModalGroup.student.user_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWhatsappModalGroup(null)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-white">
              <p className="text-[#cdd7ff] text-[11px]">
                Review or customize the parent-safe academic update below, then click Copy Message to send via your WhatsApp app.
              </p>
              <textarea
                rows={11}
                value={whatsappDraftText}
                onChange={(e) => setWhatsappDraftText(e.target.value)}
                className="w-full p-3 font-sans text-xs"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWhatsappModalGroup(null)}
                  className="px-4 py-2 rounded-full border border-white/25 bg-white/10 text-white font-bold hover:bg-white/20 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleCopyWhatsApp}
                  className="np-clay px-5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Message</span>
                </button>
              </div>
            </div>
          </div>
        </SpatialModal>
      )}
    </div>
  );
};
