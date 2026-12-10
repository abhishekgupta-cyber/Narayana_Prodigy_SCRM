/**
 * Verification Suite for Narayana Prodigy Exam Analysis Pro Module
 * Tests automatic categorization, absent-from-mean exclusion, rank/percentile,
 * Excel/CSV Long + Wide validation & selective import, At-Risk calling persistence,
 * parent-safe PDFs (zero internal remarks leak), WhatsApp templates, and JSON backup/restore.
 */

import * as XLSX from 'xlsx';
import {
  computeExamDashboardMetrics,
  DEFAULT_EXAM_RULES,
  evaluateExamGroups,
  generateParentWhatsAppMessage,
  validateExamWorkbookBuffer,
} from '../services/examAnalysisEngine';
import {
  buildExamBatchSummaryPDF,
  buildExamStudentPDF,
  buildSelectedExamStudentsPDF,
} from '../services/examPdfReport';
import { crmDb } from '../services/db';
import { ExamDefinition, ExamScoreRecord, Student, User } from '../types/crm';

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function runExamAnalysisVerification() {
  console.log('=== Running Exam Analysis Pro Verification ===');

  const students = crmDb.getAllStudents().filter((s) => !s.deleted_at);
  const users = crmDb.getUsers();
  assert(students.length >= 4, 'Need at least 4 active CRM students for Exam Analysis tests');
  const adminUser = users.find((u) => u.role === 'SUPER_ADMIN')!;
  const mentorUser = users.find((u) => u.role === 'MENTOR')!;

  const s1 = students[0]; // Topper
  const s2 = students[1]; // Sharp drop >= 15 pts -> At-Risk
  const s3 = students[2]; // 2 consecutive declines -> At-Risk
  const s4 = students[3]; // Absent in Exam 3 -> Absent (excluded from average)

  const testDefs: ExamDefinition[] = [
    {
      id: 'test-ex-1',
      name: 'Test Exam 1',
      academicSessionId: 'session-2026-27',
      date: '2026-08-01',
      course: 'IIT-JEE',
      subjects: ['Physics', 'Chemistry', 'Mathematics'],
      maxMarks: 100,
      passPct: 35,
      createdAt: '2026-08-01T00:00:00Z',
    },
    {
      id: 'test-ex-2',
      name: 'Test Exam 2',
      academicSessionId: 'session-2026-27',
      date: '2026-09-01',
      course: 'IIT-JEE',
      subjects: ['Physics', 'Chemistry', 'Mathematics'],
      maxMarks: 100,
      passPct: 35,
      createdAt: '2026-09-01T00:00:00Z',
    },
    {
      id: 'test-ex-3',
      name: 'Test Exam 3',
      academicSessionId: 'session-2026-27',
      date: '2026-10-01',
      course: 'IIT-JEE',
      subjects: ['Physics', 'Chemistry', 'Mathematics'],
      maxMarks: 100,
      passPct: 35,
      createdAt: '2026-10-01T00:00:00Z',
    },
  ];

  const makeTriplet = (
    examId: string,
    st: Student,
    marks: [number, number, number] | null
  ): ExamScoreRecord[] =>
    ['Physics', 'Chemistry', 'Mathematics'].map((sub, i) => ({
      id: `t-${examId}-${st.admission_no}-${i}`,
      examId,
      studentId: st.admission_no,
      subject: sub,
      maxMarks: 100,
      obtainedMarks: marks ? marks[i] : null,
      status: marks ? 'Present' : 'Absent',
      uploadedAt: '2026-10-01T00:00:00Z',
    }));

  const testScores: ExamScoreRecord[] = [
    // Exam 1
    ...makeTriplet('test-ex-1', s1, [88, 90, 92]), // 90%
    ...makeTriplet('test-ex-1', s2, [70, 72, 68]), // 70%
    ...makeTriplet('test-ex-1', s3, [78, 80, 82]), // 80%
    ...makeTriplet('test-ex-1', s4, [60, 62, 58]), // 60%
    // Exam 2
    ...makeTriplet('test-ex-2', s1, [90, 91, 92]), // 91%
    ...makeTriplet('test-ex-2', s2, [74, 76, 75]), // 75%
    ...makeTriplet('test-ex-2', s3, [68, 70, 72]), // 70% (decline 1)
    ...makeTriplet('test-ex-2', s4, [62, 64, 60]), // 62%
    // Exam 3
    ...makeTriplet('test-ex-3', s1, [92, 94, 96]), // 94% -> Topper Rank #1
    ...makeTriplet('test-ex-3', s2, [50, 55, 45]), // 50% (dropped 25 pts >= 15 -> At-Risk, Rank #3)
    ...makeTriplet('test-ex-3', s3, [60, 62, 64]), // 62% (80->70->62 = 2 consecutive declines -> At-Risk, Rank #2)
    ...makeTriplet('test-ex-3', s4, null), // Absent -> excluded from mean!
  ];

  // 1 & 2. Categorization, Absent Exclusion, Rank & Percentile
  {
    const evaluated = evaluateExamGroups({
      examDefinitions: testDefs,
      examScores: testScores,
      students: [s1, s2, s3, s4],
      users,
      rules: DEFAULT_EXAM_RULES,
    });

    const ex3 = evaluated.byExam.get('test-ex-3') || [];
    const g1 = ex3.find((g) => g.student.admission_no === s1.admission_no)!;
    const g2 = ex3.find((g) => g.student.admission_no === s2.admission_no)!;
    const g3 = ex3.find((g) => g.student.admission_no === s3.admission_no)!;
    const g4 = ex3.find((g) => g.student.admission_no === s4.admission_no)!;

    assert(g1.category === 'Topper' && g1.rank === 1 && g1.percentile === 100, `Expected s1 Topper Rank #1 (100%ile), got ${g1.category} #${g1.rank}`);
    assert(g2.category === 'At-Risk' && g2.deltaPts === -25, `Expected s2 At-Risk with -25 delta, got ${g2.category} delta=${g2.deltaPts}`);
    assert(g3.category === 'At-Risk' && g3.consecutiveDeclines === true, `Expected s3 At-Risk via 2 consecutive declines`);
    assert(g4.category === 'Absent' && g4.percentage === null && g4.rank === null, `Expected s4 Absent with null % and null rank`);

    const metrics = computeExamDashboardMetrics({
      scopedGroups: ex3,
      trendScopeGroups: evaluated.allGroups,
      rules: DEFAULT_EXAM_RULES,
    });
    // Mean of [94, 62, 50] = 206 / 3 = 68.7 (NOT 206 / 4 = 51.5)
    assert(metrics.averagePct === 68.7, `Expected 68.7% excluding Absent (never 0), got ${metrics.averagePct}`);
    assert(metrics.appearedCount === 3 && metrics.absentCount === 1, 'Expected 3 appeared, 1 absent');
    assert(metrics.needCallCount === 3, `Expected 3 Need Call (2 At-Risk + 1 Absent), got ${metrics.needCallCount}`);
    console.log('PASS [1 & 2]: Categorization (Topper / Drop / 2-Consecutive-Decline / Absent-from-mean) + Rank/Percentile');
  }

  // 3. Long + Wide Workbook Validation
  {
    const longWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      longWb,
      XLSX.utils.json_to_sheet([
        { 'Admission No': s1.admission_no, Subject: 'Physics', 'Maximum Marks': 100, 'Obtained Marks': 88, Status: 'Present' }, // valid (overwrite conflict)
        { 'Admission No': '', Subject: 'Physics', 'Maximum Marks': 100, 'Obtained Marks': 70, Status: 'Present' }, // missing adm
        { 'Admission No': s2.admission_no, Subject: 'Physics', 'Maximum Marks': 100, 'Obtained Marks': 140, Status: 'Present' }, // > maxMarks
        { 'Admission No': s1.admission_no, Subject: 'Physics', 'Maximum Marks': 100, 'Obtained Marks': 89, Status: 'Present' }, // duplicate in file
      ]),
      'Marks'
    );
    const longBuf = XLSX.write(longWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const longRes = validateExamWorkbookBuffer(longBuf, 'long_marks.xlsx', testDefs[2], [s1, s2], testScores);
    assert(longRes.formatDetected === 'LONG', 'Expected LONG format detection');
    assert(longRes.validCount === 1, `Expected 1 valid row, got ${longRes.validCount}`);
    assert(longRes.errorCount === 3, `Expected 3 error rows, got ${longRes.errorCount}`);
    assert(longRes.conflictCount === 1, `Expected 1 existing overwrite conflict, got ${longRes.conflictCount}`);

    // Wide format test
    const wideWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wideWb,
      XLSX.utils.json_to_sheet([
        { 'Admission No': s1.admission_no, Physics: 91, Chemistry: 93, Mathematics: 'AB' },
      ]),
      'WideMarks'
    );
    const wideBuf = XLSX.write(wideWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const wideRes = validateExamWorkbookBuffer(wideBuf, 'wide_marks.xlsx', testDefs[2], [s1, s2], []);
    assert(wideRes.formatDetected === 'WIDE', 'Expected WIDE format detection');
    assert(wideRes.validCount === 3, `Expected 3 valid subject cells from wide row, got ${wideRes.validCount}`);
    assert(wideRes.validScores.find((sc) => sc.subject === 'Mathematics')?.status === 'Absent', 'Expected AB cell mapped to Absent');
    console.log('PASS [3]: Long + Wide Excel/CSV validation (missing adm, >maxMarks, duplicates, overwrite conflicts)');
  }

  // 4 & 6. CRM DB Import + Projection + At-Risk Call Persistence + Backup/Restore Round-Trip
  const initialBackup = crmDb.exportExamModuleBackup();
  try {
    const createdDef = crmDb.upsertExamDefinition(
      {
        name: 'Verification Mock Test',
        academicSessionId: 'session-2026-27',
        date: '2026-11-15',
        course: s1.course_name || 'IIT-JEE',
        subjects: ['Physics', 'Chemistry', 'Mathematics'],
        maxMarks: 100,
        passPct: 35,
      },
      adminUser
    );
    const imp = crmDb.importExamScores(
      createdDef.id,
      [
        {
          id: `imp-${s1.admission_no}-p`,
          examId: createdDef.id,
          studentId: s1.admission_no,
          subject: 'Physics',
          maxMarks: 100,
          obtainedMarks: 82,
          status: 'Present',
          uploadedAt: new Date().toISOString(),
        },
        {
          id: `imp-${s2.admission_no}-p`,
          examId: createdDef.id,
          studentId: s2.admission_no,
          subject: 'Physics',
          maxMarks: 100,
          obtainedMarks: 28,
          status: 'Present',
          uploadedAt: new Date().toISOString(),
        },
      ],
      adminUser
    );
    assert(imp.imported === 2, 'Expected 2 imported scores');
    const legacyRows = crmDb.getExamResultsForStudent(s1.admission_no);
    assert(
      legacyRows.some((r) => r.exam_name === 'Verification Mock Test' && r.physics_marks === 82),
      'Expected imported exam projected into Student ExamResult history'
    );

    const secretNote = 'CONFIDENTIAL_MENTOR_NOTE_DO_NOT_LEAK_TO_PARENT_PDF';
    const callRec = crmDb.updateExamCallRecord(
      {
        examId: createdDef.id,
        studentId: s2.admission_no,
        assignedMentorId: mentorUser.id,
        assignedMentorName: mentorUser.name,
        callStatus: 'Parent Spoke',
        followUpDate: '2026-11-20',
        notes: secretNote,
      },
      mentorUser
    );
    assert(callRec.callStatus === 'Parent Spoke' && callRec.notes === secretNote, 'Expected call record persisted');

    // 5. Parent-Safe PDF & WhatsApp checks (assert secretNote NEVER appears in PDF or WhatsApp!)
    const evalNow = evaluateExamGroups({
      examDefinitions: [createdDef],
      examScores: crmDb.getExamScores(createdDef.id),
      students,
      users,
      rules: crmDb.getExamRules(),
    });
    const gTarget = evalNow.allGroups.find((g) => g.student.admission_no === s2.admission_no)!;
    const waMsg = generateParentWhatsAppMessage(gTarget);
    assert(waMsg.includes(s2.user_name) && !waMsg.includes(secretNote), 'WhatsApp message must include student name and NEVER internal notes');

    const pdfSingle = (await buildExamStudentPDF(gTarget, [gTarget])).output('arraybuffer');
    const pdfSingleText = new TextDecoder('latin1').decode(pdfSingle);
    assert(pdfSingleText.startsWith('%PDF-'), 'Single PDF must start with %PDF- header');
    assert(!pdfSingleText.includes(secretNote), 'Single parent PDF must NEVER leak internal calling notes');

    const pdfMulti = (await buildSelectedExamStudentsPDF(evalNow.allGroups, evalNow.byStudent)).output('arraybuffer');
    const pdfMultiText = new TextDecoder('latin1').decode(pdfMulti);
    assert(pdfMultiText.startsWith('%PDF-') && !pdfMultiText.includes(secretNote), 'Selected Combined PDF must be valid & leak-free');

    const metricsNow = computeExamDashboardMetrics({
      scopedGroups: evalNow.allGroups,
      trendScopeGroups: evalNow.allGroups,
      rules: crmDb.getExamRules(),
    });
    const pdfBatch = (await buildExamBatchSummaryPDF({
      examLabel: createdDef.name,
      filterSummary: 'Verification Run',
      metrics: metricsNow,
      groups: evalNow.allGroups,
    })).output('arraybuffer');
    const pdfBatchText = new TextDecoder('latin1').decode(pdfBatch);
    assert(pdfBatchText.startsWith('%PDF-') && !pdfBatchText.includes(secretNote), 'Batch Summary PDF must be valid & leak-free');
    console.log('PASS [4 & 5]: Selective import, Student360 projection, At-Risk call persistence, WhatsApp & Parent-Safe PDFs verified');

    // 6. Backup & Restore Round-Trip
    const backupJson = crmDb.exportExamModuleBackup();
    crmDb.deleteExamDefinition(createdDef.id, adminUser);
    assert(!crmDb.getExamDefinitions().some((d) => d.id === createdDef.id), 'Expected exam deleted before restore');
    crmDb.restoreExamModuleBackup(backupJson, adminUser);
    assert(crmDb.getExamDefinitions().some((d) => d.id === createdDef.id), 'Expected exam restored from JSON backup');
    console.log('PASS [6]: JSON Backup & Restore round-trip verified');
  } finally {
    // Restore original seeded state so workspace stays clean
    crmDb.restoreExamModuleBackup(initialBackup, adminUser);
  }

  console.log('ALL EXAM ANALYSIS PRO VERIFICATION CHECKS PASSED!');
}

runExamAnalysisVerification().catch((err) => {
  console.error(err);
  process.exit(1);
});
