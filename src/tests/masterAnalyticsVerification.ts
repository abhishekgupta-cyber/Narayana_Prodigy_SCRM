/**
 * Narayana Prodigy CRM - Master Calling Analytics Dashboard Verification Suite
 * Tests KPIs, Assign Call (4 sources + strict mentor cascade), Batch Assigned + History,
 * Pending Call Trend, Daily Call Activity, Call Back Schedule, CRM Notifications & RBAC,
 * Mentor Call Tracking (6-col contract + Not Assigned), and 11-Sheet .xlsx binary export.
 * Runs 100% in-memory against crmDb & excelIngestion without mutating persistent files.
 */

import * as XLSX from 'xlsx';
import { crmDb } from '../services/db';
import { getTodayCalendarDate, shiftISTDate } from '../services/antiCheat';
import {
  buildAssignCallWorkbook,
  buildBatchAssignedWorkbook,
  buildCompleteCallingReportWorkbook,
  buildDailyCallWorkbook,
  buildMentorCallTrackingWorkbook,
  buildPendingCallWorkbook,
} from '../services/excelIngestion';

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

async function runMasterAnalyticsVerification() {
  const results: CheckResult[] = [];
  const runCheck = async (id: string, name: string, fn: () => Promise<string> | string) => {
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
  const mentors = crmDb
    .getMentors()
    .filter((m) => m.role === 'MENTOR' && (m.status || 'ACTIVE') !== 'INACTIVE');
  assert(mentors.length >= 2, 'Expected at least 2 active mentors');
  const m1 = mentors[0];
  const m2 = mentors[1];
  const sessionId = crmDb.getActiveSession().id;
  const ts = Date.now();

  const privateRemarkBatch = `CONFIDENTIAL_BATCH_REMARK_${ts}`;
  const privateRemarkVoluntary = `CONFIDENTIAL_VOLUNTARY_REMARK_${ts}`;
  const privateRemarkCallback = `CONFIDENTIAL_CALLBACK_REMARK_${ts}`;

  // Seed deterministic test data across all 4 call sources + callbacks + voluntary call
  const batchAlpha = `Alpha-Batch-${ts}`;
  const admAlpha1 = `MA-A1-${ts}`;
  const admAlpha2 = `MA-A2-${ts}`;
  const admCamp1 = `MA-C1-${ts}`;
  const admVoluntary = `MA-V1-${ts}`;

  [admAlpha1, admAlpha2].forEach((adm, i) => {
    crmDb.registerAdmissionRecord({
      admission_no: adm,
      student_name: `Alpha Student ${i + 1}`,
      student_mobile: `991100000${i}`,
      batch_name: batchAlpha,
      academic_session_id: sessionId,
    });
  });

  crmDb.registerAdmissionRecord({
    admission_no: admCamp1,
    student_name: 'Campaign Target Student',
    student_mobile: '9911000010',
    batch_name: `Camp-Batch-${ts}`,
    academic_session_id: sessionId,
  });

  crmDb.registerAdmissionRecord({
    admission_no: admVoluntary,
    student_name: 'Voluntary Outreach Student',
    student_mobile: '9911000020',
    batch_name: `Voluntary-Batch-${ts}`,
    academic_session_id: sessionId,
  });
  const stVol = (crmDb as any).students.find((s: any) => s.admission_no === admVoluntary);
  stVol.mentor_id = m1.id;
  stVol.mentor_name = m1.name;

  const batchCamp = crmDb.createCampaign({
    title: `Batch Direct ${batchAlpha}`,
    purpose: 'Batch',
    assignment_date: yesterdayIST,
    outcome_options: ['Done', 'Pending'],
    target_mentor_ids: [m1.id],
  });

  const promoCamp = crmDb.createCampaign({
    title: `PTM Invite ${ts}`,
    purpose: 'PTM',
    assignment_date: todayIST,
    outcome_options: ['Attending', 'Callback'],
    target_mentor_ids: [m2.id],
  });

  // Assign Alpha1 & Alpha2 to m1 with Call Source = 'Batch'
  const snapBatch = crmDb.previewBulkSelection({
    batch: batchAlpha,
    selectionMode: 'PRESET',
    presetCount: 'ALL',
    campaignId: batchCamp.id,
  });
  crmDb.confirmBulkAssignment({
    snapshotToken: snapBatch.snapshotToken,
    campaignId: batchCamp.id,
    targetMentorIds: [m1.id],
    assignedDate: yesterdayIST,
    callSource: 'Batch',
    sourceRecordName: batchAlpha,
  });

  // Assign Campaign Target Student strictly to m2 with Call Source = 'Campaign'
  const snapCamp = crmDb.previewBulkSelection({
    batch: `Camp-Batch-${ts}`,
    selectionMode: 'PRESET',
    presetCount: 'ALL',
    campaignId: promoCamp.id,
  });
  crmDb.confirmBulkAssignment({
    snapshotToken: snapCamp.snapshotToken,
    campaignId: promoCamp.id,
    targetMentorIds: [m2.id],
    assignedDate: todayIST,
    callSource: 'Campaign',
    sourceRecordName: promoCamp.title,
  });

  // Internal Data + External Lead records
  const internalPoolName = `Internal-Webinar-List-${ts}`;
  const externalPoolName = `External-Ads-Pool-${ts}`;
  const intLead = crmDb.createExternalLead({
    name: 'Internal Pool Lead',
    mobile: '9922000001',
    city_school: 'Hyderabad',
    source_remarks: internalPoolName,
  });
  (intLead as any).data_category = 'INTERNAL_DATA';
  (intLead as any).source_list = internalPoolName;
  crmDb.assignExternalLeads([intLead.id], m1.id, todayIST);

  const extLead = crmDb.createExternalLead({
    name: 'External Ad Lead',
    mobile: '9922000002',
    city_school: 'Vijayawada',
    source_remarks: externalPoolName,
  });
  (extLead as any).data_category = 'EXTERNAL_LEAD';
  (extLead as any).source_list = externalPoolName;
  crmDb.assignExternalLeads([extLead.id], m2.id, todayIST);

  // Complete admAlpha1 (by m1) with a private remark
  crmDb.startCallSession({ studentId: admAlpha1, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
  crmDb.submitCallDisposition({
    studentId: admAlpha1,
    mentorId: m1.id,
    mentorName: m1.name,
    campaignId: batchCamp.id,
    disposition: 'CONNECTED',
    remark: privateRemarkBatch,
    callDurationSec: 45,
  });

  // Complete callback request on admCamp1 (by m2) for tomorrow
  const tomorrowIST = shiftISTDate(todayIST, 1);
  crmDb.startCallSession({ studentId: admCamp1, mentorId: m2.id, mentorName: m2.name, contactUsed: 'PRIMARY' });
  const cbRes = crmDb.submitCallDisposition({
    studentId: admCamp1,
    mentorId: m2.id,
    mentorName: m2.name,
    campaignId: promoCamp.id,
    disposition: 'CALLBACK_REQUESTED',
    remark: privateRemarkCallback,
    followUpDate: tomorrowIST,
    followUpTime: '11:30',
    callDurationSec: 30,
  });

  // Voluntary unassigned call on admVoluntary by m1
  crmDb.startCallSession({ studentId: admVoluntary, mentorId: m1.id, mentorName: m1.name, contactUsed: 'PRIMARY' });
  crmDb.submitCallDisposition({
    studentId: admVoluntary,
    mentorId: m1.id,
    mentorName: m1.name,
    disposition: 'CONNECTED',
    remark: privateRemarkVoluntary,
    callDurationSec: 38,
  });

  // --------------------------------------------------------------------------
  // M1: Global Reporting Period & Top KPI Cards
  // --------------------------------------------------------------------------
  await runCheck('M1', 'Global KPI Cards & Real Null vs Non-Null Prior Deltas', () => {
    const kpis = crmDb.getCallingAnalyticsKPIs({ fromDate: yesterdayIST, toDate: tomorrowIST });
    assert(kpis.callAssign >= 4, `Expected callAssign >= 4, got ${kpis.callAssign}`);
    assert(kpis.callComplete >= 2, `Expected callComplete >= 2, got ${kpis.callComplete}`);
    assert(kpis.callPending >= 2, `Expected callPending >= 2, got ${kpis.callPending}`);
    assert(kpis.callBack >= 1, `Expected callBack >= 1, got ${kpis.callBack}`);
    assert(kpis.items.assign.length === kpis.callAssign, 'KPI assign drilldown length mismatch');
    assert(kpis.items.complete.length === kpis.callComplete, 'KPI complete drilldown length mismatch');
    assert(kpis.items.pending.length === kpis.callPending, 'KPI pending drilldown length mismatch');
    assert(kpis.items.callback.length === kpis.callBack, 'KPI callback drilldown length mismatch');

    // Future range with 0 prior activity must return null deltas (never fabricated %)
    const futureKpis = crmDb.getCallingAnalyticsKPIs({ fromDate: '2095-01-01', toDate: '2095-01-07' });
    assert(futureKpis.callAssign === 0 && futureKpis.callComplete === 0, 'Expected 0 counts for empty future range');
    assert(futureKpis.deltas.callAssignPct === null, 'Expected null delta when prior period had 0 assignments');

    return `KPIs verified: Assign=${kpis.callAssign}, Complete=${kpis.callComplete}, Pending=${kpis.callPending}, Callback=${kpis.callBack}; empty delta=null.`;
  });

  // --------------------------------------------------------------------------
  // M2: Section 01 Assign Call Dynamic Cascade & Strict Mentor Filtering
  // --------------------------------------------------------------------------
  await runCheck('M2', 'Assign Call: 4 Sources, Dynamic Source Record & Strict Assigned-Mentor Dropdown', () => {
    // 1) Batch source -> selecting batchAlpha must list ONLY m1 (not m2)
    const batchRes = crmDb.getAssignCallAnalytics({
      fromDate: yesterdayIST,
      toDate: todayIST,
      callSource: 'Batch',
      sourceRecordName: batchAlpha,
    });
    assert(batchRes.sourceRecordOptions.includes(batchAlpha), 'batchAlpha missing in Batch sourceRecordOptions');
    assert(
      batchRes.mentorOptions.length === 1 && batchRes.mentorOptions[0].id === m1.id,
      `Expected only m1 in mentorOptions for batchAlpha, got ${JSON.stringify(batchRes.mentorOptions)}`
    );
    assert(
      batchRes.mentorSummary[0].assigned === 2 &&
        batchRes.mentorSummary[0].done === 1 &&
        batchRes.mentorSummary[0].pending === 1 &&
        batchRes.mentorSummary[0].completionRatio === 50,
      `Expected 50% Completion Ratio for m1, got ${JSON.stringify(batchRes.mentorSummary[0])}`
    );

    // 2) Campaign source -> selecting promoCamp.title must list ONLY m2
    const campRes = crmDb.getAssignCallAnalytics({
      fromDate: yesterdayIST,
      toDate: todayIST,
      callSource: 'Campaign',
      sourceRecordName: promoCamp.title,
    });
    assert(campRes.sourceRecordOptions.includes(promoCamp.title), 'promoCamp missing in Campaign sourceRecordOptions');
    assert(
      campRes.mentorOptions.length === 1 && campRes.mentorOptions[0].id === m2.id,
      'Campaign sourceRecordName mentorOptions leaked unassigned mentor'
    );

    // 3) Internal Data source
    const intRes = crmDb.getAssignCallAnalytics({
      fromDate: yesterdayIST,
      toDate: todayIST,
      callSource: 'Internal Data',
      sourceRecordName: internalPoolName,
    });
    assert(intRes.sourceRecordOptions.includes(internalPoolName), 'internalPoolName missing in Internal Data options');
    assert(intRes.mentorOptions.length === 1 && intRes.mentorOptions[0].id === m1.id, 'Internal Data mentor cascade mismatch');

    // 4) External Lead source
    const extRes = crmDb.getAssignCallAnalytics({
      fromDate: yesterdayIST,
      toDate: todayIST,
      callSource: 'External Lead',
      sourceRecordName: externalPoolName,
    });
    assert(extRes.sourceRecordOptions.includes(externalPoolName), 'externalPoolName missing in External Lead options');
    assert(extRes.mentorOptions.length === 1 && extRes.mentorOptions[0].id === m2.id, 'External Lead mentor cascade mismatch');

    // Verify 2-sheet Assign workbook excludes remarks
    const assignWb = buildAssignCallWorkbook(batchRes);
    const assignJson = JSON.stringify(XLSX.utils.sheet_to_json(assignWb.Sheets['Assign Students']));
    assert(!assignJson.includes(privateRemarkBatch), 'Private remark leaked into Assign Students export');

    return 'All 4 Call Sources verified with strict assigned-mentor cascade, 50% completion ratio, and remark-free export.';
  });

  // --------------------------------------------------------------------------
  // M3: Section 02 Batch Assigned & Assignment History Independence
  // --------------------------------------------------------------------------
  await runCheck('M3', 'Batch Assigned Independence & Assignment History Original Date/Status', () => {
    // Filtering history specifically to yesterdayIST + batchAlpha + Partial must show assigned=2, done=1, pending=1
    const batchData = crmDb.getBatchAssignedAnalytics({
      historyFrom: yesterdayIST,
      historyTo: yesterdayIST,
      historyBatch: batchAlpha,
      historyStatus: 'Partial',
    });

    const alphaSummary = batchData.batchSummary.find((b) => b.batchName === batchAlpha);
    assert(alphaSummary && alphaSummary.studentsCount === 2 && alphaSummary.assigned === 2 && alphaSummary.done === 1 && alphaSummary.pending === 1, 'Batch summary counts mismatch');
    assert(batchData.mentorsByBatch[batchAlpha]?.some((bm) => bm.mentorId === m1.id && bm.assigned === 2), 'mentorsByBatch missing m1');
    assert(batchData.assignmentHistory.length === 1, `Expected 1 Partial history row for yesterdayIST, got ${batchData.assignmentHistory.length}`);
    assert(
      batchData.assignmentHistory[0].assignmentDate === yesterdayIST &&
        batchData.assignmentHistory[0].status === 'Partial',
      'Original assignment date or Partial status mismatch'
    );

    const wb = buildBatchAssignedWorkbook(batchData);
    assert(wb.SheetNames.length === 3, `Expected 3 sheets in Batch workbook, got ${wb.SheetNames.length}`);

    return `Batch Assigned & History verified (${batchAlpha}: date=${yesterdayIST}, status=Partial, 3-sheet workbook).`;
  });

  // --------------------------------------------------------------------------
  // M4: Sections 03 & 04 Pending Call Trend & Daily Call Activity (Graph-Only Exports)
  // --------------------------------------------------------------------------
  await runCheck('M4', 'Pending Call Trend & Daily Call Activity (ALL vs SINGLE Mentor & Remark-Free Exports)', () => {
    const pendingSingle = crmDb.getPendingCallTrend({
      fromDate: yesterdayIST,
      toDate: todayIST,
      mentorId: m1.id,
      mode: 'SINGLE',
    });
    assert(pendingSingle.series.length === 2, 'Expected 2 date points in Pending trend');
    assert(
      pendingSingle.studentRows.every((r) => r.mentorId === m1.id && r.status === 'Pending'),
      'Single-mentor pending trend included non-m1 or non-pending rows'
    );
    const pendingWb = buildPendingCallWorkbook(pendingSingle);
    assert(pendingWb.SheetNames.length === 2, 'Pending workbook must have 2 sheets');

    const dailySingle = crmDb.getDailyCallActivity({
      fromDate: yesterdayIST,
      toDate: todayIST,
      mentorId: m1.id,
      mode: 'SINGLE',
    });
    const todayPoint = dailySingle.series.find((p) => p.date === todayIST);
    assert(todayPoint && todayPoint.callsMade >= 2 && todayPoint.uniqueContacted >= 2, 'Daily callsMade / uniqueContacted count mismatch for m1');

    const dailyWb = buildDailyCallWorkbook(dailySingle);
    const dailyStudentsJson = JSON.stringify(XLSX.utils.sheet_to_json(dailyWb.Sheets['Student Call Details']));
    assert(!dailyStudentsJson.includes(privateRemarkBatch) && !dailyStudentsJson.includes(privateRemarkVoluntary), 'Private remark leaked into Daily Call export');

    return `Pending & Daily verified: today callsMade=${todayPoint!.callsMade}, uniqueContacted=${todayPoint!.uniqueContacted}; remark-free exports.`;
  });

  // --------------------------------------------------------------------------
  // M5: Section 03A Call Back Schedule + CRM-Only Notifications & RBAC
  // --------------------------------------------------------------------------
  await runCheck('M5', 'Call Back Schedule, CRM Notifications, Deduplication & Mentor RBAC', async () => {
    const callbacks = crmDb.getCallBackScheduleRows({ mentorId: m2.id, fromDate: tomorrowIST, toDate: tomorrowIST });
    const targetCb = callbacks.find((c) => c.callLogId === cbRes.callLog.id);
    assert(Boolean(targetCb), 'Scheduled callback row missing in getCallBackScheduleRows');
    assert(targetCb!.remark === privateRemarkCallback, 'Callback remark mismatch');

    const dedupeKey = `test-dedupe-${ts}`;
    const send1 = await crmDb.sendManualNotificationAsync([
      {
        mentorId: m2.id,
        reminderKind: 'CALLBACK',
        title: 'Follow up scheduled callback',
        message: 'Call parent at 11:30 AM IST',
        entityType: 'CALLBACK',
        entityId: cbRes.callLog.id,
        studentId: admCamp1,
        studentName: 'Campaign Target Student',
        dedupeKey,
      },
    ]);
    assert(send1.createdCount === 1, 'Expected 1 notification created');

    // Duplicate dedupeKey must be skipped safely
    let dupRejected = false;
    try {
      await crmDb.sendManualNotificationAsync([
        {
          mentorId: m2.id,
          reminderKind: 'CALLBACK',
          title: 'Duplicate attempt',
          message: 'Should dedupe',
          dedupeKey,
        },
      ]);
    } catch {
      dupRejected = true;
    }
    assert(dupRejected, 'Expected duplicate dedupeKey send to be suppressed');

    // RBAC isolation: mentor 1 must NEVER see mentor 2 notifications
    const m1Notifs = crmDb.getNotifications(m1.id);
    const m2Notifs = crmDb.getNotifications(m2.id);
    assert(!m1Notifs.some((n) => n.mentor_id === m2.id), 'RBAC violation: m1 received m2 notifications');
    assert(m2Notifs.some((n) => n.id === send1.notifications[0].id && n.status === 'UNREAD'), 'm2 missing unread notification');

    // Mark read updates status & unread count
    await crmDb.markNotificationReadAsync(send1.notifications[0].id);
    const m2AfterRead = crmDb.getNotifications(m2.id).find((n) => n.id === send1.notifications[0].id);
    assert(m2AfterRead?.status === 'READ' && Boolean(m2AfterRead.read_at), 'Notification failed to transition to READ');

    // Notification rules update
    const updatedRules = await crmDb.updateNotificationRulesAsync({
      pending_after_hours: 12,
      callback_due_soon_minutes: 45,
    });
    assert(updatedRules.pending_after_hours === 12 && updatedRules.callback_due_soon_minutes === 45, 'Notification rules did not persist');

    return 'Callbacks, manual CRM reminder, dedupe suppression, mentor RBAC isolation, mark-read, and rule config verified.';
  });

  // --------------------------------------------------------------------------
  // M6: Section 05 Mentor Call Tracking & Not Assigned Acceptance
  // --------------------------------------------------------------------------
  await runCheck('M6', 'Mentor Call Tracking (6-Col Contract, Voluntary Not Assigned Accepted, Private Remark Modal/Sheet)', () => {
    const tracker = crmDb.getMentorCallTracking({
      mentorId: m1.id,
    });

    // Must contain:
    // 1) admAlpha1 -> Call Made='Yes', Call Assignment='Assigned', completeRemark=privateRemarkBatch
    // 2) admAlpha2 -> Call Made='No', Call Assignment='Assigned'
    // 3) admVoluntary -> Call Made='Yes', Call Assignment='Not Assigned', completeRemark=privateRemarkVoluntary
    const rAlpha1 = tracker.rows.find((r) => r.studentId === admAlpha1);
    const rAlpha2 = tracker.rows.find((r) => r.studentId === admAlpha2);
    const rVol = tracker.rows.find((r) => r.studentId === admVoluntary);

    assert(rAlpha1 && rAlpha1.callMade === 'Yes' && rAlpha1.callAssignment === 'Assigned' && rAlpha1.completeRemark === privateRemarkBatch, 'rAlpha1 tracking mismatch');
    assert(rAlpha2 && rAlpha2.callMade === 'No' && rAlpha2.callAssignment === 'Assigned' && rAlpha2.callDate === '—', 'Uncalled assigned student tracking mismatch');
    assert(rVol && rVol.callMade === 'Yes' && rVol.callAssignment === 'Not Assigned' && rVol.completeRemark === privateRemarkVoluntary, 'Voluntary Not Assigned call tracking mismatch');

    const wb = buildMentorCallTrackingWorkbook(tracker);
    assert(wb.SheetNames.length === 2, 'Mentor Call Tracking workbook must have 2 sheets');
    const summaryJson = JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets['Mentor Summary']));
    const sheet2Json = JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets['Call Tracking']));
    assert(!summaryJson.includes(privateRemarkVoluntary), 'Remark leaked into Mentor Summary');
    assert(sheet2Json.includes(privateRemarkVoluntary) && sheet2Json.includes('Not Assigned'), 'Call Tracking Sheet 2 missing private remark or Not Assigned row');

    return `Tracking verified: Assigned/Yes (${admAlpha1}), Assigned/No (${admAlpha2}), Not Assigned/Yes (${admVoluntary}).`;
  });

  // --------------------------------------------------------------------------
  // M7: Complete 11-Sheet .xlsx Workbook Round-Trip Verification
  // --------------------------------------------------------------------------
  await runCheck('M7', 'Complete 11-Sheet .xlsx Binary Round-Trip (Exact Order, Freeze, AutoFilter, Format, Remark Privacy)', () => {
    let wb: any;
    let buf: any;
    let parsedWb: any;
    try {
      const assign = crmDb.getAssignCallAnalytics({ fromDate: yesterdayIST, toDate: todayIST });
      const batch = crmDb.getBatchAssignedAnalytics();
      const pending = crmDb.getPendingCallTrend({ fromDate: yesterdayIST, toDate: todayIST, mode: 'ALL' });
      const daily = crmDb.getDailyCallActivity({ fromDate: yesterdayIST, toDate: todayIST, mode: 'ALL' });
      const tracker = crmDb.getMentorCallTracking({});

      wb = buildCompleteCallingReportWorkbook({ assign, batch, pending, daily, tracking: tracker, generatedAtIST: todayIST });
      buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      parsedWb = XLSX.read(buf, { type: 'buffer' });

    const expectedNames = [
      'Assign Summary',
      'Assign Students',
      'Batch Summary',
      'Batch Mentors',
      'Batch Assignment History',
      'Pending Summary',
      'Pending Students',
      'Daily Summary',
      'Daily Students',
      'Mentor Summary',
      'Call Tracking',
    ];

    assert(
      parsedWb.SheetNames.length === 11 &&
        expectedNames.every((name, idx) => parsedWb.SheetNames[idx] === name),
      `Expected exact 11 sheets ${JSON.stringify(expectedNames)}, got ${JSON.stringify(parsedWb.SheetNames)}`
    );

    // Check Freeze Panes, AutoFilter & Column Widths on built workbook sheets
    expectedNames.forEach((name) => {
      const ws = wb.Sheets[name];
      assert(Boolean(ws['!freeze']) || Boolean(ws['!views']), `Missing freeze panes on ${name}`);
      assert(Array.isArray(ws['!cols']) && ws['!cols'].length > 0, `Missing !cols width config on ${name}`);
    });
    assert(Boolean(wb.Sheets['Assign Summary']['!autofilter']), 'Missing autofilter on Assign Summary');

    // Numeric percentage formatting ('0%') on Assign Summary Completion Ratio column (col 6)
    const ratioCell = wb.Sheets['Assign Summary']['G2'];
    assert(ratioCell && ratioCell.t === 'n' && ratioCell.z === '0%', `Expected numeric '0%' format on Assign Summary G2, got ${JSON.stringify(ratioCell)}`);

    // Strict Remark Privacy across Sheets 1–10 vs Sheet 11
    for (let i = 0; i < 10; i++) {
      const sheetName = parsedWb.SheetNames[i];
      const text = JSON.stringify(XLSX.utils.sheet_to_json(parsedWb.Sheets[sheetName]));
      assert(!text.includes(privateRemarkBatch), `Private remark ${privateRemarkBatch} leaked into sheet #${i + 1} (${sheetName})`);
      assert(!text.includes(privateRemarkVoluntary), `Private remark ${privateRemarkVoluntary} leaked into sheet #${i + 1} (${sheetName})`);
      assert(!text.includes(privateRemarkCallback), `Private remark ${privateRemarkCallback} leaked into sheet #${i + 1} (${sheetName})`);
    }

    const sheet11Text = JSON.stringify(XLSX.utils.sheet_to_json(parsedWb.Sheets['Call Tracking']));
    assert(
      sheet11Text.includes(privateRemarkBatch) &&
        sheet11Text.includes(privateRemarkVoluntary) &&
        sheet11Text.includes(privateRemarkCallback),
      'Private remarks missing from Sheet 11 (Call Tracking)'
    );

    } catch (err: any) {
      console.error('M7 caught error stack:', err?.stack || err);
      throw err;
    }

    return `Round-tripped 11-sheet .xlsx (${buf.byteLength} bytes): exact sheet order, freeze+autofilter+0% formatting, remarks strictly isolated to Sheet 11.`;
  });

  // --------------------------------------------------------------------------
  // M8: Admission Trend Analysis (Cases A-F, Separate None/All, Daily/Weekly/Monthly, Click Drilldown)
  // --------------------------------------------------------------------------
  await runCheck('M8', 'Admission Trend Analysis (Cases A-F, Separate None/All, Mon-Sun Weekly, Exact Bar Click)', () => {
    const trendBatch1 = `Trend-Batch-A-${ts}`;
    const trendBatch2 = `Trend-Batch-B-${ts}`;

    // Register deterministic dated admissions across Nov 5 (Sun), Nov 6 (Mon), Nov 12 (Sun), Dec 1 2090
    // Using 2090 dates avoids colliding with seed data while strictly testing date bounds & Mon-Sun week grouping!
    crmDb.registerAdmissionRecord({
      admission_no: `TR-1-${ts}`,
      student_name: 'Trend Student One',
      batch_name: trendBatch1,
      mentor_id: m1.id,
      mentor_name: m1.name,
      admission_date: '2090-11-05', // Sunday -> Week of 2090-10-30..2090-11-05
      academic_session_id: sessionId,
    });
    crmDb.registerAdmissionRecord({
      admission_no: `TR-2-${ts}`,
      student_name: 'Trend Student Two',
      batch_name: trendBatch1,
      mentor_id: m2.id,
      mentor_name: m2.name,
      admission_date: '2090-11-06', // Monday -> Week of 2090-11-06..2090-11-12
      academic_session_id: sessionId,
    });
    crmDb.registerAdmissionRecord({
      admission_no: `TR-3-${ts}`,
      student_name: 'Trend Student Three',
      batch_name: trendBatch1,
      mentor_id: m1.id,
      mentor_name: m1.name,
      admission_date: '2090-11-12', // Sunday -> SAME Week of 2090-11-06..2090-11-12
      academic_session_id: sessionId,
    });
    crmDb.registerAdmissionRecord({
      admission_no: `TR-4-${ts}`,
      student_name: 'Trend Student Four',
      batch_name: trendBatch2,
      mentor_id: m1.id,
      mentor_name: m1.name,
      admission_date: '2090-12-01', // Next month -> 2090-12
      academic_session_id: sessionId,
    });

    const baseRange = { fromDate: '2090-11-01', toDate: '2090-12-31', sessionId };

    // Case F1-F4: All 4 Non-Specific combinations -> OVERALL_TREND (total=4, never "None" series)
    const fCombos: [string, string][] = [
      ['none', 'none'],
      ['all', 'all'],
      ['none', 'all'],
      ['all', 'none'],
    ];
    fCombos.forEach(([b, m]) => {
      const res = crmDb.getAdmissionTrendAnalytics({
        ...baseRange,
        batchFilter: b,
        mentorFilter: m,
        reportType: 'monthly',
      });
      assert(res.mode === 'OVERALL_TREND', `Expected OVERALL_TREND for (${b}, ${m}), got ${res.mode}`);
      assert(res.totalAdmissions === 4, `Expected 4 totalAdmissions for (${b}, ${m}), got ${res.totalAdmissions}`);
      assert(res.series.length === 1 && res.series[0].key === 'Admissions', 'Overall trend must have single Admissions series');
      assert(!res.series.some((s) => s.key.toLowerCase() === 'none'), 'Overall trend must not contain a "None" series');
      assert(res.buckets.map((bk) => bk.key).join(',') === '2090-11,2090-12', 'Monthly buckets mismatch');
      assert(res.series[0].values[0] === 3 && res.series[0].values[1] === 1, 'Monthly overall counts mismatch');
    });

    // Weekly Mon-Sun check: Nov 5 (Sun) -> 2090-10-30 (Mon), Nov 6 (Mon) + Nov 12 (Sun) -> 2090-11-06 (Mon)
    const weeklyOverall = crmDb.getAdmissionTrendAnalytics({
      fromDate: '2090-11-05',
      toDate: '2090-11-12',
      batchFilter: 'none',
      mentorFilter: 'none',
      reportType: 'weekly',
      sessionId,
    });
    assert(weeklyOverall.buckets.length === 2, `Expected 2 Mon-Sun weeks for Nov 5..Nov 12, got ${weeklyOverall.buckets.length}`);
    assert(
      weeklyOverall.buckets[0].key === '2090-10-30' && weeklyOverall.buckets[1].key === '2090-11-06',
      `Unexpected Monday keys: ${weeklyOverall.buckets.map((b) => b.key).join(',')}`
    );
    assert(weeklyOverall.series[0].values[0] === 1 && weeklyOverall.series[0].values[1] === 2, 'Weekly Mon-Sun counts mismatch');

    // Case A & B: Specific Batch + Mentor='none' OR Mentor='all' -> MENTOR_WISE
    for (const mFilter of ['none', 'all']) {
      const mentorWise = crmDb.getAdmissionTrendAnalytics({
        ...baseRange,
        batchFilter: trendBatch1,
        mentorFilter: mFilter,
        reportType: 'daily',
      });
      assert(mentorWise.mode === 'MENTOR_WISE', `Expected MENTOR_WISE for (${trendBatch1}, ${mFilter}), got ${mentorWise.mode}`);
      assert(mentorWise.totalAdmissions === 3, `Expected 3 admissions in ${trendBatch1}, got ${mentorWise.totalAdmissions}`);
      const sM1 = mentorWise.series.find((s) => s.key === m1.name);
      const sM2 = mentorWise.series.find((s) => s.key === m2.name);
      assert(Boolean(sM1) && Boolean(sM2), 'Missing m1 or m2 series in MENTOR_WISE');
      // Clicking m2 on 2090-11-06 must return ONLY TR-2 (never m1's records)
      const clickedM2 = mentorWise.matchedStudentsByCell[`2090-11-06::${m2.name}`] || [];
      assert(clickedM2.length === 1 && clickedM2[0].studentId === `TR-2-${ts}` && clickedM2[0].mentorName === m2.name, 'Clicked m2 cell returned wrong student(s)');
    }

    // Case C & D: Batch='none' OR Batch='all' + Specific Mentor -> BATCH_WISE
    for (const bFilter of ['none', 'all']) {
      const batchWise = crmDb.getAdmissionTrendAnalytics({
        ...baseRange,
        batchFilter: bFilter,
        mentorFilter: m1.name,
        reportType: 'monthly',
      });
      assert(batchWise.mode === 'BATCH_WISE', `Expected BATCH_WISE for (${bFilter}, ${m1.name}), got ${batchWise.mode}`);
      assert(batchWise.totalAdmissions === 3, `Expected 3 admissions for ${m1.name}, got ${batchWise.totalAdmissions}`);
      const sB1 = batchWise.series.find((s) => s.key === trendBatch1);
      const sB2 = batchWise.series.find((s) => s.key === trendBatch2);
      assert(Boolean(sB1) && Boolean(sB2), 'Missing trendBatch1 or trendBatch2 in BATCH_WISE');
      const clickedB2 = batchWise.matchedStudentsByCell[`2090-12::${trendBatch2}`] || [];
      assert(clickedB2.length === 1 && clickedB2[0].studentId === `TR-4-${ts}` && clickedB2[0].batchName === trendBatch2, 'Clicked batch2 cell returned wrong student');
    }

    // Case E: Specific Batch + Specific Mentor -> COMBINED_TREND
    const combined = crmDb.getAdmissionTrendAnalytics({
      ...baseRange,
      batchFilter: trendBatch1,
      mentorFilter: m1.name,
      reportType: 'daily',
    });
    assert(combined.mode === 'COMBINED_TREND', `Expected COMBINED_TREND, got ${combined.mode}`);
    assert(combined.totalAdmissions === 2, `Expected 2 admissions for (${trendBatch1}, ${m1.name}), got ${combined.totalAdmissions}`);
    const combinedNov12 = combined.matchedStudentsByCell['2090-11-12::Admissions'] || [];
    assert(combinedNov12.length === 1 && combinedNov12[0].studentId === `TR-3-${ts}`, 'Combined bar click returned wrong student');

    return 'All 9 filter matrix combinations (Cases A-F), Daily/Mon-Sun Weekly/Monthly buckets, and isolated bar-click drilldowns verified.';
  });

  console.log('================================================================================');
  console.log(' NARAYANA PRODIGY CRM - MASTER CALLING ANALYTICS VERIFICATION SUITE');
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

runMasterAnalyticsVerification().catch((err) => {
  console.error('Fatal Master Analytics Verification Error:', err);
  process.exit(1);
});
