/**
 * Verification Suite for Admin Activity & Audit Center
 * Tests genuine activity tracking across auth, RBAC isolation, file lifecycle
 * (share/download/replace/delete), upload & rollback, before/after data changes,
 * report generation history, and security alerts.
 */

import { crmDb } from '../services/db';
import { trackClientAudit } from '../services/auditTracker';

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function runActivityAuditCenterVerification() {
  console.log('=== Running Admin Activity & Audit Center Verification ===');

  const users = crmDb.getUsers();
  const adminUser = users.find((u) => u.role === 'SUPER_ADMIN');
  const mentorUser = users.find((u) => u.role === 'MENTOR' && u.status !== 'INACTIVE');
  assert(adminUser, 'Need an active SUPER_ADMIN user');
  assert(mentorUser, 'Need an active MENTOR user');

  // 1. Auth Login Success & Failed Login
  const badLogin = crmDb.authenticate(mentorUser!.email, 'definitely_wrong_password_12345');
  assert(!badLogin.success, 'Invalid password must fail authentication');

  // Reset lockout/failed logins cleanly via updateUser (also tests Edit audit)
  crmDb.updateUser(
    mentorUser!.id,
    { daily_call_goal: (mentorUser!.daily_call_goal || 20) + 5, failed_logins: 0 },
    adminUser
  );

  // 2. Add, Role Change, Status Change, Delete User (Data Change & Security Audit)
  const tempEmail = `audit_temp_${Date.now()}@narayanaprodigy.com`;
  const tempUser = crmDb.addUser(
    {
      name: 'Audit Test Mentor',
      email: tempEmail,
      username: tempEmail,
      role: 'MENTOR',
      status: 'ACTIVE',
      department: 'Testing',
      daily_call_goal: 30,
      password_hash: crmDb.hashPassword('TempPass123!'),
    },
    adminUser
  );
  assert(tempUser.id, 'Temporary staff user should be created');

  const authOk = crmDb.authenticate(tempEmail, 'TempPass123!');
  assert(authOk.success && authOk.user?.id === tempUser.id, 'Temp user login should succeed');

  crmDb.updateUser(tempUser.id, { role: 'SUPER_ADMIN' }, adminUser);
  crmDb.updateUser(tempUser.id, { status: 'INACTIVE' }, adminUser);
  crmDb.updateUser(tempUser.id, { password_hash: crmDb.hashPassword('ResetPass456!') }, adminUser);
  crmDb.deleteUser(tempUser.id, adminUser);

  // 3. Upload Batch + Rollback Restore Audit
  const batch = crmDb.recordUploadBatch({
    type: 'EXAM',
    session_id: crmDb.getActiveSession().id,
    file_name: 'Audit_Verify_Exam_Scores.xlsx',
    uploaded_by: adminUser!.name,
    total_rows: 40,
    inserted_count: 35,
    updated_count: 2,
    unmatched_count: 1,
    error_count: 2,
    status: 'PARTIAL',
  });
  crmDb.rollbackUploadBatch(batch.id, adminUser);

  // 4. Exam Rules Edit (Multi-field Before/After Changes)
  const prevRules = crmDb.getExamRules();
  crmDb.updateExamRules(
    { topperMinPct: prevRules.topperMinPct === 85 ? 86 : 85 },
    adminUser
  );
  crmDb.updateExamRules({ topperMinPct: prevRules.topperMinPct }, adminUser);

  // 5. Security Alert Audit
  crmDb.reportSecurityAlert(mentorUser!, 'PrintScreen', 'Audit test screenshot alert');

  // 6. Client-side Report Generated & Download Audit
  const rptEv = trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: 'Generated Exam Summary Report for Batch A',
    reportName: 'Exam Batch Summary',
    fileName: 'Exam_Summary_AuditTest.pdf',
    fileType: 'PDF',
    fileSize: 24576,
    format: 'PDF',
    filtersUsed: 'Batch: All · Session: 2026-27',
    isReportDownload: true,
    userId: adminUser!.id,
    userName: adminUser!.name,
    userRole: adminUser!.role,
  });
  assert(rptEv && rptEv.downloadHistory?.length === 1, 'Report event should record download history');

  // 7. File Share -> Download -> Replace -> Delete Lifecycle & RBAC Isolation
  const shared = await crmDb.shareAuditFileAsync(
    {
      fileName: 'Mentor_Roster_AuditTest.xlsx',
      fileType: 'Excel',
      fileSize: 4096,
      sourceModule: 'Student Directory',
      format: 'Excel',
      recipientId: mentorUser!.id,
      note: 'Review assigned students',
      contentText: 'Admission,Name\nNP101,Test Student',
    },
    adminUser!
  );
  assert(shared.id, 'Shared file should be created');

  const mentorVisibleBeforeDelete = crmDb.getAuditSharedFiles(mentorUser!);
  assert(
    mentorVisibleBeforeDelete.some((f) => f.id === shared.id),
    'Recipient mentor should see shared file'
  );

  const otherMentor = users.find(
    (u) => u.role === 'MENTOR' && u.id !== mentorUser!.id && u.status !== 'INACTIVE'
  );
  if (otherMentor) {
    const otherVisible = crmDb.getAuditSharedFiles(otherMentor);
    assert(
      !otherVisible.some((f) => f.id === shared.id),
      'Unrelated mentor must NOT see files shared with another mentor'
    );
  }

  const downloadedFile = await crmDb.recordSharedFileDownloadAsync(shared.id, mentorUser!);
  assert(downloadedFile && downloadedFile.downloadCount === 1, 'Download count must increment');

  const replacedFile = await crmDb.replaceAuditSharedFileAsync(
    {
      sharedFileId: shared.id,
      fileName: 'Mentor_Roster_AuditTest_v2.xlsx',
      fileSize: 5120,
    },
    adminUser!
  );
  assert(
    replacedFile && replacedFile.fileName === 'Mentor_Roster_AuditTest_v2.xlsx',
    'Shared file replacement must update file name'
  );

  await crmDb.deleteAuditSharedFileAsync(shared.id, adminUser!);
  const afterDelete = crmDb.getAuditSharedFiles(adminUser!);
  assert(
    !afterDelete.some((f) => f.id === shared.id),
    'Deleted shared file must no longer appear in active shared files'
  );

  // 8. Verify Admin Logs & Strict Mentor RBAC Block
  const mentorLogs = crmDb.getActivityAuditLogs('MENTOR');
  assert(mentorLogs.length === 0, 'Non-admin role must receive empty activity audit logs');

  const adminLogs = crmDb.getActivityAuditLogs('SUPER_ADMIN');
  assert(adminLogs.length >= 12, `Expected >= 12 recorded events, got ${adminLogs.length}`);

  const hasFailedLogin = adminLogs.some(
    (e) => e.activityType === 'Failed Login' && e.status === 'Failed' && e.userId === mentorUser!.id
  );
  assert(hasFailedLogin, 'Failed login event missing from audit logs');

  const hasLoginSuccess = adminLogs.some(
    (e) => e.activityType === 'Login' && e.status === 'Success' && e.userId === tempUser.id
  );
  assert(hasLoginSuccess, 'Successful login event missing from audit logs');

  const hasPermissionDiff = adminLogs.some(
    (e) =>
      e.activityType === 'Permission Change' &&
      e.recordId === tempUser.id &&
      e.previousValue === 'MENTOR' &&
      e.newValue === 'SUPER_ADMIN'
  );
  assert(hasPermissionDiff, 'Permission Change before/after diff missing');

  const hasStatusDiff = adminLogs.some(
    (e) =>
      e.activityType === 'Account Status' &&
      e.recordId === tempUser.id &&
      e.previousValue === 'ACTIVE' &&
      e.newValue === 'INACTIVE'
  );
  assert(hasStatusDiff, 'Account Status before/after diff missing');

  const hasUploadWithCounts = adminLogs.some(
    (e) =>
      e.activityType === 'Upload' &&
      e.fileName === 'Audit_Verify_Exam_Scores.xlsx' &&
      e.totalRecords === 40 &&
      e.successfulRecords === 37 &&
      e.failedRecords === 2 &&
      e.duplicateRecords === 1
  );
  assert(hasUploadWithCounts, 'Upload event with exact total/success/failed/duplicate counts missing');

  const hasRollbackRestore = adminLogs.some(
    (e) => e.activityType === 'Restore' && e.recordId === batch.id
  );
  assert(hasRollbackRestore, 'Batch rollback Restore event missing');

  const hasShareLifecycle =
    adminLogs.some((e) => e.activityType === 'Share' && e.recordId === shared.id) &&
    adminLogs.some((e) => e.activityType === 'Download' && e.recordId === shared.id) &&
    adminLogs.some((e) => e.activityType === 'Replace' && e.recordId === shared.id) &&
    adminLogs.some((e) => e.activityType === 'Delete' && e.recordId === shared.id);
  assert(hasShareLifecycle, 'File Share -> Download -> Replace -> Delete audit trail incomplete');

  const hasReportEvent = adminLogs.some(
    (e) =>
      e.activityType === 'Report Generated' &&
      e.fileName === 'Exam_Summary_AuditTest.pdf' &&
      e.format === 'PDF'
  );
  assert(hasReportEvent, 'Report Generated audit event missing');

  const hasSecurityAlert = adminLogs.some(
    (e) => e.activityType === 'Security Alert' && e.userId === mentorUser!.id
  );
  assert(hasSecurityAlert, 'Security Alert event missing');

  console.log(`✅ Passed all assertions (${adminLogs.length} genuine audit events verified).`);
}

runActivityAuditCenterVerification().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
