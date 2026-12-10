import {
  AdmissionPossibilityLevel,
  CallAttempt,
  CallConnectedStatus,
  CallDisposition,
  CallLog,
  CallQualityFlag,
  CallQualityRulesConfig,
  ExternalLead,
  MentorDueFollowupItem,
  MentorStudentCoverageSummary,
  NotConnectedReason,
  SpokeWithTarget,
  Student,
  StudentAdmissionOverride,
} from '../types/crm';
import { getTodayCalendarDate } from './antiCheat';

export const YEARLY_CONNECT_TARGET_MONTHS = 7;

export const DEFAULT_CALL_QUALITY_RULES: CallQualityRulesConfig = {
  minSeconds: 30,
  notReachedPhrases: [
    'busy',
    'switched off',
    'switch off',
    'not reachable',
    'unreachable',
    'wrong number',
    'not answered',
    'no answer',
    'not picking',
    'did not pick',
    "didn't pick",
    'ringing',
    'nahi uthaya',
    'nahi utha',
    'phone band',
    'number band',
    'galat number',
    'band hai',
    'vyast',
    'not connected',
  ],
  conversationPhrases: [
    'interested',
    'agreed',
    'confirmed',
    'confirm',
    'will join',
    'positive',
    'discussed',
    'spoke',
    'talked',
    'parent said',
    'father said',
    'mother said',
    'student said',
    'baat hui',
    'baat ho gayi',
    'admission lega',
    'admission legi',
    'admission lenge',
    'aa jayega',
    'fees',
  ],
};

export function cleanMentorDisplayText(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/â€“/g, '–')
    .replace(/â€”/g, '—')
    .replace(/â€™/g, '’')
    .replace(/â€˜/g, '‘')
    .replace(/â€œ/g, '“')
    .replace(/â€/g, '”')
    .replace(/Â/g, '')
    .replace(/\bMarkiting\b/gi, 'Marketing')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function normalizePhoneLast10(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function normalizePhraseList(raw?: string[] | string): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\n,]/)
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const cleaned = String(item || '').trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

export function getMergedQualityRules(
  custom?: Partial<CallQualityRulesConfig> | null
): CallQualityRulesConfig {
  const minSec = Number(custom?.minSeconds);
  const notReached = normalizePhraseList(custom?.notReachedPhrases);
  const conv = normalizePhraseList(custom?.conversationPhrases);
  return {
    minSeconds:
      Number.isFinite(minSec) && minSec >= 5 && minSec <= 600
        ? Math.round(minSec)
        : DEFAULT_CALL_QUALITY_RULES.minSeconds,
    notReachedPhrases:
      notReached.length > 0 ? notReached : [...DEFAULT_CALL_QUALITY_RULES.notReachedPhrases],
    conversationPhrases:
      conv.length > 0 ? conv : [...DEFAULT_CALL_QUALITY_RULES.conversationPhrases],
  };
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMatchingPhrases(text: string, phrases: string[]): string[] {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return [];
  const matches: string[] = [];
  for (const p of phrases) {
    const cleanP = String(p || '').trim().toLowerCase();
    if (!cleanP) continue;
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(cleanP)}($|[^a-z0-9])`, 'i');
    if (pattern.test(lower)) {
      matches.push(cleanP);
    }
  }
  return matches;
}

export function mapStructuredToDisposition(
  callConnected: CallConnectedStatus,
  reason?: NotConnectedReason
): CallDisposition {
  if (callConnected === 'YES') return 'CONNECTED';
  switch (reason) {
    case 'Busy':
    case 'Call Rejected':
    case 'Call Disconnected by Student':
    case 'Call Forwarded/Diverted':
    case 'Voicemail':
      return 'BUSY';
    case 'Switch Off':
    case 'Switched Off':
      return 'SWITCHED_OFF';
    case 'Call Not Reachable':
    case 'Not Reachable':
    case 'Out of Network Area':
    case 'Incoming Call Not Available':
    case 'Network Issue':
      return 'NOT_REACHABLE';
    case 'Call Not Answer':
    case 'Ringing Not Picked':
      return 'RINGING_NO_RESPONSE';
    case 'Wrong Number':
      return 'WRONG_NUMBER';
    case 'Number Does Not Exist':
      return 'INVALID_NUMBER';
    default:
      return 'BUSY';
  }
}

export function evaluateCallQualityFlags(
  callConnected: CallConnectedStatus | undefined,
  remark: string,
  serverElapsedSec: number,
  customRules?: Partial<CallQualityRulesConfig> | null
): { flags: CallQualityFlag[]; reasons: string[] } {
  const rules = getMergedQualityRules(customRules);
  const flags: CallQualityFlag[] = [];
  const reasons: string[] = [];

  if (callConnected === 'YES') {
    const matched = findMatchingPhrases(remark, rules.notReachedPhrases);
    if (matched.length > 0) {
      flags.push('OUTCOME_MISMATCH');
      reasons.push(
        `Outcome mismatch: marked Connected = Yes, but remark contains "${matched[0]}"`
      );
    }
  }

  if (callConnected === 'NO') {
    const matched = findMatchingPhrases(remark, rules.conversationPhrases);
    if (matched.length > 0) {
      flags.push('POSSIBLE_CONVERSATION');
      reasons.push(
        `Possible conversation: marked Connected = No, but remark contains "${matched[0]}"`
      );
    }
  }

  const elapsed = Math.max(0, Math.round(Number(serverElapsedSec) || 0));
  if (elapsed < rules.minSeconds) {
    flags.push('SAVED_TOO_FAST');
    reasons.push(
      `Saved too fast: submitted ${elapsed}s after popup opened (threshold ${rules.minSeconds}s)`
    );
  }

  return { flags, reasons };
}

export function isValidConnectedCallForCoverage(call: Partial<CallLog> | undefined | null): boolean {
  if (!call) return false;
  if (call.quality_review_status === 'INVALID') return false;
  if (call.call_connected === 'NO') return false;
  if (call.call_connected === 'YES') {
    if (!call.spoke_with) return true;
    return (
      call.spoke_with === 'Student' ||
      call.spoke_with === 'Father' ||
      call.spoke_with === 'Mother'
    );
  }
  return call.disposition === 'CONNECTED';
}

export function isCallAttemptConnectedValid(
  attempt: Partial<CallAttempt>,
  parentCall?: Partial<CallLog>
): boolean {
  if (parentCall?.quality_review_status === 'INVALID') return false;
  if (attempt.call_connected === 'YES') {
    if (!attempt.spoke_with) return true;
    return (
      attempt.spoke_with === 'Student' ||
      attempt.spoke_with === 'Father' ||
      attempt.spoke_with === 'Mother'
    );
  }
  if (attempt.disposition === 'CONNECTED') return true;
  return false;
}

export function resolveMentorStudentIdentityKey(s: Partial<Student>): string {
  const explicitId = String(s?.student_id || s?.profile_id || '').trim();
  if (explicitId) return `id:${explicitId}`;
  const groupKey = String(s?.cross_batch_group_key || '').trim();
  if (groupKey) return groupKey;
  const nameKey = String(s?.user_name || s?.student_name || '').trim().toLowerCase();
  const fatherKey = String(s?.father_name || '').trim().toLowerCase();
  const mobileKey = normalizePhoneLast10(s?.student_mobile);
  if (nameKey && fatherKey && mobileKey) {
    return `${nameKey}|${fatherKey}|${mobileKey}`;
  }
  if (nameKey && mobileKey) {
    return `${nameKey}||${mobileKey}`;
  }
  return `adm:${String(s?.admission_no || '').trim()}`;
}

export function getWorkingDaysLeftInMonthIST(todayIST: string = getTodayCalendarDate()): number {
  const [y, m, d] = String(todayIST || '').split('-').map(Number);
  if (!y || !m || !d) return 1;
  const cursor = new Date(Date.UTC(y, m - 1, d));
  const targetMonth = cursor.getUTCMonth();
  let workingDays = 0;
  while (cursor.getUTCMonth() === targetMonth) {
    if (cursor.getUTCDay() !== 0) {
      workingDays += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return Math.max(1, workingDays);
}

export function getAcademicSessionMonthRange(
  sessionName?: string,
  todayIST: string = getTodayCalendarDate()
): { startYM: string; endYM: string } {
  const match = String(sessionName || '').match(/^(\d{4})/);
  if (match) {
    const startYear = Number(match[1]);
    return {
      startYM: `${startYear}-04`,
      endYM: `${startYear + 1}-03`,
    };
  }
  const [yStr, mStr] = String(todayIST || getTodayCalendarDate()).split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 4;
  const startYear = m >= 4 ? y : y - 1;
  return {
    startYM: `${startYear}-04`,
    endYM: `${startYear + 1}-03`,
  };
}

export interface ConsolidatedMentorStudent {
  profileKey: string;
  primaryStudent: Student;
  admissionNumbers: string[];
  batches: string[];
  courses: string[];
  records: Student[];
  thisMonthStatus: 'connected' | 'attempted' | 'pending';
  thisMonthConnectedAt?: string;
  yearlyConnectedMonths: number;
  yearlyConnectedMonthKeys: string[];
}

export interface MentorCoverageComputationResult {
  profiles: ConsolidatedMentorStudent[];
  coverageByKey: Record<string, MentorStudentCoverageSummary>;
  totalCount: number;
  connectedCount: number;
  pendingCount: number;
  workingDaysLeft: number;
  suggestedDaily: number;
  currentMonthKey: string;
}

export function consolidateMentorStudents(
  mentorId: string,
  students: Student[],
  callLogs: CallLog[],
  todayIST: string = getTodayCalendarDate(),
  sessionName: string = '2026-27'
): MentorCoverageComputationResult {
  const currentMonthKey = todayIST.slice(0, 7);
  const { startYM, endYM } = getAcademicSessionMonthRange(sessionName, todayIST);

  const ownedStudents = (students || []).filter(
    (s) => !s.deleted_at && s.status !== 'DEACTIVE' && s.mentor_id === mentorId
  );

  // Build map of identity key -> mentor's enrollment rows
  const grouped = new Map<string, Student[]>();
  for (const st of ownedStudents) {
    const key = resolveMentorStudentIdentityKey(st);
    const list = grouped.get(key) || [];
    list.push(st);
    grouped.set(key, list);
  }

  // Also gather all enrollment records sharing the same identity key so calls made on any enrolled admNo
  // count toward that student's monthly coverage if consolidated
  const allAdmissionsByKey = new Map<string, Set<string>>();
  for (const st of students || []) {
    if (st.deleted_at || st.status === 'DEACTIVE') continue;
    const key = resolveMentorStudentIdentityKey(st);
    if (!grouped.has(key)) continue;
    if (!allAdmissionsByKey.has(key)) allAdmissionsByKey.set(key, new Set());
    allAdmissionsByKey.get(key)!.add(st.admission_no);
  }

  // Group non-lead calls by student_id for quick lookup
  const callsByAdm = new Map<string, CallLog[]>();
  for (const c of callLogs || []) {
    if (c.lead_id) continue;
    if (!c.student_id) continue;
    const arr = callsByAdm.get(c.student_id) || [];
    arr.push(c);
    callsByAdm.set(c.student_id, arr);
  }

  const profiles: ConsolidatedMentorStudent[] = [];
  const coverageByKey: Record<string, MentorStudentCoverageSummary> = {};

  grouped.forEach((records, profileKey) => {
    const primaryStudent = records[0];
    const admSet = allAdmissionsByKey.get(profileKey) || new Set<string>();
    records.forEach((r) => admSet.add(r.admission_no));
    const admissionNumbers = Array.from(admSet);

    const batchesSet = new Set<string>();
    const coursesSet = new Set<string>();
    records.forEach((r) => {
      const b = cleanMentorDisplayText(r.batch_name || r.course_name || 'General');
      if (b) batchesSet.add(b);
      const c = cleanMentorDisplayText(r.course_name);
      if (c) coursesSet.add(c);
    });

    const connectedMonthKeys = new Set<string>();
    let thisMonthConnected = false;
    let thisMonthAttempted = false;
    let thisMonthConnectedAt: string | undefined;

    for (const admNo of admissionNumbers) {
      const studentCalls = callsByAdm.get(admNo) || [];
      for (const call of studentCalls) {
        const callDate = String(call.calendar_date || call.call_date || '').slice(0, 10);
        const callYM = callDate.slice(0, 7);
        const isCurrentMonth = callYM === currentMonthKey;

        // Evaluate whether this call produced a valid connected contact
        let callIsConnectedValid = isValidConnectedCallForCoverage(call);
        if (!callIsConnectedValid && call.quality_review_status !== 'INVALID' && Array.isArray(call.attempts)) {
          // If an attempt on that same day was connected (Student/Father/Mother) before a later retry attempt
          callIsConnectedValid = call.attempts.some((att) => isCallAttemptConnectedValid(att, call));
        }

        if (callIsConnectedValid) {
          if (callYM >= startYM && callYM <= endYM) {
            connectedMonthKeys.add(callYM);
          }
          if (isCurrentMonth) {
            thisMonthConnected = true;
            const ts = call.last_submitted_at || call.call_initiated_at;
            if (!thisMonthConnectedAt || (ts && ts > thisMonthConnectedAt)) {
              thisMonthConnectedAt = ts;
            }
          }
        } else if (isCurrentMonth && call.quality_review_status !== 'INVALID') {
          thisMonthAttempted = true;
        }
      }
    }

    const thisMonthStatus: 'connected' | 'attempted' | 'pending' = thisMonthConnected
      ? 'connected'
      : thisMonthAttempted
      ? 'attempted'
      : 'pending';

    const yearlyConnectedMonthKeys = Array.from(connectedMonthKeys).sort();
    const summary: MentorStudentCoverageSummary = {
      profileKey,
      admissionNumbers,
      thisMonthStatus,
      thisMonthConnectedAt,
      yearlyConnectedMonths: yearlyConnectedMonthKeys.length,
      yearlyConnectedMonthKeys,
    };

    coverageByKey[profileKey] = summary;
    admissionNumbers.forEach((adm) => {
      coverageByKey[adm] = summary;
    });

    profiles.push({
      profileKey,
      primaryStudent,
      admissionNumbers,
      batches: Array.from(batchesSet),
      courses: Array.from(coursesSet),
      records,
      thisMonthStatus,
      thisMonthConnectedAt,
      yearlyConnectedMonths: summary.yearlyConnectedMonths,
      yearlyConnectedMonthKeys,
    });
  });

  profiles.sort((a, b) =>
    cleanMentorDisplayText(a.primaryStudent.user_name).localeCompare(
      cleanMentorDisplayText(b.primaryStudent.user_name)
    )
  );

  const totalCount = profiles.length;
  const connectedCount = profiles.filter((p) => p.thisMonthStatus === 'connected').length;
  const pendingCount = Math.max(0, totalCount - connectedCount);
  const workingDaysLeft = getWorkingDaysLeftInMonthIST(todayIST);
  const suggestedDaily = pendingCount > 0 ? Math.ceil(pendingCount / workingDaysLeft) : 0;

  return {
    profiles,
    coverageByKey,
    totalCount,
    connectedCount,
    pendingCount,
    workingDaysLeft,
    suggestedDaily,
    currentMonthKey,
  };
}

export function computeMentorDueFollowups(
  mentorId: string,
  students: Student[],
  externalLeads: ExternalLead[],
  callLogs: CallLog[],
  todayIST: string = getTodayCalendarDate()
): MentorDueFollowupItem[] {
  const studentsByAdm = new Map<string, Student>();
  for (const s of students || []) {
    if (!s.deleted_at && s.status !== 'DEACTIVE') studentsByAdm.set(s.admission_no, s);
  }
  const leadsById = new Map<string, ExternalLead>();
  for (const l of externalLeads || []) {
    leadsById.set(l.id, l);
  }

  // Deduplicate by target (studentId or leadId), keeping the most recent active pending follow-up
  const latestByTarget = new Map<string, MentorDueFollowupItem & { sortTs: string }>();

  for (const call of callLogs || []) {
    if (call.mentor_id !== mentorId) continue;
    if (!call.follow_up_date) continue;
    if (call.follow_up_status === 'COMPLETED' || call.follow_up_status === 'CLEARED') continue;
    if (call.follow_up_date > todayIST) continue;

    const targetKey = call.lead_id ? `lead:${call.lead_id}` : `stu:${call.student_id}`;
    const lead = call.lead_id ? leadsById.get(call.lead_id) : undefined;
    const student = !call.lead_id ? studentsByAdm.get(call.student_id) : undefined;
    if (!student && !lead) continue;

    const ts = call.last_submitted_at || call.call_initiated_at || '';
    const existing = latestByTarget.get(targetKey);
    if (existing && existing.sortTs >= ts) continue;

    latestByTarget.set(targetKey, {
      id: `fu-${call.id}`,
      callLogId: call.id,
      studentId: call.student_id,
      leadId: call.lead_id,
      targetName: cleanMentorDisplayText(lead ? lead.name : student!.user_name),
      batchOrSource: cleanMentorDisplayText(
        lead
          ? lead.source_list || lead.source || 'Outreach'
          : student!.batch_name || 'Batch'
      ),
      followUpDate: call.follow_up_date,
      followUpTime: call.follow_up_time || '10:00',
      isOverdue: call.follow_up_date < todayIST,
      sortTs: ts,
    });
  }

  return Array.from(latestByTarget.values())
    .map(({ sortTs: _sortTs, ...item }) => item)
    .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate) || a.targetName.localeCompare(b.targetName));
}

export interface StudentAdmissionEstimateResult {
  profileKey: string;
  possibility: AdmissionPossibilityLevel;
  suggestedPossibility: AdmissionPossibilityLevel;
  reason: string;
  isEstimate: true;
  isOverridden: boolean;
  connectedCallsCount: number;
  connectedMonthsCount: number;
  lastConnectedDate?: string;
  override?: StudentAdmissionOverride;
}

const POSITIVE_ADMISSION_TERMS = [
  'will join',
  'continuing',
  'continue next year',
  'next year',
  'renew',
  'interested',
  'agreed',
  'confirmed',
  'confirm',
  'admission lega',
  'admission legi',
  'admission lenge',
  'positive',
  'satisfied',
  'happy with',
  'retain',
];

const NEGATIVE_ADMISSION_TERMS = [
  'not join',
  'not joining',
  'will not continue',
  'leaving',
  'drop',
  'discontinu',
  'shifting',
  'transfer',
  'fee issue',
  'too expensive',
  'nahi lega',
  'nahi padhega',
  'cancel admission',
  'unhappy',
  'dissatisfied',
];

export function computeStudentAdmissionEstimate(
  profileKey: string,
  admNos: string[],
  callLogs: CallLog[],
  override?: StudentAdmissionOverride | null
): StudentAdmissionEstimateResult {
  const admSet = new Set(admNos);
  const relevant = (callLogs || [])
    .filter((c) => !c.lead_id && admSet.has(c.student_id))
    .sort((a, b) =>
      String(b.last_submitted_at || b.call_initiated_at).localeCompare(
        String(a.last_submitted_at || a.call_initiated_at)
      )
    );

  const validConnected = relevant.filter((c) => isValidConnectedCallForCoverage(c));
  const connectedMonths = new Set(
    validConnected
      .map((c) => String(c.calendar_date || c.call_date || '').slice(0, 7))
      .filter((ym) => /^\d{4}-\d{2}$/.test(ym))
  );

  let suggested: AdmissionPossibilityLevel = 'Not Enough Data';
  let suggestedReason = 'No valid connected calls recorded yet.';

  if (validConnected.length > 0) {
    const combinedRemarks = validConnected
      .slice(0, 5)
      .map((c) => String(c.remark || '').toLowerCase())
      .join(' | ');

    const posHits = POSITIVE_ADMISSION_TERMS.filter((t) => combinedRemarks.includes(t));
    const negHits = NEGATIVE_ADMISSION_TERMS.filter((t) => combinedRemarks.includes(t));

    if (negHits.length > 0 && negHits.length >= posHits.length) {
      suggested = 'Low';
      suggestedReason = `${validConnected.length} connected call(s) across ${connectedMonths.size} month(s); remarks mention "${negHits[0]}"`;
    } else if (
      connectedMonths.size >= 3 ||
      (validConnected.length >= 2 && posHits.length > 0) ||
      (validConnected.length >= 1 && posHits.length > 0 && negHits.length === 0)
    ) {
      suggested = 'High';
      suggestedReason = posHits.length > 0
        ? `${validConnected.length} connected call(s) across ${connectedMonths.size} month(s); positive parent remark ("${posHits[0]}")`
        : `${validConnected.length} connected calls across ${connectedMonths.size} months showing consistent parent engagement`;
    } else if (validConnected.length >= 2) {
      suggested = 'Medium';
      suggestedReason = `${validConnected.length} connected calls across ${connectedMonths.size} month(s); neutral remarks`;
    } else {
      suggested = 'Medium';
      suggestedReason = `1 valid connected call recorded; more follow-ups needed to confirm intent`;
    }
  }

  return {
    profileKey,
    possibility: override ? override.possibility : suggested,
    suggestedPossibility: suggested,
    reason: override ? override.reason : suggestedReason,
    isEstimate: true,
    isOverridden: Boolean(override),
    connectedCallsCount: validConnected.length,
    connectedMonthsCount: connectedMonths.size,
    lastConnectedDate: validConnected[0]?.calendar_date,
    override: override || undefined,
  };
}

export function formatShortISTDateLabel(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  });
}

export function formatSpokeWithOrReason(call: Partial<CallLog>): string {
  if (call.call_connected === 'YES') return call.spoke_with || 'Connected';
  if (call.call_connected === 'NO') return call.not_connected_reason || 'Not connected';
  if (call.disposition === 'CONNECTED') return call.spoke_with || 'Connected';
  if (call.disposition === 'WRONG_NUMBER') return 'Wrong Number';
  if (call.disposition === 'SWITCHED_OFF') return 'Switched Off';
  if (call.disposition === 'NOT_REACHABLE') return 'Not Reachable';
  if (call.disposition === 'BUSY') return 'Busy';
  return cleanMentorDisplayText(String(call.disposition || '—').replace(/_/g, ' '));
}
