import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Filter,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  AdmissionPossibilityLevel,
  CallLog,
  CallQualityFlag,
  CallQualityReviewStatus,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import { formatISTDateTime, getTodayCalendarDate } from '../../services/antiCheat';
import {
  cleanMentorDisplayText,
  formatSpokeWithOrReason,
  isValidConnectedCallForCoverage,
  normalizePhraseList,
} from '../../services/callQualityEngine';

interface CallQualityReviewViewProps {
  currentUser: User;
  activeSessionId?: string;
}

type QualitySubTab =
  | 'flagged'
  | 'all-calls'
  | 'mentor-summary'
  | 'cancelled'
  | 'admission-estimate'
  | 'rules';

const FLAG_LABELS: Record<CallQualityFlag, string> = {
  OUTCOME_MISMATCH: 'Outcome mismatch',
  POSSIBLE_CONVERSATION: 'Possible conversation',
  SAVED_TOO_FAST: 'Saved too fast',
};

export const CallQualityReviewView: React.FC<CallQualityReviewViewProps> = ({
  currentUser,
  activeSessionId,
}) => {
  const [subTab, setSubTab] = useState<QualitySubTab>('flagged');
  const [dbTick, setDbTick] = useState(0);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [filterMentorId, setFilterMentorId] = useState<string>('ALL');
  const [filterDate, setFilterDate] = useState<string>('');
  const [filterStudentQuery, setFilterStudentQuery] = useState<string>('');
  const [filterFlag, setFilterFlag] = useState<'ALL' | CallQualityFlag | 'ANY_FLAG'>('ALL');
  const [filterReviewStatus, setFilterReviewStatus] = useState<'ALL' | CallQualityReviewStatus>('ALL');

  // Inline note drafts for flagged calls
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [savingCallId, setSavingCallId] = useState<string | null>(null);

  // Admission override drafts
  const [admSearch, setAdmSearch] = useState('');
  const [admFilterLevel, setAdmFilterLevel] = useState<'ALL' | AdmissionPossibilityLevel>('ALL');
  const [editingOverrideKey, setEditingOverrideKey] = useState<string | null>(null);
  const [overrideLevel, setOverrideLevel] = useState<AdmissionPossibilityLevel>('High');
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [savingOverrideKey, setSavingOverrideKey] = useState<string | null>(null);

  // Rules form state
  const currentRules = useMemo(() => crmDb.getCallQualityRules(), [dbTick]);
  const [rulesMinSec, setRulesMinSec] = useState<number>(currentRules.minSeconds);
  const [rulesNotReachedText, setRulesNotReachedText] = useState<string>(
    currentRules.notReachedPhrases.join(', ')
  );
  const [rulesConvText, setRulesConvText] = useState<string>(
    currentRules.conversationPhrases.join(', ')
  );
  const [savingRules, setSavingRules] = useState(false);

  useEffect(() => {
    setRulesMinSec(currentRules.minSeconds);
    setRulesNotReachedText(currentRules.notReachedPhrases.join(', '));
    setRulesConvText(currentRules.conversationPhrases.join(', '));
  }, [currentRules]);

  useEffect(() => {
    const unsubscribe = crmDb.subscribe(() => setDbTick((t) => t + 1));
    return unsubscribe;
  }, [activeSessionId]);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setNotice({ text, type });
    setTimeout(() => setNotice(null), 4000);
  };

  const mentors = useMemo(() => crmDb.getMentors(), [dbTick]);
  const allStudentsMap = useMemo(() => {
    const map = new Map<string, string>();
    crmDb.getAllStudents().forEach((s) => map.set(s.admission_no, cleanMentorDisplayText(s.user_name)));
    return map;
  }, [dbTick]);
  const allLeadsMap = useMemo(() => {
    const map = new Map<string, string>();
    crmDb.getExternalLeads({ page: 1, limit: 5000 }).leads.forEach((l) => {
      map.set(l.id, cleanMentorDisplayText(l.name));
    });
    return map;
  }, [dbTick]);

  const allCalls = useMemo(() => crmDb.getAllCallLogsAdmin(), [dbTick]);
  const cancelledCalls = useMemo(() => crmDb.getCancelledCalls(), [dbTick]);
  const admissionEstimates = useMemo(() => crmDb.getAdminAdmissionEstimates(), [dbTick]);

  const getTargetLabel = (c: CallLog): string => {
    if (c.lead_id) return allLeadsMap.get(c.lead_id) || `Lead (${c.lead_id})`;
    return allStudentsMap.get(c.student_id) || c.student_id;
  };

  const flaggedCalls = useMemo(() => {
    const q = filterStudentQuery.trim().toLowerCase();
    return allCalls.filter((c) => {
      const hasFlag = Array.isArray(c.quality_flags) && c.quality_flags.length > 0;
      if (!hasFlag) return false;
      if (filterMentorId !== 'ALL' && c.mentor_id !== filterMentorId) return false;
      if (filterDate && c.calendar_date !== filterDate) return false;
      if (filterFlag !== 'ALL' && filterFlag !== 'ANY_FLAG') {
        if (!c.quality_flags?.includes(filterFlag)) return false;
      }
      const rStatus = c.quality_review_status || 'UNREVIEWED';
      if (filterReviewStatus !== 'ALL' && rStatus !== filterReviewStatus) return false;
      if (q) {
        const hay = `${getTargetLabel(c)} ${c.student_id} ${c.remark} ${c.mentor_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    allCalls,
    filterMentorId,
    filterDate,
    filterStudentQuery,
    filterFlag,
    filterReviewStatus,
    allStudentsMap,
    allLeadsMap,
  ]);

  const filteredAllCalls = useMemo(() => {
    const q = filterStudentQuery.trim().toLowerCase();
    return allCalls.filter((c) => {
      if (filterMentorId !== 'ALL' && c.mentor_id !== filterMentorId) return false;
      if (filterDate && c.calendar_date !== filterDate) return false;
      if (filterFlag === 'ANY_FLAG') {
        if (!c.quality_flags || c.quality_flags.length === 0) return false;
      } else if (filterFlag !== 'ALL') {
        if (!c.quality_flags?.includes(filterFlag)) return false;
      }
      if (q) {
        const hay = `${getTargetLabel(c)} ${c.student_id} ${c.remark} ${c.mentor_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allCalls, filterMentorId, filterDate, filterStudentQuery, filterFlag, allStudentsMap, allLeadsMap]);

  const mentorSummaryRows = useMemo(() => {
    return mentors.map((m) => {
      const mCalls = allCalls.filter((c) => c.mentor_id === m.id);
      const connectedCount = mCalls.filter((c) => isValidConnectedCallForCoverage(c)).length;
      const flaggedCount = mCalls.filter(
        (c) => Array.isArray(c.quality_flags) && c.quality_flags.length > 0
      ).length;
      const invalidCount = mCalls.filter((c) => c.quality_review_status === 'INVALID').length;
      const cancelRows = cancelledCalls.filter((x) => x.mentor_id === m.id);
      const cov = crmDb.getMentorCoverageSummary(m.id);
      return {
        mentorId: m.id,
        mentorName: cleanMentorDisplayText(m.name),
        totalCalls: mCalls.length,
        connectedCalls: connectedCount,
        flaggedCalls: flaggedCount,
        confirmedInvalid: invalidCount,
        cancelledCount: cancelRows.filter((x) => x.status === 'CANCELLED').length,
        unfinishedCount: cancelRows.filter((x) => x.status === 'UNFINISHED').length,
        monthlyConnected: cov.connectedCount,
        monthlyTotal: cov.totalCount,
      };
    });
  }, [mentors, allCalls, cancelledCalls, dbTick]);

  const filteredCancelled = useMemo(() => {
    const q = filterStudentQuery.trim().toLowerCase();
    return cancelledCalls.filter((item) => {
      if (filterMentorId !== 'ALL' && item.mentor_id !== filterMentorId) return false;
      if (q) {
        const hay = `${item.student_name} ${item.student_id} ${item.mentor_name} ${item.batch_or_source || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cancelledCalls, filterMentorId, filterStudentQuery]);

  const filteredAdmissionEstimates = useMemo(() => {
    const q = admSearch.trim().toLowerCase();
    return admissionEstimates.filter((row) => {
      if (admFilterLevel !== 'ALL' && row.possibility !== admFilterLevel) return false;
      if (q) {
        const hay = `${row.studentName} ${row.fatherName} ${row.admissionNumbers.join(' ')} ${row.batches.join(' ')} ${row.mentorName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [admissionEstimates, admSearch, admFilterLevel]);

  const totalFlagged = allCalls.filter((c) => (c.quality_flags || []).length > 0).length;
  const unreviewedFlagged = allCalls.filter(
    (c) => (c.quality_flags || []).length > 0 && (!c.quality_review_status || c.quality_review_status === 'UNREVIEWED')
  ).length;
  const confirmedInvalidTotal = allCalls.filter((c) => c.quality_review_status === 'INVALID').length;

  const handleReviewDecision = async (call: CallLog, status: CallQualityReviewStatus) => {
    setSavingCallId(call.id);
    try {
      const note = reviewNotes[call.id] ?? call.quality_review_note ?? '';
      await crmDb.updateQualityReviewAsync(call.id, status, note, currentUser);
      showNotice(
        status === 'INVALID'
          ? 'Marked invalid and excluded from monthly coverage.'
          : 'Call marked valid.'
      );
      setDbTick((t) => t + 1);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to update review.', 'error');
    } finally {
      setSavingCallId(null);
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      await crmDb.updateCallQualityRulesAsync(
        {
          minSeconds: rulesMinSec,
          notReachedPhrases: normalizePhraseList(rulesNotReachedText),
          conversationPhrases: normalizePhraseList(rulesConvText),
        },
        currentUser
      );
      showNotice('Call quality flag rules updated.');
      setDbTick((t) => t + 1);
    } catch (err: any) {
      showNotice(err?.message || 'Failed to save rules.', 'error');
    } finally {
      setSavingRules(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary Tiles */}
      <div className="np-glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-rose-600" />
            <span>Call Quality Review &amp; Admission Estimates</span>
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Review calls with flags and remarks, monitor cancelled or unfinished calls, track mentor coverage, and inspect deterministic admission possibility estimates.
          </p>
        </div>

        {notice && (
          <div
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
              notice.type === 'error'
                ? 'bg-rose-50 text-rose-800 border border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            }`}
          >
            {notice.type === 'error' ? (
              <AlertCircle className="w-3.5 h-3.5" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            <span>{notice.text}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="np-tile np-tile-risk p-4">
          <div className="text-[10px] font-bold uppercase text-slate-500">Needs Review</div>
          <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">{unreviewedFlagged}</div>
          <div className="text-[11px] text-slate-600">{totalFlagged} total flagged</div>
        </div>
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold uppercase text-slate-500">Confirmed Invalid</div>
          <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">{confirmedInvalidTotal}</div>
          <div className="text-[11px] text-slate-600">Removed from monthly coverage</div>
        </div>
        <div className="np-tile np-tile-hot p-4">
          <div className="text-[10px] font-bold uppercase text-slate-500">Cancelled / Unfinished</div>
          <div className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">{cancelledCalls.length}</div>
          <div className="text-[11px] text-slate-600">Started calls not saved</div>
        </div>
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold uppercase text-slate-500">Total Call Records</div>
          <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{allCalls.length}</div>
          <div className="text-[11px] text-slate-600">Across {mentors.length} active mentors</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="np-liquid-tab-bar flex items-center gap-1.5 overflow-x-auto p-1.5 text-xs">
        {[
          { id: 'flagged' as const, label: `Flagged Calls (${totalFlagged})`, icon: ShieldAlert },
          { id: 'all-calls' as const, label: `All Calls with Remarks (${allCalls.length})`, icon: Filter },
          { id: 'mentor-summary' as const, label: 'Mentor Summary', icon: UserCheck },
          { id: 'cancelled' as const, label: `Cancelled & Unfinished (${cancelledCalls.length})`, icon: XCircle },
          { id: 'admission-estimate' as const, label: 'Next-Year Admission Estimate', icon: TrendingUp },
          { id: 'rules' as const, label: 'Quality Rules', icon: Settings2 },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                active ? 'np-liquid-tab-on' : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Shared Filter Bar for Call Lists & Cancelled List */}
      {(subTab === 'flagged' || subTab === 'all-calls' || subTab === 'cancelled') && (
        <div className="np-glass-card rounded-2xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Mentor
            </label>
            <select
              value={filterMentorId}
              onChange={(e) => setFilterMentorId(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold"
            >
              <option value="ALL">All Mentors</option>
              {mentors.map((m) => (
                <option key={m.id} value={m.id}>
                  {cleanMentorDisplayText(m.name)}
                </option>
              ))}
            </select>
          </div>

          {subTab !== 'cancelled' && (
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Call Date (IST)
              </label>
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-lg bg-white font-mono"
              />
            </div>
          )}

          {subTab !== 'cancelled' && (
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Quality Flag
              </label>
              <select
                value={filterFlag}
                onChange={(e) => setFilterFlag(e.target.value as any)}
                className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Calls</option>
                {subTab === 'all-calls' && <option value="ANY_FLAG">Any Flagged Call</option>}
                <option value="OUTCOME_MISMATCH">Outcome mismatch</option>
                <option value="POSSIBLE_CONVERSATION">Possible conversation</option>
                <option value="SAVED_TOO_FAST">Saved too fast</option>
              </select>
            </div>
          )}

          {subTab === 'flagged' && (
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Review Status
              </label>
              <select
                value={filterReviewStatus}
                onChange={(e) => setFilterReviewStatus(e.target.value as any)}
                className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Statuses</option>
                <option value="UNREVIEWED">Unreviewed</option>
                <option value="VALID">Marked Valid</option>
                <option value="INVALID">Marked Invalid</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Student / Remark Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                value={filterStudentQuery}
                onChange={(e) => setFilterStudentQuery(e.target.value)}
                placeholder="Search student or text..."
                className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 1: FLAGGED CALLS QUEUE */}
      {subTab === 'flagged' && (
        <div className="np-glass-card rounded-2xl overflow-hidden">
          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                  <th className="py-3 px-4">Date &amp; Mentor</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Outcome &amp; Duration</th>
                  <th className="py-3 px-4">Remark</th>
                  <th className="py-3 px-4">Flags &amp; Reason</th>
                  <th className="py-3 px-4">Admin Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {flaggedCalls.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No flagged calls match these filters.
                    </td>
                  </tr>
                ) : (
                  flaggedCalls.map((call) => {
                    const reviewStatus = call.quality_review_status || 'UNREVIEWED';
                    const noteDraft = reviewNotes[call.id] ?? call.quality_review_note ?? '';
                    const isBusy = savingCallId === call.id;
                    return (
                      <tr key={call.id} className="hover:bg-slate-50 align-top">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-bold text-slate-900">
                            {cleanMentorDisplayText(call.mentor_name)}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {formatISTDateTime(call.last_submitted_at || call.call_initiated_at)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{getTargetLabel(call)}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {call.lead_id ? 'Outreach' : `Adm #${call.student_id}`}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div>
                            <span
                              className={`np-badge ${
                                call.call_connected === 'YES' || call.disposition === 'CONNECTED'
                                  ? 'g'
                                  : 'r'
                              }`}
                            >
                              {call.call_connected === 'YES' || call.disposition === 'CONNECTED'
                                ? 'Connected'
                                : 'Not connected'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-700 mt-1">
                            {formatSpokeWithOrReason(call)}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5 inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {call.call_duration_sec}s
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-800 max-w-xs">{call.remark || '—'}</td>
                        <td className="py-3 px-4 max-w-xs space-y-1">
                          <div className="flex flex-wrap gap-1">
                            {(call.quality_flags || []).map((f) => (
                              <span key={f} className="np-badge y text-[10px]">
                                {FLAG_LABELS[f] || f}
                              </span>
                            ))}
                          </div>
                          {(call.quality_flag_reasons || []).map((r, idx) => (
                            <div key={idx} className="text-[11px] text-slate-600 leading-snug">
                              {r}
                            </div>
                          ))}
                        </td>
                        <td className="py-3 px-4 min-w-[230px] space-y-2">
                          <div>
                            <span
                              className={`np-badge text-[10px] ${
                                reviewStatus === 'VALID'
                                  ? 'g'
                                  : reviewStatus === 'INVALID'
                                  ? 'r'
                                  : 'v'
                              }`}
                            >
                              {reviewStatus}
                            </span>
                          </div>
                          <input
                            type="text"
                            value={noteDraft}
                            onChange={(e) =>
                              setReviewNotes((prev) => ({ ...prev, [call.id]: e.target.value }))
                            }
                            placeholder="Review note..."
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-[11px]"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewDecision(call, 'VALID')}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Valid</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewDecision(call, 'INVALID')}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Invalid</span>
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

      {/* SUBTAB 2: ALL CALLS WITH REMARKS */}
      {subTab === 'all-calls' && (
        <div className="np-glass-card rounded-2xl overflow-hidden">
          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                  <th className="py-3 px-4">Date &amp; Mentor</th>
                  <th className="py-3 px-4">Student / Contact</th>
                  <th className="py-3 px-4">Outcome</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4">Remark</th>
                  <th className="py-3 px-4">Flags</th>
                  <th className="py-3 px-4">Review Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredAllCalls.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No calls match current filters.
                    </td>
                  </tr>
                ) : (
                  filteredAllCalls.slice(0, 250).map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-bold text-slate-900">
                          {cleanMentorDisplayText(c.mentor_name)}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {formatISTDateTime(c.last_submitted_at || c.call_initiated_at)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900">{getTargetLabel(c)}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {c.lead_id ? 'Outreach' : `Adm #${c.student_id}`}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`np-badge ${
                            c.call_connected === 'YES' || c.disposition === 'CONNECTED' ? 'g' : 'r'
                          }`}
                        >
                          {formatSpokeWithOrReason(c)}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">
                        {c.call_duration_sec}s
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 max-w-sm">{c.remark || '—'}</td>
                      <td className="py-2.5 px-4">
                        {!c.quality_flags || c.quality_flags.length === 0 ? (
                          <span className="text-slate-400">None</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {c.quality_flags.map((f) => (
                              <span key={f} className="np-badge y text-[10px]">
                                {FLAG_LABELS[f] || f}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {c.quality_review_status ? (
                          <span
                            className={`np-badge text-[10px] ${
                              c.quality_review_status === 'VALID'
                                ? 'g'
                                : c.quality_review_status === 'INVALID'
                                ? 'r'
                                : 'v'
                            }`}
                          >
                            {c.quality_review_status}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: MENTOR-WISE SUMMARY */}
      {subTab === 'mentor-summary' && (
        <div className="np-glass-card rounded-2xl overflow-hidden">
          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                  <th className="py-3 px-4">Mentor</th>
                  <th className="py-3 px-4 text-right">Total Calls</th>
                  <th className="py-3 px-4 text-right">Valid Connected</th>
                  <th className="py-3 px-4 text-right">Flagged</th>
                  <th className="py-3 px-4 text-right">Confirmed Invalid</th>
                  <th className="py-3 px-4 text-right">Cancelled</th>
                  <th className="py-3 px-4 text-right">Unfinished</th>
                  <th className="py-3 px-4 text-right">Monthly Coverage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {mentorSummaryRows.map((row) => (
                  <tr key={row.mentorId} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-bold text-slate-900">{row.mentorName}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{row.totalCalls}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                      {row.connectedCalls}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-amber-700">
                      {row.flaggedCalls}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-rose-700">
                      {row.confirmedInvalid}
                    </td>
                    <td className="py-3 px-4 text-right font-mono">{row.cancelledCount}</td>
                    <td className="py-3 px-4 text-right font-mono">{row.unfinishedCount}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-indigo-800">
                      {row.monthlyConnected} / {row.monthlyTotal}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 4: CANCELLED & UNFINISHED CALLS */}
      {subTab === 'cancelled' && (
        <div className="np-glass-card rounded-2xl overflow-hidden">
          <div className="np-table-solid overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                  <th className="py-3 px-4">Mentor</th>
                  <th className="py-3 px-4">Student / Contact</th>
                  <th className="py-3 px-4">Batch / Source</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Opened At (IST)</th>
                  <th className="py-3 px-4 text-right">Open Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredCancelled.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No cancelled or unfinished calls recorded.
                    </td>
                  </tr>
                ) : (
                  filteredCancelled.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-bold text-slate-900">
                        {cleanMentorDisplayText(item.mentor_name)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">
                          {cleanMentorDisplayText(item.student_name)}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {item.lead_id ? 'Outreach' : `Adm #${item.student_id}`}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {cleanMentorDisplayText(item.batch_or_source) || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`np-badge ${item.status === 'CANCELLED' ? 'y' : 'r'}`}>
                          {item.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        {formatISTDateTime(item.opened_at)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
                        {item.open_duration_sec}s
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 5: NEXT-YEAR ADMISSION POSSIBILITY (DETERMINISTIC ESTIMATE + OVERRIDE) */}
      {subTab === 'admission-estimate' && (
        <div className="space-y-4">
          <div className="np-glass-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-extrabold text-slate-900 flex items-center gap-2">
                <span>Next-Year Admission Possibility</span>
                <span className="np-badge b">Estimate (Local Rules)</span>
              </div>
              <p className="text-slate-600">
                Computed locally inside the server/browser from connected-call frequency and recorded parent remarks. No student data is sent to any external service. Admin can override any estimate.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={admFilterLevel}
                onChange={(e) => setAdmFilterLevel(e.target.value as any)}
                className="p-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="ALL">All Estimates</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
                <option value="Not Enough Data">Not Enough Data</option>
              </select>
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={admSearch}
                  onChange={(e) => setAdmSearch(e.target.value)}
                  placeholder="Search student or batch..."
                  className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          </div>

          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Batches &amp; Mentor</th>
                    <th className="py-3 px-4">Connected History</th>
                    <th className="py-3 px-4">Estimate</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4 text-right">Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredAdmissionEstimates.slice(0, 150).map((row) => {
                    const isEditing = editingOverrideKey === row.profileKey;
                    const badgeClass =
                      row.possibility === 'High'
                        ? 'g'
                        : row.possibility === 'Medium'
                        ? 'b'
                        : row.possibility === 'Low'
                        ? 'r'
                        : 'v';
                    return (
                      <tr key={row.profileKey} className="hover:bg-slate-50 align-top">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{row.studentName}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            Adm #{row.admissionNumbers.join(', #')}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-800 font-semibold">{row.batches.join(', ')}</div>
                          <div className="text-[11px] text-slate-500">{row.mentorName}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                          {row.connectedCallsCount} calls · {row.connectedMonthsCount} mo
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`np-badge ${badgeClass}`}>
                            {row.possibility} · Estimate
                          </span>
                          {row.isOverridden && (
                            <div className="text-[10px] text-indigo-700 font-bold mt-1">
                              Admin override
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-sm">
                          <div>{row.reason}</div>
                          {isEditing && (
                            <div className="mt-2 p-2.5 bg-slate-100 rounded-xl border border-slate-200 space-y-2">
                              <div className="flex flex-wrap gap-2">
                                <select
                                  value={overrideLevel}
                                  onChange={(e) =>
                                    setOverrideLevel(e.target.value as AdmissionPossibilityLevel)
                                  }
                                  className="p-1.5 border border-slate-300 rounded bg-white font-bold"
                                >
                                  <option value="High">High</option>
                                  <option value="Medium">Medium</option>
                                  <option value="Low">Low</option>
                                  <option value="Not Enough Data">Not Enough Data</option>
                                </select>
                                <input
                                  type="text"
                                  value={overrideReason}
                                  onChange={(e) => setOverrideReason(e.target.value)}
                                  placeholder="Reason for override..."
                                  className="flex-1 min-w-[160px] p-1.5 border border-slate-300 rounded bg-white"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={savingOverrideKey === row.profileKey}
                                  onClick={async () => {
                                    setSavingOverrideKey(row.profileKey);
                                    try {
                                      await crmDb.updateAdmissionOverrideAsync({
                                        profileKey: row.profileKey,
                                        studentName: row.studentName,
                                        possibility: overrideLevel,
                                        reason: overrideReason,
                                        adminUser: currentUser,
                                      });
                                      setEditingOverrideKey(null);
                                      showNotice('Admission estimate override saved.');
                                      setDbTick((t) => t + 1);
                                    } catch (err: any) {
                                      showNotice(err?.message || 'Save failed.', 'error');
                                    } finally {
                                      setSavingOverrideKey(null);
                                    }
                                  }}
                                  className="px-3 py-1 rounded bg-indigo-600 text-white font-bold cursor-pointer"
                                >
                                  Save Override
                                </button>
                                {row.isOverridden && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await crmDb.updateAdmissionOverrideAsync({
                                        profileKey: row.profileKey,
                                        clear: true,
                                        adminUser: currentUser,
                                      });
                                      setEditingOverrideKey(null);
                                      showNotice('Cleared manual override.');
                                      setDbTick((t) => t + 1);
                                    }}
                                    className="px-3 py-1 rounded bg-rose-600 text-white font-bold cursor-pointer"
                                  >
                                    Clear Override
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setEditingOverrideKey(null)}
                                  className="px-2.5 py-1 rounded border border-slate-300 bg-white font-bold cursor-pointer"
                                >
                                  Close
                                </button>
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingOverrideKey(isEditing ? null : row.profileKey);
                              setOverrideLevel(row.possibility);
                              setOverrideReason(row.override?.reason || row.reason);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-800 cursor-pointer"
                          >
                            {isEditing ? 'Cancel' : 'Override'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 6: QUALITY FLAG RULES */}
      {subTab === 'rules' && (
        <form onSubmit={handleSaveRules} className="np-glass-card rounded-2xl p-5 space-y-4 text-xs">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Configurable Call Quality Flag Rules (Admin Only)
            </h3>
            <p className="text-slate-600 mt-0.5">
              Changes take effect immediately on server call evaluation. Flags are never displayed to mentors.
            </p>
          </div>

          <div className="max-w-xs">
            <label className="block font-bold text-slate-700 mb-1">
              Minimum Seconds Before Save ("Saved too fast" threshold)
            </label>
            <input
              type="number"
              min={5}
              max={600}
              value={rulesMinSec}
              onChange={(e) => setRulesMinSec(Math.max(5, Number(e.target.value) || 45))}
              className="w-full p-2 border border-slate-300 rounded-lg bg-white font-mono font-bold"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Outcome Mismatch Phrases (when Connected = Yes; comma or newline separated, case-insensitive)
            </label>
            <textarea
              rows={3}
              value={rulesNotReachedText}
              onChange={(e) => setRulesNotReachedText(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg bg-white font-mono"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Possible Conversation Phrases (when Connected = No; comma or newline separated, case-insensitive)
            </label>
            <textarea
              rows={3}
              value={rulesConvText}
              onChange={(e) => setRulesConvText(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg bg-white font-mono"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingRules}
              className="np-clay px-5 py-2 font-bold cursor-pointer disabled:opacity-60"
            >
              {savingRules ? 'Saving...' : 'Save Quality Rules'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
