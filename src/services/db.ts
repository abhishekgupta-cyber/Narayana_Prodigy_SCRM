/**
 * Narayana Prodigy Student Relation Call Management CRM
 * High-Performance Local & In-Memory Database Engine
 * Implements strict RBAC, IST day boundaries, single daily calllog with attempts,
 * stealth anti-cheat latency, 10.3 universal bulk selector, and Section 11 reports.
 */

import {
  AcademicSession,
  ActivityAuditChangeDiff,
  ActivityAuditEvent,
  ActivityAuditType,
  AdmissionPossibilityLevel,
  AdmissionTrendMode,
  AdmissionTrendReportType,
  AdmissionTrendResult,
  AdmissionTrendSeries,
  AdmissionTrendStudentRow,
  AssignCallAnalyticsResult,
  AssignCallMentorSummary,
  AssignCallStudentRow,
  AttendanceAdvancedStatus,
  AttendanceAggregation,
  AttendanceClassSession,
  AttendanceJoinInterval,
  AttendanceOverrideAudit,
  AttendanceRecord,
  AttendanceRulesConfig,
  AttendanceSessionLog,
  AuditLog,
  AuditSharedFile,
  AutoRecoveryReport,
  BackupsOverviewPayload,
  BatchAssignedAnalyticsResult,
  BatchAssignmentHistoryRow,
  BatchMentorDetailRow,
  BatchStatusInfo,
  BatchSummaryRow,
  CallActivity,
  CallAnalytics,
  CallAttempt,
  CallConnectedStatus,
  CallbackScheduleRow,
  CallDisposition,
  CallHistoryEventRow,
  CallLog,
  CallQualityReviewStatus,
  CallQualityRulesConfig,
  CallingAnalyticsKpiDetailItem,
  CallingAnalyticsKpis,
  CallSourceFilter,
  CallSourceType,
  Campaign,
  CampaignAllocationReport,
  CampaignAssignment,
  CancelledCallRecord,
  CompleteCallingReportPayload,
  ConsolidatedStudentProfile,
  CourseWiseAnalysisRow,
  CrmNotification,
  CrossBatchAnalyticsResult,
  DailyCallActivityResult,
  DailyCallStudentDetailRow,
  DashboardDailyCallingReport,
  DeleteAllDataResult,
  ExamCallRecord,
  ExamDefinition,
  ExamResult,
  ExamRulesConfig,
  ExamScoreRecord,
  ExternalLead,
  ImpersonationInfo,
  MentorAdmissionReport,
  MentorCallTrackingResult,
  MentorCallTrackingRow,
  MentorDueFollowupItem,
  MentorStudentCoverageSummary,
  NotConnectedReason,
  NotificationRulesConfig,
  PendingCallStudentRow,
  PendingCallTrendResult,
  PossibleMatch,
  PreDeleteBackupResult,
  RemarkGroupSummary,
  Role,
  Settings,
  SmartAllocationHistoryRow,
  SpokeWithTarget,
  Student,
  Student360Summary,
  StudentAdmissionOverride,
  StudentChangeHistoryEntry,
  StudentChangeType,
  StudentDirectoryResult,
  StudentParentReportData,
  StudentProfile,
  StudentStatus,
  TaskStatus,
  UnifiedCallingReport,
  UploadBatch,
  UploadChange,
  User,
  FacultyNote,
  BatchFacultyAllotment,
  StudentFacultyAllotment,
  AutoRotationConfig,
  FacultyAllotmentHistoryEntry,
} from '../types/crm';
import {
  ClientAuditPayload,
  getActiveSessionActor,
  registerAuditRecorder,
} from './auditTracker';
import {
  auditCallSubmission,
  canOverrideInboundToday,
  formatISTDateTime,
  formatISTTimeOnly,
  getSanitizedRemarkForUser,
  getTodayCalendarDate,
  istDay,
  maskPhoneNumber,
  shiftISTDate,
} from './antiCheat';
import { aggregateAttendance, matchMentorUserByName } from './excelIngestion';
import {
  classifyAttendanceAttendee,
  DEFAULT_ATTENDANCE_RULES,
  evaluateAttendanceScope,
  evaluateJoinIntervals,
  EvaluatedAttendanceBundle,
} from './attendanceEngine';
import {
  buildDefaultExamSeedData,
  DEFAULT_EXAM_RULES,
  round1,
} from './examAnalysisEngine';
import {
  cleanMentorDisplayText,
  computeMentorDueFollowups,
  computeStudentAdmissionEstimate,
  consolidateMentorStudents,
  ConsolidatedMentorStudent,
  DEFAULT_CALL_QUALITY_RULES,
  evaluateCallQualityFlags,
  getMergedQualityRules,
  mapStructuredToDisposition,
  MentorCoverageComputationResult,
  normalizePhoneLast10,
  StudentAdmissionEstimateResult,
} from './callQualityEngine';

const DEFAULT_CRM_USERS: User[] = [
  {
    id: 'usr-admin-1',
    name: 'Abhishek Gupta',
    email: 'abhishekgupta@narayanagroup.com',
    username: 'abhishekgupta',
    role: 'SUPER_ADMIN',
    department: 'Academic Operations',
    designation: 'Director / Super Admin',
    daily_call_goal: 50,
    status: 'ACTIVE',
  },
  {
    id: 'usr-admin-2',
    name: 'Super Admin',
    email: 'admin@narayanagroup.com',
    username: 'admin',
    role: 'SUPER_ADMIN',
    department: 'Academic Operations',
    designation: 'System Administrator',
    daily_call_goal: 50,
    status: 'ACTIVE',
  },
  {
    id: 'usr-faculty-1',
    name: 'Dr. Ramesh Kumar',
    email: 'faculty@narayanagroup.com',
    username: 'faculty',
    role: 'FACULTY',
    department: 'Physics Faculty',
    designation: 'Senior Faculty',
    daily_call_goal: 30,
    status: 'ACTIVE',
  },
  {
    id: 'usr-mentor-1',
    name: 'Rajesh Mentor',
    email: 'mentor@narayanagroup.com',
    username: 'mentor',
    role: 'MENTOR',
    department: 'Senior Academic Mentor',
    designation: 'Academic Mentor',
    daily_call_goal: 40,
    status: 'ACTIVE',
  },
  {
    id: 'usr-mentor-2',
    name: 'Anita Mentor',
    email: 'mentor2@narayanagroup.com',
    username: 'mentor2',
    role: 'MENTOR',
    department: 'Academic Mentor',
    designation: 'Academic Mentor',
    daily_call_goal: 40,
    status: 'ACTIVE',
  },
];

export const DEFAULT_ACADEMIC_SESSIONS: AcademicSession[] = [
  { id: 'session-2025-26', name: '2025-26', start_month: 4, is_active: false },
  { id: 'session-2026-27', name: '2026-27', start_month: 4, is_active: true },
  { id: 'session-2027-28', name: '2027-28', start_month: 4, is_active: false },
];

export const DEFAULT_NOTIFICATION_RULES: NotificationRulesConfig = {
  auto_pending_enabled: true,
  pending_after_hours: 24,
  auto_callback_due_soon_enabled: true,
  callback_due_soon_minutes: 30,
  auto_callback_overdue_enabled: true,
  repeat_suppression_hours: 12,
};

export const DEFAULT_SETTINGS: Settings = {
  pending_after_days: 2,
  suspicious_seconds: 30,
  attendance_leave_rule: 'EXCLUDE',
  dial_prefix: '+91',
  monthly_call_days: 30,
  notification_rules: { ...DEFAULT_NOTIFICATION_RULES },
  attendance_rules: { ...DEFAULT_ATTENDANCE_RULES },
  exam_rules: { ...DEFAULT_EXAM_RULES },
  call_quality_rules: { ...DEFAULT_CALL_QUALITY_RULES },
  batch_statuses: {},
};

class CRMDatabase {
  private users: User[] = [];
  private sessions: AcademicSession[] = [];
  private activeSessionId: string = 'session-2026-27';
  private settings: Settings = { ...DEFAULT_SETTINGS };

  private profiles: StudentProfile[] = [];
  private students: Student[] = []; // Enrollments
  private callLogs: CallLog[] = [];
  private campaigns: Campaign[] = [];
  private campaignAssignments: CampaignAssignment[] = [];
  private externalLeads: ExternalLead[] = [];
  private exams: ExamResult[] = [];
  private examDefinitions: ExamDefinition[] = [];
  private examScores: ExamScoreRecord[] = [];
  private examCallFollowups: ExamCallRecord[] = [];
  private attendance: AttendanceRecord[] = [];
  private attendanceSessions: AttendanceClassSession[] = [];
  private attendanceLogs: AttendanceSessionLog[] = [];
  private attendanceOverrides: AttendanceOverrideAudit[] = [];
  private uploadBatches: UploadBatch[] = [];
  private uploadChanges: UploadChange[] = [];
  private possibleMatches: PossibleMatch[] = [];
  private auditLogs: AuditLog[] = [];
  private activityAuditLogs: ActivityAuditEvent[] = [];
  private auditSharedFiles: AuditSharedFile[] = [];
  private cancelledCalls: CancelledCallRecord[] = [];
  private admissionOverrides: StudentAdmissionOverride[] = [];
  private studentChangeHistory: StudentChangeHistoryEntry[] = [];
  private mentorCoverageByStudent: Record<string, MentorStudentCoverageSummary> = {};
  private mentorDueFollowups: MentorDueFollowupItem[] = [];
  private notifications: CrmNotification[] = [];
  private facultyNotes: FacultyNote[] = [];
  private batchAllotments: BatchFacultyAllotment[] = [];
  private studentAllotments: StudentFacultyAllotment[] = [];
  private facultyAllotmentHistory: FacultyAllotmentHistoryEntry[] = [];
  private autoRotationConfig: AutoRotationConfig = { enabled: true, frequency_months: 1 };
  private localSessionStartedAt: number = 0;

  // Server-authoritative live dialer sessions: key = `${studentId}_${mentorId}`, val = started_at ISO
  private activeSessions: Map<string, { startedAt: string; contactUsed: 'PRIMARY' | 'ALTERNATE' }> = new Map();

  // Snapshot cache for Section 10.3 bulk selection preview (valid 10 mins)
  private selectionSnapshots: Map<string, { admissionNos: string[]; expiresAt: number }> = new Map();

  // Real-time Server & WebSocket Sync State
  private listeners: Set<() => void> = new Set();
  private authToken: string | null =
    typeof localStorage !== 'undefined' ? localStorage.getItem('narayana_crm_auth_token') : null;
  private impersonatedBy: ImpersonationInfo | null = (() => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('narayana_crm_impersonation') : null;
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  })();
  private ws: WebSocket | null = null;
  private wsReconnectTimer: any = null;
  private syncPollTimer: any = null;
  private windowListenersAttached = false;
  private serverVersion = 0;
  private pendingActions = 0;
  private isHydrating = false;
  private lastAutoLinkedCount = 0;

  constructor() {
    this.loadState();
    registerAuditRecorder((payload) => this.recordClientAuditEvent(payload));
  }

  public getLastAutoLinkedCount(): number {
    return this.lastAutoLinkedCount;
  }

  public createUploadBatchId(): string {
    return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.warn('Listener error:', e);
      }
    });
  }

  public hasServerSession(): boolean {
    return Boolean(this.authToken && typeof window !== 'undefined');
  }

  public getAuthToken(): string | null {
    return this.authToken;
  }

  public getImpersonationInfo(): ImpersonationInfo | null {
    return this.impersonatedBy;
  }

  private setImpersonationState(imp: ImpersonationInfo | null) {
    this.impersonatedBy = imp;
    try {
      if (imp) {
        localStorage.setItem('narayana_crm_impersonation', JSON.stringify(imp));
      } else {
        localStorage.removeItem('narayana_crm_impersonation');
      }
    } catch {}
  }

  public async authenticateWithServer(
    usernameOrEmail: string,
    password: string
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      return this.authenticate(usernameOrEmail, password);
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: usernameOrEmail, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token || !data?.user) {
        return {
          success: false,
          error: data?.error || 'Invalid credentials. Please contact your Super Admin.',
        };
      }

      this.authToken = data.token;
      this.setImpersonationState(null);
      try {
        localStorage.setItem('narayana_crm_auth_token', data.token);
        localStorage.setItem('narayana_crm_auth_session', JSON.stringify(data.user));
      } catch {}

      await this.syncFromServer(true);
      this.connectWebSocket();
      return { success: true, user: data.user };
    } catch {
      return {
        success: false,
        error: 'Unable to reach CRM server. Please check your connection and retry.',
      };
    }
  }

  public async restoreServerSession(): Promise<User | null> {
    if (typeof window === 'undefined' || !this.authToken) return null;
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${this.authToken}` },
      });
      if (res.status === 401 || res.status === 403) {
        this.disconnectServerSync();
        return null;
      }
      if (!res.ok) {
        // Render cold-start / 502 / 503: keep cached session and retry silently
        setTimeout(() => {
          if (this.authToken) void this.syncFromServer(true);
        }, 4000);
        try {
          const cached = localStorage.getItem('narayana_crm_auth_session');
          return cached ? JSON.parse(cached) : null;
        } catch {
          return null;
        }
      }
      const data = await res.json();
      this.setImpersonationState(data?.impersonatedBy || null);
      await this.syncFromServer(true);
      this.connectWebSocket();
      return data.user || null;
    } catch {
      // Network offline or server waking up from sleep: keep session active and retry
      setTimeout(() => {
        if (this.authToken) {
          void this.syncFromServer(true);
          this.connectWebSocket();
        }
      }, 4000);
      try {
        const cached = localStorage.getItem('narayana_crm_auth_session');
        return cached ? JSON.parse(cached) : null;
      } catch {
        return null;
      }
    }
  }

  public async directLoginAsUserAsync(
    targetUserId: string
  ): Promise<{ user: User; impersonatedBy: ImpersonationInfo }> {
    if (typeof window === 'undefined' || !this.authToken) {
      throw new Error('Server authentication is required for Direct Login.');
    }
    const res = await fetch('/api/admin/direct-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify({ targetUserId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token || !data?.user) {
      throw new Error(data?.error || 'Direct Login failed.');
    }

    this.authToken = data.token;
    const imp: ImpersonationInfo = data.impersonatedBy;
    this.setImpersonationState(imp || null);
    try {
      localStorage.setItem('narayana_crm_auth_token', data.token);
      localStorage.setItem('narayana_crm_auth_session', JSON.stringify(data.user));
    } catch {}
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.serverVersion = 0;
    await this.syncFromServer(true);
    this.connectWebSocket();
    this.notifyListeners();
    return { user: data.user, impersonatedBy: imp };
  }

  public async returnToAdminAsync(): Promise<{ user: User }> {
    if (typeof window === 'undefined' || !this.authToken) {
      throw new Error('Not authenticated.');
    }
    const res = await fetch('/api/auth/return-to-admin', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.authToken}`,
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token || !data?.user) {
      throw new Error(data?.error || 'Failed to return to Admin session.');
    }

    this.authToken = data.token;
    this.setImpersonationState(null);
    try {
      localStorage.setItem('narayana_crm_auth_token', data.token);
      localStorage.setItem('narayana_crm_auth_session', JSON.stringify(data.user));
    } catch {}
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.serverVersion = 0;
    await this.syncFromServer(true);
    this.connectWebSocket();
    this.notifyListeners();
    return { user: data.user };
  }

  public async syncFromServer(forceFull: boolean = false): Promise<boolean> {
    if (typeof window === 'undefined' || !this.authToken) return false;
    try {
      const url = !forceFull && this.serverVersion > 0
        ? `/api/sync/state?sinceVersion=${this.serverVersion}`
        : '/api/sync/state';
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.authToken}` },
      });
      if (res.status === 401 || res.status === 403) {
        this.disconnectServerSync();
        this.notifyListeners();
        return false;
      }
      if (!res.ok) return false;
      const snap = await res.json();
      this.hydrateFromServerSnapshot(snap);
      return true;
    } catch {
      return false;
    }
  }

  public hydrateFromServerSnapshot(snap: any) {
    if (!snap || snap.unchanged) return;
    this.isHydrating = true;
    try {
      if (typeof snap.version === 'number') this.serverVersion = snap.version;
      if (Array.isArray(snap.users)) {
        this.users = snap.users.map((u: User) => ({ ...u, status: u.status || 'ACTIVE' }));
      }
      if (Array.isArray(snap.sessions)) this.sessions = snap.sessions;
      if (snap.activeSessionId) this.activeSessionId = snap.activeSessionId;
      if (snap.settings) {
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...snap.settings,
          notification_rules: {
            ...DEFAULT_NOTIFICATION_RULES,
            ...(snap.settings?.notification_rules || {}),
          },
          attendance_rules: {
            ...DEFAULT_ATTENDANCE_RULES,
            ...(snap.settings?.attendance_rules || {}),
          },
          exam_rules: {
            ...DEFAULT_EXAM_RULES,
            ...(snap.settings?.exam_rules || {}),
          },
          call_quality_rules: getMergedQualityRules(snap.settings?.call_quality_rules),
        };
        if (this.settings.suspicious_seconds === 15) {
          this.settings.suspicious_seconds = 30;
        }
        if (this.settings.call_quality_rules?.minSeconds === 45) {
          this.settings.call_quality_rules.minSeconds = 30;
        }
      }
      if (Array.isArray(snap.students)) this.students = snap.students;
      if (Array.isArray(snap.callLogs)) this.callLogs = snap.callLogs;
      if (Array.isArray(snap.campaigns)) this.campaigns = snap.campaigns;
      if (Array.isArray(snap.campaignAssignments)) this.campaignAssignments = snap.campaignAssignments;
      if (Array.isArray(snap.externalLeads)) this.externalLeads = snap.externalLeads;
      if (Array.isArray(snap.exams)) this.exams = snap.exams;
      if (Array.isArray(snap.examDefinitions)) this.examDefinitions = snap.examDefinitions;
      if (Array.isArray(snap.examScores)) this.examScores = snap.examScores;
      if (Array.isArray(snap.examCallFollowups)) this.examCallFollowups = snap.examCallFollowups;
      if (Array.isArray(snap.attendance)) this.attendance = snap.attendance;
      if (Array.isArray(snap.attendanceSessions)) this.attendanceSessions = snap.attendanceSessions;
      if (Array.isArray(snap.attendanceLogs)) this.attendanceLogs = snap.attendanceLogs;
      if (Array.isArray(snap.attendanceOverrides)) this.attendanceOverrides = snap.attendanceOverrides;
      if (Array.isArray(snap.uploadBatches)) this.uploadBatches = snap.uploadBatches;
      if (Array.isArray(snap.auditLogs)) this.auditLogs = snap.auditLogs;
      if (Array.isArray(snap.activityAuditLogs)) this.activityAuditLogs = snap.activityAuditLogs;
      if (Array.isArray(snap.auditSharedFiles)) this.auditSharedFiles = snap.auditSharedFiles;
      if (Array.isArray(snap.cancelledCalls)) this.cancelledCalls = snap.cancelledCalls;
      if (Array.isArray(snap.admissionOverrides)) this.admissionOverrides = snap.admissionOverrides;
      if (Array.isArray(snap.studentChangeHistory)) this.studentChangeHistory = snap.studentChangeHistory;
      if (Array.isArray(snap.facultyNotes)) this.facultyNotes = snap.facultyNotes;
      if (Array.isArray(snap.batchAllotments)) this.batchAllotments = snap.batchAllotments;
      if (Array.isArray(snap.studentAllotments)) this.studentAllotments = snap.studentAllotments;
      if (Array.isArray(snap.facultyAllotmentHistory)) this.facultyAllotmentHistory = snap.facultyAllotmentHistory;
      if (snap.autoRotationConfig && typeof snap.autoRotationConfig === 'object') {
        this.autoRotationConfig = snap.autoRotationConfig;
      }
      if (snap.mentorCoverageByStudent && typeof snap.mentorCoverageByStudent === 'object') {
        this.mentorCoverageByStudent = snap.mentorCoverageByStudent;
      }
      if (Array.isArray(snap.mentorDueFollowups)) {
        this.mentorDueFollowups = snap.mentorDueFollowups;
      }
      if (Array.isArray(snap.notifications)) this.notifications = snap.notifications;

      this.saveUsers();
      this.saveSettings();
      this.saveStudents();
      this.saveCalls();
      this.saveCampaigns();
      this.saveAssignments();
      this.saveLeads();
      this.saveExams();
      this.saveExamDefinitions();
      this.saveExamScores();
      this.saveExamCallFollowups();
      this.saveAttendance();
      this.saveAttendanceSessions();
      this.saveAttendanceLogs();
      this.saveAttendanceOverrides();
      this.saveBatches();
      this.saveAudits();
      this.saveActivityAudits();
      this.saveAuditSharedFiles();
      this.saveCancelledCalls();
      this.saveAdmissionOverrides();
      this.saveStudentChangeHistory();
      this.saveFacultyNotes();
      this.saveBatchAllotments();
      this.saveStudentAllotments();
      this.saveFacultyAllotmentHistory();
      this.saveRotationConfig();
      this.saveNotifications();
    } finally {
      this.isHydrating = false;
    }
    this.notifyListeners();
  }

  public connectWebSocket() {
    if (typeof window === 'undefined' || !this.authToken) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(this.authToken)}`;

    try {
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg?.type === 'CRM_STATE_CHANGED') {
            if (this.pendingActions === 0 && (!msg.version || msg.version > this.serverVersion)) {
              void this.syncFromServer();
            }
          }
        } catch {}
      };

      socket.onclose = () => {
        if (this.ws === socket) this.ws = null;
        if (this.authToken) {
          if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
          this.wsReconnectTimer = setTimeout(() => {
            void this.syncFromServer();
            this.connectWebSocket();
          }, 3000);
        }
      };

      socket.onerror = () => {
        try {
          socket.close();
        } catch {}
      };
    } catch {}

    if (!this.syncPollTimer) {
      this.syncPollTimer = setInterval(() => {
        if (this.authToken && this.pendingActions === 0) {
          void this.syncFromServer();
        }
      }, 15000);
    }

    if (!this.windowListenersAttached) {
      this.windowListenersAttached = true;
      window.addEventListener('focus', () => {
        if (this.authToken) void this.syncFromServer();
      });
      window.addEventListener('online', () => {
        if (this.authToken) {
          void this.syncFromServer();
          this.connectWebSocket();
        }
      });
    }
  }

  public async logoutFromServer(): Promise<void> {
    const token = this.authToken;
    const actor = getActiveSessionActor();
    if (typeof window !== 'undefined' && token && typeof fetch !== 'undefined') {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {}
    } else if (actor) {
      const durationMs = this.localSessionStartedAt > 0 ? Math.max(0, Date.now() - this.localSessionStartedAt) : 0;
      this.recordClientAuditEvent({
        activityType: 'Logout',
        module: 'CRM Auth',
        description: `${actor.name} signed out of the CRM`,
        status: 'Success',
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        recordId: actor.id,
        ...(durationMs > 0 ? { filtersUsed: `Session duration: ${Math.max(1, Math.round(durationMs / 1000))}s` } : {}),
      });
      this.localSessionStartedAt = 0;
    }
    this.disconnectServerSync();
  }

  public disconnectServerSync() {
    this.authToken = null;
    this.setImpersonationState(null);
    try {
      localStorage.removeItem('narayana_crm_auth_token');
    } catch {}
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.syncPollTimer) {
      clearInterval(this.syncPollTimer);
      this.syncPollTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  private async pushActionToServer(
    action: string,
    payload: any
  ): Promise<{ ok: boolean; error?: string; data?: any }> {
    if (typeof window === 'undefined' || !this.authToken || this.isHydrating) {
      return { ok: true };
    }
    this.pendingActions += 1;
    try {
      const res = await fetch('/api/actions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({ action, payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (typeof data.version === 'number') {
          this.serverVersion = Math.max(this.serverVersion, data.version);
        }
        return { ok: true, data };
      }
      if (res.status === 401) {
        this.disconnectServerSync();
        this.notifyListeners();
      }
      return { ok: false, error: data?.error || `Server error (${res.status})` };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Unable to reach CRM server.' };
    } finally {
      this.pendingActions = Math.max(0, this.pendingActions - 1);
    }
  }

  public async getServerHealth(): Promise<{
    ok: boolean;
    appVersion?: string;
    persistenceMode?: string;
    dbError?: string | null;
    hostEnvironment?: string;
    githubSyncConfigured?: boolean;
    lastGithubSyncStatus?: { status: 'idle' | 'ok' | 'error' | 'disabled'; message: string; at?: string };
    version?: number;
  }> {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') return { ok: false };
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return { ok: false };
      return await res.json();
    } catch {
      return { ok: false };
    }
  }

  public async triggerCloudSyncNow(): Promise<{
    ok: boolean;
    appVersion?: string;
    version?: number;
    usersCount?: number;
    persistenceMode?: string;
    dbError?: string | null;
    hostEnvironment?: string;
    githubSyncConfigured?: boolean;
    lastGithubSyncStatus?: { status: string; message: string; at?: string };
  }> {
    if (typeof window === 'undefined' || !this.authToken) {
      throw new Error('Not authenticated');
    }
    const res = await fetch('/api/admin/sync-now', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || 'Failed to run cloud & GitHub sync');
    }
    await this.syncFromServer(true);
    return data;
  }

  public async downloadServerBackup(): Promise<any> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/backup-state', {
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to export server backup');
    return data;
  }

  public async exportDefaultUsersCode(): Promise<any[]> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/export-default-users', {
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => []);
    if (!res.ok) throw new Error(data?.error || 'Failed to export defaultUsers.json');
    return data;
  }

  public async restoreServerBackup(backupJson: any): Promise<{ version: number; usersCount: number }> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/restore-state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify(backupJson),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to restore backup');
    await this.syncFromServer(true);
    return data;
  }

  private normalizeBackupsOverview(data: any): BackupsOverviewPayload {
    return {
      ...data,
      ok: Boolean(data?.ok ?? true),
      todayIST: data?.todayIST || '',
      todayWeekday: data?.todayWeekday || 'Monday',
      lastDailyAutoBackupDateIST: data?.lastDailyAutoBackupDateIST ?? null,
      activeRollingCount: Number(data?.activeRollingCount ?? 0),
      totalRollingSlots: 7,
      autoScheduleNote: data?.autoScheduleNote || '',
      rollingSlots: Array.isArray(data?.rollingSlots) ? data.rollingSlots : [],
      permanentPreDeleteBackups: Array.isArray(data?.permanentPreDeleteBackups)
        ? data.permanentPreDeleteBackups
        : [],
      recentBackupLogs: Array.isArray(data?.recentBackupLogs) ? data.recentBackupLogs : [],
    };
  }

  public async getBackupsOverview(): Promise<BackupsOverviewPayload> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/backups', {
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !Array.isArray(data.rollingSlots)) {
      throw new Error(data?.error || 'Failed to fetch 7-day rolling backups');
    }
    return this.normalizeBackupsOverview(data);
  }

  public async runDailyBackupNow(): Promise<{
    ok: boolean;
    backup: any;
    overview: BackupsOverviewPayload;
  }> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/backups/run-daily', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.overview || !Array.isArray(data.overview.rollingSlots)) {
      throw new Error(data?.error || 'Backup creation failed');
    }
    await this.syncFromServer(true);
    return {
      ...data,
      overview: this.normalizeBackupsOverview(data.overview),
    };
  }

  public async downloadVerifiedBackup(backupId: string): Promise<any> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}/download`, {
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to download backup');
    return data;
  }

  public async restoreFromBackupId(
    backupId: string
  ): Promise<{ ok: boolean; version: number; usersCount: number; studentsCount: number }> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify({ confirm: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Restore failed');
    await this.syncFromServer(true);
    return data;
  }

  public async createPreDeleteBackup(): Promise<PreDeleteBackupResult> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/pre-delete-backup', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.authToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Pre-Delete backup creation failed');
    return data;
  }

  public async deleteAllDataSafely(
    preDeleteBackupId: string,
    confirmationText: string
  ): Promise<DeleteAllDataResult> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/delete-all-data', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify({ preDeleteBackupId, confirmationText }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Delete All Data failed');
    await this.syncFromServer(true);
    return data;
  }

  public async confirmUncertainStudentRecovery(params: {
    submittedAdmissionNo: string;
    matchedBackupId: string;
    matchedBackupAdmissionNo: string;
  }): Promise<any> {
    if (typeof window === 'undefined' || !this.authToken) throw new Error('Not authenticated');
    const res = await fetch('/api/admin/recover-student-history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Student recovery failed');
    await this.syncFromServer(true);
    return data;
  }

  public async startCallSessionFromServer(params: {
    studentId: string;
    leadId?: string;
    taskId?: string;
    mentorId: string;
    mentorName: string;
    contactUsed: 'PRIMARY' | 'ALTERNATE';
  }): Promise<{
    unmaskedPrimary: string;
    unmaskedAlternate: string;
    firstInitiatedAt: string;
    elapsedSeconds: number;
    dialLink: string;
  }> {
    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch('/api/calls/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({
          studentId: params.studentId,
          leadId: params.leadId,
          taskId: params.taskId,
          contactUsed: params.contactUsed,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || 'Failed to start call session');
      }
      return await res.json();
    }
    return this.startCallSession(params);
  }

  public async cancelCallSessionAsync(params: {
    studentId: string;
    leadId?: string;
    taskId?: string;
    mentorId?: string;
    mentorName?: string;
    contactUsed?: 'PRIMARY' | 'ALTERNATE';
    status?: 'CANCELLED' | 'UNFINISHED';
    openDurationSec?: number;
    studentName?: string;
    batchOrSource?: string;
    keepalive?: boolean;
  }): Promise<CancelledCallRecord | null> {
    const actor = getActiveSessionActor();
    const mentorId = params.mentorId || actor?.id || '';
    const mentorName = params.mentorName || actor?.name || 'Mentor';
    const sessionKey = params.leadId ? `lead:${params.leadId}_${mentorId}` : `${params.studentId}_${mentorId}`;
    const existingSession = this.activeSessions.get(sessionKey);
    this.activeSessions.delete(sessionKey);

    const status = params.status === 'UNFINISHED' ? 'UNFINISHED' : 'CANCELLED';

    if (typeof window !== 'undefined' && this.authToken && typeof fetch !== 'undefined') {
      try {
        const endpoint = status === 'UNFINISHED' ? '/api/calls/unfinished' : '/api/calls/cancel';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.authToken}`,
          },
          body: JSON.stringify({
            studentId: params.studentId,
            leadId: params.leadId,
            taskId: params.taskId,
            contactUsed: params.contactUsed || existingSession?.contactUsed || 'PRIMARY',
            openDurationSec: params.openDurationSec,
            studentName: params.studentName,
            batchOrSource: params.batchOrSource,
            token: this.authToken,
          }),
          keepalive: Boolean(params.keepalive),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => ({}));
        return data?.cancelledCall || null;
      } catch {
        return null;
      }
    }

    const nowIso = new Date().toISOString();
    const openedAt = existingSession?.startedAt || nowIso;
    const elapsed =
      typeof params.openDurationSec === 'number'
        ? Math.max(0, Math.round(params.openDurationSec))
        : Math.max(0, Math.floor((Date.now() - new Date(openedAt).getTime()) / 1000));
    const lead = params.leadId ? this.externalLeads.find((l) => l.id === params.leadId) : undefined;
    const student = !params.leadId ? this.students.find((s) => s.admission_no === params.studentId) : undefined;
    const record: CancelledCallRecord = {
      id: `canc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mentor_id: mentorId,
      mentor_name: mentorName,
      student_id: params.studentId,
      lead_id: params.leadId,
      student_name: params.studentName || lead?.name || student?.user_name || params.studentId,
      batch_or_source:
        params.batchOrSource ||
        (lead ? lead.source_list || lead.source || 'Outreach Calls' : student?.batch_name || ''),
      task_id: params.taskId,
      status,
      opened_at: openedAt,
      ended_at: nowIso,
      open_duration_sec: elapsed,
      contact_used: params.contactUsed || existingSession?.contactUsed || 'PRIMARY',
    };
    this.cancelledCalls.unshift(record);
    this.saveCancelledCalls();
    this.logAudit({
      user_name: mentorName,
      user_role: 'MENTOR',
      action: status === 'UNFINISHED' ? 'CALL_UNFINISHED' : 'CALL_CANCELLED',
      entity: params.leadId ? 'ExternalLead' : 'Student',
      entity_id: params.studentId,
      meta: { openDurationSec: elapsed, status, taskId: params.taskId },
    });
    this.notifyListeners();
    return record;
  }

  private loadState() {
    try {
      const hasStorage = typeof localStorage !== 'undefined';
      const savedUsers = hasStorage ? localStorage.getItem('narayana_crm_users_v5') : null;
      const savedSessions = hasStorage ? localStorage.getItem('narayana_crm_sessions_v5') : null;
      const savedActiveSession = hasStorage ? localStorage.getItem('narayana_crm_active_session_v5') : null;
      const savedSettings = hasStorage ? localStorage.getItem('narayana_crm_settings_v5') : null;
      const savedStudents = hasStorage ? localStorage.getItem('narayana_crm_students_v5') : null;
      const savedCalls = hasStorage ? localStorage.getItem('narayana_crm_calls_v5') : null;
      const savedCampaigns = hasStorage ? localStorage.getItem('narayana_crm_campaigns_v5') : null;
      const savedAssignments = hasStorage ? localStorage.getItem('narayana_crm_assignments_v5') : null;
      const savedLeads = hasStorage ? localStorage.getItem('narayana_crm_leads_v5') : null;
      const savedExams = hasStorage ? localStorage.getItem('narayana_crm_exams_v5') : null;
      const savedExamDefs = hasStorage ? localStorage.getItem('narayana_crm_exam_defs_v5') : null;
      const savedExamScores = hasStorage ? localStorage.getItem('narayana_crm_exam_scores_v5') : null;
      const savedExamCalls = hasStorage ? localStorage.getItem('narayana_crm_exam_calls_v5') : null;
      const savedAttendance = hasStorage ? localStorage.getItem('narayana_crm_attendance_v5') : null;
      const savedAttSessions = hasStorage ? localStorage.getItem('narayana_crm_att_sessions_v5') : null;
      const savedAttLogs = hasStorage ? localStorage.getItem('narayana_crm_att_logs_v5') : null;
      const savedAttOverrides = hasStorage ? localStorage.getItem('narayana_crm_att_overrides_v5') : null;
      const savedBatches = hasStorage ? localStorage.getItem('narayana_crm_batches_v5') : null;
      const savedAudits = hasStorage ? localStorage.getItem('narayana_crm_audits_v5') : null;
      const savedActivityAudits = hasStorage ? localStorage.getItem('narayana_crm_activity_audits_v1') : null;
      const savedSharedFiles = hasStorage ? localStorage.getItem('narayana_crm_shared_files_v1') : null;
      const savedCancelledCalls = hasStorage ? localStorage.getItem('narayana_crm_cancelled_calls_v1') : null;
      const savedAdmissionOverrides = hasStorage ? localStorage.getItem('narayana_crm_admission_overrides_v1') : null;
      const savedStudentChangeHistory = hasStorage ? localStorage.getItem('narayana_crm_student_change_history_v1') : null;
      const savedNotifications = hasStorage ? localStorage.getItem('narayana_crm_notifications_v5') : null;
      const savedFacultyNotes = hasStorage ? localStorage.getItem('narayana_crm_faculty_notes_v1') : null;
      const savedBatchAllotments = hasStorage ? localStorage.getItem('narayana_crm_batch_allotments_v1') : null;
      const savedStudentAllotments = hasStorage ? localStorage.getItem('narayana_crm_student_allotments_v1') : null;
      const savedFacultyAllotmentHistory = hasStorage ? localStorage.getItem('narayana_crm_faculty_allotment_history_v1') : null;
      const savedRotationConfig = hasStorage ? localStorage.getItem('narayana_crm_rotation_config_v1') : null;

      const rawUsers: User[] = savedUsers ? JSON.parse(savedUsers) : [...DEFAULT_CRM_USERS];
      this.users = rawUsers.map((u) => ({ ...u, status: u.status || 'ACTIVE' }));
      // Ensure at least one faculty user exists
      if (!this.users.some((u) => u.role === 'FACULTY')) {
        this.users.push({
          id: `usr-faculty-${Date.now()}`,
          name: 'Dr. Faculty Member',
          email: 'faculty2@narayanagroup.com',
          role: 'FACULTY',
          department: 'Mathematics Faculty',
          daily_call_goal: 30,
          status: 'ACTIVE',
        });
      }
      this.sessions = savedSessions ? JSON.parse(savedSessions) : [...DEFAULT_ACADEMIC_SESSIONS];
      this.activeSessionId = savedActiveSession || 'session-2026-27';
      const parsedSettings = savedSettings ? JSON.parse(savedSettings) : {};
      this.settings = {
        ...DEFAULT_SETTINGS,
        ...parsedSettings,
        notification_rules: {
          ...DEFAULT_NOTIFICATION_RULES,
          ...(parsedSettings?.notification_rules || {}),
        },
        attendance_rules: {
          ...DEFAULT_ATTENDANCE_RULES,
          ...(parsedSettings?.attendance_rules || {}),
        },
        exam_rules: {
          ...DEFAULT_EXAM_RULES,
          ...(parsedSettings?.exam_rules || {}),
        },
        call_quality_rules: getMergedQualityRules(parsedSettings?.call_quality_rules),
      };
      if (this.settings.suspicious_seconds === 15) {
        this.settings.suspicious_seconds = 30;
      }
      if (this.settings.call_quality_rules?.minSeconds === 45) {
        this.settings.call_quality_rules.minSeconds = 30;
      }

      this.students = savedStudents ? JSON.parse(savedStudents) : [];
      this.callLogs = savedCalls ? JSON.parse(savedCalls) : [...this.getInitialCallLogs()];
      this.campaigns = savedCampaigns ? JSON.parse(savedCampaigns) : [...this.getInitialCampaigns()];
      this.campaignAssignments = savedAssignments ? JSON.parse(savedAssignments) : [...this.getInitialAssignments()];
      this.externalLeads = savedLeads ? JSON.parse(savedLeads) : [...this.getInitialLeads()];
      this.exams = savedExams ? JSON.parse(savedExams) : [];

      if (savedExamDefs !== null) {
        this.examDefinitions = JSON.parse(savedExamDefs);
        this.examScores = savedExamScores ? JSON.parse(savedExamScores) : [];
        this.examCallFollowups = savedExamCalls ? JSON.parse(savedExamCalls) : [];
      } else {
        const seeded = buildDefaultExamSeedData(this.students, this.users, this.activeSessionId);
        this.examDefinitions = seeded.examDefinitions;
        this.examScores = seeded.examScores;
        this.examCallFollowups = seeded.examCallFollowups;
        if (hasStorage) {
          this.saveExamDefinitions();
          this.saveExamScores();
          this.saveExamCallFollowups();
        }
      }

      this.attendance = savedAttendance ? JSON.parse(savedAttendance) : [];
      this.attendanceSessions = savedAttSessions ? JSON.parse(savedAttSessions) : [];
      this.attendanceLogs = savedAttLogs ? JSON.parse(savedAttLogs) : [];
      this.attendanceOverrides = savedAttOverrides ? JSON.parse(savedAttOverrides) : [];
      this.uploadBatches = savedBatches ? JSON.parse(savedBatches) : [];
      this.auditLogs = savedAudits ? JSON.parse(savedAudits) : [];
      this.activityAuditLogs = savedActivityAudits ? JSON.parse(savedActivityAudits) : [];
      this.auditSharedFiles = savedSharedFiles ? JSON.parse(savedSharedFiles) : [];
      this.cancelledCalls = savedCancelledCalls ? JSON.parse(savedCancelledCalls) : [];
      this.admissionOverrides = savedAdmissionOverrides ? JSON.parse(savedAdmissionOverrides) : [];
      this.studentChangeHistory = savedStudentChangeHistory ? JSON.parse(savedStudentChangeHistory) : [];
      this.notifications = savedNotifications ? JSON.parse(savedNotifications) : [];
      this.facultyNotes = savedFacultyNotes ? JSON.parse(savedFacultyNotes) : [];
      this.batchAllotments = savedBatchAllotments ? JSON.parse(savedBatchAllotments) : [];
      this.studentAllotments = savedStudentAllotments ? JSON.parse(savedStudentAllotments) : [];
      this.facultyAllotmentHistory = savedFacultyAllotmentHistory ? JSON.parse(savedFacultyAllotmentHistory) : [];
      this.autoRotationConfig = savedRotationConfig ? JSON.parse(savedRotationConfig) : { enabled: true, frequency_months: 1 };

      // Lock calls from prior days
      const todayIST = getTodayCalendarDate();
      let lockedAny = false;
      this.callLogs.forEach((c) => {
        if (c.calendar_date !== todayIST && !c.is_locked) {
          c.is_locked = true;
          lockedAny = true;
        }
      });
      if (lockedAny) this.saveCalls();
    } catch (e) {
      console.warn('DB Load Error, using seed data:', e);
      this.users = DEFAULT_CRM_USERS.map((u) => ({ ...u, status: u.status || 'ACTIVE' }));
      this.sessions = [...DEFAULT_ACADEMIC_SESSIONS];
      this.activeSessionId = 'session-2026-27';
      this.settings = {
        ...DEFAULT_SETTINGS,
        notification_rules: { ...DEFAULT_NOTIFICATION_RULES },
        attendance_rules: { ...DEFAULT_ATTENDANCE_RULES },
        exam_rules: { ...DEFAULT_EXAM_RULES },
        call_quality_rules: { ...DEFAULT_CALL_QUALITY_RULES },
      };
      this.students = [];
      this.callLogs = [...this.getInitialCallLogs()];
      this.campaigns = [...this.getInitialCampaigns()];
      this.campaignAssignments = [...this.getInitialAssignments()];
      this.externalLeads = [...this.getInitialLeads()];
      const seeded = buildDefaultExamSeedData(this.students, this.users, this.activeSessionId);
      this.examDefinitions = seeded.examDefinitions;
      this.examScores = seeded.examScores;
      this.examCallFollowups = seeded.examCallFollowups;
      this.activityAuditLogs = [];
      this.auditSharedFiles = [];
      this.cancelledCalls = [];
      this.admissionOverrides = [];
      this.studentChangeHistory = [];
      this.notifications = [];
      this.facultyNotes = [];
      this.batchAllotments = [];
      this.studentAllotments = [];
      this.facultyAllotmentHistory = [];
      this.autoRotationConfig = { enabled: true, frequency_months: 1 };
    }
  }

  // --------------------------------------------------------------------------
  // PERSISTENCE HELPERS
  // --------------------------------------------------------------------------
  private saveUsers() {
    try { localStorage.setItem('narayana_crm_users_v5', JSON.stringify(this.users)); } catch {}
  }
  private saveStudents() {
    try { localStorage.setItem('narayana_crm_students_v5', JSON.stringify(this.students)); } catch {}
  }
  private saveCalls() {
    try { localStorage.setItem('narayana_crm_calls_v5', JSON.stringify(this.callLogs)); } catch {}
  }
  private saveCampaigns() {
    try { localStorage.setItem('narayana_crm_campaigns_v5', JSON.stringify(this.campaigns)); } catch {}
  }
  private saveAssignments() {
    try { localStorage.setItem('narayana_crm_assignments_v5', JSON.stringify(this.campaignAssignments)); } catch {}
  }
  private saveLeads() {
    try { localStorage.setItem('narayana_crm_leads_v5', JSON.stringify(this.externalLeads)); } catch {}
  }
  private saveExams() {
    try { localStorage.setItem('narayana_crm_exams_v5', JSON.stringify(this.exams)); } catch {}
  }
  private saveExamDefinitions() {
    try { localStorage.setItem('narayana_crm_exam_defs_v5', JSON.stringify(this.examDefinitions)); } catch {}
  }
  private saveExamScores() {
    try { localStorage.setItem('narayana_crm_exam_scores_v5', JSON.stringify(this.examScores)); } catch {}
  }
  private saveExamCallFollowups() {
    try { localStorage.setItem('narayana_crm_exam_calls_v5', JSON.stringify(this.examCallFollowups)); } catch {}
  }
  private saveAttendance() {
    try { localStorage.setItem('narayana_crm_attendance_v5', JSON.stringify(this.attendance)); } catch {}
  }
  private saveAttendanceSessions() {
    try { localStorage.setItem('narayana_crm_att_sessions_v5', JSON.stringify(this.attendanceSessions)); } catch {}
  }
  private saveAttendanceLogs() {
    try { localStorage.setItem('narayana_crm_att_logs_v5', JSON.stringify(this.attendanceLogs)); } catch {}
  }
  private saveAttendanceOverrides() {
    try { localStorage.setItem('narayana_crm_att_overrides_v5', JSON.stringify(this.attendanceOverrides)); } catch {}
  }
  private saveBatches() {
    try { localStorage.setItem('narayana_crm_batches_v5', JSON.stringify(this.uploadBatches)); } catch {}
  }
  private saveAudits() {
    try { localStorage.setItem('narayana_crm_audits_v5', JSON.stringify(this.auditLogs)); } catch {}
  }
  private saveActivityAudits() {
    try { localStorage.setItem('narayana_crm_activity_audits_v1', JSON.stringify(this.activityAuditLogs)); } catch {}
  }
  private saveAuditSharedFiles() {
    try { localStorage.setItem('narayana_crm_shared_files_v1', JSON.stringify(this.auditSharedFiles)); } catch {}
  }
  private saveCancelledCalls() {
    try { localStorage.setItem('narayana_crm_cancelled_calls_v1', JSON.stringify(this.cancelledCalls)); } catch {}
  }
  private saveAdmissionOverrides() {
    try { localStorage.setItem('narayana_crm_admission_overrides_v1', JSON.stringify(this.admissionOverrides)); } catch {}
  }
  private saveStudentChangeHistory() {
    try { localStorage.setItem('narayana_crm_student_change_history_v1', JSON.stringify(this.studentChangeHistory)); } catch {}
  }
  private saveNotifications() {
    try { localStorage.setItem('narayana_crm_notifications_v5', JSON.stringify(this.notifications)); } catch {}
  }
  private saveSettings() {
    try {
      localStorage.setItem('narayana_crm_settings_v5', JSON.stringify(this.settings));
      localStorage.setItem('narayana_crm_sessions_v5', JSON.stringify(this.sessions));
      localStorage.setItem('narayana_crm_active_session_v5', this.activeSessionId);
    } catch {}
  }

  // --------------------------------------------------------------------------
  // SESSIONS & SETTINGS (Section 5)
  // --------------------------------------------------------------------------
  public getSessions(): AcademicSession[] {
    return this.sessions;
  }

  public getActiveSession(): AcademicSession {
    const s = this.sessions.find((x) => x.id === this.activeSessionId);
    return s || this.sessions[0];
  }

  public setActiveSession(id: string) {
    if (this.sessions.some((s) => s.id === id)) {
      this.activeSessionId = id;
      this.saveSettings();
      this.pushActionToServer('SESSION_SET', { id });
      this.notifyListeners();
    }
  }

  public addSession(name: string): AcademicSession {
    const newSession: AcademicSession = {
      id: `session-${Date.now()}`,
      name: name.trim(),
      start_month: 4,
      is_active: true,
    };
    this.sessions.push(newSession);
    this.saveSettings();
    this.pushActionToServer('SESSION_ADD', { session: newSession });
    this.notifyListeners();
    return newSession;
  }

  public getSettings(): Settings {
    return { ...this.settings };
  }

  public updateSettings(partial: Partial<Settings>, adminUser?: User) {
    this.settings = { ...this.settings, ...partial };
    this.saveSettings();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'Settings',
        entity_id: 'global',
        meta: partial,
      });
    }
    this.pushActionToServer('SETTINGS_UPDATE', { partial });
    this.notifyListeners();
  }

  // --------------------------------------------------------------------------
  // AUDIT LOGGING (Section 12)
  // --------------------------------------------------------------------------
  public logAudit(entry: Omit<AuditLog, 'id' | 'created_at'>) {
    const audit: AuditLog = {
      id: `audit-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      ...entry,
      created_at: new Date().toISOString(),
    };
    this.auditLogs.unshift(audit);
    if (this.auditLogs.length > 5000) {
      this.auditLogs = this.auditLogs.slice(0, 5000);
    }
    this.saveAudits();
  }

  public getAuditLogs(limit: number = 100): AuditLog[] {
    return this.auditLogs.slice(0, limit);
  }

  // --------------------------------------------------------------------------
  // ADMIN ACTIVITY & AUDIT CENTER (Real-time Event Store, RBAC & File Sharing)
  // --------------------------------------------------------------------------
  private makeClientAuditId(activityType: ActivityAuditType): string {
    const prefixMap: Record<string, string> = {
      Login: 'AUTH',
      Logout: 'AUTH',
      'Failed Login': 'AUTH',
      'Password Change': 'SEC',
      'Permission Change': 'SEC',
      'Account Status': 'SEC',
      'Security Alert': 'SEC',
      Upload: 'IMP',
      Import: 'IMP',
      Download: 'FILE',
      Share: 'FILE',
      Replace: 'FILE',
      Delete: 'DEL',
      'Report Generated': 'RPT',
      Restore: 'RST',
    };
    const prefix = prefixMap[activityType] || 'ACT';
    return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  }

  private detectClientEnvironment(): { device: string; browser: string } {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (!ua) return { device: 'Node / Runtime', browser: 'CLI' };
    const device = /Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
      ? 'Windows'
      : /Mac OS X|Macintosh/i.test(ua)
      ? 'macOS'
      : /Linux/i.test(ua)
      ? 'Linux'
      : 'Desktop';
    const browser = /Edg\//i.test(ua)
      ? 'Edge'
      : /OPR\/|Opera/i.test(ua)
      ? 'Opera'
      : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
      ? 'Firefox'
      : /Safari\//i.test(ua)
      ? 'Safari'
      : 'Browser';
    return { device, browser };
  }

  public recordClientAuditEvent(payload: ClientAuditPayload): ActivityAuditEvent {
    const actor = getActiveSessionActor();
    const nowIso = new Date().toISOString();
    const env = this.detectClientEnvironment();
    const id = payload.id || this.makeClientAuditId(payload.activityType);
    const resolvedUserId = payload.userId || actor?.id || 'system';
    const resolvedUserName = payload.userName || actor?.name || 'CRM Operator';
    const resolvedUserRole = payload.userRole || actor?.role || 'SYSTEM';

    const event: ActivityAuditEvent = {
      id,
      timestamp: nowIso,
      userId: resolvedUserId,
      userName: resolvedUserName,
      userRole: resolvedUserRole,
      activityType: payload.activityType,
      module: payload.module || 'CRM',
      description: payload.description,
      status: payload.status === 'Failed' ? 'Failed' : 'Success',
      errorMessage: payload.errorMessage,
      fileName: payload.fileName,
      fileType: payload.fileType,
      fileSize: payload.fileSize,
      recipient: payload.recipient,
      recipientId: payload.recipientId,
      reportName: payload.reportName,
      format: payload.format,
      filtersUsed: payload.filtersUsed,
      downloadHistory: payload.isReportDownload
        ? [
            {
              downloadedBy: resolvedUserName,
              downloadedByRole: resolvedUserRole,
              downloadedAt: nowIso,
            },
          ]
        : undefined,
      totalRecords: payload.totalRecords,
      successfulRecords: payload.successfulRecords,
      failedRecords: payload.failedRecords,
      duplicateRecords: payload.duplicateRecords,
      recordId: payload.recordId,
      fieldName: payload.fieldName,
      previousValue: payload.previousValue,
      newValue: payload.newValue,
      changes: payload.changes,
      device: env.device,
      browser: env.browser,
    };

    if (!this.activityAuditLogs.some((e) => e.id === event.id)) {
      this.activityAuditLogs.unshift(event);
      if (this.activityAuditLogs.length > 5000) {
        this.activityAuditLogs = this.activityAuditLogs.slice(0, 5000);
      }
      this.saveActivityAudits();
    }

    if (this.hasServerSession() && !this.isHydrating) {
      void this.pushActionToServer('AUDIT_CLIENT_EVENT', {
        ...payload,
        id: event.id,
      });
    }

    if (!this.isHydrating) {
      this.notifyListeners();
    }
    return event;
  }

  private recordOfflineOnlyAudit(payload: ClientAuditPayload): void {
    if (this.hasServerSession()) return;
    this.recordClientAuditEvent(payload);
  }

  public getActivityAuditLogs(userRole?: Role): ActivityAuditEvent[] {
    if (userRole && userRole !== 'SUPER_ADMIN') {
      return [];
    }
    return [...this.activityAuditLogs];
  }

  public getAuditSharedFiles(user?: User): AuditSharedFile[] {
    const active = this.auditSharedFiles.filter((f) => !f.deletedAt);
    if (!user || user.role === 'SUPER_ADMIN') {
      return [...active].sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
    }
    return active
      .filter((f) => f.recipientId === user.id || f.sharedById === user.id)
      .sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
  }

  public async shareAuditFileAsync(
    params: {
      fileName: string;
      fileType?: string;
      fileSize?: number;
      sourceModule: string;
      format: 'PDF' | 'Excel' | 'CSV' | 'JSON';
      recipientId: string;
      recipientName?: string;
      note?: string;
      contentText?: string;
    },
    actor: User
  ): Promise<AuditSharedFile> {
    const recipientUser = this.users.find((u) => u.id === params.recipientId);
    const recipientName = recipientUser?.name || params.recipientName || '';
    if (!recipientName) {
      throw new Error('Please choose a valid staff recipient.');
    }

    const nowIso = new Date().toISOString();
    const item: AuditSharedFile = {
      id: `shf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fileName: params.fileName.trim(),
      fileType: params.fileType || params.format,
      fileSize: Math.max(0, Number(params.fileSize ?? (params.contentText ? params.contentText.length : 1024))),
      sourceModule: params.sourceModule || 'Reports & Audit',
      format: params.format,
      sharedById: actor.id,
      sharedByName: actor.name,
      sharedByRole: actor.role,
      recipientId: recipientUser?.id || params.recipientId,
      recipientName,
      note: params.note?.trim() || undefined,
      sharedAt: nowIso,
      contentText: params.contentText,
      downloadCount: 0,
    };

    if (this.hasServerSession()) {
      const res = await this.pushActionToServer('AUDIT_FILE_SHARE', item);
      if (!res.ok) throw new Error(res.error || 'Failed to share file.');
      const saved = res.data?.sharedFile ? { ...item, ...res.data.sharedFile } : item;
      this.auditSharedFiles.unshift(saved);
      this.saveAuditSharedFiles();
      await this.syncFromServer(true);
      return saved;
    }

    this.auditSharedFiles.unshift(item);
    this.saveAuditSharedFiles();
    this.recordClientAuditEvent({
      activityType: 'Share',
      module: item.sourceModule,
      description: `Shared "${item.fileName}" with ${item.recipientName}`,
      status: 'Success',
      recordId: item.id,
      fileName: item.fileName,
      fileType: item.fileType,
      fileSize: item.fileSize,
      format: item.format,
      recipient: item.recipientName,
      recipientId: item.recipientId,
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
    });
    return item;
  }

  public async recordSharedFileDownloadAsync(sharedFileId: string, actor: User): Promise<AuditSharedFile | null> {
    const file = this.auditSharedFiles.find((f) => f.id === sharedFileId && !f.deletedAt);
    if (!file) return null;

    if (this.hasServerSession()) {
      const res = await this.pushActionToServer('AUDIT_FILE_DOWNLOAD', { sharedFileId });
      if (!res.ok) throw new Error(res.error || 'Failed to record file download.');
      const updated = res.data?.sharedFile;
      if (updated) {
        const idx = this.auditSharedFiles.findIndex((f) => f.id === sharedFileId);
        if (idx >= 0) this.auditSharedFiles[idx] = updated;
        this.saveAuditSharedFiles();
      }
      await this.syncFromServer(true);
      return updated || file;
    }

    const nowIso = new Date().toISOString();
    file.downloadCount = (file.downloadCount || 0) + 1;
    file.lastDownloadedBy = actor.name;
    file.lastDownloadedAt = nowIso;
    this.saveAuditSharedFiles();
    this.recordClientAuditEvent({
      activityType: 'Download',
      module: file.sourceModule,
      description: `Downloaded shared file "${file.fileName}" (Shared by ${file.sharedByName})`,
      status: 'Success',
      recordId: file.id,
      fileName: file.fileName,
      fileType: file.fileType,
      fileSize: file.fileSize,
      format: file.format,
      recipient: `${actor.name} (Recipient: ${file.recipientName})`,
      recipientId: file.recipientId,
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
    });
    return file;
  }

  public async replaceAuditSharedFileAsync(
    params: {
      sharedFileId: string;
      fileName: string;
      fileType?: string;
      fileSize?: number;
      contentText?: string;
    },
    actor: User
  ): Promise<AuditSharedFile | null> {
    const file = this.auditSharedFiles.find((f) => f.id === params.sharedFileId && !f.deletedAt);
    if (!file) return null;
    const prevName = file.fileName;

    if (this.hasServerSession()) {
      const res = await this.pushActionToServer('AUDIT_FILE_REPLACE', params);
      if (!res.ok) throw new Error(res.error || 'Failed to replace shared file.');
      await this.syncFromServer(true);
      return res.data?.sharedFile || file;
    }

    file.fileName = params.fileName;
    if (params.fileType) file.fileType = params.fileType;
    if (typeof params.fileSize === 'number') file.fileSize = params.fileSize;
    if (typeof params.contentText === 'string') file.contentText = params.contentText;
    this.saveAuditSharedFiles();
    this.recordClientAuditEvent({
      activityType: 'Replace',
      module: file.sourceModule,
      description: `Replaced shared file "${prevName}" with "${file.fileName}"`,
      status: 'Success',
      recordId: file.id,
      fileName: file.fileName,
      fileType: file.fileType,
      fileSize: file.fileSize,
      format: file.format,
      recipient: file.recipientName,
      fieldName: 'File Name',
      previousValue: prevName,
      newValue: file.fileName,
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
    });
    return file;
  }

  public async deleteAuditSharedFileAsync(sharedFileId: string, actor: User): Promise<void> {
    const file = this.auditSharedFiles.find((f) => f.id === sharedFileId && !f.deletedAt);
    if (!file) return;

    if (this.hasServerSession()) {
      const res = await this.pushActionToServer('AUDIT_FILE_DELETE', { sharedFileId });
      if (!res.ok) throw new Error(res.error || 'Failed to delete shared file.');
      await this.syncFromServer(true);
      return;
    }

    file.deletedAt = new Date().toISOString();
    this.saveAuditSharedFiles();
    this.recordClientAuditEvent({
      activityType: 'Delete',
      module: file.sourceModule,
      description: `Removed shared file "${file.fileName}"`,
      status: 'Success',
      recordId: file.id,
      fileName: file.fileName,
      fileType: file.fileType,
      fileSize: file.fileSize,
      format: file.format,
      recipient: file.recipientName,
      fieldName: 'Shared File Status',
      previousValue: 'ACTIVE',
      newValue: 'DELETED',
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
    });
  }

  // --------------------------------------------------------------------------
  // IDENTITY & ENROLLMENT PROCESSING (D1, D2, D14)
  // --------------------------------------------------------------------------
  private resolveStudentIdentityKey(s: Student): string {
    const explicitId = String(s.student_id || s.profile_id || '').trim();
    if (explicitId) {
      return `id:${explicitId}`;
    }
    const nameKey = (s.user_name || s.student_name || '').trim().toLowerCase();
    const fatherKey = (s.father_name || '').trim().toLowerCase();
    const mobileKey = (s.student_mobile || '').replace(/\D/g, '').slice(-10);
    if (!nameKey && !fatherKey && !mobileKey) {
      return `adm:${String(s.admission_no || '').trim()}`;
    }
    return `${nameKey}|${fatherKey}|${mobileKey}`;
  }

  private processInitialStudents(raw: Student[]): Student[] {
    const compositeMap = new Map<string, Student[]>();

    raw.forEach((s) => {
      const personKey = this.resolveStudentIdentityKey(s);
      if (!compositeMap.has(personKey)) {
        compositeMap.set(personKey, []);
      }
      compositeMap.get(personKey)!.push(s);
    });

    const processed: Student[] = [];
    compositeMap.forEach((group, personKey) => {
      const activeGroup = group.filter((st) => !st.deleted_at);
      const distinctBatches = new Set(
        activeGroup
          .map((st) => String(st.batch_name || st.course_name || 'General').trim())
          .filter(Boolean)
      );
      const isMulti = distinctBatches.size > 1;
      const batches = activeGroup
        .map((st) => `${st.batch_name || st.course_name} (#${st.admission_no})`)
        .join(', ');

      group.forEach((st) => {
        st.is_cross_batch_enrolled = isMulti && !st.deleted_at;
        st.cross_batch_group_key = personKey;
        st.enrolled_batches_summary = isMulti && !st.deleted_at ? batches : undefined;
        if (!st.academic_session_id) {
          st.academic_session_id = 'session-2026-27';
        }
        processed.push(st);
      });
    });

    return processed;
  }

  // --------------------------------------------------------------------------
  // BATCH STATUS & IN-PLACE BATCH MANAGEMENT
  // --------------------------------------------------------------------------
  public getBatchStatuses(): Record<string, 'ACTIVE' | 'INACTIVE'> {
    return { ...(this.settings.batch_statuses || {}) };
  }

  public isBatchActive(batchName: string): boolean {
    const clean = String(batchName || '').trim();
    if (!clean) return true;
    return this.settings.batch_statuses?.[clean] !== 'INACTIVE';
  }

  public getAllBatchesWithStatus(sessionId?: string): BatchStatusInfo[] {
    const targetSession = sessionId || this.activeSessionId;
    const statuses = this.getBatchStatuses();
    const map = new Map<string, { admSet: Set<string>; studentKeys: Set<string> }>();

    this.students.forEach((s) => {
      if (s.deleted_at) return;
      if (targetSession && targetSession !== 'ALL' && s.academic_session_id && s.academic_session_id !== targetSession) {
        return;
      }
      const bName = String(s.batch_name || 'General').trim();
      if (!bName) return;
      if (!map.has(bName)) map.set(bName, { admSet: new Set(), studentKeys: new Set() });
      const entry = map.get(bName)!;
      entry.admSet.add(s.admission_no);
      entry.studentKeys.add(this.resolveDirectoryProfileKey(s));
    });

    Object.keys(statuses).forEach((bName) => {
      if (!map.has(bName)) {
        map.set(bName, { admSet: new Set(), studentKeys: new Set() });
      }
    });

    return Array.from(map.entries())
      .map(([batchName, info]) => ({
        batchName,
        status: statuses[batchName] === 'INACTIVE' ? ('INACTIVE' as const) : ('ACTIVE' as const),
        totalAdmissions: info.admSet.size,
        uniqueStudents: info.studentKeys.size,
      }))
      .sort((a, b) => a.batchName.localeCompare(b.batchName));
  }

  public getActiveBatches(sessionId?: string): string[] {
    return this.getAllBatchesWithStatus(sessionId)
      .filter((b) => b.status === 'ACTIVE')
      .map((b) => b.batchName);
  }

  public async updateBatchStatusAsync(
    batchName: string,
    status: 'ACTIVE' | 'INACTIVE',
    adminUser?: User
  ): Promise<void> {
    const clean = String(batchName || '').trim();
    if (!clean) throw new Error('Batch name is required.');

    const res = await this.pushActionToServer('BATCH_STATUS_UPDATE', {
      batchName: clean,
      status,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to update batch status.');
    }

    if (!this.settings.batch_statuses) this.settings.batch_statuses = {};
    this.settings.batch_statuses[clean] = status;
    this.saveSettings();
    if (adminUser && !this.hasServerSession()) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'BatchStatus',
        entity_id: clean,
        meta: { status },
      });
    }
    this.notifyListeners();
  }

  public async changeStudentBatchAsync(params: {
    admissionNo: string;
    targetBatch: string;
    targetCourse?: string;
    reason?: string;
    adminUser?: User;
  }): Promise<Student> {
    const admNo = String(params.admissionNo || '').trim();
    const targetBatch = String(params.targetBatch || '').trim();
    const targetCourse = params.targetCourse ? String(params.targetCourse).trim() : '';
    const reason = params.reason ? String(params.reason).trim() : '';

    if (!admNo || !targetBatch) {
      throw new Error('Admission number and target active batch are required.');
    }
    if (!this.isBatchActive(targetBatch)) {
      throw new Error(`Target batch "${targetBatch}" is inactive. Activate it before transferring students.`);
    }

    const idx = this.students.findIndex((s) => s.admission_no === admNo && !s.deleted_at);
    if (idx === -1) {
      throw new Error(`Active admission #${admNo} not found.`);
    }

    const current = this.students[idx];
    const fromBatch = current.batch_name || 'General';
    const fromCourse = current.course_name || '';
    if (fromBatch === targetBatch && (!targetCourse || targetCourse === fromCourse)) {
      throw new Error(`Admission #${admNo} is already enrolled in "${targetBatch}".`);
    }

    const res = await this.pushActionToServer('STUDENT_CHANGE_BATCH', {
      admissionNo: admNo,
      targetBatch,
      targetCourse: targetCourse || undefined,
      reason: reason || undefined,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to change student batch.');
    }

    const nowIso = new Date().toISOString();
    const resolvedKey = this.resolveDirectoryProfileKey(current);
    const entry: StudentChangeHistoryEntry = {
      id: `sch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      student_id: admNo,
      profile_key: resolvedKey,
      student_name: current.user_name || admNo,
      change_type: 'BATCH_CHANGE',
      old_value: fromBatch,
      new_value: targetBatch,
      changed_by: params.adminUser?.name || 'Administrator',
      changed_by_id: params.adminUser?.id,
      changed_at: nowIso,
      changed_at_ist: `${formatISTDateTime(nowIso)} IST`,
      ...(reason ? { reason } : {}),
    };

    if (res.data?.student) {
      this.students[idx] = res.data.student;
      if (this.hasServerSession()) {
        await this.syncFromServer(true);
      } else {
        this.studentChangeHistory.unshift(entry);
        this.saveStudentChangeHistory();
      }
    } else {
      const history = Array.isArray(current.batch_history) ? [...current.batch_history] : [];
      history.push({
        fromBatch,
        toBatch: targetBatch,
        ...(fromCourse ? { fromCourse } : {}),
        ...(targetCourse ? { toCourse: targetCourse } : {}),
        changedBy: params.adminUser?.name || 'Administrator',
        changedAt: nowIso,
        ...(reason ? { reason } : {}),
      });
      this.students[idx] = {
        ...current,
        batch_name: targetBatch,
        ...(targetCourse ? { course_name: targetCourse } : {}),
        batch_history: history,
        updated_at: nowIso,
      };
      this.studentChangeHistory.unshift(entry);
      this.saveStudentChangeHistory();
    }

    this.students = this.processInitialStudents(this.students);
    this.saveStudents();
    if (!this.hasServerSession() && params.adminUser) {
      this.logAudit({
        user_name: params.adminUser.name,
        user_role: params.adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'StudentBatchTransfer',
        entity_id: admNo,
        meta: { fromBatch, toBatch: targetBatch, reason },
      });
    }
    this.notifyListeners();
    return this.students.find((s) => s.admission_no === admNo) || this.students[idx];
  }

  public getStudentChangeHistory(
    admissionNumbers: string[],
    profileKey?: string,
    userRole?: Role
  ): StudentChangeHistoryEntry[] {
    if (userRole !== 'SUPER_ADMIN') return [];
    const admSet = new Set(admissionNumbers.map((a) => String(a).trim()).filter(Boolean));
    return this.studentChangeHistory
      .filter((h) => {
        if (profileKey && h.profile_key && h.profile_key === profileKey) return true;
        return admSet.has(String(h.student_id || h.admission_no || '').trim());
      })
      .sort((a, b) => new Date(b.changed_at).getTime() - new Date(a.changed_at).getTime());
  }

  public async updateStudentStatusAsync(params: {
    profileKey?: string;
    admissionNumbers: string[];
    status: StudentStatus;
    reason?: string;
    adminUser?: User;
  }): Promise<{ status: StudentStatus; updatedAdmissionNos: string[] }> {
    const targetStatus: StudentStatus = params.status === 'DEACTIVE' ? 'DEACTIVE' : 'ACTIVE';
    const admList = params.admissionNumbers.map((x) => String(x).trim()).filter(Boolean);
    const reason = params.reason ? String(params.reason).trim() : '';

    const matched = this.students.filter(
      (s) => !s.deleted_at && (admList.includes(s.admission_no) || (params.profileKey && this.resolveDirectoryProfileKey(s) === params.profileKey))
    );
    if (matched.length === 0) {
      throw new Error('Student record not found.');
    }

    const allDeactive = matched.every((s) => s.status === 'DEACTIVE');
    const prevStatus: StudentStatus = allDeactive ? 'DEACTIVE' : 'ACTIVE';
    if (prevStatus === targetStatus) {
      throw new Error(`Student is already ${targetStatus}.`);
    }

    const res = await this.pushActionToServer('STUDENT_STATUS_UPDATE', {
      profileKey: params.profileKey,
      admissionNumbers: admList,
      status: targetStatus,
      reason: reason || undefined,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to update student status.');
    }

    if (this.hasServerSession()) {
      await this.syncFromServer(true);
    } else {
      const nowIso = new Date().toISOString();
      matched.forEach((s) => {
        s.status = targetStatus;
        s.updated_at = nowIso;
      });
      const primary = matched[0];
      const entry: StudentChangeHistoryEntry = {
        id: `sch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        student_id: primary.admission_no,
        profile_key: params.profileKey || this.resolveDirectoryProfileKey(primary),
        student_name: primary.user_name || primary.admission_no,
        change_type: targetStatus as StudentChangeType,
        old_value: prevStatus,
        new_value: targetStatus,
        changed_by: params.adminUser?.name || 'Administrator',
        changed_by_id: params.adminUser?.id,
        changed_at: nowIso,
        changed_at_ist: `${formatISTDateTime(nowIso)} IST`,
        ...(reason ? { reason } : {}),
      };
      this.studentChangeHistory.unshift(entry);
      this.saveStudents();
      this.saveStudentChangeHistory();
      if (params.adminUser) {
        this.logAudit({
          user_name: params.adminUser.name,
          user_role: params.adminUser.role,
          action: 'SETTINGS_CHANGE',
          entity: 'StudentStatus',
          entity_id: primary.admission_no,
          meta: { prevStatus, newStatus: targetStatus, admissionNos: matched.map((m) => m.admission_no), reason },
        });
      }
      this.notifyListeners();
    }

    return {
      status: targetStatus,
      updatedAdmissionNos: matched.map((m) => m.admission_no),
    };
  }

  // --------------------------------------------------------------------------
  // USER / MENTOR MANAGEMENT (4.2)
  // --------------------------------------------------------------------------
  public getUsers(): User[] {
    return this.users;
  }

  public getMentors(): User[] {
    return this.users.filter((u) => u.role === 'MENTOR' && u.status !== 'INACTIVE');
  }

  public getFacultyMembers(): User[] {
    return this.users.filter((u) => u.role === 'FACULTY' && u.status !== 'INACTIVE');
  }

  private autoLinkStudentsForUserLocal(targetUser: User): number {
    if (!targetUser || (targetUser.status || 'ACTIVE') === 'INACTIVE') return 0;
    let linkedCount = 0;
    this.students.forEach((s) => {
      if (s.deleted_at || s.mentor_id) return;
      const candidateName = String(s.mentor_name || s.raw_mentor_name || '').trim();
      if (!candidateName) return;
      const matched = matchMentorUserByName(candidateName, [targetUser]);
      if (matched) {
        s.mentor_id = targetUser.id;
        if (!s.mentor_name) s.mentor_name = candidateName;
        linkedCount++;
      }
    });
    if (linkedCount > 0) {
      this.students = this.processInitialStudents(this.students);
      this.saveStudents();
    }
    return linkedCount;
  }

  public addUser(userData: Omit<User, 'id'>, adminUser?: User): User {
    const emailLower = (userData.email || '').trim().toLowerCase();
    if (emailLower && this.users.some((u) => u.email.toLowerCase() === emailLower)) {
      throw new Error(`A staff account with email "${emailLower}" already exists.`);
    }
    const newUser: User = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...userData,
      email: emailLower,
      username: (userData.username || emailLower).trim().toLowerCase(),
      status: userData.status || 'ACTIVE',
      failed_logins: 0,
      created_at: new Date().toISOString(),
    };
    this.users.push(newUser);
    this.lastAutoLinkedCount = this.autoLinkStudentsForUserLocal(newUser);
    this.saveUsers();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'ASSIGNMENT',
        entity: 'User',
        entity_id: newUser.id,
        meta: {
          name: newUser.name,
          role: newUser.role,
          designation: newUser.department,
          linkedStudentsCount: this.lastAutoLinkedCount,
        },
      });
    }
    this.recordOfflineOnlyAudit({
      activityType: 'Add',
      module: 'Users & Settings',
      description: `Created staff account "${newUser.name}" (${newUser.role})${this.lastAutoLinkedCount > 0 ? ` · Auto-linked ${this.lastAutoLinkedCount} student(s)` : ''}`,
      status: 'Success',
      recordId: newUser.id,
      fieldName: 'User Account',
      previousValue: '—',
      newValue: `${newUser.name} (${newUser.role})`,
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });
    void this.pushActionToServer('USER_ADD', newUser);
    this.notifyListeners();
    return newUser;
  }

  public async addUserAsync(userData: Omit<User, 'id'>, adminUser?: User): Promise<User> {
    const emailLower = (userData.email || '').trim().toLowerCase();
    const usernameLower = (userData.username || emailLower).trim().toLowerCase();
    if (emailLower && this.users.some((u) => u.email.toLowerCase() === emailLower)) {
      throw new Error(`A staff account with email "${emailLower}" already exists.`);
    }
    if (usernameLower && this.users.some((u) => u.username && u.username.toLowerCase() === usernameLower)) {
      throw new Error(`A staff account with login ID "${usernameLower}" already exists.`);
    }
    const newUser: User = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...userData,
      email: emailLower,
      username: usernameLower,
      status: userData.status || 'ACTIVE',
      failed_logins: 0,
      created_at: new Date().toISOString(),
    };

    const res = await this.pushActionToServer('USER_ADD', newUser);
    if (!res.ok) {
      throw new Error(res.error || 'Failed to save new user on server.');
    }

    const savedUser = res.data?.user ? { ...newUser, ...res.data.user } : newUser;
    this.users.push(savedUser);
    const localLinked = this.autoLinkStudentsForUserLocal(savedUser);
    this.lastAutoLinkedCount =
      typeof res.data?.linkedStudentsCount === 'number' ? res.data.linkedStudentsCount : localLinked;
    this.saveUsers();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'ASSIGNMENT',
        entity: 'User',
        entity_id: savedUser.id,
        meta: {
          name: savedUser.name,
          role: savedUser.role,
          designation: savedUser.department,
          linkedStudentsCount: this.lastAutoLinkedCount,
        },
      });
    }
    this.notifyListeners();
    return savedUser;
  }

  private syncActiveAuthSessionIfSelf(updatedUser: User) {
    try {
      if (typeof localStorage === 'undefined') return;
      const saved = localStorage.getItem('narayana_crm_auth_session');
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (parsed?.id === updatedUser.id) {
        const { password, password_hash, ...safe } = updatedUser as any;
        localStorage.setItem('narayana_crm_auth_session', JSON.stringify(safe));
      }
    } catch {}
  }

  public updateUser(id: string, partial: Partial<User>, adminUser?: User): User {
    const idx = this.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('User not found');
    const cleanPartial: Partial<User> = { ...partial };
    if (cleanPartial.email) {
      const nextEmail = cleanPartial.email.trim().toLowerCase();
      if (this.users.some((u) => u.id !== id && u.email.toLowerCase() === nextEmail)) {
        throw new Error(`Another account already uses email "${nextEmail}".`);
      }
      cleanPartial.email = nextEmail;
    }
    if (cleanPartial.password_hash) {
      cleanPartial.failed_logins = 0;
      cleanPartial.locked_until = undefined;
      cleanPartial.password = undefined;
    }
    const prevUser = { ...this.users[idx] };
    this.users[idx] = { ...this.users[idx], ...cleanPartial };
    this.saveUsers();
    this.syncActiveAuthSessionIfSelf(this.users[idx]);
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'User',
        entity_id: id,
        meta: cleanPartial,
      });
    }
    const diffs: ActivityAuditChangeDiff[] = [];
    (['name', 'email', 'role', 'status', 'department', 'daily_call_goal'] as const).forEach((k) => {
      if (cleanPartial[k] !== undefined && String(prevUser[k] ?? '') !== String(this.users[idx][k] ?? '')) {
        diffs.push({
          fieldName: k === 'daily_call_goal' ? 'Daily Call Goal' : k.charAt(0).toUpperCase() + k.slice(1),
          previousValue: String(prevUser[k] ?? '—'),
          newValue: String(this.users[idx][k] ?? '—'),
        });
      }
    });
    if (cleanPartial.password_hash) {
      diffs.push({ fieldName: 'Password', previousValue: '********', newValue: 'Reset / Changed' });
    }
    const actType: ActivityAuditType = cleanPartial.password_hash
      ? 'Password Change'
      : cleanPartial.role && cleanPartial.role !== prevUser.role
      ? 'Permission Change'
      : cleanPartial.status && cleanPartial.status !== prevUser.status
      ? 'Account Status'
      : 'Edit';
    this.recordOfflineOnlyAudit({
      activityType: actType,
      module: 'Users & Settings',
      description: `Updated staff account "${this.users[idx].name}"`,
      status: 'Success',
      recordId: id,
      fieldName: diffs[0]?.fieldName,
      previousValue: diffs[0]?.previousValue,
      newValue: diffs[0]?.newValue,
      changes: diffs,
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });
    void this.pushActionToServer('USER_UPDATE', { id, partial: cleanPartial });
    this.notifyListeners();
    return this.users[idx];
  }

  public async updateUserAsync(id: string, partial: Partial<User>, adminUser?: User): Promise<User> {
    const idx = this.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('User not found');
    const cleanPartial: Partial<User> = { ...partial };
    if (cleanPartial.email) {
      const nextEmail = cleanPartial.email.trim().toLowerCase();
      if (this.users.some((u) => u.id !== id && u.email.toLowerCase() === nextEmail)) {
        throw new Error(`Another account already uses email "${nextEmail}".`);
      }
      cleanPartial.email = nextEmail;
    }
    if (cleanPartial.username !== undefined) {
      const nextUsername = cleanPartial.username.trim().toLowerCase() || cleanPartial.email || this.users[idx].email;
      if (nextUsername && this.users.some((u) => u.id !== id && u.username && u.username.toLowerCase() === nextUsername)) {
        throw new Error(`Another account already uses login ID "${nextUsername}".`);
      }
      cleanPartial.username = nextUsername;
    }
    if (cleanPartial.password_hash) {
      cleanPartial.failed_logins = 0;
      cleanPartial.locked_until = undefined;
      cleanPartial.password = undefined;
    }

    const res = await this.pushActionToServer('USER_UPDATE', { id, partial: cleanPartial });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to update user on server.');
    }

    this.users[idx] = res.data?.user
      ? { ...this.users[idx], ...cleanPartial, ...res.data.user }
      : { ...this.users[idx], ...cleanPartial };
    const localLinked = this.autoLinkStudentsForUserLocal(this.users[idx]);
    this.lastAutoLinkedCount =
      typeof res.data?.linkedStudentsCount === 'number' ? res.data.linkedStudentsCount : localLinked;
    this.saveUsers();
    this.syncActiveAuthSessionIfSelf(this.users[idx]);
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'User',
        entity_id: id,
        meta: cleanPartial,
      });
    }
    this.notifyListeners();
    return this.users[idx];
  }

  public async addUsersBulkAsync(
    usersList: Omit<User, 'id'>[],
    fileName: string,
    adminUser?: User
  ): Promise<{ addedCount: number; skippedDuplicates: number; linkedStudentsCount: number }> {
    if (!usersList.length) {
      throw new Error('No valid staff accounts found in file.');
    }

    const existingEmails = new Set(
      this.users.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
    );
    const existingUsernames = new Set(
      this.users.map((u) => String(u.username || u.email || '').trim().toLowerCase()).filter(Boolean)
    );

    const prepared: User[] = [];
    let localSkipped = 0;

    usersList.forEach((raw, idx) => {
      const emailLower = String(raw.email || '').trim().toLowerCase();
      const usernameLower = String(raw.username || emailLower).trim().toLowerCase();
      if (!emailLower || !raw.name?.trim() || existingEmails.has(emailLower) || (usernameLower && existingUsernames.has(usernameLower))) {
        localSkipped++;
        return;
      }
      existingEmails.add(emailLower);
      if (usernameLower) existingUsernames.add(usernameLower);
      prepared.push({
        id: `user-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        ...raw,
        email: emailLower,
        username: usernameLower,
        status: raw.status || 'ACTIVE',
        failed_logins: 0,
        created_at: raw.created_at || new Date().toISOString(),
      });
    });

    if (prepared.length === 0) {
      throw new Error('All staff rows in the file already exist in the system.');
    }

    const res = await this.pushActionToServer('USERS_BULK_IMPORT', {
      users: prepared,
      fileName,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to bulk import staff accounts on server.');
    }

    const savedList: User[] = Array.isArray(res.data?.addedUsers) ? res.data.addedUsers : prepared;
    let localLinked = 0;
    savedList.forEach((u) => {
      if (!this.users.some((x) => x.id === u.id)) {
        this.users.push(u);
      }
      localLinked += this.autoLinkStudentsForUserLocal(u);
    });
    this.saveUsers();

    const linkedStudentsCount =
      typeof res.data?.linkedStudentsCount === 'number' ? res.data.linkedStudentsCount : localLinked;
    const skippedDuplicates =
      localSkipped + (typeof res.data?.skippedDuplicates === 'number' ? res.data.skippedDuplicates : 0);

    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'ASSIGNMENT',
        entity: 'User',
        entity_id: `bulk-${savedList.length}`,
        meta: {
          addedCount: savedList.length,
          skippedDuplicates,
          linkedStudentsCount,
          fileName,
        },
      });
    }

    this.recordOfflineOnlyAudit({
      activityType: 'Import',
      module: 'Users & Settings',
      description: `Bulk imported ${savedList.length} staff accounts from "${fileName}" (${linkedStudentsCount} existing students auto-linked)`,
      status: 'Success',
      fileName,
      totalRecords: usersList.length,
      successfulRecords: savedList.length,
      duplicateRecords: skippedDuplicates,
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });

    this.notifyListeners();
    return {
      addedCount: savedList.length,
      skippedDuplicates,
      linkedStudentsCount,
    };
  }

  public deleteUser(id: string, adminUser?: User): void {
    if (adminUser && adminUser.id === id) {
      throw new Error('You cannot delete your own active administrator account.');
    }
    const idx = this.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('User not found');
    const [removed] = this.users.splice(idx, 1);
    this.saveUsers();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'User',
        entity_id: id,
        meta: { deletedName: removed.name, deletedEmail: removed.email },
      });
    }
    this.recordOfflineOnlyAudit({
      activityType: 'Delete',
      module: 'Users & Settings',
      description: `Deleted user account "${removed.name}"`,
      status: 'Success',
      recordId: id,
      fieldName: 'User Account',
      previousValue: `${removed.name} (${removed.role})`,
      newValue: 'Deleted',
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });
    void this.pushActionToServer('USER_DELETE', { id });
    this.notifyListeners();
  }

  public async deleteUserAsync(id: string, adminUser?: User): Promise<void> {
    if (adminUser && adminUser.id === id) {
      throw new Error('You cannot delete your own active administrator account.');
    }
    const idx = this.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('User not found');

    const res = await this.pushActionToServer('USER_DELETE', { id });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to delete user on server.');
    }

    const [removed] = this.users.splice(idx, 1);
    this.saveUsers();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'User',
        entity_id: id,
        meta: { deletedName: removed.name, deletedEmail: removed.email },
      });
    }
    this.notifyListeners();
  }

  // --------------------------------------------------------------------------
  // STUDENT DIRECTORY & QUERIES (Section 8, 9, 13)
  // --------------------------------------------------------------------------
  public getStudents(params: {
    page?: number;
    limit?: number;
    search?: string;
    batch?: string;
    course?: string;
    mentorId?: string;
    sessionId?: string;
    isCrossBatchOnly?: boolean;
    unassignedOnly?: boolean;
    excludeDeactive?: boolean;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    userRole?: Role;
  }): {
    students: Student[];
    total: number;
    page: number;
    totalPages: number;
    uniqueStudentsCount: number;
    totalSeatsCount: number;
  } {
    const {
      page = 1,
      limit = 50,
      search = '',
      batch = 'ALL',
      course = 'ALL',
      mentorId,
      sessionId,
      isCrossBatchOnly = false,
      unassignedOnly = false,
      excludeDeactive = false,
      sortBy = 'user_name',
      sortDir = 'asc',
      userRole = 'MENTOR',
    } = params;

    let filtered = this.students.filter((s) => !s.deleted_at);
    if (excludeDeactive || userRole !== 'SUPER_ADMIN') {
      filtered = filtered.filter((s) => s.status !== 'DEACTIVE');
    }

    // Session filter (unless "ALL")
    const targetSession = sessionId || this.activeSessionId;
    if (targetSession && targetSession !== 'ALL') {
      filtered = filtered.filter((s) => s.academic_session_id === targetSession || !s.academic_session_id);
    }

    if (mentorId) {
      filtered = filtered.filter((s) => s.mentor_id === mentorId);
    }

    if (unassignedOnly) {
      // Unassigned in campaigns or unassigned mentor
      filtered = filtered.filter((s) => !s.mentor_id);
    }

    if (isCrossBatchOnly) {
      filtered = filtered.filter((s) => s.is_cross_batch_enrolled);
    }

    if (batch && batch !== 'ALL') {
      filtered = filtered.filter((s) => s.batch_name === batch);
    }

    if (course && course !== 'ALL') {
      filtered = filtered.filter((s) => s.course_name === course);
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter((s) =>
        s.user_name.toLowerCase().includes(q) ||
        s.father_name.toLowerCase().includes(q) ||
        s.admission_no.toLowerCase().includes(q) ||
        (userRole === 'SUPER_ADMIN' && s.student_mobile.includes(q)) ||
        (s.batch_name && s.batch_name.toLowerCase().includes(q)) ||
        (s.mentor_name && s.mentor_name.toLowerCase().includes(q))
      );
    }

    // Stable Sorting
    filtered.sort((a, b) => {
      let valA = (a as any)[sortBy] || '';
      let valB = (b as any)[sortBy] || '';
      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();
      if (valA < valB) return sortDir === 'asc' ? -1 : 1;
      if (valA > valB) return sortDir === 'asc' ? 1 : -1;
      // Tie breaker by admission_no
      return a.admission_no.localeCompare(b.admission_no);
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const start = (page - 1) * limit;
    const paged = filtered.slice(start, start + limit);

    // Hide phone numbers completely outside calling popup for non-admin
    const sanitizedStudents = paged.map((st) => {
      if (userRole === 'SUPER_ADMIN') {
        return st;
      }
      return {
        ...st,
        student_mobile: 'Hidden',
        whatsapp_number: '',
      };
    });

    const uniqueSet = new Set(filtered.map((s) => s.cross_batch_group_key || s.admission_no));

    return {
      students: sanitizedStudents,
      total,
      page,
      totalPages,
      uniqueStudentsCount: uniqueSet.size,
      totalSeatsCount: total,
    };
  }

  public getStudentByAdmissionNo(admNo: string, userRole: Role = 'MENTOR'): Student | undefined {
    const s = this.students.find((x) => x.admission_no === admNo && !x.deleted_at);
    if (!s) return undefined;
    if (userRole === 'SUPER_ADMIN') return s;
    return {
      ...s,
      student_mobile: 'Hidden',
      whatsapp_number: '',
    };
  }

  private resolveDirectoryProfileKey(s: Student): string {
    const explicitId = String(s.student_id || s.profile_id || '').trim();
    if (explicitId) {
      return `id:${explicitId}`;
    }
    if (s.cross_batch_group_key && s.cross_batch_group_key.trim()) {
      return s.cross_batch_group_key.trim();
    }
    return this.resolveStudentIdentityKey(s);
  }

  private buildAllConsolidatedProfiles(sessionId?: string): ConsolidatedStudentProfile[] {
    const targetSession = sessionId || this.activeSessionId;
    const activeUsersMap = new Map<string, User>();
    this.users.forEach((u) => activeUsersMap.set(u.id, u));

    let list = this.students.filter((s) => !s.deleted_at);
    if (targetSession && targetSession !== 'ALL') {
      list = list.filter((s) => s.academic_session_id === targetSession || !s.academic_session_id);
    }

    // Index calls by admission number once
    const callsByAdm = new Map<string, CallLog[]>();
    this.callLogs.forEach((c) => {
      if (c.lead_id) return;
      if (!callsByAdm.has(c.student_id)) callsByAdm.set(c.student_id, []);
      callsByAdm.get(c.student_id)!.push(c);
    });

    const grouped = new Map<string, Student[]>();
    list.forEach((s) => {
      const key = this.resolveDirectoryProfileKey(s);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(s);
    });

    const profiles: ConsolidatedStudentProfile[] = [];
    grouped.forEach((rawRecords, profileKey) => {
      // Deduplicate identical admission_no defensively while keeping distinct seats
      const dedupedRecMap = new Map<string, Student>();
      rawRecords.forEach((r) => {
        if (!dedupedRecMap.has(r.admission_no)) dedupedRecMap.set(r.admission_no, r);
      });
      const records = Array.from(dedupedRecMap.values());
      const primary = records[0];

      const admissionNumbers = records.map((r) => r.admission_no);
      const batches = Array.from(
        new Set(records.map((r) => String(r.batch_name || 'General').trim()).filter(Boolean))
      );
      const courses = Array.from(
        new Set(records.map((r) => String(r.course_name || r.batch_name || 'General').trim()).filter(Boolean))
      );
      const distinctBatchCount = batches.length;
      const totalAdmissions = records.length;
      const studentId =
        records.find((r) => r.student_id || r.profile_id)?.student_id ||
        records.find((r) => r.profile_id)?.profile_id ||
        admissionNumbers[0] ||
        profileKey;

      const mappedMentorNames = new Set<string>();
      records.forEach((r) => {
        if (r.mentor_id && activeUsersMap.has(r.mentor_id)) {
          mappedMentorNames.add(activeUsersMap.get(r.mentor_id)!.name);
        } else if (
          r.mentor_name &&
          !['unassigned', 'unmapped', 'none', 'na', '-', '—'].includes(r.mentor_name.trim().toLowerCase())
        ) {
          mappedMentorNames.add(r.mentor_name.trim());
        }
      });

      const hasAssignedMentor = mappedMentorNames.size > 0;
      const mentors = hasAssignedMentor ? Array.from(mappedMentorNames) : [];
      const isMultiBatch = distinctBatchCount > 1;

      let latestConnectedIso: string | null = null;
      let callsCount = 0;
      let connectedCallsCount = 0;

      records.forEach((r) => {
        if (r.last_connected_at) {
          if (!latestConnectedIso || new Date(r.last_connected_at).getTime() > new Date(latestConnectedIso).getTime()) {
            latestConnectedIso = r.last_connected_at;
          }
        }
        const logs = callsByAdm.get(r.admission_no) || [];
        callsCount += logs.length;
        logs.forEach((c) => {
          if (c.disposition === 'CONNECTED') {
            connectedCallsCount += 1;
            const ts = c.last_submitted_at || c.call_initiated_at;
            if (ts && (!latestConnectedIso || new Date(ts).getTime() > new Date(latestConnectedIso).getTime())) {
              latestConnectedIso = ts;
            }
          }
        });
      });

      const profileStatus: StudentStatus = records.every((r) => r.status === 'DEACTIVE')
        ? 'DEACTIVE'
        : 'ACTIVE';

      profiles.push({
        profileKey,
        studentId,
        studentName: primary.user_name || 'Student',
        fatherName: primary.father_name || '—',
        motherName: primary.mother_name,
        mobile: primary.student_mobile || '—',
        whatsapp: primary.whatsapp_number,
        email: primary.email,
        city: primary.city,
        stateName: primary.state_name,
        courseClass: primary.course_class,
        academicYear: primary.academic_year,
        status: profileStatus,
        records,
        admissionNumbers,
        batches,
        distinctBatchCount,
        totalAdmissions,
        courses,
        mentors,
        hasAssignedMentor,
        isMultiBatch,
        lastConnectedAt: latestConnectedIso,
        callsCount,
        connectedCallsCount,
      });
    });

    profiles.sort((a, b) => a.studentName.localeCompare(b.studentName));
    return profiles;
  }

  private computeCourseWiseAnalysisFromProfiles(
    profiles: ConsolidatedStudentProfile[]
  ): CourseWiseAnalysisRow[] {
    const courseMap = new Map<string, { uniqueKeys: Set<string>; totalAdmissions: number }>();
    profiles.forEach((p) => {
      p.records.forEach((r) => {
        const cName = String(r.course_name || r.batch_name || 'General').trim() || 'General';
        if (!courseMap.has(cName)) {
          courseMap.set(cName, { uniqueKeys: new Set(), totalAdmissions: 0 });
        }
        const entry = courseMap.get(cName)!;
        entry.uniqueKeys.add(p.profileKey);
        entry.totalAdmissions += 1;
      });
    });
    return Array.from(courseMap.entries())
      .map(([courseName, stats]) => ({
        courseName,
        uniqueStudents: stats.uniqueKeys.size,
        totalAdmissions: stats.totalAdmissions,
      }))
      .sort((a, b) => b.uniqueStudents - a.uniqueStudents || b.totalAdmissions - a.totalAdmissions || a.courseName.localeCompare(b.courseName));
  }

  public getConsolidatedDirectoryProfiles(params?: {
    search?: string;
    batch?: string;
    studentType?: 'ALL' | 'SINGLE' | 'MULTI';
    multiBatchTier?: 'ALL' | 'EXACT_2' | 'THREE_PLUS';
    mentorFilter?: string; // 'ALL' | 'ASSIGNED' | 'UNMAPPED' | mentorId
    callingStatus?: 'ALL' | 'CONNECTED' | 'NEVER';
    sessionId?: string;
  }): StudentDirectoryResult {
    const allProfiles = this.buildAllConsolidatedProfiles(params?.sessionId);
    const availableBatches = Array.from(
      new Set(allProfiles.flatMap((p) => p.batches))
    ).sort();

    const activeUsersMap = new Map<string, User>();
    this.users.forEach((u) => activeUsersMap.set(u.id, u));

    const mentorMap = new Map<string, string>();
    allProfiles.forEach((p) => {
      p.records.forEach((r) => {
        if (r.mentor_id && activeUsersMap.has(r.mentor_id)) {
          mentorMap.set(r.mentor_id, activeUsersMap.get(r.mentor_id)!.name);
        } else if (
          r.mentor_name &&
          !['unassigned', 'unmapped', 'none', 'na', '-', '—'].includes(r.mentor_name.trim().toLowerCase())
        ) {
          const cleanName = r.mentor_name.trim();
          if (!mentorMap.has(cleanName)) mentorMap.set(cleanName, cleanName);
        }
      });
    });
    const availableMentors = Array.from(mentorMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const q = (params?.search || '').trim().toLowerCase();
    const batch = params?.batch || 'ALL';
    const studentType = params?.studentType || 'ALL';
    const multiBatchTier = params?.multiBatchTier || 'ALL';
    const mentorFilter = params?.mentorFilter || 'ALL';
    const callingStatus = params?.callingStatus || 'ALL';

    const filtered = allProfiles.filter((p) => {
      if (batch !== 'ALL' && !p.batches.includes(batch)) return false;
      if (studentType === 'SINGLE' && p.distinctBatchCount > 1) return false;
      if (studentType === 'MULTI') {
        if (p.distinctBatchCount < 2) return false;
        if (multiBatchTier === 'EXACT_2' && p.distinctBatchCount !== 2) return false;
        if (multiBatchTier === 'THREE_PLUS' && p.distinctBatchCount < 3) return false;
      }

      if (mentorFilter === 'ASSIGNED' && !p.hasAssignedMentor) return false;
      if (mentorFilter === 'UNMAPPED' && p.hasAssignedMentor) return false;
      if (
        mentorFilter !== 'ALL' &&
        mentorFilter !== 'ASSIGNED' &&
        mentorFilter !== 'UNMAPPED' &&
        !p.records.some((r) => r.mentor_id === mentorFilter || r.mentor_name === mentorFilter)
      ) {
        return false;
      }

      const isConn = Boolean(p.lastConnectedAt || p.connectedCallsCount > 0);
      if (callingStatus === 'CONNECTED' && !isConn) return false;
      if (callingStatus === 'NEVER' && isConn) return false;

      if (q) {
        const hay = [
          p.studentId,
          p.studentName,
          p.fatherName,
          p.mobile,
          ...p.admissionNumbers,
          ...p.batches,
          ...p.courses,
          ...p.mentors,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const summary = {
      totalStudents: allProfiles.length,
      totalAdmissions: allProfiles.reduce((sum, p) => sum + p.totalAdmissions, 0),
      mentorAssigned: allProfiles.filter((p) => p.hasAssignedMentor).length,
      unmapped: allProfiles.filter((p) => !p.hasAssignedMentor).length,
      multiBatch: allProfiles.filter((p) => p.distinctBatchCount >= 2).length,
      exactlyTwoBatches: allProfiles.filter((p) => p.distinctBatchCount === 2).length,
      threeOrMoreBatches: allProfiles.filter((p) => p.distinctBatchCount >= 3).length,
      connected: allProfiles.filter((p) => Boolean(p.lastConnectedAt || p.connectedCallsCount > 0)).length,
      neverConnected: allProfiles.filter((p) => !(p.lastConnectedAt || p.connectedCallsCount > 0)).length,
    };

    const courseWiseAnalysis = this.computeCourseWiseAnalysisFromProfiles(allProfiles);

    return {
      profiles: filtered,
      allFilteredProfilesCount: filtered.length,
      summary,
      courseWiseAnalysis,
      availableBatches,
      availableMentors,
    };
  }

  public getCrossBatchAnalytics(sessionId?: string): CrossBatchAnalyticsResult {
    const allProfiles = this.buildAllConsolidatedProfiles(sessionId);
    const qualifying = allProfiles.filter((p) => p.distinctBatchCount >= 2);
    const twoBatchProfiles = qualifying.filter((p) => p.distinctBatchCount === 2);
    const threePlusProfiles = qualifying.filter((p) => p.distinctBatchCount >= 3);
    const totalAdmissions = qualifying.reduce((sum, p) => sum + p.totalAdmissions, 0);
    const courseWiseAnalysis = this.computeCourseWiseAnalysisFromProfiles(qualifying);

    return {
      totalUniqueStudents: qualifying.length,
      totalAdmissions,
      exactlyTwoBatchesCount: twoBatchProfiles.length,
      threeOrMoreBatchesCount: threePlusProfiles.length,
      twoBatchProfiles,
      threePlusProfiles,
      allMultiBatchProfiles: qualifying,
      courseWiseAnalysis,
    };
  }

  public getConsolidatedProfileCallingEvents(profileKey: string): CallHistoryEventRow[] {
    const profile = this.buildAllConsolidatedProfiles().find((p) => p.profileKey === profileKey);
    if (!profile) return [];
    const admSet = new Set(profile.admissionNumbers);
    return this.getAttemptHistoryRows().filter((ev) => !ev.lead_id && admSet.has(ev.student_id));
  }

  /**
   * Parent-Safe Consolidated Report Data for Individual & Bulk PDF Exports.
   * Strictly EXCLUDES all calling logs, calling remarks, confidential mentor notes, and internal CRM comments.
   */
  public getStudentParentReportData(profileKey: string, sessionId?: string): StudentParentReportData | null {
    const profile = this.buildAllConsolidatedProfiles(sessionId).find((p) => p.profileKey === profileKey);
    if (!profile) return null;

    const activeSessionName = this.getActiveSession().name;
    const activeUsersMap = new Map<string, User>();
    this.users.forEach((u) => activeUsersMap.set(u.id, u));

    const admToBatch = new Map<string, string>();
    const admissions = profile.records.map((r) => {
      const bName = r.batch_name || 'General';
      admToBatch.set(r.admission_no, bName);
      const mName =
        r.mentor_id && activeUsersMap.has(r.mentor_id)
          ? activeUsersMap.get(r.mentor_id)!.name
          : r.mentor_name || 'Unmapped';
      return {
        admissionNo: r.admission_no,
        batchName: bName,
        courseName: r.course_name || bName,
        mentorName: mName,
        admissionDate: this.resolveStudentAdmissionDateIST(r) || 'Data Not Available',
        academicSession: r.academic_year || activeSessionName,
        status: r.enrollment_status || 'Confirmed',
      };
    });

    const admSet = new Set(profile.admissionNumbers);

    // Attendance across all linked admission numbers (without inventing data)
    const rawAtt = this.attendance.filter((a) => admSet.has(a.student_id));
    const overallAgg = rawAtt.length > 0 ? aggregateAttendance(rawAtt) : null;

    const batchWiseAttendance = profile.batches.map((bName) => {
      const batchAdmNos = admissions.filter((a) => a.batchName === bName).map((a) => a.admissionNo);
      const batchAdmSet = new Set(batchAdmNos);
      const batchAttRows = rawAtt.filter((a) => batchAdmSet.has(a.student_id));
      if (batchAttRows.length === 0) {
        return {
          batchName: bName,
          admissionNumbers: batchAdmNos,
          totalClasses: 0,
          presentClasses: 0,
          absentClasses: 0,
          leaveClasses: 0,
          percentage: null,
        };
      }
      const agg = aggregateAttendance(batchAttRows);
      return {
        batchName: bName,
        admissionNumbers: batchAdmNos,
        totalClasses: agg.totalClasses,
        presentClasses: agg.present,
        absentClasses: agg.absent,
        leaveClasses: agg.leave,
        percentage: agg.percentage,
      };
    });

    // Monthly attendance grouped by YYYY-MM
    const monthBuckets = new Map<string, AttendanceRecord[]>();
    rawAtt.forEach((a) => {
      const norm = this.normalizeDateIST(a.date);
      const ym = norm && norm.length >= 7 ? norm.slice(0, 7) : 'Unknown';
      if (!monthBuckets.has(ym)) monthBuckets.set(ym, []);
      monthBuckets.get(ym)!.push(a);
    });
    const monthlySummary = Array.from(monthBuckets.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([monthKey, recs]) => {
        const agg = aggregateAttendance(recs);
        const monthLabel =
          /^\d{4}-\d{2}$/.test(monthKey)
            ? new Date(`${monthKey}-01T00:00:00`).toLocaleDateString('en-IN', {
                month: 'short',
                year: 'numeric',
              })
            : monthKey;
        return {
          monthKey,
          monthLabel,
          totalClasses: agg.totalClasses,
          presentClasses: agg.present,
          absentClasses: agg.absent,
          leaveClasses: agg.leave,
          percentage: agg.percentage,
        };
      });

    // Subject-wise attendance summary (only from real attendance rows)
    const subjectBuckets = new Map<string, AttendanceRecord[]>();
    rawAtt.forEach((a) => {
      const subjName = (a.subject || 'General').trim() || 'General';
      if (!subjectBuckets.has(subjName)) subjectBuckets.set(subjName, []);
      subjectBuckets.get(subjName)!.push(a);
    });
    const subjectWiseAttendance = Array.from(subjectBuckets.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([subject, recs]) => {
        const agg = aggregateAttendance(recs);
        return {
          subject,
          totalClasses: agg.totalClasses,
          presentClasses: agg.present,
          absentClasses: agg.absent,
          leaveClasses: agg.leave,
          percentage: agg.percentage,
        };
      });

    const attendanceHistory = [...rawAtt]
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .map((a) => ({
        date: this.normalizeDateIST(a.date) || a.date || '—',
        batchName: admToBatch.get(a.student_id) || 'General',
        admissionNo: a.student_id,
        subject: a.subject || 'General',
        timeSlot: a.time_slot || '—',
        faculty: a.faculty || '—',
        status: a.status === 'P' ? 'Present' : a.status === 'A' ? 'Absent' : a.status === 'L' ? 'Leave' : String(a.status),
      }));

    // Exam results matched strictly per admission_no -> batch (no cross-batch mixing)
    const rawExams = this.exams
      .filter((e) => admSet.has(e.student_id))
      .sort((a, b) => (b.exam_date || '').localeCompare(a.exam_date || ''));

    const examRecords = rawExams.map((e) => {
      const subjectMarks: { subject: string; score: number }[] = [];
      if (e.subject_marks && typeof e.subject_marks === 'object') {
        Object.entries(e.subject_marks).forEach(([subj, val]) => {
          if (typeof val === 'number' && !Number.isNaN(val)) {
            subjectMarks.push({ subject: subj, score: val });
          }
        });
      }
      if (subjectMarks.length === 0) {
        if (typeof e.physics_marks === 'number') subjectMarks.push({ subject: 'Physics', score: e.physics_marks });
        if (typeof e.chemistry_marks === 'number') subjectMarks.push({ subject: 'Chemistry', score: e.chemistry_marks });
        if (typeof e.math_marks === 'number') subjectMarks.push({ subject: 'Mathematics', score: e.math_marks });
        if (typeof e.biology_marks === 'number') subjectMarks.push({ subject: 'Biology', score: e.biology_marks });
      }
      return {
        examName: e.exam_name,
        examDate: this.normalizeDateIST(e.exam_date) || e.exam_date || 'Data Not Available',
        batchName: admToBatch.get(e.student_id) || 'General',
        admissionNo: e.student_id,
        subjectMarks,
        obtainedMarks: e.total_marks,
        totalMarks: e.max_marks,
        percentage: Number(Number(e.percentage).toFixed(2)),
        rank: typeof e.rank === 'number' && e.rank > 0 ? e.rank : undefined,
      };
    });

    const examsRecorded = examRecords.length;
    const avgPct =
      examsRecorded > 0
        ? Math.round((examRecords.reduce((s, r) => s + r.percentage, 0) / examsRecorded) * 10) / 10
        : null;
    const highestPct =
      examsRecorded > 0 ? Math.max(...examRecords.map((r) => r.percentage)) : null;
    const validRanks = examRecords.map((r) => r.rank).filter((r): r is number => typeof r === 'number');
    const bestRank = validRanks.length > 0 ? Math.min(...validRanks) : null;

    const primary = profile.records[0];
    const earliestAdmDate = admissions
      .map((a) => a.admissionDate)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()[0] || 'Data Not Available';

    return {
      profileKey: profile.profileKey,
      studentName: profile.studentName,
      fatherName: profile.fatherName || 'Data Not Available',
      mobile: profile.mobile || 'Data Not Available',
      studentType: profile.isMultiBatch ? 'Multi-Batch' : 'Single-Batch',
      admissionNumbers: profile.admissionNumbers,
      batches: profile.batches,
      courses: profile.courses,
      assignedMentors: profile.mentors.length > 0 ? profile.mentors : ['Unmapped'],
      academicSession: primary.academic_year || activeSessionName,
      admissions,
      attendance: {
        hasData: rawAtt.length > 0,
        overallPercentage: overallAgg ? overallAgg.percentage : null,
        totalClasses: overallAgg ? overallAgg.totalClasses : 0,
        presentClasses: overallAgg ? overallAgg.present : 0,
        absentClasses: overallAgg ? overallAgg.absent : 0,
        leaveClasses: overallAgg ? overallAgg.leave : 0,
        batchWise: batchWiseAttendance,
        monthlySummary,
        subjectWise: subjectWiseAttendance,
        history: attendanceHistory,
      },
      exams: {
        hasData: examsRecorded > 0,
        examsRecorded,
        averagePercentage: avgPct,
        highestPercentage: highestPct,
        bestRank,
        records: examRecords,
      },
      otherAcademic: {
        motherName: primary.mother_name || 'Data Not Available',
        email: primary.email || 'Data Not Available',
        city: primary.city || 'Data Not Available',
        stateName: primary.state_name || 'Data Not Available',
        courseClass: primary.course_class || 'Data Not Available',
        courseGroup: primary.course_group || 'Data Not Available',
        courseCategory: primary.course_category || 'Data Not Available',
        earliestAdmissionDate: earliestAdmDate,
        enrollmentStatus: primary.enrollment_status || 'Confirmed',
      },
    };
  }

  // --------------------------------------------------------------------------
  // CALLING ENGINE & SESSIONS (Section 9)
  // --------------------------------------------------------------------------
  /**
   * Starts a call session (Section 9.1 & 9.2):
   * Verifies ownership, logs UNMASK audit log, returns raw numbers,
   * and starts/resumes a server-authoritative timer that never restarts on re-click/refresh.
   */
  public startCallSession(params: {
    studentId: string;
    leadId?: string;
    taskId?: string;
    mentorId: string;
    mentorName: string;
    contactUsed: 'PRIMARY' | 'ALTERNATE';
  }): {
    unmaskedPrimary: string;
    unmaskedAlternate: string;
    firstInitiatedAt: string;
    elapsedSeconds: number;
    dialLink: string;
  } {
    const { studentId, leadId, mentorId, mentorName, contactUsed } = params;

    if (leadId) {
      const lead = this.externalLeads.find((l) => l.id === leadId);
      if (!lead) throw new Error('External lead not found');
      if (lead.assigned_to !== mentorId) {
        throw new Error('Access Denied: You are not authorized to call this lead.');
      }

      this.logAudit({
        user_name: mentorName,
        user_role: 'MENTOR',
        action: 'UNMASK_PHONE',
        entity: 'ExternalLead',
        entity_id: lead.id,
        meta: { contactUsed },
      });

      const sessionKey = `lead:${lead.id}_${mentorId}`;
      let session = this.activeSessions.get(sessionKey);
      const now = new Date();
      if (!session) {
        session = { startedAt: now.toISOString(), contactUsed };
        this.activeSessions.set(sessionKey, session);
      } else {
        session.contactUsed = contactUsed;
      }

      const elapsed = Math.max(0, Math.floor((now.getTime() - new Date(session.startedAt).getTime()) / 1000));
      const altNorm = normalizePhoneLast10(lead.alternate_mobile);
      const priNorm = normalizePhoneLast10(lead.mobile);
      const distinctAlt = altNorm && altNorm !== priNorm ? lead.alternate_mobile || '' : '';
      const targetPhone = contactUsed === 'ALTERNATE' && distinctAlt ? distinctAlt : lead.mobile;
      const cleanPhone = (targetPhone || '').replace(/\D/g, '');
      const dialLink = `tel:${this.settings.dial_prefix}${cleanPhone}`;

      return {
        unmaskedPrimary: lead.mobile,
        unmaskedAlternate: distinctAlt,
        firstInitiatedAt: session.startedAt,
        elapsedSeconds: elapsed,
        dialLink,
      };
    }

    const student = this.students.find((s) => s.admission_no === studentId);
    if (!student) throw new Error('Student not found');
    if (student.status === 'DEACTIVE') {
      throw new Error('Student is DEACTIVE and excluded from calling lists.');
    }

    const callerUser = this.users.find((u) => u.id === mentorId);
    if (callerUser?.role === 'FACULTY') {
      if (!this.isStudentAllottedToFaculty(student.batch_name, studentId, mentorId)) {
        throw new Error('Access Denied: You can only call students allotted to you.');
      }
    } else if (callerUser?.role !== 'SUPER_ADMIN') {
      // Ownership check (Section 9.1)
      const isOwner = student.mentor_id === mentorId;
      const hasTask = this.campaignAssignments.some(
        (a) => a.student_id === studentId && a.mentor_id === mentorId
      );
      if (!isOwner && !hasTask) {
        throw new Error('Access Denied: You are not authorized to call this student.');
      }
    }

    // Audit UNMASK
    this.logAudit({
      user_name: mentorName,
      user_role: callerUser?.role || 'MENTOR',
      action: 'UNMASK_PHONE',
      entity: 'Student',
      entity_id: studentId,
      meta: { contactUsed },
    });

    const sessionKey = `${studentId}_${mentorId}`;
    let session = this.activeSessions.get(sessionKey);

    const now = new Date();
    if (!session) {
      session = { startedAt: now.toISOString(), contactUsed };
      this.activeSessions.set(sessionKey, session);
    } else {
      session.contactUsed = contactUsed;
    }

    const elapsed = Math.max(0, Math.floor((now.getTime() - new Date(session.startedAt).getTime()) / 1000));
    const altNorm = normalizePhoneLast10(student.whatsapp_number);
    const priNorm = normalizePhoneLast10(student.student_mobile);
    const distinctAlt = altNorm && altNorm !== priNorm ? student.whatsapp_number || '' : '';
    const targetPhone = contactUsed === 'ALTERNATE' && distinctAlt ? distinctAlt : student.student_mobile;
    const cleanPhone = (targetPhone || '').replace(/\D/g, '');
    const dialLink = `tel:${this.settings.dial_prefix}${cleanPhone}`;

    return {
      unmaskedPrimary: student.student_mobile,
      unmaskedAlternate: distinctAlt,
      firstInitiatedAt: session.startedAt,
      elapsedSeconds: elapsed,
      dialLink,
    };
  }

  private applyCallDispositionLocally(
    data: {
      studentId: string;
      leadId?: string;
      taskId?: string;
      mentorId: string;
      mentorName: string;
      campaignId?: string;
      campaignOutcome?: string;
      disposition?: CallDisposition;
      callConnected?: CallConnectedStatus;
      spokeWith?: SpokeWithTarget;
      notConnectedReason?: NotConnectedReason;
      isHighPriority?: boolean;
      remark: string;
      followUpDate?: string;
      followUpTime?: string;
      callDurationSec: number;
      initiatedAt?: string | null;
      contactUsed?: 'PRIMARY' | 'ALTERNATE';
    },
    serverCallLog?: CallLog
  ): { callLog: CallLog; isNewRow: boolean; initiatedAt: string } {
    const todayIST = getTodayCalendarDate();
    const nowIso = new Date().toISOString();
    const isLeadCall = Boolean(data.leadId);
    const lead = isLeadCall ? this.externalLeads.find((l) => l.id === data.leadId) : undefined;
    const student = !isLeadCall ? this.students.find((s) => s.admission_no === data.studentId) : undefined;

    if (!student && !lead) {
      throw new Error(isLeadCall ? 'External lead not found' : 'Student not found');
    }

    const cleanRemark = (data.remark || '').trim();
    const isStructured = data.callConnected === 'YES' || data.callConnected === 'NO';
    const resolvedDisposition: CallDisposition = isStructured
      ? mapStructuredToDisposition(data.callConnected!, data.notConnectedReason)
      : data.disposition || 'CONNECTED';

    let resolvedTask: CampaignAssignment | undefined;
    if (!isLeadCall) {
      resolvedTask =
        (data.taskId
          ? this.campaignAssignments.find(
              (a) => a.id === data.taskId && a.mentor_id === data.mentorId && a.student_id === data.studentId
            )
          : undefined) ||
        this.campaignAssignments.find(
          (a) => a.student_id === data.studentId && a.mentor_id === data.mentorId && a.completion_status !== 'COMPLETED'
        );
    }

    const isHighPriorityCall =
      Boolean(data.isHighPriority) ||
      resolvedTask?.priority === 'High' ||
      resolvedTask?.priority === 'Urgent';

    const effectiveFollowUpDate =
      isStructured && data.callConnected === 'NO' && isHighPriorityCall
        ? todayIST
        : data.followUpDate || undefined;
    const effectiveFollowUpTime = effectiveFollowUpDate ? data.followUpTime || '10:00' : undefined;

    const sessionKey = isLeadCall ? `lead:${lead!.id}_${data.mentorId}` : `${data.studentId}_${data.mentorId}`;
    const activeSession = this.activeSessions.get(sessionKey);
    const initiatedAt = serverCallLog?.first_initiated_at || activeSession?.startedAt || data.initiatedAt || nowIso;

    const callerUser = this.users.find((u) => u.id === data.mentorId);
    const isFacultyCaller = callerUser?.role === 'FACULTY';

    // Stealth Anti-Cheat Latency Evaluation (Section 9.7 — Faculty calls are exempt from 30s rule)
    const rawAuditResult = auditCallSubmission(
      initiatedAt,
      nowIso,
      resolvedDisposition,
      this.settings.suspicious_seconds
    );
    const auditResult = isFacultyCaller
      ? { ...rawAuditResult, isSuspicious: false, reason: undefined }
      : rawAuditResult;

    const serverDurationSec = Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(initiatedAt).getTime()) / 1000));
    const rawQualityEval = serverCallLog
      ? { flags: serverCallLog.quality_flags || [], reasons: serverCallLog.quality_flag_reasons || [] }
      : evaluateCallQualityFlags(
          data.callConnected,
          cleanRemark,
          serverDurationSec,
          {
            ...this.settings.call_quality_rules,
            minSeconds: Number(this.settings.suspicious_seconds || 30),
          }
        );
    const qualityEval = isFacultyCaller
      ? {
          flags: rawQualityEval.flags.filter((f) => f !== 'SAVED_TOO_FAST'),
          reasons: rawQualityEval.reasons.filter((r) => !/30s|fast|threshold/i.test(r)),
        }
      : rawQualityEval;

    // Clean active session
    this.activeSessions.delete(sessionKey);

    const callSource: CallSourceType = isLeadCall
      ? lead?.data_category === 'INTERNAL_DATA'
        ? 'INTERNAL_DATA'
        : 'EXTERNAL_LEAD'
      : data.campaignId || resolvedTask?.campaign_id
      ? 'CAMPAIGN'
      : student?.mentor_id === data.mentorId
      ? 'BATCH'
      : 'VOLUNTARY';

    // Close prior pending follow-ups for this target by this mentor
    this.callLogs.forEach((prior) => {
      if (prior.mentor_id !== data.mentorId) return;
      const sameTarget = isLeadCall
        ? prior.lead_id === lead!.id || prior.student_id === lead!.id
        : prior.student_id === data.studentId && !prior.lead_id;
      if (!sameTarget) return;
      if (prior.follow_up_date && prior.follow_up_status !== 'COMPLETED' && prior.follow_up_status !== 'CLEARED') {
        prior.follow_up_status = 'COMPLETED';
      }
    });

    // Check existing CallLog for this entity + mentor + todayIST
    const existingIdx = this.callLogs.findIndex(
      (c) =>
        (isLeadCall ? (c.lead_id === lead!.id || c.student_id === lead!.id) : c.student_id === data.studentId && !c.lead_id) &&
        c.mentor_id === data.mentorId &&
        c.calendar_date === todayIST
    );
    let existingLog = existingIdx >= 0 ? this.callLogs[existingIdx] : undefined;

    let isNew = false;
    if (serverCallLog) {
      if (existingIdx >= 0) {
        this.callLogs[existingIdx] = serverCallLog;
      } else {
        isNew = true;
        this.callLogs.unshift(serverCallLog);
      }
      existingLog = serverCallLog;
    } else {
      const attempt: CallAttempt = {
        id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        call_log_id: existingLog ? existingLog.id : '',
        contact_used: data.contactUsed || 'PRIMARY',
        started_at: initiatedAt,
        duration_seconds: data.callDurationSec,
        call_connected: data.callConnected,
        spoke_with: data.callConnected === 'YES' ? data.spokeWith : undefined,
        not_connected_reason: data.callConnected === 'NO' ? data.notConnectedReason : undefined,
        disposition: resolvedDisposition,
        remark_text: cleanRemark,
        follow_up_date: effectiveFollowUpDate,
        follow_up_time: effectiveFollowUpTime,
        quality_flags: qualityEval.flags,
        quality_flag_reasons: qualityEval.reasons,
        is_high_priority: isHighPriorityCall,
      };

      const activity: CallActivity = {
        id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        call_log_id: existingLog ? existingLog.id : '',
        type: 'INITIAL_SUBMIT',
        disposition_after: resolvedDisposition,
        remark_text: cleanRemark,
        reminder_after: effectiveFollowUpDate,
        by_user: data.mentorName,
        created_at: nowIso,
      };

      if (existingLog) {
        attempt.call_log_id = existingLog.id;
        activity.call_log_id = existingLog.id;
        existingLog.attempts = [...(existingLog.attempts || []), attempt];
        existingLog.activities = [...(existingLog.activities || []), activity];
        existingLog.last_submitted_at = nowIso;
        existingLog.disposition = resolvedDisposition;
        existingLog.call_connected = data.callConnected;
        existingLog.spoke_with = data.callConnected === 'YES' ? data.spokeWith : undefined;
        existingLog.not_connected_reason = data.callConnected === 'NO' ? data.notConnectedReason : undefined;
        existingLog.call_source = existingLog.call_source || callSource;
        existingLog.campaign_outcome = data.campaignOutcome || existingLog.campaign_outcome;
        existingLog.remark = cleanRemark;
        existingLog.call_duration_sec += data.callDurationSec;
        existingLog.is_high_priority = Boolean(existingLog.is_high_priority || isHighPriorityCall);
        existingLog.task_id = existingLog.task_id || resolvedTask?.id;
        if (qualityEval.flags.length > 0) {
          existingLog.quality_flags = Array.from(
            new Set([...(existingLog.quality_flags || []), ...qualityEval.flags])
          );
          existingLog.quality_flag_reasons = Array.from(
            new Set([...(existingLog.quality_flag_reasons || []), ...qualityEval.reasons])
          );
          if (!existingLog.quality_review_status) existingLog.quality_review_status = 'UNREVIEWED';
        }
        if (auditResult.isSuspicious) {
          existingLog.is_suspicious = true;
          existingLog.suspicious_reason = auditResult.reason;
        }
        if (effectiveFollowUpDate) {
          existingLog.follow_up_date = effectiveFollowUpDate;
          existingLog.follow_up_time = effectiveFollowUpTime || '10:00';
          existingLog.follow_up_status = 'PENDING';
        } else {
          existingLog.follow_up_date = undefined;
          existingLog.follow_up_time = undefined;
          existingLog.follow_up_status = 'CLEARED';
        }
      } else {
        isNew = true;
        const newLogId = `call-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
        attempt.call_log_id = newLogId;
        activity.call_log_id = newLogId;

        existingLog = {
          id: newLogId,
          task_id: resolvedTask?.id,
          student_id: isLeadCall ? lead!.id : data.studentId,
          lead_id: isLeadCall ? lead!.id : undefined,
          call_source: callSource,
          mentor_id: data.mentorId,
          mentor_name: data.mentorName,
          campaign_id: data.campaignId || resolvedTask?.campaign_id,
          campaign_outcome: data.campaignOutcome,
          academic_session_id: student?.academic_session_id || this.activeSessionId,
          call_date: todayIST,
          calendar_date: todayIST,
          call_initiated_at: initiatedAt,
          first_initiated_at: initiatedAt,
          last_submitted_at: nowIso,
          latency_seconds: auditResult.latencySeconds,
          is_suspicious: auditResult.isSuspicious,
          suspicious_reason: auditResult.reason,
          disposition: resolvedDisposition,
          call_connected: data.callConnected,
          spoke_with: data.callConnected === 'YES' ? data.spokeWith : undefined,
          not_connected_reason: data.callConnected === 'NO' ? data.notConnectedReason : undefined,
          call_duration_sec: data.callDurationSec,
          remark: cleanRemark,
          call_type: 'OUTBOUND',
          status: 'SUBMITTED',
          is_inbound_override: false,
          is_locked: false,
          follow_up_date: effectiveFollowUpDate,
          follow_up_time: effectiveFollowUpDate ? effectiveFollowUpTime || '10:00' : undefined,
          follow_up_status: effectiveFollowUpDate ? 'PENDING' : undefined,
          quality_flags: qualityEval.flags,
          quality_flag_reasons: qualityEval.reasons,
          quality_review_status: qualityEval.flags.length > 0 ? 'UNREVIEWED' : undefined,
          is_high_priority: isHighPriorityCall,
          attempts: [attempt],
          activities: [activity],
        };
        this.callLogs.unshift(existingLog);
      }
    }

    if (lead) {
      lead.last_call_date = todayIST;
      lead.last_remark = cleanRemark;
      if (isStructured) {
        if (data.callConnected === 'YES') {
          lead.status = 'CONVERTED';
          lead.completed_at = lead.completed_at || nowIso;
        } else {
          lead.status = 'CONTACTED';
        }
      } else if (resolvedDisposition === 'CONNECTED' || resolvedDisposition === 'WRONG_NUMBER') {
        lead.status = resolvedDisposition === 'CONNECTED' ? 'CONVERTED' : 'DROPPED';
        lead.completed_at = lead.completed_at || nowIso;
      } else {
        lead.status = 'CONTACTED';
      }
      this.saveLeads();
    }

    if (student) {
      student.last_call_date = todayIST;
      student.last_call_disposition = resolvedDisposition;
      student.call_status_today = 'CALLED_TODAY';
      student.active_reminder_date = effectiveFollowUpDate;
      if (resolvedDisposition === 'CONNECTED') {
        student.last_connected_at = nowIso;
      }

      const taskStatus: TaskStatus = isStructured
        ? data.callConnected === 'YES'
          ? 'COMPLETED'
          : 'ATTEMPTED'
        : resolvedDisposition === 'CONNECTED' || resolvedDisposition === 'WRONG_NUMBER'
        ? 'COMPLETED'
        : 'ATTEMPTED';

      if (resolvedTask) {
        resolvedTask.completion_status = taskStatus;
        if (taskStatus === 'COMPLETED') {
          resolvedTask.completed_at = nowIso;
        }
        this.saveAssignments();
      }
      this.saveStudents();
    }

    this.saveCalls();

    this.logAudit({
      user_name: data.mentorName,
      user_role: isFacultyCaller ? 'FACULTY' : 'MENTOR',
      action: 'CALL_SUBMIT',
      entity: isLeadCall ? 'ExternalLeadCallLog' : 'CallLog',
      entity_id: existingLog.id,
      meta: { disposition: resolvedDisposition, duration: data.callDurationSec, isSuspicious: auditResult.isSuspicious, callSource },
    });

    return { callLog: existingLog, isNewRow: isNew, initiatedAt };
  }

  public submitCallDisposition(data: {
    studentId: string;
    leadId?: string;
    taskId?: string;
    mentorId: string;
    mentorName: string;
    campaignId?: string;
    campaignOutcome?: string;
    disposition?: CallDisposition;
    callConnected?: CallConnectedStatus;
    spokeWith?: SpokeWithTarget;
    notConnectedReason?: NotConnectedReason;
    isHighPriority?: boolean;
    remark: string;
    followUpDate?: string;
    followUpTime?: string;
    callDurationSec: number;
    initiatedAt?: string | null;
    contactUsed?: 'PRIMARY' | 'ALTERNATE';
  }): { callLog: CallLog; isNewRow: boolean } {
    const res = this.applyCallDispositionLocally(data);
    void this.pushActionToServer('CALL_SUBMIT', { ...data, initiatedAt: res.initiatedAt });
    this.notifyListeners();
    return { callLog: res.callLog, isNewRow: res.isNewRow };
  }

  public async submitCallDispositionAsync(data: {
    studentId: string;
    leadId?: string;
    taskId?: string;
    mentorId: string;
    mentorName: string;
    campaignId?: string;
    campaignOutcome?: string;
    disposition?: CallDisposition;
    callConnected?: CallConnectedStatus;
    spokeWith?: SpokeWithTarget;
    notConnectedReason?: NotConnectedReason;
    isHighPriority?: boolean;
    remark: string;
    followUpDate?: string;
    followUpTime?: string;
    callDurationSec: number;
    initiatedAt?: string | null;
    contactUsed?: 'PRIMARY' | 'ALTERNATE';
  }): Promise<{ callLog: CallLog; isNewRow: boolean }> {
    const isLeadCall = Boolean(data.leadId);
    const lead = isLeadCall ? this.externalLeads.find((l) => l.id === data.leadId) : undefined;
    const student = !isLeadCall ? this.students.find((s) => s.admission_no === data.studentId) : undefined;
    if (!student && !lead) throw new Error(isLeadCall ? 'External lead not found' : 'Student not found');

    const sessionKey = isLeadCall ? `lead:${lead!.id}_${data.mentorId}` : `${data.studentId}_${data.mentorId}`;
    const activeSession = this.activeSessions.get(sessionKey);
    const initiatedAt = activeSession?.startedAt || data.initiatedAt || new Date().toISOString();

    const serverRes = await this.pushActionToServer('CALL_SUBMIT', { ...data, initiatedAt });
    if (!serverRes.ok) {
      throw new Error(serverRes.error || 'Failed to save call log to server.');
    }

    const res = this.applyCallDispositionLocally(data, serverRes.data?.callLog);
    if (serverRes.data?.mentorCoverageByStudent) {
      this.mentorCoverageByStudent = serverRes.data.mentorCoverageByStudent;
    }
    if (Array.isArray(serverRes.data?.mentorDueFollowups)) {
      this.mentorDueFollowups = serverRes.data.mentorDueFollowups;
    }
    this.notifyListeners();
    return { callLog: res.callLog, isNewRow: res.isNewRow };
  }

  private applyInboundOverrideLocally(
    params: {
      callId: string;
      newDisposition: CallDisposition;
      newRemark: string;
      newFollowUpDate?: string;
      clearFollowUp?: boolean;
      callerName?: string;
    },
    serverCallLog?: CallLog
  ): CallLog {
    const idx = this.callLogs.findIndex((c) => c.id === params.callId);
    if (idx === -1) throw new Error('Call log not found');
    const call = this.callLogs[idx];
    if (!canOverrideInboundToday(call)) {
      throw new Error('Call log locked: Same-day inbound callback window expires at midnight IST.');
    }

    const nowIso = new Date().toISOString();

    if (serverCallLog) {
      this.callLogs[idx] = serverCallLog;
    } else {
      const activity: CallActivity = {
        id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        call_log_id: call.id,
        type: 'INBOUND_UPDATE',
        disposition_after: params.newDisposition,
        remark_text: params.newRemark.trim(),
        reminder_after: params.clearFollowUp ? undefined : params.newFollowUpDate,
        by_user: params.callerName || call.mentor_name,
        created_at: nowIso,
      };

      call.activities = [...(call.activities || []), activity];
      call.is_inbound_override = true;
      call.original_disposition = call.original_disposition || call.disposition;
      call.original_remark = call.original_remark || call.remark;
      call.disposition = params.newDisposition;
      call.remark = `${call.remark} | [Inbound Callback]: ${params.newRemark.trim()}`;
      call.override_timestamp = nowIso;

      if (params.clearFollowUp) {
        call.follow_up_date = undefined;
        call.follow_up_status = 'CLEARED';
      } else if (params.newFollowUpDate) {
        call.follow_up_date = params.newFollowUpDate;
        call.follow_up_status = 'PENDING';
      }
    }

    const updatedCall = this.callLogs[idx];

    const student = this.students.find((s) => s.admission_no === updatedCall.student_id);
    if (student) {
      student.last_call_disposition = params.newDisposition;
      if (params.newDisposition === 'CONNECTED') {
        student.last_connected_at = nowIso;
      }
      student.active_reminder_date = params.clearFollowUp ? undefined : params.newFollowUpDate;
      this.saveStudents();
    }

    const task = this.campaignAssignments.find(
      (a) => a.student_id === updatedCall.student_id && a.mentor_id === updatedCall.mentor_id
    );
    if (task) {
      if (params.newDisposition === 'CONNECTED' || params.newDisposition === 'WRONG_NUMBER') {
        task.completion_status = 'COMPLETED';
        task.completed_at = nowIso;
      }
      this.saveAssignments();
    }

    this.saveCalls();

    this.logAudit({
      user_name: updatedCall.mentor_name,
      user_role: 'MENTOR',
      action: 'INBOUND_UPDATE',
      entity: 'CallLog',
      entity_id: updatedCall.id,
      meta: { newDisposition: params.newDisposition },
    });

    return updatedCall;
  }

  /**
   * Same-Day Inbound Callback Override (Section 9.5):
   * Valid until 11:59:59 PM IST of the call's day.
   * Appends to CallActivity without overwriting earlier notes.
   */
  public overrideInboundCallback(params: {
    callId: string;
    newDisposition: CallDisposition;
    newRemark: string;
    newFollowUpDate?: string;
    clearFollowUp?: boolean;
    callerName?: string;
  }): CallLog {
    const updatedCall = this.applyInboundOverrideLocally(params);
    void this.pushActionToServer('CALL_INBOUND_OVERRIDE', params);
    this.notifyListeners();
    return updatedCall;
  }

  public async overrideInboundCallbackAsync(params: {
    callId: string;
    newDisposition: CallDisposition;
    newRemark: string;
    newFollowUpDate?: string;
    clearFollowUp?: boolean;
    callerName?: string;
  }): Promise<CallLog> {
    const existing = this.callLogs.find((c) => c.id === params.callId);
    if (!existing) throw new Error('Call log not found');
    if (!canOverrideInboundToday(existing)) {
      throw new Error('Call log locked: Same-day inbound callback window expires at midnight IST.');
    }

    const serverRes = await this.pushActionToServer('CALL_INBOUND_OVERRIDE', params);
    if (!serverRes.ok) {
      throw new Error(serverRes.error || 'Failed to save inbound callback on server.');
    }

    const updatedCall = this.applyInboundOverrideLocally(params, serverRes.data?.callLog);
    this.notifyListeners();
    return updatedCall;
  }

  // --------------------------------------------------------------------------
  // MENTOR WORKSPACE 4-CHIP BUCKETS (Section 9.4)
  // --------------------------------------------------------------------------
  public getMentorAssignedBuckets(mentorId: string): {
    calledToday: CampaignAssignment[];
    remindersDue: CampaignAssignment[];
    pending: CampaignAssignment[];
    newCalls: CampaignAssignment[];
    monthlyDueCount: number;
  } {
    const todayIST = getTodayCalendarDate();
    const now = new Date();
    const thresholdDays = this.settings.pending_after_days;

    // Find all tasks assigned to this mentor
    const allMentorTasks = this.campaignAssignments.filter((a) => a.mentor_id === mentorId);

    // Attach student/lead objects
    const enrichedTasks = allMentorTasks.map((t) => {
      const student = this.students.find((s) => s.admission_no === t.student_id);
      return {
        ...t,
        student: student ? {
          ...student,
          student_mobile: maskPhoneNumber(student.student_mobile, 'MENTOR'),
          whatsapp_number: maskPhoneNumber(student.whatsapp_number, 'MENTOR'),
        } : undefined,
      };
    });

    const calledToday: CampaignAssignment[] = [];
    const remindersDue: CampaignAssignment[] = [];
    const pending: CampaignAssignment[] = [];
    const newCalls: CampaignAssignment[] = [];

    // Precedence top to bottom (D8):
    // 1. Called Today: has CallLog today (stays visible!)
    // 2. Reminders Due: pending reminder with remind_at <= todayIST
    // 3. Pending: unattempted and older than threshold (Overdue), or Attempted on earlier day
    // 4. New: assigned within threshold
    enrichedTasks.forEach((task) => {
      const studentId = task.student_id;
      const todayCall = this.callLogs.find(
        (c) => c.student_id === studentId && c.mentor_id === mentorId && c.calendar_date === todayIST
      );

      if (todayCall) {
        calledToday.push(task);
        return;
      }

      // Check reminder
      const student = this.students.find((s) => s.admission_no === studentId);
      if (student?.active_reminder_date && student.active_reminder_date <= todayIST) {
        remindersDue.push(task);
        return;
      }

      // If task is completed and not called today, it moves to Call History after midnight
      if (task.completion_status === 'COMPLETED') {
        return;
      }

      // Check age rule (D7)
      const assignedDay = istDay(task.assigned_date);
      const diffMs = now.getTime() - new Date(task.assigned_date).getTime();
      const ageDays = diffMs / (1000 * 60 * 60 * 24);

      if (task.completion_status === 'ATTEMPTED' || ageDays >= thresholdDays) {
        pending.push(task);
      } else {
        newCalls.push(task);
      }
    });

    // Monthly Rule (D10, 9.11): Students with no Connected call in 30 days
    const monthlyThresholdMs = this.settings.monthly_call_days * 24 * 60 * 60 * 1000;
    const monthlyDueCount = this.students.filter((s) => {
      if (s.mentor_id !== mentorId) return false;
      const lastConn = s.last_connected_at
        ? new Date(s.last_connected_at).getTime()
        : (s.created_at ? new Date(s.created_at).getTime() : now.getTime());
      return (now.getTime() - lastConn) > monthlyThresholdMs;
    }).length;

    return {
      calledToday,
      remindersDue,
      pending,
      newCalls,
      monthlyDueCount,
    };
  }

  public getMentorCallHistory(mentorId: string, limit: number = 100): CallLog[] {
    const todayIST = getTodayCalendarDate();
    const calls = this.callLogs.filter((c) => c.mentor_id === mentorId);

    // Apply strict remark privacy (Section 9.6): Remarks only visible if written by them TODAY
    return calls.slice(0, limit).map((c) => {
      const sanitized = getSanitizedRemarkForUser(c, mentorId, 'MENTOR');
      return {
        ...c,
        remark: sanitized.remark,
      };
    });
  }

  public getCallsForStudent(studentId: string, userRole: Role, currentUserId?: string): CallLog[] {
    const calls = this.callLogs.filter((c) => c.student_id === studentId);
    if (userRole === 'SUPER_ADMIN') {
      return calls;
    }
    // Mentor view: strict remark privacy
    return calls.map((c) => {
      const sanitized = getSanitizedRemarkForUser(c, currentUserId || '', 'MENTOR');
      return {
        ...c,
        remark: sanitized.remark,
      };
    });
  }

  // --------------------------------------------------------------------------
  // UNIVERSAL BULK SELECTOR ENGINE (Section 10.3)
  // --------------------------------------------------------------------------
  /**
   * Parses universal selection syntax:
   * - Presets: 'ALL', 10, 25, 50, 100, 250, 500
   * - Range text: "1-50", "60-90", "1-10, 15, 20-25" (1-indexed based on full sorted list)
   * - Exact count: N
   */
  public parseIndexRange(inputStr: string, totalRows: number): number[] {
    const cleaned = inputStr.trim();
    if (!cleaned) return [];

    const indices = new Set<number>();
    const parts = cleaned.split(',');

    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      if (trimmed.includes('-')) {
        const [startStr, endStr] = trimmed.split('-');
        const start = parseInt(startStr, 10);
        const end = parseInt(endStr, 10);
        if (isNaN(start) || isNaN(end) || start < 1 || end < start) {
          throw new Error(`Invalid range syntax: "${trimmed}". Expected format like "1-50" or "60-90".`);
        }
        for (let i = start; i <= Math.min(end, totalRows); i++) {
          indices.add(i - 1); // 0-indexed
        }
      } else {
        const single = parseInt(trimmed, 10);
        if (isNaN(single) || single < 1) {
          throw new Error(`Invalid row index: "${trimmed}". Expected positive number.`);
        }
        if (single <= totalRows) {
          indices.add(single - 1);
        }
      }
    }

    return Array.from(indices).sort((a, b) => a - b);
  }

  /**
   * Previews a bulk selection and stores a snapshot token valid for 10 minutes (Section 10.3).
   */
  public previewBulkSelection(params: {
    sessionId?: string;
    batch?: string;
    course?: string;
    mentorId?: string;
    search?: string;
    onlyUnassigned?: boolean;
    selectionMode: 'PRESET' | 'RANGE' | 'EXACT_COUNT';
    presetCount?: number | 'ALL';
    rangeString?: string;
    exactCount?: number;
    campaignId?: string;
  }): {
    snapshotToken: string;
    totalSelected: number;
    sampleRows: Student[];
    skippedAlreadyActive: number;
  } {
    // 1. Fetch entire matching filtered active list (exclude deactive students from calling)
    const queryRes = this.getStudents({
      page: 1,
      limit: 100000,
      sessionId: params.sessionId,
      batch: params.batch,
      course: params.course,
      mentorId: params.mentorId,
      search: params.search,
      unassignedOnly: params.onlyUnassigned,
      excludeDeactive: true,
      userRole: 'SUPER_ADMIN',
    });

    const fullList = queryRes.students;
    let selectedIndices: number[] = [];

    if (params.selectionMode === 'PRESET') {
      if (params.presetCount === 'ALL') {
        selectedIndices = fullList.map((_, i) => i);
      } else {
        const count = params.presetCount || 50;
        selectedIndices = fullList.slice(0, count).map((_, i) => i);
      }
    } else if (params.selectionMode === 'RANGE') {
      selectedIndices = this.parseIndexRange(params.rangeString || '', fullList.length);
    } else if (params.selectionMode === 'EXACT_COUNT') {
      const count = Math.max(1, params.exactCount || 1);
      selectedIndices = fullList.slice(0, count).map((_, i) => i);
    }

    const targetStudents = selectedIndices.map((i) => fullList[i]).filter(Boolean);

    // Check which ones are already active in this campaign or have active tasks
    let skipped = 0;
    const finalAdmissionNos: string[] = [];

    targetStudents.forEach((st) => {
      const hasActive = this.campaignAssignments.some(
        (a) => a.student_id === st.admission_no &&
               (params.campaignId ? a.campaign_id === params.campaignId : true) &&
               a.completion_status !== 'COMPLETED'
      );
      if (hasActive) {
        skipped++;
      } else {
        finalAdmissionNos.push(st.admission_no);
      }
    });

    const snapshotToken = `snap-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    this.selectionSnapshots.set(snapshotToken, {
      admissionNos: finalAdmissionNos,
      expiresAt: Date.now() + 10 * 60 * 1000, // 10 mins
    });

    const sample = finalAdmissionNos.slice(0, 5).map((adm) => this.students.find((s) => s.admission_no === adm)!).filter(Boolean);

    return {
      snapshotToken,
      totalSelected: finalAdmissionNos.length,
      sampleRows: sample,
      skippedAlreadyActive: skipped,
    };
  }

  /**
   * Confirms bulk assignment using snapshot token and splits equally among selected mentors (Section 10.3).
   */
  public confirmBulkAssignment(params: {
    snapshotToken: string;
    campaignId: string;
    targetMentorIds: string[];
    assignedDate?: string;
    dueDate?: string;
    callSource?: 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead';
    sourceRecordName?: string;
    priority?: 'Normal' | 'High' | 'Urgent';
    adminUser?: User;
  }): { assignedCount: number; mentorBreakdown: Record<string, number> } {
    const snap = this.selectionSnapshots.get(params.snapshotToken);
    if (!snap) throw new Error('Selection snapshot expired or invalid. Please preview selection again.');
    if (Date.now() > snap.expiresAt) {
      this.selectionSnapshots.delete(params.snapshotToken);
      throw new Error('Selection snapshot expired (10-minute limit). Please preview selection again.');
    }

    const campaign = this.campaigns.find((c) => c.id === params.campaignId);
    if (!campaign) throw new Error('Campaign not found');

    const mentorIds = params.targetMentorIds;
    if (mentorIds.length === 0) throw new Error('Please select at least one mentor.');

    const admissionNos = snap.admissionNos;
    const mentorBreakdown: Record<string, number> = {};
    mentorIds.forEach((m) => (mentorBreakdown[m] = 0));

    const assignDate = params.assignedDate || getTodayCalendarDate();
    const resolvedPriority: 'Normal' | 'High' | 'Urgent' = params.priority || 'Normal';

    // Equal split with contiguous blocks; first mentors take remainder (Section 10.3)
    const total = admissionNos.length;
    const baseCount = Math.floor(total / mentorIds.length);
    const remainder = total % mentorIds.length;

    const studentsMap = new Map<string, Student>();
    this.students.forEach((s) => studentsMap.set(s.admission_no, s));

    let currentIndex = 0;
    mentorIds.forEach((mentorId, idx) => {
      const take = baseCount + (idx < remainder ? 1 : 0);
      const mentorAdmissions = admissionNos.slice(currentIndex, currentIndex + take);
      currentIndex += take;

      mentorAdmissions.forEach((admNo) => {
        const st = studentsMap.get(admNo);
        const resolvedSourceName =
          params.callSource === 'Batch'
            ? params.sourceRecordName || st?.batch_name || 'General'
            : params.sourceRecordName || campaign.title;
        const assignment: CampaignAssignment = {
          id: `asg-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
          campaign_id: campaign.id,
          campaign_title: campaign.title,
          campaign_purpose: campaign.purpose,
          call_source: params.callSource || 'Campaign',
          source_record_name: resolvedSourceName,
          priority: resolvedPriority,
          student_id: admNo,
          mentor_id: mentorId,
          assigned_date: assignDate,
          due_date: params.dueDate,
          completion_status: 'ASSIGNED',
          assigned_by: params.adminUser?.name || 'Administrator',
        };
        this.campaignAssignments.push(assignment);
        mentorBreakdown[mentorId]++;
      });
    });

    this.saveAssignments();
    this.selectionSnapshots.delete(params.snapshotToken);

    if (params.adminUser) {
      this.logAudit({
        user_name: params.adminUser.name,
        user_role: params.adminUser.role,
        action: 'ASSIGNMENT',
        entity: 'Campaign',
        entity_id: campaign.id,
        meta: { totalAssigned: total, mentorBreakdown, callSource: params.callSource || 'Campaign', priority: resolvedPriority },
      });
    }

    this.pushActionToServer('BULK_ASSIGN', {
      campaignId: params.campaignId,
      targetMentorIds: params.targetMentorIds,
      assignedDate: assignDate,
      dueDate: params.dueDate,
      callSource: params.callSource,
      sourceRecordName: params.sourceRecordName,
      priority: resolvedPriority,
      admissionNos,
    });
    this.notifyListeners();

    return { assignedCount: total, mentorBreakdown };
  }

  /**
   * Returns a map of recordId -> { mentorId, mentorName } for students or leads
   * already allotted on a given IST calling date, preventing duplicate same-date allocation.
   */
  public getCallingAllocationsOnDate(
    callingDate: string,
    sourceType: 'BATCH' | 'EXTERNAL_LEAD' | 'INTERNAL_DATA'
  ): Map<string, { mentorId: string; mentorName: string }> {
    const normDate = this.normalizeDateIST(callingDate);
    const conflictMap = new Map<string, { mentorId: string; mentorName: string }>();
    if (!normDate) return conflictMap;

    const usersMap = new Map<string, User>();
    this.users.forEach((u) => usersMap.set(u.id, u));

    if (sourceType === 'BATCH') {
      this.campaignAssignments.forEach((a) => {
        if (a.completion_status === 'CANCELLED') return;
        const aDate = this.normalizeDateIST(a.assigned_date);
        if (aDate === normDate && !conflictMap.has(a.student_id)) {
          conflictMap.set(a.student_id, {
            mentorId: a.mentor_id,
            mentorName: usersMap.get(a.mentor_id)?.name || a.mentor_id,
          });
        }
      });
    } else {
      this.externalLeads.forEach((l) => {
        const cat = l.data_category || 'EXTERNAL_LEAD';
        if (cat !== sourceType || !l.assigned_to) return;
        const lDate = this.normalizeDateIST(l.assigned_date);
        if (lDate === normDate && !conflictMap.has(l.id)) {
          conflictMap.set(l.id, {
            mentorId: l.assigned_to,
            mentorName: usersMap.get(l.assigned_to)?.name || l.assigned_to,
          });
        }
      });
    }

    return conflictMap;
  }

  /**
   * Commits custom or equal per-mentor Smart Calling Allocation directly from live CRM data.
   * Enforces same-date duplicate blocking across mentors and persists to server/localStorage.
   */
  public commitSmartCallingAllocation(params: {
    sessionId: string;
    sourceType: 'BATCH' | 'EXTERNAL_LEAD' | 'INTERNAL_DATA';
    batchName?: string;
    purpose: string;
    allocationDate: string;
    priority: 'Normal' | 'High' | 'Urgent';
    allocations: { mentorId: string; recordIds: string[] }[];
    adminUser?: User;
  }): { totalAssigned: number; campaignId?: string; mentorBreakdown: Record<string, number> } {
    const cleanPurpose = params.purpose.trim();
    if (!cleanPurpose) {
      throw new Error('Calling purpose / reason is required.');
    }
    const assignDate = this.normalizeDateIST(params.allocationDate) || getTodayCalendarDate();
    const nonEmpty = params.allocations
      .map((item) => ({
        mentorId: item.mentorId,
        recordIds: Array.from(new Set(item.recordIds.filter(Boolean))),
      }))
      .filter((item) => item.recordIds.length > 0);

    if (nonEmpty.length === 0) {
      throw new Error('Please select at least one student or lead to allocate.');
    }

    // Check cross-mentor duplicate in the submitted plan
    const draftOwner = new Map<string, string>();
    const existingOnDate = this.getCallingAllocationsOnDate(assignDate, params.sourceType);
    const usersMap = new Map<string, User>();
    this.users.forEach((u) => usersMap.set(u.id, u));

    nonEmpty.forEach((entry) => {
      entry.recordIds.forEach((rid) => {
        const priorOwner = draftOwner.get(rid);
        if (priorOwner && priorOwner !== entry.mentorId) {
          throw new Error(
            `Record ${rid} is assigned to multiple mentors (${usersMap.get(priorOwner)?.name || priorOwner} and ${usersMap.get(entry.mentorId)?.name || entry.mentorId}).`
          );
        }
        draftOwner.set(rid, entry.mentorId);

        const dateConflict = existingOnDate.get(rid);
        if (dateConflict) {
          throw new Error(
            `Record ${rid} is already allotted to ${dateConflict.mentorName} on ${assignDate}.`
          );
        }
      });
    });

    const sourceLabel =
      params.sourceType === 'EXTERNAL_LEAD'
        ? 'External Leads'
        : params.sourceType === 'INTERNAL_DATA'
        ? 'Internal Data'
        : params.batchName && params.batchName !== 'ALL'
        ? params.batchName
        : 'All Batches';

    const mentorBreakdown: Record<string, number> = {};
    let totalAssigned = 0;
    let campaignId: string | undefined;

    if (params.sourceType === 'BATCH') {
      const targetMentorIds = nonEmpty.map((x) => x.mentorId);
      const campaign = this.createCampaign({
        title: `${cleanPurpose} (${sourceLabel} · ${assignDate})`,
        purpose: cleanPurpose,
        session_id: params.sessionId && params.sessionId !== 'ALL' ? params.sessionId : this.activeSessionId,
        assignment_date: assignDate,
        outcome_options: ['Connected', 'Callback Requested', 'Ringing / Busy', 'Wrong Number'],
        target_mentor_ids: targetMentorIds,
      });
      campaignId = campaign.id;

      const studentsMap = new Map<string, Student>();
      this.students.forEach((s) => studentsMap.set(s.admission_no, s));

      nonEmpty.forEach(({ recordIds }) => {
        recordIds.forEach((rid) => {
          if (studentsMap.get(rid)?.status === 'DEACTIVE') {
            throw new Error(`Student ${rid} is DEACTIVE and cannot be allocated to calling lists.`);
          }
        });
      });

      nonEmpty.forEach(({ mentorId, recordIds }) => {
        mentorBreakdown[mentorId] = (mentorBreakdown[mentorId] || 0) + recordIds.length;
        totalAssigned += recordIds.length;

        recordIds.forEach((admNo) => {
          const st = studentsMap.get(admNo);
          const resolvedSource =
            params.batchName && params.batchName !== 'ALL'
              ? params.batchName
              : st?.batch_name || 'General';
          const assignment: CampaignAssignment = {
            id: `asg-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
            campaign_id: campaign.id,
            campaign_title: campaign.title,
            campaign_purpose: campaign.purpose,
            call_source: 'Batch',
            source_record_name: resolvedSource,
            priority: params.priority || 'Normal',
            student_id: admNo,
            mentor_id: mentorId,
            assigned_date: assignDate,
            completion_status: 'ASSIGNED',
            assigned_by: params.adminUser?.name || 'Administrator',
          };
          this.campaignAssignments.push(assignment);
        });

        this.pushActionToServer('BULK_ASSIGN', {
          campaignId: campaign.id,
          targetMentorIds: [mentorId],
          assignedDate: assignDate,
          callSource: 'Batch',
          sourceRecordName: sourceLabel,
          priority: params.priority || 'Normal',
          admissionNos: recordIds,
        });
      });

      this.saveAssignments();
    } else {
      nonEmpty.forEach(({ mentorId, recordIds }) => {
        mentorBreakdown[mentorId] = (mentorBreakdown[mentorId] || 0) + recordIds.length;
        totalAssigned += recordIds.length;
        this.assignExternalLeads(recordIds, mentorId, assignDate);
      });
    }

    const logDetails = nonEmpty.map((item) => ({
      mentorId: item.mentorId,
      mentorName: usersMap.get(item.mentorId)?.name || item.mentorId,
      quantity: item.recordIds.length,
      recordIds: item.recordIds,
    }));

    this.logAudit({
      user_name: params.adminUser?.name || 'Administrator',
      user_role: params.adminUser?.role || 'SUPER_ADMIN',
      action: 'ASSIGNMENT',
      entity: 'SmartCallingAllocation',
      entity_id: campaignId || `smart-${Date.now()}`,
      meta: {
        smartAllocation: true,
        callingDate: assignDate,
        batchOrSource: sourceLabel,
        purpose: cleanPurpose,
        priority: params.priority,
        totalAssigned,
        details: logDetails,
      },
    });

    this.notifyListeners();
    return { totalAssigned, campaignId, mentorBreakdown };
  }

  /**
   * Returns unified Smart Calling Allocation & Campaign Assignment history rows
   * for the Upload Center -> Allocation History tab.
   */
  public getSmartAllocationHistoryRows(): SmartAllocationHistoryRow[] {
    const usersMap = new Map<string, User>();
    this.users.forEach((u) => usersMap.set(u.id, u));

    const rows: SmartAllocationHistoryRow[] = [];
    const seenKeys = new Set<string>();

    // 1. Smart Calling Allocation audit entries (covers Batch + External Leads + Internal Data)
    this.auditLogs.forEach((log) => {
      if (log.entity !== 'SmartCallingAllocation' || !log.meta?.smartAllocation) return;
      const details: any[] = Array.isArray(log.meta.details) ? log.meta.details : [];
      details.forEach((d, idx) => {
        const key = `${log.entity_id}::${d.mentorId}::${log.meta.callingDate}`;
        seenKeys.add(key);
        rows.push({
          id: `${log.id}-${idx}`,
          createdAt: log.created_at,
          callingDate: log.meta.callingDate || istDay(log.created_at),
          batchOrSource: log.meta.batchOrSource || 'General',
          purpose: log.meta.purpose || 'Calling Allocation',
          mentorId: d.mentorId,
          mentorName: d.mentorName || usersMap.get(d.mentorId)?.name || d.mentorId,
          quantity: Number(d.quantity || (d.recordIds?.length ?? 0)),
          recordIds: Array.isArray(d.recordIds) ? d.recordIds : [],
          assignedBy: log.user_name,
          status: log.meta.priority ? `${log.meta.priority} · Assigned` : 'Assigned',
        });
      });
    });

    // 2. Existing Campaign Assignments grouped by campaign + mentor + assigned_date + source
    const grouped = new Map<
      string,
      {
        campaignId: string;
        callingDate: string;
        batchOrSource: string;
        purpose: string;
        mentorId: string;
        mentorName: string;
        recordIds: string[];
        assignedBy: string;
        completedCount: number;
      }
    >();

    this.campaignAssignments.forEach((a) => {
      const callingDate = this.normalizeDateIST(a.assigned_date) || '—';
      const batchOrSource = a.source_record_name || a.campaign_title || 'Campaign';
      const dedupeKey = `${a.campaign_id}::${a.mentor_id}::${callingDate}`;
      if (seenKeys.has(dedupeKey)) return;

      const groupKey = `${dedupeKey}::${batchOrSource}`;
      let g = grouped.get(groupKey);
      if (!g) {
        g = {
          campaignId: a.campaign_id,
          callingDate,
          batchOrSource,
          purpose: a.campaign_purpose || a.campaign_title || 'Calling Drive',
          mentorId: a.mentor_id,
          mentorName: usersMap.get(a.mentor_id)?.name || a.mentor_id,
          recordIds: [],
          assignedBy: a.assigned_by || 'Administrator',
          completedCount: 0,
        };
        grouped.set(groupKey, g);
      }
      g.recordIds.push(a.student_id);
      if (a.completion_status === 'COMPLETED') g.completedCount += 1;
    });

    grouped.forEach((g, idx) => {
      rows.push({
        id: `asg-hist-${idx}`,
        createdAt: `${g.callingDate}T09:00:00.000Z`,
        callingDate: g.callingDate,
        batchOrSource: g.batchOrSource,
        purpose: g.purpose,
        mentorId: g.mentorId,
        mentorName: g.mentorName,
        quantity: g.recordIds.length,
        recordIds: g.recordIds,
        assignedBy: g.assignedBy,
        status:
          g.completedCount === g.recordIds.length
            ? 'Completed'
            : g.completedCount > 0
            ? `${g.completedCount}/${g.recordIds.length} Done`
            : 'Assigned',
      });
    });

    return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  // --------------------------------------------------------------------------
  // CAMPAIGNS (Section 10.1)
  // --------------------------------------------------------------------------
  public getCampaigns(): Campaign[] {
    return this.campaigns.filter((c) => c.status !== 'DELETED');
  }

  public createCampaign(data: {
    title: string;
    purpose: string;
    session_id?: string;
    assignment_date: string;
    due_date?: string;
    outcome_options: string[];
    target_mentor_ids: string[];
  }): Campaign {
    const newCamp: Campaign = {
      id: `camp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: data.title.trim(),
      purpose: data.purpose.trim(),
      session_id: data.session_id || this.activeSessionId,
      assignment_date: data.assignment_date,
      due_date: data.due_date,
      outcome_options: data.outcome_options.length > 0 ? data.outcome_options : ['Connected', 'Callback Requested', 'Wrong Number'],
      target_mentor_ids: data.target_mentor_ids,
      status: 'ACTIVE',
      created_at: new Date().toISOString(),
    };
    this.campaigns.unshift(newCamp);
    this.saveCampaigns();
    this.pushActionToServer('CAMPAIGN_CREATE', newCamp);
    this.notifyListeners();
    return newCamp;
  }

  public updateCampaign(id: string, partial: Partial<Campaign>): Campaign {
    const idx = this.campaigns.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error('Campaign not found');
    this.campaigns[idx] = { ...this.campaigns[idx], ...partial };
    this.saveCampaigns();
    this.pushActionToServer('CAMPAIGN_UPDATE', { id, partial });
    this.notifyListeners();
    return this.campaigns[idx];
  }

  public deleteCampaign(id: string, adminUser?: User): { affectedTasks: number; affectedCalls: number } {
    const idx = this.campaigns.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error('Campaign not found');

    const affectedTasks = this.campaignAssignments.filter((a) => a.campaign_id === id).length;
    const affectedCalls = this.callLogs.filter((c) => c.campaign_id === id).length;

    // Soft delete per Section 10.1 (call history is preserved!)
    this.campaigns[idx].status = 'DELETED';
    this.saveCampaigns();

    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'Campaign',
        entity_id: id,
        meta: { affectedTasks, affectedCalls },
      });
    }

    this.pushActionToServer('CAMPAIGN_DELETE', { id });
    this.notifyListeners();

    return { affectedTasks, affectedCalls };
  }

  // --------------------------------------------------------------------------
  // UPLOAD CENTER, BATCHES & ROLLBACK (Section 7.6)
  // --------------------------------------------------------------------------
  public recordUploadBatch(
    batch: Omit<UploadBatch, 'id' | 'uploaded_at'> & { id?: string }
  ): UploadBatch {
    const newBatch: UploadBatch = {
      uploaded_at: new Date().toISOString(),
      ...batch,
      id: batch.id || this.createUploadBatchId(),
    };
    this.uploadBatches.unshift(newBatch);
    this.saveBatches();
    this.recordOfflineOnlyAudit({
      activityType: 'Upload',
      module: 'Upload Center',
      description: `Imported ${newBatch.type} workbook "${newBatch.file_name}"`,
      status: newBatch.status === 'FAILED' ? 'Failed' : 'Success',
      recordId: newBatch.id,
      fileName: newBatch.file_name,
      fileType: newBatch.file_name.toLowerCase().endsWith('.csv') ? 'CSV' : 'Excel',
      totalRecords: newBatch.total_rows,
      successfulRecords: (newBatch.inserted_count || 0) + (newBatch.updated_count || 0),
      failedRecords: newBatch.error_count || 0,
      duplicateRecords: newBatch.unmatched_count || 0,
    });
    this.pushActionToServer('BATCH_RECORD', { batch: newBatch });
    this.notifyListeners();
    return newBatch;
  }

  public getUploadBatches(): UploadBatch[] {
    return this.uploadBatches;
  }

  public rollbackUploadBatch(batchId: string, adminUser?: User): {
    rolledBackCount: number;
    retainedCount: number;
  } {
    const batch = this.uploadBatches.find((b) => b.id === batchId);
    if (!batch) throw new Error('Upload batch not found');

    let rolledBack = 0;
    let retained = 0;

    if (batch.type === 'EXAM') {
      const before = this.exams.length;
      this.exams = this.exams.filter((e) => e.upload_batch_id !== batchId);
      rolledBack = before - this.exams.length;
      this.saveExams();
    } else if (batch.type === 'ATTENDANCE') {
      const before = this.attendance.length;
      this.attendance = this.attendance.filter((a) => a.upload_batch_id !== batchId);
      rolledBack = before - this.attendance.length;
      this.saveAttendance();
    } else if (batch.type === 'LEADS' || batch.type === 'INTERNAL_DATA') {
      this.externalLeads = this.externalLeads.filter((l) => {
        if (l.upload_batch_id !== batchId) return true;
        const hasHistory =
          this.callLogs.some((c) => c.lead_id === l.id || c.student_id === l.id) ||
          this.campaignAssignments.some((a) => a.student_id === l.id) ||
          Boolean(l.last_call_date) ||
          Boolean(l.last_remark && l.last_remark.trim()) ||
          (Boolean(l.status) && l.status !== 'NEW');
        if (hasHistory) {
          retained++;
          return true;
        }
        rolledBack++;
        return false;
      });
      this.saveLeads();
    } else {
      // ADMISSION (default)
      this.students.forEach((s) => {
        if (s.upload_batch_id === batchId && !s.deleted_at) {
          // If has call history or active campaign assignment, KEEP IT! (Section 7.6)
          const hasHistory =
            this.callLogs.some((c) => c.student_id === s.admission_no) ||
            this.campaignAssignments.some((a) => a.student_id === s.admission_no);
          if (hasHistory) {
            retained++;
          } else {
            s.deleted_at = new Date().toISOString();
            rolledBack++;
          }
        }
      });
      this.saveStudents();
    }

    batch.status = 'ROLLED_BACK';
    this.saveBatches();

    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'ROLLBACK',
        entity: 'UploadBatch',
        entity_id: batchId,
        meta: { type: batch.type, rolledBack, retained },
      });
    }

    this.recordOfflineOnlyAudit({
      activityType: 'Restore',
      module: 'Upload Center',
      description: `Rolled back ${batch.type} batch "${batch.file_name}" (${rolledBack} reversed, ${retained} retained)`,
      status: 'Success',
      recordId: batchId,
      fileName: batch.file_name,
      fieldName: 'Batch Status',
      previousValue: 'ACTIVE',
      newValue: 'ROLLED_BACK',
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });

    this.pushActionToServer('BATCH_ROLLBACK', { batchId });
    this.notifyListeners();

    return { rolledBackCount: rolledBack, retainedCount: retained };
  }

  public async rollbackUploadBatchAsync(batchId: string, adminUser?: User): Promise<{
    rolledBackCount: number;
    retainedCount: number;
    totalRows: number;
  }> {
    const batch = this.uploadBatches.find((b) => b.id === batchId);
    if (!batch) throw new Error('Upload batch not found');
    const totalRows = Number(batch.total_rows || 0);

    if (this.hasServerSession()) {
      const serverRes = await this.pushActionToServer('BATCH_ROLLBACK', { batchId });
      if (!serverRes.ok) {
        throw new Error(serverRes.error || 'Failed to roll back upload batch on server.');
      }
      await this.syncFromServer(true);
      return {
        rolledBackCount: Number(serverRes.data?.rolledBackCount ?? 0),
        retainedCount: Number(serverRes.data?.retainedCount ?? 0),
        totalRows,
      };
    }

    const localRes = this.rollbackUploadBatch(batchId, adminUser);
    return {
      ...localRes,
      totalRows,
    };
  }

  // --------------------------------------------------------------------------
  // 5 DEDICATED ADMIN REPORTS (Section 11)
  // --------------------------------------------------------------------------
  /**
   * Report A: Admission Report (completely separate from calling)
   */
  public getAdmissionReport(params: {
    sessionId?: string;
    from?: string;
    to?: string;
  }) {
    const session = params.sessionId || this.activeSessionId;
    let list = this.students.filter((s) => !s.deleted_at);
    if (session && session !== 'ALL') {
      list = list.filter((s) => s.academic_session_id === session || !s.academic_session_id);
    }

    const batchBreakdown: Record<string, number> = {};
    const courseBreakdown: Record<string, number> = {};
    const mentorBreakdown: Record<string, number> = {};

    list.forEach((s) => {
      const b = s.batch_name || 'General';
      batchBreakdown[b] = (batchBreakdown[b] || 0) + 1;

      const c = s.course_name || 'Unassigned';
      courseBreakdown[c] = (courseBreakdown[c] || 0) + 1;

      const m = s.mentor_name || 'Unmapped';
      mentorBreakdown[m] = (mentorBreakdown[m] || 0) + 1;
    });

    const uniqueSet = new Set(list.map((s) => s.cross_batch_group_key || s.admission_no));

    return {
      totalAdmissions: list.length,
      uniqueStudents: uniqueSet.size,
      crossBatchCount: list.filter((s) => s.is_cross_batch_enrolled).length,
      batchBreakdown,
      courseBreakdown,
      mentorBreakdown,
      studentsList: list,
    };
  }

  /**
   * Report B: Calling Report (disposition breakdown, calls vs attempts)
   */
  public getCallingReport(params: {
    sessionId?: string;
    campaignId?: string;
    mentorId?: string;
    batch?: string;
    disposition?: string;
    fromDate?: string;
    toDate?: string;
  }) {
    let calls = this.callLogs;
    if (params.sessionId && params.sessionId !== 'ALL') {
      calls = calls.filter((c) => c.academic_session_id === params.sessionId);
    }
    if (params.campaignId && params.campaignId !== 'ALL') {
      calls = calls.filter((c) => c.campaign_id === params.campaignId);
    }
    if (params.mentorId && params.mentorId !== 'ALL') {
      calls = calls.filter((c) => c.mentor_id === params.mentorId);
    }
    if (params.disposition && params.disposition !== 'ALL') {
      calls = calls.filter((c) => c.disposition === params.disposition);
    }
    if (params.fromDate) {
      calls = calls.filter((c) => c.calendar_date >= params.fromDate!);
    }
    if (params.toDate) {
      calls = calls.filter((c) => c.calendar_date <= params.toDate!);
    }

    const dispositionCounts: Record<string, number> = {};
    let totalAttempts = 0;

    calls.forEach((c) => {
      dispositionCounts[c.disposition] = (dispositionCounts[c.disposition] || 0) + 1;
      totalAttempts += c.attempts?.length || 1;
    });

    return {
      totalCalls: calls.length,
      totalAttempts,
      dispositionCounts,
      calls,
    };
  }

  /**
   * Report C: Mentor Tracking (one-to-one deep dive)
   */
  public getMentorTracking(mentorId: string, fromDate?: string, toDate?: string) {
    const mentor = this.users.find((u) => u.id === mentorId);
    if (!mentor) throw new Error('Mentor not found');

    let calls = this.callLogs.filter((c) => c.mentor_id === mentorId);
    if (fromDate) calls = calls.filter((c) => c.calendar_date >= fromDate);
    if (toDate) calls = calls.filter((c) => c.calendar_date <= toDate);

    const assignments = this.campaignAssignments.filter((a) => a.mentor_id === mentorId);
    const completedTasks = assignments.filter((a) => a.completion_status === 'COMPLETED').length;
    const pendingTasks = assignments.filter((a) => a.completion_status === 'ASSIGNED' || a.completion_status === 'ATTEMPTED').length;

    const suspiciousCount = calls.filter((c) => c.is_suspicious).length;

    const dispositionCounts: Record<string, number> = {};
    calls.forEach((c) => {
      dispositionCounts[c.disposition] = (dispositionCounts[c.disposition] || 0) + 1;
    });

    return {
      mentor,
      totalAssignedTasks: assignments.length,
      completedTasks,
      pendingTasks,
      totalCalls: calls.length,
      suspiciousCount,
      dispositionCounts,
      calls,
    };
  }

  /**
   * Report D: Batch-Wise Call Audit (ALL Batches or Individual Batch, including 0-call students)
   */
  public getBatchWiseCallAudit(
    batchOrCampaignId: string,
    filters?: {
      fromDate?: string;
      toDate?: string;
      mentorId?: string;
      search?: string;
    }
  ) {
    const activeSession = this.getActiveSession();
    let students: Student[] = [];

    if (!batchOrCampaignId || batchOrCampaignId === 'ALL') {
      students = this.students.filter(
        (s) =>
          !s.deleted_at &&
          (activeSession.id === 'ALL' || s.academic_session_id === activeSession.id || !s.academic_session_id)
      );
    } else {
      students = this.students.filter((s) => s.batch_name === batchOrCampaignId && !s.deleted_at);
      if (students.length === 0) {
        const asg = this.campaignAssignments.filter((a) => a.campaign_id === batchOrCampaignId);
        const studentIds = new Set(asg.map((a) => a.student_id));
        students = this.students.filter((s) => studentIds.has(s.admission_no) && !s.deleted_at);
      }
    }

    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      students = students.filter(
        (s) =>
          s.user_name.toLowerCase().includes(q) ||
          s.admission_no.toLowerCase().includes(q) ||
          (s.father_name && s.father_name.toLowerCase().includes(q)) ||
          (s.student_mobile && s.student_mobile.includes(q)) ||
          (s.batch_name && s.batch_name.toLowerCase().includes(q))
      );
    }

    const preEvents = this.getAttemptHistoryRows({
      fromDate: filters?.fromDate,
      toDate: filters?.toDate,
      mentorId: filters?.mentorId,
    }).filter((e) => !e.lead_id);
    const eventsByStudent = new Map<string, CallHistoryEventRow[]>();
    preEvents.forEach((ev) => {
      const arr = eventsByStudent.get(ev.student_id) || [];
      arr.push(ev);
      eventsByStudent.set(ev.student_id, arr);
    });

    const auditRows = students.map((st) => {
      let calls = this.callLogs.filter((c) => c.student_id === st.admission_no && !c.lead_id);
      if (filters?.fromDate) {
        calls = calls.filter((c) => this.normalizeDateIST(c.calendar_date || c.call_initiated_at) >= filters.fromDate!);
      }
      if (filters?.toDate) {
        calls = calls.filter((c) => this.normalizeDateIST(c.calendar_date || c.call_initiated_at) <= filters.toDate!);
      }
      if (filters?.mentorId && filters.mentorId !== 'ALL') {
        calls = calls.filter((c) => c.mentor_id === filters.mentorId);
      }

      let attemptsCount = 0;
      const mentorsWhoCalled = new Set<string>();
      let lastCallDate = '';

      calls.forEach((c) => {
        attemptsCount += c.activities?.length || c.attempts?.length || 1;
        mentorsWhoCalled.add(c.mentor_name);
        const dIst = this.normalizeDateIST(c.calendar_date || c.call_initiated_at);
        if (dIst && (!lastCallDate || dIst > lastCallDate)) {
          lastCallDate = dIst;
        }
      });

      const attemptEvents = eventsByStudent.get(st.admission_no) || [];

      return {
        student: st,
        callsCount: calls.length,
        attemptsCount,
        lastCallDate,
        mentorsWhoCalled: Array.from(mentorsWhoCalled).join(', '),
        calls,
        attemptEvents,
      };
    });

    // Sort contacted students first or keep stable batch/name order
    auditRows.sort((a, b) => {
      if (a.callsCount !== b.callsCount) return b.callsCount - a.callsCount;
      return a.student.user_name.localeCompare(b.student.user_name);
    });

    return {
      batchOrCampaign: !batchOrCampaignId || batchOrCampaignId === 'ALL' ? 'ALL_BATCHES' : batchOrCampaignId,
      totalStudents: students.length,
      contactedStudents: auditRows.filter((r) => r.callsCount > 0).length,
      zeroCallStudents: auditRows.filter((r) => r.callsCount === 0).length,
      auditRows,
    };
  }

  /**
   * Report E: Master Consolidated Campaign Report (Section 11.E)
   */
  public getConsolidatedCampaignReport(campaignId: string) {
    const campaign = this.campaigns.find((c) => c.id === campaignId);
    if (!campaign) throw new Error('Campaign not found');

    const assignments = this.campaignAssignments.filter((a) => a.campaign_id === campaignId);
    const calls = this.callLogs.filter((c) => c.campaign_id === campaignId);

    const mentorSplit: Record<string, { assigned: number; completed: number; connected: number }> = {};
    assignments.forEach((a) => {
      if (!mentorSplit[a.mentor_id]) {
        mentorSplit[a.mentor_id] = { assigned: 0, completed: 0, connected: 0 };
      }
      mentorSplit[a.mentor_id].assigned++;
      if (a.completion_status === 'COMPLETED') {
        mentorSplit[a.mentor_id].completed++;
      }
    });

    calls.forEach((c) => {
      if (mentorSplit[c.mentor_id] && c.disposition === 'CONNECTED') {
        mentorSplit[c.mentor_id].connected++;
      }
    });

    const dispositionCounts: Record<string, number> = {};
    const outcomeCounts: Record<string, number> = {};

    calls.forEach((c) => {
      dispositionCounts[c.disposition] = (dispositionCounts[c.disposition] || 0) + 1;
      if (c.campaign_outcome) {
        outcomeCounts[c.campaign_outcome] = (outcomeCounts[c.campaign_outcome] || 0) + 1;
      }
    });

    return {
      campaign,
      totalAssigned: assignments.length,
      totalCompleted: assignments.filter((a) => a.completion_status === 'COMPLETED').length,
      totalCalls: calls.length,
      mentorSplit,
      dispositionCounts,
      outcomeCounts,
      calls,
    };
  }

  // --------------------------------------------------------------------------
  // EXECUTIVE KPI ANALYTICS (Section 6 & 11)
  // --------------------------------------------------------------------------
  public getAnalytics(): CallAnalytics {
    const todayIST = getTodayCalendarDate();
    const callsToday = this.callLogs.filter((c) => c.calendar_date === todayIST);
    const activeSession = this.getActiveSession();

    let studentsInSession = this.students.filter((s) => !s.deleted_at);
    if (activeSession.id !== 'ALL') {
      studentsInSession = studentsInSession.filter((s) => s.academic_session_id === activeSession.id || !s.academic_session_id);
    }

    const dispositionBreakdown: Record<CallDisposition, number> = {
      CONNECTED: 0,
      BUSY: 0,
      SWITCHED_OFF: 0,
      NOT_REACHABLE: 0,
      RINGING_NO_RESPONSE: 0,
      CALLBACK_REQUESTED: 0,
      INVALID_NUMBER: 0,
      WRONG_NUMBER: 0,
      PARENT_BUSY: 0,
    };

    callsToday.forEach((c) => {
      dispositionBreakdown[c.disposition] = (dispositionBreakdown[c.disposition] || 0) + 1;
    });

    const activeMentors = this.users.filter((u) => u.role === 'MENTOR' && u.status !== 'INACTIVE');

    const mentorPerformance = activeMentors.map((m) => {
      const buckets = this.getMentorAssignedBuckets(m.id);
      const totalAssigned = buckets.calledToday.length + buckets.remindersDue.length + buckets.pending.length + buckets.newCalls.length;
      const completedCalls = this.callLogs.filter((c) => c.mentor_id === m.id && c.calendar_date === todayIST).length;

      return {
        mentorId: m.id,
        mentorName: m.name,
        designation: m.department || 'Senior Academic Mentor',
        totalAssigned,
        newCalls: buckets.newCalls.length,
        completedCalls,
        pendingOverdue: buckets.pending.length,
        remindersDue: buckets.remindersDue.length,
        monthlyOverdue: buckets.monthlyDueCount,
        completionRate: m.daily_call_goal > 0 ? Math.round((completedCalls / m.daily_call_goal) * 100) : 0,
      };
    });

    const campaignReports = this.campaigns.map((camp) => {
      const assigned = this.campaignAssignments.filter((a) => a.campaign_id === camp.id);
      const campCalls = this.callLogs.filter((c) => c.campaign_id === camp.id);
      const completed = assigned.filter((a) => a.completion_status === 'COMPLETED').length;
      const connected = campCalls.filter((c) => c.disposition === 'CONNECTED').length;

      const dispCounts: Record<string, number> = {};
      campCalls.forEach((c) => {
        dispCounts[c.disposition] = (dispCounts[c.disposition] || 0) + 1;
      });

      return {
        campaignId: camp.id,
        title: camp.title,
        purpose: camp.purpose,
        assignedCount: assigned.length,
        completedCount: completed,
        connectedCount: connected,
        dispositionCounts: dispCounts,
      };
    });

    const uniqueSet = new Set(studentsInSession.map((s) => this.resolveDirectoryProfileKey(s)));
    const crossBatchStats = this.getCrossBatchAnalytics(this.activeSessionId);

    return {
      totalStudents: studentsInSession.length,
      uniqueIndividualsCount: uniqueSet.size,
      crossBatchCount: crossBatchStats.totalUniqueStudents,
      singleCourseCount: Math.max(0, uniqueSet.size - crossBatchStats.totalUniqueStudents),
      callsLoggedToday: callsToday.length,
      suspiciousCallsCount: this.callLogs.filter((c) => c.is_suspicious).length,
      inboundCallbacksCount: callsToday.filter((c) => c.is_inbound_override).length,
      dueFollowupsCount: studentsInSession.filter((s) => s.active_reminder_date === todayIST).length,
      activeMentorsCount: activeMentors.length,
      dispositionBreakdown,
      mentorPerformance,
      campaignReports,
    };
  }

  // --------------------------------------------------------------------------
  // EXTERNAL LEADS (Section 7.5)
  // --------------------------------------------------------------------------
  public getExternalLeads(params: {
    page?: number;
    limit?: number;
    search?: string;
    mentorId?: string;
  }): { leads: ExternalLead[]; total: number } {
    const { page = 1, limit = 50, search = '', mentorId } = params;
    let list = this.externalLeads.filter((l) => !l.upload_batch_id || true);

    if (mentorId) {
      list = list.filter((l) => l.assigned_to === mentorId);
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((l) =>
        l.name.toLowerCase().includes(q) ||
        l.mobile.includes(q) ||
        (l.city && l.city.toLowerCase().includes(q)) ||
        (l.school && l.school.toLowerCase().includes(q))
      );
    }

    const total = list.length;
    const start = (page - 1) * limit;
    return {
      leads: list.slice(start, start + limit),
      total,
    };
  }

  public assignExternalLeads(leadIds: string[], mentorId: string, assignedDate?: string) {
    const assignDate = assignedDate || getTodayCalendarDate();
    this.externalLeads.forEach((l) => {
      if (leadIds.includes(l.id)) {
        l.assigned_to = mentorId;
        l.assigned_date = assignDate;
      }
    });
    this.saveLeads();
    this.pushActionToServer('LEADS_ASSIGN', { leadIds, mentorId, assignedDate: assignDate });
    this.notifyListeners();
  }

  public addExternalLeadsBatch(
    leads: Omit<ExternalLead, 'id' | 'created_at'>[],
    uploadBatchId?: string,
    fileName?: string
  ) {
    const existingMobiles = new Set(this.externalLeads.map((l) => l.mobile.replace(/\D/g, '')));
    const newItems: ExternalLead[] = [];

    leads.forEach((l) => {
      const cleanMobile = l.mobile.replace(/\D/g, '');
      const isDup = existingMobiles.has(cleanMobile);
      const leadItem: ExternalLead = {
        id: `lead-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        ...l,
        upload_batch_id: l.upload_batch_id || uploadBatchId,
        possible_duplicate: isDup,
        created_at: new Date().toISOString(),
      };
      existingMobiles.add(cleanMobile);
      newItems.push(leadItem);
    });

    this.externalLeads = [...newItems, ...this.externalLeads];
    this.saveLeads();
    this.pushActionToServer('LEADS_ADD_BATCH', { leads: newItems, uploadBatchId, fileName });
    this.notifyListeners();
    return newItems.length;
  }

  // --------------------------------------------------------------------------
  // ACADEMIC DATA: EXAMS & ATTENDANCE (Section 7.3 & 7.4)
  // --------------------------------------------------------------------------
  public addExamResults(results: ExamResult[], uploadBatchId?: string, fileName?: string) {
    const tagged = results.map((r) => ({
      ...r,
      upload_batch_id: r.upload_batch_id || uploadBatchId,
    }));
    this.exams = [...tagged, ...this.exams];
    this.saveExams();
    this.pushActionToServer('EXAMS_ADD', { results: tagged, uploadBatchId, fileName });
    this.notifyListeners();
  }

  public getExamResultForStudent(studentId: string): ExamResult | undefined {
    return this.exams.find((e) => e.student_id === studentId);
  }

  public addAttendanceRecords(records: AttendanceRecord[], uploadBatchId?: string, fileName?: string) {
    const tagged = records.map((r) => ({
      ...r,
      upload_batch_id: r.upload_batch_id || uploadBatchId,
    }));
    this.attendance = [...tagged, ...this.attendance];
    this.saveAttendance();
    this.pushActionToServer('ATTENDANCE_ADD', { records: tagged, uploadBatchId, fileName });
    this.notifyListeners();
  }

  public getAttendanceForStudent(studentId: string): AttendanceAggregation | null {
    const records = this.attendance.filter((a) => a.student_id === studentId);
    if (records.length === 0) return null;
    return aggregateAttendance(records);
  }

  // --------------------------------------------------------------------------
  // ADVANCED ATTENDANCE MODULE (Unified Dashboard, Sessions, Verification, Overrides)
  // --------------------------------------------------------------------------
  public getAttendanceRules(): AttendanceRulesConfig {
    return {
      ...DEFAULT_ATTENDANCE_RULES,
      ...(this.settings.attendance_rules || {}),
    };
  }

  public updateAttendanceRules(partial: Partial<AttendanceRulesConfig>, adminUser?: User) {
    const nextRules: AttendanceRulesConfig = {
      ...this.getAttendanceRules(),
      ...partial,
    };
    this.updateSettings({ attendance_rules: nextRules }, adminUser);
    return nextRules;
  }

  public getAttendanceSessions(): AttendanceClassSession[] {
    return [...this.attendanceSessions].sort((a, b) =>
      b.classDate.localeCompare(a.classDate) || b.scheduledStart.localeCompare(a.scheduledStart)
    );
  }

  public upsertAttendanceSession(
    input: Omit<AttendanceClassSession, 'id' | 'createdAt'> & { id?: string },
    adminUser?: User
  ): AttendanceClassSession {
    const nowIso = new Date().toISOString();
    const existing = input.id ? this.attendanceSessions.find((s) => s.id === input.id) : undefined;
    const session: AttendanceClassSession = {
      id: input.id || `attsess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      academicSessionId: input.academicSessionId || this.activeSessionId,
      course: input.course.trim(),
      batch: input.batch.trim(),
      subject: input.subject.trim(),
      className: input.className.trim(),
      classDate: input.classDate,
      scheduledStart: input.scheduledStart,
      scheduledEnd: input.scheduledEnd,
      createdBy: existing?.createdBy || adminUser?.name || input.createdBy || 'Admin',
      createdAt: existing?.createdAt || nowIso,
    };

    const idx = this.attendanceSessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) this.attendanceSessions[idx] = session;
    else this.attendanceSessions.unshift(session);

    this.saveAttendanceSessions();
    void this.pushActionToServer('ATTENDANCE_SESSION_UPSERT', { session });
    this.notifyListeners();
    return session;
  }

  public deleteAttendanceSession(sessionId: string) {
    this.attendanceSessions = this.attendanceSessions.filter((s) => s.id !== sessionId);
    this.attendanceLogs = this.attendanceLogs.filter((l) => l.sessionId !== sessionId);
    this.saveAttendanceSessions();
    this.saveAttendanceLogs();
    void this.pushActionToServer('ATTENDANCE_SESSION_DELETE', { sessionId });
    this.notifyListeners();
  }

  public getAttendanceSessionLogs(): AttendanceSessionLog[] {
    return [...this.attendanceLogs];
  }

  public getAttendanceOverrideAudits(): AttendanceOverrideAudit[] {
    return [...this.attendanceOverrides].sort((a, b) =>
      b.overriddenAt.localeCompare(a.overriddenAt)
    );
  }

  private buildLegacyAttendanceRow(
    studentAdmissionNo: string,
    session: AttendanceClassSession,
    status: AttendanceAdvancedStatus
  ): AttendanceRecord {
    const legacyStatus: 'P' | 'A' | 'L' =
      status === 'Present' || status === 'Late' ? 'P' : status === 'Partial' ? 'L' : 'A';
    return {
      id: `att-${session.id}-${studentAdmissionNo}`,
      student_id: studentAdmissionNo,
      date: session.classDate,
      time_slot: `${session.scheduledStart} - ${session.scheduledEnd}`,
      subject: session.subject,
      status: legacyStatus,
      faculty: session.createdBy,
    };
  }

  private upsertLegacyAttendanceRow(row: AttendanceRecord) {
    const idx = this.attendance.findIndex(
      (a) => a.student_id === row.student_id && a.date === row.date && a.subject === row.subject
    );
    if (idx >= 0) this.attendance[idx] = row;
    else this.attendance.unshift(row);
    this.saveAttendance();
  }

  public recordAttendanceSessionLog(input: {
    id?: string;
    sessionId: string;
    rawName: string;
    rawEmail?: string;
    rawAdmissionNo?: string;
    joinIntervals: AttendanceJoinInterval[];
  }): AttendanceSessionLog {
    const sess = this.attendanceSessions.find((s) => s.id === input.sessionId);
    if (!sess) throw new Error('Scheduled class session not found.');

    const classificationRes = classifyAttendanceAttendee(
      {
        rawName: input.rawName,
        rawEmail: input.rawEmail,
        rawAdmissionNo: input.rawAdmissionNo,
      },
      this.users,
      this.students
    );

    const existing = input.id ? this.attendanceLogs.find((l) => l.id === input.id) : undefined;
    const log: AttendanceSessionLog = {
      id: input.id || `attlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sessionId: sess.id,
      rawName: input.rawName.trim() || classificationRes.matchedStudent?.user_name || classificationRes.matchedAdminUser?.name || 'Unknown',
      rawEmail: input.rawEmail?.trim() || undefined,
      rawAdmissionNo: input.rawAdmissionNo?.trim() || undefined,
      joinIntervals: input.joinIntervals || [],
      classification: classificationRes.classification,
      matchMethod: classificationRes.matchMethod,
      matchedStudentAdmissionNo: classificationRes.matchedStudent?.admission_no,
      matchedStudentName: classificationRes.matchedStudent?.user_name,
      matchedEmail: classificationRes.matchedStudent?.email || classificationRes.matchedAdminUser?.email || input.rawEmail?.trim(),
      matchedBatch: classificationRes.matchedStudent?.batch_name || sess.batch,
      overrideStatus: existing?.overrideStatus,
      overrideReason: existing?.overrideReason,
      overriddenBy: existing?.overriddenBy,
      overriddenAt: existing?.overriddenAt,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };

    const idx = this.attendanceLogs.findIndex((l) => l.id === log.id);
    if (idx >= 0) this.attendanceLogs[idx] = log;
    else this.attendanceLogs.unshift(log);
    this.saveAttendanceLogs();

    let legacyRecord: AttendanceRecord | undefined;
    if (log.classification === 'STUDENT' && log.matchedStudentAdmissionNo) {
      const evalRes = evaluateJoinIntervals(
        log.joinIntervals,
        sess.scheduledStart,
        sess.scheduledEnd,
        this.getAttendanceRules()
      );
      legacyRecord = this.buildLegacyAttendanceRow(
        log.matchedStudentAdmissionNo,
        sess,
        log.overrideStatus || evalRes.computedStatus
      );
      this.upsertLegacyAttendanceRow(legacyRecord);
    }

    void this.pushActionToServer('ATTENDANCE_LOG_UPSERT', { log, legacyRecord });
    this.notifyListeners();
    return log;
  }

  public verifyAttendanceLog(
    logId: string,
    resolution: { action: 'MARK_ADMIN_HOST' | 'MAP_STUDENT'; studentAdmissionNo?: string },
    adminUser: User
  ): AttendanceSessionLog {
    const log = this.attendanceLogs.find((l) => l.id === logId);
    if (!log) throw new Error('Attendance log not found.');
    const sess = this.attendanceSessions.find((s) => s.id === log.sessionId);

    let legacyRecord: AttendanceRecord | undefined;
    if (resolution.action === 'MARK_ADMIN_HOST') {
      log.classification = 'ADMIN_HOST';
      log.matchMethod = 'CRM_ADMIN_EMAIL';
      log.matchedStudentAdmissionNo = undefined;
      log.matchedStudentName = undefined;
    } else if (resolution.action === 'MAP_STUDENT') {
      const student = this.students.find(
        (s) => !s.deleted_at && s.admission_no === resolution.studentAdmissionNo
      );
      if (!student) throw new Error('Selected CRM student not found.');
      log.classification = 'STUDENT';
      log.matchMethod = 'ADMISSION_NO';
      log.matchedStudentAdmissionNo = student.admission_no;
      log.matchedStudentName = student.user_name;
      log.matchedEmail = student.email || log.rawEmail;
      log.matchedBatch = student.batch_name || sess?.batch;

      if (sess) {
        const evalRes = evaluateJoinIntervals(
          log.joinIntervals,
          sess.scheduledStart,
          sess.scheduledEnd,
          this.getAttendanceRules()
        );
        legacyRecord = this.buildLegacyAttendanceRow(
          student.admission_no,
          sess,
          log.overrideStatus || evalRes.computedStatus
        );
        this.upsertLegacyAttendanceRow(legacyRecord);
      }
    }

    this.saveAttendanceLogs();
    this.logAudit({
      user_name: adminUser.name,
      user_role: adminUser.role,
      action: 'SETTINGS_CHANGE',
      entity: 'AttendanceVerification',
      entity_id: log.id,
      meta: { detail: `Verified attendance record as ${log.classification}` },
    });
    void this.pushActionToServer('ATTENDANCE_LOG_VERIFY', { log, legacyRecord });
    this.notifyListeners();
    return log;
  }

  public applyAttendanceManualOverride(params: {
    logId?: string;
    sessionId: string;
    studentAdmissionNo: string;
    correctedStatus: AttendanceAdvancedStatus;
    reason: string;
    adminUser: User;
  }): AttendanceOverrideAudit {
    const { logId, sessionId, studentAdmissionNo, correctedStatus, reason, adminUser } = params;
    if (adminUser.role !== 'SUPER_ADMIN') {
      throw new Error('Only Super Admin is authorized to override attendance status.');
    }
    if (!reason || !reason.trim()) {
      throw new Error('Override reason is required for audit trail.');
    }
    const sess = this.attendanceSessions.find((s) => s.id === sessionId);
    if (!sess) throw new Error('Scheduled class session not found.');

    const student = this.students.find(
      (s) => !s.deleted_at && s.admission_no === studentAdmissionNo
    );
    const rules = this.getAttendanceRules();
    const nowIso = new Date().toISOString();

    let log = logId ? this.attendanceLogs.find((l) => l.id === logId) : undefined;
    if (!log) {
      log = this.attendanceLogs.find(
        (l) => l.sessionId === sessionId && l.matchedStudentAdmissionNo === studentAdmissionNo
      );
    }

    let originalStatus: AttendanceAdvancedStatus = 'Absent';
    if (log) {
      const evalRes = evaluateJoinIntervals(
        log.joinIntervals,
        sess.scheduledStart,
        sess.scheduledEnd,
        rules
      );
      originalStatus = log.overrideStatus || evalRes.computedStatus;
    } else {
      log = {
        id: `attlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sessionId: sess.id,
        rawName: student?.user_name || studentAdmissionNo,
        rawEmail: student?.email,
        rawAdmissionNo: studentAdmissionNo,
        joinIntervals: [],
        classification: 'STUDENT',
        matchMethod: 'ADMISSION_NO',
        matchedStudentAdmissionNo: studentAdmissionNo,
        matchedStudentName: student?.user_name || studentAdmissionNo,
        matchedEmail: student?.email,
        matchedBatch: student?.batch_name || sess.batch,
        createdAt: nowIso,
      };
      this.attendanceLogs.unshift(log);
    }

    log.overrideStatus = correctedStatus;
    log.overrideReason = reason.trim();
    log.overriddenBy = adminUser.name;
    log.overriddenAt = nowIso;
    this.saveAttendanceLogs();

    const auditEntry: AttendanceOverrideAudit = {
      id: `attovr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      logId: log.id,
      sessionId: sess.id,
      studentId: studentAdmissionNo,
      studentName: log.matchedStudentName || student?.user_name || studentAdmissionNo,
      batch: sess.batch,
      subject: sess.subject,
      className: sess.className,
      classDate: sess.classDate,
      originalStatus,
      correctedStatus,
      reason: reason.trim(),
      overriddenBy: adminUser.name,
      overriddenAt: nowIso,
    };
    this.attendanceOverrides.unshift(auditEntry);
    this.saveAttendanceOverrides();

    const legacyRecord = this.buildLegacyAttendanceRow(studentAdmissionNo, sess, correctedStatus);
    this.upsertLegacyAttendanceRow(legacyRecord);

    this.logAudit({
      user_name: adminUser.name,
      user_role: adminUser.role,
      action: 'SETTINGS_CHANGE',
      entity: 'AttendanceOverride',
      entity_id: studentAdmissionNo,
      meta: {
        detail: `${auditEntry.studentName}: ${originalStatus} -> ${correctedStatus} (${reason.trim()})`,
      },
    });

    this.recordOfflineOnlyAudit({
      activityType: 'Edit',
      module: 'Attendance',
      description: `Overrode attendance for ${auditEntry.studentName} (${sess.className})`,
      status: 'Success',
      recordId: studentAdmissionNo,
      fieldName: 'Attendance Status',
      previousValue: originalStatus,
      newValue: correctedStatus,
      userId: adminUser.id,
      userName: adminUser.name,
      userRole: adminUser.role,
    });

    void this.pushActionToServer('ATTENDANCE_OVERRIDE_APPLY', {
      log,
      auditEntry,
      legacyRecord,
    });
    this.notifyListeners();
    return auditEntry;
  }

  public getEvaluatedAttendanceBundle(academicSessionId?: string): EvaluatedAttendanceBundle {
    return evaluateAttendanceScope({
      sessions: this.attendanceSessions,
      sessionLogs: this.attendanceLogs,
      legacyRecords: this.attendance,
      students: this.students,
      users: this.users,
      rules: this.getAttendanceRules(),
      academicSessionId,
    });
  }

  // --------------------------------------------------------------------------
  // EXAM ANALYSIS PRO MODULE (Definitions, Scores, At-Risk Call Follow-ups, Rules, Backup)
  // --------------------------------------------------------------------------
  public getExamRules(): ExamRulesConfig {
    return {
      ...DEFAULT_EXAM_RULES,
      ...(this.settings.exam_rules || {}),
    };
  }

  public updateExamRules(partial: Partial<ExamRulesConfig>, adminUser?: User): ExamRulesConfig {
    const current = this.getExamRules();
    const nextRules: ExamRulesConfig = {
      topperMinPct: Math.min(100, Math.max(50, Number(partial.topperMinPct ?? current.topperMinPct))),
      goodMinPct: Math.min(99, Math.max(30, Number(partial.goodMinPct ?? current.goodMinPct))),
      averageMinPct: Math.min(90, Math.max(10, Number(partial.averageMinPct ?? current.averageMinPct))),
      dropAlertPts: Math.min(80, Math.max(5, Number(partial.dropAlertPts ?? current.dropAlertPts))),
      consecutiveDeclineCount: Math.max(2, Number(partial.consecutiveDeclineCount ?? current.consecutiveDeclineCount)),
    };
    this.settings = { ...this.settings, exam_rules: nextRules };
    this.saveSettings();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'ExamRules',
        entity_id: 'exam-rules',
        meta: nextRules,
      });
    }
    const ruleChanges: ActivityAuditChangeDiff[] = [];
    (['topperMinPct', 'goodMinPct', 'averageMinPct', 'dropAlertPts', 'consecutiveDeclineCount'] as const).forEach((k) => {
      if (String(current[k]) !== String(nextRules[k])) {
        ruleChanges.push({ fieldName: k, previousValue: String(current[k]), newValue: String(nextRules[k]) });
      }
    });
    this.recordOfflineOnlyAudit({
      activityType: 'Edit',
      module: 'Exam Analysis',
      description: 'Updated Exam Analysis categorization & alert rules',
      status: 'Success',
      recordId: 'exam-rules',
      fieldName: ruleChanges[0]?.fieldName || 'Exam Rules',
      previousValue: ruleChanges[0]?.previousValue || JSON.stringify(current),
      newValue: ruleChanges[0]?.newValue || JSON.stringify(nextRules),
      changes: ruleChanges,
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });
    void this.pushActionToServer('EXAM_RULES_UPDATE', nextRules);
    this.notifyListeners();
    return nextRules;
  }

  public getExamDefinitions(): ExamDefinition[] {
    return [...this.examDefinitions].sort(
      (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)
    );
  }

  public upsertExamDefinition(
    input: Omit<ExamDefinition, 'id' | 'createdAt'> & { id?: string },
    adminUser?: User
  ): ExamDefinition {
    const nowIso = new Date().toISOString();
    const existing = input.id ? this.examDefinitions.find((e) => e.id === input.id) : undefined;
    const subjects = (input.subjects || [])
      .map((s) => s.trim())
      .filter(Boolean);
    const examDef: ExamDefinition = {
      id: input.id || `examdef-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      academicSessionId: input.academicSessionId || this.activeSessionId,
      date: input.date,
      course: input.course.trim(),
      subjects: subjects.length > 0 ? subjects : ['Physics', 'Chemistry', 'Mathematics'],
      maxMarks: Math.max(1, Number(input.maxMarks || 100)),
      passPct: Math.min(100, Math.max(1, Number(input.passPct ?? 35))),
      isDemo: existing?.isDemo ?? input.isDemo ?? false,
      createdBy: existing?.createdBy || adminUser?.name || input.createdBy || 'Admin',
      createdAt: existing?.createdAt || nowIso,
    };

    const idx = this.examDefinitions.findIndex((e) => e.id === examDef.id);
    if (idx >= 0) this.examDefinitions[idx] = examDef;
    else this.examDefinitions.push(examDef);

    this.saveExamDefinitions();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'ExamDefinition',
        entity_id: examDef.id,
        meta: { name: examDef.name, course: examDef.course, date: examDef.date },
      });
    }
    void this.pushActionToServer('EXAM_DEF_UPSERT', { examDef });
    this.notifyListeners();
    return examDef;
  }

  public deleteExamDefinition(examId: string, adminUser?: User) {
    this.examDefinitions = this.examDefinitions.filter((e) => e.id !== examId);
    this.examScores = this.examScores.filter((sc) => sc.examId !== examId);
    this.examCallFollowups = this.examCallFollowups.filter((f) => f.examId !== examId);
    this.saveExamDefinitions();
    this.saveExamScores();
    this.saveExamCallFollowups();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'ExamDefinitionDelete',
        entity_id: examId,
      });
    }
    void this.pushActionToServer('EXAM_DEF_DELETE', { examId });
    this.notifyListeners();
  }

  public getExamScores(examId?: string): ExamScoreRecord[] {
    return examId
      ? this.examScores.filter((sc) => sc.examId === examId)
      : [...this.examScores];
  }

  public importExamScores(
    examId: string,
    scores: ExamScoreRecord[],
    adminUser?: User
  ): { imported: number } {
    const examDef = this.examDefinitions.find((e) => e.id === examId);
    if (!examDef) throw new Error('Target examination definition not found.');

    scores.forEach((incoming) => {
      const idx = this.examScores.findIndex(
        (sc) =>
          sc.examId === incoming.examId &&
          sc.studentId === incoming.studentId &&
          sc.subject.toLowerCase() === incoming.subject.toLowerCase()
      );
      if (idx >= 0) this.examScores[idx] = incoming;
      else this.examScores.push(incoming);
    });
    this.saveExamScores();

    // Project aggregated ExamResult rows into legacy `this.exams` for Student 360 profile continuity
    const affectedStudents = new Set(scores.map((s) => s.studentId));
    const legacyResults: ExamResult[] = [];
    if (!examDef.isDemo) {
      affectedStudents.forEach((studentAdm) => {
        const studentScores = this.examScores.filter(
          (sc) => sc.examId === examId && sc.studentId === studentAdm
        );
        const present = studentScores.filter((sc) => sc.status === 'Present' && sc.obtainedMarks !== null);
        const total = present.reduce((sum, sc) => sum + Number(sc.obtainedMarks || 0), 0);
        const maxTotal = present.reduce((sum, sc) => sum + Number(sc.maxMarks || examDef.maxMarks || 100), 0);
        const pct = present.length > 0 && maxTotal > 0 ? round1((total / maxTotal) * 100) : 0;

        const findSub = (kw: string) =>
          present.find((sc) => sc.subject.toLowerCase().includes(kw))?.obtainedMarks ?? 0;

        const legacyRow: ExamResult = {
          id: `exam-${examId}-${studentAdm}`,
          student_id: studentAdm,
          exam_name: examDef.name,
          exam_date: examDef.date,
          physics_marks: Number(findSub('phys') || 0),
          chemistry_marks: Number(findSub('chem') || 0),
          math_marks: Number(findSub('math') || 0),
          biology_marks: Number(findSub('bio') || 0),
          total_marks: total,
          max_marks: maxTotal || examDef.maxMarks,
          percentage: pct,
        };
        legacyResults.push(legacyRow);

        const exIdx = this.exams.findIndex(
          (e) =>
            e.student_id === legacyRow.student_id &&
            e.exam_name === legacyRow.exam_name &&
            e.exam_date === legacyRow.exam_date
        );
        if (exIdx >= 0) this.exams[exIdx] = legacyRow;
        else this.exams.unshift(legacyRow);
      });
      this.saveExams();
    }

    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'UPLOAD',
        entity: 'ExamScores',
        entity_id: examId,
        meta: { importedRows: scores.length, examName: examDef.name },
      });
    }
    void this.pushActionToServer('EXAM_SCORES_IMPORT', {
      examId,
      scores,
      legacyResults,
    });
    this.notifyListeners();
    return { imported: scores.length };
  }

  public getExamCallRecords(): ExamCallRecord[] {
    return [...this.examCallFollowups];
  }

  public updateExamCallRecord(
    input: Partial<ExamCallRecord> & { examId: string; studentId: string },
    actor?: User
  ): ExamCallRecord {
    const key = `${input.examId}::${input.studentId}`;
    const existing = this.examCallFollowups.find((f) => f.key === key);
    const student = this.students.find((s) => !s.deleted_at && s.admission_no === input.studentId);
    const mentorList = this.users;

    let assignedMentorId =
      input.assignedMentorId !== undefined
        ? input.assignedMentorId
        : existing?.assignedMentorId ?? student?.mentor_id ?? '';
    let assignedMentorName =
      input.assignedMentorName !== undefined
        ? input.assignedMentorName
        : existing?.assignedMentorName ?? student?.mentor_name ?? '';

    if (assignedMentorId && !assignedMentorName) {
      const mUser = mentorList.find((u) => u.id === assignedMentorId);
      if (mUser) assignedMentorName = mUser.name;
    }

    const record: ExamCallRecord = {
      key,
      examId: input.examId,
      studentId: input.studentId,
      assignedMentorId,
      assignedMentorName,
      callStatus: input.callStatus ?? existing?.callStatus ?? 'Pending',
      followUpDate: input.followUpDate !== undefined ? input.followUpDate : existing?.followUpDate ?? '',
      notes: input.notes !== undefined ? input.notes : existing?.notes ?? '',
      updatedAt: new Date().toISOString(),
      updatedBy: actor?.name || existing?.updatedBy || 'CRM Staff',
    };

    const idx = this.examCallFollowups.findIndex((f) => f.key === key);
    if (idx >= 0) this.examCallFollowups[idx] = record;
    else this.examCallFollowups.unshift(record);

    this.saveExamCallFollowups();
    if (actor) {
      this.logAudit({
        user_name: actor.name,
        user_role: actor.role,
        action: 'CALL_SUBMIT',
        entity: 'ExamAtRiskFollowup',
        entity_id: input.studentId,
        meta: { examId: input.examId, callStatus: record.callStatus },
      });
    }
    void this.pushActionToServer('EXAM_CALL_UPDATE', { record });
    this.notifyListeners();
    return record;
  }

  public getStudentAttendancePctMap(academicSessionId?: string): Map<string, number> {
    const bundle = this.getEvaluatedAttendanceBundle(academicSessionId);
    const buckets = new Map<string, number[]>();
    bundle.studentRecords.forEach((r) => {
      if (!buckets.has(r.admissionNo)) buckets.set(r.admissionNo, []);
      buckets.get(r.admissionNo)!.push(r.attendancePercentage);
    });
    const out = new Map<string, number>();
    buckets.forEach((vals, admNo) => {
      if (vals.length > 0) {
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        out.set(admNo, round1(avg));
      }
    });
    this.students.forEach((s) => {
      if (!s.deleted_at && !out.has(s.admission_no) && typeof s.attendance_percentage === 'number') {
        out.set(s.admission_no, round1(s.attendance_percentage));
      }
    });
    return out;
  }

  public exportExamModuleBackup(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        module: 'narayana-exam-analysis-v1',
        examRules: this.getExamRules(),
        examDefinitions: this.examDefinitions,
        examScores: this.examScores,
        examCallFollowups: this.examCallFollowups,
      },
      null,
      2
    );
  }

  public restoreExamModuleBackup(jsonStr: string, adminUser?: User): { examsCount: number; scoresCount: number } {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || !Array.isArray(parsed.examDefinitions) || !Array.isArray(parsed.examScores)) {
      throw new Error('Invalid Exam Analysis backup JSON file.');
    }
    this.examDefinitions = parsed.examDefinitions;
    this.examScores = parsed.examScores;
    this.examCallFollowups = Array.isArray(parsed.examCallFollowups) ? parsed.examCallFollowups : [];
    const nextRules = parsed.examRules ? { ...DEFAULT_EXAM_RULES, ...parsed.examRules } : this.getExamRules();
    this.settings = { ...this.settings, exam_rules: nextRules };
    this.saveExamDefinitions();
    this.saveExamScores();
    this.saveExamCallFollowups();
    this.saveSettings();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'ExamBackupRestore',
        entity_id: 'exam-module',
        meta: { examsCount: this.examDefinitions.length, scoresCount: this.examScores.length },
      });
    }
    this.recordOfflineOnlyAudit({
      activityType: 'Restore',
      module: 'Exam Analysis',
      description: `Restored Exam Analysis backup (${this.examDefinitions.length} exams, ${this.examScores.length} scores)`,
      status: 'Success',
      recordId: 'exam-backup',
      totalRecords: this.examScores.length,
      successfulRecords: this.examScores.length,
      userId: adminUser?.id,
      userName: adminUser?.name,
      userRole: adminUser?.role,
    });
    void this.pushActionToServer('EXAM_BACKUP_RESTORE', {
      examDefinitions: this.examDefinitions,
      examScores: this.examScores,
      examCallFollowups: this.examCallFollowups,
      examRules: nextRules,
    });
    this.notifyListeners();
    return {
      examsCount: this.examDefinitions.length,
      scoresCount: this.examScores.length,
    };
  }

  // Initial Seed Generators
  private getInitialCampaigns(): Campaign[] {
    return [
      {
        id: 'camp-ptm-nov',
        title: 'PTM Attendance & Marks Review Drive',
        purpose: 'PTM',
        session_id: 'session-2026-27',
        assignment_date: getTodayCalendarDate(),
        outcome_options: ['Will Attend PTM', 'Cannot Attend', 'Parent Out of Station', 'Discussed Over Call'],
        target_mentor_ids: DEFAULT_CRM_USERS.filter((u) => u.role === 'MENTOR').map((u) => u.id),
        status: 'ACTIVE',
        created_at: new Date().toISOString(),
      },
      {
        id: 'camp-ioqm-special',
        title: 'IOQM Stage-1 Performance Counselling',
        purpose: 'IOQM',
        session_id: 'session-2026-27',
        assignment_date: getTodayCalendarDate(),
        outcome_options: ['Interested in Mock Tests', 'Needs Doubt Class', 'Registered for Exam', 'Not Interested'],
        target_mentor_ids: DEFAULT_CRM_USERS.filter((u) => u.role === 'MENTOR').slice(0, 5).map((u) => u.id),
        status: 'ACTIVE',
        created_at: new Date().toISOString(),
      },
    ];
  }

  private getInitialAssignments(): CampaignAssignment[] {
    const mentors = DEFAULT_CRM_USERS.filter((u) => u.role === 'MENTOR');
    if (mentors.length === 0) return [];

    const assignments: CampaignAssignment[] = [];
    const sampleStudents = this.students.slice(0, 30);

    sampleStudents.forEach((st, idx) => {
      const mentor = mentors[idx % mentors.length];
      assignments.push({
        id: `asg-init-${idx}`,
        campaign_id: 'camp-ptm-nov',
        campaign_title: 'PTM Attendance & Marks Review Drive',
        campaign_purpose: 'PTM',
        student_id: st.admission_no,
        mentor_id: mentor.id,
        assigned_date: getTodayCalendarDate(),
        completion_status: idx % 3 === 0 ? 'COMPLETED' : 'ASSIGNED',
        assigned_by: 'Dr. Abhishek Gupta',
      });
    });

    return assignments;
  }

  private getInitialCallLogs(): CallLog[] {
    return [];
  }

  private getInitialLeads(): ExternalLead[] {
    return [];
  }

  public getDuplicateCandidates(): Student[] {
    return this.students.filter((s) => s.is_potential_duplicate);
  }

  // --------------------------------------------------------------------------
  // AUTHENTICATION & SECURITY (Section 4.1 & 12)
  // --------------------------------------------------------------------------
  public hashPassword(plain: string): string {
    const salt = Math.random().toString(36).substring(2, 10) + Date.now().toString(36).slice(-4);
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const input = `${salt}:${plain}:narayana-crm-v1`;
    for (let round = 0; round < 64; round++) {
      for (let i = 0; i < input.length; i++) {
        const ch = input.charCodeAt(i);
        h1 ^= ch + round;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= (ch << 3) ^ round;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
    }
    const hex = ((h1 >>> 0).toString(16).padStart(8, '0')) + ((h2 >>> 0).toString(16).padStart(8, '0'));
    return `$v1$${salt}$${hex}`;
  }

  public verifyPassword(plain: string, storedHash: string): boolean {
    if (storedHash.startsWith('$v1$')) {
      const parts = storedHash.split('$');
      const salt = parts[2];
      const expectedHex = parts[3];
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      const input = `${salt}:${plain}:narayana-crm-v1`;
      for (let round = 0; round < 64; round++) {
        for (let i = 0; i < input.length; i++) {
          const ch = input.charCodeAt(i);
          h1 ^= ch + round;
          h1 = Math.imul(h1, 0x01000193);
          h2 ^= (ch << 3) ^ round;
          h2 = Math.imul(h2, 0x85ebca6b);
        }
      }
      const hex = ((h1 >>> 0).toString(16).padStart(8, '0')) + ((h2 >>> 0).toString(16).padStart(8, '0'));
      return hex === expectedHex;
    }
    if (storedHash.startsWith('bcrypt$12$')) {
      return storedHash.slice('bcrypt$12$'.length) === plain;
    }
    return storedHash === plain;
  }

  public authenticate(usernameOrEmail: string, password: string): { success: boolean; user?: User; error?: string } {
    const term = usernameOrEmail.trim().toLowerCase();
    const digitsOnly = usernameOrEmail.replace(/\D/g, '');
    const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : '';

    let user = this.users.find((u) => {
      if (u.email.toLowerCase() === term) return true;
      if (u.username && u.username.toLowerCase() === term) return true;
      if (u.name.toLowerCase() === term) return true;
      if (last10 && u.mobile_number && u.mobile_number.replace(/\D/g, '').endsWith(last10)) return true;
      if (last10 && u.mobile && u.mobile.replace(/\D/g, '').endsWith(last10)) return true;
      return false;
    });

    if (!user && term && !term.includes('@')) {
      const prefixMatches = this.users.filter((u) => {
        const prefix = String(u.email || '').trim().toLowerCase().split('@')[0];
        return Boolean(prefix && prefix === term);
      });
      if (prefixMatches.length === 1) {
        user = prefixMatches[0];
      }
    }

    // Generic error per Section 4.1 (do not reveal if username exists)
    const genericError = 'Invalid credentials. Please contact your Super Admin.';

    if (!user || user.status === 'INACTIVE') {
      this.recordOfflineOnlyAudit({
        activityType: 'Failed Login',
        module: 'CRM Auth',
        description: user ? `Failed login: deactivated account (${user.name})` : `Failed login for unrecognized identifier "${term}"`,
        status: 'Failed',
        errorMessage: user ? 'Account inactive' : 'Account not found',
        userId: user?.id || term || 'unknown',
        userName: user?.name || usernameOrEmail.trim() || 'Unknown',
        userRole: user?.role || 'SYSTEM',
        recordId: user?.id || term || 'unknown',
      });
      return { success: false, error: genericError };
    }

    // Check lockout (5 failures -> 15 min lock)
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const waitMin = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / (60 * 1000));
      return { success: false, error: `Account locked due to 5 failed attempts. Please retry in ${waitMin} minutes.` };
    }

    const envSeedPassword = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_SEED_ADMIN_PASSWORD) || '';
    const trimmedPassword = password.trim();
    let passwordValid = true;
    if (user.password_hash) {
      passwordValid =
        this.verifyPassword(password, user.password_hash) ||
        (trimmedPassword !== password && this.verifyPassword(trimmedPassword, user.password_hash));
    } else if (user.password) {
      passwordValid = user.password === password || (trimmedPassword !== password && user.password === trimmedPassword);
    } else if ((user.id === 'admin-1' || user.id === 'usr-admin-1' || user.role === 'SUPER_ADMIN') && envSeedPassword) {
      passwordValid = password === envSeedPassword;
    } else if (!trimmedPassword) {
      passwordValid = false;
    }

    if (!passwordValid) {
      const failed = (user.failed_logins || 0) + 1;
      user.failed_logins = failed;
      if (failed >= 5) {
        user.locked_until = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }
      this.saveUsers();
      this.recordOfflineOnlyAudit({
        activityType: 'Failed Login',
        module: 'CRM Auth',
        description: `Failed login for ${user.name}: incorrect password (attempt ${failed}/5)`,
        status: 'Failed',
        errorMessage: 'Incorrect password',
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        recordId: user.id,
      });
      return { success: false, error: genericError };
    }

    // Success: reset failed logins
    user.failed_logins = 0;
    user.locked_until = undefined;
    this.saveUsers();
    this.localSessionStartedAt = Date.now();

    this.logAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'LOGIN',
      entity: 'User',
      entity_id: user.id,
      meta: { timestamp: new Date().toISOString() },
    });

    this.recordOfflineOnlyAudit({
      activityType: 'Login',
      module: 'CRM Auth',
      description: `${user.name} signed in successfully`,
      status: 'Success',
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      recordId: user.id,
    });

    return { success: true, user };
  }

  public reportSecurityAlert(user: User, shortcut: string, detail?: string): void {
    const summary = detail || `Screenshot Attempt by ${user.name} (${shortcut})`;
    this.logAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'SECURITY_ALERT',
      entity: 'PrivacyShield',
      entity_id: summary,
      meta: { shortcut, detail: summary, userId: user.id, timestamp: new Date().toISOString() },
    });
    this.recordOfflineOnlyAudit({
      activityType: 'Security Alert',
      module: 'Privacy Shield',
      description: summary,
      status: 'Failed',
      errorMessage: summary,
      recordId: user.id,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
    });
    void this.pushActionToServer('SECURITY_ALERT', { shortcut, detail: summary });
    this.notifyListeners();
  }

  public recordFailedLogin(usernameOrEmail: string): { failedAttempts: number; isLocked: boolean } {
    const term = usernameOrEmail.trim().toLowerCase();
    const user = this.users.find(
      (u) => u.email.toLowerCase() === term || u.name.toLowerCase() === term || (u.mobile && u.mobile === term)
    );
    if (!user) {
      return { failedAttempts: 1, isLocked: false };
    }
    user.failed_logins = (user.failed_logins || 0) + 1;
    let isLocked = false;
    if (user.failed_logins >= 5) {
      user.locked_until = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      isLocked = true;
    }
    this.saveUsers();
    return { failedAttempts: user.failed_logins, isLocked };
  }

  public getAllStudents(): Student[] {
    return this.students.filter((s) => !s.deleted_at);
  }

  public registerAdmissionRecord(data: {
    admission_no: string;
    student_id?: string;
    student_name: string;
    father_name?: string;
    mother_name?: string;
    student_mobile?: string;
    whatsapp_number?: string;
    course_name?: string;
    batch_name?: string;
    mentor_id?: string;
    mentor_name?: string;
    admission_date?: string;
    academic_session_id?: string;
    state_name?: string;
    city?: string;
  }): { enrollment_id: string; profile_id: string; isUpdated: boolean } {
    const adm = data.admission_no.trim();
    const existing = this.students.find((s) => s.admission_no === adm && !s.deleted_at);
    const targetBatch = data.batch_name || data.course_name || 'General Batch';

    if (!existing && !this.isBatchActive(targetBatch)) {
      throw new Error(`Batch "${targetBatch}" is currently INACTIVE and cannot accept new admissions.`);
    }

    const nameKey = (data.student_name || '').trim().toLowerCase();
    const fatherKey = (data.father_name || '').trim().toLowerCase();
    const mobileKey = (data.student_mobile || '').replace(/\D/g, '').slice(-10);
    const personKey = data.student_id?.trim()
      ? `id:${data.student_id.trim()}`
      : !nameKey && !fatherKey && !mobileKey
      ? `adm:${adm}`
      : `${nameKey}|${fatherKey}|${mobileKey}`;
    const normalizedAdmDate = data.admission_date ? this.normalizeDateIST(data.admission_date) : '';

    if (existing) {
      // D1: admission_no is unique. Re-upload is an UPDATE, never a duplicate row!
      existing.student_name = data.student_name;
      existing.user_name = data.student_name;
      if (data.student_id) existing.student_id = data.student_id.trim();
      if (data.father_name) existing.father_name = data.father_name;
      if (data.student_mobile) existing.student_mobile = data.student_mobile;
      if (data.course_name) existing.course_name = data.course_name;
      if (data.batch_name) existing.batch_name = data.batch_name;
      if (data.mentor_id) existing.mentor_id = data.mentor_id;
      if (data.mentor_name) existing.mentor_name = data.mentor_name;
      if (data.state_name) existing.state_name = data.state_name;
      if (data.city) existing.city = data.city;
      if (normalizedAdmDate) existing.admission_date = normalizedAdmDate;
      this.students = this.processInitialStudents(this.students);
      this.saveStudents();
      return { enrollment_id: existing.id || existing.admission_no, profile_id: existing.cross_batch_group_key || personKey, isUpdated: true };
    }

    const newStudentId = `std-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    const newStudent: Student = {
      id: newStudentId,
      ...(data.student_id?.trim() ? { student_id: data.student_id.trim() } : {}),
      admission_no: adm,
      student_name: data.student_name,
      user_name: data.student_name,
      father_name: data.father_name || '',
      mother_name: data.mother_name || undefined,
      student_mobile: data.student_mobile || '',
      whatsapp_number: data.whatsapp_number || data.student_mobile || '',
      course_name: data.course_name || 'Classroom Program',
      batch_name: targetBatch,
      mentor_id: data.mentor_id,
      mentor_name: data.mentor_name,
      state_name: data.state_name,
      city: data.city,
      admission_date: normalizedAdmDate || getTodayCalendarDate(),
      academic_session_id: data.academic_session_id || this.activeSessionId,
      is_cross_batch_enrolled: false,
      cross_batch_group_key: personKey,
      created_at: new Date().toISOString(),
    };

    this.students.push(newStudent);
    this.students = this.processInitialStudents(this.students);
    this.saveStudents();

    return { enrollment_id: newStudentId, profile_id: personKey, isUpdated: false };
  }

  public async registerAdmissionRecordAsync(data: {
    admission_no: string;
    student_id?: string;
    student_name: string;
    father_name?: string;
    mother_name?: string;
    student_mobile?: string;
    whatsapp_number?: string;
    course_name?: string;
    batch_name?: string;
    mentor_id?: string;
    mentor_name?: string;
    admission_date?: string;
    academic_session_id?: string;
    state_name?: string;
    city?: string;
  }): Promise<{
    enrollment_id: string;
    profile_id: string;
    isUpdated: boolean;
    recovery?: AutoRecoveryReport;
  }> {
    const adm = data.admission_no.trim();
    const existing = this.students.find((s) => s.admission_no === adm && !s.deleted_at);
    const targetBatch = data.batch_name || data.course_name || 'General Batch';

    if (!existing && !this.isBatchActive(targetBatch)) {
      throw new Error(`Batch "${targetBatch}" is currently INACTIVE and cannot accept new admissions.`);
    }

    const resLocal = this.registerAdmissionRecord(data);
    const savedStudent = this.students.find((s) => s.admission_no === adm && !s.deleted_at);
    let recovery: AutoRecoveryReport | undefined;

    if (savedStudent && this.hasServerSession()) {
      const serverRes = await this.pushActionToServer('ADMISSIONS_REGISTER', {
        students: [savedStudent],
        fileName: 'Single_Student_Form',
      });
      if (!serverRes.ok) {
        // Revert local optimistic insert if server rejected (e.g., inactive batch)
        if (!resLocal.isUpdated) {
          this.students = this.students.filter((s) => s.admission_no !== adm);
          this.students = this.processInitialStudents(this.students);
          this.saveStudents();
        }
        throw new Error(serverRes.error || 'Failed to register student admission on server.');
      }
      recovery = serverRes.data?.recovery;
      await this.syncFromServer(true);
    } else {
      this.notifyListeners();
    }

    return { ...resLocal, recovery };
  }

  public async registerAdmissionsBatchAsync(
    students: Student[],
    fileName?: string,
    uploadBatchId?: string
  ): Promise<{ count: number; recovery?: AutoRecoveryReport }> {
    if (!students.length) return { count: 0 };

    const existingAdmSet = new Set(
      this.students.filter((s) => !s.deleted_at).map((s) => s.admission_no)
    );
    for (const st of students) {
      if (!existingAdmSet.has(st.admission_no) && st.batch_name && !this.isBatchActive(st.batch_name)) {
        throw new Error(
          `Batch "${st.batch_name}" is currently INACTIVE and cannot accept new admissions.`
        );
      }
    }

    const preparedStudents = students.map((st) => {
      const mName = st.mentor_name?.trim();
      const nextSt: Student =
        uploadBatchId && !existingAdmSet.has(st.admission_no) && !st.upload_batch_id
          ? { ...st, upload_batch_id: uploadBatchId }
          : { ...st };
      if (!nextSt.mentor_id && mName) {
        const matched = matchMentorUserByName(mName, this.users);
        if (matched) {
          nextSt.mentor_id = matched.id;
          nextSt.mentor_name = mName;
        }
      }
      return nextSt;
    });

    const res = await this.pushActionToServer('ADMISSIONS_REGISTER', {
      students: preparedStudents,
      fileName,
      uploadBatchId,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to save uploaded admissions on server.');
    }

    if (this.hasServerSession()) {
      await this.syncFromServer(true);
    } else {
      preparedStudents.forEach((st) => {
        const idx = this.students.findIndex((s) => s.admission_no === st.admission_no);
        if (idx >= 0) {
          const existing = this.students[idx];
          const hasManualTransfer = Array.isArray(existing.batch_history) && existing.batch_history.length > 0;
          const revertedFromManualBatch =
            hasManualTransfer &&
            Boolean(st.batch_name) &&
            existing.batch_history!.some((bh) => bh.fromBatch === st.batch_name) &&
            st.batch_name !== existing.batch_name;
          const latestTransfer = hasManualTransfer
            ? existing.batch_history![existing.batch_history!.length - 1]
            : undefined;
          const revertedFromManualCourse =
            revertedFromManualBatch &&
            Boolean(latestTransfer?.toCourse) &&
            Boolean(existing.course_name) &&
            (!st.course_name || existing.batch_history!.some((bh) => bh.fromCourse === st.course_name));

          this.students[idx] = {
            ...existing,
            ...st,
            upload_batch_id: existing.upload_batch_id,
            batch_name: revertedFromManualBatch ? existing.batch_name : (st.batch_name || existing.batch_name),
            course_name: revertedFromManualCourse ? existing.course_name : (st.course_name || existing.course_name),
          };
        } else {
          this.students.push(
            uploadBatchId && !st.upload_batch_id ? { ...st, upload_batch_id: uploadBatchId } : st
          );
        }
      });
      this.students = this.processInitialStudents(this.students);
      this.saveStudents();
      this.notifyListeners();
    }

    return { count: students.length, recovery: res.data?.recovery };
  }

  public recordExamResult(result: {
    enrollment_id: string;
    admission_no: string;
    exam_name: string;
    exam_date: string;
    subject_marks: Record<string, number>;
    total: number;
    max_total: number;
    percentage: number;
    rank?: number;
  }) {
    const existingIdx = this.exams.findIndex(
      (e) => e.student_id === result.admission_no && e.exam_name === result.exam_name && e.exam_date === result.exam_date
    );

    const examItem: ExamResult = {
      id: `exam-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      student_id: result.admission_no,
      exam_name: result.exam_name,
      exam_date: result.exam_date,
      physics_marks: result.subject_marks['Physics'] || 0,
      chemistry_marks: result.subject_marks['Chemistry'] || 0,
      math_marks: result.subject_marks['Math'] || result.subject_marks['Maths'] || 0,
      biology_marks: result.subject_marks['Biology'] || 0,
      total_marks: result.total,
      max_marks: result.max_total,
      percentage: result.percentage,
      rank: result.rank,
    };

    if (existingIdx >= 0) {
      this.exams[existingIdx] = examItem;
    } else {
      this.exams.unshift(examItem);
    }
    this.saveExams();
  }

  public getExamResultsForStudent(studentIdOrAdm: string): ExamResult[] {
    const student = this.students.find((s) => s.id === studentIdOrAdm || s.admission_no === studentIdOrAdm);
    const adm = student ? student.admission_no : studentIdOrAdm;
    return this.exams.filter((e) => e.student_id === adm);
  }

  public getDistinctBatches(): string[] {
    const set = new Set<string>();
    this.students.forEach((s) => {
      if (s.batch_name) set.add(s.batch_name);
    });
    return Array.from(set);
  }

  public getBatchCallAuditReport(batchName: string) {
    const auditRes = this.getBatchWiseCallAudit(batchName);
    return auditRes.auditRows.map((r) => ({
      admission_no: r.student.admission_no,
      student_name: r.student.student_name,
      father_name: r.student.father_name,
      batch_name: r.student.batch_name,
      call_count: r.callsCount,
      attempts_count: r.attemptsCount,
      mentors: r.mentorsWhoCalled,
      calls: r.calls,
    }));
  }

  public getMentorTrackingReport(mentorId: string, from?: string, to?: string) {
    const res = this.getMentorTracking(mentorId, from, to);
    return {
      mentorName: res.mentor.name,
      totalAssigned: res.totalAssignedTasks,
      completed: res.completedTasks,
      pending: res.pendingTasks,
      totalCalls: res.totalCalls,
      suspiciousCount: res.suspiciousCount,
      calls: res.calls,
    };
  }

  public getDashboardMetrics() {
    const analytics = this.getAnalytics();
    return {
      unique_students: analytics.uniqueIndividualsCount,
      total_admissions: analytics.totalStudents,
      cross_batch_count: analytics.crossBatchCount,
      single_course_count: analytics.singleCourseCount,
      completed_calls: analytics.callsLoggedToday,
      active_mentors: analytics.activeMentorsCount,
      suspicious_calls: analytics.suspiciousCallsCount,
    };
  }

  public createExternalLead(data: {
    name: string;
    mobile: string;
    city_school?: string;
    source_remarks?: string;
    extra?: Record<string, any>;
  }): ExternalLead {
    const lead: ExternalLead = {
      id: `lead-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: data.name,
      mobile: data.mobile,
      city: data.city_school,
      source: data.source_remarks,
      notes: data.source_remarks,
      extra_fields: data.extra,
      created_at: new Date().toISOString(),
    };
    this.externalLeads.unshift(lead);
    this.saveLeads();
    return lead;
  }

  public createBulkSelectionSnapshot(admissionNos: string[]): { token: string; admissionNos: string[] } {
    const token = `snap-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    this.selectionSnapshots.set(token, {
      admissionNos,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return { token, admissionNos };
  }

  public getMonthlyCallDueStudentsCount(): number {
    const now = Date.now();
    const thresholdMs = this.settings.monthly_call_days * 24 * 60 * 60 * 1000;
    return this.students.filter((s) => {
      if (!s.mentor_id || s.deleted_at) return false;
      const lastConn = s.last_connected_at
        ? new Date(s.last_connected_at).getTime()
        : (s.created_at ? new Date(s.created_at).getTime() : now);
      return (now - lastConn) > thresholdMs;
    }).length;
  }

  // --------------------------------------------------------------------------
  // PHASE 1 REPORTING, UNIFIED CALLING HISTORY, REMARK GROUPING & DAILY KPIs
  // --------------------------------------------------------------------------
  private normalizeRemarkText(remark: string | undefined | null): string {
    const clean = String(remark || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return clean;
  }

  private normalizeDateIST(dateVal: string | undefined | null): string {
    const raw = String(dateVal || '').trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    return istDay(raw);
  }

  private inferCallSource(c: CallLog): CallSourceType {
    if (c.call_source) return c.call_source;
    if (c.lead_id || String(c.student_id || '').startsWith('lead-')) {
      const lead = this.externalLeads.find((l) => l.id === (c.lead_id || c.student_id));
      return lead?.data_category === 'INTERNAL_DATA' ? 'INTERNAL_DATA' : 'EXTERNAL_LEAD';
    }
    if (c.campaign_id) return 'CAMPAIGN';
    const st = this.students.find((s) => s.admission_no === c.student_id);
    if (st?.mentor_id === c.mentor_id) return 'BATCH';
    return 'VOLUNTARY';
  }

  public getAttemptHistoryRows(filters?: {
    fromDate?: string;
    toDate?: string;
    mentorId?: string;
    batch?: string;
    campaignId?: string;
    callSource?: CallSourceType | 'ALL';
    remarkQuery?: string;
  }): CallHistoryEventRow[] {
    const events: CallHistoryEventRow[] = [];
    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });
    const leadsById = new Map<string, ExternalLead>();
    this.externalLeads.forEach((l) => leadsById.set(l.id, l));
    const campaignsById = new Map<string, Campaign>();
    this.campaigns.forEach((camp) => campaignsById.set(camp.id, camp));

    const activeUserIds = new Set(this.users.map((u) => u.id));
    const from = filters?.fromDate || undefined;
    const to = filters?.toDate || undefined;
    const mentorFilter = filters?.mentorId && filters.mentorId !== 'ALL' ? filters.mentorId : undefined;
    const batchFilter = filters?.batch && filters.batch !== 'ALL' ? filters.batch : undefined;
    const campFilter = filters?.campaignId && filters.campaignId !== 'ALL' ? filters.campaignId : undefined;
    const sourceFilter = filters?.callSource && filters.callSource !== 'ALL' ? filters.callSource : undefined;
    const remarkQ = filters?.remarkQuery && filters.remarkQuery !== 'ALL'
      ? this.normalizeRemarkText(filters.remarkQuery)
      : '';

    for (const c of this.callLogs) {
      if (mentorFilter === 'UNMAPPED') {
        if (c.mentor_id && activeUserIds.has(c.mentor_id)) continue;
      } else if (mentorFilter && c.mentor_id !== mentorFilter) {
        continue;
      }
      if (campFilter && c.campaign_id !== campFilter) continue;

      const source = this.inferCallSource(c);
      if (sourceFilter && source !== sourceFilter) continue;

      const isLead = Boolean(c.lead_id) || source === 'EXTERNAL_LEAD' || source === 'INTERNAL_DATA';
      const lead = isLead ? leadsById.get(c.lead_id || c.student_id) : undefined;
      const st = !isLead ? studentsByAdm.get(c.student_id) : undefined;

      const batchName = isLead
        ? (lead?.source_list || lead?.source || (source === 'INTERNAL_DATA' ? 'Internal Data' : 'External Lead'))
        : (st?.batch_name || 'General');
      if (batchFilter && batchName !== batchFilter) continue;

      const entityName = isLead
        ? (lead?.name || (source === 'INTERNAL_DATA' ? 'Internal Data Contact' : 'External Lead'))
        : (st?.user_name || `Student #${c.student_id}`);
      const fatherName = isLead ? (lead?.city || lead?.school || '') : (st?.father_name || '');
      const mobile = isLead ? (lead?.mobile || '—') : (st?.student_mobile || '—');
      const campTitle = c.campaign_id ? campaignsById.get(c.campaign_id)?.title : undefined;

      const activities = Array.isArray(c.activities) && c.activities.length > 0 ? c.activities : null;
      const attempts = Array.isArray(c.attempts) ? c.attempts : [];

      if (activities) {
        activities.forEach((act, idx) => {
          const tsIso = act.created_at || attempts[idx]?.started_at || c.call_initiated_at;
          const dateIST = tsIso ? istDay(tsIso) : c.calendar_date;
          if (from && dateIST < from) return;
          if (to && dateIST > to) return;

          const remarkText = String(act.remark_text || c.remark || '').trim();
          const remarkNorm = this.normalizeRemarkText(remarkText);
          if (remarkQ && !remarkNorm.includes(remarkQ)) return;

          const disp = act.disposition_after || c.disposition;
          const notConnReason =
            attempts[idx]?.not_connected_reason ||
            (idx === activities.length - 1 ? c.not_connected_reason : undefined);
          const outcomeLabel =
            disp === 'CONNECTED'
              ? 'Completed / Contacted'
              : notConnReason
              ? `Not Connected - ${notConnReason}`
              : disp === 'WRONG_NUMBER'
              ? 'Not Connected - Wrong Number'
              : 'Follow-up / Retry';

          events.push({
            id: act.id || `${c.id}_act_${idx}`,
            call_log_id: c.id,
            date_ist: dateIST,
            timestamp_iso: tsIso,
            student_id: c.student_id,
            lead_id: c.lead_id || (isLead ? c.student_id : undefined),
            entity_name: entityName,
            father_name: fatherName,
            batch_name: batchName,
            mobile,
            mentor_id: c.mentor_id,
            mentor_name: c.mentor_name,
            campaign_id: c.campaign_id,
            campaign_title: campTitle,
            call_source: source,
            disposition: disp,
            outcome_label: outcomeLabel,
            remark_text: remarkText,
            remark_normalized: remarkNorm,
            duration_seconds: attempts[idx]?.duration_seconds ?? (idx === 0 ? c.call_duration_sec : 0),
            latency_seconds: c.latency_seconds,
            is_suspicious: c.is_suspicious,
            follow_up_date: act.reminder_after || (idx === activities.length - 1 ? c.follow_up_date : undefined),
            attempt_number: idx + 1,
          });
        });
      } else {
        const dateIST = c.calendar_date || istDay(c.call_initiated_at);
        if (from && dateIST < from) continue;
        if (to && dateIST > to) continue;

        const remarkText = String(c.remark || '').trim();
        const remarkNorm = this.normalizeRemarkText(remarkText);
        if (remarkQ && !remarkNorm.includes(remarkQ)) continue;

        const outcomeLabel =
          c.disposition === 'CONNECTED'
            ? 'Completed / Contacted'
            : c.not_connected_reason
            ? `Not Connected - ${c.not_connected_reason}`
            : c.disposition === 'WRONG_NUMBER'
            ? 'Not Connected - Wrong Number'
            : 'Follow-up / Retry';

        events.push({
          id: `${c.id}_ev_0`,
          call_log_id: c.id,
          date_ist: dateIST,
          timestamp_iso: c.last_submitted_at || c.call_initiated_at,
          student_id: c.student_id,
          lead_id: c.lead_id || (isLead ? c.student_id : undefined),
          entity_name: entityName,
          father_name: fatherName,
          batch_name: batchName,
          mobile,
          mentor_id: c.mentor_id,
          mentor_name: c.mentor_name,
          campaign_id: c.campaign_id,
          campaign_title: campTitle,
          call_source: source,
          disposition: c.disposition,
          outcome_label: outcomeLabel,
          remark_text: remarkText,
          remark_normalized: remarkNorm,
          duration_seconds: c.call_duration_sec,
          latency_seconds: c.latency_seconds,
          is_suspicious: c.is_suspicious,
          follow_up_date: c.follow_up_date,
          attempt_number: 1,
        });
      }
    }

    events.sort((a, b) => new Date(b.timestamp_iso).getTime() - new Date(a.timestamp_iso).getTime());
    return events;
  }

  public groupRemarks(events: CallHistoryEventRow[]): RemarkGroupSummary[] {
    const groups = new Map<
      string,
      {
        variants: Map<string, number>;
        count: number;
        latestDateIST: string;
        mentors: Set<string>;
      }
    >();

    let totalWithRemark = 0;
    for (const ev of events) {
      if (!ev.remark_normalized) continue;
      totalWithRemark += 1;
      let entry = groups.get(ev.remark_normalized);
      if (!entry) {
        entry = {
          variants: new Map<string, number>(),
          count: 0,
          latestDateIST: ev.date_ist,
          mentors: new Set<string>(),
        };
        groups.set(ev.remark_normalized, entry);
      }
      entry.count += 1;
      entry.variants.set(ev.remark_text, (entry.variants.get(ev.remark_text) || 0) + 1);
      if (ev.date_ist > entry.latestDateIST) entry.latestDateIST = ev.date_ist;
      entry.mentors.add(ev.mentor_id);
    }

    const result: RemarkGroupSummary[] = [];
    groups.forEach((entry, normalizedKey) => {
      let bestDisplay = normalizedKey;
      let bestVotes = -1;
      entry.variants.forEach((votes, text) => {
        if (votes > bestVotes) {
          bestVotes = votes;
          bestDisplay = text;
        }
      });
      result.push({
        normalizedKey,
        displayRemark: bestDisplay,
        count: entry.count,
        percentage: totalWithRemark > 0 ? Math.round((entry.count / totalWithRemark) * 100) : 0,
        latestDateIST: entry.latestDateIST,
        mentorsCount: entry.mentors.size,
      });
    });

    result.sort((a, b) => b.count - a.count || a.displayRemark.localeCompare(b.displayRemark));
    return result;
  }

  public getMentorAdmissionReport(params: {
    mentorId?: string;
    batch?: string;
    fromDate?: string;
    toDate?: string;
    status?: string;
    searchQuery?: string;
  }): MentorAdmissionReport {
    const mentorId = params.mentorId || 'ALL';
    const batch = params.batch || 'ALL';
    const fromDate = params.fromDate ? this.normalizeDateIST(params.fromDate) : undefined;
    const toDate = params.toDate ? this.normalizeDateIST(params.toDate) : undefined;
    const status = params.status || 'ALL';
    const searchQuery = (params.searchQuery || '').trim().toLowerCase();
    const activeSession = this.getActiveSession();

    const activeUsersMap = new Map<string, User>();
    this.users.forEach((u) => activeUsersMap.set(u.id, u));

    const isReliableMentor = (s: Student) => Boolean(s.mentor_id && activeUsersMap.has(s.mentor_id));

    let sessionStudents = this.students.filter((s) => !s.deleted_at);
    if (activeSession.id !== 'ALL') {
      sessionStudents = sessionStudents.filter(
        (s) => s.academic_session_id === activeSession.id || !s.academic_session_id
      );
    }

    // Deduplicate identical admission_no entries defensively while keeping distinct seats
    const dedupedSessionMap = new Map<string, Student>();
    sessionStudents.forEach((s) => {
      if (!dedupedSessionMap.has(s.admission_no)) {
        dedupedSessionMap.set(s.admission_no, s);
      }
    });
    const allSessionStudents = Array.from(dedupedSessionMap.values());
    const allSessionBatches = Array.from(
      new Set(allSessionStudents.map((s) => s.batch_name || 'General'))
    ).sort();

    const mappedStudents = allSessionStudents.filter(isReliableMentor);
    const mappedCount = mappedStudents.length;
    const unmappedCount = allSessionStudents.length - mappedCount;

    const matchesNonMentorFilters = (s: Student, applyBatchFilter: boolean): boolean => {
      if (applyBatchFilter && batch && batch !== 'ALL' && (s.batch_name || 'General') !== batch) {
        return false;
      }
      if (status && status !== 'ALL') {
        const stLower = String(s.enrollment_status || 'Active').trim().toLowerCase();
        if (status.toUpperCase() === 'CANCELLED') {
          if (stLower !== 'cancelled') return false;
        } else if (status.toUpperCase() === 'ACTIVE') {
          if (stLower === 'cancelled') return false;
        }
      }
      if (fromDate || toDate) {
        const admDate = this.resolveStudentAdmissionDateIST(s);
        if (!admDate) return false;
        if (fromDate && admDate < fromDate) return false;
        if (toDate && admDate > toDate) return false;
      }
      if (searchQuery) {
        const hay = `${s.admission_no} ${s.user_name} ${s.father_name || ''} ${s.student_mobile || ''} ${s.batch_name || ''} ${s.course_name || ''} ${s.mentor_name || ''}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    };

    let mentorScoped: Student[];
    let mentorLabel = 'All Mentors';
    if (mentorId === 'UNMAPPED') {
      mentorScoped = allSessionStudents.filter((s) => !isReliableMentor(s));
      mentorLabel = 'Unmapped';
    } else if (mentorId === 'ALL') {
      mentorScoped = mappedStudents;
      mentorLabel = 'All Mentors';
    } else {
      mentorScoped = allSessionStudents.filter((s) => s.mentor_id === mentorId);
      const u = activeUsersMap.get(mentorId);
      mentorLabel = u ? u.name : mentorId;
    }

    const mentorScopedWithoutBatch = mentorScoped.filter((s) => matchesNonMentorFilters(s, false));
    const availableBatches = Array.from(
      new Set(mentorScopedWithoutBatch.map((s) => s.batch_name || 'General'))
    ).sort();

    const finalStudents = mentorScoped.filter((s) => matchesNonMentorFilters(s, true));
    const unmappedStudents = allSessionStudents.filter(
      (s) => !isReliableMentor(s) && matchesNonMentorFilters(s, true)
    );

    const batchCounts = new Map<
      string,
      { count: number; uniqueSet: Set<string>; mentorsSet: Set<string> }
    >();
    finalStudents.forEach((s) => {
      const b = s.batch_name || 'General';
      let entry = batchCounts.get(b);
      if (!entry) {
        entry = { count: 0, uniqueSet: new Set<string>(), mentorsSet: new Set<string>() };
        batchCounts.set(b, entry);
      }
      entry.count += 1;
      entry.uniqueSet.add(s.cross_batch_group_key || s.admission_no);
      if (isReliableMentor(s) && s.mentor_id) {
        entry.mentorsSet.add(s.mentor_id);
      }
    });

    const batchDetails = Array.from(batchCounts.entries())
      .map(([batchName, info]) => ({
        batchName,
        count: info.count,
        uniqueStudents: info.uniqueSet.size,
        mentorsCount: info.mentorsSet.size,
      }))
      .sort((a, b) => b.count - a.count || a.batchName.localeCompare(b.batchName));

    const batchBreakdown = batchDetails.map((b) => ({ batchName: b.batchName, count: b.count }));

    // Per-mentor breakdown (based on mapped students, respecting batch/date/status/search filters)
    const mentorStatsMap = new Map<
      string,
      { mentorId: string; mentorName: string; totalAdmissions: number; uniqueSet: Set<string>; batchesSet: Set<string> }
    >();
    const studentsForMentorBreakdown =
      mentorId === 'UNMAPPED'
        ? []
        : mappedStudents.filter((s) => matchesNonMentorFilters(s, true));

    studentsForMentorBreakdown.forEach((s) => {
      const mId = s.mentor_id!;
      const u = activeUsersMap.get(mId);
      let entry = mentorStatsMap.get(mId);
      if (!entry) {
        entry = {
          mentorId: mId,
          mentorName: u?.name || s.mentor_name || mId,
          totalAdmissions: 0,
          uniqueSet: new Set<string>(),
          batchesSet: new Set<string>(),
        };
        mentorStatsMap.set(mId, entry);
      }
      entry.totalAdmissions += 1;
      entry.uniqueSet.add(s.cross_batch_group_key || s.admission_no);
      entry.batchesSet.add(s.batch_name || 'General');
    });

    const mentorBreakdown = Array.from(mentorStatsMap.values())
      .map((m) => ({
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        totalAdmissions: m.totalAdmissions,
        uniqueStudents: m.uniqueSet.size,
        batchesCount: m.batchesSet.size,
      }))
      .sort((a, b) => b.totalAdmissions - a.totalAdmissions || a.mentorName.localeCompare(b.mentorName));

    const unmappedSummary = {
      mentorId: 'UNMAPPED' as const,
      mentorName: 'Unmapped' as const,
      totalAdmissions: unmappedStudents.length,
      uniqueStudents: new Set(unmappedStudents.map((s) => s.cross_batch_group_key || s.admission_no)).size,
      batchesCount: new Set(unmappedStudents.map((s) => s.batch_name || 'General')).size,
    };

    const uniqueSet = new Set(finalStudents.map((s) => s.cross_batch_group_key || s.admission_no));

    return {
      mentorId,
      mentorLabel,
      batch,
      fromDate,
      toDate,
      status,
      searchQuery: params.searchQuery || '',
      totalAdmissions: finalStudents.length,
      uniqueStudents: uniqueSet.size,
      crossBatchCount: finalStudents.filter((s) => s.is_cross_batch_enrolled).length,
      mappedCount,
      unmappedCount,
      mentorBreakdown,
      unmappedSummary,
      unmappedStudents,
      batchBreakdown,
      batchDetails,
      availableBatches,
      allSessionBatches,
      allSessionStudents,
      students: finalStudents,
    };
  }

  public getUnifiedCallingReport(params: {
    mentorId?: string;
    batch?: string;
    fromDate?: string;
    toDate?: string;
    assignmentDate?: string;
    callStatus?: 'ALL' | 'COMPLETED' | 'PENDING';
    searchQuery?: string;
    remarkQuery?: string;
  }): UnifiedCallingReport {
    const mentorId = params.mentorId || 'ALL';
    const batch = params.batch || 'ALL';
    const fromDate = params.fromDate || undefined;
    const toDate = params.toDate || undefined;
    const assignmentDate = params.assignmentDate ? this.normalizeDateIST(params.assignmentDate) : undefined;
    const callStatus = params.callStatus || 'ALL';
    const searchQuery = (params.searchQuery || '').trim().toLowerCase();
    const remarkQuery = params.remarkQuery || '';
    const todayIST = getTodayCalendarDate();
    const activeUserIds = new Set(this.users.map((u) => u.id));

    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });

    // Build lookup for task assigned dates
    const assignDateByCallLog = new Map<string, string>();
    const assignDatesByEntityMentor = new Map<string, Set<string>>();
    this.campaignAssignments.forEach((a) => {
      if (a.completion_status === 'CANCELLED') return;
      const dt = this.normalizeDateIST(a.assigned_date);
      if (!dt) return;
      const key = `${a.student_id}::${a.mentor_id}`;
      if (!assignDatesByEntityMentor.has(key)) assignDatesByEntityMentor.set(key, new Set());
      assignDatesByEntityMentor.get(key)!.add(dt);
    });
    this.externalLeads.forEach((l) => {
      if (!l.assigned_to) return;
      const dt = this.normalizeDateIST(l.assigned_date || l.created_at);
      if (!dt) return;
      const key = `${l.id}::${l.assigned_to}`;
      if (!assignDatesByEntityMentor.has(key)) assignDatesByEntityMentor.set(key, new Set());
      assignDatesByEntityMentor.get(key)!.add(dt);
    });
    const tasksById = new Map<string, CampaignAssignment>();
    this.campaignAssignments.forEach((a) => tasksById.set(a.id, a));
    this.callLogs.forEach((c) => {
      if (c.task_id && tasksById.has(c.task_id)) {
        const dt = this.normalizeDateIST(tasksById.get(c.task_id)!.assigned_date);
        if (dt) assignDateByCallLog.set(c.id, dt);
      }
    });

    const preEvents = this.getAttemptHistoryRows({
      fromDate,
      toDate,
      mentorId,
      batch,
    });

    const availableBatches = Array.from(
      new Set(
        this.getAttemptHistoryRows({ fromDate, toDate, mentorId }).map((e) => e.batch_name).filter(Boolean)
      )
    ).sort();

    const matchesExtraEventFilters = (ev: CallHistoryEventRow): boolean => {
      if (assignmentDate) {
        const directTaskDate = assignDateByCallLog.get(ev.call_log_id);
        const entityKey = `${ev.lead_id || ev.student_id}::${ev.mentor_id}`;
        const entityDates = assignDatesByEntityMentor.get(entityKey);
        const matchesDirect = directTaskDate === assignmentDate;
        const matchesEntity = Boolean(entityDates && entityDates.has(assignmentDate));
        if (!matchesDirect && !matchesEntity) return false;
      }
      if (callStatus !== 'ALL') {
        const isDone = ev.disposition === 'CONNECTED' || ev.disposition === 'WRONG_NUMBER';
        if (callStatus === 'COMPLETED' && !isDone) return false;
        if (callStatus === 'PENDING' && isDone) return false;
      }
      if (searchQuery) {
        const hay = `${ev.entity_name} ${ev.student_id} ${ev.lead_id || ''} ${ev.mobile} ${ev.batch_name} ${ev.mentor_name} ${ev.remark_text}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    };

    // Events before remark filter so remarkGroups always shows full breakdown for mentor/batch/date/status/search
    const baseEvents = preEvents.filter(matchesExtraEventFilters);
    const remarkGroups = this.groupRemarks(baseEvents);

    const normalizedQuery = remarkQuery && remarkQuery !== 'ALL' ? this.normalizeRemarkText(remarkQuery) : '';
    const events = normalizedQuery
      ? baseEvents.filter((ev) => ev.remark_normalized.includes(normalizedQuery))
      : baseEvents;

    // Matching assignments for KPIs and Batch-wise counts
    let tasks = this.campaignAssignments.filter((a) => a.completion_status !== 'CANCELLED');
    if (mentorId === 'UNMAPPED') {
      tasks = tasks.filter((a) => !a.mentor_id || !activeUserIds.has(a.mentor_id));
    } else if (mentorId !== 'ALL') {
      tasks = tasks.filter((a) => a.mentor_id === mentorId);
    }
    if (fromDate) {
      tasks = tasks.filter((a) => this.normalizeDateIST(a.assigned_date) >= fromDate);
    }
    if (toDate) {
      tasks = tasks.filter((a) => this.normalizeDateIST(a.assigned_date) <= toDate);
    }
    if (assignmentDate) {
      tasks = tasks.filter((a) => this.normalizeDateIST(a.assigned_date) === assignmentDate);
    }
    if (callStatus === 'COMPLETED') {
      tasks = tasks.filter((a) => a.completion_status === 'COMPLETED');
    } else if (callStatus === 'PENDING') {
      tasks = tasks.filter((a) => a.completion_status !== 'COMPLETED');
    }
    if (batch !== 'ALL') {
      tasks = tasks.filter((a) => (studentsByAdm.get(a.student_id)?.batch_name || 'General') === batch);
    }

    let leadsAssigned = this.externalLeads.filter((l) => Boolean(l.assigned_to));
    if (mentorId === 'UNMAPPED') {
      leadsAssigned = leadsAssigned.filter((l) => !l.assigned_to || !activeUserIds.has(l.assigned_to));
    } else if (mentorId !== 'ALL') {
      leadsAssigned = leadsAssigned.filter((l) => l.assigned_to === mentorId);
    }
    if (fromDate) {
      leadsAssigned = leadsAssigned.filter((l) => this.normalizeDateIST(l.assigned_date || l.created_at) >= fromDate);
    }
    if (toDate) {
      leadsAssigned = leadsAssigned.filter((l) => this.normalizeDateIST(l.assigned_date || l.created_at) <= toDate);
    }
    if (assignmentDate) {
      leadsAssigned = leadsAssigned.filter((l) => this.normalizeDateIST(l.assigned_date || l.created_at) === assignmentDate);
    }
    if (callStatus === 'COMPLETED') {
      leadsAssigned = leadsAssigned.filter((l) => l.status === 'CONVERTED' || l.status === 'DROPPED');
    } else if (callStatus === 'PENDING') {
      leadsAssigned = leadsAssigned.filter((l) => l.status !== 'CONVERTED' && l.status !== 'DROPPED');
    }
    if (batch !== 'ALL') {
      leadsAssigned = leadsAssigned.filter((l) => (l.source_list || 'External Lead') === batch);
    }

    const completedTasks = tasks.filter((t) => t.completion_status === 'COMPLETED').length;
    const completedLeads = leadsAssigned.filter(
      (l) => l.status === 'CONVERTED' || l.status === 'DROPPED'
    ).length;

    const totalAssigned = tasks.length + leadsAssigned.length;
    const completed = completedTasks + completedLeads;
    const pending = Math.max(0, totalAssigned - completed);

    const uniqueEntitySet = new Set(
      events.map((e) => (e.lead_id ? `L:${e.lead_id}` : `S:${e.student_id}`))
    );

    const suspiciousLogIds = new Set(events.filter((e) => e.is_suspicious).map((e) => e.call_log_id));
    const followUpRequiredCount = events.filter((ev) => Boolean(ev.follow_up_date)).length;
    const overdueFollowUpCount = events.filter((ev) => {
      if (!ev.follow_up_date) return false;
      const isDone = ev.disposition === 'CONNECTED' || ev.disposition === 'WRONG_NUMBER';
      return !isDone && ev.follow_up_date < todayIST;
    }).length;

    // Date-wise counts
    const dateMap = new Map<string, { entities: Set<string>; attempts: number; completed: number }>();
    events.forEach((ev) => {
      let bucket = dateMap.get(ev.date_ist);
      if (!bucket) {
        bucket = { entities: new Set(), attempts: 0, completed: 0 };
        dateMap.set(ev.date_ist, bucket);
      }
      bucket.attempts += 1;
      bucket.entities.add(ev.lead_id ? `L:${ev.lead_id}` : `S:${ev.student_id}`);
      if (ev.disposition === 'CONNECTED' || ev.disposition === 'WRONG_NUMBER') {
        bucket.completed += 1;
      }
    });

    const dateWiseCounts = Array.from(dateMap.entries())
      .map(([date, d]) => ({
        date,
        uniqueStudents: d.entities.size,
        attempts: d.attempts,
        completed: d.completed,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    // Batch-wise counts
    const batchMap = new Map<string, { assigned: number; completed: number; pending: number; attempts: number }>();
    tasks.forEach((t) => {
      const bName = studentsByAdm.get(t.student_id)?.batch_name || 'General';
      const entry = batchMap.get(bName) || { assigned: 0, completed: 0, pending: 0, attempts: 0 };
      entry.assigned += 1;
      if (t.completion_status === 'COMPLETED') entry.completed += 1;
      else entry.pending += 1;
      batchMap.set(bName, entry);
    });
    events.forEach((ev) => {
      const entry = batchMap.get(ev.batch_name) || { assigned: 0, completed: 0, pending: 0, attempts: 0 };
      entry.attempts += 1;
      batchMap.set(ev.batch_name, entry);
    });

    const batchWiseCounts = Array.from(batchMap.entries())
      .map(([batchName, b]) => ({ batchName, ...b }))
      .sort((a, b) => b.attempts - a.attempts || b.assigned - a.assigned);

    // Mentor-wise counts (combining assigned tasks + leads + call events)
    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));
    const mentorMap = new Map<
      string,
      {
        mentorId: string;
        mentorName: string;
        assigned: number;
        completed: number;
        pending: number;
        entities: Set<string>;
        attempts: number;
      }
    >();
    const ensureMentorRow = (mId: string, fallbackName?: string) => {
      const safeId = mId || 'UNMAPPED';
      let row = mentorMap.get(safeId);
      if (!row) {
        row = {
          mentorId: safeId,
          mentorName: safeId === 'UNMAPPED' ? 'Unmapped' : usersById.get(safeId)?.name || fallbackName || safeId,
          assigned: 0,
          completed: 0,
          pending: 0,
          entities: new Set(),
          attempts: 0,
        };
        mentorMap.set(safeId, row);
      }
      return row;
    };
    tasks.forEach((t) => {
      const row = ensureMentorRow(t.mentor_id);
      row.assigned += 1;
      if (t.completion_status === 'COMPLETED') row.completed += 1;
      else row.pending += 1;
    });
    leadsAssigned.forEach((l) => {
      const row = ensureMentorRow(l.assigned_to!);
      row.assigned += 1;
      if (l.status === 'CONVERTED' || l.status === 'DROPPED') row.completed += 1;
      else row.pending += 1;
    });
    events.forEach((ev) => {
      const row = ensureMentorRow(ev.mentor_id, ev.mentor_name);
      row.attempts += 1;
      row.entities.add(ev.lead_id ? `L:${ev.lead_id}` : `S:${ev.student_id}`);
    });

    const mentorWiseCounts = Array.from(mentorMap.values())
      .map((m) => ({
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        assigned: m.assigned,
        completed: m.completed,
        pending: m.pending,
        uniqueContacted: m.entities.size,
        attempts: m.attempts,
      }))
      .sort((a, b) => b.attempts - a.attempts || b.assigned - a.assigned);

    return {
      fromDate,
      toDate,
      assignmentDate,
      callStatus,
      searchQuery: params.searchQuery || '',
      mentorId,
      batch,
      remarkQuery,
      totalAssigned,
      completed,
      pending,
      totalAttempts: events.length,
      uniqueStudentsContacted: uniqueEntitySet.size,
      suspiciousCount: suspiciousLogIds.size,
      followUpRequiredCount,
      overdueFollowUpCount,
      availableBatches,
      remarkGroups,
      mentorWiseCounts,
      dateWiseCounts,
      batchWiseCounts,
      events,
    };
  }

  public getStudent360Summary(entityId: string, isLead: boolean = false): Student360Summary | null {
    const activeUsersMap = new Map<string, User>();
    this.users.forEach((u) => activeUsersMap.set(u.id, u));

    if (isLead) {
      const lead = this.externalLeads.find((l) => l.id === entityId);
      const events = this.getAttemptHistoryRows().filter((e) => e.lead_id === entityId || e.student_id === entityId);
      if (!lead && events.length === 0) return null;

      const mentorName = lead?.assigned_to
        ? activeUsersMap.get(lead.assigned_to)?.name || lead.assigned_to
        : events[0]?.mentor_name || 'Unmapped';
      const isUnmapped = !lead?.assigned_to || !activeUsersMap.has(lead.assigned_to);
      const completedCalls = events.filter((e) => e.disposition === 'CONNECTED' || e.disposition === 'WRONG_NUMBER').length;
      const latestCall = events[0];

      return {
        id: entityId,
        isLead: true,
        studentName: lead?.name || events[0]?.entity_name || 'External Lead',
        fatherName: lead?.city || lead?.school || '—',
        mobile: lead?.mobile || events[0]?.mobile || '—',
        admissionDate: this.normalizeDateIST(lead?.created_at) || '—',
        primaryBatch: lead?.source_list || lead?.source || events[0]?.batch_name || 'External Lead',
        mappedMentor: isUnmapped ? 'Unmapped' : mentorName,
        isUnmappedMentor: isUnmapped,
        previousMentor: 'None',
        assignmentDate: this.normalizeDateIST(lead?.assigned_date) || '—',
        totalAdmissions: 0,
        isCrossBatch: false,
        allEnrolledBatches: [lead?.source_list || lead?.source || 'External Lead'],
        totalCallsAssigned: lead?.assigned_to ? 1 : 0,
        completedCalls,
        pendingCalls: Math.max(0, (lead?.assigned_to ? 1 : 0) - completedCalls),
        totalAttempts: events.length,
        lastCallingDate: latestCall ? formatISTDateTime(latestCall.timestamp_iso) : 'No calls yet',
        lastCallingRemark: latestCall?.remark_text || 'No remark recorded',
        nextFollowUpDate: latestCall?.follow_up_date || 'None scheduled',
        timeline: events.map((c) => ({
          date: formatISTDateTime(c.timestamp_iso),
          text: `${c.outcome_label} by ${c.mentor_name || 'Unmapped'}${c.remark_text ? ` — "${c.remark_text}"` : ''}`,
          kind: 'CALL' as const,
        })),
      };
    }

    const primary = this.students.find((s) => s.admission_no === entityId && !s.deleted_at);
    const events = this.getAttemptHistoryRows().filter((e) => e.student_id === entityId && !e.lead_id);
    if (!primary && events.length === 0) return null;

    const siblingAdmissions = primary
      ? this.students.filter(
          (s) =>
            !s.deleted_at &&
            (s.admission_no === primary.admission_no ||
              (primary.cross_batch_group_key && s.cross_batch_group_key === primary.cross_batch_group_key))
        )
      : [];
    const allBatches = Array.from(new Set(siblingAdmissions.map((a) => a.batch_name).filter(Boolean)));
    const admNos = new Set(siblingAdmissions.map((a) => a.admission_no));
    admNos.add(entityId);

    const assignments = this.campaignAssignments.filter(
      (a) => admNos.has(a.student_id) && a.completion_status !== 'CANCELLED'
    );
    const completedAssignments = assignments.filter((a) => a.completion_status === 'COMPLETED').length;
    const pendingAssignments = Math.max(0, assignments.length - completedAssignments);
    const latestAssignDate = assignments
      .map((a) => this.normalizeDateIST(a.assigned_date))
      .filter(Boolean)
      .sort()
      .reverse()[0];

    const isReliable = Boolean(primary?.mentor_id && activeUsersMap.has(primary.mentor_id));
    const mappedMentor = isReliable
      ? activeUsersMap.get(primary!.mentor_id!)?.name || primary?.mentor_name || 'Unmapped'
      : 'Unmapped';
    const latestCall = events[0];
    const admDate = primary ? this.resolveStudentAdmissionDateIST(primary) || '—' : '—';

    const timeline = [
      ...siblingAdmissions.map((a) => ({
        sortKey: a.admission_date || a.created_at || '',
        date: this.resolveStudentAdmissionDateIST(a) || '—',
        text: `Enrolled in ${a.batch_name} (${a.enrollment_status || 'Active'})`,
        kind: 'ADMISSION' as const,
      })),
      ...events.map((c) => ({
        sortKey: c.timestamp_iso,
        date: formatISTDateTime(c.timestamp_iso),
        text: `${c.outcome_label} by ${c.mentor_name || 'Unmapped'}${c.remark_text ? ` — "${c.remark_text}"` : ''}`,
        kind: 'CALL' as const,
      })),
    ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    return {
      id: entityId,
      isLead: false,
      studentName: primary?.user_name || events[0]?.entity_name || `Student #${entityId}`,
      fatherName: primary?.father_name || '—',
      mobile: primary?.student_mobile || events[0]?.mobile || '—',
      admissionDate: admDate,
      primaryBatch: primary?.batch_name || events[0]?.batch_name || '—',
      mappedMentor,
      isUnmappedMentor: !isReliable,
      previousMentor: primary?.raw_mentor_name && primary.raw_mentor_name !== mappedMentor ? primary.raw_mentor_name : 'None',
      assignmentDate: latestAssignDate || '—',
      totalAdmissions: siblingAdmissions.length || 1,
      isCrossBatch: Boolean(primary?.is_cross_batch_enrolled || allBatches.length > 1),
      allEnrolledBatches: allBatches.length ? allBatches : [primary?.batch_name || '—'],
      totalCallsAssigned: assignments.length,
      completedCalls: completedAssignments,
      pendingCalls: pendingAssignments,
      totalAttempts: events.length,
      lastCallingDate: latestCall ? formatISTDateTime(latestCall.timestamp_iso) : 'No calls yet',
      lastCallingRemark: latestCall?.remark_text || 'No remark recorded',
      nextFollowUpDate: latestCall?.follow_up_date || 'None scheduled',
      timeline: timeline.map(({ date, text, kind }) => ({ date, text, kind })),
    };
  }

  public getDashboardDailyCallingReport(params?: {
    fromDate?: string;
    toDate?: string;
  }): DashboardDailyCallingReport {
    const todayIST = getTodayCalendarDate();
    let fromDate = params?.fromDate || todayIST;
    let toDate = params?.toDate || fromDate;
    if (fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }

    const prevDay = shiftISTDate(fromDate, -1);
    const activeSession = this.getActiveSession();

    const studentsByAdm = new Map<string, Student>();
    const batchTotalStudents = new Map<string, number>();
    this.students.forEach((s) => {
      if (s.deleted_at) return;
      studentsByAdm.set(s.admission_no, s);
      if (activeSession.id === 'ALL' || s.academic_session_id === activeSession.id || !s.academic_session_id) {
        const bName = s.batch_name || 'General';
        batchTotalStudents.set(bName, (batchTotalStudents.get(bName) || 0) + 1);
      }
    });

    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));

    // 1. Events in selected date range
    const rangeEvents = this.getAttemptHistoryRows({ fromDate, toDate });
    const totalCallAttempts = rangeEvents.length;
    const uniqueContactedCount = new Set(
      rangeEvents.map((e) => (e.lead_id ? `L:${e.lead_id}` : `S:${e.student_id}`))
    ).size;

    // 2. Campaign / Batch Tasks within range vs Carried-Forward Prior Pending
    const rangeTasks = this.campaignAssignments.filter((a) => {
      if (a.completion_status === 'CANCELLED') return false;
      const aDate = this.normalizeDateIST(a.assigned_date);
      return Boolean(aDate && aDate >= fromDate && aDate <= toDate);
    });
    const priorTasks = this.campaignAssignments.filter((a) => {
      if (a.completion_status === 'CANCELLED') return false;
      const aDate = this.normalizeDateIST(a.assigned_date);
      return Boolean(aDate && aDate < fromDate);
    });

    const getTaskCompletedDate = (a: CampaignAssignment): string | null => {
      if (a.completion_status !== 'COMPLETED') return null;
      if (a.completed_at) return this.normalizeDateIST(a.completed_at);
      // Legacy fallback: check latest connected/wrong_number call date for student+mentor
      const matchingCall = this.callLogs.find(
        (c) =>
          c.student_id === a.student_id &&
          c.mentor_id === a.mentor_id &&
          (c.disposition === 'CONNECTED' || c.disposition === 'WRONG_NUMBER')
      );
      return matchingCall
        ? this.normalizeDateIST(matchingCall.calendar_date || matchingCall.call_initiated_at)
        : this.normalizeDateIST(a.assigned_date);
    };

    const getLeadCompletedDate = (l: ExternalLead): string | null => {
      if (l.status !== 'CONVERTED' && l.status !== 'DROPPED') return null;
      if (l.completed_at) return this.normalizeDateIST(l.completed_at);
      return this.normalizeDateIST(l.last_call_date || l.assigned_date || l.created_at);
    };

    const rangeLeads = this.externalLeads.filter((l) => {
      if (!l.assigned_to) return false;
      const aDate = this.normalizeDateIST(l.assigned_date || l.created_at);
      return Boolean(aDate && aDate >= fromDate && aDate <= toDate);
    });
    const priorLeads = this.externalLeads.filter((l) => {
      if (!l.assigned_to) return false;
      const aDate = this.normalizeDateIST(l.assigned_date || l.created_at);
      return Boolean(aDate && aDate < fromDate);
    });

    // Carry-Forward math
    const carryItems: DashboardDailyCallingReport['carryForwardPending']['items'] = [];
    const carryMentorMap = new Map<
      string,
      { mentorId: string; mentorName: string; carriedPending: number; resolvedCount: number; stillPending: number }
    >();

    const ensureCarryMentor = (mId: string) => {
      let m = carryMentorMap.get(mId);
      if (!m) {
        m = {
          mentorId: mId,
          mentorName: usersById.get(mId)?.name || mId,
          carriedPending: 0,
          resolvedCount: 0,
          stillPending: 0,
        };
        carryMentorMap.set(mId, m);
      }
      return m;
    };

    let fromPrevDayPending = 0;
    let totalPriorPendingEnteringRange = 0;
    let resolvedInRangeCount = 0;

    for (const t of priorTasks) {
      const doneDate = getTaskCompletedDate(t);
      if (doneDate && doneDate < fromDate) continue; // already finished before selected range
      const aDate = this.normalizeDateIST(t.assigned_date);
      totalPriorPendingEnteringRange += 1;
      if (aDate === prevDay) fromPrevDayPending += 1;
      const mStat = ensureCarryMentor(t.mentor_id);
      mStat.carriedPending += 1;

      if (doneDate && doneDate >= fromDate && doneDate <= toDate) {
        resolvedInRangeCount += 1;
        mStat.resolvedCount += 1;
      } else {
        mStat.stillPending += 1;
        const st = studentsByAdm.get(t.student_id);
        carryItems.push({
          id: t.id,
          entityType: 'CAMPAIGN_TASK',
          targetId: t.student_id,
          targetName: st?.user_name || `Student #${t.student_id}`,
          batchOrSource: st?.batch_name || 'General',
          assignedDate: aDate,
          mentorId: t.mentor_id,
          mentorName: usersById.get(t.mentor_id)?.name || t.mentor_id,
          campaignTitle: t.campaign_title,
        });
      }
    }

    for (const l of priorLeads) {
      const aDate = this.normalizeDateIST(l.assigned_date || l.created_at);
      const doneDate = getLeadCompletedDate(l);
      if (doneDate && doneDate < fromDate) continue;
      totalPriorPendingEnteringRange += 1;
      if (aDate === prevDay) fromPrevDayPending += 1;
      const mStat = ensureCarryMentor(l.assigned_to!);
      mStat.carriedPending += 1;

      if (doneDate && doneDate >= fromDate && doneDate <= toDate) {
        resolvedInRangeCount += 1;
        mStat.resolvedCount += 1;
      } else {
        mStat.stillPending += 1;
        carryItems.push({
          id: l.id,
          entityType: 'EXTERNAL_LEAD',
          targetId: l.id,
          targetName: l.name,
          batchOrSource: l.source_list || 'External Lead',
          assignedDate: aDate,
          mentorId: l.assigned_to!,
          mentorName: usersById.get(l.assigned_to!)?.name || l.assigned_to!,
        });
      }
    }

    let rangeTasksCompleted = 0;
    let rangeTasksPending = 0;
    for (const t of rangeTasks) {
      const doneDate = getTaskCompletedDate(t);
      if (doneDate && doneDate <= toDate) rangeTasksCompleted += 1;
      else rangeTasksPending += 1;
    }

    let rangeLeadsCompleted = 0;
    let rangeLeadsPending = 0;
    for (const l of rangeLeads) {
      const doneDate = getLeadCompletedDate(l);
      if (doneDate && doneDate <= toDate) rangeLeadsCompleted += 1;
      else rangeLeadsPending += 1;
    }

    // Extra completed batch/voluntary calls not tied to a campaign task
    const taskStudentMentorSet = new Set(
      [...rangeTasks, ...priorTasks].map((t) => `${t.student_id}_${t.mentor_id}`)
    );
    const extraCompletedCalls = new Set<string>();
    rangeEvents.forEach((ev) => {
      if (ev.lead_id) return;
      if (ev.disposition === 'CONNECTED' || ev.disposition === 'WRONG_NUMBER') {
        const key = `${ev.student_id}_${ev.mentor_id}`;
        if (!taskStudentMentorSet.has(key)) {
          extraCompletedCalls.add(key);
        }
      }
    });

    const callsAssignedCount = rangeTasks.length + rangeLeads.length;
    const callsCompletedCount =
      rangeTasksCompleted + rangeLeadsCompleted + resolvedInRangeCount + extraCompletedCalls.size;
    const stillPendingPrior = Math.max(0, totalPriorPendingEnteringRange - resolvedInRangeCount);
    const callsPendingCount = stillPendingPrior + rangeTasksPending + rangeLeadsPending;

    // 3. External Lead Call Status (ONLY visible when External Leads are assigned in selected range)
    const hasExternalLeadAssignments = rangeLeads.length > 0;
    const rangeLeadEvents = rangeEvents.filter((e) => e.call_source === 'EXTERNAL_LEAD');
    const leadContactedIds = new Set(rangeLeadEvents.map((e) => e.lead_id || e.student_id));
    const leadConnectedIds = new Set(
      rangeLeadEvents
        .filter((e) => e.disposition === 'CONNECTED' || e.disposition === 'WRONG_NUMBER')
        .map((e) => e.lead_id || e.student_id)
    );

    const leadMentorMap = new Map<
      string,
      {
        mentorId: string;
        mentorName: string;
        assigned: number;
        contactedIds: Set<string>;
        completed: number;
        pending: number;
        attempts: number;
      }
    >();
    const ensureLeadMentor = (mId: string) => {
      let entry = leadMentorMap.get(mId);
      if (!entry) {
        entry = {
          mentorId: mId,
          mentorName: usersById.get(mId)?.name || mId,
          assigned: 0,
          contactedIds: new Set(),
          completed: 0,
          pending: 0,
          attempts: 0,
        };
        leadMentorMap.set(mId, entry);
      }
      return entry;
    };
    rangeLeads.forEach((l) => {
      const mId = l.assigned_to!;
      const entry = ensureLeadMentor(mId);
      entry.assigned += 1;
      const doneDate = getLeadCompletedDate(l);
      if (doneDate && doneDate <= toDate) entry.completed += 1;
      else entry.pending += 1;
    });
    rangeLeadEvents.forEach((ev) => {
      const entry = ensureLeadMentor(ev.mentor_id);
      entry.attempts += 1;
      entry.contactedIds.add(ev.lead_id || ev.student_id);
    });

    const externalLeadStats = {
      totalAssigned: rangeLeads.length,
      completed: rangeLeadsCompleted,
      pending: rangeLeadsPending,
      contacted: leadContactedIds.size,
      connectedCount: leadConnectedIds.size,
      remarkGroups: this.groupRemarks(rangeLeadEvents),
      byMentor: Array.from(leadMentorMap.values())
        .map((m) => ({
          mentorId: m.mentorId,
          mentorName: m.mentorName,
          assigned: m.assigned,
          contacted: m.contactedIds.size,
          completed: m.completed,
          pending: m.pending,
          attempts: m.attempts,
        }))
        .sort((a, b) => b.assigned - a.assigned || b.attempts - a.attempts),
    };

    // 4. Batch Calling Performance (ONLY visible when batch calls are assigned in selected range)
    const batchMap = new Map<
      string,
      {
        batchName: string;
        totalStudentsInBatch: number;
        callsAssigned: number;
        mentors: Set<string>;
        completed: number;
        pending: number;
        attempts: number;
      }
    >();
    const batchMentorMap = new Map<
      string,
      {
        batchName: string;
        mentorId: string;
        mentorName: string;
        assigned: number;
        completed: number;
        pending: number;
        attempts: number;
      }
    >();

    const ensureBatchMentor = (bName: string, mId: string) => {
      const k = `${bName}::${mId}`;
      let bm = batchMentorMap.get(k);
      if (!bm) {
        bm = {
          batchName: bName,
          mentorId: mId,
          mentorName: usersById.get(mId)?.name || mId,
          assigned: 0,
          completed: 0,
          pending: 0,
          attempts: 0,
        };
        batchMentorMap.set(k, bm);
      }
      return bm;
    };

    rangeTasks.forEach((t) => {
      const st = studentsByAdm.get(t.student_id);
      const bName = st?.batch_name || 'General';
      let b = batchMap.get(bName);
      if (!b) {
        b = {
          batchName: bName,
          totalStudentsInBatch: batchTotalStudents.get(bName) || 0,
          callsAssigned: 0,
          mentors: new Set(),
          completed: 0,
          pending: 0,
          attempts: 0,
        };
        batchMap.set(bName, b);
      }
      b.callsAssigned += 1;
      b.mentors.add(usersById.get(t.mentor_id)?.name || t.mentor_id);
      const doneDate = getTaskCompletedDate(t);
      const bm = ensureBatchMentor(bName, t.mentor_id);
      bm.assigned += 1;
      if (doneDate && doneDate <= toDate) {
        b.completed += 1;
        bm.completed += 1;
      } else {
        b.pending += 1;
        bm.pending += 1;
      }
    });

    rangeEvents.forEach((ev) => {
      if (ev.lead_id) return;
      const b = batchMap.get(ev.batch_name);
      if (b) {
        b.attempts += 1;
        b.mentors.add(ev.mentor_name);
        const bm = ensureBatchMentor(ev.batch_name, ev.mentor_id);
        bm.attempts += 1;
      }
    });

    const batchCallingStats = Array.from(batchMap.values())
      .map((b) => ({
        batchName: b.batchName,
        totalStudentsInBatch: b.totalStudentsInBatch || b.callsAssigned,
        callsAssigned: b.callsAssigned,
        assignedMentors: Array.from(b.mentors).join(', '),
        completed: b.completed,
        pending: b.pending,
        attempts: b.attempts,
      }))
      .sort((a, b) => b.callsAssigned - a.callsAssigned);

    const batchMentorCallingStats = Array.from(batchMentorMap.values()).sort(
      (a, b) => b.assigned - a.assigned || b.attempts - a.attempts
    );

    const hasBatchCallAssignments = batchCallingStats.length > 0;

    // Active Pending / Carried-Forward Batch & Mentor breakdown (all tasks <= toDate that remain open or were resolved in range)
    const activeBatchMap = new Map<
      string,
      { batchName: string; totalStudentsInBatch: number; callsAssigned: number; completed: number; pending: number; attempts: number }
    >();
    const activeBatchMentorMap = new Map<
      string,
      { batchName: string; mentorId: string; mentorName: string; assigned: number; completed: number; pending: number; attempts: number }
    >();
    const ensureActiveBatchMentor = (bName: string, mId: string) => {
      const k = `${bName}::${mId}`;
      let bm = activeBatchMentorMap.get(k);
      if (!bm) {
        bm = {
          batchName: bName,
          mentorId: mId,
          mentorName: usersById.get(mId)?.name || mId,
          assigned: 0,
          completed: 0,
          pending: 0,
          attempts: 0,
        };
        activeBatchMentorMap.set(k, bm);
      }
      return bm;
    };

    priorTasks.forEach((t) => {
      const doneDate = getTaskCompletedDate(t);
      if (doneDate && doneDate < fromDate) return; // finished before selected period
      const st = studentsByAdm.get(t.student_id);
      const bName = st?.batch_name || 'General';
      let b = activeBatchMap.get(bName);
      if (!b) {
        b = {
          batchName: bName,
          totalStudentsInBatch: batchTotalStudents.get(bName) || 0,
          callsAssigned: 0,
          completed: 0,
          pending: 0,
          attempts: 0,
        };
        activeBatchMap.set(bName, b);
      }
      b.callsAssigned += 1;
      const bm = ensureActiveBatchMentor(bName, t.mentor_id);
      bm.assigned += 1;
      if (doneDate && doneDate >= fromDate && doneDate <= toDate) {
        b.completed += 1;
        bm.completed += 1;
      } else {
        b.pending += 1;
        bm.pending += 1;
      }
    });

    rangeEvents.forEach((ev) => {
      if (ev.lead_id) return;
      const b = activeBatchMap.get(ev.batch_name);
      if (b) {
        b.attempts += 1;
        const bm = ensureActiveBatchMentor(ev.batch_name, ev.mentor_id);
        bm.attempts += 1;
      }
    });

    const activePendingBatchStats = Array.from(activeBatchMap.values())
      .map((b) => ({
        ...b,
        totalStudentsInBatch: b.totalStudentsInBatch || b.callsAssigned,
      }))
      .sort((a, b) => b.pending - a.pending || b.callsAssigned - a.callsAssigned);

    const activePendingBatchMentorStats = Array.from(activeBatchMentorMap.values()).sort(
      (a, b) => b.pending - a.pending || b.assigned - a.assigned
    );

    // 5. Daily Mentor Calling Count Report (All genuine call attempts across Batch, Campaign, External Lead, Voluntary)
    const activeMentors = this.users.filter((u) => u.role === 'MENTOR' && u.status !== 'INACTIVE');
    const extraCallers = Array.from(new Set(rangeEvents.map((e) => e.mentor_id)))
      .map((id) => usersById.get(id))
      .filter((u): u is User => Boolean(u && !activeMentors.some((m) => m.id === u.id)));
    const staffForReport = [...activeMentors, ...extraCallers];

    const dailyMentorCallingCount = staffForReport
      .map((m) => {
        const mEvents = rangeEvents.filter((e) => e.mentor_id === m.id);
        let batchCalls = 0;
        let campaignCalls = 0;
        let externalLeadCalls = 0;
        let voluntaryCalls = 0;

        mEvents.forEach((e) => {
          if (e.call_source === 'BATCH') batchCalls += 1;
          else if (e.call_source === 'CAMPAIGN') campaignCalls += 1;
          else if (e.call_source === 'EXTERNAL_LEAD') externalLeadCalls += 1;
          else voluntaryCalls += 1;
        });

        const mUnique = new Set(
          mEvents.map((e) => (e.lead_id ? `L:${e.lead_id}` : `S:${e.student_id}`))
        ).size;

        const mCompletedTasks =
          this.campaignAssignments.filter((t) => {
            if (t.mentor_id !== m.id || t.completion_status !== 'COMPLETED') return false;
            const d = getTaskCompletedDate(t);
            return Boolean(d && d >= fromDate && d <= toDate);
          }).length +
          this.externalLeads.filter((l) => {
            if (l.assigned_to !== m.id) return false;
            const d = getLeadCompletedDate(l);
            return Boolean(d && d >= fromDate && d <= toDate);
          }).length;

        const mPendingTasks =
          this.campaignAssignments.filter((t) => {
            if (t.mentor_id !== m.id || t.completion_status === 'CANCELLED') return false;
            const aDate = this.normalizeDateIST(t.assigned_date);
            if (!aDate || aDate > toDate) return false;
            const d = getTaskCompletedDate(t);
            return !d || d > toDate;
          }).length +
          this.externalLeads.filter((l) => {
            if (l.assigned_to !== m.id) return false;
            const aDate = this.normalizeDateIST(l.assigned_date || l.created_at);
            if (!aDate || aDate > toDate) return false;
            const d = getLeadCompletedDate(l);
            return !d || d > toDate;
          }).length;

        const goal = m.daily_call_goal || 60;
        return {
          mentorId: m.id,
          mentorName: m.name,
          designation: m.department || 'Academic Mentor',
          dailyGoal: goal,
          batchCalls,
          campaignCalls,
          externalLeadCalls,
          voluntaryCalls,
          uniqueContacted: mUnique,
          totalAttempts: mEvents.length,
          completedTasks: mCompletedTasks,
          pendingTasks: mPendingTasks,
          lastCallTimeIST: mEvents[0] ? formatISTTimeOnly(mEvents[0].timestamp_iso) : '—',
          completionRate: goal > 0 ? Math.round((mUnique / goal) * 100) : 0,
        };
      })
      .sort((a, b) => b.totalAttempts - a.totalAttempts || b.pendingTasks - a.pendingTasks);

    const dueFollowUpsCount = this.students.filter(
      (s) => !s.deleted_at && s.active_reminder_date && s.active_reminder_date <= toDate
    ).length;

    return {
      fromDate,
      toDate,
      callsAssignedCount,
      callsCompletedCount,
      callsPendingCount,
      totalCallAttempts,
      uniqueContactedCount,
      dueFollowUpsCount,
      activeCallingStaffCount: activeMentors.length,
      hasExternalLeadAssignments,
      externalLeadStats,
      hasBatchCallAssignments,
      batchCallingStats,
      batchMentorCallingStats,
      activePendingBatchStats,
      activePendingBatchMentorStats,
      carryForwardPending: {
        totalPriorPending: stillPendingPrior,
        fromPrevDayPending,
        resolvedInRangeCount,
        byMentor: Array.from(carryMentorMap.values()).sort((a, b) => b.stillPending - a.stillPending),
        items: carryItems.sort((a, b) => a.assignedDate.localeCompare(b.assignedDate)),
      },
      dailyMentorCallingCount,
    };
  }

  public getCampaignAllocationReport(params: {
    campaignId?: string;
    mentorId?: string;
    fromDate?: string;
    toDate?: string;
    batch?: string;
    remarkQuery?: string;
  }): CampaignAllocationReport {
    const campaignId = params.campaignId || 'ALL';
    const mentorId = params.mentorId || 'ALL';
    const fromDate = params.fromDate || undefined;
    const toDate = params.toDate || undefined;
    const batch = params.batch || 'ALL';
    const remarkQ = params.remarkQuery && params.remarkQuery !== 'ALL'
      ? this.normalizeRemarkText(params.remarkQuery)
      : '';

    const activeCampIds = new Set(
      this.campaigns.filter((c) => c.status !== 'DELETED').map((c) => c.id)
    );
    const campaignsMap = new Map<string, Campaign>();
    this.campaigns.forEach((c) => campaignsMap.set(c.id, c));
    const studentsMap = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsMap.set(s.admission_no, s);
    });
    const usersMap = new Map<string, User>();
    this.users.forEach((u) => usersMap.set(u.id, u));

    let assignments = this.campaignAssignments.filter(
      (a) => a.completion_status !== 'CANCELLED' && (campaignId !== 'ALL' || activeCampIds.has(a.campaign_id))
    );
    if (campaignId !== 'ALL') {
      assignments = assignments.filter((a) => a.campaign_id === campaignId);
    }
    if (mentorId !== 'ALL') {
      assignments = assignments.filter((a) => a.mentor_id === mentorId);
    }
    if (fromDate) {
      assignments = assignments.filter((a) => this.normalizeDateIST(a.assigned_date) >= fromDate);
    }
    if (toDate) {
      assignments = assignments.filter((a) => this.normalizeDateIST(a.assigned_date) <= toDate);
    }
    if (batch !== 'ALL') {
      assignments = assignments.filter((a) => (studentsMap.get(a.student_id)?.batch_name || 'General') === batch);
    }

    // Attempt events matching these campaign filters for remark grouping and attempts count
    const baseEvents = this.getAttemptHistoryRows({
      fromDate,
      toDate,
      mentorId,
      batch,
      campaignId: campaignId !== 'ALL' ? campaignId : undefined,
    }).filter((e) => (campaignId !== 'ALL' ? e.campaign_id === campaignId : Boolean(e.campaign_id)));

    const remarkGroups = this.groupRemarks(baseEvents);

    const eventsByStudentMentor = new Map<string, CallHistoryEventRow[]>();
    baseEvents.forEach((ev) => {
      const key = `${ev.student_id}_${ev.mentor_id}`;
      const list = eventsByStudentMentor.get(key) || [];
      list.push(ev);
      eventsByStudentMentor.set(key, list);
    });

    // Also inspect latest call for each student+mentor even without campaign_id match (e.g. if called directly from student card)
    const fallbackEvents = this.getAttemptHistoryRows({ fromDate, toDate, mentorId, batch });
    const allEventsByStudentMentor = new Map<string, CallHistoryEventRow[]>();
    fallbackEvents.forEach((ev) => {
      if (ev.lead_id) return;
      const key = `${ev.student_id}_${ev.mentor_id}`;
      const list = allEventsByStudentMentor.get(key) || [];
      list.push(ev);
      allEventsByStudentMentor.set(key, list);
    });

    let records = assignments.map((a) => {
      const st = studentsMap.get(a.student_id);
      const key = `${a.student_id}_${a.mentor_id}`;
      const evs = eventsByStudentMentor.get(key) || allEventsByStudentMentor.get(key) || [];
      const latestEv = evs[0];
      return {
        id: a.id,
        campaignId: a.campaign_id,
        campaignTitle: a.campaign_title || campaignsMap.get(a.campaign_id)?.title || 'Campaign',
        studentId: a.student_id,
        studentName: st?.user_name || `Student #${a.student_id}`,
        fatherName: st?.father_name || '—',
        batchName: st?.batch_name || 'General',
        mobile: st?.student_mobile || '—',
        mentorId: a.mentor_id,
        mentorName: usersMap.get(a.mentor_id)?.name || a.mentor_id,
        assignedDate: this.normalizeDateIST(a.assigned_date),
        completionStatus: a.completion_status,
        attemptsCount: evs.length,
        latestRemark: latestEv?.remark_text || '',
        latestCallDate: latestEv?.date_ist || '',
      };
    });

    if (remarkQ) {
      records = records.filter((r) => this.normalizeRemarkText(r.latestRemark).includes(remarkQ));
    }

    const mentorMap = new Map<
      string,
      {
        mentorId: string;
        mentorName: string;
        assigned: number;
        completed: number;
        pending: number;
        attempts: number;
        uniqueStudentsSet: Set<string>;
        lastCallDate: string;
      }
    >();

    records.forEach((r) => {
      let m = mentorMap.get(r.mentorId);
      if (!m) {
        m = {
          mentorId: r.mentorId,
          mentorName: r.mentorName,
          assigned: 0,
          completed: 0,
          pending: 0,
          attempts: 0,
          uniqueStudentsSet: new Set(),
          lastCallDate: '',
        };
        mentorMap.set(r.mentorId, m);
      }
      m.assigned += 1;
      if (r.completionStatus === 'COMPLETED') m.completed += 1;
      else m.pending += 1;
      m.attempts += r.attemptsCount;
      if (r.attemptsCount > 0) m.uniqueStudentsSet.add(r.studentId);
      if (r.latestCallDate && (!m.lastCallDate || r.latestCallDate > m.lastCallDate)) {
        m.lastCallDate = r.latestCallDate;
      }
    });

    const mentorBreakdown = Array.from(mentorMap.values())
      .map((m) => ({
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        assigned: m.assigned,
        completed: m.completed,
        pending: m.pending,
        attempts: m.attempts,
        uniqueStudents: m.uniqueStudentsSet.size,
        lastCallDate: m.lastCallDate || '—',
      }))
      .sort((a, b) => b.assigned - a.assigned);

    const totalCompleted = records.filter((r) => r.completionStatus === 'COMPLETED').length;
    const totalAttempts = records.reduce((sum, r) => sum + r.attemptsCount, 0);
    const uniqueStudentsContacted = new Set(records.filter((r) => r.attemptsCount > 0).map((r) => r.studentId)).size;

    return {
      totalAssigned: records.length,
      totalCompleted,
      totalPending: Math.max(0, records.length - totalCompleted),
      totalAttempts,
      uniqueStudentsContacted,
      remarkGroups,
      mentorBreakdown,
      records,
    };
  }

  // --------------------------------------------------------------------------
  // CRM-ONLY NOTIFICATION CENTER & RULES ENGINE
  // --------------------------------------------------------------------------
  public getNotificationRules(): NotificationRulesConfig {
    return {
      ...DEFAULT_NOTIFICATION_RULES,
      ...(this.settings.notification_rules || {}),
    };
  }

  public getNotifications(mentorId?: string): CrmNotification[] {
    const list = Array.isArray(this.notifications) ? [...this.notifications] : [];
    const filtered = mentorId ? list.filter((n) => n.mentor_id === mentorId) : list;
    return filtered.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  public getUnreadNotificationCount(mentorId?: string): number {
    return this.getNotifications(mentorId).filter((n) => n.status === 'UNREAD').length;
  }

  public async sendManualNotificationAsync(
    recipients: Array<{
      mentorId: string;
      reminderKind?: 'PENDING' | 'CALLBACK';
      title?: string;
      message?: string;
      entityType?: 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD' | 'CALLBACK' | 'STUDENT' | 'GENERAL';
      entityId?: string;
      studentId?: string;
      studentName?: string;
      batchOrSource?: string;
      dueAt?: string;
      dedupeKey?: string;
    }>,
    adminUser?: User
  ): Promise<{ createdCount: number; notifications: CrmNotification[] }> {
    if (!recipients || recipients.length === 0) {
      throw new Error('Select at least one mentor recipient for the CRM reminder.');
    }

    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch('/api/notifications/remind', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({ recipients }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to send CRM notification.');
      }
      if (Array.isArray(data.notifications)) {
        const existingKeys = new Set(this.notifications.map((n) => n.dedupe_key));
        data.notifications.forEach((n: CrmNotification) => {
          if (!existingKeys.has(n.dedupe_key)) {
            this.notifications.unshift(n);
            existingKeys.add(n.dedupe_key);
          }
        });
        this.saveNotifications();
        this.notifyListeners();
      }
      return {
        createdCount: Number(data.createdCount || data.notifications?.length || 0),
        notifications: data.notifications || [],
      };
    }

    // Local / unit test fallback
    const nowIso = new Date().toISOString();
    const existingKeys = new Set(this.notifications.map((n) => n.dedupe_key));
    const created: CrmNotification[] = [];

    for (const rec of recipients) {
      const targetMentor = this.users.find((u) => u.id === rec.mentorId && u.status !== 'INACTIVE');
      if (!targetMentor) continue;
      const kind = rec.reminderKind === 'CALLBACK' ? 'MANUAL_CALLBACK_REMINDER' : 'MANUAL_PENDING_REMINDER';
      const dedupeKey =
        rec.dedupeKey ||
        `manual:${kind}:${targetMentor.id}:${rec.entityId || 'general'}:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (existingKeys.has(dedupeKey)) continue;

      const notif: CrmNotification = {
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: kind,
        channel: 'CRM',
        mentor_id: targetMentor.id,
        mentor_name: targetMentor.name,
        title: rec.title || (kind === 'MANUAL_CALLBACK_REMINDER' ? 'Callback Reminder' : 'Pending Call Reminder'),
        message: rec.message || 'Please complete your pending follow-up call in CRM.',
        entity_type: rec.entityType || 'GENERAL',
        entity_id: rec.entityId || 'general',
        student_id: rec.studentId,
        student_name: rec.studentName,
        batch_or_source: rec.batchOrSource,
        due_at: rec.dueAt,
        dedupe_key: dedupeKey,
        is_auto: false,
        created_by: adminUser?.name || 'Administrator',
        created_by_role: adminUser?.role || 'SUPER_ADMIN',
        created_at: nowIso,
        read_at: null,
        status: 'UNREAD',
      };
      this.notifications.unshift(notif);
      existingKeys.add(dedupeKey);
      created.push(notif);
    }

    if (created.length === 0) {
      throw new Error('No valid active mentor recipients provided (or duplicate notification skipped).');
    }
    this.saveNotifications();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'NOTIFICATION_SENT',
        entity: 'CrmNotification',
        entity_id: created[0].id,
        meta: { count: created.length },
      });
    }
    this.notifyListeners();
    return { createdCount: created.length, notifications: created };
  }

  public async markNotificationReadAsync(id: string): Promise<void> {
    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${this.authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to mark notification as read.');
      }
    }
    const target = this.notifications.find((n) => n.id === id);
    if (target) {
      target.status = 'READ';
      target.read_at = target.read_at || new Date().toISOString();
      this.saveNotifications();
      this.notifyListeners();
    }
  }

  public async markAllNotificationsReadAsync(mentorId?: string): Promise<number> {
    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch('/api/notifications/read-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({ mentorId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to mark all notifications as read.');
      }
    }
    const nowIso = new Date().toISOString();
    let count = 0;
    this.notifications.forEach((n) => {
      if (n.status === 'UNREAD' && (!mentorId || n.mentor_id === mentorId)) {
        n.status = 'READ';
        n.read_at = nowIso;
        count += 1;
      }
    });
    if (count > 0) {
      this.saveNotifications();
      this.notifyListeners();
    }
    return count;
  }

  public async updateNotificationRulesAsync(
    partial: Partial<NotificationRulesConfig>,
    adminUser?: User
  ): Promise<NotificationRulesConfig> {
    const nextRules: NotificationRulesConfig = {
      ...this.getNotificationRules(),
      ...partial,
    };
    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch('/api/notifications/rules', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify(nextRules),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to update notification rules.');
      }
      this.settings.notification_rules = data.rules || nextRules;
    } else {
      this.settings.notification_rules = nextRules;
    }
    this.saveSettings();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'NotificationRules',
        entity_id: 'crm-rules',
        meta: this.settings.notification_rules,
      });
    }
    this.notifyListeners();
    return this.settings.notification_rules!;
  }

  public async runAutoNotificationsNowAsync(): Promise<{ createdCount: number; checkedAt?: string }> {
    if (typeof window !== 'undefined' && this.authToken) {
      const res = await fetch('/api/notifications/run-auto', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to run auto-notification check.');
      }
      await this.syncFromServer(true);
      return { createdCount: Number(data.createdCount || 0), checkedAt: data.checkedAt };
    }
    return { createdCount: 0, checkedAt: new Date().toISOString() };
  }

  // --------------------------------------------------------------------------
  // CALLING ANALYTICS DASHBOARD MASTER QUERIES (Shared by UI, Modals & XLSX)
  // --------------------------------------------------------------------------
  private parseISTDateTimeMs(dateStr?: string, timeStr?: string): number {
    if (!dateStr) return NaN;
    const cleanDate = String(dateStr).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return NaN;

    let hh = 10;
    let mm = 0;
    if (timeStr && String(timeStr).trim()) {
      const raw = String(timeStr).trim().toUpperCase();
      const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
      const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
      if (m12) {
        hh = parseInt(m12[1], 10);
        mm = parseInt(m12[2], 10);
        if (m12[3] === 'PM' && hh < 12) hh += 12;
        if (m12[3] === 'AM' && hh === 12) hh = 0;
      } else if (m24) {
        hh = parseInt(m24[1], 10);
        mm = parseInt(m24[2], 10);
      }
    }
    const iso = `${cleanDate}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`;
    return new Date(iso).getTime();
  }

  private enumerateISTDates(fromDate: string, toDate: string): string[] {
    let f = this.normalizeDateIST(fromDate) || getTodayCalendarDate();
    let t = this.normalizeDateIST(toDate) || f;
    if (f > t) {
      const tmp = f;
      f = t;
      t = tmp;
    }
    const out: string[] = [];
    let cur = f;
    while (cur <= t && out.length < 90) {
      out.push(cur);
      cur = shiftISTDate(cur, 1);
    }
    return out;
  }

  private getTaskCompletedDateIST(a: CampaignAssignment): string | null {
    if (a.completion_status !== 'COMPLETED') return null;
    if (a.completed_at) return this.normalizeDateIST(a.completed_at);
    const matchingCall = this.callLogs.find(
      (c) =>
        c.student_id === a.student_id &&
        c.mentor_id === a.mentor_id &&
        (c.disposition === 'CONNECTED' || c.disposition === 'WRONG_NUMBER')
    );
    return matchingCall
      ? this.normalizeDateIST(matchingCall.calendar_date || matchingCall.call_initiated_at)
      : this.normalizeDateIST(a.assigned_date);
  }

  private getLeadCompletedDateIST(l: ExternalLead): string | null {
    if (l.status !== 'CONVERTED' && l.status !== 'DROPPED') return null;
    if (l.completed_at) return this.normalizeDateIST(l.completed_at);
    return this.normalizeDateIST(l.last_call_date || l.assigned_date || l.created_at);
  }

  private getNormalizedAssignedRecords(userRole: Role = 'SUPER_ADMIN'): AssignCallStudentRow[] {
    const activeSession = this.getActiveSession();
    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });
    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));
    const campaignsById = new Map<string, Campaign>();
    this.campaigns.forEach((camp) => campaignsById.set(camp.id, camp));

    // Attempt counts per (entityId, mentorId)
    const attemptsByEntityMentor = new Map<string, number>();
    this.callLogs.forEach((c) => {
      const eId = c.lead_id || c.student_id;
      const key = `${eId}::${c.mentor_id}`;
      const count = c.activities?.length || c.attempts?.length || 1;
      attemptsByEntityMentor.set(key, (attemptsByEntityMentor.get(key) || 0) + count);
    });

    const rows: AssignCallStudentRow[] = [];

    // 1. Campaign & Batch Assignments
    this.campaignAssignments.forEach((a) => {
      if (a.completion_status === 'CANCELLED') return;
      const st = studentsByAdm.get(a.student_id);
      if (
        st &&
        activeSession &&
        activeSession.id !== 'ALL' &&
        st.academic_session_id &&
        st.academic_session_id !== activeSession.id
      ) {
        return;
      }
      const camp = campaignsById.get(a.campaign_id);
      const callSource: 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead' =
        a.call_source === 'Batch' || a.campaign_id === 'batch-direct' || camp?.purpose === 'Batch'
          ? 'Batch'
          : a.call_source === 'Internal Data'
          ? 'Internal Data'
          : a.call_source === 'External Lead'
          ? 'External Lead'
          : 'Campaign';

      const batchName = st?.batch_name || 'General';
      const campaignName = a.campaign_title || camp?.title || '';
      const sourceRecordName =
        callSource === 'Batch'
          ? a.source_record_name || batchName
          : callSource === 'Campaign'
          ? a.source_record_name || campaignName || 'General Campaign'
          : a.source_record_name || campaignName || 'Lead Pool';

      const attempts = attemptsByEntityMentor.get(`${a.student_id}::${a.mentor_id}`) || 0;
      const rawPhone = st?.student_mobile || '—';

      rows.push({
        assignmentDate: this.normalizeDateIST(a.assigned_date) || getTodayCalendarDate(),
        callSource,
        sourceRecordName,
        batchName: callSource === 'Batch' ? sourceRecordName : batchName,
        campaignName: callSource === 'Campaign' ? sourceRecordName : '',
        internalDataName: callSource === 'Internal Data' ? sourceRecordName : '',
        externalLeadName: callSource === 'External Lead' ? sourceRecordName : '',
        mentorId: a.mentor_id,
        mentorName: usersById.get(a.mentor_id)?.name || a.mentor_id,
        studentId: a.student_id,
        studentName: st?.user_name || `Student #${a.student_id}`,
        phone: userRole === 'SUPER_ADMIN' ? rawPhone : maskPhoneNumber(rawPhone, 'MENTOR'),
        callStatus: a.completion_status === 'COMPLETED' ? 'Done' : 'Pending',
        attempts,
        entityType: 'CAMPAIGN_TASK',
        entityId: a.id,
      });
    });

    // 2. Assigned External Leads & Internal Data
    this.externalLeads.forEach((l) => {
      if (!l.assigned_to) return;
      const isInternal = l.data_category === 'INTERNAL_DATA';
      const callSource = isInternal ? 'Internal Data' : 'External Lead';
      const sourceRecordName = l.source_list || l.source || (isInternal ? 'Internal Data List' : 'External Lead Pool');
      const isDone = l.status === 'CONVERTED' || l.status === 'DROPPED';
      const attempts = attemptsByEntityMentor.get(`${l.id}::${l.assigned_to}`) || 0;
      const rawPhone = l.mobile || '—';

      rows.push({
        assignmentDate: this.normalizeDateIST(l.assigned_date || l.created_at) || getTodayCalendarDate(),
        callSource,
        sourceRecordName,
        batchName: '',
        campaignName: '',
        internalDataName: isInternal ? sourceRecordName : '',
        externalLeadName: !isInternal ? sourceRecordName : '',
        mentorId: l.assigned_to,
        mentorName: usersById.get(l.assigned_to)?.name || l.assigned_to,
        studentId: l.id,
        studentName: l.name || (isInternal ? 'Internal Contact' : 'External Lead'),
        phone: userRole === 'SUPER_ADMIN' ? rawPhone : maskPhoneNumber(rawPhone, 'MENTOR'),
        callStatus: isDone ? 'Done' : 'Pending',
        attempts,
        entityType: 'EXTERNAL_LEAD',
        entityId: l.id,
      });
    });

    return rows;
  }

  public getCallingAnalyticsKPIs(params: {
    fromDate: string;
    toDate: string;
  }): CallingAnalyticsKpis {
    const todayIST = getTodayCalendarDate();
    let fromDate = this.normalizeDateIST(params?.fromDate) || todayIST;
    let toDate = this.normalizeDateIST(params?.toDate) || fromDate;
    if (fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }

    const computePeriodCounts = (f: string, t: string) => {
      const activeSession = this.getActiveSession();
      const studentsByAdm = new Map<string, Student>();
      this.students.forEach((s) => {
        if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
      });
      const usersById = new Map<string, User>();
      this.users.forEach((u) => usersById.set(u.id, u));
      const leadsById = new Map<string, ExternalLead>();
      this.externalLeads.forEach((l) => leadsById.set(l.id, l));

      const assignItems: CallingAnalyticsKpiDetailItem[] = [];
      const completeItems: CallingAnalyticsKpiDetailItem[] = [];
      const pendingItems: CallingAnalyticsKpiDetailItem[] = [];
      const callbackItems: CallingAnalyticsKpiDetailItem[] = [];

      const seenCompletedKeys = new Set<string>();

      this.campaignAssignments.forEach((a) => {
        if (a.completion_status === 'CANCELLED') return;
        const st = studentsByAdm.get(a.student_id);
        if (
          st &&
          activeSession &&
          activeSession.id !== 'ALL' &&
          st.academic_session_id &&
          st.academic_session_id !== activeSession.id
        ) {
          return;
        }
        const aDate = this.normalizeDateIST(a.assigned_date);
        const doneDate = this.getTaskCompletedDateIST(a);
        const mName = usersById.get(a.mentor_id)?.name || a.mentor_id;
        const source = a.call_source || 'Campaign';
        const sourceName = a.source_record_name || a.campaign_title || st?.batch_name || 'Campaign';
        const stName = st?.user_name || `Student #${a.student_id}`;
        const phone = st?.student_mobile || '—';

        if (aDate >= f && aDate <= t) {
          assignItems.push({
            id: `asg-${a.id}`,
            category: 'ASSIGN',
            date: aDate,
            studentId: a.student_id,
            studentName: stName,
            phone,
            mentorId: a.mentor_id,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: a.completion_status === 'COMPLETED' ? 'Done' : 'Pending',
          });
        }

        if (doneDate && doneDate >= f && doneDate <= t) {
          seenCompletedKeys.add(`${a.student_id}::${a.mentor_id}`);
          completeItems.push({
            id: `cmp-${a.id}`,
            category: 'COMPLETE',
            date: doneDate,
            studentId: a.student_id,
            studentName: stName,
            phone,
            mentorId: a.mentor_id,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: 'Completed',
          });
        } else if ((!doneDate || doneDate > t) && aDate <= t) {
          pendingItems.push({
            id: `pnd-${a.id}`,
            category: 'PENDING',
            date: aDate,
            studentId: a.student_id,
            studentName: stName,
            phone,
            mentorId: a.mentor_id,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: a.completion_status === 'ATTEMPTED' ? 'Attempted · Pending' : 'Pending',
          });
        }
      });

      this.externalLeads.forEach((l) => {
        if (!l.assigned_to) return;
        const aDate = this.normalizeDateIST(l.assigned_date || l.created_at);
        const doneDate = this.getLeadCompletedDateIST(l);
        const mName = usersById.get(l.assigned_to)?.name || l.assigned_to;
        const source = l.data_category === 'INTERNAL_DATA' ? 'Internal Data' : 'External Lead';
        const sourceName = l.source_list || l.source || source;

        if (aDate >= f && aDate <= t) {
          assignItems.push({
            id: `lasg-${l.id}`,
            category: 'ASSIGN',
            date: aDate,
            studentId: l.id,
            studentName: l.name,
            phone: l.mobile || '—',
            mentorId: l.assigned_to,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: doneDate ? 'Done' : 'Pending',
          });
        }

        if (doneDate && doneDate >= f && doneDate <= t) {
          seenCompletedKeys.add(`${l.id}::${l.assigned_to}`);
          completeItems.push({
            id: `lcmp-${l.id}`,
            category: 'COMPLETE',
            date: doneDate,
            studentId: l.id,
            studentName: l.name,
            phone: l.mobile || '—',
            mentorId: l.assigned_to,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: 'Completed',
          });
        } else if ((!doneDate || doneDate > t) && aDate <= t) {
          pendingItems.push({
            id: `lpnd-${l.id}`,
            category: 'PENDING',
            date: aDate,
            studentId: l.id,
            studentName: l.name,
            phone: l.mobile || '—',
            mentorId: l.assigned_to,
            mentorName: mName,
            source,
            sourceRecordName: sourceName,
            statusLabel: l.status === 'CONTACTED' ? 'Attempted · Pending' : 'Pending',
          });
        }
      });

      // Add completed voluntary/direct calls not tied to a campaign task
      this.callLogs.forEach((c) => {
        const cDate = this.normalizeDateIST(c.calendar_date || c.call_initiated_at);
        if (cDate >= f && cDate <= t && (c.disposition === 'CONNECTED' || c.disposition === 'WRONG_NUMBER')) {
          const eId = c.lead_id || c.student_id;
          const key = `${eId}::${c.mentor_id}`;
          if (!seenCompletedKeys.has(key)) {
            seenCompletedKeys.add(key);
            const st = !c.lead_id ? studentsByAdm.get(c.student_id) : undefined;
            const ld = c.lead_id ? leadsById.get(c.lead_id) : undefined;
            completeItems.push({
              id: `callcmp-${c.id}`,
              category: 'COMPLETE',
              date: cDate,
              studentId: eId,
              studentName: ld?.name || st?.user_name || `Student #${eId}`,
              phone: ld?.mobile || st?.student_mobile || '—',
              mentorId: c.mentor_id,
              mentorName: usersById.get(c.mentor_id)?.name || c.mentor_name,
              source: this.inferCallSource(c),
              sourceRecordName: ld?.source_list || st?.batch_name || 'Direct Call',
              statusLabel: c.disposition === 'CONNECTED' ? 'Connected' : 'Wrong Number',
            });
          }
        }

        // Scheduled callbacks
        if (c.follow_up_date && c.follow_up_status !== 'CLEARED') {
          const cbDate = this.normalizeDateIST(c.follow_up_date);
          if (cbDate >= f && cbDate <= t) {
            const eId = c.lead_id || c.student_id;
            const st = !c.lead_id ? studentsByAdm.get(c.student_id) : undefined;
            const ld = c.lead_id ? leadsById.get(c.lead_id) : undefined;
            callbackItems.push({
              id: `cb-${c.id}`,
              category: 'CALLBACK',
              date: cbDate,
              dueTime: c.follow_up_time || '10:00 AM',
              studentId: eId,
              studentName: ld?.name || st?.user_name || `Student #${eId}`,
              phone: ld?.mobile || st?.student_mobile || '—',
              mentorId: c.mentor_id,
              mentorName: usersById.get(c.mentor_id)?.name || c.mentor_name,
              source: st?.batch_name || ld?.source_list || 'Callback',
              sourceRecordName: st?.batch_name || ld?.source_list || 'General',
              statusLabel: c.follow_up_status || 'PENDING',
            });
          }
        }
      });

      return { assignItems, completeItems, pendingItems, callbackItems };
    };

    const current = computePeriodCounts(fromDate, toDate);

    // Compute exact prior period of equal length for real delta percentages
    const daysCount = Math.max(
      1,
      Math.round((new Date(`${toDate}T00:00:00Z`).getTime() - new Date(`${fromDate}T00:00:00Z`).getTime()) / 86400000) + 1
    );
    const prevTo = shiftISTDate(fromDate, -1);
    const prevFrom = shiftISTDate(prevTo, -(daysCount - 1));
    const prev = computePeriodCounts(prevFrom, prevTo);

    const calcDelta = (currVal: number, prevVal: number): number | null => {
      if (prevVal <= 0) return null;
      return Math.round(((currVal - prevVal) / prevVal) * 100);
    };

    return {
      fromDate,
      toDate,
      callAssign: current.assignItems.length,
      callComplete: current.completeItems.length,
      callPending: current.pendingItems.length,
      callBack: current.callbackItems.length,
      deltas: {
        callAssignPct: calcDelta(current.assignItems.length, prev.assignItems.length),
        callCompletePct: calcDelta(current.completeItems.length, prev.completeItems.length),
        callPendingPct: calcDelta(current.pendingItems.length, prev.pendingItems.length),
        callBackPct: calcDelta(current.callbackItems.length, prev.callbackItems.length),
      },
      items: {
        assign: current.assignItems,
        complete: current.completeItems,
        pending: current.pendingItems,
        callback: current.callbackItems,
      },
    };
  }

  public getAssignCallAnalytics(params: {
    fromDate?: string;
    toDate?: string;
    callSource?: CallSourceFilter;
    sourceRecordName?: string;
    mentorId?: string;
  }): AssignCallAnalyticsResult {
    const todayIST = getTodayCalendarDate();
    let fromDate = params?.fromDate ? this.normalizeDateIST(params.fromDate) : '';
    let toDate = params?.toDate ? this.normalizeDateIST(params.toDate) : '';
    if (fromDate && toDate && fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }

    const callSource: CallSourceFilter = params?.callSource || 'ALL';
    const allItems = this.getNormalizedAssignedRecords('SUPER_ADMIN');

    // 1. Date + CallSource filtered rows (determine Source Record Name dropdown options)
    const afterDateAndSource = allItems.filter((item) => {
      if (fromDate && item.assignmentDate < fromDate) return false;
      if (toDate && item.assignmentDate > toDate) return false;
      if (callSource !== 'ALL' && item.callSource !== callSource) return false;
      return true;
    });

    const sourceRecordOptions = Array.from(
      new Set(afterDateAndSource.map((r) => r.sourceRecordName).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    const sourceRecordName =
      params?.sourceRecordName && params.sourceRecordName !== 'ALL' && sourceRecordOptions.includes(params.sourceRecordName)
        ? params.sourceRecordName
        : 'ALL';

    // 2. Filter by Source Record Name -> determines ONLY Mentors assigned to that source record in date range!
    const afterSourceRecord =
      sourceRecordName !== 'ALL'
        ? afterDateAndSource.filter((r) => r.sourceRecordName === sourceRecordName)
        : afterDateAndSource;

    const mentorOptionsMap = new Map<string, string>();
    afterSourceRecord.forEach((r) => {
      if (!mentorOptionsMap.has(r.mentorId)) {
        mentorOptionsMap.set(r.mentorId, r.mentorName);
      }
    });
    const mentorOptions = Array.from(mentorOptionsMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const mentorId =
      params?.mentorId && params.mentorId !== 'ALL' && mentorOptionsMap.has(params.mentorId)
        ? params.mentorId
        : 'ALL';

    const studentDetails =
      mentorId !== 'ALL'
        ? afterSourceRecord.filter((r) => r.mentorId === mentorId)
        : afterSourceRecord;

    // 3. Aggregate per Mentor (Completion Ratio safe divide-by-zero)
    const mentorAgg = new Map<string, AssignCallMentorSummary>();
    studentDetails.forEach((row) => {
      let m = mentorAgg.get(row.mentorId);
      if (!m) {
        m = {
          mentorId: row.mentorId,
          mentorName: row.mentorName,
          assigned: 0,
          done: 0,
          pending: 0,
          completionRatio: 0,
        };
        mentorAgg.set(row.mentorId, m);
      }
      m.assigned += 1;
      if (row.callStatus === 'Done') m.done += 1;
      else m.pending += 1;
    });

    const mentorSummary = Array.from(mentorAgg.values())
      .map((m) => ({
        ...m,
        completionRatio: m.assigned > 0 ? Math.round((m.done / m.assigned) * 100) : 0,
      }))
      .sort((a, b) => b.assigned - a.assigned || a.mentorName.localeCompare(b.mentorName));

    return {
      fromDate: fromDate || todayIST,
      toDate: toDate || todayIST,
      callSource,
      sourceRecordName,
      mentorId,
      sourceRecordOptions,
      mentorOptions,
      mentorSummary,
      studentDetails,
    };
  }

  public getBatchAssignedAnalytics(params?: {
    historyFrom?: string;
    historyTo?: string;
    historyBatch?: string;
    historyMentorId?: string;
    historyStatus?: 'ALL' | 'Done' | 'Pending' | 'Partial';
  }): BatchAssignedAnalyticsResult {
    const activeSession = this.getActiveSession();
    const studentsByAdm = new Map<string, Student>();
    const batchStudentCounts = new Map<string, number>();

    this.students.forEach((s) => {
      if (s.deleted_at) return;
      studentsByAdm.set(s.admission_no, s);
      if (activeSession.id === 'ALL' || !s.academic_session_id || s.academic_session_id === activeSession.id) {
        const bName = s.batch_name || 'General';
        batchStudentCounts.set(bName, (batchStudentCounts.get(bName) || 0) + 1);
      }
    });

    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));

    // Precompute attempts per (student_id, mentor_id) & total attempts per batch
    const attemptsByStudentMentor = new Map<string, number>();
    const totalAttemptsByBatch = new Map<string, number>();
    this.callLogs.forEach((c) => {
      if (c.lead_id) return;
      const st = studentsByAdm.get(c.student_id);
      if (!st) return;
      const bName = st.batch_name || 'General';
      const cnt = c.activities?.length || c.attempts?.length || 1;
      totalAttemptsByBatch.set(bName, (totalAttemptsByBatch.get(bName) || 0) + cnt);
      const smKey = `${c.student_id}::${c.mentor_id}`;
      attemptsByStudentMentor.set(smKey, (attemptsByStudentMentor.get(smKey) || 0) + cnt);
    });

    // Aggregate independent of Assign Call filters
    const batchStatsMap = new Map<string, BatchSummaryRow>();
    batchStudentCounts.forEach((studentsCount, batchName) => {
      batchStatsMap.set(batchName, {
        batchName,
        studentsCount,
        assigned: 0,
        done: 0,
        pending: 0,
        attempts: totalAttemptsByBatch.get(batchName) || 0,
      });
    });

    const batchMentorMap = new Map<string, BatchMentorDetailRow>();
    const historyMap = new Map<string, BatchAssignmentHistoryRow>();
    const availableMentorsMap = new Map<string, string>();

    this.campaignAssignments.forEach((a) => {
      if (a.completion_status === 'CANCELLED') return;
      const st = studentsByAdm.get(a.student_id);
      if (!st) return;
      if (
        activeSession.id !== 'ALL' &&
        st.academic_session_id &&
        st.academic_session_id !== activeSession.id
      ) {
        return;
      }

      const bName = st.batch_name || 'General';
      const mId = a.mentor_id;
      const mName = usersById.get(mId)?.name || mId;
      availableMentorsMap.set(mId, mName);

      if (!batchStatsMap.has(bName)) {
        batchStatsMap.set(bName, {
          batchName: bName,
          studentsCount: batchStudentCounts.get(bName) || 0,
          assigned: 0,
          done: 0,
          pending: 0,
          attempts: totalAttemptsByBatch.get(bName) || 0,
        });
      }

      const bStat = batchStatsMap.get(bName)!;
      bStat.assigned += 1;
      const isDone = a.completion_status === 'COMPLETED';
      if (isDone) bStat.done += 1;
      else bStat.pending += 1;

      const bmKey = `${bName}::${mId}`;
      let bm = batchMentorMap.get(bmKey);
      if (!bm) {
        bm = {
          batchName: bName,
          mentorId: mId,
          mentorName: mName,
          assigned: 0,
          done: 0,
          pending: 0,
          attempts: 0,
        };
        batchMentorMap.set(bmKey, bm);
      }
      bm.assigned += 1;
      if (isDone) bm.done += 1;
      else bm.pending += 1;
      const att = attemptsByStudentMentor.get(`${a.student_id}::${mId}`) || 0;
      bm.attempts += att;

      // Historical snapshot grouped by original assignmentDate + batch + mentor
      const assignDate = this.normalizeDateIST(a.assigned_date) || getTodayCalendarDate();
      const hKey = `${assignDate}::${bName}::${mId}`;
      let h = historyMap.get(hKey);
      if (!h) {
        h = {
          assignmentDate: assignDate,
          batchName: bName,
          mentorId: mId,
          mentorName: mName,
          assignedCount: 0,
          doneCount: 0,
          pendingCount: 0,
          attemptsCount: 0,
          totalStudentsInBatch: batchStudentCounts.get(bName) || 0,
          status: 'Pending',
        };
        historyMap.set(hKey, h);
      }
      h.assignedCount += 1;
      if (isDone) h.doneCount += 1;
      else h.pendingCount += 1;
      h.attemptsCount += att;
    });

    const batchSummary = Array.from(batchStatsMap.values()).sort(
      (a, b) => b.assigned - a.assigned || b.studentsCount - a.studentsCount || a.batchName.localeCompare(b.batchName)
    );

    const allBatchMentors = Array.from(batchMentorMap.values()).sort(
      (a, b) => a.batchName.localeCompare(b.batchName) || b.assigned - a.assigned
    );

    const mentorsByBatch: Record<string, BatchMentorDetailRow[]> = {};
    allBatchMentors.forEach((bm) => {
      if (!mentorsByBatch[bm.batchName]) mentorsByBatch[bm.batchName] = [];
      mentorsByBatch[bm.batchName].push(bm);
    });

    let historyList = Array.from(historyMap.values()).map((h) => ({
      ...h,
      status: (h.pendingCount === 0 && h.doneCount > 0
        ? 'Done'
        : h.doneCount > 0 && h.pendingCount > 0
        ? 'Partial'
        : 'Pending') as 'Done' | 'Pending' | 'Partial',
    }));

    const hFrom = params?.historyFrom ? this.normalizeDateIST(params.historyFrom) : '';
    const hTo = params?.historyTo ? this.normalizeDateIST(params.historyTo) : '';
    const hBatch = params?.historyBatch && params.historyBatch !== 'ALL' ? params.historyBatch : '';
    const hMentor = params?.historyMentorId && params.historyMentorId !== 'ALL' ? params.historyMentorId : '';
    const hStatus = params?.historyStatus && params.historyStatus !== 'ALL' ? params.historyStatus : '';

    historyList = historyList
      .filter((h) => {
        if (hFrom && h.assignmentDate < hFrom) return false;
        if (hTo && h.assignmentDate > hTo) return false;
        if (hBatch && h.batchName !== hBatch) return false;
        if (hMentor && h.mentorId !== hMentor) return false;
        if (hStatus && h.status !== hStatus) return false;
        return true;
      })
      .sort((a, b) => b.assignmentDate.localeCompare(a.assignmentDate) || a.batchName.localeCompare(b.batchName));

    return {
      batchSummary,
      mentorsByBatch,
      allBatchMentors,
      assignmentHistory: historyList,
      availableBatches: batchSummary.map((b) => b.batchName),
      availableMentors: Array.from(availableMentorsMap.entries())
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  public getPendingCallTrend(params: {
    fromDate: string;
    toDate: string;
    mentorId?: string;
    mode?: 'ALL' | 'SINGLE';
  }): PendingCallTrendResult {
    const todayIST = getTodayCalendarDate();
    let fromDate = this.normalizeDateIST(params?.fromDate) || shiftISTDate(todayIST, -6);
    let toDate = this.normalizeDateIST(params?.toDate) || todayIST;
    if (fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }

    const mode: 'ALL' | 'SINGLE' = params?.mode || (params?.mentorId && params.mentorId !== 'ALL' ? 'SINGLE' : 'ALL');
    const mentorId = mode === 'SINGLE' && params?.mentorId && params.mentorId !== 'ALL' ? params.mentorId : 'ALL';

    const dates = this.enumerateISTDates(fromDate, toDate);
    const allItems = this.getNormalizedAssignedRecords('SUPER_ADMIN');

    // Strictly Pending records (NO remarks!) matching mentor & date range
    const pendingStudents: PendingCallStudentRow[] = allItems
      .filter((item) => {
        if (item.callStatus !== 'Pending') return false;
        if (item.assignmentDate < fromDate || item.assignmentDate > toDate) return false;
        if (mentorId !== 'ALL' && item.mentorId !== mentorId) return false;
        return true;
      })
      .map((item) => ({
        assignmentDate: item.assignmentDate,
        mentorId: item.mentorId,
        mentorName: item.mentorName,
        callSource: item.callSource,
        sourceRecordName: item.sourceRecordName,
        batchName: item.batchName,
        studentId: item.studentId,
        studentName: item.studentName,
        phone: item.phone,
        status: 'Pending',
        entityType: item.entityType,
        entityId: item.entityId,
      }));

    const series = dates.map((d) => ({
      date: d,
      label: d.slice(5),
      pendingCount: pendingStudents.filter((p) => p.assignmentDate === d).length,
    }));

    const summaryMap = new Map<
      string,
      { assignmentDate: string; mentorId: string; mentorName: string; source: string; sourceRecordName: string; pendingCalls: number }
    >();
    pendingStudents.forEach((p) => {
      const k = `${p.assignmentDate}::${p.mentorId}::${p.callSource}::${p.sourceRecordName}`;
      let entry = summaryMap.get(k);
      if (!entry) {
        entry = {
          assignmentDate: p.assignmentDate,
          mentorId: p.mentorId,
          mentorName: p.mentorName,
          source: p.callSource,
          sourceRecordName: p.sourceRecordName,
          pendingCalls: 0,
        };
        summaryMap.set(k, entry);
      }
      entry.pendingCalls += 1;
    });

    const summaryRows = Array.from(summaryMap.values()).sort(
      (a, b) => a.assignmentDate.localeCompare(b.assignmentDate) || b.pendingCalls - a.pendingCalls
    );

    return {
      fromDate,
      toDate,
      mentorId,
      mode,
      series,
      summaryRows,
      studentRows: pendingStudents,
    };
  }

  public getDailyCallActivity(params: {
    fromDate: string;
    toDate: string;
    mentorId?: string;
    mode?: 'ALL' | 'SINGLE';
  }): DailyCallActivityResult {
    const todayIST = getTodayCalendarDate();
    let fromDate = this.normalizeDateIST(params?.fromDate) || shiftISTDate(todayIST, -6);
    let toDate = this.normalizeDateIST(params?.toDate) || todayIST;
    if (fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }

    const mode: 'ALL' | 'SINGLE' = params?.mode || (params?.mentorId && params.mentorId !== 'ALL' ? 'SINGLE' : 'ALL');
    const mentorId = mode === 'SINGLE' && params?.mentorId && params.mentorId !== 'ALL' ? params.mentorId : 'ALL';

    const dates = this.enumerateISTDates(fromDate, toDate);
    const events = this.getAttemptHistoryRows({ fromDate, toDate, mentorId });

    // Date-wise series: Calls Made (total attempt events) & Unique Contacted
    const series = dates.map((d) => {
      const dayEvents = events.filter((e) => e.date_ist === d);
      const uniqueEntities = new Set(dayEvents.map((e) => (e.lead_id ? `L:${e.lead_id}` : `S:${e.student_id}`)));
      return {
        date: d,
        label: d.slice(5),
        callsMade: dayEvents.length,
        uniqueContacted: uniqueEntities.size,
      };
    });

    // Summary rows by (Date, Mentor)
    const summaryMap = new Map<
      string,
      { callDate: string; mentorId: string; mentorName: string; callsMade: number; entities: Set<string> }
    >();
    events.forEach((ev) => {
      const k = `${ev.date_ist}::${ev.mentor_id}`;
      let entry = summaryMap.get(k);
      if (!entry) {
        entry = {
          callDate: ev.date_ist,
          mentorId: ev.mentor_id,
          mentorName: ev.mentor_name,
          callsMade: 0,
          entities: new Set(),
        };
        summaryMap.set(k, entry);
      }
      entry.callsMade += 1;
      entry.entities.add(ev.lead_id ? `L:${ev.lead_id}` : `S:${ev.student_id}`);
    });

    const dailySummaryRows = Array.from(summaryMap.values())
      .map((s) => ({
        callDate: s.callDate,
        mentorId: s.mentorId,
        mentorName: s.mentorName,
        callsMade: s.callsMade,
        uniqueContacted: s.entities.size,
      }))
      .sort((a, b) => a.callDate.localeCompare(b.callDate) || b.callsMade - a.callsMade);

    // Student Call Details (one row per student+mentor+date, NO remarks!)
    const studentDetailMap = new Map<string, DailyCallStudentDetailRow>();
    events.forEach((ev) => {
      const eId = ev.lead_id || ev.student_id;
      const k = `${ev.date_ist}::${ev.mentor_id}::${eId}`;
      let row = studentDetailMap.get(k);
      if (!row) {
        row = {
          callDate: ev.date_ist,
          mentorId: ev.mentor_id,
          mentorName: ev.mentor_name,
          studentId: eId,
          studentName: ev.entity_name,
          phone: ev.mobile,
          batchOrCampaign: ev.campaign_title || ev.batch_name || 'General',
          callMade: 'Yes',
          attempts: 0,
          durationSec: 0,
        };
        studentDetailMap.set(k, row);
      }
      row.attempts += 1;
      row.durationSec += ev.duration_seconds || 0;
    });

    const studentCallDetails = Array.from(studentDetailMap.values()).sort(
      (a, b) => b.callDate.localeCompare(a.callDate) || a.studentName.localeCompare(b.studentName)
    );

    return {
      fromDate,
      toDate,
      mentorId,
      mode,
      series,
      dailySummaryRows,
      studentCallDetails,
    };
  }

  public getCallBackScheduleRows(params?: { mentorId?: string; fromDate?: string; toDate?: string }): CallbackScheduleRow[] {
    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });
    const leadsById = new Map<string, ExternalLead>();
    this.externalLeads.forEach((l) => leadsById.set(l.id, l));
    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));

    const rules = this.getNotificationRules();
    const nowMs = Date.now();
    const dueSoonWindowMs = (rules.callback_due_soon_minutes || 30) * 60 * 1000;

    // Index existing CRM callback notifications by callLog/student
    const notifsByEntity = new Map<string, CrmNotification[]>();
    this.notifications.forEach((n) => {
      if (n.entity_type === 'CALLBACK' || n.type.includes('CALLBACK')) {
        const list = notifsByEntity.get(n.entity_id) || [];
        list.push(n);
        notifsByEntity.set(n.entity_id, list);
      }
    });

    const rows: CallbackScheduleRow[] = [];

    this.callLogs.forEach((c) => {
      if (!c.follow_up_date || c.follow_up_status === 'CLEARED') return;
      if (params?.mentorId && params.mentorId !== 'ALL' && c.mentor_id !== params.mentorId) return;

      const cbDate = this.normalizeDateIST(c.follow_up_date);
      if (params?.fromDate && cbDate < params.fromDate) return;
      if (params?.toDate && cbDate > params.toDate) return;

      const cbTime = c.follow_up_time || '10:00 AM';
      const dueMs = this.parseISTDateTimeMs(cbDate, cbTime);
      const isPendingStatus = !c.follow_up_status || c.follow_up_status === 'PENDING';
      const isOverdue = isPendingStatus && !isNaN(dueMs) && nowMs > dueMs;
      const isDueSoon = isPendingStatus && !isNaN(dueMs) && !isOverdue && dueMs - nowMs <= dueSoonWindowMs;

      const eId = c.lead_id || c.student_id;
      const st = !c.lead_id ? studentsByAdm.get(c.student_id) : undefined;
      const ld = c.lead_id ? leadsById.get(c.lead_id) : undefined;

      const matchedNotifs = notifsByEntity.get(c.id) || [];
      const latestNotif = matchedNotifs[0];
      const reminderStatus = latestNotif
        ? latestNotif.status === 'READ'
          ? `Reminded · Read by Mentor`
          : `CRM Reminder Sent`
        : isOverdue
        ? 'Overdue · Due for Reminder'
        : isDueSoon
        ? 'Due Soon · Auto Reminder Queued'
        : 'Scheduled in Mentor Portal';

      rows.push({
        id: `cb-${c.id}`,
        callLogId: c.id,
        callbackDate: cbDate,
        callbackTime: cbTime,
        callbackDateTime: `${cbDate} ${cbTime}`,
        studentId: eId,
        studentName: ld?.name || st?.user_name || `Student #${eId}`,
        phone: ld?.mobile || st?.student_mobile || '—',
        batchOrSource: st?.batch_name || ld?.source_list || 'General',
        mentorId: c.mentor_id,
        mentorName: usersById.get(c.mentor_id)?.name || c.mentor_name,
        remark: c.remark || 'Callback requested',
        followUpStatus: c.follow_up_status || 'PENDING',
        isOverdue,
        isDueSoon,
        reminderStatus,
        lastRemindedAt: latestNotif?.created_at,
      });
    });

    return rows.sort((a, b) => a.callbackDateTime.localeCompare(b.callbackDateTime));
  }

  public getMentorCallTracking(params: {
    callFrom?: string;
    callTo?: string;
    assignFrom?: string;
    assignTo?: string;
    mentorId?: string;
    callStatus?: 'ALL' | 'Yes' | 'No';
  }): MentorCallTrackingResult {
    const callFrom = params?.callFrom ? this.normalizeDateIST(params.callFrom) : '';
    const callTo = params?.callTo ? this.normalizeDateIST(params.callTo) : '';
    const assignFrom = params?.assignFrom ? this.normalizeDateIST(params.assignFrom) : '';
    const assignTo = params?.assignTo ? this.normalizeDateIST(params.assignTo) : '';
    const mentorId = params?.mentorId && params.mentorId !== 'ALL' ? params.mentorId : 'ALL';
    const callStatus = params?.callStatus || 'ALL';

    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });
    const leadsById = new Map<string, ExternalLead>();
    this.externalLeads.forEach((l) => leadsById.set(l.id, l));
    const usersById = new Map<string, User>();
    this.users.forEach((u) => usersById.set(u.id, u));

    // Index assignments per (entityId, mentorId)
    const assignmentByPair = new Map<string, { assignedDate: string; batchName: string; studentName: string; phone: string }>();
    this.campaignAssignments.forEach((a) => {
      if (a.completion_status === 'CANCELLED') return;
      const st = studentsByAdm.get(a.student_id);
      const pairKey = `${a.student_id}::${a.mentor_id}`;
      const aDate = this.normalizeDateIST(a.assigned_date);
      const prev = assignmentByPair.get(pairKey);
      if (!prev || aDate > prev.assignedDate) {
        assignmentByPair.set(pairKey, {
          assignedDate: aDate,
          batchName: st?.batch_name || a.source_record_name || 'General',
          studentName: st?.user_name || `Student #${a.student_id}`,
          phone: st?.student_mobile || '—',
        });
      }
    });
    this.externalLeads.forEach((l) => {
      if (!l.assigned_to) return;
      const pairKey = `${l.id}::${l.assigned_to}`;
      assignmentByPair.set(pairKey, {
        assignedDate: this.normalizeDateIST(l.assigned_date || l.created_at),
        batchName: l.source_list || l.source || (l.data_category === 'INTERNAL_DATA' ? 'Internal Data' : 'External Lead'),
        studentName: l.name || 'Lead',
        phone: l.mobile || '—',
      });
    });

    const rows: MentorCallTrackingRow[] = [];
    const seenPairsWithCall = new Set<string>();

    // 1. Actual CallLogs (Call Made = Yes; Assignment = Assigned if matching task exists else Not Assigned — NEVER flagged invalid!)
    this.callLogs.forEach((c) => {
      const cDate = this.normalizeDateIST(c.calendar_date || c.call_initiated_at);
      const eId = c.lead_id || c.student_id;
      const pairKey = `${eId}::${c.mentor_id}`;
      seenPairsWithCall.add(`${cDate}::${pairKey}`);

      const asg = assignmentByPair.get(pairKey);
      const st = !c.lead_id ? studentsByAdm.get(c.student_id) : undefined;
      const ld = c.lead_id ? leadsById.get(c.lead_id) : undefined;
      const callAssignedDate = asg?.assignedDate || '';

      rows.push({
        id: c.id,
        callDate: cDate,
        callAssignedDate,
        studentId: eId,
        studentName: ld?.name || st?.user_name || asg?.studentName || `Student #${eId}`,
        phone: ld?.mobile || st?.student_mobile || asg?.phone || '—',
        mentorId: c.mentor_id,
        mentorName: usersById.get(c.mentor_id)?.name || c.mentor_name,
        callMade: 'Yes',
        batchName: st?.batch_name || ld?.source_list || asg?.batchName || 'General',
        callAssignment: callAssignedDate ? 'Assigned' : 'Not Assigned',
        completeRemark: c.remark || 'No remark recorded.',
        disposition: c.disposition,
        durationSec: c.call_duration_sec,
      });
    });

    // 2. Uncalled assigned records (Call Made = No, Call Assignment = Assigned)
    assignmentByPair.forEach((asg, pairKey) => {
      const [eId, mId] = pairKey.split('::');
      const hasAnyCallByMentor = this.callLogs.some(
        (c) => (c.lead_id || c.student_id) === eId && c.mentor_id === mId
      );
      if (hasAnyCallByMentor) return;

      rows.push({
        id: `uncalled-${pairKey}`,
        callDate: '—',
        callAssignedDate: asg.assignedDate,
        studentId: eId,
        studentName: asg.studentName,
        phone: asg.phone,
        mentorId: mId,
        mentorName: usersById.get(mId)?.name || mId,
        callMade: 'No',
        batchName: asg.batchName,
        callAssignment: 'Assigned',
        completeRemark: 'No call attempted yet.',
      });
    });

    // Apply independent filters
    const filtered = rows.filter((r) => {
      if (mentorId !== 'ALL' && r.mentorId !== mentorId) return false;
      if (callStatus !== 'ALL' && r.callMade !== callStatus) return false;
      if (callFrom) {
        if (r.callDate === '—' || r.callDate < callFrom) return false;
      }
      if (callTo) {
        if (r.callDate === '—' || r.callDate > callTo) return false;
      }
      if (assignFrom) {
        if (!r.callAssignedDate || r.callAssignedDate < assignFrom) return false;
      }
      if (assignTo) {
        if (!r.callAssignedDate || r.callAssignedDate > assignTo) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const da = a.callDate === '—' ? a.callAssignedDate : a.callDate;
      const db = b.callDate === '—' ? b.callAssignedDate : b.callDate;
      return db.localeCompare(da) || a.studentName.localeCompare(b.studentName);
    });

    const summaryMap = new Map<
      string,
      {
        mentorId: string;
        mentorName: string;
        totalRecords: number;
        callYes: number;
        callNo: number;
        assignedCalls: number;
        unassignedCalls: number;
      }
    >();
    filtered.forEach((r) => {
      let s = summaryMap.get(r.mentorId);
      if (!s) {
        s = {
          mentorId: r.mentorId,
          mentorName: r.mentorName,
          totalRecords: 0,
          callYes: 0,
          callNo: 0,
          assignedCalls: 0,
          unassignedCalls: 0,
        };
        summaryMap.set(r.mentorId, s);
      }
      s.totalRecords += 1;
      if (r.callMade === 'Yes') s.callYes += 1;
      else s.callNo += 1;
      if (r.callAssignment === 'Assigned') s.assignedCalls += 1;
      else s.unassignedCalls += 1;
    });

    return {
      mentorSummary: Array.from(summaryMap.values()).sort(
        (a, b) => b.totalRecords - a.totalRecords || a.mentorName.localeCompare(b.mentorName)
      ),
      rows: filtered,
    };
  }

  // --------------------------------------------------------------------------
  // ADMISSION TREND ANALYSIS (Single Dynamic Chart · Cases A–F)
  // --------------------------------------------------------------------------
  private resolveStudentAdmissionDateIST(s: Student): string {
    return this.normalizeDateIST(s.admission_date || s.created_at) || '';
  }

  private getSessionStudentsForAdmissions(sessionId?: string): Student[] {
    const activeSession = sessionId || this.activeSessionId;
    const deduped = new Map<string, Student>();
    this.students.forEach((s) => {
      if (s.deleted_at) return;
      if (activeSession && activeSession !== 'ALL' && s.academic_session_id && s.academic_session_id !== activeSession) {
        return;
      }
      if (!deduped.has(s.admission_no)) {
        deduped.set(s.admission_no, s);
      }
    });
    return Array.from(deduped.values());
  }

  public getAdmissionTrendDateBounds(sessionId?: string): { minDate: string; maxDate: string } {
    const todayIST = getTodayCalendarDate();
    const list = this.getSessionStudentsForAdmissions(sessionId);
    let minDate = '';
    let maxDate = todayIST;
    list.forEach((s) => {
      const dt = this.resolveStudentAdmissionDateIST(s);
      if (!dt) return;
      if (!minDate || dt < minDate) minDate = dt;
      if (dt > maxDate) maxDate = dt;
    });
    return {
      minDate: minDate || shiftISTDate(todayIST, -29),
      maxDate,
    };
  }

  public getAdmissionTrendAnalytics(params: {
    fromDate?: string;
    toDate?: string;
    batchFilter?: string;
    mentorFilter?: string;
    reportType?: AdmissionTrendReportType;
    sessionId?: string;
  }): AdmissionTrendResult {
    const sessionStudents = this.getSessionStudentsForAdmissions(params?.sessionId);
    const bounds = this.getAdmissionTrendDateBounds(params?.sessionId);
    const fromDate = params?.fromDate ? this.normalizeDateIST(params.fromDate) : bounds.minDate;
    const toDate = params?.toDate ? this.normalizeDateIST(params.toDate) : bounds.maxDate;
    const batchFilter = (params?.batchFilter || 'none').trim() || 'none';
    const mentorFilter = (params?.mentorFilter || 'none').trim() || 'none';
    const reportType: AdmissionTrendReportType = params?.reportType || 'monthly';

    const availableBatches = Array.from(
      new Set(sessionStudents.map((s) => (s.batch_name || 'General').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    const mentorNamesMap = new Map<string, string>();
    this.getMentors().forEach((u) => {
      const k = u.name.trim().toLowerCase();
      if (k && !mentorNamesMap.has(k)) mentorNamesMap.set(k, u.name.trim());
    });
    sessionStudents.forEach((s) => {
      const m = (s.mentor_name || '').trim();
      if (!m || m.toLowerCase() === 'unassigned' || m.toLowerCase() === 'unmapped') return;
      const k = m.toLowerCase();
      if (!mentorNamesMap.has(k)) mentorNamesMap.set(k, m);
    });
    const availableMentors = Array.from(mentorNamesMap.values()).sort((a, b) => a.localeCompare(b));

    const isBatchSpecific = batchFilter !== 'none' && batchFilter !== 'all';
    const isMentorSpecific = mentorFilter !== 'none' && mentorFilter !== 'all';

    let mode: AdmissionTrendMode = 'OVERALL_TREND';
    if (isBatchSpecific && !isMentorSpecific) {
      mode = 'MENTOR_WISE';
    } else if (!isBatchSpecific && isMentorSpecific) {
      mode = 'BATCH_WISE';
    } else if (isBatchSpecific && isMentorSpecific) {
      mode = 'COMBINED_TREND';
    }

    // Resolve mentor lookup in case mentorFilter is an ID or Name
    const matchedMentorUser = isMentorSpecific
      ? this.users.find(
          (u) =>
            u.id === mentorFilter ||
            u.name.trim().toLowerCase() === mentorFilter.toLowerCase()
        )
      : undefined;
    const mentorTargetLower = (matchedMentorUser?.name || mentorFilter).trim().toLowerCase();

    // Filter real CRM admission records
    const filteredStudents =
      fromDate && toDate && fromDate > toDate
        ? []
        : sessionStudents.filter((s) => {
            const admDate = this.resolveStudentAdmissionDateIST(s);
            if (!admDate) return false;
            if (fromDate && admDate < fromDate) return false;
            if (toDate && admDate > toDate) return false;

            if (isBatchSpecific) {
              const sBatch = (s.batch_name || 'General').trim();
              if (sBatch !== batchFilter) return false;
            }

            if (isMentorSpecific) {
              const sMentorName = (s.mentor_name || '').trim().toLowerCase();
              const matchesId = matchedMentorUser ? s.mentor_id === matchedMentorUser.id : s.mentor_id === mentorFilter;
              const matchesName = sMentorName === mentorTargetLower;
              if (!matchesId && !matchesName) return false;
            }

            return true;
          });

    // IST/UTC-safe period bucket computation
    const formatShortUTC = (yyyyMmDd: string, withYear: boolean = false): string => {
      const [y, m, d] = yyyyMmDd.split('-').map(Number);
      if (!y || !m || !d) return yyyyMmDd;
      const dt = new Date(Date.UTC(y, m - 1, d));
      return dt.toLocaleDateString('en-GB', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        ...(withYear ? { year: 'numeric' } : {}),
      });
    };

    const getBucketInfo = (dateStr: string): { key: string; label: string; shortLabel: string } => {
      const [y, m, d] = dateStr.split('-').map(Number);
      if (!y || !m || !d) {
        return { key: dateStr, label: dateStr, shortLabel: dateStr };
      }
      if (reportType === 'monthly') {
        const key = dateStr.slice(0, 7);
        const dt = new Date(Date.UTC(y, m - 1, 1));
        const label = dt.toLocaleDateString('en-GB', {
          timeZone: 'UTC',
          month: 'short',
          year: 'numeric',
        });
        return { key, label, shortLabel: label };
      }
      if (reportType === 'weekly') {
        const dt = new Date(Date.UTC(y, m - 1, d));
        const diffToMonday = (dt.getUTCDay() + 6) % 7;
        const monday = new Date(Date.UTC(y, m - 1, d - diffToMonday));
        const sunday = new Date(Date.UTC(y, m - 1, d - diffToMonday + 6));
        const monStr = monday.toISOString().slice(0, 10);
        const sunStr = sunday.toISOString().slice(0, 10);
        return {
          key: monStr,
          label: `Week of ${formatShortUTC(monStr)} – ${formatShortUTC(sunStr, true)}`,
          shortLabel: `${formatShortUTC(monStr)}–${formatShortUTC(sunStr)}`,
        };
      }
      return {
        key: dateStr,
        label: formatShortUTC(dateStr, true),
        shortLabel: formatShortUTC(dateStr),
      };
    };

    const bucketMap = new Map<string, { key: string; label: string; shortLabel: string }>();
    const rowItems: {
      row: AdmissionTrendStudentRow;
      bucketKey: string;
      mentorLabel: string;
      batchLabel: string;
    }[] = [];

    filteredStudents.forEach((s) => {
      const admDate = this.resolveStudentAdmissionDateIST(s);
      const bInfo = getBucketInfo(admDate);
      if (!bucketMap.has(bInfo.key)) {
        bucketMap.set(bInfo.key, bInfo);
      }
      const mentorLabel = (s.mentor_name || 'Unassigned').trim() || 'Unassigned';
      const batchLabel = (s.batch_name || 'General').trim() || 'General';
      rowItems.push({
        bucketKey: bInfo.key,
        mentorLabel,
        batchLabel,
        row: {
          admissionDate: admDate,
          studentId: s.admission_no,
          studentName: s.student_name || s.user_name,
          mentorId: s.mentor_id,
          mentorName: mentorLabel,
          batchName: batchLabel,
          courseName: s.course_name || batchLabel,
        },
      });
    });

    const buckets = Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
    const palette = [
      '#2463eb',
      '#169b62',
      '#7654d6',
      '#e58a21',
      '#0f9eae',
      '#d14e72',
      '#4f46e5',
      '#059669',
      '#b45309',
      '#64748b',
    ];

    const matchedStudentsByCell: Record<string, AdmissionTrendStudentRow[]> = {};
    const series: AdmissionTrendSeries[] = [];

    if (mode === 'OVERALL_TREND' || mode === 'COMBINED_TREND') {
      const seriesKey = 'Admissions';
      const seriesLabel =
        mode === 'COMBINED_TREND'
          ? `${batchFilter} · ${matchedMentorUser?.name || mentorFilter}`
          : 'Overall Admissions';
      const values = buckets.map((b) => {
        const matching = rowItems
          .filter((item) => item.bucketKey === b.key)
          .map((item) => item.row)
          .sort(
            (a, c) =>
              c.admissionDate.localeCompare(a.admissionDate) ||
              a.studentName.localeCompare(c.studentName)
          );
        matchedStudentsByCell[`${b.key}::${seriesKey}`] = matching;
        return matching.length;
      });
      series.push({
        key: seriesKey,
        label: seriesLabel,
        color: palette[0],
        values,
      });
    } else {
      // MENTOR_WISE or BATCH_WISE: aggregate counts per series dimension, sorted by total count desc
      const dimTotals = new Map<string, number>();
      rowItems.forEach((item) => {
        const dimKey = mode === 'MENTOR_WISE' ? item.mentorLabel : item.batchLabel;
        dimTotals.set(dimKey, (dimTotals.get(dimKey) || 0) + 1);
      });
      const dimKeys = Array.from(dimTotals.keys()).sort(
        (a, b) => (dimTotals.get(b) || 0) - (dimTotals.get(a) || 0) || a.localeCompare(b)
      );

      dimKeys.forEach((dimKey, idx) => {
        const values = buckets.map((b) => {
          const matching = rowItems
            .filter(
              (item) =>
                item.bucketKey === b.key &&
                (mode === 'MENTOR_WISE' ? item.mentorLabel : item.batchLabel) === dimKey
            )
            .map((item) => item.row)
            .sort(
              (a, c) =>
                c.admissionDate.localeCompare(a.admissionDate) ||
                a.studentName.localeCompare(c.studentName)
            );
          matchedStudentsByCell[`${b.key}::${dimKey}`] = matching;
          return matching.length;
        });
        series.push({
          key: dimKey,
          label: dimKey,
          color: palette[idx % palette.length],
          values,
        });
      });
    }

    const chartRows = buckets.map((b, bIdx) => {
      const entry: Record<string, string | number> = {
        bucketKey: b.key,
        label: b.label,
        shortLabel: b.shortLabel,
      };
      series.forEach((s) => {
        entry[s.key] = s.values[bIdx] || 0;
      });
      return entry;
    });

    const uniqueSet = new Set(
      filteredStudents.map((s) => s.cross_batch_group_key || s.admission_no)
    );

    const matchedStudents = rowItems
      .map((i) => i.row)
      .sort(
        (a, b) =>
          b.admissionDate.localeCompare(a.admissionDate) ||
          a.studentName.localeCompare(b.studentName)
      );

    return {
      fromDate,
      toDate,
      batchFilter,
      mentorFilter,
      reportType,
      mode,
      totalAdmissions: filteredStudents.length,
      uniqueStudents: uniqueSet.size,
      buckets,
      series,
      chartRows,
      matchedStudentsByCell,
      matchedStudents,
      availableBatches,
      availableMentors,
    };
  }

  // --------------------------------------------------------------------------
  // MENTOR PORTAL COVERAGE, OUTREACH, ATTENDANCE/MARKS & TODAY CALL LOG
  // --------------------------------------------------------------------------
  public getMentorCoverageSummary(mentorId: string, todayOverride?: string): MentorCoverageComputationResult {
    const todayIST = todayOverride || getTodayCalendarDate();
    const base = consolidateMentorStudents(
      mentorId,
      this.students,
      this.callLogs,
      todayIST,
      this.getActiveSession().name
    );

    // When authenticated to server as a mentor, older-month calls are withheld from callLogs;
    // overlay the server-computed multi-month summary when available.
    if (!todayOverride && Object.keys(this.mentorCoverageByStudent).length > 0) {
      const hasLegacyOrLocalCallsForMonth = (admNos: string[]) =>
        this.callLogs.some(
          (c) =>
            !c.lead_id &&
            admNos.includes(c.student_id) &&
            String(c.calendar_date || '').slice(0, 7) === todayIST.slice(0, 7)
        );

      base.profiles = base.profiles.map((p) => {
        const srv =
          this.mentorCoverageByStudent[p.profileKey] ||
          p.admissionNumbers.map((adm) => this.mentorCoverageByStudent[adm]).find(Boolean);
        if (!srv && !hasLegacyOrLocalCallsForMonth(p.admissionNumbers)) {
          return p;
        }
        if (!srv) return p;

        // Combine local today's live state with server prior-month history
        const todayConnected = p.thisMonthStatus === 'connected';
        const todayAttempted = p.thisMonthStatus === 'attempted';
        const finalStatus: 'connected' | 'attempted' | 'pending' =
          srv.thisMonthStatus === 'connected' || todayConnected
            ? 'connected'
            : srv.thisMonthStatus === 'attempted' || todayAttempted
            ? 'attempted'
            : 'pending';

        const mergedMonths = new Set<string>([
          ...(srv.yearlyConnectedMonthKeys || []),
          ...(p.yearlyConnectedMonthKeys || []),
        ]);
        const sortedMonths = Array.from(mergedMonths).sort();
        const updatedSummary: MentorStudentCoverageSummary = {
          profileKey: p.profileKey,
          admissionNumbers: p.admissionNumbers,
          thisMonthStatus: finalStatus,
          thisMonthConnectedAt: srv.thisMonthConnectedAt || p.thisMonthConnectedAt,
          yearlyConnectedMonths: sortedMonths.length,
          yearlyConnectedMonthKeys: sortedMonths,
        };
        base.coverageByKey[p.profileKey] = updatedSummary;
        p.admissionNumbers.forEach((adm) => {
          base.coverageByKey[adm] = updatedSummary;
        });

        return {
          ...p,
          thisMonthStatus: finalStatus,
          thisMonthConnectedAt: updatedSummary.thisMonthConnectedAt,
          yearlyConnectedMonths: updatedSummary.yearlyConnectedMonths,
          yearlyConnectedMonthKeys: sortedMonths,
        };
      });

      base.connectedCount = base.profiles.filter((p) => p.thisMonthStatus === 'connected').length;
      base.pendingCount = Math.max(0, base.totalCount - base.connectedCount);
      base.suggestedDaily =
        base.pendingCount > 0 ? Math.ceil(base.pendingCount / base.workingDaysLeft) : 0;
    }

    return base;
  }

  public getMentorDueFollowupsList(mentorId: string): MentorDueFollowupItem[] {
    const todayIST = getTodayCalendarDate();
    if (this.hasServerSession() && this.mentorDueFollowups.length > 0) {
      // Server provides all active due/overdue follow-ups across prior days too
      const byTarget = new Map<string, MentorDueFollowupItem>();
      this.mentorDueFollowups.forEach((item) => {
        const key = item.leadId ? `lead:${item.leadId}` : `stu:${item.studentId}`;
        byTarget.set(key, {
          ...item,
          targetName: cleanMentorDisplayText(item.targetName),
          batchOrSource: cleanMentorDisplayText(item.batchOrSource),
          isOverdue: item.followUpDate < todayIST,
        });
      });
      // Merge any follow-up created/cleared today locally
      const localTodayFollowups = computeMentorDueFollowups(
        mentorId,
        this.students,
        this.externalLeads,
        this.callLogs,
        todayIST
      );
      localTodayFollowups.forEach((item) => {
        const key = item.leadId ? `lead:${item.leadId}` : `stu:${item.studentId}`;
        byTarget.set(key, item);
      });
      // Remove any target that was completed/updated today without setting a new pending follow-up
      this.callLogs.forEach((c) => {
        if (c.mentor_id !== mentorId || c.calendar_date !== todayIST) return;
        const key = c.lead_id ? `lead:${c.lead_id}` : `stu:${c.student_id}`;
        if (!c.follow_up_date || c.follow_up_status !== 'PENDING' || c.follow_up_date > todayIST) {
          byTarget.delete(key);
        }
      });
      return Array.from(byTarget.values()).sort(
        (a, b) => a.followUpDate.localeCompare(b.followUpDate) || a.targetName.localeCompare(b.targetName)
      );
    }

    return computeMentorDueFollowups(
      mentorId,
      this.students,
      this.externalLeads,
      this.callLogs,
      todayIST
    );
  }

  public getMentorTodaysCalls(mentorId: string, todayOverride?: string): CallLog[] {
    const todayIST = todayOverride || getTodayCalendarDate();
    return this.callLogs
      .filter((c) => c.mentor_id === mentorId && c.calendar_date === todayIST)
      .map((c) => ({
        ...c,
        remark: '',
        suspicious_reason: undefined,
        is_suspicious: false,
        quality_flags: undefined,
        quality_flag_reasons: undefined,
        quality_review_status: undefined,
        quality_review_note: undefined,
        activities: undefined,
        attempts: Array.isArray(c.attempts)
          ? c.attempts.map((a) => ({
              ...a,
              remark_text: undefined,
              quality_flags: undefined,
              quality_flag_reasons: undefined,
            }))
          : undefined,
      }));
  }

  public getMentorAssignedCallsList(mentorId: string): {
    task: CampaignAssignment;
    student?: Student;
    studentName: string;
    batchName: string;
    purpose: string;
    priority: 'Normal' | 'High' | 'Urgent';
    isHighPriority: boolean;
    assignedDate: string;
    isCarryover: boolean;
    statusLabel: string;
  }[] {
    const todayIST = getTodayCalendarDate();
    const studentsByAdm = new Map<string, Student>();
    this.students.forEach((s) => {
      if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
    });

    const openTasks = this.campaignAssignments.filter(
      (a) =>
        a.mentor_id === mentorId &&
        a.completion_status !== 'COMPLETED' &&
        a.completion_status !== 'CANCELLED'
    );

    const priorityRank = (p?: string) => (p === 'Urgent' ? 0 : p === 'High' ? 1 : 2);

    return openTasks
      .filter((task) => {
        const st = studentsByAdm.get(task.student_id);
        return !st || st.status !== 'DEACTIVE';
      })
      .map((task) => {
        const st = studentsByAdm.get(task.student_id);
        const assignedDay = istDay(task.assigned_date) || String(task.assigned_date || '').slice(0, 10);
        const isCarryover = Boolean(assignedDay && assignedDay < todayIST);
        const prio: 'Normal' | 'High' | 'Urgent' = task.priority || 'Normal';
        const isHigh = prio === 'High' || prio === 'Urgent';
        const maskedStudent = st
          ? {
              ...st,
              student_mobile: 'Hidden',
              whatsapp_number: '',
            }
          : undefined;
        const statusLabel =
          task.completion_status === 'ATTEMPTED'
            ? isHigh
              ? 'Not connected - Retry today'
              : isCarryover
              ? 'Carryover - Attempted'
              : 'Attempted today'
            : isCarryover
            ? `Carryover from ${assignedDay}`
            : 'Pending';

        return {
          task,
          student: maskedStudent,
          studentName: cleanMentorDisplayText(st?.user_name || task.student_id),
          batchName: cleanMentorDisplayText(st?.batch_name || task.source_record_name || 'General'),
          purpose: cleanMentorDisplayText(task.campaign_purpose || task.campaign_title || 'Follow-up Call'),
          priority: prio,
          isHighPriority: isHigh,
          assignedDate: assignedDay || todayIST,
          isCarryover,
          statusLabel,
        };
      })
      .sort(
        (a, b) =>
          priorityRank(a.priority) - priorityRank(b.priority) ||
          b.assignedDate.localeCompare(a.assignedDate) ||
          a.studentName.localeCompare(b.studentName)
      );
  }

  public getMentorOutreachCalls(mentorId: string): ExternalLead[] {
    return this.externalLeads
      .filter((l) => l.assigned_to === mentorId)
      .map((l) => ({
        ...l,
        name: cleanMentorDisplayText(l.name),
        source: cleanMentorDisplayText(
          l.source_list ||
            l.source ||
            (l.data_category === 'INTERNAL_DATA' ? 'Internal Data' : 'Outreach List')
        ),
        source_list: cleanMentorDisplayText(l.source_list || l.source),
        mobile: 'Hidden',
        alternate_mobile: undefined,
        last_remark: undefined,
        source_remarks: undefined,
        notes: undefined,
      }));
  }

  public getMentorRealAttendanceAndMarks(admissionNumbers: string[]): {
    attendance: {
      hasAttendance: boolean;
      thisMonthPct: number | null;
      overallPct: number | null;
      totalClasses: number;
      presentClasses: number;
      absentDates: { date: string; subject: string }[];
    };
    marks: {
      hasMarks: boolean;
      latestAvgPct: number | null;
      prevAvgPct: number | null;
      isDeclining: boolean;
      tests: {
        examId: string;
        examName: string;
        examDate: string;
        avgPct: number;
        changeFromPrev: number | null;
        subjects: {
          subject: string;
          obtainedMarks: number | null;
          maxMarks: number;
          pct: number | null;
          status: 'Present' | 'Absent';
        }[];
      }[];
    };
  } {
    const admSet = new Set(admissionNumbers);
    const todayIST = getTodayCalendarDate();
    const currentMonthKey = todayIST.slice(0, 7);

    // 1. Real Attendance (both evaluated sessions + legacy attendance rows; zero sample values)
    const evaluatedBundle = this.getEvaluatedAttendanceBundle(this.activeSessionId);
    const evaluatedRows = evaluatedBundle.studentRecords.filter(
      (r) => r.classification === 'STUDENT' && admSet.has(r.admissionNo)
    );
    const coveredKeys = new Set(
      evaluatedRows.map((r) => `${r.admissionNo}::${r.classDate}::${(r.subject || '').toLowerCase()}`)
    );

    const normalizedAttRows: { date: string; subject: string; isPresent: boolean; isLeave: boolean }[] = [];
    evaluatedRows.forEach((r) => {
      normalizedAttRows.push({
        date: r.classDate,
        subject: cleanMentorDisplayText(r.subject || 'Class'),
        isPresent: r.status === 'Present' || r.status === 'Late' || r.status === 'Partial',
        isLeave: false,
      });
    });

    this.attendance.forEach((a) => {
      if (!admSet.has(a.student_id)) return;
      const d = this.normalizeDateIST(a.date) || a.date;
      const k = `${a.student_id}::${d}::${(a.subject || '').toLowerCase()}`;
      if (coveredKeys.has(k)) return;
      normalizedAttRows.push({
        date: d,
        subject: cleanMentorDisplayText(a.subject || 'Class'),
        isPresent: a.status === 'P',
        isLeave: a.status === 'L',
      });
    });

    const countableAtt = normalizedAttRows.filter((r) => !r.isLeave);
    const hasAttendance = countableAtt.length > 0;
    const totalClasses = countableAtt.length;
    const presentClasses = countableAtt.filter((r) => r.isPresent).length;
    const overallPct = hasAttendance ? Math.round((presentClasses / totalClasses) * 1000) / 10 : null;
    const thisMonthRows = countableAtt.filter((r) => String(r.date).slice(0, 7) === currentMonthKey);
    const thisMonthPct =
      thisMonthRows.length > 0
        ? Math.round((thisMonthRows.filter((r) => r.isPresent).length / thisMonthRows.length) * 1000) / 10
        : null;
    const absentDates = countableAtt
      .filter((r) => !r.isPresent)
      .map((r) => ({ date: r.date, subject: r.subject }))
      .sort((a, b) => b.date.localeCompare(a.date));

    // 2. Real Exam Marks (strictly exclude isDemo === true definitions)
    const realExamDefs = this.examDefinitions.filter((ed) => !ed.isDemo);
    const examMap = new Map<string, ExamDefinition>();
    realExamDefs.forEach((ed) => examMap.set(ed.id, ed));

    const testsList: {
      examId: string;
      examName: string;
      examDate: string;
      avgPct: number;
      subjects: {
        subject: string;
        obtainedMarks: number | null;
        maxMarks: number;
        pct: number | null;
        status: 'Present' | 'Absent';
      }[];
    }[] = [];

    const scoresByExam = new Map<string, ExamScoreRecord[]>();
    this.examScores.forEach((sc) => {
      if (!admSet.has(sc.studentId)) return;
      if (!examMap.has(sc.examId)) return;
      const arr = scoresByExam.get(sc.examId) || [];
      arr.push(sc);
      scoresByExam.set(sc.examId, arr);
    });

    scoresByExam.forEach((scores, examId) => {
      const def = examMap.get(examId)!;
      const subjects = scores.map((sc) => {
        const maxM = sc.maxMarks || def.maxMarks || 100;
        const pct =
          sc.status === 'Present' && sc.obtainedMarks !== null && maxM > 0
            ? Math.round((sc.obtainedMarks / maxM) * 1000) / 10
            : null;
        return {
          subject: cleanMentorDisplayText(sc.subject),
          obtainedMarks: sc.obtainedMarks,
          maxMarks: maxM,
          pct,
          status: sc.status,
        };
      });
      const totalMax = subjects.reduce((sum, s) => sum + (s.status === 'Present' ? s.maxMarks : 0), 0);
      const totalObt = subjects.reduce(
        (sum, s) => sum + (s.status === 'Present' && s.obtainedMarks !== null ? s.obtainedMarks : 0),
        0
      );
      const avgPct = totalMax > 0 ? Math.round((totalObt / totalMax) * 1000) / 10 : 0;
      testsList.push({
        examId,
        examName: cleanMentorDisplayText(def.name),
        examDate: def.date,
        avgPct,
        subjects,
      });
    });

    // Also include legacy non-demo uploaded exams if present
    this.exams
      .filter((e) => admSet.has(e.student_id))
      .forEach((e) => {
        const subjects: {
          subject: string;
          obtainedMarks: number | null;
          maxMarks: number;
          pct: number | null;
          status: 'Present' | 'Absent';
        }[] = [];
        if (e.subject_marks) {
          Object.entries(e.subject_marks).forEach(([subj, val]) => {
            if (typeof val === 'number' && !Number.isNaN(val)) {
              subjects.push({
                subject: cleanMentorDisplayText(subj),
                obtainedMarks: val,
                maxMarks: 100,
                pct: val,
                status: 'Present',
              });
            }
          });
        } else {
          if (typeof e.physics_marks === 'number')
            subjects.push({ subject: 'Physics', obtainedMarks: e.physics_marks, maxMarks: 100, pct: e.physics_marks, status: 'Present' });
          if (typeof e.chemistry_marks === 'number')
            subjects.push({ subject: 'Chemistry', obtainedMarks: e.chemistry_marks, maxMarks: 100, pct: e.chemistry_marks, status: 'Present' });
          if (typeof e.math_marks === 'number')
            subjects.push({ subject: 'Mathematics', obtainedMarks: e.math_marks, maxMarks: 100, pct: e.math_marks, status: 'Present' });
          if (typeof e.biology_marks === 'number')
            subjects.push({ subject: 'Biology', obtainedMarks: e.biology_marks, maxMarks: 100, pct: e.biology_marks, status: 'Present' });
        }
        testsList.push({
          examId: e.id,
          examName: cleanMentorDisplayText(e.exam_name),
          examDate: this.normalizeDateIST(e.exam_date) || e.exam_date,
          avgPct: Math.round(Number(e.percentage || 0) * 10) / 10,
          subjects,
        });
      });

    // Sort ascending by date to compute delta from previous test, then present newest first
    const asc = [...testsList].sort((a, b) => a.examDate.localeCompare(b.examDate));
    const withChange = asc.map((t, idx) => ({
      ...t,
      changeFromPrev: idx > 0 ? Math.round((t.avgPct - asc[idx - 1].avgPct) * 10) / 10 : null,
    }));
    const latest = withChange.length > 0 ? withChange[withChange.length - 1] : null;
    const prev = withChange.length > 1 ? withChange[withChange.length - 2] : null;
    const isDeclining = Boolean(latest && prev && latest.avgPct < prev.avgPct);

    return {
      attendance: {
        hasAttendance,
        thisMonthPct,
        overallPct,
        totalClasses,
        presentClasses,
        absentDates,
      },
      marks: {
        hasMarks: withChange.length > 0,
        latestAvgPct: latest ? latest.avgPct : null,
        prevAvgPct: prev ? prev.avgPct : null,
        isDeclining,
        tests: withChange.reverse(),
      },
    };
  }

  // --------------------------------------------------------------------------
  // ADMIN CALL QUALITY REVIEW, RULES & ADMISSION ESTIMATES (SECTION 8)
  // --------------------------------------------------------------------------
  public getCallQualityRules(): CallQualityRulesConfig {
    return getMergedQualityRules(this.settings.call_quality_rules);
  }

  public async updateCallQualityRulesAsync(
    rules: CallQualityRulesConfig,
    adminUser?: User
  ): Promise<CallQualityRulesConfig> {
    const merged = getMergedQualityRules(rules);
    if (this.hasServerSession()) {
      const serverRes = await this.pushActionToServer('QUALITY_RULES_UPDATE', { rules: merged });
      if (!serverRes.ok) {
        throw new Error(serverRes.error || 'Failed to update call quality rules.');
      }
    }
    this.settings = { ...this.settings, call_quality_rules: merged };
    this.saveSettings();
    if (adminUser) {
      this.logAudit({
        user_name: adminUser.name,
        user_role: adminUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'CallQualityRules',
        entity_id: 'call-quality-rules',
        meta: merged,
      });
    }
    this.notifyListeners();
    return merged;
  }

  public getAllCallLogsAdmin(): CallLog[] {
    return [...this.callLogs].sort((a, b) =>
      String(b.last_submitted_at || b.call_initiated_at).localeCompare(
        String(a.last_submitted_at || a.call_initiated_at)
      )
    );
  }

  public getCancelledCalls(): CancelledCallRecord[] {
    return [...this.cancelledCalls].sort((a, b) => b.ended_at.localeCompare(a.ended_at));
  }

  public getAdmissionOverrides(): StudentAdmissionOverride[] {
    return [...this.admissionOverrides];
  }

  public async updateQualityReviewAsync(
    callId: string,
    status: CallQualityReviewStatus,
    note: string,
    adminUser?: User
  ): Promise<CallLog> {
    const idx = this.callLogs.findIndex((c) => c.id === callId);
    if (idx === -1) throw new Error('Call log not found.');

    if (this.hasServerSession()) {
      const serverRes = await this.pushActionToServer('QUALITY_REVIEW_UPDATE', {
        callId,
        status,
        note,
      });
      if (!serverRes.ok) {
        throw new Error(serverRes.error || 'Failed to save quality review.');
      }
      if (serverRes.data?.callLog) {
        this.callLogs[idx] = serverRes.data.callLog;
      }
    } else {
      const existing = this.callLogs[idx];
      existing.quality_review_status = status;
      existing.quality_review_note = (note || '').trim();
      existing.quality_reviewed_by = adminUser?.name || 'Admin';
      existing.quality_reviewed_at = new Date().toISOString();
    }

    const updated = this.callLogs[idx];
    if (!updated.lead_id) {
      const student = this.students.find((s) => s.admission_no === updated.student_id);
      if (student) {
        const latestValidConnected = this.callLogs
          .filter(
            (c) =>
              c.student_id === updated.student_id &&
              !c.lead_id &&
              c.quality_review_status !== 'INVALID' &&
              (c.call_connected === 'YES' || (!c.call_connected && c.disposition === 'CONNECTED'))
          )
          .sort((a, b) =>
            String(b.last_submitted_at || b.call_initiated_at).localeCompare(
              String(a.last_submitted_at || a.call_initiated_at)
            )
          )[0];
        student.last_connected_at = latestValidConnected
          ? latestValidConnected.last_submitted_at || latestValidConnected.call_initiated_at
          : undefined;
        this.saveStudents();
      }
    }

    this.saveCalls();
    this.notifyListeners();
    return updated;
  }

  public async updateAdmissionOverrideAsync(params: {
    profileKey: string;
    studentName?: string;
    possibility?: AdmissionPossibilityLevel;
    reason?: string;
    clear?: boolean;
    adminUser?: User;
  }): Promise<void> {
    if (this.hasServerSession()) {
      const serverRes = await this.pushActionToServer('ADMISSION_OVERRIDE_UPDATE', {
        profileKey: params.profileKey,
        studentName: params.studentName,
        possibility: params.possibility,
        reason: params.reason,
        clear: params.clear,
      });
      if (!serverRes.ok) {
        throw new Error(serverRes.error || 'Failed to save admission estimate override.');
      }
      if (Array.isArray(serverRes.data?.admissionOverrides)) {
        this.admissionOverrides = serverRes.data.admissionOverrides;
        this.saveAdmissionOverrides();
        this.notifyListeners();
        return;
      }
    }

    this.admissionOverrides = this.admissionOverrides.filter(
      (o) => o.profileKey !== params.profileKey
    );
    if (!params.clear && params.possibility) {
      this.admissionOverrides.unshift({
        profileKey: params.profileKey,
        studentName: params.studentName,
        possibility: params.possibility,
        reason: (params.reason || '').trim() || 'Reviewed by admin',
        updatedBy: params.adminUser?.name || 'Admin',
        updatedAt: new Date().toISOString(),
      });
    }
    this.saveAdmissionOverrides();
    this.notifyListeners();
  }

  public getAdminAdmissionEstimates(): (StudentAdmissionEstimateResult & {
    studentName: string;
    fatherName: string;
    batches: string[];
    admissionNumbers: string[];
    mentorName: string;
  })[] {
    const groups = new Map<string, Student[]>();
    this.students
      .filter((s) => !s.deleted_at)
      .forEach((s) => {
        const key = this.resolveDirectoryProfileKey(s);
        const list = groups.get(key) || [];
        list.push(s);
        groups.set(key, list);
      });

    const overrideMap = new Map<string, StudentAdmissionOverride>();
    this.admissionOverrides.forEach((o) => overrideMap.set(o.profileKey, o));

    const results: (StudentAdmissionEstimateResult & {
      studentName: string;
      fatherName: string;
      batches: string[];
      admissionNumbers: string[];
      mentorName: string;
    })[] = [];

    groups.forEach((records, profileKey) => {
      const admNos = Array.from(new Set(records.map((r) => r.admission_no)));
      const batches = Array.from(
        new Set(records.map((r) => cleanMentorDisplayText(r.batch_name || 'General')).filter(Boolean))
      );
      const mentors = Array.from(
        new Set(records.map((r) => cleanMentorDisplayText(r.mentor_name || '')).filter(Boolean))
      );
      const ov =
        overrideMap.get(profileKey) ||
        admNos.map((a) => overrideMap.get(`adm:${a}`)).find(Boolean);
      const est = computeStudentAdmissionEstimate(profileKey, admNos, this.callLogs, ov);
      results.push({
        ...est,
        studentName: cleanMentorDisplayText(records[0].user_name),
        fatherName: cleanMentorDisplayText(records[0].father_name),
        batches,
        admissionNumbers: admNos,
        mentorName: mentors.join(', ') || 'Unassigned',
      });
    });

    const order: Record<AdmissionPossibilityLevel, number> = {
      High: 0,
      Medium: 1,
      Low: 2,
      'Not Enough Data': 3,
    };
    return results.sort(
      (a, b) =>
        order[a.possibility] - order[b.possibility] ||
        b.connectedCallsCount - a.connectedCallsCount ||
        a.studentName.localeCompare(b.studentName)
    );
  }

  public isStudentAllottedToFaculty(batchName: string, studentId: string, facultyId: string): boolean {
    const ba = this.batchAllotments.find(
      (b) => b.batch_name === batchName && b.faculty_ids.includes(facultyId)
    );
    if (!ba) return false;
    const sa = this.studentAllotments.find(
      (a) => a.batch_name === batchName && a.student_id === studentId
    );
    return Boolean(sa && sa.faculty_id === facultyId);
  }

  public getFacultyNotes(studentId?: string): FacultyNote[] {
    if (studentId) {
      return this.facultyNotes.filter((n) => n.student_id === studentId);
    }
    return this.facultyNotes;
  }

  public addFacultyNote(params: {
    student_id: string;
    faculty_id: string;
    faculty_name: string;
    note_text: string;
  }): FacultyNote {
    const actor = this.users.find((u) => u.id === params.faculty_id);
    if (actor && actor.role === 'MENTOR') {
      throw new Error('Calling Mentors cannot create faculty notes.');
    }
    const note: FacultyNote = {
      id: `fn-${Date.now()}-${Math.random().toString(36).slice(-5)}`,
      student_id: params.student_id,
      faculty_id: params.faculty_id,
      faculty_name: params.faculty_name,
      note_text: params.note_text.trim(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.facultyNotes.unshift(note);
    this.saveFacultyNotes();
    void this.pushActionToServer('FACULTY_NOTE_ADD', {
      id: note.id,
      studentId: note.student_id,
      noteText: note.note_text,
    });
    this.notifyListeners();
    return note;
  }

  public async addFacultyNoteAsync(params: {
    student_id: string;
    faculty_id: string;
    faculty_name: string;
    note_text: string;
  }): Promise<FacultyNote> {
    const noteText = params.note_text.trim();
    if (!noteText) throw new Error('Note text cannot be empty.');
    const serverRes = await this.pushActionToServer('FACULTY_NOTE_ADD', {
      studentId: params.student_id,
      noteText,
    });
    if (!serverRes.ok) {
      throw new Error(serverRes.error || 'Failed to save faculty note.');
    }
    const serverNote: FacultyNote = serverRes.data?.note || {
      id: `fn-${Date.now()}-${Math.random().toString(36).slice(-5)}`,
      student_id: params.student_id,
      faculty_id: params.faculty_id,
      faculty_name: params.faculty_name,
      note_text: noteText,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (!this.facultyNotes.some((n) => n.id === serverNote.id)) {
      this.facultyNotes.unshift(serverNote);
    }
    this.saveFacultyNotes();
    this.notifyListeners();
    return serverNote;
  }

  public updateFacultyNote(noteId: string, noteText: string, facultyId: string): FacultyNote {
    const idx = this.facultyNotes.findIndex((n) => n.id === noteId);
    if (idx === -1) throw new Error('Note not found.');
    const note = this.facultyNotes[idx];
    const actor = this.users.find((u) => u.id === facultyId);
    if (note.faculty_id !== facultyId && actor?.role !== 'SUPER_ADMIN') {
      throw new Error('Faculty can only edit their own notes.');
    }
    this.facultyNotes[idx] = {
      ...note,
      note_text: noteText.trim(),
      updated_at: new Date().toISOString(),
    };
    this.saveFacultyNotes();
    void this.pushActionToServer('FACULTY_NOTE_EDIT', { noteId, noteText: noteText.trim() });
    this.notifyListeners();
    return this.facultyNotes[idx];
  }

  public async updateFacultyNoteAsync(noteId: string, noteText: string, facultyId: string): Promise<FacultyNote> {
    const clean = noteText.trim();
    if (!clean) throw new Error('Note text cannot be empty.');
    const serverRes = await this.pushActionToServer('FACULTY_NOTE_EDIT', { noteId, noteText: clean });
    if (!serverRes.ok) {
      throw new Error(serverRes.error || 'Failed to update note.');
    }
    const idx = this.facultyNotes.findIndex((n) => n.id === noteId);
    if (idx >= 0) {
      this.facultyNotes[idx] = serverRes.data?.note || {
        ...this.facultyNotes[idx],
        note_text: clean,
        updated_at: new Date().toISOString(),
      };
    }
    this.saveFacultyNotes();
    this.notifyListeners();
    return serverRes.data?.note || this.facultyNotes[idx] || {
      id: noteId,
      student_id: '',
      faculty_id: facultyId,
      faculty_name: '',
      note_text: clean,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  public deleteFacultyNote(noteId: string, currentUser: User): boolean {
    if (currentUser.role !== 'SUPER_ADMIN') {
      throw new Error('Only Admin can delete notes.');
    }
    const lenBefore = this.facultyNotes.length;
    this.facultyNotes = this.facultyNotes.filter((n) => n.id !== noteId);
    if (this.facultyNotes.length < lenBefore) {
      this.saveFacultyNotes();
      void this.pushActionToServer('FACULTY_NOTE_DELETE', { noteId });
      this.notifyListeners();
      return true;
    }
    return false;
  }

  public async deleteFacultyNoteAsync(noteId: string, currentUser: User): Promise<boolean> {
    if (currentUser.role !== 'SUPER_ADMIN') {
      throw new Error('Only Admin can delete notes.');
    }
    const serverRes = await this.pushActionToServer('FACULTY_NOTE_DELETE', { noteId });
    if (!serverRes.ok) {
      throw new Error(serverRes.error || 'Failed to delete note.');
    }
    this.facultyNotes = this.facultyNotes.filter((n) => n.id !== noteId);
    this.saveFacultyNotes();
    this.notifyListeners();
    return true;
  }

  public getBatchAllotments(): BatchFacultyAllotment[] {
    return this.batchAllotments;
  }

  public setBatchAllotments(batchName: string, facultyIds: string[], adminName: string = 'Admin'): void {
    const idx = this.batchAllotments.findIndex((b) => b.batch_name === batchName);
    if (idx >= 0) {
      this.batchAllotments[idx].faculty_ids = facultyIds;
    } else {
      this.batchAllotments.push({
        id: `ba-${Date.now()}-${Math.random().toString(36).slice(-4)}`,
        batch_name: batchName,
        faculty_ids: facultyIds,
        created_at: new Date().toISOString(),
      });
    }
    const validSet = new Set(facultyIds);
    this.studentAllotments = this.studentAllotments.filter(
      (sa) => sa.batch_name !== batchName || validSet.has(sa.faculty_id)
    );
    const facNames = facultyIds.map((fid) => this.users.find((u) => u.id === fid)?.name || fid);
    const nowIso = new Date().toISOString();
    this.facultyAllotmentHistory.unshift({
      id: `fah-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      event_type: 'BATCH_ALLOTMENT',
      batch_name: batchName,
      details: facultyIds.length > 0 ? `Assigned faculty to batch "${batchName}": ${facNames.join(', ')}` : `Cleared faculty for batch "${batchName}"`,
      performed_by: adminName,
      performed_at: nowIso,
      performed_at_ist: formatISTDateTime(nowIso),
    });
    this.saveBatchAllotments();
    this.saveStudentAllotments();
    this.saveFacultyAllotmentHistory();
    void this.pushActionToServer('BATCH_FACULTY_ALLOTMENT_SET', { batchName, facultyIds });
    this.notifyListeners();
  }

  public async setBatchAllotmentsAsync(batchName: string, facultyIds: string[], adminName: string = 'Admin'): Promise<void> {
    const serverRes = await this.pushActionToServer('BATCH_FACULTY_ALLOTMENT_SET', { batchName, facultyIds });
    if (!serverRes.ok) throw new Error(serverRes.error || 'Failed to save batch allotment.');
    if (this.authToken) {
      await this.syncFromServer(true);
    } else {
      this.setBatchAllotments(batchName, facultyIds, adminName);
    }
  }

  public getStudentAllotments(): StudentFacultyAllotment[] {
    return this.studentAllotments;
  }

  public getFacultyAllotmentHistory(): FacultyAllotmentHistoryEntry[] {
    return this.facultyAllotmentHistory;
  }

  public assignStudentToFaculty(batchName: string, studentId: string, facultyId: string, adminName: string = 'Admin'): void {
    const st = this.students.find((s) => s.admission_no === studentId && s.batch_name === batchName && !s.deleted_at);
    if (st?.status === 'DEACTIVE') {
      throw new Error('Deactive student cannot be allotted.');
    }
    const ba = this.batchAllotments.find((b) => b.batch_name === batchName);
    if (!ba) {
      this.batchAllotments.push({
        id: `ba-${Date.now()}-${Math.random().toString(36).slice(-4)}`,
        batch_name: batchName,
        faculty_ids: [facultyId],
        created_at: new Date().toISOString(),
      });
    } else if (!ba.faculty_ids.includes(facultyId)) {
      ba.faculty_ids = [...ba.faculty_ids, facultyId];
    }
    const idx = this.studentAllotments.findIndex(
      (s) => s.batch_name === batchName && s.student_id === studentId
    );
    const prevFid = idx >= 0 ? this.studentAllotments[idx].faculty_id : undefined;
    const prevFName = prevFid ? (this.users.find((u) => u.id === prevFid)?.name || prevFid) : 'Unallotted';
    const nextFName = this.users.find((u) => u.id === facultyId)?.name || facultyId;
    const nowIso = new Date().toISOString();
    if (idx >= 0) {
      this.studentAllotments[idx].faculty_id = facultyId;
      this.studentAllotments[idx].assigned_at = nowIso;
    } else {
      this.studentAllotments.push({
        id: `sa-${Date.now()}-${Math.random().toString(36).slice(-4)}`,
        batch_name: batchName,
        student_id: studentId,
        faculty_id: facultyId,
        rotation_cycle: 0,
        assigned_at: nowIso,
      });
    }
    this.facultyAllotmentHistory.unshift({
      id: `fah-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      event_type: 'STUDENT_ALLOTMENT',
      batch_name: batchName,
      student_id: studentId,
      student_name: st?.user_name || studentId,
      from_faculty_id: prevFid,
      from_faculty_name: prevFName,
      to_faculty_id: facultyId,
      to_faculty_name: nextFName,
      details: `Allotted #${studentId} (${st?.user_name || studentId}) in "${batchName}" (${prevFName} -> ${nextFName})`,
      performed_by: adminName,
      performed_at: nowIso,
      performed_at_ist: formatISTDateTime(nowIso),
    });
    this.saveBatchAllotments();
    this.saveStudentAllotments();
    this.saveFacultyAllotmentHistory();
    this.notifyListeners();
  }

  public async assignStudentsToFacultyAsync(
    batchName: string,
    studentIds: string[],
    facultyId: string,
    adminName: string = 'Admin'
  ): Promise<{ allottedCount: number; skippedDeactive: number }> {
    const serverRes = await this.pushActionToServer('STUDENT_FACULTY_ALLOTMENT_SET', {
      batchName,
      studentIds,
      facultyId,
    });
    if (!serverRes.ok) throw new Error(serverRes.error || 'Failed to allot selected students.');
    if (this.authToken) {
      await this.syncFromServer(true);
      return {
        allottedCount: serverRes.data?.allottedCount ?? studentIds.length,
        skippedDeactive: serverRes.data?.skippedDeactive ?? 0,
      };
    }
    let allottedCount = 0;
    studentIds.forEach((sid) => {
      this.assignStudentToFaculty(batchName, sid, facultyId, adminName);
      allottedCount += 1;
    });
    return { allottedCount, skippedDeactive: 0 };
  }

  public getAutoRotationConfig(): AutoRotationConfig {
    return this.autoRotationConfig;
  }

  public setAutoRotationConfig(config: AutoRotationConfig): void {
    this.autoRotationConfig = config;
    this.saveRotationConfig();
    void this.pushActionToServer('FACULTY_ROTATION_CONFIG_UPDATE', config);
    this.notifyListeners();
  }

  public async setAutoRotationConfigAsync(config: AutoRotationConfig): Promise<AutoRotationConfig> {
    const serverRes = await this.pushActionToServer('FACULTY_ROTATION_CONFIG_UPDATE', config);
    if (!serverRes.ok) throw new Error(serverRes.error || 'Failed to update auto-rotation settings.');
    this.autoRotationConfig = serverRes.data?.config || config;
    this.saveRotationConfig();
    this.notifyListeners();
    return this.autoRotationConfig;
  }

  public triggerAutoRotation(adminName: string = 'Admin'): { rotatedCount: number; cycle: number } {
    let rotatedCount = 0;
    const batches = this.getDistinctBatches();
    batches.forEach((batchName) => {
      const ba = this.batchAllotments.find((b) => b.batch_name === batchName);
      if (!ba || ba.faculty_ids.length < 2) return;
      const existingBatchAllotments = this.studentAllotments.filter(
        (sa) => sa.batch_name === batchName &&
          this.students.some((s) => !s.deleted_at && s.status !== 'DEACTIVE' && s.admission_no === sa.student_id)
      );
      if (existingBatchAllotments.length > 0) {
        existingBatchAllotments.forEach((sa, idx) => {
          const facultyList = ba.faculty_ids;
          const currentFacultyIdx = facultyList.indexOf(sa.faculty_id);
          const nextFacultyIdx = currentFacultyIdx >= 0 ? (currentFacultyIdx + 1) % facultyList.length : idx % facultyList.length;
          const nextFacultyId = facultyList[nextFacultyIdx];
          if (nextFacultyId && nextFacultyId !== sa.faculty_id) {
            this.assignStudentToFaculty(batchName, sa.student_id, nextFacultyId, adminName);
            rotatedCount++;
          }
        });
      } else {
        const batchStudents = this.students.filter((s) => !s.deleted_at && s.status !== 'DEACTIVE' && s.batch_name === batchName);
        batchStudents.forEach((st, idx) => {
          const nextFacultyId = ba.faculty_ids[idx % ba.faculty_ids.length];
          this.assignStudentToFaculty(batchName, st.admission_no, nextFacultyId, adminName);
          rotatedCount++;
        });
      }
    });

    this.autoRotationConfig.last_rotated_date = getTodayCalendarDate();
    this.saveRotationConfig();
    this.notifyListeners();
    return { rotatedCount, cycle: 1 };
  }

  public async triggerAutoRotationAsync(adminName: string = 'Admin'): Promise<{ rotatedCount: number }> {
    const serverRes = await this.pushActionToServer('FACULTY_ROTATION_TRIGGER', {});
    if (!serverRes.ok) throw new Error(serverRes.error || 'Failed to rotate faculty allotments.');
    if (this.authToken) {
      await this.syncFromServer(true);
      return { rotatedCount: serverRes.data?.rotatedCount ?? 0 };
    }
    const localRes = this.triggerAutoRotation(adminName);
    return { rotatedCount: localRes.rotatedCount };
  }

  private saveFacultyNotes() {
    try { localStorage.setItem('narayana_crm_faculty_notes_v1', JSON.stringify(this.facultyNotes)); } catch {}
  }
  private saveBatchAllotments() {
    try { localStorage.setItem('narayana_crm_batch_allotments_v1', JSON.stringify(this.batchAllotments)); } catch {}
  }
  private saveStudentAllotments() {
    try { localStorage.setItem('narayana_crm_student_allotments_v1', JSON.stringify(this.studentAllotments)); } catch {}
  }
  private saveFacultyAllotmentHistory() {
    try { localStorage.setItem('narayana_crm_faculty_allotment_history_v1', JSON.stringify(this.facultyAllotmentHistory)); } catch {}
  }
  private saveRotationConfig() {
    try { localStorage.setItem('narayana_crm_rotation_config_v1', JSON.stringify(this.autoRotationConfig)); } catch {}
  }
}

export const crmDb = new CRMDatabase();
export const crmDB = crmDb;
export const SYSTEM_USERS = DEFAULT_CRM_USERS;
