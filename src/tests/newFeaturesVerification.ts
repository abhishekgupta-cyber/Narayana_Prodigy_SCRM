import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  BackupManager,
  executeSafeDeleteAllOperationalData,
} from '../../serverBackupEngine';
import { crmDb } from '../services/db';
import { AttendanceRecord, CallLog, ExamResult, Student, User } from '../types/crm';

interface FeatureTestResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  details: string;
}

function makeStudent(overrides: Partial<Student> & { admission_no: string; user_name: string }): Student {
  return {
    id: `enr-${overrides.admission_no}`,
    student_id: overrides.student_id || `SID-${overrides.admission_no}`,
    profile_id: overrides.student_id || `SID-${overrides.admission_no}`,
    father_name: overrides.father_name || 'Father Name',
    student_mobile: overrides.student_mobile || '9876500001',
    batch_name: overrides.batch_name || 'Batch-A',
    course_name: overrides.course_name || 'IIT-JEE',
    state_name: overrides.state_name || 'Rajasthan',
    academic_session_id: 'session-2026-27',
    ...overrides,
  };
}

export async function runNewFeaturesVerificationSuite(): Promise<{
  results: FeatureTestResult[];
  passed: number;
  failed: number;
}> {
  const results: FeatureTestResult[] = [];

  const runTest = async (id: string, name: string, fn: () => Promise<string> | string) => {
    const start = Date.now();
    try {
      const details = await fn();
      results.push({ id, name, status: 'PASS', durationMs: Date.now() - start, details });
    } catch (err: any) {
      results.push({
        id,
        name,
        status: 'FAIL',
        durationMs: Date.now() - start,
        details: err?.stack || err?.message || String(err),
      });
    }
  };

  // Snapshot live in-memory crmDb state so every test leaves zero mutation behind
  const dbAny = crmDb as any;
  const origSnapshot = {
    users: [...dbAny.users],
    students: [...dbAny.students],
    callLogs: [...dbAny.callLogs],
    campaigns: [...dbAny.campaigns],
    campaignAssignments: [...dbAny.campaignAssignments],
    exams: [...dbAny.exams],
    examDefinitions: [...dbAny.examDefinitions],
    examScores: [...dbAny.examScores],
    attendance: [...dbAny.attendance],
    attendanceLogs: [...dbAny.attendanceLogs],
    settings: JSON.parse(JSON.stringify(dbAny.settings)),
    activeSessionId: dbAny.activeSessionId,
    auditLogs: [...dbAny.auditLogs],
  };

  const restoreDbSnapshot = () => {
    dbAny.users = [...origSnapshot.users];
    dbAny.students = [...origSnapshot.students];
    dbAny.callLogs = [...origSnapshot.callLogs];
    dbAny.campaigns = [...origSnapshot.campaigns];
    dbAny.campaignAssignments = [...origSnapshot.campaignAssignments];
    dbAny.exams = [...origSnapshot.exams];
    dbAny.examDefinitions = [...origSnapshot.examDefinitions];
    dbAny.examScores = [...origSnapshot.examScores];
    dbAny.attendance = [...origSnapshot.attendance];
    dbAny.attendanceLogs = [...origSnapshot.attendanceLogs];
    dbAny.settings = JSON.parse(JSON.stringify(origSnapshot.settings));
    dbAny.activeSessionId = origSnapshot.activeSessionId;
    dbAny.auditLogs = [...origSnapshot.auditLogs];
  };

  try {
    // ------------------------------------------------------------------------
    // NT1: Page 1 & Page 3 Math — 50×2 + 50×3 + 1×1 + Same-Course Dedupe
    // ------------------------------------------------------------------------
    await runTest(
      'NT1',
      'Page 1 & 3 unique student counting (50×2 + 50×3) and course-wise unique vs total admissions',
      () => {
        const testStudents: Student[] = [];

        // 50 unique students × 2 distinct batches (both in IIT-JEE to verify course-wise unique count)
        for (let i = 1; i <= 50; i++) {
          const sid = `SID-2B-${i}`;
          testStudents.push(
            makeStudent({
              admission_no: `ADM-2B-${i}-A`,
              student_id: sid,
              user_name: `TwoBatch Student ${i}`,
              father_name: `Father 2B ${i}`,
              student_mobile: `9000000${String(i).padStart(3, '0')}`,
              batch_name: 'JEE-Morning',
              course_name: 'IIT-JEE',
              state_name: i % 2 === 0 ? 'Rajasthan' : 'Maharashtra',
            }),
            makeStudent({
              admission_no: `ADM-2B-${i}-B`,
              student_id: sid,
              user_name: `TwoBatch Student ${i}`,
              father_name: `Father 2B ${i}`,
              student_mobile: `9000000${String(i).padStart(3, '0')}`,
              batch_name: 'JEE-Evening',
              course_name: 'IIT-JEE',
              state_name: i % 2 === 0 ? 'Rajasthan' : 'Maharashtra',
            })
          );
        }

        // 50 unique students × 3 distinct batches (2 in NEET + 1 in Foundation)
        for (let i = 1; i <= 50; i++) {
          const sid = `SID-3B-${i}`;
          testStudents.push(
            makeStudent({
              admission_no: `ADM-3B-${i}-A`,
              student_id: sid,
              user_name: `ThreeBatch Student ${i}`,
              father_name: `Father 3B ${i}`,
              student_mobile: `9100000${String(i).padStart(3, '0')}`,
              batch_name: 'NEET-Alpha',
              course_name: 'NEET',
              state_name: 'Telangana',
            }),
            makeStudent({
              admission_no: `ADM-3B-${i}-B`,
              student_id: sid,
              user_name: `ThreeBatch Student ${i}`,
              father_name: `Father 3B ${i}`,
              student_mobile: `9100000${String(i).padStart(3, '0')}`,
              batch_name: 'NEET-Ranker',
              course_name: 'NEET',
              state_name: 'Telangana',
            }),
            makeStudent({
              admission_no: `ADM-3B-${i}-C`,
              student_id: sid,
              user_name: `ThreeBatch Student ${i}`,
              father_name: `Father 3B ${i}`,
              student_mobile: `9100000${String(i).padStart(3, '0')}`,
              batch_name: 'Foundation-周末',
              course_name: 'Foundation',
              state_name: 'Telangana',
            })
          );
        }

        // 1 single-batch student
        testStudents.push(
          makeStudent({
            admission_no: 'ADM-1B-1',
            student_id: 'SID-1B-1',
            user_name: 'SingleBatch Student',
            batch_name: 'Single-Only',
            course_name: 'Olympiad',
            state_name: 'Delhi',
          })
        );

        dbAny.students = dbAny.processInitialStudents(testStudents);
        dbAny.callLogs = [];
        dbAny.activeSessionId = 'session-2026-27';

        const dir = crmDb.getConsolidatedDirectoryProfiles({ sessionId: 'session-2026-27' });
        assert.strictEqual(dir.summary.totalStudents, 101, 'Directory total unique students should be 101');
        assert.strictEqual(dir.summary.totalAdmissions, 251, 'Directory total admissions should be 251');
        assert.strictEqual(dir.summary.multiBatch, 100, 'Directory multi-batch count should be 100');
        assert.strictEqual(dir.summary.exactlyTwoBatches, 50, 'Directory exact 2 batches count should be 50');
        assert.strictEqual(dir.summary.threeOrMoreBatches, 50, 'Directory 3+ batches count should be 50');

        // Single-student breakdown filter
        const exact2 = crmDb.getConsolidatedDirectoryProfiles({
          sessionId: 'session-2026-27',
          studentType: 'MULTI',
          multiBatchTier: 'EXACT_2',
        });
        assert.strictEqual(exact2.profiles.length, 50);

        const threePlus = crmDb.getConsolidatedDirectoryProfiles({
          sessionId: 'session-2026-27',
          studentType: 'MULTI',
          multiBatchTier: 'THREE_PLUS',
        });
        assert.strictEqual(threePlus.profiles.length, 50);

        // Cross-batch analytics (strictly >=2 distinct batches)
        const cross = crmDb.getCrossBatchAnalytics('session-2026-27');
        assert.strictEqual(cross.totalUniqueStudents, 100);
        assert.strictEqual(cross.totalAdmissions, 250);
        assert.strictEqual(cross.exactlyTwoBatchesCount, 50);
        assert.strictEqual(cross.threeOrMoreBatchesCount, 50);
        assert.strictEqual(
          cross.allMultiBatchProfiles.some((p) => p.studentId === 'SID-1B-1'),
          false,
          'Single-batch student must never appear in Cross-Batch Center'
        );

        // Course-wise unique vs total admissions check
        const jeeCourse = cross.courseWiseAnalysis.find((c) => c.courseName === 'IIT-JEE');
        const neetCourse = cross.courseWiseAnalysis.find((c) => c.courseName === 'NEET');
        assert.ok(jeeCourse && neetCourse);
        assert.strictEqual(jeeCourse.uniqueStudents, 50, '50 unique students in IIT-JEE');
        assert.strictEqual(jeeCourse.totalAdmissions, 100, '100 admissions in IIT-JEE across 2 batches');
        assert.strictEqual(neetCourse.uniqueStudents, 50, '50 unique students in NEET');
        assert.strictEqual(neetCourse.totalAdmissions, 100, '100 admissions in NEET across 2 batches');

        return 'Verified 101 total / 100 multi-batch (50 exact-2 + 50 3+), 250 cross-batch admissions, and course-wise unique vs admission counts.';
      }
    );

    // ------------------------------------------------------------------------
    // NT2: Page 2 Geographical State Filter & UI Independence Check
    // ------------------------------------------------------------------------
    await runTest(
      'NT2',
      'Page 2 geographical state options & independent Filter vs Allocate-To controls',
      () => {
        const uploadViewSrc = fs.readFileSync(
          path.join(process.cwd(), 'src/components/admin/UploadCenterView.tsx'),
          'utf8'
        );
        const uploadUiWithoutComments = uploadViewSrc
          .replace(/\/\/.*$/gm, '')
          .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
        assert.strictEqual(
          uploadUiWithoutComments.includes('Current Mentor Filter'),
          false,
          'Step 1 must not retain the removed Current Mentor Filter label'
        );
        assert.ok(uploadUiWithoutComments.includes('value="NONE">None (No State Restriction)'));
        assert.ok(uploadUiWithoutComments.includes('value="NONE">None (No Mentor Restriction)'));
        assert.ok(uploadUiWithoutComments.includes('Allocate To Mentor'));

        // Geographical state extraction strictly pulls from s.state_name (not batch_name/course_name)
        const states = Array.from(
          new Set(
            crmDb
              .getAllStudents()
              .map((s) => String(s.state_name || '').trim())
              .filter(Boolean)
          )
        );
        assert.strictEqual(states.includes('JEE-Morning'), false);
        assert.strictEqual(states.includes('IIT-JEE'), false);
        assert.ok(states.includes('Rajasthan') && states.includes('Telangana'));
        return 'Geographical state filter clean (0 batch/course contamination) & Mentor Filter / Allocate To Mentor separated cleanly.';
      }
    );

    // ------------------------------------------------------------------------
    // NT3: Page 4 In-Place Batch Transfer & Batch Activate/Deactivate Rules
    // ------------------------------------------------------------------------
    await runTest(
      'NT3',
      'Page 4 in-place Change Student Batch preserves Admission No & linked history; inactive batch blocking',
      async () => {
        restoreDbSnapshot();
        const admin = origSnapshot.users.find((u: User) => u.role === 'SUPER_ADMIN')!;
        const s1 = makeStudent({
          admission_no: 'ADM-XFER-1',
          student_id: 'SID-XFER-1',
          user_name: 'Aarav Sharma',
          batch_name: 'Batch-Alpha',
          course_name: 'IIT-JEE',
        });
        const sBetaHistorical = makeStudent({
          admission_no: 'ADM-HIST-2',
          student_id: 'SID-HIST-2',
          user_name: 'Old Batch Student',
          batch_name: 'Batch-Beta',
          course_name: 'NEET',
        });
        dbAny.students = dbAny.processInitialStudents([s1, sBetaHistorical]);
        dbAny.settings.batch_statuses = {};

        const linkedCall: CallLog = {
          id: 'call-xfer-1',
          student_id: 'ADM-XFER-1',
          mentor_id: 'm1',
          mentor_name: 'Mentor One',
          call_initiated_at: '2026-11-20T10:00:00Z',
          last_submitted_at: '2026-11-20T10:03:00Z',
          call_date: '2026-11-20',
          calendar_date: '2026-11-20',
          latency_seconds: 180,
          call_duration_sec: 180,
          disposition: 'CONNECTED',
          call_type: 'OUTBOUND',
          is_inbound_override: false,
          remark: 'Parent spoke well',
          attempts: [],
          is_suspicious: false,
          is_locked: true,
        };
        const linkedAtt: AttendanceRecord = {
          id: 'att-xfer-1',
          student_id: 'ADM-XFER-1',
          date: '2026-11-20',
          subject: 'Physics',
          time_slot: '10:00 AM',
          status: 'P',
        };
        const linkedExam: ExamResult = {
          id: 'ex-xfer-1',
          student_id: 'ADM-XFER-1',
          exam_name: 'Minor Test 1',
          exam_date: '2026-11-18',
          total_marks: 240,
          max_marks: 300,
          percentage: 80,
        };
        dbAny.callLogs = [linkedCall];
        dbAny.attendance = [linkedAtt];
        dbAny.exams = [linkedExam];

        // Deactivate Batch-Beta
        await crmDb.updateBatchStatusAsync('Batch-Beta', 'INACTIVE', admin);
        assert.strictEqual(crmDb.isBatchActive('Batch-Beta'), false);
        assert.strictEqual(
          crmDb.getActiveBatches('session-2026-27').includes('Batch-Beta'),
          false,
          'Inactive batch excluded from active batches list'
        );
        // Historical student in Batch-Beta must still exist in directory
        assert.ok(crmDb.getStudentByAdmissionNo('ADM-HIST-2', 'SUPER_ADMIN'));

        // Blocking new admission & change-batch into inactive batch
        let blockedAdd = false;
        try {
          await crmDb.registerAdmissionRecordAsync({
            admission_no: 'ADM-NEW-INACTIVE',
            student_name: 'Should Block',
            batch_name: 'Batch-Beta',
          });
        } catch {
          blockedAdd = true;
        }
        assert.strictEqual(blockedAdd, true, 'New admission into INACTIVE batch must fail');

        let blockedTransfer = false;
        try {
          await crmDb.changeStudentBatchAsync({
            admissionNo: 'ADM-XFER-1',
            targetBatch: 'Batch-Beta',
            adminUser: admin,
          });
        } catch {
          blockedTransfer = true;
        }
        assert.strictEqual(blockedTransfer, true, 'Transfer into INACTIVE batch must fail');

        // Re-activate Batch-Beta and perform in-place transfer
        await crmDb.updateBatchStatusAsync('Batch-Beta', 'ACTIVE', admin);
        const beforeCount = crmDb.getAllStudents().length;
        const transferred = await crmDb.changeStudentBatchAsync({
          admissionNo: 'ADM-XFER-1',
          targetBatch: 'Batch-Beta',
          targetCourse: 'NEET',
          reason: 'Schedule correction',
          adminUser: admin,
        });

        assert.strictEqual(crmDb.getAllStudents().length, beforeCount, 'Must update in-place without duplicate row');
        assert.strictEqual(transferred.admission_no, 'ADM-XFER-1', 'Admission number must remain unchanged');
        assert.strictEqual(transferred.batch_name, 'Batch-Beta');
        assert.strictEqual(transferred.batch_history?.length, 1);
        assert.strictEqual(transferred.batch_history?.[0].fromBatch, 'Batch-Alpha');
        assert.strictEqual(transferred.batch_history?.[0].toBatch, 'Batch-Beta');
        assert.strictEqual(crmDb.getExamResultsForStudent('ADM-XFER-1').length, 1);
        assert.strictEqual(
          (dbAny.callLogs as CallLog[]).filter((c) => c.student_id === 'ADM-XFER-1').length,
          1
        );
        assert.strictEqual(
          (dbAny.attendance as AttendanceRecord[]).filter((a) => a.student_id === 'ADM-XFER-1').length,
          1
        );

        return 'In-place batch transfer kept Admission No + all linked call/attendance/exam records intact; inactive batch governance verified.';
      }
    );

    // ------------------------------------------------------------------------
    // NT4: Page 6 — 7-Day Rolling Backups, Failure Preservation & Tamper Check
    // ------------------------------------------------------------------------
    await runTest(
      'NT4',
      'Page 6 rolling Mon-Sun backups, SHA-256 verification, failed-write protection & first-use IST schedule',
      async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-bak-nt4-'));
        try {
          const bm = new BackupManager(tmpDir);
          const baseState = {
            version: 1,
            users: origSnapshot.users,
            students: [makeStudent({ admission_no: 'B-1', user_name: 'Monday Cohort' })],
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
            settings: {},
          };

          // Monday 2026-11-23 11:30 IST (06:00 UTC)
          const monDate = new Date('2026-11-23T06:00:00.000Z');
          const monRes = await bm.ensureDailyAutoBackupIfDue(() => baseState, 'Admin', monDate);
          assert.strictEqual(monRes.ran, true);
          assert.strictEqual(monRes.meta?.weekday, 'Monday');
          assert.strictEqual(monRes.meta?.status, 'VERIFIED');

          // Second call same IST day must skip
          const monSecond = await bm.ensureDailyAutoBackupIfDue(() => baseState, 'Admin', monDate);
          assert.strictEqual(monSecond.ran, false, 'Same IST day second call must not overwrite auto-backup');

          // Simulated write failure on Monday must leave previous verified Monday backup intact!
          const failAttempt = await bm.createBackup({
            state: { ...baseState, students: [] },
            slotType: 'ROLLING_DAY',
            backupType: 'MANUAL',
            triggeredBy: 'Admin',
            dateOverride: monDate,
            simulateWriteFailure: true,
          });
          assert.strictEqual(failAttempt.ok, false);
          const afterFailOverview = bm.getBackupsOverview(monDate);
          const monSlot = afterFailOverview.rollingSlots.find((s) => s.weekday === 'Monday')!;
          assert.strictEqual(monSlot.id, monRes.meta?.id, 'Previous Monday slot must remain untouched on failure');
          assert.strictEqual(monSlot.status, 'VERIFIED');

          // Tuesday 2026-11-24 fills Tuesday slot without touching Monday
          const tueDate = new Date('2026-11-24T06:00:00.000Z');
          const tueRes = await bm.ensureDailyAutoBackupIfDue(() => baseState, 'Admin', tueDate);
          assert.strictEqual(tueRes.ran, true);
          assert.strictEqual(tueRes.meta?.weekday, 'Tuesday');

          // Next Monday 2026-11-30 rotates Monday slot while keeping Tuesday intact
          const nextMonDate = new Date('2026-11-30T06:00:00.000Z');
          const nextMonState = {
            ...baseState,
            students: [
              ...baseState.students,
              makeStudent({ admission_no: 'B-2', user_name: 'Next Monday Student' }),
            ],
          };
          const nextMonRes = await bm.ensureDailyAutoBackupIfDue(() => nextMonState, 'Admin', nextMonDate);
          assert.strictEqual(nextMonRes.ran, true);
          assert.strictEqual(nextMonRes.meta?.weekday, 'Monday');
          assert.strictEqual(nextMonRes.meta?.counts.students, 2);

          const ov = bm.getBackupsOverview(nextMonDate);
          assert.strictEqual(ov.activeRollingCount, 2);
          assert.strictEqual(ov.rollingSlots.find((s) => s.weekday === 'Tuesday')?.id, tueRes.meta?.id);

          // Tamper check on Tuesday file
          const tueFile = path.join(tmpDir, `${tueRes.meta!.id}.json`);
          const tampered = JSON.parse(fs.readFileSync(tueFile, 'utf8'));
          tampered.state.students.push({ hacked: true });
          fs.writeFileSync(tueFile, JSON.stringify(tampered), 'utf8');
          const check = bm.readAndVerifyBackup(tueRes.meta!.id);
          assert.strictEqual(check.valid, false, 'SHA-256 verification must reject tampered backup files');

          return 'Verified Mon-Sun slot rotation, same-IST-day skip, failed-write rollback preservation, and SHA-256 tamper detection.';
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    );

    // ------------------------------------------------------------------------
    // NT5: Page 6 — Guarded Safe Delete All Data + Permanent Pre-Delete + Restore
    // ------------------------------------------------------------------------
    await runTest(
      'NT5',
      'Page 6 Safe Delete All Data guards, Super Admin + backup preservation, and full rollback',
      async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-bak-nt5-'));
        try {
          const bm = new BackupManager(tmpDir);
          const superAdmin = origSnapshot.users.find((u: User) => u.role === 'SUPER_ADMIN')!;
          const mentorUser = origSnapshot.users.find((u: User) => u.role === 'MENTOR') || {
            id: 'mentor-tmp',
            name: 'Mentor Tmp',
            email: 'mentor-tmp@narayana.com',
            role: 'MENTOR',
          };

          const liveState: any = {
            version: 1,
            users: [superAdmin, mentorUser],
            students: [makeStudent({ admission_no: 'DEL-1', user_name: 'Student Before Wipe' })],
            callLogs: [{ id: 'c-del-1', student_id: 'DEL-1' }],
            campaigns: [{ id: 'camp-del-1', name: 'Camp 1' }],
            campaignAssignments: [{ id: 'asg-1', campaign_id: 'camp-del-1', student_id: 'DEL-1' }],
            externalLeads: [{ id: 'lead-1', name: 'Lead 1' }],
            exams: [{ id: 'ex-1', student_id: 'DEL-1' }],
            examDefinitions: [{ id: 'edef-1' }],
            examScores: [{ id: 'es-1', examId: 'edef-1', studentId: 'DEL-1' }],
            examCallFollowups: [],
            attendance: [{ id: 'att-1', student_id: 'DEL-1' }],
            attendanceSessions: [{ id: 'asess-1' }],
            attendanceLogs: [{ id: 'alog-1', matchedStudentAdmissionNo: 'DEL-1' }],
            attendanceOverrides: [],
            uploadBatches: [{ id: 'ub-1' }],
            auditLogs: [],
            activityAuditLogs: [],
            auditSharedFiles: [],
            notifications: [{ id: 'n-1' }],
            settings: { batch_statuses: { 'Batch-A': 'INACTIVE' } },
          };

          // Also capture a rolling backup to ensure wipe preserves rolling backups too
          const rollRes = await bm.createBackup({
            state: liveState,
            slotType: 'ROLLING_DAY',
            backupType: 'MANUAL',
            triggeredBy: superAdmin.name,
          });
          assert.ok(rollRes.ok && rollRes.meta);

          // Step 1: Create mandatory PRE_DELETE permanent backup
          const preRes = await bm.createBackup({
            state: liveState,
            slotType: 'PRE_DELETE',
            backupType: 'PRE_DELETE',
            triggeredBy: superAdmin.name,
          });
          assert.ok(preRes.ok && preRes.meta);

          // Must block wrong confirmation text
          assert.throws(() =>
            executeSafeDeleteAllOperationalData({
              liveState,
              backupManager: bm,
              preDeleteBackupId: preRes.meta!.id,
              confirmationText: 'delete all data',
            })
          );

          // Must block non-PRE_DELETE rolling backup ID
          assert.throws(() =>
            executeSafeDeleteAllOperationalData({
              liveState,
              backupManager: bm,
              preDeleteBackupId: rollRes.meta!.id,
              confirmationText: 'DELETE ALL DATA',
            })
          );

          // Execute with exact phrase + verified PRE_DELETE backup
          const wipeResult = executeSafeDeleteAllOperationalData({
            liveState,
            backupManager: bm,
            preDeleteBackupId: preRes.meta!.id,
            confirmationText: 'DELETE ALL DATA',
          });

          assert.strictEqual(wipeResult.clearedCounts.students, 1);
          assert.strictEqual(liveState.students.length, 0);
          assert.strictEqual(liveState.callLogs.length, 0);
          assert.strictEqual(liveState.exams.length, 0);
          assert.strictEqual(liveState.attendance.length, 0);
          assert.strictEqual(liveState.users.length, 1);
          assert.strictEqual(liveState.users[0].role, 'SUPER_ADMIN');
          assert.ok(wipeResult.preservedBackupsCount >= 2);

          // Rollback / restore from permanent PRE_DELETE backup
          const verifiedSnap = bm.readAndVerifyBackup(preRes.meta!.id);
          assert.ok(verifiedSnap.valid && verifiedSnap.snapshot);
          assert.strictEqual(verifiedSnap.snapshot.state.students.length, 1);
          assert.strictEqual(verifiedSnap.snapshot.state.callLogs.length, 1);
          assert.strictEqual(verifiedSnap.snapshot.state.users.length, 2);

          return 'Verified guarded two-step wipe, Super Admin + backup retention across wipe, and Pre-Delete restore verification.';
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    );

    // ------------------------------------------------------------------------
    // NT6: Page 6 — Auto-Recovery After Re-Add + Uncertain Match Admin Confirm
    // ------------------------------------------------------------------------
    await runTest(
      'NT6',
      'Page 6 deleted-student auto-recovery (exact auto-merge + uncertain Admin confirmation + dedupe)',
      async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-bak-nt6-'));
        try {
          const bm = new BackupManager(tmpDir);
          const historicalState: any = {
            version: 1,
            users: origSnapshot.users,
            students: [
              makeStudent({
                admission_no: 'ADM-REC-1',
                student_id: 'SID-REC-1',
                user_name: 'Kiran Patel',
                father_name: 'Mahesh Patel',
                student_mobile: '9811112222',
                city: 'Jaipur',
                batch_name: 'JEE-A',
              }),
              makeStudent({
                admission_no: 'ADM-OLD-2',
                student_id: 'SID-OLD-2',
                user_name: 'Arjun Verma',
                father_name: 'Rajesh Verma',
                student_mobile: '9876543210',
                batch_name: 'NEET-A',
              }),
            ],
            callLogs: [
              { id: 'c-rec-1', student_id: 'ADM-REC-1', mentor_id: 'm1', calendar_date: '2026-11-10', call_initiated_at: '2026-11-10T09:00:00Z' },
              { id: 'c-unc-2', student_id: 'ADM-OLD-2', mentor_id: 'm1', calendar_date: '2026-11-11', call_initiated_at: '2026-11-11T09:00:00Z' },
            ],
            campaigns: [{ id: 'cmp-1', name: 'Retention' }],
            campaignAssignments: [{ id: 'asg-r1', campaign_id: 'cmp-1', student_id: 'ADM-REC-1', mentor_id: 'm1', assigned_date: '2026-11-10' }],
            externalLeads: [],
            exams: [{ id: 'ex-r1', student_id: 'ADM-REC-1', exam_name: 'Test 1', exam_date: '2026-11-05' }],
            examDefinitions: [{ id: 'def-r1', name: 'Struct Test' }],
            examScores: [{ id: 'sc-r1', examId: 'def-r1', studentId: 'ADM-REC-1', subject: 'Physics', marks: 88 }],
            examCallFollowups: [],
            attendance: [
              { id: 'att-r1', student_id: 'ADM-REC-1', date: '2026-11-09', subject: 'Maths', status: 'PRESENT' },
              { id: 'att-u2', student_id: 'ADM-OLD-2', date: '2026-11-09', subject: 'Bio', status: 'ABSENT' },
            ],
            attendanceSessions: [],
            attendanceLogs: [],
            attendanceOverrides: [],
            uploadBatches: [],
            auditLogs: [],
            activityAuditLogs: [],
            auditSharedFiles: [],
            notifications: [],
            settings: {},
          };

          const pre = await bm.createBackup({
            state: historicalState,
            slotType: 'PRE_DELETE',
            backupType: 'PRE_DELETE',
            triggeredBy: 'Super Admin',
          });
          assert.ok(pre.ok && pre.meta);

          // Live empty post-wipe state where two students are newly added
          const liveState: any = {
            version: 2,
            users: origSnapshot.users,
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
            settings: {},
          };

          const reAddedExact = makeStudent({
            admission_no: 'ADM-REC-1',
            student_id: 'SID-REC-1',
            user_name: 'Kiran Patel',
            father_name: '', // Blank -> should backfill from backup
            city: 'Udaipur', // Newer non-blank value -> must NOT be overwritten
            student_mobile: '9811112222',
            batch_name: 'JEE-A',
          });

          const reAddedUncertain = makeStudent({
            admission_no: 'ADM-NEW-99', // Changed admission number
            student_id: 'SID-NEW-99',
            user_name: 'Arjun Verma',
            father_name: 'Rajesh Verma',
            student_mobile: '9876543210',
            batch_name: 'NEET-A',
          });

          liveState.students.push(reAddedExact, reAddedUncertain);

          const report = bm.autoRecoverForNewAdmissions({
            liveState,
            incomingStudents: [reAddedExact, reAddedUncertain],
            existingAdmissionNosBeforeAdd: new Set<string>(),
          });

          assert.strictEqual(report.autoRecoveredCount, 1);
          assert.strictEqual(report.restoredEntities.callLogs, 1);
          assert.strictEqual(report.restoredEntities.examScores, 1);
          assert.strictEqual(report.restoredEntities.attendance, 1);
          assert.strictEqual(reAddedExact.father_name, 'Mahesh Patel', 'Blank profile field should backfill');
          assert.strictEqual(reAddedExact.city, 'Udaipur', 'Newer non-blank profile field must stay preserved');

          // Duplicate run must NOT duplicate callLogs or attendance
          bm.autoRecoverForNewAdmissions({
            liveState,
            incomingStudents: [reAddedExact],
            existingAdmissionNosBeforeAdd: new Set<string>(),
          });
          assert.strictEqual(liveState.callLogs.filter((c: any) => c.student_id === 'ADM-REC-1').length, 1);

          // Uncertain secondary match must require explicit Admin confirmation
          assert.strictEqual(report.uncertainMatches.length, 1);
          assert.strictEqual(report.uncertainMatches[0].submittedAdmissionNo, 'ADM-NEW-99');
          assert.strictEqual(report.uncertainMatches[0].matchedStudent.admission_no, 'ADM-OLD-2');

          // Explicit Admin confirmation merge
          const verifiedSnap = bm.readAndVerifyBackup(report.uncertainMatches[0].matchedBackupId);
          assert.ok(verifiedSnap.valid && verifiedSnap.snapshot);
          const bStudent = verifiedSnap.snapshot.state.students.find((s: any) => s.admission_no === 'ADM-OLD-2');
          const confirmed = bm.mergeRecoveredStudentData({
            liveState,
            liveStudent: reAddedUncertain,
            backupState: verifiedSnap.snapshot.state,
            backupStudent: bStudent,
          });
          assert.strictEqual(confirmed.callLogs, 1);
          assert.strictEqual(confirmed.attendance, 1);
          assert.ok(liveState.callLogs.some((c: any) => c.student_id === 'ADM-NEW-99'));

          return 'Exact student recovery auto-restored linked history without overwrite/duplication; ambiguous match queued and merged on confirmation.';
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    );

    // ------------------------------------------------------------------------
    // NT7: Page 5 & 7 — Security Section Removed, Audit & Masking Preserved
    // ------------------------------------------------------------------------
    await runTest(
      'NT7',
      'Page 5 & 7 Direct Login wiring, removal of Section 12 Security UI card & preservation of Reports Audit/masking',
      () => {
        const adminDashSrc = fs.readFileSync(
          path.join(process.cwd(), 'src/components/admin/AdminDashboard.tsx'),
          'utf8'
        );
        const userMgmtSrc = fs.readFileSync(
          path.join(process.cwd(), 'src/components/admin/UserManagementView.tsx'),
          'utf8'
        );
        const navbarSrc = fs.readFileSync(
          path.join(process.cwd(), 'src/components/layout/Navbar.tsx'),
          'utf8'
        );

        assert.strictEqual(
          adminDashSrc.includes('System Security & Unmask Audit Log'),
          false,
          'Section 12 Security card must be removed from Users & Settings'
        );
        assert.ok(adminDashSrc.includes('AdminActivityAuditCenter'), 'Reports & Audit center must stay intact');
        assert.ok(adminDashSrc.includes('BackupRecoveryCenter'), '7-Day Backup Center must be mounted in Settings');
        const userMgmtUiWithoutComments = userMgmtSrc
          .replace(/\/\/.*$/gm, '')
          .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
        assert.ok(userMgmtUiWithoutComments.includes('Direct Login'), 'Staff list must include Direct Login');
        assert.strictEqual(
          userMgmtUiWithoutComments.includes('Track Calls'),
          false,
          'Track Calls row button replaced by Direct Login'
        );
        assert.ok(navbarSrc.includes('Return to Admin'), 'Navbar impersonation Return to Admin banner must be present');

        // Phone masking check for MENTOR vs SUPER_ADMIN
        dbAny.students = [
          makeStudent({
            admission_no: 'MASK-1',
            user_name: 'Mask Check',
            student_mobile: '9876543210',
          }),
        ];
        const mentorView = crmDb.getStudentByAdmissionNo('MASK-1', 'MENTOR');
        const adminView = crmDb.getStudentByAdmissionNo('MASK-1', 'SUPER_ADMIN');
        assert.notStrictEqual(mentorView?.student_mobile, '9876543210');
        assert.strictEqual(adminView?.student_mobile, '9876543210');

        return 'Verified Section 12 card removal, Direct Login + Return to Admin UI, Backup Center mount, and active mentor phone masking.';
      }
    );
  } finally {
    restoreDbSnapshot();
  }

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.length - passed;
  return { results, passed, failed };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('newFeaturesVerification.ts')) {
  runNewFeaturesVerificationSuite()
    .then((report) => {
      console.log('================================================================================');
      console.log(' NARAYANA PRODIGY CRM — PAGES 1–7 MODIFICATION VERIFICATION SUITE');
      console.log('================================================================================');
      report.results.forEach((r) => {
        const tag = r.status === 'PASS' ? 'PASS' : 'FAIL';
        console.log(`[${tag}] ${r.id} (${r.durationMs}ms): ${r.name}`);
        console.log(`   -> ${r.details}`);
      });
      console.log('--------------------------------------------------------------------------------');
      console.log(`SUMMARY: ${report.passed}/${report.results.length} PASSED (${report.failed} FAILED)`);
      console.log('================================================================================');
      process.exit(report.failed > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('Fatal verification error:', err);
      process.exit(1);
    });
}
