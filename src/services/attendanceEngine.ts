/**
 * Advanced Attendance Calculation, Interval Merging & CRM-Verified Email Engine
 * Narayana Prodigy CRM
 */

import {
  AttendanceAdvancedStatus,
  AttendanceAttendeeClassification,
  AttendanceBatchSummary,
  AttendanceClassSession,
  AttendanceJoinInterval,
  AttendanceMatchMethod,
  AttendanceRecord,
  AttendanceReportLevel,
  AttendanceReportPeriod,
  AttendanceRulesConfig,
  AttendanceSessionLog,
  EvaluatedAttendanceRecord,
  Student,
  User,
} from '../types/crm';
import { getTodayCalendarDate, shiftISTDate } from './antiCheat';

export const DEFAULT_ATTENDANCE_RULES: AttendanceRulesConfig = {
  presentThresholdPct: 90,
  partialThresholdPct: 50,
  absentThresholdPct: 10,
  lateGraceMinutes: 5,
};

/**
 * Parses "17:00", "17:00:30", or "05:00 PM" into minutes since midnight.
 */
export function parseTimeToMinutes(raw: string | undefined | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;

  const amPmMatch = cleaned.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/);
  if (amPmMatch) {
    let hour = Number(amPmMatch[1]);
    const minute = Number(amPmMatch[2]);
    const period = amPmMatch[4];
    if (Number.isNaN(hour) || Number.isNaN(minute) || minute < 0 || minute > 59 || hour < 1 || hour > 12) {
      return null;
    }
    if (period === 'PM' && hour !== 12) hour += 12;
    if (period === 'AM' && hour === 12) hour = 0;
    return hour * 60 + minute;
  }

  const m24 = cleaned.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m24) {
    const hour = Number(m24[1]);
    const minute = Number(m24[2]);
    if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return null;
    }
    return hour * 60 + minute;
  }

  return null;
}

export function formatMinutesToClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDurationLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m === 0) return '0m';
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  if (hrs > 0) {
    return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h 0m`;
  }
  return `${rem}m`;
}

export interface IntervalEvaluationResult {
  scheduledMinutes: number;
  mergedIntervals: [number, number][];
  mergedIntervalsText: string;
  attendedMinutes: number;
  attendancePercentage: number;
  lateMinutes: number;
  earlyLeavingMinutes: number;
  computedStatus: AttendanceAdvancedStatus;
}

/**
 * Evaluates student attendance strictly against scheduled [scheduledStart, scheduledEnd]:
 * - Clips all join intervals to [scheduledStart, scheduledEnd]
 * - Excludes time before scheduled start or after scheduled end
 * - Merges overlapping / contiguous intervals (no double counting)
 * - Excludes disconnected gaps
 * - Identifies Late Minutes and Early Leaving Minutes separately
 */
export function evaluateJoinIntervals(
  intervals: AttendanceJoinInterval[],
  scheduledStart: string,
  scheduledEnd: string,
  rules: AttendanceRulesConfig = DEFAULT_ATTENDANCE_RULES
): IntervalEvaluationResult {
  const startMin = parseTimeToMinutes(scheduledStart) ?? 17 * 60;
  const parsedEnd = parseTimeToMinutes(scheduledEnd) ?? startMin + 55;
  const endMin = parsedEnd > startMin ? parsedEnd : startMin + 1;
  const scheduledMinutes = Math.max(1, endMin - startMin);

  const clipped: [number, number][] = [];
  for (const iv of intervals || []) {
    const j = parseTimeToMinutes(iv.joinTime);
    const ex = parseTimeToMinutes(iv.exitTime);
    if (j === null || ex === null) continue;
    const s = Math.max(startMin, j);
    const e = Math.min(endMin, ex);
    if (e > s) {
      clipped.push([s, e]);
    }
  }

  clipped.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: [number, number][] = [];
  for (const [s, e] of clipped) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  const attendedMinutes = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  const attendancePercentage = Math.round((attendedMinutes / scheduledMinutes) * 1000) / 10;
  const firstJoin = merged.length > 0 ? merged[0][0] : null;
  const lastExit = merged.length > 0 ? merged[merged.length - 1][1] : null;

  const lateMinutes = firstJoin !== null ? Math.max(0, firstJoin - startMin) : 0;
  const earlyLeavingMinutes = lastExit !== null ? Math.max(0, endMin - lastExit) : 0;

  let computedStatus: AttendanceAdvancedStatus;
  if (attendedMinutes <= 0 || attendancePercentage < rules.absentThresholdPct) {
    computedStatus = 'Absent';
  } else if (attendancePercentage < rules.presentThresholdPct) {
    computedStatus = 'Partial';
  } else {
    computedStatus = lateMinutes > rules.lateGraceMinutes ? 'Late' : 'Present';
  }

  return {
    scheduledMinutes,
    mergedIntervals: merged,
    mergedIntervalsText:
      merged.length > 0
        ? merged.map(([s, e]) => `${formatMinutesToClock(s)}–${formatMinutesToClock(e)}`).join(', ')
        : '—',
    attendedMinutes,
    attendancePercentage,
    lateMinutes,
    earlyLeavingMinutes,
    computedStatus,
  };
}

export interface AttendeeClassificationResult {
  classification: AttendanceAttendeeClassification;
  matchMethod: AttendanceMatchMethod;
  matchedStudent?: Student;
  matchedAdminUser?: User;
}

/**
 * Requirement 5: Admin Identification Through CRM-Verified Email
 * 1. Check attendee email against CRM's verified Admin/Staff email list.
 * 2. If email contains "NSP" or "NES" (case-insensitive), verify against CRM verified Admin/Staff email list.
 * 3. If found in verified Admin/Staff list -> classify as ADMIN_HOST (excluded from student counts & calculations).
 * 4. If email contains "NSP" or "NES" but is NOT in verified Admin/Staff list -> NEEDS_VERIFICATION.
 * 5. Otherwise match students by Admission Number first, then exact verified student Email ID.
 */
export function classifyAttendanceAttendee(
  input: { rawName?: string; rawEmail?: string; rawAdmissionNo?: string },
  crmUsers: User[],
  activeStudents: Student[]
): AttendeeClassificationResult {
  const emailLower = (input.rawEmail || '').trim().toLowerCase();
  const admTrim = (input.rawAdmissionNo || '').trim().toLowerCase();

  // Verified Admin/Staff email map from CRM Users
  const verifiedStaffByEmail = new Map<string, User>();
  for (const u of crmUsers || []) {
    if (u.status === 'INACTIVE') continue;
    const uEmail = (u.email || '').trim().toLowerCase();
    if (uEmail) verifiedStaffByEmail.set(uEmail, u);
  }

  // Step 1 & 3: Verified CRM Admin/Staff email -> Admin/Host
  if (emailLower && verifiedStaffByEmail.has(emailLower)) {
    return {
      classification: 'ADMIN_HOST',
      matchMethod: 'CRM_ADMIN_EMAIL',
      matchedAdminUser: verifiedStaffByEmail.get(emailLower),
    };
  }

  // Step 2 & 4: Contains NSP or NES (case-insensitive) and NOT verified CRM Admin/Staff email -> Needs Verification
  if (emailLower && (emailLower.includes('nsp') || emailLower.includes('nes'))) {
    return {
      classification: 'NEEDS_VERIFICATION',
      matchMethod: 'NSP_NES_UNVERIFIED',
    };
  }

  // Step 5: Student matching — Admission Number first, then exact verified student email
  const liveStudents = (activeStudents || []).filter((s) => !s.deleted_at);
  if (admTrim) {
    const byAdm = liveStudents.find(
      (s) => (s.admission_no || '').trim().toLowerCase() === admTrim
    );
    if (byAdm) {
      return {
        classification: 'STUDENT',
        matchMethod: 'ADMISSION_NO',
        matchedStudent: byAdm,
      };
    }
  }

  if (emailLower) {
    const byEmail = liveStudents.find(
      (s) => (s.email || '').trim().toLowerCase() === emailLower
    );
    if (byEmail) {
      return {
        classification: 'STUDENT',
        matchMethod: 'VERIFIED_EMAIL',
        matchedStudent: byEmail,
      };
    }
  }

  return {
    classification: 'NEEDS_VERIFICATION',
    matchMethod: 'UNMATCHED',
  };
}

export function getPeriodDateRange(
  period: AttendanceReportPeriod,
  customFrom?: string,
  customTo?: string,
  referenceDate?: string
): { fromDate: string; toDate: string } {
  const today = referenceDate || getTodayCalendarDate();
  if (period === 'Custom') {
    return {
      fromDate: customFrom || shiftISTDate(today, -30),
      toDate: customTo || today,
    };
  }
  if (period === 'Weekly') {
    return { fromDate: shiftISTDate(today, -6), toDate: today };
  }
  if (period === 'Monthly') {
    return { fromDate: shiftISTDate(today, -29), toDate: today };
  }
  // Yearly
  return { fromDate: shiftISTDate(today, -364), toDate: today };
}

function parseLegacySlot(slot: string | undefined): { start: string; end: string } {
  if (!slot || !slot.includes('-')) return { start: '09:00', end: '10:30' };
  const parts = slot.split('-').map((p) => p.trim());
  const s = parseTimeToMinutes(parts[0]);
  const e = parseTimeToMinutes(parts[1]);
  if (s !== null && e !== null && e > s) {
    return { start: formatMinutesToClock(s), end: formatMinutesToClock(e) };
  }
  return { start: '09:00', end: '10:30' };
}

export interface EvaluatedAttendanceBundle {
  studentRecords: EvaluatedAttendanceRecord[];
  adminHostRecords: EvaluatedAttendanceRecord[];
  needsVerificationRecords: EvaluatedAttendanceRecord[];
  allConductedSessions: AttendanceClassSession[];
}

/**
 * Builds deduplicated attendance records across:
 * 1) Scheduled Class Sessions + Attendee Join Logs + Batch Roster Absentees
 * 2) Legacy AttendanceRecord[] entries not already represented by a session+student
 */
export function evaluateAttendanceScope(params: {
  sessions: AttendanceClassSession[];
  sessionLogs: AttendanceSessionLog[];
  legacyRecords: AttendanceRecord[];
  students: Student[];
  users: User[];
  rules: AttendanceRulesConfig;
  academicSessionId?: string;
}): EvaluatedAttendanceBundle {
  const {
    sessions,
    sessionLogs,
    legacyRecords,
    students,
    users,
    rules,
    academicSessionId,
  } = params;

  const activeStudents = (students || []).filter((s) => !s.deleted_at);
  const studentByAdm = new Map<string, Student>();
  for (const s of activeStudents) {
    studentByAdm.set(s.admission_no.trim().toLowerCase(), s);
  }

  const scopedSessions = (sessions || []).filter((sess) => {
    if (!academicSessionId || academicSessionId === 'ALL') return true;
    return sess.academicSessionId === academicSessionId;
  });
  const sessionMap = new Map<string, AttendanceClassSession>();
  scopedSessions.forEach((s) => sessionMap.set(s.id, s));

  const studentRecords: EvaluatedAttendanceRecord[] = [];
  const adminHostRecords: EvaluatedAttendanceRecord[] = [];
  const needsVerificationRecords: EvaluatedAttendanceRecord[] = [];

  // Track unique (sessionId::admissionNo) to prevent double-counting
  const seenStudentSessionKey = new Set<string>();
  const seenDateSubjectStudentKey = new Set<string>();

  for (const log of sessionLogs || []) {
    const sess = sessionMap.get(log.sessionId);
    if (!sess) continue;

    // Re-evaluate live classification unless manually verified into STUDENT or ADMIN_HOST
    let classification = log.classification;
    let matchMethod = log.matchMethod;
    let matchedAdm = log.matchedStudentAdmissionNo;
    let matchedName = log.matchedStudentName || log.rawName;
    let matchedEmail = log.matchedEmail || log.rawEmail || '';
    let matchedBatch = log.matchedBatch || sess.batch;

    if (log.matchMethod !== 'CRM_ADMIN_EMAIL' && log.classification !== 'ADMIN_HOST') {
      // Check against current CRM verified list in case user/student was added or updated
      const recheck = classifyAttendanceAttendee(
        {
          rawName: log.rawName,
          rawEmail: log.rawEmail,
          rawAdmissionNo: matchedAdm || log.rawAdmissionNo,
        },
        users,
        activeStudents
      );
      classification = recheck.classification;
      matchMethod = recheck.matchMethod;
      if (recheck.matchedStudent) {
        matchedAdm = recheck.matchedStudent.admission_no;
        matchedName = recheck.matchedStudent.user_name;
        matchedEmail = recheck.matchedStudent.email || matchedEmail;
        matchedBatch = recheck.matchedStudent.batch_name || sess.batch;
      } else if (recheck.matchedAdminUser) {
        matchedName = recheck.matchedAdminUser.name;
        matchedEmail = recheck.matchedAdminUser.email;
      }
    }

    const evalRes = evaluateJoinIntervals(
      log.joinIntervals,
      sess.scheduledStart,
      sess.scheduledEnd,
      rules
    );
    const finalStatus: AttendanceAdvancedStatus = log.overrideStatus || evalRes.computedStatus;

    const record: EvaluatedAttendanceRecord = {
      key:
        classification === 'STUDENT' && matchedAdm
          ? `${sess.id}::${matchedAdm}`
          : `log::${log.id}`,
      logId: log.id,
      sessionId: sess.id,
      academicSessionId: sess.academicSessionId,
      course: sess.course,
      batch: sess.batch,
      subject: sess.subject,
      className: sess.className,
      classDate: sess.classDate,
      scheduledStart: sess.scheduledStart,
      scheduledEnd: sess.scheduledEnd,
      scheduledWindow: `${sess.scheduledStart}–${sess.scheduledEnd}`,
      scheduledMinutes: evalRes.scheduledMinutes,
      studentName: matchedName || log.rawName || 'Unknown',
      admissionNo: matchedAdm || log.rawAdmissionNo || '—',
      email: matchedEmail || '—',
      classification,
      matchMethod,
      rawIntervals: log.joinIntervals,
      mergedIntervals: evalRes.mergedIntervals,
      mergedIntervalsText: evalRes.mergedIntervalsText,
      attendedMinutes: evalRes.attendedMinutes,
      attendedDurationLabel: formatDurationLabel(evalRes.attendedMinutes),
      attendancePercentage: evalRes.attendancePercentage,
      lateMinutes: evalRes.lateMinutes,
      earlyLeavingMinutes: evalRes.earlyLeavingMinutes,
      computedStatus: evalRes.computedStatus,
      status: finalStatus,
      isOverridden: Boolean(log.overrideStatus),
      overrideReason: log.overrideReason,
      overriddenBy: log.overriddenBy,
      overriddenAt: log.overriddenAt,
    };

    if (classification === 'ADMIN_HOST') {
      adminHostRecords.push(record);
    } else if (classification === 'NEEDS_VERIFICATION') {
      needsVerificationRecords.push(record);
    } else if (matchedAdm) {
      const dedupKey = `${sess.id}::${matchedAdm.trim().toLowerCase()}`;
      if (!seenStudentSessionKey.has(dedupKey)) {
        seenStudentSessionKey.add(dedupKey);
        seenDateSubjectStudentKey.add(
          `${sess.classDate}::${sess.subject.trim().toLowerCase()}::${matchedAdm.trim().toLowerCase()}`
        );
        studentRecords.push(record);
      }
    }
  }

  // Enforce complete enrolled batch roster denominator for every conducted session
  for (const sess of scopedSessions) {
    const batchRoster = activeStudents.filter((s) => {
      const sameBatch = (s.batch_name || '').trim().toLowerCase() === sess.batch.trim().toLowerCase();
      if (!sameBatch) return false;
      if (sess.academicSessionId && s.academic_session_id) {
        return s.academic_session_id === sess.academicSessionId;
      }
      return true;
    });

    const startMin = parseTimeToMinutes(sess.scheduledStart) ?? 17 * 60;
    const endMin = parseTimeToMinutes(sess.scheduledEnd) ?? startMin + 55;
    const scheduledMinutes = Math.max(1, endMin > startMin ? endMin - startMin : 55);

    for (const st of batchRoster) {
      const dedupKey = `${sess.id}::${st.admission_no.trim().toLowerCase()}`;
      if (seenStudentSessionKey.has(dedupKey)) continue;
      seenStudentSessionKey.add(dedupKey);
      seenDateSubjectStudentKey.add(
        `${sess.classDate}::${sess.subject.trim().toLowerCase()}::${st.admission_no.trim().toLowerCase()}`
      );

      studentRecords.push({
        key: dedupKey,
        sessionId: sess.id,
        academicSessionId: sess.academicSessionId,
        course: sess.course,
        batch: sess.batch,
        subject: sess.subject,
        className: sess.className,
        classDate: sess.classDate,
        scheduledStart: sess.scheduledStart,
        scheduledEnd: sess.scheduledEnd,
        scheduledWindow: `${sess.scheduledStart}–${sess.scheduledEnd}`,
        scheduledMinutes,
        studentName: st.user_name,
        admissionNo: st.admission_no,
        email: st.email || '—',
        classification: 'STUDENT',
        matchMethod: 'ROSTER_ABSENT',
        rawIntervals: [],
        mergedIntervals: [],
        mergedIntervalsText: '—',
        attendedMinutes: 0,
        attendedDurationLabel: '0m',
        attendancePercentage: 0,
        lateMinutes: 0,
        earlyLeavingMinutes: 0,
        computedStatus: 'Absent',
        status: 'Absent',
        isOverridden: false,
      });
    }
  }

  // Include legacy AttendanceRecord[] rows that aren't already represented by a scheduled session
  const syntheticSessionsMap = new Map<string, AttendanceClassSession>();
  for (const leg of legacyRecords || []) {
    const st = studentByAdm.get((leg.student_id || '').trim().toLowerCase());
    if (!st) continue;
    if (
      academicSessionId &&
      academicSessionId !== 'ALL' &&
      st.academic_session_id &&
      st.academic_session_id !== academicSessionId
    ) {
      continue;
    }

    const subj = (leg.subject || 'General').trim();
    const dKey = `${leg.date}::${subj.toLowerCase()}::${st.admission_no.trim().toLowerCase()}`;
    if (seenDateSubjectStudentKey.has(dKey)) continue;
    seenDateSubjectStudentKey.add(dKey);

    const { start, end } = parseLegacySlot(leg.time_slot);
    const startMin = parseTimeToMinutes(start) ?? 9 * 60;
    const endMin = parseTimeToMinutes(end) ?? 10 * 60 + 30;
    const schedMins = Math.max(1, endMin - startMin);
    const synSessId = `legacy-${st.batch_name || 'General'}-${subj}-${leg.date}`;

    if (!syntheticSessionsMap.has(synSessId)) {
      syntheticSessionsMap.set(synSessId, {
        id: synSessId,
        academicSessionId: st.academic_session_id || academicSessionId || 'session-2026-27',
        course: st.course_name || st.batch_name || 'General',
        batch: st.batch_name || 'General',
        subject: subj,
        className: `${subj} · ${leg.time_slot || `${start}–${end}`}`,
        classDate: leg.date,
        scheduledStart: start,
        scheduledEnd: end,
        createdAt: leg.date,
      });
    }

    const status: AttendanceAdvancedStatus =
      leg.status === 'P' ? 'Present' : leg.status === 'L' ? 'Partial' : 'Absent';
    const pct = leg.status === 'P' ? 100 : leg.status === 'L' ? 50 : 0;
    const attMins = Math.round((schedMins * pct) / 100);

    studentRecords.push({
      key: `${synSessId}::${st.admission_no}`,
      sessionId: synSessId,
      academicSessionId: st.academic_session_id || 'session-2026-27',
      course: st.course_name || st.batch_name || 'General',
      batch: st.batch_name || 'General',
      subject: subj,
      className: `${subj} Session`,
      classDate: leg.date,
      scheduledStart: start,
      scheduledEnd: end,
      scheduledWindow: `${start}–${end}`,
      scheduledMinutes: schedMins,
      studentName: st.user_name,
      admissionNo: st.admission_no,
      email: st.email || '—',
      classification: 'STUDENT',
      matchMethod: 'LEGACY_ATTENDANCE',
      rawIntervals: leg.status === 'P' ? [{ joinTime: start, exitTime: end }] : [],
      mergedIntervals: leg.status === 'P' ? [[startMin, endMin]] : [],
      mergedIntervalsText: leg.status === 'P' ? `${start}–${end}` : '—',
      attendedMinutes: attMins,
      attendedDurationLabel: formatDurationLabel(attMins),
      attendancePercentage: pct,
      lateMinutes: 0,
      earlyLeavingMinutes: 0,
      computedStatus: status,
      status,
      isOverridden: false,
    });
  }

  return {
    studentRecords: studentRecords.sort(
      (a, b) =>
        b.classDate.localeCompare(a.classDate) ||
        a.batch.localeCompare(b.batch) ||
        a.studentName.localeCompare(b.studentName)
    ),
    adminHostRecords,
    needsVerificationRecords,
    allConductedSessions: [...scopedSessions, ...Array.from(syntheticSessionsMap.values())],
  };
}

export function computeBatchSummaries(
  studentRecords: EvaluatedAttendanceRecord[],
  activeStudents: Student[]
): AttendanceBatchSummary[] {
  const byBatch = new Map<string, EvaluatedAttendanceRecord[]>();
  for (const r of studentRecords) {
    if (!byBatch.has(r.batch)) byBatch.set(r.batch, []);
    byBatch.get(r.batch)!.push(r);
  }

  const summaries: AttendanceBatchSummary[] = [];
  byBatch.forEach((recs, batch) => {
    const enrolledStudentsInBatch = activeStudents.filter(
      (s) => !s.deleted_at && (s.batch_name || '').trim().toLowerCase() === batch.trim().toLowerCase()
    );
    const uniqueStudentsInRecords = new Set(recs.map((r) => r.admissionNo));
    const enrolledCount = Math.max(enrolledStudentsInBatch.length, uniqueStudentsInRecords.size);
    const uniqueSessions = new Set(recs.map((r) => r.sessionId));
    const classesHeld = uniqueSessions.size;
    const studentClassSlots = recs.length;

    const avgPct =
      studentClassSlots > 0
        ? Math.round(
            (recs.reduce((s, r) => s + r.attendancePercentage, 0) / studentClassSlots) * 10
          ) / 10
        : 0;
    const presentEquivalent = Math.round(
      recs.reduce((s, r) => s + r.attendancePercentage / 100, 0) * 10
    ) / 10;
    const absentEquivalent = Math.max(
      0,
      Math.round((studentClassSlots - presentEquivalent) * 10) / 10
    );

    const subjMap = new Map<string, EvaluatedAttendanceRecord[]>();
    recs.forEach((r) => {
      if (!subjMap.has(r.subject)) subjMap.set(r.subject, []);
      subjMap.get(r.subject)!.push(r);
    });
    const subjects = Array.from(subjMap.entries())
      .map(([subject, sRecs]) => {
        const sClasses = new Set(sRecs.map((x) => x.sessionId)).size;
        const sPct =
          sRecs.length > 0
            ? Math.round(
                (sRecs.reduce((sum, x) => sum + x.attendancePercentage, 0) / sRecs.length) * 10
              ) / 10
            : 0;
        return { subject, classesHeld: sClasses, attendancePercentage: sPct };
      })
      .sort((a, b) => a.subject.localeCompare(b.subject));

    summaries.push({
      batch,
      enrolledCount,
      classesHeld,
      studentClassSlots,
      presentEquivalent,
      absentEquivalent,
      attendancePercentage: avgPct,
      subjects,
    });
  });

  return summaries.sort((a, b) => a.batch.localeCompare(b.batch));
}

export interface UnifiedAttendanceReportRow {
  rowKey: string;
  batch: string;
  subject: string;
  className: string;
  classDate: string;
  scheduledWindow: string;
  studentName: string;
  admissionNo: string;
  classesHeld: number;
  enrolledOrSlots: number;
  presentEquivalent: number;
  absentEquivalent: number;
  attendedDurationLabel: string;
  lateMinutes: number;
  earlyLeavingMinutes: number;
  attendancePercentage: number;
  status: string;
}

/**
 * Requirement 3: Attendance Reports supporting "All", "Batch-wise", "Subject-wise", "Class-wise", "Student-wise"
 * Strictly deduplicated — no double counting across levels.
 */
export function buildAttendanceReportData(
  filteredRecords: EvaluatedAttendanceRecord[],
  level: AttendanceReportLevel
): {
  rows: UnifiedAttendanceReportRow[];
  totalBatches: number;
  totalClassesHeld: number;
  totalUniqueStudents: number;
  totalSlots: number;
  weightedPercentage: number;
} {
  // Deduplicate student-session observations first
  const dedupMap = new Map<string, EvaluatedAttendanceRecord>();
  for (const r of filteredRecords) {
    if (!dedupMap.has(r.key)) dedupMap.set(r.key, r);
  }
  const uniqueRecs = Array.from(dedupMap.values());

  const totalBatches = new Set(uniqueRecs.map((r) => r.batch)).size;
  const totalClassesHeld = new Set(uniqueRecs.map((r) => r.sessionId)).size;
  const totalUniqueStudents = new Set(uniqueRecs.map((r) => r.admissionNo)).size;
  const totalSlots = uniqueRecs.length;
  const weightedPercentage =
    totalSlots > 0
      ? Math.round(
          (uniqueRecs.reduce((s, r) => s + r.attendancePercentage, 0) / totalSlots) * 10
        ) / 10
      : 0;

  let rows: UnifiedAttendanceReportRow[] = [];

  if (level === 'All') {
    rows = uniqueRecs.map((r) => {
      const presEq = Math.round((r.attendancePercentage / 100) * 100) / 100;
      return {
        rowKey: r.key,
        batch: r.batch,
        subject: r.subject,
        className: r.className,
        classDate: r.classDate,
        scheduledWindow: r.scheduledWindow,
        studentName: r.studentName,
        admissionNo: r.admissionNo,
        classesHeld: 1,
        enrolledOrSlots: 1,
        presentEquivalent: presEq,
        absentEquivalent: Math.round((1 - presEq) * 100) / 100,
        attendedDurationLabel: r.attendedDurationLabel,
        lateMinutes: r.lateMinutes,
        earlyLeavingMinutes: r.earlyLeavingMinutes,
        attendancePercentage: r.attendancePercentage,
        status: r.status,
      };
    });
  } else {
    const groups = new Map<string, EvaluatedAttendanceRecord[]>();
    for (const r of uniqueRecs) {
      const gKey =
        level === 'Batch-wise'
          ? r.batch
          : level === 'Subject-wise'
          ? `${r.batch}::${r.subject}`
          : level === 'Class-wise'
          ? r.sessionId
          : `${r.admissionNo}::${r.batch}`;
      if (!groups.has(gKey)) groups.set(gKey, []);
      groups.get(gKey)!.push(r);
    }

    rows = Array.from(groups.entries()).map(([gKey, list]) => {
      const first = list[0];
      const classesHeld = new Set(list.map((x) => x.sessionId)).size;
      const enrolledOrSlots =
        level === 'Student-wise'
          ? list.length
          : new Set(list.map((x) => x.admissionNo)).size;
      const avgPct =
        Math.round((list.reduce((s, x) => s + x.attendancePercentage, 0) / list.length) * 10) /
        10;
      const presentEq =
        Math.round(list.reduce((s, x) => s + x.attendancePercentage / 100, 0) * 10) / 10;
      const absentEq = Math.max(0, Math.round((list.length - presentEq) * 10) / 10);
      const totalAttMins = list.reduce((s, x) => s + x.attendedMinutes, 0);
      const totalLate = list.reduce((s, x) => s + x.lateMinutes, 0);
      const totalEarly = list.reduce((s, x) => s + x.earlyLeavingMinutes, 0);

      return {
        rowKey: gKey,
        batch: first.batch,
        subject:
          level === 'Batch-wise'
            ? Array.from(new Set(list.map((x) => x.subject))).join(', ')
            : level === 'Student-wise'
            ? Array.from(new Set(list.map((x) => x.subject))).join(', ')
            : first.subject,
        className:
          level === 'Class-wise'
            ? first.className
            : `${classesHeld} session${classesHeld === 1 ? '' : 's'}`,
        classDate:
          level === 'Class-wise'
            ? first.classDate
            : `${list[list.length - 1].classDate} to ${first.classDate}`,
        scheduledWindow: level === 'Class-wise' ? first.scheduledWindow : 'Multiple',
        studentName:
          level === 'Student-wise'
            ? first.studentName
            : `${new Set(list.map((x) => x.admissionNo)).size} student(s)`,
        admissionNo: level === 'Student-wise' ? first.admissionNo : 'All',
        classesHeld,
        enrolledOrSlots,
        presentEquivalent: presentEq,
        absentEquivalent: absentEq,
        attendedDurationLabel: formatDurationLabel(totalAttMins),
        lateMinutes: totalLate,
        earlyLeavingMinutes: totalEarly,
        attendancePercentage: avgPct,
        status: avgPct >= 90 ? 'Healthy' : avgPct >= 60 ? 'Moderate' : 'At Risk',
      };
    });
  }

  return {
    rows,
    totalBatches,
    totalClassesHeld,
    totalUniqueStudents,
    totalSlots,
    weightedPercentage,
  };
}
