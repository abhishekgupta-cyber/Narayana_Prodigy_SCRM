import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Briefcase,
  Calendar,
  Check,
  Clock,
  History,
  Lock,
  Phone,
  PhoneCall,
  Search,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import {
  CallConnectedStatus,
  CallLog,
  CampaignAssignment,
  ExternalLead,
  NOT_CONNECTED_REASONS,
  NotConnectedReason,
  SpokeWithTarget,
  Student,
  User,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import {
  formatISTDateTime,
  formatISTTimeOnly,
  getTodayCalendarDate,
} from '../../services/antiCheat';
import {
  cleanMentorDisplayText,
  ConsolidatedMentorStudent,
  formatShortISTDateLabel,
  formatSpokeWithOrReason,
  YEARLY_CONNECT_TARGET_MONTHS,
} from '../../services/callQualityEngine';
import { SpatialModal } from '../common/SpatialModal';

export type MentorTabId =
  | 'todays-priorities'
  | 'my-students'
  | 'assigned-calls'
  | 'outreach-calls'
  | 'todays-call-log';

interface MentorWorkstationProps {
  currentUser: User;
  activeSessionId?: string;
  initialTab?: MentorTabId;
  onSelectTab?: (tab: MentorTabId) => void;
}

type StudentFilterId =
  | 'ALL'
  | 'PENDING'
  | 'ATTEMPTED'
  | 'CONNECTED'
  | 'LOW_ATTENDANCE'
  | 'MARKS_DECLINING';

interface TodayLogDisplayRow {
  key: string;
  timeIso: string;
  targetName: string;
  isConnected: boolean;
  resultLabel: string;
  spokeOrReason: string;
  durationSec: number;
  nextDate?: string;
  studentAdmNo?: string;
}

export const MentorWorkstation: React.FC<MentorWorkstationProps> = ({
  currentUser,
  activeSessionId,
  initialTab = 'todays-priorities',
  onSelectTab,
}) => {
  const [activeTab, setActiveTab] = useState<MentorTabId>(initialTab);
  const [dbTick, setDbTick] = useState(0);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const unsubscribe = crmDb.subscribe(() => {
      setDbTick((t) => t + 1);
    });
    return unsubscribe;
  }, [currentUser.id, activeSessionId]);

  const switchTab = (tab: MentorTabId) => {
    setActiveTab(tab);
    if (onSelectTab) onSelectTab(tab);
  };

  // Search & Filters for My Students
  const [myStudentsFilter, setMyStudentsFilter] = useState<StudentFilterId>('ALL');
  const [myStudentsSearch, setMyStudentsSearch] = useState('');

  // Student Profile Modal (opens on student name click anywhere, z-[60] above Call Popup)
  const [profileModalTarget, setProfileModalTarget] = useState<ConsolidatedMentorStudent | null>(
    null
  );

  // Active Call Popup State
  const [activeCallingTask, setActiveCallingTask] = useState<CampaignAssignment | null>(null);
  const [activeCallingStudent, setActiveCallingStudent] = useState<Student | null>(null);
  const [activeCallingLead, setActiveCallingLead] = useState<ExternalLead | null>(null);
  const [unmaskedPrimary, setUnmaskedPrimary] = useState<string>('');
  const [unmaskedAlternate, setUnmaskedAlternate] = useState<string>('');
  const [activeContactUsed, setActiveContactUsed] = useState<'PRIMARY' | 'ALTERNATE'>('PRIMARY');
  const [dialLink, setDialLink] = useState<string>('');
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [serverInitiatedAt, setServerInitiatedAt] = useState<string>('');
  const timerIntervalRef = useRef<any>(null);

  // Strict Section 5 Call Form Fields (no prefilled defaults, zero quick-remark chips)
  const [callConnected, setCallConnected] = useState<'' | CallConnectedStatus>('');
  const [spokeWith, setSpokeWith] = useState<'' | SpokeWithTarget>('');
  const [notConnectedReason, setNotConnectedReason] = useState<'' | NotConnectedReason>('');
  const [modalRemark, setModalRemark] = useState<string>('');
  const [modalFollowUpDate, setModalFollowUpDate] = useState<string>('');
  const [modalFollowUpTime, setModalFollowUpTime] = useState<string>('10:00');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string>('');

  // Cancel Call Confirmation Modal
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancellingCall, setCancellingCall] = useState(false);

  // Refs to ensure refresh/page close sends UNFINISHED only for unresolved active calls
  const callResolvedRef = useRef<boolean>(true);
  const activeCallMetaRef = useRef<{
    studentId: string;
    leadId?: string;
    taskId?: string;
    studentName: string;
    batchOrSource: string;
    contactUsed: 'PRIMARY' | 'ALTERNATE';
    elapsedSeconds: number;
  } | null>(null);

  // Privacy Shield & Forensic Watermark (preserved security deterrents)
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);
  const [isCaptureBlocked, setIsCaptureBlocked] = useState(false);
  const [shieldMessage, setShieldMessage] = useState('');
  const [watermarkTime, setWatermarkTime] = useState(formatISTDateTime(new Date()));
  const [toastMessage, setToastMessage] = useState('');
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const lastSecurityLogRef = useRef<number>(0);
  const captureTimeoutRef = useRef<any>(null);
  const callSubmitLockRef = useRef<boolean>(false);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastType(type);
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  // Recompute all Mentor Portal view data from authoritative crmDb
  const todayIST = getTodayCalendarDate();

  const coverage = useMemo(
    () => crmDb.getMentorCoverageSummary(currentUser.id),
    [currentUser.id, activeSessionId, dbTick]
  );

  const dueFollowups = useMemo(
    () => crmDb.getMentorDueFollowupsList(currentUser.id),
    [currentUser.id, activeSessionId, dbTick]
  );

  const assignedCallsList = useMemo(
    () => crmDb.getMentorAssignedCallsList(currentUser.id),
    [currentUser.id, activeSessionId, dbTick]
  );

  const outreachCalls = useMemo(
    () => crmDb.getMentorOutreachCalls(currentUser.id),
    [currentUser.id, activeSessionId, dbTick]
  );

  const todaysRawCalls = useMemo(
    () => crmDb.getMentorTodaysCalls(currentUser.id),
    [currentUser.id, activeSessionId, dbTick]
  );

  // Precompute consolidated student lookup and real academic metrics per student profile
  const profileByAdm = useMemo(() => {
    const map = new Map<string, ConsolidatedMentorStudent>();
    coverage.profiles.forEach((p) => {
      p.admissionNumbers.forEach((adm) => map.set(adm, p));
    });
    return map;
  }, [coverage]);

  const studentAcademicsByKey = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof crmDb.getMentorRealAttendanceAndMarks>
    >();
    coverage.profiles.forEach((p) => {
      map.set(p.profileKey, crmDb.getMentorRealAttendanceAndMarks(p.admissionNumbers));
    });
    return map;
  }, [coverage, dbTick]);

  // Pending this month list (not connected this calendar month)
  const pendingThisMonthProfiles = useMemo(
    () => coverage.profiles.filter((p) => p.thisMonthStatus !== 'connected'),
    [coverage]
  );

  // Flatten Today's Call Log into chronological non-remark rows (today IST only)
  const todaysLogRows = useMemo<TodayLogDisplayRow[]>(() => {
    const studentsByAdm = new Map<string, Student>();
    crmDb.getAllStudents().forEach((s) => studentsByAdm.set(s.admission_no, s));
    const leadsById = new Map<string, ExternalLead>();
    outreachCalls.forEach((l) => leadsById.set(l.id, l));

    const rows: TodayLogDisplayRow[] = [];
    todaysRawCalls.forEach((c: CallLog) => {
      const targetName = cleanMentorDisplayText(
        c.lead_id
          ? leadsById.get(c.lead_id)?.name || 'Outreach Contact'
          : studentsByAdm.get(c.student_id)?.user_name || c.student_id
      );
      const studentAdmNo = !c.lead_id ? c.student_id : undefined;

      if (Array.isArray(c.attempts) && c.attempts.length > 0) {
        c.attempts.forEach((att, idx) => {
          const isConn =
            att.call_connected === 'YES' ||
            (!att.call_connected && att.disposition === 'CONNECTED') ||
            (!att.call_connected && c.disposition === 'CONNECTED');
          const spokeReason = att.call_connected
            ? att.call_connected === 'YES'
              ? att.spoke_with || 'Connected'
              : att.not_connected_reason || 'Not connected'
            : formatSpokeWithOrReason({
                ...c,
                disposition: att.disposition || c.disposition,
                spoke_with: att.spoke_with || c.spoke_with,
                not_connected_reason: att.not_connected_reason || c.not_connected_reason,
              });

          rows.push({
            key: `${c.id}-${att.id || idx}`,
            timeIso: att.started_at || c.last_submitted_at || c.call_initiated_at,
            targetName,
            isConnected: isConn,
            resultLabel: isConn ? 'Connected' : 'Not connected',
            spokeOrReason: spokeReason,
            durationSec: Number(att.duration_seconds ?? c.call_duration_sec ?? 0),
            nextDate: att.follow_up_date || (idx === c.attempts!.length - 1 ? c.follow_up_date : undefined),
            studentAdmNo,
          });
        });
      } else {
        const isConn =
          c.call_connected === 'YES' || (!c.call_connected && c.disposition === 'CONNECTED');
        rows.push({
          key: c.id,
          timeIso: c.last_submitted_at || c.call_initiated_at,
          targetName,
          isConnected: isConn,
          resultLabel: isConn ? 'Connected' : 'Not connected',
          spokeOrReason: formatSpokeWithOrReason(c),
          durationSec: Number(c.call_duration_sec || 0),
          nextDate: c.follow_up_date,
          studentAdmNo,
        });
      }
    });

    return rows.sort((a, b) => String(b.timeIso).localeCompare(String(a.timeIso)));
  }, [todaysRawCalls, outreachCalls, dbTick]);

  // Security & Capture Defense (preserved)
  useEffect(() => {
    const wmInterval = setInterval(() => {
      setWatermarkTime(formatISTDateTime(new Date()));
    }, 1000);

    const triggerCaptureDefense = (shortcutLabel: string) => {
      setIsCaptureBlocked(true);
      setShieldMessage(`Capture Attempt Blocked (${shortcutLabel}) - Logged to Admin Audit`);
      if (captureTimeoutRef.current) clearTimeout(captureTimeoutRef.current);
      captureTimeoutRef.current = setTimeout(() => {
        setIsCaptureBlocked(false);
        setShieldMessage('');
      }, 4000);

      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          void navigator.clipboard
            .writeText('NARAYANA PRODIGY CONFIDENTIAL - SCREENSHOT BLOCKED')
            .catch(() => {});
        }
      } catch {}

      setToastType('error');
      setToastMessage(`Security Alert: ${shortcutLabel} blocked and reported.`);
      setTimeout(() => setToastMessage(''), 4000);

      const now = Date.now();
      if (now - lastSecurityLogRef.current > 3000) {
        lastSecurityLogRef.current = now;
        crmDb.reportSecurityAlert(
          currentUser,
          shortcutLabel,
          `Screenshot Attempt by ${currentUser.name} (${shortcutLabel})`
        );
      }
    };

    const handleFocus = () => {
      if (!document.hidden) {
        setIsWindowBlurred(false);
      }
    };
    const handleBlur = () => {
      setIsWindowBlurred(true);
      setShieldMessage('Window Unfocused / External App Detected');
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        setIsWindowBlurred(true);
        setShieldMessage('Tab Switched / Screen Minimized');
      } else {
        setIsWindowBlurred(false);
      }
    };

    const detectAndBlockKey = (e: KeyboardEvent) => {
      const keyLower = (e.key || '').toLowerCase();
      const isPrintScreen =
        e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;
      const isWinShiftS = e.metaKey && e.shiftKey && keyLower === 's';
      const isMacScreenshot = e.metaKey && e.shiftKey && ['3', '4', '5'].includes(keyLower);
      const isCtrlShiftS = e.ctrlKey && e.shiftKey && keyLower === 's';
      const isDevTools =
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(keyLower));
      const isPrintShortcut = (e.ctrlKey || e.metaKey) && keyLower === 'p';

      if (isPrintScreen || isWinShiftS || isMacScreenshot || isCtrlShiftS) {
        e.preventDefault();
        e.stopPropagation();
        const label = isPrintScreen
          ? 'PrintScreen'
          : isWinShiftS
          ? 'Win+Shift+S'
          : isMacScreenshot
          ? `Cmd+Shift+${keyLower}`
          : 'Ctrl+Shift+S';
        triggerCaptureDefense(label);
        return;
      }

      if (isPrintShortcut || isDevTools) {
        e.preventDefault();
        e.stopPropagation();
        triggerCaptureDefense(isPrintShortcut ? 'Print (Ctrl+P)' : 'DevTools Shortcut');
        return;
      }

      if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'a', 'u', 's'].includes(keyLower)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('keydown', detectAndBlockKey, true);
    window.addEventListener('keyup', detectAndBlockKey, true);

    return () => {
      clearInterval(wmInterval);
      if (captureTimeoutRef.current) clearTimeout(captureTimeoutRef.current);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('keydown', detectAndBlockKey, true);
      window.removeEventListener('keyup', detectAndBlockKey, true);
    };
  }, [currentUser.id, currentUser.name]);

  // Keep activeCallMetaRef updated and attach pagehide / beforeunload keepalive for unfinished calls
  useEffect(() => {
    if (activeCallingStudent || activeCallingLead) {
      activeCallMetaRef.current = {
        studentId: activeCallingLead ? activeCallingLead.id : activeCallingStudent!.admission_no,
        leadId: activeCallingLead?.id,
        taskId: activeCallingTask?.id,
        studentName: cleanMentorDisplayText(
          activeCallingLead ? activeCallingLead.name : activeCallingStudent!.user_name
        ),
        batchOrSource: cleanMentorDisplayText(
          activeCallingLead
            ? activeCallingLead.source_list || activeCallingLead.source || 'Outreach Calls'
            : activeCallingStudent!.batch_name || ''
        ),
        contactUsed: activeContactUsed,
        elapsedSeconds,
      };
    } else {
      activeCallMetaRef.current = null;
    }
  }, [
    activeCallingStudent,
    activeCallingLead,
    activeCallingTask,
    activeContactUsed,
    elapsedSeconds,
  ]);

  useEffect(() => {
    const handlePageUnload = () => {
      if (!callResolvedRef.current && activeCallMetaRef.current) {
        callResolvedRef.current = true;
        const meta = activeCallMetaRef.current;
        void crmDb.cancelCallSessionAsync({
          studentId: meta.studentId,
          leadId: meta.leadId,
          taskId: meta.taskId,
          mentorId: currentUser.id,
          mentorName: currentUser.name,
          contactUsed: meta.contactUsed,
          status: 'UNFINISHED',
          openDurationSec: meta.elapsedSeconds,
          studentName: meta.studentName,
          batchOrSource: meta.batchOrSource,
          keepalive: true,
        });
      }
    };

    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);
    return () => {
      window.removeEventListener('pagehide', handlePageUnload);
      window.removeEventListener('beforeunload', handlePageUnload);
    };
  }, [currentUser.id, currentUser.name]);

  const resetFormState = () => {
    setCallConnected('');
    setSpokeWith('');
    setNotConnectedReason('');
    setModalRemark('');
    setModalFollowUpDate('');
    setModalFollowUpTime('10:00');
    setModalError('');
  };

  const handleOpenStudentProfile = (studentAdmNo?: string) => {
    if (!studentAdmNo) return;
    const direct = profileByAdm.get(studentAdmNo);
    if (direct) {
      setProfileModalTarget(direct);
      return;
    }
    const found = crmDb
      .getAllStudents()
      .find((s) => !s.deleted_at && s.admission_no === studentAdmNo);
    if (found) {
      const cov = coverage.coverageByKey[found.admission_no];
      setProfileModalTarget({
        profileKey: cov?.profileKey || `adm:${found.admission_no}`,
        primaryStudent: found,
        admissionNumbers: cov?.admissionNumbers || [found.admission_no],
        batches: [cleanMentorDisplayText(found.batch_name || found.course_name || 'General')],
        courses: [cleanMentorDisplayText(found.course_name || '')].filter(Boolean),
        records: [found],
        thisMonthStatus: cov?.thisMonthStatus || 'pending',
        thisMonthConnectedAt: cov?.thisMonthConnectedAt,
        yearlyConnectedMonths: cov?.yearlyConnectedMonths || 0,
        yearlyConnectedMonthKeys: cov?.yearlyConnectedMonthKeys || [],
      });
    }
  };

  const handleInitiateCall = async (
    student: Student,
    task?: CampaignAssignment,
    contact: 'PRIMARY' | 'ALTERNATE' = 'PRIMARY'
  ) => {
    try {
      const sessionData = await crmDb.startCallSessionFromServer({
        studentId: student.admission_no,
        taskId: task?.id,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        contactUsed: contact,
      });

      callResolvedRef.current = false;
      setShowCancelConfirm(false);
      setActiveCallingLead(null);
      setActiveCallingStudent(student);
      setActiveCallingTask(task || null);
      setUnmaskedPrimary(sessionData.unmaskedPrimary);
      setUnmaskedAlternate(sessionData.unmaskedAlternate);
      setActiveContactUsed(contact);
      setDialLink(sessionData.dialLink);
      setServerInitiatedAt(sessionData.firstInitiatedAt);
      setElapsedSeconds(sessionData.elapsedSeconds);
      resetFormState();

      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      if (window.innerWidth < 768 && sessionData.dialLink) {
        window.location.href = sessionData.dialLink;
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to start call session.', 'error');
    }
  };

  const handleInitiateExternalLeadCall = async (
    lead: ExternalLead,
    contact: 'PRIMARY' | 'ALTERNATE' = 'PRIMARY'
  ) => {
    try {
      const sessionData = await crmDb.startCallSessionFromServer({
        studentId: lead.id,
        leadId: lead.id,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        contactUsed: contact,
      });

      callResolvedRef.current = false;
      setShowCancelConfirm(false);
      setActiveCallingStudent(null);
      setActiveCallingTask(null);
      setActiveCallingLead(lead);
      setUnmaskedPrimary(sessionData.unmaskedPrimary);
      setUnmaskedAlternate(sessionData.unmaskedAlternate);
      setActiveContactUsed(contact);
      setDialLink(sessionData.dialLink);
      setServerInitiatedAt(sessionData.firstInitiatedAt);
      setElapsedSeconds(sessionData.elapsedSeconds);
      resetFormState();

      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      if (window.innerWidth < 768 && sessionData.dialLink) {
        window.location.href = sessionData.dialLink;
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to start outreach call.', 'error');
    }
  };

  // Select First Number or Second Number without resetting timer
  const handleSelectNumber = async (nextContact: 'PRIMARY' | 'ALTERNATE') => {
    if (nextContact === 'ALTERNATE' && !unmaskedAlternate) return;
    setActiveContactUsed(nextContact);
    try {
      const sessionData = await crmDb.startCallSessionFromServer({
        studentId: activeCallingLead ? activeCallingLead.id : activeCallingStudent!.admission_no,
        leadId: activeCallingLead?.id,
        taskId: activeCallingTask?.id,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        contactUsed: nextContact,
      });
      setDialLink(sessionData.dialLink);
    } catch {
      const targetPhone = nextContact === 'ALTERNATE' ? unmaskedAlternate : unmaskedPrimary;
      const clean = String(targetPhone || '').replace(/\D/g, '');
      if (clean) {
        setDialLink(`tel:${crmDb.getSettings().dial_prefix || '+91'}${clean}`);
      }
    }
  };

  const buildPopupDialHref = (rawPhone: string) => {
    const clean = String(rawPhone || '').replace(/\D/g, '');
    if (!clean) return dialLink || '#';
    const prefix = crmDb.getSettings().dial_prefix || '+91';
    return `tel:${prefix}${clean}`;
  };

  const cleanupCallModal = () => {
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    setShowCancelConfirm(false);
    setActiveCallingStudent(null);
    setActiveCallingLead(null);
    setActiveCallingTask(null);
    setUnmaskedPrimary('');
    setUnmaskedAlternate('');
    activeCallMetaRef.current = null;
  };

  const handleConfirmCancelCall = async () => {
    if ((!activeCallingStudent && !activeCallingLead) || cancellingCall) return;
    setCancellingCall(true);
    try {
      callResolvedRef.current = true;
      await crmDb.cancelCallSessionAsync({
        studentId: activeCallingLead ? activeCallingLead.id : activeCallingStudent!.admission_no,
        leadId: activeCallingLead?.id,
        taskId: activeCallingTask?.id,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        contactUsed: activeContactUsed,
        status: 'CANCELLED',
        openDurationSec: elapsedSeconds,
        studentName: cleanMentorDisplayText(
          activeCallingLead ? activeCallingLead.name : activeCallingStudent!.user_name
        ),
        batchOrSource: cleanMentorDisplayText(
          activeCallingLead
            ? activeCallingLead.source_list || activeCallingLead.source || 'Outreach Calls'
            : activeCallingStudent!.batch_name || ''
        ),
      });
      cleanupCallModal();
      showToast('Call cancelled and recorded.');
    } finally {
      setCancellingCall(false);
    }
  };

  const isHighPriorityActiveCall = Boolean(
    activeCallingTask &&
      (activeCallingTask.priority === 'High' || activeCallingTask.priority === 'Urgent')
  );

  // Validation matching Section 5 rules exactly
  const validationErrors = useMemo(() => {
    const missing: string[] = [];
    if (!callConnected) {
      missing.push('Call connected');
    } else if (callConnected === 'YES') {
      if (!spokeWith) missing.push('Spoke with');
    } else if (callConnected === 'NO') {
      if (!notConnectedReason) missing.push('Reason');
    }

    if (!modalRemark.trim()) {
      missing.push('Call remark');
    }

    if (callConnected === 'NO' && !isHighPriorityActiveCall) {
      if (!modalFollowUpDate) {
        missing.push('Retry date');
      } else if (modalFollowUpDate < todayIST) {
        missing.push('Retry date cannot be in the past');
      }
    } else if (callConnected === 'YES' && modalFollowUpDate && modalFollowUpDate < todayIST) {
      missing.push('Follow-up date cannot be in the past');
    }

    return missing;
  }, [
    callConnected,
    spokeWith,
    notConnectedReason,
    modalRemark,
    modalFollowUpDate,
    isHighPriorityActiveCall,
    todayIST,
  ]);

  const canSaveCall = validationErrors.length === 0 && !modalSubmitting;

  const findNextCallCandidate = (excludedKey: string): {
    type: 'STUDENT';
    student: Student;
    task?: CampaignAssignment;
  } | null => {
    // 1. Open Assigned Calls (High Priority first)
    const nextTask = assignedCallsList.find(
      (item) => item.student && item.student.admission_no !== excludedKey
    );
    if (nextTask && nextTask.student) {
      return { type: 'STUDENT', student: nextTask.student, task: nextTask.task };
    }
    // 2. Follow-ups Due (student)
    const nextDue = dueFollowups.find((d) => !d.leadId && d.studentId !== excludedKey);
    if (nextDue) {
      const st = profileByAdm.get(nextDue.studentId)?.primaryStudent;
      if (st) return { type: 'STUDENT', student: st };
    }
    // 3. Pending This Month
    const nextPending = pendingThisMonthProfiles.find(
      (p) => !p.admissionNumbers.includes(excludedKey)
    );
    if (nextPending) {
      return { type: 'STUDENT', student: nextPending.primaryStudent };
    }
    return null;
  };

  const performSaveCall = async (advanceToNext: boolean) => {
    if ((!activeCallingStudent && !activeCallingLead) || !canSaveCall || callSubmitLockRef.current) {
      return;
    }

    const currentTargetKey = activeCallingLead
      ? activeCallingLead.id
      : activeCallingStudent!.admission_no;

    callSubmitLockRef.current = true;
    setModalSubmitting(true);
    setModalError('');

    try {
      await crmDb.submitCallDispositionAsync({
        studentId: currentTargetKey,
        leadId: activeCallingLead?.id,
        taskId: activeCallingTask?.id,
        mentorId: currentUser.id,
        mentorName: currentUser.name,
        campaignId: activeCallingTask?.campaign_id,
        callConnected: callConnected as CallConnectedStatus,
        spokeWith: callConnected === 'YES' ? (spokeWith as SpokeWithTarget) : undefined,
        notConnectedReason:
          callConnected === 'NO' ? (notConnectedReason as NotConnectedReason) : undefined,
        isHighPriority: isHighPriorityActiveCall,
        remark: modalRemark.trim(),
        followUpDate:
          callConnected === 'NO' && isHighPriorityActiveCall
            ? todayIST
            : modalFollowUpDate || undefined,
        followUpTime: modalFollowUpDate || (callConnected === 'NO' && isHighPriorityActiveCall)
          ? modalFollowUpTime || '10:00'
          : undefined,
        callDurationSec: elapsedSeconds,
        initiatedAt: serverInitiatedAt,
        contactUsed: activeContactUsed,
      });

      callResolvedRef.current = true;
      cleanupCallModal();
      showToast('Call record saved.');
      setDbTick((t) => t + 1);

      if (advanceToNext) {
        const nextCandidate = findNextCallCandidate(currentTargetKey);
        if (nextCandidate) {
          await handleInitiateCall(nextCandidate.student, nextCandidate.task, 'PRIMARY');
        } else {
          showToast('No remaining students in the priority queue.');
        }
      }
    } catch (err: any) {
      setModalError(err?.message || 'Unable to save call record.');
    } finally {
      callSubmitLockRef.current = false;
      setModalSubmitting(false);
    }
  };

  const formatTimer = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  // My Students filter counts and filtered list
  const studentFilterCounts = useMemo(() => {
    const counts: Record<StudentFilterId, number> = {
      ALL: coverage.profiles.length,
      PENDING: 0,
      ATTEMPTED: 0,
      CONNECTED: 0,
      LOW_ATTENDANCE: 0,
      MARKS_DECLINING: 0,
    };

    coverage.profiles.forEach((p) => {
      if (p.thisMonthStatus === 'pending') counts.PENDING += 1;
      if (p.thisMonthStatus === 'attempted') counts.ATTEMPTED += 1;
      if (p.thisMonthStatus === 'connected') counts.CONNECTED += 1;
      const acad = studentAcademicsByKey.get(p.profileKey);
      if (
        acad?.attendance.hasAttendance &&
        acad.attendance.overallPct !== null &&
        acad.attendance.overallPct < 75
      ) {
        counts.LOW_ATTENDANCE += 1;
      }
      if (acad?.marks.hasMarks && acad.marks.isDeclining) {
        counts.MARKS_DECLINING += 1;
      }
    });
    return counts;
  }, [coverage, studentAcademicsByKey]);

  const filteredMyStudents = useMemo(() => {
    const q = myStudentsSearch.trim().toLowerCase();
    return coverage.profiles.filter((p) => {
      if (myStudentsFilter === 'PENDING' && p.thisMonthStatus !== 'pending') return false;
      if (myStudentsFilter === 'ATTEMPTED' && p.thisMonthStatus !== 'attempted') return false;
      if (myStudentsFilter === 'CONNECTED' && p.thisMonthStatus !== 'connected') return false;
      const acad = studentAcademicsByKey.get(p.profileKey);
      if (myStudentsFilter === 'LOW_ATTENDANCE') {
        if (
          !acad?.attendance.hasAttendance ||
          acad.attendance.overallPct === null ||
          acad.attendance.overallPct >= 75
        ) {
          return false;
        }
      }
      if (myStudentsFilter === 'MARKS_DECLINING' && !acad?.marks.isDeclining) return false;

      if (q) {
        const hay = `${p.primaryStudent.user_name} ${p.primaryStudent.father_name} ${p.admissionNumbers.join(' ')} ${p.batches.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [coverage, myStudentsFilter, myStudentsSearch, studentAcademicsByKey]);

  const highPriorityCount = useMemo(
    () => assignedCallsList.filter((item) => item.isHighPriority).length,
    [assignedCallsList]
  );

  const coveragePct =
    coverage.totalCount > 0
      ? Math.min(100, Math.round((coverage.connectedCount / coverage.totalCount) * 100))
      : 0;

  const renderCoverageCard = () => (
    <div className="np-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
            Monthly Connect Coverage
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Resets on the 1st of each month. Counts one connected call with Student, Father, or Mother per student.
          </p>
        </div>
        <div className="text-right">
          <div className="text-lg sm:text-xl font-black text-slate-900 tabular-nums">
            {coverage.connectedCount} / {coverage.totalCount} students
          </div>
          <div className="text-[11px] font-semibold text-slate-600">
            {coveragePct}% connected this month
          </div>
        </div>
      </div>

      <div className="np-neu-track h-3 w-full overflow-hidden">
        <div
          className="np-clay-fill h-full transition-all duration-300"
          style={{ width: `${coveragePct}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 font-semibold">
        <span>{coverage.pendingCount} pending this month</span>
        <span>{coverage.workingDaysLeft} working days left (Mon-Sat)</span>
        <span className="np-badge b">
          Suggested for today: {coverage.suggestedDaily} connected {coverage.suggestedDaily === 1 ? 'call' : 'calls'}
        </span>
      </div>
    </div>
  );

  const privacyShieldActive = isWindowBlurred || isCaptureBlocked;

  const activePopupAcademics = useMemo(() => {
    if (!activeCallingStudent) return null;
    const p = profileByAdm.get(activeCallingStudent.admission_no);
    if (p) return studentAcademicsByKey.get(p.profileKey) || null;
    return crmDb.getMentorRealAttendanceAndMarks([activeCallingStudent.admission_no]);
  }, [activeCallingStudent, profileByAdm, studentAcademicsByKey]);

  const profileModalAcademics = useMemo(() => {
    if (!profileModalTarget) return null;
    return (
      studentAcademicsByKey.get(profileModalTarget.profileKey) ||
      crmDb.getMentorRealAttendanceAndMarks(profileModalTarget.admissionNumbers)
    );
  }, [profileModalTarget, studentAcademicsByKey]);

  const profileModalTodaysCalls = useMemo(() => {
    if (!profileModalTarget) return [];
    const admSet = new Set(profileModalTarget.admissionNumbers);
    return todaysLogRows.filter((r) => r.studentAdmNo && admSet.has(r.studentAdmNo));
  }, [profileModalTarget, todaysLogRows]);

  return (
    <>
      {privacyShieldActive && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center select-none"
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
              {isCaptureBlocked ? (
                <ShieldAlert className="w-7 h-7 text-rose-400" />
              ) : (
                <Lock className="w-7 h-7 text-amber-400" />
              )}
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-widest text-amber-400">
                Privacy Shield Active
              </p>
              <h2 className="text-lg font-black mt-1">
                {isCaptureBlocked ? 'Screen Capture Blocked and Logged' : 'Protected Session Hidden'}
              </h2>
              <p className="text-xs text-slate-300 mt-1.5">
                {shieldMessage ||
                  'Student phone numbers and records are shielded whenever you leave this window.'}
              </p>
            </div>
            <div className="text-[11px] font-mono text-slate-400 bg-slate-950/70 rounded-lg py-2 px-3 border border-slate-800">
              {cleanMentorDisplayText(currentUser.name)} · {watermarkTime}
            </div>
            {!isCaptureBlocked && (
              <button
                type="button"
                onClick={() => {
                  setIsWindowBlurred(false);
                  setShieldMessage('');
                }}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg cursor-pointer"
              >
                Resume CRM Window
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={`non-admin-protected print:hidden min-h-screen py-6 px-4 sm:px-6 lg:px-8 space-y-6 select-none relative transition-opacity duration-150 ${
          privacyShieldActive ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        onContextMenu={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onCut={(e) => e.preventDefault()}
      >
        {/* Forensic Watermark */}
        <div
          className="pointer-events-none fixed inset-0 z-30 overflow-hidden opacity-[0.13] select-none flex flex-col justify-evenly items-center"
          aria-hidden="true"
        >
          {[0, 1, 2, 3].map((rowIdx) => (
            <div
              key={rowIdx}
              className="whitespace-nowrap rotate-[-22deg] text-slate-900 font-mono text-sm sm:text-base font-extrabold tracking-wide flex gap-16"
            >
              <span>
                {cleanMentorDisplayText(currentUser.name)} ({currentUser.id}) · {watermarkTime} · NARAYANA CONFIDENTIAL
              </span>
              <span>
                {cleanMentorDisplayText(currentUser.name)} ({currentUser.id}) · {watermarkTime} · SCREEN CAPTURE TRACEABLE
              </span>
            </div>
          ))}
        </div>

        {/* Toast Notification */}
        {toastMessage && (
          <div
            className={`np-liquid-popover fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl flex items-center gap-2.5 text-xs font-semibold ${
              toastType === 'error' ? 'border-rose-300/60 text-rose-800' : 'text-slate-900'
            }`}
          >
            {toastType === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-500" />
            ) : (
              <Check className="w-4 h-4 text-emerald-500" />
            )}
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Section 1: 5 Navigation Tabs */}
        <div className="np-liquid-tab-bar flex items-center gap-1.5 overflow-x-auto p-1.5 text-xs">
          {[
            {
              id: 'todays-priorities' as const,
              label: "Today's Priorities",
              count: assignedCallsList.length + dueFollowups.length,
              icon: BarChart3,
            },
            {
              id: 'my-students' as const,
              label: 'My Students',
              count: coverage.totalCount,
              icon: UserCheck,
            },
            {
              id: 'assigned-calls' as const,
              label: 'Assigned Calls',
              count: assignedCallsList.length,
              icon: PhoneCall,
            },
            {
              id: 'outreach-calls' as const,
              label: 'Outreach Calls',
              count: outreachCalls.length,
              icon: Briefcase,
            },
            {
              id: 'todays-call-log' as const,
              label: "Today's Call Log",
              count: todaysLogRows.length,
              icon: History,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                  isActive ? 'np-liquid-tab-on' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: TODAY'S PRIORITIES */}
        {activeTab === 'todays-priorities' && (
          <div className="space-y-5">
            {renderCoverageCard()}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="np-tile np-tile-risk p-4">
                <div className="text-[10px] font-bold uppercase text-slate-500">High Priority</div>
                <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">{highPriorityCount}</div>
                <div className="text-[11px] text-slate-600">Must be completed today</div>
              </div>
              <div className="np-tile np-tile-hot p-4">
                <div className="text-[10px] font-bold uppercase text-slate-500">Follow-ups Due</div>
                <div className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">{dueFollowups.length}</div>
                <div className="text-[11px] text-slate-600">Due today or overdue</div>
              </div>
              <div className="np-tile p-4">
                <div className="text-[10px] font-bold uppercase text-slate-500">Assigned Calls</div>
                <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{assignedCallsList.length}</div>
                <div className="text-[11px] text-slate-600">Open tasks in queue</div>
              </div>
              <div className="np-tile p-4">
                <div className="text-[10px] font-bold uppercase text-slate-500">Calls Logged Today</div>
                <div className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">{todaysLogRows.length}</div>
                <div className="text-[11px] text-slate-600">{todayIST} (IST)</div>
              </div>
            </div>

            {/* 1. Assigned Calls */}
            <div className="np-glass-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">1. Assigned Calls</h3>
                  <p className="text-[11px] text-slate-600">High Priority calls appear first</p>
                </div>
                <span className="np-badge b">{assignedCallsList.length} open</span>
              </div>
              <div className="np-table-solid overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-4">Priority</th>
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Batch</th>
                      <th className="py-2.5 px-4">Purpose</th>
                      <th className="py-2.5 px-4">Assigned Date</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {assignedCallsList.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          No open assigned calls.
                        </td>
                      </tr>
                    ) : (
                      assignedCallsList.map((item) => (
                        <tr key={item.task.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {item.isHighPriority ? (
                              <span className="np-badge r">High · Today</span>
                            ) : (
                              <span className="np-badge v">Normal</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => handleOpenStudentProfile(item.task.student_id)}
                              className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                            >
                              {item.studentName}
                            </button>
                            <div className="text-[10px] font-mono text-slate-500">
                              Adm #{item.task.student_id}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">{item.batchName}</td>
                          <td className="py-2.5 px-4 text-slate-800">{item.purpose}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-600">{item.assignedDate}</td>
                          <td className="py-2.5 px-4">
                            <span className={`np-badge ${item.isCarryover ? 'y' : 'b'}`}>
                              {item.statusLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {item.student && (
                              <button
                                type="button"
                                onClick={() => handleInitiateCall(item.student!, item.task, 'PRIMARY')}
                                className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Phone className="w-3 h-3" />
                                <span>Call</span>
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

            {/* 2. Follow-ups Due */}
            <div className="np-glass-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">2. Follow-ups Due</h3>
                  <p className="text-[11px] text-slate-600">Scheduled callbacks due today or marked overdue</p>
                </div>
                <span className="np-badge y">{dueFollowups.length} due</span>
              </div>
              <div className="np-table-solid overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-4">Name</th>
                      <th className="py-2.5 px-4">Batch / Source</th>
                      <th className="py-2.5 px-4">Due</th>
                      <th className="py-2.5 px-4">Time</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dueFollowups.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No follow-ups due right now.
                        </td>
                      </tr>
                    ) : (
                      dueFollowups.map((item) => {
                        const studentObj = !item.leadId
                          ? profileByAdm.get(item.studentId)?.primaryStudent
                          : undefined;
                        const leadObj = item.leadId
                          ? outreachCalls.find((l) => l.id === item.leadId)
                          : undefined;
                        return (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4">
                              {!item.leadId ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenStudentProfile(item.studentId)}
                                  className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                                >
                                  {item.targetName}
                                </button>
                              ) : (
                                <span className="font-bold text-slate-900">{item.targetName}</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">{item.batchOrSource}</td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              {item.isOverdue ? (
                                <span className="np-badge r">
                                  Overdue · {formatShortISTDateLabel(item.followUpDate)}
                                </span>
                              ) : (
                                <span className="np-badge b">Today</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-600">{item.followUpTime}</td>
                            <td className="py-2.5 px-4 text-right">
                              {studentObj ? (
                                <button
                                  type="button"
                                  onClick={() => handleInitiateCall(studentObj, undefined, 'PRIMARY')}
                                  className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Phone className="w-3 h-3" />
                                  <span>Call</span>
                                </button>
                              ) : leadObj ? (
                                <button
                                  type="button"
                                  onClick={() => handleInitiateExternalLeadCall(leadObj, 'PRIMARY')}
                                  className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Phone className="w-3 h-3" />
                                  <span>Call</span>
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 3. Monthly Connect - Pending */}
            <div className="np-glass-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    3. Monthly Connect - Pending
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Students without a valid connected call this month
                  </p>
                </div>
                <span className="np-badge v">{pendingThisMonthProfiles.length} pending</span>
              </div>
              <div className="np-table-solid overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Batches</th>
                      <th className="py-2.5 px-4">This Month</th>
                      <th className="py-2.5 px-4">Yearly Connects</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {pendingThisMonthProfiles.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          All students have been connected this month.
                        </td>
                      </tr>
                    ) : (
                      pendingThisMonthProfiles.slice(0, 60).map((p) => (
                        <tr key={p.profileKey} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => setProfileModalTarget(p)}
                              className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                            >
                              {cleanMentorDisplayText(p.primaryStudent.user_name)}
                            </button>
                            <div className="text-[10px] font-mono text-slate-500">
                              Adm #{p.admissionNumbers.join(', #')}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex flex-wrap gap-1">
                              {p.batches.map((b) => (
                                <span key={b} className="np-badge y text-[10px]">
                                  {b}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            {p.thisMonthStatus === 'attempted' ? (
                              <span className="np-badge y">Attempted</span>
                            ) : (
                              <span className="np-badge v">Pending</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-800">
                            {p.yearlyConnectedMonths} / {YEARLY_CONNECT_TARGET_MONTHS}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleInitiateCall(p.primaryStudent, undefined, 'PRIMARY')}
                              className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Phone className="w-3 h-3" />
                              <span>Call</span>
                            </button>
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

        {/* TAB 2: MY STUDENTS */}
        {activeTab === 'my-students' && (
          <div className="space-y-5">
            {renderCoverageCard()}

            <div className="np-glass-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'All' },
                      { id: 'PENDING', label: 'Pending This Month' },
                      { id: 'ATTEMPTED', label: 'Attempted - Not Connected' },
                      { id: 'CONNECTED', label: 'Connected' },
                      { id: 'LOW_ATTENDANCE', label: 'Low Attendance (<75%)' },
                      { id: 'MARKS_DECLINING', label: 'Marks Declining' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMyStudentsFilter(f.id)}
                      className={`np-chip ${
                        myStudentsFilter === f.id ? 'on' : ''
                      } px-3 py-1.5 text-xs font-bold cursor-pointer`}
                    >
                      {f.label} ({studentFilterCounts[f.id]})
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-auto sm:min-w-[260px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={myStudentsSearch}
                    onChange={(e) => setMyStudentsSearch(e.target.value)}
                    placeholder="Search name, father name or admission no."
                    className="np-neu w-full pl-8 pr-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="np-table-solid overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-4">Student &amp; Admission No.</th>
                      <th className="py-2.5 px-4">Father Name</th>
                      <th className="py-2.5 px-4">Batches</th>
                      <th className="py-2.5 px-4">Attendance</th>
                      <th className="py-2.5 px-4">Latest Test</th>
                      <th className="py-2.5 px-4">This Month</th>
                      <th className="py-2.5 px-4">Yearly Connects</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredMyStudents.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          No students match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredMyStudents.map((p) => {
                        const acad = studentAcademicsByKey.get(p.profileKey);
                        const attText =
                          acad?.attendance.hasAttendance && acad.attendance.overallPct !== null
                            ? `${acad.attendance.overallPct}%`
                            : 'Not available';
                        const isLowAtt =
                          acad?.attendance.hasAttendance &&
                          acad.attendance.overallPct !== null &&
                          acad.attendance.overallPct < 75;
                        const testText =
                          acad?.marks.hasMarks && acad.marks.latestAvgPct !== null
                            ? `${acad.marks.latestAvgPct}%`
                            : 'Not available';
                        return (
                          <tr key={p.profileKey} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => setProfileModalTarget(p)}
                                className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                              >
                                {cleanMentorDisplayText(p.primaryStudent.user_name)}
                              </button>
                              <div className="text-[10px] font-mono text-slate-500">
                                Adm #{p.admissionNumbers.join(', #')}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">
                              {cleanMentorDisplayText(p.primaryStudent.father_name) || 'Not available'}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="flex flex-wrap gap-1">
                                {p.batches.map((b) => (
                                  <span key={b} className="np-badge y text-[10px]">
                                    {b}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 font-mono">
                              {isLowAtt ? (
                                <span className="np-badge r">{attText}</span>
                              ) : (
                                <span className="text-slate-700">{attText}</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono">
                              {acad?.marks.isDeclining ? (
                                <span className="np-badge r">{testText} (Declining)</span>
                              ) : (
                                <span className="text-slate-700">{testText}</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              {p.thisMonthStatus === 'connected' ? (
                                <span className="np-badge g">Connected</span>
                              ) : p.thisMonthStatus === 'attempted' ? (
                                <span className="np-badge y">Attempted</span>
                              ) : (
                                <span className="np-badge v">Pending</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono font-bold text-slate-800">
                              {p.yearlyConnectedMonths} / {YEARLY_CONNECT_TARGET_MONTHS}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => handleInitiateCall(p.primaryStudent, undefined, 'PRIMARY')}
                                className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Phone className="w-3 h-3" />
                                <span>Call</span>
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

        {/* TAB 3: ASSIGNED CALLS */}
        {activeTab === 'assigned-calls' && (
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Assigned Calls
                </h2>
                <p className="text-xs text-slate-600">
                  Calls assigned by admin. High Priority calls appear first. Normal unfinished calls carry forward to the next day.
                </p>
              </div>
              <span className="np-badge b">{assignedCallsList.length} open</span>
            </div>
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                    <th className="py-2.5 px-4">Priority</th>
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Batch</th>
                    <th className="py-2.5 px-4">Purpose</th>
                    <th className="py-2.5 px-4">Assigned Date</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {assignedCallsList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No open assigned calls.
                      </td>
                    </tr>
                  ) : (
                    assignedCallsList.map((item) => (
                      <tr key={item.task.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {item.isHighPriority ? (
                            <span className="np-badge r">High · Today</span>
                          ) : (
                            <span className="np-badge v">Normal</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => handleOpenStudentProfile(item.task.student_id)}
                            className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                          >
                            {item.studentName}
                          </button>
                          <div className="text-[10px] font-mono text-slate-500">
                            Adm #{item.task.student_id}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{item.batchName}</td>
                        <td className="py-2.5 px-4 text-slate-800">{item.purpose}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{item.assignedDate}</td>
                        <td className="py-2.5 px-4">
                          <span className={`np-badge ${item.isCarryover ? 'y' : 'b'}`}>
                            {item.statusLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {item.student && (
                            <button
                              type="button"
                              onClick={() => handleInitiateCall(item.student!, item.task, 'PRIMARY')}
                              className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Phone className="w-3 h-3" />
                              <span>Call</span>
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
        )}

        {/* TAB 4: OUTREACH CALLS */}
        {activeTab === 'outreach-calls' && (
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Outreach Calls
                </h2>
                <p className="text-xs text-slate-600">
                  Contacts from campaigns, school activities, and other uploaded lists
                </p>
              </div>
              <span className="np-badge b">{outreachCalls.length} assigned</span>
            </div>
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                    <th className="py-2.5 px-4">Name</th>
                    <th className="py-2.5 px-4">Source</th>
                    <th className="py-2.5 px-4">City / School</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {outreachCalls.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No outreach contacts assigned to you.
                      </td>
                    </tr>
                  ) : (
                    outreachCalls.map((lead) => (
                      <tr key={lead.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-bold text-slate-900">{lead.name}</td>
                        <td className="py-2.5 px-4">
                          <span className="np-badge b">{lead.source}</span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          {[lead.city, lead.school].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`np-badge ${
                              lead.status === 'CONVERTED'
                                ? 'g'
                                : lead.status === 'CONTACTED'
                                ? 'y'
                                : 'v'
                            }`}
                          >
                            {lead.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleInitiateExternalLeadCall(lead, 'PRIMARY')}
                            className="np-clay px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Phone className="w-3 h-3" />
                            <span>Call</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 5: TODAY'S CALL LOG */}
        {activeTab === 'todays-call-log' && (
          <div className="np-glass-card rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Today's Call Log
                </h2>
                <p className="text-xs text-slate-600">
                  Shows only your calls dated today ({todayIST}, Asia/Kolkata). Resets at midnight IST.
                </p>
              </div>
              <span className="np-badge b">{todaysLogRows.length} today</span>
            </div>
            <div className="np-table-solid overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                    <th className="py-2.5 px-4">Time</th>
                    <th className="py-2.5 px-4">Name</th>
                    <th className="py-2.5 px-4">Result</th>
                    <th className="py-2.5 px-4">Spoke With / Reason</th>
                    <th className="py-2.5 px-4">Duration</th>
                    <th className="py-2.5 px-4">Next Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {todaysLogRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No calls logged today yet.
                      </td>
                    </tr>
                  ) : (
                    todaysLogRows.map((row) => (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {formatISTTimeOnly(row.timeIso)}
                        </td>
                        <td className="py-2.5 px-4">
                          {row.studentAdmNo ? (
                            <button
                              type="button"
                              onClick={() => handleOpenStudentProfile(row.studentAdmNo)}
                              className="font-bold text-indigo-700 hover:underline text-left cursor-pointer"
                            >
                              {row.targetName}
                            </button>
                          ) : (
                            <span className="font-bold text-slate-900">{row.targetName}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <span className={`np-badge ${row.isConnected ? 'g' : 'r'}`}>
                            {row.resultLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">{row.spokeOrReason}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">
                          {row.durationSec}s
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">
                          {row.nextDate ? formatShortISTDateLabel(row.nextDate) : '—'}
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

      {/* CALL POPUP MODAL */}
      <SpatialModal
        isOpen={Boolean(activeCallingStudent || activeCallingLead)}
        onClose={() => {
          if (!modalSubmitting) setShowCancelConfirm(true);
        }}
        maxWidthClass="max-w-xl"
        zIndexClass="z-50"
        subtitle={
          activeCallingLead
            ? `Outreach Call · ${cleanMentorDisplayText(activeCallingLead.source || 'List')}`
            : `Student Call · Adm #${activeCallingStudent?.admission_no || ''}`
        }
        title={
          <div className="flex items-center justify-between gap-3">
            <span className="truncate">
              {cleanMentorDisplayText(
                activeCallingLead ? activeCallingLead.name : activeCallingStudent?.user_name
              )}
            </span>
            <span className="np-badge b font-mono shrink-0 inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {formatTimer(elapsedSeconds)}
            </span>
          </div>
        }
      >
        {(activeCallingStudent || activeCallingLead) && (
          <div className="space-y-4 text-xs text-white">
            {/* Number Box (Unmasked ONLY inside Call Popup; shows both numbers if 2 exist, else 1) */}
            <div className="np-spatial-inner-card p-3.5 space-y-3">
              <div className={`grid gap-3 ${unmaskedAlternate ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                <div
                  className={`p-2.5 rounded-xl border ${
                    activeContactUsed === 'PRIMARY'
                      ? 'border-white/35 bg-white/10'
                      : 'border-white/15 bg-white/5'
                  } flex items-center justify-between gap-2`}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-[#cdd7ff]/80">
                      First Number
                    </div>
                    <div className="text-base sm:text-lg font-mono font-black tracking-wide text-white mt-0.5 break-all">
                      {unmaskedPrimary}
                    </div>
                  </div>
                  {unmaskedPrimary && (
                    <a
                      href={buildPopupDialHref(unmaskedPrimary)}
                      onClick={() => void handleSelectNumber('PRIMARY')}
                      className="np-clay px-3 py-1.5 font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Dial</span>
                    </a>
                  )}
                </div>

                {unmaskedAlternate && (
                  <div
                    className={`p-2.5 rounded-xl border ${
                      activeContactUsed === 'ALTERNATE'
                        ? 'border-white/35 bg-white/10'
                        : 'border-white/15 bg-white/5'
                    } flex items-center justify-between gap-2`}
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase text-[#cdd7ff]/80">
                        Second Number
                      </div>
                      <div className="text-base sm:text-lg font-mono font-black tracking-wide text-white mt-0.5 break-all">
                        {unmaskedAlternate}
                      </div>
                    </div>
                    <a
                      href={buildPopupDialHref(unmaskedAlternate)}
                      onClick={() => void handleSelectNumber('ALTERNATE')}
                      className="np-clay px-3 py-1.5 font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Dial</span>
                    </a>
                  </div>
                )}
              </div>

              {activeCallingStudent && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleOpenStudentProfile(activeCallingStudent.admission_no)}
                    className="px-3 py-1.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
                  >
                    Full Profile
                  </button>
                </div>
              )}
            </div>

            {/* Real Academic Summary Strip (Never shows sample data) */}
            {activeCallingStudent && activePopupAcademics && (
              <div className="np-spatial-inner-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#cdd7ff]">
                <span>
                  Batch:{' '}
                  <strong className="text-white">
                    {cleanMentorDisplayText(activeCallingStudent.batch_name)}
                  </strong>
                </span>
                <span>
                  Attendance:{' '}
                  <strong className="text-white">
                    {activePopupAcademics.attendance.hasAttendance &&
                    activePopupAcademics.attendance.overallPct !== null
                      ? `${activePopupAcademics.attendance.overallPct}%`
                      : 'Not available'}
                  </strong>
                </span>
                <span>
                  Latest test:{' '}
                  <strong className="text-white">
                    {activePopupAcademics.marks.hasMarks &&
                    activePopupAcademics.marks.latestAvgPct !== null
                      ? `${activePopupAcademics.marks.latestAvgPct}%`
                      : 'Not available'}
                  </strong>
                </span>
              </div>
            )}

            {/* Structured Call Fields in Exact Section 5 Order */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void performSaveCall(false);
              }}
              className="space-y-3"
            >
              {/* 1. Call connected? */}
              <div>
                <label className="block text-[#cdd7ff] font-bold mb-1">
                  1. Call connected? *
                </label>
                <select
                  value={callConnected}
                  onChange={(e) => {
                    const next = e.target.value as '' | CallConnectedStatus;
                    setCallConnected(next);
                    if (next === 'YES') {
                      setNotConnectedReason('');
                    } else if (next === 'NO') {
                      setSpokeWith('');
                      if (isHighPriorityActiveCall) {
                        setModalFollowUpDate('');
                      }
                    } else {
                      setSpokeWith('');
                      setNotConnectedReason('');
                    }
                  }}
                  className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-bold"
                >
                  <option value="">Select</option>
                  <option value="YES">Yes, connected</option>
                  <option value="NO">No, not connected</option>
                </select>
              </div>

              {/* 2. Conditional Spoke with OR Reason */}
              {callConnected === 'YES' && (
                <div>
                  <label className="block text-[#cdd7ff] font-bold mb-1">
                    2. Spoke with *
                  </label>
                  <select
                    value={spokeWith}
                    onChange={(e) => setSpokeWith(e.target.value as '' | SpokeWithTarget)}
                    className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-bold"
                  >
                    <option value="">Select</option>
                    <option value="Student">Student</option>
                    <option value="Father">Father</option>
                    <option value="Mother">Mother</option>
                  </select>
                </div>
              )}

              {callConnected === 'NO' && (
                <div>
                  <label className="block text-[#cdd7ff] font-bold mb-1">
                    2. Reason *
                  </label>
                  <select
                    value={notConnectedReason}
                    onChange={(e) =>
                      setNotConnectedReason(e.target.value as '' | NotConnectedReason)
                    }
                    className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-bold"
                  >
                    <option value="">Select</option>
                    {NOT_CONNECTED_REASONS.map((reason) => (
                      <option key={reason} value={reason}>
                        {reason}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 3. Call remark (typed by mentor, no quick suggestion chips) */}
              <div>
                <label className="block text-[#cdd7ff] font-bold mb-1">
                  3. Call remark *
                </label>
                <textarea
                  rows={3}
                  value={modalRemark}
                  onChange={(e) => setModalRemark(e.target.value)}
                  placeholder="Enter exact details discussed on this call."
                  className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-medium"
                />
              </div>

              {/* 4. Date and Time */}
              {callConnected === 'NO' && isHighPriorityActiveCall ? (
                <div className="np-spatial-inner-card p-3 flex items-center justify-between gap-2">
                  <span className="np-badge r">High priority: call again today</span>
                  <span className="text-[11px] text-[#cdd7ff]">
                    Retry stays due today ({todayIST}).
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#cdd7ff] font-bold mb-1">
                      {callConnected === 'NO'
                        ? '4. Retry date *'
                        : '4. Follow-up date (optional)'}
                    </label>
                    <input
                      type="date"
                      min={todayIST}
                      value={modalFollowUpDate}
                      onChange={(e) => setModalFollowUpDate(e.target.value)}
                      className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[#cdd7ff] font-bold mb-1">Time</label>
                    <input
                      type="time"
                      value={modalFollowUpTime}
                      onChange={(e) => setModalFollowUpTime(e.target.value)}
                      className="w-full p-2.5 rounded-xl bg-white text-slate-900 font-mono font-bold"
                    />
                  </div>
                </div>
              )}

              {validationErrors.length > 0 && (
                <div className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
                  Required: {validationErrors.join(', ')}
                </div>
              )}

              {modalError && (
                <div className="text-[11px] text-rose-200 bg-rose-500/15 border border-rose-400/40 rounded-xl px-3 py-2">
                  {modalError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/15">
                <button
                  type="button"
                  disabled={modalSubmitting}
                  onClick={() => setShowCancelConfirm(true)}
                  className="px-3.5 py-2 rounded-xl border border-rose-300/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 font-bold cursor-pointer"
                >
                  Cancel Call
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canSaveCall}
                    onClick={() => void performSaveCall(true)}
                    className="px-4 py-2 rounded-xl border border-white/30 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    Save &amp; Next Student
                  </button>
                  <button
                    type="submit"
                    disabled={!canSaveCall}
                    className="np-clay px-5 py-2 font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {modalSubmitting ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </SpatialModal>

      {/* CANCEL CALL CONFIRMATION MODAL */}
      <SpatialModal
        isOpen={showCancelConfirm}
        onClose={() => setShowCancelConfirm(false)}
        maxWidthClass="max-w-sm"
        zIndexClass="z-[70]"
        subtitle="Confirm Action"
        title="Cancel Started Call"
      >
        <div className="space-y-4 text-xs text-white">
          <p className="text-[#cdd7ff] leading-relaxed">
            This started call will be recorded as cancelled with its open duration and will not count as a completed call. Do you want to cancel it?
          </p>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/15">
            <button
              type="button"
              onClick={() => setShowCancelConfirm(false)}
              className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
            >
              Keep Open
            </button>
            <button
              type="button"
              disabled={cancellingCall}
              onClick={() => void handleConfirmCancelCall()}
              className="np-clay-rose px-4 py-2 font-bold cursor-pointer disabled:opacity-60"
            >
              {cancellingCall ? 'Cancelling...' : 'Confirm Cancel'}
            </button>
          </div>
        </div>
      </SpatialModal>

      {/* STUDENT PROFILE MODAL (Strictly excludes past remarks, quality flags, and admission estimates) */}
      <SpatialModal
        isOpen={Boolean(profileModalTarget)}
        onClose={() => setProfileModalTarget(null)}
        maxWidthClass="max-w-3xl"
        zIndexClass="z-[60]"
        subtitle={
          profileModalTarget
            ? `Student Profile · Adm #${profileModalTarget.admissionNumbers.join(', #')}`
            : ''
        }
        title={
          profileModalTarget
            ? cleanMentorDisplayText(profileModalTarget.primaryStudent.user_name)
            : ''
        }
      >
        {profileModalTarget && profileModalAcademics && (
          <div className="space-y-4 text-xs text-white">
            {/* Details (Phone numbers strictly hidden outside Calling Popup for Mentors) */}
            <div className="np-spatial-inner-card grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5">
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">Name</span>
                <span className="font-bold text-white">
                  {cleanMentorDisplayText(profileModalTarget.primaryStudent.user_name)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">Father Name</span>
                <span className="font-bold text-white">
                  {cleanMentorDisplayText(profileModalTarget.primaryStudent.father_name) ||
                    'Not available'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">Class</span>
                <span className="font-bold text-white">
                  {cleanMentorDisplayText(profileModalTarget.primaryStudent.course_class) ||
                    'Not available'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">Batches</span>
                <span className="font-bold text-white">
                  {profileModalTarget.batches.join(', ') || 'Not available'}
                </span>
              </div>
            </div>

            {/* Attendance */}
            <div className="np-spatial-inner-card p-3.5 space-y-2">
              <div className="font-extrabold text-white">Attendance</div>
              {!profileModalAcademics.attendance.hasAttendance ? (
                <div className="text-[#cdd7ff]">Not available</div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">
                        This Month
                      </span>
                      <span className="font-mono font-bold text-white">
                        {profileModalAcademics.attendance.thisMonthPct !== null
                          ? `${profileModalAcademics.attendance.thisMonthPct}%`
                          : 'Not available'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">Overall</span>
                      <span className="font-mono font-bold text-white">
                        {profileModalAcademics.attendance.overallPct !== null
                          ? `${profileModalAcademics.attendance.overallPct}% (${profileModalAcademics.attendance.presentClasses}/${profileModalAcademics.attendance.totalClasses})`
                          : 'Not available'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#cdd7ff]/70 block uppercase">
                        Absent Classes
                      </span>
                      <span className="font-mono font-bold text-white">
                        {profileModalAcademics.attendance.absentDates.length}
                      </span>
                    </div>
                  </div>
                  {profileModalAcademics.attendance.absentDates.length > 0 && (
                    <div>
                      <div className="text-[10px] text-[#cdd7ff]/80 uppercase mb-1">
                        Absent Dates
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {profileModalAcademics.attendance.absentDates.slice(0, 12).map((a, idx) => (
                          <span key={idx} className="np-badge r font-mono text-[10px]">
                            {a.date} ({a.subject})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Marks */}
            <div className="np-spatial-inner-card p-3.5 space-y-2">
              <div className="font-extrabold text-white">Marks (Test-Wise and Subject-Wise)</div>
              {!profileModalAcademics.marks.hasMarks ? (
                <div className="text-[#cdd7ff]">Not available</div>
              ) : (
                <div className="space-y-2.5">
                  {profileModalAcademics.marks.tests.map((test) => (
                    <div
                      key={test.examId}
                      className="rounded-xl bg-white/5 border border-white/10 p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-white">
                          {test.examName}{' '}
                          <span className="font-mono text-[11px] text-[#cdd7ff]">
                            ({test.examDate})
                          </span>
                        </span>
                        <div className="flex items-center gap-2 font-mono">
                          <span className="np-badge b">{test.avgPct}%</span>
                          {test.changeFromPrev !== null && (
                            <span
                              className={`np-badge ${test.changeFromPrev >= 0 ? 'g' : 'r'}`}
                            >
                              {test.changeFromPrev >= 0 ? `+${test.changeFromPrev}%` : `${test.changeFromPrev}%`}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        {test.subjects.map((sub) => (
                          <div
                            key={sub.subject}
                            className="rounded-lg bg-slate-950/50 px-2 py-1 border border-white/10"
                          >
                            <div className="text-[#cdd7ff] truncate">{sub.subject}</div>
                            <div className="font-mono font-bold text-white">
                              {sub.status === 'Absent'
                                ? 'Absent'
                                : `${sub.obtainedMarks}/${sub.maxMarks}${
                                    sub.pct !== null ? ` (${sub.pct}%)` : ''
                                  }`}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Contact Summary */}
            <div className="np-spatial-inner-card p-3.5 space-y-2">
              <div className="font-extrabold text-white">Contact Summary</div>
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  This month:{' '}
                  <strong className="text-white uppercase">
                    {profileModalTarget.thisMonthStatus}
                  </strong>
                </span>
                <span>
                  Yearly connects:{' '}
                  <strong className="font-mono text-white">
                    {profileModalTarget.yearlyConnectedMonths} / {YEARLY_CONNECT_TARGET_MONTHS}
                  </strong>
                </span>
              </div>
              {profileModalTodaysCalls.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1">
                  <div className="text-[10px] text-[#cdd7ff]/80 uppercase">
                    Today's Calls ({todayIST})
                  </div>
                  {profileModalTodaysCalls.map((row) => (
                    <div
                      key={row.key}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white/5 px-2.5 py-1.5 rounded-lg"
                    >
                      <span className="font-mono text-[#cdd7ff]">
                        {formatISTTimeOnly(row.timeIso)}
                      </span>
                      <span className="font-bold text-white">{row.resultLabel}</span>
                      <span className="text-[#cdd7ff]">{row.spokeOrReason}</span>
                      <span className="font-mono text-[#cdd7ff]">{row.durationSec}s</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SpatialModal>
    </>
  );
};
