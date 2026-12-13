import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  GraduationCap,
  History,
  Loader2,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import {
  AutoRotationConfig,
  BatchFacultyAllotment,
  FacultyAllotmentHistoryEntry,
  Student,
  StudentFacultyAllotment,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';

interface FacultyAllotmentPanelProps {
  currentUser: User;
  onNotice: (text: string, type?: 'success' | 'error') => void;
  onRefreshAll: () => void;
}

export const FacultyAllotmentPanel: React.FC<FacultyAllotmentPanelProps> = ({
  currentUser,
  onNotice,
  onRefreshAll,
}) => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  const facultyMembers: User[] = useMemo(
    () =>
      crmDb
        .getFacultyMembers()
        .filter((u) => (u.status || 'ACTIVE') === 'ACTIVE')
        .sort((a, b) => a.name.localeCompare(b.name)),
    [tick]
  );

  const distinctBatches: string[] = useMemo(() => {
    const set = new Set<string>(crmDb.getDistinctBatches());
    crmDb.getBatchAllotments().forEach((ba) => {
      if (ba.batch_name) set.add(ba.batch_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tick]);

  const batchAllotments: BatchFacultyAllotment[] = useMemo(() => crmDb.getBatchAllotments(), [tick]);
  const studentAllotments: StudentFacultyAllotment[] = useMemo(() => crmDb.getStudentAllotments(), [tick]);
  const allotmentHistory: FacultyAllotmentHistoryEntry[] = useMemo(
    () => crmDb.getFacultyAllotmentHistory(),
    [tick]
  );

  const [selectedBatch, setSelectedBatch] = useState<string>(() => distinctBatches[0] || '');
  useEffect(() => {
    if (!selectedBatch && distinctBatches.length > 0) {
      setSelectedBatch(distinctBatches[0]);
    }
  }, [distinctBatches, selectedBatch]);

  // Batch faculty checkbox state synced when selectedBatch changes
  const [batchFacultyIds, setBatchFacultyIds] = useState<string[]>([]);
  useEffect(() => {
    const existing = batchAllotments.find((b) => b.batch_name === selectedBatch);
    setBatchFacultyIds(existing?.faculty_ids ? [...existing.faculty_ids] : []);
  }, [selectedBatch, batchAllotments]);

  // Student granular allotment state
  const [studentSearch, setStudentSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNALLOTTED' | 'ALLOTTED'>('ALL');
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('50');
  const [quickCount, setQuickCount] = useState('25');
  const [allotMode, setAllotMode] = useState<'single' | 'equal-split'>('single');
  const [splitFacultyIds, setSplitFacultyIds] = useState<string[]>([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [targetFacultyId, setTargetFacultyId] = useState<string>('');
  const [savingBatchAllot, setSavingBatchAllot] = useState(false);
  const [savingStudentAllot, setSavingStudentAllot] = useState(false);

  // Auto-rotation config state
  const [rotationConfig, setRotationConfig] = useState<AutoRotationConfig>(() =>
    crmDb.getAutoRotationConfig()
  );
  useEffect(() => {
    setRotationConfig(crmDb.getAutoRotationConfig());
  }, [tick]);

  const [savingRotation, setSavingRotation] = useState(false);
  const [runningRotation, setRunningRotation] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // Reset student selection when batch changes
  useEffect(() => {
    setSelectedStudentIds([]);
  }, [selectedBatch]);

  const studentAllotmentByAdm = useMemo(() => {
    const map = new Map<string, StudentFacultyAllotment>();
    studentAllotments
      .filter((sa) => sa.batch_name === selectedBatch)
      .forEach((sa) => map.set(sa.student_id, sa));
    return map;
  }, [studentAllotments, selectedBatch]);

  const activeBatchStudents: Student[] = useMemo(() => {
    if (!selectedBatch) return [];
    const q = studentSearch.trim().toLowerCase();
    return crmDb
      .getAllStudents()
      .filter((s) => {
        if (s.deleted_at || s.status === 'DEACTIVE' || s.batch_name !== selectedBatch) return false;
        const isAllotted = studentAllotmentByAdm.has(s.admission_no);
        if (statusFilter === 'UNALLOTTED' && isAllotted) return false;
        if (statusFilter === 'ALLOTTED' && !isAllotted) return false;
        if (!q) return true;
        return (
          s.user_name.toLowerCase().includes(q) ||
          s.admission_no.toLowerCase().includes(q) ||
          (s.father_name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.user_name.localeCompare(b.user_name));
  }, [selectedBatch, studentSearch, statusFilter, studentAllotmentByAdm, tick]);

  const facultyNameById = useMemo(() => {
    const map = new Map<string, string>();
    crmDb.getUsers().forEach((u) => map.set(u.id, u.name));
    return map;
  }, [tick]);

  const batchAssignedFaculty = useMemo(() => {
    const existing = batchAllotments.find((b) => b.batch_name === selectedBatch);
    const idSet = new Set(existing?.faculty_ids || []);
    return facultyMembers.filter((f) => idSet.has(f.id));
  }, [batchAllotments, selectedBatch, facultyMembers]);

  useEffect(() => {
    const pool = batchAssignedFaculty.length > 0 ? batchAssignedFaculty : facultyMembers;
    if (pool.length > 0) {
      if (!pool.some((f) => f.id === targetFacultyId)) {
        setTargetFacultyId(pool[0].id);
      }
      setSplitFacultyIds((prev) => {
        const valid = prev.filter((id) => pool.some((f) => f.id === id));
        return valid.length > 0 ? valid : pool.map((f) => f.id);
      });
    } else {
      setTargetFacultyId('');
      setSplitFacultyIds([]);
    }
  }, [batchAssignedFaculty, facultyMembers, targetFacultyId]);

  const handleApplyRangeSelection = () => {
    if (activeBatchStudents.length === 0) {
      onNotice('No active students in the current filtered list.', 'error');
      return;
    }
    const start = Math.max(1, Number(rangeStart) || 1);
    const end = Math.min(activeBatchStudents.length, Math.max(start, Number(rangeEnd) || activeBatchStudents.length));
    if (start > activeBatchStudents.length) {
      onNotice(`Range start #${start} exceeds filtered list (${activeBatchStudents.length} students).`, 'error');
      return;
    }
    const sliceIds = activeBatchStudents.slice(start - 1, end).map((s) => s.admission_no);
    setSelectedStudentIds(sliceIds);
    onNotice(`Selected ${sliceIds.length} student(s) from #${start} to #${end}.`);
  };

  const handleApplyQuickCountSelection = (unallottedOnly: boolean) => {
    const count = Math.max(1, Number(quickCount) || 1);
    const source = unallottedOnly
      ? activeBatchStudents.filter((s) => !studentAllotmentByAdm.has(s.admission_no))
      : activeBatchStudents;
    if (source.length === 0) {
      onNotice(unallottedOnly ? 'No unallotted students left in current list.' : 'No students available to select.', 'error');
      return;
    }
    const picked = source.slice(0, count).map((s) => s.admission_no);
    setSelectedStudentIds(picked);
    onNotice(`Selected first ${picked.length} ${unallottedOnly ? 'unallotted ' : ''}student(s).`);
  };

  const handleSaveBatchAllotment = async () => {
    if (!selectedBatch) {
      onNotice('Please select a batch first.', 'error');
      return;
    }
    setSavingBatchAllot(true);
    try {
      await crmDb.setBatchAllotmentsAsync(selectedBatch, batchFacultyIds, currentUser.name);
      onNotice(
        batchFacultyIds.length > 0
          ? `Saved ${batchFacultyIds.length} faculty member(s) for "${selectedBatch}".`
          : `Cleared faculty assignment for "${selectedBatch}".`
      );
      onRefreshAll();
    } catch (err: any) {
      onNotice(err?.message || 'Failed to save batch faculty allotment.', 'error');
    } finally {
      setSavingBatchAllot(false);
    }
  };

  const handleAssignSelectedStudents = async () => {
    if (!selectedBatch) {
      onNotice('Please select a batch.', 'error');
      return;
    }
    if (selectedStudentIds.length === 0) {
      onNotice('Please select at least one active student.', 'error');
      return;
    }

    if (allotMode === 'equal-split') {
      const pool = batchAssignedFaculty.length > 0 ? batchAssignedFaculty : facultyMembers;
      const chosenFacultyIds = splitFacultyIds.filter((fid) => pool.some((f) => f.id === fid));
      if (chosenFacultyIds.length === 0) {
        onNotice('Select at least one Faculty member for Equal Split.', 'error');
        return;
      }
      setSavingStudentAllot(true);
      try {
        const buckets = new Map<string, string[]>();
        chosenFacultyIds.forEach((fid) => buckets.set(fid, []));
        selectedStudentIds.forEach((sid, idx) => {
          const fid = chosenFacultyIds[idx % chosenFacultyIds.length];
          buckets.get(fid)!.push(sid);
        });
        let totalAllotted = 0;
        let totalSkipped = 0;
        for (const [fid, sids] of buckets.entries()) {
          if (sids.length === 0) continue;
          const res = await crmDb.assignStudentsToFacultyAsync(
            selectedBatch,
            sids,
            fid,
            currentUser.name
          );
          totalAllotted += res.allottedCount;
          totalSkipped += res.skippedDeactive;
        }
        onNotice(
          `Split & allotted ${totalAllotted} student(s) in "${selectedBatch}" equally across ${chosenFacultyIds.length} faculty member(s).${
            totalSkipped > 0 ? ` (${totalSkipped} deactive skipped)` : ''
          }`
        );
        setSelectedStudentIds([]);
        onRefreshAll();
      } catch (err: any) {
        onNotice(err?.message || 'Failed to equal-split selected students.', 'error');
      } finally {
        setSavingStudentAllot(false);
      }
      return;
    }

    if (!targetFacultyId) {
      onNotice('Please select a Faculty member.', 'error');
      return;
    }
    setSavingStudentAllot(true);
    try {
      const res = await crmDb.assignStudentsToFacultyAsync(
        selectedBatch,
        selectedStudentIds,
        targetFacultyId,
        currentUser.name
      );
      const facName = facultyNameById.get(targetFacultyId) || 'Faculty';
      onNotice(
        `Allotted ${res.allottedCount} student(s) in "${selectedBatch}" to ${facName}.${
          res.skippedDeactive > 0 ? ` (${res.skippedDeactive} deactive skipped)` : ''
        }`
      );
      setSelectedStudentIds([]);
      onRefreshAll();
    } catch (err: any) {
      onNotice(err?.message || 'Failed to allot selected students.', 'error');
    } finally {
      setSavingStudentAllot(false);
    }
  };

  const handleSaveRotationConfig = async () => {
    setSavingRotation(true);
    try {
      const saved = await crmDb.setAutoRotationConfigAsync(rotationConfig);
      setRotationConfig(saved);
      onNotice(
        saved.enabled
          ? `Auto-rotation enabled (Every ${saved.frequency_months} month${saved.frequency_months > 1 ? 's' : ''}). Next scheduled: ${saved.next_rotation_date || '—'}.`
          : 'Auto-rotation disabled. Manual rotation remains available.'
      );
      onRefreshAll();
    } catch (err: any) {
      onNotice(err?.message || 'Failed to save rotation configuration.', 'error');
    } finally {
      setSavingRotation(false);
    }
  };

  const handleTriggerManualRotation = async () => {
    setRunningRotation(true);
    try {
      const res = await crmDb.triggerAutoRotationAsync(currentUser.name);
      onNotice(
        res.rotatedCount > 0
          ? `Rotated ${res.rotatedCount} student allotment(s) across assigned batch faculty.`
          : 'No eligible multi-faculty batch allotments found to rotate.'
      );
      onRefreshAll();
    } catch (err: any) {
      onNotice(err?.message || 'Failed to rotate student allotments.', 'error');
    } finally {
      setRunningRotation(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-2xs space-y-5 text-xs">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-4 h-4 text-[#2463eb]" />
            <span>Faculty Batch &amp; Student Allotment + Auto-Rotation</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Assign 1 or multiple faculty members per batch, split active students among batch faculty, and manage 1–2 month auto-rotation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowHistory((s) => !s)}
          className="self-start sm:self-auto px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <History className="w-3.5 h-3.5 text-[#2463eb]" />
          <span>{showHistory ? 'Hide Allotment History' : `Allotment History (${allotmentHistory.length})`}</span>
        </button>
      </div>

      {facultyMembers.length === 0 ? (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
          No active Faculty accounts found. Create a user with Role = <strong>Faculty Member</strong> in Users &amp; Settings first.
        </div>
      ) : (
        <>
          {/* Step 1: Batch Selector & Quick Overview Chips */}
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Select Batch
                </label>
                <select
                  value={selectedBatch}
                  onChange={(e) => setSelectedBatch(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-semibold cursor-pointer"
                >
                  {distinctBatches.length === 0 && <option value="">No batches available</option>}
                  {distinctBatches.map((b) => {
                    const count = batchAllotments.find((a) => a.batch_name === b)?.faculty_ids?.length || 0;
                    return (
                      <option key={b} value={b}>
                        {b} ({count} faculty)
                      </option>
                    );
                  })}
                </select>
              </div>
              <button
                type="button"
                disabled={savingBatchAllot || !selectedBatch}
                onClick={handleSaveBatchAllotment}
                className="np-clay-v px-4 py-2 font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {savingBatchAllot ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Save Batch Faculty ({batchFacultyIds.length})</span>
              </button>
            </div>

            {batchAllotments.some((b) => b.faculty_ids.length > 0) && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {batchAllotments
                  .filter((b) => b.faculty_ids.length > 0)
                  .map((b) => (
                    <button
                      key={b.batch_name}
                      type="button"
                      onClick={() => setSelectedBatch(b.batch_name)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                        selectedBatch === b.batch_name
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-bold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {b.batch_name}: {b.faculty_ids.length} Faculty
                    </button>
                  ))}
              </div>
            )}
          </div>

          {/* Step 2: Multi-Select Faculty for Batch */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="text-[11px] font-bold text-slate-700 uppercase">
              Assign Faculty Members to &ldquo;{selectedBatch || '—'}&rdquo; (Can select 1, 3, 4 or more)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {facultyMembers.map((f) => {
                const checked = batchFacultyIds.includes(f.id);
                return (
                  <label
                    key={f.id}
                    className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-indigo-50 border-indigo-300 text-slate-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setBatchFacultyIds((prev) =>
                          checked ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                        );
                      }}
                      className="rounded text-[#2463eb]"
                    />
                    <div className="min-w-0">
                      <div className="truncate">{f.name}</div>
                      <div className="text-[10px] text-slate-500 truncate">{f.department || 'Faculty'}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Step 3: Granular Student Allotment with Range, Quick Count & Equal Split */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#2463eb]" />
                  <span>Student Allotment (Range Select, Quick Count &amp; Equal Split)</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Use Range (#From–#To) or First N to select active students in &ldquo;{selectedBatch || '—'}&rdquo; without ticking one by one.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedStudentIds(activeBatchStudents.map((s) => s.admission_no))}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold cursor-pointer"
                >
                  Select All ({activeBatchStudents.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStudentIds(
                      activeBatchStudents
                        .filter((s) => !studentAllotmentByAdm.has(s.admission_no))
                        .map((s) => s.admission_no)
                    )
                  }
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold cursor-pointer"
                >
                  Select Unallotted
                </button>
                {selectedStudentIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedStudentIds([])}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-600 cursor-pointer"
                  >
                    Clear ({selectedStudentIds.length})
                  </button>
                )}
              </div>
            </div>

            {/* Range Selector & Quick Count Bar */}
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
              <div className="lg:col-span-5 flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    Range From #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="w-20 p-1.5 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    To #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="w-20 p-1.5 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyRangeSelection}
                  className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold cursor-pointer"
                >
                  Select Range
                </button>
              </div>

              <div className="lg:col-span-7 flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                    Quick Count (N)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={quickCount}
                    onChange={(e) => setQuickCount(e.target.value)}
                    className="w-20 p-1.5 border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleApplyQuickCountSelection(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                >
                  First N
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyQuickCountSelection(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                >
                  First N Unallotted
                </button>
              </div>
            </div>

            {/* Search + Status Filter + Allotment Mode */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search active student by name, father or admission no..."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'UNALLOTTED' | 'ALLOTTED')}
                className="p-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold cursor-pointer"
              >
                <option value="ALL">Status: All Active</option>
                <option value="UNALLOTTED">Status: Unallotted Only</option>
                <option value="ALLOTTED">Status: Already Allotted</option>
              </select>

              <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-[11px] font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setAllotMode('single')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    allotMode === 'single' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Single Faculty
                </button>
                <button
                  type="button"
                  onClick={() => setAllotMode('equal-split')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    allotMode === 'equal-split' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Equal Split
                </button>
              </div>
            </div>

            {allotMode === 'single' ? (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <select
                  value={targetFacultyId}
                  onChange={(e) => setTargetFacultyId(e.target.value)}
                  className="flex-1 p-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold cursor-pointer"
                >
                  <option value="">-- Target Faculty --</option>
                  {(batchAssignedFaculty.length > 0 ? batchAssignedFaculty : facultyMembers).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={savingStudentAllot || selectedStudentIds.length === 0 || !targetFacultyId}
                  onClick={handleAssignSelectedStudents}
                  className="np-clay px-4 py-1.5 font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {savingStudentAllot ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Allot Selected ({selectedStudentIds.length})</span>
                </button>
              </div>
            ) : (
              <div className="p-2.5 bg-white border border-indigo-200 rounded-lg space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-800">
                    Choose Faculty Members for Equal Split ({splitFacultyIds.length} selected):
                  </span>
                  <button
                    type="button"
                    disabled={savingStudentAllot || selectedStudentIds.length === 0 || splitFacultyIds.length === 0}
                    onClick={handleAssignSelectedStudents}
                    className="np-clay px-4 py-1.5 font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {savingStudentAllot ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>
                      Equal Split {selectedStudentIds.length} across {splitFacultyIds.length} Faculty
                    </span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(batchAssignedFaculty.length > 0 ? batchAssignedFaculty : facultyMembers).map((f) => {
                    const checked = splitFacultyIds.includes(f.id);
                    return (
                      <label
                        key={f.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                          checked
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSplitFacultyIds((prev) =>
                              checked ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                            )
                          }
                        />
                        <span>{f.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="np-table-solid bg-white border border-slate-200 rounded-lg overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 text-slate-700 text-[10px] uppercase font-bold">
                  <tr>
                    <th className="py-2 px-3 w-8">
                      <input
                        type="checkbox"
                        checked={
                          activeBatchStudents.length > 0 &&
                          activeBatchStudents.every((s) => selectedStudentIds.includes(s.admission_no))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedStudentIds(activeBatchStudents.map((s) => s.admission_no));
                          } else {
                            setSelectedStudentIds([]);
                          }
                        }}
                      />
                    </th>
                    <th className="py-2 px-2 w-12 font-mono">#</th>
                    <th className="py-2 px-3">Student</th>
                    <th className="py-2 px-3">Adm No</th>
                    <th className="py-2 px-3">Father</th>
                    <th className="py-2 px-3">Currently Allotted Faculty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeBatchStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-400">
                        No active students found matching current filter in this batch.
                      </td>
                    </tr>
                  ) : (
                    activeBatchStudents.map((st, idx) => {
                      const sa = studentAllotmentByAdm.get(st.admission_no);
                      const allottedName = sa ? facultyNameById.get(sa.faculty_id) || sa.faculty_id : null;
                      const isChecked = selectedStudentIds.includes(st.admission_no);
                      return (
                        <tr
                          key={st.admission_no}
                          onClick={() =>
                            setSelectedStudentIds((prev) =>
                              isChecked
                                ? prev.filter((id) => id !== st.admission_no)
                                : [...prev, st.admission_no]
                            )
                          }
                          className={`hover:bg-slate-50 cursor-pointer ${isChecked ? 'bg-indigo-50/40' : ''}`}
                        >
                          <td className="py-2 px-3" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() =>
                                setSelectedStudentIds((prev) =>
                                  isChecked
                                    ? prev.filter((id) => id !== st.admission_no)
                                    : [...prev, st.admission_no]
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px] text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 font-bold text-slate-900">{st.user_name}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">#{st.admission_no}</td>
                          <td className="py-2 px-3 text-slate-600">{st.father_name || '—'}</td>
                          <td className="py-2 px-3">
                            {allottedName ? (
                              <span className="np-badge g text-[10px]">{allottedName}</span>
                            ) : (
                              <span className="text-slate-400 text-[11px]">Unallotted</span>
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
        </>
      )}

      {/* Step 4: Auto Rotation Controls */}
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-[#2463eb]" />
              <span>Faculty Student Auto-Rotation Policy (A → B → C → A)</span>
            </div>
            <p className="text-[11px] text-slate-500">
              Automatically rotates allotted students among assigned batch faculty every 1 or 2 months so every faculty connects with every student.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={runningRotation}
              onClick={handleTriggerManualRotation}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningRotation ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#2463eb]" />
              )}
              <span>Rotate Allotments Now</span>
            </button>
            <button
              type="button"
              disabled={savingRotation}
              onClick={handleSaveRotationConfig}
              className="np-clay-v px-3.5 py-1.5 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingRotation ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Save Rotation Settings</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex items-center gap-2 p-2.5 bg-white border border-slate-200 rounded-lg font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(rotationConfig.enabled)}
              onChange={(e) => setRotationConfig({ ...rotationConfig, enabled: e.target.checked })}
              className="rounded text-[#2463eb]"
            />
            <span>Auto-Rotation Enabled</span>
          </label>

          <div className="p-2 bg-white border border-slate-200 rounded-lg">
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
              Rotation Frequency
            </label>
            <select
              value={rotationConfig.frequency_months}
              onChange={(e) =>
                setRotationConfig({
                  ...rotationConfig,
                  frequency_months: Number(e.target.value) === 2 ? 2 : 1,
                })
              }
              className="w-full p-1 border border-slate-300 rounded bg-white font-bold cursor-pointer"
            >
              <option value={1}>Every 1 Month</option>
              <option value={2}>Every 2 Months</option>
            </select>
          </div>

          <div className="p-2.5 bg-white border border-slate-200 rounded-lg text-[11px] space-y-0.5">
            <div>
              <span className="text-slate-500">Last Rotated:</span>{' '}
              <strong className="font-mono text-slate-900">{rotationConfig.last_rotated_date || 'Never'}</strong>
            </div>
            <div>
              <span className="text-slate-500">Next Scheduled:</span>{' '}
              <strong className="font-mono text-slate-900">
                {rotationConfig.enabled ? rotationConfig.next_rotation_date || 'Scheduled on save' : 'Disabled'}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Step 5: Allotment & Rotation History */}
      {showHistory && (
        <div className="space-y-2 pt-1">
          <div className="text-xs font-bold text-slate-900">
            Faculty Allotment &amp; Rotation History ({allotmentHistory.length})
          </div>
          <div className="np-table-solid border border-slate-200 rounded-lg overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 text-[10px] uppercase font-bold">
                <tr>
                  <th className="py-2 px-3">Event</th>
                  <th className="py-2 px-3">Batch</th>
                  <th className="py-2 px-3">Student</th>
                  <th className="py-2 px-3">Change / Details</th>
                  <th className="py-2 px-3">By</th>
                  <th className="py-2 px-3">Date &amp; Time (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {allotmentHistory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">
                      No allotment or rotation events logged yet.
                    </td>
                  </tr>
                ) : (
                  allotmentHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={`np-badge text-[10px] ${
                            h.event_type === 'AUTO_ROTATION' || h.event_type === 'MANUAL_ROTATION'
                              ? 'v'
                              : h.event_type === 'BATCH_ALLOTMENT'
                              ? 'y'
                              : 'g'
                          }`}
                        >
                          {h.event_type.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-800">{h.batch_name}</td>
                      <td className="py-2 px-3">
                        {h.student_id ? (
                          <span>
                            {h.student_name || h.student_id}{' '}
                            <span className="font-mono text-[10px] text-slate-500">#{h.student_id}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-700">
                        {h.from_faculty_name || h.to_faculty_name ? (
                          <span>
                            {h.from_faculty_name || 'Unallotted'} →{' '}
                            <strong className="text-slate-900">{h.to_faculty_name || '—'}</strong>
                          </span>
                        ) : (
                          h.details
                        )}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">{h.performed_by}</td>
                      <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                        {h.performed_at_ist || h.performed_at.slice(0, 16).replace('T', ' ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
