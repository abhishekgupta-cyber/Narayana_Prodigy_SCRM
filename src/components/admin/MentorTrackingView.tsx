import React, { useState, useEffect, useMemo } from 'react';
import {
  UserCheck,
  PhoneCall,
  Download,
  Search,
  AlertTriangle,
  Calendar,
  Filter,
  RotateCcw,
  Users,
  Layers,
  Tag,
  X,
  Eye,
} from 'lucide-react';
import { User } from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  exportAdmissionStudentListXLSX,
  exportBatchBreakdownXLSX,
  exportDateWiseCallHistoryXLSX,
  exportMentorAdmissionReportToExcel,
  exportMentorCallingReportToExcel,
  exportMentorWiseAdmissionsXLSX,
  exportMentorWiseCallingXLSX,
} from '../../services/excelIngestion';
import { formatISTDateTime, istDay } from '../../services/antiCheat';
import { SpatialModal } from '../common/SpatialModal';

interface MentorTrackingViewProps {
  initialMentorId?: string;
  batches: string[];
  mentors: User[];
  onSelectStudent?: (admissionNo: string) => void;
}

export const MentorTrackingView: React.FC<MentorTrackingViewProps> = ({
  initialMentorId,
  batches,
  mentors,
}) => {
  const [section, setSection] = useState<'ADMISSION' | 'CALLING'>('ADMISSION');

  // Shared Mentor Selection
  const [selectedMentorId, setSelectedMentorId] = useState<string>(initialMentorId || 'ALL');

  useEffect(() => {
    if (initialMentorId) {
      setSelectedMentorId(initialMentorId);
    }
  }, [initialMentorId]);

  // Section A: Admission Report Filters
  const [admBatch, setAdmBatch] = useState<string>('ALL');
  const [admStatus, setAdmStatus] = useState<string>('ALL');
  const [admFromDate, setAdmFromDate] = useState<string>('');
  const [admToDate, setAdmToDate] = useState<string>('');
  const [admSearch, setAdmSearch] = useState<string>('');
  const [admPage, setAdmPage] = useState<number>(1);
  const ADM_PAGE_SIZE = 50;

  // Section B: Calling Report Filters
  const [callBatch, setCallBatch] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [assignDate, setAssignDate] = useState<string>('');
  const [callStatus, setCallStatus] = useState<'ALL' | 'COMPLETED' | 'PENDING'>('ALL');
  const [remarkFilter, setRemarkFilter] = useState<string>('');
  const [callSearch, setCallSearch] = useState<string>('');
  const [callMonth, setCallMonth] = useState<string>('ALL');

  // Independent local filters for Date-Wise Call History (No Mentor filter here per Req 5)
  const [historyDate, setHistoryDate] = useState<string>('');
  const [historyBatch, setHistoryBatch] = useState<string>('ALL');

  // Student 360° Modal State
  const [student360Target, setStudent360Target] = useState<{ id: string; isLead: boolean } | null>(
    null
  );

  const allStaff = crmDb
    .getUsers()
    .filter((u) => u.status !== 'INACTIVE')
    .sort((a, b) => {
      if (a.role === b.role) return a.name.localeCompare(b.name);
      return a.role === 'MENTOR' ? -1 : 1;
    });

  const sortedMentors = mentors.length > 0 ? mentors : allStaff.filter((u) => u.role === 'MENTOR');

  const admReport = crmDb.getMentorAdmissionReport({
    mentorId: selectedMentorId,
    batch: admBatch,
    fromDate: admFromDate || undefined,
    toDate: admToDate || undefined,
    status: admStatus,
    searchQuery: admSearch,
  });

  // Unmapped admission IDs lookup so Excel exports strictly label unmapped rows as "Unmapped"
  const unmappedAdmNoSet = useMemo(() => {
    const activeIds = new Set(crmDb.getUsers().map((u) => u.id));
    const set = new Set<string>();
    (admReport.allSessionStudents || admReport.students).forEach((s) => {
      if (!s.mentor_id || !activeIds.has(s.mentor_id)) {
        set.add(s.admission_no);
      }
    });
    return set;
  }, [admReport.allSessionStudents, admReport.students]);

  const filteredAdmStudents = admReport.students;
  const admTotalPages = Math.max(1, Math.ceil(filteredAdmStudents.length / ADM_PAGE_SIZE));
  const safeAdmPage = Math.min(admPage, admTotalPages);
  const pagedAdmStudents = filteredAdmStudents.slice(
    (safeAdmPage - 1) * ADM_PAGE_SIZE,
    safeAdmPage * ADM_PAGE_SIZE
  );

  const batchFilterOptions = useMemo(() => {
    const set = new Set<string>(admReport.allSessionBatches || admReport.availableBatches);
    if (admBatch !== 'ALL') set.add(admBatch);
    return Array.from(set).sort();
  }, [admReport.allSessionBatches, admReport.availableBatches, admBatch]);

  const callingReport = crmDb.getUnifiedCallingReport({
    mentorId: selectedMentorId,
    batch: callBatch,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    assignmentDate: assignDate || undefined,
    callStatus,
    searchQuery: callSearch,
    remarkQuery: remarkFilter,
  });

  const callingBatchOptions = useMemo(() => {
    const set = new Set<string>([...batches, ...(callingReport.availableBatches || [])]);
    return Array.from(set).filter(Boolean).sort();
  }, [batches, callingReport.availableBatches]);

  const availableCallMonths = useMemo(() => {
    const set = new Set<string>();
    callingReport.dateWiseCounts.forEach((d) => {
      if (d.date && d.date.length >= 7) set.add(d.date.slice(0, 7));
    });
    return Array.from(set).sort().reverse();
  }, [callingReport.dateWiseCounts]);

  const filteredDateWiseCounts = useMemo(() => {
    if (callMonth === 'ALL') return callingReport.dateWiseCounts;
    return callingReport.dateWiseCounts.filter((d) => d.date.startsWith(callMonth));
  }, [callingReport.dateWiseCounts, callMonth]);

  const historyBatchOptions = useMemo(() => {
    const set = new Set<string>(callingBatchOptions);
    callingReport.events.forEach((ev) => {
      if (ev.batch_name) set.add(ev.batch_name);
    });
    return Array.from(set).sort();
  }, [callingBatchOptions, callingReport.events]);

  // Independent Date + Batch filtering for Date-Wise Call History (no Mentor filter inside this section)
  const filteredHistoryEvents = useMemo(() => {
    return callingReport.events.filter((ev) => {
      if (historyDate && ev.date_ist !== historyDate) return false;
      if (historyBatch !== 'ALL' && ev.batch_name !== historyBatch) return false;
      return true;
    });
  }, [callingReport.events, historyDate, historyBatch]);

  const activeMentorLabel =
    selectedMentorId === 'ALL'
      ? `All Mentors (Mapped: ${admReport.mappedCount})`
      : selectedMentorId === 'UNMAPPED'
      ? 'Unmapped'
      : allStaff.find((m) => m.id === selectedMentorId)?.name || selectedMentorId;

  const callingMentorLabel =
    selectedMentorId === 'ALL'
      ? 'All Mentors'
      : selectedMentorId === 'UNMAPPED'
      ? 'Unmapped'
      : allStaff.find((m) => m.id === selectedMentorId)?.name || selectedMentorId;

  const sessionName = crmDb.getActiveSession().name;

  const unmappedCountInView =
    selectedMentorId === 'UNMAPPED'
      ? filteredAdmStudents.length
      : admReport.unmappedSummary?.totalAdmissions ?? admReport.unmappedCount;

  const batchDetails =
    admReport.batchDetails ||
    admReport.batchBreakdown.map((b) => ({
      batchName: b.batchName,
      count: b.count,
      uniqueStudents: b.count,
      mentorsCount: 0,
    }));

  const resetAdmissionFilters = () => {
    setSelectedMentorId('ALL');
    setAdmBatch('ALL');
    setAdmStatus('ALL');
    setAdmFromDate('');
    setAdmToDate('');
    setAdmSearch('');
    setAdmPage(1);
  };

  const resetCallingFilters = () => {
    setSelectedMentorId('ALL');
    setCallBatch('ALL');
    setFromDate('');
    setToDate('');
    setAssignDate('');
    setCallStatus('ALL');
    setRemarkFilter('');
    setCallSearch('');
    setCallMonth('ALL');
    setHistoryDate('');
    setHistoryBatch('ALL');
  };

  const student360Data = useMemo(() => {
    if (!student360Target) return null;
    return crmDb.getStudent360Summary(student360Target.id, student360Target.isLead);
  }, [student360Target]);

  const showUnmappedRow =
    (selectedMentorId === 'ALL' || selectedMentorId === 'UNMAPPED') &&
    (admReport.unmappedSummary?.totalAdmissions ?? 0) > 0;

  return (
    <div className="space-y-5">
      {/* Header & Section Switcher */}
      <div className="np-glass-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-teal-600" />
            <span>Mentor Tracking &amp; Performance Console</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Unified mentor-wise Admission &amp; Calling reports with batch filters, remark grouping, and strict unmapped isolation.
          </p>
        </div>

        <div className="np-liquid-tab-bar text-xs self-start md:self-auto">
          <button
            type="button"
            onClick={() => setSection('ADMISSION')}
            className={`px-3.5 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              section === 'ADMISSION'
                ? 'np-liquid-tab-on'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Admission Report</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('CALLING')}
            className={`px-3.5 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              section === 'CALLING'
                ? 'np-liquid-tab-on'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Calling Report</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SECTION A: MENTOR ADMISSION REPORT                                    */}
      {/* ===================================================================== */}
      {section === 'ADMISSION' && (
        <div className="space-y-5 text-xs">
          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-slate-800 font-bold">
                <Filter className="w-4 h-4 text-teal-600" />
                <span>Mentor Admission Filters</span>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                {(selectedMentorId !== 'ALL' ||
                  admBatch !== 'ALL' ||
                  admStatus !== 'ALL' ||
                  admFromDate ||
                  admToDate ||
                  admSearch) && (
                  <button
                    type="button"
                    onClick={resetAdmissionFilters}
                    className="px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => exportMentorAdmissionReportToExcel(admReport, sessionName)}
                  className="np-clay px-3.5 py-1.5 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Admission Excel</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Mentor Filter
                </label>
                <select
                  aria-label="Admission Mentor Filter"
                  value={selectedMentorId}
                  onChange={(e) => {
                    setSelectedMentorId(e.target.value);
                    setAdmPage(1);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Mentors ({admReport.mappedCount})</option>
                  <optgroup label="Individual Mentor">
                    {sortedMentors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                  <option value="UNMAPPED">
                    Unmapped Mentor ({admReport.unmappedCount})
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Batch Filter
                </label>
                <select
                  aria-label="Admission Batch Filter"
                  value={admBatch}
                  onChange={(e) => {
                    setAdmBatch(e.target.value);
                    setAdmPage(1);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Batches ({batchFilterOptions.length})</option>
                  {batchFilterOptions.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Admission Status
                </label>
                <select
                  aria-label="Admission Status Filter"
                  value={admStatus}
                  onChange={(e) => {
                    setAdmStatus(e.target.value);
                    setAdmPage(1);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Status</option>
                  <option value="ACTIVE">Active / Confirmed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Date From
                </label>
                <input
                  type="date"
                  aria-label="Admission Date From"
                  value={admFromDate}
                  onChange={(e) => {
                    setAdmFromDate(e.target.value);
                    setAdmPage(1);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Date To
                </label>
                <input
                  type="date"
                  aria-label="Admission Date To"
                  value={admToDate}
                  onChange={(e) => {
                    setAdmToDate(e.target.value);
                    setAdmPage(1);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Search Student / Father / ADM #
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={admSearch}
                    onChange={(e) => {
                      setAdmSearch(e.target.value);
                      setAdmPage(1);
                    }}
                    placeholder="Name, Adm #, father, mobile..."
                    className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Unmapped Isolation Notice */}
            {admReport.unmappedCount > 0 && selectedMentorId !== 'UNMAPPED' && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    <strong>{admReport.unmappedCount}</strong> admissions in this session have no reliable mentor mapping and are strictly isolated from individual mentor counts ({admReport.mappedCount} mapped).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMentorId('UNMAPPED');
                    setAdmPage(1);
                  }}
                  className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-bold text-[11px] shrink-0 cursor-pointer"
                >
                  Inspect Unmapped ({admReport.unmappedCount})
                </button>
              </div>
            )}
          </div>

          {/* 6 Admission KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedMentorId('ALL');
                setAdmPage(1);
              }}
              className="np-tile p-3.5 text-left cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Total Admissions
              </span>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {admReport.totalAdmissions}
              </div>
              <span className="text-[10px] text-slate-500 truncate block">{activeMentorLabel}</span>
            </button>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Unique Students
              </span>
              <div className="text-2xl font-black text-blue-700 mt-1 tabular-nums">
                {admReport.uniqueStudents}
              </div>
              <span className="text-[10px] text-slate-500">Distinct student profiles</span>
            </div>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Cross-Batch Enrollees
              </span>
              <div className="text-2xl font-black text-amber-700 mt-1 tabular-nums">
                {admReport.crossBatchCount}
              </div>
              <span className="text-[10px] text-slate-500">Multi-course seats</span>
            </div>

            <div className="np-tile np-tile-hot p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Mapped Mentors
              </span>
              <div className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">
                {admReport.mentorBreakdown.length}
              </div>
              <span className="text-[10px] text-slate-500">Active mentors in view</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedMentorId('UNMAPPED');
                setAdmPage(1);
              }}
              className="np-tile np-tile-risk p-3.5 text-left cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Unmapped Admissions
              </span>
              <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">
                {unmappedCountInView}
              </div>
              <span className="text-[10px] text-slate-500">Click to isolate &amp; inspect</span>
            </button>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Total Batches
              </span>
              <div className="text-2xl font-black text-purple-700 mt-1 tabular-nums">
                {batchDetails.length}
              </div>
              <span className="text-[10px] text-slate-500">Active courses in view</span>
            </div>
          </div>

          {/* Mentor-Wise Admissions Summary (with Unmapped Row & Excel Export) */}
          {(admReport.mentorBreakdown.length > 0 || showUnmappedRow) && (
            <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-teal-600" />
                    <span>
                      Mentor-Wise Admission Counts ({admReport.mentorBreakdown.length} Mentors
                      {showUnmappedRow ? ' + Unmapped' : ''} · {admReport.totalAdmissions} Admissions)
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Click any mentor row or Unmapped to view those students. Export includes Mentor Name, Student Name, Admission Date &amp; Course.
                  </p>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  {selectedMentorId !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMentorId('ALL');
                        setAdmPage(1);
                      }}
                      className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 rounded text-[11px] font-bold text-slate-700 cursor-pointer"
                    >
                      Show All Mentors
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const rowsForExport =
                        selectedMentorId === 'ALL'
                          ? [...admReport.students, ...(admReport.unmappedStudents || [])]
                          : admReport.students;
                      exportMentorWiseAdmissionsXLSX(
                        rowsForExport,
                        selectedMentorId === 'ALL' ? 'All_Mentors' : activeMentorLabel,
                        sessionName,
                        unmappedAdmNoSet
                      );
                    }}
                    className="np-clay px-3 py-1.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export Excel</span>
                  </button>
                </div>
              </div>

              <div className="np-table-solid overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr className="text-[10px] font-bold uppercase text-slate-600 border-b border-slate-200">
                      <th className="py-2 px-3">Mentor Name</th>
                      <th className="py-2 px-3 text-center">Admissions</th>
                      <th className="py-2 px-3 text-center">Unique Students</th>
                      <th className="py-2 px-3 text-center">Batches</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {admReport.mentorBreakdown.map((mb) => {
                      const isSelected = selectedMentorId === mb.mentorId;
                      return (
                        <tr
                          key={mb.mentorId}
                          onClick={() => {
                            setSelectedMentorId(isSelected ? 'ALL' : mb.mentorId);
                            setAdmPage(1);
                          }}
                          className={`cursor-pointer hover:bg-amber-50/50 ${
                            isSelected ? 'bg-amber-50 font-bold text-amber-950' : ''
                          }`}
                        >
                          <td className="py-2 px-3 font-semibold text-slate-900">{mb.mentorName}</td>
                          <td className="py-2 px-3 text-center font-mono font-bold text-teal-700">
                            {mb.totalAdmissions}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-slate-700">
                            {mb.uniqueStudents}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-slate-600">
                            {mb.batchesCount}
                          </td>
                        </tr>
                      );
                    })}
                    {showUnmappedRow && admReport.unmappedSummary && (
                      <tr
                        key="UNMAPPED"
                        onClick={() => {
                          setSelectedMentorId(selectedMentorId === 'UNMAPPED' ? 'ALL' : 'UNMAPPED');
                          setAdmPage(1);
                        }}
                        className={`cursor-pointer hover:bg-amber-50/70 ${
                          selectedMentorId === 'UNMAPPED' ? 'bg-amber-100/80 font-bold text-amber-950' : 'bg-amber-50/30'
                        }`}
                      >
                        <td className="py-2 px-3 font-semibold text-amber-900">
                          <span className="inline-flex items-center gap-1.5">
                            <span>Unmapped</span>
                            <span className="px-1.5 py-0.5 text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-300 rounded">
                              No Mentor
                            </span>
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-amber-800">
                          {admReport.unmappedSummary.totalAdmissions}
                        </td>
                        <td className="py-2 px-3 text-center font-mono text-slate-700">
                          {admReport.unmappedSummary.uniqueStudents}
                        </td>
                        <td className="py-2 px-3 text-center font-mono text-slate-600">
                          {admReport.unmappedSummary.batchesCount}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Batch Breakdown + Student List */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-slate-600" />
                  <span>Batch Breakdown ({batchDetails.length})</span>
                </h3>
                <div className="flex items-center gap-1.5">
                  {admBatch !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => {
                        setAdmBatch('ALL');
                        setAdmPage(1);
                      }}
                      className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-100 rounded text-[10px] font-bold text-slate-700 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      exportBatchBreakdownXLSX(
                        batchDetails,
                        filteredAdmStudents,
                        admBatch,
                        sessionName,
                        unmappedAdmNoSet
                      )
                    }
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export Excel</span>
                  </button>
                </div>
              </div>
              <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
                {batchDetails.length === 0 ? (
                  <div className="p-6 text-center text-slate-400">No batches for this selection.</div>
                ) : (
                  batchDetails.map((b) => (
                    <button
                      key={b.batchName}
                      type="button"
                      onClick={() => {
                        setAdmBatch(admBatch === b.batchName ? 'ALL' : b.batchName);
                        setAdmPage(1);
                      }}
                      className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-50 cursor-pointer ${
                        admBatch === b.batchName ? 'bg-amber-50 font-bold text-amber-950' : ''
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-semibold text-slate-800">{b.batchName}</div>
                        <div className="text-[10px] text-slate-500">
                          {b.count} admissions · {b.uniqueStudents} students · {b.mentorsCount} mentors
                        </div>
                      </div>
                      <span className="font-mono font-bold text-slate-900 shrink-0">{b.count}</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden flex flex-col">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900">
                    Student List ({filteredAdmStudents.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Click any student row to open Complete Student 360° View.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      exportAdmissionStudentListXLSX(
                        filteredAdmStudents,
                        'Filtered',
                        sessionName,
                        unmappedAdmNoSet
                      )
                    }
                    className="np-clay px-3 py-1.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export Filtered</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportAdmissionStudentListXLSX(
                        admReport.allSessionStudents || filteredAdmStudents,
                        'Overall',
                        sessionName,
                        unmappedAdmNoSet
                      )
                    }
                    className="np-clay-v px-3 py-1.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export Overall</span>
                  </button>
                  {admTotalPages > 1 && (
                    <div className="flex items-center gap-1.5 pl-1">
                      <button
                        type="button"
                        disabled={safeAdmPage <= 1}
                        onClick={() => setAdmPage((p) => Math.max(1, p - 1))}
                        className="px-2 py-1 border border-slate-300 rounded bg-white disabled:opacity-40 font-bold cursor-pointer"
                      >
                        Prev
                      </button>
                      <span className="font-mono text-[11px] text-slate-600">
                        {safeAdmPage} / {admTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeAdmPage >= admTotalPages}
                        onClick={() => setAdmPage((p) => Math.min(admTotalPages, p + 1))}
                        className="px-2 py-1 border border-slate-300 rounded bg-white disabled:opacity-40 font-bold cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="np-table-solid overflow-x-auto flex-1 max-h-[420px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr className="border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-3">Adm #</th>
                      <th className="py-2.5 px-3">Student &amp; Father</th>
                      <th className="py-2.5 px-3">Batch &amp; Course</th>
                      <th className="py-2.5 px-3">Admission Date</th>
                      <th className="py-2.5 px-3">Mobile</th>
                      <th className="py-2.5 px-3">Mapped Mentor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {pagedAdmStudents.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          No admission records match selected filters.
                        </td>
                      </tr>
                    ) : (
                      pagedAdmStudents.map((s) => {
                        const isUnmapped = unmappedAdmNoSet.has(s.admission_no);
                        return (
                          <tr
                            key={s.admission_no}
                            onClick={() => setStudent360Target({ id: s.admission_no, isLead: false })}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2 px-3 font-mono font-bold text-slate-800">
                              #{s.admission_no}
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-bold text-slate-900">{s.user_name}</div>
                              <div className="text-[11px] text-slate-500">Father: {s.father_name}</div>
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-medium text-slate-800">{s.batch_name}</div>
                              <div className="text-[11px] text-slate-500">{s.course_name}</div>
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                              {s.admission_date || (s.created_at ? istDay(s.created_at) : '—')}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-700">{s.student_mobile}</td>
                            <td className="py-2 px-3">
                              {!isUnmapped ? (
                                <span className="font-semibold text-slate-800">{s.mentor_name}</span>
                              ) : (
                                <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  Unmapped
                                </span>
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
        </div>
      )}

      {/* ===================================================================== */}
      {/* SECTION B: MENTOR CALLING REPORT                                      */}
      {/* ===================================================================== */}
      {section === 'CALLING' && (
        <div className="space-y-5 text-xs">
          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-slate-800 font-bold">
                <Calendar className="w-4 h-4 text-teal-600" />
                <span>Calling Report Filters (IST)</span>
              </div>
              <div className="flex items-center gap-2">
                {(fromDate ||
                  toDate ||
                  assignDate ||
                  callBatch !== 'ALL' ||
                  callStatus !== 'ALL' ||
                  remarkFilter ||
                  callSearch ||
                  callMonth !== 'ALL' ||
                  historyDate ||
                  historyBatch !== 'ALL' ||
                  selectedMentorId !== 'ALL') && (
                  <button
                    type="button"
                    onClick={resetCallingFilters}
                    className="px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportMentorCallingReportToExcel(
                      { ...callingReport, events: filteredHistoryEvents },
                      callingMentorLabel
                    )
                  }
                  className="np-clay px-3.5 py-1.5 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Calling Excel</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Mentor / Staff
                </label>
                <select
                  aria-label="Calling Mentor Filter"
                  value={selectedMentorId}
                  onChange={(e) => setSelectedMentorId(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Staff ({allStaff.length})</option>
                  <option value="UNMAPPED">None / Unmapped</option>
                  {allStaff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role === 'SUPER_ADMIN' ? 'Admin' : 'Mentor'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Batch / Lead List
                </label>
                <select
                  aria-label="Calling Batch Filter"
                  value={callBatch}
                  onChange={(e) => setCallBatch(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Batches &amp; Lists</option>
                  {callingBatchOptions.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Call Date From (IST)
                </label>
                <input
                  type="date"
                  aria-label="Call Date From"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Call Date To (IST)
                </label>
                <input
                  type="date"
                  aria-label="Call Date To"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Assignment Date
                </label>
                <input
                  type="date"
                  aria-label="Assignment Date Filter"
                  value={assignDate}
                  onChange={(e) => setAssignDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Call Status
                </label>
                <select
                  aria-label="Call Status Filter"
                  value={callStatus}
                  onChange={(e) => setCallStatus(e.target.value as 'ALL' | 'COMPLETED' | 'PENDING')}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="PENDING">Pending</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Select Call Remark
                </label>
                <select
                  aria-label="Select Call Remark"
                  value={
                    callingReport.remarkGroups.some(
                      (g) => g.normalizedKey === remarkFilter.trim().toLowerCase()
                    )
                      ? callingReport.remarkGroups.find(
                          (g) => g.normalizedKey === remarkFilter.trim().toLowerCase()
                        )!.displayRemark
                      : remarkFilter === ''
                      ? ''
                      : '__CUSTOM__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__CUSTOM__') setRemarkFilter(e.target.value);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="">All Call Remarks ({callingReport.remarkGroups.length})</option>
                  {callingReport.remarkGroups.map((g) => (
                    <option key={g.normalizedKey} value={g.displayRemark}>
                      {g.displayRemark} ({g.count})
                    </option>
                  ))}
                  {remarkFilter !== '' &&
                    !callingReport.remarkGroups.some(
                      (g) => g.normalizedKey === remarkFilter.trim().toLowerCase()
                    ) && <option value="__CUSTOM__">Custom: "{remarkFilter}"</option>}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Search Student / Mobile / ADM / Remark
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={callSearch}
                    onChange={(e) => setCallSearch(e.target.value)}
                    placeholder="Student, ADM #, remark..."
                    className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 7 Calling KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            <button
              type="button"
              onClick={() => setCallStatus('ALL')}
              className="np-tile p-3.5 text-left cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Total Assigned
              </span>
              <div className="text-xl font-black text-slate-900 mt-1 tabular-nums">
                {callingReport.totalAssigned}
              </div>
              <span className="text-[10px] text-slate-400">Assigned records</span>
            </button>

            <button
              type="button"
              onClick={() => setCallStatus('COMPLETED')}
              className="np-tile np-tile-hot p-3.5 text-left cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Completed Calls
              </span>
              <div className="text-xl font-black text-emerald-700 mt-1 tabular-nums">
                {callingReport.completed}
              </div>
              <span className="text-[10px] text-slate-400">Connected &amp; closed</span>
            </button>

            <button
              type="button"
              onClick={() => setCallStatus('PENDING')}
              className="np-tile p-3.5 text-left cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Pending Calls
              </span>
              <div className="text-xl font-black text-amber-700 mt-1 tabular-nums">
                {callingReport.pending}
              </div>
              <span className="text-[10px] text-slate-400">Awaiting completion</span>
            </button>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Total Call Attempts
              </span>
              <div className="text-xl font-black text-blue-700 mt-1 tabular-nums">
                {callingReport.totalAttempts}
              </div>
              <span className="text-[10px] text-slate-400">Cumulative dials</span>
            </div>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Unique Contacted
              </span>
              <div className="text-xl font-black text-slate-900 mt-1 tabular-nums">
                {callingReport.uniqueStudentsContacted}
              </div>
              <span className="text-[10px] text-slate-400">Distinct students</span>
            </div>

            <div className="np-tile p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Follow-up Required
              </span>
              <div className="text-xl font-black text-purple-700 mt-1 tabular-nums">
                {callingReport.followUpRequiredCount ?? 0}
              </div>
              <span className="text-[10px] text-slate-400">Scheduled callbacks</span>
            </div>

            <div className="np-tile np-tile-risk p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Overdue Follow-ups
              </span>
              <div className="text-xl font-black text-rose-700 mt-1 tabular-nums">
                {callingReport.overdueFollowUpCount ?? 0}
              </div>
              <span className="text-[10px] text-slate-400">Past due date</span>
            </div>
          </div>

          {/* Common Remark Grouping */}
          <div className="np-glass-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Tag className="w-4 h-4 text-amber-600" />
                  <span>Common Call Remark Grouping ({callingReport.remarkGroups.length})</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Identical free-text remarks are grouped automatically. Click any remark group to filter matching call records.
                </p>
              </div>
              {remarkFilter && (
                <button
                  type="button"
                  onClick={() => setRemarkFilter('')}
                  className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer self-start sm:self-auto"
                >
                  Clear Remark Filter ("{remarkFilter}")
                </button>
              )}
            </div>

            {callingReport.remarkGroups.length === 0 ? (
              <div className="p-4 text-center text-slate-400 bg-slate-50 rounded-lg border border-slate-200">
                No remarks logged for selected date/mentor/batch filters.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {callingReport.remarkGroups.slice(0, 24).map((grp) => {
                  const isActive =
                    remarkFilter.trim().toLowerCase() === grp.normalizedKey;
                  return (
                    <button
                      key={grp.normalizedKey}
                      type="button"
                      onClick={() =>
                        setRemarkFilter(isActive ? '' : grp.displayRemark)
                      }
                      className={`np-chip ${isActive ? 'on' : ''} px-3 py-1.5 text-left flex items-center gap-2`}
                    >
                      <span className="font-semibold max-w-[260px] truncate" title={grp.displayRemark}>
                        {grp.displayRemark}
                      </span>
                      <span
                        className={`np-badge ${isActive ? 'v' : 'b'} font-mono font-bold text-[10px]`}
                      >
                        {grp.count} ({grp.percentage}%)
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Date-Wise, Mentor-Wise & Batch-Wise Summaries */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Date-Wise Calling Count with Monthly Filter */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">Date-Wise Calling Count (IST)</span>
                <select
                  aria-label="Monthly Calling Filter"
                  value={callMonth}
                  onChange={(e) => setCallMonth(e.target.value)}
                  className="px-2 py-1 border border-slate-300 rounded-md bg-white text-[11px] font-semibold cursor-pointer"
                >
                  <option value="ALL">All Months</option>
                  {availableCallMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', {
                        month: 'short',
                        year: 'numeric',
                      })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="np-table-solid max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                      <th className="py-2 px-3">Date (IST)</th>
                      <th className="py-2 px-3 text-center">Unique</th>
                      <th className="py-2 px-3 text-center">Attempts</th>
                      <th className="py-2 px-3 text-center">Done</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredDateWiseCounts.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          No dated calls match filter.
                        </td>
                      </tr>
                    ) : (
                      filteredDateWiseCounts.map((d) => (
                        <tr key={d.date} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">{d.date}</td>
                          <td className="py-2 px-3 text-center font-mono">{d.uniqueStudents}</td>
                          <td className="py-2 px-3 text-center font-mono text-blue-700 font-bold">
                            {d.attempts}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-emerald-700 font-bold">
                            {d.completed}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mentor-Wise Calling Count with Export Excel */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  Mentor-Wise Calling Count ({callingReport.mentorWiseCounts.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    exportMentorWiseCallingXLSX(callingReport.events, callingMentorLabel)
                  }
                  className="np-clay px-3 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>Export Excel</span>
                </button>
              </div>
              <div className="np-table-solid max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                      <th className="py-2 px-3">Mentor</th>
                      <th className="py-2 px-3 text-center">Asg</th>
                      <th className="py-2 px-3 text-center">Done</th>
                      <th className="py-2 px-3 text-center">Pend</th>
                      <th className="py-2 px-3 text-center">Att</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {callingReport.mentorWiseCounts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          No mentor activity matched.
                        </td>
                      </tr>
                    ) : (
                      callingReport.mentorWiseCounts.map((mw) => (
                        <tr
                          key={mw.mentorId}
                          onClick={() =>
                            setSelectedMentorId(
                              selectedMentorId === mw.mentorId ? 'ALL' : mw.mentorId
                            )
                          }
                          className={`cursor-pointer hover:bg-amber-50/50 ${
                            selectedMentorId === mw.mentorId ? 'bg-amber-50 font-bold' : ''
                          }`}
                        >
                          <td className="py-2 px-3 font-semibold text-slate-800 truncate max-w-[140px]">
                            {mw.mentorName}
                          </td>
                          <td className="py-2 px-3 text-center font-mono">{mw.assigned}</td>
                          <td className="py-2 px-3 text-center font-mono text-emerald-700 font-bold">
                            {mw.completed}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-amber-700 font-bold">
                            {mw.pending}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-blue-700 font-bold">
                            {mw.attempts}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Batch-Wise Calling Count */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 bg-slate-50 font-bold text-slate-900">
                Batch-Wise Calling Count
              </div>
              <div className="np-table-solid max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                      <th className="py-2 px-3">Batch / List</th>
                      <th className="py-2 px-3 text-center">Asg</th>
                      <th className="py-2 px-3 text-center">Done</th>
                      <th className="py-2 px-3 text-center">Pend</th>
                      <th className="py-2 px-3 text-center">Att</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {callingReport.batchWiseCounts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          No batch calls matched.
                        </td>
                      </tr>
                    ) : (
                      callingReport.batchWiseCounts.map((b) => (
                        <tr
                          key={b.batchName}
                          onClick={() =>
                            setCallBatch(callBatch === b.batchName ? 'ALL' : b.batchName)
                          }
                          className={`cursor-pointer hover:bg-amber-50/50 ${
                            callBatch === b.batchName ? 'bg-amber-50 font-bold' : ''
                          }`}
                        >
                          <td className="py-2 px-3 font-semibold text-slate-800">{b.batchName}</td>
                          <td className="py-2 px-3 text-center font-mono">{b.assigned}</td>
                          <td className="py-2 px-3 text-center font-mono text-emerald-700 font-bold">
                            {b.completed}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-amber-700 font-bold">
                            {b.pending}
                          </td>
                          <td className="py-2 px-3 text-center font-mono text-blue-700 font-bold">
                            {b.attempts}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Full Reverse-Chronological Date-Wise Call History (NO Mentor filter per Req 5) */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  Date-Wise Call History &amp; Complete Remarks ({filteredHistoryEvents.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  All historical remarks are preserved in reverse-chronological order (newest first). Filter by Call Date or Batch, or export the displayed records.
                </p>
              </div>
            </div>

            {/* Independent History Date & Batch Filter Strip (Strictly no Mentor filter) */}
            <div className="p-3.5 border-b border-slate-200 bg-slate-50/40 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  History: Filter by Call Date
                </label>
                <input
                  type="date"
                  aria-label="History Filter by Call Date"
                  value={historyDate}
                  onChange={(e) => setHistoryDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  History: Filter by Batch
                </label>
                <select
                  aria-label="History Filter by Batch"
                  value={historyBatch}
                  onChange={(e) => setHistoryBatch(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  <option value="ALL">All Batches</option>
                  {historyBatchOptions.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                {(historyDate || historyBatch !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryDate('');
                      setHistoryBatch('ALL');
                    }}
                    className="px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const tagParts = [
                      historyDate || 'AllDates',
                      historyBatch !== 'ALL' ? historyBatch : 'AllBatches',
                    ];
                    exportDateWiseCallHistoryXLSX(filteredHistoryEvents, tagParts.join('_'));
                  }}
                  className="np-clay px-3.5 py-2 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>

            <div className="np-table-solid overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100">
                  <tr className="border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                    <th className="py-2.5 px-3">Date &amp; Time (IST)</th>
                    <th className="py-2.5 px-3">Student / Lead</th>
                    <th className="py-2.5 px-3">Batch / Source</th>
                    <th className="py-2.5 px-3">Mentor</th>
                    <th className="py-2.5 px-3">Outcome Status</th>
                    <th className="py-2.5 px-3">Remark (Preserved)</th>
                    <th className="py-2.5 px-3">Duration / Attempts</th>
                    <th className="py-2.5 px-3">Follow-up</th>
                    <th className="py-2.5 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredHistoryEvents.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        No call history records found matching selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredHistoryEvents.map((ev) => {
                      const targetId = ev.lead_id || ev.student_id;
                      const isLead = Boolean(ev.lead_id);
                      return (
                        <tr
                          key={ev.id}
                          onClick={() => setStudent360Target({ id: targetId, isLead })}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                            {formatISTDateTime(ev.timestamp_iso)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{ev.entity_name}</div>
                            <div className="font-mono text-[10px] text-slate-500">
                              {ev.lead_id ? `Lead #${ev.lead_id}` : `Adm #${ev.student_id}`}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="text-slate-800 font-medium">{ev.batch_name}</div>
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                              {ev.call_source}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                            {ev.mentor_name || (
                              <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                Unmapped
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                ev.disposition === 'CONNECTED' || ev.disposition === 'WRONG_NUMBER'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-blue-50 text-blue-800 border-blue-200'
                              }`}
                            >
                              {ev.outcome_label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 max-w-xs">
                            {ev.remark_text || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            <div>
                              {ev.duration_seconds}s (#{ev.attempt_number})
                            </div>
                            {ev.is_suspicious && (
                              <span className="text-[10px] text-rose-700 font-bold">
                                Flagged (&lt;{crmDb.getSettings().suspicious_seconds || 30}s)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {ev.follow_up_date ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                {ev.follow_up_date}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setStudent360Target({ id: targetId, isLead });
                              }}
                              className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-100 rounded text-[10px] font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3 text-teal-600" />
                              <span>View 360°</span>
                            </button>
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

      {/* ===================================================================== */}
      {/* COMPLETE STUDENT 360° VIEW MODAL (Spatial UI Floating 3D Popup)       */}
      {/* ===================================================================== */}
      <SpatialModal
        isOpen={Boolean(student360Target && student360Data)}
        onClose={() => setStudent360Target(null)}
        maxWidthClass="max-w-4xl"
        subtitle="6 Spatial UI · Unified Admission, Mentor Mapping & Calling Timeline"
        title={
          student360Data
            ? `${student360Data.studentName} (${student360Data.isLead ? `Lead #${student360Data.id}` : `#${student360Data.id}`}) — Complete Student 360° View`
            : ''
        }
      >
        {student360Data && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="np-spatial-inner-card p-3.5 space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 border-b border-white/15 pb-1.5 mb-2">
                  1. Student Information
                </h4>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Student Name</span>
                  <span className="font-bold text-white text-right">{student360Data.studentName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">{student360Data.isLead ? 'City / School' : 'Father Name'}</span>
                  <span className="font-bold text-white text-right">{student360Data.fatherName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">{student360Data.isLead ? 'Lead ID' : 'Admission Number'}</span>
                  <span className="font-mono font-bold text-white">#{student360Data.id}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Mobile Number</span>
                  <span className="font-mono font-bold text-white">{student360Data.mobile}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Admission Date</span>
                  <span className="font-mono font-bold text-white">{student360Data.admissionDate}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Primary Batch</span>
                  <span className="font-bold text-white text-right">{student360Data.primaryBatch}</span>
                </div>
              </div>

              <div className="np-spatial-inner-card p-3.5 space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 border-b border-white/15 pb-1.5 mb-2">
                  2. Mentor Information
                </h4>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Mapped Mentor</span>
                  <span className="font-bold text-white">
                    {student360Data.isUnmappedMentor ? (
                      <span className="np-badge y text-[10px]">
                        Unmapped
                      </span>
                    ) : (
                      student360Data.mappedMentor
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Previous / Uploaded Mentor</span>
                  <span className="font-semibold text-[#cdd7ff] text-right">{student360Data.previousMentor}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Assignment Date</span>
                  <span className="font-mono font-bold text-white">{student360Data.assignmentDate}</span>
                </div>
              </div>

              <div className="np-spatial-inner-card p-3.5 space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 border-b border-white/15 pb-1.5 mb-2">
                  3. Admission Information
                </h4>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Total Admissions</span>
                  <span className="font-mono font-bold text-white">{student360Data.totalAdmissions}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Cross-Batch Status</span>
                  <span className="font-bold text-white">
                    {student360Data.isCrossBatch ? (
                      <span className="np-badge b text-[10px]">
                        Cross-Batch ({student360Data.allEnrolledBatches.length})
                      </span>
                    ) : (
                      'Single Batch'
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">All Enrolled Batches</span>
                  <span className="font-semibold text-[#cdd7ff] text-right">
                    {student360Data.allEnrolledBatches.join(', ')}
                  </span>
                </div>
              </div>

              <div className="np-spatial-inner-card p-3.5 space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 border-b border-white/15 pb-1.5 mb-2">
                  4. Calling Information
                </h4>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Total Calls Assigned</span>
                  <span className="font-mono font-bold text-white">{student360Data.totalCallsAssigned}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Completed / Pending</span>
                  <span className="font-mono font-bold text-white">
                    {student360Data.completedCalls} Done / {student360Data.pendingCalls} Pending
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Total Attempts</span>
                  <span className="font-mono font-bold text-white">{student360Data.totalAttempts}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Last Calling Date</span>
                  <span className="font-mono font-bold text-white">{student360Data.lastCallingDate}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Last Calling Remark</span>
                  <span className="font-semibold text-[#cdd7ff] text-right max-w-[260px]">
                    {student360Data.lastCallingRemark}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#cdd7ff]/75">Next Follow-up Date</span>
                  <span className="font-mono font-bold text-amber-300">{student360Data.nextFollowUpDate}</span>
                </div>
              </div>
            </div>

            <div className="np-spatial-inner-card p-3.5">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 border-b border-white/15 pb-1.5 mb-3">
                5. Complete Activity Timeline
              </h4>
              {student360Data.timeline.length === 0 ? (
                <div className="text-[#cdd7ff]/60 text-center py-3">No timeline events recorded.</div>
              ) : (
                <div className="border-l-2 border-white/25 ml-2 pl-4 space-y-2.5">
                  {student360Data.timeline.map((ev, idx) => (
                    <div key={idx} className="relative">
                      <span
                        className={`w-2.5 h-2.5 rounded-full border-2 border-[#121e3e] shadow-xs absolute -left-[22px] top-1 ${
                          ev.kind === 'ADMISSION' ? 'bg-emerald-400' : 'bg-sky-400'
                        }`}
                      />
                      <div className="font-mono font-bold text-[11px] text-white">{ev.date}</div>
                      <div className="text-[#cdd7ff]">{ev.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SpatialModal>
    </div>
  );
};
