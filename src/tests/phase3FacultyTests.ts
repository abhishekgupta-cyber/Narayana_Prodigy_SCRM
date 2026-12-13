import assert from 'node:assert/strict';
import { crmDb } from '../services/db';
import { Role } from '../types/crm';

async function runInMemoryTests() {
  const BATCH_ORIG = 'NMTC Test Series \u00e2\u20ac\u201d Sub Junior';
  const BATCH_UNASSIGNED = 'Phase3 Unassigned Dummy Batch';

  const adminUser = {
    id: 'p3-admin',
    name: 'Phase3 Dummy Admin',
    email: 'p3admin@example.test',
    role: 'SUPER_ADMIN' as Role,
    department: 'Admin',
    daily_call_goal: 0,
    status: 'ACTIVE' as const,
  };

  const facA = await crmDb.addUserAsync(
    {
      name: 'Dummy Faculty A',
      email: 'faca.p3@example.test',
      username: 'faca.p3',
      role: 'FACULTY',
      department: 'Mathematics Faculty',
      daily_call_goal: 20,
      status: 'ACTIVE',
      password_hash: crmDb.hashPassword('TestPass@123'),
    },
    adminUser
  );
  const facB = await crmDb.addUserAsync(
    {
      name: 'Dummy Faculty B',
      email: 'facb.p3@example.test',
      username: 'facb.p3',
      role: 'FACULTY',
      department: 'Physics Faculty',
      daily_call_goal: 20,
      status: 'ACTIVE',
      password_hash: crmDb.hashPassword('TestPass@123'),
    },
    adminUser
  );
  const facC = await crmDb.addUserAsync(
    {
      name: 'Dummy Faculty C',
      email: 'facc.p3@example.test',
      username: 'facc.p3',
      role: 'FACULTY',
      department: 'Chemistry Faculty',
      daily_call_goal: 20,
      status: 'ACTIVE',
      password_hash: crmDb.hashPassword('TestPass@123'),
    },
    adminUser
  );

  // Dummy students
  const s1Adm = `P3-S1-${Date.now()}`;
  const s2Adm = `P3-S2-${Date.now()}`;
  const s3DeactiveAdm = `P3-S3-DEACT-${Date.now()}`;
  const s4OtherAdm = `P3-S4-OTHER-${Date.now()}`;

  await crmDb.registerAdmissionsBatchAsync([
    {
      admission_no: s1Adm,
      user_name: 'Dummy Active One',
      father_name: 'Dummy Father One',
      student_mobile: '9876500001',
      whatsapp_number: '9876500099',
      batch_name: BATCH_ORIG,
      course_name: 'NMTC',
      status: 'ACTIVE',
    },
    {
      admission_no: s2Adm,
      user_name: 'Dummy Active Two',
      father_name: 'Dummy Father Two',
      student_mobile: '9876500002',
      batch_name: BATCH_ORIG,
      course_name: 'NMTC',
      status: 'ACTIVE',
    },
    {
      admission_no: s3DeactiveAdm,
      user_name: 'Dummy Deactive Three',
      father_name: 'Dummy Father Three',
      student_mobile: '9876500003',
      batch_name: BATCH_ORIG,
      course_name: 'NMTC',
      status: 'DEACTIVE',
    },
    {
      admission_no: s4OtherAdm,
      user_name: 'Dummy Other Batch',
      father_name: 'Dummy Father Four',
      student_mobile: '9876500004',
      batch_name: BATCH_UNASSIGNED,
      course_name: 'Other',
      status: 'ACTIVE',
    },
  ]);

  // 1. Batch Allotment (preserving exact batch name with special characters)
  await crmDb.setBatchAllotmentsAsync(BATCH_ORIG, [facA.id, facB.id, facC.id], adminUser.name);
  const ba = crmDb.getBatchAllotments().find((b) => b.batch_name === BATCH_ORIG);
  assert(ba && ba.faculty_ids.length === 3, 'Batch allotment must keep exact batch name and 3 faculty');

  // 2. Student Allotment & Deactive rejection
  await crmDb.assignStudentsToFacultyAsync(BATCH_ORIG, [s1Adm], facA.id, adminUser.name);
  await crmDb.assignStudentsToFacultyAsync(BATCH_ORIG, [s2Adm], facB.id, adminUser.name);
  assert.equal(crmDb.isStudentAllottedToFaculty(BATCH_ORIG, s1Adm, facA.id), true);
  assert.equal(crmDb.isStudentAllottedToFaculty(BATCH_ORIG, s1Adm, facB.id), false);

  let deactiveRejected = false;
  try {
    crmDb.assignStudentToFaculty(BATCH_ORIG, s3DeactiveAdm, facA.id, adminUser.name);
  } catch {
    deactiveRejected = true;
  }
  assert.equal(deactiveRejected, true, 'Deactive student must not be allotted to faculty');

  // 3. Call Start & <30s Exemption
  const callSession = crmDb.startCallSession({
    studentId: s1Adm,
    mentorId: facA.id,
    mentorName: facA.name,
    contactUsed: 'PRIMARY',
  });
  assert.equal(callSession.unmaskedPrimary, '9876500001');
  assert.equal(callSession.unmaskedAlternate, '9876500099');

  const callSubmit = crmDb.submitCallDisposition({
    studentId: s1Adm,
    mentorId: facA.id,
    mentorName: facA.name,
    disposition: 'CONNECTED',
    callConnected: 'YES',
    callDurationSec: 3, // < 30 seconds!
    remark: 'Fast faculty parent feedback call',
  });
  assert.equal(callSubmit.callLog.is_suspicious, false, 'Faculty calls must NEVER trigger 30s early-submit flag');
  assert.equal(
    (callSubmit.callLog.quality_flags || []).includes('SAVED_TOO_FAST'),
    false,
    'Faculty calls must NEVER receive SAVED_TOO_FAST flag'
  );

  // 4. Faculty Notes Permissions (Author Edit OK, Other Edit Blocked, Mentor Add Blocked, Admin Delete OK)
  const note = crmDb.addFacultyNote({
    student_id: s1Adm,
    faculty_id: facA.id,
    faculty_name: facA.name,
    note_text: 'Needs geometry practice',
  });
  crmDb.updateFacultyNote(note.id, 'Updated: Needs geometry & algebra practice', facA.id);
  assert.equal(
    crmDb.getFacultyNotes(s1Adm)[0].note_text,
    'Updated: Needs geometry & algebra practice'
  );

  let otherFacultyEditBlocked = false;
  try {
    crmDb.updateFacultyNote(note.id, 'Tampered by B', facB.id);
  } catch {
    otherFacultyEditBlocked = true;
  }
  assert.equal(otherFacultyEditBlocked, true, 'Other faculty must not edit note authored by Faculty A');

  let nonAdminDeleteBlocked = false;
  try {
    crmDb.deleteFacultyNote(note.id, facA);
  } catch {
    nonAdminDeleteBlocked = true;
  }
  assert.equal(nonAdminDeleteBlocked, true, 'Faculty must not delete notes');

  assert.equal(crmDb.deleteFacultyNote(note.id, adminUser), true, 'Admin must be able to delete notes');

  // 5. Auto Rotation A -> B -> C
  await crmDb.setAutoRotationConfigAsync({ enabled: true, frequency_months: 2 });
  assert.equal(crmDb.getAutoRotationConfig().frequency_months, 2);

  const rotRes = crmDb.triggerAutoRotation(adminUser.name);
  assert(rotRes.rotatedCount >= 2, 'Rotation should move assigned students across faculty');
  assert.equal(crmDb.isStudentAllottedToFaculty(BATCH_ORIG, s1Adm, facB.id), true, 'S1 rotated A -> B');
  assert.equal(crmDb.isStudentAllottedToFaculty(BATCH_ORIG, s2Adm, facC.id), true, 'S2 rotated B -> C');

  const hist = crmDb.getFacultyAllotmentHistory();
  assert(hist.some((h) => h.student_id === s1Adm && h.from_faculty_id === facA.id && h.to_faculty_id === facB.id));

  console.log('✅ IN-MEMORY PHASE 3 CHECKS PASSED');
}

async function runLiveServerHttpTests(baseUrl: string) {
  const BATCH_ORIG = 'NMTC Test Series \u00e2\u20ac\u201d Sub Junior';
  const jsonReq = async (path: string, opts: { method?: string; token?: string; body?: any } = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  // Sign in as Super Admin using sandbox credentials passed via env
  const adminId = process.env.PHASE3_ADMIN_ID || '';
  const adminPw = process.env.PHASE3_ADMIN_PW || '';
  const adminLogin = await jsonReq('/api/auth/login', {
    body: { identifier: adminId, password: adminPw },
  });
  assert.equal(adminLogin.status, 200, `Admin login failed: ${JSON.stringify(adminLogin.data)}`);
  const adminToken = adminLogin.data.token;

  // Create dummy Faculty A, Faculty B, Faculty C & Mentor M
  const suf = Date.now().toString().slice(-6);
  const pw = 'FacultyTest@123';
  const createStaff = async (id: string, name: string, email: string, role: Role) => {
    const r = await jsonReq('/api/actions', {
      token: adminToken,
      body: {
        action: 'USER_ADD',
        payload: {
          id,
          name,
          email,
          username: email,
          role,
          department: role === 'FACULTY' ? 'Subject Faculty' : 'Academic Mentor',
          daily_call_goal: 30,
          status: 'ACTIVE',
          password_hash: crmDb.hashPassword(pw),
        },
      },
    });
    assert.equal(r.status, 200, `Create staff ${id} failed: ${JSON.stringify(r.data)}`);
  };

  const facAId = `p3-faca-${suf}`;
  const facBId = `p3-facb-${suf}`;
  const facCId = `p3-facc-${suf}`;
  const mentorId = `p3-men-${suf}`;
  await createStaff(facAId, 'Test Faculty A', `faca.${suf}@dummy.test`, 'FACULTY');
  await createStaff(facBId, 'Test Faculty B', `facb.${suf}@dummy.test`, 'FACULTY');
  await createStaff(facCId, 'Test Faculty C', `facc.${suf}@dummy.test`, 'FACULTY');
  await createStaff(mentorId, 'Test Mentor M', `men.${suf}@dummy.test`, 'MENTOR');

  // Register 4 dummy students (2 active in BATCH_ORIG, 1 DEACTIVE in BATCH_ORIG, 1 active in Unassigned Batch)
  const s1 = `DUM-S1-${suf}`;
  const s2 = `DUM-S2-${suf}`;
  const s3Deact = `DUM-S3-${suf}`;
  const s4Other = `DUM-S4-${suf}`;
  const regRes = await jsonReq('/api/actions', {
    token: adminToken,
    body: {
      action: 'ADMISSIONS_REGISTER',
      payload: {
        students: [
          {
            admission_no: s1,
            user_name: 'Dummy Student Alpha',
            father_name: 'Parent Alpha',
            student_mobile: '9911000001',
            whatsapp_number: '9911000011',
            batch_name: BATCH_ORIG,
            course_name: 'NMTC',
            status: 'ACTIVE',
          },
          {
            admission_no: s2,
            user_name: 'Dummy Student Beta',
            father_name: 'Parent Beta',
            student_mobile: '9911000002',
            batch_name: BATCH_ORIG,
            course_name: 'NMTC',
            status: 'ACTIVE',
          },
          {
            admission_no: s3Deact,
            user_name: 'Dummy Deactive Gamma',
            father_name: 'Parent Gamma',
            student_mobile: '9911000003',
            batch_name: BATCH_ORIG,
            course_name: 'NMTC',
            status: 'DEACTIVE',
          },
          {
            admission_no: s4Other,
            user_name: 'Dummy Unassigned Delta',
            father_name: 'Parent Delta',
            student_mobile: '9911000004',
            batch_name: 'Unassigned Physics Batch',
            course_name: 'JEE',
            status: 'ACTIVE',
          },
        ],
      },
    },
  });
  assert.equal(regRes.status, 200, `Register dummy students failed: ${JSON.stringify(regRes.data)}`);

  // Batch Allotment (preserve NMTC special name) & Granular Student Allotment
  const baRes = await jsonReq('/api/actions', {
    token: adminToken,
    body: {
      action: 'BATCH_FACULTY_ALLOTMENT_SET',
      payload: { batchName: BATCH_ORIG, facultyIds: [facAId, facBId, facCId] },
    },
  });
  assert.equal(baRes.status, 200);

  const sa1 = await jsonReq('/api/actions', {
    token: adminToken,
    body: {
      action: 'STUDENT_FACULTY_ALLOTMENT_SET',
      payload: { batchName: BATCH_ORIG, facultyId: facAId, studentIds: [s1] },
    },
  });
  assert.equal(sa1.status, 200);

  const sa2 = await jsonReq('/api/actions', {
    token: adminToken,
    body: {
      action: 'STUDENT_FACULTY_ALLOTMENT_SET',
      payload: { batchName: BATCH_ORIG, facultyId: facBId, studentIds: [s2] },
    },
  });
  assert.equal(sa2.status, 200);

  // Deactive student allotment MUST fail with 400
  const saDeact = await jsonReq('/api/actions', {
    token: adminToken,
    body: {
      action: 'STUDENT_FACULTY_ALLOTMENT_SET',
      payload: { batchName: BATCH_ORIG, facultyId: facAId, studentIds: [s3Deact] },
    },
  });
  assert.equal(saDeact.status, 400, 'Server must reject allotting DEACTIVE student');

  // Sign in as Faculty A, Faculty B, and Mentor M
  const loginA = await jsonReq('/api/auth/login', { body: { identifier: `faca.${suf}@dummy.test`, password: pw } });
  const loginB = await jsonReq('/api/auth/login', { body: { identifier: `facb.${suf}@dummy.test`, password: pw } });
  const loginM = await jsonReq('/api/auth/login', { body: { identifier: `men.${suf}@dummy.test`, password: pw } });
  assert.equal(loginA.status, 200);
  assert.equal(loginB.status, 200);
  assert.equal(loginM.status, 200);
  const tokA = loginA.data.token;
  const tokB = loginB.data.token;
  const tokM = loginM.data.token;

  // Verify Faculty RBAC blocking on Admin routes & Admin actions
  const admBackupCheck = await jsonReq('/api/admin/backup-state', { token: tokA });
  assert.equal(admBackupCheck.status, 403, 'Admin route must return 403 for FACULTY');
  const admAllotCheck = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'BATCH_FACULTY_ALLOTMENT_SET', payload: { batchName: BATCH_ORIG, facultyIds: [facAId] } },
  });
  assert.equal(admAllotCheck.status, 403, 'Admin action must return 403 for FACULTY');

  // Verify /api/sync/state for Faculty A: phones Masked, unassigned batch excluded, DEACTIVE excluded
  const stateA = await jsonReq('/api/sync/state', { token: tokA });
  assert.equal(stateA.status, 200);
  const stsA: any[] = stateA.data.students || [];
  assert(stsA.some((x) => x.admission_no === s1), 'Faculty A sees s1');
  assert(stsA.some((x) => x.admission_no === s2), 'Faculty A sees batch peer s2 (read-only)');
  assert(!stsA.some((x) => x.admission_no === s3Deact), 'Faculty A must NOT see DEACTIVE student');
  assert(!stsA.some((x) => x.admission_no === s4Other), 'Faculty A must NOT see unassigned batch student');
  assert(stsA.every((x) => x.student_mobile === 'Hidden' && !x.whatsapp_number), 'All phones in Faculty sync state must be Hidden');

  // Verify /api/calls/start: allotted s1 succeeds with Primary+Alt, unallotted s2 returns 403
  const callS1 = await jsonReq('/api/calls/start', {
    token: tokA,
    body: { studentId: s1, contactUsed: 'PRIMARY' },
  });
  assert.equal(callS1.status, 200);
  assert.equal(callS1.data.unmaskedPrimary, '9911000001');
  assert.equal(callS1.data.unmaskedAlternate, '9911000011');

  const callS2 = await jsonReq('/api/calls/start', {
    token: tokA,
    body: { studentId: s2, contactUsed: 'PRIMARY' },
  });
  assert.equal(callS2.status, 403, 'Faculty A calling Faculty B student must return 403');

  // Verify Faculty CALL_SUBMIT in < 30s has is_suspicious: false and no SAVED_TOO_FAST flag
  const fastSubmit = await jsonReq('/api/actions', {
    token: tokA,
    body: {
      action: 'CALL_SUBMIT',
      payload: {
        studentId: s1,
        disposition: 'CONNECTED',
        callDurationSec: 2,
        initiatedAt: new Date(Date.now() - 2000).toISOString(),
        remark: 'Quick parent update',
      },
    },
  });
  assert.equal(fastSubmit.status, 200);
  assert.equal(fastSubmit.data.callLog.is_suspicious, false, 'Server must not set is_suspicious for FACULTY <30s calls');
  assert.equal(
    (fastSubmit.data.callLog.quality_flags || []).includes('SAVED_TOO_FAST'),
    false,
    'Server must not set SAVED_TOO_FAST for FACULTY'
  );

  // Verify Faculty Notes: A adds on s1 (200) AND on batch peer s2 (200), B also adds on s2 (stacking), unassigned s4Other fails (403)
  const addNoteOk = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'FACULTY_NOTE_ADD', payload: { studentId: s1, noteText: 'Needs extra mock tests' } },
  });
  assert.equal(addNoteOk.status, 200);
  const createdNoteId = addNoteOk.data.note.id;

  const addNotePeerS2 = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'FACULTY_NOTE_ADD', payload: { studentId: s2, noteText: 'Batch peer observation from Faculty A' } },
  });
  assert.equal(addNotePeerS2.status, 200, 'Faculty A must be able to add own note on batch peer s2');
  const peerNoteAId = addNotePeerS2.data.note.id;

  const addNotePeerS2ByB = await jsonReq('/api/actions', {
    token: tokB,
    body: { action: 'FACULTY_NOTE_ADD', payload: { studentId: s2, noteText: 'Separate follow-up from Faculty B' } },
  });
  assert.equal(addNotePeerS2ByB.status, 200);
  const peerNoteBId = addNotePeerS2ByB.data.note.id;

  const addNoteOtherBatch = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'FACULTY_NOTE_ADD', payload: { studentId: s4Other, noteText: 'Unassigned batch student' } },
  });
  assert.equal(addNoteOtherBatch.status, 403, 'Faculty A must get 403 adding note on unassigned batch student');

  // Faculty A and B both see stacked peer notes without overwriting, B cannot edit A's note (403), A cannot delete (403)
  const stateB = await jsonReq('/api/sync/state', { token: tokB });
  assert(stateB.data.facultyNotes.some((n: any) => n.id === createdNoteId), 'Faculty B sees connected batch student note');
  assert(
    stateB.data.facultyNotes.some((n: any) => n.id === peerNoteAId) &&
      stateB.data.facultyNotes.some((n: any) => n.id === peerNoteBId),
    'Both Faculty A and Faculty B notes stack on s2 without overwriting'
  );
  const editByB = await jsonReq('/api/actions', {
    token: tokB,
    body: { action: 'FACULTY_NOTE_EDIT', payload: { noteId: createdNoteId, noteText: 'Illegal edit' } },
  });
  assert.equal(editByB.status, 403, 'Faculty B must get 403 editing Faculty A note');
  const delByA = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'FACULTY_NOTE_DELETE', payload: { noteId: createdNoteId } },
  });
  assert.equal(delByA.status, 403, 'Faculty A must get 403 deleting note');

  // Faculty A edits own note (200)
  const editByA = await jsonReq('/api/actions', {
    token: tokA,
    body: { action: 'FACULTY_NOTE_EDIT', payload: { noteId: createdNoteId, noteText: 'Edited by author A' } },
  });
  assert.equal(editByA.status, 200);
  assert.equal(editByA.data.note.note_text, 'Edited by author A');

  // Mentor isolation: Mentor sees ZERO facultyNotes and gets 403 creating a note
  const stateM = await jsonReq('/api/sync/state', { token: tokM });
  assert.equal((stateM.data.facultyNotes || []).length, 0, 'Mentors MUST NOT receive any faculty notes');
  const addByM = await jsonReq('/api/actions', {
    token: tokM,
    body: { action: 'FACULTY_NOTE_ADD', payload: { studentId: s1, noteText: 'Mentor attempt' } },
  });
  assert.equal(addByM.status, 403);

  // Admin manual rotation moves s1 (A -> B) & s2 (B -> C), records history, unlocks s1 calling for Faculty B
  const rotRes = await jsonReq('/api/actions', {
    token: adminToken,
    body: { action: 'FACULTY_ROTATION_TRIGGER', payload: {} },
  });
  assert.equal(rotRes.status, 200);
  assert(rotRes.data.rotatedCount >= 2, `Expected >=2 rotated students, got ${rotRes.data.rotatedCount}`);

  const callS1ByB = await jsonReq('/api/calls/start', {
    token: tokB,
    body: { studentId: s1, contactUsed: 'PRIMARY' },
  });
  assert.equal(callS1ByB.status, 200, 'After rotation, Faculty B must be allowed to call rotated student s1');

  const admDelNote = await jsonReq('/api/actions', {
    token: adminToken,
    body: { action: 'FACULTY_NOTE_DELETE', payload: { noteId: createdNoteId } },
  });
  assert.equal(admDelNote.status, 200, 'Admin must be able to delete faculty note');

  console.log('✅ LIVE SERVER HTTP PHASE 3 E2E CHECKS PASSED');
}

async function main() {
  const liveUrl = process.env.PHASE3_LIVE_URL;
  if (liveUrl) {
    await runLiveServerHttpTests(liveUrl);
  } else {
    await runInMemoryTests();
  }
}

main().catch((err) => {
  console.error('❌ PHASE 3 TEST FAILED:', err);
  process.exit(1);
});
