import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  PhoneCall,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  SmartAllocationHistoryRow,
  UploadBatch,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import { formatISTDateTime, getTodayCalendarDate } from '../../services/antiCheat';
import { generateSampleTemplate } from '../../services/excelIngestion';
import { SpatialModal } from '../common/SpatialModal';
import { FacultyAllotmentPanel } from './FacultyAllotmentPanel';

interface UploadPreviewModalState {
  title: string;
  previewType?: 'ADMISSIONS' | 'EXAMS' | 'ATTENDANCE' | 'EXTERNAL_LEADS' | 'INTERNAL_DATA';
  totalRows: number;
  sampleRows: any[];
  errorCount: number;
  errors: string[];
  onConfirm: () => void | Promise<void>;
}

interface UploadCenterViewProps {
  currentUser: User;
  activeSessionId?: string;
  uploadBatches: UploadBatch[];
  uploadPreviewModal: UploadPreviewModalState | null;
  setUploadPreviewModal: React.Dispatch<React.SetStateAction<UploadPreviewModalState | null>>;
  confirmRollbackBatchId: string | null;
  setConfirmRollbackBatchId: React.Dispatch<React.SetStateAction<string | null>>;
  onExcelUpload: (
    type: 'ADMISSIONS' | 'EXAMS' | 'ATTENDANCE' | 'EXTERNAL_LEADS' | 'INTERNAL_DATA',
    e: React.ChangeEvent<HTMLInputElement>
  ) => void | Promise<void>;
  onRollbackBatch: (batchId: string) => void | Promise<void>;
  onDataMutated?: () => void;
  initialSubTab?: UploadCenterTab;
  onNotice?: (text: string, type?: 'success' | 'error') => void;
}

export type UploadCenterTab = 'allocation' | 'faculty-allotment' | 'uploads' | 'history';

interface PickerRecord {
  id: string;
  name: string;
  subtitle: string;
  batchOrSource: string;
  courseName: string;
  stateName: string;
  currentMentorId: string;
  currentMentorName: string;
}

interface AllocationPlanItem {
  mentorId: string;
  mentorName: string;
  qty: number;
  recordIds: string[];
  batchLabel: string;
  purpose: string;
  priority: 'Normal' | 'High' | 'Urgent';
  allocationDate: string;
}

export const UploadCenterView: React.FC<UploadCenterViewProps> = ({
  currentUser,
  activeSessionId,
  uploadBatches,
  uploadPreviewModal,
  setUploadPreviewModal,
  confirmRollbackBatchId,
  setConfirmRollbackBatchId,
  onExcelUpload,
  onRollbackBatch,
  onDataMutated,
  initialSubTab,
  onNotice,
}) => {
  const [subTab, setSubTab] = useState<UploadCenterTab>(initialSubTab || 'allocation');
  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Step 1: Data Selection (Current Mentor Filter removed from Step 1 per specification)
  const sessions = crmDb.getSessions();
  const defaultSessionId =
    activeSessionId && activeSessionId !== 'ALL' ? activeSessionId : crmDb.getActiveSession().id;
  const [sessionFilter, setSessionFilter] = useState<string>(defaultSessionId);
  const [sourceFilter, setSourceFilter] = useState<string>('ALL_BATCHES'); // 'ALL_BATCHES' | 'EXTERNAL_LEADS' | 'INTERNAL_DATA' | active batchName
  const [purpose, setPurpose] = useState<string>('');
  const [allocationDate, setAllocationDate] = useState<string>(getTodayCalendarDate());
  const [priority, setPriority] = useState<'Normal' | 'High' | 'Urgent'>('Normal');

  // Dedicated Student Filtering & Selection Table State (Page 2)
  const [stateFilter, setStateFilter] = useState<string>('NONE'); // 'NONE' (default) | 'ALL_STATES' | exact state_name
  const [filterMentorId, setFilterMentorId] = useState<string>('NONE'); // 'NONE' (default) | 'ALL_MENTORS' | mentorId
  const [studentTableSearch, setStudentTableSearch] = useState<string>('');
  const [selectedFilteredIds, setSelectedFilteredIds] = useState<string[]>([]);
  const [allocateToMentorId, setAllocateToMentorId] = useState<string>(''); // Strictly independent of filterMentorId!

  // Step 2: Mentor Selection
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const unsub = crmDb.subscribe(() => setRefreshTick((t) => t + 1));
    return unsub;
  }, []);

  const mentors = useMemo(() => crmDb.getMentors(), [refreshTick]);
  const [selectedMentorIds, setSelectedMentorIds] = useState<string[]>([]);
  useEffect(() => {
    // Initialize default selection once mentors are loaded if nothing selected yet
    setSelectedMentorIds((prev) => {
      const valid = prev.filter((id) => mentors.some((m) => m.id === id));
      if (valid.length > 0) return valid;
      return mentors.slice(0, 3).map((m) => m.id);
    });
  }, [mentors]);

  // Step 3: Distribution & Per-Mentor Record Selection
  const [distMode, setDistMode] = useState<'equal' | 'custom'>('equal');
  const [distTotal, setDistTotal] = useState<string>('');
  const [customQtys, setCustomQtys] = useState<Record<string, string>>({});
  const [selectedByMentor, setSelectedByMentor] = useState<Record<string, string[]>>({});

  // Student Picker Modal State
  const [pickerMentorId, setPickerMentorId] = useState<string | null>(null);
  const [pickerWorkingSet, setPickerWorkingSet] = useState<Set<string>>(new Set());
  const [pickerSearch, setPickerSearch] = useState<string>('');
  const [quickCount, setQuickCount] = useState<string>('');
  const [rangeStart, setRangeStart] = useState<string>('');
  const [rangeEnd, setRangeEnd] = useState<string>('');

  // Step 4: Preview & Confirm Modal
  const [previewPlan, setPreviewPlan] = useState<AllocationPlanItem[] | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isConfirmingUpload, setIsConfirmingUpload] = useState(false);
  const [isRollingBackBatchId, setIsRollingBackBatchId] = useState<string | null>(null);

  // Inline Toast / Banner
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const showBanner = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Determine source type
  const sourceType: 'BATCH' | 'EXTERNAL_LEAD' | 'INTERNAL_DATA' =
    sourceFilter === 'EXTERNAL_LEADS'
      ? 'EXTERNAL_LEAD'
      : sourceFilter === 'INTERNAL_DATA'
      ? 'INTERNAL_DATA'
      : 'BATCH';

  const sourceLabel =
    sourceFilter === 'EXTERNAL_LEADS'
      ? 'External Leads'
      : sourceFilter === 'INTERNAL_DATA'
      ? 'Internal Data'
      : sourceFilter === 'ALL_BATCHES'
      ? 'All Batches'
      : sourceFilter;

  // Live session students & distinct batches
  const sessionStudents = useMemo(() => {
    return crmDb.getAllStudents().filter((s) => {
      if (s.deleted_at) return false;
      if (sessionFilter && sessionFilter !== 'ALL') {
        return s.academic_session_id === sessionFilter || !s.academic_session_id;
      }
      return true;
    });
  }, [sessionFilter, refreshTick]);

  // Active batches only for Step 1 Calling Allocation dropdown (Page 4 requirement)
  const availableBatches = useMemo(() => {
    return Array.from(
      new Set(
        sessionStudents
          .map((s) => s.batch_name)
          .filter((b): b is string => Boolean(b) && crmDb.isBatchActive(b))
      )
    ).sort();
  }, [sessionStudents, refreshTick]);

  // Geographical State options strictly from state_name (never batch/course)
  const availableStates = useMemo(() => {
    const set = new Set<string>();
    sessionStudents.forEach((s) => {
      const st = String(s.state_name || '').trim();
      if (st) set.add(st);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sessionStudents]);

  const allUsersMap = useMemo(() => {
    const map = new Map<string, User>();
    crmDb.getUsers().forEach((u) => map.set(u.id, u));
    return map;
  }, [refreshTick]);

  // Base source pool (filtered by Active Batches when BATCH)
  const baseSourcePool: PickerRecord[] = useMemo(() => {
    if (sourceType === 'EXTERNAL_LEAD' || sourceType === 'INTERNAL_DATA') {
      const leads = crmDb
        .getExternalLeads({ page: 1, limit: 100000 })
        .leads.filter((l) => (l.data_category || 'EXTERNAL_LEAD') === sourceType);

      return leads.map((l) => ({
        id: l.id,
        name: l.name,
        subtitle: `${l.id} · ${l.source_list || sourceLabel} · ${l.mobile || 'No Phone'}`,
        batchOrSource: l.source_list || sourceLabel,
        courseName: l.source_list || sourceLabel,
        stateName: '',
        currentMentorId: l.assigned_to || '',
        currentMentorName: l.assigned_to
          ? allUsersMap.get(l.assigned_to)?.name || l.assigned_to
          : 'Unassigned',
      }));
    }

    return sessionStudents
      .filter((s) => {
        if (s.status === 'DEACTIVE') return false;
        if (!crmDb.isBatchActive(s.batch_name || '')) return false;
        if (sourceFilter !== 'ALL_BATCHES' && s.batch_name !== sourceFilter) return false;
        return true;
      })
      .map((s) => ({
        id: s.admission_no,
        name: s.user_name,
        subtitle: `#${s.admission_no} · ${s.batch_name || 'General'} · Father: ${s.father_name || '—'}`,
        batchOrSource: s.batch_name || 'General',
        courseName: s.course_name || s.batch_name || 'General',
        stateName: String(s.state_name || '').trim(),
        currentMentorId: s.mentor_id || '',
        currentMentorName: s.mentor_id
          ? allUsersMap.get(s.mentor_id)?.name || s.mentor_name || s.mentor_id
          : s.mentor_name?.trim() || 'Unassigned',
      }));
  }, [sourceType, sourceFilter, sessionStudents, allUsersMap, sourceLabel, refreshTick]);

  // Live filtered records pool applying State Filter + Mentor Filter + Search
  const filteredPool: PickerRecord[] = useMemo(() => {
    const q = studentTableSearch.trim().toLowerCase();
    return baseSourcePool.filter((r) => {
      if (stateFilter === 'ALL_STATES' && !r.stateName) return false;
      if (stateFilter !== 'NONE' && stateFilter !== 'ALL_STATES' && r.stateName !== stateFilter) {
        return false;
      }

      if (filterMentorId === 'ALL_MENTORS' && !r.currentMentorId) return false;
      if (filterMentorId !== 'NONE' && filterMentorId !== 'ALL_MENTORS' && r.currentMentorId !== filterMentorId) {
        return false;
      }

      if (q) {
        const hay = `${r.id} ${r.name} ${r.stateName} ${r.currentMentorName} ${r.batchOrSource} ${r.courseName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [baseSourcePool, stateFilter, filterMentorId, studentTableSearch]);

  const poolRecordById = useMemo(() => {
    const m = new Map<string, PickerRecord>();
    filteredPool.forEach((r) => m.set(r.id, r));
    return m;
  }, [filteredPool]);

  // Same-date DB conflict map for the selected allocationDate & sourceType
  const dateConflictMap = useMemo(() => {
    return crmDb.getCallingAllocationsOnDate(allocationDate, sourceType);
  }, [allocationDate, sourceType, refreshTick]);

  const getDraftOwner = (recordId: string, exceptMentorId?: string): string | null => {
    for (const [mId, ids] of Object.entries(selectedByMentor)) {
      if (mId !== exceptMentorId && ids.includes(recordId)) {
        return allUsersMap.get(mId)?.name || mId;
      }
    }
    return null;
  };

  const totalSelectedCount = useMemo(() => {
    return selectedMentorIds.reduce((sum, mId) => sum + (selectedByMentor[mId]?.length || 0), 0);
  }, [selectedMentorIds, selectedByMentor]);

  const toggleMentor = (mentorId: string) => {
    setPreviewPlan(null);
    setSelectedMentorIds((prev) => {
      if (prev.includes(mentorId)) {
        setSelectedByMentor((sel) => {
          const copy = { ...sel };
          delete copy[mentorId];
          return copy;
        });
        return prev.filter((id) => id !== mentorId);
      }
      return [...prev, mentorId];
    });
  };

  const handleSelectAllMentors = () => {
    setPreviewPlan(null);
    if (selectedMentorIds.length === mentors.length) {
      setSelectedMentorIds([]);
      setSelectedByMentor({});
    } else {
      setSelectedMentorIds(mentors.map((m) => m.id));
    }
  };

  const handleApplyDistribution = () => {
    if (selectedMentorIds.length === 0) {
      showBanner('error', 'Select destination mentors first.');
      return;
    }
    if (!allocationDate) {
      showBanner('error', 'Calling allocation date select karo.');
      return;
    }

    const availableUnblocked = filteredPool.filter((r) => !dateConflictMap.has(r.id));
    const totalNum = Number(distTotal);
    if (!Number.isInteger(totalNum) || totalNum < 1) {
      showBanner('error', 'Enter a valid positive integer in Total students to distribute.');
      return;
    }
    if (totalNum > availableUnblocked.length) {
      showBanner(
        'error',
        `Only ${availableUnblocked.length} unblocked student/lead record(s) available for ${allocationDate}.`
      );
      return;
    }

    let qtys: number[] = [];
    if (distMode === 'equal') {
      const each = Math.floor(totalNum / selectedMentorIds.length);
      const rem = totalNum % selectedMentorIds.length;
      qtys = selectedMentorIds.map((_, idx) => each + (idx < rem ? 1 : 0));
    } else {
      qtys = selectedMentorIds.map((mId) => Math.max(0, Number(customQtys[mId] || 0)));
      const sum = qtys.reduce((a, b) => a + b, 0);
      if (sum !== totalNum) {
        showBanner(
          'error',
          `Custom mentor quantities (${sum}) must equal Total students to distribute (${totalNum}).`
        );
        return;
      }
    }

    let pos = 0;
    const nextSel: Record<string, string[]> = {};
    selectedMentorIds.forEach((mId, idx) => {
      const count = qtys[idx];
      nextSel[mId] = availableUnblocked.slice(pos, pos + count).map((r) => r.id);
      pos += count;
    });

    setSelectedByMentor(nextSel);
    setPreviewPlan(null);
    showBanner(
      'success',
      `Distributed ${totalNum} unblocked record(s) across ${selectedMentorIds.length} mentor(s).`
    );
  };

  const openPickerForMentor = (mentorId: string) => {
    setPickerMentorId(mentorId);
    setPickerWorkingSet(new Set(selectedByMentor[mentorId] || []));
    setPickerSearch('');
    setQuickCount('');
    setRangeStart('');
    setRangeEnd('');
  };

  const pickerFilteredList = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return filteredPool;
    return filteredPool.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        r.subtitle.toLowerCase().includes(q)
    );
  }, [filteredPool, pickerSearch]);

  const handleSelectVisibleInPicker = () => {
    if (!pickerMentorId) return;
    const next = new Set(pickerWorkingSet);
    let skipped = 0;
    pickerFilteredList.forEach((r) => {
      const dbConflict = dateConflictMap.get(r.id);
      const draftConflict = getDraftOwner(r.id, pickerMentorId);
      if (dbConflict || draftConflict) {
        skipped++;
      } else {
        next.add(r.id);
      }
    });
    setPickerWorkingSet(next);
    if (skipped > 0) {
      showBanner('error', `${skipped} already-allocated record(s) skipped due to same-date/draft conflict.`);
    }
  };

  const handleApplyQuickSelect = () => {
    if (!pickerMentorId) return;
    const start = Number(rangeStart);
    const end = Number(rangeEnd);
    const n = Number(quickCount);
    let slice: PickerRecord[] = [];

    if (rangeStart || rangeEnd) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
        showBanner('error', 'Enter a valid range (e.g. From 1 To 50).');
        return;
      }
      slice = pickerFilteredList.slice(start - 1, end);
    } else if (Number.isInteger(n) && n > 0) {
      slice = pickerFilteredList.slice(0, n);
    } else {
      showBanner('error', 'Enter First N students or a Start–End range.');
      return;
    }

    const next = new Set(pickerWorkingSet);
    let added = 0;
    let blocked = 0;
    slice.forEach((r) => {
      const dbConflict = dateConflictMap.get(r.id);
      const draftConflict = getDraftOwner(r.id, pickerMentorId);
      if (dbConflict || draftConflict) {
        blocked++;
      } else {
        if (!next.has(r.id)) added++;
        next.add(r.id);
      }
    });
    setPickerWorkingSet(next);
    showBanner(
      'success',
      `Selected ${added} record(s)${blocked > 0 ? ` (${blocked} blocked by conflict)` : ''}.`
    );
  };

  const handleSavePickerSelection = () => {
    if (!pickerMentorId) return;
    const chosen = Array.from(pickerWorkingSet);
    const conflicts = chosen.filter(
      (id) => dateConflictMap.has(id) || Boolean(getDraftOwner(id, pickerMentorId))
    );
    if (conflicts.length > 0) {
      showBanner(
        'error',
        `${conflicts.length} record(s) conflict with an existing allocation on ${allocationDate}.`
      );
      return;
    }

    setSelectedByMentor((prev) => ({
      ...prev,
      [pickerMentorId]: chosen,
    }));
    const mentorName = allUsersMap.get(pickerMentorId)?.name || pickerMentorId;
    setPickerMentorId(null);
    setPreviewPlan(null);
    showBanner('success', `${chosen.length} record(s) saved for ${mentorName}.`);
  };

  const selectedFilteredSet = useMemo(() => new Set(selectedFilteredIds), [selectedFilteredIds]);

  const handleSelectAllFiltered = () => {
    const nextIds: string[] = [];
    let blockedCount = 0;
    filteredPool.forEach((r) => {
      if (dateConflictMap.has(r.id)) {
        blockedCount++;
      } else {
        nextIds.push(r.id);
      }
    });
    setSelectedFilteredIds(nextIds);
    if (blockedCount > 0) {
      showBanner(
        'success',
        `Selected ${nextIds.length} filtered student(s) (${blockedCount} already allotted on ${allocationDate} skipped).`
      );
    }
  };

  const handleDeselectAllFiltered = () => {
    setSelectedFilteredIds([]);
  };

  const toggleFilteredStudent = (id: string) => {
    setSelectedFilteredIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAllocateSelectedToSingleMentor = () => {
    if (!allocateToMentorId) {
      showBanner('error', 'Choose a destination mentor in Allocate To Mentor first.');
      return;
    }
    if (!allocationDate) {
      showBanner('error', 'Please choose a Calling Allocation Date in Step 1.');
      return;
    }
    if (!purpose.trim()) {
      showBanner('error', 'Please enter a Calling Purpose / Reason in Step 1.');
      return;
    }
    const eligible = selectedFilteredIds.filter((id) => !dateConflictMap.has(id));
    if (eligible.length === 0) {
      showBanner('error', 'Select at least one unblocked student from the table above.');
      return;
    }

    const plan: AllocationPlanItem[] = [
      {
        mentorId: allocateToMentorId,
        mentorName: allUsersMap.get(allocateToMentorId)?.name || allocateToMentorId,
        qty: eligible.length,
        recordIds: eligible,
        batchLabel: sourceLabel,
        purpose: purpose.trim(),
        priority,
        allocationDate,
      },
    ];
    setSelectedMentorIds((prev) =>
      prev.includes(allocateToMentorId) ? prev : [...prev, allocateToMentorId]
    );
    setSelectedByMentor((prev) => ({ ...prev, [allocateToMentorId]: eligible }));
    setPreviewPlan(plan);
    setShowConfirmModal(true);
  };

  const handleResetAllocation = () => {
    setSourceFilter('ALL_BATCHES');
    setStateFilter('NONE');
    setFilterMentorId('NONE');
    setStudentTableSearch('');
    setSelectedFilteredIds([]);
    setAllocateToMentorId('');
    setPurpose('');
    setAllocationDate(getTodayCalendarDate());
    setPriority('Normal');
    setSelectedMentorIds(mentors.slice(0, 3).map((m) => m.id));
    setSelectedByMentor({});
    setDistTotal('');
    setCustomQtys({});
    setPreviewPlan(null);
    showBanner('success', 'Allocation selection reset.');
  };

  const handleGeneratePreview = () => {
    if (selectedMentorIds.length === 0) {
      showBanner('error', 'Please select at least one mentor.');
      return;
    }
    if (!allocationDate) {
      showBanner('error', 'Please choose a Calling Allocation Date.');
      return;
    }
    if (!purpose.trim()) {
      showBanner('error', 'Please enter a Calling Purpose / Reason.');
      return;
    }
    const emptyMentors = selectedMentorIds.filter(
      (mId) => !(selectedByMentor[mId] && selectedByMentor[mId].length > 0)
    );
    if (emptyMentors.length > 0) {
      const names = emptyMentors.map((id) => allUsersMap.get(id)?.name || id).join(', ');
      showBanner('error', `Please select students for: ${names}`);
      return;
    }

    // Verify no cross-mentor duplicates or DB conflicts
    const seen = new Set<string>();
    for (const mId of selectedMentorIds) {
      for (const rid of selectedByMentor[mId] || []) {
        if (seen.has(rid)) {
          showBanner('error', `Duplicate selection detected for record ${rid}. Remove duplicate first.`);
          return;
        }
        seen.add(rid);
        const conflict = dateConflictMap.get(rid);
        if (conflict) {
          showBanner(
            'error',
            `Record ${rid} is already allotted to ${conflict.mentorName} on ${allocationDate}.`
          );
          return;
        }
      }
    }

    const plan: AllocationPlanItem[] = selectedMentorIds
      .map((mId) => {
        const ids = selectedByMentor[mId] || [];
        return {
          mentorId: mId,
          mentorName: allUsersMap.get(mId)?.name || mId,
          qty: ids.length,
          recordIds: ids,
          batchLabel: sourceLabel,
          purpose: purpose.trim(),
          priority,
          allocationDate,
        };
      })
      .filter((p) => p.qty > 0);

    setPreviewPlan(plan);
  };

  const handleFinalConfirmAllocation = () => {
    if (!previewPlan || previewPlan.length === 0) return;
    try {
      const res = crmDb.commitSmartCallingAllocation({
        sessionId: sessionFilter,
        sourceType,
        batchName: sourceFilter === 'ALL_BATCHES' ? 'ALL' : sourceFilter,
        purpose: purpose.trim(),
        allocationDate,
        priority,
        allocations: previewPlan.map((p) => ({
          mentorId: p.mentorId,
          recordIds: p.recordIds,
        })),
        adminUser: currentUser,
      });

      setShowConfirmModal(false);
      setPreviewPlan(null);
      setSelectedByMentor({});
      setDistTotal('');
      setRefreshTick((t) => t + 1);
      onDataMutated?.();
      showBanner(
        'success',
        `Confirmed & assigned ${res.totalAssigned} calling record(s) for ${allocationDate}. Same records are now conflict-locked on this date.`
      );
    } catch (err: any) {
      setShowConfirmModal(false);
      showBanner('error', err?.message || 'Failed to commit calling allocation.');
    }
  };

  const allocationHistoryRows: SmartAllocationHistoryRow[] = useMemo(() => {
    return crmDb.getSmartAllocationHistoryRows();
  }, [refreshTick]);

  const handleExportAllocationHistoryXLSX = () => {
    if (allocationHistoryRows.length === 0) {
      showBanner('error', 'No allocation history records to export.');
      return;
    }
    const rows = allocationHistoryRows.map((r) => ({
      'Created At (IST)': formatISTDateTime(r.createdAt),
      'Calling Date': r.callingDate,
      'Batch / Source': r.batchOrSource,
      Purpose: r.purpose,
      Mentor: r.mentorName,
      Quantity: r.quantity,
      'Record IDs': r.recordIds.join('; '),
      'Assigned By': r.assignedBy,
      Status: r.status,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Allocation History');
    XLSX.writeFile(wb, `Narayana_Allocation_History_${getTodayCalendarDate()}.xlsx`);
    showBanner('success', `Exported ${rows.length} allocation history row(s).`);
  };

  return (
    <div className="space-y-5">
      {/* Inline Notification Banner */}
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xs ${
            banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hero Header */}
      <div className="np-glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">
            Data Management &amp; Mentor Allocation Center
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage student data, distribute calling work directly from live CRM records, and monitor every upload.
          </p>
        </div>
        <span className="np-badge g inline-flex items-center gap-1.5 text-[10px] self-start sm:self-auto">
          <CheckCircle2 className="w-3.5 h-3.5" />
          LIVE CRM SYNC ACTIVE
        </span>
      </div>

      {/* 4 Sub-Tabs */}
      <div className="np-liquid-tab-bar flex items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onClick={() => setSubTab('allocation')}
          className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            subTab === 'allocation'
              ? 'np-liquid-tab-on'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Smart Calling Allocation
        </button>
        <button
          type="button"
          onClick={() => setSubTab('faculty-allotment')}
          className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            subTab === 'faculty-allotment'
              ? 'np-liquid-tab-on'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Faculty Allotment
        </button>
        <button
          type="button"
          onClick={() => setSubTab('uploads')}
          className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            subTab === 'uploads'
              ? 'np-liquid-tab-on'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Data Uploads
        </button>
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            subTab === 'history'
              ? 'np-liquid-tab-on'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Allocation History ({allocationHistoryRows.length})
        </button>
      </div>

      {subTab === 'faculty-allotment' && (
        <FacultyAllotmentPanel
          currentUser={currentUser}
          onNotice={(text, type) => {
            showBanner(type === 'error' ? 'error' : 'success', text);
            onNotice?.(text, type);
          }}
          onRefreshAll={() => onDataMutated?.()}
        />
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 1: SMART CALLING ALLOCATION                                   */}
      {/* ===================================================================== */}
      {subTab === 'allocation' && (
        <div className="space-y-4">
          {/* 4 Live KPI Stat Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="np-tile np-tile-hot p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">
                Total Students in Selected Batch / Source
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{filteredPool.length}</div>
              <div className="text-[10px] font-semibold text-slate-400 mt-0.5">
                Automatically detected from CRM
              </div>
            </div>

            <div className="np-tile p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Selected Mentors</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {selectedMentorIds.length}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Active calling assignees</div>
            </div>

            <div className="np-tile p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">
                Distribution Method
              </div>
              <div className="text-base font-extrabold text-blue-900 mt-1.5 tabular-nums">
                {totalSelectedCount} students selected
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Mode: {distMode === 'equal' ? 'Equal Distribution' : 'Custom Distribution'}
              </div>
            </div>

            <div className="np-tile p-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase">
                Calling Allocation Date
              </div>
              <div className="text-base font-extrabold text-slate-900 mt-1.5 font-mono tabular-nums">
                {allocationDate || 'Not set'}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Priority: {priority}
              </div>
            </div>
          </div>

          {/* Step 1 · Select student data */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Step 1 · Select student data
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose target records directly from live CRM batches, External Leads, or Internal Data.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                Direct CRM Data
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Academic Session</label>
                <select
                  value={sessionFilter}
                  onChange={(e) => {
                    setSessionFilter(e.target.value);
                    setSelectedByMentor({});
                    setPreviewPlan(null);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Academic Sessions</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.is_active ? '(Active)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Active Batch / Data Source Filter
                </label>
                <select
                  value={sourceFilter}
                  onChange={(e) => {
                    setSourceFilter(e.target.value);
                    setSelectedByMentor({});
                    setSelectedFilteredIds([]);
                    setPreviewPlan(null);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL_BATCHES">All Active Student Batches</option>
                  {availableBatches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                  <option value="EXTERNAL_LEADS">External Leads</option>
                  <option value="INTERNAL_DATA">Internal Data</option>
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Only ACTIVE batches appear here for new calling allocation.
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Total Students Available
                </label>
                <div className="px-3 py-2 border border-slate-200 rounded-lg bg-slate-50">
                  <div className="text-lg font-extrabold text-blue-900">{filteredPool.length}</div>
                  <div className="text-[10px] text-slate-500">
                    Matching active records ({dateConflictMap.size} already allotted on {allocationDate})
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Calling Purpose / Reason *
                </label>
                <input
                  type="text"
                  value={purpose}
                  onChange={(e) => {
                    setPurpose(e.target.value);
                    setPreviewPlan(null);
                  }}
                  placeholder="e.g. Parent counselling, attendance follow-up, exam reminder..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Shown to assigned mentors and tracked in Calling Reports.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 md:col-span-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Calling Allocation Date
                  </label>
                  <input
                    type="date"
                    value={allocationDate}
                    onChange={(e) => {
                      setAllocationDate(e.target.value);
                      setPreviewPlan(null);
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Calling Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'Normal' | 'High' | 'Urgent')}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    <option value="Normal">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-lg bg-blue-50 border border-blue-100 text-[11px] text-blue-900">
              All records shown above come directly from your live CRM student &amp; lead records. Duplicate same-date assignment across mentors is automatically prevented.
            </div>
          </div>

          {/* Dedicated Student Filtering & Interactive Selection Table (Page 2) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Student Filtering &amp; Direct Mentor Allocation
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Filter students by Geographical State or Existing Mentor, select records, and allocate cleanly without modifying destination mentor automatically.
                </p>
              </div>
              <span className="np-badge v text-[11px] self-start sm:self-auto">
                Total Selected: {selectedFilteredIds.length}
              </span>
            </div>

            {/* State Filter + Mentor Filter + Search */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  State Filter (Geographical State)
                </label>
                <select
                  value={stateFilter}
                  onChange={(e) => {
                    setStateFilter(e.target.value);
                    setSelectedFilteredIds([]);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="NONE">None (No State Restriction)</option>
                  <option value="ALL_STATES">All States ({availableStates.length})</option>
                  {availableStates.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Mentor Filter (Filter Students Only)
                </label>
                <select
                  value={filterMentorId}
                  onChange={(e) => {
                    // Strictly updates table filter ONLY — never modifies allocateToMentorId!
                    setFilterMentorId(e.target.value);
                    setSelectedFilteredIds([]);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="NONE">None (No Mentor Restriction)</option>
                  <option value="ALL_MENTORS">All Mentors (Any Assigned Mentor)</option>
                  {mentors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Search Filtered Students
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={studentTableSearch}
                    onChange={(e) => setStudentTableSearch(e.target.value)}
                    placeholder="Search ID, name, state, mentor, batch..."
                    className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Bulk Selection Controls + Independent Allocate To Mentor Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 font-bold text-slate-800 cursor-pointer"
                >
                  Select All Filtered ({filteredPool.filter((r) => !dateConflictMap.has(r.id)).length})
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAllFiltered}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  Deselect All
                </button>
                <span className="font-bold text-indigo-800 px-2">
                  Total Selected: {selectedFilteredIds.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="font-bold text-slate-700">Allocate To Mentor:</label>
                <select
                  value={allocateToMentorId}
                  onChange={(e) => setAllocateToMentorId(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-semibold min-w-[200px]"
                >
                  <option value="">-- Select Destination Mentor --</option>
                  {mentors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAllocateSelectedToSingleMentor}
                  className="np-clay-v px-3.5 py-1.5 font-bold cursor-pointer"
                >
                  Allocate Selected ({selectedFilteredIds.length})
                </button>
              </div>
            </div>

            {banner?.type === 'error' && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{banner.text}</span>
              </div>
            )}

            {/* Filtered Student Table */}
            <div className="np-table-solid border border-slate-200 rounded-xl overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100 text-slate-700 text-[10px] uppercase font-bold sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 text-center w-10">Sel</th>
                    <th className="py-2.5 px-3">ID / Admission No.</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">State</th>
                    <th className="py-2.5 px-3">Current Mentor</th>
                    <th className="py-2.5 px-3">Batch / Course</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredPool.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No students match the selected State / Mentor / Search filters.
                      </td>
                    </tr>
                  ) : (
                    filteredPool.slice(0, 150).map((r) => {
                      const conflict = dateConflictMap.get(r.id);
                      const checked = selectedFilteredSet.has(r.id);
                      return (
                        <tr
                          key={r.id}
                          className={conflict ? 'bg-rose-50/50 text-slate-500' : 'hover:bg-slate-50'}
                        >
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={Boolean(conflict)}
                              onChange={() => toggleFilteredStudent(r.id)}
                              className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-900">#{r.id}</td>
                          <td className="py-2 px-3 font-bold text-slate-900">
                            {r.name}
                            {conflict && (
                              <span className="ml-2 text-[10px] text-rose-700 font-semibold">
                                (Allotted to {conflict.mentorName})
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-700">{r.stateName || '—'}</td>
                          <td className="py-2 px-3 font-medium text-slate-800">
                            {r.currentMentorName}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            {r.batchOrSource} / {r.courseName}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              {filteredPool.length > 150 && (
                <div className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200">
                  Showing first 150 of {filteredPool.length} filtered records. Use Search or &quot;Select All Filtered&quot; to include all {filteredPool.length} records.
                </div>
              )}
            </div>
          </div>

          {/* Step 2 · Select mentors */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Step 2 · Select mentors</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select one or multiple mentors. You can customize or manually pick students per mentor below.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSelectAllMentors}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                {selectedMentorIds.length === mentors.length ? 'Deselect all' : 'Select all'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {mentors.map((m) => {
                const checked = selectedMentorIds.includes(m.id);
                const initials = m.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0] || '')
                  .join('')
                  .toUpperCase();
                return (
                  <label
                    key={m.id}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'border-indigo-400/60 bg-indigo-500/20'
                        : 'border-white/15 bg-white/5 hover:bg-white/10'
                    }`}
                  >
                    <span className="w-7 h-7 rounded-full bg-indigo-500/25 text-[#d4ddff] border border-indigo-400/30 text-[10px] font-extrabold flex items-center justify-center shrink-0">
                      {initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-[#e8eeff] truncate">{m.name}</div>
                      <div className="text-[10px] text-[#b4bfe0] truncate">{m.department}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMentor(m.id)}
                      className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Step 3 · Select & distribute students */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Step 3 · Select &amp; distribute students
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Auto-distribute by Equal or Custom quantity, or click Select Students to pick exact students/ranges per mentor.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                Quick + Manual Selection
              </span>
            </div>

            {/* Distribution Panel */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
              <div className="font-bold text-slate-800">Choose distribution method</div>
              <div className="flex flex-wrap gap-2.5">
                <label
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer font-bold transition-colors ${
                    distMode === 'equal'
                      ? 'bg-indigo-500/25 border-indigo-400/60 text-[#e8eeff]'
                      : 'bg-white/5 border-white/15 hover:bg-white/10 text-[#c9d3f5]'
                  }`}
                >
                  <input
                    type="radio"
                    name="smartDistMode"
                    checked={distMode === 'equal'}
                    onChange={() => setDistMode('equal')}
                    className="accent-indigo-500"
                  />
                  Equal Distribution
                </label>

                <label
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer font-bold transition-colors ${
                    distMode === 'custom'
                      ? 'bg-indigo-500/25 border-indigo-400/60 text-[#e8eeff]'
                      : 'bg-white/5 border-white/15 hover:bg-white/10 text-[#c9d3f5]'
                  }`}
                >
                  <input
                    type="radio"
                    name="smartDistMode"
                    checked={distMode === 'custom'}
                    onChange={() => setDistMode('custom')}
                    className="accent-indigo-500"
                  />
                  Custom Distribution
                </label>
              </div>

              <p className="text-[10px] text-slate-500">
                Enter total quantity to distribute. Equal splits evenly among selected mentors; Custom lets you set each mentor&apos;s exact count.
              </p>

              <div className="max-w-xs">
                <label className="block text-[10px] font-bold text-slate-700 uppercase mb-1">
                  Total students to distribute
                </label>
                <input
                  type="number"
                  min={1}
                  value={distTotal}
                  onChange={(e) => setDistTotal(e.target.value)}
                  placeholder="e.g. 75"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              {distMode === 'custom' && selectedMentorIds.length > 0 && (
                <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-2">
                  {selectedMentorIds.map((mId) => {
                    const mName = allUsersMap.get(mId)?.name || mId;
                    return (
                      <div key={mId} className="grid grid-cols-3 gap-3 items-center">
                        <span className="font-bold text-slate-800 truncate">{mName}</span>
                        <input
                          type="number"
                          min={0}
                          value={customQtys[mId] || ''}
                          onChange={(e) =>
                            setCustomQtys((prev) => ({ ...prev, [mId]: e.target.value }))
                          }
                          placeholder="Quantity"
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                        />
                        <span className="text-[10px] text-slate-400">students</span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyDistribution}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                >
                  Auto-select &amp; Distribute
                </button>
              </div>
            </div>

            {/* Per-Mentor Manual Pickers */}
            {selectedMentorIds.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                Please select at least one mentor in Step 2 to configure student selections.
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectedMentorIds.map((mId) => {
                  const mName = allUsersMap.get(mId)?.name || mId;
                  const chosenIds = selectedByMentor[mId] || [];
                  const previewNames = chosenIds
                    .slice(0, 4)
                    .map((id) => {
                      const rec = poolRecordById.get(id);
                      return rec ? `${rec.name} (${rec.id})` : id;
                    });
                  const extra = chosenIds.length > 4 ? ` + ${chosenIds.length - 4} more` : '';

                  return (
                    <div
                      key={mId}
                      className="grid grid-cols-1 md:grid-cols-[1fr_auto_1.4fr] gap-3 items-center border border-slate-200 rounded-xl p-3"
                    >
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">{mName}</div>
                        <div className="text-[10px] text-slate-500">Selected calling students</div>
                      </div>

                      <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold justify-self-start md:justify-self-center">
                        {chosenIds.length} students
                      </span>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openPickerForMentor(mId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Select Students
                        </button>
                        <div className="text-[10px] text-slate-500 leading-relaxed">
                          {previewNames.length > 0
                            ? `${previewNames.join(', ')}${extra}`
                            : 'No students selected yet'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleResetAllocation}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Selection
              </button>
              <button
                type="button"
                onClick={handleGeneratePreview}
                className="np-clay-v inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
              >
                Generate Allocation Preview →
              </button>
            </div>

            {banner?.type === 'error' && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{banner.text}</span>
              </div>
            )}
          </div>

          {/* Step 4 · Review allocation before assigning */}
          {previewPlan && (
            <div className="bg-white border-2 border-blue-200 rounded-xl p-5 space-y-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Step 4 · Review allocation before assigning
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Verify mentor-wise student counts, exact record IDs, and calling purpose before confirming.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                  Awaiting Confirmation
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Total to Allocate</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-0.5">
                    {previewPlan.reduce((s, p) => s + p.qty, 0)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Mentors</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-0.5">
                    {previewPlan.length}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Purpose</div>
                  <div className="text-sm font-extrabold text-blue-900 mt-1">{purpose}</div>
                </div>
              </div>

              <div className="np-table-solid overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Mentor</th>
                      <th className="py-2.5 px-3">Batch / Source</th>
                      <th className="py-2.5 px-3">Calling Purpose / Date</th>
                      <th className="py-2.5 px-3">Selected Students</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {previewPlan.map((row) => (
                      <tr key={row.mentorId}>
                        <td className="py-2.5 px-3 font-bold text-slate-900 align-top">
                          {row.mentorName}
                        </td>
                        <td className="py-2.5 px-3 align-top">{row.batchLabel}</td>
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-semibold text-slate-800">{row.purpose}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {row.allocationDate} · {row.priority}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-[11px] text-slate-600">
                          {row.recordIds
                            .slice(0, 8)
                            .map((id) => {
                              const rec = poolRecordById.get(id);
                              return rec ? `${rec.name} (${rec.id})` : id;
                            })
                            .join(', ')}
                          {row.recordIds.length > 8 && ` ... +${row.recordIds.length - 8} more`}
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold text-slate-900 align-top tabular-nums">
                          {row.qty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewPlan(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  ← Edit Allocation
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmModal(true)}
                  className="np-clay inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Confirm &amp; Assign
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: DATA UPLOADS (100% Preserved Real Excel Ingestion Engine)  */}
      {/* ===================================================================== */}
      {subTab === 'uploads' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs">
            <h3 className="text-sm font-bold text-slate-900">
              Excel / CSV Batch Upload Center (Section 7)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload templates with automatic header mapping, dry-run preview, and 1-click rollback history.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
            {/* Card 1: Master Admissions */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">Sheet 1</span>
                  <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">Master Admissions</h3>
                <p className="text-[11px] text-slate-500">
                  22 standard attributes with cross-batch identity linking by person_key.
                </p>
              </div>
              <div className="space-y-2 pt-2">
                <label className="w-full py-1.5 px-3 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upload Excel / CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => void onExcelUpload('ADMISSIONS', e)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => generateSampleTemplate('ADMISSIONS')}
                  className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel</span>
                </button>
              </div>
            </div>

            {/* Card 2: Exam Results */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">Sheet 2</span>
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">Exam Results</h3>
                <p className="text-[11px] text-slate-500">
                  Dynamic subject marks, ranks, and percentages linked by Admission No.
                </p>
              </div>
              <div className="space-y-2 pt-2">
                <label className="w-full py-1.5 px-3 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upload Excel / CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => void onExcelUpload('EXAMS', e)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => generateSampleTemplate('EXAMS')}
                  className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel</span>
                </button>
              </div>
            </div>

            {/* Card 3: Attendance */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">Sheet 3</span>
                  <Calendar className="w-4 h-4 text-purple-600" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">Attendance Matrix</h3>
                <p className="text-[11px] text-slate-500">
                  Matrix, Combined-Header, or Flat sheets with P/A/L status (blank = not recorded).
                </p>
              </div>
              <div className="space-y-2 pt-2">
                <label className="w-full py-1.5 px-3 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upload Excel / CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => void onExcelUpload('ATTENDANCE', e)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => generateSampleTemplate('ATTENDANCE')}
                  className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel</span>
                </button>
              </div>
            </div>

            {/* Card 4: External Leads */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">Sheet 4</span>
                  <PhoneCall className="w-4 h-4 text-amber-600" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">External Leads</h3>
                <p className="text-[11px] text-slate-500">
                  Promotional outreach leads tracked distinctly as External Lead call source.
                </p>
              </div>
              <div className="space-y-2 pt-2">
                <label className="w-full py-1.5 px-3 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upload Excel / CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => void onExcelUpload('EXTERNAL_LEADS', e)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => generateSampleTemplate('LEADS')}
                  className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel</span>
                </button>
              </div>
            </div>

            {/* Card 5: Internal Data */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">Sheet 5</span>
                  <Database className="w-4 h-4 text-indigo-600" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">Internal Data</h3>
                <p className="text-[11px] text-slate-500">
                  Walk-in, desk referrals &amp; campus enquiries tracked under Internal Data source.
                </p>
              </div>
              <div className="space-y-2 pt-2">
                <label className="w-full py-1.5 px-3 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Upload Excel / CSV</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => void onExcelUpload('INTERNAL_DATA', e)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => generateSampleTemplate('INTERNAL_DATA')}
                  className="w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Excel</span>
                </button>
              </div>
            </div>
          </div>

          {/* Upload Batch History & Rollback Console */}
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/50">
              <h3 className="text-sm font-bold text-slate-900">
                Upload Batch History &amp; Rollback Console
              </h3>
              <p className="text-xs text-slate-500">
                Audited ingestion batches (Admissions, Exams, Attendance, External Leads &amp; Internal Data). Rollback safely deletes only that file&apos;s data while preserving existing remarks &amp; call history.
              </p>
            </div>
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4">Batch ID</th>
                    <th className="py-3 px-4">Uploaded At (IST)</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">File Name</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Total Rows</th>
                    <th className="py-3 px-4 text-right">Rollback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {uploadBatches.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No previous batches recorded in this session.
                      </td>
                    </tr>
                  ) : (
                    uploadBatches.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-bold text-slate-900">#{b.id}</td>
                        <td className="py-3 px-4 font-mono text-slate-600">
                          {formatISTDateTime(b.uploaded_at)}
                        </td>
                        <td className="py-3 px-4 font-semibold">{b.type}</td>
                        <td className="py-3 px-4">{b.file_name}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              b.status === 'SUCCESS'
                                ? 'bg-emerald-100 text-emerald-800'
                                : b.status === 'ROLLED_BACK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono font-bold">{b.total_rows}</td>
                        <td className="py-3 px-4 text-right">
                          {b.status === 'ROLLED_BACK' ? (
                            <span className="text-[11px] font-semibold text-slate-400">
                              Rolled Back
                            </span>
                          ) : confirmRollbackBatchId === b.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRollingBackBatchId === b.id}
                                onClick={async () => {
                                  if (isRollingBackBatchId) return;
                                  setIsRollingBackBatchId(b.id);
                                  try {
                                    await onRollbackBatch(b.id);
                                  } finally {
                                    setIsRollingBackBatchId(null);
                                  }
                                }}
                                className="px-2 py-1 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded font-bold text-[11px] cursor-pointer"
                              >
                                {isRollingBackBatchId === b.id ? 'Rolling back...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isRollingBackBatchId === b.id}
                                onClick={() => setConfirmRollbackBatchId(null)}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded font-bold text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRollbackBatchId(b.id)}
                              className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded font-bold text-[11px] cursor-pointer"
                            >
                              Rollback
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 3: ALLOCATION HISTORY                                         */}
      {/* ===================================================================== */}
      {subTab === 'history' && (
        <div className="space-y-5">
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Allocation &amp; Upload History
                </h3>
                <p className="text-xs text-slate-500">
                  Track every calling allocation by date, batch/source, purpose, mentor, quantity, and assignee.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportAllocationHistoryXLSX}
                className="np-clay inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold cursor-pointer self-start sm:self-auto"
              >
                <Download className="w-3.5 h-3.5" />
                Export Excel
              </button>
            </div>

            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">Created At</th>
                    <th className="py-3 px-4">Calling Date</th>
                    <th className="py-3 px-4">Batch / Source</th>
                    <th className="py-3 px-4">Purpose</th>
                    <th className="py-3 px-4">Mentor</th>
                    <th className="py-3 px-4">Quantity</th>
                    <th className="py-3 px-4">Assigned By</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {allocationHistoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        No calling allocations recorded yet.
                      </td>
                    </tr>
                  ) : (
                    allocationHistoryRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {formatISTDateTime(row.createdAt)}
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-slate-800">
                          {row.callingDate}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-800">
                          {row.batchOrSource}
                        </td>
                        <td className="py-3 px-4 text-slate-700">{row.purpose}</td>
                        <td className="py-3 px-4 font-bold text-slate-900">{row.mentorName}</td>
                        <td className="py-3 px-4 font-mono font-bold text-blue-900">
                          {row.quantity}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{row.assignedBy}</td>
                        <td className="py-3 px-4">
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PRESERVED UPLOAD DRY-RUN PREVIEW MODAL (Spatial UI)                   */}
      {/* ===================================================================== */}
      <SpatialModal
        isOpen={Boolean(uploadPreviewModal)}
        onClose={() => setUploadPreviewModal(null)}
        maxWidthClass="max-w-4xl"
        subtitle="Excel / CSV Dry-Run Verification"
        title={uploadPreviewModal?.title || 'Upload Preview'}
      >
        {uploadPreviewModal && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 font-mono">
              <div className="np-spatial-inner-card p-3">
                <span className="text-[10px] text-emerald-300 block font-bold">READY TO INGEST</span>
                <strong className="text-lg text-white tabular-nums">
                  {uploadPreviewModal.totalRows} rows
                </strong>
              </div>
              <div className="np-spatial-inner-card p-3">
                <span className="text-[10px] text-rose-300 block font-bold">SKIPPED / ERRORS</span>
                <strong className="text-lg text-white tabular-nums">
                  {uploadPreviewModal.errorCount} rows
                </strong>
              </div>
            </div>
            {uploadPreviewModal.sampleRows && uploadPreviewModal.sampleRows.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-200 uppercase tracking-wider">
                  Sample Parsed Rows (First {uploadPreviewModal.sampleRows.length} rows — Verify Columns)
                </div>
                <div className="overflow-x-auto rounded-xl border border-white/15 bg-slate-950/60">
                  <table className="w-full text-left border-collapse text-[11px] text-slate-100">
                    <thead className="bg-white/10 text-slate-300 uppercase text-[10px]">
                      {uploadPreviewModal.previewType === 'EXAMS' ? (
                        <tr>
                          <th className="py-2 px-2.5">Adm No</th>
                          <th className="py-2 px-2.5">Exam Name</th>
                          <th className="py-2 px-2.5">Exam Date</th>
                          <th className="py-2 px-2.5">Score</th>
                          <th className="py-2 px-2.5">%</th>
                        </tr>
                      ) : uploadPreviewModal.previewType === 'ATTENDANCE' ? (
                        <tr>
                          <th className="py-2 px-2.5">Adm No</th>
                          <th className="py-2 px-2.5">Date</th>
                          <th className="py-2 px-2.5">Subject</th>
                          <th className="py-2 px-2.5">Time Slot</th>
                          <th className="py-2 px-2.5">Status</th>
                        </tr>
                      ) : uploadPreviewModal.previewType === 'EXTERNAL_LEADS' ||
                        uploadPreviewModal.previewType === 'INTERNAL_DATA' ? (
                        <tr>
                          <th className="py-2 px-2.5">Lead Name</th>
                          <th className="py-2 px-2.5">Mobile</th>
                          <th className="py-2 px-2.5">City</th>
                          <th className="py-2 px-2.5">Source / List</th>
                        </tr>
                      ) : (
                        <tr>
                          <th className="py-2 px-2.5">Adm #</th>
                          <th className="py-2 px-2.5">Student Name</th>
                          <th className="py-2 px-2.5">Course Name</th>
                          <th className="py-2 px-2.5">Group</th>
                          <th className="py-2 px-2.5">Batch</th>
                          <th className="py-2 px-2.5">Mentor</th>
                          <th className="py-2 px-2.5">Payment Date</th>
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {uploadPreviewModal.sampleRows.map((row: any, idx: number) =>
                        uploadPreviewModal.previewType === 'EXAMS' ? (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-mono">{row.student_id}</td>
                            <td className="py-1.5 px-2.5">{row.exam_name}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.exam_date}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.total_marks}/{row.max_marks}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.percentage}%</td>
                          </tr>
                        ) : uploadPreviewModal.previewType === 'ATTENDANCE' ? (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-mono">{row.student_id}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.date}</td>
                            <td className="py-1.5 px-2.5">{row.subject}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.time_slot}</td>
                            <td className="py-1.5 px-2.5 font-bold">{row.status}</td>
                          </tr>
                        ) : uploadPreviewModal.previewType === 'EXTERNAL_LEADS' ||
                          uploadPreviewModal.previewType === 'INTERNAL_DATA' ? (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-semibold">{row.name}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.mobile}</td>
                            <td className="py-1.5 px-2.5">{row.city}</td>
                            <td className="py-1.5 px-2.5">{row.source_list}</td>
                          </tr>
                        ) : (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-mono">{row.admission_no}</td>
                            <td className="py-1.5 px-2.5 font-semibold">{row.user_name}</td>
                            <td className="py-1.5 px-2.5 text-emerald-300">{row.course_name || '—'}</td>
                            <td className="py-1.5 px-2.5">{row.course_group || '—'}</td>
                            <td className="py-1.5 px-2.5">{row.batch_name || '—'}</td>
                            <td className="py-1.5 px-2.5 text-amber-200">{row.mentor_name || 'Unmapped'}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.payment_date || row.admission_date || '—'}</td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {uploadPreviewModal.errors.length > 0 && (
              <div className="max-h-24 overflow-y-auto bg-rose-500/20 p-2.5 rounded-xl border border-rose-300/40 text-[11px] text-rose-100 space-y-0.5">
                {uploadPreviewModal.errors.slice(0, 10).map((err, i) => (
                  <div key={i}>{err}</div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-white/15">
              <button
                type="button"
                disabled={isConfirmingUpload}
                onClick={() => setUploadPreviewModal(null)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadPreviewModal.totalRows === 0 || isConfirmingUpload}
                onClick={async () => {
                  if (isConfirmingUpload) return;
                  setIsConfirmingUpload(true);
                  try {
                    await uploadPreviewModal.onConfirm();
                  } finally {
                    setIsConfirmingUpload(false);
                  }
                }}
                className="np-clay px-5 py-2 disabled:opacity-50 font-bold cursor-pointer"
              >
                {isConfirmingUpload ? 'Saving to Server...' : 'Confirm & Save to Server'}
              </button>
            </div>
          </div>
        )}
      </SpatialModal>

      {/* ===================================================================== */}
      {/* STUDENT PICKER MODAL (Spatial UI)                                     */}
      {/* ===================================================================== */}
      <SpatialModal
        isOpen={Boolean(pickerMentorId)}
        onClose={() => setPickerMentorId(null)}
        maxWidthClass="max-w-4xl"
        subtitle={`${sourceLabel} · Calling date ${allocationDate || 'not set'}. Tick the exact students you want to assign.`}
        title={
          pickerMentorId
            ? `Select Students · ${allUsersMap.get(pickerMentorId)?.name || pickerMentorId}`
            : ''
        }
      >
        {pickerMentorId && (
          <div className="space-y-3 text-xs">
            {/* Search + Select visible */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="search"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Search by student name or admission number..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-white/95 text-slate-900"
                />
              </div>
              <button
                type="button"
                onClick={handleSelectVisibleInPicker}
                className="px-3.5 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 font-bold text-white cursor-pointer shrink-0"
              >
                Select visible
              </button>
            </div>

            {/* Quick Select N / Range */}
            <div className="np-spatial-inner-card grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end p-3">
              <div>
                <label className="block text-[10px] font-bold text-[#cdd7ff] mb-1">
                  Select first N students
                </label>
                <input
                  type="number"
                  min={1}
                  value={quickCount}
                  onChange={(e) => setQuickCount(e.target.value)}
                  placeholder="e.g. 50"
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white/95 text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#cdd7ff] mb-1">
                  Select range (start – end)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    placeholder="From"
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white/95 text-slate-900"
                  />
                  <input
                    type="number"
                    min={1}
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    placeholder="To"
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white/95 text-slate-900"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleApplyQuickSelect}
                className="np-clay-v px-3.5 py-1.5 font-bold cursor-pointer"
              >
                Select by Number
              </button>
            </div>

            {/* Picker Summary */}
            <div className="flex items-center justify-between text-[11px] font-bold text-[#cdd7ff] px-1">
              <span>{pickerWorkingSet.size} selected</span>
              <span>
                {
                  pickerFilteredList.filter(
                    (r) => !dateConflictMap.has(r.id) && !getDraftOwner(r.id, pickerMentorId)
                  ).length
                }{' '}
                available in this view
              </span>
            </div>

            {/* Student List */}
            <div className="np-table-solid max-h-72 overflow-y-auto rounded-xl divide-y divide-white/10 text-[#e8eeff]">
              {pickerFilteredList.length === 0 ? (
                <div className="p-6 text-center text-[#b4bfe0]">No matching students found.</div>
              ) : (
                pickerFilteredList.map((r) => {
                  const dbConflict = dateConflictMap.get(r.id);
                  const draftOwner = getDraftOwner(r.id, pickerMentorId);
                  const blocked = Boolean(dbConflict || draftOwner);
                  const checked = pickerWorkingSet.has(r.id);
                  const conflictMsg = dbConflict
                    ? `Already allotted to ${dbConflict.mentorName} on this date`
                    : draftOwner
                    ? `Already selected for ${draftOwner} in this allocation`
                    : '';

                  return (
                    <label
                      key={r.id}
                      className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                        blocked ? 'bg-rose-500/20 text-[#ffb0cb]' : 'hover:bg-white/10'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={blocked && !checked}
                        onChange={(e) => {
                          const next = new Set(pickerWorkingSet);
                          if (e.target.checked) next.add(r.id);
                          else next.delete(r.id);
                          setPickerWorkingSet(next);
                        }}
                        className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-[#e8eeff] truncate">{r.name}</div>
                        <div className="text-[10px] text-[#b4bfe0] truncate">
                          {r.subtitle} · Current: {r.currentMentorName}
                        </div>
                      </div>
                      {blocked && (
                        <span className="text-[10px] font-bold text-[#ffb0cb] shrink-0">
                          ⚠ {conflictMsg}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>

            <div className="pt-3 border-t border-white/15 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPickerMentorId(null)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePickerSelection}
                className="np-clay px-4 py-2 font-bold cursor-pointer"
              >
                Save selected students
              </button>
            </div>
          </div>
        )}
      </SpatialModal>

      {/* ===================================================================== */}
      {/* FINAL ALLOCATION CONFIRMATION MODAL (Spatial UI)                      */}
      {/* ===================================================================== */}
      <SpatialModal
        isOpen={Boolean(showConfirmModal && previewPlan)}
        onClose={() => setShowConfirmModal(false)}
        maxWidthClass="max-w-2xl"
        subtitle="Verify the final distribution below before saving to the live CRM database."
        title="Confirm Mentor Calling Allocation"
      >
        {previewPlan && (
          <div className="space-y-4 text-xs">
            <div className="np-spatial-inner-card p-3.5 text-[#cdd7ff] space-y-1">
              <div>
                <b className="text-white">Batch / Source:</b> {previewPlan[0]?.batchLabel}
              </div>
              <div>
                <b className="text-white">Calling Date:</b> {previewPlan[0]?.allocationDate} ·{' '}
                <b className="text-white">Priority:</b> {previewPlan[0]?.priority}
              </div>
              <div>
                <b className="text-white">Purpose:</b> {previewPlan[0]?.purpose}
              </div>
              <div>
                <b className="text-white">Total Unique Records:</b>{' '}
                {previewPlan.reduce((s, p) => s + p.qty, 0)} across {previewPlan.length} mentor(s)
              </div>
            </div>

            <div className="np-table-solid rounded-xl overflow-hidden text-[#14213d]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-600 text-[10px] uppercase font-bold">
                  <tr>
                    <th className="py-2 px-3">Mentor</th>
                    <th className="py-2 px-3">Assigned Records</th>
                    <th className="py-2 px-3 text-right">Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {previewPlan.map((p) => (
                    <tr key={p.mentorId}>
                      <td className="py-2 px-3 font-bold text-slate-900">{p.mentorName}</td>
                      <td className="py-2 px-3 text-[11px] text-slate-600">
                        {p.recordIds.slice(0, 6).join(', ')}
                        {p.recordIds.length > 6 && ` +${p.recordIds.length - 6} more`}
                      </td>
                      <td className="py-2 px-3 text-right font-extrabold tabular-nums">{p.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pt-3 border-t border-white/15 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleFinalConfirmAllocation}
                className="np-clay px-5 py-2 font-bold cursor-pointer"
              >
                Confirm &amp; Assign
              </button>
            </div>
          </div>
        )}
      </SpatialModal>
    </div>
  );
};
