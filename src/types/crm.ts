/**
 * Narayana Prodigy Student Relation Call Management CRM
 * Type Definitions & Schema Contracts (Section 3 Compliant)
 */

export type Role = 'SUPER_ADMIN' | 'MENTOR' | 'FACULTY';

export interface FacultyNote {
  id: string;
  student_id: string; // admission number
  faculty_id: string;
  faculty_name: string;
  note_text: string;
  created_at: string;
  updated_at: string;
}

export interface BatchFacultyAllotment {
  id: string;
  batch_name: string;
  faculty_ids: string[];
  created_at: string;
}

export interface StudentFacultyAllotment {
  id: string;
  batch_name: string;
  student_id: string; // admission number
  faculty_id: string;
  rotation_cycle?: number;
  assigned_at: string;
}

export interface AutoRotationConfig {
  enabled: boolean;
  frequency_months: number; // 1 or 2
  last_rotated_date?: string;
  next_rotation_date?: string;
}

export interface FacultyAllotmentHistoryEntry {
  id: string;
  event_type: 'BATCH_ALLOTMENT' | 'STUDENT_ALLOTMENT' | 'AUTO_ROTATION' | 'MANUAL_ROTATION';
  batch_name: string;
  student_id?: string;
  student_name?: string;
  from_faculty_id?: string;
  from_faculty_name?: string;
  to_faculty_id?: string;
  to_faculty_name?: string;
  details: string;
  performed_by: string;
  performed_at: string;
  performed_at_ist: string;
}

export type CallDisposition =
  | 'CONNECTED'
  | 'BUSY'
  | 'SWITCHED_OFF'
  | 'NOT_REACHABLE'
  | 'RINGING_NO_RESPONSE'
  | 'CALLBACK_REQUESTED'
  | 'INVALID_NUMBER'
  | 'WRONG_NUMBER'
  | 'PARENT_BUSY';

export type TaskStatus = 'ASSIGNED' | 'ATTEMPTED' | 'COMPLETED' | 'CANCELLED';

export type AttendanceStatus = 'P' | 'A' | 'L'; // Present, Absent, Leave

export interface AcademicSession {
  id: string;
  name: string; // "2025-26", "2026-27", "2027-28"
  start_month: number; // default 4 (April)
  is_active: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  username?: string;
  password?: string;
  password_hash?: string;
  role: Role;
  department: string; // e.g. "Senior Academic Mentor", "Student Relation Officer"
  designation?: string;
  mobile_number?: string;
  mobile?: string;
  daily_call_goal: number;
  status?: 'ACTIVE' | 'INACTIVE';
  must_change_password?: boolean;
  failed_logins?: number;
  locked_until?: string | null;
  created_at?: string;
}

export interface StudentProfile {
  id: string;
  student_name: string;
  father_name: string;
  mother_name?: string;
  primary_mobile: string;
  alternate_mobile?: string;
  email?: string;
  gender?: string;
  dob?: string;
  govt_id_encrypted?: string; // admin sees last 4 only, never in mentor APIs
  govt_id_last4?: string;
  address?: string;
  city?: string;
  state?: string;
  district?: string;
  pin?: string;
  person_key: string; // lower/trim name | lower/trim father | last-10-digits mobile
  created_at: string;
}

export type StudentStatus = 'ACTIVE' | 'DEACTIVE';

export type StudentChangeType = 'BATCH_CHANGE' | 'ACTIVE' | 'DEACTIVE';

export interface StudentChangeHistoryEntry {
  id: string;
  student_id: string;
  admission_no?: string;
  profile_key?: string;
  student_name: string;
  change_type: StudentChangeType;
  old_value: string;
  new_value: string;
  changed_by: string;
  changed_by_id?: string;
  changed_at: string;
  changed_at_ist: string;
  reason?: string;
}

export interface StudentBatchChangeEntry {
  fromBatch: string;
  toBatch: string;
  fromCourse?: string;
  toCourse?: string;
  changedBy: string;
  changedAt: string;
  reason?: string;
}

// Master Enrollment Schema (maps to Student in previous code)
export interface Student {
  id?: string;
  student_id?: string;       // Explicit unique Student ID (optional)
  admission_no: string;      // Unique Primary Key
  academic_year?: string;    // e.g., "2026-2027"
  academic_session_id?: string;
  profile_id?: string;
  user_name: string;         // Student Full Name
  student_name?: string;     // Alias for user_name
  father_name: string;       // Father's Name
  mother_name?: string;      // Mother's Name
  student_mobile: string;    // Primary Mobile (normalized 10 digits)
  whatsapp_number?: string;  // WhatsApp / Alternate
  email?: string;            // Email
  gender?: string;           // Gender
  dob?: string;              // Date of Birth (YYYY-MM-DD)
  category?: string;         // Category
  address?: string;          // Address
  city?: string;             // City
  state_name?: string;       // State
  district_name?: string;    // District
  pin_code?: string;         // PIN
  course_name: string;       // Course Name
  course_type?: string;      // Course Type
  course_group?: string;     // Course Group
  course_class?: string;     // Class
  mentor_name?: string;      // Assigned Caller Name
  raw_mentor_name?: string;  // Unmapped mentor string from upload
  mentor_id?: string;        // Mentor User ID
  course_category?: string;  // Course Category
  batch_name: string;        // Derived from Course Name or mapped Batch column
  admission_date?: string;
  aadhaar_number?: string;
  payment_date?: string;
  last_connected_at?: string;
  last_call_at?: string;
  upload_batch_id?: string;
  deleted_at?: string | null;

  // Cross-Batch & Tracking Fields
  is_cross_batch_enrolled?: boolean;
  is_potential_duplicate?: boolean;
  duplicate_reason?: string;
  duplicate_resolution?: string;
  matched_admission_no?: string;
  cross_batch_group_key?: string;
  enrolled_batches_summary?: string;
  enrollment_status?: string;
  status?: StudentStatus;
  batch_history?: StudentBatchChangeEntry[];
  created_at?: string;
  updated_at?: string;

  // Aggregates & Indicators
  attendance_percentage?: number;
  total_calls_count?: number;
  last_call_date?: string;
  last_call_disposition?: CallDisposition;
  call_status_today?: 'NEVER_CALLED' | 'CALLED_TODAY' | 'CALLED_YESTERDAY' | 'DUE_FOLLOWUP';
  active_reminder_date?: string;
  latest_result_summary?: {
    exam_name: string;
    total: number;
    max: number;
    percentage: number;
    rank?: number;
  };
  attendance_summary?: {
    percentage: number;
    present: number;
    absent: number;
    leave: number;
    total: number;
  };
}

export interface Campaign {
  id: string;
  title: string;
  purpose: 'PTM' | 'Marks' | 'IOQM' | 'Admission Follow-up' | 'Fee' | 'Routine' | 'Other' | string;
  session_id: string;
  assignment_date: string; // YYYY-MM-DD
  start_date?: string;
  due_date?: string;
  outcome_options: string[]; // e.g. ["Will Attend", "Will Not Attend", "Maybe"]
  target_mentor_ids: string[];
  status: 'ACTIVE' | 'ARCHIVED' | 'DELETED';
  created_at: string;
  total_assigned?: number;
  completed_calls?: number;
}

export type CallQualityFlag =
  | 'OUTCOME_MISMATCH'
  | 'POSSIBLE_CONVERSATION'
  | 'SAVED_TOO_FAST';

export type CallConnectedStatus = 'YES' | 'NO';

export type SpokeWithTarget = 'Student' | 'Father' | 'Mother';

export const NOT_CONNECTED_REASONS = [
  'Busy',
  'Switch Off',
  'Out of Network Area',
  'Call Not Reachable',
  'Incoming Call Not Available',
  'Call Not Answer',
  'Wrong Number',
  'Number Does Not Exist',
  'Call Rejected',
  'Call Disconnected by Student',
  'Call Forwarded/Diverted',
  'Ringing Not Picked',
  'Network Issue',
  'Voicemail',
] as const;

export type NotConnectedReason =
  | (typeof NOT_CONNECTED_REASONS)[number]
  | 'Switched Off'
  | 'Not Reachable';

export type CallQualityReviewStatus = 'UNREVIEWED' | 'VALID' | 'INVALID';

export type CancelledCallStatus = 'CANCELLED' | 'UNFINISHED';

export type AdmissionPossibilityLevel = 'High' | 'Medium' | 'Low' | 'Not Enough Data';

export interface CallQualityRulesConfig {
  minSeconds: number;
  notReachedPhrases: string[];
  conversationPhrases: string[];
}

export interface CancelledCallRecord {
  id: string;
  mentor_id: string;
  mentor_name: string;
  student_id: string;
  lead_id?: string;
  student_name: string;
  batch_or_source?: string;
  task_id?: string;
  status: CancelledCallStatus;
  opened_at: string;
  ended_at: string;
  open_duration_sec: number;
  contact_used?: 'PRIMARY' | 'ALTERNATE';
}

export interface StudentAdmissionOverride {
  profileKey: string;
  studentName?: string;
  possibility: AdmissionPossibilityLevel;
  reason: string;
  updatedBy: string;
  updatedAt: string;
}

export interface MentorStudentCoverageSummary {
  profileKey: string;
  admissionNumbers: string[];
  thisMonthStatus: 'connected' | 'attempted' | 'pending';
  thisMonthConnectedAt?: string;
  yearlyConnectedMonths: number;
  yearlyConnectedMonthKeys: string[];
}

export interface MentorDueFollowupItem {
  id: string;
  callLogId: string;
  studentId: string;
  leadId?: string;
  targetName: string;
  batchOrSource: string;
  followUpDate: string;
  followUpTime: string;
  isOverdue: boolean;
}

export interface CampaignAssignment {
  id: string;
  campaign_id: string;
  campaign_title?: string;
  campaign_purpose?: string;
  call_source?: 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead';
  source_record_name?: string;
  priority?: 'Normal' | 'High' | 'Urgent';
  student_id: string;
  lead_id?: string;
  mentor_id: string;
  assigned_date: string;
  due_date?: string;
  completion_status: TaskStatus;
  completed_at?: string;
  assigned_by?: string;
  student?: Student;
  lead?: ExternalLead;
}

export interface CallAttempt {
  id: string;
  call_log_id: string;
  contact_used: 'PRIMARY' | 'ALTERNATE';
  started_at: string; // server timestamp ISO
  duration_seconds: number;
  call_connected?: CallConnectedStatus;
  spoke_with?: SpokeWithTarget;
  not_connected_reason?: NotConnectedReason;
  disposition?: CallDisposition;
  remark_text?: string;
  follow_up_date?: string;
  follow_up_time?: string;
  quality_flags?: CallQualityFlag[];
  quality_flag_reasons?: string[];
  is_high_priority?: boolean;
}

export interface CallActivity {
  id: string;
  call_log_id: string;
  type: 'INITIAL_SUBMIT' | 'INBOUND_UPDATE' | 'ATTEMPT_ADDED' | 'REMINDER_CHANGED';
  disposition_after: CallDisposition;
  remark_text: string;
  reminder_after?: string;
  by_user: string;
  created_at: string; // ISO
}

export type CallSourceType = 'BATCH' | 'CAMPAIGN' | 'INTERNAL_DATA' | 'EXTERNAL_LEAD' | 'VOLUNTARY';

export type CallSourceFilter = 'ALL' | 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead';

export interface CallLog {
  id: string;
  task_id?: string;
  student_id: string;
  lead_id?: string;
  call_source?: CallSourceType;
  mentor_id: string;
  mentor_name: string;
  campaign_id?: string;
  campaign_outcome?: string;
  academic_session_id?: string;
  call_date: string; // IST calendar date "YYYY-MM-DD"
  calendar_date: string; // "YYYY-MM-DD"
  
  // Anti-Cheat & Timing
  call_initiated_at: string; // ISO
  first_initiated_at?: string;
  last_submitted_at?: string;
  latency_seconds: number;
  is_suspicious: boolean; // Flagged in admin only
  suspicious_reason?: string;
  idempotency_key?: string;
  
  // Dispositions & Status
  disposition: CallDisposition;
  call_connected?: CallConnectedStatus;
  spoke_with?: SpokeWithTarget;
  not_connected_reason?: NotConnectedReason;
  call_duration_sec: number;
  remark: string; // Latest active remark
  call_type: 'OUTBOUND' | 'INBOUND_CALLBACK';
  status?: 'OPEN' | 'SUBMITTED' | 'ABANDONED';
  is_high_priority?: boolean;

  // Admin Call Quality Review
  quality_flags?: CallQualityFlag[];
  quality_flag_reasons?: string[];
  quality_review_status?: CallQualityReviewStatus;
  quality_review_note?: string;
  quality_reviewed_by?: string;
  quality_reviewed_at?: string;
  
  // Inbound Callback Override
  is_inbound_override: boolean;
  original_remark?: string;
  original_disposition?: CallDisposition;
  override_timestamp?: string;
  is_locked: boolean;
  
  // Follow-up
  follow_up_date?: string;
  follow_up_time?: string;
  follow_up_status?: 'PENDING' | 'COMPLETED' | 'EXPIRED' | 'CLEARED';

  // Attempts and timeline activities
  attempts?: CallAttempt[];
  activities?: CallActivity[];
}

export interface ExternalLead {
  id: string;
  name: string;
  mobile: string;
  alternate_mobile?: string;
  city?: string;
  school?: string;
  source?: string;
  source_list?: string;
  source_remarks?: string;
  data_category?: 'EXTERNAL_LEAD' | 'INTERNAL_DATA';
  assigned_to?: string;
  assigned_date?: string;
  last_call_date?: string;
  last_remark?: string;
  completed_at?: string;
  status?: 'NEW' | 'CONTACTED' | 'CONVERTED' | 'DROPPED';
  notes?: string;
  possible_duplicate?: boolean;
  extra_json?: Record<string, any>;
  extra_fields?: Record<string, any>;
  upload_batch_id?: string;
  created_at: string;
}

export interface ExamResult {
  id: string;
  student_id: string;
  exam_name: string;
  exam_date: string;
  subject_marks?: Record<string, number>;
  physics_marks?: number;
  chemistry_marks?: number;
  math_marks?: number;
  biology_marks?: number;
  total_marks: number;
  max_marks: number;
  percentage: number;
  rank?: number;
  upload_batch_id?: string;
}

export interface AttendanceRecord {
  id: string;
  student_id: string;
  admission_number?: string;
  grade_name?: string;
  meeting_title?: string;
  joined_at?: string;
  left_at?: string;
  time_spent_in_seconds?: number;
  time_spent_hms?: string;
  subject_name?: string;
  date: string; // "YYYY-MM-DD"
  time_slot: string; // "09:00-10:30" or ""
  subject: string;
  status: AttendanceStatus;
  faculty?: string;
  upload_batch_id?: string;
}

export interface AttendanceAggregation {
  totalClasses: number;
  presentClasses: number;
  absentClasses?: number;
  leaveClasses?: number;
  overallPercentage: number;
  subjectCounts: Record<string, { present: number; total: number; percentage: number }>;
  absenteeDetails: {
    date: string;
    time_slot: string;
    subject: string;
    faculty?: string;
  }[];
}

export interface UploadBatch {
  id: string;
  type: 'ADMISSION' | 'EXAM' | 'ATTENDANCE' | 'LEADS' | 'INTERNAL_DATA';
  session_id: string;
  template_id?: string;
  file_name: string;
  uploaded_by: string;
  uploaded_at: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'ROLLED_BACK';
  total_rows: number;
  inserted_count: number;
  updated_count: number;
  unmatched_count: number;
  error_count: number;
}

export interface UploadChange {
  id: string;
  batch_id: string;
  entity_type: 'STUDENT' | 'EXAM' | 'ATTENDANCE' | 'LEAD';
  entity_id: string;
  action: 'INSERT' | 'UPDATE';
  previous_data_json?: string;
}

export interface PossibleMatch {
  id: string;
  enrollment_id: string;
  candidate_profile_id: string;
  student_name: string;
  father_name: string;
  mobile: string;
  reason: string;
  status: 'PENDING' | 'MERGED' | 'DISMISSED';
  created_at: string;
}

export interface AuditLog {
  id: string;
  user_name: string;
  user_role: string;
  action: 'LOGIN' | 'UNMASK_PHONE' | 'CALL_SUBMIT' | 'INBOUND_UPDATE' | 'ASSIGNMENT' | 'EXPORT_EXCEL' | 'UPLOAD' | 'ROLLBACK' | 'SETTINGS_CHANGE' | 'SECURITY_ALERT' | 'NOTIFICATION_SENT' | 'QUALITY_REVIEW' | 'CALL_CANCELLED' | 'CALL_UNFINISHED';
  entity: string;
  entity_id: string;
  meta?: any;
  created_at: string;
}

export interface NotificationRulesConfig {
  auto_pending_enabled: boolean;
  pending_after_hours: number;
  auto_callback_due_soon_enabled: boolean;
  callback_due_soon_minutes: number;
  auto_callback_overdue_enabled: boolean;
  repeat_suppression_hours: number;
}

export interface Settings {
  pending_after_days: number; // default 2
  suspicious_seconds: number; // default 30
  attendance_leave_rule: 'EXCLUDE' | 'COUNT_AS_ABSENT' | 'COUNT_AS_PRESENT';
  dial_prefix: string; // default '+91'
  monthly_call_days: number; // default 30
  notification_rules?: NotificationRulesConfig;
  attendance_rules?: AttendanceRulesConfig;
  exam_rules?: ExamRulesConfig;
  call_quality_rules?: CallQualityRulesConfig;
  batch_statuses?: Record<string, 'ACTIVE' | 'INACTIVE'>;
}

export interface CallAnalytics {
  totalStudents: number;
  uniqueIndividualsCount: number;
  crossBatchCount: number;
  singleCourseCount: number;
  callsLoggedToday: number;
  suspiciousCallsCount: number;
  inboundCallbacksCount: number;
  dueFollowupsCount: number;
  activeMentorsCount: number;
  dispositionBreakdown: Record<CallDisposition, number>;
  mentorPerformance: {
    mentorId: string;
    mentorName: string;
    designation: string;
    totalAssigned: number;
    newCalls: number;
    completedCalls: number;
    pendingOverdue: number;
    remindersDue: number;
    monthlyOverdue: number;
    completionRate: number;
  }[];
  campaignReports: {
    campaignId: string;
    title: string;
    purpose: string;
    assignedCount: number;
    completedCount: number;
    connectedCount: number;
    dispositionCounts: Record<string, number>;
  }[];
}

export interface CallHistoryEventRow {
  id: string;
  call_log_id: string;
  date_ist: string;
  timestamp_iso: string;
  student_id: string;
  lead_id?: string;
  entity_name: string;
  father_name?: string;
  batch_name: string;
  mobile: string;
  mentor_id: string;
  mentor_name: string;
  campaign_id?: string;
  campaign_title?: string;
  call_source: CallSourceType;
  disposition: CallDisposition;
  outcome_label: string;
  remark_text: string;
  remark_normalized: string;
  duration_seconds: number;
  latency_seconds: number;
  is_suspicious: boolean;
  follow_up_date?: string;
  attempt_number: number;
}

export interface RemarkGroupSummary {
  normalizedKey: string;
  displayRemark: string;
  count: number;
  percentage: number;
  latestDateIST: string;
  mentorsCount: number;
}

export interface DashboardDailyCallingReport {
  fromDate: string;
  toDate: string;
  callsAssignedCount: number;
  callsCompletedCount: number;
  callsPendingCount: number;
  totalCallAttempts: number;
  uniqueContactedCount: number;
  dueFollowUpsCount: number;
  activeCallingStaffCount: number;
  hasExternalLeadAssignments: boolean;
  externalLeadStats: {
    totalAssigned: number;
    completed: number;
    pending: number;
    contacted: number;
    connectedCount: number;
    remarkGroups: RemarkGroupSummary[];
    byMentor: {
      mentorId: string;
      mentorName: string;
      assigned: number;
      contacted: number;
      completed: number;
      pending: number;
      attempts: number;
    }[];
  };
  hasBatchCallAssignments: boolean;
  batchCallingStats: {
    batchName: string;
    totalStudentsInBatch: number;
    callsAssigned: number;
    assignedMentors: string;
    completed: number;
    pending: number;
    attempts: number;
  }[];
  batchMentorCallingStats: {
    batchName: string;
    mentorId: string;
    mentorName: string;
    assigned: number;
    completed: number;
    pending: number;
    attempts: number;
  }[];
  activePendingBatchStats: {
    batchName: string;
    totalStudentsInBatch: number;
    callsAssigned: number;
    completed: number;
    pending: number;
    attempts: number;
  }[];
  activePendingBatchMentorStats: {
    batchName: string;
    mentorId: string;
    mentorName: string;
    assigned: number;
    completed: number;
    pending: number;
    attempts: number;
  }[];
  carryForwardPending: {
    totalPriorPending: number;
    fromPrevDayPending: number;
    resolvedInRangeCount: number;
    byMentor: {
      mentorId: string;
      mentorName: string;
      carriedPending: number;
      resolvedCount: number;
      stillPending: number;
    }[];
    items: {
      id: string;
      entityType: 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD';
      targetId: string;
      targetName: string;
      batchOrSource: string;
      assignedDate: string;
      mentorId: string;
      mentorName: string;
      campaignTitle?: string;
    }[];
  };
  dailyMentorCallingCount: {
    mentorId: string;
    mentorName: string;
    designation: string;
    dailyGoal: number;
    batchCalls: number;
    campaignCalls: number;
    externalLeadCalls: number;
    voluntaryCalls: number;
    uniqueContacted: number;
    totalAttempts: number;
    completedTasks: number;
    pendingTasks: number;
    lastCallTimeIST: string;
    completionRate: number;
  }[];
}

export interface MentorAdmissionReport {
  mentorId: string;
  mentorLabel: string;
  batch: string;
  fromDate?: string;
  toDate?: string;
  status?: string;
  searchQuery?: string;
  totalAdmissions: number;
  uniqueStudents: number;
  crossBatchCount: number;
  mappedCount: number;
  unmappedCount: number;
  mentorBreakdown: {
    mentorId: string;
    mentorName: string;
    totalAdmissions: number;
    uniqueStudents: number;
    batchesCount: number;
  }[];
  unmappedSummary?: {
    mentorId: 'UNMAPPED';
    mentorName: 'Unmapped';
    totalAdmissions: number;
    uniqueStudents: number;
    batchesCount: number;
  };
  unmappedStudents?: Student[];
  batchBreakdown: { batchName: string; count: number }[];
  batchDetails?: {
    batchName: string;
    count: number;
    uniqueStudents: number;
    mentorsCount: number;
  }[];
  availableBatches: string[];
  allSessionBatches?: string[];
  allSessionStudents?: Student[];
  students: Student[];
}

export interface UnifiedCallingReport {
  fromDate?: string;
  toDate?: string;
  assignmentDate?: string;
  callStatus?: 'ALL' | 'COMPLETED' | 'PENDING';
  searchQuery?: string;
  mentorId: string;
  batch: string;
  remarkQuery: string;
  totalAssigned: number;
  completed: number;
  pending: number;
  totalAttempts: number;
  uniqueStudentsContacted: number;
  suspiciousCount: number;
  followUpRequiredCount?: number;
  overdueFollowUpCount?: number;
  availableBatches?: string[];
  remarkGroups: RemarkGroupSummary[];
  mentorWiseCounts: {
    mentorId: string;
    mentorName: string;
    assigned: number;
    completed: number;
    pending: number;
    uniqueContacted: number;
    attempts: number;
  }[];
  dateWiseCounts: { date: string; uniqueStudents: number; attempts: number; completed: number }[];
  batchWiseCounts: { batchName: string; assigned: number; completed: number; pending: number; attempts: number }[];
  events: CallHistoryEventRow[];
}

export interface Student360Summary {
  id: string;
  isLead: boolean;
  studentName: string;
  fatherName: string;
  mobile: string;
  admissionDate: string;
  primaryBatch: string;
  mappedMentor: string;
  isUnmappedMentor: boolean;
  previousMentor: string;
  assignmentDate: string;
  totalAdmissions: number;
  isCrossBatch: boolean;
  allEnrolledBatches: string[];
  totalCallsAssigned: number;
  completedCalls: number;
  pendingCalls: number;
  totalAttempts: number;
  lastCallingDate: string;
  lastCallingRemark: string;
  nextFollowUpDate: string;
  timeline: {
    date: string;
    text: string;
    kind: 'ADMISSION' | 'CALL';
  }[];
}

export interface CourseWiseAnalysisRow {
  courseName: string;
  uniqueStudents: number;
  totalAdmissions: number;
}

export interface ConsolidatedStudentProfile {
  profileKey: string;
  studentId: string;
  studentName: string;
  fatherName: string;
  motherName?: string;
  mobile: string;
  whatsapp?: string;
  email?: string;
  city?: string;
  stateName?: string;
  courseClass?: string;
  academicYear?: string;
  records: Student[];
  admissionNumbers: string[];
  batches: string[];
  distinctBatchCount: number;
  totalAdmissions: number;
  courses: string[];
  mentors: string[];
  hasAssignedMentor: boolean;
  isMultiBatch: boolean;
  lastConnectedAt: string | null;
  callsCount: number;
  connectedCallsCount: number;
  status?: StudentStatus;
}

export interface StudentDirectoryResult {
  profiles: ConsolidatedStudentProfile[];
  allFilteredProfilesCount: number;
  summary: {
    totalStudents: number;
    totalAdmissions: number;
    mentorAssigned: number;
    unmapped: number;
    multiBatch: number;
    exactlyTwoBatches: number;
    threeOrMoreBatches: number;
    connected: number;
    neverConnected: number;
  };
  courseWiseAnalysis: CourseWiseAnalysisRow[];
  availableBatches: string[];
  availableMentors: { id: string; name: string }[];
}

export interface BatchStatusInfo {
  batchName: string;
  status: 'ACTIVE' | 'INACTIVE';
  totalAdmissions: number;
  uniqueStudents: number;
}

export interface CrossBatchAnalyticsResult {
  totalUniqueStudents: number;
  totalAdmissions: number;
  exactlyTwoBatchesCount: number;
  threeOrMoreBatchesCount: number;
  twoBatchProfiles: ConsolidatedStudentProfile[];
  threePlusProfiles: ConsolidatedStudentProfile[];
  allMultiBatchProfiles: ConsolidatedStudentProfile[];
  courseWiseAnalysis: CourseWiseAnalysisRow[];
}

export interface StudentParentReportData {
  profileKey: string;
  studentName: string;
  fatherName: string;
  mobile: string;
  studentType: 'Single-Batch' | 'Multi-Batch';
  admissionNumbers: string[];
  batches: string[];
  courses: string[];
  assignedMentors: string[];
  academicSession: string;
  admissions: {
    admissionNo: string;
    batchName: string;
    courseName: string;
    mentorName: string;
    admissionDate: string;
    academicSession: string;
    status: string;
  }[];
  attendance: {
    hasData: boolean;
    overallPercentage: number | null;
    totalClasses: number;
    presentClasses: number;
    absentClasses: number;
    leaveClasses: number;
    batchWise: {
      batchName: string;
      admissionNumbers: string[];
      totalClasses: number;
      presentClasses: number;
      absentClasses: number;
      leaveClasses: number;
      percentage: number | null;
    }[];
    monthlySummary: {
      monthKey: string;
      monthLabel: string;
      totalClasses: number;
      presentClasses: number;
      absentClasses: number;
      leaveClasses: number;
      percentage: number;
    }[];
    subjectWise?: {
      subject: string;
      totalClasses: number;
      presentClasses: number;
      absentClasses: number;
      leaveClasses: number;
      percentage: number;
    }[];
    history: {
      date: string;
      batchName: string;
      admissionNo: string;
      subject: string;
      timeSlot: string;
      faculty: string;
      status: string;
    }[];
  };
  exams: {
    hasData: boolean;
    examsRecorded: number;
    averagePercentage: number | null;
    highestPercentage: number | null;
    bestRank: number | null;
    records: {
      examName: string;
      examDate: string;
      batchName: string;
      admissionNo: string;
      subjectMarks: { subject: string; score: number }[];
      obtainedMarks: number;
      totalMarks: number;
      percentage: number;
      rank?: number;
    }[];
  };
  otherAcademic: {
    motherName: string;
    email: string;
    city: string;
    stateName: string;
    courseClass: string;
    courseGroup: string;
    courseCategory: string;
    earliestAdmissionDate: string;
    enrollmentStatus: string;
  };
}

export interface CampaignAllocationReport {
  totalAssigned: number;
  totalCompleted: number;
  totalPending: number;
  totalAttempts: number;
  uniqueStudentsContacted: number;
  remarkGroups: RemarkGroupSummary[];
  mentorBreakdown: {
    mentorId: string;
    mentorName: string;
    assigned: number;
    completed: number;
    pending: number;
    attempts: number;
    uniqueStudents: number;
    lastCallDate: string;
  }[];
  records: {
    id: string;
    campaignId: string;
    campaignTitle: string;
    studentId: string;
    studentName: string;
    fatherName: string;
    batchName: string;
    mobile: string;
    mentorId: string;
    mentorName: string;
    assignedDate: string;
    completionStatus: TaskStatus;
    attemptsCount: number;
    latestRemark: string;
    latestCallDate: string;
  }[];
}

export type CrmNotificationType =
  | 'MANUAL_PENDING_REMINDER'
  | 'MANUAL_CALLBACK_REMINDER'
  | 'AUTO_PENDING_REMINDER'
  | 'AUTO_CALLBACK_DUE_SOON'
  | 'AUTO_CALLBACK_OVERDUE'
  | 'SYSTEM_ALERT';

export interface CrmNotification {
  id: string;
  type: CrmNotificationType;
  channel: 'CRM';
  mentor_id: string;
  mentor_name: string;
  title: string;
  message: string;
  entity_type: 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD' | 'CALLBACK' | 'STUDENT' | 'GENERAL';
  entity_id: string;
  student_id?: string;
  student_name?: string;
  batch_or_source?: string;
  due_at?: string;
  dedupe_key: string;
  is_auto: boolean;
  created_by: string;
  created_by_role: Role | 'SYSTEM';
  created_at: string;
  read_at?: string | null;
  status: 'UNREAD' | 'READ';
}

export interface CallingAnalyticsKpiDetailItem {
  id: string;
  category: 'ASSIGN' | 'COMPLETE' | 'PENDING' | 'CALLBACK';
  date: string;
  dueTime?: string;
  studentId: string;
  studentName: string;
  phone: string;
  mentorId: string;
  mentorName: string;
  source: string;
  sourceRecordName: string;
  statusLabel: string;
}

export interface CallingAnalyticsKpis {
  fromDate: string;
  toDate: string;
  callAssign: number;
  callComplete: number;
  callPending: number;
  callBack: number;
  deltas: {
    callAssignPct: number | null;
    callCompletePct: number | null;
    callPendingPct: number | null;
    callBackPct: number | null;
  };
  items: {
    assign: CallingAnalyticsKpiDetailItem[];
    complete: CallingAnalyticsKpiDetailItem[];
    pending: CallingAnalyticsKpiDetailItem[];
    callback: CallingAnalyticsKpiDetailItem[];
  };
}

export interface AssignCallStudentRow {
  assignmentDate: string;
  callSource: 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead';
  sourceRecordName: string;
  batchName: string;
  campaignName: string;
  internalDataName: string;
  externalLeadName: string;
  mentorId: string;
  mentorName: string;
  studentId: string;
  studentName: string;
  phone: string;
  callStatus: 'Done' | 'Pending';
  attempts: number;
  entityType: 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD';
  entityId: string;
}

export interface AssignCallMentorSummary {
  mentorId: string;
  mentorName: string;
  assigned: number;
  done: number;
  pending: number;
  completionRatio: number;
}

export interface AssignCallAnalyticsResult {
  fromDate: string;
  toDate: string;
  callSource: CallSourceFilter;
  sourceRecordName: string;
  mentorId: string;
  sourceRecordOptions: string[];
  mentorOptions: { id: string; name: string }[];
  mentorSummary: AssignCallMentorSummary[];
  studentDetails: AssignCallStudentRow[];
}

export interface BatchSummaryRow {
  batchName: string;
  studentsCount: number;
  assigned: number;
  done: number;
  pending: number;
  attempts: number;
}

export interface BatchMentorDetailRow {
  batchName: string;
  mentorId: string;
  mentorName: string;
  assigned: number;
  done: number;
  pending: number;
  attempts: number;
}

export interface BatchAssignmentHistoryRow {
  assignmentDate: string;
  batchName: string;
  mentorId: string;
  mentorName: string;
  assignedCount: number;
  doneCount: number;
  pendingCount: number;
  attemptsCount: number;
  totalStudentsInBatch: number;
  status: 'Done' | 'Pending' | 'Partial';
}

export interface BatchAssignedAnalyticsResult {
  batchSummary: BatchSummaryRow[];
  mentorsByBatch: Record<string, BatchMentorDetailRow[]>;
  allBatchMentors: BatchMentorDetailRow[];
  assignmentHistory: BatchAssignmentHistoryRow[];
  availableBatches: string[];
  availableMentors: { id: string; name: string }[];
}

export interface PendingCallStudentRow {
  assignmentDate: string;
  mentorId: string;
  mentorName: string;
  callSource: 'Batch' | 'Campaign' | 'Internal Data' | 'External Lead';
  sourceRecordName: string;
  batchName: string;
  studentId: string;
  studentName: string;
  phone: string;
  status: 'Pending';
  entityType: 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD';
  entityId: string;
}

export interface PendingCallTrendResult {
  fromDate: string;
  toDate: string;
  mentorId: string;
  mode: 'ALL' | 'SINGLE';
  series: {
    date: string;
    label: string;
    pendingCount: number;
  }[];
  summaryRows: {
    assignmentDate: string;
    mentorId: string;
    mentorName: string;
    source: string;
    sourceRecordName: string;
    pendingCalls: number;
  }[];
  studentRows: PendingCallStudentRow[];
}

export interface DailyCallStudentDetailRow {
  callDate: string;
  mentorId: string;
  mentorName: string;
  studentId: string;
  studentName: string;
  phone: string;
  batchOrCampaign: string;
  callMade: 'Yes' | 'No';
  attempts: number;
  durationSec: number;
}

export interface DailyCallActivityResult {
  fromDate: string;
  toDate: string;
  mentorId: string;
  mode: 'ALL' | 'SINGLE';
  series: {
    date: string;
    label: string;
    callsMade: number;
    uniqueContacted: number;
  }[];
  dailySummaryRows: {
    callDate: string;
    mentorId: string;
    mentorName: string;
    callsMade: number;
    uniqueContacted: number;
  }[];
  studentCallDetails: DailyCallStudentDetailRow[];
}

export interface CallbackScheduleRow {
  id: string;
  callLogId: string;
  callbackDate: string;
  callbackTime: string;
  callbackDateTime: string;
  studentId: string;
  studentName: string;
  phone: string;
  batchOrSource: string;
  mentorId: string;
  mentorName: string;
  remark: string;
  followUpStatus: 'PENDING' | 'COMPLETED' | 'EXPIRED' | 'CLEARED';
  isOverdue: boolean;
  isDueSoon: boolean;
  reminderStatus: string;
  lastRemindedAt?: string;
}

export interface MentorCallTrackingRow {
  id: string;
  callDate: string;
  callAssignedDate: string;
  studentId: string;
  studentName: string;
  phone: string;
  mentorId: string;
  mentorName: string;
  callMade: 'Yes' | 'No';
  batchName: string;
  callAssignment: 'Assigned' | 'Not Assigned';
  completeRemark: string;
  disposition?: CallDisposition;
  durationSec?: number;
}

export interface MentorCallTrackingResult {
  mentorSummary: {
    mentorId: string;
    mentorName: string;
    totalRecords: number;
    callYes: number;
    callNo: number;
    assignedCalls: number;
    unassignedCalls: number;
  }[];
  rows: MentorCallTrackingRow[];
}

export interface CompleteCallingReportPayload {
  assign: AssignCallAnalyticsResult;
  batch: BatchAssignedAnalyticsResult;
  pending: PendingCallTrendResult;
  daily: DailyCallActivityResult;
  tracking: MentorCallTrackingResult;
  generatedAtIST: string;
}

export type AdmissionTrendReportType = 'daily' | 'weekly' | 'monthly';
export type AdmissionTrendMode =
  | 'OVERALL_TREND'
  | 'MENTOR_WISE'
  | 'BATCH_WISE'
  | 'COMBINED_TREND';

export interface AdmissionTrendSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
}

export interface AdmissionTrendStudentRow {
  admissionDate: string;
  studentId: string;
  studentName: string;
  mentorId?: string;
  mentorName: string;
  batchName: string;
  courseName: string;
}

export interface AdmissionTrendResult {
  fromDate: string;
  toDate: string;
  batchFilter: string;
  mentorFilter: string;
  reportType: AdmissionTrendReportType;
  mode: AdmissionTrendMode;
  totalAdmissions: number;
  uniqueStudents: number;
  buckets: {
    key: string;
    label: string;
    shortLabel: string;
  }[];
  series: AdmissionTrendSeries[];
  chartRows: Record<string, string | number>[];
  matchedStudentsByCell: Record<string, AdmissionTrendStudentRow[]>;
  matchedStudents: AdmissionTrendStudentRow[];
  availableBatches: string[];
  availableMentors: string[];
}

export interface SmartAllocationHistoryRow {
  id: string;
  createdAt: string;
  callingDate: string;
  batchOrSource: string;
  purpose: string;
  mentorId: string;
  mentorName: string;
  quantity: number;
  recordIds: string[];
  assignedBy: string;
  status: string;
}

export type AttendanceAdvancedStatus = 'Present' | 'Late' | 'Partial' | 'Absent';

export type AttendanceAttendeeClassification =
  | 'STUDENT'
  | 'ADMIN_HOST'
  | 'NEEDS_VERIFICATION';

export type AttendanceMatchMethod =
  | 'ADMISSION_NO'
  | 'VERIFIED_EMAIL'
  | 'CRM_ADMIN_EMAIL'
  | 'NSP_NES_UNVERIFIED'
  | 'UNMATCHED'
  | 'ROSTER_ABSENT'
  | 'LEGACY_ATTENDANCE';

export interface AttendanceJoinInterval {
  joinTime: string; // "HH:MM" or "HH:MM:SS"
  exitTime: string; // "HH:MM" or "HH:MM:SS"
}

export interface AttendanceRulesConfig {
  presentThresholdPct: number; // default 90
  partialThresholdPct: number; // default 50
  absentThresholdPct: number;  // default 10
  lateGraceMinutes: number;    // default 5
}

export interface AttendanceClassSession {
  id: string;
  academicSessionId: string;
  course: string;
  batch: string;
  subject: string;
  className: string;
  classDate: string; // YYYY-MM-DD
  scheduledStart: string; // HH:MM (24h)
  scheduledEnd: string;   // HH:MM (24h)
  createdBy?: string;
  createdAt: string;
}

export interface AttendanceSessionLog {
  id: string;
  sessionId: string;
  rawName: string;
  rawEmail?: string;
  rawAdmissionNo?: string;
  joinIntervals: AttendanceJoinInterval[];
  classification: AttendanceAttendeeClassification;
  matchMethod: AttendanceMatchMethod;
  matchedStudentAdmissionNo?: string;
  matchedStudentName?: string;
  matchedEmail?: string;
  matchedBatch?: string;
  overrideStatus?: AttendanceAdvancedStatus;
  overrideReason?: string;
  overriddenBy?: string;
  overriddenAt?: string;
  createdAt: string;
}

export interface AttendanceOverrideAudit {
  id: string;
  logId: string;
  sessionId: string;
  studentId: string;
  studentName: string;
  batch: string;
  subject: string;
  className: string;
  classDate: string;
  originalStatus: AttendanceAdvancedStatus;
  correctedStatus: AttendanceAdvancedStatus;
  reason: string;
  overriddenBy: string;
  overriddenAt: string;
}

export interface EvaluatedAttendanceRecord {
  key: string; // unique deduplication key: sessionId::admissionNo or logId
  logId?: string;
  sessionId: string;
  academicSessionId: string;
  course: string;
  batch: string;
  subject: string;
  className: string;
  classDate: string;
  scheduledStart: string;
  scheduledEnd: string;
  scheduledWindow: string;
  scheduledMinutes: number;
  studentName: string;
  admissionNo: string;
  email: string;
  classification: AttendanceAttendeeClassification;
  matchMethod: AttendanceMatchMethod;
  rawIntervals: AttendanceJoinInterval[];
  mergedIntervals: [number, number][];
  mergedIntervalsText: string;
  attendedMinutes: number;
  attendedDurationLabel: string;
  attendancePercentage: number;
  lateMinutes: number;
  earlyLeavingMinutes: number;
  computedStatus: AttendanceAdvancedStatus;
  status: AttendanceAdvancedStatus;
  isOverridden: boolean;
  overrideReason?: string;
  overriddenBy?: string;
  overriddenAt?: string;
}

export interface AttendanceBatchSummary {
  batch: string;
  enrolledCount: number;
  classesHeld: number;
  studentClassSlots: number;
  presentEquivalent: number;
  absentEquivalent: number;
  attendancePercentage: number;
  subjects: {
    subject: string;
    classesHeld: number;
    attendancePercentage: number;
  }[];
}

export type AttendanceReportLevel =
  | 'All'
  | 'Batch-wise'
  | 'Subject-wise'
  | 'Class-wise'
  | 'Student-wise';

export type AttendanceReportPeriod = 'Weekly' | 'Monthly' | 'Yearly' | 'Custom';

export type ExamCategory = 'Topper' | 'Good' | 'Average' | 'At-Risk' | 'Absent';

export type ExamResultStatus = 'Pass' | 'Fail' | 'Absent';

export type ExamCallStatus = 'Pending' | 'Called' | 'Not Picked' | 'Callback' | 'Parent Spoke';

export interface ExamRulesConfig {
  topperMinPct: number;
  goodMinPct: number;
  averageMinPct: number;
  dropAlertPts: number;
  consecutiveDeclineCount: number;
}

export interface ExamDefinition {
  id: string;
  name: string;
  academicSessionId: string;
  date: string; // YYYY-MM-DD
  course: string;
  subjects: string[];
  maxMarks: number;
  passPct: number;
  isDemo?: boolean;
  createdBy?: string;
  createdAt: string;
}

export interface ExamScoreRecord {
  id: string;
  examId: string;
  studentId: string; // admission_no
  subject: string;
  maxMarks: number;
  obtainedMarks: number | null;
  status: 'Present' | 'Absent';
  uploadedAt?: string;
}

export interface ExamCallRecord {
  key: string; // `${examId}::${studentId}`
  examId: string;
  studentId: string;
  assignedMentorId: string;
  assignedMentorName: string;
  callStatus: ExamCallStatus;
  followUpDate?: string;
  notes?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ExamStudentGroup {
  key: string; // `${examId}::${studentId}`
  exam: ExamDefinition;
  student: Student;
  mentorId: string;
  mentorName: string;
  scores: ExamScoreRecord[];
  obtainedMarks: number;
  maxMarks: number;
  percentage: number | null;
  resultStatus: ExamResultStatus;
  category: ExamCategory;
  rank: number | null;
  appearedInExam: number;
  percentile: number | null;
  prevPercentage: number | null;
  prev2Percentage: number | null;
  prevExamName: string;
  deltaPts: number | null;
  consecutiveDeclines: boolean;
  isLatestForStudent: boolean;
  attendancePct: number | null;
  weakestSubject: { subject: string; obtained: number; maxMarks: number; pct: number } | null;
  reasons: string[];
  talkingPoints: string;
  sparkline: { examId: string; examName: string; percentage: number | null }[];
}

export interface ExamSubjectSummary {
  subject: string;
  appeared: number;
  absent: number;
  averagePct: number | null;
  highestPct: number | null;
  lowestPct: number | null;
  passPct: number;
  needsAttention: number;
}

export interface ExamBatchSummary {
  batchName: string;
  studentsCount: number;
  appearedCount: number;
  averagePct: number | null;
  passPct: number;
  topperName: string;
  topperPct: number | null;
  atRiskCount: number;
  absentCount: number;
}

export interface ExamMentorSummary {
  mentorId: string;
  mentorName: string;
  studentsCount: number;
  appearedCount: number;
  averagePct: number | null;
  belowThresholdCount: number;
  atRiskCount: number;
}

export type ActivityAuditType =
  | 'Login'
  | 'Logout'
  | 'Failed Login'
  | 'Password Change'
  | 'Permission Change'
  | 'Account Status'
  | 'Upload'
  | 'Import'
  | 'Download'
  | 'Share'
  | 'Replace'
  | 'Delete'
  | 'Report Generated'
  | 'Add'
  | 'Edit'
  | 'Restore'
  | 'Bulk Update'
  | 'Security Alert';

export interface ActivityAuditChangeDiff {
  fieldName: string;
  previousValue: string;
  newValue: string;
}

export interface ActivityAuditDownloadEntry {
  downloadedBy: string;
  downloadedByRole: string;
  downloadedAt: string;
}

export interface ActivityAuditEvent {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: Role | 'SYSTEM' | 'UNKNOWN';
  activityType: ActivityAuditType;
  module: string;
  description: string;
  status: 'Success' | 'Failed';
  errorMessage?: string;
  // File & Report Metadata
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  recipient?: string;
  recipientId?: string;
  reportName?: string;
  format?: 'PDF' | 'Excel' | 'CSV' | 'JSON';
  filtersUsed?: string;
  downloadHistory?: ActivityAuditDownloadEntry[];
  // Upload & Import Counts
  totalRecords?: number;
  successfulRecords?: number;
  failedRecords?: number;
  duplicateRecords?: number;
  // Data Change Before/After
  recordId?: string;
  fieldName?: string;
  previousValue?: string;
  newValue?: string;
  changes?: ActivityAuditChangeDiff[];
  // Security & Session Metadata
  ipAddress?: string;
  device?: string;
  browser?: string;
  sessionDuration?: string;
  sessionId?: string;
}

export interface AuditSharedFile {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  sourceModule: string;
  format: 'PDF' | 'Excel' | 'CSV' | 'JSON';
  sharedById: string;
  sharedByName: string;
  sharedByRole: string;
  recipientId: string;
  recipientName: string;
  note?: string;
  sharedAt: string;
  contentText?: string;
  downloadCount: number;
  lastDownloadedBy?: string;
  lastDownloadedAt?: string;
  deletedAt?: string;
}

export interface ImpersonationInfo {
  impersonatedByUserId: string;
  impersonatedByName: string;
}

export type BackupWeekday =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export type BackupVerificationStatus = 'VERIFIED' | 'EMPTY' | 'FAILED';

export interface BackupSlotSummary {
  id: string;
  weekday: BackupWeekday;
  slotType: 'ROLLING_DAY' | 'PRE_DELETE';
  backupDateIST: string;
  createdAtISO: string;
  createdAtIST: string;
  backupType: 'AUTO_DAILY' | 'MANUAL' | 'PRE_DELETE';
  triggeredBy: string;
  checksumSha256: string;
  sizeBytes: number;
  sizeLabel: string;
  status: BackupVerificationStatus;
  errorMessage?: string;
  retentionPolicy: string;
  counts: {
    users: number;
    students: number;
    callLogs: number;
    campaigns: number;
    campaignAssignments: number;
    externalLeads: number;
    exams: number;
    examDefinitions: number;
    examScores: number;
    attendance: number;
    attendanceSessions: number;
    attendanceLogs: number;
  };
}

export interface BackupsOverviewPayload {
  ok: boolean;
  todayIST: string;
  todayWeekday: BackupWeekday;
  lastDailyAutoBackupDateIST: string | null;
  activeRollingCount: number;
  totalRollingSlots: 7;
  autoScheduleNote: string;
  rollingSlots: BackupSlotSummary[];
  permanentPreDeleteBackups: BackupSlotSummary[];
  recentBackupLogs: {
    id: string;
    timestamp: string;
    action: string;
    weekday?: string;
    backupId?: string;
    status: 'Success' | 'Failed';
    message: string;
  }[];
}

export interface PreDeleteBackupResult {
  ok: boolean;
  backup: BackupSlotSummary;
}

export interface DeleteAllDataResult {
  ok: boolean;
  version: number;
  preDeleteBackupId: string;
  clearedCounts: {
    students: number;
    callLogs: number;
    campaigns: number;
    campaignAssignments: number;
    externalLeads: number;
    exams: number;
    examDefinitions: number;
    examScores: number;
    attendance: number;
    attendanceSessions: number;
    attendanceLogs: number;
    uploadBatches: number;
  };
  preservedSuperAdmins: number;
  preservedBackupsCount: number;
}

export interface UncertainRecoveryCandidate {
  submittedAdmissionNo: string;
  submittedStudentName: string;
  submittedMobile: string;
  matchedBackupId: string;
  matchedBackupLabel: string;
  matchedStudent: {
    admission_no: string;
    student_id?: string;
    student_name: string;
    father_name: string;
    student_mobile: string;
    batch_name: string;
  };
  matchReason: string;
  recoverableCounts: {
    callLogs: number;
    campaignAssignments: number;
    attendance: number;
    attendanceLogs: number;
    exams: number;
    examScores: number;
  };
}

export interface AutoRecoveryReport {
  autoRecoveredCount: number;
  restoredEntities: {
    callLogs: number;
    campaignAssignments: number;
    attendance: number;
    attendanceLogs: number;
    exams: number;
    examScores: number;
    examCallFollowups: number;
  };
  recoveredDetails: {
    admissionNo: string;
    studentName: string;
    sourceBackupId: string;
    sourceBackupLabel: string;
    restoredCounts: Record<string, number>;
  }[];
  uncertainMatches: UncertainRecoveryCandidate[];
}

