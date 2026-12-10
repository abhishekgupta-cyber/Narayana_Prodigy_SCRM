/**
 * Narayana Prodigy CRM - Exam Analysis Calculation, Validation & Seed Engine
 * Implements pure analytics, automatic student categorization, consecutive decline detection,
 * Excel/CSV import validation, parent WhatsApp message builder, and deterministic initial seeding
 * mapped to real CRM students and mentors.
 */

import * as XLSX from 'xlsx';
import {
  ExamBatchSummary,
  ExamCallRecord,
  ExamCategory,
  ExamDefinition,
  ExamMentorSummary,
  ExamRulesConfig,
  ExamScoreRecord,
  ExamStudentGroup,
  ExamSubjectSummary,
  Student,
  User,
} from '../types/crm';

export const DEFAULT_EXAM_RULES: ExamRulesConfig = {
  topperMinPct: 85,
  goodMinPct: 60,
  averageMinPct: 40,
  dropAlertPts: 15,
  consecutiveDeclineCount: 2,
};

export function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function avgNumbers(nums: number[]): number | null {
  if (!nums || nums.length === 0) return null;
  const sum = nums.reduce((acc, v) => acc + v, 0);
  return round1(sum / nums.length);
}

export function inferSubjectsForCourse(courseName: string): string[] {
  const lower = String(courseName || '').toLowerCase();
  if (lower.includes('neet') || lower.includes('nseb') || lower.includes('bio') || lower.includes('bpc')) {
    return ['Physics', 'Chemistry', 'Biology'];
  }
  if (lower.includes('ioqm') || lower.includes('nmtc') || lower.includes('rmo') || lower.includes('math')) {
    return ['Algebra & Number Theory', 'Geometry', 'Combinatorics'];
  }
  if (lower.includes('nsec')) {
    return ['Physical Chemistry', 'Organic Chemistry', 'Inorganic Chemistry'];
  }
  if (lower.includes('nsep') || lower.includes('physics')) {
    return ['Mechanics', 'Electrodynamics', 'Optics & Modern Physics'];
  }
  if (lower.includes('horizon') || lower.includes('roots') || lower.includes('foundation')) {
    return ['Mathematics', 'Science', 'Mental Ability'];
  }
  return ['Physics', 'Chemistry', 'Mathematics'];
}

export function buildDefaultExamSeedData(
  students: Student[],
  users: User[],
  academicSessionId: string = 'session-2026-27'
): {
  examDefinitions: ExamDefinition[];
  examScores: ExamScoreRecord[];
  examCallFollowups: ExamCallRecord[];
} {
  const activeStudents = students.filter(
    (s) =>
      !s.deleted_at &&
      (!s.academic_session_id || s.academic_session_id === academicSessionId)
  );
  const pool = activeStudents.length > 0 ? activeStudents : students.filter((s) => !s.deleted_at);
  if (pool.length === 0) {
    return { examDefinitions: [], examScores: [], examCallFollowups: [] };
  }

  // Pick up to 3 top populated courses so filters & multi-course analytics look rich
  const byCourse = new Map<string, Student[]>();
  pool.forEach((s) => {
    const course = (s.course_name || s.batch_name || 'Prodigy Foundation').trim();
    if (!byCourse.has(course)) byCourse.set(course, []);
    byCourse.get(course)!.push(s);
  });

  const topCourses = Array.from(byCourse.entries())
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3);

  const chosenCourses =
    topCourses.length > 0
      ? topCourses
      : Array.from(byCourse.entries()).slice(0, 1);

  const examSpecs = [
    { name: 'Unit Test 1', date: '2026-08-18', suffix: 'ut1' },
    { name: 'Mid-Term Assessment', date: '2026-09-22', suffix: 'mid' },
    { name: 'Unit Test 2', date: '2026-10-25', suffix: 'ut2' },
  ];

  // Deterministic archetypes across student indices so every category & insight is represented
  const archetypes: {
    base: [number, number, number];
    deltas: [number, number]; // [mid delta vs base, ut2 delta vs mid]
    absentExamIdx?: number;
    absentSubIdx?: number;
  }[] = [
    { base: [86, 88, 91], deltas: [3, 3] }, // Topper steady climb
    { base: [74, 70, 76], deltas: [-5, -14] }, // Dropped >= 15 pts -> At-Risk
    { base: [64, 62, 66], deltas: [-9, -11] }, // 2 consecutive declines -> At-Risk
    { base: [90, 92, 89], deltas: [2, 2] }, // Topper rank #1/#2
    { base: [36, 33, 39], deltas: [-2, -3] }, // Below 40% -> At-Risk
    { base: [68, 71, 65], deltas: [5, 4] }, // Good improving
    { base: [52, 55, 50], deltas: [4, -18], absentExamIdx: 2 }, // Absent in UT2
    { base: [78, 82, 75], deltas: [5, 5] }, // Topper/Good climber
    { base: [47, 45, 49], deltas: [3, 4] }, // Average steady
    { base: [81, 84, 79], deltas: [-10, -12] }, // Consecutive decline from 81 -> 71 -> 59
    { base: [58, 62, 55], deltas: [6, 7] }, // Average -> Good Most Improved
    { base: [38, 35, 41], deltas: [8, 9] }, // Recovered from fail to pass
  ];

  const examDefinitions: ExamDefinition[] = [];
  const examScores: ExamScoreRecord[] = [];
  const examCallFollowups: ExamCallRecord[] = [];
  const nowIso = new Date().toISOString();
  const mentorsById = new Map(users.map((u) => [u.id, u]));

  let globalStudentIdx = 0;

  chosenCourses.forEach(([courseName, courseStudents], cIdx) => {
    const subjects = inferSubjectsForCourse(courseName);
    const sampleStudents = courseStudents.slice(0, 8);

    examSpecs.forEach((spec, eIdx) => {
      const examId = `examdef-demo-${cIdx}-${spec.suffix}`;
      examDefinitions.push({
        id: examId,
        name: spec.name,
        academicSessionId,
        date: spec.date,
        course: courseName,
        subjects,
        maxMarks: 100,
        passPct: 35,
        isDemo: true,
        createdBy: 'CRM System Seed',
        createdAt: nowIso,
      });

      sampleStudents.forEach((st, sIdx) => {
        const arch = archetypes[(globalStudentIdx + sIdx) % archetypes.length];
        const isFullAbsent = arch.absentExamIdx === eIdx && arch.absentSubIdx === undefined;

        subjects.forEach((subj, subIdx) => {
          const baseVal = arch.base[subIdx % arch.base.length];
          let val = baseVal;
          if (eIdx === 1) val = baseVal + arch.deltas[0];
          if (eIdx === 2) val = baseVal + arch.deltas[0] + arch.deltas[1];
          val = Math.max(18, Math.min(98, Math.round(val)));

          const isSubAbsent =
            isFullAbsent || (arch.absentExamIdx === eIdx && arch.absentSubIdx === subIdx);

          examScores.push({
            id: `exsc-${examId}-${st.admission_no}-${subIdx}`,
            examId,
            studentId: st.admission_no,
            subject: subj,
            maxMarks: 100,
            obtainedMarks: isSubAbsent ? null : val,
            status: isSubAbsent ? 'Absent' : 'Present',
            uploadedAt: nowIso,
          });
        });

        // Pre-populate 1 realistic call status on UT2 so progress bar shows active workflow
        if (eIdx === 2 && (arch.base[0] < 40 || arch.absentExamIdx === 2)) {
          const mentor = st.mentor_id ? mentorsById.get(st.mentor_id) : undefined;
          const mentorName = mentor?.name || st.mentor_name || 'Unassigned';
          if (sIdx % 2 === 0) {
            examCallFollowups.push({
              key: `${examId}::${st.admission_no}`,
              examId,
              studentId: st.admission_no,
              assignedMentorId: mentor?.id || st.mentor_id || '',
              assignedMentorName: mentorName === 'Unassigned' ? '' : mentorName,
              callStatus: arch.absentExamIdx === 2 ? 'Callback' : 'Parent Spoke',
              followUpDate: '2026-10-28',
              notes:
                arch.absentExamIdx === 2
                  ? 'Parent cited fever; scheduled remedial test attempt.'
                  : 'Discussed weak areas with father; extra doubt slot assigned.',
              updatedAt: nowIso,
              updatedBy: mentorName === 'Unassigned' ? 'Abhishek Gupta' : mentorName,
            });
          }
        }
      });
    });

    globalStudentIdx += sampleStudents.length;
  });

  return { examDefinitions, examScores, examCallFollowups };
}

export function evaluateExamGroups(params: {
  examDefinitions: ExamDefinition[];
  examScores: ExamScoreRecord[];
  students: Student[];
  users: User[];
  rules: ExamRulesConfig;
  attendanceByStudent?: Map<string, number>;
}): {
  allGroups: ExamStudentGroup[];
  byStudent: Map<string, ExamStudentGroup[]>;
  byExam: Map<string, ExamStudentGroup[]>;
} {
  const { examDefinitions, examScores, students, users, rules, attendanceByStudent } = params;

  const studentByAdm = new Map<string, Student>();
  students.forEach((s) => {
    if (!s.deleted_at && !studentByAdm.has(s.admission_no)) {
      studentByAdm.set(s.admission_no, s);
    }
  });

  const userById = new Map<string, User>();
  users.forEach((u) => userById.set(u.id, u));

  const examById = new Map<string, ExamDefinition>();
  examDefinitions.forEach((e) => examById.set(e.id, e));

  // Group scores by examId::studentId
  const scoreBuckets = new Map<string, ExamScoreRecord[]>();
  examScores.forEach((sc) => {
    const exam = examById.get(sc.examId);
    const st = studentByAdm.get(sc.studentId);
    if (!exam || !st) return;
    const key = `${exam.id}::${st.admission_no}`;
    if (!scoreBuckets.has(key)) scoreBuckets.set(key, []);
    scoreBuckets.get(key)!.push(sc);
  });

  const rawGroups: ExamStudentGroup[] = [];

  scoreBuckets.forEach((scores, key) => {
    const [examId, studentId] = key.split('::');
    const exam = examById.get(examId)!;
    const student = studentByAdm.get(studentId)!;

    // Deduplicate scores by normalized subject name (keep latest)
    const subjectMap = new Map<string, ExamScoreRecord>();
    scores.forEach((sc) => {
      subjectMap.set(sc.subject.trim().toLowerCase(), sc);
    });
    const uniqueScores = Array.from(subjectMap.values());

    // Absent must NEVER be counted as 0 in mean
    const presentScores = uniqueScores.filter(
      (sc) => sc.status === 'Present' && sc.obtainedMarks !== null && !Number.isNaN(sc.obtainedMarks)
    );
    const obtainedMarks = presentScores.reduce((acc, sc) => acc + Number(sc.obtainedMarks || 0), 0);
    const maxMarks = presentScores.reduce((acc, sc) => acc + Number(sc.maxMarks || exam.maxMarks || 100), 0);
    const percentage = presentScores.length > 0 && maxMarks > 0 ? round1((obtainedMarks / maxMarks) * 100) : null;

    const resultStatus: 'Pass' | 'Fail' | 'Absent' =
      percentage === null ? 'Absent' : percentage >= exam.passPct ? 'Pass' : 'Fail';

    let weakestSubject: ExamStudentGroup['weakestSubject'] = null;
    if (presentScores.length > 0) {
      const sortedWeak = [...presentScores]
        .map((sc) => ({
          subject: sc.subject,
          obtained: Number(sc.obtainedMarks || 0),
          maxMarks: Number(sc.maxMarks || exam.maxMarks || 100),
          pct: round1(((Number(sc.obtainedMarks || 0)) / Math.max(1, Number(sc.maxMarks || exam.maxMarks || 100))) * 100),
        }))
        .sort((a, b) => a.pct - b.pct);
      weakestSubject = sortedWeak[0];
    }

    const mentorUser = student.mentor_id ? userById.get(student.mentor_id) : undefined;
    const mentorId = student.mentor_id || '';
    const mentorName = mentorUser?.name || (student.mentor_name && student.mentor_name !== 'Unassigned' ? student.mentor_name : 'Unassigned');
    const attPct = attendanceByStudent?.get(student.admission_no) ?? student.attendance_percentage ?? null;

    rawGroups.push({
      key,
      exam,
      student,
      mentorId,
      mentorName,
      scores: uniqueScores,
      obtainedMarks,
      maxMarks,
      percentage,
      resultStatus,
      category: percentage === null ? 'Absent' : 'Average',
      rank: null,
      appearedInExam: 0,
      percentile: null,
      prevPercentage: null,
      prev2Percentage: null,
      prevExamName: '',
      deltaPts: null,
      consecutiveDeclines: false,
      isLatestForStudent: false,
      attendancePct: attPct !== null && attPct !== undefined ? round1(Number(attPct)) : null,
      weakestSubject,
      reasons: [],
      talkingPoints: '',
      sparkline: [],
    });
  });

  // Sort chronologically by exam date then exam name
  rawGroups.sort(
    (a, b) => a.exam.date.localeCompare(b.exam.date) || a.exam.name.localeCompare(b.exam.name)
  );

  // Build per-student history & previous exam delta + sparkline + consecutive decline
  const byStudent = new Map<string, ExamStudentGroup[]>();
  rawGroups.forEach((g) => {
    if (!byStudent.has(g.student.admission_no)) byStudent.set(g.student.admission_no, []);
    byStudent.get(g.student.admission_no)!.push(g);
  });

  byStudent.forEach((hist) => {
    const sparkPoints = hist.map((item) => ({
      examId: item.exam.id,
      examName: item.exam.name,
      percentage: item.percentage,
    }));
    hist.forEach((g, idx) => {
      g.sparkline = sparkPoints;
      g.isLatestForStudent = idx === hist.length - 1;
      if (idx > 0) {
        g.prevPercentage = hist[idx - 1].percentage;
        g.prevExamName = hist[idx - 1].exam.name;
      }
      if (idx > 1) {
        g.prev2Percentage = hist[idx - 2].percentage;
      }
      if (g.percentage !== null && g.prevPercentage !== null) {
        g.deltaPts = round1(g.percentage - g.prevPercentage);
      }
      const neededConsec = Math.max(2, rules.consecutiveDeclineCount || 2);
      if (idx >= neededConsec - 1) {
        // Check strictly decreasing percentages across recent window (if 2 consecutive declines => 3 exams or 2 drops? Match reference: a < b && b < c across last 3 points, or if 2 drops)
        if (idx >= 2) {
          const p0 = g.percentage;
          const p1 = hist[idx - 1].percentage;
          const p2 = hist[idx - 2].percentage;
          g.consecutiveDeclines =
            p0 !== null && p1 !== null && p2 !== null && p0 < p1 && p1 < p2;
        }
      }
    });
  });

  // Compute rank and percentile per examId
  const byExam = new Map<string, ExamStudentGroup[]>();
  rawGroups.forEach((g) => {
    if (!byExam.has(g.exam.id)) byExam.set(g.exam.id, []);
    byExam.get(g.exam.id)!.push(g);
  });

  byExam.forEach((examGroups) => {
    const appeared = examGroups
      .filter((g) => g.percentage !== null)
      .sort((a, b) => (b.percentage ?? 0) - (a.percentage ?? 0) || b.obtainedMarks - a.obtainedMarks);
    const n = appeared.length;
    appeared.forEach((g, idx) => {
      g.rank = idx + 1;
      g.appearedInExam = n;
      g.percentile = n <= 1 ? 100 : Math.round(((n - idx - 1) / (n - 1)) * 100);
    });
  });

  // Assign reasons, talkingPoints, and automatic Category
  rawGroups.forEach((g) => {
    const reasons: string[] = [];
    if (g.percentage === null) {
      reasons.push('Exam absent');
    } else {
      if (g.percentage < rules.averageMinPct) {
        reasons.push(`Below ${rules.averageMinPct}% (${g.percentage}%)`);
      }
      if (g.prevPercentage !== null && g.prevPercentage - g.percentage >= rules.dropAlertPts) {
        reasons.push(`Dropped ${round1(g.prevPercentage - g.percentage)} pts vs ${g.prevExamName}`);
      }
      if (g.consecutiveDeclines) {
        reasons.push('2 consecutive declines');
      }
      const absentSubjects = g.scores.filter((s) => s.status !== 'Present').map((s) => s.subject);
      if (absentSubjects.length > 0) {
        reasons.push(`Absent in: ${absentSubjects.join(', ')}`);
      }
    }
    if (g.attendancePct !== null && g.attendancePct < 75) {
      reasons.push(`Low Attendance (${g.attendancePct}%)`);
    }

    g.reasons = reasons;

    if (g.percentage === null) {
      g.category = 'Absent';
    } else if (
      g.percentage < rules.averageMinPct ||
      (g.prevPercentage !== null && g.prevPercentage - g.percentage >= rules.dropAlertPts) ||
      g.consecutiveDeclines
    ) {
      g.category = 'At-Risk';
    } else if (g.percentage >= rules.topperMinPct) {
      g.category = 'Topper';
    } else if (g.percentage >= rules.goodMinPct) {
      g.category = 'Good';
    } else {
      g.category = 'Average';
    }

    // Build clear talking points for mentor calling
    if (g.percentage === null) {
      g.talkingPoints =
        'Student was absent in this exam. Confirm reason with parents, review preparation status, and share upcoming test schedule.';
    } else {
      const parts: string[] = [];
      if (g.weakestSubject) {
        parts.push(
          `Weakest subject: ${g.weakestSubject.subject} (${g.weakestSubject.obtained}/${g.weakestSubject.maxMarks}, ${g.weakestSubject.pct}%).`
        );
      }
      if (g.prevPercentage !== null && g.prevPercentage - g.percentage >= rules.dropAlertPts) {
        parts.push(
          `Score dropped by ${round1(g.prevPercentage - g.percentage)} pts compared to ${g.prevExamName}.`
        );
      }
      if (g.consecutiveDeclines) {
        parts.push('Continuous decline across last 2 exam transitions — needs academic counselling.');
      }
      if (g.percentage < rules.averageMinPct) {
        parts.push(`Overall ${g.percentage}% is below the ${rules.averageMinPct}% safe benchmark.`);
      }
      if (g.attendancePct !== null && g.attendancePct < 75) {
        parts.push(`Class attendance is ${g.attendancePct}% (<75%).`);
      }
      g.talkingPoints = parts.join(' ') || 'Review overall subject consistency with parents.';
    }
  });

  return { allGroups: rawGroups, byStudent, byExam };
}

export interface ExamDashboardMetrics {
  totalRecords: number;
  appearedCount: number;
  absentCount: number;
  averagePct: number | null;
  passPct: number;
  needCallCount: number;
  topper: ExamStudentGroup | null;
  categoryCounts: Record<ExamCategory, number>;
  resultStatusCounts: { Pass: number; Fail: number; Absent: number };
  top3Podium: ExamStudentGroup[];
  bands: { label: string; count: number; pct: number }[];
  subjectSummaries: ExamSubjectSummary[];
  mentorSummaries: ExamMentorSummary[];
  batchSummaries: ExamBatchSummary[];
  examTrendSeries: { examId: string; examName: string; date: string; appeared: number; averagePct: number | null; passPct: number }[];
  mostImproved: ExamStudentGroup | null;
  biggestDecline: ExamStudentGroup | null;
  weakestSubjectOverall: ExamSubjectSummary | null;
  consecutiveDeclineGroups: ExamStudentGroup[];
  needsAttentionPreview: ExamStudentGroup[];
}

export function computeExamDashboardMetrics(params: {
  scopedGroups: ExamStudentGroup[];
  trendScopeGroups: ExamStudentGroup[];
  rules: ExamRulesConfig;
}): ExamDashboardMetrics {
  const { scopedGroups, trendScopeGroups, rules } = params;
  const appeared = scopedGroups.filter((g) => g.percentage !== null);
  const absentCount = scopedGroups.filter((g) => g.category === 'Absent').length;
  const averagePct = avgNumbers(appeared.map((g) => g.percentage as number));
  const passCount = appeared.filter((g) => g.resultStatus === 'Pass').length;
  const passPct = appeared.length > 0 ? Math.round((passCount / appeared.length) * 100) : 0;

  const ranked = [...appeared].sort(
    (a, b) => (b.percentage ?? 0) - (a.percentage ?? 0) || b.obtainedMarks - a.obtainedMarks
  );
  const topper = ranked[0] || null;
  const top3Podium = ranked.slice(0, 3);

  const categoryCounts: Record<ExamCategory, number> = {
    Topper: 0,
    Good: 0,
    Average: 0,
    'At-Risk': 0,
    Absent: 0,
  };
  scopedGroups.forEach((g) => {
    categoryCounts[g.category] += 1;
  });

  const needCallCount = categoryCounts['At-Risk'] + categoryCounts.Absent;

  const resultStatusCounts = {
    Pass: scopedGroups.filter((g) => g.resultStatus === 'Pass').length,
    Fail: scopedGroups.filter((g) => g.resultStatus === 'Fail').length,
    Absent: scopedGroups.filter((g) => g.resultStatus === 'Absent').length,
  };

  const bandDefs: [string, number, number][] = [
    ['Below 40%', 0, 40],
    ['40–60%', 40, 60],
    ['60–75%', 60, 75],
    ['75%+', 75, 1000],
  ];
  const bands = bandDefs.map(([label, min, max]) => {
    const count = appeared.filter((g) => (g.percentage as number) >= min && (g.percentage as number) < max).length;
    return {
      label,
      count,
      pct: appeared.length > 0 ? Math.round((count / appeared.length) * 100) : 0,
    };
  });

  // Subject Summaries
  const subMap = new Map<string, { group: ExamStudentGroup; sc: ExamScoreRecord }[]>();
  scopedGroups.forEach((g) => {
    g.scores.forEach((sc) => {
      if (!subMap.has(sc.subject)) subMap.set(sc.subject, []);
      subMap.get(sc.subject)!.push({ group: g, sc });
    });
  });

  const subjectSummaries: ExamSubjectSummary[] = Array.from(subMap.entries())
    .map(([subject, entries]) => {
      const pres = entries.filter((e) => e.sc.status === 'Present' && e.sc.obtainedMarks !== null);
      const pcts = pres.map((e) =>
        round1(((e.sc.obtainedMarks || 0) / Math.max(1, e.sc.maxMarks || e.group.exam.maxMarks || 100)) * 100)
      );
      const passSubCount = pres.filter((e, idx) => pcts[idx] >= e.group.exam.passPct).length;
      return {
        subject,
        appeared: pres.length,
        absent: entries.length - pres.length,
        averagePct: avgNumbers(pcts),
        highestPct: pcts.length > 0 ? Math.max(...pcts) : null,
        lowestPct: pcts.length > 0 ? Math.min(...pcts) : null,
        passPct: pres.length > 0 ? Math.round((passSubCount / pres.length) * 100) : 0,
        needsAttention: pcts.filter((p) => p < rules.averageMinPct).length,
      };
    })
    .sort((a, b) => (a.averagePct ?? 999) - (b.averagePct ?? 999));

  // Mentor Summaries
  const mentorMap = new Map<string, { mentorId: string; mentorName: string; groups: ExamStudentGroup[] }>();
  scopedGroups.forEach((g) => {
    const key = g.mentorId || g.mentorName || 'Unassigned';
    if (!mentorMap.has(key)) {
      mentorMap.set(key, { mentorId: g.mentorId, mentorName: g.mentorName || 'Unassigned', groups: [] });
    }
    mentorMap.get(key)!.groups.push(g);
  });

  const mentorSummaries: ExamMentorSummary[] = Array.from(mentorMap.values())
    .map(({ mentorId, mentorName, groups }) => {
      const pres = groups.filter((g) => g.percentage !== null);
      return {
        mentorId,
        mentorName,
        studentsCount: groups.length,
        appearedCount: pres.length,
        averagePct: avgNumbers(pres.map((g) => g.percentage as number)),
        belowThresholdCount: pres.filter((g) => (g.percentage as number) < rules.averageMinPct).length,
        atRiskCount: groups.filter((g) => g.category === 'At-Risk' || g.category === 'Absent').length,
      };
    })
    .sort((a, b) => (b.averagePct ?? -1) - (a.averagePct ?? -1));

  // Batch Summaries
  const batchMap = new Map<string, ExamStudentGroup[]>();
  scopedGroups.forEach((g) => {
    const bName = (g.student.batch_name || g.exam.course || 'General').trim();
    if (!batchMap.has(bName)) batchMap.set(bName, []);
    batchMap.get(bName)!.push(g);
  });

  const batchSummaries: ExamBatchSummary[] = Array.from(batchMap.entries())
    .map(([batchName, groups]) => {
      const pres = groups.filter((g) => g.percentage !== null);
      const sorted = [...pres].sort((a, b) => (b.percentage ?? 0) - (a.percentage ?? 0));
      const pCount = pres.filter((g) => g.resultStatus === 'Pass').length;
      return {
        batchName,
        studentsCount: groups.length,
        appearedCount: pres.length,
        averagePct: avgNumbers(pres.map((g) => g.percentage as number)),
        passPct: pres.length > 0 ? Math.round((pCount / pres.length) * 100) : 0,
        topperName: sorted[0]?.student.user_name || '—',
        topperPct: sorted[0]?.percentage ?? null,
        atRiskCount: groups.filter((g) => g.category === 'At-Risk').length,
        absentCount: groups.filter((g) => g.category === 'Absent').length,
      };
    })
    .sort((a, b) => (b.averagePct ?? -1) - (a.averagePct ?? -1));

  // Exam-wise Trend Series across trendScopeGroups (grouped by exam name+date)
  const trendMap = new Map<string, { examId: string; examName: string; date: string; groups: ExamStudentGroup[] }>();
  trendScopeGroups.forEach((g) => {
    const key = `${g.exam.date}::${g.exam.name}`;
    if (!trendMap.has(key)) {
      trendMap.set(key, { examId: g.exam.id, examName: g.exam.name, date: g.exam.date, groups: [] });
    }
    trendMap.get(key)!.groups.push(g);
  });

  const examTrendSeries = Array.from(trendMap.values())
    .sort((a, b) => a.date.localeCompare(b.date) || a.examName.localeCompare(b.examName))
    .map((entry) => {
      const pres = entry.groups.filter((g) => g.percentage !== null);
      const pCount = pres.filter((g) => g.resultStatus === 'Pass').length;
      return {
        examId: entry.examId,
        examName: entry.examName,
        date: entry.date,
        appeared: pres.length,
        averagePct: avgNumbers(pres.map((g) => g.percentage as number)),
        passPct: pres.length > 0 ? Math.round((pCount / pres.length) * 100) : 0,
      };
    });

  // Automatic Performance Insights
  const withDelta = appeared.filter((g) => g.deltaPts !== null);
  const mostImproved =
    [...withDelta].filter((g) => (g.deltaPts ?? 0) > 0).sort((a, b) => (b.deltaPts ?? 0) - (a.deltaPts ?? 0))[0] || null;
  const biggestDecline =
    [...withDelta].filter((g) => (g.deltaPts ?? 0) < 0).sort((a, b) => (a.deltaPts ?? 0) - (b.deltaPts ?? 0))[0] || null;
  const weakestSubjectOverall = subjectSummaries.length > 0 ? subjectSummaries[0] : null;
  const consecutiveDeclineGroups = scopedGroups.filter((g) => g.consecutiveDeclines);
  const needsAttentionPreview = scopedGroups
    .filter((g) => g.category === 'At-Risk' || g.category === 'Absent')
    .sort((a, b) => (a.percentage ?? -1) - (b.percentage ?? -1))
    .slice(0, 6);

  return {
    totalRecords: scopedGroups.length,
    appearedCount: appeared.length,
    absentCount,
    averagePct,
    passPct,
    needCallCount,
    topper,
    categoryCounts,
    resultStatusCounts,
    top3Podium,
    bands,
    subjectSummaries,
    mentorSummaries,
    batchSummaries,
    examTrendSeries,
    mostImproved,
    biggestDecline,
    weakestSubjectOverall,
    consecutiveDeclineGroups,
    needsAttentionPreview,
  };
}

export interface ParsedExamUploadRow {
  rowIndex: number;
  admissionNo: string;
  studentName: string;
  subject: string;
  maxMarks: number;
  obtainedMarks: number | null;
  status: 'Present' | 'Absent';
  isValid: boolean;
  errorMessage: string;
  warningMessage: string;
  hasExistingConflict: boolean;
}

export interface ParsedExamUploadResult {
  fileName: string;
  formatDetected: 'LONG' | 'WIDE';
  rows: ParsedExamUploadRow[];
  validCount: number;
  errorCount: number;
  conflictCount: number;
  validScores: ExamScoreRecord[];
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export async function validateAndParseExamUpload(
  file: File,
  targetExam: ExamDefinition,
  students: Student[],
  existingScores: ExamScoreRecord[]
): Promise<ParsedExamUploadResult> {
  const buf = await file.arrayBuffer();
  return validateExamWorkbookBuffer(buf, file.name, targetExam, students, existingScores);
}

export function validateExamWorkbookBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  targetExam: ExamDefinition,
  students: Student[],
  existingScores: ExamScoreRecord[]
): ParsedExamUploadResult {
  const lowerName = (fileName || '').toLowerCase();
  let wb: XLSX.WorkBook;
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const bytes = new Uint8Array(buffer);
    let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (text.includes('\uFFFD')) {
      try {
        text = new TextDecoder('windows-1252').decode(bytes);
      } catch {
        // keep utf-8 fallback
      }
    }
    text = text.replace(/^\uFEFF/, '');
    wb = XLSX.read(text, { type: 'string' });
  } else {
    wb = XLSX.read(buffer, { type: 'array' });
  }
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('Uploaded file has no readable worksheet.');
  }
  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], { defval: '' });
  if (rawRows.length === 0) {
    throw new Error('Uploaded file contains no data rows.');
  }

  const studentMap = new Map<string, Student>();
  students.forEach((s) => {
    if (!s.deleted_at) {
      studentMap.set(s.admission_no.trim().toLowerCase(), s);
    }
  });

  const examSubjectMap = new Map<string, string>();
  targetExam.subjects.forEach((sub) => {
    examSubjectMap.set(sub.trim().toLowerCase(), sub);
  });

  const existingKeys = new Set<string>();
  existingScores.forEach((sc) => {
    if (sc.examId === targetExam.id) {
      existingKeys.add(`${sc.studentId.trim().toLowerCase()}::${sc.subject.trim().toLowerCase()}`);
    }
  });

  const headers = Object.keys(rawRows[0] || {});
  const hasSubjectCol = headers.some((h) => ['subject', 'subjectname'].includes(normalizeHeader(h)));
  const formatDetected: 'LONG' | 'WIDE' = hasSubjectCol ? 'LONG' : 'WIDE';

  const parsedRows: ParsedExamUploadRow[] = [];
  const seenFileKeys = new Set<string>();

  const findHeaderValue = (row: Record<string, any>, aliases: string[]): any => {
    for (const key of Object.keys(row)) {
      if (aliases.includes(normalizeHeader(key))) {
        return row[key];
      }
    }
    return undefined;
  };

  if (formatDetected === 'LONG') {
    rawRows.forEach((row, idx) => {
      const rowIndex = idx + 2;
      const rawAdm = String(
        findHeaderValue(row, ['admissionno', 'admno', 'studentid', 'admissionnumber', 'id']) ?? ''
      ).trim();
      const rawSub = String(findHeaderValue(row, ['subject', 'subjectname']) ?? '').trim();
      const rawMax = findHeaderValue(row, ['maximummarks', 'maxmarks', 'max', 'totalmarks']);
      const rawObt = findHeaderValue(row, ['obtainedmarks', 'marks', 'score', 'obtained']);
      const rawStatus = String(findHeaderValue(row, ['status', 'attendance', 'examstatus']) ?? '').trim();

      const maxMarks =
        rawMax !== '' && rawMax !== undefined && !Number.isNaN(Number(rawMax))
          ? Number(rawMax)
          : targetExam.maxMarks || 100;

      const isAb =
        /^ab(sent)?$/i.test(rawStatus) ||
        /^ab(sent)?$/i.test(String(rawObt ?? '').trim());
      const status: 'Present' | 'Absent' = isAb ? 'Absent' : 'Present';
      const obtainedMarks =
        status === 'Absent'
          ? null
          : rawObt === '' || rawObt === undefined
          ? null
          : Number(rawObt);

      const canonicalSub = examSubjectMap.get(rawSub.toLowerCase()) || rawSub;
      const matchedStudent = rawAdm ? studentMap.get(rawAdm.toLowerCase()) : undefined;
      const errors: string[] = [];
      const warnings: string[] = [];

      if (!rawAdm) {
        errors.push('Missing Admission No');
      } else if (!matchedStudent) {
        errors.push('Student Admission No not found in CRM');
      } else if (
        targetExam.course &&
        matchedStudent.course_name &&
        matchedStudent.course_name.trim().toLowerCase() !== targetExam.course.trim().toLowerCase()
      ) {
        warnings.push(`Student course "${matchedStudent.course_name}" differs from exam course "${targetExam.course}"`);
      }

      if (!rawSub) {
        errors.push('Missing Subject');
      } else if (!examSubjectMap.has(rawSub.toLowerCase())) {
        errors.push(`Subject "${rawSub}" not configured in ${targetExam.name}`);
      }

      if (maxMarks <= 0 || Number.isNaN(maxMarks)) {
        errors.push('Invalid Max Marks');
      }

      if (status === 'Present') {
        if (obtainedMarks === null || Number.isNaN(obtainedMarks)) {
          errors.push('Missing/non-numeric Obtained Marks');
        } else if (obtainedMarks < 0 || obtainedMarks > maxMarks) {
          errors.push(`Marks (${obtainedMarks}) outside 0–${maxMarks}`);
        }
      }

      const fileKey = `${rawAdm.toLowerCase()}::${canonicalSub.toLowerCase()}`;
      if (rawAdm && canonicalSub) {
        if (seenFileKeys.has(fileKey)) {
          errors.push('Duplicate row in file');
        } else {
          seenFileKeys.add(fileKey);
        }
      }

      const hasExistingConflict = Boolean(rawAdm && canonicalSub && existingKeys.has(fileKey));
      if (hasExistingConflict) {
        warnings.push('Will overwrite existing exam score');
      }

      parsedRows.push({
        rowIndex,
        admissionNo: matchedStudent?.admission_no || rawAdm,
        studentName: matchedStudent?.user_name || '—',
        subject: canonicalSub,
        maxMarks,
        obtainedMarks,
        status,
        isValid: errors.length === 0,
        errorMessage: errors.join('; '),
        warningMessage: warnings.join('; '),
        hasExistingConflict,
      });
    });
  } else {
    // WIDE FORMAT: Admission No + subject columns (e.g., Physics, Chemistry, Mathematics)
    rawRows.forEach((row, idx) => {
      const rowIndex = idx + 2;
      const rawAdm = String(
        findHeaderValue(row, ['admissionno', 'admno', 'studentid', 'admissionnumber', 'id']) ?? ''
      ).trim();
      const matchedStudent = rawAdm ? studentMap.get(rawAdm.toLowerCase()) : undefined;

      targetExam.subjects.forEach((subj) => {
        const subNorm = normalizeHeader(subj);
        const matchingKey = Object.keys(row).find((k) => {
          const nk = normalizeHeader(k);
          return nk === subNorm || nk === `${subNorm}marks` || nk === `${subNorm}score`;
        });
        const rawCell = matchingKey !== undefined ? row[matchingKey] : undefined;
        if (rawCell === undefined || rawCell === '') return;

        const rawStr = String(rawCell).trim();
        const isAb = /^ab(sent)?$/i.test(rawStr);
        const status: 'Present' | 'Absent' = isAb ? 'Absent' : 'Present';
        const obtainedMarks = isAb ? null : Number(rawStr);
        const maxMarks = targetExam.maxMarks || 100;

        const errors: string[] = [];
        const warnings: string[] = [];

        if (!rawAdm) errors.push('Missing Admission No');
        else if (!matchedStudent) errors.push('Student Admission No not found in CRM');
        else if (
          targetExam.course &&
          matchedStudent.course_name &&
          matchedStudent.course_name.trim().toLowerCase() !== targetExam.course.trim().toLowerCase()
        ) {
          warnings.push(`Course mismatch (${matchedStudent.course_name})`);
        }

        if (status === 'Present') {
          if (obtainedMarks === null || Number.isNaN(obtainedMarks)) {
            errors.push(`Non-numeric score "${rawStr}" for ${subj}`);
          } else if (obtainedMarks < 0 || obtainedMarks > maxMarks) {
            errors.push(`${subj} marks (${obtainedMarks}) outside 0–${maxMarks}`);
          }
        }

        const fileKey = `${rawAdm.toLowerCase()}::${subj.toLowerCase()}`;
        if (rawAdm) {
          if (seenFileKeys.has(fileKey)) errors.push('Duplicate entry in file');
          else seenFileKeys.add(fileKey);
        }

        const hasExistingConflict = Boolean(rawAdm && existingKeys.has(fileKey));
        if (hasExistingConflict) warnings.push('Will overwrite existing exam score');

        parsedRows.push({
          rowIndex,
          admissionNo: matchedStudent?.admission_no || rawAdm,
          studentName: matchedStudent?.user_name || '—',
          subject: subj,
          maxMarks,
          obtainedMarks,
          status,
          isValid: errors.length === 0,
          errorMessage: errors.join('; '),
          warningMessage: warnings.join('; '),
          hasExistingConflict,
        });
      });
    });
  }

  const nowIso = new Date().toISOString();
  const validRows = parsedRows.filter((r) => r.isValid);
  const validScores: ExamScoreRecord[] = validRows.map((r) => ({
    id: `exsc-${targetExam.id}-${r.admissionNo}-${r.subject.replace(/\s+/g, '_')}`,
    examId: targetExam.id,
    studentId: r.admissionNo,
    subject: r.subject,
    maxMarks: r.maxMarks,
    obtainedMarks: r.status === 'Present' ? r.obtainedMarks : null,
    status: r.status,
    uploadedAt: nowIso,
  }));

  return {
    fileName,
    formatDetected,
    rows: parsedRows,
    validCount: validRows.length,
    errorCount: parsedRows.length - validRows.length,
    conflictCount: parsedRows.filter((r) => r.hasExistingConflict && r.isValid).length,
    validScores,
  };
}

export function generateParentWhatsAppMessage(group: ExamStudentGroup): string {
  const studentName = group.student.user_name;
  const admNo = group.student.admission_no;
  const examName = group.exam.name;
  const examDate = group.exam.date;

  if (group.percentage === null) {
    return (
      `Namaste,\n` +
      `This is an academic update from Narayana Prodigy regarding ${studentName} (Adm #${admNo}, ${group.student.batch_name}).\n` +
      `Your ward was marked ABSENT in ${examName} held on ${examDate}.\n` +
      `Please share the reason for absence and encourage regular test participation so we can support upcoming preparation.\n` +
      `Regards,\nNarayana Prodigy Academic Mentor Team`
    );
  }

  const subjectLines = group.scores
    .map((sc) =>
      sc.status === 'Present' && sc.obtainedMarks !== null
        ? `• ${sc.subject}: ${sc.obtainedMarks}/${sc.maxMarks}`
        : `• ${sc.subject}: Absent`
    )
    .join('\n');

  const deltaLine =
    group.deltaPts !== null
      ? `Change vs ${group.prevExamName}: ${group.deltaPts >= 0 ? '+' : ''}${group.deltaPts}%\n`
      : '';

  const weakLine = group.weakestSubject
    ? `Focus Subject: ${group.weakestSubject.subject} (${group.weakestSubject.obtained}/${group.weakestSubject.maxMarks})\n`
    : '';

  return (
    `Namaste,\n` +
    `Academic Performance Update from Narayana Prodigy for ${studentName} (Adm #${admNo} · ${group.student.batch_name}):\n\n` +
    `Exam: ${examName} (${examDate})\n` +
    `Total Score: ${group.obtainedMarks}/${group.maxMarks} (${group.percentage}%)\n` +
    `Result: ${group.resultStatus}${group.rank ? ` · Rank #${group.rank}/${group.appearedInExam}` : ''}\n` +
    `${deltaLine}` +
    `${weakLine}\n` +
    `Subject-wise Breakdown:\n${subjectLines}\n\n` +
    `We would like to connect briefly to align on an improvement plan for the upcoming assessments.\n` +
    `Regards,\nNarayana Prodigy Academic Team`
  );
}
