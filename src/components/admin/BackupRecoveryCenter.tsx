import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Eye,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  BackupsOverviewPayload,
  BackupSlotSummary,
} from '../../types/crm';
import { crmDb } from '../../services/db';
import { SpatialModal } from '../common/SpatialModal';

interface BackupRecoveryCenterProps {
  onDataMutated?: () => void;
}

export const BackupRecoveryCenter: React.FC<BackupRecoveryCenterProps> = ({
  onDataMutated,
}) => {
  const [overview, setOverview] = useState<BackupsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningManual, setRunningManual] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [detailSlot, setDetailSlot] = useState<BackupSlotSummary | null>(null);
  const [restoreConfirmSlot, setRestoreConfirmSlot] = useState<BackupSlotSummary | null>(null);

  // Two-step Safe Delete All Data flow
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [creatingPreDelete, setCreatingPreDelete] = useState(false);
  const [verifiedPreDeleteBackup, setVerifiedPreDeleteBackup] = useState<BackupSlotSummary | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [executingDelete, setExecutingDelete] = useState(false);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const fetchOverview = async () => {
    setLoading(true);
    try {
      const data = await crmDb.getBackupsOverview();
      setOverview(data);
    } catch (err: any) {
      showNotice('error', err?.message || 'Unable to load backup & recovery center.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
  }, []);

  const handleRunManualDailyBackup = async () => {
    setRunningManual(true);
    try {
      const res = await crmDb.runDailyBackupNow();
      setOverview(res.overview);
      showNotice(
        'success',
        `Verified rolling backup saved for ${res.overview.todayWeekday} (${res.overview.todayIST}).`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Manual backup failed.');
    } finally {
      setRunningManual(false);
    }
  };

  const handleDownloadBackup = async (slot: BackupSlotSummary) => {
    if (!slot.id) return;
    setDownloadingId(slot.id);
    try {
      const payload = await crmDb.downloadVerifiedBackup(slot.id);
      const jsonStr = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `narayana_crm_${slot.slotType.toLowerCase()}_${slot.weekday.toLowerCase()}_${slot.backupDateIST || 'snapshot'}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showNotice('success', `Downloaded verified backup ${slot.id}.`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to download backup.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreConfirmSlot?.id) return;
    setRestoringId(restoreConfirmSlot.id);
    try {
      const res = await crmDb.restoreFromBackupId(restoreConfirmSlot.id);
      setRestoreConfirmSlot(null);
      await fetchOverview();
      onDataMutated?.();
      showNotice(
        'success',
        `Rollback complete from ${restoreConfirmSlot.weekday} (${restoreConfirmSlot.backupDateIST}): ${res.studentsCount} students & ${res.usersCount} staff accounts restored.`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Rollback failed.');
    } finally {
      setRestoringId(null);
    }
  };

  const handleCreatePreDeleteBackup = async () => {
    setCreatingPreDelete(true);
    try {
      const res = await crmDb.createPreDeleteBackup();
      setVerifiedPreDeleteBackup(res.backup);
      await fetchOverview();
      showNotice(
        'success',
        `Permanent Pre-Delete Backup created & SHA-256 verified (${res.backup.id}).`
      );
    } catch (err: any) {
      setVerifiedPreDeleteBackup(null);
      showNotice('error', err?.message || 'Pre-Delete backup verification failed. Deletion blocked.');
    } finally {
      setCreatingPreDelete(false);
    }
  };

  const handleExecuteDeleteAllData = async () => {
    if (!verifiedPreDeleteBackup) return;
    if (deleteConfirmInput.trim() !== 'DELETE ALL DATA') {
      showNotice('error', 'Please type DELETE ALL DATA verbatim to confirm.');
      return;
    }
    setExecutingDelete(true);
    try {
      const res = await crmDb.deleteAllDataSafely(
        verifiedPreDeleteBackup.id,
        deleteConfirmInput.trim()
      );
      setDeleteModalOpen(false);
      setVerifiedPreDeleteBackup(null);
      setDeleteConfirmInput('');
      await fetchOverview();
      onDataMutated?.();
      showNotice(
        'success',
        `Operational data cleared (${res.clearedCounts.students} students, ${res.clearedCounts.callLogs} call logs). ${res.preservedSuperAdmins} Super Admin login(s) & ${res.preservedBackupsCount} backup(s) remain fully intact.`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Safe delete operation failed.');
    } finally {
      setExecutingDelete(false);
    }
  };

  const statusBadge = (status: BackupSlotSummary['status']) => {
    if (status === 'VERIFIED') return 'np-badge g';
    if (status === 'FAILED') return 'np-badge r';
    return 'np-badge y';
  };

  const rollingSlots = Array.isArray(overview?.rollingSlots) ? overview.rollingSlots : [];
  const permanentPreDeleteBackups = Array.isArray(overview?.permanentPreDeleteBackups)
    ? overview.permanentPreDeleteBackups
    : [];
  const recentBackupLogs = Array.isArray(overview?.recentBackupLogs)
    ? overview.recentBackupLogs
    : [];

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold ${
            notice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-bold opacity-70 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 7-Day Rolling Backup & Rollback Center */}
      <div className="np-glass-card rounded-2xl p-5 space-y-4 text-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Archive className="w-4 h-4 text-indigo-600" />
              <span>Seven-Day Rolling Backup &amp; Verified Rollback Center</span>
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Isolated weekday backup store (<code className="font-mono font-bold">data/backups/</code> +{' '}
              <code className="font-mono font-bold">crm_backups</code> table). Survives all operational clears.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchOverview()}
              disabled={loading}
              className="np-chip px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunManualDailyBackup()}
              disabled={runningManual}
              className="np-clay-v px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {runningManual ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <HardDrive className="w-3.5 h-3.5" />
              )}
              <span>
                {runningManual
                  ? 'Creating & Verifying...'
                  : `Run ${overview?.todayWeekday || 'Today'} Backup Now`}
              </span>
            </button>
          </div>
        </div>

        {/* Auto-Schedule Operational Honesty Disclosure */}
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 flex items-start gap-2.5 text-[11px] text-indigo-950">
          <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">
              First-Use Daily Auto Backup (IST) —{' '}
              {overview
                ? `Last Daily Auto Backup: ${overview.lastDailyAutoBackupDateIST || 'Pending today'} · Active Slots: ${overview.activeRollingCount} / 7`
                : 'Loading backup metadata...'}
            </div>
            <p className="text-indigo-900">
              {overview?.autoScheduleNote ||
                'Automatic daily backup runs once per IST day on first valid authenticated login, session check, or sync. It does NOT run when the server/website is shut down or idle with zero traffic. Prior weekday slots are preserved untouched if any backup write or SHA-256 verification fails.'}
            </p>
          </div>
        </div>

        {/* Summary KPIs */}
        {overview && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="np-tile p-3.5">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Rolling Slots Active</div>
              <div className="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
                {overview.activeRollingCount} / 7
              </div>
              <div className="text-[10px] text-slate-500">Monday–Sunday verified cycle</div>
            </div>
            <div className="np-tile p-3.5">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Current IST Day</div>
              <div className="text-base font-extrabold text-indigo-800 mt-1">
                {overview.todayWeekday}
              </div>
              <div className="text-[10px] font-mono text-slate-500">{overview.todayIST}</div>
            </div>
            <div className="np-tile p-3.5">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Last Auto Daily Run</div>
              <div className="text-base font-extrabold text-emerald-700 mt-1 font-mono">
                {overview.lastDailyAutoBackupDateIST || 'Not yet run'}
              </div>
              <div className="text-[10px] text-slate-500">First authenticated request/IST day</div>
            </div>
            <div className="np-tile p-3.5">
              <div className="text-[10px] font-bold text-slate-500 uppercase">
                Permanent Pre-Delete
              </div>
              <div className="text-xl font-extrabold text-amber-700 mt-0.5 tabular-nums">
                {permanentPreDeleteBackups.length}
              </div>
              <div className="text-[10px] text-slate-500">Immune to 7-day rotation &amp; wipe</div>
            </div>
          </div>
        )}

        {/* 7 Weekday Slots Table */}
        <div className="np-table-solid overflow-x-auto rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                <th className="py-3 px-3.5">Weekday Slot</th>
                <th className="py-3 px-3.5">Backup Date / Time (IST)</th>
                <th className="py-3 px-3.5">Type &amp; Trigger</th>
                <th className="py-3 px-3.5">Snapshot Counts</th>
                <th className="py-3 px-3.5">Checksum &amp; Size</th>
                <th className="py-3 px-3.5">Status</th>
                <th className="py-3 px-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!overview ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Loading 7-day rolling backup slots...
                  </td>
                </tr>
              ) : (
                rollingSlots.map((slot) => {
                  const isToday = slot.weekday === overview.todayWeekday;
                  const canUse = slot.status === 'VERIFIED' && Boolean(slot.id);
                  return (
                    <tr
                      key={slot.weekday}
                      className={isToday ? 'bg-indigo-50/40 hover:bg-indigo-50/70' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 px-3.5 font-extrabold text-slate-900 whitespace-nowrap">
                        <div>{slot.weekday}</div>
                        {isToday && (
                          <span className="text-[10px] font-bold text-indigo-700">Today&apos;s Slot</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 font-mono text-slate-700 whitespace-nowrap">
                        {slot.createdAtIST ? (
                          <div>
                            <div className="font-bold text-slate-900">{slot.backupDateIST}</div>
                            <div className="text-[10px] text-slate-500">{slot.createdAtIST}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No backup stored</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5">
                        {slot.id ? (
                          <div>
                            <span className="font-bold text-slate-800">{slot.backupType}</span>
                            <div className="text-[10px] text-slate-500">{slot.triggeredBy}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 font-mono text-[11px] text-slate-700">
                        {slot.id ? (
                          <div>
                            <div>
                              Students: <b>{slot.counts.students}</b> · Calls:{' '}
                              <b>{slot.counts.callLogs}</b>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Staff: {slot.counts.users} · Campaigns: {slot.counts.campaigns} · Att:{' '}
                              {slot.counts.attendanceLogs + slot.counts.attendance} · Exams:{' '}
                              {slot.counts.examScores + slot.counts.exams}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 font-mono text-[10px] text-slate-600">
                        {slot.checksumSha256 ? (
                          <div>
                            <div title={slot.checksumSha256}>
                              SHA256: {slot.checksumSha256.slice(0, 12)}…
                            </div>
                            <div className="text-slate-500">{slot.sizeLabel}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5">
                        <span className={`${statusBadge(slot.status)} text-[10px]`}>
                          {slot.status}
                        </span>
                        {slot.errorMessage && (
                          <div className="text-[10px] text-rose-700 mt-1 max-w-[180px]">
                            {slot.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!slot.id}
                            onClick={() => setDetailSlot(slot)}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Details</span>
                          </button>
                          <button
                            type="button"
                            disabled={!canUse || downloadingId === slot.id}
                            onClick={() => void handleDownloadBackup(slot)}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-blue-700 font-bold text-[11px] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            disabled={!canUse}
                            onClick={() => setRestoreConfirmSlot(slot)}
                            className="np-clay px-2.5 py-1 font-bold text-[11px] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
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

      {/* Permanent Pre-Delete Backups & Safe Delete All Operational Data */}
      <div className="np-glass-card rounded-2xl p-5 space-y-4 border border-rose-200/70 text-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-rose-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-600" />
              <span>Safe Delete All Operational Data &amp; Permanent Pre-Delete Backups</span>
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Clearing operational data creates a SHA-256 verified permanent Pre-Delete backup first. Super Admin accounts and all saved backups remain untouched and restorable anytime.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setVerifiedPreDeleteBackup(null);
              setDeleteConfirmInput('');
              setDeleteModalOpen(true);
            }}
            className="np-clay-rose px-4 py-2 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer self-start lg:self-auto"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Safe Delete All Data</span>
          </button>
        </div>

        {/* Permanent Pre-Delete Backups List */}
        <div className="np-table-solid overflow-x-auto rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                <th className="py-2.5 px-3.5">Backup ID</th>
                <th className="py-2.5 px-3.5">Created (IST)</th>
                <th className="py-2.5 px-3.5">Created By</th>
                <th className="py-2.5 px-3.5">Snapshot Counts</th>
                <th className="py-2.5 px-3.5">Verification</th>
                <th className="py-2.5 px-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!overview || permanentPreDeleteBackups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-slate-500">
                    No permanent Pre-Delete backups recorded yet. One is automatically created and verified before any Safe Delete All Data action.
                  </td>
                </tr>
              ) : (
                permanentPreDeleteBackups.map((pb) => (
                  <tr key={pb.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900">{pb.id}</td>
                    <td className="py-2.5 px-3.5 font-mono text-slate-700">{pb.createdAtIST}</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-800">{pb.triggeredBy}</td>
                    <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700">
                      Students: <b>{pb.counts?.students ?? 0}</b> · Calls: <b>{pb.counts?.callLogs ?? 0}</b> · Campaigns:{' '}
                      <b>{pb.counts?.campaigns ?? 0}</b>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <span className="np-badge g text-[10px]">PERMANENT · VERIFIED</span>
                    </td>
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailSlot(pb)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-[11px] cursor-pointer"
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          disabled={downloadingId === pb.id}
                          onClick={() => void handleDownloadBackup(pb)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-blue-700 font-bold text-[11px] cursor-pointer"
                        >
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setRestoreConfirmSlot(pb)}
                          className="np-clay px-2.5 py-1 font-bold text-[11px] cursor-pointer"
                        >
                          Restore
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Recent Backup Activity Summary */}
        {overview && recentBackupLogs.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
            <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>Recent Backup &amp; Recovery Events</span>
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {recentBackupLogs.slice(0, 8).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`np-badge text-[9px] ${log.status === 'Success' ? 'g' : 'r'}`}>
                      {log.action}
                    </span>
                    <span className="text-slate-800 font-medium truncate">{log.message}</span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{log.timestamp}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Backup Details SpatialModal */}
      <SpatialModal
        isOpen={Boolean(detailSlot)}
        onClose={() => setDetailSlot(null)}
        maxWidthClass="max-w-xl"
        subtitle={`${detailSlot?.slotType === 'PRE_DELETE' ? 'Permanent Pre-Delete Snapshot' : `${detailSlot?.weekday} Rolling Slot`}`}
        title={`Backup Inspection: ${detailSlot?.id || ''}`}
      >
        {detailSlot && (
          <div className="space-y-4 text-xs text-white">
            <div className="np-spatial-inner-card p-3.5 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">IST Date / Time</div>
                <div className="font-mono font-bold mt-0.5">{detailSlot.createdAtIST || '—'}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">Trigger / Type</div>
                <div className="font-bold mt-0.5">
                  {detailSlot.backupType} · {detailSlot.triggeredBy}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">SHA-256 Checksum</div>
                <div className="font-mono text-[11px] break-all mt-0.5">
                  {detailSlot.checksumSha256 || 'Not verified'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">Snapshot Size</div>
                <div className="font-mono font-bold mt-0.5">{detailSlot.sizeLabel}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">Retention Policy</div>
                <div className="mt-0.5">{detailSlot.retentionPolicy}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {Object.entries(detailSlot.counts || {}).map(([k, v]) => (
                <div key={k} className="np-spatial-inner-card p-2.5">
                  <div className="text-[10px] text-[#cdd7ff]/80 uppercase">{k}</div>
                  <div className="text-base font-extrabold tabular-nums mt-0.5">{v}</div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-white/15">
              <button
                type="button"
                onClick={() => setDetailSlot(null)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
              >
                Close
              </button>
              {detailSlot.status === 'VERIFIED' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailSlot;
                    setDetailSlot(null);
                    setRestoreConfirmSlot(target);
                  }}
                  className="np-clay px-4 py-2 font-bold cursor-pointer"
                >
                  Restore This Snapshot
                </button>
              )}
            </div>
          </div>
        )}
      </SpatialModal>

      {/* Restore Confirmation SpatialModal */}
      <SpatialModal
        isOpen={Boolean(restoreConfirmSlot)}
        onClose={() => !restoringId && setRestoreConfirmSlot(null)}
        maxWidthClass="max-w-lg"
        subtitle="Verified Full CRM State Rollback"
        title={`Confirm Restore: ${restoreConfirmSlot?.weekday || ''} (${restoreConfirmSlot?.backupDateIST || ''})`}
      >
        {restoreConfirmSlot && (
          <div className="space-y-4 text-xs text-white">
            <div className="p-3.5 rounded-xl bg-amber-500/20 border border-amber-300/40 text-amber-100 space-y-1">
              <div className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Restoring will replace current live operational records with this verified snapshot.</span>
              </div>
              <p className="text-[11px] opacity-90">
                Checksum integrity will be verified before restoring. All saved backups remain preserved.
              </p>
            </div>

            <div className="np-spatial-inner-card p-3.5 space-y-1.5 font-mono text-[11px]">
              <div>
                <span className="text-[#cdd7ff]/80">Backup ID:</span> <b>{restoreConfirmSlot.id}</b>
              </div>
              <div>
                <span className="text-[#cdd7ff]/80">Timestamp (IST):</span>{' '}
                <b>{restoreConfirmSlot.createdAtIST}</b>
              </div>
              <div>
                <span className="text-[#cdd7ff]/80">Students:</span> <b>{restoreConfirmSlot.counts.students}</b> ·{' '}
                <span className="text-[#cdd7ff]/80">Calls:</span> <b>{restoreConfirmSlot.counts.callLogs}</b> ·{' '}
                <span className="text-[#cdd7ff]/80">Staff:</span> <b>{restoreConfirmSlot.counts.users}</b>
              </div>
              <div className="truncate">
                <span className="text-[#cdd7ff]/80">SHA-256:</span> {restoreConfirmSlot.checksumSha256}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-white/15">
              <button
                type="button"
                disabled={Boolean(restoringId)}
                onClick={() => setRestoreConfirmSlot(null)}
                className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(restoringId)}
                onClick={() => void handleConfirmRestore()}
                className="np-clay px-5 py-2 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {restoringId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>{restoringId ? 'Restoring...' : 'Confirm Verified Restore'}</span>
              </button>
            </div>
          </div>
        )}
      </SpatialModal>

      {/* Two-Step Safe Delete All Operational Data SpatialModal */}
      <SpatialModal
        isOpen={deleteModalOpen}
        onClose={() => !creatingPreDelete && !executingDelete && setDeleteModalOpen(false)}
        maxWidthClass="max-w-lg"
        subtitle="Two-Step Guarded Wipe · Mandatory Pre-Delete Snapshot"
        title="Safe Delete All Operational Data"
      >
        <div className="space-y-4 text-xs text-white">
          <div className="np-spatial-inner-card p-3.5 space-y-1.5">
            <div className="font-bold text-amber-200 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Safety Guarantee</span>
            </div>
            <p className="text-[11px] text-[#cdd7ff]">
              Step 1 creates &amp; verifies a <strong>Permanent Pre-Delete Backup</strong> (never overwritten by 7-day rolling rotation and never deleted). Step 2 clears students, calls, campaigns, leads, exams, attendance, and notifications while keeping Super Admin accounts and all backups intact.
            </p>
          </div>

          {/* Step 1: Mandatory Permanent Pre-Delete Backup */}
          <div className="np-spatial-inner-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-white">
                Step 1 · Create &amp; Verify Permanent Pre-Delete Backup
              </span>
              {verifiedPreDeleteBackup && (
                <span className="np-badge g text-[10px]">VERIFIED</span>
              )}
            </div>

            {!verifiedPreDeleteBackup ? (
              <button
                type="button"
                disabled={creatingPreDelete}
                onClick={() => void handleCreatePreDeleteBackup()}
                className="np-clay-v w-full py-2 font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {creatingPreDelete ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Database className="w-4 h-4" />
                )}
                <span>
                  {creatingPreDelete
                    ? 'Creating & Verifying Pre-Delete Snapshot...'
                    : 'Create & Verify Pre-Delete Backup Now'}
                </span>
              </button>
            ) : (
              <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-300/40 text-emerald-100 font-mono text-[11px] space-y-1">
                <div>
                  <strong>ID:</strong> {verifiedPreDeleteBackup.id} ·{' '}
                  <strong>IST:</strong> {verifiedPreDeleteBackup.createdAtIST}
                </div>
                <div>
                  <strong>Students:</strong> {verifiedPreDeleteBackup.counts.students} ·{' '}
                  <strong>Calls:</strong> {verifiedPreDeleteBackup.counts.callLogs} ·{' '}
                  <strong>Campaigns:</strong> {verifiedPreDeleteBackup.counts.campaigns}
                </div>
                <div className="truncate">
                  <strong>SHA-256:</strong> {verifiedPreDeleteBackup.checksumSha256}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Explicit Text Confirmation (Blocked until Step 1 succeeds) */}
          <div
            className={`np-spatial-inner-card p-3.5 space-y-2.5 ${
              !verifiedPreDeleteBackup ? 'opacity-50 pointer-events-none' : ''
            }`}
          >
            <label className="block font-extrabold text-rose-200">
              Step 2 · Type <code className="px-1.5 py-0.5 rounded bg-rose-950/60">DELETE ALL DATA</code> to confirm operational wipe
            </label>
            <input
              type="text"
              disabled={!verifiedPreDeleteBackup || executingDelete}
              value={deleteConfirmInput}
              onChange={(e) => setDeleteConfirmInput(e.target.value)}
              placeholder="DELETE ALL DATA"
              className="w-full px-3 py-2 rounded-xl bg-white text-slate-900 font-mono font-bold"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-white/15">
            <button
              type="button"
              disabled={creatingPreDelete || executingDelete}
              onClick={() => setDeleteModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                !verifiedPreDeleteBackup ||
                deleteConfirmInput.trim() !== 'DELETE ALL DATA' ||
                executingDelete
              }
              onClick={() => void handleExecuteDeleteAllData()}
              className="np-clay-rose px-5 py-2 font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {executingDelete ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{executingDelete ? 'Clearing Operational Data...' : 'Delete All Operational Data'}</span>
            </button>
          </div>
        </div>
      </SpatialModal>
    </div>
  );
};
