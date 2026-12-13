import React, { useState, useMemo, useEffect } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Edit2,
  FileText,
  GraduationCap,
  Loader2,
  Phone,
  PhoneCall,
  Plus,
  Search,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { CallLog, FacultyNote, Student, User } from '../../types/crm';
import { crmDb } from '../../services/db';
import { cleanMentorDisplayText } from '../../services/callQualityEngine';
import { formatISTDateTime, maskPhoneNumber } from '../../services/antiCheat';

interface FacultyWorkstationProps {
  currentUser: User;
  activeSessionId?: string;
  initialTab?: string;
  onSelectTab?: (tab: string) => void;
}

interface StudentAcademicSummary {
  attPct: number | null;
  presentClasses: number;
  totalClasses: number;
  avgExamPct: number | null;
  latestExamName: string | null;
  latestExamPct: number | null;
  latestRank: number | null;
  bestRank: number | null;
  trendDelta: number | null;
  examRows: {
    examName: string;
    examDate: string;
    obtainedMarks: number | null;
    maxMarks: number;
    pct: number | null;
    rank: number | null;
  }[];
}

export const FacultyWorkstation: React.FC<FacultyWorkstationProps> = ({
  currentUser,
  activeSessionId,
  initialTab = 'faculty-dashboard',
  onSelectTab,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<string>(initialTab);
  useEffect(() => {
    if (initialTab) setActiveSubTab(initialTab);
  }, [initialTab]);

  const switchSubTab = (tab: string) => {
    setActiveSubTab(tab);
    onSelectTab?.(tab);
  };

  const [selectedBatch, setSelectedBatch] = useState<string>('ALL');
  const [allotmentFilter, setAllotmentFilter] = useState<'ALL' | 'ALLOTTED' | 'VIEW_ONLY'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);

  // Calling Popup State (Unmasked numbers live ONLY inside this popup state while open)
  const [activeCallStudent, setActiveCallStudent] = useState<Student | null>(null);
  const [callPopupSession, setCallPopupSession] = useState<{
    unmaskedPrimary: string;
    unmaskedAlternate: string;
    dialLink: string;
    firstInitiatedAt: string;
  } | null>(null);
  const [loadingCallSession, setLoadingCallSession] = useState(false);
  const [submittingCall, setSubmittingCall] = useState(false);
  const [callTimer, setCallTimer] = useState<number>(0);
  const [callDisposition, setCallDisposition] = useState<string>('CONNECTED');
  const [callRemark, setCallRemark] = useState<string>('');
  const [followUpDate, setFollowUpDate] = useState<string>('');

  // Faculty Notes State
  const [newNoteStudentAdm, setNewNoteStudentAdm] = useState<string>('');
  const [newNoteText, setNewNoteText] = useState<string>('');
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [notesFilterStudent, setNotesFilterStudent] = useState<string>('ALL');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState<string>('');

  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setNotice({ text, type });
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 4500);
  };

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  // Informational call timer while popup is open (NO 30-second penalty or warning for Faculty)
  useEffect(() => {
    if (!activeCallStudent) return;
    const id = window.setInterval(() => {
      setCallTimer((t) => t + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeCallStudent]);

  // Strictly assigned batches for this faculty (NO fallback to unassigned batches)
  const facultyBatches = useMemo(() => {
    const allotments = crmDb.getBatchAllotments();
    return allotments
      .filter((a) => Array.isArray(a.faculty_ids) && a.faculty_ids.includes(currentUser.id))
      .map((a) => a.batch_name)
      .sort((a, b) => a.localeCompare(b));
  }, [currentUser.id, tick]);

  // Reset selectedBatch if no longer assigned
  useEffect(() => {
    if (selectedBatch !== 'ALL' && !facultyBatches.includes(selectedBatch)) {
      setSelectedBatch('ALL');
    }
  }, [facultyBatches, selectedBatch]);

  // Strictly active students in batches assigned to this faculty
  const allStudents = useMemo(() => {
    const batchSet = new Set(facultyBatches);
    return crmDb
      .getAllStudents()
      .filter((s) => !s.deleted_at && s.status !== 'DEACTIVE' && batchSet.has(s.batch_name))
      .sort((a, b) => a.user_name.localeCompare(b.user_name));
  }, [facultyBatches, tick]);

  const studentByAdm = useMemo(() => {
    const map = new Map<string, Student>();
    allStudents.forEach((s) => map.set(s.admission_no, s));
    return map;
  }, [allStudents]);

  // Granular student allotment check (strictly requires batch + student allotment to this faculty)
  const isStudentAllotted = (studentId: string, batchName: string) => {
    return crmDb.isStudentAllottedToFaculty(batchName, studentId, currentUser.id);
  };

  const allottedStudents = useMemo(() => {
    return allStudents.filter((s) => isStudentAllotted(s.admission_no, s.batch_name));
  }, [allStudents, currentUser.id, tick]);

  useEffect(() => {
    if (allStudents.length > 0 && !allStudents.some((s) => s.admission_no === newNoteStudentAdm)) {
      setNewNoteStudentAdm((allottedStudents[0] || allStudents[0]).admission_no);
    } else if (allStudents.length === 0) {
      setNewNoteStudentAdm('');
    }
  }, [allStudents, allottedStudents, newNoteStudentAdm]);

  // Real Attendance & Exam Summary per student in assigned batches
  const studentSummaryMap = useMemo(() => {
    const attPctMap = crmDb.getStudentAttendancePctMap(activeSessionId);
    const out = new Map<string, StudentAcademicSummary>();

    allStudents.forEach((st) => {
      const real = crmDb.getMentorRealAttendanceAndMarks([st.admission_no]);
      const fallbackExams = crmDb.getExamResultsForStudent(st.admission_no);

      const attPct =
        attPctMap.has(st.admission_no)
          ? attPctMap.get(st.admission_no)!
          : real.attendance.overallPct;

      const examRows: StudentAcademicSummary['examRows'] = [];
      if (real.marks.tests.length > 0) {
        real.marks.tests.forEach((t) => {
          const validSubs = t.subjects.filter((s) => s.obtainedMarks !== null);
          const obtained =
            validSubs.length > 0 ? validSubs.reduce((sum, s) => sum + (s.obtainedMarks || 0), 0) : null;
          const maxM = validSubs.reduce((sum, s) => sum + (s.maxMarks || 0), 0);
          examRows.push({
            examName: cleanMentorDisplayText(t.examName),
            examDate: t.examDate,
            obtainedMarks: obtained,
            maxMarks: maxM,
            pct: t.avgPct,
            rank: null,
          });
        });
      }

      if (fallbackExams.length > 0) {
        fallbackExams.forEach((ex) => {
          const already = examRows.some(
            (r) =>
              r.examName.toLowerCase() === String(ex.exam_name || '').trim().toLowerCase() &&
              r.examDate === (ex.exam_date || '')
          );
          if (!already) {
            examRows.push({
              examName: cleanMentorDisplayText(ex.exam_name),
              examDate: ex.exam_date || '—',
              obtainedMarks: ex.total_marks,
              maxMarks: ex.max_marks,
              pct: Number(Number(ex.percentage).toFixed(1)),
              rank: typeof ex.rank === 'number' && ex.rank > 0 ? ex.rank : null,
            });
          }
        });
      }

      examRows.sort((a, b) => (b.examDate || '').localeCompare(a.examDate || ''));
      const pcts = examRows.map((r) => r.pct).filter((p): p is number => typeof p === 'number');
      const avgExamPct =
        pcts.length > 0 ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null;
      const ranks = examRows.map((r) => r.rank).filter((r): r is number => typeof r === 'number');
      const latest = examRows[0] || null;
      const prev = examRows[1] || null;
      const trendDelta =
        latest?.pct !== null && latest?.pct !== undefined && prev?.pct !== null && prev?.pct !== undefined
          ? Math.round((latest.pct - prev.pct) * 10) / 10
          : null;

      out.set(st.admission_no, {
        attPct,
        presentClasses: real.attendance.presentClasses,
        totalClasses: real.attendance.totalClasses,
        avgExamPct,
        latestExamName: latest ? latest.examName : null,
        latestExamPct: latest ? latest.pct : null,
        latestRank: latest ? latest.rank : null,
        bestRank: ranks.length > 0 ? Math.min(...ranks) : null,
        trendDelta,
        examRows,
      });
    });

    return out;
  }, [allStudents, activeSessionId, tick]);

  // Dashboard batch summaries + weak students + top performers
  const dashboardStats = useMemo(() => {
    const batchRows = facultyBatches.map((bName) => {
      const sts = allStudents.filter((s) => s.batch_name === bName);
      const allottedCount = sts.filter((s) => isStudentAllotted(s.admission_no, bName)).length;
      const attVals = sts
        .map((s) => studentSummaryMap.get(s.admission_no)?.attPct)
        .filter((v): v is number => typeof v === 'number');
      const avgAttPct =
        attVals.length > 0
          ? Math.round((attVals.reduce((a, b) => a + b, 0) / attVals.length) * 10) / 10
          : null;
      const examVals = sts
        .map((s) => studentSummaryMap.get(s.admission_no)?.avgExamPct)
        .filter((v): v is number => typeof v === 'number');
      const avgExamPct =
        examVals.length > 0
          ? Math.round((examVals.reduce((a, b) => a + b, 0) / examVals.length) * 10) / 10
          : null;
      return {
        batchName: bName,
        totalStudents: sts.length,
        allottedCount,
        avgAttPct,
        avgExamPct,
      };
    });

    const weakStudents = allStudents
      .map((st) => ({ st, sum: studentSummaryMap.get(st.admission_no) }))
      .filter(({ sum }) => {
        if (!sum) return false;
        const lowExam = sum.avgExamPct !== null && sum.avgExamPct < 50;
        const lowAtt = sum.attPct !== null && sum.attPct < 75;
        return lowExam || lowAtt;
      })
      .sort((a, b) => {
        const aScore = a.sum?.avgExamPct ?? a.sum?.attPct ?? 100;
        const bScore = b.sum?.avgExamPct ?? b.sum?.attPct ?? 100;
        return aScore - bScore;
      })
      .slice(0, 10);

    const topPerformers = allStudents
      .map((st) => ({ st, sum: studentSummaryMap.get(st.admission_no) }))
      .filter(({ sum }) => sum && sum.avgExamPct !== null && sum.avgExamPct >= 75)
      .sort((a, b) => (b.sum?.avgExamPct ?? 0) - (a.sum?.avgExamPct ?? 0))
      .slice(0, 10);

    return { batchRows, weakStudents, topPerformers };
  }, [facultyBatches, allStudents, studentSummaryMap, currentUser.id, tick]);

  // Filtered students (NEVER search against phone numbers to prevent phone probing)
  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allStudents.filter((s) => {
      if (selectedBatch !== 'ALL' && s.batch_name !== selectedBatch) return false;
      const allotted = isStudentAllotted(s.admission_no, s.batch_name);
      if (allotmentFilter === 'ALLOTTED' && !allotted) return false;
      if (allotmentFilter === 'VIEW_ONLY' && allotted) return false;
      if (q) {
        const hay = `${s.admission_no} ${s.user_name} ${s.father_name || ''} ${s.batch_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allStudents, selectedBatch, allotmentFilter, searchQuery, currentUser.id, tick]);

  // Faculty Calls history scoped to current faculty user
  const ownCallLogsByStudent = useMemo(() => {
    const map = new Map<string, CallLog>();
    crmDb
      .getMentorCallHistory(currentUser.id, 500)
      .filter((c) => !c.lead_id)
      .sort((a, b) => String(b.last_submitted_at || b.call_initiated_at).localeCompare(String(a.last_submitted_at || a.call_initiated_at)))
      .forEach((c) => {
        if (!map.has(c.student_id)) map.set(c.student_id, c);
      });
    return map;
  }, [currentUser.id, tick]);

  // Faculty Notes scoped to assigned batch students (or directly authored)
  const visibleFacultyNotes: FacultyNote[] = useMemo(() => {
    const visibleSet = new Set(allStudents.map((s) => s.admission_no));
    return crmDb
      .getFacultyNotes()
      .filter(
        (n) =>
          (visibleSet.has(n.student_id) || n.faculty_id === currentUser.id) &&
          (notesFilterStudent === 'ALL' || n.student_id === notesFilterStudent)
      )
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }, [allStudents, currentUser.id, notesFilterStudent, tick]);

  const handleAddNote = async (studentId: string) => {
    const st = studentByAdm.get(studentId);
    if (!st) {
      showNotice('You can only add notes for active students in batches assigned to you.', 'error');
      return;
    }
    if (!newNoteText.trim()) {
      showNotice('Please write note text.', 'error');
      return;
    }
    setSavingNote(true);
    try {
      await crmDb.addFacultyNoteAsync({
        student_id: studentId,
        faculty_id: currentUser.id,
        faculty_name: currentUser.name,
        note_text: newNoteText.trim(),
      });
      setNewNoteText('');
      showNotice('Faculty note saved.');
    } catch (err: any) {
      showNotice(err?.message || 'Failed to add note.', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const handleSaveEditedNote = async (noteId: string) => {
    if (!editingNoteText.trim()) {
      showNotice('Note text cannot be empty.', 'error');
      return;
    }
    try {
      await crmDb.updateFacultyNoteAsync(noteId, editingNoteText.trim(), currentUser.id);
      setEditingNoteId(null);
      setEditingNoteText('');
      showNotice('Your note has been updated.');
    } catch (err: any) {
      showNotice(err?.message || 'Failed to update note.', 'error');
    }
  };

  // Start Calling Popup (fetches unmaskedPrimary & unmaskedAlternate strictly inside popup)
  const handleStartCall = async (st: Student) => {
    if (!isStudentAllotted(st.admission_no, st.batch_name)) {
      showNotice('Access Denied: You can only call students allotted to you.', 'error');
      return;
    }
    setActiveCallStudent(st);
    setCallPopupSession(null);
    setCallTimer(0);
    setCallDisposition('CONNECTED');
    setCallRemark('');
    setFollowUpDate('');
    setLoadingCallSession(true);
    try {
      const sessionRes = await crmDb.startCallSessionFromServer({
        studentId: st.admission_no,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        contactUsed: 'PRIMARY',
      });
      setCallPopupSession({
        unmaskedPrimary: sessionRes.unmaskedPrimary,
        unmaskedAlternate: sessionRes.unmaskedAlternate || '',
        dialLink: sessionRes.dialLink,
        firstInitiatedAt: sessionRes.firstInitiatedAt,
      });
      if (typeof sessionRes.elapsedSeconds === 'number') {
        setCallTimer(sessionRes.elapsedSeconds);
      }
    } catch (err: any) {
      setActiveCallStudent(null);
      setCallPopupSession(null);
      showNotice(err?.message || 'Unable to start calling session.', 'error');
    } finally {
      setLoadingCallSession(false);
    }
  };

  const handleCloseCallPopup = async () => {
    const st = activeCallStudent;
    setActiveCallStudent(null);
    setCallPopupSession(null);
    if (st) {
      await crmDb.cancelCallSessionAsync({
        studentId: st.admission_no,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        openDurationSec: callTimer,
        studentName: st.user_name,
        batchOrSource: st.batch_name,
      });
    }
  };

  const handleFinishCall = async () => {
    if (!activeCallStudent) return;
    setSubmittingCall(true);
    try {
      await crmDb.submitCallDispositionAsync({
        studentId: activeCallStudent.admission_no,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        disposition: callDisposition as any,
        callDurationSec: Math.max(1, callTimer),
        initiatedAt: callPopupSession?.firstInitiatedAt || null,
        remark: callRemark.trim() || 'Faculty interaction',
        followUpDate: followUpDate || undefined,
      });
      showNotice('Faculty call logged successfully.');
      setActiveCallStudent(null);
      setCallPopupSession(null);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to log call.', 'error');
    } finally {
      setSubmittingCall(false);
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5 overflow-x-hidden">
      {notice && (
        <div
          className={`fixed bottom-4 right-4 left-4 sm:left-auto z-50 px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-semibold ${
            notice.type === 'error'
              ? 'bg-rose-50 text-rose-800 border border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
          }`}
        >
          {notice.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span className="break-words">{notice.text}</span>
        </div>
      )}

      {/* Header */}
      <div className="np-glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-5 h-5 sm:w-6 sm:h-6 text-indigo-600 shrink-0" />
            <span className="truncate">Faculty Workstation · {currentUser.name}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1 break-words">
            Department: {currentUser.department || 'Faculty'} · Assigned Batches:{' '}
            {facultyBatches.length > 0 ? facultyBatches.join(', ') : 'None assigned yet'}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <span className="np-badge v px-3 py-1 text-xs">FACULTY PORTAL</span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="np-liquid-tab-bar flex items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onClick={() => switchSubTab('faculty-dashboard')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeSubTab === 'faculty-dashboard' ? 'np-liquid-tab-on' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Faculty Dashboard
        </button>
        <button
          type="button"
          onClick={() => switchSubTab('faculty-students')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeSubTab === 'faculty-students' ? 'np-liquid-tab-on' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          My Batches &amp; Students ({allStudents.length})
        </button>
        <button
          type="button"
          onClick={() => switchSubTab('faculty-calls')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeSubTab === 'faculty-calls' ? 'np-liquid-tab-on' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Allotted Calls ({allottedStudents.length})
        </button>
        <button
          type="button"
          onClick={() => switchSubTab('faculty-notes')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeSubTab === 'faculty-notes' ? 'np-liquid-tab-on' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Faculty Notes ({visibleFacultyNotes.length})
        </button>
      </div>

      {facultyBatches.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-2xl p-5 text-xs font-semibold flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            No batches have been allotted to your Faculty account yet. Ask Super Admin to assign your batches and allotted students from Users &amp; Settings.
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 1. FACULTY DASHBOARD                                              */}
      {/* ================================================================= */}
      {activeSubTab === 'faculty-dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="np-tile p-4 sm:p-5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Assigned Batches</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                {facultyBatches.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Batch access scope</div>
            </div>
            <div className="np-tile p-4 sm:p-5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Active Batch Students</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                {allStudents.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Profiles &amp; reports visible</div>
            </div>
            <div className="np-tile p-4 sm:p-5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Allotted to You</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-indigo-700 mt-1.5 tabular-nums">
                {allottedStudents.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Calling permitted scope</div>
            </div>
            <div className="np-tile p-4 sm:p-5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Your Logged Notes</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1.5 tabular-nums">
                {visibleFacultyNotes.filter((n) => n.faculty_id === currentUser.id).length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Admin &amp; Faculty visible</div>
            </div>
          </div>

          {/* Batch Attendance & Exam Overview */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-indigo-600" />
              <span>Assigned Batch Summary (Average Attendance &amp; Exam Performance)</span>
            </h3>
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 uppercase font-bold text-[11px]">
                    <th className="py-3 px-4">Batch Name</th>
                    <th className="py-3 px-4 text-center">Active Students</th>
                    <th className="py-3 px-4 text-center">Allotted to You</th>
                    <th className="py-3 px-4 text-center">Avg Attendance</th>
                    <th className="py-3 px-4 text-center">Avg Exam Score</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {dashboardStats.batchRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No assigned batches yet.
                      </td>
                    </tr>
                  ) : (
                    dashboardStats.batchRows.map((row) => (
                      <tr key={row.batchName} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-slate-900">{row.batchName}</td>
                        <td className="py-3 px-4 text-center font-mono font-bold">{row.totalStudents}</td>
                        <td className="py-3 px-4 text-center font-mono text-indigo-700 font-bold">
                          {row.allottedCount}
                        </td>
                        <td className="py-3 px-4 text-center font-mono font-bold">
                          {row.avgAttPct !== null ? (
                            <span className={row.avgAttPct < 75 ? 'text-rose-700' : 'text-emerald-700'}>
                              {row.avgAttPct}%
                            </span>
                          ) : (
                            <span className="text-slate-400">No Data</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center font-mono font-bold">
                          {row.avgExamPct !== null ? (
                            <span className={row.avgExamPct < 50 ? 'text-amber-700' : 'text-indigo-700'}>
                              {row.avgExamPct}%
                            </span>
                          ) : (
                            <span className="text-slate-400">No Data</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBatch(row.batchName);
                              switchSubTab('faculty-students');
                            }}
                            className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg cursor-pointer"
                          >
                            View Students
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Weak / Kamzor Students & Top Performers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Weak Students */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <TrendingDown className="w-4 h-4 text-rose-600" />
                  <span>Weak / Attention-Needed Students</span>
                </h3>
                <span className="np-badge r text-[10px]">
                  {dashboardStats.weakStudents.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Students with Exam Avg &lt; 50% or Attendance &lt; 75% in your assigned batches.
              </p>
              {dashboardStats.weakStudents.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 text-center text-xs text-slate-400">
                  No weak students flagged in current batch data.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {dashboardStats.weakStudents.map(({ st, sum }) => (
                    <div
                      key={st.admission_no}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {st.user_name}{' '}
                          <span className="font-mono text-[10px] text-slate-500">#{st.admission_no}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{st.batch_name}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-mono text-[10px] font-bold">
                          Att: {sum?.attPct !== null && sum?.attPct !== undefined ? `${sum.attPct}%` : '—'}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-mono text-[10px] font-bold">
                          Marks: {sum?.avgExamPct !== null && sum?.avgExamPct !== undefined ? `${sum.avgExamPct}%` : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedStudent(st)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                        >
                          Report
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Top Performers */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Award className="w-4 h-4 text-emerald-600" />
                  <span>Top Performers (Exam Avg ≥ 75%)</span>
                </h3>
                <span className="np-badge g text-[10px]">
                  {dashboardStats.topPerformers.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Highest scoring students across your assigned batches.
              </p>
              {dashboardStats.topPerformers.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 text-center text-xs text-slate-400">
                  No top performer exam records uploaded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {dashboardStats.topPerformers.map(({ st, sum }) => (
                    <div
                      key={st.admission_no}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {st.user_name}{' '}
                          <span className="font-mono text-[10px] text-slate-500">#{st.admission_no}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{st.batch_name}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[10px] font-bold">
                          Avg: {sum?.avgExamPct}%
                        </span>
                        {sum?.bestRank && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10px] font-bold">
                            Best Rank #{sum.bestRank}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedStudent(st)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                        >
                          Report
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 2. MY BATCHES & STUDENTS (Profiles + Attendance + Marks)          */}
      {/* ================================================================= */}
      {activeSubTab === 'faculty-students' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs font-bold cursor-pointer"
              >
                <option value="ALL">All Assigned Batches ({facultyBatches.length})</option>
                {facultyBatches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                value={allotmentFilter}
                onChange={(e) => setAllotmentFilter(e.target.value as any)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs font-bold cursor-pointer"
              >
                <option value="ALL">All Batch Students</option>
                <option value="ALLOTTED">Allotted to Me Only</option>
                <option value="VIEW_ONLY">Read-Only Batch Students</option>
              </select>

              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by student name or admission no..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                />
              </div>
            </div>
            <div className="text-xs font-bold text-slate-600 shrink-0">
              Showing {filteredStudents.length} active student(s)
            </div>
          </div>

          <div className="np-table-solid bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-700 uppercase font-bold text-[11px]">
                  <th className="py-3 px-4">Student &amp; Admission No</th>
                  <th className="py-3 px-4">Batch</th>
                  <th className="py-3 px-4 text-center">Attendance</th>
                  <th className="py-3 px-4">Exam Performance</th>
                  <th className="py-3 px-4 text-center">Access</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No active students found matching filters.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((st) => {
                    const allotted = isStudentAllotted(st.admission_no, st.batch_name);
                    const sum = studentSummaryMap.get(st.admission_no);
                    return (
                      <tr key={st.admission_no} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{st.user_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            #{st.admission_no} · Father: {st.father_name || '—'}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            Phone: {maskPhoneNumber(st.student_mobile)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 font-medium">{st.batch_name}</td>
                        <td className="py-3 px-4 text-center font-mono font-bold">
                          {sum?.attPct !== null && sum?.attPct !== undefined ? (
                            <span className={sum.attPct < 75 ? 'text-rose-700' : 'text-emerald-700'}>
                              {sum.attPct}%
                            </span>
                          ) : (
                            <span className="text-slate-400 font-normal">N/A</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {sum && sum.examRows.length > 0 ? (
                            <div>
                              <div className="font-bold text-slate-900">
                                {sum.latestExamName}: <span className="font-mono">{sum.latestExamPct}%</span>
                                {sum.latestRank ? (
                                  <span className="ml-1.5 font-mono text-[10px] text-indigo-700">
                                    (Rank #{sum.latestRank})
                                  </span>
                                ) : null}
                              </div>
                              {sum.trendDelta !== null && (
                                <div
                                  className={`text-[10px] font-bold flex items-center gap-1 ${
                                    sum.trendDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  {sum.trendDelta >= 0 ? (
                                    <TrendingUp className="w-3 h-3" />
                                  ) : (
                                    <TrendingDown className="w-3 h-3" />
                                  )}
                                  <span>
                                    Trend: {sum.trendDelta >= 0 ? `+${sum.trendDelta}%` : `${sum.trendDelta}%`} vs prev
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">No exams</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                              allotted
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {allotted ? 'Allotted to You' : 'Batch View Only'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedStudent(st)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg cursor-pointer"
                            >
                              View Report
                            </button>
                            {allotted && (
                              <button
                                type="button"
                                onClick={() => void handleStartCall(st)}
                                className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>Call</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 3. ALLOTTED CALLS QUEUE                                           */}
      {/* ================================================================= */}
      {activeSubTab === 'faculty-calls' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <PhoneCall className="w-4 h-4 text-indigo-600" />
              <span>Your Allotted Student Calling List ({allottedStudents.length})</span>
            </h3>
            <p className="text-xs text-slate-500">
              Only students specifically allotted to you appear here. Phone numbers are unlocked strictly inside the calling popup and there is no 30-second early-submit restriction.
            </p>
          </div>

          <div className="np-table-solid bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-700 uppercase font-bold text-[11px]">
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Batch</th>
                  <th className="py-3 px-4 text-center">Attendance / Marks</th>
                  <th className="py-3 px-4">Your Last Call</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {allottedStudents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No students currently allotted to you for calling.
                    </td>
                  </tr>
                ) : (
                  allottedStudents.map((st) => {
                    const lastCall = ownCallLogsByStudent.get(st.admission_no);
                    const sum = studentSummaryMap.get(st.admission_no);
                    return (
                      <tr key={st.admission_no} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{st.user_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            #{st.admission_no} · Phone: {maskPhoneNumber(st.student_mobile)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">{st.batch_name}</td>
                        <td className="py-3 px-4 text-center font-mono">
                          <span>Att: {sum?.attPct !== null && sum?.attPct !== undefined ? `${sum.attPct}%` : '—'}</span>
                          <span className="mx-1.5 text-slate-300">|</span>
                          <span>Marks: {sum?.avgExamPct !== null && sum?.avgExamPct !== undefined ? `${sum.avgExamPct}%` : '—'}</span>
                        </td>
                        <td className="py-3 px-4">
                          {lastCall ? (
                            <div>
                              <span className="np-badge b text-[10px]">{lastCall.disposition}</span>
                              <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                {formatISTDateTime(lastCall.last_submitted_at || lastCall.call_initiated_at)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Not called yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedStudent(st)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg cursor-pointer"
                            >
                              Report &amp; Notes
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleStartCall(st)}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>Call Now</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 4. FACULTY NOTES & REMARKS TAB                                     */}
      {/* ================================================================= */}
      {activeSubTab === 'faculty-notes' && (
        <div className="space-y-4">
          {/* Quick Add Note (no calling required) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-indigo-600" />
              <span>Write Academic Note (No Call Required)</span>
            </h3>
            <p className="text-xs text-slate-500">
              Notes are visible only to Admins and Faculty members. Calling Mentors cannot see Faculty Notes. You can edit only your own notes; only Admins can delete notes.
            </p>
            {allStudents.length === 0 ? (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
                No active students found in your assigned batches yet. Once Super Admin assigns a batch to you, you can view student reports and write notes here.
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
                <select
                  value={newNoteStudentAdm}
                  onChange={(e) => setNewNoteStudentAdm(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl bg-white font-semibold sm:w-72 cursor-pointer"
                >
                  {allStudents.map((st) => (
                    <option key={st.admission_no} value={st.admission_no}>
                      {st.user_name} (#{st.admission_no}){isStudentAllotted(st.admission_no, st.batch_name) ? ' · Allotted' : ' · Batch Peer'}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Enter academic observation or parent feedback note..."
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-xl bg-white"
                />
                <button
                  type="button"
                  disabled={savingNote || !newNoteStudentAdm || !newNoteText.trim()}
                  onClick={() => void handleAddNote(newNoteStudentAdm)}
                  className="np-clay px-4 py-2 font-bold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {savingNote ? 'Saving...' : 'Add Note'}
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Faculty Academic Notes &amp; History ({visibleFacultyNotes.length})
              </h3>
              <select
                value={notesFilterStudent}
                onChange={(e) => setNotesFilterStudent(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold cursor-pointer"
              >
                <option value="ALL">All Assigned Students</option>
                {allStudents.map((s) => (
                  <option key={s.admission_no} value={s.admission_no}>
                    {s.user_name} (#{s.admission_no})
                  </option>
                ))}
              </select>
            </div>

            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 uppercase font-bold text-[11px]">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Faculty Name</th>
                    <th className="py-3 px-4">Note Text</th>
                    <th className="py-3 px-4">Date &amp; Time (IST)</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleFacultyNotes.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No faculty notes logged yet.
                      </td>
                    </tr>
                  ) : (
                    visibleFacultyNotes.map((note) => {
                      const st = studentByAdm.get(note.student_id);
                      return (
                        <tr key={note.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{st?.user_name || note.student_id}</div>
                            <div className="font-mono text-[10px] text-slate-500">#{note.student_id}</div>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                            {note.faculty_name}
                          </td>
                          <td className="py-3 px-4 text-slate-900 min-w-[200px]">
                            {editingNoteId === note.id ? (
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                <input
                                  type="text"
                                  value={editingNoteText}
                                  onChange={(e) => setEditingNoteText(e.target.value)}
                                  className="px-2.5 py-1 border border-slate-300 rounded text-xs w-full bg-white"
                                />
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEditedNote(note.id)}
                                    className="px-2.5 py-1 bg-emerald-600 text-white rounded font-bold cursor-pointer"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    className="px-2.5 py-1 bg-slate-200 text-slate-700 rounded font-bold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <span className="whitespace-pre-wrap">{note.note_text}</span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                            {formatISTDateTime(note.created_at)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {note.faculty_id === currentUser.id && editingNoteId !== note.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(note.id);
                                  setEditingNoteText(note.note_text);
                                }}
                                className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-400">Read-Only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* STUDENT REPORT MODAL (Phones ALWAYS Masked Here)                   */}
      {/* ================================================================= */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-3xl w-full p-4 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b pb-3 gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 break-words">
                  {selectedStudent.user_name}
                </h3>
                <p className="text-xs text-slate-500 font-mono break-words">
                  Admission No: #{selectedStudent.admission_no} · Batch: {selectedStudent.batch_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-2 rounded-xl hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const sum = studentSummaryMap.get(selectedStudent.admission_no);
              const allotted = isStudentAllotted(selectedStudent.admission_no, selectedStudent.batch_name);
              const studentNotes = visibleFacultyNotes.filter(
                (n) => n.student_id === selectedStudent.admission_no
              );
              return (
                <div className="space-y-4 text-xs">
                  {/* Profile Info (Phone ALWAYS Masked outside Calling Popup) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-2xl border">
                    <div>
                      <span className="text-slate-500 block font-semibold">Father Name:</span>
                      <strong className="text-slate-900">{selectedStudent.father_name || '—'}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block font-semibold">Phone (Unmasked in Call Popup Only):</span>
                      <strong className="text-slate-900 font-mono">
                        {maskPhoneNumber(selectedStudent.student_mobile)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block font-semibold">Course Name:</span>
                      <strong className="text-slate-900">{selectedStudent.course_name || '—'}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block font-semibold">City / State:</span>
                      <strong className="text-slate-900">
                        {selectedStudent.city || '—'}, {selectedStudent.state_name || '—'}
                      </strong>
                    </div>
                  </div>

                  {/* Attendance & Exam KPIs */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">Attendance %</div>
                      <div className="text-lg font-extrabold text-slate-900 mt-0.5">
                        {sum?.attPct !== null && sum?.attPct !== undefined ? `${sum.attPct}%` : 'N/A'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {sum && sum.totalClasses > 0 ? `${sum.presentClasses}/${sum.totalClasses} classes` : 'No sheet rows'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">Average Marks</div>
                      <div className="text-lg font-extrabold text-indigo-700 mt-0.5">
                        {sum?.avgExamPct !== null && sum?.avgExamPct !== undefined ? `${sum.avgExamPct}%` : 'N/A'}
                      </div>
                      <div className="text-[10px] text-slate-500">{sum?.examRows.length || 0} exam(s)</div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">Best Rank</div>
                      <div className="text-lg font-extrabold text-amber-700 mt-0.5">
                        {sum?.bestRank ? `#${sum.bestRank}` : '—'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">Score Trend</div>
                      <div
                        className={`text-lg font-extrabold mt-0.5 ${
                          sum?.trendDelta === null || sum?.trendDelta === undefined
                            ? 'text-slate-400'
                            : sum.trendDelta >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {sum?.trendDelta !== null && sum?.trendDelta !== undefined
                          ? sum.trendDelta >= 0
                            ? `+${sum.trendDelta}%`
                            : `${sum.trendDelta}%`
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Exam Performance Table */}
                  <div className="border border-slate-200 rounded-2xl p-3.5 space-y-2">
                    <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4 text-indigo-600" />
                      <span>Exam Performance History</span>
                    </h4>
                    {!sum || sum.examRows.length === 0 ? (
                      <div className="text-slate-400 py-3 text-center">No exam results recorded yet.</div>
                    ) : (
                      <div className="np-table-solid overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 text-[10px] uppercase font-bold">
                              <th className="py-2 px-3">Exam Name</th>
                              <th className="py-2 px-3">Date</th>
                              <th className="py-2 px-3 text-right">Marks</th>
                              <th className="py-2 px-3 text-right">%</th>
                              <th className="py-2 px-3 text-right">Rank</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {sum.examRows.map((ex, idx) => (
                              <tr key={`${ex.examName}-${idx}`}>
                                <td className="py-2 px-3 font-semibold text-slate-900">{ex.examName}</td>
                                <td className="py-2 px-3 font-mono text-slate-500">{ex.examDate}</td>
                                <td className="py-2 px-3 text-right font-mono">
                                  {ex.obtainedMarks !== null ? `${ex.obtainedMarks}/${ex.maxMarks}` : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold">
                                  {ex.pct !== null ? `${ex.pct}%` : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono">
                                  {ex.rank ? `#${ex.rank}` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Faculty Academic Notes Section */}
                  <div className="border border-slate-200 rounded-2xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-indigo-600" />
                        <span>Faculty Academic Notes ({studentNotes.length})</span>
                      </h4>
                      <span className="text-[10px] text-slate-500">Admin &amp; Faculty Only</span>
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {studentNotes.length === 0 ? (
                        <div className="text-slate-400 text-center py-2">No faculty notes for this student yet.</div>
                      ) : (
                        studentNotes.map((n) => (
                          <div key={n.id} className="p-2.5 rounded-xl bg-indigo-50/50 border border-indigo-100">
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-indigo-900 font-bold">
                              <span>{n.faculty_name}</span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono">{formatISTDateTime(n.created_at)}</span>
                                {n.faculty_id === currentUser.id && editingNoteId !== n.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingNoteId(n.id);
                                      setEditingNoteText(n.note_text);
                                    }}
                                    className="text-indigo-700 underline cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                )}
                              </div>
                            </div>
                            {editingNoteId === n.id ? (
                              <div className="flex gap-1.5 mt-1.5">
                                <input
                                  type="text"
                                  value={editingNoteText}
                                  onChange={(e) => setEditingNoteText(e.target.value)}
                                  className="flex-1 px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEditedNote(n.id)}
                                  className="px-2.5 py-1 bg-emerald-600 text-white rounded font-bold cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="px-2 py-1 bg-slate-200 text-slate-700 rounded font-bold cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <p className="text-slate-800 mt-1 whitespace-pre-wrap">{n.note_text}</p>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-100">
                      {!allotted && (
                        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Batch View Only for calling — you can read existing notes and add your own separate faculty note below without affecting other faculty notes.
                        </div>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          placeholder="Add your academic observation or note..."
                          value={newNoteText}
                          onChange={(e) => setNewNoteText(e.target.value)}
                          className="px-3 py-2 border border-slate-300 rounded-xl flex-1 text-xs bg-white"
                        />
                        <button
                          type="button"
                          disabled={savingNote || !newNoteText.trim()}
                          onClick={() => void handleAddNote(selectedStudent.admission_no)}
                          className="np-clay px-4 py-2 font-bold cursor-pointer disabled:opacity-50"
                        >
                          {savingNote ? 'Saving...' : 'Add Note'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              {isStudentAllotted(selectedStudent.admission_no, selectedStudent.batch_name) && (
                <button
                  type="button"
                  onClick={() => {
                    const st = selectedStudent;
                    setSelectedStudent(null);
                    void handleStartCall(st);
                  }}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                  <span>Call Student</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="px-4 py-2 bg-slate-900 text-white font-bold rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* CALLING POPUP MODAL (Unmasked Primary + Alternate ONLY here)      */}
      {/* ================================================================= */}
      {activeCallStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Phone className="w-5 h-5 text-indigo-600 animate-pulse shrink-0" />
                <h3 className="text-base font-extrabold text-slate-900 truncate">Faculty Calling Popup</h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold">
                  <Clock className="w-3.5 h-3.5 text-indigo-600" />
                  {formatDuration(callTimer)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCloseCallPopup()}
                  className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-2xl bg-slate-50 border space-y-2">
                <div className="font-extrabold text-slate-900 text-sm">{activeCallStudent.user_name}</div>
                <div className="text-slate-500">
                  Batch: {activeCallStudent.batch_name} · Father: {activeCallStudent.father_name || '—'}
                </div>

                {loadingCallSession ? (
                  <div className="flex items-center gap-2 text-indigo-700 font-semibold py-1">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Unlocking parent contact number...</span>
                  </div>
                ) : callPopupSession ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600">Primary Mobile:</span>
                      <a
                        href={`tel:${callPopupSession.unmaskedPrimary.replace(/\D/g, '')}`}
                        className="font-mono text-indigo-700 font-extrabold text-sm hover:underline"
                      >
                        {callPopupSession.unmaskedPrimary}
                      </a>
                    </div>
                    {callPopupSession.unmaskedAlternate && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-600">Alternate / WhatsApp:</span>
                        <a
                          href={`tel:${callPopupSession.unmaskedAlternate.replace(/\D/g, '')}`}
                          className="font-mono text-emerald-700 font-bold text-sm hover:underline"
                        >
                          {callPopupSession.unmaskedAlternate}
                        </a>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Call Outcome Status</label>
                <select
                  value={callDisposition}
                  onChange={(e) => setCallDisposition(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold bg-white cursor-pointer"
                >
                  <option value="CONNECTED">Connected / Discussed</option>
                  <option value="BUSY">Line Busy</option>
                  <option value="SWITCHED_OFF">Switched Off</option>
                  <option value="NOT_REACHABLE">Not Reachable</option>
                  <option value="CALLBACK_REQUESTED">Callback Requested</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Faculty Academic Remark</label>
                <textarea
                  rows={3}
                  value={callRemark}
                  onChange={(e) => setCallRemark(e.target.value)}
                  placeholder="Enter academic performance feedback or discussion notes..."
                  className="w-full p-3 border border-slate-300 rounded-xl bg-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Schedule Follow-up Date (Optional)</label>
                <input
                  type="date"
                  value={followUpDate}
                  onChange={(e) => setFollowUpDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => void handleCloseCallPopup()}
                className="px-4 py-2 border border-slate-300 rounded-xl font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingCall || loadingCallSession}
                onClick={() => void handleFinishCall()}
                className="np-clay px-5 py-2 font-bold cursor-pointer disabled:opacity-50"
              >
                {submittingCall ? 'Saving...' : 'Submit Call Log'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
