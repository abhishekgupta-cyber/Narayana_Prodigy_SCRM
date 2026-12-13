import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  BarChart3,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AutoRecoveryReport,
  CallHistoryEventRow,
  ConsolidatedStudentProfile,
  FacultyNote,
  StudentChangeHistoryEntry,
  StudentParentReportData,
  StudentStatus,
  UncertainRecoveryCandidate,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import { formatISTDateTime, getTodayCalendarDate } from '../../services/antiCheat';
import { exportConsolidatedDirectoryXLSX } from '../../services/excelIngestion';
import { downloadBulkStudentsPDF, downloadSingleStudentPDF } from '../../services/pdfReport';
import { StudentAcademicReportModal } from './StudentAcademicReportModal';
import { SpatialModal, useSpatialTilt } from '../common/SpatialModal';

interface StudentDirectoryViewProps {
  currentUser?: User;
  activeSessionId?: string;
  onDataMutated?: () => void;
}

type DrawerTab =
  | 'overview'
  | 'admission'
  | 'mentor'
  | 'calling'
  | 'attendance'
  | 'marks'
  | 'activity'
  | 'faculty-notes'
  | 'history';

export const StudentDirectoryView: React.FC<StudentDirectoryViewProps> = ({
  currentUser,
  activeSessionId,
  onDataMutated,
}) => {
  const isAdmin = !currentUser || currentUser.role === 'SUPER_ADMIN';
  // Filters (No Sort Filter per requirement)
  const [search, setSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [studentTypeFilter, setStudentTypeFilter] = useState<'ALL' | 'SINGLE' | 'MULTI'>('ALL');
  const [multiBatchTier, setMultiBatchTier] = useState<'ALL' | 'EXACT_2' | 'THREE_PLUS'>('ALL');
  const [mentorFilter, setMentorFilter] = useState('ALL');
  const [callingStatusFilter, setCallingStatusFilter] = useState<'ALL' | 'CONNECTED' | 'NEVER'>('ALL');

  // Pagination
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  // Selection across ALL pages of current scope (deduplicated array preserving selection order)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  // Notice & loading feedback (inline, never window.alert)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Collapsible panels
  const [showDuplicatesPanel, setShowDuplicatesPanel] = useState(false);
  const [showCourseAnalysis, setShowCourseAnalysis] = useState(false);

  // Change Student Batch modal (in-place transfer preserving admission_no & all linked history)
  const [changeBatchTarget, setChangeBatchTarget] = useState<{
    admissionNo: string;
    studentName: string;
    currentBatch: string;
    currentCourse: string;
  } | null>(null);
  const [newBatchName, setNewBatchName] = useState('');
  const [customNewBatchName, setCustomNewBatchName] = useState('');
  const [newCourseName, setNewCourseName] = useState('');
  const [changeBatchReason, setChangeBatchReason] = useState('');
  const [savingBatchChange, setSavingBatchChange] = useState(false);

  // Add Student inline modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [savingAddStudent, setSavingAddStudent] = useState(false);
  const [addForm, setAddForm] = useState({
    admission_no: '',
    student_id: '',
    student_name: '',
    father_name: '',
    mother_name: '',
    student_mobile: '',
    whatsapp_number: '',
    batch_name: '',
    course_name: '',
    mentor_id: '',
    admission_date: getTodayCalendarDate(),
  });

  // Auto-recovery uncertain match modal
  const [uncertainCandidates, setUncertainCandidates] = useState<UncertainRecoveryCandidate[]>([]);
  const [recoveringCandidateAdm, setRecoveringCandidateAdm] = useState<string | null>(null);

  // 360° Profile Drawer & inline profile actions
  const [drawerProfileKey, setDrawerProfileKey] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [inlineAdmNo, setInlineAdmNo] = useState<string>('');
  const [inlineTargetBatch, setInlineTargetBatch] = useState<string>('');
  const [savingInlineAction, setSavingInlineAction] = useState(false);
  const [adminNoteText, setAdminNoteText] = useState<string>('');
  const [savingAdminNote, setSavingAdminNote] = useState(false);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<string | null>(null);

  // Official v2 Academic Report Preview Modal
  const [previewReports, setPreviewReports] = useState<StudentParentReportData[] | null>(null);

  // Reactivity ticker when crmDb updates
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setRefreshTick((t) => t + 1));
    return unsub;
  }, []);

  const showToast = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  // Fetch filtered consolidated profiles + KPI summary + filter options
  const directoryData = useMemo(() => {
    return crmDb.getConsolidatedDirectoryProfiles({
      search,
      batch: batchFilter,
      studentType: studentTypeFilter,
      multiBatchTier,
      mentorFilter,
      callingStatus: callingStatusFilter,
      sessionId: activeSessionId,
    });
  }, [
    search,
    batchFilter,
    studentTypeFilter,
    multiBatchTier,
    mentorFilter,
    callingStatusFilter,
    activeSessionId,
    refreshTick,
  ]);

  const activeBatchesList = useMemo(
    () => crmDb.getActiveBatches(activeSessionId),
    [activeSessionId, refreshTick]
  );

  // Also fetch unfiltered session profiles map so selected items resolve cleanly even if filters change
  const allSessionProfiles = useMemo(() => {
    return crmDb.getConsolidatedDirectoryProfiles({
      sessionId: activeSessionId,
    }).profiles;
  }, [activeSessionId, refreshTick]);

  const profileByKey = useMemo(() => {
    const map = new Map<string, ConsolidatedStudentProfile>();
    allSessionProfiles.forEach((p) => map.set(p.profileKey, p));
    return map;
  }, [allSessionProfiles]);

  // Keep selected keys scoped cleanly to valid session profiles
  useEffect(() => {
    setSelectedKeys((prev) => prev.filter((k) => profileByKey.has(k)));
  }, [profileByKey]);

  const filteredProfiles = directoryData.profiles;
  const totalFiltered = filteredProfiles.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pagedProfiles = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredProfiles.slice(start, start + pageSize);
  }, [filteredProfiles, safePage, pageSize]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const allFilteredSelected =
    filteredProfiles.length > 0 && filteredProfiles.every((p) => selectedSet.has(p.profileKey));
  const someFilteredSelected =
    filteredProfiles.some((p) => selectedSet.has(p.profileKey)) && !allFilteredSelected;

  const toggleStudentSelection = (profileKey: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(profileKey)) {
        return prev.filter((k) => k !== profileKey);
      }
      return [...prev, profileKey];
    });
  };

  // Select All Students across ALL filtered pages (no Select Visible!)
  const handleToggleSelectAllStudents = () => {
    if (filteredProfiles.length === 0) return;
    if (allFilteredSelected) {
      const filteredKeys = new Set(filteredProfiles.map((p) => p.profileKey));
      setSelectedKeys((prev) => prev.filter((k) => !filteredKeys.has(k)));
    } else {
      setSelectedKeys((prev) => {
        const next = [...prev];
        const existing = new Set(next);
        filteredProfiles.forEach((p) => {
          if (!existing.has(p.profileKey)) {
            existing.add(p.profileKey);
            next.push(p.profileKey);
          }
        });
        return next;
      });
    }
  };

  const resetFilters = () => {
    setSearch('');
    setBatchFilter('ALL');
    setStudentTypeFilter('ALL');
    setMultiBatchTier('ALL');
    setMentorFilter('ALL');
    setCallingStatusFilter('ALL');
    setPage(1);
  };

  const activeSessionName = crmDb.getActiveSession().name;

  // Bulk PDF Download — ONE combined PDF only, strictly parent-safe
  const handleDownloadSelectedPDF = async () => {
    if (selectedKeys.length === 0) {
      showToast(
        'error',
        'Please select at least one student using checkboxes or Select All Students before downloading PDF.'
      );
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const uniqueSelectedKeys = Array.from(new Set(selectedKeys));
      const reports: StudentParentReportData[] = uniqueSelectedKeys
        .map((k) => crmDb.getStudentParentReportData(k, activeSessionId))
        .filter((r): r is StudentParentReportData => Boolean(r));

      if (reports.length === 0) {
        showToast('error', 'No valid student records found for the current selection.');
        return;
      }

      await downloadBulkStudentsPDF(reports);
      showToast(
        'success',
        `Downloaded 1 combined A4 PDF containing ${reports.length} consolidated student report(s).`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to generate consolidated PDF report.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handlePreviewSelectedReport = () => {
    if (selectedKeys.length === 0) {
      showToast(
        'error',
        'Please select at least one student using checkboxes or Select All Students to preview academic report.'
      );
      return;
    }
    const uniqueSelectedKeys = Array.from(new Set(selectedKeys));
    const reports: StudentParentReportData[] = uniqueSelectedKeys
      .map((k) => crmDb.getStudentParentReportData(k, activeSessionId))
      .filter((r): r is StudentParentReportData => Boolean(r));

    if (reports.length === 0) {
      showToast('error', 'No valid student records found for the current selection.');
      return;
    }
    setPreviewReports(reports);
  };

  const buildDirectoryExportOptions = (profilesToExport: ConsolidatedStudentProfile[]) => {
    const callEvents = profilesToExport.flatMap((p) =>
      crmDb.getConsolidatedProfileCallingEvents(p.profileKey)
    );
    const facultyNotes = isAdmin ? crmDb.getFacultyNotes() : undefined;
    return { callEvents, facultyNotes };
  };

  const handleExportFilteredExcel = () => {
    if (filteredProfiles.length === 0) {
      showToast('error', 'No matching students to export.');
      return;
    }
    exportConsolidatedDirectoryXLSX(
      filteredProfiles,
      batchFilter !== 'ALL' ? batchFilter : 'Filtered',
      activeSessionName,
      buildDirectoryExportOptions(filteredProfiles)
    );
    showToast('success', `Exported ${filteredProfiles.length} consolidated profile(s) with date-wise remarks & notes to Excel.`);
  };

  const handleExportSelectedExcel = () => {
    if (selectedKeys.length === 0) {
      showToast('error', 'Select at least one student before exporting selected Excel.');
      return;
    }
    const chosen = selectedKeys
      .map((k) => profileByKey.get(k))
      .filter((p): p is ConsolidatedStudentProfile => Boolean(p));
    exportConsolidatedDirectoryXLSX(
      chosen,
      `Selected_${chosen.length}`,
      activeSessionName,
      buildDirectoryExportOptions(chosen)
    );
    showToast('success', `Exported ${chosen.length} selected profile(s) with date-wise remarks & notes to Excel.`);
  };

  const formatRecoverySummary = (recovery?: AutoRecoveryReport): string => {
    if (!recovery || recovery.autoRecoveredCount <= 0) return '';
    const parts: string[] = [];
    if (recovery.restoredEntities.callLogs > 0) parts.push(`${recovery.restoredEntities.callLogs} call logs`);
    if (recovery.restoredEntities.campaignAssignments > 0) parts.push(`${recovery.restoredEntities.campaignAssignments} calling assignments`);
    if (recovery.restoredEntities.attendance + recovery.restoredEntities.attendanceLogs > 0) {
      parts.push(`${recovery.restoredEntities.attendance + recovery.restoredEntities.attendanceLogs} attendance records`);
    }
    if (recovery.restoredEntities.exams + recovery.restoredEntities.examScores > 0) {
      parts.push(`${recovery.restoredEntities.exams + recovery.restoredEntities.examScores} exam records`);
    }
    return ` Auto-recovered prior history (${parts.join(', ') || 'linked metadata'}).`;
  };

  const handleAddStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.admission_no.trim() || !addForm.student_name.trim()) {
      showToast('error', 'Admission No. and Student Name are required.');
      return;
    }
    const targetBatch = addForm.batch_name.trim() || 'General';
    if (!crmDb.isBatchActive(targetBatch)) {
      showToast('error', `Batch "${targetBatch}" is INACTIVE and cannot accept new admissions.`);
      return;
    }

    setSavingAddStudent(true);
    try {
      const mentorObj = directoryData.availableMentors.find((m) => m.id === addForm.mentor_id);
      const res = await crmDb.registerAdmissionRecordAsync({
        admission_no: addForm.admission_no.trim(),
        student_id: addForm.student_id.trim() || undefined,
        student_name: addForm.student_name.trim(),
        father_name: addForm.father_name.trim() || undefined,
        mother_name: addForm.mother_name.trim() || undefined,
        student_mobile: addForm.student_mobile.trim() || undefined,
        whatsapp_number: addForm.whatsapp_number.trim() || undefined,
        batch_name: targetBatch,
        course_name: addForm.course_name.trim() || targetBatch,
        mentor_id: mentorObj?.id,
        mentor_name: mentorObj?.name,
        admission_date: addForm.admission_date || getTodayCalendarDate(),
        academic_session_id: activeSessionId && activeSessionId !== 'ALL' ? activeSessionId : undefined,
      });

      setShowAddModal(false);
      setAddForm({
        admission_no: '',
        student_id: '',
        student_name: '',
        father_name: '',
        mother_name: '',
        student_mobile: '',
        whatsapp_number: '',
        batch_name: '',
        course_name: '',
        mentor_id: '',
        admission_date: getTodayCalendarDate(),
      });
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showToast(
        'success',
        `Student admission record saved and consolidated into directory.${formatRecoverySummary(res.recovery)}`
      );
      if (res.recovery?.uncertainMatches && res.recovery.uncertainMatches.length > 0) {
        setUncertainCandidates(res.recovery.uncertainMatches);
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to register student admission.');
    } finally {
      setSavingAddStudent(false);
    }
  };

  const openChangeBatchModal = (adm: {
    admissionNo: string;
    studentName: string;
    batchName: string;
    courseName: string;
  }) => {
    const firstAlternateActive =
      activeBatchesList.find((b) => b !== adm.batchName) || '';
    setChangeBatchTarget({
      admissionNo: adm.admissionNo,
      studentName: adm.studentName,
      currentBatch: adm.batchName,
      currentCourse: adm.courseName,
    });
    setNewBatchName(firstAlternateActive || '__CUSTOM__');
    setCustomNewBatchName('');
    setNewCourseName(adm.courseName);
    setChangeBatchReason('');
  };

  const handleSaveBatchChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changeBatchTarget) return;
    const chosenBatch =
      newBatchName === '__CUSTOM__' ? customNewBatchName.trim() : newBatchName.trim();
    if (!chosenBatch) {
      showToast('error', 'Please select or enter a target active batch.');
      return;
    }
    setSavingBatchChange(true);
    try {
      await crmDb.changeStudentBatchAsync({
        admissionNo: changeBatchTarget.admissionNo,
        targetBatch: chosenBatch,
        targetCourse: newCourseName.trim() || undefined,
        reason: changeBatchReason.trim() || undefined,
      });
      setChangeBatchTarget(null);
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showToast(
        'success',
        `Admission #${changeBatchTarget.admissionNo} moved in-place from "${changeBatchTarget.currentBatch}" to "${chosenBatch}" with all call, attendance & exam history preserved.`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to change student batch.');
    } finally {
      setSavingBatchChange(false);
    }
  };

  const handleConfirmUncertainRecovery = async (candidate: UncertainRecoveryCandidate) => {
    setRecoveringCandidateAdm(candidate.submittedAdmissionNo);
    try {
      await crmDb.confirmUncertainStudentRecovery({
        submittedAdmissionNo: candidate.submittedAdmissionNo,
        matchedBackupId: candidate.matchedBackupId,
        matchedBackupAdmissionNo: candidate.matchedStudent.admission_no,
      });
      setUncertainCandidates((prev) =>
        prev.filter((c) => c.submittedAdmissionNo !== candidate.submittedAdmissionNo)
      );
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showToast(
        'success',
        `Recovered historical records from backup ${candidate.matchedBackupId} into admission #${candidate.submittedAdmissionNo}.`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to recover backup history.');
    } finally {
      setRecoveringCandidateAdm(null);
    }
  };

  // Duplicate / Multi-Batch candidates
  const multiBatchProfiles = useMemo(
    () => allSessionProfiles.filter((p) => p.distinctBatchCount >= 2),
    [allSessionProfiles]
  );
  const potentialDuplicateCandidates = useMemo(
    () => crmDb.getDuplicateCandidates(),
    [refreshTick]
  );

  // Active 360° Drawer Data
  const drawerProfile = drawerProfileKey ? profileByKey.get(drawerProfileKey) || null : null;
  const drawerParentReport = useMemo(() => {
    if (!drawerProfile) return null;
    return crmDb.getStudentParentReportData(drawerProfile.profileKey, activeSessionId);
  }, [drawerProfile, activeSessionId, refreshTick]);

  const drawerCallingEvents: CallHistoryEventRow[] = useMemo(() => {
    if (!drawerProfile) return [];
    return crmDb.getConsolidatedProfileCallingEvents(drawerProfile.profileKey);
  }, [drawerProfile, refreshTick]);

  const drawerChangeHistory: StudentChangeHistoryEntry[] = useMemo(() => {
    if (!drawerProfile || !isAdmin) return [];
    return crmDb.getStudentChangeHistory(
      drawerProfile.admissionNumbers,
      drawerProfile.profileKey,
      currentUser?.role || 'SUPER_ADMIN'
    );
  }, [drawerProfile, isAdmin, currentUser, refreshTick]);

  const drawerFacultyNotes: FacultyNote[] = useMemo(() => {
    if (!drawerProfile || !isAdmin) return [];
    const admSet = new Set(drawerProfile.admissionNumbers);
    return crmDb
      .getFacultyNotes()
      .filter((n) => admSet.has(n.student_id))
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [drawerProfile, isAdmin, refreshTick]);

  useEffect(() => {
    if (!drawerProfile) {
      setInlineAdmNo('');
      setInlineTargetBatch('');
      return;
    }
    const defaultRec =
      drawerProfile.records.find((r) => r.admission_no === inlineAdmNo) ||
      drawerProfile.records[0];
    const admNo = defaultRec?.admission_no || '';
    setInlineAdmNo(admNo);
    const currentBatch = defaultRec?.batch_name || '';
    const firstAlt = activeBatchesList.find((b) => b !== currentBatch) || '';
    setInlineTargetBatch(firstAlt);
  }, [drawerProfileKey, drawerProfile?.records.length, activeBatchesList.length]);

  const handleInlineBatchChange = async () => {
    if (!drawerProfile || !inlineAdmNo || !inlineTargetBatch) {
      showToast('error', 'Please select a target batch.');
      return;
    }
    setSavingInlineAction(true);
    try {
      const targetRec = drawerProfile.records.find((r) => r.admission_no === inlineAdmNo);
      await crmDb.changeStudentBatchAsync({
        admissionNo: inlineAdmNo,
        targetBatch: inlineTargetBatch,
        adminUser: currentUser,
      });
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showToast(
        'success',
        `Batch changed for #${inlineAdmNo} from "${targetRec?.batch_name || 'General'}" to "${inlineTargetBatch}". History logged.`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to change student batch.');
    } finally {
      setSavingInlineAction(false);
    }
  };

  const handleUpdateStudentStatus = async (nextStatus: StudentStatus) => {
    if (!drawerProfile) return;
    setSavingInlineAction(true);
    try {
      await crmDb.updateStudentStatusAsync({
        profileKey: drawerProfile.profileKey,
        admissionNumbers: drawerProfile.admissionNumbers,
        status: nextStatus,
        adminUser: currentUser,
      });
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showToast(
        'success',
        nextStatus === 'DEACTIVE'
          ? `${drawerProfile.studentName} marked DEACTIVE. Old data, attendance & results are safe; excluded from calling lists & allocation.`
          : `${drawerProfile.studentName} marked ACTIVE and eligible for calling lists & allocation.`
      );
    } catch (err: any) {
      showToast('error', err?.message || `Failed to mark student ${nextStatus}.`);
    } finally {
      setSavingInlineAction(false);
    }
  };

  const handleDownloadDrawerStudentPDF = async () => {
    if (!drawerParentReport) return;
    await downloadSingleStudentPDF(drawerParentReport);
    showToast('success', `Downloaded parent-safe PDF report for ${drawerParentReport.studentName}.`);
  };

  const handlePreviewDrawerReport = () => {
    if (!drawerParentReport) return;
    setPreviewReports([drawerParentReport]);
  };

  const handleExportDrawerStudentExcel = () => {
    if (!drawerProfile) return;
    exportConsolidatedDirectoryXLSX(
      [drawerProfile],
      drawerProfile.studentName.replace(/\s+/g, '_'),
      activeSessionName,
      buildDirectoryExportOptions([drawerProfile])
    );
    showToast('success', `Exported Excel workbook with date-wise remarks & faculty notes for ${drawerProfile.studentName}.`);
  };

  const drawerSpatial = useSpatialTilt();

  return (
    <div className="space-y-4">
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

      {/* Top Heading + Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#102044] tracking-tight">
            Student Management Center
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Search, filter, consolidate and export parent-safe student academic PDF &amp; Excel reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCourseAnalysis((v) => !v)}
            className={`np-chip inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold cursor-pointer ${
              showCourseAnalysis ? 'on' : ''
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
            Course-Wise Analysis ({directoryData.courseWiseAnalysis.length})
          </button>
          <button
            type="button"
            onClick={handleExportFilteredExcel}
            className="np-clay inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Filtered Excel
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="np-clay-v inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Student
          </button>
        </div>
      </div>

      {/* 7 Clickable KPI Cards (Unique Students vs Total Admissions clearly separated) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
        <button
          type="button"
          onClick={resetFilters}
          className="np-tile text-left hover:scale-[1.01] transition-transform cursor-pointer"
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Total Students
          </div>
          <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
            {directoryData.summary.totalStudents}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Unique student IDs</div>
        </button>

        <div className="np-tile text-left">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Total Admissions
          </div>
          <div className="text-2xl font-extrabold text-indigo-800 mt-1 tabular-nums">
            {directoryData.summary.totalAdmissions}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">All batch seats combined</div>
        </div>

        <button
          type="button"
          onClick={() => {
            resetFilters();
            setMentorFilter('ASSIGNED');
          }}
          className={`np-tile text-left hover:scale-[1.01] transition-transform cursor-pointer ${
            mentorFilter === 'ASSIGNED' ? 'ring-2 ring-[#7c5cff]' : ''
          }`}
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Mentor Assigned
          </div>
          <div className="text-2xl font-extrabold text-[#102044] mt-1 tabular-nums">
            {directoryData.summary.mentorAssigned}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">Mapped unique students</div>
        </button>

        <button
          type="button"
          onClick={() => {
            resetFilters();
            setMentorFilter('UNMAPPED');
          }}
          className={`np-tile text-left hover:scale-[1.01] transition-transform cursor-pointer ${
            mentorFilter === 'UNMAPPED' ? 'ring-2 ring-amber-500' : ''
          }`}
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Unmapped
          </div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1 tabular-nums">
            {directoryData.summary.unmapped}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">No mentor mapped</div>
        </button>

        <button
          type="button"
          onClick={() => {
            resetFilters();
            setStudentTypeFilter('MULTI');
            setMultiBatchTier('ALL');
          }}
          className={`np-tile text-left hover:scale-[1.01] transition-transform cursor-pointer ${
            studentTypeFilter === 'MULTI' ? 'ring-2 ring-[#7c5cff]' : ''
          }`}
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Multi-Batch
          </div>
          <div className="text-2xl font-extrabold text-[#7c5cff] mt-1 tabular-nums">
            {directoryData.summary.multiBatch}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            2 Batches: {directoryData.summary.exactlyTwoBatches} · 3+: {directoryData.summary.threeOrMoreBatches}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            resetFilters();
            setCallingStatusFilter('CONNECTED');
          }}
          className={`np-tile np-tile-hot text-left hover:scale-[1.01] transition-transform cursor-pointer ${
            callingStatusFilter === 'CONNECTED' ? 'ring-2 ring-emerald-400' : ''
          }`}
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Connected
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {directoryData.summary.connected}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">At least one connected call</div>
        </button>

        <button
          type="button"
          onClick={() => {
            resetFilters();
            setCallingStatusFilter('NEVER');
          }}
          className={`np-tile np-tile-risk text-left hover:scale-[1.01] transition-transform cursor-pointer ${
            callingStatusFilter === 'NEVER' ? 'ring-2 ring-rose-400' : ''
          }`}
        >
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Never Connected
          </div>
          <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
            {directoryData.summary.neverConnected}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">No connected call</div>
        </button>
      </div>

      {/* Clickable Multi-Batch Tier Breakdown Bar */}
      <div className="np-glass-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-extrabold text-slate-800 inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#7c5cff]" />
            Multi-Batch Breakdown:
          </span>
          <button
            type="button"
            onClick={() => {
              setStudentTypeFilter('MULTI');
              setMultiBatchTier('ALL');
              setPage(1);
            }}
            className={`np-chip px-3 py-1 text-[11px] font-bold cursor-pointer ${
              studentTypeFilter === 'MULTI' && multiBatchTier === 'ALL' ? 'on' : ''
            }`}
          >
            All Multi-Batch ({directoryData.summary.multiBatch})
          </button>
          <button
            type="button"
            onClick={() => {
              setStudentTypeFilter('MULTI');
              setMultiBatchTier('EXACT_2');
              setPage(1);
            }}
            className={`np-chip px-3 py-1 text-[11px] font-bold cursor-pointer ${
              studentTypeFilter === 'MULTI' && multiBatchTier === 'EXACT_2' ? 'on' : ''
            }`}
          >
            Exactly 2 Batches ({directoryData.summary.exactlyTwoBatches})
          </button>
          <button
            type="button"
            onClick={() => {
              setStudentTypeFilter('MULTI');
              setMultiBatchTier('THREE_PLUS');
              setPage(1);
            }}
            className={`np-chip px-3 py-1 text-[11px] font-bold cursor-pointer ${
              studentTypeFilter === 'MULTI' && multiBatchTier === 'THREE_PLUS' ? 'on' : ''
            }`}
          >
            3 or More Batches ({directoryData.summary.threeOrMoreBatches})
          </button>
          {studentTypeFilter === 'MULTI' && (
            <button
              type="button"
              onClick={() => {
                setStudentTypeFilter('ALL');
                setMultiBatchTier('ALL');
                setPage(1);
              }}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer ml-1"
            >
              Show All Students
            </button>
          )}
        </div>
        <span className="text-[11px] text-slate-500">
          Counted by distinct batch enrollments per unique Student ID
        </span>
      </div>

      {/* Collapsible Course-Wise Analysis Panel */}
      {showCourseAnalysis && (
        <div className="np-glass-card overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Course-Wise Analysis (Unique Students vs Total Admissions)
              </h3>
              <p className="text-[11px] text-slate-500">
                A student enrolled in multiple batches of the same course is counted once under Unique Students and per seat under Total Admissions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCourseAnalysis(false)}
              className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="np-table-solid mx-3 my-3 overflow-x-auto max-h-72">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                  <th className="py-2.5 px-3.5">Course Name</th>
                  <th className="py-2.5 px-3.5 text-right">Unique Students</th>
                  <th className="py-2.5 px-3.5 text-right">Total Admissions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {directoryData.courseWiseAnalysis.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      No course records in this session.
                    </td>
                  </tr>
                ) : (
                  directoryData.courseWiseAnalysis.map((row) => (
                    <tr key={row.courseName} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3.5 font-bold text-slate-900">{row.courseName}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-bold text-indigo-800">
                        {row.uniqueStudents}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-bold text-slate-700">
                        {row.totalAdmissions}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Main Directory Panel (Glassmorphism frosted card, solid crisp table) */}
      <div className="np-glass-card overflow-hidden">
        {/* Panel Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Master Student Directory</h2>
            <p className="text-[11px] text-slate-500">
              One consolidated row per student. Click 360° View Profile to open complete records &amp; download single PDF.
            </p>
          </div>
          <div className="text-xs text-slate-500 font-medium">
            Showing <b className="text-slate-900">{pagedProfiles.length}</b> of{' '}
            <b className="text-slate-900">{totalFiltered}</b> matching profiles
          </div>
        </div>

        {/* Filters Row (NO Sort Control) */}
        <div className="p-3 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, mobile, admission no., father..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <select
            value={batchFilter}
            onChange={(e) => {
              setBatchFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-slate-700 cursor-pointer"
          >
            <option value="ALL">All Batches</option>
            {directoryData.availableBatches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={studentTypeFilter}
            onChange={(e) => {
              const val = e.target.value as 'ALL' | 'SINGLE' | 'MULTI';
              setStudentTypeFilter(val);
              if (val !== 'MULTI') setMultiBatchTier('ALL');
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-slate-700 cursor-pointer"
          >
            <option value="ALL">All Student Types</option>
            <option value="SINGLE">Single-Batch</option>
            <option value="MULTI">Multi-Batch (2+)</option>
          </select>

          <select
            value={mentorFilter}
            onChange={(e) => {
              setMentorFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-slate-700 cursor-pointer"
          >
            <option value="ALL">All Mentors</option>
            <option value="ASSIGNED">Assigned</option>
            <option value="UNMAPPED">Unmapped</option>
            {directoryData.availableMentors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <select
              value={callingStatusFilter}
              onChange={(e) => {
                setCallingStatusFilter(e.target.value as 'ALL' | 'CONNECTED' | 'NEVER');
                setPage(1);
              }}
              className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-slate-700 cursor-pointer"
            >
              <option value="ALL">All Calling Status</option>
              <option value="CONNECTED">Connected</option>
              <option value="NEVER">Never Connected</option>
            </select>

            <button
              type="button"
              onClick={resetFilters}
              className="np-chip inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>

        {/* Neumorphic Batch Quick-Filter Chips */}
        <div className="px-4 py-2.5 border-b border-slate-200/60 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setBatchFilter('ALL');
              setPage(1);
            }}
            className={`np-chip px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
              batchFilter === 'ALL' ? 'on' : ''
            }`}
          >
            All Batches
          </button>
          {directoryData.availableBatches.slice(0, 6).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => {
                setBatchFilter(b);
                setPage(1);
              }}
              className={`np-chip px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
                batchFilter === b ? 'on' : ''
              }`}
            >
              {b}
            </button>
          ))}
        </div>

        {/* Selection & Report Toolbar (Select All Students across ALL filtered pages — NO Select Visible) */}
        <div className="px-4 py-2.5 border-b border-slate-200/60 flex flex-wrap items-center gap-2.5">
          <label className="np-chip inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              ref={(el) => {
                if (el) el.indeterminate = someFilteredSelected;
              }}
              onChange={handleToggleSelectAllStudents}
              className="w-3.5 h-3.5 rounded accent-[#7c5cff] cursor-pointer"
            />
            <span>Select All Students</span>
          </label>

          <span className="np-badge v">
            {selectedKeys.length} selected
          </span>

          {selectedKeys.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedKeys([])}
              className="px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              Clear
            </button>
          )}

          <button
            type="button"
            disabled={isGeneratingPdf}
            onClick={handleDownloadSelectedPDF}
            className="np-clay-v inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {isGeneratingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            Download Selected Students PDF
          </button>

          <button
            type="button"
            onClick={handlePreviewSelectedReport}
            className="np-chip inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#F47B16]" />
            Preview Academic Report
          </button>

          <button
            type="button"
            onClick={handleExportSelectedExcel}
            className="np-clay inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Selected Excel
          </button>

          <button
            type="button"
            onClick={() => setShowDuplicatesPanel((v) => !v)}
            className={`np-chip inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold cursor-pointer ${
              showDuplicatesPanel ? 'on' : ''
            }`}
          >
            <Users className="w-3.5 h-3.5 text-amber-600" />
            Find Possible Duplicates ({multiBatchProfiles.length + potentialDuplicateCandidates.length})
          </button>

          <div className="flex-1" />

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 font-semibold">
            <span>Rows</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white font-bold text-slate-700 cursor-pointer"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
        </div>

        {/* Inline Possible Duplicates / Multi-Batch Panel */}
        {showDuplicatesPanel && (
          <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-bold text-amber-900">
                Consolidated Multi-Admission Students &amp; Potential Duplicate Candidates
              </div>
              <button
                type="button"
                onClick={() => setShowDuplicatesPanel(false)}
                className="text-amber-800 hover:text-amber-950 font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
            {multiBatchProfiles.length === 0 && potentialDuplicateCandidates.length === 0 ? (
              <p className="text-amber-800">
                No multi-admission records or duplicate candidates detected in this session.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {multiBatchProfiles.map((p) => (
                  <div
                    key={p.profileKey}
                    className="bg-white border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {p.studentName}{' '}
                        <span className="text-[10px] font-semibold text-amber-700">
                          ({p.records.length} admissions)
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {p.records.map((r) => `#${r.admission_no} (${r.batch_name})`).join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerProfileKey(p.profileKey);
                        setDrawerTab('overview');
                      }}
                      className="text-[11px] font-bold text-blue-600 hover:underline shrink-0 cursor-pointer"
                    >
                      Inspect 360°
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Consolidated Directory Table (Solid crisp surface, NO blur on table — All Columns Always Visible) */}
        <div className="np-table-solid mx-3 mb-3 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                <th className="py-3 px-3.5">STUDENT ID / ADM #</th>
                <th className="py-3 px-3.5">STUDENT &amp; FATHER</th>
                <th className="py-3 px-3.5">MOBILE</th>
                <th className="py-3 px-3.5">COURSE &amp; BATCHES</th>
                <th className="py-3 px-3.5">MENTOR</th>
                <th className="py-3 px-3.5">STUDENT TYPE / COUNTS</th>
                <th className="py-3 px-3.5">LAST CONNECTED</th>
                <th className="py-3 px-3.5">ACTION</th>
                <th className="py-3 px-3.5 text-center">SELECT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagedProfiles.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-10 px-4 text-center text-slate-500 text-xs"
                  >
                    No matching students found for the current filter criteria.
                  </td>
                </tr>
              ) : (
                pagedProfiles.map((p) => {
                  const isChecked = selectedSet.has(p.profileKey);
                  return (
                    <tr
                      key={p.profileKey}
                      onClick={() => {
                        setDrawerProfileKey(p.profileKey);
                        setDrawerTab('overview');
                      }}
                      className={`transition-colors cursor-pointer ${
                        isChecked ? 'bg-blue-50/50 hover:bg-blue-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-3.5 font-mono font-bold text-slate-900 align-top">
                        <div className="text-[10px] text-indigo-700 font-extrabold">
                          ID: {p.studentId}
                        </div>
                        <div className="space-y-0.5 mt-0.5">
                          {p.admissionNumbers.map((adm) => (
                            <div key={adm}>#{adm}</div>
                          ))}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 align-top">
                        <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{p.studentName}</span>
                          {p.status === 'DEACTIVE' && (
                            <span className="np-badge r text-[10px]">Deactive</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Father: {p.fatherName}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 font-mono text-slate-700 align-top">
                        {p.mobile}
                      </td>

                      <td className="py-3 px-3.5 align-top">
                        <div className="text-[11px] font-semibold text-slate-800 mb-1">
                          {p.courses.join(', ') || 'General'}
                        </div>
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {p.batches.map((b) => (
                            <span
                              key={b}
                              className="np-badge y"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 align-top text-slate-800 font-medium">
                        {p.mentors.length > 0 ? (
                          p.mentors.join(', ')
                        ) : (
                          <span className="text-amber-700 italic">Unmapped</span>
                        )}
                      </td>

                      <td className="py-3 px-3.5 align-top">
                        {p.distinctBatchCount >= 2 ? (
                          <div className="space-y-1">
                            <span className="np-badge y">
                              Multi-Batch ({p.distinctBatchCount})
                            </span>
                            <div className="text-[10px] font-mono text-slate-500">
                              {p.distinctBatchCount} batches · {p.totalAdmissions} adm
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="np-badge g">
                              Single-Batch
                            </span>
                            {p.totalAdmissions > 1 && (
                              <div className="text-[10px] font-mono text-slate-500">
                                1 batch · {p.totalAdmissions} adm
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3.5 font-mono text-slate-600 align-top">
                        {p.lastConnectedAt ? formatISTDateTime(p.lastConnectedAt) : 'Never'}
                      </td>

                      <td className="py-3 px-3.5 align-top whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDrawerProfileKey(p.profileKey);
                            setDrawerTab('overview');
                          }}
                          className="np-clay px-3.5 py-1.5 text-[11px] font-bold cursor-pointer"
                        >
                          360° profile
                        </button>
                      </td>

                      <td
                        className="py-3 px-3.5 text-center align-top"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select ${p.studentName}`}
                          checked={isChecked}
                          onChange={() => toggleStudentSelection(p.profileKey)}
                          className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            {totalFiltered === 0
              ? '0 matching profiles'
              : `Showing ${(safePage - 1) * pageSize + 1} to ${Math.min(
                  safePage * pageSize,
                  totalFiltered
                )} of ${totalFiltered} consolidated profiles`}
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg font-bold disabled:opacity-50 cursor-pointer"
            >
              Previous
            </button>
            <span className="font-bold px-2">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg font-bold disabled:opacity-50 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Add Student Modal (Spatial UI 3D Popup — Active Batches Only + Auto-Recovery) */}
      {showAddModal && (
        <SpatialModal onClose={() => !savingAddStudent && setShowAddModal(false)} maxWidthClass="max-w-lg" zIndexClass="z-[60]">
          <div className="overflow-hidden text-white">
            <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
              <div>
                <span className="np-spatial-pill font-mono mb-1">Admission Registry</span>
                <h3 className="text-sm font-extrabold text-white mt-0.5">Add Student Admission</h3>
                <p className="text-[11px] text-[#cdd7ff]">
                  Registers into Active Batches only. Deleted-student linked history auto-recovers when matched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !savingAddStudent && setShowAddModal(false)}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleAddStudentSubmit(e)} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Admission No. *</label>
                  <input
                    required
                    value={addForm.admission_no}
                    onChange={(e) => setAddForm((f) => ({ ...f, admission_no: e.target.value }))}
                    placeholder="e.g. 2519001"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Student ID (Optional)</label>
                  <input
                    value={addForm.student_id}
                    onChange={(e) => setAddForm((f) => ({ ...f, student_id: e.target.value }))}
                    placeholder="Unified student ID"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Student Name *</label>
                  <input
                    required
                    value={addForm.student_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, student_name: e.target.value }))}
                    placeholder="Full name"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Father&apos;s Name</label>
                  <input
                    value={addForm.father_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, father_name: e.target.value }))}
                    placeholder="Father name"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Mobile Number</label>
                  <input
                    value={addForm.student_mobile}
                    onChange={(e) => setAddForm((f) => ({ ...f, student_mobile: e.target.value }))}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Active Batch Name</label>
                  <input
                    list="active-batches-datalist"
                    value={addForm.batch_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, batch_name: e.target.value }))}
                    placeholder="Select active batch or type new"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-semibold"
                  />
                  <datalist id="active-batches-datalist">
                    {activeBatchesList.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Course Name</label>
                  <input
                    value={addForm.course_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, course_name: e.target.value }))}
                    placeholder="e.g. RMO Advance 2026"
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#cdd7ff] mb-1">Assign Mentor</label>
                  <select
                    value={addForm.mentor_id}
                    onChange={(e) => setAddForm((f) => ({ ...f, mentor_id: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-semibold"
                  >
                    <option value="">Unmapped</option>
                    {directoryData.availableMentors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-bold text-[#cdd7ff] mb-1">Admission Date</label>
                  <input
                    type="date"
                    value={addForm.admission_date}
                    onChange={(e) => setAddForm((f) => ({ ...f, admission_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-mono"
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-white/15 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={savingAddStudent}
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-full border border-white/25 bg-white/10 font-bold text-white hover:bg-white/20 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAddStudent}
                  className="np-clay px-5 py-2 font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {savingAddStudent && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{savingAddStudent ? 'Saving...' : 'Save Student'}</span>
                </button>
              </div>
            </form>
          </div>
        </SpatialModal>
      )}

      {/* Change Student Batch Modal (In-Place Transfer) */}
      <SpatialModal
        isOpen={Boolean(changeBatchTarget)}
        onClose={() => !savingBatchChange && setChangeBatchTarget(null)}
        maxWidthClass="max-w-md"
        zIndexClass="z-[60]"
        subtitle={
          changeBatchTarget
            ? `Admission #${changeBatchTarget.admissionNo} · ${changeBatchTarget.studentName}`
            : ''
        }
        title="Change Student Batch (In-Place Transfer)"
      >
        {changeBatchTarget && (
          <form onSubmit={(e) => void handleSaveBatchChange(e)} className="space-y-3.5 text-xs text-white">
            <div className="np-spatial-inner-card p-3 text-[11px] text-[#cdd7ff] space-y-1">
              <div>
                <strong className="text-white">Current Batch:</strong> {changeBatchTarget.currentBatch}
              </div>
              <div>
                <strong className="text-white">Preservation Guarantee:</strong> Updates existing admission{' '}
                <code className="font-mono font-bold text-white">#{changeBatchTarget.admissionNo}</code>{' '}
                in-place without duplicate creation. All linked call logs, remarks, attendance &amp; exam marks remain attached.
              </div>
            </div>

            <div>
              <label className="block font-bold text-[#cdd7ff] mb-1">Target Active Batch *</label>
              <select
                value={newBatchName}
                onChange={(e) => setNewBatchName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-bold"
              >
                {activeBatchesList
                  .filter((b) => b !== changeBatchTarget.currentBatch)
                  .map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                <option value="__CUSTOM__">+ Enter New Active Batch Name...</option>
              </select>
            </div>

            {newBatchName === '__CUSTOM__' && (
              <div>
                <label className="block font-bold text-[#cdd7ff] mb-1">New Batch Name *</label>
                <input
                  required
                  value={customNewBatchName}
                  onChange={(e) => setCustomNewBatchName(e.target.value)}
                  placeholder="Enter target batch name"
                  className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900 font-bold"
                />
              </div>
            )}

            <div>
              <label className="block font-bold text-[#cdd7ff] mb-1">Course Name (Optional Update)</label>
              <input
                value={newCourseName}
                onChange={(e) => setNewCourseName(e.target.value)}
                placeholder="Keep existing or update course name"
                className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-bold text-[#cdd7ff] mb-1">Transfer Reason (Optional)</label>
              <input
                value={changeBatchReason}
                onChange={(e) => setChangeBatchReason(e.target.value)}
                placeholder="e.g. Batch upgrade / parent request"
                className="w-full px-3 py-2 rounded-xl bg-white/95 text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-white/15">
              <button
                type="button"
                disabled={savingBatchChange}
                onClick={() => setChangeBatchTarget(null)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBatchChange}
                className="np-clay px-5 py-2 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {savingBatchChange && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{savingBatchChange ? 'Updating...' : 'Save Batch Change'}</span>
              </button>
            </div>
          </form>
        )}
      </SpatialModal>

      {/* Uncertain Deleted-Student Auto-Recovery Confirmation Modal */}
      <SpatialModal
        isOpen={uncertainCandidates.length > 0}
        onClose={() => setUncertainCandidates([])}
        maxWidthClass="max-w-2xl"
        zIndexClass="z-[60]"
        subtitle="Deleted-Student Auto-Recovery · Admin Confirmation Required"
        title="Possible Prior Backup Match Found"
      >
        <div className="space-y-3 text-xs text-white">
          <div className="np-spatial-inner-card p-3 text-[11px] text-[#cdd7ff]">
            A newly added student matched an earlier verified backup by <strong>Name + Father Name + Mobile</strong> with a different Admission No. Confirm whether to restore linked historical records.
          </div>

          <div className="space-y-2.5 max-h-80 overflow-y-auto">
            {uncertainCandidates.map((cand) => (
              <div key={`${cand.submittedAdmissionNo}-${cand.matchedBackupId}`} className="np-spatial-inner-card p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-white">
                      {cand.submittedStudentName} (New Adm #{cand.submittedAdmissionNo})
                    </div>
                    <div className="text-[11px] text-[#cdd7ff]">
                      Backup Match: #{cand.matchedStudent.admission_no} ({cand.matchedStudent.batch_name}) · {cand.matchedBackupLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={recoveringCandidateAdm === cand.submittedAdmissionNo}
                    onClick={() => void handleConfirmUncertainRecovery(cand)}
                    className="np-clay px-3.5 py-1.5 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {recoveringCandidateAdm === cand.submittedAdmissionNo
                        ? 'Recovering...'
                        : 'Confirm Recovery'}
                    </span>
                  </button>
                </div>
                <div className="text-[10px] font-mono text-emerald-200">
                  Recoverable: {cand.recoverableCounts.callLogs} calls · {cand.recoverableCounts.campaignAssignments} calling tasks · {cand.recoverableCounts.attendance + cand.recoverableCounts.attendanceLogs} attendance · {cand.recoverableCounts.exams + cand.recoverableCounts.examScores} exams
                </div>
              </div>
            ))}
          </div>
        </div>
      </SpatialModal>

      {/* 360° Consolidated Profile Floating Spatial 3D Popup (with mouse parallax tilt) */}
      {drawerProfile && drawerParentReport && (
        <div
          className="fixed inset-0 z-50 np-spatial-veil flex items-center justify-center p-3 sm:p-6"
          onClick={() => setDrawerProfileKey(null)}
          onMouseMove={drawerSpatial.onMouseMove}
          onMouseLeave={drawerSpatial.onMouseLeave}
        >
          <div
            ref={drawerSpatial.cardRef}
            className="w-full max-w-4xl max-h-[90vh] np-spatial-card overflow-y-auto flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Popup Header */}
            <div className="bg-[#141c4a]/95 backdrop-blur-md border-b border-white/15 px-4 sm:px-6 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/15 border border-white/25 text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                    {drawerProfile.studentName
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part[0] || '')
                      .join('')
                      .toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <span className="np-spatial-pill font-mono mb-1">
                      6 Spatial UI · 3D Student 360° Profile
                    </span>
                    <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                      {drawerProfile.studentName}
                    </h2>
                    <p className="text-[11px] text-[#cdd7ff] break-words">
                      {drawerProfile.records.length} admission record(s) ·{' '}
                      {drawerProfile.admissionNumbers.map((a) => `#${a}`).join(', ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerProfileKey(null)}
                  className="p-2 text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded-full shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-wrap gap-2 mt-3">
                <span className={`np-badge ${drawerProfile.status === 'DEACTIVE' ? 'r' : 'g'}`}>
                  {drawerProfile.status === 'DEACTIVE' ? 'DEACTIVE' : 'ACTIVE'}
                </span>
                <span className="np-spatial-pill">
                  Mobile: {drawerProfile.mobile}
                </span>
                <span className="np-spatial-pill">
                  {drawerProfile.records.length} admission(s)
                </span>
                <span className={`np-badge ${drawerProfile.isMultiBatch ? 'y' : 'g'}`}>
                  {drawerParentReport.studentType}
                </span>
                <span className="np-spatial-pill">
                  Father: {drawerProfile.fatherName}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={handleDownloadDrawerStudentPDF}
                  className="np-clay-v inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Download Student PDF
                </button>
                <button
                  type="button"
                  onClick={handlePreviewDrawerReport}
                  className="np-clay inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview Academic Report
                </button>
                <button
                  type="button"
                  onClick={handleExportDrawerStudentExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                  Export Student Excel
                </button>
              </div>

              {notice && (
                <div
                  className={`mt-3 px-3 py-2 rounded-xl border text-[11px] font-semibold ${
                    notice.type === 'error'
                      ? 'bg-rose-500/20 border-rose-300/40 text-rose-100'
                      : 'bg-emerald-500/20 border-emerald-300/40 text-emerald-100'
                  }`}
                >
                  {notice.text}
                </div>
              )}
            </div>

            {/* Popup Tabs (Liquid Glass Pills) */}
            <div className="sticky top-0 z-10 bg-[#141c4a]/95 backdrop-blur-md border-b border-white/15 px-4 sm:px-5 py-2 flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  ['overview', '360° Overview'],
                  ['admission', 'All Admissions & Batches'],
                  ['mentor', 'Mentor'],
                  ['calling', 'All Calling Reports'],
                  ['attendance', 'Attendance'],
                  ['marks', 'Exam Marks'],
                  ['activity', 'Activity Timeline'],
                  ...(isAdmin
                    ? ([
                        ['faculty-notes', 'Faculty Notes'],
                        ['history', 'History'],
                      ] as [DrawerTab, string][])
                    : []),
                ] as [DrawerTab, string][]
              ).map(([tabKey, tabLabel]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setDrawerTab(tabKey)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    drawerTab === tabKey
                      ? 'np-nav-active text-white'
                      : 'text-[#cdd7ff] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {tabLabel}
                </button>
              ))}
            </div>

            {/* Popup Tab Body */}
            <div className="p-4 sm:p-6 space-y-5 flex-1 text-white">
              {drawerTab === 'overview' && (
                <div className="space-y-4">
                  {/* Profile Lifecycle Actions: Batch Change, Active, Deactive */}
                  <div className="np-spatial-inner-card p-3.5 sm:p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-extrabold text-white">Student Profile Actions</h4>
                        <p className="text-[11px] text-[#cdd7ff]">
                          Deactive students are excluded from calling lists &amp; allocation while all old data, attendance &amp; results stay safe.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingInlineAction || (drawerProfile.status || 'ACTIVE') === 'ACTIVE'}
                          onClick={() => void handleUpdateStudentStatus('ACTIVE')}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-bold border border-emerald-300/40 bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Active
                        </button>
                        <button
                          type="button"
                          disabled={savingInlineAction || drawerProfile.status === 'DEACTIVE'}
                          onClick={() => void handleUpdateStudentStatus('DEACTIVE')}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-bold border border-rose-300/40 bg-rose-500/25 hover:bg-rose-500/40 text-rose-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Deactive
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-white/10">
                      {drawerProfile.records.length > 1 && (
                        <select
                          aria-label="Select admission for batch change"
                          value={inlineAdmNo}
                          onChange={(e) => {
                            const nextAdm = e.target.value;
                            setInlineAdmNo(nextAdm);
                            const rec = drawerProfile.records.find((r) => r.admission_no === nextAdm);
                            const nextBat = activeBatchesList.find((b) => b !== (rec?.batch_name || '')) || '';
                            setInlineTargetBatch(nextBat);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-white/95 text-slate-900 text-xs font-bold"
                        >
                          {drawerProfile.records.map((r) => (
                            <option key={r.admission_no} value={r.admission_no}>
                              #{r.admission_no} ({r.batch_name})
                            </option>
                          ))}
                        </select>
                      )}
                      <select
                        aria-label="Select new batch"
                        value={inlineTargetBatch}
                        onChange={(e) => setInlineTargetBatch(e.target.value)}
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-white/95 text-slate-900 text-xs font-bold"
                      >
                        <option value="">-- Select New Batch --</option>
                        {activeBatchesList
                          .filter((b) => {
                            const selectedRec =
                              drawerProfile.records.find((r) => r.admission_no === inlineAdmNo) ||
                              drawerProfile.records[0];
                            return b !== (selectedRec?.batch_name || '');
                          })
                          .map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={savingInlineAction || !inlineTargetBatch}
                        onClick={() => void handleInlineBatchChange()}
                        className="np-clay px-3.5 py-1.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>Batch Change</span>
                      </button>
                    </div>
                  </div>

                  <h3 className="text-sm font-extrabold text-white">Student 360° Overview</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    {[
                      ['Student Name', drawerParentReport.studentName],
                      ["Father's Name", drawerParentReport.fatherName],
                      ['Mobile', drawerParentReport.mobile],
                      ['All Admission Numbers', drawerParentReport.admissionNumbers.join(', ')],
                      ['All Batches', drawerParentReport.batches.join(' · ')],
                      ['All Courses', drawerParentReport.courses.join(' · ')],
                      [
                        'Batch-Wise Mentors',
                        drawerParentReport.admissions
                          .map((a) => `${a.batchName}: ${a.mentorName}`)
                          .join(' · '),
                      ],
                      ['Student Type', drawerParentReport.studentType],
                      ['Calling Reports (Admin)', `${drawerCallingEvents.length} record(s)`],
                    ].map(([label, val]) => (
                      <div
                        key={label}
                        className="np-spatial-inner-card p-3"
                      >
                        <div className="text-[10px] font-bold text-[#cdd7ff] uppercase mb-1">
                          {label}
                        </div>
                        <div className="font-bold text-white break-words">{val}</div>
                      </div>
                    ))}
                  </div>

                  <div className="np-spatial-inner-card p-4 space-y-3">
                    <h4 className="text-xs font-extrabold text-white">Academic Snapshot</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="bg-white/10 border border-white/20 rounded-2xl p-3">
                        <div className="text-[10px] text-[#cdd7ff] font-bold uppercase">
                          Overall Attendance
                        </div>
                        <div className="text-base font-extrabold text-emerald-300 mt-1">
                          {drawerParentReport.attendance.hasData &&
                          drawerParentReport.attendance.overallPercentage !== null
                            ? `${drawerParentReport.attendance.overallPercentage}%`
                            : 'Data Not Available'}
                        </div>
                      </div>
                      <div className="bg-white/10 border border-white/20 rounded-2xl p-3">
                        <div className="text-[10px] text-[#cdd7ff] font-bold uppercase">
                          Exams Recorded
                        </div>
                        <div className="text-base font-extrabold text-white mt-1">
                          {drawerParentReport.exams.hasData
                            ? drawerParentReport.exams.examsRecorded
                            : 'Data Not Available'}
                        </div>
                      </div>
                      <div className="bg-white/10 border border-white/20 rounded-2xl p-3">
                        <div className="text-[10px] text-[#cdd7ff] font-bold uppercase">
                          Average Exam Score
                        </div>
                        <div className="text-base font-extrabold text-sky-300 mt-1">
                          {drawerParentReport.exams.hasData &&
                          drawerParentReport.exams.averagePercentage !== null
                            ? `${drawerParentReport.exams.averagePercentage}%`
                            : 'Data Not Available'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {drawerTab === 'admission' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">All Admission Records &amp; Batch History</h3>
                  </div>
                  <div className="px-3.5 py-2.5 np-spatial-inner-card text-[11px] text-[#cdd7ff]">
                    Use <strong>Change Batch</strong> to move an admission in-place to another active batch while keeping the same Admission No. and all linked call, attendance &amp; exam records intact.
                  </div>
                  <div className="np-table-solid overflow-x-auto">
                    <table className="w-full text-left text-xs text-[#14213d]">
                      <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="py-2.5 px-3">Admission No.</th>
                          <th className="py-2.5 px-3">Batch</th>
                          <th className="py-2.5 px-3">Course</th>
                          <th className="py-2.5 px-3">Session</th>
                          <th className="py-2.5 px-3">Admission Date</th>
                          <th className="py-2.5 px-3">Mentor</th>
                          <th className="py-2.5 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {drawerParentReport.admissions.map((adm) => (
                          <tr key={adm.admissionNo}>
                            <td className="py-2.5 px-3 font-mono font-bold">#{adm.admissionNo}</td>
                            <td className="py-2.5 px-3 font-semibold">{adm.batchName}</td>
                            <td className="py-2.5 px-3">{adm.courseName}</td>
                            <td className="py-2.5 px-3">{adm.academicSession}</td>
                            <td className="py-2.5 px-3">{adm.admissionDate}</td>
                            <td className="py-2.5 px-3 font-semibold">{adm.mentorName}</td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  openChangeBatchModal({
                                    admissionNo: adm.admissionNo,
                                    studentName: drawerProfile.studentName,
                                    batchName: adm.batchName,
                                    courseName: adm.courseName,
                                  })
                                }
                                className="np-clay px-2.5 py-1 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                <span>Change Batch</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {drawerProfile.records.some((r) => r.batch_history && r.batch_history.length > 0) && (
                    <div className="np-spatial-inner-card p-3.5 space-y-2">
                      <div className="text-[11px] font-extrabold text-white">Batch Transfer History</div>
                      <div className="space-y-1.5 text-[11px] text-[#cdd7ff]">
                        {drawerProfile.records.flatMap((r) =>
                          (r.batch_history || []).map((bh, i) => (
                            <div key={`${r.admission_no}-${i}`} className="flex flex-wrap justify-between gap-2 bg-white/5 px-2.5 py-1.5 rounded-lg">
                              <span>
                                <strong className="text-white">#{r.admission_no}</strong>: {bh.fromBatch} →{' '}
                                <strong className="text-emerald-300">{bh.toBatch}</strong>
                                {bh.reason ? ` (${bh.reason})` : ''}
                              </span>
                              <span className="font-mono text-[10px]">
                                {bh.changedBy} · {formatISTDateTime(bh.changedAt)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {drawerTab === 'mentor' && (
                <div className="space-y-3">
                  <h3 className="text-sm font-extrabold text-white">Mentor Mapping by Batch</h3>
                  <div className="np-table-solid overflow-x-auto">
                    <table className="w-full text-left text-xs text-[#14213d]">
                      <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="py-2.5 px-3">Batch</th>
                          <th className="py-2.5 px-3">Admission No.</th>
                          <th className="py-2.5 px-3">Assigned Mentor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {drawerParentReport.admissions.map((adm) => (
                          <tr key={adm.admissionNo}>
                            <td className="py-2.5 px-3 font-semibold">{adm.batchName}</td>
                            <td className="py-2.5 px-3 font-mono">#{adm.admissionNo}</td>
                            <td className="py-2.5 px-3">{adm.mentorName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {drawerTab === 'calling' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-white">
                      Complete Calling Reports (Admin CRM View Only)
                    </h3>
                    <span className="np-spatial-pill">
                      Excluded from Parent PDFs
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="np-spatial-inner-card p-3">
                      <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Total Events</div>
                      <div className="text-lg font-extrabold text-white mt-0.5">
                        {drawerCallingEvents.length}
                      </div>
                    </div>
                    <div className="np-spatial-inner-card p-3">
                      <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Connected</div>
                      <div className="text-lg font-extrabold text-emerald-300 mt-0.5">
                        {drawerCallingEvents.filter((c) => c.disposition === 'CONNECTED').length}
                      </div>
                    </div>
                    <div className="np-spatial-inner-card p-3">
                      <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Follow-Up</div>
                      <div className="text-lg font-extrabold text-amber-300 mt-0.5">
                        {drawerCallingEvents.filter((c) => c.disposition !== 'CONNECTED').length}
                      </div>
                    </div>
                    <div className="np-spatial-inner-card p-3">
                      <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Admissions</div>
                      <div className="text-xs font-bold text-white mt-1">
                        {drawerProfile.admissionNumbers.join(', ')}
                      </div>
                    </div>
                  </div>
                  <div className="np-table-solid overflow-x-auto">
                    <table className="w-full text-left text-xs text-[#14213d]">
                      <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="py-2.5 px-3">Date / Time</th>
                          <th className="py-2.5 px-3">Adm #</th>
                          <th className="py-2.5 px-3">Batch</th>
                          <th className="py-2.5 px-3">Called By</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3">Remark</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {drawerCallingEvents.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-500">
                              No calling reports logged yet for this student.
                            </td>
                          </tr>
                        ) : (
                          drawerCallingEvents.map((ev) => (
                            <tr key={ev.id}>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {formatISTDateTime(ev.timestamp_iso)}
                              </td>
                              <td className="py-2.5 px-3 font-mono">#{ev.student_id}</td>
                              <td className="py-2.5 px-3">{ev.batch_name}</td>
                              <td className="py-2.5 px-3">{ev.mentor_name}</td>
                              <td className="py-2.5 px-3 font-semibold">{ev.outcome_label}</td>
                              <td className="py-2.5 px-3">{ev.remark_text || '—'}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {drawerTab === 'attendance' && (
                <div className="space-y-4">
                  <h3 className="text-sm font-extrabold text-white">Complete Attendance Report</h3>
                  {!drawerParentReport.attendance.hasData ? (
                    <div className="np-spatial-inner-card p-6 text-center text-xs text-[#cdd7ff]">
                      Data Not Available
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Overall</div>
                          <div className="text-lg font-extrabold text-emerald-300">
                            {drawerParentReport.attendance.overallPercentage}%
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Total</div>
                          <div className="text-lg font-extrabold text-white">
                            {drawerParentReport.attendance.totalClasses}
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Present</div>
                          <div className="text-lg font-extrabold text-emerald-300">
                            {drawerParentReport.attendance.presentClasses}
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Absent</div>
                          <div className="text-lg font-extrabold text-rose-300">
                            {drawerParentReport.attendance.absentClasses}
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">Leave</div>
                          <div className="text-lg font-extrabold text-amber-300">
                            {drawerParentReport.attendance.leaveClasses}
                          </div>
                        </div>
                      </div>

                      <div className="np-table-solid overflow-x-auto text-[#14213d]">
                        <div className="px-3.5 py-2.5 border-b border-slate-200 font-bold text-xs text-slate-800">
                          Batch-Wise Attendance Breakdown
                        </div>
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                            <tr>
                              <th className="py-2 px-3">Batch</th>
                              <th className="py-2 px-3">Adm #(s)</th>
                              <th className="py-2 px-3 text-right">Total</th>
                              <th className="py-2 px-3 text-right">Present</th>
                              <th className="py-2 px-3 text-right">Absent</th>
                              <th className="py-2 px-3 text-right">Leave</th>
                              <th className="py-2 px-3 text-right">Att. %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {drawerParentReport.attendance.batchWise.map((bw) => (
                              <tr key={bw.batchName}>
                                <td className="py-2 px-3 font-semibold">{bw.batchName}</td>
                                <td className="py-2 px-3 font-mono">
                                  {bw.admissionNumbers.map((a) => `#${a}`).join(', ')}
                                </td>
                                <td className="py-2 px-3 text-right">{bw.totalClasses}</td>
                                <td className="py-2 px-3 text-right">{bw.presentClasses}</td>
                                <td className="py-2 px-3 text-right">{bw.absentClasses}</td>
                                <td className="py-2 px-3 text-right">{bw.leaveClasses}</td>
                                <td className="py-2 px-3 text-right font-bold">
                                  {bw.percentage !== null ? `${bw.percentage}%` : 'Data Not Available'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="np-table-solid overflow-x-auto text-[#14213d]">
                        <div className="px-3.5 py-2.5 border-b border-slate-200 font-bold text-xs text-slate-800">
                          Monthly Attendance Summary
                        </div>
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                            <tr>
                              <th className="py-2 px-3">Month</th>
                              <th className="py-2 px-3 text-right">Classes Held</th>
                              <th className="py-2 px-3 text-right">Present</th>
                              <th className="py-2 px-3 text-right">Absent</th>
                              <th className="py-2 px-3 text-right">Attendance %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {drawerParentReport.attendance.monthlySummary.map((m) => (
                              <tr key={m.monthKey}>
                                <td className="py-2 px-3 font-semibold">{m.monthLabel}</td>
                                <td className="py-2 px-3 text-right">{m.totalClasses}</td>
                                <td className="py-2 px-3 text-right">{m.presentClasses}</td>
                                <td className="py-2 px-3 text-right">{m.absentClasses}</td>
                                <td className="py-2 px-3 text-right font-bold">{m.percentage}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}

              {drawerTab === 'marks' && (
                <div className="space-y-4">
                  <h3 className="text-sm font-extrabold text-white">
                    Examination &amp; Marks Report (Batch-Isolated)
                  </h3>
                  {!drawerParentReport.exams.hasData ? (
                    <div className="np-spatial-inner-card p-6 text-center text-xs text-[#cdd7ff]">
                      Data Not Available
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">
                            Exams Recorded
                          </div>
                          <div className="text-lg font-extrabold text-white">
                            {drawerParentReport.exams.examsRecorded}
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">
                            Average %
                          </div>
                          <div className="text-lg font-extrabold text-sky-300">
                            {drawerParentReport.exams.averagePercentage}%
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">
                            Highest %
                          </div>
                          <div className="text-lg font-extrabold text-emerald-300">
                            {drawerParentReport.exams.highestPercentage}%
                          </div>
                        </div>
                        <div className="np-spatial-inner-card p-3">
                          <div className="text-[10px] font-bold text-[#cdd7ff] uppercase">
                            Best Rank
                          </div>
                          <div className="text-lg font-extrabold text-amber-300">
                            {drawerParentReport.exams.bestRank !== null
                              ? `#${drawerParentReport.exams.bestRank}`
                              : 'Data Not Available'}
                          </div>
                        </div>
                      </div>

                      <div className="np-table-solid overflow-x-auto text-[#14213d]">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                            <tr>
                              <th className="py-2.5 px-3">Exam</th>
                              <th className="py-2.5 px-3">Date</th>
                              <th className="py-2.5 px-3">Batch</th>
                              <th className="py-2.5 px-3">Adm #</th>
                              <th className="py-2.5 px-3">Subject Marks</th>
                              <th className="py-2.5 px-3 text-right">Marks</th>
                              <th className="py-2.5 px-3 text-right">Max</th>
                              <th className="py-2.5 px-3 text-right">%</th>
                              <th className="py-2.5 px-3 text-right">Rank</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {drawerParentReport.exams.records.map((ex, idx) => (
                              <tr key={`${ex.admissionNo}-${ex.examName}-${idx}`}>
                                <td className="py-2.5 px-3 font-semibold">{ex.examName}</td>
                                <td className="py-2.5 px-3">{ex.examDate}</td>
                                <td className="py-2.5 px-3">{ex.batchName}</td>
                                <td className="py-2.5 px-3 font-mono">#{ex.admissionNo}</td>
                                <td className="py-2.5 px-3">
                                  {ex.subjectMarks.length > 0
                                    ? ex.subjectMarks.map((s) => `${s.subject}: ${s.score}`).join(', ')
                                    : 'Data Not Available'}
                                </td>
                                <td className="py-2.5 px-3 text-right">{ex.obtainedMarks}</td>
                                <td className="py-2.5 px-3 text-right">{ex.totalMarks}</td>
                                <td className="py-2.5 px-3 text-right font-bold">{ex.percentage}%</td>
                                <td className="py-2.5 px-3 text-right">
                                  {ex.rank ? `#${ex.rank}` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}

              {drawerTab === 'activity' && (
                <div className="space-y-3">
                  <h3 className="text-sm font-extrabold text-white">Activity Timeline</h3>
                  <div className="np-spatial-inner-card p-5">
                    <div className="border-l-2 border-indigo-300/60 ml-2 pl-5 space-y-4 text-xs">
                      <div>
                        <div className="font-bold text-white">Consolidated Admission Records</div>
                        <div className="text-[11px] text-[#cdd7ff]">
                          {drawerProfile.records.length} admission(s) across {drawerProfile.batches.length} batch(es):{' '}
                          {drawerProfile.batches.join(', ')}
                        </div>
                      </div>
                      <div>
                        <div className="font-bold text-white">Mentor Assignment</div>
                        <div className="text-[11px] text-[#cdd7ff]">
                          {drawerParentReport.assignedMentors.join(', ')}
                        </div>
                      </div>
                      <div>
                        <div className="font-bold text-white">Attendance Summary</div>
                        <div className="text-[11px] text-[#cdd7ff]">
                          {drawerParentReport.attendance.hasData
                            ? `Overall ${drawerParentReport.attendance.overallPercentage}% (${drawerParentReport.attendance.presentClasses}/${drawerParentReport.attendance.totalClasses} classes)`
                            : 'Data Not Available'}
                        </div>
                      </div>
                      <div>
                        <div className="font-bold text-white">Examination Records</div>
                        <div className="text-[11px] text-[#cdd7ff]">
                          {drawerParentReport.exams.hasData
                            ? `${drawerParentReport.exams.examsRecorded} exam(s) recorded · Avg ${drawerParentReport.exams.averagePercentage}%`
                            : 'Data Not Available'}
                        </div>
                      </div>
                      <div>
                        <div className="font-bold text-white">Calling Activity (Admin Only)</div>
                        <div className="text-[11px] text-[#cdd7ff]">
                          {drawerCallingEvents.length} calling event(s) logged across linked admissions
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {drawerTab === 'faculty-notes' && isAdmin && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      Faculty Academic Notes (Admin &amp; Faculty Only)
                    </h3>
                    <span className="np-spatial-pill">
                      {drawerFacultyNotes.length} note(s) · Hidden from Mentors
                    </span>
                  </div>
                  <div className="px-3.5 py-2.5 np-spatial-inner-card text-[11px] text-[#cdd7ff]">
                    Notes written by Faculty members for this student. Only Super Admins can delete faculty notes. Calling Mentors cannot view faculty notes.
                  </div>

                  {currentUser && (
                    <div className="np-spatial-inner-card p-3.5 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        placeholder="Add Admin note to Faculty Notes thread..."
                        value={adminNoteText}
                        onChange={(e) => setAdminNoteText(e.target.value)}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white/95 text-slate-900 text-xs"
                      />
                      <button
                        type="button"
                        disabled={savingAdminNote || !adminNoteText.trim()}
                        onClick={async () => {
                          const targetAdm = inlineAdmNo || drawerProfile.admissionNumbers[0];
                          if (!targetAdm || !adminNoteText.trim()) return;
                          setSavingAdminNote(true);
                          try {
                            await crmDb.addFacultyNoteAsync({
                              student_id: targetAdm,
                              faculty_id: currentUser.id,
                              faculty_name: currentUser.name,
                              note_text: adminNoteText.trim(),
                            });
                            setAdminNoteText('');
                            showToast('success', 'Faculty note added.');
                            onDataMutated?.();
                          } catch (err: any) {
                            showToast('error', err?.message || 'Failed to add note.');
                          } finally {
                            setSavingAdminNote(false);
                          }
                        }}
                        className="np-clay px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {savingAdminNote ? 'Saving...' : 'Add Note'}
                      </button>
                    </div>
                  )}

                  {drawerFacultyNotes.length === 0 ? (
                    <div className="np-spatial-inner-card p-6 text-center text-xs text-[#cdd7ff]">
                      No faculty notes logged for this student yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {drawerFacultyNotes.map((n) => (
                        <div key={n.id} className="np-spatial-inner-card p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-extrabold text-white">{n.faculty_name}</span>
                              <span className="font-mono text-[#cdd7ff]">#{n.student_id}</span>
                              <span className="font-mono text-[#cdd7ff]/80">
                                {formatISTDateTime(n.created_at)}
                              </span>
                            </div>
                            {currentUser?.role === 'SUPER_ADMIN' && (
                              confirmDeleteNoteId === n.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await crmDb.deleteFacultyNoteAsync(n.id, currentUser);
                                        setConfirmDeleteNoteId(null);
                                        showToast('success', 'Faculty note deleted.');
                                        onDataMutated?.();
                                      } catch (err: any) {
                                        showToast('error', err?.message || 'Failed to delete note.');
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] cursor-pointer"
                                  >
                                    Confirm Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteNoteId(null)}
                                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold text-[10px] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteNoteId(n.id)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-300/40 text-rose-100 font-bold text-[10px] cursor-pointer"
                                >
                                  Delete Note
                                </button>
                              )
                            )}
                          </div>
                          <p className="text-xs text-white/95 whitespace-pre-wrap">{n.note_text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {drawerTab === 'history' && isAdmin && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      Student Change History (Admin Only · Immutable)
                    </h3>
                    <span className="np-spatial-pill">
                      {drawerChangeHistory.length} record(s)
                    </span>
                  </div>
                  <div className="px-3.5 py-2.5 np-spatial-inner-card text-[11px] text-[#cdd7ff]">
                    Permanent audit log of Batch Changes, Active &amp; Deactive actions. History records cannot be edited or deleted.
                  </div>
                  <div className="np-table-solid overflow-x-auto">
                    <table className="w-full text-left text-xs text-[#14213d]">
                      <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="py-2.5 px-3">Change Type</th>
                          <th className="py-2.5 px-3">Adm #</th>
                          <th className="py-2.5 px-3">Old Value</th>
                          <th className="py-2.5 px-3">New Value</th>
                          <th className="py-2.5 px-3">Changed By</th>
                          <th className="py-2.5 px-3">Date &amp; Time (IST)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {drawerChangeHistory.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-500">
                              No batch or status changes recorded yet for this student.
                            </td>
                          </tr>
                        ) : (
                          drawerChangeHistory.map((h) => (
                            <tr key={h.id}>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`np-badge text-[10px] ${
                                    h.change_type === 'ACTIVE'
                                      ? 'g'
                                      : h.change_type === 'DEACTIVE'
                                      ? 'r'
                                      : 'y'
                                  }`}
                                >
                                  {h.change_type === 'BATCH_CHANGE'
                                    ? 'Batch Change'
                                    : h.change_type === 'ACTIVE'
                                    ? 'Active'
                                    : 'Deactive'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">#{h.student_id}</td>
                              <td className="py-2.5 px-3 font-medium text-slate-600">{h.old_value}</td>
                              <td className="py-2.5 px-3 font-bold text-slate-900">{h.new_value}</td>
                              <td className="py-2.5 px-3 whitespace-nowrap">{h.changed_by}</td>
                              <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                                {h.changed_at_ist || `${formatISTDateTime(h.changed_at)} IST`}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {previewReports && previewReports.length > 0 && (
        <StudentAcademicReportModal
          reports={previewReports}
          onClose={() => setPreviewReports(null)}
        />
      )}
    </div>
  );
};
