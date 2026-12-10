/**
 * Narayana Prodigy CRM - Phase 1 Verification Test Suite
 * Tests all Phase 1 Dashboard, Mentor Tracking, Batch Call Audit,
 * Campaign Allocation, Remark Grouping, Carried-Forward Pending, and External Lead workflows.
 * Runs 100% in-memory against crmDb without touching live PostgreSQL.
 */

import * as XLSX from 'xlsx';
import { crmDb } from '../services/db';
import { getTodayCalendarDate, maskPhoneNumber, shiftISTDate } from '../services/antiCheat';
import {
  buildAdmissionStudentListWorkbook,
  buildBatchBreakdownWorkbook,
  buildConsolidatedDirectoryWorkbook,
  buildDateWiseCallHistoryWorkbook,
  buildMentorWiseAdmissionsWorkbook,
  buildMentorWiseCallingWorkbook,
} from '../services/excelIngestion';
import { buildConsolidatedStudentsPDF } from '../services/pdfReport';

interface CheckResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

function assert(condition: any, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function runPhase1Verification() {
  const results: CheckResult[] = [];
  const runCheck = (id: string, name: string, fn: () => string) => {
    try {
      const details = fn();
      results.push({ id, name, status: 'PASS', details });
    } catch (err: any) {
      results.push({ id, name, status: 'FAIL', details: err?.message || String(err) });
    }
  };
  const runCheckAsync = async (id: string, name: string, fn: () => Promise<string>) => {
    try {
      const details = await fn();
      results.push({ id, name, status: 'PASS', details });
    } catch (err: any) {
      results.push({ id, name, status: 'FAIL', details: err?.message || String(err) });
    }
  };

  const todayIST = getTodayCalendarDate();
  const yesterdayIST = shiftISTDate(todayIST, -1);
  const twoDaysAgoIST = shiftISTDate(todayIST, -2);
  const mentors = crmDb.getMentors().filter((m) => m.role === 'MENTOR' && (m.status || 'ACTIVE') !== 'INACTIVE');
  assert(mentors.length >= 2, 'Expected at least 2 active mentors in seed');
  const m1 = mentors[0];
  const m2 = mentors[1];

  // --------------------------------------------------------------------------
  // P1-1: Unmapped Admission Isolation
  // --------------------------------------------------------------------------
  runCheck('P1-1', 'Unmapped Admission Isolation (UNMAPPED bucket never leaks into mentor reports)', () => {
    const unmappedAdm = `P1-UNMAP-${Date.now()}`;
    const mappedAdm = `P1-MAP-${Date.now()}`;

    crmDb.registerAdmissionRecord({
      admission_no: unmappedAdm,
      student_name: 'Unmapped Test Student',
      father_name: 'Test Father',
      student_mobile: '9800011122',
      batch_name: 'Phase1 Test Batch',
      course_name: 'JEE Phase 1',
      academic_session_id: crmDb.getActiveSession().id,
    });

    crmDb.registerAdmissionRecord({
      admission_no: mappedAdm,
      student_name: 'Mapped Test Student',
      father_name: 'Test Father 2',
      student_mobile: '9800011123',
      batch_name: 'Phase1 Test Batch',
      course_name: 'JEE Phase 1',
      academic_session_id: crmDb.getActiveSession().id,
    });
    const mappedStudent = (crmDb as any).students.find((s: any) => s.admission_no === mappedAdm);
    mappedStudent.mentor_id = m1.id;
    mappedStudent.mentor_name = m1.name;

    const unmappedReport = crmDb.getMentorAdmissionReport({ mentorId: 'UNMAPPED' });
    const allMappedReport = crmDb.getMentorAdmissionReport({ mentorId: 'ALL' });
    const m1Report = crmDb.getMentorAdmissionReport({ mentorId: m1.id });
    const m2Report = crmDb.getMentorAdmissionReport({ mentorId: m2.id });

    assert(
      unmappedReport.students.some((s) => s.admission_no === unmappedAdm),
      'Unmapped student missing from UNMAPPED report'
    );
    assert(
      !unmappedReport.students.some((s) => s.admission_no === mappedAdm),
      'Mapped student should not appear in UNMAPPED report'
    );
    assert(
      allMappedReport.totalAdmissions === allMappedReport.mappedCount &&
        allMappedReport.students.some((s) => s.admission_no === mappedAdm) &&
        !allMappedReport.students.some((s) => s.admission_no === unmappedAdm),
      'ALL active mentors report must include mapped admissions only and strictly exclude UNMAPPED rows'
    );
    assert(
      allMappedReport.mentorBreakdown.some((b) => b.mentorId === m1.id && b.totalAdmissions >= 1),
      'Expected m1 in allMappedReport.mentorBreakdown'
    );
    assert(
      !m1Report.students.some((s) => s.admission_no === unmappedAdm),
      'Unmapped student leaked into Mentor 1 report'
    );
    assert(
      !m2Report.students.some((s) => s.admission_no === unmappedAdm),
      'Unmapped student leaked into Mentor 2 report'
    );
    assert(
      m1Report.students.some((s) => s.admission_no === mappedAdm),
      'Mapped student missing from Mentor 1 report'
    );
    assert(
      unmappedReport.unmappedCount >= 1 && m1Report.unmappedCount === unmappedReport.unmappedCount,
      'Session unmappedCount mismatch'
    );
    assert(
      Boolean(m1Report.students.find((s) => s.admission_no === mappedAdm)?.admission_date || m1Report.students.find((s) => s.admission_no === mappedAdm)?.created_at),
      'Admission date/created_at missing on mapped student'
    );

    return `Isolated ${unmappedReport.totalAdmissions} unmapped rows from mentor reports (ALL_MAPPED=${allMappedReport.totalAdmissions}, m1=${m1Report.totalAdmissions}, m2=${m2Report.totalAdmissions}).`;
  });

  // --------------------------------------------------------------------------
  // P1-2: Free-Text Remark Grouping & Multi-Remark Chronological History
  // --------------------------------------------------------------------------
  runCheck('P1-2', 'Free-Text Remark Grouping & Chronological History Preservation', () => {
    const admA = `P1-REM-A-${Date.now()}`;
    const admB = `P1-REM-B-${Date.now()}`;

    [admA, admB].forEach((adm, i) => {
      crmDb.registerAdmissionRecord({
        admission_no: adm,
        student_name: `Remark Student ${i + 1}`,
        student_mobile: `981110000${i}`,
        batch_name: 'Phase1 Remark Batch',
        academic_session_id: crmDb.getActiveSession().id,
      });
      const st = (crmDb as any).students.find((s: any) => s.admission_no === adm);
      st.mentor_id = m1.id;
      st.mentor_name = m1.name;
    });

    // Submit 2 same-day attempts for admA with distinct remarks, and 1 attempt for admB matching remark 1 (different casing/spacing)
    crmDb.startCallSession({ studentId: admA, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admA,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CALLBACK_REQUESTED',
      remark: '  Parent asked to call after 6 PM  ',
      callDurationSec: 25,
    });

    crmDb.startCallSession({ studentId: admA, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admA,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CONNECTED',
      remark: 'Will attend Sunday PTM',
      callDurationSec: 40,
    });

    crmDb.startCallSession({ studentId: admB, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admB,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CALLBACK_REQUESTED',
      remark: 'parent asked to call after 6 pm',
      callDurationSec: 30,
    });

    const report = crmDb.getUnifiedCallingReport({
      mentorId: m1.id,
      batch: 'Phase1 Remark Batch',
      fromDate: todayIST,
      toDate: todayIST,
    });

    assert(report.totalAttempts === 3, `Expected 3 attempt events, got ${report.totalAttempts}`);
    assert(report.uniqueStudentsContacted === 2, `Expected 2 unique students contacted, got ${report.uniqueStudentsContacted}`);
    assert(
      report.mentorWiseCounts.length >= 1 && report.mentorWiseCounts.some((mw) => mw.mentorId === m1.id && mw.attempts === 3),
      'Expected mentorWiseCounts breakdown for m1 with 3 attempts'
    );

    // Both old and new remarks for admA must be preserved chronologically
    const admAEvents = report.events.filter((e) => e.student_id === admA);
    assert(admAEvents.length === 2, `Expected 2 preserved remark events for admA, got ${admAEvents.length}`);
    assert(
      admAEvents.some((e) => e.remark_text === 'Parent asked to call after 6 PM') &&
        admAEvents.some((e) => e.remark_text === 'Will attend Sunday PTM'),
      'Historical remark was overwritten instead of preserved'
    );

    // Grouping should combine casing/whitespace variants
    const grouped6pm = report.remarkGroups.find((g) => g.normalizedKey === 'parent asked to call after 6 pm');
    assert(grouped6pm && grouped6pm.count === 2, `Expected grouped count 2 for 6 PM remark, got ${grouped6pm?.count}`);

    // Remark filter query must narrow events accurately
    const filteredReport = crmDb.getUnifiedCallingReport({
      mentorId: m1.id,
      batch: 'Phase1 Remark Batch',
      fromDate: todayIST,
      toDate: todayIST,
      remarkQuery: 'Sunday PTM',
    });
    assert(filteredReport.events.length === 1, `Expected 1 filtered event, got ${filteredReport.events.length}`);

    return `Verified ${report.totalAttempts} attempts across ${report.uniqueStudentsContacted} unique students; grouped variant count=${grouped6pm!.count}, mentorWiseCounts verified.`;
  });

  // --------------------------------------------------------------------------
  // P1-3: Carried-Forward Previous Pending Calls
  // --------------------------------------------------------------------------
  runCheck('P1-3', 'Carried-Forward Previous Pending Calls & Resolution Tracking', () => {
    const camp = crmDb.createCampaign({
      title: `Phase1 Carry Test ${Date.now()}`,
      purpose: 'COUNSELLING',
      assignment_date: twoDaysAgoIST,
      outcome_options: ['Done', 'Retry'],
      target_mentor_ids: [m2.id],
    });

    const admCarryOpen = `P1-CARRY-OPEN-${Date.now()}`;
    const admCarryResolve = `P1-CARRY-RES-${Date.now()}`;
    [admCarryOpen, admCarryResolve].forEach((adm, idx) => {
      crmDb.registerAdmissionRecord({
        admission_no: adm,
        student_name: `Carry Student ${idx + 1}`,
        student_mobile: `982220000${idx}`,
        batch_name: 'Phase1 Carry Batch',
        academic_session_id: crmDb.getActiveSession().id,
      });
    });

    const snap = crmDb.previewBulkSelection({
      batch: 'Phase1 Carry Batch',
      selectionMode: 'PRESET',
      presetCount: 'ALL',
      campaignId: camp.id,
    });
    assert(snap.totalSelected === 2, `Expected 2 students in carry batch, got ${snap.totalSelected}`);

    crmDb.confirmBulkAssignment({
      snapshotToken: snap.snapshotToken,
      campaignId: camp.id,
      targetMentorIds: [m2.id],
      assignedDate: yesterdayIST,
    });

    const dashBefore = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    assert(
      dashBefore.carryForwardPending.totalPriorPending >= 2 &&
        dashBefore.carryForwardPending.fromPrevDayPending >= 2,
      `Expected >=2 carried-forward pending items from yesterday, got ${dashBefore.carryForwardPending.totalPriorPending}`
    );
    assert(
      dashBefore.activePendingBatchStats.length >= 1 &&
        dashBefore.activePendingBatchStats.some((b) => b.batchName === 'Phase1 Carry Batch' && b.pending >= 2),
      'Expected Phase1 Carry Batch in activePendingBatchStats when open prior tasks exist'
    );

    const openItemBefore = dashBefore.carryForwardPending.items.find((i) => i.targetId === admCarryResolve);
    assert(Boolean(openItemBefore), 'Expected carry item to be visible before resolution');

    // Now mentor resolves admCarryResolve today
    crmDb.startCallSession({ studentId: admCarryResolve, mentorId: m2.id, mentorName: m2.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admCarryResolve,
      mentorId: m2.id,
      mentorName: m2.name,
      campaignId: camp.id,
      disposition: 'CONNECTED',
      remark: 'Resolved carried-forward pending call today',
      callDurationSec: 32,
    });

    const dashAfter = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    assert(
      dashAfter.carryForwardPending.resolvedInRangeCount >= dashBefore.carryForwardPending.resolvedInRangeCount + 1,
      'resolvedInRangeCount did not increment after resolving carry-forward task'
    );
    assert(
      !dashAfter.carryForwardPending.items.some((i) => i.targetId === admCarryResolve),
      'Resolved item should no longer stay in pending carryForward items list'
    );
    assert(
      dashAfter.carryForwardPending.items.some((i) => i.targetId === admCarryOpen),
      'Unresolved item must remain in pending carryForward items list'
    );

    // Ensure no duplicate assignment was created
    const taskCount = (crmDb as any).campaignAssignments.filter(
      (a: any) => a.campaign_id === camp.id && a.student_id === admCarryResolve
    ).length;
    assert(taskCount === 1, `Expected single task row without duplication, found ${taskCount}`);

    return `Yesterday pending carried forward (${dashBefore.carryForwardPending.fromPrevDayPending}); resolved count=${dashAfter.carryForwardPending.resolvedInRangeCount}; zero duplicates.`;
  });

  // --------------------------------------------------------------------------
  // P1-4: Conditional Dashboard Charts & Empty Future Range Check
  // --------------------------------------------------------------------------
  runCheck('P1-4', 'Conditional Dashboard Charts (Zero when unassigned, Active when assigned)', () => {
    const emptyFutureDate = '2099-01-01';
    const emptyDash = crmDb.getDashboardDailyCallingReport({ fromDate: emptyFutureDate, toDate: emptyFutureDate });
    assert(
      emptyDash.hasExternalLeadAssignments === false,
      'hasExternalLeadAssignments must be false when 0 leads assigned in range'
    );
    assert(
      emptyDash.hasBatchCallAssignments === false,
      'hasBatchCallAssignments must be false when 0 batch calls assigned in range'
    );
    assert(
      emptyDash.totalCallAttempts === 0,
      `Expected totalCallAttempts === 0 for empty future date 2099-01-01, got ${emptyDash.totalCallAttempts}`
    );

    // Assign an external lead and verify byMentor stats
    const lead = crmDb.createExternalLead({
      name: 'Conditional Chart Lead',
      mobile: '9833344455',
      city_school: 'Kota',
      source_remarks: 'Scholarship Test',
    });
    crmDb.assignExternalLeads([lead.id], m1.id, todayIST);

    const activeDash = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    assert(activeDash.hasExternalLeadAssignments === true, 'Expected hasExternalLeadAssignments=true when lead assigned');
    assert(activeDash.externalLeadStats.totalAssigned >= 1, 'Expected externalLeadStats.totalAssigned >= 1');
    const m1LeadStat = activeDash.externalLeadStats.byMentor.find((bm) => bm.mentorId === m1.id);
    assert(Boolean(m1LeadStat) && m1LeadStat!.assigned >= 1, 'Expected externalLeadStats.byMentor entry for m1');

    return `Verified future range flags (lead=false, batch=false, attempts=0) & active range (leadAssigned=${activeDash.externalLeadStats.totalAssigned}, m1Assigned=${m1LeadStat!.assigned}).`;
  });

  // --------------------------------------------------------------------------
  // P1-5: Daily Mentor Calling Count (Unique vs Attempts & Source Attribution)
  // --------------------------------------------------------------------------
  runCheck('P1-5', 'Daily Mentor Calling Count (Batch/Campaign/Lead/Voluntary & Unique vs Attempts)', () => {
    const admVol = `P1-VOL-${Date.now()}`;
    crmDb.registerAdmissionRecord({
      admission_no: admVol,
      student_name: 'Voluntary Student',
      student_mobile: '9844455566',
      batch_name: 'Phase1 Voluntary Batch',
      academic_session_id: crmDb.getActiveSession().id,
    });
    const stVol = (crmDb as any).students.find((s: any) => s.admission_no === admVol);
    stVol.mentor_id = m1.id;
    stVol.mentor_name = m1.name;

    crmDb.startCallSession({ studentId: admVol, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admVol,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CONNECTED',
      remark: 'Batch mentor check-in',
      callDurationSec: 25,
    });

    const dash = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    const m1Row = dash.dailyMentorCallingCount.find((r) => r.mentorId === m1.id);
    assert(Boolean(m1Row), 'Mentor 1 missing from dailyMentorCallingCount');
    assert(m1Row!.batchCalls >= 1, `Expected batchCalls >= 1 for m1, got ${m1Row!.batchCalls}`);
    assert(
      m1Row!.totalAttempts >= m1Row!.uniqueContacted,
      `totalAttempts (${m1Row!.totalAttempts}) cannot be less than uniqueContacted (${m1Row!.uniqueContacted})`
    );
    assert(
      m1Row!.totalAttempts > m1Row!.uniqueContacted,
      'Expected totalAttempts > uniqueContacted because admA had 2 attempts today'
    );

    return `m1 daily stats: unique=${m1Row!.uniqueContacted}, attempts=${m1Row!.totalAttempts}, batch=${m1Row!.batchCalls}.`;
  });

  // --------------------------------------------------------------------------
  // P1-6: Batch Call Audit ('ALL' + Specific Batch + 0-Call Students + Multi-Day Events)
  // --------------------------------------------------------------------------
  runCheck('P1-6', 'Batch Call Audit (ALL fix, 0-call students included, attemptEvents intact)', () => {
    const admZero = `P1-ZERO-${Date.now()}`;
    crmDb.registerAdmissionRecord({
      admission_no: admZero,
      student_name: 'Zero Call Batch Student',
      student_mobile: '9855566677',
      batch_name: 'Phase1 Remark Batch',
      academic_session_id: crmDb.getActiveSession().id,
    });

    const allAudit = crmDb.getBatchWiseCallAudit('ALL');
    assert(
      allAudit.batchOrCampaign === 'ALL_BATCHES' && allAudit.totalStudents > 0,
      'ALL batches mode failed in getBatchWiseCallAudit'
    );
    assert(
      allAudit.auditRows.some((r) => r.student.admission_no === admZero && r.callsCount === 0),
      '0-call student missing from ALL batches audit'
    );

    const batchAudit = crmDb.getBatchWiseCallAudit('Phase1 Remark Batch');
    assert(batchAudit.totalStudents === 3, `Expected 3 students in Phase1 Remark Batch, got ${batchAudit.totalStudents}`);
    assert(batchAudit.contactedStudents === 2, `Expected 2 contacted, got ${batchAudit.contactedStudents}`);
    assert(batchAudit.zeroCallStudents === 1, `Expected 1 zero-call, got ${batchAudit.zeroCallStudents}`);

    const admARow = batchAudit.auditRows.find((r) => r.callsCount > 0 && r.attemptsCount === 2);
    assert(Boolean(admARow), 'Expected student row with attemptsCount === 2 in batch audit');
    assert(
      admARow!.attemptEvents.length === 2,
      `Expected 2 chronological attemptEvents for Excel Sheet 2, got ${admARow!.attemptEvents.length}`
    );
    assert(
      admARow!.attemptEvents[0].remark_text !== admARow!.attemptEvents[1].remark_text,
      'Expected distinct chronological remarks preserved in Sheet 2 attemptEvents'
    );

    return `ALL=${allAudit.totalStudents} students; Batch=${batchAudit.totalStudents} (contacted=${batchAudit.contactedStudents}, zero=${batchAudit.zeroCallStudents}), Sheet 2 events verified.`;
  });

  // --------------------------------------------------------------------------
  // P1-7: Campaign Mentor-Wise Allocation Report & batchMentorCallingStats
  // --------------------------------------------------------------------------
  runCheck('P1-7', 'Campaign Mentor-Wise Allocation Report & Batch-Mentor Breakdown', () => {
    const camp = crmDb.createCampaign({
      title: `Phase1 Allocation Report ${Date.now()}`,
      purpose: 'FEE_REMINDER',
      assignment_date: todayIST,
      outcome_options: ['Paid', 'Callback'],
      target_mentor_ids: [m1.id, m2.id],
    });

    const s1 = `P1-CAMP-1-${Date.now()}`;
    const s2 = `P1-CAMP-2-${Date.now()}`;
    [s1, s2].forEach((adm, i) => {
      crmDb.registerAdmissionRecord({
        admission_no: adm,
        student_name: `Camp Student ${i + 1}`,
        student_mobile: `986667770${i}`,
        batch_name: 'Phase1 Camp Batch',
        academic_session_id: crmDb.getActiveSession().id,
      });
    });

    const snap = crmDb.previewBulkSelection({
      batch: 'Phase1 Camp Batch',
      selectionMode: 'PRESET',
      presetCount: 'ALL',
      campaignId: camp.id,
    });
    crmDb.confirmBulkAssignment({
      snapshotToken: snap.snapshotToken,
      campaignId: camp.id,
      targetMentorIds: [m1.id, m2.id],
      assignedDate: todayIST,
    });

    const m1Task = (crmDb as any).campaignAssignments.find(
      (a: any) => a.campaign_id === camp.id && a.mentor_id === m1.id
    );
    assert(Boolean(m1Task), 'Expected task assigned to m1');

    crmDb.startCallSession({ studentId: m1Task.student_id, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: m1Task.student_id,
      mentorId: m1.id,
      mentorName: m1.name,
      campaignId: camp.id,
      disposition: 'CONNECTED',
      remark: 'Fee receipt shared on WhatsApp',
      callDurationSec: 28,
    });

    const rep = crmDb.getCampaignAllocationReport({ campaignId: camp.id });
    assert(rep.totalAssigned === 2, `Expected totalAssigned=2, got ${rep.totalAssigned}`);
    assert(rep.totalCompleted === 1, `Expected totalCompleted=1, got ${rep.totalCompleted}`);
    assert(rep.totalPending === 1, `Expected totalPending=1, got ${rep.totalPending}`);
    assert(rep.mentorBreakdown.length === 2, `Expected 2 mentors in breakdown, got ${rep.mentorBreakdown.length}`);
    assert(
      rep.remarkGroups.some((g) => g.normalizedKey === 'fee receipt shared on whatsapp'),
      'Expected campaign remark group missing'
    );

    const filteredByRemark = crmDb.getCampaignAllocationReport({
      campaignId: camp.id,
      remarkQuery: 'Fee receipt',
    });
    assert(filteredByRemark.records.length === 1, 'Expected remark filter in Campaign Allocation Report to return 1 row');

    // Also verify batchMentorCallingStats on Dashboard for Phase1 Camp Batch
    const dash = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    assert(dash.hasBatchCallAssignments === true, 'Expected hasBatchCallAssignments=true');
    const campBatchMentorRows = dash.batchMentorCallingStats.filter((r) => r.batchName === 'Phase1 Camp Batch');
    assert(campBatchMentorRows.length === 2, `Expected 2 mentor rows in batchMentorCallingStats for Phase1 Camp Batch, got ${campBatchMentorRows.length}`);
    const m1BatchRow = campBatchMentorRows.find((r) => r.mentorId === m1.id);
    assert(Boolean(m1BatchRow) && m1BatchRow!.assigned === 1 && m1BatchRow!.completed === 1 && m1BatchRow!.attempts >= 1, 'm1 batchMentorCallingStats mismatch');

    return `Assigned=${rep.totalAssigned}, Completed=${rep.totalCompleted}, Pending=${rep.totalPending}, BatchMentorRows=${campBatchMentorRows.length}.`;
  });

  // --------------------------------------------------------------------------
  // P1-8: External Lead Calling Workflow & Mentor Phone Masking
  // --------------------------------------------------------------------------
  runCheck('P1-8', 'External Lead Calling Workflow & Mentor Phone Masking', () => {
    const lead = crmDb.createExternalLead({
      name: 'External Lead Dial Test',
      mobile: '9877788899',
      city_school: 'Jaipur',
      source_remarks: 'Webinar Inquiry',
    });
    crmDb.assignExternalLeads([lead.id], m2.id, todayIST);

    const masked = maskPhoneNumber(lead.mobile, 'MENTOR');
    assert(masked === 'XXXXXX8899', `Expected mentor phone masked as XXXXXX8899, got ${masked}`);

    const session = crmDb.startCallSession({
      studentId: lead.id,
      leadId: lead.id,
      mentorId: m2.id,
      mentorName: m2.name,
      contactUsed: 'PRIMARY',
    });
    assert(session.unmaskedPrimary === '9877788899', 'Unmasked phone mismatch in startCallSession(leadId)');
    assert(session.dialLink.includes('9877788899'), 'Invalid tel dialLink for lead');

    const submitRes = crmDb.submitCallDisposition({
      studentId: lead.id,
      leadId: lead.id,
      mentorId: m2.id,
      mentorName: m2.name,
      disposition: 'CONNECTED',
      remark: 'Parent interested in campus visit tomorrow',
      callDurationSec: 35,
    });

    assert(submitRes.callLog.call_source === 'EXTERNAL_LEAD', `Expected call_source EXTERNAL_LEAD, got ${submitRes.callLog.call_source}`);
    const updatedLead = crmDb.getExternalLeads({ mentorId: m2.id }).leads.find((l) => l.id === lead.id);
    assert(updatedLead?.status === 'CONVERTED', `Expected lead status CONVERTED, got ${updatedLead?.status}`);
    assert(updatedLead?.last_remark === 'Parent interested in campus visit tomorrow', 'Lead last_remark mismatch');

    const dashAfterLead = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    const m2Row = dashAfterLead.dailyMentorCallingCount.find((r) => r.mentorId === m2.id);
    assert(m2Row && m2Row.externalLeadCalls >= 1, 'Expected externalLeadCalls >= 1 for Mentor 2');
    const m2LeadStat = dashAfterLead.externalLeadStats.byMentor.find((bm) => bm.mentorId === m2.id);
    assert(Boolean(m2LeadStat) && m2LeadStat!.completed >= 1, 'Expected externalLeadStats.byMentor completed >= 1 for m2');

    return `External lead dialed via leadId, masked (${masked}), logged as ${submitRes.callLog.call_source}, status=${updatedLead!.status}.`;
  });

  // --------------------------------------------------------------------------
  // P1-9: ISO Timestamp assigned_date Normalization Across Dashboard, Calling & Campaign Reports
  // --------------------------------------------------------------------------
  runCheck('P1-9', 'ISO Timestamp assigned_date Normalization (Single-Day IST Range Accuracy)', () => {
    const campIso = crmDb.createCampaign({
      title: `Phase1 ISO Date Test ${Date.now()}`,
      purpose: 'ATTENDANCE',
      assignment_date: `${todayIST}T09:15:00.000Z`,
      outcome_options: ['Done'],
      target_mentor_ids: [m1.id],
    });
    const admIso = `P1-ISO-${Date.now()}`;
    crmDb.registerAdmissionRecord({
      admission_no: admIso,
      student_name: 'ISO Timestamp Student',
      student_mobile: '9899900011',
      batch_name: 'Phase1 ISO Batch',
      academic_session_id: crmDb.getActiveSession().id,
    });
    const snap = crmDb.previewBulkSelection({
      batch: 'Phase1 ISO Batch',
      selectionMode: 'PRESET',
      presetCount: 'ALL',
      campaignId: campIso.id,
    });
    crmDb.confirmBulkAssignment({
      snapshotToken: snap.snapshotToken,
      campaignId: campIso.id,
      targetMentorIds: [m1.id],
      assignedDate: `${todayIST}T04:30:00.000Z`,
    });

    const dash = crmDb.getDashboardDailyCallingReport({ fromDate: todayIST, toDate: todayIST });
    assert(
      dash.batchCallingStats.some((b) => b.batchName === 'Phase1 ISO Batch' && b.callsAssigned === 1),
      'ISO timestamp assigned_date failed single-day filter in getDashboardDailyCallingReport'
    );

    const unified = crmDb.getUnifiedCallingReport({
      mentorId: m1.id,
      batch: 'Phase1 ISO Batch',
      fromDate: todayIST,
      toDate: todayIST,
    });
    assert(
      unified.totalAssigned === 1,
      `Expected unified.totalAssigned=1 for ISO assigned_date, got ${unified.totalAssigned}`
    );

    const campRep = crmDb.getCampaignAllocationReport({
      campaignId: campIso.id,
      fromDate: todayIST,
      toDate: todayIST,
    });
    assert(
      campRep.totalAssigned === 1,
      `Expected campRep.totalAssigned=1 for ISO assigned_date, got ${campRep.totalAssigned}`
    );

    return 'Verified ISO timestamp assigned_date matches exact IST single-day filter across Dashboard, Calling Report, and Campaign Report.';
  });

  // --------------------------------------------------------------------------
  // P1-10: Mentor Tracking Enhancements, Combined Filters, Student 360 & XLSX Exports
  // --------------------------------------------------------------------------
  runCheck('P1-10', 'Mentor Tracking Filters, Unmapped Summary, Student 360 & Section .xlsx Exports', () => {
    const stamp = Date.now();
    const b1 = `MT-Batch-A-${stamp}`;
    const b2 = `MT-Batch-B-${stamp}`;
    const admMapB1 = `MT-M1-${stamp}`;
    const admMapB2 = `MT-M2-${stamp}`;
    const admUnmapB1 = `MT-UN-${stamp}`;
    const admDate1 = shiftISTDate(todayIST, -5);
    const admDate2 = shiftISTDate(todayIST, -2);

    crmDb.registerAdmissionRecord({
      admission_no: admMapB1,
      student_name: 'Mentor Mapped A',
      father_name: 'Father A',
      student_mobile: '9877700001',
      batch_name: b1,
      course_name: 'Course Alpha',
      admission_date: admDate1,
      mentor_id: m1.id,
      academic_session_id: crmDb.getActiveSession().id,
    });
    const stMapB1 = (crmDb as any).students.find((s: any) => s.admission_no === admMapB1);
    stMapB1.mentor_id = m1.id;
    stMapB1.mentor_name = m1.name;

    crmDb.registerAdmissionRecord({
      admission_no: admMapB2,
      student_name: 'Mentor Mapped B',
      father_name: 'Father B',
      student_mobile: '9877700002',
      batch_name: b2,
      course_name: 'Course Beta',
      admission_date: admDate2,
      mentor_id: m2.id,
      academic_session_id: crmDb.getActiveSession().id,
    });
    const stMapB2 = (crmDb as any).students.find((s: any) => s.admission_no === admMapB2);
    stMapB2.mentor_id = m2.id;
    stMapB2.mentor_name = m2.name;

    crmDb.registerAdmissionRecord({
      admission_no: admUnmapB1,
      student_name: 'Unmapped Student X',
      father_name: 'Father X',
      student_mobile: '9877700003',
      batch_name: b1,
      course_name: 'Course Gamma',
      admission_date: admDate2,
      academic_session_id: crmDb.getActiveSession().id,
    });
    const stUnmap = (crmDb as any).students.find((s: any) => s.admission_no === admUnmapB1);
    // Simulate uploaded raw mentor label with no valid mentor_id
    stUnmap.mentor_id = undefined;
    stUnmap.raw_mentor_name = 'Stale Uploaded Name';

    // Req 1: Combined Mentor + Batch + Date filters
    const combinedM1B1 = crmDb.getMentorAdmissionReport({
      mentorId: m1.id,
      batch: b1,
      fromDate: admDate1,
      toDate: admDate1,
    });
    assert(combinedM1B1.students.length === 1 && combinedM1B1.students[0].admission_no === admMapB1, 'Combined mentor+batch+date filter failed');

    const unmappedB1 = crmDb.getMentorAdmissionReport({ mentorId: 'UNMAPPED', batch: b1 });
    assert(unmappedB1.students.length === 1 && unmappedB1.students[0].admission_no === admUnmapB1, 'Unmapped + Batch filter failed');

    const allInB1 = crmDb.getMentorAdmissionReport({ mentorId: 'ALL', batch: b1 });
    assert((allInB1.unmappedSummary?.totalAdmissions ?? 0) === 1, 'Expected unmappedSummary count=1 in batch b1');
    assert((allInB1.allSessionBatches || []).includes(b2), 'allSessionBatches should keep session batches visible alongside mentor filter');

    // Req 2: Mentor-Wise Admission .xlsx Export (exact cols & Unmapped value + dedupe)
    const allWithUnmappedRows = [...allInB1.students, ...(allInB1.unmappedStudents || []), ...allInB1.students];
    const unmappedSet = new Set([admUnmapB1]);
    const admWb = buildMentorWiseAdmissionsWorkbook(allWithUnmappedRows, unmappedSet);
    const admBuf = XLSX.write(admWb, { type: 'buffer', bookType: 'xlsx' });
    const parsedAdmWb = XLSX.read(admBuf, { type: 'buffer' });
    const admSheetRows = XLSX.utils.sheet_to_json<Record<string, any>>(parsedAdmWb.Sheets['Mentor Admissions']);
    assert(admSheetRows.length === 2, `Expected deduplicated 2 rows in Mentor Admissions export, got ${admSheetRows.length}`);
    const unmapExcelRow = admSheetRows.find((r) => r['Student Name'] === 'Unmapped Student X');
    assert(unmapExcelRow && unmapExcelRow['Mentor Name'] === 'Unmapped' && unmapExcelRow['Course'] === 'Course Gamma' && unmapExcelRow['Admission Date'] === admDate2, 'Unmapped Excel row missing required columns/Unmapped value');

    // Req 3: Batch Breakdown .xlsx
    const batchWb = buildBatchBreakdownWorkbook(allInB1.batchDetails || [], allInB1.students, unmappedSet);
    assert(batchWb.SheetNames.includes('Batch Breakdown') && batchWb.SheetNames.includes('Batch Admissions Detail'), 'Batch Breakdown workbook sheets missing');

    // Req 4: Student List .xlsx (Filtered vs Overall)
    const filteredListWb = buildAdmissionStudentListWorkbook(combinedM1B1.students, unmappedSet);
    const overallListWb = buildAdmissionStudentListWorkbook(combinedM1B1.allSessionStudents || [], unmappedSet);
    const filteredCount = XLSX.utils.sheet_to_json(filteredListWb.Sheets['Student List']).length;
    const overallCount = XLSX.utils.sheet_to_json(overallListWb.Sheets['Student List']).length;
    assert(filteredCount === 1 && overallCount >= 3, `Expected filteredCount=1 and overallCount>=3, got ${filteredCount}/${overallCount}`);

    // Req 5 & 6: Calling Report, Date/Batch History export & Mentor-Wise Calling export
    crmDb.startCallSession({ studentId: admMapB1, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: admMapB1,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CALLBACK_REQUESTED',
      remark: 'Preserved Mentor Tracking Remark',
      callDurationSec: 32,
      followUpDate: shiftISTDate(todayIST, -1),
    });

    const callRep = crmDb.getUnifiedCallingReport({ mentorId: m1.id, batch: b1, fromDate: todayIST, toDate: todayIST });
    assert((callRep.overdueFollowUpCount ?? 0) >= 1 && (callRep.followUpRequiredCount ?? 0) >= 1, 'Expected overdue and follow-up KPIs >= 1');

    const mentorCallWb = buildMentorWiseCallingWorkbook(callRep.events);
    const mentorCallRows = XLSX.utils.sheet_to_json<Record<string, any>>(mentorCallWb.Sheets['Mentor Calling Details']);
    assert(
      mentorCallRows.length === 1 &&
        mentorCallRows[0]['Mentor Name'] === m1.name &&
        mentorCallRows[0]['Student Name'] === 'Mentor Mapped A' &&
        mentorCallRows[0]['Calling Remark'] === 'Preserved Mentor Tracking Remark' &&
        mentorCallRows[0]['Calling Status'] === 'Follow-up / Retry' &&
        mentorCallRows[0]['Call Attempts'] === 1 &&
        Boolean(mentorCallRows[0]['Calling Date']) &&
        Boolean(mentorCallRows[0]['Follow-up Details']),
      'Mentor-Wise Calling Excel missing required columns or preserved data'
    );

    const histWb = buildDateWiseCallHistoryWorkbook(callRep.events);
    const histRows = XLSX.utils.sheet_to_json<Record<string, any>>(histWb.Sheets['Date-Wise Call History']);
    assert(histRows.length === 1 && histRows[0]['Calling Remark (Preserved)'] === 'Preserved Mentor Tracking Remark', 'Date-Wise Call History export remark mismatch');

    // Student 360° summary
    const s360Unmap = crmDb.getStudent360Summary(admUnmapB1, false);
    const s360Map = crmDb.getStudent360Summary(admMapB1, false);
    assert(s360Unmap && s360Unmap.isUnmappedMentor && s360Unmap.mappedMentor === 'Unmapped', 'Student 360 unmapped check failed');
    assert(s360Map && s360Map.totalAttempts === 1 && s360Map.lastCallingRemark === 'Preserved Mentor Tracking Remark', 'Student 360 calling info failed');

    return 'Verified Mentor+Batch+Date filters, Unmapped row & export, Batch Breakdown & Student List (Filtered/Overall) XLSX, Calling History & Mentor Calling XLSX, and Student 360°.';
  });

  // --------------------------------------------------------------------------
  // P1-11: Student Directory Consolidation, Bulk Selection & Parent-Safe PDF Reports
  // --------------------------------------------------------------------------
  await runCheckAsync('P1-11', 'Student Directory Consolidation, Deduplicated Selection & Parent-Safe PDF (Zero Remarks)', async () => {
    const stamp = Date.now();
    const sessionId = crmDb.getActiveSession().id;
    const multiAdm1 = `SD-M1-${stamp}`;
    const multiAdm2 = `SD-M2-${stamp}`;
    const singleAdm = `SD-S1-${stamp}`;
    const secretRemark = `CONFIDENTIAL_CALL_REMARK_${stamp}_DO_NOT_LEAK_TO_PARENTS`;

    // Seed multi-batch student (same name + father + mobile across 2 batches)
    crmDb.registerAdmissionRecord({
      admission_no: multiAdm1,
      student_name: 'A R Somanath Test',
      father_name: 'A S Ramasubramanian',
      mother_name: 'Lakshmi Devi',
      student_mobile: '9940611343',
      batch_name: `APEX-${stamp}`,
      course_name: 'APEX Advanced - NSEJS',
      mentor_id: m1.id,
      mentor_name: m1.name,
      admission_date: shiftISTDate(todayIST, -10),
      academic_session_id: sessionId,
    });
    crmDb.registerAdmissionRecord({
      admission_no: multiAdm2,
      student_name: 'A R Somanath Test',
      father_name: 'A S Ramasubramanian',
      mother_name: 'Lakshmi Devi',
      student_mobile: '9940611343',
      batch_name: `ROOTS-${stamp}`,
      course_name: 'RMO Advance 2026',
      mentor_id: m2.id,
      mentor_name: m2.name,
      admission_date: shiftISTDate(todayIST, -5),
      academic_session_id: sessionId,
    });

    // Seed single-batch student with NO attendance / exam data
    crmDb.registerAdmissionRecord({
      admission_no: singleAdm,
      student_name: 'Meera Nair Test',
      father_name: 'Vikram Nair',
      student_mobile: '9811122233',
      batch_name: `NSEP-${stamp}`,
      course_name: 'NSEP Workshop',
      admission_date: todayIST,
      academic_session_id: sessionId,
    });

    // Seed batch-isolated attendance & exams for multiAdm1 & multiAdm2
    (crmDb as any).attendance.push(
      {
        id: `att-sd-1-${stamp}`,
        student_id: multiAdm1,
        date: shiftISTDate(todayIST, -2),
        time_slot: '09:00-10:30',
        subject: 'Physics',
        status: 'P',
        faculty: 'Prof Rao',
      },
      {
        id: `att-sd-2-${stamp}`,
        student_id: multiAdm1,
        date: shiftISTDate(todayIST, -1),
        time_slot: '09:00-10:30',
        subject: 'Physics',
        status: 'A',
        faculty: 'Prof Rao',
      },
      {
        id: `att-sd-3-${stamp}`,
        student_id: multiAdm2,
        date: shiftISTDate(todayIST, -1),
        time_slot: '11:00-12:30',
        subject: 'Mathematics',
        status: 'P',
        faculty: 'Prof Iyer',
      }
    );

    (crmDb as any).exams.push(
      {
        id: `ex-sd-1-${stamp}`,
        student_id: multiAdm1,
        exam_name: 'APEX Weekly Test 1',
        exam_date: shiftISTDate(todayIST, -3),
        physics_marks: 45,
        chemistry_marks: 40,
        total_marks: 85,
        max_marks: 100,
        percentage: 85,
        rank: 4,
      },
      {
        id: `ex-sd-2-${stamp}`,
        student_id: multiAdm2,
        exam_name: 'ROOTS Mock Exam 1',
        exam_date: shiftISTDate(todayIST, -1),
        math_marks: 94,
        total_marks: 94,
        max_marks: 100,
        percentage: 94,
        rank: 2,
      }
    );

    // Log confidential calling remark on multiAdm1 (must NEVER enter PDF!)
    crmDb.startCallSession({ studentId: multiAdm1, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
    crmDb.submitCallDisposition({
      studentId: multiAdm1,
      mentorId: m1.id,
      mentorName: m1.name,
      disposition: 'CONNECTED',
      remark: secretRemark,
      callDurationSec: 40,
    });

    const dirRes = crmDb.getConsolidatedDirectoryProfiles({
      search: `${stamp}`,
      sessionId,
    });
    assert(dirRes.profiles.length === 2, `Expected 2 consolidated profiles, got ${dirRes.profiles.length}`);
    const multiProfile = dirRes.profiles.find((p) => p.studentName === 'A R Somanath Test');
    const singleProfile = dirRes.profiles.find((p) => p.studentName === 'Meera Nair Test');
    assert(
      Boolean(multiProfile) &&
        multiProfile!.isMultiBatch &&
        multiProfile!.admissionNumbers.includes(multiAdm1) &&
        multiProfile!.admissionNumbers.includes(multiAdm2) &&
        multiProfile!.batches.length === 2,
      'Multi-batch consolidation failed'
    );
    assert(Boolean(singleProfile) && !singleProfile!.isMultiBatch, 'Single-batch profile check failed');

    const repMulti = crmDb.getStudentParentReportData(multiProfile!.profileKey, sessionId);
    const repSingle = crmDb.getStudentParentReportData(singleProfile!.profileKey, sessionId);
    assert(Boolean(repMulti) && Boolean(repSingle), 'Parent report extraction returned null');
    assert(
      repMulti!.attendance.hasData &&
        repMulti!.attendance.batchWise.length === 2 &&
        repMulti!.attendance.batchWise.find((b) => b.batchName === `APEX-${stamp}`)?.percentage === 50 &&
        repMulti!.attendance.batchWise.find((b) => b.batchName === `ROOTS-${stamp}`)?.percentage === 100,
      'Batch-wise attendance breakdown mismatch'
    );
    assert(
      repMulti!.exams.hasData &&
        repMulti!.exams.records.length === 2 &&
        repMulti!.exams.records.some((r) => r.batchName === `APEX-${stamp}` && r.examName === 'APEX Weekly Test 1') &&
        repMulti!.exams.records.some((r) => r.batchName === `ROOTS-${stamp}` && r.examName === 'ROOTS Mock Exam 1'),
      'Batch-isolated exam records mismatch'
    );
    assert(
      !repSingle!.attendance.hasData && !repSingle!.exams.hasData,
      'Missing attendance/exam data must set hasData=false without fabricating numbers'
    );

    assert(
      Boolean(repMulti!.attendance.subjectWise) &&
        repMulti!.attendance.subjectWise!.length === 2 &&
        repMulti!.attendance.subjectWise!.find((s) => s.subject === 'Physics')?.percentage === 50,
      'Subject-wise attendance summary mismatch'
    );

    // Build Single PDF & Combined Bulk PDF (including duplicate input to test dedupe)
    const singlePdf = await buildConsolidatedStudentsPDF([repMulti!]);
    const singlePages = singlePdf.getNumberOfPages();
    assert(singlePages >= 3, `Expected >=3 v2 pages (cover + inner) for single student PDF, got ${singlePages}`);

    const bulkPdf = await buildConsolidatedStudentsPDF([repMulti!, repMulti!, repSingle!]);
    const bulkPages = bulkPdf.getNumberOfPages();
    assert(
      bulkPages >= singlePages + 2,
      `Expected bulk PDF page count (${bulkPages}) >= single (${singlePages}) + 2 because each deduplicated student starts on a fresh A4 cover page`
    );

    const rawPdfText = bulkPdf.output();
    assert(rawPdfText.startsWith('%PDF-'), 'Generated bulk output is not a valid PDF');
    assert(rawPdfText.includes('OFFICIAL ACADEMIC DOCUMENT'), 'Cover page official badge missing in PDF');
    assert(rawPdfText.includes('Student Profile') && rawPdfText.includes('Batch-wise Enrollment Breakdown'), 'v2 numbered sections missing in PDF');
    assert(rawPdfText.includes('A R Somanath Test') && rawPdfText.includes('Meera Nair Test'), 'Student names missing in PDF');
    assert(rawPdfText.includes(multiAdm1) && rawPdfText.includes(multiAdm2) && rawPdfText.includes(singleAdm), 'Admission numbers missing in PDF');
    assert(rawPdfText.includes('APEX Weekly Test 1') && rawPdfText.includes('ROOTS Mock Exam 1'), 'Exam names missing in PDF');
    assert(rawPdfText.includes('Data Not Available'), 'Expected Data Not Available fallback missing for unpopulated student');
    assert(!rawPdfText.includes(secretRemark), 'SECURITY BREACH: Confidential calling remark leaked into parent PDF!');
    assert(!rawPdfText.includes('CONFIDENTIAL_CALL_REMARK'), 'SECURITY BREACH: Secret remark prefix leaked into PDF!');

    // Verify consolidated Excel export
    const dirWb = buildConsolidatedDirectoryWorkbook(dirRes.profiles);
    const dirRows = XLSX.utils.sheet_to_json<Record<string, any>>(dirWb.Sheets['Consolidated Profiles']);
    assert(dirRows.length === 2, `Expected 2 consolidated Excel rows, got ${dirRows.length}`);

    return `Consolidated ${dirRes.profiles.length} profiles, verified batch-wise attendance & exams, singlePdf=${singlePages}p, combinedBulkPdf=${bulkPages}p (deduped, 0 remarks leaked).`;
  });

  // --------------------------------------------------------------------------
  // P1-12: Upload Center Smart Calling Allocation, Conflict Blocking & History
  // --------------------------------------------------------------------------
  runCheck('P1-12', 'Upload Center Smart Calling Allocation, Custom Distribution & Same-Date Conflict Blocking', () => {
    const stamp = Date.now();
    const sessionId = crmDb.getActiveSession().id;
    const batchName = `Smart-Alloc-${stamp}`;
    const allocDate = shiftISTDate(todayIST, 3);
    const adm1 = `SA-1-${stamp}`;
    const adm2 = `SA-2-${stamp}`;
    const adm3 = `SA-3-${stamp}`;

    [adm1, adm2, adm3].forEach((adm, i) => {
      crmDb.registerAdmissionRecord({
        admission_no: adm,
        student_name: `Smart Alloc Student ${i + 1}`,
        father_name: `Parent ${i + 1}`,
        student_mobile: `985550000${i + 1}`,
        batch_name: batchName,
        course_name: 'Prodigy Foundation',
        academic_session_id: sessionId,
      });
    });

    const commitRes = crmDb.commitSmartCallingAllocation({
      sessionId,
      sourceType: 'BATCH',
      batchName,
      purpose: 'Parent Counselling Drive',
      allocationDate: allocDate,
      priority: 'High',
      allocations: [
        { mentorId: m1.id, recordIds: [adm1, adm2] },
        { mentorId: m2.id, recordIds: [adm3] },
      ],
    });
    assert(commitRes.totalAssigned === 3, `Expected totalAssigned=3, got ${commitRes.totalAssigned}`);

    // Verify conflict map detects all 3 students on allocDate
    const conflicts = crmDb.getCallingAllocationsOnDate(allocDate, 'BATCH');
    assert(
      conflicts.get(adm1)?.mentorId === m1.id && conflicts.get(adm3)?.mentorId === m2.id,
      'Conflict map failed to detect assigned students on allocation date'
    );

    // Attempt double allocation on same date -> must throw
    let blockedSameDate = false;
    try {
      crmDb.commitSmartCallingAllocation({
        sessionId,
        sourceType: 'BATCH',
        batchName,
        purpose: 'Duplicate Attempt',
        allocationDate: allocDate,
        priority: 'Normal',
        allocations: [{ mentorId: m2.id, recordIds: [adm1] }],
      });
    } catch {
      blockedSameDate = true;
    }
    assert(blockedSameDate, 'Expected same-date duplicate allocation to be blocked');

    // Verify Smart Allocation History records
    const hist = crmDb.getSmartAllocationHistoryRows();
    const matched = hist.filter((r) => r.batchOrSource === batchName && r.callingDate === allocDate);
    assert(matched.length === 2, `Expected 2 mentor history rows for smart allocation, got ${matched.length}`);

    return `Smart allocated ${commitRes.totalAssigned} records across 2 mentors, enforced same-date conflict blocking, and logged ${matched.length} history rows.`;
  });

  // Output summary
  console.log('================================================================================');
  console.log(' NARAYANA PRODIGY CRM - PHASE 1 VERIFICATION SUITE');
  console.log('================================================================================');
  results.forEach((r) => {
    const icon = r.status === 'PASS' ? '✅ [PASS]' : '❌ [FAIL]';
    console.log(`${icon} ${r.id}: ${r.name}`);
    console.log(`   └─ ${r.details}`);
  });
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log('--------------------------------------------------------------------------------');
  console.log(` SUMMARY: ${results.length - failed}/${results.length} PASSED (${failed} FAILED)`);
  console.log('================================================================================');
  if (failed > 0) process.exit(1);
}

runPhase1Verification().catch((err) => {
  console.error('Fatal Phase 1 Verification Error:', err);
  process.exit(1);
});
