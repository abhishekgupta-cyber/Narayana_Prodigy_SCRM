/**
 * Excel / CSV Ingestion, Deduplication & Export Engine
 * Narayana Prodigy Student Relation Call Management CRM
 */

import * as XLSX from 'xlsx';
import {
  AssignCallAnalyticsResult,
  AttendanceAggregation,
  AttendanceRecord,
  BatchAssignedAnalyticsResult,
  CallDisposition,
  CallHistoryEventRow,
  CallLog,
  Campaign,
  CampaignAllocationReport,
  CompleteCallingReportPayload,
  ConsolidatedStudentProfile,
  DailyCallActivityResult,
  DashboardDailyCallingReport,
  ExamResult,
  ExternalLead,
  FacultyNote,
  MentorAdmissionReport,
  MentorCallTrackingResult,
  PendingCallTrendResult,
  Student,
  UnifiedCallingReport,
  User,
} from '../types/crm';
import { formatISTDateTime, getTodayCalendarDate, istDay } from './antiCheat';
import { trackClientAudit } from './auditTracker';

function writeAuditedXLSXWorkbook(
  wb: XLSX.WorkBook,
  fileName: string,
  meta: {
    activityType: 'Download' | 'Report Generated';
    module: string;
    reportName: string;
    description: string;
    filtersUsed?: string;
    totalRecords?: number;
  },
  writeOpts?: XLSX.WritingOptions
): void {
  XLSX.writeFile(wb, fileName, writeOpts);
  let byteLen: number | undefined;
  try {
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    byteLen = out instanceof ArrayBuffer ? out.byteLength : out?.byteLength;
  } catch {}
  trackClientAudit({
    activityType: meta.activityType,
    module: meta.module,
    description: meta.description,
    fileName,
    fileType: 'Excel',
    fileSize: byteLen,
    reportName: meta.reportName,
    format: 'Excel',
    filtersUsed: meta.filtersUsed,
    totalRecords: meta.totalRecords,
    isReportDownload: meta.activityType === 'Report Generated',
  });
}

export interface IngestionResult<T> {
  successCount: number;
  updatedCount: number;
  duplicateCount: number;
  errorCount: number;
  errors: string[];
  records: T[];
}

/**
 * Normalizes strings for case-insensitive and whitespace-trimmed matching
 */
function normalizeKey(str: string | undefined): string {
  return (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanDigits(phone: string | undefined): string {
  return (phone || '').replace(/\D/g, '');
}

function normalizeHeaderKey(k: string | undefined): string {
  return String(k || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getFieldByAliases(row: Record<string, any>, aliases: string[]): any {
  for (const a of aliases) {
    if (Object.prototype.hasOwnProperty.call(row, a) && row[a] !== undefined && row[a] !== '') {
      return row[a];
    }
  }
  const normAliases = aliases.map(normalizeHeaderKey);
  const keys = Object.keys(row);
  for (const target of normAliases) {
    const matchedKey = keys.find((k) => normalizeHeaderKey(k) === target);
    if (matchedKey && row[matchedKey] !== undefined && row[matchedKey] !== '') {
      return row[matchedKey];
    }
  }
  return '';
}

export async function readWorkbookFromFile(file: File): Promise<XLSX.WorkBook> {
  const data = await file.arrayBuffer();
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    let text = new TextDecoder('utf-8').decode(data);
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('windows-1252').decode(data);
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return XLSX.read(text, { type: 'string' });
  }
  return XLSX.read(data, { type: 'array' });
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function parseFlexibleDateCell(raw: any): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw === 'number' && raw > 10000 && raw < 90000) {
    const excelDt = new Date(Date.UTC(1899, 11, 30 + Math.floor(raw)));
    return excelDt.toISOString().slice(0, 10);
  }
  const strDt = String(raw).trim();
  if (!strDt) return '';
  if (/^\d{5}$/.test(strDt)) {
    const num = Number(strDt);
    if (num > 10000 && num < 90000) {
      const excelDt = new Date(Date.UTC(1899, 11, 30 + num));
      return excelDt.toISOString().slice(0, 10);
    }
  }
  const isoPrefix = strDt.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoPrefix) {
    return `${isoPrefix[1]}-${isoPrefix[2].padStart(2, '0')}-${isoPrefix[3].padStart(2, '0')}`;
  }
  const dMonY = strDt.match(/^(\d{1,2})[-/\s]+([A-Za-z]{3,9})[-/\s]+(\d{2,4})$/);
  if (dMonY) {
    const mNum = MONTH_NAME_MAP[dMonY[2].toLowerCase()];
    if (mNum) {
      let yr = Number(dMonY[3]);
      if (dMonY[3].length === 2) yr = yr >= 50 ? 1900 + yr : 2000 + yr;
      return `${yr}-${String(mNum).padStart(2, '0')}-${dMonY[1].padStart(2, '0')}`;
    }
  }
  const dmy = strDt.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    let yr = Number(dmy[3]);
    if (dmy[3].length === 2) yr = yr >= 50 ? 1900 + yr : 2000 + yr;
    return `${yr}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsedDt = new Date(strDt);
  if (!isNaN(parsedDt.getTime())) {
    return istDay(parsedDt);
  }
  return strDt;
}

function formatAadhaarCell(raw: any): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw === 'number' && !Number.isNaN(raw)) {
    return String(Math.trunc(raw));
  }
  const s = String(raw).trim();
  if (/^\d+(\.\d+)?[eE][+-]?\d+$/.test(s)) {
    const num = Number(s);
    if (!Number.isNaN(num)) return String(Math.trunc(num));
  }
  return s;
}

export function normalizeMentorLookupName(raw: string | undefined): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(dr|prof|mr|mrs|ms|miss|shri|smt|sir|madam|maam|ma'am|mam)\.?\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchMentorUserByName(
  mentorName: string | undefined,
  users: User[]
): User | undefined {
  const cleaned = normalizeKey(mentorName);
  if (!cleaned || ['unassigned', 'unmapped', 'none', 'na', '-', '—'].includes(cleaned)) {
    return undefined;
  }
  const stripped = normalizeMentorLookupName(mentorName);
  const candidates = (users || []).filter((u) => (u.status || 'ACTIVE') !== 'INACTIVE');
  const pool = candidates.length > 0 ? candidates : users || [];

  const scoreRole = (u: User) => (u.role === 'MENTOR' ? 0 : u.role === 'FACULTY' ? 1 : 2);
  const sorted = [...pool].sort((a, b) => scoreRole(a) - scoreRole(b));

  const exact = sorted.find((u) => normalizeKey(u.name) === cleaned);
  if (exact) return exact;

  if (stripped) {
    const strippedMatch = sorted.find((u) => normalizeMentorLookupName(u.name) === stripped);
    if (strippedMatch) return strippedMatch;
  }
  return undefined;
}

/**
 * Parses Master Admission Sheet (23 standard attributes & legacy templates)
 * Handles Upsert by admission_no and Fuzzy Deduplication by [LOWER(user_name) + LOWER(father_name) + mobile]
 */
export async function parseMasterAdmissions(
  file: File,
  existingStudents: Student[],
  existingUsers: User[] = []
): Promise<IngestionResult<Student>> {
  const workbook = await readWorkbookFromFile(file);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  // Map of existing admission_no
  const existingByAdmission = new Map<string, Student>();
  // Map of composite keys: `${normalizeKey(name)}|${normalizeKey(father)}|${cleanDigits(mobile)}` -> Student
  const existingByComposite = new Map<string, Student>();

  existingStudents.forEach((s) => {
    existingByAdmission.set(s.admission_no.trim(), s);
    const compositeKey = `${normalizeKey(s.user_name)}|${normalizeKey(s.father_name)}|${cleanDigits(s.student_mobile)}`;
    existingByComposite.set(compositeKey, s);
  });

  const processedStudents: Student[] = [];
  const errors: string[] = [];
  let successCount = 0;
  let updatedCount = 0;
  let duplicateCount = 0;

  rows.forEach((row, index) => {
    const rowIdx = index + 2;
    const admission_no = String(
      getFieldByAliases(row, ['Admission Number', 'Admission No', 'admission_no', 'ADMISSION_NO', 'Adm No']) || ''
    ).trim();

    if (!admission_no) {
      errors.push(`Row ${rowIdx}: Missing required Admission Number. Skipped.`);
      return;
    }

    const academicYear = String(getFieldByAliases(row, ['Academic Year', 'academic_year']) || '2026-2027').trim();
    const userName = String(
      getFieldByAliases(row, ['User Name', 'Student Name', 'user_name', 'student_name', 'Name']) || ''
    ).trim();
    const fatherName = String(getFieldByAliases(row, ['Father Name', 'father_name']) || '').trim();
    const motherName = String(getFieldByAliases(row, ['Mother Name', 'mother_name']) || '').trim();
    const studentMobile = String(
      getFieldByAliases(row, ['Student Mobile', 'Mobile', 'student_mobile', 'Mobile No', 'Phone']) || ''
    ).trim();
    const whatsapp = String(
      getFieldByAliases(row, ['Whatsapp Number', 'WhatsApp', 'WhatsApp Number', 'whatsapp_number']) || studentMobile
    ).trim();
    const email = String(getFieldByAliases(row, ['Email', 'email', 'Email ID']) || '').trim();
    const gender = String(getFieldByAliases(row, ['Gender', 'gender']) || 'M').trim();
    const rawDob = getFieldByAliases(row, ['Date Of Birth', 'DOB', 'dob']);
    const dob = parseFlexibleDateCell(rawDob) || '2008-05-15';
    const category = String(getFieldByAliases(row, ['Category', 'category']) || 'General').trim();
    const aadhaarNumber = formatAadhaarCell(
      getFieldByAliases(row, ['Aadhaar Number', 'Aadhaar', 'Adhaar Number', 'aadhaar_number'])
    );
    const address = String(getFieldByAliases(row, ['Address', 'address']) || '').trim();
    const city = String(getFieldByAliases(row, ['City', 'city']) || '').trim();
    const stateName = String(getFieldByAliases(row, ['State Name', 'State', 'state_name']) || '').trim();
    const districtName = String(
      getFieldByAliases(row, ['District Name', 'District', 'district_name']) || city
    ).trim();
    const pinCode = String(getFieldByAliases(row, ['Pin Code', 'PIN', 'Pincode', 'pin_code']) || '').trim();

    const rawCourseName = String(
      getFieldByAliases(row, ['Course Name', 'course_name', 'Course', 'Program Name']) || ''
    ).trim();
    const courseType = String(getFieldByAliases(row, ['Course Type', 'course_type']) || '').trim();
    const courseGroup = String(getFieldByAliases(row, ['Course Group', 'course_group', 'Group']) || '').trim();
    const courseClass = String(getFieldByAliases(row, ['Course Class', 'Class', 'course_class']) || '').trim();
    const rawMentorName = String(
      getFieldByAliases(row, ['Mentor', 'Mentor Name', 'mentor_name', 'Assigned Mentor']) || ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    const isBlankMentorLabel =
      !rawMentorName || ['unassigned', 'unmapped', 'none', 'na', '-', '—'].includes(rawMentorName.toLowerCase());
    const cleanMentorName = isBlankMentorLabel ? '' : rawMentorName;
    const matchedMentorUser = cleanMentorName
      ? matchMentorUserByName(cleanMentorName, existingUsers)
      : undefined;

    const courseCategory = String(getFieldByAliases(row, ['Course Category', 'course_category']) || '').trim();
    const courseName = rawCourseName || courseGroup || 'General';
    const explicitBatch = String(
      getFieldByAliases(row, ['Batch', 'Batch Name', 'batch_name', 'Batch Code']) || ''
    ).trim();
    const batchName = explicitBatch || courseName;

    const rawPaymentDate = getFieldByAliases(row, [
      'Payment Date',
      'payment_date',
      'Admission Date',
      'admission_date',
    ]);
    const parsedPaymentDate = parseFlexibleDateCell(rawPaymentDate);
    const parsedAdmissionDate = parsedPaymentDate;

    const compositeKey = `${normalizeKey(userName)}|${normalizeKey(fatherName)}|${cleanDigits(studentMobile)}`;

    // 1. Primary Check: Exact Admission No match -> UPSERT
    if (existingByAdmission.has(admission_no)) {
      const prev = existingByAdmission.get(admission_no)!;
      const incomingBatch = explicitBatch || rawCourseName || prev.batch_name || batchName;
      const incomingCourse = courseName || prev.course_name;
      const hasManualTransfer = Array.isArray(prev.batch_history) && prev.batch_history.length > 0;
      const revertedFromManualBatch =
        hasManualTransfer &&
        prev.batch_history!.some((bh) => bh.fromBatch === incomingBatch) &&
        incomingBatch !== prev.batch_name;
      const latestTransfer = hasManualTransfer ? prev.batch_history![prev.batch_history!.length - 1] : undefined;
      const revertedFromManualCourse =
        revertedFromManualBatch &&
        Boolean(latestTransfer?.toCourse) &&
        Boolean(prev.course_name) &&
        (!courseName || prev.batch_history!.some((bh) => bh.fromCourse === courseName));

      const updated: Student = {
        ...prev,
        academic_year: academicYear || prev.academic_year,
        user_name: userName || prev.user_name,
        student_name: userName || prev.student_name || prev.user_name,
        father_name: fatherName || prev.father_name,
        mother_name: motherName || prev.mother_name,
        student_mobile: studentMobile || prev.student_mobile,
        whatsapp_number: whatsapp || prev.whatsapp_number,
        email: email || prev.email,
        gender: gender || prev.gender,
        dob: dob || prev.dob,
        category: category || prev.category,
        address: address || prev.address,
        city: city || prev.city,
        state_name: stateName || prev.state_name,
        district_name: districtName || prev.district_name,
        pin_code: pinCode || prev.pin_code,
        course_name: revertedFromManualCourse ? prev.course_name : incomingCourse,
        course_type: courseType || prev.course_type,
        course_group: courseGroup || prev.course_group,
        course_class: courseClass || prev.course_class,
        mentor_id: matchedMentorUser?.id || prev.mentor_id,
        mentor_name: cleanMentorName || prev.mentor_name,
        raw_mentor_name: cleanMentorName || prev.raw_mentor_name,
        course_category: courseCategory || prev.course_category,
        batch_name: revertedFromManualBatch ? prev.batch_name : incomingBatch,
        admission_date: parsedAdmissionDate || prev.admission_date,
        aadhaar_number: aadhaarNumber || prev.aadhaar_number,
        payment_date: parsedPaymentDate || prev.payment_date,
        updated_at: new Date().toISOString(),
      };
      processedStudents.push(updated);
      updatedCount++;
      return;
    }

    // 2. Fuzzy Duplicate Bucket: Novel admission_no but matching name + father + mobile
    let isPotentialDuplicate = false;
    let duplicateReason: string | undefined = undefined;
    let matchedAdmissionNo: string | undefined = undefined;

    if (existingByComposite.has(compositeKey)) {
      const matched = existingByComposite.get(compositeKey)!;
      isPotentialDuplicate = true;
      duplicateReason = `Matched Name, Father Name & Mobile with existing Admission No: ${matched.admission_no}`;
      matchedAdmissionNo = matched.admission_no;
      duplicateCount++;
    }

    const newStudent: Student = {
      admission_no,
      academic_year: academicYear,
      user_name: userName || 'Student',
      student_name: userName || 'Student',
      father_name: fatherName || 'Parent',
      mother_name: motherName,
      student_mobile: studentMobile,
      whatsapp_number: whatsapp,
      email,
      gender,
      dob,
      category: category || 'General',
      address,
      city,
      state_name: stateName,
      district_name: districtName,
      pin_code: pinCode,
      course_name: courseName,
      course_type: courseType,
      course_group: courseGroup,
      course_class: courseClass,
      mentor_id: matchedMentorUser?.id,
      mentor_name: cleanMentorName || undefined,
      raw_mentor_name: cleanMentorName || undefined,
      course_category: courseCategory,
      batch_name: batchName,
      admission_date: parsedAdmissionDate || getTodayCalendarDate(),
      aadhaar_number: aadhaarNumber,
      payment_date: parsedPaymentDate,
      is_potential_duplicate: isPotentialDuplicate,
      duplicate_reason: duplicateReason,
      duplicate_resolution: isPotentialDuplicate ? 'PENDING' : undefined,
      matched_admission_no: matchedAdmissionNo,
      enrollment_status: 'Confirmed',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      call_status_today: 'NEVER_CALLED',
    };

    processedStudents.push(newStudent);
    existingByAdmission.set(admission_no, newStudent);
    if (!isPotentialDuplicate) {
      existingByComposite.set(compositeKey, newStudent);
    }
    successCount++;
  });

  return {
    successCount,
    updatedCount,
    duplicateCount,
    errorCount: errors.length,
    errors,
    records: processedStudents,
  };
}

/**
 * Parses Subject-Wise Exam Results Sheet
 * Format: [admission_no, exam_name, exam_date, physics_marks, chemistry_marks, math_marks, biology_marks, total_marks, max_marks, rank]
 */
export async function parseExamResults(file: File): Promise<IngestionResult<ExamResult>> {
  const workbook = await readWorkbookFromFile(file);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const FIXED_EXAM_HEADERS = new Set([
    'sno', 'slno', 'srno', 'serialno',
    'admissionno', 'admissionnumber', 'admno', 'studentid',
    'studentname', 'username', 'name',
    'examname', 'examdate', 'testname', 'testdate', 'date',
    'totalmarks', 'total', 'maxmarks', 'maximummarks', 'rank', 'percentage', 'pct',
    'batch', 'batchname', 'course', 'coursename', 'coursegroup',
  ]);

  const records: ExamResult[] = [];
  const errors: string[] = [];
  let successCount = 0;

  rows.forEach((row, index) => {
    const rowIdx = index + 2;
    const admission_no = String(
      getFieldByAliases(row, ['Admission No', 'Admission Number', 'admission_no', 'Adm No', 'Student ID']) || ''
    ).trim();

    if (!admission_no) {
      errors.push(`Row ${rowIdx}: Missing Admission No. Skipped.`);
      return;
    }

    const examName = String(
      getFieldByAliases(row, ['Exam Name', 'exam_name', 'Test Name']) || 'Periodic Grand Test'
    ).trim();
    const rawDate = getFieldByAliases(row, ['Exam Date', 'exam_date', 'Test Date', 'Date']);
    const examDate = parseFlexibleDateCell(rawDate) || getTodayCalendarDate();

    const rowKeys = Object.keys(row);
    const subjectMarks: Record<string, number> = {};
    let calcTotal = 0;

    rowKeys.forEach((key) => {
      const normKey = normalizeHeaderKey(key);
      if (!normKey || FIXED_EXAM_HEADERS.has(normKey)) return;
      const valStr = String(row[key] ?? '').trim();
      if (valStr !== '' && valStr !== '-' && valStr.toUpperCase() !== 'N/A' && valStr.toUpperCase() !== 'AB') {
        const num = Number(valStr);
        if (!isNaN(num)) {
          subjectMarks[key.trim()] = num;
          calcTotal += num;
        }
      }
    });

    const rawMax = getFieldByAliases(row, ['Max Marks', 'Maximum Marks', 'max_marks']);
    const maxMarks = rawMax !== '' && !isNaN(Number(rawMax)) ? Number(rawMax) : 300;
    const rawTotal = getFieldByAliases(row, ['Total Marks', 'total_marks', 'Total']);
    const totalMarks =
      rawTotal !== '' && !isNaN(Number(rawTotal))
        ? Number(rawTotal)
        : Object.keys(subjectMarks).length > 0
        ? calcTotal
        : 0;
    const rawRank = getFieldByAliases(row, ['Rank', 'rank']);
    const rank = rawRank !== '' && !isNaN(Number(rawRank)) ? Number(rawRank) : undefined;
    const percentage = maxMarks > 0 ? Number(((totalMarks / maxMarks) * 100).toFixed(1)) : 0;

    const findSubScore = (aliases: string[]): number => {
      for (const [k, v] of Object.entries(subjectMarks)) {
        const nk = normalizeHeaderKey(k);
        if (aliases.some((a) => nk === a || nk === `${a}marks`)) return v;
      }
      return 0;
    };

    const physics = findSubScore(['physics', 'phy']);
    const chemistry = findSubScore(['chemistry', 'chem']);
    const math = findSubScore(['maths', 'math', 'mathematics']);
    const biology = findSubScore(['biology', 'bio']);

    records.push({
      id: `exam-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      student_id: admission_no,
      exam_name: examName,
      exam_date: examDate,
      subject_marks: subjectMarks,
      physics_marks: physics,
      chemistry_marks: chemistry,
      math_marks: math,
      biology_marks: biology,
      total_marks: totalMarks,
      max_marks: maxMarks,
      percentage,
      rank,
    });
    successCount++;
  });

  return {
    successCount,
    updatedCount: 0,
    duplicateCount: 0,
    errorCount: errors.length,
    errors,
    records,
  };
}

/**
 * Parses Subject & Time-Slot Attendance Sheet
 * Supports:
 * 1. Sample 6-col format: [Admission No, Date, Time Slot, Subject, Status, Faculty]
 * 2. Phase 2 8-col format: [admission_number, grade_name, meeting_title, joined_at, left_at, time_spent_in_seconds, time_spent_hms, subject_name]
 * 3. Matrix format: [Admission No, Subject, "DD-MMM|HH:MM-HH:MM", ...]
 */
export async function parseAttendance(file: File): Promise<IngestionResult<AttendanceRecord>> {
  const workbook = await readWorkbookFromFile(file);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  if (rows.length > 0) {
    const firstKeys = Object.keys(rows[0] || {});
    const hasFlatSignal = firstKeys.some((k) =>
      ['status', 'attendancestatus', 'joinedat', 'date', 'classdate', 'timeslot', 'timespentinseconds'].includes(
        normalizeHeaderKey(k)
      )
    );
    const hasMatrixColumns = firstKeys.some(
      (k) => k.includes('|') || /^\d{1,2}[-/\s][A-Za-z]{3}/i.test(k.trim())
    );
    if (!hasFlatSignal && hasMatrixColumns) {
      const matrixRecords = parseExcelAttendanceMatrix(rows);
      return {
        successCount: matrixRecords.length,
        updatedCount: 0,
        duplicateCount: 0,
        errorCount: 0,
        errors: [],
        records: matrixRecords,
      };
    }
  }

  const records: AttendanceRecord[] = [];
  const errors: string[] = [];
  let successCount = 0;

  rows.forEach((row, index) => {
    const rowIdx = index + 2;
    const admission_no = String(
      getFieldByAliases(row, ['admission_number', 'Admission Number', 'Admission No', 'admission_no', 'Adm No', 'Student ID']) || ''
    ).trim();

    if (!admission_no) {
      errors.push(`Row ${rowIdx}: Missing admission_number / Admission No. Skipped.`);
      return;
    }

    const gradeName = String(getFieldByAliases(row, ['grade_name', 'Grade Name', 'Batch', 'Course Name']) || '').trim();
    const meetingTitle = String(getFieldByAliases(row, ['meeting_title', 'Meeting Title', 'Class Name', 'Lecture']) || 'Live Class').trim();
    const joinedAt = String(getFieldByAliases(row, ['joined_at', 'Joined At', 'Date', 'Class Date']) || '').trim();
    const leftAt = String(getFieldByAliases(row, ['left_at', 'Left At']) || '').trim();
    const rawTimeSec = getFieldByAliases(row, ['time_spent_in_seconds', 'Time Spent In Seconds']);
    const timeSpentSec = rawTimeSec !== '' && !isNaN(Number(rawTimeSec)) ? Number(rawTimeSec) : 3600;
    const timeSpentHms = String(getFieldByAliases(row, ['time_spent_hms', 'Time Spent HMS']) || '01:00:00').trim();
    const subjectName = String(getFieldByAliases(row, ['subject_name', 'Subject Name', 'Subject']) || 'General').trim();
    const explicitSlot = String(getFieldByAliases(row, ['Time Slot', 'time_slot', 'Slot', 'Class Time']) || '').trim();
    const faculty = String(getFieldByAliases(row, ['Faculty', 'faculty', 'Teacher', 'Instructor']) || '').trim();
    const rawStatus = String(getFieldByAliases(row, ['Status', 'status', 'Attendance Status', 'Attendance']) || '')
      .trim()
      .toUpperCase();

    let status: 'P' | 'A' | 'L' = 'P';
    if (rawStatus.startsWith('A')) status = 'A';
    else if (rawStatus.startsWith('L') || rawStatus.startsWith('PARTIAL')) status = 'L';
    else if (rawStatus.startsWith('P')) status = 'P';
    else if (rawStatus !== '') {
      errors.push(`Row ${rowIdx}: Invalid attendance status "${rawStatus}" (use P, A, or L). Skipped.`);
      return;
    }

    const parsedDate =
      parseFlexibleDateCell(joinedAt.includes('T') ? joinedAt.split('T')[0] : joinedAt) ||
      getTodayCalendarDate();

    records.push({
      id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      student_id: admission_no,
      admission_number: admission_no,
      grade_name: gradeName,
      meeting_title: meetingTitle,
      joined_at: joinedAt || parsedDate,
      left_at: leftAt,
      time_spent_in_seconds: timeSpentSec,
      time_spent_hms: timeSpentHms,
      subject_name: subjectName,
      date: parsedDate,
      time_slot: explicitSlot || '09:00 AM - 10:30 AM',
      subject: subjectName,
      status,
      faculty: faculty || undefined,
    });
    successCount++;
  });

  return {
    successCount,
    updatedCount: 0,
    duplicateCount: 0,
    errorCount: errors.length,
    errors,
    records,
  };
}

/**
 * Dynamic Attendance Aggregation (Excel COUNTIF equivalent)
 * Calculates:
 * 1. Overall Percentage: (Total Present / Total Sessions) * 100
 * 2. Per-Subject Count: Present / Total (e.g. Physics: 18/20)
 * 3. Absenteeism Audit List
 */
export function aggregateAttendance(
  records: AttendanceRecord[],
  leaveRule: 'EXCLUDE' | 'COUNT_AS_ABSENT' | 'COUNT_AS_PRESENT' = 'EXCLUDE'
): AttendanceAggregation & {
  present: number;
  absent: number;
  leave: number;
  recorded: number;
  percentage: number;
} {
  if (!records || records.length === 0) {
    return {
      totalClasses: 0,
      presentClasses: 0,
      overallPercentage: 100,
      present: 0,
      absent: 0,
      leave: 0,
      recorded: 0,
      percentage: 100,
      subjectCounts: {},
      absenteeDetails: [],
    };
  }

  let totalClasses = 0;
  let presentClasses = 0;
  let leaveClasses = 0;
  let absentClasses = 0;
  const subjectMap: Record<string, { present: number; total: number; leave: number; absent: number }> = {};
  const absenteeDetails: AttendanceAggregation['absenteeDetails'] = [];

  records.forEach((r) => {
    totalClasses++;
    if (!subjectMap[r.subject]) {
      subjectMap[r.subject] = { present: 0, total: 0, leave: 0, absent: 0 };
    }
    subjectMap[r.subject].total++;

    if (r.status === 'P') {
      presentClasses++;
      subjectMap[r.subject].present++;
    } else if (r.status === 'L') {
      leaveClasses++;
      subjectMap[r.subject].leave++;
    } else if (r.status === 'A') {
      absentClasses++;
      subjectMap[r.subject].absent++;
      absenteeDetails.push({
        date: r.date,
        time_slot: r.time_slot,
        subject: r.subject,
        faculty: r.faculty,
      });
    }
  });

  const subjectCounts: AttendanceAggregation['subjectCounts'] = {};
  Object.keys(subjectMap).forEach((subj) => {
    const data = subjectMap[subj];
    subjectCounts[subj] = {
      present: data.present,
      total: data.total,
      percentage: data.total > 0 ? Math.round((data.present / data.total) * 100) : 100,
    };
  });

  // Per Section 1 D11: Attendance % = Present / (Present + Absent) * 100
  let effectiveDenominator = presentClasses + absentClasses;
  let effectiveNumerator = presentClasses;

  if (leaveRule === 'COUNT_AS_ABSENT') {
    effectiveDenominator = presentClasses + absentClasses + leaveClasses;
  } else if (leaveRule === 'COUNT_AS_PRESENT') {
    effectiveDenominator = presentClasses + absentClasses + leaveClasses;
    effectiveNumerator = presentClasses + leaveClasses;
  }

  const overallPct = effectiveDenominator > 0
    ? Number(((effectiveNumerator / effectiveDenominator) * 100).toFixed(1))
    : 100;

  return {
    totalClasses,
    presentClasses,
    overallPercentage: Math.round(overallPct),
    present: presentClasses,
    absent: absentClasses,
    leave: leaveClasses,
    recorded: effectiveDenominator,
    percentage: overallPct,
    subjectCounts,
    absenteeDetails,
  };
}

/**
 * Section 7.4 Matrix Attendance Parsing:
 * Supports Matrix headers: [Admission No, Subject, "DD-MMM|HH:MM-HH:MM", ...]
 * Infers year from academic session (e.g. '2026-27' -> months >= 4 take 2026, else 2027)
 * Ignores blank cells (never Absent per D11)
 * Parses P, A, L
 */
export function parseExcelAttendanceMatrix(
  rows: any[],
  batchId: string = 'batch-attendance',
  sessionName: string = '2026-27',
  existingStudents: Student[] = []
): AttendanceRecord[] {
  const records: AttendanceRecord[] = [];
  const startYear = parseInt(sessionName.split('-')[0]) || 2026;
  const endYear = startYear + 1;

  const monthMap: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };

  rows.forEach((row) => {
    const adm = String(row['Admission No'] || row['admission_no'] || '').trim();
    if (!adm) return;

    const defaultSubject = String(row['Subject'] || row['subject'] || 'Physics').trim();

    Object.keys(row).forEach((colHeader) => {
      const trimmedCol = colHeader.trim();
      const lowerCol = trimmedCol.toLowerCase();
      if (
        lowerCol === 'admission no' ||
        lowerCol === 'admission_no' ||
        lowerCol === 'student name' ||
        lowerCol === 'student_name' ||
        lowerCol === 'subject'
      ) {
        return;
      }

      const rawVal = String(row[colHeader] || '').trim().toUpperCase();
      // Per D11: Blank is NOT recorded, never absent
      if (!rawVal) return;

      let status: 'P' | 'A' | 'L' = 'P';
      if (rawVal.startsWith('A')) status = 'A';
      else if (rawVal.startsWith('L')) status = 'L';
      else if (rawVal.startsWith('P')) status = 'P';
      else return;

      let datePart = trimmedCol;
      let slotPart = '09:00 AM - 10:30 AM';
      let subject = defaultSubject;

      if (trimmedCol.includes('|')) {
        const parts = trimmedCol.split('|');
        datePart = parts[0].trim();
        slotPart = parts[1].trim();
      }

      let parsedDate = datePart;
      const dayMonthMatch = datePart.match(/^(\d{1,2})[-/ ]([A-Za-z]{3}|\d{1,2})([-/\d ]*)$/);
      if (dayMonthMatch) {
        const day = parseInt(dayMonthMatch[1]);
        const mStr = dayMonthMatch[2].toLowerCase();
        let month = monthMap[mStr] || parseInt(mStr);
        if (!month || month < 1 || month > 12) month = 11;

        let year = startYear;
        if (month < 4) {
          year = endYear;
        }
        parsedDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }

      records.push({
        id: `att-mat-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        student_id: adm,
        date: parsedDate,
        time_slot: slotPart,
        subject,
        status,
      });
    });
  });

  return records;
}

/**
 * Generates Downloadable Sample Templates (.xlsx)
 */
export function generateSampleTemplate(
  type: 'ADMISSIONS' | 'EXAMS' | 'ATTENDANCE' | 'LEADS' | 'INTERNAL_DATA' | 'STAFF'
): void {
  const wb = XLSX.utils.book_new();

  if (type === 'ADMISSIONS') {
    const sampleData = [
      {
        'Admission Number': 'NAR-2026-9001',
        'Academic Year': '2026-2027',
        'User Name': 'Aarav Reddy',
        'Father Name': 'Venkat Reddy',
        'Mother Name': 'Sunita Reddy',
        'Student Mobile': '9848022334',
        'Whatsapp Number': '9848022334',
        'Email': 'aarav.reddy@example.com',
        'Gender': 'Male',
        'Date Of Birth': '12-Apr-10',
        'Aadhaar Number': '652127001122',
        'Address': 'Flat 402, Srinivasa Towers, Madhapur',
        'City': 'Hyderabad',
        'State Name': 'TELANGANA',
        'District Name': 'RANGAREDDY',
        'Pin Code': '500081',
        'Course Name': 'IOQM Workshop',
        'Course Type': 'IIT',
        'Course Group': 'MPC',
        'Course Class': '11th Class',
        'Mentor': 'Abhishek Gupta sir',
        'Course Category': 'workshop',
        'Payment Date': '24-Apr-26',
      },
      {
        'Admission Number': 'NAR-2026-9002',
        'Academic Year': '2026-2027',
        'User Name': 'Sanya Verma',
        'Father Name': 'Rakesh Verma',
        'Mother Name': 'Meenakshi Verma',
        'Student Mobile': '9811055443',
        'Whatsapp Number': '9811055443',
        'Email': 'sanya.v@example.com',
        'Gender': 'Female',
        'Date Of Birth': '21-Sep-11',
        'Aadhaar Number': '470479003344',
        'Address': 'B-14, Sector 62',
        'City': 'Noida',
        'State Name': 'UTTAR PRADESH',
        'District Name': 'GAUTAM BUDDHA NAGAR',
        'Pin Code': '201301',
        'Course Name': 'nPrep NEET 2027',
        'Course Type': 'NEET',
        'Course Group': 'BPC',
        'Course Class': '11th Class',
        'Mentor': 'Akansha Yadav maam',
        'Course Category': 'n-Prep',
        'Payment Date': '28-Apr-26',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'Master Admissions');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_Admissions_Template.xlsx', {
      activityType: 'Download',
      module: 'Upload Center',
      reportName: 'Master Admissions Upload Template',
      description: 'Downloaded Master Admissions sample Excel template',
    });
  } else if (type === 'EXAMS') {
    const sampleData = [
      {
        'Admission No': 'NAR-2026-9001',
        'Exam Name': 'Grand Test 03 - Full Syllabus',
        'Exam Date': '2026-10-25',
        'Physics': 88,
        'Chemistry': 92,
        'Maths': 85,
        'Biology': 0,
        'Total Marks': 265,
        'Max Marks': 300,
        'Rank': 14,
      },
      {
        'Admission No': 'NAR-2026-9002',
        'Exam Name': 'NEET Major Mock 02',
        'Exam Date': '2026-10-25',
        'Physics': 165,
        'Chemistry': 170,
        'Maths': 0,
        'Biology': 345,
        'Total Marks': 680,
        'Max Marks': 720,
        'Rank': 8,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'Exam Results');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_Exam_Results_Template.xlsx', {
      activityType: 'Download',
      module: 'Upload Center',
      reportName: 'Exam Results Upload Template',
      description: 'Downloaded Exam Results sample Excel template',
    });
  } else if (type === 'LEADS') {
    const sampleData = [
      {
        'Student Name': 'Rohan Malhotra',
        'Mobile': '9876501234',
        'City': 'Jaipur',
        'Source': 'Scholarship Drive 2026',
        'Notes': 'Interested in JEE 2-Year Classroom',
      },
      {
        'Student Name': 'Ananya Joshi',
        'Mobile': '9829011223',
        'City': 'Udaipur',
        'Source': 'Website Inquiry',
        'Notes': 'Needs NEET Foundation brochure',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'External Leads');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_External_Leads_Template.xlsx', {
      activityType: 'Download',
      module: 'Upload Center',
      reportName: 'External Leads Upload Template',
      description: 'Downloaded External Leads sample Excel template',
    });
  } else if (type === 'INTERNAL_DATA') {
    const sampleData = [
      {
        'Student Name': 'Karthik Nair',
        'Mobile': '9849012345',
        'City': 'Hyderabad',
        'Source': 'Walk-in Enquiries Nov 2026',
        'Notes': 'Visited Madhapur Centre for JEE 2027 briefing',
      },
      {
        'Student Name': 'Meera Deshmukh',
        'Mobile': '9822056789',
        'City': 'Pune',
        'Source': 'Scholarship Test Shortlist',
        'Notes': 'Counselling desk referral',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'Internal Data');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_Internal_Data_Template.xlsx', {
      activityType: 'Download',
      module: 'Upload Center',
      reportName: 'Internal Data Upload Template',
      description: 'Downloaded Internal Data sample Excel template',
    });
  } else if (type === 'STAFF') {
    const sampleData = [
      {
        'Name': 'Rohit Yogi',
        'Email': 'rohit.yogi@narayanagroup.com',
        'Username': 'rohit.yogi',
        'Password': 'Mentor@2026',
        'Role': 'MENTOR',
        'Designation': 'Senior Academic Mentor',
        'Mobile Number': '9876543210',
        'Daily Call Goal': 60,
        'Force Password Reset': 'YES',
      },
      {
        'Name': 'Priya Sharma',
        'Email': 'priya.sharma@narayanagroup.com',
        'Username': 'priya.sharma',
        'Password': 'Faculty@2026',
        'Role': 'FACULTY',
        'Designation': 'Physics Faculty',
        'Mobile Number': '9876543211',
        'Daily Call Goal': 0,
        'Force Password Reset': 'YES',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'Staff Import');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_Staff_Upload_Template.xlsx', {
      activityType: 'Download',
      module: 'Users & Settings',
      reportName: 'Bulk Staff Upload Template',
      description: 'Downloaded Bulk Staff / Mentor Excel template',
    });
  } else {
    const sampleData = [
      {
        'Admission No': 'NAR-2026-9001',
        'Date': '2026-10-28',
        'Time Slot': '08:30 AM - 10:00 AM',
        'Subject': 'Physics',
        'Status': 'P',
        'Faculty': 'Dr. K. V. Rao',
      },
      {
        'Admission No': 'NAR-2026-9001',
        'Date': '2026-10-28',
        'Time Slot': '10:15 AM - 11:45 AM',
        'Subject': 'Chemistry',
        'Status': 'A',
        'Faculty': 'Prof. Ananya',
      },
      {
        'Admission No': 'NAR-2026-9002',
        'Date': '2026-10-28',
        'Time Slot': '08:30 AM - 10:00 AM',
        'Subject': 'Biology',
        'Status': 'P',
        'Faculty': 'Dr. N. Murthy',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    XLSX.utils.book_append_sheet(wb, ws, 'Attendance Sheet');
    writeAuditedXLSXWorkbook(wb, 'Narayana_Prodigy_Attendance_Template.xlsx', {
      activityType: 'Download',
      module: 'Upload Center',
      reportName: 'Attendance Upload Template',
      description: 'Downloaded Attendance sample Excel template',
    });
  }
}

export function exportCallingReportToExcel(
  calls: CallLog[],
  fileName?: string,
  events?: CallHistoryEventRow[]
): void {
  const wb = XLSX.utils.book_new();
  const rows =
    events && events.length > 0
      ? events.map((ev) => ({
          'Call Date (IST)': ev.date_ist,
          'Timestamp (IST)': formatISTDateTime(ev.timestamp_iso),
          'Mentor Name': ev.mentor_name,
          'Admission / Lead ID': ev.student_id,
          'Student / Lead Name': ev.entity_name,
          'Batch / Source': ev.batch_name,
          'Call Source': ev.call_source,
          'Outcome Status': ev.outcome_label,
          'Attempt #': ev.attempt_number,
          'Duration (sec)': ev.duration_seconds,
          'Latency Flag': ev.is_suspicious ? 'FLAGGED (<30s)' : 'Normal',
          'Remark': ev.remark_text,
          'Follow-up Date': ev.follow_up_date || '—',
        }))
      : calls.map((c) => ({
          'Call Date (IST)': c.calendar_date,
          'Mentor Name': c.mentor_name,
          'Admission No': c.student_id,
          'Outcome Status':
            c.disposition === 'CONNECTED'
              ? 'Completed / Contacted'
              : c.not_connected_reason
              ? `Not Connected - ${c.not_connected_reason}`
              : c.disposition === 'WRONG_NUMBER'
              ? 'Not Connected - Wrong Number'
              : 'Follow-up / Retry',
          'Duration (sec)': c.call_duration_sec,
          'Latency (sec)': c.latency_seconds,
          'Suspicious Flag': c.is_suspicious ? 'YES' : 'NO',
          'Campaign Outcome': c.campaign_outcome || '—',
          'Remark': c.remark,
          'Follow-up Date': c.follow_up_date || '—',
        }));
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Notice: 'No calls matched filter criteria' }]);
  XLSX.utils.book_append_sheet(wb, ws, 'Calling Report');
  const outName = fileName || `Narayana_Calling_Report_${getTodayCalendarDate()}`;
  const finalName = outName.endsWith('.xlsx') ? outName : `${outName}.xlsx`;
  writeAuditedXLSXWorkbook(wb, finalName, {
    activityType: 'Report Generated',
    module: 'Dashboard',
    reportName: 'Calling Activity Excel Report',
    description: `Generated Calling Activity Excel (${rows.length} rows)`,
    totalRecords: rows.length,
  });
}

/**
 * Exports Filtered Students and Call History to Excel (.xlsx)
 */
export function exportFilteredDataToExcel(
  students: Student[],
  callLogs: CallLog[],
  attendanceMap: Record<string, AttendanceAggregation>,
  latestExamsMap: Record<string, ExamResult>
): void {
  const exportRows = students.map((s) => {
    const att = attendanceMap[s.admission_no];
    const exam = latestExamsMap[s.admission_no];
    const lastCall = callLogs
      .filter((c) => c.student_id === s.admission_no)
      .sort((a, b) => new Date(b.call_date).getTime() - new Date(a.call_date).getTime())[0];

    return {
      'Admission No': s.admission_no,
      'Student Full Name': s.user_name,
      'Father Name': s.father_name,
      'Mobile Number': s.student_mobile,
      'WhatsApp Number': s.whatsapp_number,
      'Email': s.email,
      'Course Group': s.course_group,
      'Course Name': s.course_name,
      'Batch': s.batch_name,
      'Class': s.course_class,
      'Assigned Mentor': s.mentor_name || 'Unassigned',
      'Attendance %': att ? `${att.overallPercentage}%` : 'N/A',
      'Absent Classes': att ? att.absenteeDetails.length : 0,
      'Latest Exam': exam ? exam.exam_name : 'No Record',
      'Latest Exam Score': exam ? `${exam.total_marks}/${exam.max_marks} (${exam.percentage}%)` : 'N/A',
      'Latest Exam Rank': exam?.rank || 'N/A',
      'Call Status Today': s.call_status_today || 'NEVER_CALLED',
      'Last Call Date': lastCall ? lastCall.calendar_date : 'Never',
      'Last Disposition': lastCall ? lastCall.disposition : 'None',
      'Last Latency (sec)': lastCall ? lastCall.latency_seconds : 'N/A',
      'Suspicious Call Flag': lastCall?.is_suspicious ? 'YES (Flagged)' : 'Normal',
      'Active Follow-up Date': s.active_reminder_date || 'None',
      'City': s.city,
      'State': s.state_name,
    };
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(exportRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Student Call Audit Export');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  writeAuditedXLSXWorkbook(wb, `Narayana_CRM_Export_${timestamp}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Student Directory',
    reportName: 'Filtered Student & Call Audit Export',
    description: `Exported filtered Student Call Audit Excel (${exportRows.length} rows)`,
    totalRecords: exportRows.length,
  });
}

/**
 * Parses Raw External Promotional Leads (Permissive Column Matching)
 */
export async function parseExternalLeads(
  file: File,
  category: 'EXTERNAL_LEAD' | 'INTERNAL_DATA' = 'EXTERNAL_LEAD'
): Promise<IngestionResult<ExternalLead>> {
  const workbook = await readWorkbookFromFile(file);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const records: ExternalLead[] = [];
  const errors: string[] = [];
  let successCount = 0;
  let errorCount = 0;

  rows.forEach((row, idx) => {
    const rowKeys = Object.keys(row);
    const findLeadVal = (
      exactAliases: string[],
      fallbackSubstrings: string[],
      excludeSubstrings: string[] = []
    ): string => {
      const exactHit = getFieldByAliases(row, exactAliases);
      if (exactHit !== '') return String(exactHit).trim();

      for (const kw of fallbackSubstrings) {
        const matchedKey = rowKeys.find((k) => {
          const nk = normalizeHeaderKey(k);
          return nk.includes(kw) && !excludeSubstrings.some((ex) => nk.includes(ex));
        });
        if (matchedKey && String(row[matchedKey] ?? '').trim() !== '') {
          return String(row[matchedKey]).trim();
        }
      }
      return '';
    };

    const name =
      findLeadVal(
        ['Student Name', 'Lead Name', 'Full Name', 'Candidate Name', 'User Name', 'Name'],
        ['studentname', 'leadname', 'candidate', 'name'],
        ['father', 'mother', 'course', 'batch', 'school', 'state', 'district', 'mentor']
      ) || `Lead #${idx + 1}`;

    const rawMobile = findLeadVal(
      ['Mobile', 'Student Mobile', 'Mobile Number', 'Mobile No', 'Phone', 'Phone Number', 'WhatsApp', 'Whatsapp Number', 'Contact', 'Contact Number', 'Cell'],
      ['mobile', 'phone', 'whatsapp', 'cell', 'contact'],
      ['admission', 'serial', 'pin', 'aadhaar']
    );
    const mobile = cleanDigits(rawMobile);
    const city =
      findLeadVal(['City', 'Location', 'Town', 'District', 'District Name'], ['city', 'location', 'town', 'district']) ||
      'Not Specified';
    const notes = findLeadVal(['Notes', 'Remark', 'Remarks', 'Comment', 'Query'], ['notes', 'remark', 'comment', 'query']) || '';
    const defaultSource =
      category === 'INTERNAL_DATA' ? 'Internal Data List' : 'Uploaded Promotional List';
    const source =
      findLeadVal(['Source', 'Source List', 'Campaign', 'Channel', 'List', 'Course Name', 'Batch'], ['source', 'campaign', 'channel', 'list']) ||
      defaultSource;

    if (!mobile || mobile.length < 8) {
      errors.push(`Row #${idx + 2}: Missing or invalid mobile number '${rawMobile}'`);
      errorCount++;
      return;
    }

    records.push({
      id: `lead-${Date.now()}-${idx}-${Math.random().toString(36).slice(-4)}`,
      name,
      mobile,
      city,
      source_list: source,
      data_category: category,
      status: 'NEW',
      notes,
      created_at: new Date().toISOString(),
    });
    successCount++;
  });

  return {
    successCount,
    updatedCount: 0,
    duplicateCount: 0,
    errorCount,
    errors,
    records,
  };
}

/**
 * Unified Master Campaign Reports 1-Click Excel (.xlsx) Exporter
 */
export function exportCampaignReportToExcel(
  campaign: Campaign,
  assignments: { mentor_id: string; mentor_name?: string; completion_status: string }[],
  calls: CallLog[]
): void {
  const campCalls = calls.filter((c) => c.campaign_id === campaign.id);
  const totalAssigned = assignments.length;
  const completed = assignments.filter((a) => a.completion_status === 'COMPLETED').length;
  const connected = campCalls.filter((c) => c.disposition === 'CONNECTED').length;
  const busy = campCalls.filter((c) => c.disposition === 'BUSY').length;
  const callbacks = campCalls.filter((c) => c.disposition === 'CALLBACK_REQUESTED').length;
  const switchedOff = campCalls.filter((c) => c.disposition === 'SWITCHED_OFF').length;
  const noResponse = campCalls.filter((c) => c.disposition === 'RINGING_NO_RESPONSE').length;

  const mentorSet = new Set(assignments.map((a) => a.mentor_name || a.mentor_id));

  const summarySheetData = [
    {
      'Campaign Title': campaign.title,
      'Purpose / Tag': campaign.purpose,
      'Start Date': campaign.start_date,
      'Status': campaign.status,
      'Mentors Assigned Count': mentorSet.size,
      'Mentors Assigned': Array.from(mentorSet).join(', '),
      'Total Calls Assigned': totalAssigned,
      'Total Completed Calls': completed,
      'Connected Calls': connected,
      'Line Busy': busy,
      'Callback Requested': callbacks,
      'Switched Off / Not Reachable': switchedOff,
      'Ringing No Response': noResponse,
      'Connection Rate %': totalAssigned > 0 ? `${Math.round((connected / totalAssigned) * 100)}%` : '0%',
    },
  ];

  const detailSheetData = campCalls.map((c) => ({
    'Call ID': c.id,
    'Campaign Title': campaign.title,
    'Student ID': c.student_id,
    'Mentor Name': c.mentor_name,
    'Call Date': c.calendar_date,
    'Call Time': new Date(c.call_date).toLocaleTimeString(),
    'Disposition': c.disposition,
    'Latency Seconds': c.latency_seconds,
    'Is Suspicious Flag': c.is_suspicious ? 'YES' : 'NO',
    'Call Remark': c.remark,
    'Follow-up Date': c.follow_up_date || 'None',
  }));

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
  const wsDetail = XLSX.utils.json_to_sheet(detailSheetData);

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Campaign Summary');
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Detailed Call Logs');

  const cleanTitle = campaign.title.replace(/[^a-zA-Z0-9]/g, '_');
  writeAuditedXLSXWorkbook(wb, `Narayana_Campaign_${cleanTitle}_Report.xlsx`, {
    activityType: 'Report Generated',
    module: 'Campaigns',
    reportName: `Campaign Report (${campaign.title})`,
    description: `Generated Campaign Report Excel for "${campaign.title}"`,
    filtersUsed: `Campaign: ${campaign.title}`,
    totalRecords: campCalls.length,
  });
}

/**
 * Admission Performance & Weekly Reports 1-Click Excel Exporter
 */
export function exportAdmissionConversionReportToExcel(
  reportData: {
    mentorName: string;
    department: string;
    batchName: string;
    admissionsHandled: number;
    callsLogged: number;
    connectedCalls: number;
    conversionRate: string;
  }[],
  dateRangeLabel: string
): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    reportData.map((r) => ({
      'Date Range / Period': dateRangeLabel,
      'Mentor Caller Name': r.mentorName,
      'Department': r.department,
      'Batch / Program': r.batchName,
      'Admissions Handled / Enrolled': r.admissionsHandled,
      'Calls Logged': r.callsLogged,
      'Connected Calls': r.connectedCalls,
      'Conversion Rate %': r.conversionRate,
    }))
  );
  XLSX.utils.book_append_sheet(wb, ws, 'Admission Conversion');
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Admission_Conversion_Report_${dateRangeLabel.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Admission Conversion Report',
      description: `Generated Admission Conversion Excel (${dateRangeLabel})`,
      filtersUsed: dateRangeLabel,
      totalRecords: reportData.length,
    }
  );
}

/**
 * Report A: Admission Report Excel (.xlsx) (Section 11.A)
 */
export function exportAdmissionReportToExcel(data: {
  totalAdmissions: number;
  uniqueStudents: number;
  crossBatchCount: number;
  batchBreakdown: Record<string, number>;
  courseBreakdown: Record<string, number>;
  mentorBreakdown: Record<string, number>;
  studentsList: Student[];
  sessionName: string;
}): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary KPI & Breakdown
  const summaryRows = [
    { 'Metric': 'Academic Session', 'Value': data.sessionName },
    { 'Metric': 'Total Course Seats (Admissions)', 'Value': data.totalAdmissions },
    { 'Metric': 'Unique Individual Students', 'Value': data.uniqueStudents },
    { 'Metric': 'Cross-Batch Multi-Enrolled Students', 'Value': data.crossBatchCount },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Executive Summary');

  // Sheet 2: Flat Admissions List
  const detailRows = data.studentsList.map((s) => ({
    'Admission No': s.admission_no,
    'Student Name': s.user_name,
    'Father Name': s.father_name,
    'Mobile': s.student_mobile,
    'Course Name': s.course_name,
    'Batch Name': s.batch_name,
    'Class': s.course_class,
    'Mentor': s.mentor_name || 'Unassigned',
    'Cross Batch?': s.is_cross_batch_enrolled ? 'YES' : 'NO',
  }));
  const wsDetail = XLSX.utils.json_to_sheet(detailRows);
  XLSX.utils.book_append_sheet(wb, wsDetail, 'All Admissions');

  writeAuditedXLSXWorkbook(wb, `Narayana_Admission_Report_${data.sessionName}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Dashboard',
    reportName: 'Master Admission Report',
    description: `Generated Master Admission Report (${data.sessionName})`,
    filtersUsed: `Session ${data.sessionName}`,
    totalRecords: data.totalAdmissions,
  });
}

/**
 * Report C: Mentor Tracking Excel (.xlsx) (Section 11.C: Summary Sheet + Calls Sheet)
 */
export function exportMentorTrackingToExcel(data: {
  mentorName: string;
  designation: string;
  totalAssigned: number;
  completed: number;
  pending: number;
  suspiciousCount: number;
  calls: CallLog[];
}): void {
  const wb = XLSX.utils.book_new();

  const summary = [
    { 'Attribute': 'Mentor Name', 'Value': data.mentorName },
    { 'Attribute': 'Designation', 'Value': data.designation },
    { 'Attribute': 'Total Assigned Tasks', 'Value': data.totalAssigned },
    { 'Attribute': 'Completed Calls', 'Value': data.completed },
    { 'Attribute': 'Pending Calls', 'Value': data.pending },
    { 'Attribute': 'Total Calls Logged', 'Value': data.calls.length },
    { 'Attribute': 'Suspicious Submissions (<30s)', 'Value': data.suspiciousCount },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summary);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Mentor Summary');

  const callsData = data.calls.map((c) => ({
    'Call ID': c.id,
    'Student Admission No': c.student_id,
    'Call Date (IST)': c.call_date,
    'Time Initiated': c.call_initiated_at,
    'Disposition': c.disposition,
    'Duration (sec)': c.call_duration_sec,
    'Latency (sec)': c.latency_seconds,
    'Suspicious Submission': c.is_suspicious ? 'YES' : 'NO',
    'Campaign Outcome': c.campaign_outcome || 'N/A',
    'All Remarks': c.remark,
    'Scheduled Follow-up': c.follow_up_date ? `${c.follow_up_date} ${c.follow_up_time || ''}` : 'None',
  }));
  const wsCalls = XLSX.utils.json_to_sheet(callsData);
  XLSX.utils.book_append_sheet(wb, wsCalls, 'All Call Logs');

  const cleanName = data.mentorName.replace(/[^a-zA-Z0-9]/g, '_');
  writeAuditedXLSXWorkbook(wb, `Narayana_Mentor_Tracking_${cleanName}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Mentor Tracking',
    reportName: `Mentor Tracking (${data.mentorName})`,
    description: `Generated Mentor Tracking Excel for ${data.mentorName}`,
    filtersUsed: `Mentor: ${data.mentorName}`,
    totalRecords: data.calls.length,
  });
}

/**
 * Report D: Batch-Wise Call Audit Excel (.xlsx)
 * Sheet 1 (Student Summary): NO remarks column — only summary counts & mentors.
 * Sheet 2 (Detailed Call History): Full chronological call history & historical remarks.
 */
export function exportBatchAuditToExcel(data: {
  batchOrCampaign: string;
  totalStudents: number;
  auditRows: {
    student: Student;
    callsCount: number;
    attemptsCount: number;
    lastCallDate?: string;
    mentorsWhoCalled: string;
    calls: CallLog[];
    attemptEvents?: CallHistoryEventRow[];
  }[];
}): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Student Summary (strictly WITHOUT Remarks)
  const sheet1Data = data.auditRows.map((r) => ({
    'Admission No': r.student.admission_no,
    'Student Name': r.student.user_name,
    'Father Name': r.student.father_name,
    'Mobile': r.student.student_mobile,
    'Batch Name': r.student.batch_name,
    'Total Calls': r.callsCount,
    'Total Attempts': r.attemptsCount,
    'Last Call Date': r.lastCallDate || r.calls[0]?.calendar_date || 'Never',
    'Mentors Who Called': r.mentorsWhoCalled || 'None (0 calls)',
  }));
  const ws1 = XLSX.utils.json_to_sheet(
    sheet1Data.length > 0 ? sheet1Data : [{ Notice: 'No students matched selected filter' }]
  );
  XLSX.utils.book_append_sheet(wb, ws1, 'Student Summary');

  // Sheet 2: Detailed Call History (chronological historical remarks preserved)
  const allEvents: any[] = [];
  data.auditRows.forEach((r) => {
    if (r.attemptEvents && r.attemptEvents.length > 0) {
      r.attemptEvents.forEach((ev) => {
        allEvents.push({
          'Admission No': r.student.admission_no,
          'Student Name': r.student.user_name,
          'Batch Name': r.student.batch_name,
          'Mentor': ev.mentor_name,
          'Call Date (IST)': ev.date_ist,
          'Timestamp': formatISTDateTime(ev.timestamp_iso),
          'Attempt #': ev.attempt_number,
          'Outcome Status': ev.outcome_label,
          'Duration (sec)': ev.duration_seconds,
          'Remark': ev.remark_text,
          'Follow-up Date': ev.follow_up_date || '—',
        });
      });
    } else {
      r.calls.forEach((c) => {
        allEvents.push({
          'Admission No': r.student.admission_no,
          'Student Name': r.student.user_name,
          'Batch Name': r.student.batch_name,
          'Mentor': c.mentor_name,
          'Call Date (IST)': c.calendar_date,
          'Timestamp': formatISTDateTime(c.last_submitted_at || c.call_initiated_at),
          'Attempt #': c.attempts?.length || 1,
          'Outcome Status':
            c.disposition === 'CONNECTED'
              ? 'Completed / Contacted'
              : c.not_connected_reason
              ? `Not Connected - ${c.not_connected_reason}`
              : c.disposition === 'WRONG_NUMBER'
              ? 'Not Connected - Wrong Number'
              : 'Follow-up / Retry',
          'Duration (sec)': c.call_duration_sec,
          'Remark': c.remark,
          'Follow-up Date': c.follow_up_date || '—',
        });
      });
    }
  });
  const ws2 = XLSX.utils.json_to_sheet(
    allEvents.length > 0 ? allEvents : [{ Notice: 'No calls logged for this selection' }]
  );
  XLSX.utils.book_append_sheet(wb, ws2, 'Detailed Call History');

  const cleanName = data.batchOrCampaign.replace(/[^a-zA-Z0-9]/g, '_');
  writeAuditedXLSXWorkbook(wb, `Narayana_Batch_Call_Audit_${cleanName}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Dashboard',
    reportName: 'Batch Call Audit Report',
    description: `Generated Batch Call Audit Excel (${data.batchOrCampaign})`,
    filtersUsed: data.batchOrCampaign,
    totalRecords: data.totalStudents,
  });
}

/**
 * Mentor Tracking -> Section A: Admission Report Excel (.xlsx)
 */
export function exportMentorAdmissionReportToExcel(
  rep: MentorAdmissionReport,
  sessionName: string
): void {
  const wb = XLSX.utils.book_new();
  const summaryRows = [
    { Metric: 'Academic Session', Value: sessionName },
    { Metric: 'Selected Mentor Filter', Value: rep.mentorLabel },
    { Metric: 'Selected Batch Filter', Value: rep.batch },
    { Metric: 'Total Admissions', Value: rep.totalAdmissions },
    { Metric: 'Unique Students', Value: rep.uniqueStudents },
    { Metric: 'Cross-Batch Enrollees', Value: rep.crossBatchCount },
    { Metric: 'Session Mapped Records', Value: rep.mappedCount },
    { Metric: 'Session Unmapped Records (Isolated)', Value: rep.unmappedCount },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const batchRows = rep.batchBreakdown.map((b) => ({
    'Batch Name': b.batchName,
    'Admissions Count': b.count,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(batchRows.length > 0 ? batchRows : [{ Notice: 'No batches' }]),
    'Batch Breakdown'
  );

  const studentRows = rep.students.map((s) => ({
    'Admission No': s.admission_no,
    'Student Name': s.user_name,
    'Father Name': s.father_name,
    'Mobile': s.student_mobile,
    'Course Name': s.course_name,
    'Batch Name': s.batch_name,
    'Admission Date': s.admission_date || (s.created_at ? istDay(s.created_at) : '—'),
    'Assigned Mentor': s.mentor_name || 'Unmapped / No Reliable Mentor',
    'Cross-Batch': s.is_cross_batch_enrolled ? 'YES' : 'NO',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(studentRows.length > 0 ? studentRows : [{ Notice: 'No students matched filter' }]),
    'Admissions Detail'
  );

  const cleanLabel = rep.mentorLabel.replace(/[^a-zA-Z0-9]/g, '_');
  writeAuditedXLSXWorkbook(wb, `Narayana_Mentor_Admission_${cleanLabel}_${sessionName}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Mentor Tracking',
    reportName: 'Mentor Admission Report',
    description: `Generated Mentor Admission Excel (${rep.mentorLabel})`,
    filtersUsed: `Mentor: ${rep.mentorLabel} · Batch: ${rep.batch}`,
    totalRecords: rep.totalAdmissions,
  });
}

/**
 * Mentor Tracking -> Section B: Calling Report Excel (.xlsx)
 */
export function exportMentorCallingReportToExcel(
  rep: UnifiedCallingReport,
  mentorLabel: string
): void {
  const wb = XLSX.utils.book_new();
  const summaryRows = [
    { Metric: 'Mentor Filter', Value: mentorLabel },
    { Metric: 'Batch Filter', Value: rep.batch },
    { Metric: 'From Date (IST)', Value: rep.fromDate || 'All Dates' },
    { Metric: 'To Date (IST)', Value: rep.toDate || 'All Dates' },
    { Metric: 'Remark Filter', Value: rep.remarkQuery || 'All Remarks' },
    { Metric: 'Total Assigned', Value: rep.totalAssigned },
    { Metric: 'Completed Tasks', Value: rep.completed },
    { Metric: 'Pending Tasks', Value: rep.pending },
    { Metric: 'Total Call Attempts', Value: rep.totalAttempts },
    { Metric: 'Unique Students/Leads Contacted', Value: rep.uniqueStudentsContacted },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const remarkSummaryRows = rep.remarkGroups.map((g) => ({
    'Common Remark': g.displayRemark,
    'Call Count': g.count,
    'Share %': `${g.percentage}%`,
    'Latest Date (IST)': g.latestDateIST,
    'Mentors Involved': g.mentorsCount,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(remarkSummaryRows.length > 0 ? remarkSummaryRows : [{ Notice: 'No remarks recorded' }]),
    'Remark Grouping'
  );

  const historyRows = rep.events.map((ev) => ({
    'Date (IST)': ev.date_ist,
    'Timestamp (IST)': formatISTDateTime(ev.timestamp_iso),
    'Student / Lead': ev.entity_name,
    'Adm / Lead ID': ev.student_id,
    'Batch / Source': ev.batch_name,
    'Call Source': ev.call_source,
    'Mentor': ev.mentor_name,
    'Outcome Status': ev.outcome_label,
    'Remark': ev.remark_text,
    'Duration (sec)': ev.duration_seconds,
    'Attempt #': ev.attempt_number,
    'Latency Flag': ev.is_suspicious ? 'Flagged (<30s)' : 'Normal',
    'Follow-up Date': ev.follow_up_date || '—',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(historyRows.length > 0 ? historyRows : [{ Notice: 'No call events found' }]),
    'Date-Wise Call History'
  );

  const cleanLabel = mentorLabel.replace(/[^a-zA-Z0-9]/g, '_');
  writeAuditedXLSXWorkbook(wb, `Narayana_Mentor_Calling_${cleanLabel}_${getTodayCalendarDate()}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Mentor Tracking',
    reportName: 'Mentor Calling Report',
    description: `Generated Mentor Calling Excel (${mentorLabel})`,
    filtersUsed: `Mentor: ${mentorLabel} · Batch: ${rep.batch}`,
    totalRecords: rep.events.length,
  });
}

/**
 * Dashboard Daily Calling Report Excel (.xlsx)
 */
export function exportDashboardDailyCallingToExcel(rep: DashboardDailyCallingReport): void {
  const wb = XLSX.utils.book_new();
  const kpis = [
    { Metric: 'From Date (IST)', Value: rep.fromDate },
    { Metric: 'To Date (IST)', Value: rep.toDate },
    { Metric: 'Calls Assigned', Value: rep.callsAssignedCount },
    { Metric: 'Calls Completed', Value: rep.callsCompletedCount },
    { Metric: 'Calls Pending (Incl. Carried Forward)', Value: rep.callsPendingCount },
    { Metric: 'Total Call Attempts', Value: rep.totalCallAttempts },
    { Metric: 'Unique Students/Leads Contacted', Value: rep.uniqueContactedCount },
    { Metric: 'Prior Pending Carried Forward', Value: rep.carryForwardPending.totalPriorPending },
    { Metric: 'Prior Pending Resolved In Range', Value: rep.carryForwardPending.resolvedInRangeCount },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(kpis), 'Daily KPIs');

  const mentorRows = rep.dailyMentorCallingCount.map((m) => ({
    'Mentor Name': m.mentorName,
    'Designation': m.designation,
    'Daily Goal': m.dailyGoal,
    'Batch Calls': m.batchCalls,
    'Campaign Calls': m.campaignCalls,
    'External Lead Calls': m.externalLeadCalls,
    'Voluntary Calls': m.voluntaryCalls,
    'Unique Contacted': m.uniqueContacted,
    'Total Attempts': m.totalAttempts,
    'Completed Tasks': m.completedTasks,
    'Pending Tasks': m.pendingTasks,
    'Last Call (IST)': m.lastCallTimeIST,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(mentorRows.length > 0 ? mentorRows : [{ Notice: 'No staff records' }]),
    'Daily Mentor Calling'
  );

  if (rep.hasBatchCallAssignments) {
    const batchRows = rep.batchCallingStats.map((b) => ({
      'Batch Name': b.batchName,
      'Total Students': b.totalStudentsInBatch,
      'Calls Assigned': b.callsAssigned,
      'Assigned Mentors': b.assignedMentors,
      'Completed': b.completed,
      'Pending': b.pending,
      'Total Attempts': b.attempts,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(batchRows), 'Batch Calling Performance');
  }

  if (rep.carryForwardPending.items.length > 0) {
    const carryRows = rep.carryForwardPending.items.map((c) => ({
      'Type': c.entityType,
      'Student / Lead': c.targetName,
      'Adm / Lead ID': c.targetId,
      'Batch / Source': c.batchOrSource,
      'Assigned Date': c.assignedDate,
      'Assigned Mentor': c.mentorName,
      'Campaign': c.campaignTitle || '—',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(carryRows), 'Carried-Forward Pending');
  }

  writeAuditedXLSXWorkbook(wb, `Narayana_Daily_Calling_${rep.fromDate}_to_${rep.toDate}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Dashboard',
    reportName: 'Daily Calling Report',
    description: `Generated Daily Calling Excel (${rep.fromDate} to ${rep.toDate})`,
    filtersUsed: `${rep.fromDate} to ${rep.toDate}`,
    totalRecords: rep.totalCallAttempts,
  });
}

/**
 * Campaign Mentor-Wise Allocation & Remark Report Excel (.xlsx)
 */
export function exportCampaignAllocationReportToExcel(
  rep: CampaignAllocationReport,
  filtersLabel?: {
    campaignTitle?: string;
    mentorName?: string;
    batch?: string;
    fromDate?: string;
    toDate?: string;
    remark?: string;
  }
): void {
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    { Metric: 'Campaign', Value: filtersLabel?.campaignTitle || 'All Active Campaigns' },
    { Metric: 'Mentor / User', Value: filtersLabel?.mentorName || 'All Staff' },
    { Metric: 'Batch', Value: filtersLabel?.batch || 'ALL' },
    { Metric: 'From Date (IST)', Value: filtersLabel?.fromDate || 'All' },
    { Metric: 'To Date (IST)', Value: filtersLabel?.toDate || 'All' },
    { Metric: 'Remark Filter', Value: filtersLabel?.remark || 'All Remarks' },
    { Metric: 'Total Assigned Calls', Value: rep.totalAssigned },
    { Metric: 'Completed Calls', Value: rep.totalCompleted },
    { Metric: 'Pending Calls', Value: rep.totalPending },
    { Metric: 'Total Call Attempts', Value: rep.totalAttempts },
    { Metric: 'Unique Students Contacted', Value: rep.uniqueStudentsContacted },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const mentorRows = rep.mentorBreakdown.map((m) => ({
    'Mentor / User Name': m.mentorName,
    'Assigned Calls': m.assigned,
    'Completed': m.completed,
    'Pending': m.pending,
    'Unique Contacted': m.uniqueStudents,
    'Total Attempts': m.attempts,
    'Last Call Date (IST)': m.lastCallDate || '—',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(mentorRows.length > 0 ? mentorRows : [{ Notice: 'No mentor allocations found' }]),
    'Mentor Breakdown'
  );

  const remarkRows = rep.remarkGroups.map((g) => ({
    'Actual Call Remark': g.displayRemark,
    'Count': g.count,
    'Share %': `${g.percentage}%`,
    'Mentors Count': g.mentorsCount,
    'Latest Date (IST)': g.latestDateIST,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(remarkRows.length > 0 ? remarkRows : [{ Notice: 'No remarks recorded' }]),
    'Remark Grouping'
  );

  const studentRows = rep.records.map((r) => ({
    'Admission No': r.studentId,
    'Student Name': r.studentName,
    'Father Name': r.fatherName,
    'Batch': r.batchName,
    'Mobile': r.mobile,
    'Campaign': r.campaignTitle,
    'Assigned Mentor': r.mentorName,
    'Assigned Date (IST)': r.assignedDate,
    'Completion Status': r.completionStatus,
    'Attempts': r.attemptsCount,
    'Latest Call Date (IST)': r.latestCallDate || '—',
    'Actual Call Remark': r.latestRemark || '—',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(studentRows.length > 0 ? studentRows : [{ Notice: 'No allocations matched filter' }]),
    'Allocated Students'
  );

  writeAuditedXLSXWorkbook(wb, `Narayana_Campaign_Allocation_${getTodayCalendarDate()}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Campaigns',
    reportName: 'Campaign Mentor Allocation Report',
    description: 'Generated Campaign Allocation & Remark Excel',
    filtersUsed: filtersLabel?.campaignTitle || 'All Campaigns',
    totalRecords: rep.totalAssigned,
  });
}

/**
 * Cross-Batch Enrollees 1-Click Excel (.xlsx) (Section 8: 3 Sheets)
 */
export function exportCrossBatchEnrolleesToExcel(
  crossBatchStudents: Student[],
  singleCourseStudents: Student[],
  sessionName: string
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary KPI
  const uniqueCross = new Set(crossBatchStudents.map((s) => s.cross_batch_group_key)).size;
  const summary = [
    { 'Metric': 'Academic Session', 'Value': sessionName },
    { 'Metric': 'Unique Cross-Batch Students (2+ Courses)', 'Value': uniqueCross },
    { 'Metric': 'Total Cross-Batch Enrolled Seats', 'Value': crossBatchStudents.length },
    { 'Metric': 'Single-Course Students', 'Value': singleCourseStudents.length },
    { 'Metric': 'Total Course Seats', 'Value': crossBatchStudents.length + singleCourseStudents.length },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summary);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // Sheet 2: Grouped Cross-Batch Students
  const groupedMap = new Map<string, Student[]>();
  crossBatchStudents.forEach((s) => {
    const key = s.cross_batch_group_key || s.admission_no;
    if (!groupedMap.has(key)) groupedMap.set(key, []);
    groupedMap.get(key)!.push(s);
  });

  const groupedRows: any[] = [];
  groupedMap.forEach((list) => {
    const first = list[0];
    const adms = list.map((x) => x.admission_no).join(', ');
    const batches = list.map((x) => `${x.batch_name || x.course_name} (#${x.admission_no})`).join(' | ');
    groupedRows.push({
      'Student Name': first.user_name,
      'Father Name': first.father_name,
      'Mobile': first.student_mobile,
      'Number of Courses': list.length,
      'Admission Numbers': adms,
      'Courses & Batches': batches,
    });
  });
  const wsGrouped = XLSX.utils.json_to_sheet(groupedRows);
  XLSX.utils.book_append_sheet(wb, wsGrouped, 'Cross-Batch Students');

  // Sheet 3: Flat list of all admissions
  const flatRows = crossBatchStudents.map((s) => ({
    'Admission No': s.admission_no,
    'Student Name': s.user_name,
    'Father Name': s.father_name,
    'Mobile': s.student_mobile,
    'Course Name': s.course_name,
    'Batch Name': s.batch_name,
    'Mentor': s.mentor_name || 'Unassigned',
  }));
  const wsFlat = XLSX.utils.json_to_sheet(flatRows);
  XLSX.utils.book_append_sheet(wb, wsFlat, 'All Cross-Batch Seats');

  writeAuditedXLSXWorkbook(wb, `Narayana_Cross_Batch_Enrollees_${sessionName}.xlsx`, {
    activityType: 'Report Generated',
    module: 'Cross-Batch',
    reportName: 'Cross-Batch Enrollees Report',
    description: `Generated Cross-Batch Enrollees Excel (${sessionName})`,
    filtersUsed: `Session ${sessionName}`,
    totalRecords: crossBatchStudents.length,
  });
}

// ============================================================================
// CALLING ANALYTICS DASHBOARD ENTERPRISE XLSX BUILDERS & EXPORTERS
// ============================================================================

export interface FormattedSheetSpec {
  name: string;
  rows: (string | number | boolean | null | undefined)[][];
  /** Optional 0-based column index -> SheetJS number format (e.g. '0%') */
  colFormats?: Record<number, string>;
}

/**
 * Creates a formatted SheetJS workbook with:
 * - Frozen top header row (!freeze + !views)
 * - AutoFilter across header + data (!autofilter)
 * - Auto-fitted column widths (!cols)
 * - Native numeric & percentage formatting where specified
 */
export function createFormattedXLSXWorkbook(sheets: FormattedSheetSpec[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  sheets.forEach((sh) => {
    const safeRows = sh.rows.length > 0 ? sh.rows : [['Notice'], ['No records matching filter criteria']];
    const ws = XLSX.utils.aoa_to_sheet(safeRows);

    const maxCols = Math.max(1, ...safeRows.map((r) => r.length));
    const maxRows = safeRows.length;

    // Freeze top header row
    ws['!freeze'] = { xSplit: 0, ySplit: 1 };
    ws['!views'] = [{ state: 'frozen', ySplit: 1 }];

    // AutoFilter when there is at least 1 data row
    if (maxRows > 1) {
      ws['!autofilter'] = {
        ref: XLSX.utils.encode_range({
          s: { r: 0, c: 0 },
          e: { r: maxRows - 1, c: maxCols - 1 },
        }),
      };
    }

    // Apply explicit number/percentage formats to data rows
    if (sh.colFormats) {
      Object.entries(sh.colFormats).forEach(([colIdxStr, fmt]) => {
        const colIdx = Number(colIdxStr);
        for (let r = 1; r < maxRows; r++) {
          const addr = XLSX.utils.encode_cell({ r, c: colIdx });
          const cell = ws[addr];
          if (cell && typeof cell.v === 'number') {
            cell.t = 'n';
            cell.z = fmt;
          }
        }
      });
    }

    // Auto column widths (min 14, max 42)
    const headerRow = safeRows[0] || [];
    ws['!cols'] = Array.from({ length: maxCols }, (_, colIdx) => {
      const headerLen = String(headerRow[colIdx] ?? '').length + 4;
      const sampleLen = Math.max(
        0,
        ...safeRows.slice(1, 100).map((row) => String(row[colIdx] ?? '').length + 3)
      );
      return { wch: Math.min(42, Math.max(14, headerLen, sampleLen)) };
    });

    // Ensure unique <=31 char sheet name
    let cleanName = (sh.name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
    if (usedNames.has(cleanName)) {
      cleanName = `${cleanName.slice(0, 27)}_${usedNames.size + 1}`;
    }
    usedNames.add(cleanName);

    XLSX.utils.book_append_sheet(wb, ws, cleanName);
  });

  return wb;
}

export function exportFormattedXLSXWorkbook(sheets: FormattedSheetSpec[], fileName: string): void {
  const wb = createFormattedXLSXWorkbook(sheets);
  const outName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  writeAuditedXLSXWorkbook(
    wb,
    outName,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: outName.replace(/\.xlsx$/i, ''),
      description: `Generated formatted Excel export "${outName}"`,
    },
    { compression: true }
  );
}

function buildAssignSummaryRows(data: AssignCallAnalyticsResult, groupBySource: boolean): (string | number)[][] {
  if (!groupBySource) {
    return [
      ['Mentor Name', 'Assigned', 'Done', 'Pending', 'Completion Ratio'],
      ...data.mentorSummary.map((m) => [
        m.mentorName,
        m.assigned,
        m.done,
        m.pending,
        m.assigned > 0 ? m.done / m.assigned : 0,
      ]),
    ];
  }

  // Group by (Mentor Name, Call Source, Source Record Name) for Complete Report Sheet 1
  const grouped = new Map<
    string,
    { mentorName: string; callSource: string; sourceRecordName: string; assigned: number; done: number; pending: number }
  >();
  data.studentDetails.forEach((row) => {
    const key = `${row.mentorId}::${row.callSource}::${row.sourceRecordName}`;
    let g = grouped.get(key);
    if (!g) {
      g = {
        mentorName: row.mentorName,
        callSource: row.callSource,
        sourceRecordName: row.sourceRecordName,
        assigned: 0,
        done: 0,
        pending: 0,
      };
      grouped.set(key, g);
    }
    g.assigned += 1;
    if (row.callStatus === 'Done') g.done += 1;
    else g.pending += 1;
  });

  const rows = Array.from(grouped.values()).sort(
    (a, b) => b.assigned - a.assigned || a.mentorName.localeCompare(b.mentorName)
  );

  return [
    ['Mentor Name', 'Call Source', 'Source Record Name', 'Assigned', 'Done', 'Pending', 'Completion Ratio'],
    ...rows.map((g) => [
      g.mentorName,
      g.callSource,
      g.sourceRecordName,
      g.assigned,
      g.done,
      g.pending,
      g.assigned > 0 ? g.done / g.assigned : 0,
    ]),
  ];
}

function buildAssignStudentsRows(data: AssignCallAnalyticsResult): (string | number)[][] {
  // Strictly NO Remark column!
  return [
    [
      'Assignment Date',
      'Call Source',
      'Source Record Name',
      'Batch Name',
      'Campaign Name',
      'Internal Data Name',
      'External Lead Name',
      'Mentor Name',
      'Student ID',
      'Student Name',
      'Phone',
      'Call Status',
      'Attempts',
    ],
    ...data.studentDetails.map((r) => [
      r.assignmentDate,
      r.callSource,
      r.sourceRecordName,
      r.callSource === 'Batch' ? r.batchName : '',
      r.callSource === 'Campaign' ? r.campaignName || r.sourceRecordName : '',
      r.callSource === 'Internal Data' ? r.internalDataName || r.sourceRecordName : '',
      r.callSource === 'External Lead' ? r.externalLeadName || r.sourceRecordName : '',
      r.mentorName,
      r.studentId,
      r.studentName,
      r.phone,
      r.callStatus,
      r.attempts,
    ]),
  ];
}

export function buildAssignCallWorkbook(data: AssignCallAnalyticsResult): XLSX.WorkBook {
  return createFormattedXLSXWorkbook([
    {
      name: 'Assign Summary',
      rows: buildAssignSummaryRows(data, false),
      colFormats: { 4: '0%' },
    },
    {
      name: 'Assign Students',
      rows: buildAssignStudentsRows(data),
    },
  ]);
}

export function exportAssignCallXLSX(data: AssignCallAnalyticsResult): void {
  const wb = buildAssignCallWorkbook(data);
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Assign_Call_${data.fromDate}_to_${data.toDate}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Assign Call Analytics Report',
      description: `Generated Assign Call Analytics Excel (${data.fromDate} to ${data.toDate})`,
      filtersUsed: `${data.fromDate} to ${data.toDate}`,
      totalRecords: data.studentDetails.length,
    },
    { compression: true }
  );
}

function buildBatchSheets(data: BatchAssignedAnalyticsResult): FormattedSheetSpec[] {
  const summaryRows: (string | number)[][] = [
    ['Batch Name', 'Students', 'Assigned', 'Done', 'Pending', 'Attempts'],
    ...data.batchSummary.map((b) => [
      b.batchName,
      b.studentsCount,
      b.assigned,
      b.done,
      b.pending,
      b.attempts,
    ]),
  ];

  const mentorRows: (string | number)[][] = [
    ['Batch Name', 'Mentor Name', 'Assigned', 'Done', 'Pending', 'Attempts'],
    ...data.allBatchMentors.map((m) => [
      m.batchName,
      m.mentorName,
      m.assigned,
      m.done,
      m.pending,
      m.attempts,
    ]),
  ];

  const historyRows: (string | number)[][] = [
    ['Assignment Date', 'Batch', 'Mentor Name', 'Assigned', 'Done', 'Pending', 'Attempts', 'Total Student', 'Status'],
    ...data.assignmentHistory.map((h) => [
      h.assignmentDate,
      h.batchName,
      h.mentorName,
      h.assignedCount,
      h.doneCount,
      h.pendingCount,
      h.attemptsCount,
      h.totalStudentsInBatch,
      h.status,
    ]),
  ];

  return [
    { name: 'Batch Summary', rows: summaryRows },
    { name: 'Batch Mentors', rows: mentorRows },
    { name: 'Batch Assignment History', rows: historyRows },
  ];
}

export function buildBatchAssignedWorkbook(data: BatchAssignedAnalyticsResult): XLSX.WorkBook {
  return createFormattedXLSXWorkbook(buildBatchSheets(data));
}

export function exportBatchAssignedXLSX(data: BatchAssignedAnalyticsResult): void {
  const wb = buildBatchAssignedWorkbook(data);
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Batch_Assigned_${getTodayCalendarDate()}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Batch Assigned Analytics Report',
      description: 'Generated Batch Assigned Analytics Excel',
      totalRecords: data.batchSummary.length,
    },
    { compression: true }
  );
}

function buildPendingSheets(data: PendingCallTrendResult): FormattedSheetSpec[] {
  const summaryRows: (string | number)[][] = [
    ['Assignment Date', 'Mentor Name', 'Source', 'Source Record Name', 'Pending Calls'],
    ...data.summaryRows.map((s) => [
      s.assignmentDate,
      s.mentorName,
      s.source,
      s.sourceRecordName,
      s.pendingCalls,
    ]),
  ];

  // Strictly NO Remark column!
  const studentRows: (string | number)[][] = [
    ['Assignment Date', 'Call Source', 'Source Record Name', 'Batch / Campaign', 'Mentor Name', 'Student ID', 'Student Name', 'Phone', 'Status'],
    ...data.studentRows.map((r) => [
      r.assignmentDate,
      r.callSource,
      r.sourceRecordName,
      r.batchName,
      r.mentorName,
      r.studentId,
      r.studentName,
      r.phone,
      r.status,
    ]),
  ];

  return [
    { name: 'Pending Summary', rows: summaryRows },
    { name: 'Pending Students', rows: studentRows },
  ];
}

export function buildPendingCallWorkbook(data: PendingCallTrendResult): XLSX.WorkBook {
  return createFormattedXLSXWorkbook(buildPendingSheets(data));
}

export function exportPendingCallXLSX(data: PendingCallTrendResult): void {
  const wb = buildPendingCallWorkbook(data);
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Pending_Calls_${data.fromDate}_to_${data.toDate}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Pending Calls Report',
      description: `Generated Pending Calls Excel (${data.fromDate} to ${data.toDate})`,
      filtersUsed: `${data.fromDate} to ${data.toDate}`,
      totalRecords: data.studentRows.length,
    },
    { compression: true }
  );
}

function buildDailySheets(data: DailyCallActivityResult, detailSheetName: string): FormattedSheetSpec[] {
  const summaryRows: (string | number)[][] = [
    ['Call Date', 'Mentor Name', 'Calls Made', 'Unique Contacted'],
    ...data.dailySummaryRows.map((s) => [
      s.callDate,
      s.mentorName,
      s.callsMade,
      s.uniqueContacted,
    ]),
  ];

  // Strictly NO Remark column!
  const detailRows: (string | number)[][] = [
    ['Call Date', 'Mentor Name', 'Student ID', 'Student Name', 'Phone', 'Batch / Campaign', 'Call Made', 'Attempts', 'Duration (sec)'],
    ...data.studentCallDetails.map((d) => [
      d.callDate,
      d.mentorName,
      d.studentId,
      d.studentName,
      d.phone,
      d.batchOrCampaign,
      d.callMade,
      d.attempts,
      d.durationSec,
    ]),
  ];

  return [
    { name: 'Daily Summary', rows: summaryRows },
    { name: detailSheetName, rows: detailRows },
  ];
}

export function buildDailyCallWorkbook(data: DailyCallActivityResult): XLSX.WorkBook {
  return createFormattedXLSXWorkbook(buildDailySheets(data, 'Student Call Details'));
}

export function exportDailyCallXLSX(data: DailyCallActivityResult): void {
  const wb = buildDailyCallWorkbook(data);
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Daily_Calls_${data.fromDate}_to_${data.toDate}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Daily Call Activity Report',
      description: `Generated Daily Call Activity Excel (${data.fromDate} to ${data.toDate})`,
      filtersUsed: `${data.fromDate} to ${data.toDate}`,
      totalRecords: data.studentCallDetails.length,
    },
    { compression: true }
  );
}

function buildTrackerSheets(data: MentorCallTrackingResult): FormattedSheetSpec[] {
  const summaryRows: (string | number)[][] = [
    ['Mentor Name', 'Total Records', 'Call Yes', 'Call No', 'Assigned', 'Not Assigned'],
    ...data.mentorSummary.map((m) => [
      m.mentorName,
      m.totalRecords,
      m.callYes,
      m.callNo,
      m.assignedCalls,
      m.unassignedCalls,
    ]),
  ];

  // Complete Remark included ONLY here
  const trackingRows: (string | number)[][] = [
    [
      'Call Date',
      'Call Assigned Date',
      'Call Assignment',
      'Student ID',
      'Student Name',
      'Phone',
      'Mentor Name',
      'Call Made',
      'Batch Name',
      'Complete Remark',
    ],
    ...data.rows.map((r) => [
      r.callDate,
      r.callAssignedDate || '—',
      r.callAssignment,
      r.studentId,
      r.studentName,
      r.phone,
      r.mentorName,
      r.callMade,
      r.batchName,
      r.completeRemark,
    ]),
  ];

  return [
    { name: 'Mentor Summary', rows: summaryRows },
    { name: 'Call Tracking', rows: trackingRows },
  ];
}

export function buildMentorCallTrackingWorkbook(data: MentorCallTrackingResult): XLSX.WorkBook {
  return createFormattedXLSXWorkbook(buildTrackerSheets(data));
}

export function exportMentorCallTrackingXLSX(data: MentorCallTrackingResult): void {
  const wb = buildMentorCallTrackingWorkbook(data);
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Mentor_Call_Tracking_${getTodayCalendarDate()}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Mentor Call Tracking Workbook',
      description: 'Generated Mentor Call Tracking Excel',
      totalRecords: data.rows.length,
    },
    { compression: true }
  );
}

/**
 * Builds the Complete Calling Analytics Report (.xlsx) containing exact 11 worksheets:
 * 1. Assign Summary
 * 2. Assign Students (no remarks)
 * 3. Batch Summary
 * 4. Batch Mentors
 * 5. Batch Assignment History
 * 6. Pending Summary
 * 7. Pending Students (no remarks)
 * 8. Daily Summary
 * 9. Daily Students (no remarks)
 * 10. Mentor Summary
 * 11. Call Tracking (complete remarks ONLY here)
 */
export function buildCompleteCallingReportWorkbook(payload: CompleteCallingReportPayload): XLSX.WorkBook {
  const assignSheets: FormattedSheetSpec[] = [
    {
      name: 'Assign Summary',
      rows: buildAssignSummaryRows(payload.assign, true),
      colFormats: { 6: '0%' },
    },
    {
      name: 'Assign Students',
      rows: buildAssignStudentsRows(payload.assign),
    },
  ];

  const batchSheets = buildBatchSheets(payload.batch);
  const pendingSheets = buildPendingSheets(payload.pending);
  const dailySheets = buildDailySheets(payload.daily, 'Daily Students');
  const trackerSheets = buildTrackerSheets(payload.tracking);

  return createFormattedXLSXWorkbook([
    ...assignSheets,
    ...batchSheets,
    ...pendingSheets,
    ...dailySheets,
    ...trackerSheets,
  ]);
}

export function exportCompleteCallingReportXLSX(payload: CompleteCallingReportPayload): void {
  const wb = buildCompleteCallingReportWorkbook(payload);
  const stamp = payload.assign?.fromDate && payload.assign?.toDate
    ? `${payload.assign.fromDate}_to_${payload.assign.toDate}`
    : getTodayCalendarDate();
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Complete_Calling_Report_${stamp}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Dashboard',
      reportName: 'Complete 11-Sheet Calling Analytics Report',
      description: `Generated Complete Calling Analytics Workbook (${stamp})`,
      filtersUsed: stamp,
      totalRecords: payload.tracking?.rows?.length,
    },
    { compression: true }
  );
}

// ============================================================================
// MENTOR TRACKING & PERFORMANCE CONSOLE — SECTION-SPECIFIC .XLSX EXPORTS
// ============================================================================

function dedupeStudentsByAdmNo(students: Student[]): Student[] {
  const map = new Map<string, Student>();
  students.forEach((s) => {
    if (!map.has(s.admission_no)) {
      map.set(s.admission_no, s);
    }
  });
  return Array.from(map.values());
}

function dedupeCallEvents(events: CallHistoryEventRow[]): CallHistoryEventRow[] {
  const map = new Map<string, CallHistoryEventRow>();
  events.forEach((ev) => {
    if (!map.has(ev.id)) {
      map.set(ev.id, ev);
    }
  });
  return Array.from(map.values());
}

function resolveAdmissionDateCell(s: Student): string {
  return s.admission_date || (s.created_at ? istDay(s.created_at) : '') || '—';
}

function resolveExportMentorName(s: Student, unmappedAdmNos?: Set<string>): string {
  if (!s.mentor_id || (unmappedAdmNos && unmappedAdmNos.has(s.admission_no))) {
    return 'Unmapped';
  }
  return s.mentor_name?.trim() || 'Unmapped';
}

export function buildMentorWiseAdmissionsWorkbook(
  students: Student[],
  unmappedAdmNos?: Set<string>
): XLSX.WorkBook {
  const uniqueRows = dedupeStudentsByAdmNo(students);
  const rows: (string | number)[][] = [
    ['Mentor Name', 'Student Name', 'Admission Date', 'Course', 'ADM #', 'Batch', 'Father Name', 'Mobile', 'Status'],
    ...uniqueRows.map((s) => [
      resolveExportMentorName(s, unmappedAdmNos),
      s.user_name,
      resolveAdmissionDateCell(s),
      s.course_name || s.batch_name || '—',
      s.admission_no,
      s.batch_name || 'General',
      s.father_name || '—',
      s.student_mobile || '—',
      s.enrollment_status || 'Active',
    ]),
  ];
  return createFormattedXLSXWorkbook([{ name: 'Mentor Admissions', rows }]);
}

export function exportMentorWiseAdmissionsXLSX(
  students: Student[],
  mentorLabel: string,
  sessionName: string,
  unmappedAdmNos?: Set<string>
): void {
  const wb = buildMentorWiseAdmissionsWorkbook(students, unmappedAdmNos);
  const cleanLabel = (mentorLabel || 'All_Mentors').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const cleanSession = (sessionName || 'Session').replace(/[^a-zA-Z0-9_-]+/g, '_');
  writeAuditedXLSXWorkbook(
    wb,
    `Mentor_Wise_Admissions_${cleanLabel}_${cleanSession}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Mentor Tracking',
      reportName: 'Mentor-Wise Admissions Report',
      description: `Generated Mentor-Wise Admissions Excel (${mentorLabel})`,
      filtersUsed: `Mentor: ${mentorLabel} · Session: ${sessionName}`,
      totalRecords: students.length,
    },
    { compression: true }
  );
}

export function buildBatchBreakdownWorkbook(
  batchDetails: { batchName: string; count: number; uniqueStudents: number; mentorsCount: number }[],
  students: Student[],
  unmappedAdmNos?: Set<string>
): XLSX.WorkBook {
  const uniqueRows = dedupeStudentsByAdmNo(students);
  const summaryRows: (string | number)[][] = [
    ['Batch Name', 'Admissions', 'Unique Students', 'Mentor Count'],
    ...batchDetails.map((b) => [b.batchName, b.count, b.uniqueStudents, b.mentorsCount]),
  ];
  const detailRows: (string | number)[][] = [
    ['Batch Name', 'Course', 'ADM #', 'Student Name', 'Admission Date', 'Mentor Name', 'Father Name', 'Mobile', 'Status'],
    ...uniqueRows.map((s) => [
      s.batch_name || 'General',
      s.course_name || s.batch_name || '—',
      s.admission_no,
      s.user_name,
      resolveAdmissionDateCell(s),
      resolveExportMentorName(s, unmappedAdmNos),
      s.father_name || '—',
      s.student_mobile || '—',
      s.enrollment_status || 'Active',
    ]),
  ];
  return createFormattedXLSXWorkbook([
    { name: 'Batch Breakdown', rows: summaryRows },
    { name: 'Batch Admissions Detail', rows: detailRows },
  ]);
}

export function exportBatchBreakdownXLSX(
  batchDetails: { batchName: string; count: number; uniqueStudents: number; mentorsCount: number }[],
  students: Student[],
  selectedBatch: string,
  sessionName: string,
  unmappedAdmNos?: Set<string>
): void {
  const wb = buildBatchBreakdownWorkbook(batchDetails, students, unmappedAdmNos);
  const cleanBatch = (selectedBatch && selectedBatch !== 'ALL' ? selectedBatch : 'All_Batches').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const cleanSession = (sessionName || 'Session').replace(/[^a-zA-Z0-9_-]+/g, '_');
  writeAuditedXLSXWorkbook(
    wb,
    `Admission_Batch_Breakdown_${cleanBatch}_${cleanSession}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Mentor Tracking',
      reportName: 'Admission Batch Breakdown',
      description: `Generated Admission Batch Breakdown Excel (${selectedBatch || 'All Batches'})`,
      filtersUsed: `Batch: ${selectedBatch || 'All'} · Session: ${sessionName}`,
      totalRecords: students.length,
    },
    { compression: true }
  );
}

export function buildAdmissionStudentListWorkbook(
  students: Student[],
  unmappedAdmNos?: Set<string>
): XLSX.WorkBook {
  const uniqueRows = dedupeStudentsByAdmNo(students);
  const rows: (string | number)[][] = [
    ['ADM #', 'Student Name', 'Father Name', 'Batch', 'Course', 'Admission Date', 'Mobile', 'Mentor Name', 'Cross-Batch', 'Status'],
    ...uniqueRows.map((s) => [
      s.admission_no,
      s.user_name,
      s.father_name || '—',
      s.batch_name || 'General',
      s.course_name || s.batch_name || '—',
      resolveAdmissionDateCell(s),
      s.student_mobile || '—',
      resolveExportMentorName(s, unmappedAdmNos),
      s.is_cross_batch_enrolled ? 'YES' : 'NO',
      s.enrollment_status || 'Active',
    ]),
  ];
  return createFormattedXLSXWorkbook([{ name: 'Student List', rows }]);
}

export function exportAdmissionStudentListXLSX(
  students: Student[],
  scopeLabel: string,
  sessionName: string,
  unmappedAdmNos?: Set<string>
): void {
  const wb = buildAdmissionStudentListWorkbook(students, unmappedAdmNos);
  const cleanScope = (scopeLabel || 'Filtered').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const cleanSession = (sessionName || 'Session').replace(/[^a-zA-Z0-9_-]+/g, '_');
  writeAuditedXLSXWorkbook(
    wb,
    `Admission_Student_List_${cleanScope}_${cleanSession}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Mentor Tracking',
      reportName: 'Admission Student List',
      description: `Generated Admission Student List Excel (${scopeLabel})`,
      filtersUsed: `Scope: ${scopeLabel} · Session: ${sessionName}`,
      totalRecords: students.length,
    },
    { compression: true }
  );
}

export function buildMentorWiseCallingWorkbook(events: CallHistoryEventRow[]): XLSX.WorkBook {
  const uniqueEvents = dedupeCallEvents(events);
  const rows: (string | number)[][] = [
    [
      'Mentor Name',
      'Student Name',
      'Calling Date',
      'Calling Remark',
      'Calling Status',
      'Call Attempts',
      'Follow-up Details',
      'ADM / Lead ID',
      'Batch / List',
      'Duration (sec)',
    ],
    ...uniqueEvents.map((ev) => [
      ev.mentor_name || 'Unmapped',
      ev.entity_name,
      formatISTDateTime(ev.timestamp_iso),
      ev.remark_text || '—',
      ev.outcome_label,
      ev.attempt_number,
      ev.follow_up_date || '—',
      ev.lead_id ? `Lead #${ev.lead_id}` : `#${ev.student_id}`,
      ev.batch_name || '—',
      ev.duration_seconds,
    ]),
  ];
  return createFormattedXLSXWorkbook([{ name: 'Mentor Calling Details', rows }]);
}

export function exportMentorWiseCallingXLSX(
  events: CallHistoryEventRow[],
  mentorLabel: string
): void {
  const wb = buildMentorWiseCallingWorkbook(events);
  const cleanLabel = (mentorLabel || 'All_Mentors').replace(/[^a-zA-Z0-9_-]+/g, '_');
  writeAuditedXLSXWorkbook(
    wb,
    `Mentor_Wise_Calling_${cleanLabel}_${getTodayCalendarDate()}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Mentor Tracking',
      reportName: 'Mentor-Wise Calling Details',
      description: `Generated Mentor-Wise Calling Excel (${mentorLabel})`,
      filtersUsed: `Mentor: ${mentorLabel}`,
      totalRecords: events.length,
    },
    { compression: true }
  );
}

export function buildDateWiseCallHistoryWorkbook(events: CallHistoryEventRow[]): XLSX.WorkBook {
  const uniqueEvents = dedupeCallEvents(events);
  const rows: (string | number)[][] = [
    [
      'Date & Time (IST)',
      'Student / Lead',
      'ADM / Lead ID',
      'Batch / Source',
      'Call Source',
      'Mentor Name',
      'Calling Status',
      'Calling Remark (Preserved)',
      'Call Attempts',
      'Duration (sec)',
      'Follow-up Details',
    ],
    ...uniqueEvents.map((ev) => [
      formatISTDateTime(ev.timestamp_iso),
      ev.entity_name,
      ev.lead_id ? `Lead #${ev.lead_id}` : `#${ev.student_id}`,
      ev.batch_name || '—',
      ev.call_source,
      ev.mentor_name || 'Unmapped',
      ev.outcome_label,
      ev.remark_text || '—',
      ev.attempt_number,
      ev.duration_seconds,
      ev.follow_up_date || '—',
    ]),
  ];
  return createFormattedXLSXWorkbook([{ name: 'Date-Wise Call History', rows }]);
}

export function exportDateWiseCallHistoryXLSX(
  events: CallHistoryEventRow[],
  filterTag?: string
): void {
  const wb = buildDateWiseCallHistoryWorkbook(events);
  const cleanTag = filterTag ? `_${filterTag.replace(/[^a-zA-Z0-9_-]+/g, '_')}` : '';
  writeAuditedXLSXWorkbook(
    wb,
    `Date_Wise_Call_History${cleanTag}_${getTodayCalendarDate()}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Mentor Tracking',
      reportName: 'Date-Wise Call History',
      description: 'Generated Date-Wise Call History Excel',
      filtersUsed: filterTag || 'All dates',
      totalRecords: events.length,
    },
    { compression: true }
  );
}

// ============================================================================
// CONSOLIDATED STUDENT DIRECTORY — .XLSX EXPORTS
// ============================================================================

export interface ConsolidatedDirectoryExportOptions {
  callEvents?: CallHistoryEventRow[];
  facultyNotes?: FacultyNote[];
}

export function buildConsolidatedDirectoryWorkbook(
  profiles: ConsolidatedStudentProfile[],
  options?: ConsolidatedDirectoryExportOptions
): XLSX.WorkBook {
  const uniqueMap = new Map<string, ConsolidatedStudentProfile>();
  profiles.forEach((p) => {
    if (!uniqueMap.has(p.profileKey)) uniqueMap.set(p.profileKey, p);
  });
  const uniqueProfiles = Array.from(uniqueMap.values());

  const exportedAdmSet = new Set<string>();
  const studentInfoByAdm = new Map<string, { studentName: string; batchName: string; profileKey: string }>();
  uniqueProfiles.forEach((p) => {
    p.records.forEach((r) => {
      exportedAdmSet.add(r.admission_no);
      studentInfoByAdm.set(r.admission_no, {
        studentName: p.studentName,
        batchName: r.batch_name || 'General',
        profileKey: p.profileKey,
      });
    });
    p.admissionNumbers.forEach((adm) => {
      exportedAdmSet.add(adm);
      if (!studentInfoByAdm.has(adm)) {
        studentInfoByAdm.set(adm, {
          studentName: p.studentName,
          batchName: p.batches[0] || 'General',
          profileKey: p.profileKey,
        });
      }
    });
  });

  const sortedEvents = dedupeCallEvents(options?.callEvents || [])
    .filter((ev) => exportedAdmSet.has(ev.student_id))
    .sort((a, b) => String(b.timestamp_iso || '').localeCompare(String(a.timestamp_iso || '')));

  const latestRemarkByProfile = new Map<string, { dateIST: string; remark: string }>();
  sortedEvents.forEach((ev) => {
    const info = studentInfoByAdm.get(ev.student_id);
    if (!info) return;
    if (!latestRemarkByProfile.has(info.profileKey) && String(ev.remark_text || '').trim()) {
      latestRemarkByProfile.set(info.profileKey, {
        dateIST: formatISTDateTime(ev.timestamp_iso),
        remark: ev.remark_text.trim(),
      });
    }
  });

  const sortedFacultyNotes = [...(options?.facultyNotes || [])]
    .filter((n) => exportedAdmSet.has(n.student_id))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const notesByProfile = new Map<string, FacultyNote[]>();
  sortedFacultyNotes.forEach((n) => {
    const info = studentInfoByAdm.get(n.student_id);
    if (!info) return;
    if (!notesByProfile.has(info.profileKey)) notesByProfile.set(info.profileKey, []);
    notesByProfile.get(info.profileKey)!.push(n);
  });

  const summaryRows: (string | number)[][] = [
    [
      'Student Name',
      'Father Name',
      'Mobile',
      'Student Type',
      'All Admission Numbers',
      'All Batches',
      'All Courses',
      'Assigned Mentors',
      'Calling Status',
      'Last Connected (IST)',
      'Total Calls Logged',
      'Latest Remark Date (IST)',
      'Latest Calling Remark',
      'Faculty Notes Count',
      'Latest Faculty Note',
    ],
    ...uniqueProfiles.map((p) => {
      const latestRem = latestRemarkByProfile.get(p.profileKey);
      const profNotes = notesByProfile.get(p.profileKey) || [];
      const latestNote = profNotes[0];
      return [
        p.studentName,
        p.fatherName || '—',
        p.mobile || '—',
        p.isMultiBatch ? 'Multi-Batch' : 'Single-Batch',
        p.admissionNumbers.map((a) => `#${a}`).join(', '),
        p.batches.join(', '),
        p.courses.join(', '),
        p.mentors.length > 0 ? p.mentors.join(', ') : 'Unmapped',
        p.lastConnectedAt || p.connectedCallsCount > 0 ? 'Connected' : 'Never Connected',
        p.lastConnectedAt ? formatISTDateTime(p.lastConnectedAt) : 'Never',
        p.callsCount,
        latestRem ? latestRem.dateIST : '—',
        latestRem ? latestRem.remark : '—',
        profNotes.length,
        latestNote ? `${latestNote.faculty_name}: ${latestNote.note_text}` : '—',
      ];
    }),
  ];

  const admissionRows: (string | number)[][] = [
    [
      'Admission No',
      'Student Name',
      'Father Name',
      'Mobile',
      'Batch Name',
      'Course Name',
      'Assigned Mentor',
      'Admission Date',
      'Student Type',
      'Status',
    ],
    ...uniqueProfiles.flatMap((p) =>
      p.records.map((r) => [
        r.admission_no,
        r.user_name,
        r.father_name || '—',
        r.student_mobile || '—',
        r.batch_name || 'General',
        r.course_name || r.batch_name || 'General',
        r.mentor_id ? r.mentor_name || 'Assigned' : r.mentor_name?.trim() || 'Unmapped',
        r.admission_date || (r.created_at ? istDay(r.created_at) : '—'),
        p.isMultiBatch ? 'Multi-Batch' : 'Single-Batch',
        r.enrollment_status || 'Confirmed',
      ])
    ),
  ];

  const sheets: FormattedSheetSpec[] = [
    { name: 'Consolidated Profiles', rows: summaryRows },
    { name: 'All Admission Seats', rows: admissionRows },
  ];

  if (options?.callEvents) {
    const remarkRows: (string | number)[][] = [
      [
        'Date (IST)',
        'Date & Time (IST)',
        'Student Name',
        'Admission No',
        'Batch',
        'Call Source',
        'Mentor Name',
        'Calling Status',
        'Calling Remark (Date-Wise)',
        'Duration (sec)',
        'Follow-up Date',
      ],
      ...(sortedEvents.length > 0
        ? sortedEvents.map((ev) => [
            ev.date_ist || istDay(ev.timestamp_iso),
            formatISTDateTime(ev.timestamp_iso),
            ev.entity_name || studentInfoByAdm.get(ev.student_id)?.studentName || ev.student_id,
            `#${ev.student_id}`,
            ev.batch_name || studentInfoByAdm.get(ev.student_id)?.batchName || '—',
            ev.call_source,
            ev.mentor_name || 'Unmapped',
            ev.outcome_label,
            ev.remark_text || '—',
            ev.duration_seconds,
            ev.follow_up_date || '—',
          ])
        : [['No calling remarks recorded for the exported students yet.']]),
    ];
    sheets.push({ name: 'Date-Wise Calling Remarks', rows: remarkRows });
  }

  if (options?.facultyNotes) {
    const noteRows: (string | number)[][] = [
      [
        'Date (IST)',
        'Date & Time (IST)',
        'Student Name',
        'Admission No',
        'Batch',
        'Faculty Name',
        'Faculty Academic Note',
      ],
      ...(sortedFacultyNotes.length > 0
        ? sortedFacultyNotes.map((n) => {
            const info = studentInfoByAdm.get(n.student_id);
            return [
              istDay(n.created_at),
              formatISTDateTime(n.created_at),
              info?.studentName || n.student_id,
              `#${n.student_id}`,
              info?.batchName || '—',
              n.faculty_name,
              n.note_text,
            ];
          })
        : [['No faculty notes recorded for the exported students yet.']]),
    ];
    sheets.push({ name: 'Faculty Notes (Internal)', rows: noteRows });
  }

  return createFormattedXLSXWorkbook(sheets);
}

export function exportConsolidatedDirectoryXLSX(
  profiles: ConsolidatedStudentProfile[],
  scopeLabel: string,
  sessionName: string,
  options?: ConsolidatedDirectoryExportOptions
): void {
  const wb = buildConsolidatedDirectoryWorkbook(profiles, options);
  const cleanScope = (scopeLabel || 'Filtered').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const cleanSession = (sessionName || 'Session').replace(/[^a-zA-Z0-9_-]+/g, '_');
  writeAuditedXLSXWorkbook(
    wb,
    `Narayana_Student_Directory_${cleanScope}_${cleanSession}.xlsx`,
    {
      activityType: 'Report Generated',
      module: 'Student Directory',
      reportName: 'Consolidated Student Directory Export',
      description: `Generated Consolidated Student Directory Excel (${profiles.length} students)`,
      filtersUsed: `Scope: ${scopeLabel} · Session: ${sessionName}`,
      totalRecords: profiles.length,
    },
    { compression: true }
  );
}

/**
 * Parses Bulk Staff / Mentor Excel or CSV upload
 * Hashes initial passwords immediately and checks email/username uniqueness.
 */
export async function parseBulkStaffUsers(
  file: File,
  existingUsers: User[],
  hashFn: (plainPassword: string) => string
): Promise<IngestionResult<Omit<User, 'id'>>> {
  const workbook = await readWorkbookFromFile(file);
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded workbook contains no sheets.');
  }
  const sheet = workbook.Sheets[sheetName];
  const rows: Record<string, any>[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const nonEmptyRows = rows.filter((r) =>
    Object.values(r).some((v) => String(v ?? '').trim() !== '')
  );
  if (nonEmptyRows.length === 0) {
    throw new Error('The uploaded file does not contain any staff rows.');
  }

  const seenEmails = new Set(
    (existingUsers || []).map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const seenUsernames = new Set(
    (existingUsers || [])
      .map((u) => String(u.username || u.email || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const records: Omit<User, 'id'>[] = [];
  const errors: string[] = [];
  let successCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;

  rows.forEach((row, idx) => {
    const hasAnyData = Object.values(row).some((v) => String(v ?? '').trim() !== '');
    if (!hasAnyData) return;

    const rowNum = idx + 2;
    const name = String(
      getFieldByAliases(row, ['Name', 'Full Name', 'Staff Name', 'Mentor Name', 'User Name']) || ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    const rawEmail = String(
      getFieldByAliases(row, ['Email', 'Email Address', 'Institutional Email', 'Mail']) || ''
    )
      .trim()
      .toLowerCase();

    const rawUsername = String(
      getFieldByAliases(row, ['Username', 'User ID', 'Staff ID', 'Login ID', 'Login Username']) || ''
    )
      .trim()
      .toLowerCase();
    const username = rawUsername || rawEmail;

    const rawPassword = String(
      getFieldByAliases(row, ['Password', 'Initial Password', 'Pass', 'Temp Password']) || ''
    ).trim();

    const rawRole = String(
      getFieldByAliases(row, ['Role', 'Staff Role', 'Access Role', 'Account Type']) || ''
    )
      .trim()
      .toUpperCase();

    const rawDesignation = String(
      getFieldByAliases(row, ['Designation', 'Department', 'Operational Role', 'Title']) || ''
    ).trim();

    const rawMobile = String(
      getFieldByAliases(row, ['Mobile Number', 'Mobile', 'Phone', 'Phone Number', 'Contact', 'WhatsApp']) || ''
    ).trim();
    const digitsOnly = cleanDigits(rawMobile);
    const mobile = digitsOnly.length > 10 ? digitsOnly.slice(-10) : digitsOnly;

    const rawGoal = getFieldByAliases(row, ['Daily Call Goal', 'Daily Target', 'Call Goal', 'Target']);
    const rawForceReset = String(
      getFieldByAliases(row, [
        'Force Password Reset',
        'Must Change Password',
        'Reset On First Login',
        'Force Reset',
      ]) || ''
    )
      .trim()
      .toUpperCase();

    if (!name) {
      errors.push(`Row #${rowNum}: Missing staff Name.`);
      errorCount++;
      return;
    }

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      errors.push(`Row #${rowNum} (${name}): Invalid or missing Email "${rawEmail}".`);
      errorCount++;
      return;
    }

    if (!rawPassword || rawPassword.length < 4) {
      errors.push(`Row #${rowNum} (${name}): Password is required (min 4 characters).`);
      errorCount++;
      return;
    }

    let role: 'MENTOR' | 'SUPER_ADMIN' | 'FACULTY' = 'MENTOR';
    if (rawRole) {
      if (['MENTOR', 'ACADEMIC MENTOR', 'COUNSELOR', 'COUNSELLOR'].includes(rawRole)) {
        role = 'MENTOR';
      } else if (['FACULTY', 'TEACHER', 'LECTURER', 'PROFESSOR'].includes(rawRole)) {
        role = 'FACULTY';
      } else if (['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'ADMINISTRATOR'].includes(rawRole)) {
        role = 'SUPER_ADMIN';
      } else {
        errors.push(`Row #${rowNum} (${name}): Invalid Role "${rawRole}". Use MENTOR, FACULTY, or SUPER_ADMIN.`);
        errorCount++;
        return;
      }
    }

    if (seenEmails.has(rawEmail)) {
      errors.push(`Row #${rowNum} (${name}): Email "${rawEmail}" already exists — skipped.`);
      duplicateCount++;
      errorCount++;
      return;
    }

    if (username && seenUsernames.has(username)) {
      errors.push(`Row #${rowNum} (${name}): Login ID/Username "${username}" already exists — skipped.`);
      duplicateCount++;
      errorCount++;
      return;
    }

    seenEmails.add(rawEmail);
    if (username) seenUsernames.add(username);

    const parsedGoal = Number(rawGoal);
    const dailyCallGoal =
      rawGoal !== '' && !Number.isNaN(parsedGoal) && parsedGoal >= 0
        ? Math.floor(parsedGoal)
        : role === 'MENTOR'
        ? 60
        : 0;

    const mustChangePassword = ['NO', 'FALSE', '0', 'N'].includes(rawForceReset) ? false : true;
    const defaultDesignation =
      role === 'SUPER_ADMIN'
        ? 'Administrator'
        : role === 'FACULTY'
        ? 'Faculty Member'
        : 'Senior Academic Mentor';

    records.push({
      name,
      email: rawEmail,
      username,
      role,
      department: rawDesignation || defaultDesignation,
      mobile_number: mobile,
      daily_call_goal: dailyCallGoal,
      status: 'ACTIVE',
      must_change_password: mustChangePassword,
      password_hash: hashFn(rawPassword),
      failed_logins: 0,
      created_at: new Date().toISOString(),
    });
    successCount++;
  });

  return {
    successCount,
    updatedCount: 0,
    duplicateCount,
    errorCount,
    errors,
    records,
  };
}

