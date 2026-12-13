import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { Pool } from 'pg';
import {
  BackupManager,
  executeSafeDeleteAllOperationalData,
} from './serverBackupEngine';
import {
  DEFAULT_CALL_QUALITY_RULES,
  evaluateCallQualityFlags,
  getMergedQualityRules,
  mapStructuredToDisposition,
  consolidateMentorStudents,
  computeMentorDueFollowups,
  isValidConnectedCallForCoverage,
} from './src/services/callQualityEngine';
import { NOT_CONNECTED_REASONS } from './src/types/crm';

// Load local Neon / environment files without overriding platform-injected env vars (Render / Cloud Run)
dotenv.config({ path: path.join(process.cwd(), '.env.local') });
dotenv.config({ path: path.join(process.cwd(), '.env') });

const isDevLifecycle = process.env.npm_lifecycle_event === 'dev';
const PORT = process.env.RENDER && !isDevLifecycle ? Number(process.env.PORT || 3000) : 3000;
const DATA_DIR = path.join(process.cwd(), 'data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const STATE_FILE = path.join(DATA_DIR, 'crm-live-state.json');
const SECRET_FILE = path.join(DATA_DIR, '.session-secret');
const DEFAULT_USERS_FILE = path.join(process.cwd(), 'src', 'data', 'defaultUsers.json');
const REAL_ADMISSIONS_FILE = path.join(process.cwd(), 'src', 'data', 'realAdmissions.json');
const DATABASE_URL = process.env.DATABASE_URL?.trim() || '';
const APP_VERSION = '2.2.0';
const backupManager = new BackupManager(BACKUPS_DIR);

// ---------------------------------------------------------------------------
// IST Date & Security Helpers (matches src/services/antiCheat.ts & db.ts)
// ---------------------------------------------------------------------------
function getISTCalendarDate(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function formatISTDateTime(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date)} IST`;
}

function maskPhoneNumber(phone: string | undefined | null, role: string): string {
  if (!phone) return '—';
  if (role === 'SUPER_ADMIN') return phone;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return 'XXXXXX';
  return `XXXXXX${digits.slice(-4)}`;
}

function verifyStoredPassword(plain: string, storedHash: string): boolean {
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

function hashServerPassword(plain: string): string {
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

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim()) {
    return process.env.SESSION_SECRET.trim();
  }
  ensureDataDir();
  if (fs.existsSync(SECRET_FILE)) {
    const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (existing) return existing;
  }
  // Deterministic fallback so container restarts on free-tier hosts do not invalidate active tokens
  const deterministicSecret = crypto
    .createHash('sha256')
    .update(`narayana-prodigy-crm-session:${DATABASE_URL || 'local-cluster'}:${process.env.RENDER_SERVICE_ID || 'narayana-crm'}`)
    .digest('hex');
  try {
    fs.writeFileSync(SECRET_FILE, deterministicSecret, { mode: 0o600 });
  } catch {}
  return deterministicSecret;
}

const SESSION_SECRET = getSessionSecret();

interface TokenPayload {
  userId: string;
  role: string;
  sid?: string;
  exp: number;
  impersonatedBy?: {
    userId: string;
    name: string;
    sid?: string;
  };
}

function signToken(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string | undefined | null): TokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed?.userId || !parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Authoritative Server State
// ---------------------------------------------------------------------------
interface NotificationRulesConfig {
  auto_pending_enabled: boolean;
  pending_after_hours: number;
  auto_callback_due_soon_enabled: boolean;
  callback_due_soon_minutes: number;
  auto_callback_overdue_enabled: boolean;
  repeat_suppression_hours: number;
}

const DEFAULT_NOTIFICATION_RULES: NotificationRulesConfig = {
  auto_pending_enabled: true,
  pending_after_hours: 24,
  auto_callback_due_soon_enabled: true,
  callback_due_soon_minutes: 30,
  auto_callback_overdue_enabled: true,
  repeat_suppression_hours: 12,
};

interface ExamRulesConfig {
  topperMinPct: number;
  goodMinPct: number;
  averageMinPct: number;
  dropAlertPts: number;
  consecutiveDeclineCount: number;
}

const DEFAULT_EXAM_RULES: ExamRulesConfig = {
  topperMinPct: 85,
  goodMinPct: 60,
  averageMinPct: 40,
  dropAlertPts: 15,
  consecutiveDeclineCount: 2,
};

interface ServerCRMState {
  version: number;
  defaultUsersDigest?: string;
  users: any[];
  sessions: any[];
  activeSessionId: string;
  settings: {
    pending_after_days: number;
    suspicious_seconds: number;
    attendance_leave_rule: 'EXCLUDE' | 'COUNT_AS_PRESENT' | 'COUNT_AS_ABSENT';
    dial_prefix: string;
    monthly_call_days: number;
    notification_rules?: NotificationRulesConfig;
    attendance_rules?: {
      presentThresholdPct: number;
      partialThresholdPct: number;
      absentThresholdPct: number;
      lateGraceMinutes: number;
    };
    exam_rules?: ExamRulesConfig;
    call_quality_rules?: {
      minSeconds: number;
      notReachedPhrases: string[];
      conversationPhrases: string[];
    };
    batch_statuses?: Record<string, 'ACTIVE' | 'INACTIVE'>;
  };
  students: any[];
  callLogs: any[];
  campaigns: any[];
  campaignAssignments: any[];
  externalLeads: any[];
  exams: any[];
  examDefinitions?: any[];
  examScores?: any[];
  examCallFollowups?: any[];
  attendance: any[];
  attendanceSessions?: any[];
  attendanceLogs?: any[];
  attendanceOverrides?: any[];
  uploadBatches: any[];
  auditLogs: any[];
  activityAuditLogs?: any[];
  auditSharedFiles?: any[];
  notifications: any[];
  cancelledCalls?: any[];
  admissionOverrides?: any[];
  studentChangeHistory?: any[];
  facultyNotes?: any[];
  batchAllotments?: any[];
  studentAllotments?: any[];
  facultyAllotmentHistory?: any[];
  autoRotationConfig?: {
    enabled: boolean;
    frequency_months: number;
    last_rotated_date?: string;
    next_rotation_date?: string;
  };
}

function resolveStudentIdentityKey(s: any): string {
  const explicitId = String(s?.student_id || s?.profile_id || '').trim();
  if (explicitId) return `id:${explicitId}`;
  const nameKey = String(s?.user_name || s?.student_name || '').trim().toLowerCase();
  const fatherKey = String(s?.father_name || '').trim().toLowerCase();
  const mobileKey = String(s?.student_mobile || '').replace(/\D/g, '').slice(-10);
  if (!nameKey && !fatherKey && !mobileKey) {
    return `adm:${String(s?.admission_no || '').trim()}`;
  }
  return `${nameKey}|${fatherKey}|${mobileKey}`;
}

function processInitialStudents(raw: any[]): any[] {
  const compositeMap = new Map<string, any[]>();
  raw.forEach((s) => {
    const personKey = resolveStudentIdentityKey(s);
    if (!compositeMap.has(personKey)) compositeMap.set(personKey, []);
    compositeMap.get(personKey)!.push(s);
  });

  const processed: any[] = [];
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
      const copy = { ...st };
      copy.is_cross_batch_enrolled = isMulti && !copy.deleted_at;
      copy.cross_batch_group_key = personKey;
      copy.enrolled_batches_summary = isMulti && !copy.deleted_at ? batches : undefined;
      if (!copy.academic_session_id) copy.academic_session_id = 'session-2026-27';
      processed.push(copy);
    });
  });
  return processed;
}

function createSeedState(): ServerCRMState {
  let rawUsers: any[] = [];
  if (fs.existsSync(DEFAULT_USERS_FILE)) {
    try {
      rawUsers = JSON.parse(fs.readFileSync(DEFAULT_USERS_FILE, 'utf8'));
    } catch {}
  }
  if (!Array.isArray(rawUsers) || rawUsers.length === 0) {
    rawUsers = [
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
    ];
  }
  const users = rawUsers.map((u) => ({
    ...u,
    status: u.status || 'ACTIVE',
  }));

  const rawStudents: any[] = fs.existsSync(REAL_ADMISSIONS_FILE)
    ? JSON.parse(fs.readFileSync(REAL_ADMISSIONS_FILE, 'utf8'))
    : [];
  const students = processInitialStudents(rawStudents);

  const todayIST = getISTCalendarDate();
  const mentors = users.filter((u) => u.role === 'MENTOR');
  const campaigns = [
    {
      id: 'camp-ptm-nov',
      title: 'PTM Attendance & Marks Review Drive',
      purpose: 'PTM',
      session_id: 'session-2026-27',
      assignment_date: todayIST,
      outcome_options: ['Will Attend PTM', 'Cannot Attend', 'Parent Out of Station', 'Discussed Over Call'],
      target_mentor_ids: mentors.map((m) => m.id),
      status: 'ACTIVE',
      created_at: new Date().toISOString(),
    },
    {
      id: 'camp-ioqm-special',
      title: 'IOQM Stage-1 Performance Counselling',
      purpose: 'IOQM',
      session_id: 'session-2026-27',
      assignment_date: todayIST,
      outcome_options: ['Interested in Mock Tests', 'Needs Doubt Class', 'Registered for Exam', 'Not Interested'],
      target_mentor_ids: mentors.slice(0, 5).map((m) => m.id),
      status: 'ACTIVE',
      created_at: new Date().toISOString(),
    },
  ];

  const campaignAssignments: any[] = [];
  if (mentors.length > 0) {
    students.slice(0, 30).forEach((st, idx) => {
      const mentor = mentors[idx % mentors.length];
      campaignAssignments.push({
        id: `asg-init-${idx}`,
        campaign_id: 'camp-ptm-nov',
        campaign_title: 'PTM Attendance & Marks Review Drive',
        campaign_purpose: 'PTM',
        student_id: st.admission_no,
        mentor_id: mentor.id,
        assigned_date: todayIST,
        completion_status: idx % 3 === 0 ? 'COMPLETED' : 'ASSIGNED',
        assigned_by: 'Abhishek Gupta',
      });
    });
  }

  const seededExamData = buildServerInitialExamData(students, users, 'session-2026-27');

  return {
    version: 1,
    defaultUsersDigest: getDefaultUsersDigest() || undefined,
    users: users.map((u) => ({
      ...u,
      email: String(u.email || '').trim().toLowerCase(),
      username: String(u.username || u.email || '').trim().toLowerCase(),
    })),
    sessions: [
      { id: 'session-2025-26', name: '2025-26', start_month: 4, is_active: false },
      { id: 'session-2026-27', name: '2026-27', start_month: 4, is_active: true },
      { id: 'session-2027-28', name: '2027-28', start_month: 4, is_active: false },
    ],
    activeSessionId: 'session-2026-27',
    settings: {
      pending_after_days: 2,
      suspicious_seconds: 30,
      attendance_leave_rule: 'EXCLUDE',
      dial_prefix: '+91',
      monthly_call_days: 30,
      notification_rules: { ...DEFAULT_NOTIFICATION_RULES },
      exam_rules: { ...DEFAULT_EXAM_RULES },
      call_quality_rules: { ...DEFAULT_CALL_QUALITY_RULES },
    },
    students,
    callLogs: [],
    campaigns,
    campaignAssignments,
    externalLeads: [],
    exams: [],
    examDefinitions: seededExamData.examDefinitions,
    examScores: seededExamData.examScores,
    examCallFollowups: seededExamData.examCallFollowups,
    attendance: [],
    attendanceSessions: [],
    attendanceLogs: [],
    attendanceOverrides: [],
    uploadBatches: [],
    auditLogs: [],
    activityAuditLogs: [],
    auditSharedFiles: [],
    notifications: [],
    cancelledCalls: [],
    admissionOverrides: [],
    studentChangeHistory: [],
    facultyNotes: [],
    batchAllotments: [],
    studentAllotments: [],
    facultyAllotmentHistory: [],
    autoRotationConfig: { enabled: true, frequency_months: 1 },
  };
}

function buildServerInitialExamData(students: any[], users: any[], sessionId: string) {
  const pool = students.filter((s) => !s.deleted_at && (!s.academic_session_id || s.academic_session_id === sessionId));
  if (pool.length === 0) return { examDefinitions: [], examScores: [], examCallFollowups: [] };
  const byCourse = new Map<string, any[]>();
  pool.forEach((s) => {
    const c = String(s.course_name || s.batch_name || 'Prodigy Foundation').trim();
    if (!byCourse.has(c)) byCourse.set(c, []);
    byCourse.get(c)!.push(s);
  });
  const topCourses = Array.from(byCourse.entries())
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3);
  const chosen = topCourses.length > 0 ? topCourses : Array.from(byCourse.entries()).slice(0, 1);

  const inferSubs = (courseName: string) => {
    const lower = courseName.toLowerCase();
    if (lower.includes('neet') || lower.includes('nseb') || lower.includes('bio') || lower.includes('bpc')) return ['Physics', 'Chemistry', 'Biology'];
    if (lower.includes('ioqm') || lower.includes('nmtc') || lower.includes('rmo') || lower.includes('math')) return ['Algebra & Number Theory', 'Geometry', 'Combinatorics'];
    if (lower.includes('nsec')) return ['Physical Chemistry', 'Organic Chemistry', 'Inorganic Chemistry'];
    if (lower.includes('nsep') || lower.includes('physics')) return ['Mechanics', 'Electrodynamics', 'Optics & Modern Physics'];
    if (lower.includes('horizon') || lower.includes('roots') || lower.includes('foundation')) return ['Mathematics', 'Science', 'Mental Ability'];
    return ['Physics', 'Chemistry', 'Mathematics'];
  };

  const specs = [
    { name: 'Unit Test 1', date: '2026-08-18', suffix: 'ut1' },
    { name: 'Mid-Term Assessment', date: '2026-09-22', suffix: 'mid' },
    { name: 'Unit Test 2', date: '2026-10-25', suffix: 'ut2' },
  ];
  const archetypes: { base: number[]; deltas: number[]; absentExamIdx?: number }[] = [
    { base: [86, 88, 91], deltas: [3, 3] },
    { base: [74, 70, 76], deltas: [-5, -14] },
    { base: [64, 62, 66], deltas: [-9, -11] },
    { base: [90, 92, 89], deltas: [2, 2] },
    { base: [36, 33, 39], deltas: [-2, -3] },
    { base: [68, 71, 65], deltas: [5, 4] },
    { base: [52, 55, 50], deltas: [4, -18], absentExamIdx: 2 },
    { base: [78, 82, 75], deltas: [5, 5] },
    { base: [47, 45, 49], deltas: [3, 4] },
    { base: [81, 84, 79], deltas: [-10, -12] },
    { base: [58, 62, 55], deltas: [6, 7] },
    { base: [38, 35, 41], deltas: [8, 9] },
  ];

  const examDefinitions: any[] = [];
  const examScores: any[] = [];
  const examCallFollowups: any[] = [];
  const nowIso = new Date().toISOString();
  const mentorsById = new Map(users.map((u) => [u.id, u]));
  let globalIdx = 0;

  chosen.forEach(([courseName, courseStudents], cIdx) => {
    const subs = inferSubs(courseName);
    const sample = courseStudents.slice(0, 8);
    specs.forEach((spec, eIdx) => {
      const examId = `examdef-demo-${cIdx}-${spec.suffix}`;
      examDefinitions.push({
        id: examId,
        name: spec.name,
        academicSessionId: sessionId,
        date: spec.date,
        course: courseName,
        subjects: subs,
        maxMarks: 100,
        passPct: 35,
        isDemo: true,
        createdBy: 'CRM System Seed',
        createdAt: nowIso,
      });
      sample.forEach((st: any, sIdx: number) => {
        const arch = archetypes[(globalIdx + sIdx) % archetypes.length];
        const isFullAbsent = arch.absentExamIdx === eIdx;
        subs.forEach((subj, subIdx) => {
          const baseVal = arch.base[subIdx % arch.base.length];
          let val = baseVal;
          if (eIdx === 1) val = baseVal + arch.deltas[0];
          if (eIdx === 2) val = baseVal + arch.deltas[0] + arch.deltas[1];
          val = Math.max(18, Math.min(98, Math.round(val)));
          examScores.push({
            id: `exsc-${examId}-${st.admission_no}-${subIdx}`,
            examId,
            studentId: st.admission_no,
            subject: subj,
            maxMarks: 100,
            obtainedMarks: isFullAbsent ? null : val,
            status: isFullAbsent ? 'Absent' : 'Present',
            uploadedAt: nowIso,
          });
        });
        if (eIdx === 2 && (arch.base[0] < 40 || arch.absentExamIdx === 2) && sIdx % 2 === 0) {
          const mentor = st.mentor_id ? mentorsById.get(st.mentor_id) : undefined;
          const mName = mentor?.name || st.mentor_name || '';
          examCallFollowups.push({
            key: `${examId}::${st.admission_no}`,
            examId,
            studentId: st.admission_no,
            assignedMentorId: mentor?.id || st.mentor_id || '',
            assignedMentorName: mName === 'Unassigned' ? '' : mName,
            callStatus: arch.absentExamIdx === 2 ? 'Callback' : 'Parent Spoke',
            followUpDate: '2026-10-28',
            notes: arch.absentExamIdx === 2 ? 'Parent cited fever; scheduled remedial test attempt.' : 'Discussed weak areas with father; extra doubt slot assigned.',
            updatedAt: nowIso,
            updatedBy: mName && mName !== 'Unassigned' ? mName : 'Abhishek Gupta',
          });
        }
      });
    });
    globalIdx += sample.length;
  });

  return { examDefinitions, examScores, examCallFollowups };
}

type StateSection =
  | 'meta'
  | 'users'
  | 'students'
  | 'callLogs'
  | 'campaigns'
  | 'campaignAssignments'
  | 'externalLeads'
  | 'exams'
  | 'examDefinitions'
  | 'examScores'
  | 'examCallFollowups'
  | 'attendance'
  | 'attendanceSessions'
  | 'attendanceLogs'
  | 'attendanceOverrides'
  | 'uploadBatches'
  | 'auditLogs'
  | 'activityAuditLogs'
  | 'auditSharedFiles'
  | 'notifications'
  | 'cancelledCalls'
  | 'admissionOverrides'
  | 'studentChangeHistory'
  | 'facultyNotes'
  | 'batchAllotments'
  | 'studentAllotments'
  | 'facultyAllotmentHistory';

const ALL_SECTIONS: StateSection[] = [
  'meta',
  'users',
  'students',
  'callLogs',
  'campaigns',
  'campaignAssignments',
  'externalLeads',
  'exams',
  'examDefinitions',
  'examScores',
  'examCallFollowups',
  'attendance',
  'attendanceSessions',
  'attendanceLogs',
  'attendanceOverrides',
  'uploadBatches',
  'auditLogs',
  'activityAuditLogs',
  'auditSharedFiles',
  'notifications',
  'cancelledCalls',
  'admissionOverrides',
  'studentChangeHistory',
  'facultyNotes',
  'batchAllotments',
  'studentAllotments',
  'facultyAllotmentHistory',
];

function extractSectionPayload(state: ServerCRMState, section: StateSection): any {
  if (section === 'meta') {
    return {
      version: state.version,
      defaultUsersDigest: state.defaultUsersDigest,
      sessions: state.sessions,
      activeSessionId: state.activeSessionId,
      settings: state.settings,
      autoRotationConfig: state.autoRotationConfig || { enabled: true, frequency_months: 1 },
    };
  }
  return state[section];
}

function applySectionPayload(target: ServerCRMState, section: StateSection, payload: any) {
  if (section === 'meta' && payload && typeof payload === 'object') {
    if (typeof payload.version === 'number') target.version = payload.version;
    if (typeof payload.defaultUsersDigest === 'string') target.defaultUsersDigest = payload.defaultUsersDigest;
    if (Array.isArray(payload.sessions)) target.sessions = payload.sessions;
    if (payload.activeSessionId) target.activeSessionId = payload.activeSessionId;
    if (payload.autoRotationConfig && typeof payload.autoRotationConfig === 'object') {
      target.autoRotationConfig = {
        enabled: Boolean(payload.autoRotationConfig.enabled),
        frequency_months: Number(payload.autoRotationConfig.frequency_months) === 2 ? 2 : 1,
        ...(payload.autoRotationConfig.last_rotated_date ? { last_rotated_date: payload.autoRotationConfig.last_rotated_date } : {}),
        ...(payload.autoRotationConfig.next_rotation_date ? { next_rotation_date: payload.autoRotationConfig.next_rotation_date } : {}),
      };
    }
    if (payload.settings) {
      target.settings = {
        ...target.settings,
        ...payload.settings,
        notification_rules: {
          ...DEFAULT_NOTIFICATION_RULES,
          ...(target.settings?.notification_rules || {}),
          ...(payload.settings?.notification_rules || {}),
        },
        exam_rules: {
          ...DEFAULT_EXAM_RULES,
          ...(target.settings?.exam_rules || {}),
          ...(payload.settings?.exam_rules || {}),
        },
        call_quality_rules: getMergedQualityRules(
          payload.settings?.call_quality_rules || target.settings?.call_quality_rules
        ),
        batch_statuses: {
          ...(target.settings?.batch_statuses || {}),
          ...(payload.settings?.batch_statuses || {}),
        },
      };
    }
    return;
  }
  if (Array.isArray(payload)) {
    (target as any)[section] = payload;
  }
}

let pgPool: Pool | null = null;
let pgInitError: string | null = null;
let pgPersistChain: Promise<void> = Promise.resolve();
let pgWriteInFlightCount = 0;
let isExternalPgSyncRunning = false;
const sectionUpdatedAt = new Map<StateSection, number>();

function formatSafePgErrorMessage(err: unknown): string {
  const anyErr = err as any;
  const code = String(anyErr?.code || '');
  const msg = String(anyErr?.message || err || 'Unknown PostgreSQL status');
  if (code === '28P01' || /password authentication failed/i.test(msg)) {
    return 'Configured DATABASE_URL credentials could not authenticate with Neon PostgreSQL. Update DATABASE_URL with valid Neon credentials or remove it in Environment Variables to run in Local JSON mode.';
  }
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT') {
    return `Configured DATABASE_URL host is currently unreachable (${code}). Check Neon URL and network access.`;
  }
  return msg;
}

function createPgPoolIfConfigured(): Pool | null {
  if (!DATABASE_URL) return null;
  try {
    const isLocalhost = DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1');
    const isNeonHost = DATABASE_URL.includes('.neon.tech');
    // Normalize sslmode=require to verify-full for Neon so pg v8 verifies certs cleanly without warnings
    const normalizedUrl = isNeonHost
      ? DATABASE_URL.replace(/sslmode=require\b/gi, 'sslmode=verify-full')
      : DATABASE_URL;

    const pool = new Pool({
      connectionString: normalizedUrl,
      ssl: isLocalhost ? undefined : isNeonHost ? undefined : { rejectUnauthorized: false },
      max: 15,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });

    // Prevent unhandled idle-client disconnect crashes when Neon suspends compute (scale-to-zero)
    pool.on('error', (err) => {
      console.log('[Narayana CRM] PostgreSQL pool idle client notice:', err.message);
    });

    return pool;
  } catch (err) {
    console.log('[Narayana CRM] Persistence mode: LOCAL_JSON (PostgreSQL pool skipped; check DATABASE_URL format).');
    return null;
  }
}

function getDefaultUsersDigest(): string | null {
  if (!fs.existsSync(DEFAULT_USERS_FILE)) return null;
  try {
    const raw = fs.readFileSync(DEFAULT_USERS_FILE, 'utf8');
    return crypto.createHash('sha256').update(raw).digest('hex');
  } catch {
    return null;
  }
}

function buildCleanDefaultUserRecord(u: any) {
  const emailLower = String(u.email || '').trim().toLowerCase();
  const usernameLower = String(u.username || emailLower).trim().toLowerCase();
  const out: Record<string, any> = {
    id: u.id,
    name: String(u.name || '').trim(),
    email: emailLower,
  };
  if (usernameLower && usernameLower !== emailLower) {
    out.username = usernameLower;
  }
  out.role = u.role || 'MENTOR';
  out.department = String(u.department || '').trim();
  out.daily_call_goal = Number(u.daily_call_goal ?? (out.role === 'SUPER_ADMIN' ? 0 : 60));
  if (u.mobile_number !== undefined && u.mobile_number !== '') {
    out.mobile_number = String(u.mobile_number).trim();
  }
  if (u.status && u.status !== 'ACTIVE') {
    out.status = u.status;
  }
  if (u.must_change_password) {
    out.must_change_password = true;
  }
  if (u.password_hash) {
    out.password_hash = u.password_hash;
  }
  return out;
}

function syncStateUsersToDefaultUsersFile(state: ServerCRMState): boolean {
  try {
    const cleanList = state.users.map(buildCleanDefaultUserRecord);
    const jsonText = JSON.stringify(cleanList, null, 2) + '\n';
    const nextDigest = crypto.createHash('sha256').update(jsonText).digest('hex');
    if (fs.existsSync(DEFAULT_USERS_FILE)) {
      const existingText = fs.readFileSync(DEFAULT_USERS_FILE, 'utf8');
      if (existingText === jsonText) {
        state.defaultUsersDigest = nextDigest;
        return false;
      }
    }
    const tmpFile = `${DEFAULT_USERS_FILE}.tmp-${Date.now()}`;
    fs.writeFileSync(tmpFile, jsonText, 'utf8');
    fs.renameSync(tmpFile, DEFAULT_USERS_FILE);
    state.defaultUsersDigest = nextDigest;
    return true;
  } catch (err) {
    // Expected if running on a read-only production container
    console.warn('[Narayana CRM] Note: Could not write defaultUsers.json on this host:', (err as any)?.message || err);
    return false;
  }
}

let githubSyncChain: Promise<void> = Promise.resolve();
let lastGithubSyncStatus: { status: 'idle' | 'ok' | 'error' | 'disabled'; message: string; at?: string } = {
  status: getGitHubSyncConfig() ? 'idle' : 'disabled',
  message: getGitHubSyncConfig() ? 'Ready to sync' : 'Optional GITHUB_TOKEN / GITHUB_REPO not set',
};

function getGitHubSyncConfig(): { token: string; repo: string; branch: string } | null {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const rawRepo = (process.env.GITHUB_REPO || '').trim();
  const branch = (process.env.GITHUB_BRANCH || 'main').trim() || 'main';
  if (!token || !rawRepo) return null;

  const cleanedRepo = rawRepo
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!cleanedRepo.includes('/')) return null;

  return { token, repo: cleanedRepo, branch };
}

function syncDefaultUsersToGitHubIfConfigured(
  state: ServerCRMState
): Promise<{ status: string; message: string }> {
  const cfg = getGitHubSyncConfig();
  if (!cfg) {
    lastGithubSyncStatus = { status: 'disabled', message: 'GITHUB_TOKEN / GITHUB_REPO not configured on this host' };
    return Promise.resolve(lastGithubSyncStatus);
  }

  const cleanList = state.users.map(buildCleanDefaultUserRecord);
  const jsonText = JSON.stringify(cleanList, null, 2) + '\n';

  let result: { status: 'ok' | 'error' | 'disabled'; message: string } = { status: 'ok', message: 'Pending' };

  const task = githubSyncChain
    .then(async () => {
      const apiUrl = `https://api.github.com/repos/${cfg.repo}/contents/src/data/defaultUsers.json`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Narayana-Prodigy-CRM-Sync',
        'Content-Type': 'application/json',
      };

      const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(cfg.branch)}`, { headers });
      let existingSha: string | undefined;
      if (getRes.ok) {
        const fileData = (await getRes.json()) as { sha?: string; content?: string };
        existingSha = fileData?.sha;
        if (fileData?.content) {
          const decoded = Buffer.from(fileData.content.replace(/\n/g, ''), 'base64').toString('utf8');
          if (decoded === jsonText) {
            result = { status: 'ok', message: `Already in sync with ${cfg.repo}@${cfg.branch}` };
            lastGithubSyncStatus = { ...result, at: new Date().toISOString() };
            return;
          }
        }
      } else {
        const errTxt = await getRes.text().catch(() => '');
        const isAuthErr = getRes.status === 401 || getRes.status === 403;
        const msg = isAuthErr
          ? `GitHub sync skipped (Token optional / not configured for write access)`
          : `GitHub read failed (${getRes.status}): ${errTxt.slice(0, 80)}`;
        if (!isAuthErr || Math.random() < 0.1) {
          console.warn('[Narayana CRM]', msg);
        }
        result = { status: isAuthErr ? 'disabled' : 'error', message: msg };
        lastGithubSyncStatus = { ...result, at: new Date().toISOString() };
        return;
      }

      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: `chore(crm): auto-sync ${cleanList.length} staff accounts from live CRM [skip ci]`,
          content: Buffer.from(jsonText, 'utf8').toString('base64'),
          ...(existingSha ? { sha: existingSha } : {}),
          branch: cfg.branch,
        }),
      });

      if (!putRes.ok) {
        const errTxt = await putRes.text().catch(() => '');
        const isAuthErr = putRes.status === 401 || putRes.status === 403;
        const msg = isAuthErr
          ? `GitHub sync skipped (Token optional / bad credentials)`
          : `GitHub commit failed (${putRes.status}): ${errTxt.slice(0, 120)}`;
        console.warn('[Narayana CRM]', msg);
        result = { status: isAuthErr ? 'disabled' : 'error', message: msg };
        lastGithubSyncStatus = { ...result, at: new Date().toISOString() };
      } else {
        const msg = `Committed ${cleanList.length} staff to ${cfg.repo}@${cfg.branch}`;
        console.log(`[Narayana CRM] ${msg}`);
        result = { status: 'ok', message: msg };
        lastGithubSyncStatus = { ...result, at: new Date().toISOString() };
      }
    })
    .catch((err) => {
      const msg = `GitHub sync error: ${(err as any)?.message || err}`;
      console.warn('[Narayana CRM]', msg);
      result = { status: 'error', message: msg };
      lastGithubSyncStatus = { ...result, at: new Date().toISOString() };
    });

  githubSyncChain = task;
  return task.then(() => result);
}

function syncDefaultUsersIntoState(state: ServerCRMState): { changed: boolean; migratedRefs: boolean } {
  if (!fs.existsSync(DEFAULT_USERS_FILE)) return { changed: false, migratedRefs: false };
  try {
    const rawText = fs.readFileSync(DEFAULT_USERS_FILE, 'utf8');
    const currentDigest = crypto.createHash('sha256').update(rawText).digest('hex');
    if (state.defaultUsersDigest === currentDigest) {
      return { changed: false, migratedRefs: false };
    }

    const defaultUsers: any[] = JSON.parse(rawText);
    const idMigrations = new Map<string, string>();
    const normalizePhone10 = (p: any) => {
      const digits = String(p || '').replace(/\D/g, '');
      return digits.length >= 10 ? digits.slice(-10) : '';
    };

    for (const du of defaultUsers) {
      const duEmail = String(du.email || '').trim().toLowerCase();
      const duName = String(du.name || '').trim().toLowerCase();
      const duPhone10 = normalizePhone10(du.mobile_number || du.mobile);

      let existing = state.users.find((u) => u.id === du.id);
      if (!existing && duEmail) {
        existing = state.users.find((u) => u.email && String(u.email).trim().toLowerCase() === duEmail);
      }
      if (!existing && duName) {
        existing = state.users.find((u) => u.name && String(u.name).trim().toLowerCase() === duName);
      }
      if (!existing && duPhone10) {
        existing = state.users.find((u) => {
          const p10 = normalizePhone10(u.mobile_number || u.mobile);
          return Boolean(p10 && p10 === duPhone10);
        });
      }

      if (existing) {
        if (existing.id !== du.id) {
          idMigrations.set(existing.id, du.id);
        }
        existing.id = du.id;
        existing.name = du.name;
        if (duEmail) existing.email = duEmail;
        existing.username = String(du.username || duEmail || existing.username || '').trim().toLowerCase();
        existing.role = du.role;
        existing.department = du.department;
        existing.daily_call_goal = du.daily_call_goal ?? (du.role === 'SUPER_ADMIN' ? 0 : 60);
        if (du.mobile_number !== undefined) existing.mobile_number = du.mobile_number;
        if (du.status) existing.status = du.status;
        else if (!existing.status) existing.status = 'ACTIVE';
        if (du.must_change_password !== undefined) existing.must_change_password = du.must_change_password;
        if (du.password_hash) {
          existing.password_hash = du.password_hash;
          existing.password = undefined;
          existing.failed_logins = 0;
          existing.locked_until = undefined;
        }
      } else {
        state.users.push({
          ...du,
          email: duEmail,
          username: String(du.username || duEmail).trim().toLowerCase(),
          status: du.status || 'ACTIVE',
          failed_logins: 0,
          created_at: du.created_at || new Date().toISOString(),
        });
      }
    }

    if (idMigrations.size > 0) {
      state.students.forEach((s) => {
        if (s.mentor_id && idMigrations.has(s.mentor_id)) {
          s.mentor_id = idMigrations.get(s.mentor_id);
        }
      });
      state.campaignAssignments.forEach((a) => {
        if (a.mentor_id && idMigrations.has(a.mentor_id)) {
          a.mentor_id = idMigrations.get(a.mentor_id);
        }
      });
      state.callLogs.forEach((c) => {
        if (c.mentor_id && idMigrations.has(c.mentor_id)) {
          c.mentor_id = idMigrations.get(c.mentor_id);
        }
      });
      state.externalLeads.forEach((l) => {
        if (l.assigned_to && idMigrations.has(l.assigned_to)) {
          l.assigned_to = idMigrations.get(l.assigned_to);
        }
      });
      state.campaigns.forEach((camp) => {
        if (Array.isArray(camp.target_mentor_ids)) {
          camp.target_mentor_ids = camp.target_mentor_ids.map((id: string) => idMigrations.get(id) || id);
        }
      });
    }

    state.defaultUsersDigest = currentDigest;
    return { changed: true, migratedRefs: idMigrations.size > 0 };
  } catch (err) {
    console.warn('[Narayana CRM] defaultUsers sync warning:', err);
    return { changed: false, migratedRefs: false };
  }
}

function loadServerState(): ServerCRMState {
  ensureDataDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.students)) {
        if (!Array.isArray(parsed.attendanceSessions)) parsed.attendanceSessions = [];
        if (!Array.isArray(parsed.attendanceLogs)) parsed.attendanceLogs = [];
        if (!Array.isArray(parsed.attendanceOverrides)) parsed.attendanceOverrides = [];
        if (!Array.isArray(parsed.examDefinitions)) {
          const seededExam = buildServerInitialExamData(parsed.students, parsed.users, parsed.activeSessionId || 'session-2026-27');
          parsed.examDefinitions = seededExam.examDefinitions;
          parsed.examScores = seededExam.examScores;
          parsed.examCallFollowups = seededExam.examCallFollowups;
        }
        if (!Array.isArray(parsed.examScores)) parsed.examScores = [];
        if (!Array.isArray(parsed.examCallFollowups)) parsed.examCallFollowups = [];
        if (!Array.isArray(parsed.activityAuditLogs)) parsed.activityAuditLogs = [];
        if (!Array.isArray(parsed.auditSharedFiles)) parsed.auditSharedFiles = [];
        if (!Array.isArray(parsed.cancelledCalls)) parsed.cancelledCalls = [];
        if (!Array.isArray(parsed.admissionOverrides)) parsed.admissionOverrides = [];
        if (!Array.isArray(parsed.studentChangeHistory)) parsed.studentChangeHistory = [];
        if (parsed.settings && parsed.settings.suspicious_seconds === 15) {
          parsed.settings.suspicious_seconds = 30;
        }
        if (parsed.settings?.call_quality_rules?.minSeconds === 45) {
          parsed.settings.call_quality_rules.minSeconds = 30;
        }
        const syncRes = syncDefaultUsersIntoState(parsed);
        if (syncRes.changed) {
          parsed.version = (parsed.version || 1) + 1;
          saveServerStateLocal(parsed);
        }
        return parsed;
      }
    } catch (err) {
      console.warn('Corrupt state file, re-seeding:', err);
    }
  }
  const seeded = createSeedState();
  saveServerStateLocal(seeded);
  return seeded;
}

function saveServerStateLocal(state: ServerCRMState) {
  try {
    ensureDataDir();
    const tmpFile = `${STATE_FILE}.tmp-${Date.now()}`;
    fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.warn('[Narayana CRM] Local state file save warning:', err);
  }
}

async function upsertSectionsWithRetry(pool: Pool, names: string[], payloads: string[]): Promise<void> {
  const query = `
    INSERT INTO crm_state_sections (section, payload, updated_at)
    SELECT s, p, NOW()
    FROM unnest($1::text[], $2::jsonb[]) AS t(s, p)
    ON CONFLICT (section) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
    RETURNING section, (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts_ms
  `;
  let res;
  try {
    res = await pool.query(query, [names, payloads]);
  } catch {
    // Handle Neon scale-to-zero wakeup transient failure with a single retry
    await new Promise((r) => setTimeout(r, 600));
    res = await pool.query(query, [names, payloads]);
  }
  res?.rows?.forEach((row: any) => {
    if (row?.section && row?.ts_ms !== undefined) {
      sectionUpdatedAt.set(row.section as StateSection, Number(row.ts_ms));
    }
  });
}

function persistStateToPostgres(state: ServerCRMState, sections: StateSection[] = ALL_SECTIONS) {
  if (!pgPool) return;
  const uniqueSections = Array.from(new Set(sections));
  const names = uniqueSections;
  const payloads = uniqueSections.map((sec) => JSON.stringify(extractSectionPayload(state, sec)));

  pgWriteInFlightCount += 1;
  pgPersistChain = pgPersistChain
    .then(async () => {
      if (!pgPool) return;
      await upsertSectionsWithRetry(pgPool, names, payloads);
    })
    .catch((err) => {
      console.warn('[Narayana CRM] PostgreSQL save error:', formatSafePgErrorMessage(err));
    })
    .finally(() => {
      pgWriteInFlightCount = Math.max(0, pgWriteInFlightCount - 1);
    });
}

async function flushPostgresPersistence(timeoutMs: number = 5000): Promise<void> {
  if (!pgPool) return;
  await Promise.race([
    pgPersistChain,
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

function saveServerState(state: ServerCRMState, sections: StateSection[] = ALL_SECTIONS) {
  saveServerStateLocal(state);
  persistStateToPostgres(state, sections);
}

let serverState: ServerCRMState = loadServerState();
const activeDialSessions = new Map<
  string,
  {
    startedAt: string;
    contactUsed: 'PRIMARY' | 'ALTERNATE';
    studentId: string;
    leadId?: string;
    studentName: string;
    batchOrSource?: string;
    taskId?: string;
  }
>();

async function initCloudPersistence(): Promise<void> {
  pgPool = createPgPoolIfConfigured();
  if (!pgPool) {
    pgInitError = null;
    console.log('[Narayana CRM] Persistence mode: LOCAL_JSON (set DATABASE_URL for unlimited-refresh Neon PostgreSQL cloud sync)');
    return;
  }

  try {
    pgInitError = null;
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS crm_state_sections (
        section TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const secRes = await pgPool.query(`
      SELECT section, payload, (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts_ms
      FROM crm_state_sections
    `);
    if (secRes.rows.length > 0) {
      const loadedKeys = new Set(secRes.rows.map((r) => r.section));
      const allPresent = ALL_SECTIONS.every((s) => loadedKeys.has(s));
      const merged: ServerCRMState = allPresent
        ? {
            version: 1,
            users: [],
            sessions: [],
            activeSessionId: 'session-2026-27',
            settings: {
              pending_after_days: 2,
              suspicious_seconds: 30,
              attendance_leave_rule: 'EXCLUDE',
              dial_prefix: '+91',
              monthly_call_days: 30,
              notification_rules: { ...DEFAULT_NOTIFICATION_RULES },
              exam_rules: { ...DEFAULT_EXAM_RULES },
              call_quality_rules: { ...DEFAULT_CALL_QUALITY_RULES },
            },
            students: [],
            callLogs: [],
            campaigns: [],
            campaignAssignments: [],
            externalLeads: [],
            exams: [],
            examDefinitions: [],
            examScores: [],
            examCallFollowups: [],
            attendance: [],
            attendanceSessions: [],
            attendanceLogs: [],
            attendanceOverrides: [],
            uploadBatches: [],
            auditLogs: [],
            activityAuditLogs: [],
            auditSharedFiles: [],
            notifications: [],
            cancelledCalls: [],
            admissionOverrides: [],
            studentChangeHistory: [],
            facultyNotes: [],
            batchAllotments: [],
            studentAllotments: [],
            facultyAllotmentHistory: [],
            autoRotationConfig: { enabled: true, frequency_months: 1 },
          }
        : createSeedState();
      merged.defaultUsersDigest = undefined;
      const loadedSections = new Set<string>();
      secRes.rows.forEach((row) => {
        if (ALL_SECTIONS.includes(row.section)) {
          applySectionPayload(merged, row.section as StateSection, row.payload);
          loadedSections.add(row.section);
          if (row.ts_ms !== undefined) {
            sectionUpdatedAt.set(row.section as StateSection, Number(row.ts_ms));
          }
        }
      });

      if (!Array.isArray(merged.studentChangeHistory)) merged.studentChangeHistory = [];
      if (!Array.isArray(merged.facultyNotes)) merged.facultyNotes = [];
      if (!Array.isArray(merged.batchAllotments)) merged.batchAllotments = [];
      if (!Array.isArray(merged.studentAllotments)) merged.studentAllotments = [];
      if (!Array.isArray(merged.facultyAllotmentHistory)) merged.facultyAllotmentHistory = [];
      if (!merged.autoRotationConfig) merged.autoRotationConfig = { enabled: true, frequency_months: 1 };
      if (merged.settings && merged.settings.suspicious_seconds === 15) {
        merged.settings.suspicious_seconds = 30;
      }
      if (merged.settings?.call_quality_rules?.minSeconds === 45) {
        merged.settings.call_quality_rules.minSeconds = 30;
      }

      const usersSync = syncDefaultUsersIntoState(merged);
      if (usersSync.changed) {
        merged.version = (merged.version || 1) + 1;
      }
      serverState = merged;

      let codeFileMirrored = false;
      if (!usersSync.changed && !process.env.RENDER) {
        codeFileMirrored = syncStateUsersToDefaultUsersFile(serverState);
      }
      saveServerStateLocal(serverState);

      const missing = ALL_SECTIONS.filter((s) => !loadedSections.has(s));
      if (missing.length > 0 || usersSync.changed || codeFileMirrored) {
        const extraSections: StateSection[] = usersSync.changed
          ? ['users', 'meta', ...(usersSync.migratedRefs ? (['students', 'campaignAssignments', 'callLogs', 'externalLeads', 'campaigns'] as StateSection[]) : [])]
          : codeFileMirrored
          ? ['meta']
          : [];
        const toSave: StateSection[] = Array.from(new Set([...missing, ...extraSections]));
        await upsertSectionsWithRetry(
          pgPool,
          toSave,
          toSave.map((sec) => JSON.stringify(extractSectionPayload(serverState, sec)))
        );
      }

      backupManager.setPgPool(pgPool);
      await backupManager.initCloudTableIfConfigured();
      console.log(
        `[Narayana CRM] Loaded state from Neon PostgreSQL (${secRes.rows.length} sections, version ${serverState.version}, ${serverState.users.length} users, ${serverState.students.length} students${usersSync.changed ? ', reconciled defaultUsers.json' : codeFileMirrored ? ', mirrored DB users to defaultUsers.json' : ''})`
      );
      return;
    }

    // Migrate legacy single-row snapshot if present
    const legacyCheck = await pgPool.query(`SELECT to_regclass('public.crm_app_state') AS tbl`);
    if (legacyCheck.rows[0]?.tbl) {
      const legacyRes = await pgPool.query(`SELECT state FROM crm_app_state WHERE id = 'primary' LIMIT 1`);
      const dbState = legacyRes.rows[0]?.state as ServerCRMState | undefined;
      if (dbState && Array.isArray(dbState.users) && Array.isArray(dbState.students)) {
        syncDefaultUsersIntoState(dbState);
        serverState = dbState;
        saveServerStateLocal(serverState);
      }
    }

    await upsertSectionsWithRetry(
      pgPool,
      ALL_SECTIONS,
      ALL_SECTIONS.map((sec) => JSON.stringify(extractSectionPayload(serverState, sec)))
    );
    backupManager.setPgPool(pgPool);
    await backupManager.initCloudTableIfConfigured();
    console.log(
      `[Narayana CRM] Seeded Neon PostgreSQL database (${serverState.users.length} users, ${serverState.students.length} students).`
    );
  } catch (err) {
    const failedPool = pgPool;
    pgPool = null;
    backupManager.setPgPool(null);
    pgInitError = formatSafePgErrorMessage(err);
    console.log('[Narayana CRM] Persistence mode: LOCAL_JSON (configured DATABASE_URL needs valid Neon credentials to enable PostgreSQL cloud sync).');
    if (failedPool) {
      void failedPool.end().catch(() => {});
    }
  }
}

async function checkLocalDefaultUsersFileEdit(): Promise<boolean> {
  if (process.env.RENDER || pgWriteInFlightCount > 0) return false;
  const diskDigest = getDefaultUsersDigest();
  if (!diskDigest || diskDigest === serverState.defaultUsersDigest) return false;
  const res = syncDefaultUsersIntoState(serverState);
  if (!res.changed) return false;

  serverState.version += 1;
  const dirty: StateSection[] = res.migratedRefs
    ? ['meta', 'users', 'students', 'campaignAssignments', 'callLogs', 'externalLeads', 'campaigns']
    : ['meta', 'users'];
  saveServerState(serverState, dirty);
  await flushPostgresPersistence();
  void syncDefaultUsersToGitHubIfConfigured(serverState);

  const payloadMsg = JSON.stringify({
    type: 'CRM_STATE_CHANGED',
    version: serverState.version,
    action: 'CODE_USERS_FILE_SYNC',
    actorId: 'code-watcher',
    timestamp: new Date().toISOString(),
  });
  wsClients.forEach((client) => {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payloadMsg);
    }
  });
  return true;
}

async function syncExternalChangesFromPostgres(): Promise<void> {
  if (isExternalPgSyncRunning || pgWriteInFlightCount > 0) return;
  isExternalPgSyncRunning = true;
  try {
    if (pgPool) {
      const tsRes = await pgPool.query(`
        SELECT section, (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts_ms
        FROM crm_state_sections
      `);
      if (pgWriteInFlightCount > 0) return;

      const changedSections: StateSection[] = [];
      tsRes.rows.forEach((row: any) => {
        const sec = row.section as StateSection;
        if (!ALL_SECTIONS.includes(sec)) return;
        const remoteTs = Number(row.ts_ms || 0);
        const knownTs = sectionUpdatedAt.get(sec) || 0;
        if (remoteTs > knownTs + 10) {
          changedSections.push(sec);
        }
      });

      if (changedSections.length > 0) {
        const dataRes = await pgPool.query(
          `SELECT section, payload, (EXTRACT(EPOCH FROM updated_at) * 1000)::double precision AS ts_ms
           FROM crm_state_sections
           WHERE section = ANY($1::text[])`,
          [changedSections]
        );
        if (pgWriteInFlightCount > 0 || dataRes.rows.length === 0) return;

        const prevVersion = serverState.version;
        let usersUpdated = false;

        dataRes.rows.forEach((row: any) => {
          const sec = row.section as StateSection;
          if (!ALL_SECTIONS.includes(sec)) return;
          applySectionPayload(serverState, sec, row.payload);
          if (row.ts_ms !== undefined) {
            sectionUpdatedAt.set(sec, Number(row.ts_ms));
          }
          if (sec === 'users') usersUpdated = true;
        });

        serverState.version = Math.max(prevVersion + 1, serverState.version);

        if (usersUpdated) {
          wsClients.forEach((client) => {
            const latestUser = serverState.users.find((u) => u.id === client.userId);
            if (!latestUser || latestUser.status === 'INACTIVE') {
              try { client.ws.close(4001, 'Account deactivated'); } catch {}
            } else {
              client.role = latestUser.role;
            }
          });
          if (!process.env.RENDER) {
            syncStateUsersToDefaultUsersFile(serverState);
          }
        }

        saveServerStateLocal(serverState);

        const payloadMsg = JSON.stringify({
          type: 'CRM_STATE_CHANGED',
          version: serverState.version,
          action: 'EXTERNAL_CLOUD_SYNC',
          actorId: 'cloud-sync',
          timestamp: new Date().toISOString(),
        });
        wsClients.forEach((client) => {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(payloadMsg);
          }
        });
        return;
      }
    }

    await checkLocalDefaultUsersFileEdit();
  } catch (err: any) {
    // Transient wakeup errors are expected when Neon pauses compute; next poll recovers cleanly
    if (err?.message && !String(err.message).includes('timeout')) {
      console.warn('[Narayana CRM] Cloud poll notice:', err.message);
    }
  } finally {
    isExternalPgSyncRunning = false;
  }
}

function sanitizeUserForClient(u: any) {
  if (!u) return null;
  const { password, password_hash, ...rest } = u;
  return rest;
}

function normMentorName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(dr|prof|mr|mrs|ms|miss|shri|smt|sir|madam|maam|ma'am|mam)\.?\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function doesMentorNameMatchUser(rawMentorName: string | undefined, targetUser: any): boolean {
  const cleaned = String(rawMentorName || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;
  const lowerExact = cleaned.toLowerCase();
  if (['unassigned', 'unmapped', 'none', 'na', '-', '—'].includes(lowerExact)) return false;
  const userExact = String(targetUser?.name || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!userExact) return false;
  if (lowerExact === userExact) return true;
  const strippedMentor = normMentorName(cleaned);
  const strippedUser = normMentorName(userExact);
  return Boolean(strippedMentor && strippedUser && strippedMentor === strippedUser);
}

function autoLinkUnmappedStudentsForUser(targetUser: any): number {
  if (!targetUser || (targetUser.status || 'ACTIVE') === 'INACTIVE') return 0;
  let linkedCount = 0;
  serverState.students.forEach((s: any) => {
    if (s.deleted_at || s.mentor_id) return;
    const candidateName = String(s.mentor_name || s.raw_mentor_name || '').trim();
    if (!candidateName) return;
    if (doesMentorNameMatchUser(candidateName, targetUser)) {
      s.mentor_id = targetUser.id;
      if (!s.mentor_name) s.mentor_name = candidateName;
      linkedCount++;
    }
  });
  if (linkedCount > 0) {
    serverState.students = processInitialStudents(serverState.students);
  }
  return linkedCount;
}

function parseUserAgent(uaRaw?: string): { device: string; browser: string } {
  const ua = String(uaRaw || '');
  if (!ua) return { device: 'Unknown Device', browser: 'Unknown Browser' };
  let device = 'Desktop';
  if (/android/i.test(ua)) device = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) device = 'iOS';
  else if (/windows/i.test(ua)) device = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) device = 'macOS';
  else if (/linux/i.test(ua)) device = 'Linux';
  else if (/node|undici|axios|curl/i.test(ua)) device = 'API Client';

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';
  else if (/node|undici|axios|curl/i.test(ua)) browser = 'HTTP Client';

  return { device, browser };
}

function extractClientIp(req?: Request): string {
  if (!req) return '127.0.0.1';
  const fwd = req.headers['x-forwarded-for'];
  let ip = Array.isArray(fwd) ? fwd[0] : typeof fwd === 'string' ? fwd.split(',')[0] : req.ip || req.socket?.remoteAddress || '127.0.0.1';
  ip = String(ip || '').trim().replace(/^::ffff:/i, '');
  if (ip === '::1') ip = '127.0.0.1';
  return ip || '127.0.0.1';
}

function formatDurationLabel(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

const activeLoginSessions = new Map<
  string,
  { userId: string; loginAtMs: number; ipAddress: string; device: string; browser: string }
>();

function makeAuditId(activityType: string): string {
  const year = getISTCalendarDate().slice(0, 4);
  const prefix =
    activityType === 'Login' || activityType === 'Logout' || activityType === 'Failed Login' || activityType === 'Password Change' || activityType === 'Permission Change' || activityType === 'Account Status' || activityType === 'Security Alert'
      ? 'AUTH'
      : activityType === 'Report Generated'
      ? 'RPT'
      : activityType === 'Upload' || activityType === 'Import'
      ? 'IMP'
      : activityType === 'Download' || activityType === 'Share' || activityType === 'Replace'
      ? 'FILE'
      : activityType === 'Add' || activityType === 'Edit' || activityType === 'Delete' || activityType === 'Restore' || activityType === 'Bulk Update'
      ? 'CHG'
      : 'ACT';
  return `${prefix}-${year}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function recordActivityAudit(
  entry: Record<string, any>,
  req?: Request,
  sessionIdOverride?: string
): any {
  if (!Array.isArray(serverState.activityAuditLogs)) {
    serverState.activityAuditLogs = [];
  }
  const existingId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : '';
  if (existingId && serverState.activityAuditLogs.some((e) => e.id === existingId)) {
    return serverState.activityAuditLogs.find((e) => e.id === existingId);
  }
  const uaInfo = req ? parseUserAgent(String(req.headers['user-agent'] || '')) : { device: entry.device || 'System', browser: entry.browser || 'CRM Server' };
  const sid = sessionIdOverride || entry.sessionId || (req as AuthedRequest | undefined)?.sessionId;
  const activeSess = sid ? activeLoginSessions.get(sid) : undefined;
  const sessionDuration =
    entry.sessionDuration ||
    (activeSess ? formatDurationLabel(Date.now() - activeSess.loginAtMs) : undefined);

  const record = {
    ...entry,
    id: existingId || makeAuditId(String(entry.activityType || 'ACT')),
    timestamp: entry.timestamp || new Date().toISOString(),
    status: entry.status || 'Success',
    ipAddress: req ? extractClientIp(req) : entry.ipAddress,
    device: uaInfo.device,
    browser: uaInfo.browser,
    sessionId: sid,
    sessionDuration,
  };
  serverState.activityAuditLogs.unshift(record);
  if (serverState.activityAuditLogs.length > 5000) {
    serverState.activityAuditLogs = serverState.activityAuditLogs.slice(0, 5000);
  }
  return record;
}

function appendAudit(entry: { user_name: string; user_role: string; action: string; entity: string; entity_id: string; meta?: any }) {
  serverState.auditLogs.unshift({
    id: `audit-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    ...entry,
    created_at: new Date().toISOString(),
  });
  if (serverState.auditLogs.length > 5000) {
    serverState.auditLogs = serverState.auditLogs.slice(0, 5000);
  }
}

function appendStudentChangeHistory(entry: {
  student_id: string;
  profile_key?: string;
  student_name: string;
  change_type: 'BATCH_CHANGE' | 'ACTIVE' | 'DEACTIVE';
  old_value: string;
  new_value: string;
  changed_by: string;
  changed_by_id?: string;
  reason?: string;
}) {
  if (!Array.isArray(serverState.studentChangeHistory)) {
    serverState.studentChangeHistory = [];
  }
  const nowIso = new Date().toISOString();
  serverState.studentChangeHistory.unshift({
    id: `sch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    student_id: entry.student_id,
    profile_key: entry.profile_key,
    student_name: entry.student_name,
    change_type: entry.change_type,
    old_value: entry.old_value,
    new_value: entry.new_value,
    changed_by: entry.changed_by,
    changed_by_id: entry.changed_by_id,
    changed_at: nowIso,
    changed_at_ist: formatISTDateTime(nowIso),
    ...(entry.reason ? { reason: entry.reason } : {}),
  });
}

function ensureFacultyStructures() {
  if (!Array.isArray(serverState.facultyNotes)) serverState.facultyNotes = [];
  if (!Array.isArray(serverState.batchAllotments)) serverState.batchAllotments = [];
  if (!Array.isArray(serverState.studentAllotments)) serverState.studentAllotments = [];
  if (!Array.isArray(serverState.facultyAllotmentHistory)) serverState.facultyAllotmentHistory = [];
  if (!serverState.autoRotationConfig) {
    serverState.autoRotationConfig = { enabled: true, frequency_months: 1 };
  }
}

function addMonthsIST(dateStr: string, months: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00+05:30`) : new Date();
  base.setMonth(base.getMonth() + (months === 2 ? 2 : 1));
  return getISTCalendarDate(base);
}

function appendFacultyAllotmentHistory(entry: {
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
}) {
  ensureFacultyStructures();
  const nowIso = new Date().toISOString();
  serverState.facultyAllotmentHistory!.unshift({
    id: `fah-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...entry,
    performed_at: nowIso,
    performed_at_ist: formatISTDateTime(nowIso),
  });
  if (serverState.facultyAllotmentHistory!.length > 5000) {
    serverState.facultyAllotmentHistory = serverState.facultyAllotmentHistory!.slice(0, 5000);
  }
}

function isStudentAllottedToFacultyServer(student: any, facultyId: string): boolean {
  if (!student || student.deleted_at || student.status === 'DEACTIVE') return false;
  ensureFacultyStructures();
  const ba = serverState.batchAllotments!.find(
    (b) => b.batch_name === student.batch_name && Array.isArray(b.faculty_ids) && b.faculty_ids.includes(facultyId)
  );
  if (!ba) return false;
  const sa = serverState.studentAllotments!.find(
    (a) => a.batch_name === student.batch_name && a.student_id === student.admission_no
  );
  return Boolean(sa && sa.faculty_id === facultyId);
}

function isStudentInFacultyBatchServer(student: any, facultyId: string): boolean {
  if (!student || student.deleted_at || student.status === 'DEACTIVE') return false;
  ensureFacultyStructures();
  return serverState.batchAllotments!.some(
    (b) => b.batch_name === student.batch_name && Array.isArray(b.faculty_ids) && b.faculty_ids.includes(facultyId)
  );
}

function executeServerFacultyRotation(
  mode: 'AUTO_ROTATION' | 'MANUAL_ROTATION',
  performedBy: string
): { rotatedCount: number; batchesRotated: string[] } {
  ensureFacultyStructures();
  const todayIST = getISTCalendarDate();
  const nowIso = new Date().toISOString();
  const activeFacultyIds = new Set(
    serverState.users
      .filter((u) => u.role === 'FACULTY' && (u.status || 'ACTIVE') === 'ACTIVE')
      .map((u) => u.id)
  );
  const facultyNameById = new Map<string, string>();
  serverState.users.forEach((u) => facultyNameById.set(u.id, u.name));

  const activeStudentsByAdm = new Map<string, any>();
  serverState.students.forEach((s) => {
    if (!s.deleted_at && s.status !== 'DEACTIVE') {
      activeStudentsByAdm.set(s.admission_no, s);
    }
  });

  let rotatedCount = 0;
  const batchesRotated: string[] = [];

  serverState.batchAllotments!.forEach((ba) => {
    const eligibleFaculties = (Array.isArray(ba.faculty_ids) ? ba.faculty_ids : []).filter((fid: string) =>
      activeFacultyIds.has(fid)
    );
    if (eligibleFaculties.length < 2) return;

    const batchExistingAllotments = serverState.studentAllotments!.filter(
      (sa) => sa.batch_name === ba.batch_name && activeStudentsByAdm.has(sa.student_id)
    );

    let batchRotated = 0;
    if (batchExistingAllotments.length > 0) {
      batchExistingAllotments.forEach((sa, idx) => {
        const currentIdx = eligibleFaculties.indexOf(sa.faculty_id);
        const fromId = sa.faculty_id;
        const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % eligibleFaculties.length : idx % eligibleFaculties.length;
        const toId = eligibleFaculties[nextIdx];
        if (toId && toId !== fromId) {
          sa.faculty_id = toId;
          sa.rotation_cycle = Number(sa.rotation_cycle || 0) + 1;
          sa.assigned_at = nowIso;
          const st = activeStudentsByAdm.get(sa.student_id);
          appendFacultyAllotmentHistory({
            event_type: mode,
            batch_name: ba.batch_name,
            student_id: sa.student_id,
            student_name: st?.user_name || st?.student_name || sa.student_id,
            from_faculty_id: fromId,
            from_faculty_name: facultyNameById.get(fromId) || fromId,
            to_faculty_id: toId,
            to_faculty_name: facultyNameById.get(toId) || toId,
            details: `${mode === 'AUTO_ROTATION' ? 'Auto' : 'Manual'} rotation moved student #${sa.student_id} from ${facultyNameById.get(fromId) || fromId} to ${facultyNameById.get(toId) || toId}`,
            performed_by: performedBy,
          });
          rotatedCount += 1;
          batchRotated += 1;
        }
      });
    } else {
      const batchActiveStudents = serverState.students.filter(
        (s) => !s.deleted_at && s.status !== 'DEACTIVE' && s.batch_name === ba.batch_name
      );
      batchActiveStudents.forEach((st, idx) => {
        const toId = eligibleFaculties[idx % eligibleFaculties.length];
        serverState.studentAllotments!.push({
          id: `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
          batch_name: ba.batch_name,
          student_id: st.admission_no,
          faculty_id: toId,
          rotation_cycle: 1,
          assigned_at: nowIso,
        });
        appendFacultyAllotmentHistory({
          event_type: mode,
          batch_name: ba.batch_name,
          student_id: st.admission_no,
          student_name: st.user_name || st.student_name || st.admission_no,
          to_faculty_id: toId,
          to_faculty_name: facultyNameById.get(toId) || toId,
          details: `Initial rotation round allotted student #${st.admission_no} to ${facultyNameById.get(toId) || toId}`,
          performed_by: performedBy,
        });
        rotatedCount += 1;
        batchRotated += 1;
      });
    }
    if (batchRotated > 0) {
      batchesRotated.push(ba.batch_name);
    }
  });

  const freq = Number(serverState.autoRotationConfig?.frequency_months) === 2 ? 2 : 1;
  serverState.autoRotationConfig = {
    enabled: Boolean(serverState.autoRotationConfig?.enabled),
    frequency_months: freq,
    last_rotated_date: todayIST,
    next_rotation_date: addMonthsIST(todayIST, freq),
  };

  return { rotatedCount, batchesRotated };
}

async function ensureFacultyAutoRotationIfDue(): Promise<boolean> {
  ensureFacultyStructures();
  const cfg = serverState.autoRotationConfig!;
  if (!cfg.enabled || !cfg.next_rotation_date) return false;
  const todayIST = getISTCalendarDate();
  if (todayIST < cfg.next_rotation_date) return false;
  const res = executeServerFacultyRotation('AUTO_ROTATION', 'CRM Auto-Rotation Scheduler');
  const freq = Number(cfg.frequency_months) === 2 ? 2 : 1;
  serverState.autoRotationConfig!.next_rotation_date = addMonthsIST(todayIST, freq);
  if (res.rotatedCount > 0) {
    appendAudit({
      user_name: 'CRM Auto-Rotation Scheduler',
      user_role: 'SYSTEM',
      action: 'ASSIGNMENT',
      entity: 'FacultyRotation',
      entity_id: `rot-${todayIST}`,
      meta: res,
    });
  }
  broadcastStateChanged('FACULTY_ROTATION_TRIGGER', 'system-scheduler', []);
  await flushPostgresPersistence();
  return res.rotatedCount > 0;
}

function buildRoleScopedState(user: any) {
  ensureFacultyStructures();
  const safeNotifications = Array.isArray(serverState.notifications) ? serverState.notifications : [];
  const safeActivityLogs = Array.isArray(serverState.activityAuditLogs) ? serverState.activityAuditLogs : [];
  const safeSharedFiles = Array.isArray(serverState.auditSharedFiles) ? serverState.auditSharedFiles : [];
  const safeCancelledCalls = Array.isArray(serverState.cancelledCalls) ? serverState.cancelledCalls : [];
  const safeAdmissionOverrides = Array.isArray(serverState.admissionOverrides) ? serverState.admissionOverrides : [];
  const safeStudentChangeHistory = Array.isArray(serverState.studentChangeHistory) ? serverState.studentChangeHistory : [];
  const safeFacultyNotes = Array.isArray(serverState.facultyNotes) ? serverState.facultyNotes : [];
  const safeBatchAllotments = Array.isArray(serverState.batchAllotments) ? serverState.batchAllotments : [];
  const safeStudentAllotments = Array.isArray(serverState.studentAllotments) ? serverState.studentAllotments : [];
  const safeFacultyHistory = Array.isArray(serverState.facultyAllotmentHistory) ? serverState.facultyAllotmentHistory : [];

  if (user.role === 'SUPER_ADMIN') {
    return {
      version: serverState.version,
      serverTime: new Date().toISOString(),
      users: serverState.users.map(sanitizeUserForClient),
      sessions: serverState.sessions,
      activeSessionId: serverState.activeSessionId,
      settings: {
        ...serverState.settings,
        notification_rules: {
          ...DEFAULT_NOTIFICATION_RULES,
          ...(serverState.settings?.notification_rules || {}),
        },
        exam_rules: {
          ...DEFAULT_EXAM_RULES,
          ...(serverState.settings?.exam_rules || {}),
        },
        call_quality_rules: getMergedQualityRules(serverState.settings?.call_quality_rules),
      },
      students: serverState.students,
      callLogs: serverState.callLogs,
      campaigns: serverState.campaigns,
      campaignAssignments: serverState.campaignAssignments,
      externalLeads: serverState.externalLeads,
      exams: serverState.exams,
      examDefinitions: serverState.examDefinitions || [],
      examScores: serverState.examScores || [],
      examCallFollowups: serverState.examCallFollowups || [],
      attendance: serverState.attendance,
      attendanceSessions: serverState.attendanceSessions || [],
      attendanceLogs: serverState.attendanceLogs || [],
      attendanceOverrides: serverState.attendanceOverrides || [],
      uploadBatches: serverState.uploadBatches,
      auditLogs: serverState.auditLogs.slice(0, 500),
      activityAuditLogs: safeActivityLogs.slice(0, 2000),
      auditSharedFiles: safeSharedFiles.slice(0, 500),
      notifications: safeNotifications.slice(0, 1000),
      cancelledCalls: safeCancelledCalls.slice(0, 1000),
      admissionOverrides: safeAdmissionOverrides,
      studentChangeHistory: safeStudentChangeHistory,
      facultyNotes: safeFacultyNotes,
      batchAllotments: safeBatchAllotments,
      studentAllotments: safeStudentAllotments,
      facultyAllotmentHistory: safeFacultyHistory.slice(0, 1000),
      autoRotationConfig: serverState.autoRotationConfig || { enabled: true, frequency_months: 1 },
    };
  }

  if (user.role === 'FACULTY') {
    // Strictly scoped FACULTY portal:
    // - Only students in batches allotted to this faculty (active students only, phones ALWAYS Hidden outside call popup)
    // - Faculty Notes visible to Admin and Faculty only (scoped to assigned batches / allotted students)
    // - No mentor remarks, no quality flags, no admin audit/settings/upload internals
    const assignedBatchAllotments = safeBatchAllotments.filter(
      (ba) => Array.isArray(ba.faculty_ids) && ba.faculty_ids.includes(user.id)
    );
    const assignedBatchSet = new Set(assignedBatchAllotments.map((ba) => ba.batch_name));

    const facultyStudents = serverState.students
      .filter((s) => !s.deleted_at && s.status !== 'DEACTIVE' && assignedBatchSet.has(s.batch_name))
      .map((s) => {
        const { govt_id_encrypted, govt_id_last4, ...rest } = s;
        return {
          ...rest,
          student_mobile: 'Hidden',
          whatsapp_number: '',
        };
      });
    const visibleAdmissionNos = new Set(facultyStudents.map((s) => s.admission_no));

    const facultyOwnCalls = serverState.callLogs
      .filter((c) => c.mentor_id === user.id && visibleAdmissionNos.has(c.student_id))
      .map((c) => {
        const {
          is_suspicious: _isSuspicious,
          suspicious_reason: _suspiciousReason,
          quality_flags: _qf,
          quality_flag_reasons: _qfr,
          ...rest
        } = c;
        return rest;
      });

    const realExamDefinitions = (serverState.examDefinitions || []).filter((ed) => !ed.isDemo);
    const realExamDefIds = new Set(realExamDefinitions.map((ed) => ed.id));
    const { call_quality_rules: _cqr, ...safeSettingsForFaculty } = serverState.settings || ({} as any);

    const visibleFacultyUsers = serverState.users
      .filter((u) => u.id === user.id || u.role === 'FACULTY')
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.id === user.id ? u.email : '',
        role: u.role,
        department: u.department,
        daily_call_goal: u.daily_call_goal || 0,
        status: u.status || 'ACTIVE',
      }));

    return {
      version: serverState.version,
      serverTime: new Date().toISOString(),
      users: visibleFacultyUsers,
      sessions: serverState.sessions,
      activeSessionId: serverState.activeSessionId,
      settings: {
        ...safeSettingsForFaculty,
        notification_rules: {
          ...DEFAULT_NOTIFICATION_RULES,
          ...(serverState.settings?.notification_rules || {}),
        },
        exam_rules: {
          ...DEFAULT_EXAM_RULES,
          ...(serverState.settings?.exam_rules || {}),
        },
      },
      students: facultyStudents,
      callLogs: facultyOwnCalls,
      campaigns: [],
      campaignAssignments: [],
      externalLeads: [],
      exams: serverState.exams.filter((e) => visibleAdmissionNos.has(e.student_id)),
      examDefinitions: realExamDefinitions,
      examScores: (serverState.examScores || []).filter(
        (sc) => realExamDefIds.has(sc.examId) && visibleAdmissionNos.has(sc.studentId)
      ),
      examCallFollowups: [],
      attendance: serverState.attendance.filter((a) => visibleAdmissionNos.has(a.student_id)),
      attendanceSessions: (serverState.attendanceSessions || []).filter((s) =>
        assignedBatchSet.has(s.batch) || facultyStudents.some((st) => st.course_name === s.course)
      ),
      attendanceLogs: (serverState.attendanceLogs || []).filter(
        (l) => l.matchedStudentAdmissionNo && visibleAdmissionNos.has(l.matchedStudentAdmissionNo)
      ),
      attendanceOverrides: [],
      uploadBatches: [],
      auditLogs: [],
      activityAuditLogs: [],
      auditSharedFiles: safeSharedFiles
        .filter((f) => !f.deletedAt && (f.recipientId === user.id || f.sharedById === user.id))
        .slice(0, 100),
      notifications: safeNotifications.filter((n) => n.mentor_id === user.id).slice(0, 300),
      cancelledCalls: [],
      admissionOverrides: [],
      studentChangeHistory: [],
      facultyNotes: safeFacultyNotes.filter((n) => visibleAdmissionNos.has(n.student_id)),
      batchAllotments: assignedBatchAllotments,
      studentAllotments: safeStudentAllotments.filter((sa) => assignedBatchSet.has(sa.batch_name)),
      facultyAllotmentHistory: [],
      autoRotationConfig: serverState.autoRotationConfig || { enabled: true, frequency_months: 1 },
    };
  }

  // Strict MENTOR RBAC scoping + phone hiding outside calling popup + remark privacy + zero audit flags
  // Enforced directly inside server payload: today's calls ONLY, ZERO remarks, ZERO quality flags,
  // ZERO admission info, ZERO cancelled calls log, non-demo academic data only, ACTIVE students only.
  const todayIST = getISTCalendarDate();
  const activeSessionObj = (serverState.sessions || []).find((s) => s.id === serverState.activeSessionId);
  const deactiveAdmSet = new Set(
    serverState.students
      .filter((s) => !s.deleted_at && s.status === 'DEACTIVE')
      .map((s) => s.admission_no)
  );
  const mentorAssignments = serverState.campaignAssignments.filter(
    (a) => a.mentor_id === user.id && !deactiveAdmSet.has(a.student_id)
  );
  const assignedStudentIds = new Set(mentorAssignments.map((a) => a.student_id));
  const examAssignedStudentIds = new Set(
    (serverState.examCallFollowups || [])
      .filter((f) => f.assignedMentorId === user.id && !deactiveAdmSet.has(f.studentId))
      .map((f) => f.studentId)
  );

  const mentorStudents = serverState.students
    .filter(
      (s) =>
        !s.deleted_at &&
        s.status !== 'DEACTIVE' &&
        (s.mentor_id === user.id || assignedStudentIds.has(s.admission_no) || examAssignedStudentIds.has(s.admission_no))
    )
    .map((s) => {
      const { govt_id_encrypted, govt_id_last4, ...rest } = s;
      return {
        ...rest,
        student_mobile: 'Hidden',
        whatsapp_number: '',
      };
    });

  const visibleAdmissionNos = new Set(mentorStudents.map((s) => s.admission_no));

  // Strictly today IST calls by this mentor ONLY — strip ALL remarks, activities, and flags
  const mentorTodayCalls = serverState.callLogs
    .filter((c) => c.mentor_id === user.id && c.calendar_date === todayIST)
    .map((c) => {
      const {
        is_suspicious: _isSuspicious,
        suspicious_reason: _suspiciousReason,
        latency_seconds: _latency,
        quality_flags: _qf,
        quality_flag_reasons: _qfr,
        quality_review_status: _qrs,
        quality_review_note: _qrn,
        quality_reviewed_by: _qrb,
        quality_reviewed_at: _qra,
        activities: _acts,
        original_remark: _origRem,
        ...rest
      } = c;
      const sanitizedAttempts = Array.isArray(c.attempts)
        ? c.attempts.map((att: any) => {
            const {
              remark_text: _rt,
              quality_flags: _aqf,
              quality_flag_reasons: _aqfr,
              ...attRest
            } = att;
            return attRest;
          })
        : undefined;
      return {
        ...rest,
        remark: '',
        attempts: sanitizedAttempts,
      };
    });

  // Compute monthly coverage, yearly connects (out of 7), and due/overdue follow-ups server-side
  // without exposing historical call logs or remarks to the mentor client.
  const coverageResult = consolidateMentorStudents(
    user.id,
    serverState.students,
    serverState.callLogs,
    todayIST,
    activeSessionObj?.name || '2026-27'
  );
  const mentorDueFollowups = computeMentorDueFollowups(
    user.id,
    serverState.students,
    serverState.externalLeads,
    serverState.callLogs,
    todayIST
  );

  // Exclude demo exam definitions & demo scores for Mentor Portal
  const realExamDefinitions = (serverState.examDefinitions || []).filter((ed) => !ed.isDemo);
  const realExamDefIds = new Set(realExamDefinitions.map((ed) => ed.id));

  // Scrub settings so mentor never sees quality rules thresholds/phrases
  const { call_quality_rules: _cqr, ...safeSettingsForMentor } = serverState.settings || ({} as any);

  return {
    version: serverState.version,
    serverTime: new Date().toISOString(),
    users: [sanitizeUserForClient(user)],
    sessions: serverState.sessions,
    activeSessionId: serverState.activeSessionId,
    settings: {
      ...safeSettingsForMentor,
      notification_rules: {
        ...DEFAULT_NOTIFICATION_RULES,
        ...(serverState.settings?.notification_rules || {}),
      },
      exam_rules: {
        ...DEFAULT_EXAM_RULES,
        ...(serverState.settings?.exam_rules || {}),
      },
    },
    students: mentorStudents,
    callLogs: mentorTodayCalls,
    campaigns: serverState.campaigns.filter((c) => c.status !== 'DELETED'),
    campaignAssignments: mentorAssignments,
    externalLeads: serverState.externalLeads
      .filter((l) => l.assigned_to === user.id)
      .map((l) => {
        const { last_remark: _lr, source_remarks: _sr, notes: _notes, ...leadRest } = l;
        return {
          ...leadRest,
          mobile: 'Hidden',
          alternate_mobile: undefined,
        };
      }),
    exams: serverState.exams.filter((e) => visibleAdmissionNos.has(e.student_id)),
    examDefinitions: realExamDefinitions,
    examScores: (serverState.examScores || []).filter(
      (sc) => realExamDefIds.has(sc.examId) && visibleAdmissionNos.has(sc.studentId)
    ),
    examCallFollowups: (serverState.examCallFollowups || []).filter(
      (f) => f.assignedMentorId === user.id || visibleAdmissionNos.has(f.studentId)
    ),
    attendance: serverState.attendance.filter((a) => visibleAdmissionNos.has(a.student_id)),
    attendanceSessions: (serverState.attendanceSessions || []).filter((s) =>
      mentorStudents.some((st) => st.batch_name === s.batch || st.course_name === s.course)
    ),
    attendanceLogs: (serverState.attendanceLogs || []).filter(
      (l) => l.matchedStudentAdmissionNo && visibleAdmissionNos.has(l.matchedStudentAdmissionNo)
    ),
    attendanceOverrides: [],
    uploadBatches: [],
    auditLogs: [],
    activityAuditLogs: [],
    auditSharedFiles: safeSharedFiles
      .filter((f) => !f.deletedAt && (f.recipientId === user.id || f.sharedById === user.id))
      .slice(0, 100),
    notifications: safeNotifications.filter((n) => n.mentor_id === user.id).slice(0, 300),
    cancelledCalls: [],
    admissionOverrides: [],
    studentChangeHistory: [],
    facultyNotes: [],
    batchAllotments: [],
    studentAllotments: [],
    facultyAllotmentHistory: [],
    mentorCoverageByStudent: coverageResult.coverageByKey,
    mentorDueFollowups,
  };
}

function getNotificationRules(): NotificationRulesConfig {
  return {
    ...DEFAULT_NOTIFICATION_RULES,
    ...(serverState.settings?.notification_rules || {}),
  };
}

function parseISTDateTimeMs(dateStr: string, timeStr: string = '10:00'): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  let hhmm = '10:00';
  const raw = String(timeStr || '').trim().toUpperCase();
  const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (m12) {
    let h = parseInt(m12[1], 10);
    const min = m12[2];
    if (m12[3] === 'PM' && h < 12) h += 12;
    if (m12[3] === 'AM' && h === 12) h = 0;
    hhmm = `${String(h).padStart(2, '0')}:${min}`;
  } else {
    const m24 = raw.match(/^(\d{1,2}):(\d{2})/);
    if (m24) {
      hhmm = `${m24[1].padStart(2, '0')}:${m24[2]}`;
    }
  }
  const ts = Date.parse(`${dateStr}T${hhmm}:00+05:30`);
  return Number.isNaN(ts) ? null : ts;
}

function addNotificationIfUnique(item: any): boolean {
  if (!Array.isArray(serverState.notifications)) {
    serverState.notifications = [];
  }
  if (item.dedupe_key && serverState.notifications.some((n) => n.dedupe_key === item.dedupe_key)) {
    return false;
  }
  serverState.notifications.unshift(item);
  if (serverState.notifications.length > 5000) {
    serverState.notifications = serverState.notifications.slice(0, 5000);
  }
  return true;
}

async function runAutomaticNotificationScheduler(nowMs: number = Date.now()): Promise<{
  createdCount: number;
  affectedMentorIds: string[];
}> {
  if (!Array.isArray(serverState.notifications)) {
    serverState.notifications = [];
  }
  const rules = getNotificationRules();
  const todayIST = getISTCalendarDate(new Date(nowMs));
  const nowIso = new Date(nowMs).toISOString();
  const usersById = new Map<string, any>();
  serverState.users.forEach((u) => usersById.set(u.id, u));
  const studentsByAdm = new Map<string, any>();
  serverState.students.forEach((s) => {
    if (!s.deleted_at) studentsByAdm.set(s.admission_no, s);
  });

  const createdNotifications: any[] = [];
  const affectedMentors = new Set<string>();
  const suppressionMs = Math.max(1, Number(rules.repeat_suppression_hours || 12)) * 3600 * 1000;
  const suppressionBucket = Math.floor(nowMs / suppressionMs);

  // 1. Callback Due-Soon & Overdue Alerts
  for (const call of serverState.callLogs) {
    if (!call.follow_up_date) continue;
    if (call.follow_up_status === 'COMPLETED' || call.follow_up_status === 'CLEARED') continue;
    const mentor = usersById.get(call.mentor_id);
    if (!mentor || mentor.status === 'INACTIVE') continue;

    const cbMs = parseISTDateTimeMs(call.follow_up_date, call.follow_up_time || '10:00');
    if (cbMs === null) continue;
    const diffMinutes = (cbMs - nowMs) / (60 * 1000);
    const st = studentsByAdm.get(call.student_id);
    const targetName = st?.user_name || `Student #${call.student_id}`;
    const batchOrSource = st?.batch_name || 'Assigned List';

    if (rules.auto_callback_due_soon_enabled && diffMinutes >= 0 && diffMinutes <= rules.callback_due_soon_minutes) {
      const dedupeKey = `auto:cb_soon:${call.mentor_id}:${call.id}:${call.follow_up_date}_${call.follow_up_time || '10:00'}`;
      const inserted = addNotificationIfUnique({
        id: `notif-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'AUTO_CALLBACK_DUE_SOON',
        channel: 'CRM',
        mentor_id: call.mentor_id,
        mentor_name: mentor.name,
        title: `Callback Due Soon · ${targetName}`,
        message: `Scheduled callback with ${targetName} (#${call.student_id}) at ${call.follow_up_date} ${call.follow_up_time || '10:00'} IST.`,
        entity_type: 'CALLBACK',
        entity_id: call.id,
        student_id: call.student_id,
        student_name: targetName,
        batch_or_source: batchOrSource,
        due_at: `${call.follow_up_date} ${call.follow_up_time || '10:00'}`,
        dedupe_key: dedupeKey,
        is_auto: true,
        created_by: 'CRM Auto-Scheduler',
        created_by_role: 'SYSTEM',
        created_at: nowIso,
        read_at: null,
        status: 'UNREAD',
      });
      if (inserted) {
        createdNotifications.push(serverState.notifications[0]);
        affectedMentors.add(call.mentor_id);
      }
    } else if (rules.auto_callback_overdue_enabled && diffMinutes < 0) {
      const dedupeKey = `auto:cb_overdue:${call.mentor_id}:${call.id}:${todayIST}`;
      const inserted = addNotificationIfUnique({
        id: `notif-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'AUTO_CALLBACK_OVERDUE',
        channel: 'CRM',
        mentor_id: call.mentor_id,
        mentor_name: mentor.name,
        title: `Overdue Callback · ${targetName}`,
        message: `Callback scheduled for ${call.follow_up_date} ${call.follow_up_time || '10:00'} IST with ${targetName} (#${call.student_id}) is overdue.`,
        entity_type: 'CALLBACK',
        entity_id: call.id,
        student_id: call.student_id,
        student_name: targetName,
        batch_or_source: batchOrSource,
        due_at: `${call.follow_up_date} ${call.follow_up_time || '10:00'}`,
        dedupe_key: dedupeKey,
        is_auto: true,
        created_by: 'CRM Auto-Scheduler',
        created_by_role: 'SYSTEM',
        created_at: nowIso,
        read_at: null,
        status: 'UNREAD',
      });
      if (inserted) {
        createdNotifications.push(serverState.notifications[0]);
        affectedMentors.add(call.mentor_id);
      }
    }
  }

  // 2. Overdue Pending Calls Rule (Task or Assigned Lead pending >= pending_after_hours)
  if (rules.auto_pending_enabled) {
    const thresholdMs = Math.max(1, Number(rules.pending_after_hours || 24)) * 3600 * 1000;
    const pendingByMentor = new Map<string, { count: number; sampleNames: string[]; firstTaskId: string; firstStudentId: string; firstBatch: string }>();

    for (const task of serverState.campaignAssignments) {
      if (task.completion_status === 'COMPLETED' || task.completion_status === 'CANCELLED') continue;
      const mentor = usersById.get(task.mentor_id);
      if (!mentor || mentor.status === 'INACTIVE') continue;
      const assignedMs = parseISTDateTimeMs(String(task.assigned_date || '').slice(0, 10), '09:00');
      if (assignedMs === null || nowMs - assignedMs < thresholdMs) continue;

      const st = studentsByAdm.get(task.student_id);
      const name = st?.user_name || `Student #${task.student_id}`;
      const batch = st?.batch_name || task.campaign_title || 'Assigned Calls';
      let bucket = pendingByMentor.get(task.mentor_id);
      if (!bucket) {
        bucket = { count: 0, sampleNames: [], firstTaskId: task.id, firstStudentId: task.student_id, firstBatch: batch };
        pendingByMentor.set(task.mentor_id, bucket);
      }
      bucket.count += 1;
      if (bucket.sampleNames.length < 3) bucket.sampleNames.push(name);
    }

    for (const lead of serverState.externalLeads) {
      if (!lead.assigned_to || lead.status === 'CONVERTED' || lead.status === 'DROPPED') continue;
      const mentor = usersById.get(lead.assigned_to);
      if (!mentor || mentor.status === 'INACTIVE') continue;
      const assignedDateStr = String(lead.assigned_date || lead.created_at || '').slice(0, 10);
      const assignedMs = parseISTDateTimeMs(assignedDateStr, '09:00');
      if (assignedMs === null || nowMs - assignedMs < thresholdMs) continue;

      let bucket = pendingByMentor.get(lead.assigned_to);
      if (!bucket) {
        bucket = {
          count: 0,
          sampleNames: [],
          firstTaskId: lead.id,
          firstStudentId: lead.id,
          firstBatch: lead.source_list || 'Lead Pool',
        };
        pendingByMentor.set(lead.assigned_to, bucket);
      }
      bucket.count += 1;
      if (bucket.sampleNames.length < 3) bucket.sampleNames.push(lead.name);
    }

    pendingByMentor.forEach((info, mentorId) => {
      const mentor = usersById.get(mentorId);
      if (!mentor) return;
      const dedupeKey = `auto:pending_summary:${mentorId}:${suppressionBucket}`;
      const inserted = addNotificationIfUnique({
        id: `notif-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'AUTO_PENDING_REMINDER',
        channel: 'CRM',
        mentor_id: mentorId,
        mentor_name: mentor.name,
        title: `${info.count} Pending Calls Exceeded ${rules.pending_after_hours}h Window`,
        message: `You have ${info.count} pending assigned calls (${info.sampleNames.join(', ')}${info.count > info.sampleNames.length ? ', ...' : ''}). Please complete follow-ups in CRM.`,
        entity_type: 'CAMPAIGN_TASK',
        entity_id: info.firstTaskId,
        student_id: info.firstStudentId,
        student_name: info.sampleNames[0] || 'Pending Calls',
        batch_or_source: info.firstBatch,
        dedupe_key: dedupeKey,
        is_auto: true,
        created_by: 'CRM Auto-Scheduler',
        created_by_role: 'SYSTEM',
        created_at: nowIso,
        read_at: null,
        status: 'UNREAD',
      });
      if (inserted) {
        createdNotifications.push(serverState.notifications[0]);
        affectedMentors.add(mentorId);
      }
    });
  }

  if (createdNotifications.length > 0) {
    appendAudit({
      user_name: 'CRM Auto-Scheduler',
      user_role: 'SYSTEM',
      action: 'NOTIFICATION_SENT',
      entity: 'CrmNotification',
      entity_id: `auto-batch-${createdNotifications.length}`,
      meta: { count: createdNotifications.length, mentors: Array.from(affectedMentors) },
    });
    broadcastStateChanged('NOTIFICATION_AUTO_RUN', 'system-scheduler', Array.from(affectedMentors));
    await flushPostgresPersistence();
  }

  return {
    createdCount: createdNotifications.length,
    affectedMentorIds: Array.from(affectedMentors),
  };
}

// ---------------------------------------------------------------------------
// Express + WebSocket Server
// ---------------------------------------------------------------------------
interface AuthedRequest extends Request {
  authUser?: any;
  sessionId?: string;
  impersonatedBy?: {
    userId: string;
    name: string;
    sid?: string;
  };
}

const wsClients = new Set<{ ws: WebSocket; userId: string; role: string }>();

const ACTION_DIRTY_SECTIONS: Record<string, StateSection[]> = {
  USER_ADD: ['meta', 'users', 'students', 'auditLogs', 'activityAuditLogs'],
  USER_UPDATE: ['meta', 'users', 'students', 'auditLogs', 'activityAuditLogs'],
  USERS_BULK_IMPORT: ['meta', 'users', 'students', 'auditLogs', 'activityAuditLogs'],
  USER_DELETE: ['meta', 'users', 'auditLogs', 'activityAuditLogs'],
  CALL_SUBMIT: ['meta', 'callLogs', 'students', 'campaignAssignments', 'externalLeads', 'auditLogs', 'activityAuditLogs'],
  CALL_INBOUND_OVERRIDE: ['meta', 'callLogs', 'students', 'campaignAssignments', 'externalLeads', 'auditLogs', 'activityAuditLogs'],
  CAMPAIGN_CREATE: ['meta', 'campaigns', 'auditLogs', 'activityAuditLogs'],
  CAMPAIGN_UPDATE: ['meta', 'campaigns', 'auditLogs', 'activityAuditLogs'],
  CAMPAIGN_DELETE: ['meta', 'campaigns', 'auditLogs', 'activityAuditLogs'],
  BULK_ASSIGN: ['meta', 'campaignAssignments', 'auditLogs', 'activityAuditLogs'],
  LEADS_ASSIGN: ['meta', 'externalLeads', 'auditLogs', 'activityAuditLogs'],
  LEADS_ADD_BATCH: ['meta', 'externalLeads', 'auditLogs', 'activityAuditLogs'],
  ADMISSIONS_REGISTER: [
    'meta',
    'students',
    'callLogs',
    'campaigns',
    'campaignAssignments',
    'attendance',
    'attendanceSessions',
    'attendanceLogs',
    'exams',
    'examDefinitions',
    'examScores',
    'examCallFollowups',
    'auditLogs',
    'activityAuditLogs',
  ],
  STUDENT_CHANGE_BATCH: ['meta', 'students', 'studentChangeHistory', 'auditLogs', 'activityAuditLogs'],
  STUDENT_STATUS_UPDATE: ['meta', 'students', 'studentChangeHistory', 'auditLogs', 'activityAuditLogs'],
  BATCH_STATUS_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  EXAMS_ADD: ['meta', 'exams', 'auditLogs', 'activityAuditLogs'],
  EXAM_DEF_UPSERT: ['meta', 'examDefinitions', 'auditLogs', 'activityAuditLogs'],
  EXAM_DEF_DELETE: ['meta', 'examDefinitions', 'examScores', 'examCallFollowups', 'auditLogs', 'activityAuditLogs'],
  EXAM_SCORES_IMPORT: ['meta', 'examScores', 'exams', 'auditLogs', 'activityAuditLogs'],
  EXAM_CALL_UPDATE: ['meta', 'examCallFollowups', 'auditLogs', 'activityAuditLogs'],
  EXAM_RULES_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  EXAM_BACKUP_RESTORE: ['meta', 'examDefinitions', 'examScores', 'examCallFollowups', 'auditLogs', 'activityAuditLogs'],
  ATTENDANCE_ADD: ['meta', 'attendance', 'auditLogs', 'activityAuditLogs'],
  ATTENDANCE_SESSION_UPSERT: ['meta', 'attendanceSessions', 'auditLogs', 'activityAuditLogs'],
  ATTENDANCE_SESSION_DELETE: ['meta', 'attendanceSessions', 'attendanceLogs', 'auditLogs', 'activityAuditLogs'],
  ATTENDANCE_LOG_UPSERT: ['meta', 'attendanceLogs', 'attendance', 'auditLogs'],
  ATTENDANCE_LOG_VERIFY: ['meta', 'attendanceLogs', 'attendance', 'auditLogs', 'activityAuditLogs'],
  ATTENDANCE_OVERRIDE_APPLY: ['meta', 'attendanceLogs', 'attendanceOverrides', 'attendance', 'auditLogs', 'activityAuditLogs'],
  BATCH_RECORD: ['meta', 'uploadBatches', 'auditLogs', 'activityAuditLogs'],
  BATCH_ROLLBACK: ['meta', 'uploadBatches', 'students', 'exams', 'attendance', 'externalLeads', 'auditLogs', 'activityAuditLogs'],
  SETTINGS_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  SESSION_SET: ['meta', 'auditLogs', 'activityAuditLogs'],
  SESSION_ADD: ['meta', 'auditLogs', 'activityAuditLogs'],
  SECURITY_ALERT: ['meta', 'auditLogs', 'activityAuditLogs'],
  AUDIT_CLIENT_EVENT: ['meta', 'activityAuditLogs'],
  AUDIT_FILE_SHARE: ['meta', 'activityAuditLogs', 'auditSharedFiles'],
  AUDIT_FILE_DOWNLOAD: ['meta', 'activityAuditLogs', 'auditSharedFiles'],
  AUDIT_FILE_REPLACE: ['meta', 'activityAuditLogs', 'auditSharedFiles'],
  AUDIT_FILE_DELETE: ['meta', 'activityAuditLogs', 'auditSharedFiles'],
  NOTIFICATION_SEND_MANUAL: ['meta', 'notifications', 'auditLogs'],
  NOTIFICATION_MARK_READ: ['meta', 'notifications'],
  NOTIFICATION_MARK_ALL_READ: ['meta', 'notifications'],
  NOTIFICATION_RULES_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  NOTIFICATION_AUTO_RUN: ['meta', 'notifications', 'auditLogs'],
  CALL_CANCELLED: ['meta', 'cancelledCalls', 'auditLogs'],
  QUALITY_REVIEW_UPDATE: ['meta', 'callLogs', 'students', 'auditLogs', 'activityAuditLogs'],
  QUALITY_RULES_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  ADMISSION_OVERRIDE_UPDATE: ['meta', 'admissionOverrides', 'auditLogs', 'activityAuditLogs'],
  FACULTY_NOTE_ADD: ['meta', 'facultyNotes', 'auditLogs', 'activityAuditLogs'],
  FACULTY_NOTE_EDIT: ['meta', 'facultyNotes', 'auditLogs', 'activityAuditLogs'],
  FACULTY_NOTE_DELETE: ['meta', 'facultyNotes', 'auditLogs', 'activityAuditLogs'],
  BATCH_FACULTY_ALLOTMENT_SET: ['meta', 'batchAllotments', 'studentAllotments', 'facultyAllotmentHistory', 'auditLogs', 'activityAuditLogs'],
  STUDENT_FACULTY_ALLOTMENT_SET: ['meta', 'batchAllotments', 'studentAllotments', 'facultyAllotmentHistory', 'auditLogs', 'activityAuditLogs'],
  FACULTY_ROTATION_CONFIG_UPDATE: ['meta', 'auditLogs', 'activityAuditLogs'],
  FACULTY_ROTATION_TRIGGER: ['meta', 'studentAllotments', 'facultyAllotmentHistory', 'auditLogs', 'activityAuditLogs'],
  STATE_RESTORED: ALL_SECTIONS,
};

function broadcastStateChanged(action: string, actorId: string, affectedMentorIds?: string[]) {
  serverState.version += 1;
  saveServerState(serverState, ACTION_DIRTY_SECTIONS[action] || ALL_SECTIONS);

  const payload = JSON.stringify({
    type: 'CRM_STATE_CHANGED',
    version: serverState.version,
    action,
    actorId,
    timestamp: new Date().toISOString(),
  });

  wsClients.forEach((client) => {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.role === 'SUPER_ADMIN') {
      client.ws.send(payload);
      return;
    }
    if (
      !affectedMentorIds ||
      affectedMentorIds.length === 0 ||
      affectedMentorIds.includes(client.userId)
    ) {
      client.ws.send(payload);
    }
  });
}

let cloudInitPromise: Promise<void> | null = null;

async function startServer() {
  cloudInitPromise = initCloudPersistence().catch((err) => {
    pgInitError = formatSafePgErrorMessage(err);
    console.log('[Narayana CRM] Persistence mode: LOCAL_JSON (cloud sync pending valid DATABASE_URL).');
  });

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use('/api', async (req, _res, next) => {
    if (req.path !== '/health' && cloudInitPromise) {
      await cloudInitPromise;
    }
    next();
  });

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const decoded = verifyToken(token);
    if (!decoded) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const user = serverState.users.find((u) => u.id === decoded.userId);
    if (!user || user.status === 'INACTIVE') {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }
    req.authUser = user;
    req.sessionId = decoded.sid;
    req.impersonatedBy = decoded.impersonatedBy;
    next();
  };

  const handleHealthCheck = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }

    const pingDb = req.query.ping === 'db' || req.query.db === '1';
    let neonReachable: boolean | null = null;
    let dbLatencyMs: number | null = null;

    if (pingDb && pgPool) {
      const t0 = Date.now();
      try {
        await pgPool.query('SELECT 1');
        neonReachable = true;
        dbLatencyMs = Date.now() - t0;
      } catch {
        neonReachable = false;
        dbLatencyMs = Date.now() - t0;
      }
    }

    res.status(200).json({
      ok: true,
      uptimeRobotReady: true,
      uptimeSeconds: Math.floor(process.uptime()),
      appVersion: APP_VERSION,
      version: serverState.version,
      persistenceMode: pgPool ? 'POSTGRESQL_CLOUD' : 'LOCAL_JSON',
      dbError: pgInitError,
      neonReachable,
      dbLatencyMs,
      hostEnvironment: process.env.RENDER ? 'RENDER' : 'AI_STUDIO_OR_LOCAL',
      githubSyncConfigured: Boolean(getGitHubSyncConfig()),
      lastGithubSyncStatus,
      time: new Date().toISOString(),
    });
  };

  app.all('/api/health', (req, res) => {
    void handleHealthCheck(req, res);
  });

  app.all('/healthz', (req, res) => {
    void handleHealthCheck(req, res);
  });

  app.post('/api/admin/sync-now', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    await syncExternalChangesFromPostgres();
    if (!process.env.RENDER) {
      syncStateUsersToDefaultUsersFile(serverState);
    }
    const ghResult = await syncDefaultUsersToGitHubIfConfigured(serverState);
    res.json({
      ok: true,
      appVersion: APP_VERSION,
      version: serverState.version,
      usersCount: serverState.users.length,
      persistenceMode: pgPool ? 'POSTGRESQL_CLOUD' : 'LOCAL_JSON',
      dbError: pgInitError,
      hostEnvironment: process.env.RENDER ? 'RENDER' : 'AI_STUDIO_OR_LOCAL',
      githubSyncConfigured: Boolean(getGitHubSyncConfig()),
      lastGithubSyncStatus: ghResult,
    });
  });

  app.get('/api/admin/backup-state', requireAuth, (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    res.json({
      exportedAt: new Date().toISOString(),
      persistenceMode: pgPool ? 'POSTGRESQL_CLOUD' : 'LOCAL_JSON',
      state: serverState,
    });
  });

  app.get('/api/admin/export-default-users', requireAuth, (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    res.json(serverState.users.map(buildCleanDefaultUserRecord));
  });

  app.post('/api/admin/restore-state', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const incoming = req.body?.state || req.body;
    if (!incoming || !Array.isArray(incoming.users) || !Array.isArray(incoming.students)) {
      res.status(400).json({ error: 'Invalid state backup file.' });
      return;
    }
    serverState = {
      ...incoming,
      students: processInitialStudents(incoming.students || []),
      studentChangeHistory: Array.isArray(incoming.studentChangeHistory) ? incoming.studentChangeHistory : [],
      facultyNotes: Array.isArray(incoming.facultyNotes) ? incoming.facultyNotes : [],
      batchAllotments: Array.isArray(incoming.batchAllotments) ? incoming.batchAllotments : [],
      studentAllotments: Array.isArray(incoming.studentAllotments) ? incoming.studentAllotments : [],
      facultyAllotmentHistory: Array.isArray(incoming.facultyAllotmentHistory) ? incoming.facultyAllotmentHistory : [],
      autoRotationConfig: incoming.autoRotationConfig || { enabled: true, frequency_months: 1 },
      version: Math.max(serverState.version + 1, Number(incoming.version || 1) + 1),
    };
    syncStateUsersToDefaultUsersFile(serverState);
    void syncDefaultUsersToGitHubIfConfigured(serverState);
    appendAudit({
      user_name: req.authUser.name,
      user_role: req.authUser.role,
      action: 'SETTINGS_CHANGE',
      entity: 'SystemState',
      entity_id: 'restore-backup',
      meta: { usersCount: serverState.users.length, studentsCount: serverState.students.length },
    });
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Restore',
        module: 'Users & Settings',
        description: `Restored CRM state backup (${serverState.users.length} users, ${serverState.students.length} students)`,
        status: 'Success',
        recordId: 'system-state',
        fieldName: 'Full State Backup',
        previousValue: 'Previous Snapshot',
        newValue: `${serverState.users.length} users · ${serverState.students.length} students`,
        fileName: 'crm-state-backup.json',
        fileType: 'JSON',
      },
      req
    );
    broadcastStateChanged('STATE_RESTORED', req.authUser.id);
    await flushPostgresPersistence();
    res.json({ ok: true, version: serverState.version, usersCount: serverState.users.length });
  });

  // ---------------------------------------------------------------------------
  // Admin Direct Login (Verified Impersonation) & Return to Admin
  // ---------------------------------------------------------------------------
  app.post('/api/admin/direct-login', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Only active Super Admins can use Direct Login.' });
      return;
    }
    if (req.impersonatedBy) {
      res.status(403).json({ error: 'Please Return to Admin before switching into another staff session.' });
      return;
    }
    const targetUserId = String(req.body?.targetUserId || '').trim();
    const targetUser = serverState.users.find((u) => u.id === targetUserId);
    if (!targetUser) {
      res.status(404).json({ error: 'Target staff account not found.' });
      return;
    }
    if (targetUser.status === 'INACTIVE') {
      res.status(400).json({ error: `Cannot Direct Login: "${targetUser.name}" is INACTIVE.` });
      return;
    }

    const sid = `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const impersonatedBy = {
      userId: req.authUser.id,
      name: req.authUser.name,
      sid: req.sessionId,
    };

    appendAudit({
      user_name: req.authUser.name,
      user_role: req.authUser.role,
      action: 'LOGIN',
      entity: 'DirectLogin',
      entity_id: targetUser.id,
      meta: { targetUserName: targetUser.name, targetRole: targetUser.role },
    });
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Login',
        module: 'Users & Settings',
        description: `Super Admin "${req.authUser.name}" direct-logged in as "${targetUser.name}" (${targetUser.role})`,
        status: 'Success',
        recordId: targetUser.id,
      },
      req,
      sid
    );
    broadcastStateChanged('SETTINGS_UPDATE', req.authUser.id);
    await flushPostgresPersistence();

    const token = signToken({
      userId: targetUser.id,
      role: targetUser.role,
      sid,
      exp: Date.now() + 12 * 60 * 60 * 1000,
      impersonatedBy,
    });

    res.json({
      ok: true,
      token,
      user: sanitizeUserForClient(targetUser),
      impersonatedBy: {
        impersonatedByUserId: impersonatedBy.userId,
        impersonatedByName: impersonatedBy.name,
      },
      version: serverState.version,
    });
  });

  app.post('/api/auth/return-to-admin', requireAuth, async (req: AuthedRequest, res) => {
    const imp = req.impersonatedBy;
    if (!imp?.userId) {
      res.status(400).json({ error: 'Current session is not an active Direct Login impersonation.' });
      return;
    }
    const adminUser = serverState.users.find(
      (u) => u.id === imp.userId && u.role === 'SUPER_ADMIN' && u.status !== 'INACTIVE'
    );
    if (!adminUser) {
      res.status(403).json({ error: 'Original Super Admin account is inactive or no longer exists.' });
      return;
    }

    const sid = imp.sid || `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    recordActivityAudit(
      {
        userId: adminUser.id,
        userName: adminUser.name,
        userRole: adminUser.role,
        activityType: 'Logout',
        module: 'Users & Settings',
        description: `Super Admin "${adminUser.name}" returned to Admin from "${req.authUser.name}" session`,
        status: 'Success',
        recordId: req.authUser.id,
      },
      req,
      sid
    );
    broadcastStateChanged('SETTINGS_UPDATE', adminUser.id);
    await flushPostgresPersistence();

    const token = signToken({
      userId: adminUser.id,
      role: adminUser.role,
      sid,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    res.json({
      ok: true,
      token,
      user: sanitizeUserForClient(adminUser),
      impersonatedBy: null,
      version: serverState.version,
    });
  });

  // ---------------------------------------------------------------------------
  // 7-Day Rolling Backups, Verified Restore, Safe Delete & Selective Recovery
  // ---------------------------------------------------------------------------
  app.get('/api/admin/backups', requireAuth, (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    res.json(backupManager.getBackupsOverview());
  });

  app.post('/api/admin/backups/run-daily', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const backupRes = await backupManager.createBackup({
      state: serverState,
      slotType: 'ROLLING_DAY',
      backupType: 'MANUAL',
      triggeredBy: req.authUser.name,
    });
    if (!backupRes.ok || !backupRes.meta) {
      res.status(500).json({ error: backupRes.error || 'Backup creation/verification failed.' });
      return;
    }
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Download',
        module: 'Users & Settings',
        description: `Created verified ${backupRes.meta.weekday} rolling backup (${backupRes.meta.counts.students} admissions)`,
        status: 'Success',
        recordId: backupRes.meta.id,
        fileName: `${backupRes.meta.id}.json`,
        fileType: 'JSON',
        fileSize: backupRes.meta.sizeBytes,
      },
      req
    );
    broadcastStateChanged('SETTINGS_UPDATE', req.authUser.id);
    await flushPostgresPersistence();
    res.json({
      ok: true,
      backup: backupRes.meta,
      overview: backupManager.getBackupsOverview(),
    });
  });

  app.get('/api/admin/backups/:id/download', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const check = backupManager.readAndVerifyBackup(req.params.id);
    if (!check.valid || !check.snapshot) {
      res.status(404).json({ error: check.error || 'Backup not found or failed integrity verification.' });
      return;
    }
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Download',
        module: 'Users & Settings',
        description: `Downloaded verified ${check.snapshot.weekday} backup (${check.snapshot.backupDateIST})`,
        status: 'Success',
        recordId: check.snapshot.id,
        fileName: `${check.snapshot.id}.json`,
        fileType: 'JSON',
      },
      req
    );
    saveServerState(serverState, ['activityAuditLogs']);
    res.json(check.snapshot);
  });

  app.post('/api/admin/backups/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    if (!req.body?.confirm) {
      res.status(400).json({ error: 'Explicit restore confirmation is required.' });
      return;
    }
    const check = backupManager.readAndVerifyBackup(req.params.id);
    if (!check.valid || !check.snapshot) {
      res.status(400).json({ error: check.error || 'Backup integrity verification failed. Restore aborted.' });
      return;
    }

    const incomingState = JSON.parse(JSON.stringify(check.snapshot.state));
    serverState = {
      ...incomingState,
      students: processInitialStudents(incomingState.students || []),
      studentChangeHistory: Array.isArray(incomingState.studentChangeHistory) ? incomingState.studentChangeHistory : [],
      facultyNotes: Array.isArray(incomingState.facultyNotes) ? incomingState.facultyNotes : [],
      batchAllotments: Array.isArray(incomingState.batchAllotments) ? incomingState.batchAllotments : [],
      studentAllotments: Array.isArray(incomingState.studentAllotments) ? incomingState.studentAllotments : [],
      facultyAllotmentHistory: Array.isArray(incomingState.facultyAllotmentHistory) ? incomingState.facultyAllotmentHistory : [],
      autoRotationConfig: incomingState.autoRotationConfig || { enabled: true, frequency_months: 1 },
      version: Math.max(serverState.version + 1, Number(incomingState.version || 1) + 1),
    };
    syncStateUsersToDefaultUsersFile(serverState);
    void syncDefaultUsersToGitHubIfConfigured(serverState);
    appendAudit({
      user_name: req.authUser.name,
      user_role: req.authUser.role,
      action: 'SETTINGS_CHANGE',
      entity: 'RollingBackupRestore',
      entity_id: check.snapshot.id,
      meta: {
        weekday: check.snapshot.weekday,
        backupDateIST: check.snapshot.backupDateIST,
        usersCount: serverState.users.length,
        studentsCount: serverState.students.length,
      },
    });
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Restore',
        module: 'Users & Settings',
        description: `Restored CRM from verified ${check.snapshot.weekday} (${check.snapshot.backupDateIST}) backup`,
        status: 'Success',
        recordId: check.snapshot.id,
        fieldName: 'Full Backup Restore',
        previousValue: 'Live State',
        newValue: `${serverState.users.length} users · ${serverState.students.length} students`,
        fileName: `${check.snapshot.id}.json`,
        fileType: 'JSON',
      },
      req
    );
    broadcastStateChanged('STATE_RESTORED', req.authUser.id);
    await flushPostgresPersistence();
    res.json({
      ok: true,
      version: serverState.version,
      usersCount: serverState.users.length,
      studentsCount: serverState.students.length,
    });
  });

  app.post('/api/admin/pre-delete-backup', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const backupRes = await backupManager.createBackup({
      state: serverState,
      slotType: 'PRE_DELETE',
      backupType: 'PRE_DELETE',
      triggeredBy: req.authUser.name,
    });
    if (!backupRes.ok || !backupRes.meta) {
      res.status(500).json({ error: backupRes.error || 'Pre-Delete backup creation/verification failed. Wipe cannot proceed.' });
      return;
    }
    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Add',
        module: 'Users & Settings',
        description: `Created permanent Pre-Delete verified backup "${backupRes.meta.id}"`,
        status: 'Success',
        recordId: backupRes.meta.id,
        fileName: `${backupRes.meta.id}.json`,
        fileType: 'JSON',
        fileSize: backupRes.meta.sizeBytes,
      },
      req
    );
    saveServerState(serverState, ['activityAuditLogs']);
    await flushPostgresPersistence();
    res.json({ ok: true, backup: backupRes.meta });
  });

  app.post('/api/admin/delete-all-data', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    try {
      const preDeleteBackupId = String(req.body?.preDeleteBackupId || '').trim();
      const confirmationText = String(req.body?.confirmationText || '').trim();
      const wipeRes = executeSafeDeleteAllOperationalData({
        liveState: serverState,
        backupManager,
        preDeleteBackupId,
        confirmationText,
      });

      appendAudit({
        user_name: req.authUser.name,
        user_role: req.authUser.role,
        action: 'SETTINGS_CHANGE',
        entity: 'SafeDeleteAllData',
        entity_id: preDeleteBackupId,
        meta: wipeRes,
      });
      recordActivityAudit(
        {
          userId: req.authUser.id,
          userName: req.authUser.name,
          userRole: req.authUser.role,
          activityType: 'Delete',
          module: 'Users & Settings',
          description: `Executed Safe Delete All Data (Pre-Delete backup "${preDeleteBackupId}" verified & preserved)`,
          status: 'Success',
          recordId: preDeleteBackupId,
          fieldName: 'Operational CRM Data',
          previousValue: `${wipeRes.clearedCounts.students} admissions, ${wipeRes.clearedCounts.callLogs} call logs`,
          newValue: 'Cleared cleanly (Super Admins & Backups preserved)',
        },
        req
      );
      broadcastStateChanged('STATE_RESTORED', req.authUser.id);
      await flushPostgresPersistence();
      res.json({
        ok: true,
        version: serverState.version,
        preDeleteBackupId,
        ...wipeRes,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Safe delete failed.' });
    }
  });

  app.post('/api/admin/recover-student-history', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const { submittedAdmissionNo, matchedBackupId, matchedBackupAdmissionNo } = req.body || {};
    const liveStudent = serverState.students.find(
      (s) => s.admission_no === String(submittedAdmissionNo || '').trim() && !s.deleted_at
    );
    if (!liveStudent) {
      res.status(404).json({ error: 'Target student admission not found in live state.' });
      return;
    }
    const check = backupManager.readAndVerifyBackup(String(matchedBackupId || '').trim());
    if (!check.valid || !check.snapshot) {
      res.status(400).json({ error: check.error || 'Backup file invalid or unavailable.' });
      return;
    }
    const bStudent = (check.snapshot.state?.students || []).find(
      (bs: any) => String(bs.admission_no || '').trim() === String(matchedBackupAdmissionNo || '').trim()
    );
    if (!bStudent) {
      res.status(404).json({ error: 'Matched student record no longer present in selected backup.' });
      return;
    }

    const merged = backupManager.mergeRecoveredStudentData({
      liveState: serverState,
      liveStudent,
      backupState: check.snapshot.state,
      backupStudent: bStudent,
    });
    serverState.students = processInitialStudents(serverState.students);

    recordActivityAudit(
      {
        userId: req.authUser.id,
        userName: req.authUser.name,
        userRole: req.authUser.role,
        activityType: 'Restore',
        module: 'Student Directory',
        description: `Confirmed history recovery for Adm #${liveStudent.admission_no} from backup ${check.snapshot.id}`,
        status: 'Success',
        recordId: liveStudent.admission_no,
      },
      req
    );
    broadcastStateChanged('STATE_RESTORED', req.authUser.id);
    await flushPostgresPersistence();
    res.json({ ok: true, version: serverState.version, merged });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { identifier, password } = req.body || {};
    if (typeof identifier !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Credentials are required.' });
      return;
    }

    const findMatchingUser = () => {
      const term = identifier.trim().toLowerCase();
      const digitsOnly = identifier.replace(/\D/g, '');
      const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : '';

      let matched = serverState.users.find((u) => {
        if (u.email && String(u.email).trim().toLowerCase() === term) return true;
        if (u.username && String(u.username).trim().toLowerCase() === term) return true;
        if (u.name && String(u.name).trim().toLowerCase() === term) return true;
        if (last10 && u.mobile_number && String(u.mobile_number).replace(/\D/g, '').endsWith(last10)) return true;
        if (last10 && u.mobile && String(u.mobile).replace(/\D/g, '').endsWith(last10)) return true;
        return false;
      });

      if (!matched && term && !term.includes('@')) {
        const prefixMatches = serverState.users.filter((u) => {
          const emailPrefix = String(u.email || '').trim().toLowerCase().split('@')[0];
          return Boolean(emailPrefix && emailPrefix === term);
        });
        if (prefixMatches.length === 1) {
          matched = prefixMatches[0];
        }
      }
      return matched;
    };

    const checkUserPassword = (candidateUser: any): boolean => {
      const envSeedPassword = process.env.SEED_ADMIN_PASSWORD || process.env.VITE_SEED_ADMIN_PASSWORD || '';
      const trimmedPassword = password.trim();
      if (candidateUser.password_hash) {
        return (
          verifyStoredPassword(password, candidateUser.password_hash) ||
          (trimmedPassword !== password && verifyStoredPassword(trimmedPassword, candidateUser.password_hash))
        );
      }
      if (candidateUser.password) {
        return candidateUser.password === password || (trimmedPassword !== password && candidateUser.password === trimmedPassword);
      }
      if ((candidateUser.id === 'admin-1' || candidateUser.id === 'usr-admin-1' || candidateUser.role === 'SUPER_ADMIN') && envSeedPassword) {
        return password === envSeedPassword;
      }
      return Boolean(trimmedPassword);
    };

    let user = findMatchingUser();
    let passwordValid = user ? checkUserPassword(user) : false;

    // If user or password doesn't match cached RAM, pull latest Neon PostgreSQL users immediately
    if (pgPool && (!user || user.status === 'INACTIVE' || !passwordValid || user.locked_until)) {
      await syncExternalChangesFromPostgres();
      user = findMatchingUser();
      passwordValid = user ? checkUserPassword(user) : false;
    }

    const genericError = 'Invalid credentials. Please contact your Super Admin.';
    if (!user || user.status === 'INACTIVE') {
      recordActivityAudit(
        {
          userId: user?.id || 'unknown',
          userName: user?.name || String(identifier).trim().slice(0, 60) || 'Unknown User',
          userRole: user?.role || 'UNKNOWN',
          activityType: 'Failed Login',
          module: 'CRM Auth',
          description: !user
            ? `Failed login attempt for unrecognized identifier "${String(identifier).trim().slice(0, 48)}"`
            : `Blocked login attempt for inactive account "${user.name}"`,
          status: 'Failed',
          errorMessage: !user ? 'Account not found' : 'Account inactive',
          recordId: user?.id || 'auth',
        },
        req
      );
      saveServerState(serverState, ['activityAuditLogs']);
      res.status(401).json({ error: genericError });
      return;
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const waitMin = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / (60 * 1000));
      recordActivityAudit(
        {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          activityType: 'Failed Login',
          module: 'CRM Auth',
          description: `Login blocked: account locked (${waitMin}m remaining)`,
          status: 'Failed',
          errorMessage: 'Account temporarily locked after 5 failed attempts',
          recordId: user.id,
        },
        req
      );
      saveServerState(serverState, ['activityAuditLogs']);
      res.status(423).json({
        error: `Account locked due to 5 failed attempts. Please retry in ${waitMin} minutes.`,
      });
      return;
    }

    if (!passwordValid) {
      const failed = (user.failed_logins || 0) + 1;
      user.failed_logins = failed;
      if (failed >= 5) {
        user.locked_until = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }
      recordActivityAudit(
        {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          activityType: 'Failed Login',
          module: 'CRM Auth',
          description:
            failed >= 5
              ? `Incorrect password (attempt #${failed}) — account locked for 15 minutes`
              : `Failed login: incorrect password (attempt #${failed})`,
          status: 'Failed',
          errorMessage: 'Incorrect password',
          recordId: user.id,
        },
        req
      );
      saveServerState(serverState, ['users', 'activityAuditLogs']);
      res.status(401).json({ error: genericError });
      return;
    }

    user.failed_logins = 0;
    user.locked_until = undefined;
    const sid = `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const uaInfo = parseUserAgent(String(req.headers['user-agent'] || ''));
    activeLoginSessions.set(sid, {
      userId: user.id,
      loginAtMs: Date.now(),
      ipAddress: extractClientIp(req),
      device: uaInfo.device,
      browser: uaInfo.browser,
    });
    appendAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'LOGIN',
      entity: 'User',
      entity_id: user.id,
      meta: { timestamp: new Date().toISOString() },
    });
    recordActivityAudit(
      {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        activityType: 'Login',
        module: 'CRM Auth',
        description: `${user.name} signed in successfully`,
        status: 'Success',
        recordId: user.id,
        sessionDuration: 'Active session',
      },
      req,
      sid
    );
    saveServerState(serverState, ['users', 'auditLogs', 'activityAuditLogs']);

    // Run once-per-IST-day automatic first-use backup cleanly without delaying auth on failure
    await backupManager.ensureDailyAutoBackupIfDue(() => serverState, user.name).catch(() => undefined);

    const token = signToken({
      userId: user.id,
      role: user.role,
      sid,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    res.json({
      token,
      user: sanitizeUserForClient(user),
      impersonatedBy: null,
      version: serverState.version,
    });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    const sid = req.sessionId;
    const activeSess = sid ? activeLoginSessions.get(sid) : undefined;
    const durationLabel = activeSess ? formatDurationLabel(Date.now() - activeSess.loginAtMs) : '0m 1s';
    if (sid) activeLoginSessions.delete(sid);

    recordActivityAudit(
      {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        activityType: 'Logout',
        module: 'CRM Auth',
        description: `${user.name} signed out (Session duration: ${durationLabel})`,
        status: 'Success',
        recordId: user.id,
        sessionDuration: durationLabel,
      },
      req,
      sid
    );
    saveServerState(serverState, ['activityAuditLogs']);
    await flushPostgresPersistence();
    res.json({ ok: true, sessionDuration: durationLabel });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    await backupManager.ensureDailyAutoBackupIfDue(() => serverState, req.authUser.name).catch(() => undefined);
    res.json({
      user: sanitizeUserForClient(req.authUser),
      impersonatedBy: req.impersonatedBy
        ? {
            impersonatedByUserId: req.impersonatedBy.userId,
            impersonatedByName: req.impersonatedBy.name,
          }
        : null,
      version: serverState.version,
    });
  });

  app.get('/api/sync/state', requireAuth, async (req: AuthedRequest, res) => {
    await backupManager.ensureDailyAutoBackupIfDue(() => serverState, req.authUser.name).catch(() => undefined);
    await ensureFacultyAutoRotationIfDue().catch(() => undefined);
    const sinceVersionRaw = req.query.sinceVersion;
    if (sinceVersionRaw !== undefined && Number(sinceVersionRaw) === serverState.version) {
      res.json({ unchanged: true, version: serverState.version, serverTime: new Date().toISOString() });
      return;
    }
    res.json(buildRoleScopedState(req.authUser));
  });

  app.post('/api/calls/start', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser;
    const { studentId, leadId, taskId, contactUsed = 'PRIMARY' } = req.body || {};
    const digits10 = (p: any) => {
      const d = String(p || '').replace(/\D/g, '');
      return d.length >= 10 ? d.slice(-10) : d;
    };

    if (leadId) {
      const lead = serverState.externalLeads.find((l) => l.id === leadId);
      if (!lead) {
        res.status(404).json({ error: 'External lead not found' });
        return;
      }
      if (user.role !== 'SUPER_ADMIN' && lead.assigned_to !== user.id) {
        res.status(403).json({ error: 'Access Denied: You are not authorized to call this lead.' });
        return;
      }

      appendAudit({
        user_name: user.name,
        user_role: user.role,
        action: 'UNMASK_PHONE',
        entity: 'ExternalLead',
        entity_id: lead.id,
        meta: { contactUsed },
      });

      const sessionKey = `lead:${lead.id}_${user.id}`;
      let dialSession = activeDialSessions.get(sessionKey);
      const now = new Date();
      if (!dialSession) {
        dialSession = {
          startedAt: now.toISOString(),
          contactUsed,
          studentId: lead.id,
          leadId: lead.id,
          studentName: lead.name || `Lead #${lead.id}`,
          batchOrSource: lead.source_list || lead.source || 'Outreach',
          taskId,
        };
        activeDialSessions.set(sessionKey, dialSession);
      } else {
        dialSession.contactUsed = contactUsed;
      }

      const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - new Date(dialSession.startedAt).getTime()) / 1000));
      const prim10 = digits10(lead.mobile);
      const alt10 = digits10(lead.alternate_mobile);
      const hasDistinctAlt = Boolean(alt10 && alt10 !== prim10);
      const distinctAlt = hasDistinctAlt ? String(lead.alternate_mobile) : '';
      const targetPhone = contactUsed === 'ALTERNATE' && hasDistinctAlt ? distinctAlt : lead.mobile;
      const cleanPhone = String(targetPhone || '').replace(/\D/g, '');
      const dialLink = `tel:${serverState.settings.dial_prefix}${cleanPhone}`;
      saveServerState(serverState, ['auditLogs']);

      res.json({
        unmaskedPrimary: lead.mobile,
        unmaskedAlternate: distinctAlt,
        firstInitiatedAt: dialSession.startedAt,
        elapsedSeconds,
        dialLink,
      });
      return;
    }

    const student = serverState.students.find((s) => s.admission_no === studentId && !s.deleted_at);
    if (!student) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (student.status === 'DEACTIVE') {
      res.status(400).json({ error: 'Student is DEACTIVE and excluded from calling lists.' });
      return;
    }

    if (user.role === 'FACULTY') {
      if (!isStudentAllottedToFacultyServer(student, user.id)) {
        res.status(403).json({ error: 'Access Denied: You can only call students allotted to you.' });
        return;
      }
    } else if (user.role !== 'SUPER_ADMIN') {
      const isOwner = student.mentor_id === user.id;
      const hasTask = serverState.campaignAssignments.some(
        (a) => a.student_id === studentId && a.mentor_id === user.id
      );
      if (!isOwner && !hasTask) {
        res.status(403).json({ error: 'Access Denied: You are not authorized to call this student.' });
        return;
      }
    }

    appendAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'UNMASK_PHONE',
      entity: 'Student',
      entity_id: studentId,
      meta: { contactUsed },
    });

    const sessionKey = `${studentId}_${user.id}`;
    let dialSession = activeDialSessions.get(sessionKey);
    const now = new Date();
    if (!dialSession) {
      dialSession = {
        startedAt: now.toISOString(),
        contactUsed,
        studentId,
        studentName: student.user_name || `Student #${studentId}`,
        batchOrSource: student.batch_name || student.course_name || '',
        taskId,
      };
      activeDialSessions.set(sessionKey, dialSession);
    } else {
      dialSession.contactUsed = contactUsed;
    }

    const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - new Date(dialSession.startedAt).getTime()) / 1000));
    const prim10 = digits10(student.student_mobile);
    const alt10 = digits10(student.whatsapp_number);
    const hasDistinctAlt = Boolean(alt10 && alt10 !== prim10);
    const distinctAlt = hasDistinctAlt ? String(student.whatsapp_number) : '';
    const targetPhone = contactUsed === 'ALTERNATE' && hasDistinctAlt ? distinctAlt : student.student_mobile;
    const cleanPhone = String(targetPhone || '').replace(/\D/g, '');
    const dialLink = `tel:${serverState.settings.dial_prefix}${cleanPhone}`;
    saveServerState(serverState, ['auditLogs']);

    res.json({
      unmaskedPrimary: student.student_mobile,
      unmaskedAlternate: distinctAlt,
      firstInitiatedAt: dialSession.startedAt,
      elapsedSeconds,
      dialLink,
    });
  });

  const handleCallAbandoned = async (
    req: AuthedRequest,
    res: Response,
    forcedStatus: 'CANCELLED' | 'UNFINISHED'
  ) => {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const token = bearerToken || bodyToken;
    const decoded = verifyToken(token);
    if (!decoded) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const user = serverState.users.find((u) => u.id === decoded.userId);
    if (!user || user.status === 'INACTIVE') {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }

    const { studentId, leadId, taskId, contactUsed } = req.body || {};
    const targetKey = leadId ? `lead:${leadId}` : String(studentId || '');
    if (!targetKey) {
      res.status(400).json({ error: 'studentId or leadId required' });
      return;
    }
    const sessionKey = `${targetKey}_${user.id}`;
    const dialSession = activeDialSessions.get(sessionKey);
    activeDialSessions.delete(sessionKey);

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const openedAt = dialSession?.startedAt || req.body?.openedAt || nowIso;
    const openedMs = new Date(openedAt).getTime();
    const openDurationSec = Number.isFinite(openedMs)
      ? Math.max(0, Math.round((nowMs - openedMs) / 1000))
      : 0;

    const leadObj = leadId ? serverState.externalLeads.find((l) => l.id === leadId) : undefined;
    const studentObj = !leadId ? serverState.students.find((s) => s.admission_no === studentId) : undefined;

    if (!Array.isArray(serverState.cancelledCalls)) serverState.cancelledCalls = [];
    const record = {
      id: `canc-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
      mentor_id: user.id,
      mentor_name: user.name,
      student_id: leadId ? String(leadId) : String(studentId),
      lead_id: leadId ? String(leadId) : undefined,
      student_name:
        dialSession?.studentName ||
        leadObj?.name ||
        studentObj?.user_name ||
        String(studentId),
      batch_or_source:
        dialSession?.batchOrSource ||
        (leadObj ? leadObj.source_list || leadObj.source || 'Outreach' : studentObj?.batch_name || ''),
      task_id: taskId || dialSession?.taskId,
      status: forcedStatus,
      opened_at: openedAt,
      ended_at: nowIso,
      open_duration_sec: openDurationSec,
      contact_used: contactUsed || dialSession?.contactUsed || 'PRIMARY',
    };

    serverState.cancelledCalls.unshift(record);
    if (serverState.cancelledCalls.length > 5000) {
      serverState.cancelledCalls = serverState.cancelledCalls.slice(0, 5000);
    }

    appendAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'CALL_CANCELLED',
      entity: leadId ? 'ExternalLead' : 'Student',
      entity_id: record.student_id,
      meta: { status: forcedStatus, openDurationSec },
    });

    broadcastStateChanged('CALL_CANCELLED', user.id, []);
    await flushPostgresPersistence();
    res.json({ ok: true, record });
  };

  app.post('/api/calls/cancel', (req: AuthedRequest, res) => {
    void handleCallAbandoned(req, res, 'CANCELLED');
  });

  app.post('/api/calls/unfinished', (req: AuthedRequest, res) => {
    void handleCallAbandoned(req, res, 'UNFINISHED');
  });

  app.post('/api/actions', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    const { action, payload = {} } = req.body || {};
    const todayIST = getISTCalendarDate();
    const nowIso = new Date().toISOString();

    const adminOnlyActions = new Set([
      'USER_ADD',
      'USER_UPDATE',
      'USERS_BULK_IMPORT',
      'USER_DELETE',
      'CAMPAIGN_CREATE',
      'CAMPAIGN_UPDATE',
      'CAMPAIGN_DELETE',
      'BULK_ASSIGN',
      'LEADS_ASSIGN',
      'LEADS_ADD_BATCH',
      'ADMISSIONS_REGISTER',
      'STUDENT_CHANGE_BATCH',
      'STUDENT_STATUS_UPDATE',
      'BATCH_STATUS_UPDATE',
      'EXAMS_ADD',
      'EXAM_DEF_UPSERT',
      'EXAM_DEF_DELETE',
      'EXAM_SCORES_IMPORT',
      'EXAM_RULES_UPDATE',
      'EXAM_BACKUP_RESTORE',
      'ATTENDANCE_ADD',
      'ATTENDANCE_SESSION_UPSERT',
      'ATTENDANCE_SESSION_DELETE',
      'ATTENDANCE_LOG_UPSERT',
      'ATTENDANCE_LOG_VERIFY',
      'ATTENDANCE_OVERRIDE_APPLY',
      'BATCH_RECORD',
      'BATCH_ROLLBACK',
      'SETTINGS_UPDATE',
      'SESSION_SET',
      'SESSION_ADD',
      'NOTIFICATION_SEND_MANUAL',
      'NOTIFICATION_RULES_UPDATE',
      'NOTIFICATION_AUTO_RUN',
      'QUALITY_REVIEW_UPDATE',
      'QUALITY_RULES_UPDATE',
      'ADMISSION_OVERRIDE_UPDATE',
      'BATCH_FACULTY_ALLOTMENT_SET',
      'STUDENT_FACULTY_ALLOTMENT_SET',
      'FACULTY_ROTATION_CONFIG_UPDATE',
      'FACULTY_ROTATION_TRIGGER',
      'FACULTY_NOTE_DELETE',
    ]);

    if (adminOnlyActions.has(action) && user.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }

    try {
      switch (action) {
        case 'CALL_SUBMIT': {
          const mentorId = user.role === 'SUPER_ADMIN' && payload.mentorId ? payload.mentorId : user.id;
          const mentorName = user.role === 'SUPER_ADMIN' && payload.mentorName ? payload.mentorName : user.name;
          const isExternalLeadCall = Boolean(payload.leadId);
          const lead = isExternalLeadCall
            ? serverState.externalLeads.find((l) => l.id === payload.leadId)
            : undefined;
          const student = !isExternalLeadCall
            ? serverState.students.find((s) => s.admission_no === payload.studentId)
            : undefined;

          if (!student && !lead) {
            res.status(404).json({ error: isExternalLeadCall ? 'External lead not found' : 'Student not found' });
            return;
          }

          if (user.role === 'FACULTY') {
            if (isExternalLeadCall || !student || !isStudentAllottedToFacultyServer(student, user.id)) {
              res.status(403).json({ error: 'Access Denied: Faculty can only log calls for allotted students.' });
              return;
            }
          }

          const remarkTrimmed = String(payload.remark || '').trim();
          if (!remarkTrimmed) {
            res.status(400).json({ error: 'Call remark is required.' });
            return;
          }

          const openTask = !isExternalLeadCall
            ? serverState.campaignAssignments.find(
                (a) =>
                  (payload.taskId ? a.id === payload.taskId : a.student_id === payload.studentId && a.mentor_id === mentorId) &&
                  a.completion_status !== 'COMPLETED'
              )
            : undefined;
          const isHighPriority =
            Boolean(payload.isHighPriority) ||
            openTask?.priority === 'High' ||
            openTask?.priority === 'Urgent';

          const isStructured = payload.callConnected === 'YES' || payload.callConnected === 'NO';
          let effectiveConnected: 'YES' | 'NO';
          let effectiveDisposition = payload.disposition;
          let effectiveFollowUpDate: string | undefined = payload.followUpDate ? String(payload.followUpDate).slice(0, 10) : undefined;
          const effectiveFollowUpTime: string = String(payload.followUpTime || '10:00');

          if (isStructured) {
            effectiveConnected = payload.callConnected;
            if (effectiveConnected === 'YES') {
              if (!['Student', 'Father', 'Mother'].includes(String(payload.spokeWith || ''))) {
                res.status(400).json({ error: 'Please select who you spoke with (Student, Father, or Mother).' });
                return;
              }
              if (effectiveFollowUpDate && effectiveFollowUpDate < todayIST) {
                res.status(400).json({ error: 'Past dates are not allowed for follow-up.' });
                return;
              }
              effectiveDisposition = 'CONNECTED';
            } else {
              const allowedReasons = new Set<string>([
                ...NOT_CONNECTED_REASONS,
                'Switched Off',
                'Not Reachable',
              ]);
              if (!allowedReasons.has(String(payload.notConnectedReason || ''))) {
                res.status(400).json({ error: 'Please select a reason for not connected.' });
                return;
              }
              if (isHighPriority) {
                effectiveFollowUpDate = todayIST;
              } else {
                if (!effectiveFollowUpDate) {
                  res.status(400).json({ error: 'Retry date is required when a call is not connected.' });
                  return;
                }
                if (effectiveFollowUpDate < todayIST) {
                  res.status(400).json({ error: 'Past dates are not allowed for retry date.' });
                  return;
                }
              }
              effectiveDisposition = mapStructuredToDisposition('NO', payload.notConnectedReason);
            }
          } else {
            effectiveConnected = payload.disposition === 'CONNECTED' ? 'YES' : 'NO';
          }

          const targetKey = isExternalLeadCall ? `lead:${lead!.id}` : String(payload.studentId);
          const sessionKey = `${targetKey}_${mentorId}`;
          const dialSession = activeDialSessions.get(sessionKey);
          const initiatedAt = dialSession?.startedAt || payload.initiatedAt || nowIso;
          activeDialSessions.delete(sessionKey);

          // Server-measured duration since popup opened (ignores client clock tampering)
          const serverElapsedSec = dialSession?.startedAt
            ? Math.max(0, Math.round((Date.now() - new Date(dialSession.startedAt).getTime()) / 1000))
            : Math.max(0, Math.round((Date.now() - new Date(initiatedAt).getTime()) / 1000));
          const recordedDurationSec = dialSession?.startedAt
            ? serverElapsedSec
            : Number(payload.callDurationSec ?? serverElapsedSec);

          const isFacultyCaller = user.role === 'FACULTY';
          const earlyThresholdSec = Number(serverState.settings?.suspicious_seconds || 30);
          const effectiveRules = {
            ...getMergedQualityRules(serverState.settings?.call_quality_rules),
            minSeconds: earlyThresholdSec,
          };
          const rawQualityEval = evaluateCallQualityFlags(
            effectiveConnected,
            remarkTrimmed,
            serverElapsedSec,
            effectiveRules
          );
          const qualityEval = isFacultyCaller
            ? {
                flags: rawQualityEval.flags.filter((f) => f !== 'SAVED_TOO_FAST'),
                reasons: rawQualityEval.reasons.filter((r) => !/30s|fast|threshold/i.test(r)),
              }
            : rawQualityEval;

          // Early submit flag applies across ALL Mentor outcomes; Faculty calls are exempt from the 30-second flag
          const isSuspicious = isFacultyCaller ? false : serverElapsedSec < earlyThresholdSec;
          const outcomeLabel =
            effectiveConnected === 'YES'
              ? 'Connected'
              : payload.notConnectedReason || effectiveDisposition || 'Not Connected';
          const suspiciousReason = isSuspicious
            ? `Early submit (${outcomeLabel}) in ${serverElapsedSec}s (<${earlyThresholdSec}s threshold)`
            : undefined;

          const callSource = isExternalLeadCall
            ? lead?.data_category === 'INTERNAL_DATA'
              ? 'INTERNAL_DATA'
              : 'EXTERNAL_LEAD'
            : payload.campaignId
            ? 'CAMPAIGN'
            : student?.mentor_id === mentorId
            ? 'BATCH'
            : 'VOLUNTARY';

          let existingLog = serverState.callLogs.find(
            (c) =>
              (isExternalLeadCall ? (c.lead_id === lead!.id || c.student_id === lead!.id) : c.student_id === payload.studentId) &&
              c.mentor_id === mentorId &&
              c.calendar_date === todayIST
          );

          // Prevent duplicate double-tap submissions within 3 seconds with identical remark/disposition
          if (existingLog && existingLog.last_submitted_at) {
            const msSinceLast = Date.now() - new Date(existingLog.last_submitted_at).getTime();
            const sameRemark = String(existingLog.remark || '').trim() === remarkTrimmed;
            if (msSinceLast >= 0 && msSinceLast < 3000 && sameRemark && existingLog.disposition === effectiveDisposition) {
              res.json({
                ok: true,
                version: serverState.version,
                callLog: user.role === 'MENTOR' ? { ...existingLog, remark: '', quality_flags: undefined, quality_flag_reasons: undefined } : existingLog,
                persistedToCloud: Boolean(pgPool),
                deduplicated: true,
              });
              return;
            }
          }

          // Mark any earlier open follow-ups for this student/lead + mentor as COMPLETED
          serverState.callLogs.forEach((prev) => {
            const sameTarget = isExternalLeadCall
              ? prev.lead_id === lead!.id || prev.student_id === lead!.id
              : prev.student_id === payload.studentId;
            if (sameTarget && prev.mentor_id === mentorId && prev.follow_up_status === 'PENDING' && prev !== existingLog) {
              prev.follow_up_status = 'COMPLETED';
            }
          });

          const attempt = {
            id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            call_log_id: existingLog ? existingLog.id : '',
            contact_used: payload.contactUsed || 'PRIMARY',
            started_at: initiatedAt,
            duration_seconds: recordedDurationSec,
            call_connected: effectiveConnected,
            spoke_with: effectiveConnected === 'YES' ? payload.spokeWith : undefined,
            not_connected_reason: effectiveConnected === 'NO' ? payload.notConnectedReason : undefined,
            disposition: effectiveDisposition,
            remark_text: remarkTrimmed,
            follow_up_date: effectiveFollowUpDate,
            follow_up_time: effectiveFollowUpDate ? effectiveFollowUpTime : undefined,
            quality_flags: qualityEval.flags,
            quality_flag_reasons: qualityEval.reasons,
            is_high_priority: isHighPriority,
          };
          const activity = {
            id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            call_log_id: existingLog ? existingLog.id : '',
            type: 'INITIAL_SUBMIT',
            disposition_after: effectiveDisposition,
            remark_text: remarkTrimmed,
            reminder_after: effectiveFollowUpDate,
            by_user: mentorName,
            created_at: nowIso,
          };

          if (existingLog) {
            attempt.call_log_id = existingLog.id;
            activity.call_log_id = existingLog.id;
            existingLog.attempts = [...(existingLog.attempts || []), attempt];
            existingLog.activities = [...(existingLog.activities || []), activity];
            existingLog.last_submitted_at = nowIso;
            existingLog.disposition = effectiveDisposition;
            existingLog.call_connected = effectiveConnected;
            existingLog.spoke_with = effectiveConnected === 'YES' ? payload.spokeWith : undefined;
            existingLog.not_connected_reason = effectiveConnected === 'NO' ? payload.notConnectedReason : undefined;
            existingLog.is_high_priority = isHighPriority || existingLog.is_high_priority;
            existingLog.call_source = existingLog.call_source || callSource;
            existingLog.campaign_outcome = payload.campaignOutcome || existingLog.campaign_outcome;
            existingLog.remark = remarkTrimmed;
            existingLog.call_duration_sec = (existingLog.call_duration_sec || 0) + recordedDurationSec;
            if (isSuspicious) {
              existingLog.is_suspicious = true;
              existingLog.suspicious_reason = suspiciousReason;
            }
            const mergedFlags = Array.from(new Set([...(existingLog.quality_flags || []), ...qualityEval.flags]));
            const mergedReasons = Array.from(new Set([...(existingLog.quality_flag_reasons || []), ...qualityEval.reasons]));
            existingLog.quality_flags = mergedFlags;
            existingLog.quality_flag_reasons = mergedReasons;
            if (!existingLog.quality_review_status || qualityEval.flags.length > 0) {
              existingLog.quality_review_status = 'UNREVIEWED';
            }
            if (effectiveFollowUpDate) {
              existingLog.follow_up_date = effectiveFollowUpDate;
              existingLog.follow_up_time = effectiveFollowUpTime;
              existingLog.follow_up_status = 'PENDING';
            } else {
              existingLog.follow_up_date = undefined;
              existingLog.follow_up_status = 'CLEARED';
            }
          } else {
            const newLogId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
            attempt.call_log_id = newLogId;
            activity.call_log_id = newLogId;
            existingLog = {
              id: newLogId,
              task_id: openTask?.id || payload.taskId,
              student_id: isExternalLeadCall ? lead!.id : payload.studentId,
              lead_id: isExternalLeadCall ? lead!.id : undefined,
              call_source: callSource,
              mentor_id: mentorId,
              mentor_name: mentorName,
              campaign_id: payload.campaignId || openTask?.campaign_id,
              campaign_outcome: payload.campaignOutcome,
              academic_session_id: student?.academic_session_id || serverState.activeSessionId,
              call_date: todayIST,
              calendar_date: todayIST,
              call_initiated_at: initiatedAt,
              first_initiated_at: initiatedAt,
              last_submitted_at: nowIso,
              latency_seconds: serverElapsedSec,
              is_suspicious: isSuspicious,
              suspicious_reason: suspiciousReason,
              disposition: effectiveDisposition,
              call_connected: effectiveConnected,
              spoke_with: effectiveConnected === 'YES' ? payload.spokeWith : undefined,
              not_connected_reason: effectiveConnected === 'NO' ? payload.notConnectedReason : undefined,
              is_high_priority: isHighPriority,
              quality_flags: qualityEval.flags,
              quality_flag_reasons: qualityEval.reasons,
              quality_review_status: 'UNREVIEWED',
              call_duration_sec: recordedDurationSec,
              remark: remarkTrimmed,
              call_type: 'OUTBOUND',
              status: 'SUBMITTED',
              is_inbound_override: false,
              is_locked: false,
              follow_up_date: effectiveFollowUpDate,
              follow_up_time: effectiveFollowUpDate ? effectiveFollowUpTime : undefined,
              follow_up_status: effectiveFollowUpDate ? 'PENDING' : undefined,
              attempts: [attempt],
              activities: [activity],
            };
            serverState.callLogs.unshift(existingLog);
          }

          if (lead) {
            lead.last_call_date = todayIST;
            lead.last_remark = remarkTrimmed;
            if (isStructured) {
              if (effectiveConnected === 'YES') {
                lead.status = 'CONVERTED';
                lead.completed_at = lead.completed_at || nowIso;
              } else {
                lead.status = 'CONTACTED';
              }
            } else if (effectiveDisposition === 'CONNECTED' || effectiveDisposition === 'WRONG_NUMBER') {
              lead.status = effectiveDisposition === 'CONNECTED' ? 'CONVERTED' : 'DROPPED';
              lead.completed_at = lead.completed_at || nowIso;
            } else {
              lead.status = 'CONTACTED';
            }
          }

          if (student) {
            student.last_call_date = todayIST;
            student.last_call_disposition = effectiveDisposition;
            student.call_status_today = 'CALLED_TODAY';
            student.active_reminder_date = effectiveFollowUpDate || undefined;
            if (effectiveDisposition === 'CONNECTED') {
              student.last_connected_at = nowIso;
            }

            const taskStatus = isStructured
              ? effectiveConnected === 'YES'
                ? 'COMPLETED'
                : 'ATTEMPTED'
              : effectiveDisposition === 'CONNECTED' || effectiveDisposition === 'WRONG_NUMBER'
              ? 'COMPLETED'
              : 'ATTEMPTED';
            if (openTask) {
              openTask.completion_status = taskStatus;
              if (taskStatus === 'COMPLETED') {
                openTask.completed_at = nowIso;
              } else if (effectiveFollowUpDate) {
                openTask.due_date = effectiveFollowUpDate;
              }
            }
          }

          appendAudit({
            user_name: mentorName,
            user_role: user.role === 'FACULTY' ? 'FACULTY' : 'MENTOR',
            action: 'CALL_SUBMIT',
            entity: isExternalLeadCall ? 'ExternalLeadCallLog' : 'CallLog',
            entity_id: existingLog.id,
            meta: { disposition: effectiveDisposition, duration: recordedDurationSec, callSource },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: mentorName,
              userRole: user.role,
              activityType: 'Add',
              module: 'Mentor Tracking',
              description: `Logged ${effectiveDisposition} call for ${student?.user_name || lead?.name || existingLog.student_id} (${callSource})`,
              status: 'Success',
              recordId: existingLog.id,
              fieldName: 'Call Disposition',
              previousValue: 'Pending Call',
              newValue: String(effectiveDisposition),
            },
            req
          );

          broadcastStateChanged(action, user.id, [mentorId]);
          await flushPostgresPersistence();
          // Return scrubbed callLog if caller is MENTOR (zero quality flags, zero remark leakage)
          const responseCallLog =
            user.role === 'MENTOR'
              ? (() => {
                  const {
                    quality_flags: _qf,
                    quality_flag_reasons: _qfr,
                    is_suspicious: _isSusp,
                    suspicious_reason: _sr,
                    latency_seconds: _lat,
                    ...safeLog
                  } = existingLog;
                  return {
                    ...safeLog,
                    remark: '',
                    attempts: Array.isArray(existingLog.attempts)
                      ? existingLog.attempts.map((a: any) => {
                          const { remark_text: _rt, quality_flags: _aqf, quality_flag_reasons: _aqfr, ...aRest } = a;
                          return aRest;
                        })
                      : undefined,
                  };
                })()
              : existingLog;
          res.json({ ok: true, version: serverState.version, callLog: responseCallLog, persistedToCloud: Boolean(pgPool) });
          return;
        }

        case 'CALL_INBOUND_OVERRIDE': {
          const call = serverState.callLogs.find((c) => c.id === payload.callId);
          if (!call) {
            res.status(404).json({ error: 'Call log not found' });
            return;
          }
          if (user.role !== 'SUPER_ADMIN' && call.mentor_id !== user.id) {
            res.status(403).json({ error: 'Forbidden' });
            return;
          }
          if (call.calendar_date !== todayIST || call.is_locked) {
            res.status(400).json({ error: 'Call log locked: Same-day inbound callback window expires at midnight IST.' });
            return;
          }

          const activity = {
            id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            call_log_id: call.id,
            type: 'INBOUND_UPDATE',
            disposition_after: payload.newDisposition,
            remark_text: String(payload.newRemark || '').trim(),
            reminder_after: payload.clearFollowUp ? undefined : payload.newFollowUpDate,
            by_user: payload.callerName || user.name,
            created_at: nowIso,
          };

          const prevDisp = call.disposition;
          call.activities = [...(call.activities || []), activity];
          call.is_inbound_override = true;
          call.original_disposition = call.original_disposition || call.disposition;
          call.original_remark = call.original_remark || call.remark;
          call.disposition = payload.newDisposition;
          call.remark = `${call.remark} | [Inbound Callback]: ${String(payload.newRemark || '').trim()}`;
          call.override_timestamp = nowIso;

          if (payload.clearFollowUp) {
            call.follow_up_date = undefined;
            call.follow_up_status = 'CLEARED';
          } else if (payload.newFollowUpDate) {
            call.follow_up_date = payload.newFollowUpDate;
            call.follow_up_status = 'PENDING';
          }

          const student = serverState.students.find((s) => s.admission_no === call.student_id);
          if (student) {
            student.last_call_disposition = payload.newDisposition;
            if (payload.newDisposition === 'CONNECTED') student.last_connected_at = nowIso;
            student.active_reminder_date = payload.clearFollowUp ? undefined : payload.newFollowUpDate;
          }

          const task = serverState.campaignAssignments.find(
            (a) => a.student_id === call.student_id && a.mentor_id === call.mentor_id
          );
          if (task && (payload.newDisposition === 'CONNECTED' || payload.newDisposition === 'WRONG_NUMBER')) {
            task.completion_status = 'COMPLETED';
            task.completed_at = nowIso;
          }

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'INBOUND_UPDATE',
            entity: 'CallLog',
            entity_id: call.id,
            meta: { newDisposition: payload.newDisposition },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Mentor Tracking',
              description: `Inbound callback override on call ${call.id} (${prevDisp} -> ${payload.newDisposition})`,
              status: 'Success',
              recordId: call.id,
              fieldName: 'Call Disposition',
              previousValue: String(prevDisp || '—'),
              newValue: String(payload.newDisposition),
            },
            req
          );

          broadcastStateChanged(action, user.id, [call.mentor_id]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, callLog: call, persistedToCloud: Boolean(pgPool) });
          return;
        }

        case 'USER_ADD': {
          const emailLower = String(payload.email || '').trim().toLowerCase();
          const usernameLower = String(payload.username || emailLower).trim().toLowerCase();
          if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower) || !String(payload.name || '').trim()) {
            res.status(400).json({ error: 'Name and valid institutional email are required.' });
            return;
          }
          if (serverState.users.some((u) => u.email && u.email.toLowerCase() === emailLower)) {
            res.status(409).json({ error: `A staff account with email "${emailLower}" already exists.` });
            return;
          }
          if (usernameLower && serverState.users.some((u) => u.username && u.username.toLowerCase() === usernameLower)) {
            res.status(409).json({ error: `A staff account with username "${usernameLower}" already exists.` });
            return;
          }
          const validRole = ['MENTOR', 'SUPER_ADMIN', 'FACULTY'].includes(payload.role)
            ? payload.role
            : 'MENTOR';
          const newUser = {
            id: payload.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ...payload,
            role: validRole,
            email: emailLower,
            username: usernameLower,
            status: payload.status || 'ACTIVE',
            failed_logins: 0,
            created_at: payload.created_at || nowIso,
          };
          delete (newUser as any).password;
          serverState.users.push(newUser);
          const linkedStudentsCount = autoLinkUnmappedStudentsForUser(newUser);
          const codeSynced = syncStateUsersToDefaultUsersFile(serverState);
          void syncDefaultUsersToGitHubIfConfigured(serverState);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'User',
            entity_id: newUser.id,
            meta: { name: newUser.name, role: newUser.role, username: newUser.username, linkedStudentsCount },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Add',
              module: 'Users & Settings',
              description: `Created staff account "${newUser.name}" (${newUser.role})${linkedStudentsCount > 0 ? ` · Auto-linked ${linkedStudentsCount} existing student(s)` : ''}`,
              status: 'Success',
              recordId: newUser.id,
              fieldName: 'Staff Account',
              previousValue: '—',
              newValue: `${newUser.name} · ${newUser.role} · ${newUser.email}`,
              changes: [
                { fieldName: 'Name', previousValue: '—', newValue: String(newUser.name) },
                { fieldName: 'Role', previousValue: '—', newValue: String(newUser.role) },
                { fieldName: 'Email', previousValue: '—', newValue: String(newUser.email) },
                { fieldName: 'Status', previousValue: '—', newValue: String(newUser.status) },
              ],
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({
            ok: true,
            version: serverState.version,
            user: sanitizeUserForClient(newUser),
            linkedStudentsCount,
            persistedToCloud: Boolean(pgPool),
            syncedToCode: codeSynced,
          });
          return;
        }

        case 'USER_UPDATE': {
          const idx = serverState.users.findIndex((u) => u.id === payload.id);
          if (idx === -1) {
            res.status(404).json({ error: 'User not found' });
            return;
          }
          const prevUser = { ...serverState.users[idx] };
          const partial = { ...(payload.partial || {}) };
          if (partial.email) {
            const nextEmail = String(partial.email).trim().toLowerCase();
            if (serverState.users.some((u) => u.id !== payload.id && u.email && u.email.toLowerCase() === nextEmail)) {
              res.status(409).json({ error: `Another account already uses email "${nextEmail}".` });
              return;
            }
            partial.email = nextEmail;
          }
          if (partial.username !== undefined) {
            const nextUsername = String(partial.username || partial.email || serverState.users[idx].email || '').trim().toLowerCase();
            if (nextUsername && serverState.users.some((u) => u.id !== payload.id && u.username && u.username.toLowerCase() === nextUsername)) {
              res.status(409).json({ error: `Another account already uses username "${nextUsername}".` });
              return;
            }
            partial.username = nextUsername;
          }
          if (partial.password_hash) {
            partial.password = undefined;
          }
          // Any Admin profile edit also clears previous login lockouts cleanly
          partial.failed_logins = 0;
          partial.locked_until = undefined;
          serverState.users[idx] = { ...serverState.users[idx], ...partial };
          const nextUser = serverState.users[idx];
          const linkedStudentsCount = autoLinkUnmappedStudentsForUser(nextUser);
          const codeSynced = syncStateUsersToDefaultUsersFile(serverState);
          void syncDefaultUsersToGitHubIfConfigured(serverState);
          wsClients.forEach((client) => {
            if (client.userId === payload.id) {
              client.role = nextUser.role;
              if (nextUser.status === 'INACTIVE') {
                try { client.ws.close(4001, 'Account deactivated'); } catch {}
              }
            }
          });
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'User',
            entity_id: payload.id,
            meta: {
              name: nextUser.name,
              role: nextUser.role,
              status: nextUser.status,
              passwordChanged: Boolean(partial.password_hash),
            },
          });

          const userChanges: { fieldName: string; previousValue: string; newValue: string }[] = [];
          if (prevUser.name !== nextUser.name) {
            userChanges.push({ fieldName: 'Name', previousValue: String(prevUser.name || '—'), newValue: String(nextUser.name || '—') });
          }
          if (prevUser.email !== nextUser.email) {
            userChanges.push({ fieldName: 'Email', previousValue: String(prevUser.email || '—'), newValue: String(nextUser.email || '—') });
          }
          if (prevUser.role !== nextUser.role) {
            userChanges.push({ fieldName: 'Role', previousValue: String(prevUser.role || '—'), newValue: String(nextUser.role || '—') });
          }
          if (prevUser.department !== nextUser.department) {
            userChanges.push({ fieldName: 'Department', previousValue: String(prevUser.department || '—'), newValue: String(nextUser.department || '—') });
          }
          if ((prevUser.status || 'ACTIVE') !== (nextUser.status || 'ACTIVE')) {
            userChanges.push({ fieldName: 'Account Status', previousValue: String(prevUser.status || 'ACTIVE'), newValue: String(nextUser.status || 'ACTIVE') });
          }
          if (Number(prevUser.daily_call_goal || 0) !== Number(nextUser.daily_call_goal || 0)) {
            userChanges.push({ fieldName: 'Daily Call Goal', previousValue: String(prevUser.daily_call_goal || 0), newValue: String(nextUser.daily_call_goal || 0) });
          }
          if (partial.password_hash) {
            userChanges.push({ fieldName: 'Password', previousValue: '********', newValue: 'Reset / Updated' });
          }

          if (partial.password_hash) {
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Password Change',
                module: 'Users & Settings',
                description: `Password reset/updated for "${nextUser.name}" (${nextUser.email})`,
                status: 'Success',
                recordId: nextUser.id,
                fieldName: 'Password',
                previousValue: '********',
                newValue: 'Reset / Updated',
                changes: userChanges,
              },
              req
            );
          }
          if (prevUser.role !== nextUser.role) {
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Permission Change',
                module: 'Users & Settings',
                description: `Changed role for "${nextUser.name}" from ${prevUser.role} to ${nextUser.role}`,
                status: 'Success',
                recordId: nextUser.id,
                fieldName: 'Role / Permission',
                previousValue: String(prevUser.role),
                newValue: String(nextUser.role),
                changes: userChanges,
              },
              req
            );
          } else if ((prevUser.status || 'ACTIVE') !== (nextUser.status || 'ACTIVE')) {
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Account Status',
                module: 'Users & Settings',
                description: `${nextUser.status === 'INACTIVE' ? 'Deactivated' : 'Activated'} account for "${nextUser.name}"`,
                status: 'Success',
                recordId: nextUser.id,
                fieldName: 'Account Status',
                previousValue: String(prevUser.status || 'ACTIVE'),
                newValue: String(nextUser.status || 'ACTIVE'),
                changes: userChanges,
              },
              req
            );
          } else if (userChanges.length > 0 && !partial.password_hash) {
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Edit',
                module: 'Users & Settings',
                description: `Updated staff profile for "${nextUser.name}" (${userChanges.map((c) => c.fieldName).join(', ')})`,
                status: 'Success',
                recordId: nextUser.id,
                fieldName: userChanges[0].fieldName,
                previousValue: userChanges[0].previousValue,
                newValue: userChanges[0].newValue,
                changes: userChanges,
              },
              req
            );
          }
          broadcastStateChanged(action, user.id, [payload.id]);
          await flushPostgresPersistence();
          res.json({
            ok: true,
            version: serverState.version,
            user: sanitizeUserForClient(nextUser),
            linkedStudentsCount,
            persistedToCloud: Boolean(pgPool),
            syncedToCode: codeSynced,
          });
          return;
        }

        case 'USERS_BULK_IMPORT': {
          const incoming: any[] = Array.isArray(payload.users) ? payload.users : [];
          if (incoming.length === 0) {
            res.status(400).json({ error: 'No staff records provided for bulk import.' });
            return;
          }
          const existingEmails = new Set(
            serverState.users.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
          );
          const existingUsernames = new Set(
            serverState.users.map((u) => String(u.username || u.email || '').trim().toLowerCase()).filter(Boolean)
          );

          const addedUsers: any[] = [];
          let skippedDuplicates = 0;
          let totalLinkedStudents = 0;

          incoming.forEach((raw) => {
            const nameClean = String(raw?.name || '').replace(/\s+/g, ' ').trim();
            const emailLower = String(raw?.email || '').trim().toLowerCase();
            const usernameLower = String(raw?.username || emailLower).trim().toLowerCase();
            const passwordHash = String(raw?.password_hash || '').trim();
            if (!nameClean || !emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower) || !passwordHash) {
              skippedDuplicates++;
              return;
            }
            if (existingEmails.has(emailLower) || (usernameLower && existingUsernames.has(usernameLower))) {
              skippedDuplicates++;
              return;
            }
            const validRole = ['MENTOR', 'SUPER_ADMIN', 'FACULTY'].includes(raw.role) ? raw.role : 'MENTOR';
            const createdUser = {
              id: raw.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: nameClean,
              email: emailLower,
              username: usernameLower,
              role: validRole,
              department:
                String(raw.department || '').trim() ||
                (validRole === 'SUPER_ADMIN'
                  ? 'Administrator'
                  : validRole === 'FACULTY'
                  ? 'Faculty Member'
                  : 'Senior Academic Mentor'),
              mobile_number: String(raw.mobile_number || '').trim(),
              daily_call_goal:
                typeof raw.daily_call_goal === 'number' && raw.daily_call_goal >= 0
                  ? Math.floor(raw.daily_call_goal)
                  : validRole === 'MENTOR'
                  ? 60
                  : 0,
              status: 'ACTIVE',
              must_change_password: raw.must_change_password !== false,
              password_hash: passwordHash,
              failed_logins: 0,
              created_at: raw.created_at || nowIso,
            };
            existingEmails.add(emailLower);
            if (usernameLower) existingUsernames.add(usernameLower);
            serverState.users.push(createdUser);
            totalLinkedStudents += autoLinkUnmappedStudentsForUser(createdUser);
            addedUsers.push(createdUser);
          });

          if (addedUsers.length === 0) {
            res.status(409).json({
              error: 'All uploaded staff accounts already exist or failed server validation.',
            });
            return;
          }

          const codeSynced = syncStateUsersToDefaultUsersFile(serverState);
          void syncDefaultUsersToGitHubIfConfigured(serverState);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'User',
            entity_id: `bulk-${addedUsers.length}`,
            meta: {
              addedCount: addedUsers.length,
              skippedDuplicates,
              totalLinkedStudents,
              fileName: payload.fileName || 'Staff_Import.xlsx',
            },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Import',
              module: 'Users & Settings',
              description: `Bulk imported ${addedUsers.length} staff accounts (${skippedDuplicates} skipped, ${totalLinkedStudents} existing students auto-linked)`,
              status: 'Success',
              totalRecords: incoming.length,
              successfulRecords: addedUsers.length,
              failedRecords: 0,
              duplicateRecords: skippedDuplicates,
              fileName: payload.fileName || 'Staff_Import.xlsx',
              fileType: 'XLSX/CSV',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({
            ok: true,
            version: serverState.version,
            addedUsers: addedUsers.map(sanitizeUserForClient),
            addedCount: addedUsers.length,
            skippedDuplicates,
            linkedStudentsCount: totalLinkedStudents,
            persistedToCloud: Boolean(pgPool),
            syncedToCode: codeSynced,
          });
          return;
        }

        case 'USER_DELETE': {
          const targetId = payload.id;
          if (!targetId) {
            res.status(400).json({ error: 'User ID is required.' });
            return;
          }
          if (targetId === user.id) {
            res.status(400).json({ error: 'You cannot delete your own active administrator account.' });
            return;
          }
          const targetIdx = serverState.users.findIndex((u) => u.id === targetId);
          if (targetIdx === -1) {
            res.status(404).json({ error: 'User not found' });
            return;
          }
          const removed = serverState.users[targetIdx];
          serverState.users.splice(targetIdx, 1);
          const codeSynced = syncStateUsersToDefaultUsersFile(serverState);
          void syncDefaultUsersToGitHubIfConfigured(serverState);
          wsClients.forEach((client) => {
            if (client.userId === targetId) {
              try { client.ws.close(4001, 'Account deleted'); } catch {}
            }
          });
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'User',
            entity_id: targetId,
            meta: { deletedName: removed.name, deletedEmail: removed.email },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: 'Users & Settings',
              description: `Deleted staff account "${removed.name}" (${removed.email})`,
              status: 'Success',
              recordId: targetId,
              fieldName: 'Staff Account',
              previousValue: `${removed.name} (${removed.role})`,
              newValue: 'Deleted',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, persistedToCloud: Boolean(pgPool), syncedToCode: codeSynced });
          return;
        }

        case 'SECURITY_ALERT': {
          const detail = String(payload.detail || `Screenshot Attempt by ${user.name}`).slice(0, 200);
          const shortcut = String(payload.shortcut || 'CAPTURE_SHORTCUT').slice(0, 80);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SECURITY_ALERT',
            entity: 'PrivacyShield',
            entity_id: detail,
            meta: { shortcut, detail, userId: user.id, timestamp: nowIso },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Security Alert',
              module: 'CRM Security',
              description: detail,
              status: 'Failed',
              errorMessage: `Blocked shortcut: ${shortcut}`,
              recordId: user.id,
            },
            req
          );
          broadcastStateChanged(action, user.id, []);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'CAMPAIGN_CREATE': {
          const newCamp = {
            id: payload.id || `camp-${Date.now()}`,
            title: String(payload.title || '').trim(),
            purpose: String(payload.purpose || '').trim(),
            session_id: payload.session_id || serverState.activeSessionId,
            assignment_date: payload.assignment_date || todayIST,
            due_date: payload.due_date,
            outcome_options:
              Array.isArray(payload.outcome_options) && payload.outcome_options.length > 0
                ? payload.outcome_options
                : ['Connected', 'Callback Requested', 'Wrong Number'],
            target_mentor_ids: payload.target_mentor_ids || [],
            status: 'ACTIVE',
            created_at: nowIso,
          };
          serverState.campaigns.unshift(newCamp);
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Add',
              module: 'Campaigns',
              description: `Created campaign "${newCamp.title}" (${newCamp.purpose})`,
              status: 'Success',
              recordId: newCamp.id,
              fieldName: 'Campaign',
              previousValue: '—',
              newValue: `${newCamp.title} (${newCamp.purpose})`,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, campaign: newCamp });
          return;
        }

        case 'CAMPAIGN_UPDATE': {
          const idx = serverState.campaigns.findIndex((c) => c.id === payload.id);
          if (idx === -1) {
            res.status(404).json({ error: 'Campaign not found' });
            return;
          }
          const prevCamp = { ...serverState.campaigns[idx] };
          serverState.campaigns[idx] = { ...serverState.campaigns[idx], ...(payload.partial || {}) };
          const nextCamp = serverState.campaigns[idx];
          const campChanges: { fieldName: string; previousValue: string; newValue: string }[] = [];
          if (prevCamp.title !== nextCamp.title) campChanges.push({ fieldName: 'Title', previousValue: String(prevCamp.title || ''), newValue: String(nextCamp.title || '') });
          if (prevCamp.purpose !== nextCamp.purpose) campChanges.push({ fieldName: 'Purpose', previousValue: String(prevCamp.purpose || ''), newValue: String(nextCamp.purpose || '') });
          if (prevCamp.status !== nextCamp.status) campChanges.push({ fieldName: 'Status', previousValue: String(prevCamp.status || ''), newValue: String(nextCamp.status || '') });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Campaigns',
              description: `Updated campaign "${nextCamp.title}"`,
              status: 'Success',
              recordId: nextCamp.id,
              fieldName: campChanges[0]?.fieldName || 'Campaign',
              previousValue: campChanges[0]?.previousValue || '—',
              newValue: campChanges[0]?.newValue || nextCamp.title,
              changes: campChanges,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'CAMPAIGN_DELETE': {
          const idx = serverState.campaigns.findIndex((c) => c.id === payload.id);
          if (idx === -1) {
            res.status(404).json({ error: 'Campaign not found' });
            return;
          }
          const prevStatus = serverState.campaigns[idx].status || 'ACTIVE';
          const campTitle = serverState.campaigns[idx].title || payload.id;
          serverState.campaigns[idx].status = 'DELETED';
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'Campaign',
            entity_id: payload.id,
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: 'Campaigns',
              description: `Deleted campaign "${campTitle}"`,
              status: 'Success',
              recordId: payload.id,
              fieldName: 'Campaign Status',
              previousValue: String(prevStatus),
              newValue: 'DELETED',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'BULK_ASSIGN': {
          const campaign = serverState.campaigns.find((c) => c.id === payload.campaignId);
          if (!campaign) {
            res.status(404).json({ error: 'Campaign not found' });
            return;
          }
          const rawAdmNos: string[] = Array.isArray(payload.admissionNos) ? payload.admissionNos : [];
          const deactiveAdmSet = new Set(
            serverState.students.filter((s) => s.status === 'DEACTIVE').map((s) => s.admission_no)
          );
          const admissionNos = rawAdmNos.filter((adm) => !deactiveAdmSet.has(adm));
          if (admissionNos.length === 0) {
            res.status(400).json({ error: 'No active students selected for calling allocation (deactive students are excluded).' });
            return;
          }
          const mentorIds: string[] = Array.isArray(payload.targetMentorIds) ? payload.targetMentorIds : [];
          if (mentorIds.length === 0) {
            res.status(400).json({ error: 'Please select at least one mentor.' });
            return;
          }
          const assignDate = payload.assignedDate || todayIST;
          const baseCount = Math.floor(admissionNos.length / mentorIds.length);
          const remainder = admissionNos.length % mentorIds.length;
          let currentIndex = 0;

          mentorIds.forEach((mentorId, idx) => {
            const take = baseCount + (idx < remainder ? 1 : 0);
            const slice = admissionNos.slice(currentIndex, currentIndex + take);
            currentIndex += take;
            slice.forEach((admNo) => {
              serverState.campaignAssignments.push({
                id: `asg-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                campaign_id: campaign.id,
                campaign_title: campaign.title,
                campaign_purpose: campaign.purpose,
                call_source: payload.callSource,
                source_record_name: payload.sourceRecordName,
                priority: payload.priority || 'Normal',
                student_id: admNo,
                mentor_id: mentorId,
                assigned_date: assignDate,
                due_date: payload.dueDate,
                completion_status: 'ASSIGNED',
                assigned_by: user.name,
              });
            });
          });

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'Campaign',
            entity_id: campaign.id,
            meta: { totalAssigned: admissionNos.length, mentorIds },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Bulk Update',
              module: 'Campaigns',
              description: `Bulk assigned ${admissionNos.length} student(s) to ${mentorIds.length} mentor(s) in "${campaign.title}"`,
              status: 'Success',
              recordId: campaign.id,
              fieldName: 'Mentor Call Assignments',
              previousValue: '0',
              newValue: `${admissionNos.length} assigned`,
            },
            req
          );

          broadcastStateChanged(action, user.id, mentorIds);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, assignedCount: admissionNos.length });
          return;
        }

        case 'LEADS_ASSIGN': {
          const leadIds: string[] = Array.isArray(payload.leadIds) ? payload.leadIds : [];
          const assignDate = payload.assignedDate || todayIST;
          serverState.externalLeads.forEach((l) => {
            if (leadIds.includes(l.id)) {
              l.assigned_to = payload.mentorId;
              l.assigned_date = assignDate;
            }
          });
          const mentorName = serverState.users.find((u) => u.id === payload.mentorId)?.name || payload.mentorId;
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Bulk Update',
              module: 'External Leads',
              description: `Assigned ${leadIds.length} lead record(s) to ${mentorName}`,
              status: 'Success',
              recordId: payload.mentorId || 'leads',
              fieldName: 'Lead Assignee',
              previousValue: 'Unassigned',
              newValue: `${mentorName} (${leadIds.length} leads)`,
            },
            req
          );
          broadcastStateChanged(action, user.id, payload.mentorId ? [payload.mentorId] : undefined);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'LEADS_ADD_BATCH': {
          const uploadBatchId = payload.uploadBatchId ? String(payload.uploadBatchId) : undefined;
          const incoming: any[] = (Array.isArray(payload.leads) ? payload.leads : []).map((l: any) => ({
            ...l,
            upload_batch_id: l.upload_batch_id || uploadBatchId,
          }));
          serverState.externalLeads = [...incoming, ...serverState.externalLeads];
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Import',
              module: 'External Leads',
              description: `Imported ${incoming.length} external/internal lead records`,
              status: 'Success',
              totalRecords: incoming.length,
              successfulRecords: incoming.filter((l) => !l.possible_duplicate).length,
              failedRecords: 0,
              duplicateRecords: incoming.filter((l) => l.possible_duplicate).length,
              fileName: payload.fileName || 'Leads_Import.xlsx',
              fileType: 'XLSX/CSV',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ADMISSIONS_REGISTER': {
          const incoming: any[] = Array.isArray(payload.students) ? payload.students : [];
          const batchStatuses = serverState.settings?.batch_statuses || {};

          // Reject NEW admissions targeting a deactivated batch
          const existingAdmSet = new Set(
            serverState.students.filter((s) => !s.deleted_at).map((s) => String(s.admission_no).trim())
          );
          for (const st of incoming) {
            const adm = String(st?.admission_no || '').trim();
            const bName = String(st?.batch_name || '').trim();
            if (adm && !existingAdmSet.has(adm) && bName && batchStatuses[bName] === 'INACTIVE') {
              res.status(400).json({
                error: `Batch "${bName}" is currently INACTIVE and cannot accept new admissions.`,
              });
              return;
            }
          }

          const uploadBatchId = payload.uploadBatchId ? String(payload.uploadBatchId) : undefined;
          const activeStaff = [...serverState.users]
            .filter((u) => (u.status || 'ACTIVE') !== 'INACTIVE')
            .sort((a, b) => (a.role === 'MENTOR' ? 0 : 1) - (b.role === 'MENTOR' ? 0 : 1));

          let addedCount = 0;
          let updatedCount = 0;
          const insertedRecords: any[] = [];
          incoming.forEach((rawSt) => {
            const st = { ...rawSt };
            const cleanMName = String(st.mentor_name || '').replace(/\s+/g, ' ').trim();
            if (cleanMName) st.mentor_name = cleanMName;
            if (!st.mentor_id && cleanMName) {
              const lowerExact = cleanMName.toLowerCase();
              const lowerStripped = normMentorName(cleanMName);
              const matchedUser =
                activeStaff.find((u) => u.name.trim().toLowerCase() === lowerExact) ||
                (lowerStripped
                  ? activeStaff.find((u) => normMentorName(u.name) === lowerStripped)
                  : undefined);
              if (matchedUser) {
                st.mentor_id = matchedUser.id;
              }
            }
            const adm = String(st?.admission_no || '').trim();
            const idx = serverState.students.findIndex((s) => s.admission_no === adm);
            if (idx >= 0) {
              const existing = serverState.students[idx];
              const hasManualTransfer = Array.isArray(existing.batch_history) && existing.batch_history.length > 0;
              const revertedFromManualBatch =
                hasManualTransfer &&
                Boolean(st.batch_name) &&
                existing.batch_history.some((bh: any) => bh.fromBatch === st.batch_name) &&
                st.batch_name !== existing.batch_name;
              const latestTransfer = hasManualTransfer
                ? existing.batch_history[existing.batch_history.length - 1]
                : undefined;
              const revertedFromManualCourse =
                revertedFromManualBatch &&
                Boolean(latestTransfer?.toCourse) &&
                Boolean(existing.course_name) &&
                (!st.course_name || existing.batch_history.some((bh: any) => bh.fromCourse === st.course_name));

              serverState.students[idx] = {
                ...existing,
                ...st,
                batch_name: revertedFromManualBatch ? existing.batch_name : (st.batch_name || existing.batch_name),
                course_name: revertedFromManualCourse ? existing.course_name : (st.course_name || existing.course_name),
                deleted_at: undefined,
              };
              updatedCount++;
            } else {
              if (uploadBatchId && !st.upload_batch_id) {
                st.upload_batch_id = uploadBatchId;
              }
              serverState.students.push(st);
              insertedRecords.push(st);
              addedCount++;
            }
          });

          const recovery = backupManager.autoRecoverForNewAdmissions({
            liveState: serverState,
            incomingStudents: insertedRecords,
            existingAdmissionNosBeforeAdd: existingAdmSet,
          });

          serverState.students = processInitialStudents(serverState.students);
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Import',
              module: 'Student Directory',
              description: `Registered ${incoming.length} student admissions (${addedCount} new, ${updatedCount} updated${recovery.autoRecoveredCount > 0 ? `, ${recovery.autoRecoveredCount} auto-recovered from backup` : ''})`,
              status: 'Success',
              recordId: `adm-batch-${incoming.length}`,
              totalRecords: incoming.length,
              successfulRecords: addedCount + updatedCount,
              failedRecords: 0,
              duplicateRecords: incoming.filter((s) => s.is_potential_duplicate).length,
              fileName: payload.fileName || 'Admissions_Batch.xlsx',
              fileType: 'XLSX/CSV',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, addedCount, updatedCount, recovery });
          return;
        }

        case 'STUDENT_CHANGE_BATCH': {
          const admNo = String(payload.admissionNo || '').trim();
          const targetBatch = String(payload.targetBatch || '').trim();
          const targetCourse = payload.targetCourse ? String(payload.targetCourse).trim() : '';
          const reason = payload.reason ? String(payload.reason).trim() : '';
          if (!admNo || !targetBatch) {
            res.status(400).json({ error: 'Admission number and target active batch are required.' });
            return;
          }
          const batchStatuses = serverState.settings?.batch_statuses || {};
          if (batchStatuses[targetBatch] === 'INACTIVE') {
            res.status(400).json({ error: `Target batch "${targetBatch}" is inactive. Activate it before transferring students.` });
            return;
          }
          const targetIdx = serverState.students.findIndex((s) => s.admission_no === admNo && !s.deleted_at);
          if (targetIdx === -1) {
            res.status(404).json({ error: `Active admission #${admNo} not found.` });
            return;
          }
          const st = serverState.students[targetIdx];
          const fromBatch = st.batch_name || 'General';
          const fromCourse = st.course_name || '';
          if (fromBatch === targetBatch && (!targetCourse || targetCourse === fromCourse)) {
            res.status(400).json({ error: `Admission #${admNo} is already enrolled in "${targetBatch}".` });
            return;
          }

          if (!Array.isArray(st.batch_history)) st.batch_history = [];
          st.batch_history.push({
            fromBatch,
            toBatch: targetBatch,
            ...(fromCourse ? { fromCourse } : {}),
            ...(targetCourse ? { toCourse: targetCourse } : {}),
            changedBy: user.name,
            changedAt: nowIso,
            ...(reason ? { reason } : {}),
          });
          st.batch_name = targetBatch;
          if (targetCourse) st.course_name = targetCourse;
          st.updated_at = nowIso;

          serverState.students = processInitialStudents(serverState.students);
          const updatedStudent = serverState.students.find((s) => s.admission_no === admNo) || st;

          appendStudentChangeHistory({
            student_id: admNo,
            profile_key: resolveStudentIdentityKey(updatedStudent),
            student_name: st.user_name || st.student_name || admNo,
            change_type: 'BATCH_CHANGE',
            old_value: fromBatch,
            new_value: targetBatch,
            changed_by: user.name,
            changed_by_id: user.id,
            reason,
          });

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'StudentBatchTransfer',
            entity_id: admNo,
            meta: { fromBatch, toBatch: targetBatch, reason },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Student Directory',
              description: `Changed batch for ${st.user_name} (#${admNo}) from "${fromBatch}" to "${targetBatch}"`,
              status: 'Success',
              recordId: admNo,
              fieldName: 'Batch Name',
              previousValue: fromBatch,
              newValue: targetBatch,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, student: updatedStudent });
          return;
        }

        case 'STUDENT_STATUS_UPDATE': {
          const targetStatus = payload.status === 'DEACTIVE' ? 'DEACTIVE' : payload.status === 'ACTIVE' ? 'ACTIVE' : null;
          if (!targetStatus) {
            res.status(400).json({ error: 'Valid student status (ACTIVE or DEACTIVE) is required.' });
            return;
          }
          const admList: string[] = Array.isArray(payload.admissionNumbers)
            ? payload.admissionNumbers.map((x: any) => String(x || '').trim()).filter(Boolean)
            : payload.admissionNo
            ? [String(payload.admissionNo).trim()]
            : [];
          const profileKeyInput = payload.profileKey ? String(payload.profileKey).trim() : '';
          const reason = payload.reason ? String(payload.reason).trim() : '';

          const matched = serverState.students.filter((s) => {
            if (s.deleted_at) return false;
            if (admList.length > 0 && admList.includes(String(s.admission_no).trim())) return true;
            if (profileKeyInput && resolveStudentIdentityKey(s) === profileKeyInput) return true;
            return false;
          });

          if (matched.length === 0) {
            res.status(404).json({ error: 'Student record not found.' });
            return;
          }

          const allDeactive = matched.every((s) => s.status === 'DEACTIVE');
          const prevStatus: 'ACTIVE' | 'DEACTIVE' = allDeactive ? 'DEACTIVE' : 'ACTIVE';
          if (prevStatus === targetStatus) {
            res.status(400).json({ error: `Student is already ${targetStatus}.` });
            return;
          }

          matched.forEach((s) => {
            s.status = targetStatus;
            s.updated_at = nowIso;
          });

          const primary = matched[0];
          const resolvedKey = profileKeyInput || resolveStudentIdentityKey(primary);
          appendStudentChangeHistory({
            student_id: primary.admission_no,
            profile_key: resolvedKey,
            student_name: primary.user_name || primary.student_name || primary.admission_no,
            change_type: targetStatus,
            old_value: prevStatus,
            new_value: targetStatus,
            changed_by: user.name,
            changed_by_id: user.id,
            reason,
          });

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'StudentStatus',
            entity_id: primary.admission_no,
            meta: { prevStatus, newStatus: targetStatus, admissionNos: matched.map((m) => m.admission_no), reason },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Student Directory',
              description: `Marked ${primary.user_name || primary.admission_no} (#${primary.admission_no}) ${targetStatus}`,
              status: 'Success',
              recordId: primary.admission_no,
              fieldName: 'Student Status',
              previousValue: prevStatus,
              newValue: targetStatus,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({
            ok: true,
            version: serverState.version,
            status: targetStatus,
            updatedAdmissionNos: matched.map((m) => m.admission_no),
          });
          return;
        }

        case 'BATCH_STATUS_UPDATE': {
          const batchName = String(payload.batchName || '').trim();
          const status = payload.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
          if (!batchName) {
            res.status(400).json({ error: 'Batch name is required.' });
            return;
          }
          if (!serverState.settings.batch_statuses || typeof serverState.settings.batch_statuses !== 'object') {
            serverState.settings.batch_statuses = {};
          }
          const prevStatus = serverState.settings.batch_statuses[batchName] || 'ACTIVE';
          serverState.settings.batch_statuses[batchName] = status;

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'BatchStatus',
            entity_id: batchName,
            meta: { previousStatus: prevStatus, newStatus: status },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Student Directory',
              description: `${status === 'INACTIVE' ? 'Deactivated' : 'Activated'} batch "${batchName}"`,
              status: 'Success',
              recordId: batchName,
              fieldName: 'Batch Status',
              previousValue: prevStatus,
              newValue: status,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({
            ok: true,
            version: serverState.version,
            batchStatuses: serverState.settings.batch_statuses,
          });
          return;
        }

        case 'EXAMS_ADD': {
          const uploadBatchId = payload.uploadBatchId ? String(payload.uploadBatchId) : undefined;
          const results: any[] = (Array.isArray(payload.results) ? payload.results : []).map((r: any) => ({
            ...r,
            upload_batch_id: r.upload_batch_id || uploadBatchId,
          }));
          serverState.exams = [...results, ...serverState.exams];
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Import',
              module: 'Exam Analysis',
              description: `Imported ${results.length} exam result record(s)`,
              status: 'Success',
              totalRecords: results.length,
              successfulRecords: results.length,
              failedRecords: 0,
              fileName: payload.fileName || 'Exam_Results.xlsx',
              fileType: 'XLSX/CSV',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'EXAM_DEF_UPSERT': {
          const def = payload.examDef;
          if (!def || !def.id || !String(def.name || '').trim()) {
            res.status(400).json({ error: 'Invalid exam definition payload' });
            return;
          }
          if (!Array.isArray(serverState.examDefinitions)) serverState.examDefinitions = [];
          const idx = serverState.examDefinitions.findIndex((e) => e.id === def.id);
          const prevDef = idx >= 0 ? { ...serverState.examDefinitions[idx] } : null;
          if (idx >= 0) serverState.examDefinitions[idx] = def;
          else serverState.examDefinitions.push(def);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'ExamDefinition',
            entity_id: def.id,
            meta: { name: def.name, course: def.course, date: def.date },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: prevDef ? 'Edit' : 'Add',
              module: 'Exam Analysis',
              description: prevDef
                ? `Updated exam definition "${def.name}" (${def.course})`
                : `Created exam definition "${def.name}" (${def.course})`,
              status: 'Success',
              recordId: def.id,
              fieldName: 'Exam Definition',
              previousValue: prevDef ? `${prevDef.name} (${prevDef.maxMarks} marks)` : '—',
              newValue: `${def.name} (${def.maxMarks} marks)`,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, examDef: def });
          return;
        }

        case 'EXAM_DEF_DELETE': {
          const examId = String(payload.examId || '');
          const prevDef = (serverState.examDefinitions || []).find((e) => e.id === examId);
          serverState.examDefinitions = (serverState.examDefinitions || []).filter((e) => e.id !== examId);
          serverState.examScores = (serverState.examScores || []).filter((sc) => sc.examId !== examId);
          serverState.examCallFollowups = (serverState.examCallFollowups || []).filter((f) => f.examId !== examId);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'ExamDefinitionDelete',
            entity_id: examId,
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: 'Exam Analysis',
              description: `Deleted exam definition "${prevDef?.name || examId}" and linked scores`,
              status: 'Success',
              recordId: examId,
              fieldName: 'Exam Definition',
              previousValue: prevDef ? `${prevDef.name} (${prevDef.course})` : examId,
              newValue: 'Deleted',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'EXAM_SCORES_IMPORT': {
          const examId = String(payload.examId || '');
          const scores: any[] = Array.isArray(payload.scores) ? payload.scores : [];
          const legacyResults: any[] = Array.isArray(payload.legacyResults) ? payload.legacyResults : [];
          if (!Array.isArray(serverState.examScores)) serverState.examScores = [];
          const hadExistingScores = serverState.examScores.some((sc) => sc.examId === examId);
          const examObj = (serverState.examDefinitions || []).find((e) => e.id === examId);

          scores.forEach((incoming) => {
            const idx = serverState.examScores!.findIndex(
              (sc) =>
                sc.examId === incoming.examId &&
                sc.studentId === incoming.studentId &&
                sc.subject.toLowerCase() === String(incoming.subject || '').toLowerCase()
            );
            if (idx >= 0) serverState.examScores![idx] = incoming;
            else serverState.examScores!.push(incoming);
          });

          legacyResults.forEach((leg) => {
            const idx = serverState.exams.findIndex(
              (e) =>
                e.student_id === leg.student_id &&
                e.exam_name === leg.exam_name &&
                e.exam_date === leg.exam_date
            );
            if (idx >= 0) serverState.exams[idx] = leg;
            else serverState.exams.unshift(leg);
          });

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'UPLOAD',
            entity: 'ExamScores',
            entity_id: examId,
            meta: { importedRows: scores.length },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: hadExistingScores ? 'Replace' : 'Import',
              module: 'Exam Analysis',
              description: `${hadExistingScores ? 'Updated/Replaced' : 'Imported'} ${scores.length} verified exam score entries for "${examObj?.name || examId}"`,
              status: 'Success',
              recordId: examId,
              fileName: payload.fileName || `${(examObj?.name || examId).replace(/[^a-z0-9]+/gi, '_')}_Marks.xlsx`,
              fileType: 'XLSX/CSV',
              totalRecords: scores.length,
              successfulRecords: scores.length,
              failedRecords: 0,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, imported: scores.length });
          return;
        }

        case 'EXAM_CALL_UPDATE': {
          const rec = payload.record;
          if (!rec || !rec.key || !rec.examId || !rec.studentId) {
            res.status(400).json({ error: 'Invalid exam follow-up record' });
            return;
          }
          if (!Array.isArray(serverState.examCallFollowups)) serverState.examCallFollowups = [];
          const existing = serverState.examCallFollowups.find((f) => f.key === rec.key);
          const student = serverState.students.find((s) => s.admission_no === rec.studentId && !s.deleted_at);

          if (user.role !== 'SUPER_ADMIN') {
            const isAssigned =
              existing?.assignedMentorId === user.id ||
              (!existing?.assignedMentorId && student?.mentor_id === user.id);
            if (!isAssigned) {
              res.status(403).json({ error: 'Forbidden: You can only update your assigned students.' });
              return;
            }
          }

          const cleanRec = {
            ...rec,
            assignedMentorId:
              user.role === 'SUPER_ADMIN'
                ? rec.assignedMentorId || ''
                : existing?.assignedMentorId || student?.mentor_id || user.id,
            assignedMentorName:
              user.role === 'SUPER_ADMIN'
                ? rec.assignedMentorName || ''
                : existing?.assignedMentorName || student?.mentor_name || user.name,
            updatedAt: nowIso,
            updatedBy: user.name,
          };

          const idx = serverState.examCallFollowups.findIndex((f) => f.key === rec.key);
          if (idx >= 0) serverState.examCallFollowups[idx] = cleanRec;
          else serverState.examCallFollowups.unshift(cleanRec);

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'CALL_SUBMIT',
            entity: 'ExamAtRiskFollowup',
            entity_id: rec.studentId,
            meta: { examId: rec.examId, callStatus: cleanRec.callStatus },
          });
          broadcastStateChanged(action, user.id, cleanRec.assignedMentorId ? [cleanRec.assignedMentorId] : undefined);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, record: cleanRec });
          return;
        }

        case 'EXAM_RULES_UPDATE': {
          const current = { ...DEFAULT_EXAM_RULES, ...(serverState.settings?.exam_rules || {}) };
          const nextRules: ExamRulesConfig = {
            topperMinPct: Math.min(100, Math.max(50, Number(payload.topperMinPct ?? current.topperMinPct))),
            goodMinPct: Math.min(99, Math.max(30, Number(payload.goodMinPct ?? current.goodMinPct))),
            averageMinPct: Math.min(90, Math.max(10, Number(payload.averageMinPct ?? current.averageMinPct))),
            dropAlertPts: Math.min(80, Math.max(5, Number(payload.dropAlertPts ?? current.dropAlertPts))),
            consecutiveDeclineCount: Math.max(2, Number(payload.consecutiveDeclineCount ?? current.consecutiveDeclineCount)),
          };
          serverState.settings.exam_rules = nextRules;
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'ExamRules',
            entity_id: 'exam-rules',
            meta: nextRules,
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Exam Analysis',
              description: 'Updated exam classification and risk thresholds',
              status: 'Success',
              recordId: 'exam-rules',
              fieldName: 'Exam Rules',
              previousValue: `Topper>=${current.topperMinPct}%, Drop>=${current.dropAlertPts}pts`,
              newValue: `Topper>=${nextRules.topperMinPct}%, Drop>=${nextRules.dropAlertPts}pts`,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, rules: nextRules });
          return;
        }

        case 'EXAM_BACKUP_RESTORE': {
          if (Array.isArray(payload.examDefinitions)) {
            serverState.examDefinitions = payload.examDefinitions;
          }
          if (Array.isArray(payload.examScores)) {
            serverState.examScores = payload.examScores;
          }
          if (Array.isArray(payload.examCallFollowups)) {
            serverState.examCallFollowups = payload.examCallFollowups;
          }
          if (payload.examRules) {
            serverState.settings.exam_rules = { ...DEFAULT_EXAM_RULES, ...payload.examRules };
          }
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'ExamBackupRestore',
            entity_id: 'exam-module',
            meta: {
              examsCount: serverState.examDefinitions?.length || 0,
              scoresCount: serverState.examScores?.length || 0,
            },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Restore',
              module: 'Exam Analysis',
              description: `Restored Exam Analysis backup (${serverState.examDefinitions?.length || 0} exams, ${serverState.examScores?.length || 0} scores)`,
              status: 'Success',
              recordId: 'exam-module',
              fieldName: 'Exam Backup',
              previousValue: 'Previous Exam State',
              newValue: `${serverState.examDefinitions?.length || 0} exams · ${serverState.examScores?.length || 0} scores`,
              fileName: payload.fileName || 'exam-backup.json',
              fileType: 'JSON',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_ADD': {
          const uploadBatchId = payload.uploadBatchId ? String(payload.uploadBatchId) : undefined;
          const records: any[] = (Array.isArray(payload.records) ? payload.records : []).map((r: any) => ({
            ...r,
            upload_batch_id: r.upload_batch_id || uploadBatchId,
          }));
          serverState.attendance = [...records, ...serverState.attendance];
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Import',
              module: 'Attendance',
              description: `Imported ${records.length} attendance records`,
              status: 'Success',
              totalRecords: records.length,
              successfulRecords: records.length,
              failedRecords: 0,
              fileName: payload.fileName || 'Attendance_Import.xlsx',
              fileType: 'XLSX/CSV',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_SESSION_UPSERT': {
          const sess = payload.session;
          if (!sess || !sess.id) {
            res.status(400).json({ error: 'Invalid session payload' });
            return;
          }
          if (!Array.isArray(serverState.attendanceSessions)) serverState.attendanceSessions = [];
          const idx = serverState.attendanceSessions.findIndex((s) => s.id === sess.id);
          const prevSess = idx >= 0 ? { ...serverState.attendanceSessions[idx] } : null;
          if (idx >= 0) serverState.attendanceSessions[idx] = sess;
          else serverState.attendanceSessions.unshift(sess);
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: prevSess ? 'Edit' : 'Add',
              module: 'Attendance',
              description: `${prevSess ? 'Updated' : 'Created'} class session "${sess.className}" (${sess.batch} · ${sess.subject})`,
              status: 'Success',
              recordId: sess.id,
              fieldName: 'Class Session',
              previousValue: prevSess ? `${prevSess.className} (${prevSess.classDate})` : '—',
              newValue: `${sess.className} (${sess.classDate})`,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_SESSION_DELETE': {
          const sessionId = payload.sessionId;
          const prevSess = (serverState.attendanceSessions || []).find((s) => s.id === sessionId);
          serverState.attendanceSessions = (serverState.attendanceSessions || []).filter((s) => s.id !== sessionId);
          serverState.attendanceLogs = (serverState.attendanceLogs || []).filter((l) => l.sessionId !== sessionId);
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: 'Attendance',
              description: `Deleted attendance class session "${prevSess?.className || sessionId}"`,
              status: 'Success',
              recordId: String(sessionId),
              fieldName: 'Class Session',
              previousValue: prevSess ? `${prevSess.className} (${prevSess.classDate})` : String(sessionId),
              newValue: 'Deleted',
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_LOG_UPSERT': {
          const log = payload.log;
          if (!log || !log.id) {
            res.status(400).json({ error: 'Invalid attendance log payload' });
            return;
          }
          if (!Array.isArray(serverState.attendanceLogs)) serverState.attendanceLogs = [];
          const idx = serverState.attendanceLogs.findIndex((l) => l.id === log.id);
          if (idx >= 0) serverState.attendanceLogs[idx] = log;
          else serverState.attendanceLogs.unshift(log);
          if (payload.legacyRecord) {
            const leg = payload.legacyRecord;
            const legIdx = serverState.attendance.findIndex(
              (a) => a.student_id === leg.student_id && a.date === leg.date && a.subject === leg.subject
            );
            if (legIdx >= 0) serverState.attendance[legIdx] = leg;
            else serverState.attendance.unshift(leg);
          }
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_LOG_VERIFY': {
          const log = payload.log;
          if (log && log.id) {
            if (!Array.isArray(serverState.attendanceLogs)) serverState.attendanceLogs = [];
            const idx = serverState.attendanceLogs.findIndex((l) => l.id === log.id);
            if (idx >= 0) serverState.attendanceLogs[idx] = log;
            else serverState.attendanceLogs.unshift(log);
          }
          if (payload.legacyRecord) {
            const leg = payload.legacyRecord;
            const legIdx = serverState.attendance.findIndex(
              (a) => a.student_id === leg.student_id && a.date === leg.date && a.subject === leg.subject
            );
            if (legIdx >= 0) serverState.attendance[legIdx] = leg;
            else serverState.attendance.unshift(leg);
          }
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'AttendanceVerification',
            entity_id: log?.id || 'unknown',
            meta: { detail: `Verified attendance record as ${log?.classification || 'updated'}` },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Attendance',
              description: `Verified attendance identity for "${log?.rawName || log?.id}" as ${log?.classification || 'STUDENT'}`,
              status: 'Success',
              recordId: log?.id || 'unknown',
              fieldName: 'Attendee Classification',
              previousValue: 'UNVERIFIED',
              newValue: String(log?.classification || 'STUDENT'),
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'ATTENDANCE_OVERRIDE_APPLY': {
          const { log, auditEntry, legacyRecord } = payload;
          if (!Array.isArray(serverState.attendanceLogs)) serverState.attendanceLogs = [];
          if (!Array.isArray(serverState.attendanceOverrides)) serverState.attendanceOverrides = [];
          if (log && log.id) {
            const idx = serverState.attendanceLogs.findIndex((l) => l.id === log.id);
            if (idx >= 0) serverState.attendanceLogs[idx] = log;
            else serverState.attendanceLogs.unshift(log);
          }
          if (auditEntry) {
            serverState.attendanceOverrides.unshift(auditEntry);
          }
          if (legacyRecord) {
            const legIdx = serverState.attendance.findIndex(
              (a) => a.student_id === legacyRecord.student_id && a.date === legacyRecord.date && a.subject === legacyRecord.subject
            );
            if (legIdx >= 0) serverState.attendance[legIdx] = legacyRecord;
            else serverState.attendance.unshift(legacyRecord);
          }
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'AttendanceOverride',
            entity_id: auditEntry?.studentId || log?.id || 'unknown',
            meta: {
              detail: `Attendance status override: ${auditEntry?.originalStatus} -> ${auditEntry?.correctedStatus} (${auditEntry?.reason})`,
            },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Attendance',
              description: `Overrode attendance for ${auditEntry?.studentName || auditEntry?.studentId} (${auditEntry?.originalStatus} -> ${auditEntry?.correctedStatus})`,
              status: 'Success',
              recordId: auditEntry?.studentId || log?.id || 'unknown',
              fieldName: 'Attendance Status',
              previousValue: String(auditEntry?.originalStatus || '—'),
              newValue: String(auditEntry?.correctedStatus || '—'),
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'BATCH_RECORD': {
          if (payload.batch) {
            serverState.uploadBatches.unshift(payload.batch);
            const b = payload.batch;
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Upload',
                module: 'Upload Center',
                description: `Uploaded ${b.type} workbook "${b.file_name}" (${b.inserted_count || 0} inserted, ${b.updated_count || 0} updated, ${b.error_count || 0} failed)`,
                status: b.status === 'FAILED' ? 'Failed' : 'Success',
                errorMessage: b.status === 'FAILED' ? 'Import failed during validation' : undefined,
                recordId: b.id,
                fileName: b.file_name,
                fileType: 'XLSX/CSV',
                totalRecords: Number(b.total_rows || 0),
                successfulRecords: Number(b.inserted_count || 0) + Number(b.updated_count || 0),
                failedRecords: Number(b.error_count || 0),
                duplicateRecords: Number(b.duplicate_count || 0),
              },
              req
            );
          }
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'BATCH_ROLLBACK': {
          const batchId = String(payload.batchId || '');
          const batch = serverState.uploadBatches.find((b) => b.id === batchId);
          if (!batch) {
            res.status(404).json({ error: 'Upload batch not found' });
            return;
          }
          const prevStatus = batch.status || 'SUCCESS';
          let rolledBackCount = 0;
          let retainedCount = 0;

          if (batch.type === 'EXAM') {
            const before = serverState.exams.length;
            serverState.exams = serverState.exams.filter((e: any) => e.upload_batch_id !== batchId);
            rolledBackCount = before - serverState.exams.length;
          } else if (batch.type === 'ATTENDANCE') {
            const before = serverState.attendance.length;
            serverState.attendance = serverState.attendance.filter((a: any) => a.upload_batch_id !== batchId);
            rolledBackCount = before - serverState.attendance.length;
          } else if (batch.type === 'LEADS' || batch.type === 'INTERNAL_DATA') {
            serverState.externalLeads = serverState.externalLeads.filter((l: any) => {
              if (l.upload_batch_id !== batchId) return true;
              const hasHistory =
                serverState.callLogs.some((c: any) => c.lead_id === l.id || c.student_id === l.id) ||
                serverState.campaignAssignments.some((a: any) => a.student_id === l.id) ||
                Boolean(l.last_call_date) ||
                Boolean(l.last_remark && String(l.last_remark).trim()) ||
                (Boolean(l.status) && l.status !== 'NEW');
              if (hasHistory) {
                retainedCount++;
                return true;
              }
              rolledBackCount++;
              return false;
            });
          } else {
            serverState.students.forEach((s: any) => {
              if (s.upload_batch_id === batchId && !s.deleted_at) {
                const hasHistory =
                  serverState.callLogs.some((c: any) => c.student_id === s.admission_no) ||
                  serverState.campaignAssignments.some((a: any) => a.student_id === s.admission_no);
                if (hasHistory) {
                  retainedCount++;
                } else {
                  s.deleted_at = nowIso;
                  rolledBackCount++;
                }
              }
            });
          }

          batch.status = 'ROLLED_BACK';
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ROLLBACK',
            entity: 'UploadBatch',
            entity_id: batchId,
            meta: { type: batch.type, rolledBackCount, retainedCount },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Restore',
              module: 'Upload Center',
              description: `Rolled back ${batch.type} batch "${batch.file_name || batchId}" (${rolledBackCount} removed, ${retainedCount} retained)`,
              status: 'Success',
              recordId: batchId,
              fieldName: 'Batch Status',
              previousValue: String(prevStatus),
              newValue: 'ROLLED_BACK',
              fileName: batch.file_name,
            },
            req
          );
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, rolledBackCount, retainedCount });
          return;
        }

        case 'SETTINGS_UPDATE': {
          const prevSettings = { ...serverState.settings };
          const incomingPartial = payload.partial || {};
          serverState.settings = { ...serverState.settings, ...incomingPartial };
          const diffFields: { fieldName: string; previousValue: string; newValue: string }[] = [];
          Object.keys(incomingPartial).forEach((key) => {
            const beforeStr = typeof (prevSettings as any)[key] === 'object' ? JSON.stringify((prevSettings as any)[key]) : String((prevSettings as any)[key] ?? '—');
            const afterStr = typeof incomingPartial[key] === 'object' ? JSON.stringify(incomingPartial[key]) : String(incomingPartial[key] ?? '—');
            if (beforeStr !== afterStr) {
              diffFields.push({ fieldName: key, previousValue: beforeStr, newValue: afterStr });
            }
          });
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'Settings',
            entity_id: 'global',
            meta: incomingPartial,
          });
          if (diffFields.length > 0) {
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Edit',
                module: 'Users & Settings',
                description: `Updated system settings (${diffFields.map((d) => d.fieldName).join(', ')})`,
                status: 'Success',
                recordId: 'global-settings',
                fieldName: diffFields[0].fieldName,
                previousValue: diffFields[0].previousValue,
                newValue: diffFields[0].newValue,
                changes: diffFields,
              },
              req
            );
          }
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'SESSION_SET': {
          const prevSessionId = serverState.activeSessionId;
          if (serverState.sessions.some((s) => s.id === payload.id)) {
            serverState.activeSessionId = payload.id;
            if (prevSessionId !== payload.id) {
              recordActivityAudit(
                {
                  userId: user.id,
                  userName: user.name,
                  userRole: user.role,
                  activityType: 'Edit',
                  module: 'Users & Settings',
                  description: `Switched active academic session (${prevSessionId} -> ${payload.id})`,
                  status: 'Success',
                  recordId: payload.id,
                  fieldName: 'Active Academic Session',
                  previousValue: String(prevSessionId),
                  newValue: String(payload.id),
                },
                req
              );
            }
          }
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'SESSION_ADD': {
          if (payload.session) {
            serverState.sessions.push(payload.session);
            recordActivityAudit(
              {
                userId: user.id,
                userName: user.name,
                userRole: user.role,
                activityType: 'Add',
                module: 'Users & Settings',
                description: `Added academic session "${payload.session.name}"`,
                status: 'Success',
                recordId: payload.session.id,
                fieldName: 'Academic Session',
                previousValue: '—',
                newValue: String(payload.session.name),
              },
              req
            );
          }
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'AUDIT_CLIENT_EVENT': {
          const allowedTypes = new Set([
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
          ]);
          const actType = allowedTypes.has(payload.activityType) ? payload.activityType : 'Edit';
          const ev = recordActivityAudit(
            {
              id: payload.id,
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: actType,
              module: String(payload.module || 'CRM').slice(0, 64),
              description: String(payload.description || 'Action recorded').slice(0, 320),
              status: payload.status === 'Failed' ? 'Failed' : 'Success',
              errorMessage: payload.errorMessage ? String(payload.errorMessage).slice(0, 240) : undefined,
              fileName: payload.fileName ? String(payload.fileName).slice(0, 180) : undefined,
              fileType: payload.fileType ? String(payload.fileType).slice(0, 40) : undefined,
              fileSize: typeof payload.fileSize === 'number' ? payload.fileSize : undefined,
              recipient: payload.recipient ? String(payload.recipient).slice(0, 120) : undefined,
              recipientId: payload.recipientId ? String(payload.recipientId).slice(0, 80) : undefined,
              reportName: payload.reportName ? String(payload.reportName).slice(0, 180) : undefined,
              format: payload.format ? String(payload.format).slice(0, 20) : undefined,
              filtersUsed: payload.filtersUsed ? String(payload.filtersUsed).slice(0, 260) : undefined,
              downloadHistory: payload.isReportDownload
                ? [{ downloadedBy: user.name, downloadedByRole: user.role, downloadedAt: nowIso }]
                : undefined,
              totalRecords: typeof payload.totalRecords === 'number' ? payload.totalRecords : undefined,
              successfulRecords: typeof payload.successfulRecords === 'number' ? payload.successfulRecords : undefined,
              failedRecords: typeof payload.failedRecords === 'number' ? payload.failedRecords : undefined,
              duplicateRecords: typeof payload.duplicateRecords === 'number' ? payload.duplicateRecords : undefined,
              recordId: payload.recordId ? String(payload.recordId).slice(0, 100) : undefined,
              fieldName: payload.fieldName ? String(payload.fieldName).slice(0, 100) : undefined,
              previousValue: payload.previousValue !== undefined ? String(payload.previousValue).slice(0, 200) : undefined,
              newValue: payload.newValue !== undefined ? String(payload.newValue).slice(0, 200) : undefined,
              changes: Array.isArray(payload.changes) ? payload.changes.slice(0, 20) : undefined,
            },
            req
          );
          broadcastStateChanged(action, user.id, user.role === 'SUPER_ADMIN' ? undefined : []);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, event: ev });
          return;
        }

        case 'AUDIT_FILE_SHARE': {
          const recipientUser = serverState.users.find((u) => u.id === payload.recipientId && u.status !== 'INACTIVE');
          const recipientName = recipientUser ? recipientUser.name : String(payload.recipientName || '').trim();
          if (!recipientName) {
            res.status(400).json({ error: 'Valid recipient user is required to share file.' });
            return;
          }
          if (!Array.isArray(serverState.auditSharedFiles)) serverState.auditSharedFiles = [];
          const sharedItem = {
            id: payload.id || `shf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            fileName: String(payload.fileName || 'CRM_Shared_Report.csv').slice(0, 180),
            fileType: String(payload.fileType || 'CSV').slice(0, 40),
            fileSize: Math.max(0, Number(payload.fileSize || 1024)),
            sourceModule: String(payload.sourceModule || 'Reports & Audit').slice(0, 64),
            format: payload.format || 'CSV',
            sharedById: user.id,
            sharedByName: user.name,
            sharedByRole: user.role,
            recipientId: recipientUser?.id || String(payload.recipientId || 'external'),
            recipientName,
            note: payload.note ? String(payload.note).slice(0, 300) : undefined,
            sharedAt: nowIso,
            contentText: typeof payload.contentText === 'string' ? payload.contentText.slice(0, 150000) : undefined,
            downloadCount: 0,
          };
          serverState.auditSharedFiles.unshift(sharedItem);
          if (serverState.auditSharedFiles.length > 500) {
            serverState.auditSharedFiles = serverState.auditSharedFiles.slice(0, 500);
          }

          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Share',
              module: sharedItem.sourceModule,
              description: `Shared "${sharedItem.fileName}" with ${recipientName}`,
              status: 'Success',
              recordId: sharedItem.id,
              fileName: sharedItem.fileName,
              fileType: sharedItem.fileType,
              fileSize: sharedItem.fileSize,
              format: sharedItem.format,
              recipient: recipientName,
              recipientId: sharedItem.recipientId,
            },
            req
          );
          broadcastStateChanged(action, user.id, recipientUser ? [recipientUser.id] : []);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, sharedFile: sharedItem });
          return;
        }

        case 'AUDIT_FILE_DOWNLOAD': {
          const sharedFile = (serverState.auditSharedFiles || []).find((f) => f.id === payload.sharedFileId && !f.deletedAt);
          if (!sharedFile) {
            res.status(404).json({ error: 'Shared file not found or deleted' });
            return;
          }
          if (user.role !== 'SUPER_ADMIN' && sharedFile.recipientId !== user.id && sharedFile.sharedById !== user.id) {
            res.status(403).json({ error: 'Forbidden' });
            return;
          }
          sharedFile.downloadCount = Number(sharedFile.downloadCount || 0) + 1;
          sharedFile.lastDownloadedBy = user.name;
          sharedFile.lastDownloadedAt = nowIso;

          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Download',
              module: sharedFile.sourceModule,
              description: `Downloaded shared file "${sharedFile.fileName}" (Shared by ${sharedFile.sharedByName})`,
              status: 'Success',
              recordId: sharedFile.id,
              fileName: sharedFile.fileName,
              fileType: sharedFile.fileType,
              fileSize: sharedFile.fileSize,
              format: sharedFile.format,
              recipient: `${user.name} (Recipient: ${sharedFile.recipientName})`,
              recipientId: sharedFile.recipientId,
            },
            req
          );
          broadcastStateChanged(action, user.id, [sharedFile.sharedById, sharedFile.recipientId]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, sharedFile });
          return;
        }

        case 'AUDIT_FILE_REPLACE': {
          const sharedFile = (serverState.auditSharedFiles || []).find((f) => f.id === payload.sharedFileId && !f.deletedAt);
          if (!sharedFile) {
            res.status(404).json({ error: 'Shared file not found' });
            return;
          }
          if (user.role !== 'SUPER_ADMIN' && sharedFile.sharedById !== user.id) {
            res.status(403).json({ error: 'Forbidden' });
            return;
          }
          const prevFileName = sharedFile.fileName;
          sharedFile.fileName = String(payload.fileName || sharedFile.fileName).slice(0, 180);
          sharedFile.fileType = String(payload.fileType || sharedFile.fileType).slice(0, 40);
          sharedFile.fileSize = Math.max(0, Number(payload.fileSize ?? sharedFile.fileSize));
          if (typeof payload.contentText === 'string') {
            sharedFile.contentText = payload.contentText.slice(0, 150000);
          }

          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Replace',
              module: sharedFile.sourceModule,
              description: `Replaced shared file "${prevFileName}" with "${sharedFile.fileName}"`,
              status: 'Success',
              recordId: sharedFile.id,
              fileName: sharedFile.fileName,
              fileType: sharedFile.fileType,
              fileSize: sharedFile.fileSize,
              format: sharedFile.format,
              recipient: sharedFile.recipientName,
              fieldName: 'File Name',
              previousValue: prevFileName,
              newValue: sharedFile.fileName,
            },
            req
          );
          broadcastStateChanged(action, user.id, [sharedFile.recipientId]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, sharedFile });
          return;
        }

        case 'AUDIT_FILE_DELETE': {
          const sharedFile = (serverState.auditSharedFiles || []).find((f) => f.id === payload.sharedFileId && !f.deletedAt);
          if (!sharedFile) {
            res.status(404).json({ error: 'Shared file not found' });
            return;
          }
          if (user.role !== 'SUPER_ADMIN' && sharedFile.sharedById !== user.id) {
            res.status(403).json({ error: 'Forbidden' });
            return;
          }
          sharedFile.deletedAt = nowIso;
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: sharedFile.sourceModule,
              description: `Removed shared file "${sharedFile.fileName}"`,
              status: 'Success',
              recordId: sharedFile.id,
              fileName: sharedFile.fileName,
              fileType: sharedFile.fileType,
              fileSize: sharedFile.fileSize,
              format: sharedFile.format,
              recipient: sharedFile.recipientName,
              fieldName: 'Shared File Status',
              previousValue: 'ACTIVE',
              newValue: 'DELETED',
            },
            req
          );
          broadcastStateChanged(action, user.id, [sharedFile.recipientId]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'NOTIFICATION_SEND_MANUAL': {
          const rawRecipients: any[] = Array.isArray(payload.recipients) ? payload.recipients : [payload];
          const validCreated: any[] = [];
          const affected = new Set<string>();

          for (const rec of rawRecipients) {
            const targetMentor = serverState.users.find((u) => u.id === rec.mentorId && u.status !== 'INACTIVE');
            if (!targetMentor) continue;
            const kind = rec.reminderKind === 'CALLBACK' ? 'MANUAL_CALLBACK_REMINDER' : 'MANUAL_PENDING_REMINDER';
            const dedupeKey = rec.dedupeKey || `manual:${kind}:${targetMentor.id}:${rec.entityId || 'general'}:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const item = {
              id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              type: kind,
              channel: 'CRM',
              mentor_id: targetMentor.id,
              mentor_name: targetMentor.name,
              title: String(rec.title || (kind === 'MANUAL_CALLBACK_REMINDER' ? 'Callback Reminder' : 'Pending Call Reminder')).slice(0, 140),
              message: String(rec.message || 'Please complete your pending follow-up call in CRM.').slice(0, 500),
              entity_type: rec.entityType || 'GENERAL',
              entity_id: String(rec.entityId || 'general'),
              student_id: rec.studentId ? String(rec.studentId) : undefined,
              student_name: rec.studentName ? String(rec.studentName) : undefined,
              batch_or_source: rec.batchOrSource ? String(rec.batchOrSource) : undefined,
              due_at: rec.dueAt ? String(rec.dueAt) : undefined,
              dedupe_key: dedupeKey,
              is_auto: false,
              created_by: user.name,
              created_by_role: user.role,
              created_at: nowIso,
              read_at: null,
              status: 'UNREAD',
            };
            if (addNotificationIfUnique(item)) {
              validCreated.push(item);
              affected.add(targetMentor.id);
            }
          }

          if (validCreated.length === 0) {
            res.status(400).json({ error: 'No valid active mentor recipients provided for CRM notification.' });
            return;
          }

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'NOTIFICATION_SENT',
            entity: 'CrmNotification',
            entity_id: validCreated[0].id,
            meta: { count: validCreated.length, mentors: Array.from(affected) },
          });
          broadcastStateChanged(action, user.id, Array.from(affected));
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, createdCount: validCreated.length, notifications: validCreated });
          return;
        }

        case 'NOTIFICATION_MARK_READ': {
          const targetId = String(payload.id || '');
          const notif = (serverState.notifications || []).find((n) => n.id === targetId);
          if (!notif) {
            res.status(404).json({ error: 'Notification not found' });
            return;
          }
          if (user.role !== 'SUPER_ADMIN' && notif.mentor_id !== user.id) {
            res.status(403).json({ error: 'Forbidden' });
            return;
          }
          notif.status = 'READ';
          notif.read_at = notif.read_at || nowIso;
          broadcastStateChanged(action, user.id, [notif.mentor_id]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, notification: notif });
          return;
        }

        case 'NOTIFICATION_MARK_ALL_READ': {
          const targetMentorId = user.role === 'SUPER_ADMIN' && payload.mentorId ? String(payload.mentorId) : user.role === 'SUPER_ADMIN' ? null : user.id;
          let updatedCount = 0;
          const affected = new Set<string>();
          (serverState.notifications || []).forEach((n) => {
            if (n.status === 'UNREAD' && (!targetMentorId || n.mentor_id === targetMentorId)) {
              n.status = 'READ';
              n.read_at = nowIso;
              updatedCount += 1;
              affected.add(n.mentor_id);
            }
          });
          if (updatedCount > 0) {
            broadcastStateChanged(action, user.id, Array.from(affected));
            await flushPostgresPersistence();
          }
          res.json({ ok: true, version: serverState.version, updatedCount });
          return;
        }

        case 'NOTIFICATION_RULES_UPDATE': {
          const currentRules = getNotificationRules();
          const nextRules: NotificationRulesConfig = {
            auto_pending_enabled: payload.auto_pending_enabled !== undefined ? Boolean(payload.auto_pending_enabled) : currentRules.auto_pending_enabled,
            pending_after_hours: Math.max(1, Number(payload.pending_after_hours ?? currentRules.pending_after_hours)),
            auto_callback_due_soon_enabled: payload.auto_callback_due_soon_enabled !== undefined ? Boolean(payload.auto_callback_due_soon_enabled) : currentRules.auto_callback_due_soon_enabled,
            callback_due_soon_minutes: Math.max(5, Number(payload.callback_due_soon_minutes ?? currentRules.callback_due_soon_minutes)),
            auto_callback_overdue_enabled: payload.auto_callback_overdue_enabled !== undefined ? Boolean(payload.auto_callback_overdue_enabled) : currentRules.auto_callback_overdue_enabled,
            repeat_suppression_hours: Math.max(1, Number(payload.repeat_suppression_hours ?? currentRules.repeat_suppression_hours)),
          };
          serverState.settings.notification_rules = nextRules;
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'NotificationRules',
            entity_id: 'crm-rules',
            meta: nextRules,
          });
          broadcastStateChanged(action, user.id);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, rules: nextRules });
          return;
        }

        case 'NOTIFICATION_AUTO_RUN': {
          const runRes = await runAutomaticNotificationScheduler();
          res.json({ ok: true, version: serverState.version, ...runRes, checkedAt: nowIso });
          return;
        }

        case 'QUALITY_REVIEW_UPDATE': {
          const callId = String(payload.callId || '');
          const call = serverState.callLogs.find((c) => c.id === callId);
          if (!call) {
            res.status(404).json({ error: 'Call record not found' });
            return;
          }
          const nextStatus = ['VALID', 'INVALID', 'UNREVIEWED'].includes(payload.status)
            ? payload.status
            : 'UNREVIEWED';
          const prevStatus = call.quality_review_status || 'UNREVIEWED';
          call.quality_review_status = nextStatus;
          call.quality_review_note = String(payload.note || '').trim() || undefined;
          call.quality_reviewed_by = user.name;
          call.quality_reviewed_at = nowIso;

          // Recompute student.last_connected_at if student exists so Invalid calls stop counting
          if (!call.lead_id && call.student_id) {
            const student = serverState.students.find((s) => s.admission_no === call.student_id);
            if (student) {
              const validConnected = serverState.callLogs
                .filter((c) => c.student_id === call.student_id && !c.lead_id && isValidConnectedCallForCoverage(c))
                .sort((a, b) =>
                  String(b.last_submitted_at || b.call_initiated_at).localeCompare(
                    String(a.last_submitted_at || a.call_initiated_at)
                  )
                );
              student.last_connected_at = validConnected[0]
                ? validConnected[0].last_submitted_at || validConnected[0].call_initiated_at
                : undefined;
            }
          }

          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'QUALITY_REVIEW',
            entity: 'CallLog',
            entity_id: call.id,
            meta: { status: nextStatus, note: call.quality_review_note },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Call Quality Review',
              description: `Marked call ${call.id} as ${nextStatus}`,
              status: 'Success',
              recordId: call.id,
              fieldName: 'Quality Review Status',
              previousValue: String(prevStatus),
              newValue: String(nextStatus),
            },
            req
          );
          broadcastStateChanged(action, user.id, [call.mentor_id]);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, callLog: call });
          return;
        }

        case 'QUALITY_RULES_UPDATE': {
          const nextRules = getMergedQualityRules(payload?.rules || payload);
          serverState.settings.call_quality_rules = nextRules;
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'CallQualityRules',
            entity_id: 'call-quality-rules',
            meta: nextRules,
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Call Quality Review',
              description: `Updated Call Quality Review rules (minSeconds=${nextRules.minSeconds})`,
              status: 'Success',
              recordId: 'call-quality-rules',
              fieldName: 'Min Seconds',
              previousValue: '—',
              newValue: String(nextRules.minSeconds),
            },
            req
          );
          broadcastStateChanged(action, user.id, []);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, rules: nextRules });
          return;
        }

        case 'ADMISSION_OVERRIDE_UPDATE': {
          const profileKey = String(payload.profileKey || '').trim();
          if (!profileKey) {
            res.status(400).json({ error: 'profileKey is required' });
            return;
          }
          if (!Array.isArray(serverState.admissionOverrides)) {
            serverState.admissionOverrides = [];
          }
          if (payload.clear) {
            serverState.admissionOverrides = serverState.admissionOverrides.filter(
              (o) => o.profileKey !== profileKey
            );
          } else {
            const validLevels = new Set(['High', 'Medium', 'Low', 'Not Enough Data']);
            const possibility = validLevels.has(payload.possibility) ? payload.possibility : 'Medium';
            const reason = String(payload.reason || '').trim() || `Overridden to ${possibility} by ${user.name}`;
            const entry = {
              profileKey,
              studentName: payload.studentName ? String(payload.studentName) : undefined,
              possibility,
              reason,
              updatedBy: user.name,
              updatedAt: nowIso,
            };
            const idx = serverState.admissionOverrides.findIndex((o) => o.profileKey === profileKey);
            if (idx >= 0) serverState.admissionOverrides[idx] = entry;
            else serverState.admissionOverrides.unshift(entry);
          }
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'QUALITY_REVIEW',
            entity: 'AdmissionOverride',
            entity_id: profileKey,
            meta: { possibility: payload.clear ? 'CLEARED' : payload.possibility },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Call Quality Review',
              description: payload.clear
                ? `Cleared next-year admission estimate override for ${payload.studentName || profileKey}`
                : `Set next-year admission estimate for ${payload.studentName || profileKey} to ${payload.possibility}`,
              status: 'Success',
              recordId: profileKey,
              fieldName: 'Admission Possibility Estimate',
              previousValue: 'Auto Estimate',
              newValue: payload.clear ? 'Auto Estimate' : String(payload.possibility),
            },
            req
          );
          broadcastStateChanged(action, user.id, []);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'FACULTY_NOTE_ADD': {
          if (user.role !== 'FACULTY' && user.role !== 'SUPER_ADMIN') {
            res.status(403).json({ error: 'Forbidden: Only Faculty and Admin can create faculty notes.' });
            return;
          }
          ensureFacultyStructures();
          const studentId = String(payload.studentId || payload.student_id || '').trim();
          const noteText = String(payload.noteText || payload.note_text || '').trim();
          if (!studentId || !noteText) {
            res.status(400).json({ error: 'Student ID and note text are required.' });
            return;
          }
          const student = serverState.students.find((s) => s.admission_no === studentId && !s.deleted_at);
          if (!student) {
            res.status(404).json({ error: 'Student not found.' });
            return;
          }
          if (user.role === 'FACULTY' && !isStudentInFacultyBatchServer(student, user.id)) {
            res.status(403).json({
              error: 'Access Denied: You can only add notes for active students in batches assigned to you.',
            });
            return;
          }
          const note = {
            id: payload.id || `fn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            student_id: studentId,
            faculty_id: user.id,
            faculty_name: user.name,
            note_text: noteText,
            created_at: nowIso,
            updated_at: nowIso,
          };
          serverState.facultyNotes!.unshift(note);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'FacultyNote',
            entity_id: note.id,
            meta: { studentId },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Add',
              module: 'Faculty Notes',
              description: `Added faculty note for ${student.user_name || studentId} (#${studentId})`,
              status: 'Success',
              recordId: note.id,
              fieldName: 'Faculty Note',
              previousValue: '—',
              newValue: noteText.slice(0, 120),
            },
            req
          );
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, note });
          return;
        }

        case 'FACULTY_NOTE_EDIT': {
          if (user.role !== 'FACULTY' && user.role !== 'SUPER_ADMIN') {
            res.status(403).json({ error: 'Forbidden: Only Faculty and Admin can edit faculty notes.' });
            return;
          }
          ensureFacultyStructures();
          const noteId = String(payload.noteId || '').trim();
          const noteText = String(payload.noteText || '').trim();
          if (!noteId || !noteText) {
            res.status(400).json({ error: 'Note ID and updated note text are required.' });
            return;
          }
          const idx = serverState.facultyNotes!.findIndex((n) => n.id === noteId);
          if (idx === -1) {
            res.status(404).json({ error: 'Faculty note not found.' });
            return;
          }
          const existing = serverState.facultyNotes![idx];
          if (user.role !== 'SUPER_ADMIN' && existing.faculty_id !== user.id) {
            res.status(403).json({ error: 'Forbidden: Faculty can only edit their own notes.' });
            return;
          }
          const prevText = existing.note_text;
          serverState.facultyNotes![idx] = {
            ...existing,
            note_text: noteText,
            updated_at: nowIso,
          };
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Edit',
              module: 'Faculty Notes',
              description: `Edited faculty note #${noteId} for student #${existing.student_id}`,
              status: 'Success',
              recordId: noteId,
              fieldName: 'Note Text',
              previousValue: String(prevText).slice(0, 120),
              newValue: noteText.slice(0, 120),
            },
            req
          );
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, note: serverState.facultyNotes![idx] });
          return;
        }

        case 'FACULTY_NOTE_DELETE': {
          ensureFacultyStructures();
          const noteId = String(payload.noteId || '').trim();
          const existing = serverState.facultyNotes!.find((n) => n.id === noteId);
          if (!existing) {
            res.status(404).json({ error: 'Faculty note not found.' });
            return;
          }
          serverState.facultyNotes = serverState.facultyNotes!.filter((n) => n.id !== noteId);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'FacultyNoteDelete',
            entity_id: noteId,
            meta: { studentId: existing.student_id, facultyName: existing.faculty_name },
          });
          recordActivityAudit(
            {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              activityType: 'Delete',
              module: 'Faculty Notes',
              description: `Admin deleted faculty note by ${existing.faculty_name} for student #${existing.student_id}`,
              status: 'Success',
              recordId: noteId,
              fieldName: 'Faculty Note',
              previousValue: String(existing.note_text).slice(0, 120),
              newValue: 'Deleted',
            },
            req
          );
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'BATCH_FACULTY_ALLOTMENT_SET': {
          ensureFacultyStructures();
          const batchName = String(payload.batchName || '').trim();
          const facultyIds: string[] = Array.isArray(payload.facultyIds)
            ? Array.from(new Set(payload.facultyIds.map((id: any) => String(id).trim()).filter(Boolean)))
            : [];
          if (!batchName) {
            res.status(400).json({ error: 'Batch name is required.' });
            return;
          }
          const validFacultyIds = facultyIds.filter((fid) =>
            serverState.users.some((u) => u.id === fid && u.role === 'FACULTY' && (u.status || 'ACTIVE') === 'ACTIVE')
          );
          const facultyNames = validFacultyIds.map(
            (fid) => serverState.users.find((u) => u.id === fid)?.name || fid
          );
          const idx = serverState.batchAllotments!.findIndex((b) => b.batch_name === batchName);
          if (idx >= 0) {
            serverState.batchAllotments![idx].faculty_ids = validFacultyIds;
          } else {
            serverState.batchAllotments!.push({
              id: `ba-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              batch_name: batchName,
              faculty_ids: validFacultyIds,
              created_at: nowIso,
            });
          }
          // Remove student allotments in this batch pointing to faculty no longer assigned to this batch
          const validSet = new Set(validFacultyIds);
          serverState.studentAllotments = serverState.studentAllotments!.filter(
            (sa) => sa.batch_name !== batchName || validSet.has(sa.faculty_id)
          );
          appendFacultyAllotmentHistory({
            event_type: 'BATCH_ALLOTMENT',
            batch_name: batchName,
            details: validFacultyIds.length > 0
              ? `Assigned faculty to batch "${batchName}": ${facultyNames.join(', ')}`
              : `Cleared faculty allotment for batch "${batchName}"`,
            performed_by: user.name,
          });
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'BatchFacultyAllotment',
            entity_id: batchName,
            meta: { facultyIds: validFacultyIds, facultyNames },
          });
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version });
          return;
        }

        case 'STUDENT_FACULTY_ALLOTMENT_SET': {
          ensureFacultyStructures();
          const batchName = String(payload.batchName || '').trim();
          const facultyId = String(payload.facultyId || '').trim();
          const studentIds: string[] = Array.isArray(payload.studentIds)
            ? payload.studentIds.map((id: any) => String(id).trim()).filter(Boolean)
            : payload.studentId
            ? [String(payload.studentId).trim()]
            : [];
          if (!batchName || !facultyId || studentIds.length === 0) {
            res.status(400).json({ error: 'Batch, target faculty, and at least one student are required.' });
            return;
          }
          const targetFaculty = serverState.users.find(
            (u) => u.id === facultyId && u.role === 'FACULTY' && (u.status || 'ACTIVE') === 'ACTIVE'
          );
          if (!targetFaculty) {
            res.status(400).json({ error: 'Selected user is not an active Faculty member.' });
            return;
          }
          // Ensure batch allotment includes this faculty
          let ba = serverState.batchAllotments!.find((b) => b.batch_name === batchName);
          if (!ba) {
            ba = {
              id: `ba-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              batch_name: batchName,
              faculty_ids: [facultyId],
              created_at: nowIso,
            };
            serverState.batchAllotments!.push(ba);
          } else if (!ba.faculty_ids.includes(facultyId)) {
            ba.faculty_ids = [...ba.faculty_ids, facultyId];
          }

          let allottedCount = 0;
          let skippedDeactive = 0;
          studentIds.forEach((admNo) => {
            const st = serverState.students.find(
              (s) => s.admission_no === admNo && s.batch_name === batchName && !s.deleted_at
            );
            if (!st) return;
            if (st.status === 'DEACTIVE') {
              skippedDeactive += 1;
              return;
            }
            const existingIdx = serverState.studentAllotments!.findIndex(
              (sa) => sa.batch_name === batchName && sa.student_id === admNo
            );
            const prevFacultyId = existingIdx >= 0 ? serverState.studentAllotments![existingIdx].faculty_id : undefined;
            const prevFacultyName = prevFacultyId
              ? serverState.users.find((u) => u.id === prevFacultyId)?.name || prevFacultyId
              : 'Unallotted';
            if (existingIdx >= 0) {
              serverState.studentAllotments![existingIdx].faculty_id = facultyId;
              serverState.studentAllotments![existingIdx].assigned_at = nowIso;
            } else {
              serverState.studentAllotments!.push({
                id: `sa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                batch_name: batchName,
                student_id: admNo,
                faculty_id: facultyId,
                rotation_cycle: 0,
                assigned_at: nowIso,
              });
            }
            appendFacultyAllotmentHistory({
              event_type: 'STUDENT_ALLOTMENT',
              batch_name: batchName,
              student_id: admNo,
              student_name: st.user_name || st.student_name || admNo,
              from_faculty_id: prevFacultyId,
              from_faculty_name: prevFacultyName,
              to_faculty_id: facultyId,
              to_faculty_name: targetFaculty.name,
              details: `Allotted #${admNo} (${st.user_name || admNo}) in "${batchName}" (${prevFacultyName} -> ${targetFaculty.name})`,
              performed_by: user.name,
            });
            allottedCount += 1;
          });
          if (allottedCount === 0 && skippedDeactive > 0) {
            res.status(400).json({ error: 'Deactive students cannot be allotted.' });
            return;
          }
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, allottedCount, skippedDeactive });
          return;
        }

        case 'FACULTY_ROTATION_CONFIG_UPDATE': {
          ensureFacultyStructures();
          const enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : Boolean(serverState.autoRotationConfig?.enabled);
          const frequency_months = Number(payload.frequency_months) === 2 ? 2 : 1;
          const baseDate = serverState.autoRotationConfig?.last_rotated_date || todayIST;
          serverState.autoRotationConfig = {
            enabled,
            frequency_months,
            last_rotated_date: serverState.autoRotationConfig?.last_rotated_date,
            next_rotation_date: enabled ? addMonthsIST(baseDate, frequency_months) : undefined,
          };
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'SETTINGS_CHANGE',
            entity: 'FacultyAutoRotationConfig',
            entity_id: 'rotation-config',
            meta: serverState.autoRotationConfig,
          });
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, config: serverState.autoRotationConfig });
          return;
        }

        case 'FACULTY_ROTATION_TRIGGER': {
          const rotRes = executeServerFacultyRotation('MANUAL_ROTATION', user.name);
          appendAudit({
            user_name: user.name,
            user_role: user.role,
            action: 'ASSIGNMENT',
            entity: 'FacultyRotation',
            entity_id: `manual-${todayIST}`,
            meta: rotRes,
          });
          const facultyRecipients = serverState.users.filter((u) => u.role === 'FACULTY').map((u) => u.id);
          broadcastStateChanged(action, user.id, facultyRecipients);
          await flushPostgresPersistence();
          res.json({ ok: true, version: serverState.version, ...rotRes, config: serverState.autoRotationConfig });
          return;
        }

        default:
          res.status(400).json({ error: `Unknown action: ${action}` });
      }
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Server action error' });
    }
  });

  // Dedicated CRM Notification REST Endpoints (Channel: CRM ONLY)
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser;
    const all = Array.isArray(serverState.notifications) ? serverState.notifications : [];
    const scoped = user.role === 'SUPER_ADMIN' ? all.slice(0, 1000) : all.filter((n) => n.mentor_id === user.id);
    const unreadCount = scoped.filter((n) => n.status === 'UNREAD').length;
    res.json({
      ok: true,
      notifications: scoped,
      unreadCount,
      rules: user.role === 'SUPER_ADMIN' ? getNotificationRules() : undefined,
    });
  });

  app.post('/api/notifications/remind', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    if (user.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required to send manual CRM reminders.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const rawRecipients: any[] = Array.isArray(req.body?.recipients) ? req.body.recipients : [req.body || {}];
    const validCreated: any[] = [];
    const affected = new Set<string>();

    for (const rec of rawRecipients) {
      const targetMentor = serverState.users.find((u) => u.id === rec.mentorId && u.status !== 'INACTIVE');
      if (!targetMentor) continue;
      const kind = rec.reminderKind === 'CALLBACK' ? 'MANUAL_CALLBACK_REMINDER' : 'MANUAL_PENDING_REMINDER';
      const dedupeKey = rec.dedupeKey || `manual:${kind}:${targetMentor.id}:${rec.entityId || 'general'}:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const item = {
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: kind,
        channel: 'CRM',
        mentor_id: targetMentor.id,
        mentor_name: targetMentor.name,
        title: String(rec.title || (kind === 'MANUAL_CALLBACK_REMINDER' ? 'Callback Reminder' : 'Pending Call Reminder')).slice(0, 140),
        message: String(rec.message || 'Please complete your pending follow-up call in CRM.').slice(0, 500),
        entity_type: rec.entityType || 'GENERAL',
        entity_id: String(rec.entityId || 'general'),
        student_id: rec.studentId ? String(rec.studentId) : undefined,
        student_name: rec.studentName ? String(rec.studentName) : undefined,
        batch_or_source: rec.batchOrSource ? String(rec.batchOrSource) : undefined,
        due_at: rec.dueAt ? String(rec.dueAt) : undefined,
        dedupe_key: dedupeKey,
        is_auto: false,
        created_by: user.name,
        created_by_role: user.role,
        created_at: nowIso,
        read_at: null,
        status: 'UNREAD',
      };
      if (addNotificationIfUnique(item)) {
        validCreated.push(item);
        affected.add(targetMentor.id);
      }
    }

    if (validCreated.length === 0) {
      res.status(400).json({ error: 'No valid active mentor recipients selected.' });
      return;
    }

    appendAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'NOTIFICATION_SENT',
      entity: 'CrmNotification',
      entity_id: validCreated[0].id,
      meta: { count: validCreated.length, mentors: Array.from(affected) },
    });
    broadcastStateChanged('NOTIFICATION_SEND_MANUAL', user.id, Array.from(affected));
    await flushPostgresPersistence();
    res.json({ ok: true, version: serverState.version, createdCount: validCreated.length, notifications: validCreated });
  });

  app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    const notif = (serverState.notifications || []).find((n) => n.id === req.params.id);
    if (!notif) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }
    if (user.role !== 'SUPER_ADMIN' && notif.mentor_id !== user.id) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const nowIso = new Date().toISOString();
    notif.status = 'READ';
    notif.read_at = notif.read_at || nowIso;
    broadcastStateChanged('NOTIFICATION_MARK_READ', user.id, [notif.mentor_id]);
    await flushPostgresPersistence();
    res.json({ ok: true, version: serverState.version, notification: notif });
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    const nowIso = new Date().toISOString();
    const targetMentorId = user.role === 'SUPER_ADMIN' && req.body?.mentorId ? String(req.body.mentorId) : user.role === 'SUPER_ADMIN' ? null : user.id;
    let updatedCount = 0;
    const affected = new Set<string>();
    (serverState.notifications || []).forEach((n) => {
      if (n.status === 'UNREAD' && (!targetMentorId || n.mentor_id === targetMentorId)) {
        n.status = 'READ';
        n.read_at = nowIso;
        updatedCount += 1;
        affected.add(n.mentor_id);
      }
    });
    if (updatedCount > 0) {
      broadcastStateChanged('NOTIFICATION_MARK_ALL_READ', user.id, Array.from(affected));
      await flushPostgresPersistence();
    }
    res.json({ ok: true, version: serverState.version, updatedCount });
  });

  app.put('/api/notifications/rules', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    if (user.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const currentRules = getNotificationRules();
    const p = req.body || {};
    const nextRules: NotificationRulesConfig = {
      auto_pending_enabled: p.auto_pending_enabled !== undefined ? Boolean(p.auto_pending_enabled) : currentRules.auto_pending_enabled,
      pending_after_hours: Math.max(1, Number(p.pending_after_hours ?? currentRules.pending_after_hours)),
      auto_callback_due_soon_enabled: p.auto_callback_due_soon_enabled !== undefined ? Boolean(p.auto_callback_due_soon_enabled) : currentRules.auto_callback_due_soon_enabled,
      callback_due_soon_minutes: Math.max(5, Number(p.callback_due_soon_minutes ?? currentRules.callback_due_soon_minutes)),
      auto_callback_overdue_enabled: p.auto_callback_overdue_enabled !== undefined ? Boolean(p.auto_callback_overdue_enabled) : currentRules.auto_callback_overdue_enabled,
      repeat_suppression_hours: Math.max(1, Number(p.repeat_suppression_hours ?? currentRules.repeat_suppression_hours)),
    };
    serverState.settings.notification_rules = nextRules;
    appendAudit({
      user_name: user.name,
      user_role: user.role,
      action: 'SETTINGS_CHANGE',
      entity: 'NotificationRules',
      entity_id: 'crm-rules',
      meta: nextRules,
    });
    broadcastStateChanged('NOTIFICATION_RULES_UPDATE', user.id);
    await flushPostgresPersistence();
    res.json({ ok: true, version: serverState.version, rules: nextRules });
  });

  app.post('/api/notifications/run-auto', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser;
    if (user.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
      return;
    }
    const runRes = await runAutomaticNotificationScheduler();
    res.json({ ok: true, version: serverState.version, ...runRes, checkedAt: new Date().toISOString() });
  });

  // ---------------------------------------------------------------------------
  // Vite Dev Middleware or Static Production Build Serving
  // ---------------------------------------------------------------------------
  const distDir = path.join(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isDevScript = process.env.npm_lifecycle_event === 'dev';
  const isTsxRuntime =
    isDevScript ||
    process.argv.some((arg) => arg.includes('tsx')) ||
    process.execArgv.some((arg) => arg.includes('tsx'));
  const isProd =
    !isDevScript &&
    (process.env.NODE_ENV === 'production' || process.env.RENDER === 'true' || !isTsxRuntime);

  if (isProd && !fs.existsSync(distIndex)) {
    console.log('[Narayana CRM Server] dist/index.html not found in production. Building application...');
    try {
      execSync('npm run build', { stdio: 'inherit' });
    } catch (e) {
      console.warn('Auto-build failed:', e);
    }
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  if (!isProd) {
    let viteMiddleware: any = null;
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: {
            middlewareMode: true,
            hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
          },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddleware = vite.middlewares;
      })
      .catch((err) => {
        console.error('[Narayana CRM Server] Vite middleware error:', err);
      });

    app.use(async (req, res, next) => {
      if (!viteMiddleware) await viteReady;
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      next();
    });
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  httpServer.on('upgrade', (request, socket, head) => {
    const urlStr = request.url || '';
    if (!urlStr.startsWith('/ws')) {
      return;
    }
    try {
      const url = new URL(urlStr, `http://${request.headers.host || 'localhost'}`);
      const token = url.searchParams.get('token');
      const decoded = verifyToken(token);
      if (!decoded) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const user = serverState.users.find((u) => u.id === decoded.userId && u.status !== 'INACTIVE');
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const entry = { ws, userId: user.id, role: user.role };
        wsClients.add(entry);
        ws.send(JSON.stringify({ type: 'CONNECTED', version: serverState.version }));
        ws.on('close', () => {
          wsClients.delete(entry);
        });
        ws.on('error', () => {
          wsClients.delete(entry);
        });
      });
    } catch {
      socket.destroy();
    }
  });

  httpServer.on('error', (err) => {
    console.error(`[Narayana CRM Server] Failed to listen on port ${PORT}:`, err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Narayana CRM Server] Running in ${isProd ? 'PRODUCTION' : 'DEVELOPMENT'} mode on http://0.0.0.0:${PORT}`);
    setInterval(() => {
      void syncExternalChangesFromPostgres();
    }, 4000);
    // Automatic CRM Notification Scheduler & Faculty Rotation check (runs 5s after boot and every 60s)
    setTimeout(() => {
      void runAutomaticNotificationScheduler().catch((e) => console.warn('[CRM Auto-Scheduler notice]', e?.message || e));
      void ensureFacultyAutoRotationIfDue().catch((e) => console.warn('[Faculty Auto-Rotation notice]', e?.message || e));
    }, 5000);
    setInterval(() => {
      void runAutomaticNotificationScheduler().catch((e) => console.warn('[CRM Auto-Scheduler notice]', e?.message || e));
      void ensureFacultyAutoRotationIfDue().catch((e) => console.warn('[Faculty Auto-Rotation notice]', e?.message || e));
    }, 60000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
