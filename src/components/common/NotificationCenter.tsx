import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Clock,
  Send,
  X,
  AlertCircle,
  Loader2,
  ShieldCheck,
  PhoneCall,
} from 'lucide-react';
import { CrmNotification, User } from '../../types/crm';
import { crmDb } from '../../services/db';
import { formatISTDateTime } from '../../services/antiCheat';
import { SpatialModal } from './SpatialModal';

export interface ManualReminderRequest {
  ts: number;
  mentorId?: string;
  reminderKind?: 'PENDING' | 'CALLBACK';
  studentId?: string;
  studentName?: string;
  entityType?: 'ASSIGNMENT' | 'CALLBACK' | 'GENERAL';
  entityId?: string;
  batchOrSource?: string;
  dueAt?: string;
}

interface NotificationCenterProps {
  currentUser: User;
  manualRequest?: ManualReminderRequest | null;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  currentUser,
  manualRequest,
}) => {
  const isAdmin = currentUser.role === 'SUPER_ADMIN';
  const [isOpen, setIsOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<'ALL' | 'UNREAD'>('ALL');
  const [notifications, setNotifications] = useState<CrmNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [actionError, setActionError] = useState<string>('');
  const [actionSuccess, setActionSuccess] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  // Manual Reminder Modal State (Super Admin only)
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [mentors, setMentors] = useState<User[]>([]);
  const [targetMentorId, setTargetMentorId] = useState<string>('');
  const [reminderKind, setReminderKind] = useState<'PENDING' | 'CALLBACK'>('PENDING');
  const [reminderTitle, setReminderTitle] = useState<string>('');
  const [reminderMessage, setReminderMessage] = useState<string>('');
  const [reminderContext, setReminderContext] = useState<{
    studentId?: string;
    studentName?: string;
    entityType?: 'ASSIGNMENT' | 'CALLBACK' | 'GENERAL';
    entityId?: string;
    batchOrSource?: string;
    dueAt?: string;
  }>({});
  const [confirmStep, setConfirmStep] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);

  const syncNotifications = () => {
    const scopeMentorId = isAdmin ? undefined : currentUser.id;
    const list = crmDb.getNotifications(scopeMentorId);
    setNotifications(list);
    setUnreadCount(crmDb.getUnreadNotificationCount(scopeMentorId));
    if (isAdmin) {
      setMentors(crmDb.getMentors());
    }
  };

  useEffect(() => {
    syncNotifications();
    const unsub = crmDb.subscribe(() => {
      syncNotifications();
    });
    return unsub;
  }, [currentUser.id, isAdmin]);

  // Close popover on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        isOpen &&
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Open Manual Reminder Modal when triggered externally (e.g., from Call Back table)
  useEffect(() => {
    if (!isAdmin || !manualRequest) return;
    const kind = manualRequest.reminderKind || 'CALLBACK';
    const targetId = manualRequest.mentorId || mentors[0]?.id || '';
    const studentLabel = manualRequest.studentName || 'assigned student';
    setTargetMentorId(targetId);
    setReminderKind(kind);
    setReminderContext({
      studentId: manualRequest.studentId,
      studentName: manualRequest.studentName,
      entityType: manualRequest.entityType || (kind === 'CALLBACK' ? 'CALLBACK' : 'ASSIGNMENT'),
      entityId: manualRequest.entityId,
      batchOrSource: manualRequest.batchOrSource,
      dueAt: manualRequest.dueAt,
    });
    if (kind === 'CALLBACK') {
      setReminderTitle(`Callback Follow-Up Reminder: ${studentLabel}`);
      setReminderMessage(
        `Please complete the scheduled callback for ${studentLabel}${
          manualRequest.dueAt ? ` (scheduled ${manualRequest.dueAt})` : ''
        } and update remarks in the CRM.`
      );
    } else {
      setReminderTitle(`Pending Call Reminder`);
      setReminderMessage(
        `Please follow up on your open pending calling tasks and submit dispositions in the CRM.`
      );
    }
    setConfirmStep(false);
    setActionError('');
    setIsManualModalOpen(true);
  }, [manualRequest?.ts]);

  const openBlankManualReminder = () => {
    const activeMentors = crmDb.getMentors();
    setMentors(activeMentors);
    setTargetMentorId(activeMentors[0]?.id || 'ALL_PENDING');
    setReminderKind('PENDING');
    setReminderContext({ entityType: 'GENERAL' });
    setReminderTitle('Pending Call Follow-up Reminder');
    setReminderMessage(
      'You have pending assigned calls awaiting completion. Please review your Assigned Calls queue and log dispositions in the CRM.'
    );
    setConfirmStep(false);
    setActionError('');
    setIsManualModalOpen(true);
    setIsOpen(false);
  };

  const handleMarkRead = async (id: string) => {
    setActionError('');
    setBusyId(id);
    try {
      await crmDb.markNotificationReadAsync(id);
      syncNotifications();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to mark notification as read.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setActionError('');
    setMarkingAll(true);
    try {
      await crmDb.markAllNotificationsReadAsync(isAdmin ? undefined : currentUser.id);
      syncNotifications();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to mark notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const resolvedRecipientMentors = (): User[] => {
    if (targetMentorId === 'ALL_PENDING') {
      // Only mentors who currently have open pending assignments
      const pendingTracker = crmDb.getMentorCallTracking({ callStatus: 'No' });
      const pendingMentorIds = new Set(pendingTracker.rows.map((r) => r.mentorId));
      const matching = mentors.filter((m) => pendingMentorIds.has(m.id));
      return matching.length > 0 ? matching : mentors;
    }
    const found = mentors.find((m) => m.id === targetMentorId);
    return found ? [found] : [];
  };

  const handleDispatchManualReminder = async () => {
    const recipients = resolvedRecipientMentors();
    if (recipients.length === 0) {
      setActionError('Please select at least one valid mentor recipient.');
      return;
    }
    if (!reminderTitle.trim() || !reminderMessage.trim()) {
      setActionError('Reminder title and message cannot be empty.');
      return;
    }

    setSendingReminder(true);
    setActionError('');
    try {
      const res = await crmDb.sendManualNotificationAsync(
        recipients.map((m) => ({
          mentorId: m.id,
          reminderKind,
          title: reminderTitle.trim(),
          message: reminderMessage.trim(),
          studentId: reminderContext.studentId,
          studentName: reminderContext.studentName,
          entityType: reminderContext.entityType as 'CALLBACK' | 'CAMPAIGN_TASK' | 'EXTERNAL_LEAD' | 'STUDENT' | 'GENERAL',
          entityId: reminderContext.entityId,
          batchOrSource: reminderContext.batchOrSource,
          dueAt: reminderContext.dueAt,
        })),
        currentUser
      );
      const sentTotal = res.createdCount;
      setIsManualModalOpen(false);
      setConfirmStep(false);
      setActionSuccess(
        sentTotal > 0
          ? `CRM reminder delivered to ${sentTotal} mentor portal${sentTotal > 1 ? 's' : ''}.`
          : 'Reminder recorded.'
      );
      setTimeout(() => setActionSuccess(''), 4500);
      syncNotifications();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to send CRM reminder.');
    } finally {
      setSendingReminder(false);
    }
  };

  const visibleList =
    filterTab === 'UNREAD'
      ? notifications.filter((n) => n.status === 'UNREAD')
      : notifications;

  const recipientsPreview = resolvedRecipientMentors();

  return (
    <div className="relative" ref={containerRef}>
      {/* Topbar Bell Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen((prev) => !prev);
          setActionError('');
        }}
        className="relative p-2.5 np-chip transition-all cursor-pointer"
        aria-label="CRM Notification Center"
        title="CRM Notification Center"
      >
        <Bell className="w-4 h-4 text-[#14213d]" />
        {unreadCount > 0 && (
          <span
            data-testid="unread-notification-badge"
            className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow-xs"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Liquid Glass Popover Toast when Manual Reminder succeeds */}
      {actionSuccess && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 np-liquid-popover text-[#14213d] flex items-center gap-2 text-xs font-extrabold">
          <Check className="w-4 h-4 text-[#0f9d78]" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Liquid Glass Notification Center Dropdown Panel */}
      {isOpen && (
        <div className="absolute right-0 mt-2.5 w-[340px] sm:w-[410px] max-w-[92vw] np-liquid-popover z-50 overflow-hidden text-xs">
          {/* Header */}
          <div className="px-4 py-3 bg-[#071b45] text-white flex items-center justify-between gap-2">
            <div>
              <div className="font-bold text-sm flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-amber-400" />
                <span>CRM Notification Center</span>
              </div>
              <div className="text-[10px] text-slate-300">
                In-CRM alerts only · No SMS, WhatsApp, or Email
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Controls Strip */}
          <div className="px-3 py-2 bg-white/60 dark:bg-slate-900/40 border-b border-white/40 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-white/80 dark:bg-slate-900/60 border border-white/50 p-0.5">
              <button
                type="button"
                onClick={() => setFilterTab('ALL')}
                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                  filterTab === 'ALL'
                    ? 'np-liquid-tab-on'
                    : 'text-[#14213d] dark:text-[#cdd7ff] hover:opacity-80'
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('UNREAD')}
                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                  filterTab === 'UNREAD'
                    ? 'bg-rose-600 text-white'
                    : 'text-[#14213d] dark:text-[#cdd7ff] hover:opacity-80'
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markingAll}
                  onClick={() => void handleMarkAllRead()}
                  className="px-2.5 py-1 rounded-full bg-white/80 text-[#14213d] hover:bg-white font-bold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-[#0f9d78]" />
                  <span>Mark All Read</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={openBlankManualReminder}
                  className="np-clay-v px-3 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Remind</span>
                </button>
              )}
            </div>
          </div>

          {actionError && (
            <div className="px-3 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {/* Notifications List */}
          <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-200/50 dark:divide-white/10">
            {visibleList.length === 0 ? (
              <div className="py-10 px-4 text-center text-[#5b6784] dark:text-[#cdd7ff]">
                <Bell className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                <div className="font-semibold text-[#14213d] dark:text-white">
                  {filterTab === 'UNREAD' ? 'All caught up' : 'No CRM notifications yet'}
                </div>
                <div className="text-[11px] mt-0.5">
                  {isAdmin
                    ? 'Auto-reminders and manual CRM reminders appear here.'
                    : 'Assigned callback and pending reminders from Admin appear here.'}
                </div>
              </div>
            ) : (
              visibleList.slice(0, 40).map((n) => {
                const isUnread = n.status === 'UNREAD';
                return (
                  <div
                    key={n.id}
                    className={`p-3 transition-colors ${
                      isUnread ? 'bg-violet-50/70 dark:bg-violet-500/15' : 'bg-white/60 dark:bg-transparent'
                    } hover:bg-white/85 dark:hover:bg-white/10`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`np-badge text-[9px] uppercase ${
                            n.type.includes('OVERDUE')
                              ? 'r'
                              : n.type.includes('CALLBACK')
                              ? 'v'
                              : n.type.includes('PENDING')
                              ? 'y'
                              : 'b'
                          }`}
                        >
                          {n.type.replace(/_/g, ' ')}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full bg-white/80 dark:bg-white/10 text-[#5b6784] dark:text-[#cdd7ff] text-[9px] font-semibold">
                          CRM Only
                        </span>
                        {isAdmin && (
                          <span className="text-[10px] font-bold text-[#14213d] dark:text-white">
                            → {n.mentor_name}
                          </span>
                        )}
                      </div>

                      {isUnread ? (
                        <button
                          type="button"
                          disabled={busyId === n.id}
                          onClick={() => void handleMarkRead(n.id)}
                          className="shrink-0 px-2.5 py-0.5 rounded-full bg-white text-[#7c5cff] hover:bg-violet-50 font-bold text-[10px] cursor-pointer disabled:opacity-50 shadow-2xs"
                        >
                          {busyId === n.id ? '...' : 'Mark Read'}
                        </button>
                      ) : (
                        <span className="text-[10px] text-[#0f9d78] font-semibold flex items-center gap-0.5 shrink-0">
                          <Check className="w-3 h-3" /> Read
                        </span>
                      )}
                    </div>

                    <div className="font-bold text-[#14213d] dark:text-white mt-1">{n.title}</div>
                    <p className="text-[11px] text-[#5b6784] dark:text-[#cdd7ff] mt-0.5 leading-relaxed">
                      {n.message}
                    </p>

                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px] text-[#5b6784] dark:text-[#a3adc9] font-mono">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatISTDateTime(n.created_at)}
                      </span>
                      <span>
                        {n.created_by ? `By ${n.created_by}` : 'Auto Scheduler'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Super Admin Manual CRM Reminder Modal (Spatial UI Two-Step Confirmed Dispatch) */}
      {isAdmin && isManualModalOpen && (
        <SpatialModal
          onClose={() => {
            if (!sendingReminder) {
              setIsManualModalOpen(false);
              setConfirmStep(false);
            }
          }}
          maxWidthClass="max-w-lg"
        >
          <div className="text-xs">
            <div className="px-5 py-3.5 border-b border-white/15 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Send className="w-4 h-4 text-amber-300" />
                <div>
                  <h3 className="font-extrabold text-sm text-white">Send Manual CRM Notification</h3>
                  <p className="text-[10px] text-[#cdd7ff]">
                    Delivered directly to Mentor Portal Notification Center (No SMS/WhatsApp/Email)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsManualModalOpen(false);
                  setConfirmStep(false);
                }}
                className="p-1.5 rounded-full hover:bg-white/15 text-white/75 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-white">
              {actionError && (
                <div className="p-2.5 bg-rose-500/20 border border-rose-300/40 rounded-xl text-rose-100 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#cdd7ff] mb-1">
                    Recipient Mentor
                  </label>
                  <select
                    value={targetMentorId}
                    disabled={confirmStep}
                    onChange={(e) => setTargetMentorId(e.target.value)}
                    className="w-full p-2 font-semibold"
                  >
                    <option value="ALL_PENDING">All Mentors with Open Pending Calls</option>
                    {mentors.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.department || 'Mentor'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#cdd7ff] mb-1">
                    Reminder Type
                  </label>
                  <select
                    value={reminderKind}
                    disabled={confirmStep}
                    onChange={(e) => {
                      const nextKind = e.target.value as 'PENDING' | 'CALLBACK';
                      setReminderKind(nextKind);
                      if (nextKind === 'CALLBACK') {
                        setReminderTitle('Callback Schedule Reminder');
                        setReminderMessage(
                          'Please complete your due student callback follow-ups and update remarks in the CRM.'
                        );
                      } else {
                        setReminderTitle('Pending Call Follow-up Reminder');
                        setReminderMessage(
                          'You have pending assigned calls awaiting completion. Please call and update dispositions in the CRM.'
                        );
                      }
                    }}
                    className="w-full p-2 font-semibold"
                  >
                    <option value="PENDING">Pending Call Reminder</option>
                    <option value="CALLBACK">Callback Reminder</option>
                  </select>
                </div>
              </div>

              {reminderContext.studentName && (
                <div className="px-3 py-2 np-spatial-inner-card text-white flex items-center gap-2 text-[11px]">
                  <PhoneCall className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>
                    Linked Student: <strong>{reminderContext.studentName}</strong>
                    {reminderContext.batchOrSource ? ` · ${reminderContext.batchOrSource}` : ''}
                    {reminderContext.dueAt ? ` · Due ${reminderContext.dueAt}` : ''}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#cdd7ff] mb-1">
                  Notification Title
                </label>
                <input
                  type="text"
                  value={reminderTitle}
                  disabled={confirmStep}
                  onChange={(e) => setReminderTitle(e.target.value)}
                  placeholder="Enter concise CRM notification title"
                  className="w-full p-2 font-semibold"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#cdd7ff] mb-1">
                  CRM Notification Message
                </label>
                <textarea
                  rows={3}
                  value={reminderMessage}
                  disabled={confirmStep}
                  onChange={(e) => setReminderMessage(e.target.value)}
                  placeholder="Enter exact instruction for mentor..."
                  className="w-full p-2"
                />
              </div>

              {confirmStep && (
                <div className="p-3 bg-amber-400/20 border border-amber-300/40 rounded-2xl space-y-1.5 text-amber-100">
                  <div className="font-bold flex items-center gap-1.5 text-xs">
                    <ShieldCheck className="w-4 h-4 text-amber-300" />
                    <span>Confirm In-CRM Reminder Dispatch</span>
                  </div>
                  <p className="text-[11px]">
                    Recipients: <strong>{recipientsPreview.length} Mentor Portal(s)</strong> (
                    {recipientsPreview
                      .slice(0, 4)
                      .map((m) => m.name)
                      .join(', ')}
                    {recipientsPreview.length > 4 ? ` +${recipientsPreview.length - 4} more` : ''})
                  </p>
                  <p className="text-[11px]">
                    Channel: <strong>CRM Portal Notification Only</strong> (recorded in Admin Audit Log)
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/15">
                <button
                  type="button"
                  disabled={sendingReminder}
                  onClick={() => {
                    if (confirmStep) {
                      setConfirmStep(false);
                    } else {
                      setIsManualModalOpen(false);
                    }
                  }}
                  className="px-4 py-2 rounded-full border border-white/25 bg-white/10 text-white font-bold hover:bg-white/20 cursor-pointer"
                >
                  {confirmStep ? 'Back to Edit' : 'Cancel'}
                </button>

                {!confirmStep ? (
                  <button
                    type="button"
                    disabled={recipientsPreview.length === 0 || !reminderTitle.trim() || !reminderMessage.trim()}
                    onClick={() => setConfirmStep(true)}
                    className="np-clay-v px-5 py-2 font-extrabold cursor-pointer"
                  >
                    Review &amp; Confirm Dispatch
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={sendingReminder}
                    onClick={() => void handleDispatchManualReminder()}
                    className="np-clay px-5 py-2 font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    {sendingReminder ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Sending...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Confirm &amp; Send CRM Reminder</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </SpatialModal>
      )}
    </div>
  );
};
