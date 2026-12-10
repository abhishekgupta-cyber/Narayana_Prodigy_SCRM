/**
 * Verification Suite for Unified Advanced Attendance Dashboard
 * Covers scheduled-window interval merging, CRM-verified email classification,
 * NSP/NES strict verification guard, full batch roster absentee enforcement,
 * manual overrides with audit trail, and All/Batch/Subject/Class/Student reports.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildAttendanceReportData,
  classifyAttendanceAttendee,
  computeBatchSummaries,
  DEFAULT_ATTENDANCE_RULES,
  evaluateAttendanceScope,
  evaluateJoinIntervals,
} from '../services/attendanceEngine';
import { crmDb } from '../services/db';
import { AttendanceClassSession, Student, User } from '../types/crm';

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function runAttendanceVerification() {
  console.log('=== Running Advanced Attendance Dashboard Verification ===');

  // 1. Exact 17:00-17:55 scheduled window with 17:15-17:45 interval
  {
    const res = evaluateJoinIntervals(
      [{ joinTime: '17:15', exitTime: '17:45' }],
      '17:00',
      '17:55',
      DEFAULT_ATTENDANCE_RULES
    );
    assert(res.scheduledMinutes === 55, `Expected 55m scheduled, got ${res.scheduledMinutes}`);
    assert(res.attendedMinutes === 30, `Expected 30m attended, got ${res.attendedMinutes}`);
    assert(res.lateMinutes === 15, `Expected 15m late, got ${res.lateMinutes}`);
    assert(res.earlyLeavingMinutes === 10, `Expected 10m early leaving, got ${res.earlyLeavingMinutes}`);
    assert(res.attendancePercentage === 54.5, `Expected 54.5%, got ${res.attendancePercentage}`);
    assert(res.computedStatus === 'Partial', `Expected Partial, got ${res.computedStatus}`);
    console.log('PASS [1]: Scheduled window 17:00-17:55 with 17:15-17:45 -> 30m, 15m late, 10m early, 54.5% Partial');
  }

  // 2. Clipping pre-start/post-end, merging overlapping intervals, and excluding gaps
  {
    const res = evaluateJoinIntervals(
      [
        { joinTime: '16:40', exitTime: '17:25' }, // clips to 17:00-17:25 (25m)
        { joinTime: '17:15', exitTime: '17:35' }, // overlaps -> merges to 17:00-17:35 (35m)
        { joinTime: '17:45', exitTime: '18:10' }, // gap 17:35-17:45 excluded, clips to 17:45-17:55 (10m)
      ],
      '17:00',
      '17:55',
      DEFAULT_ATTENDANCE_RULES
    );
    assert(res.attendedMinutes === 45, `Expected 45m (no overlap double-count, gap excluded), got ${res.attendedMinutes}`);
    assert(res.lateMinutes === 0, `Expected 0m late after pre-start clip, got ${res.lateMinutes}`);
    assert(res.earlyLeavingMinutes === 0, `Expected 0m early leave after post-end clip, got ${res.earlyLeavingMinutes}`);
    assert(res.mergedIntervalsText === '17:00–17:35, 17:45–17:55', `Unexpected merged intervals: ${res.mergedIntervalsText}`);
    console.log('PASS [2]: Pre-start/post-end clipped, overlaps merged, disconnected gap excluded');
  }

  // 3. CRM-verified Admin/Staff Email + NSP/NES strict guard + Admission No first then Email
  {
    const allUsers = crmDb.getUsers();
    const adminUser = allUsers.find((u) => u.role === 'SUPER_ADMIN' && u.status !== 'INACTIVE')!;
    const mentorUser = allUsers.find((u) => u.role === 'MENTOR' && u.status !== 'INACTIVE')!;
    const sampleStudents = crmDb.getAllStudents().filter((s) => !s.deleted_at);
    const targetStudent = sampleStudents[0];
    assert(targetStudent, 'Need at least one active CRM student for classification test');

    // Verified Admin email -> ADMIN_HOST
    const rAdmin = classifyAttendanceAttendee(
      { rawName: 'Host', rawEmail: adminUser.email.toUpperCase() },
      allUsers,
      sampleStudents
    );
    assert(rAdmin.classification === 'ADMIN_HOST', `Expected ADMIN_HOST for admin email, got ${rAdmin.classification}`);
    assert(rAdmin.matchMethod === 'CRM_ADMIN_EMAIL', `Expected CRM_ADMIN_EMAIL, got ${rAdmin.matchMethod}`);

    // Verified Mentor/Staff email -> ADMIN_HOST
    const rMentor = classifyAttendanceAttendee(
      { rawName: 'Mentor', rawEmail: mentorUser.email },
      allUsers,
      sampleStudents
    );
    assert(rMentor.classification === 'ADMIN_HOST', `Expected ADMIN_HOST for mentor email, got ${rMentor.classification}`);

    // NSP / NES email NOT in CRM Admin/Staff list -> NEEDS_VERIFICATION (NEVER auto-admin or auto-student)
    const rNspUnverified = classifyAttendanceAttendee(
      { rawName: 'NSP Guest', rawEmail: 'faculty.nsp@narayanagroup.com', rawAdmissionNo: targetStudent.admission_no },
      allUsers,
      sampleStudents
    );
    assert(rNspUnverified.classification === 'NEEDS_VERIFICATION', `Expected NEEDS_VERIFICATION for unverified NSP email, got ${rNspUnverified.classification}`);
    assert(rNspUnverified.matchMethod === 'NSP_NES_UNVERIFIED', `Expected NSP_NES_UNVERIFIED, got ${rNspUnverified.matchMethod}`);

    const rNesUnverified = classifyAttendanceAttendee(
      { rawName: 'NES Guest', rawEmail: 'nes_coordinator@gmail.com' },
      allUsers,
      sampleStudents
    );
    assert(rNesUnverified.classification === 'NEEDS_VERIFICATION', `Expected NEEDS_VERIFICATION for unverified NES email, got ${rNesUnverified.classification}`);

    // Student match by Admission Number first
    const rByAdm = classifyAttendanceAttendee(
      { rawName: 'Different Name', rawAdmissionNo: targetStudent.admission_no, rawEmail: 'unknown@student.com' },
      allUsers,
      sampleStudents
    );
    assert(rByAdm.classification === 'STUDENT', 'Expected STUDENT classification by Admission Number');
    assert(rByAdm.matchMethod === 'ADMISSION_NO', `Expected ADMISSION_NO, got ${rByAdm.matchMethod}`);
    assert(rByAdm.matchedStudent?.admission_no === targetStudent.admission_no, 'Matched wrong student by Adm No');

    // Student match by exact verified Email ID when Admission Number absent
    const studentWithEmail: Student = {
      ...targetStudent,
      admission_no: 'VERIFY-TEST-901',
      email: 'arjun.verified@prodigy.edu',
    };
    const rByEmail = classifyAttendanceAttendee(
      { rawName: 'Arjun', rawEmail: 'ARJUN.VERIFIED@PRODIGY.EDU' },
      allUsers,
      [studentWithEmail]
    );
    assert(rByEmail.classification === 'STUDENT', 'Expected STUDENT classification by Email');
    assert(rByEmail.matchMethod === 'VERIFIED_EMAIL', `Expected VERIFIED_EMAIL, got ${rByEmail.matchMethod}`);
    assert(rByEmail.matchedStudent?.admission_no === 'VERIFY-TEST-901', 'Matched wrong student by Email');
    console.log('PASS [3]: CRM-verified Admin/Staff email, NSP/NES guard, and AdmissionNo -> Email matching verified');
  }

  // 4. Full batch roster denominator enforcement & exclusion of Admin/NeedsVerification from student metrics
  {
    const users: User[] = crmDb.getUsers();
    const superAdmin = users.find((u) => u.role === 'SUPER_ADMIN')!;
    const rosterBatch = 'Batch-Verification-X';
    const rosterStudents: Student[] = [
      {
        admission_no: 'VER-001',
        user_name: 'Riya Sharma',
        email: 'riya@student.in',
        student_mobile: '9990001111',
        father_name: 'R. Sharma',
        batch_name: rosterBatch,
        course_name: 'IIT-JEE',
        academic_session_id: 'session-2026-27',
      },
      {
        admission_no: 'VER-002',
        user_name: 'Kabir Mehta',
        email: 'kabir@student.in',
        student_mobile: '9990002222',
        father_name: 'S. Mehta',
        batch_name: rosterBatch,
        course_name: 'IIT-JEE',
        academic_session_id: 'session-2026-27',
      },
    ];
    const sess: AttendanceClassSession = {
      id: 'sess-ver-1',
      academicSessionId: 'session-2026-27',
      course: 'IIT-JEE',
      batch: rosterBatch,
      subject: 'Physics',
      className: 'Electrostatics Lecture 1',
      classDate: '2026-11-20',
      scheduledStart: '17:00',
      scheduledEnd: '17:55',
      createdAt: '2026-11-20T10:00:00Z',
    };

    const bundle = evaluateAttendanceScope({
      sessions: [sess],
      sessionLogs: [
        // 1 student present (100%)
        {
          id: 'log-s1',
          sessionId: sess.id,
          rawName: 'Riya Sharma',
          rawAdmissionNo: 'VER-001',
          joinIntervals: [{ joinTime: '17:00', exitTime: '17:55' }],
          classification: 'STUDENT',
          matchMethod: 'ADMISSION_NO',
          matchedStudentAdmissionNo: 'VER-001',
          createdAt: '2026-11-20T12:00:00Z',
        },
        // 1 verified admin host -> MUST BE EXCLUDED from student counts
        {
          id: 'log-admin',
          sessionId: sess.id,
          rawName: superAdmin.name,
          rawEmail: superAdmin.email,
          joinIntervals: [{ joinTime: '17:00', exitTime: '17:55' }],
          classification: 'ADMIN_HOST',
          matchMethod: 'CRM_ADMIN_EMAIL',
          createdAt: '2026-11-20T12:00:00Z',
        },
        // 1 NSP unverified email -> MUST BE EXCLUDED from student counts & go to needsVerificationRecords
        {
          id: 'log-nsp',
          sessionId: sess.id,
          rawName: 'NSP Observer',
          rawEmail: 'observer.nsp@narayanagroup.com',
          joinIntervals: [{ joinTime: '17:00', exitTime: '17:55' }],
          classification: 'NEEDS_VERIFICATION',
          matchMethod: 'NSP_NES_UNVERIFIED',
          createdAt: '2026-11-20T12:00:00Z',
        },
      ],
      legacyRecords: [],
      students: rosterStudents,
      users,
      rules: DEFAULT_ATTENDANCE_RULES,
      academicSessionId: 'session-2026-27',
    });

    assert(bundle.studentRecords.length === 2, `Expected 2 student roster slots (1 present + 1 absent), got ${bundle.studentRecords.length}`);
    assert(bundle.adminHostRecords.length === 1, `Expected 1 adminHost record, got ${bundle.adminHostRecords.length}`);
    assert(bundle.needsVerificationRecords.length === 1, `Expected 1 needsVerification record, got ${bundle.needsVerificationRecords.length}`);

    const kabir = bundle.studentRecords.find((r) => r.admissionNo === 'VER-002');
    assert(kabir && kabir.status === 'Absent' && kabir.attendancePercentage === 0, 'Unlogged batch student must appear as Absent (0%)');

    const summaries = computeBatchSummaries(bundle.studentRecords, rosterStudents);
    assert(summaries.length === 1 && summaries[0].enrolledCount === 2, 'Batch summary enrolledCount must be 2');
    assert(summaries[0].attendancePercentage === 50, `Expected 50% batch attendance (100% + 0%)/2, got ${summaries[0].attendancePercentage}`);

    // 5. Reports: "All" option without double counting vs Batch/Subject/Class/Student
    const repAll = buildAttendanceReportData(bundle.studentRecords, 'All');
    const repBatch = buildAttendanceReportData(bundle.studentRecords, 'Batch-wise');
    const repSubj = buildAttendanceReportData(bundle.studentRecords, 'Subject-wise');
    const repClass = buildAttendanceReportData(bundle.studentRecords, 'Class-wise');
    const repStudent = buildAttendanceReportData(bundle.studentRecords, 'Student-wise');

    assert(repAll.rows.length === 2, `Expected 2 rows in 'All' report, got ${repAll.rows.length}`);
    assert(repAll.weightedPercentage === 50, `Expected 50% weighted in 'All' report, got ${repAll.weightedPercentage}`);
    assert(repBatch.rows.length === 1 && repBatch.rows[0].attendancePercentage === 50, 'Batch-wise report mismatch');
    assert(repSubj.rows.length === 1 && repSubj.rows[0].attendancePercentage === 50, 'Subject-wise report mismatch');
    assert(repClass.rows.length === 1 && repClass.rows[0].attendancePercentage === 50, 'Class-wise report mismatch');
    assert(repStudent.rows.length === 2, 'Student-wise report mismatch');
    console.log('PASS [4 & 5]: Roster absentee denominator, Admin/NSP exclusion, and All/Batch/Subject/Class/Student reports verified');
  }

  // 6. CRM DB End-to-End Session Creation, Log Recording, Admin Override & Audit Trail
  {
    const users = crmDb.getUsers();
    const superAdmin = users.find((u) => u.role === 'SUPER_ADMIN')!;
    const mentor = users.find((u) => u.role === 'MENTOR')!;
    const student = crmDb.getAllStudents().find((s) => !s.deleted_at)!;

    const createdSess = crmDb.upsertAttendanceSession(
      {
        academicSessionId: student.academic_session_id || 'session-2026-27',
        course: student.course_name || 'Foundation',
        batch: student.batch_name,
        subject: 'Chemistry-Verif',
        className: 'Atomic Structure Live',
        classDate: '2026-11-22',
        scheduledStart: '17:00',
        scheduledEnd: '17:55',
        createdBy: superAdmin.name,
      },
      superAdmin
    );

    const log = crmDb.recordAttendanceSessionLog({
      sessionId: createdSess.id,
      rawName: student.user_name,
      rawAdmissionNo: student.admission_no,
      joinIntervals: [{ joinTime: '17:15', exitTime: '17:45' }],
    });
    assert(log.classification === 'STUDENT', 'Expected STUDENT log classification');

    // Non-Super Admin override must fail
    let nonAdminRejected = false;
    try {
      crmDb.applyAttendanceManualOverride({
        logId: log.id,
        sessionId: createdSess.id,
        studentAdmissionNo: student.admission_no,
        correctedStatus: 'Present',
        reason: 'Mentor test',
        adminUser: mentor,
      });
    } catch {
      nonAdminRejected = true;
    }
    assert(nonAdminRejected, 'Mentor must NOT be allowed to apply manual attendance override');

    // Blank reason must fail
    let blankReasonRejected = false;
    try {
      crmDb.applyAttendanceManualOverride({
        logId: log.id,
        sessionId: createdSess.id,
        studentAdmissionNo: student.admission_no,
        correctedStatus: 'Present',
        reason: '   ',
        adminUser: superAdmin,
      });
    } catch {
      blankReasonRejected = true;
    }
    assert(blankReasonRejected, 'Manual override without reason must be rejected');

    // Valid Super Admin override
    const audit = crmDb.applyAttendanceManualOverride({
      logId: log.id,
      sessionId: createdSess.id,
      studentAdmissionNo: student.admission_no,
      correctedStatus: 'Present',
      reason: 'Approved technical disconnect verified by coordinator',
      adminUser: superAdmin,
    });
    assert(audit.originalStatus === 'Partial', `Expected originalStatus Partial, got ${audit.originalStatus}`);
    assert(audit.correctedStatus === 'Present', `Expected correctedStatus Present, got ${audit.correctedStatus}`);
    assert(crmDb.getAttendanceOverrideAudits().some((a) => a.id === audit.id), 'Override audit must persist');

    // Cleanup verification session so seed state isn't polluted in runtime checks
    crmDb.deleteAttendanceSession(createdSess.id);
    console.log('PASS [6]: CRM DB session creation, role guard, mandatory override reason, and audit trail verified');
  }

  // 7. UI Guardrail: Unified AttendanceDashboardView has NO attendance file upload UI
  {
    const viewPath = path.resolve(process.cwd(), 'src/components/admin/AttendanceDashboardView.tsx');
    const source = fs.readFileSync(viewPath, 'utf8');
    assert(!source.includes('type="file"'), 'AttendanceDashboardView must NOT contain any <input type="file">');
    assert(!source.includes("type='file'"), 'AttendanceDashboardView must NOT contain any file upload input');
    assert(!source.includes('Excel Upload & Matching'), 'AttendanceDashboardView must NOT contain Excel Upload & Matching tab');
    console.log('PASS [7]: Unified AttendanceDashboardView confirmed free of file upload UI & separate upload tab');
  }

  console.log('ALL ATTENDANCE DASHBOARD VERIFICATION CHECKS PASSED.');
}

runAttendanceVerification().catch((err) => {
  console.error(err);
  process.exit(1);
});
