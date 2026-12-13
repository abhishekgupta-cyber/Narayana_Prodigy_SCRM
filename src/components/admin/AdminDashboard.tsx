import React, { useState, useEffect } from 'react';
import {
  Upload,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  ShieldAlert,
  Users,
  CheckCircle2,
  Clock,
  Filter,
  Search,
  Check,
  RefreshCw,
  Sparkles,
  ArrowRight,
  TrendingUp,
  FileCheck,
  Flame,
  UserCheck,
  Building2,
  PhoneCall,
  Layers,
  Send,
  PlusCircle,
  Database,
  BarChart3,
  Calendar,
  ChevronRight,
  FileText,
  SlidersHorizontal,
  History,
  Trash2,
  X,
  Phone,
  Briefcase,
  AlertCircle,
  Eye,
  RotateCcw,
  FileCode2,
  ShieldCheck,
  Tag,
  Bell,
  Loader2,
} from 'lucide-react';
import {
  CallAnalytics,
  Campaign,
  NotificationRulesConfig,
  Student,
  User,
  ExternalLead,
  UploadBatch,
  AuditLog,
  CallLog,
  CrossBatchAnalyticsResult,
  UncertainRecoveryCandidate,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  exportCrossBatchEnrolleesToExcel,
  exportCampaignAllocationReportToExcel,
  generateSampleTemplate,
  parseAttendance,
  parseExamResults,
  parseMasterAdmissions,
  parseExternalLeads,
} from '../../services/excelIngestion';
import { trackClientAudit } from '../../services/auditTracker';
import { UserManagementView } from './UserManagementView';
import { BackupRecoveryCenter } from './BackupRecoveryCenter';
import { MentorTrackingView } from './MentorTrackingView';
import { CallingAnalyticsDashboard } from './CallingAnalyticsDashboard';
import { StudentDirectoryView } from './StudentDirectoryView';
import { UploadCenterView, UploadCenterTab } from './UploadCenterView';
import { AttendanceDashboardView } from './AttendanceDashboardView';
import { ExamAnalysisView } from './ExamAnalysisView';
import { AdminActivityAuditCenter } from './AdminActivityAuditCenter';
import { CallQualityReviewView } from './CallQualityReviewView';
import { ManualReminderRequest } from '../common/NotificationCenter';
import { formatISTDateTime, getTodayCalendarDate, istDay } from '../../services/antiCheat';
import { SpatialModal } from '../common/SpatialModal';

interface AdminDashboardProps {
  currentUser: User;
  initialTab?: string;
  activeSessionId?: string;
  trackedMentorRequest?: { mentorId: string; ts: number } | null;
  onTrackMentor?: (mentorId: string) => void;
  onDirectLogin?: (user: User) => Promise<void>;
  onRequestManualReminder?: (req: Omit<ManualReminderRequest, 'ts'>) => void;
  onOpenPrismaSchema?: () => void;
  onOpenTestRunner?: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  initialTab = 'dashboard',
  activeSessionId,
  trackedMentorRequest,
  onTrackMentor,
  onDirectLogin,
  onRequestManualReminder,
  onOpenPrismaSchema,
  onOpenTestRunner,
}) => {
  const [activeTab, setActiveTab] = useState<string>(initialTab);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (trackedMentorRequest?.mentorId) {
      setSelectedMentorForDeepDive(trackedMentorRequest.mentorId);
      setActiveTab('mentor-tracking');
    }
  }, [trackedMentorRequest?.ts]);

  const [analytics, setAnalytics] = useState<CallAnalytics | null>(null);

  // 1. Directory State
  const [students, setStudents] = useState<Student[]>([]);
  const [directorySearch, setDirectorySearch] = useState('');
  const [directoryBatch, setDirectoryBatch] = useState('ALL');
  const [directoryCourse, setDirectoryCourse] = useState('ALL');
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryLimit, setDirectoryLimit] = useState(50);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [selectedStudentForDetail, setSelectedStudentForDetail] = useState<Student | null>(null);

  // 2. Campaigns & Section 10.3 Universal Bulk Selector
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [isCreateCampaignOpen, setIsCreateCampaignOpen] = useState(false);
  const [newCampaignTitle, setNewCampaignTitle] = useState('');
  const [newCampaignPurpose, setNewCampaignPurpose] = useState('PTM');
  const [newCampaignAssignedDate, setNewCampaignAssignedDate] = useState(getTodayCalendarDate());
  const [newCampaignDueDate, setNewCampaignDueDate] = useState('');
  const [newCampaignOutcomes, setNewCampaignOutcomes] = useState('Will Attend, Cannot Attend, Maybe');
  const [targetMentorIds, setTargetMentorIds] = useState<string[]>([]);

  // Section 10.3 Bulk Selector State
  const [bulkMode, setBulkMode] = useState<'PRESET' | 'RANGE' | 'EXACT_COUNT'>('PRESET');
  const [bulkPreset, setBulkPreset] = useState<number | 'ALL'>(50);
  const [bulkRangeStr, setBulkRangeStr] = useState('1-50');
  const [bulkExactCount, setBulkExactCount] = useState<number>(25);
  const [bulkOnlyUnassigned, setBulkOnlyUnassigned] = useState(false);
  const [bulkSelectedMentors, setBulkSelectedMentors] = useState<string[]>([]);
  const [bulkCallSource, setBulkCallSource] = useState<'Campaign' | 'Batch'>('Campaign');
  const [bulkPriority, setBulkPriority] = useState<'Normal' | 'High' | 'Urgent'>('Normal');
  const [bulkSnapshotToken, setBulkSnapshotToken] = useState<string | null>(null);
  const [bulkPreviewData, setBulkPreviewData] = useState<{
    totalSelected: number;
    sampleRows: Student[];
    skippedAlreadyActive: number;
  } | null>(null);
  const [bulkSuccessMsg, setBulkSuccessMsg] = useState('');

  // 3. Cross-Batch State (Page 3: Strictly 2+ Distinct Batches + Course-Wise Analysis)
  const [crossBatchTab, setCrossBatchTab] = useState<'EXACT_2' | 'THREE_PLUS' | 'COURSE_ANALYSIS' | 'NEEDS_REVIEW'>('EXACT_2');
  const [crossBatchSearch, setCrossBatchSearch] = useState('');
  const [crossBatchData, setCrossBatchData] = useState<CrossBatchAnalyticsResult | null>(null);
  const [uploadUncertainMatches, setUploadUncertainMatches] = useState<UncertainRecoveryCandidate[]>([]);
  const [recoveringUploadAdm, setRecoveringUploadAdm] = useState<string | null>(null);

  // 4. External Leads & Internal Data State (Section 7.5)
  const [leads, setLeads] = useState<ExternalLead[]>([]);
  const [leadsTotal, setLeadsTotal] = useState(0);
  const [leadsSearch, setLeadsSearch] = useState('');
  const [leadsCategoryFilter, setLeadsCategoryFilter] = useState<'ALL' | 'EXTERNAL_LEAD' | 'INTERNAL_DATA'>('ALL');
  const [leadsPage, setLeadsPage] = useState(1);
  const [leadsLimit, setLeadsLimit] = useState(50);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [leadTargetMentor, setLeadTargetMentor] = useState('');

  // 5. Upload Center State (Section 7.1 - 7.6)
  const [uploadCenterSubTab, setUploadCenterSubTab] = useState<UploadCenterTab>('allocation');
  const [uploadBatches, setUploadBatches] = useState<UploadBatch[]>([]);
  const [uploadPreviewModal, setUploadPreviewModal] = useState<{
    title: string;
    previewType?: 'ADMISSIONS' | 'EXAMS' | 'ATTENDANCE' | 'EXTERNAL_LEADS' | 'INTERNAL_DATA';
    totalRows: number;
    sampleRows: any[];
    errorCount: number;
    errors: string[];
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  // Campaign Mentor Allocation & Remark Report Filters
  const [campRepCampaignId, setCampRepCampaignId] = useState<string>('ALL');
  const [campRepMentorId, setCampRepMentorId] = useState<string>('ALL');
  const [campRepBatch, setCampRepBatch] = useState<string>('ALL');
  const [campRepFromDate, setCampRepFromDate] = useState<string>('');
  const [campRepToDate, setCampRepToDate] = useState<string>('');
  const [campRepRemark, setCampRepRemark] = useState<string>('');

  // Mentor Tracking deep-dive selection
  const [selectedMentorForDeepDive, setSelectedMentorForDeepDive] = useState<string>('');

  // Settings & CRM Notification Rules State (Section 12)
  const [settings, setSettings] = useState(crmDb.getSettings());
  const [notifRules, setNotifRules] = useState<NotificationRulesConfig>(crmDb.getNotificationRules());
  const [savingNotifRules, setSavingNotifRules] = useState(false);
  const [runningAutoNotifs, setRunningAutoNotifs] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Inline Admin Notice & Two-Step Confirmation States (No window.alert / window.confirm)
  const [adminNotice, setAdminNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmRollbackBatchId, setConfirmRollbackBatchId] = useState<string | null>(null);
  const [confirmDeleteCampaignId, setConfirmDeleteCampaignId] = useState<string | null>(null);
  const [persistenceMode, setPersistenceMode] = useState<string>('LOCAL_JSON');
  const [dbError, setDbError] = useState<string | null>(null);

  const showAdminNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setAdminNotice({ text, type });
    setTimeout(() => setAdminNotice(null), 4500);
  };

  useEffect(() => {
    void crmDb.getServerHealth().then((h) => {
      if (h?.persistenceMode) setPersistenceMode(h.persistenceMode);
      setDbError(h?.dbError || null);
    });
  }, [activeTab]);

  const refreshAll = () => {
    setAnalytics(crmDb.getAnalytics());
    setCrossBatchData(crmDb.getCrossBatchAnalytics(activeSessionId));
    setCampaigns(crmDb.getCampaigns());
    setUploadBatches(crmDb.getUploadBatches());
    setAuditLogs(crmDb.getAuditLogs(50));
    setSettings(crmDb.getSettings());
    setNotifRules(crmDb.getNotificationRules());

    // Directory
    const dirRes = crmDb.getStudents({
      page: directoryPage,
      limit: directoryLimit,
      search: directorySearch,
      batch: directoryBatch,
      course: directoryCourse,
      userRole: 'SUPER_ADMIN',
    });
    setStudents(dirRes.students);
    setDirectoryTotal(dirRes.total);

    // Leads & Internal Data
    const leadsRes = crmDb.getExternalLeads({
      page: leadsCategoryFilter === 'ALL' ? leadsPage : 1,
      limit: leadsCategoryFilter === 'ALL' ? leadsLimit : 1000,
      search: leadsSearch,
    });
    const filteredLeads =
      leadsCategoryFilter === 'ALL'
        ? leadsRes.leads
        : leadsRes.leads.filter((l) => (l.data_category || 'EXTERNAL_LEAD') === leadsCategoryFilter);
    setLeads(filteredLeads);
    setLeadsTotal(leadsCategoryFilter === 'ALL' ? leadsRes.total : filteredLeads.length);
  };

  useEffect(() => {
    refreshAll();
    const unsubscribe = crmDb.subscribe(() => {
      refreshAll();
    });
    return unsubscribe;
  }, [
    activeTab,
    activeSessionId,
    directoryPage,
    directoryLimit,
    directorySearch,
    directoryBatch,
    directoryCourse,
    leadsPage,
    leadsLimit,
    leadsSearch,
    leadsCategoryFilter,
  ]);

  // Section 10.3 Bulk Preview
  const handleRunBulkPreview = () => {
    try {
      const res = crmDb.previewBulkSelection({
        batch: directoryBatch,
        course: directoryCourse,
        search: directorySearch,
        onlyUnassigned: bulkOnlyUnassigned,
        selectionMode: bulkMode,
        presetCount: bulkPreset,
        rangeString: bulkRangeStr,
        exactCount: bulkExactCount,
        campaignId: selectedCampaignId || undefined,
      });

      setBulkSnapshotToken(res.snapshotToken);
      setBulkPreviewData({
        totalSelected: res.totalSelected,
        sampleRows: res.sampleRows,
        skippedAlreadyActive: res.skippedAlreadyActive,
      });
    } catch (err: any) {
      showAdminNotice(err.message || 'Invalid selection syntax.', 'error');
    }
  };

  // Section 10.3 Bulk Confirm
  const handleConfirmBulkAssignment = () => {
    if (!bulkSnapshotToken) {
      showAdminNotice('Please click "Preview Selection" first.', 'error');
      return;
    }
    if (!selectedCampaignId) {
      showAdminNotice('Please select a target Campaign for this assignment.', 'error');
      return;
    }
    if (bulkSelectedMentors.length === 0) {
      showAdminNotice('Please select at least one mentor to receive assignments.', 'error');
      return;
    }

    try {
      const res = crmDb.confirmBulkAssignment({
        snapshotToken: bulkSnapshotToken,
        campaignId: selectedCampaignId,
        targetMentorIds: bulkSelectedMentors,
        assignedDate: getTodayCalendarDate(),
        callSource: bulkCallSource,
        sourceRecordName:
          bulkCallSource === 'Batch' && directoryBatch !== 'ALL' ? directoryBatch : undefined,
        priority: bulkPriority,
        adminUser: currentUser,
      });

      setBulkSuccessMsg(`Successfully assigned ${res.assignedCount} students across ${bulkSelectedMentors.length} mentors!`);
      setBulkSnapshotToken(null);
      setBulkPreviewData(null);
      setTimeout(() => setBulkSuccessMsg(''), 5000);
      refreshAll();
    } catch (err: any) {
      showAdminNotice(err.message || 'Bulk assignment failed.', 'error');
    }
  };

  // Create Campaign
  const handleCreateCampaign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCampaignTitle.trim()) {
      showAdminNotice('Campaign title is required.', 'error');
      return;
    }
    const outcomesList = newCampaignOutcomes
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

    crmDb.createCampaign({
      title: newCampaignTitle.trim(),
      purpose: newCampaignPurpose,
      assignment_date: newCampaignAssignedDate,
      due_date: newCampaignDueDate || undefined,
      outcome_options: outcomesList,
      target_mentor_ids: targetMentorIds,
    });

    setIsCreateCampaignOpen(false);
    setNewCampaignTitle('');
    showAdminNotice('Campaign created successfully.');
    refreshAll();
  };

  // Rollback Upload Batch (Section 7.6 — supports all 5 upload types)
  const handleRollbackBatch = async (batchId: string) => {
    try {
      const res = await crmDb.rollbackUploadBatchAsync(batchId, currentUser);
      setConfirmRollbackBatchId(null);
      if (res.rolledBackCount === 0 && res.retainedCount === 0 && res.totalRows > 0) {
        showAdminNotice(
          'No records linked to this batch were found to remove (0 removed, 0 retained). Older uploads prior to Batch ID tracking or re-uploads that only updated existing students cannot be auto-deleted by batch.',
          'error'
        );
      } else {
        showAdminNotice(
          `Rollback complete. Removed ${res.rolledBackCount} record(s). Retained ${res.retainedCount} record(s) with call history.`
        );
      }
      refreshAll();
    } catch (err: any) {
      setConfirmRollbackBatchId(null);
      showAdminNotice(err.message || 'Rollback failed.', 'error');
    }
  };

  const mentorsList = crmDb.getMentors();
  const allActiveStaff = crmDb
    .getUsers()
    .filter((u) => u.status !== 'INACTIVE')
    .sort((a, b) => a.name.localeCompare(b.name));
  const allBatches = crmDb.getDistinctBatches();
  const allCourses = Array.from(new Set(crmDb.getAllStudents().map((s) => s.course_name).filter(Boolean)));

  const handleExcelUpload = async (
    type: 'ADMISSIONS' | 'EXAMS' | 'ATTENDANCE' | 'EXTERNAL_LEADS' | 'INTERNAL_DATA',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const activeSessionIdVal = crmDb.getActiveSession().id;
      const batchId = crmDb.createUploadBatchId();

      if (type === 'ADMISSIONS') {
        const res = await parseMasterAdmissions(file, crmDb.getAllStudents(), crmDb.getUsers());
        setUploadPreviewModal({
          title: `Master Admissions Preview (${file.name})`,
          previewType: 'ADMISSIONS',
          totalRows: res.records.length,
          sampleRows: res.records.slice(0, 5),
          errorCount: res.errorCount,
          errors: res.errors,
          onConfirm: async () => {
            const { recovery } = await crmDb.registerAdmissionsBatchAsync(
              res.records,
              file.name,
              batchId
            );
            crmDb.recordUploadBatch({
              id: batchId,
              type: 'ADMISSION',
              session_id: activeSessionIdVal,
              file_name: file.name,
              uploaded_by: currentUser.name,
              total_rows: res.records.length,
              inserted_count: res.successCount,
              updated_count: res.updatedCount,
              unmatched_count: 0,
              error_count: res.errorCount,
              status: res.errorCount > 0 ? 'PARTIAL' : 'SUCCESS',
            });
            setUploadPreviewModal(null);
            const recoveredMsg =
              recovery && recovery.autoRecoveredCount > 0
                ? ` Auto-recovered prior CRM history for ${recovery.autoRecoveredCount} re-added student(s).`
                : '';
            showAdminNotice(`Ingested ${res.records.length} student admissions and synced.${recoveredMsg}`);
            if (recovery?.uncertainMatches && recovery.uncertainMatches.length > 0) {
              setUploadUncertainMatches(recovery.uncertainMatches);
            }
            refreshAll();
          },
        });
      } else if (type === 'EXAMS') {
        const res = await parseExamResults(file);
        setUploadPreviewModal({
          title: `Exam Results Preview (${file.name})`,
          previewType: 'EXAMS',
          totalRows: res.records.length,
          sampleRows: res.records.slice(0, 5),
          errorCount: res.errorCount,
          errors: res.errors,
          onConfirm: () => {
            crmDb.addExamResults(res.records, batchId, file.name);
            crmDb.recordUploadBatch({
              id: batchId,
              type: 'EXAM',
              session_id: activeSessionIdVal,
              file_name: file.name,
              uploaded_by: currentUser.name,
              total_rows: res.records.length,
              inserted_count: res.successCount,
              updated_count: 0,
              unmatched_count: 0,
              error_count: res.errorCount,
              status: res.errorCount > 0 ? 'PARTIAL' : 'SUCCESS',
            });
            setUploadPreviewModal(null);
            showAdminNotice(`Uploaded ${res.records.length} exam results.`);
            refreshAll();
          },
        });
      } else if (type === 'ATTENDANCE') {
        const res = await parseAttendance(file);
        setUploadPreviewModal({
          title: `Attendance Matrix Preview (${file.name})`,
          previewType: 'ATTENDANCE',
          totalRows: res.records.length,
          sampleRows: res.records.slice(0, 5),
          errorCount: res.errorCount,
          errors: res.errors,
          onConfirm: () => {
            crmDb.addAttendanceRecords(res.records, batchId, file.name);
            crmDb.recordUploadBatch({
              id: batchId,
              type: 'ATTENDANCE',
              session_id: activeSessionIdVal,
              file_name: file.name,
              uploaded_by: currentUser.name,
              total_rows: res.records.length,
              inserted_count: res.successCount,
              updated_count: 0,
              unmatched_count: 0,
              error_count: res.errorCount,
              status: res.errorCount > 0 ? 'PARTIAL' : 'SUCCESS',
            });
            setUploadPreviewModal(null);
            showAdminNotice(`Uploaded ${res.records.length} attendance records.`);
            refreshAll();
          },
        });
      } else if (type === 'EXTERNAL_LEADS') {
        const res = await parseExternalLeads(file, 'EXTERNAL_LEAD');
        setUploadPreviewModal({
          title: `External Leads Preview (${file.name})`,
          previewType: 'EXTERNAL_LEADS',
          totalRows: res.records.length,
          sampleRows: res.records.slice(0, 5),
          errorCount: res.errorCount,
          errors: res.errors,
          onConfirm: () => {
            crmDb.addExternalLeadsBatch(res.records, batchId, file.name);
            crmDb.recordUploadBatch({
              id: batchId,
              type: 'LEADS',
              session_id: activeSessionIdVal,
              file_name: file.name,
              uploaded_by: currentUser.name,
              total_rows: res.records.length,
              inserted_count: res.successCount,
              updated_count: 0,
              unmatched_count: 0,
              error_count: res.errorCount,
              status: res.errorCount > 0 ? 'PARTIAL' : 'SUCCESS',
            });
            setUploadPreviewModal(null);
            showAdminNotice(`Imported ${res.records.length} external leads.`);
            refreshAll();
          },
        });
      } else if (type === 'INTERNAL_DATA') {
        const res = await parseExternalLeads(file, 'INTERNAL_DATA');
        setUploadPreviewModal({
          title: `Internal Data Preview (${file.name})`,
          previewType: 'INTERNAL_DATA',
          totalRows: res.records.length,
          sampleRows: res.records.slice(0, 5),
          errorCount: res.errorCount,
          errors: res.errors,
          onConfirm: () => {
            crmDb.addExternalLeadsBatch(res.records, batchId, file.name);
            crmDb.recordUploadBatch({
              id: batchId,
              type: 'INTERNAL_DATA',
              session_id: activeSessionIdVal,
              file_name: file.name,
              uploaded_by: currentUser.name,
              total_rows: res.records.length,
              inserted_count: res.successCount,
              updated_count: 0,
              unmatched_count: 0,
              error_count: res.errorCount,
              status: res.errorCount > 0 ? 'PARTIAL' : 'SUCCESS',
            });
            setUploadPreviewModal(null);
            showAdminNotice(`Imported ${res.records.length} Internal Data records.`);
            refreshAll();
          },
        });
      }
    } catch (err: any) {
      trackClientAudit({
        activityType: 'Upload',
        module: 'Upload Center',
        description: `Failed to parse ${type} file "${file.name}": ${err?.message || 'Invalid format'}`,
        status: 'Failed',
        errorMessage: err?.message || 'Failed to parse Excel/CSV file.',
        fileName: file.name,
        fileType: file.name.toLowerCase().endsWith('.csv') ? 'CSV' : 'Excel',
        fileSize: file.size,
      });
      showAdminNotice(err.message || 'Failed to parse Excel/CSV file.', 'error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {adminNotice && (
        <div
          className={`np-liquid-popover fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl flex items-center gap-2.5 text-xs font-semibold ${
            adminNotice.type === 'error'
              ? 'border-rose-300/60 text-rose-800'
              : 'text-slate-900'
          }`}
        >
          {adminNotice.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-500" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          )}
          <span>{adminNotice.text}</span>
        </div>
      )}
      {/* ========================================================================= */}
      {/* 1. ENTERPRISE CALLING ANALYTICS DASHBOARD                                */}
      {/* ========================================================================= */}
      {activeTab === 'dashboard' && (
        <CallingAnalyticsDashboard
          currentUser={currentUser}
          activeSessionId={activeSessionId}
          onRequestManualReminder={onRequestManualReminder}
        />
      )}

      {/* ========================================================================= */}
      {/* INDEPENDENT MENTOR TRACKING MODULE (Hamburger Menu Module 8)              */}
      {/* ========================================================================= */}
      {activeTab === 'mentor-tracking' && (
        <MentorTrackingView
          initialMentorId={selectedMentorForDeepDive}
          batches={allBatches}
          mentors={mentorsList}
          onSelectStudent={(admNo) => {
            const st = crmDb.getStudentByAdmissionNo(admNo, 'SUPER_ADMIN');
            if (st) setSelectedStudentForDetail(st);
          }}
        />
      )}

      {/* ========================================================================= */}
      {/* 2. STUDENT DIRECTORY (Consolidated Selection & Parent-Safe PDF Reports)   */}
      {/* ========================================================================= */}
      {activeTab === 'students' && (
        <StudentDirectoryView
          currentUser={currentUser}
          activeSessionId={activeSessionId}
          onDataMutated={refreshAll}
        />
      )}

      {/* ========================================================================= */}
      {/* 2B. ADVANCED ATTENDANCE DASHBOARD (Unified Single-Page Operations)        */}
      {/* ========================================================================= */}
      {activeTab === 'attendance' && (
        <AttendanceDashboardView
          currentUser={currentUser}
          activeSessionId={activeSessionId}
          onDataMutated={refreshAll}
        />
      )}

      {/* ========================================================================= */}
      {/* 2C. EXAM ANALYSIS PRO MODULE                                              */}
      {/* ========================================================================= */}
      {activeTab === 'exam-analysis' && (
        <ExamAnalysisView
          currentUser={currentUser}
          activeSessionId={activeSessionId}
          onDataMutated={refreshAll}
        />
      )}

      {/* ========================================================================= */}
      {/* 3. UPLOAD CENTER & SMART CALLING ALLOCATION (Section 7)                   */}
      {/* ========================================================================= */}
      {activeTab === 'upload-center' && (
        <UploadCenterView
          currentUser={currentUser}
          activeSessionId={activeSessionId}
          uploadBatches={uploadBatches}
          uploadPreviewModal={uploadPreviewModal}
          setUploadPreviewModal={setUploadPreviewModal}
          confirmRollbackBatchId={confirmRollbackBatchId}
          setConfirmRollbackBatchId={setConfirmRollbackBatchId}
          onExcelUpload={handleExcelUpload}
          onRollbackBatch={handleRollbackBatch}
          onDataMutated={refreshAll}
          initialSubTab={uploadCenterSubTab}
          onNotice={showAdminNotice}
        />
      )}

      {/* ========================================================================= */}
      {/* 4. CAMPAIGNS & SECTION 10.3 UNIVERSAL BULK SELECTOR                       */}
      {/* ========================================================================= */}
      {activeTab === 'campaigns' && (
        <div className="space-y-6">
          {bulkSuccessMsg && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>{bulkSuccessMsg}</span>
            </div>
          )}

          <div className="np-glass-card rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Campaign Allocation & Universal Bulk Selector (Section 10)
              </h2>
              <p className="text-xs text-slate-500">
                Organize target calling drives (PTM, IOQM, Marks). Select exact index ranges (e.g. "1-50", "60-90") or exact counts.
              </p>
            </div>

            <button
              onClick={() => setIsCreateCampaignOpen(true)}
              className="np-clay-v px-4 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Create New Campaign</span>
            </button>
          </div>

          {/* Section 10.3 Bulk Selector Console */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Universal Range &amp; Exact Count Allocation Engine (Section 10.3)
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-7 gap-4 text-xs">
              {/* Batch Pick */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Batch Filter</label>
                <select
                  value={directoryBatch}
                  onChange={(e) => setDirectoryBatch(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Batches</option>
                  {allBatches.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>

              {/* Course Pick */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Course Filter</label>
                <select
                  value={directoryCourse}
                  onChange={(e) => setDirectoryCourse(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Courses</option>
                  {allCourses.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              {/* Campaign Pick */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Target Campaign</label>
                <select
                  value={selectedCampaignId}
                  onChange={(e) => setSelectedCampaignId(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="">-- Choose Campaign --</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.purpose})
                    </option>
                  ))}
                </select>
              </div>

              {/* Call Source Tag */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Call Source Tag</label>
                <select
                  value={bulkCallSource}
                  onChange={(e) => setBulkCallSource(e.target.value as 'Campaign' | 'Batch')}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="Campaign">Campaign</option>
                  <option value="Batch">Batch</option>
                </select>
              </div>

              {/* Priority */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Priority</label>
                <select
                  value={bulkPriority}
                  onChange={(e) => setBulkPriority(e.target.value as 'Normal' | 'High' | 'Urgent')}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="Normal">Normal</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>

              {/* Selection Mode */}
              <div>
                <label className="block text-slate-700 font-bold mb-1">Selection Syntax</label>
                <select
                  value={bulkMode}
                  onChange={(e) => setBulkMode(e.target.value as any)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="PRESET">Preset Quantities (10, 25, 50, 100, All)</option>
                  <option value="RANGE">Index Range String (e.g. "1-50", "60-90")</option>
                  <option value="EXACT_COUNT">Exact Count N (N &gt;= 1)</option>
                </select>
              </div>

              {/* Syntax Input */}
              <div>
                {bulkMode === 'PRESET' && (
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Preset Amount</label>
                    <select
                      value={bulkPreset}
                      onChange={(e) => setBulkPreset(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                    >
                      <option value={10}>Top 10 Records</option>
                      <option value={25}>Top 25 Records</option>
                      <option value={50}>Top 50 Records</option>
                      <option value={100}>Top 100 Records</option>
                      <option value={250}>Top 250 Records</option>
                      <option value={500}>Top 500 Records</option>
                      <option value="ALL">Select All Matching</option>
                    </select>
                  </div>
                )}

                {bulkMode === 'RANGE' && (
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Index Range (Global #)</label>
                    <input
                      type="text"
                      placeholder="e.g. 1-50 or 60-90 or 1-10, 15, 20-25"
                      value={bulkRangeStr}
                      onChange={(e) => setBulkRangeStr(e.target.value)}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-semibold"
                    />
                  </div>
                )}

                {bulkMode === 'EXACT_COUNT' && (
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Assign Exactly N Calls</label>
                    <input
                      type="number"
                      min="1"
                      value={bulkExactCount}
                      onChange={(e) => setBulkExactCount(Math.max(1, Number(e.target.value)))}
                      className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                    />
                  </div>
                )}
              </div>

              {/* Unassigned Only */}
              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2 cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    checked={bulkOnlyUnassigned}
                    onChange={(e) => setBulkOnlyUnassigned(e.target.checked)}
                    className="rounded text-amber-600 focus:ring-amber-500"
                  />
                  <span className="font-semibold text-slate-800">Only unassigned students</span>
                </label>
                <button
                  type="button"
                  onClick={handleRunBulkPreview}
                  className="np-clay-v w-full py-2 font-bold cursor-pointer"
                >
                  Preview Selection Snapshot
                </button>
              </div>
            </div>

            {/* Target Mentors Multi-Selection (Section 10.3: Split equally) */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-2">
                Distribute To Calling Mentors (Equal Contiguous Split)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-40 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                {mentorsList.map((m) => {
                  const isChecked = bulkSelectedMentors.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center gap-1.5 p-1.5 rounded cursor-pointer border ${
                        isChecked ? 'bg-amber-100 border-amber-300 text-slate-950 font-bold' : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          if (isChecked) {
                            setBulkSelectedMentors(bulkSelectedMentors.filter((id) => id !== m.id));
                          } else {
                            setBulkSelectedMentors([...bulkSelectedMentors, m.id]);
                          }
                        }}
                        className="rounded text-amber-600"
                      />
                      <span className="truncate">{m.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Snapshot Preview Box */}
            {bulkPreviewData && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3 animate-fade-in text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950">
                    Snapshot Ready: {bulkPreviewData.totalSelected} Records Selected
                  </span>
                  {bulkPreviewData.skippedAlreadyActive > 0 && (
                    <span className="text-[11px] font-semibold text-amber-800">
                      ({bulkPreviewData.skippedAlreadyActive} skipped because already active in campaign)
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-700">
                  Sample rows from snapshot:{' '}
                  {bulkPreviewData.sampleRows.map((s) => `${s.user_name} (#${s.admission_no})`).join(', ')}
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    onClick={() => {
                      setBulkSnapshotToken(null);
                      setBulkPreviewData(null);
                    }}
                    className="px-3 py-1.5 border border-slate-300 rounded font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleConfirmBulkAssignment}
                    className="np-clay px-4 py-1.5 font-bold cursor-pointer"
                  >
                    Confirm &amp; Allocate {bulkPreviewData.totalSelected} Calls
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Existing Campaigns Table */}
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/50">
              <h3 className="text-sm font-bold text-slate-900">
                Active &amp; Archived Campaigns
              </h3>
            </div>

            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4">Campaign Title</th>
                    <th className="py-3 px-4">Purpose</th>
                    <th className="py-3 px-4">Assigned Date</th>
                    <th className="py-3 px-4">Due Date</th>
                    <th className="py-3 px-4">Outcome Options</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {campaigns.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-bold text-slate-900">{c.title}</td>
                      <td className="py-3 px-4">
                        <span className="np-badge b text-[10px]">
                          {c.purpose}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600">{c.assignment_date}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">{c.due_date || 'No Deadline'}</td>
                      <td className="py-3 px-4 text-slate-600 truncate max-w-[200px]" title={c.outcome_options?.join(', ')}>
                        {c.outcome_options?.join(', ')}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`np-badge text-[10px] ${
                          c.status === 'ACTIVE' ? 'g' : 'v'
                        }`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {confirmDeleteCampaignId === c.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => {
                                crmDb.deleteCampaign(c.id, currentUser);
                                setConfirmDeleteCampaignId(null);
                                showAdminNotice(`Campaign "${c.title}" archived. Call history preserved.`);
                                refreshAll();
                              }}
                              className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold text-[11px] cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              onClick={() => setConfirmDeleteCampaignId(null)}
                              className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-bold text-[11px] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteCampaignId(c.id)}
                            className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mentor-Wise Campaign Call Allocation & Remark Report */}
          {(() => {
            const allocRep = crmDb.getCampaignAllocationReport({
              campaignId: campRepCampaignId,
              mentorId: campRepMentorId,
              batch: campRepBatch,
              fromDate: campRepFromDate || undefined,
              toDate: campRepToDate || undefined,
              remarkQuery: campRepRemark,
            });

            const hasActiveFilters =
              campRepCampaignId !== 'ALL' ||
              campRepMentorId !== 'ALL' ||
              campRepBatch !== 'ALL' ||
              Boolean(campRepFromDate) ||
              Boolean(campRepToDate) ||
              Boolean(campRepRemark);

            return (
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-amber-600" />
                      <span>Mentor-Wise Campaign Call Allocation &amp; Actual Remark Report</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Inspect which user/mentor received which calls, call completion status, date, and actual mentor remarks by campaign, batch, or remark text.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setCampRepCampaignId('ALL');
                          setCampRepMentorId('ALL');
                          setCampRepBatch('ALL');
                          setCampRepFromDate('');
                          setCampRepToDate('');
                          setCampRepRemark('');
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const campTitle =
                          campRepCampaignId === 'ALL'
                            ? 'All Active Campaigns'
                            : campaigns.find((c) => c.id === campRepCampaignId)?.title || campRepCampaignId;
                        const mentorName =
                          campRepMentorId === 'ALL'
                            ? 'All Staff'
                            : allActiveStaff.find((u) => u.id === campRepMentorId)?.name || campRepMentorId;
                        exportCampaignAllocationReportToExcel(allocRep, {
                          campaignTitle: campTitle,
                          mentorName,
                          batch: campRepBatch,
                          fromDate: campRepFromDate || undefined,
                          toDate: campRepToDate || undefined,
                          remark: campRepRemark || undefined,
                        });
                      }}
                      className="np-clay px-3.5 py-1.5 font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Campaign Allocation Excel</span>
                    </button>
                  </div>
                </div>

                {/* Filters */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Campaign</label>
                    <select
                      value={campRepCampaignId}
                      onChange={(e) => setCampRepCampaignId(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white font-semibold cursor-pointer"
                    >
                      <option value="ALL">All Campaigns ({campaigns.length})</option>
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>{c.title}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Mentor / User</label>
                    <select
                      value={campRepMentorId}
                      onChange={(e) => setCampRepMentorId(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white font-semibold cursor-pointer"
                    >
                      <option value="ALL">All Staff ({allActiveStaff.length})</option>
                      {allActiveStaff.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Batch</label>
                    <select
                      value={campRepBatch}
                      onChange={(e) => setCampRepBatch(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white font-semibold cursor-pointer"
                    >
                      <option value="ALL">All Batches</option>
                      {allBatches.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">From Date (IST)</label>
                    <input
                      type="date"
                      value={campRepFromDate}
                      onChange={(e) => setCampRepFromDate(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">To Date (IST)</label>
                    <input
                      type="date"
                      value={campRepToDate}
                      onChange={(e) => setCampRepToDate(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Select / Search Remark</label>
                    <select
                      value={
                        allocRep.remarkGroups.some(
                          (g) => g.normalizedKey === campRepRemark.trim().toLowerCase()
                        )
                          ? allocRep.remarkGroups.find(
                              (g) => g.normalizedKey === campRepRemark.trim().toLowerCase()
                            )!.displayRemark
                          : ''
                      }
                      onChange={(e) => setCampRepRemark(e.target.value)}
                      className="w-full p-1.5 border border-slate-300 rounded bg-white font-semibold cursor-pointer"
                    >
                      <option value="">All Remarks ({allocRep.remarkGroups.length})</option>
                      {allocRep.remarkGroups.map((g) => (
                        <option key={g.normalizedKey} value={g.displayRemark}>
                          {g.displayRemark} ({g.count})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center font-mono">
                  <div className="np-tile p-2.5">
                    <span className="text-[10px] text-slate-500 block">ASSIGNED CALLS</span>
                    <span className="text-lg font-bold text-slate-900 tabular-nums">{allocRep.totalAssigned}</span>
                  </div>
                  <div className="np-tile np-tile-hot p-2.5">
                    <span className="text-[10px] text-slate-500 block">COMPLETED</span>
                    <span className="text-lg font-bold text-emerald-700 tabular-nums">{allocRep.totalCompleted}</span>
                  </div>
                  <div className="np-tile p-2.5">
                    <span className="text-[10px] text-slate-500 block">PENDING</span>
                    <span className="text-lg font-bold text-amber-700 tabular-nums">{allocRep.totalPending}</span>
                  </div>
                  <div className="np-tile p-2.5">
                    <span className="text-[10px] text-slate-500 block">TOTAL ATTEMPTS</span>
                    <span className="text-lg font-bold text-blue-700 tabular-nums">{allocRep.totalAttempts}</span>
                  </div>
                  <div className="np-tile p-2.5 col-span-2 sm:col-span-1">
                    <span className="text-[10px] text-slate-500 block">UNIQUE CONTACTED</span>
                    <span className="text-lg font-bold text-slate-900 tabular-nums">{allocRep.uniqueStudentsContacted}</span>
                  </div>
                </div>

                {/* Common Remark Grouping */}
                {allocRep.remarkGroups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600 mr-1">Common Remarks:</span>
                    {allocRep.remarkGroups.slice(0, 16).map((grp) => {
                      const active = campRepRemark.trim().toLowerCase() === grp.normalizedKey;
                      return (
                        <button
                          key={grp.normalizedKey}
                          type="button"
                          onClick={() => setCampRepRemark(active ? '' : grp.displayRemark)}
                          className={`np-chip ${active ? 'on' : ''} px-2.5 py-1 text-[11px] font-semibold`}
                        >
                          {grp.displayRemark}{' '}
                          <span className="font-mono font-bold">({grp.count} · {grp.percentage}%)</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Mentor-Wise Breakdown + Allocated Student Detail */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="p-2.5 bg-slate-100 border-b border-slate-200 font-bold text-slate-800">
                      Mentor / User Allocation Split ({allocRep.mentorBreakdown.length})
                    </div>
                    <div className="np-table-solid max-h-72 overflow-y-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                            <th className="py-2 px-2.5">Mentor</th>
                            <th className="py-2 px-2 text-center">Asg</th>
                            <th className="py-2 px-2 text-center">Done</th>
                            <th className="py-2 px-2 text-center">Pend</th>
                            <th className="py-2 px-2 text-center">Att</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {allocRep.mentorBreakdown.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-6 text-center text-slate-400">
                                No mentor allocations match filters.
                              </td>
                            </tr>
                          ) : (
                            allocRep.mentorBreakdown.map((m) => (
                              <tr
                                key={m.mentorId}
                                onClick={() =>
                                  setCampRepMentorId(campRepMentorId === m.mentorId ? 'ALL' : m.mentorId)
                                }
                                className={`cursor-pointer hover:bg-amber-50/50 ${
                                  campRepMentorId === m.mentorId ? 'bg-amber-50 font-bold' : ''
                                }`}
                              >
                                <td className="py-2 px-2.5 text-slate-900">
                                  <div className="font-semibold truncate max-w-[130px]">{m.mentorName}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">Last: {m.lastCallDate}</div>
                                </td>
                                <td className="py-2 px-2 text-center font-mono font-bold">{m.assigned}</td>
                                <td className="py-2 px-2 text-center font-mono text-emerald-700 font-bold">{m.completed}</td>
                                <td className="py-2 px-2 text-center font-mono text-amber-700 font-bold">{m.pending}</td>
                                <td className="py-2 px-2 text-center font-mono text-blue-700 font-bold">{m.attempts}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:col-span-2 border border-slate-200 rounded-xl overflow-hidden">
                    <div className="p-2.5 bg-slate-100 border-b border-slate-200 font-bold text-slate-800 flex items-center justify-between">
                      <span>Allocated Students &amp; Actual Call Remarks ({allocRep.records.length})</span>
                      {campRepRemark && (
                        <button
                          type="button"
                          onClick={() => setCampRepRemark('')}
                          className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                        >
                          Clear Remark ("{campRepRemark}")
                        </button>
                      )}
                    </div>
                    <div className="np-table-solid max-h-72 overflow-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                          <tr className="text-[10px] font-bold uppercase text-slate-600">
                            <th className="py-2 px-2.5">Student &amp; Adm #</th>
                            <th className="py-2 px-2.5">Batch</th>
                            <th className="py-2 px-2.5">Mentor</th>
                            <th className="py-2 px-2.5">Assigned Date</th>
                            <th className="py-2 px-2.5 text-center">Status / Att</th>
                            <th className="py-2 px-2.5">Actual Call Remark</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {allocRep.records.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-slate-400">
                                No allocated campaign calls match selected filters.
                              </td>
                            </tr>
                          ) : (
                            allocRep.records.slice(0, 150).map((r) => (
                              <tr
                                key={r.id}
                                onClick={() => {
                                  const st = crmDb.getStudentByAdmissionNo(r.studentId, 'SUPER_ADMIN');
                                  if (st) setSelectedStudentForDetail(st);
                                }}
                                className="hover:bg-slate-50 cursor-pointer"
                              >
                                <td className="py-2 px-2.5">
                                  <div className="font-bold text-slate-900">{r.studentName}</div>
                                  <div className="font-mono text-[10px] text-slate-500">#{r.studentId} · {r.campaignTitle}</div>
                                </td>
                                <td className="py-2 px-2.5 text-slate-700">{r.batchName}</td>
                                <td className="py-2 px-2.5 font-semibold text-slate-800 whitespace-nowrap">{r.mentorName}</td>
                                <td className="py-2 px-2.5 font-mono text-slate-600 whitespace-nowrap">{r.assignedDate}</td>
                                <td className="py-2 px-2.5 text-center whitespace-nowrap">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      r.completionStatus === 'COMPLETED'
                                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                                    }`}
                                  >
                                    {r.completionStatus} ({r.attemptsCount})
                                  </span>
                                </td>
                                <td className="py-2 px-2.5 text-slate-800 max-w-xs">
                                  {r.latestRemark || <span className="text-slate-400">No remark yet</span>}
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
            );
          })()}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. CROSS-BATCH MULTI-ENROLLMENT CENTER (Page 3 — Strictly 2+ Batches)     */}
      {/* ========================================================================= */}
      {activeTab === 'cross-batch' && crossBatchData && (
        <div className="space-y-5">
          <div className="np-glass-card rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Cross-Batch Multi-Enrollment Center (2+ Distinct Batches)
              </h2>
              <p className="text-xs text-slate-500">
                Shows ONLY consolidated unique students enrolled in 2 or more distinct batches. Single-batch admissions are strictly excluded.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                const cross = crossBatchData.allMultiBatchProfiles.flatMap((p) => p.records);
                exportCrossBatchEnrolleesToExcel(cross, [], crmDb.getActiveSession().name);
              }}
              className="np-clay px-4 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Cross-Batch Excel (3 Sheets)</span>
            </button>
          </div>

          {/* 4 Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="np-tile p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Total Unique Students</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {crossBatchData.totalUniqueStudents}
              </div>
              <div className="text-[10px] text-slate-500">Enrolled in 2+ distinct batches</div>
            </div>
            <div className="np-tile p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Total Admissions</div>
              <div className="text-2xl font-extrabold text-indigo-800 mt-1 tabular-nums">
                {crossBatchData.totalAdmissions}
              </div>
              <div className="text-[10px] text-slate-500">Combined multi-batch admission seats</div>
            </div>
            <button
              type="button"
              onClick={() => setCrossBatchTab('EXACT_2')}
              className={`np-tile p-4 text-left cursor-pointer ${
                crossBatchTab === 'EXACT_2' ? 'ring-2 ring-[#7c5cff]' : ''
              }`}
            >
              <div className="text-[10px] font-bold text-slate-500 uppercase">Exactly 2 Batches</div>
              <div className="text-2xl font-extrabold text-[#7c5cff] mt-1 tabular-nums">
                {crossBatchData.exactlyTwoBatchesCount}
              </div>
              <div className="text-[10px] text-slate-500">Unique students in 2 distinct batches</div>
            </button>
            <button
              type="button"
              onClick={() => setCrossBatchTab('THREE_PLUS')}
              className={`np-tile p-4 text-left cursor-pointer ${
                crossBatchTab === 'THREE_PLUS' ? 'ring-2 ring-[#7c5cff]' : ''
              }`}
            >
              <div className="text-[10px] font-bold text-slate-500 uppercase">3+ Batches</div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {crossBatchData.threeOrMoreBatchesCount}
              </div>
              <div className="text-[10px] text-slate-500">Unique students in 3+ distinct batches</div>
            </button>
          </div>

          {/* Tabs + Search Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="np-liquid-tab-bar inline-flex items-center gap-1.5 text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setCrossBatchTab('EXACT_2')}
                className={`px-4 py-2 font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  crossBatchTab === 'EXACT_2'
                    ? 'np-liquid-tab-on'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Exactly 2 Batches ({crossBatchData.exactlyTwoBatchesCount})
              </button>
              <button
                type="button"
                onClick={() => setCrossBatchTab('THREE_PLUS')}
                className={`px-4 py-2 font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  crossBatchTab === 'THREE_PLUS'
                    ? 'np-liquid-tab-on'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                3+ Batches ({crossBatchData.threeOrMoreBatchesCount})
              </button>
              <button
                type="button"
                onClick={() => setCrossBatchTab('COURSE_ANALYSIS')}
                className={`px-4 py-2 font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  crossBatchTab === 'COURSE_ANALYSIS'
                    ? 'np-liquid-tab-on'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Course-Wise Analysis ({crossBatchData.courseWiseAnalysis.length})
              </button>
              <button
                type="button"
                onClick={() => setCrossBatchTab('NEEDS_REVIEW')}
                className={`px-4 py-2 font-bold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  crossBatchTab === 'NEEDS_REVIEW'
                    ? 'np-liquid-tab-on'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Needs Review (Possible Matches)
              </button>
            </div>

            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={crossBatchSearch}
                onChange={(e) => setCrossBatchSearch(e.target.value)}
                placeholder="Filter by Student ID, name, mobile, batch..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
              />
            </div>
          </div>

          {/* Tab 1 & Tab 2: Exactly 2 Batches / 3+ Batches */}
          {(crossBatchTab === 'EXACT_2' || crossBatchTab === 'THREE_PLUS') && (() => {
            const q = crossBatchSearch.trim().toLowerCase();
            const sourceList =
              crossBatchTab === 'EXACT_2'
                ? crossBatchData.twoBatchProfiles
                : crossBatchData.threePlusProfiles;
            const visibleProfiles = q
              ? sourceList.filter((p) =>
                  `${p.studentId} ${p.studentName} ${p.mobile} ${p.courses.join(' ')} ${p.batches.join(' ')} ${p.mentors.join(' ')} ${p.admissionNumbers.join(' ')}`
                    .toLowerCase()
                    .includes(q)
                )
              : sourceList;

            return (
              <div className="np-glass-card rounded-2xl overflow-hidden">
                <div className="np-table-solid overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                        <th className="py-3 px-4">Student ID / Adm #</th>
                        <th className="py-3 px-4">Student Name</th>
                        <th className="py-3 px-4">Mobile Number</th>
                        <th className="py-3 px-4">Course</th>
                        <th className="py-3 px-4">Batch Names</th>
                        <th className="py-3 px-4 text-right">Distinct Batches</th>
                        <th className="py-3 px-4 text-right">Total Admissions</th>
                        <th className="py-3 px-4">Assigned Mentor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visibleProfiles.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-500">
                            No multi-batch students found matching current filter.
                          </td>
                        </tr>
                      ) : (
                        visibleProfiles.map((p) => (
                          <tr key={p.profileKey} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono font-bold text-slate-900 align-top">
                              <div className="text-[10px] text-indigo-700">{p.studentId}</div>
                              <div className="text-[11px] text-slate-600">
                                {p.admissionNumbers.map((a) => `#${a}`).join(', ')}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-bold text-slate-900 align-top">
                              <div>{p.studentName}</div>
                              <div className="text-[10px] text-slate-500 font-normal">
                                Father: {p.fatherName}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-800 align-top">
                              {p.mobile}
                            </td>
                            <td className="py-3 px-4 text-slate-800 align-top font-semibold">
                              {p.courses.join(', ') || 'General'}
                            </td>
                            <td className="py-3 px-4 align-top">
                              <div className="flex flex-wrap gap-1">
                                {p.batches.map((b) => (
                                  <span key={b} className="np-badge y">
                                    {b}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-extrabold text-[#7c5cff] align-top">
                              {p.distinctBatchCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-slate-800 align-top">
                              {p.totalAdmissions}
                            </td>
                            <td className="py-3 px-4 text-slate-700 font-medium align-top">
                              {p.mentors.length > 0 ? (
                                p.mentors.join(', ')
                              ) : (
                                <span className="text-amber-700 italic">Unmapped</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* Tab 3: Course-Wise Analysis */}
          {crossBatchTab === 'COURSE_ANALYSIS' && (
            <div className="np-glass-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 text-xs text-slate-600">
                Course-wise distribution across multi-batch students (enrolled in 2+ distinct batches). Unique Students counts each student once per course; Total Admissions counts every admission record.
              </div>
              <div className="np-table-solid overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-4">Course Name</th>
                      <th className="py-3 px-4 text-right">Unique Students</th>
                      <th className="py-3 px-4 text-right">Total Admissions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {crossBatchData.courseWiseAnalysis.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-500">
                          No multi-batch course data found.
                        </td>
                      </tr>
                    ) : (
                      crossBatchData.courseWiseAnalysis
                        .filter((r) =>
                          !crossBatchSearch.trim() ||
                          r.courseName.toLowerCase().includes(crossBatchSearch.trim().toLowerCase())
                        )
                        .map((row) => (
                          <tr key={row.courseName} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-bold text-slate-900">{row.courseName}</td>
                            <td className="py-3 px-4 text-right font-mono font-extrabold text-indigo-800">
                              {row.uniqueStudents}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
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

          {/* Tab 4: Needs Review */}
          {crossBatchTab === 'NEEDS_REVIEW' && (() => {
            const candidates = crmDb.getDuplicateCandidates();
            return candidates.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center shadow-2xs">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
                <h3 className="font-bold text-slate-900 text-sm">No Unresolved Admission Clashes</h3>
                <p className="text-xs text-slate-500 mt-1">
                  All consolidated multi-batch student records match cleanly.
                </p>
              </div>
            ) : (
              <div className="np-glass-card rounded-2xl overflow-hidden">
                <div className="np-table-solid overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                        <th className="py-3 px-4">Adm #</th>
                        <th className="py-3 px-4">Student Name</th>
                        <th className="py-3 px-4">Father Name</th>
                        <th className="py-3 px-4">Mobile</th>
                        <th className="py-3 px-4">Batch / Course</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {candidates.map((c) => (
                        <tr key={c.admission_no} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-bold">#{c.admission_no}</td>
                          <td className="py-3 px-4 font-bold">{c.user_name}</td>
                          <td className="py-3 px-4">{c.father_name}</td>
                          <td className="py-3 px-4 font-mono">{c.student_mobile}</td>
                          <td className="py-3 px-4">
                            {c.batch_name} · {c.course_name}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. EXTERNAL LEADS & INTERNAL DATA (Section 7.5)                           */}
      {/* ========================================================================= */}
      {activeTab === 'leads' && (
        <div className="space-y-6">
          <div className="np-glass-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                External Leads &amp; Internal Data Pool ({leadsTotal})
              </h2>
              <p className="text-xs text-slate-500">
                Manage External Leads and Internal Data inquiries separately from Admissions Directory.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="np-liquid-tab-bar inline-flex text-xs">
                <button
                  type="button"
                  onClick={() => setLeadsCategoryFilter('ALL')}
                  className={`px-3 py-1 rounded-xl font-bold cursor-pointer ${
                    leadsCategoryFilter === 'ALL' ? 'np-liquid-tab-on' : 'text-slate-600'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setLeadsCategoryFilter('EXTERNAL_LEAD')}
                  className={`px-3 py-1 rounded-xl font-bold cursor-pointer ${
                    leadsCategoryFilter === 'EXTERNAL_LEAD' ? 'np-liquid-tab-on' : 'text-slate-600'
                  }`}
                >
                  External Leads
                </button>
                <button
                  type="button"
                  onClick={() => setLeadsCategoryFilter('INTERNAL_DATA')}
                  className={`px-3 py-1 rounded-xl font-bold cursor-pointer ${
                    leadsCategoryFilter === 'INTERNAL_DATA' ? 'np-liquid-tab-on' : 'text-slate-600'
                  }`}
                >
                  Internal Data
                </button>
              </div>

              <select
                value={leadTargetMentor}
                onChange={(e) => setLeadTargetMentor(e.target.value)}
                className="p-1.5 border border-slate-300 rounded text-xs bg-white font-semibold"
              >
                <option value="">Assign to Mentor...</option>
                {mentorsList.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>

              <button
                disabled={selectedLeadIds.length === 0 || !leadTargetMentor}
                onClick={() => {
                  const count = selectedLeadIds.length;
                  crmDb.assignExternalLeads(selectedLeadIds, leadTargetMentor);
                  showAdminNotice(`Assigned ${count} records successfully.`);
                  setSelectedLeadIds([]);
                  refreshAll();
                }}
                className="np-clay-v px-3.5 py-1.5 disabled:opacity-50 text-xs font-bold cursor-pointer"
              >
                Assign Selected ({selectedLeadIds.length})
              </button>
            </div>
          </div>

          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={leads.length > 0 && selectedLeadIds.length === leads.length}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedLeadIds(leads.map((l) => l.id));
                          else setSelectedLeadIds([]);
                        }}
                      />
                    </th>
                    <th className="py-3 px-4">Lead / Enquiry Name</th>
                    <th className="py-3 px-4">Contact Phone</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Source List Name</th>
                    <th className="py-3 px-4">Assigned To</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {leads.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No records matching filter. Use Upload Center to ingest External Leads or Internal Data.
                      </td>
                    </tr>
                  ) : (
                    leads.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            checked={selectedLeadIds.includes(l.id)}
                            onChange={() => {
                              if (selectedLeadIds.includes(l.id)) {
                                setSelectedLeadIds(selectedLeadIds.filter((id) => id !== l.id));
                              } else {
                                setSelectedLeadIds([...selectedLeadIds, l.id]);
                              }
                            }}
                          />
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-900">{l.name}</td>
                        <td className="py-3 px-4 font-mono text-slate-800">{l.mobile}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`np-badge text-[10px] ${
                              l.data_category === 'INTERNAL_DATA' ? 'v' : 'y'
                            }`}
                          >
                            {l.data_category === 'INTERNAL_DATA' ? 'Internal Data' : 'External Lead'}
                          </span>
                        </td>
                        <td className="py-3 px-4">{l.source_list}</td>
                        <td className="py-3 px-4 font-semibold text-slate-700">
                          {mentorsList.find((m) => m.id === l.assigned_to)?.name || 'Unassigned'}
                        </td>
                        <td className="py-3 px-4">
                          <span className="np-badge b text-[10px]">
                            {l.status}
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

      {/* ========================================================================= */}
      {/* 7. MENTORS & SETTINGS (Section 4.2 & 12)                                   */}
      {/* ========================================================================= */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <UserManagementView
            currentUser={currentUser}
            onTrackMentor={(mId) => {
              setSelectedMentorForDeepDive(mId);
              setActiveTab('mentor-tracking');
            }}
            onDirectLogin={onDirectLogin}
            onRefreshAll={refreshAll}
          />

          <div className="np-glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Faculty Batch &amp; Student Allotment + Auto-Rotation
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Faculty allotment with Range selection (#From–#To), Quick Count, Equal Split, and Rotation settings now lives inside Upload Center.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setUploadCenterSubTab('faculty-allotment');
                setActiveTab('upload-center');
              }}
              className="np-clay-v inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer self-start sm:self-auto"
            >
              <span>Open Faculty Allotment in Upload Center</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {(onOpenTestRunner || onOpenPrismaSchema) && (
            <div className="np-glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  System Verification &amp; Architecture Utilities
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Admin-only verification tools (Acceptance Tests T1–T23 &amp; Prisma PostgreSQL Schema reference).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {onOpenTestRunner && (
                  <button
                    type="button"
                    onClick={onOpenTestRunner}
                    className="np-clay flex items-center gap-1.5 px-3.5 py-1.5 font-bold cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Run Verification Suite (T1–T23)</span>
                  </button>
                )}
                {onOpenPrismaSchema && (
                  <button
                    type="button"
                    onClick={onOpenPrismaSchema}
                    className="np-clay-v flex items-center gap-1.5 px-3.5 py-1.5 font-bold cursor-pointer"
                  >
                    <FileCode2 className="w-4 h-4" />
                    <span>View Prisma Schema</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Operational Settings */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              System Thresholds & Compliance Settings (Section 12)
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Pending Task Age Window (Days)
                </label>
                <input
                  type="number"
                  min="1"
                  value={settings.pending_after_days}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setSettings({ ...settings, pending_after_days: val });
                    crmDb.updateSettings({ pending_after_days: val }, currentUser);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
                <span className="text-[11px] text-slate-500">Unattempted calls older than N days become Overdue</span>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Instant Submission Latency Threshold (Seconds)
                </label>
                <input
                  type="number"
                  min="5"
                  value={settings.suspicious_seconds}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setSettings({ ...settings, suspicious_seconds: val });
                    crmDb.updateSettings({ suspicious_seconds: val }, currentUser);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
                <span className="text-[11px] text-slate-500">Flag any call submission faster than N seconds</span>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Monthly Relationship Call Interval (Days)
                </label>
                <input
                  type="number"
                  min="7"
                  value={settings.monthly_call_days}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setSettings({ ...settings, monthly_call_days: val });
                    crmDb.updateSettings({ monthly_call_days: val }, currentUser);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
                <span className="text-[11px] text-slate-500">Requires Connected call every N days</span>
              </div>
            </div>
          </div>

          {/* Automatic CRM Notification Rules */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#2463eb]" />
                  <span>CRM Auto-Reminder Notification Rules (In-CRM Portal Only)</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Configure automatic CRM notifications when assigned calls remain pending or mentor callbacks become due/overdue.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={runningAutoNotifs}
                  onClick={async () => {
                    setRunningAutoNotifs(true);
                    try {
                      const res = await crmDb.runAutoNotificationsNowAsync();
                      showAdminNotice(`Auto-reminder sweep complete (${res.createdCount} new CRM reminders sent).`);
                      refreshAll();
                    } catch (err: any) {
                      showAdminNotice(err?.message || 'Auto-reminder run failed.', 'error');
                    } finally {
                      setRunningAutoNotifs(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {runningAutoNotifs ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5 text-[#2463eb]" />}
                  <span>Run Auto-Reminder Check Now</span>
                </button>
                <button
                  type="button"
                  disabled={savingNotifRules}
                  onClick={async () => {
                    setSavingNotifRules(true);
                    try {
                      const updated = await crmDb.updateNotificationRulesAsync(notifRules);
                      setNotifRules(updated);
                      showAdminNotice('CRM Auto-Reminder Rules saved.');
                    } catch (err: any) {
                      showAdminNotice(err?.message || 'Failed to save auto-reminder rules.', 'error');
                    } finally {
                      setSavingNotifRules(false);
                    }
                  }}
                  className="np-clay-v px-3.5 py-1.5 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingNotifRules ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Save Auto-Reminder Rules</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifRules.auto_pending_enabled}
                    onChange={(e) =>
                      setNotifRules({ ...notifRules, auto_pending_enabled: e.target.checked })
                    }
                    className="rounded text-[#2463eb]"
                  />
                  <span>Pending Call Auto-Reminder</span>
                </label>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    Trigger After Pending Hours
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="720"
                    value={notifRules.pending_after_hours}
                    onChange={(e) =>
                      setNotifRules({
                        ...notifRules,
                        pending_after_hours: Math.max(1, Number(e.target.value) || 24),
                      })
                    }
                    className="w-full p-1.5 border border-slate-300 rounded bg-white font-mono font-bold"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifRules.auto_callback_due_soon_enabled}
                    onChange={(e) =>
                      setNotifRules({
                        ...notifRules,
                        auto_callback_due_soon_enabled: e.target.checked,
                      })
                    }
                    className="rounded text-[#2463eb]"
                  />
                  <span>Callback Due-Soon Alert</span>
                </label>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    Lead Time (Minutes Before Due)
                  </label>
                  <input
                    type="number"
                    min="5"
                    max="240"
                    value={notifRules.callback_due_soon_minutes}
                    onChange={(e) =>
                      setNotifRules({
                        ...notifRules,
                        callback_due_soon_minutes: Math.max(5, Number(e.target.value) || 30),
                      })
                    }
                    className="w-full p-1.5 border border-slate-300 rounded bg-white font-mono font-bold"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifRules.auto_callback_overdue_enabled}
                    onChange={(e) =>
                      setNotifRules({
                        ...notifRules,
                        auto_callback_overdue_enabled: e.target.checked,
                      })
                    }
                    className="rounded text-[#2463eb]"
                  />
                  <span>Callback Overdue Alert</span>
                </label>
                <p className="text-[11px] text-slate-500">
                  Notifies the assigned mentor portal immediately once a scheduled callback passes its due timestamp.
                </p>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <span className="block font-bold text-slate-800">Duplicate Suppression Window</span>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    Repeat Suppression (Hours)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="168"
                    value={notifRules.repeat_suppression_hours}
                    onChange={(e) =>
                      setNotifRules({
                        ...notifRules,
                        repeat_suppression_hours: Math.max(1, Number(e.target.value) || 12),
                      })
                    }
                    className="w-full p-1.5 border border-slate-300 rounded bg-white font-mono font-bold"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Cloud Persistence & State Backup Sync Console */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-blue-600" />
                  <span>Cloud Database Status & Backup Sync</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {persistenceMode === 'POSTGRESQL_CLOUD'
                    ? 'Connected to PostgreSQL Cloud Storage (Unlimited Refreshes, Persistent across Render restarts).'
                    : dbError
                    ? `Running on Local JSON Storage (${dbError})`
                    : 'Running on Local JSON Storage. To persist forever on Render Free Tier with unlimited refreshes, set DATABASE_URL (e.g. free Neon.tech PostgreSQL) or use 1-click JSON Backup/Restore below.'}
                </p>
              </div>
              <span
                className={`np-badge text-[10px] self-start sm:self-center ${
                  persistenceMode === 'POSTGRESQL_CLOUD' ? 'g' : 'y'
                }`}
              >
                {persistenceMode === 'POSTGRESQL_CLOUD' ? 'POSTGRESQL CLOUD ACTIVE' : 'LOCAL JSON MODE'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const backup = await crmDb.downloadServerBackup();
                    const jsonStr = JSON.stringify(backup, null, 2);
                    const fileName = `narayana_crm_backup_${getTodayCalendarDate()}.json`;
                    const blob = new Blob([jsonStr], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = fileName;
                    a.click();
                    URL.revokeObjectURL(url);
                    trackClientAudit({
                      activityType: 'Download',
                      module: 'Users & Settings',
                      description: `Exported Full CRM State Backup (${fileName})`,
                      fileName,
                      fileType: 'JSON',
                      fileSize: jsonStr.length,
                      format: 'JSON',
                    });
                    showAdminNotice('Full CRM state backup downloaded.');
                  } catch (err: any) {
                    trackClientAudit({
                      activityType: 'Download',
                      module: 'Users & Settings',
                      description: `Full CRM State Backup export failed`,
                      status: 'Failed',
                      errorMessage: err?.message || 'Backup export failed.',
                      format: 'JSON',
                    });
                    showAdminNotice(err.message || 'Backup export failed.', 'error');
                  }
                }}
                className="np-clay px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Full State Backup (.json)</span>
              </button>

              <label className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold rounded-lg flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                <span>Restore / Sync From Backup (.json)</span>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const text = await file.text();
                      const json = JSON.parse(text);
                      const res = await crmDb.restoreServerBackup(json);
                      showAdminNotice(`Restored backup cleanly (${res.usersCount} staff accounts synced).`);
                      refreshAll();
                    } catch (err: any) {
                      trackClientAudit({
                        activityType: 'Restore',
                        module: 'Users & Settings',
                        description: `Failed to restore CRM backup "${file.name}"`,
                        status: 'Failed',
                        errorMessage: err?.message || 'Invalid backup file.',
                        fileName: file.name,
                        fileType: 'JSON',
                        fileSize: file.size,
                      });
                      showAdminNotice(err.message || 'Invalid backup file.', 'error');
                    }
                  }}
                />
              </label>
            </div>
          </div>

          {/* Seven-Day Rolling Backup, Rollback & Guarded Safe Delete All Data Center (Page 6) */}
          <BackupRecoveryCenter onDataMutated={refreshAll} />
        </div>
      )}

      {/* ========================================================================= */}
      {/* 8. REPORTS & AUDIT -> ADMIN ACTIVITY & AUDIT CENTER                       */}
      {/* ========================================================================= */}
      {activeTab === 'reports' && (
        <AdminActivityAuditCenter
          currentUser={currentUser}
          activeSessionId={activeSessionId}
        />
      )}

      {/* ========================================================================= */}
      {/* 9. CALL QUALITY REVIEW & ADMISSION ESTIMATES                              */}
      {/* ========================================================================= */}
      {activeTab === 'call-quality' && (
        <CallQualityReviewView
          currentUser={currentUser}
          activeSessionId={activeSessionId}
        />
      )}

      {/* ========================================================================= */}
      {/* STUDENT DETAIL MODAL (From Student Directory Click - Spatial UI)          */}
      {/* ========================================================================= */}
      <SpatialModal
        isOpen={Boolean(selectedStudentForDetail)}
        onClose={() => setSelectedStudentForDetail(null)}
        maxWidthClass="max-w-3xl"
        subtitle={
          selectedStudentForDetail
            ? `Full Student Profile · Adm #${selectedStudentForDetail.admission_no}`
            : ''
        }
        title={selectedStudentForDetail?.user_name || ''}
      >
        {selectedStudentForDetail && (
          <div className="space-y-4 text-xs">
            <div className="np-spatial-inner-card grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 font-mono">
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block">PRIMARY MOBILE</span>
                <span className="font-bold text-white">{selectedStudentForDetail.student_mobile}</span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block">FATHER NAME</span>
                <span className="font-bold text-white">{selectedStudentForDetail.father_name}</span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block">BATCH NAME</span>
                <span className="font-bold text-white">{selectedStudentForDetail.batch_name}</span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block">ASSIGNED MENTOR</span>
                <span className="font-bold text-white">{selectedStudentForDetail.mentor_name || 'Unassigned'}</span>
              </div>
            </div>

            {/* Call History Timeline with Preserved Attempt-Level Remarks */}
            <div>
              <h4 className="font-bold text-white mb-2">Call &amp; Conversation Timeline:</h4>
              {(() => {
                const events = crmDb
                  .getAttemptHistoryRows()
                  .filter((e) => e.student_id === selectedStudentForDetail.admission_no && !e.lead_id);
                if (events.length === 0) {
                  return (
                    <div className="np-spatial-inner-card p-4 text-center text-[#cdd7ff]/70">
                      No call logs recorded yet for this student.
                    </div>
                  );
                }
                return (
                  <div className="space-y-2">
                    {events.map((ev) => (
                      <div key={ev.id} className="np-spatial-inner-card p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">
                            {ev.mentor_name} · <span className="font-mono text-[#cdd7ff]">{formatISTDateTime(ev.timestamp_iso)}</span>
                          </span>
                          <span className="np-badge b text-[10px]">
                            {ev.outcome_label} · Attempt #{ev.attempt_number}
                          </span>
                        </div>
                        <div className="text-[#cdd7ff]">"{ev.remark_text}"</div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </SpatialModal>

      {/* Create Campaign Modal (Spatial UI) */}
      <SpatialModal
        isOpen={isCreateCampaignOpen}
        onClose={() => setIsCreateCampaignOpen(false)}
        maxWidthClass="max-w-md"
        subtitle="6 Spatial UI · Outbound Calling Drive"
        title="Create Calling Campaign (Section 10.1)"
      >
        <form onSubmit={handleCreateCampaign} className="space-y-3 text-xs">
          <div>
            <label className="block text-[#cdd7ff] font-bold mb-1">Campaign Title *</label>
            <input
              type="text"
              required
              placeholder="e.g. PTM Attendance Drive"
              value={newCampaignTitle}
              onChange={(e) => setNewCampaignTitle(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-white/95 text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[#cdd7ff] font-bold mb-1">Purpose Category *</label>
            <select
              value={newCampaignPurpose}
              onChange={(e) => setNewCampaignPurpose(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-white/95 text-slate-900 font-bold"
            >
              <option value="PTM">PTM Attendance</option>
              <option value="Marks">Exam Marks Review</option>
              <option value="IOQM">IOQM Stage-1 Performance</option>
              <option value="Fee">Fee Follow-up</option>
              <option value="Routine">Routine Relationship Call</option>
              <option value="Other">Other Operational Drive</option>
            </select>
          </div>

          <div>
            <label className="block text-[#cdd7ff] font-bold mb-1">Outcome Options (Comma-Separated)</label>
            <input
              type="text"
              value={newCampaignOutcomes}
              onChange={(e) => setNewCampaignOutcomes(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-white/95 text-slate-900"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/15">
            <button
              type="button"
              onClick={() => setIsCreateCampaignOpen(false)}
              className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="np-clay px-5 py-2 font-bold cursor-pointer"
            >
              Save Campaign
            </button>
          </div>
        </form>
      </SpatialModal>

      {/* Uncertain Deleted-Student Auto-Recovery Confirmation Modal (Excel Upload) */}
      <SpatialModal
        isOpen={uploadUncertainMatches.length > 0}
        onClose={() => setUploadUncertainMatches([])}
        maxWidthClass="max-w-2xl"
        subtitle="Deleted-Student Auto-Recovery · Admin Confirmation Required"
        title="Possible Prior Backup Matches Detected"
      >
        <div className="space-y-3 text-xs text-white">
          <div className="np-spatial-inner-card p-3 text-[11px] text-[#cdd7ff]">
            One or more newly uploaded admissions matched earlier verified backups by <strong>Name + Father Name + Mobile</strong> with a different Admission No. Confirm which records should inherit prior backup history.
          </div>
          <div className="space-y-2.5 max-h-80 overflow-y-auto">
            {uploadUncertainMatches.map((cand) => (
              <div
                key={`${cand.submittedAdmissionNo}-${cand.matchedBackupId}`}
                className="np-spatial-inner-card p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-white">
                      {cand.submittedStudentName} (Uploaded Adm #{cand.submittedAdmissionNo})
                    </div>
                    <div className="text-[11px] text-[#cdd7ff]">
                      Backup Match: #{cand.matchedStudent.admission_no} ({cand.matchedStudent.batch_name}) · {cand.matchedBackupLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={recoveringUploadAdm === cand.submittedAdmissionNo}
                    onClick={async () => {
                      setRecoveringUploadAdm(cand.submittedAdmissionNo);
                      try {
                        await crmDb.confirmUncertainStudentRecovery({
                          submittedAdmissionNo: cand.submittedAdmissionNo,
                          matchedBackupId: cand.matchedBackupId,
                          matchedBackupAdmissionNo: cand.matchedStudent.admission_no,
                        });
                        setUploadUncertainMatches((prev) =>
                          prev.filter((x) => x.submittedAdmissionNo !== cand.submittedAdmissionNo)
                        );
                        showAdminNotice(
                          `Recovered historical CRM records into #${cand.submittedAdmissionNo}.`
                        );
                        refreshAll();
                      } catch (err: any) {
                        showAdminNotice(err?.message || 'Recovery failed.', 'error');
                      } finally {
                        setRecoveringUploadAdm(null);
                      }
                    }}
                    className="np-clay px-3.5 py-1.5 font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {recoveringUploadAdm === cand.submittedAdmissionNo
                        ? 'Recovering...'
                        : 'Confirm Recovery'}
                    </span>
                  </button>
                </div>
                <div className="text-[10px] font-mono text-emerald-200">
                  Recoverable: {cand.recoverableCounts.callLogs} calls ·{' '}
                  {cand.recoverableCounts.campaignAssignments} calling tasks ·{' '}
                  {cand.recoverableCounts.attendance + cand.recoverableCounts.attendanceLogs} attendance ·{' '}
                  {cand.recoverableCounts.exams + cand.recoverableCounts.examScores} exams
                </div>
              </div>
            ))}
          </div>
        </div>
      </SpatialModal>
    </div>
  );
};
