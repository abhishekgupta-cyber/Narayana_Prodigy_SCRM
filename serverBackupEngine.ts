import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Pool } from 'pg';

export type BackupWeekday =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export const BACKUP_WEEKDAYS: BackupWeekday[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export type BackupVerificationStatus = 'VERIFIED' | 'EMPTY' | 'FAILED';

export interface BackupRecordCounts {
  users: number;
  students: number;
  callLogs: number;
  campaigns: number;
  campaignAssignments: number;
  externalLeads: number;
  exams: number;
  examDefinitions: number;
  examScores: number;
  attendance: number;
  attendanceSessions: number;
  attendanceLogs: number;
}

export interface BackupSlotMeta {
  id: string;
  weekday: BackupWeekday;
  slotType: 'ROLLING_DAY' | 'PRE_DELETE';
  backupDateIST: string;
  createdAtISO: string;
  createdAtIST: string;
  backupType: 'AUTO_DAILY' | 'MANUAL' | 'PRE_DELETE';
  triggeredBy: string;
  checksumSha256: string;
  sizeBytes: number;
  sizeLabel: string;
  status: BackupVerificationStatus;
  errorMessage?: string;
  retentionPolicy: string;
  counts: BackupRecordCounts;
}

export interface BackupIndexData {
  lastDailyAutoBackupDateIST: string | null;
  rollingSlots: Record<BackupWeekday, BackupSlotMeta | null>;
  permanentPreDeleteBackups: BackupSlotMeta[];
  recentBackupLogs: {
    id: string;
    timestamp: string;
    action: string;
    weekday?: string;
    backupId?: string;
    status: 'Success' | 'Failed';
    message: string;
  }[];
}

export interface BackupSnapshotFile {
  id: string;
  slotType: 'ROLLING_DAY' | 'PRE_DELETE';
  weekday: BackupWeekday;
  backupDateIST: string;
  createdAtISO: string;
  createdAtIST: string;
  backupType: 'AUTO_DAILY' | 'MANUAL' | 'PRE_DELETE';
  triggeredBy: string;
  checksumSha256: string;
  state: any;
}

export interface UncertainRecoveryCandidate {
  submittedAdmissionNo: string;
  submittedStudentName: string;
  submittedMobile: string;
  matchedBackupId: string;
  matchedBackupLabel: string;
  matchedStudent: {
    admission_no: string;
    student_id?: string;
    student_name: string;
    father_name: string;
    student_mobile: string;
    batch_name: string;
  };
  matchReason: string;
  recoverableCounts: {
    callLogs: number;
    campaignAssignments: number;
    attendance: number;
    attendanceLogs: number;
    exams: number;
    examScores: number;
  };
}

export interface AutoRecoveryReport {
  autoRecoveredCount: number;
  restoredEntities: {
    callLogs: number;
    campaignAssignments: number;
    attendance: number;
    attendanceLogs: number;
    exams: number;
    examScores: number;
    examCallFollowups: number;
  };
  recoveredDetails: {
    admissionNo: string;
    studentName: string;
    sourceBackupId: string;
    sourceBackupLabel: string;
    restoredCounts: Record<string, number>;
  }[];
  uncertainMatches: UncertainRecoveryCandidate[];
}

export function getISTCalendarDateFromDate(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getISTDateTimeLabel(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

export function getISTWeekday(input: Date | string = new Date()): BackupWeekday {
  const date = typeof input === 'string' ? new Date(input) : input;
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(date) as BackupWeekday;
  if (BACKUP_WEEKDAYS.includes(wd)) return wd;
  return 'Monday';
}

export function formatBytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const CANONICAL_STATE_KEYS = [
  'version',
  'defaultUsersDigest',
  'users',
  'sessions',
  'activeSessionId',
  'settings',
  'students',
  'callLogs',
  'campaigns',
  'campaignAssignments',
  'externalLeads',
  'exams',
  'examDefinitions',
  'examScores',
  'examCallFollowups',
  'attendance',
  'attendanceSessions',
  'attendanceLogs',
  'attendanceOverrides',
  'uploadBatches',
  'auditLogs',
  'activityAuditLogs',
  'auditSharedFiles',
  'notifications',
  'cancelledCalls',
  'admissionOverrides',
  'studentChangeHistory',
  'facultyNotes',
  'batchAllotments',
  'studentAllotments',
  'facultyAllotmentHistory',
  'autoRotationConfig',
] as const;

export function cloneFullCrmState(state: any): any {
  const cloned: Record<string, any> = {};
  for (const key of CANONICAL_STATE_KEYS) {
    const val = state?.[key];
    if (val !== undefined) {
      cloned[key] = JSON.parse(JSON.stringify(val));
    } else if (
      key === 'version' ||
      key === 'activeSessionId' ||
      key === 'defaultUsersDigest' ||
      key === 'settings' ||
      key === 'autoRotationConfig'
    ) {
      cloned[key] =
        val ??
        (key === 'autoRotationConfig'
          ? { enabled: true, frequency_months: 1 }
          : key === 'settings'
          ? {}
          : key === 'version'
          ? 1
          : '');
    } else {
      cloned[key] = [];
    }
  }
  return cloned;
}

export function computeBackupChecksum(stateObj: any): string {
  const canonical: Record<string, any> = {};
  for (const key of CANONICAL_STATE_KEYS) {
    canonical[key] = stateObj?.[key] ?? null;
  }
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function extractBackupCounts(state: any): BackupRecordCounts {
  return {
    users: Array.isArray(state?.users) ? state.users.length : 0,
    students: Array.isArray(state?.students) ? state.students.filter((s: any) => !s?.deleted_at).length : 0,
    callLogs: Array.isArray(state?.callLogs) ? state.callLogs.length : 0,
    campaigns: Array.isArray(state?.campaigns) ? state.campaigns.length : 0,
    campaignAssignments: Array.isArray(state?.campaignAssignments) ? state.campaignAssignments.length : 0,
    externalLeads: Array.isArray(state?.externalLeads) ? state.externalLeads.length : 0,
    exams: Array.isArray(state?.exams) ? state.exams.length : 0,
    examDefinitions: Array.isArray(state?.examDefinitions) ? state.examDefinitions.length : 0,
    examScores: Array.isArray(state?.examScores) ? state.examScores.length : 0,
    attendance: Array.isArray(state?.attendance) ? state.attendance.length : 0,
    attendanceSessions: Array.isArray(state?.attendanceSessions) ? state.attendanceSessions.length : 0,
    attendanceLogs: Array.isArray(state?.attendanceLogs) ? state.attendanceLogs.length : 0,
  };
}

export function validateBackupSnapshot(snapshot: any): { valid: boolean; error?: string } {
  if (!snapshot || typeof snapshot !== 'object') {
    return { valid: false, error: 'Backup payload is missing or not an object.' };
  }
  const st = snapshot.state;
  if (!st || typeof st !== 'object') {
    return { valid: false, error: 'Backup snapshot state object is missing.' };
  }
  if (!Array.isArray(st.users) || !Array.isArray(st.students)) {
    return { valid: false, error: 'Backup snapshot lacks required users/students arrays.' };
  }
  if (!snapshot.checksumSha256 || typeof snapshot.checksumSha256 !== 'string') {
    return { valid: false, error: 'Backup checksum is missing.' };
  }
  const expected = computeBackupChecksum(st);
  const actualBuf = Buffer.from(snapshot.checksumSha256, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, error: 'Backup checksum verification failed (file may be corrupted).' };
  }
  return { valid: true };
}

function emptyIndex(): BackupIndexData {
  return {
    lastDailyAutoBackupDateIST: null,
    rollingSlots: {
      Monday: null,
      Tuesday: null,
      Wednesday: null,
      Thursday: null,
      Friday: null,
      Saturday: null,
      Sunday: null,
    },
    permanentPreDeleteBackups: [],
    recentBackupLogs: [],
  };
}

export class BackupManager {
  private readonly backupsDir: string;
  private readonly indexFile: string;
  private pgPool: Pool | null = null;
  private mutexChain: Promise<void> = Promise.resolve();

  constructor(backupsDir: string = path.join(process.cwd(), 'data', 'backups')) {
    this.backupsDir = path.resolve(backupsDir);
    this.indexFile = path.join(this.backupsDir, 'index.json');
  }

  public setPgPool(pool: Pool | null) {
    this.pgPool = pool;
  }

  private ensureDir() {
    if (!fs.existsSync(this.backupsDir)) {
      fs.mkdirSync(this.backupsDir, { recursive: true });
    }
  }

  private resolveSafeBackupFilePath(backupId: string): string {
    const cleanId = String(backupId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!cleanId || cleanId !== backupId || cleanId.includes('..')) {
      throw new Error('Invalid backup identifier.');
    }
    const resolved = path.resolve(this.backupsDir, `${cleanId}.json`);
    if (!resolved.startsWith(this.backupsDir + path.sep)) {
      throw new Error('Backup path traversal blocked.');
    }
    return resolved;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutexChain.then(fn, fn);
    this.mutexChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  public readIndex(): BackupIndexData {
    this.ensureDir();
    if (!fs.existsSync(this.indexFile)) {
      return emptyIndex();
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
      const base = emptyIndex();
      return {
        lastDailyAutoBackupDateIST: parsed.lastDailyAutoBackupDateIST || null,
        rollingSlots: {
          ...base.rollingSlots,
          ...(parsed.rollingSlots || {}),
        },
        permanentPreDeleteBackups: Array.isArray(parsed.permanentPreDeleteBackups)
          ? parsed.permanentPreDeleteBackups
          : [],
        recentBackupLogs: Array.isArray(parsed.recentBackupLogs)
          ? parsed.recentBackupLogs.slice(0, 60)
          : [],
      };
    } catch {
      return emptyIndex();
    }
  }

  private writeIndex(idx: BackupIndexData) {
    this.ensureDir();
    const tmp = `${this.indexFile}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    fs.writeFileSync(tmp, JSON.stringify(idx, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexFile);
  }

  public async initCloudTableIfConfigured(): Promise<void> {
    if (!this.pgPool) return;
    await this.pgPool.query(`
      CREATE TABLE IF NOT EXISTS crm_backups (
        id TEXT PRIMARY KEY,
        slot_type TEXT NOT NULL,
        weekday TEXT NOT NULL,
        backup_date_ist TEXT NOT NULL,
        backup_type TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        meta JSONB NOT NULL,
        payload JSONB NOT NULL
      );
    `);

    const localIdx = this.readIndex();
    const res = await this.pgPool.query(
      `SELECT id, slot_type, weekday, backup_date_ist, backup_type, meta, payload
       FROM crm_backups
       ORDER BY created_at DESC`
    );

    if (res.rows.length > 0) {
      let idxChanged = false;
      for (const row of res.rows) {
        const meta = row.meta as BackupSlotMeta | undefined;
        const snapshot = row.payload as BackupSnapshotFile | undefined;
        if (!meta || !snapshot) continue;
        const filePath = this.resolveSafeBackupFilePath(row.id);
        if (!fs.existsSync(filePath)) {
          this.ensureDir();
          fs.writeFileSync(filePath, JSON.stringify(snapshot), 'utf8');
        }
        if (meta.slotType === 'PRE_DELETE') {
          if (!localIdx.permanentPreDeleteBackups.some((b) => b.id === meta.id)) {
            localIdx.permanentPreDeleteBackups.unshift(meta);
            idxChanged = true;
          }
        } else if (BACKUP_WEEKDAYS.includes(meta.weekday)) {
          const cur = localIdx.rollingSlots[meta.weekday];
          if (!cur || cur.createdAtISO < meta.createdAtISO) {
            localIdx.rollingSlots[meta.weekday] = meta;
            idxChanged = true;
          }
          if (
            meta.backupType === 'AUTO_DAILY' &&
            (!localIdx.lastDailyAutoBackupDateIST || localIdx.lastDailyAutoBackupDateIST < meta.backupDateIST)
          ) {
            localIdx.lastDailyAutoBackupDateIST = meta.backupDateIST;
            idxChanged = true;
          }
        }
      }
      if (idxChanged) {
        localIdx.permanentPreDeleteBackups.sort((a, b) => b.createdAtISO.localeCompare(a.createdAtISO));
        this.writeIndex(localIdx);
      }
    } else {
      // Seed PG crm_backups from existing local backups if PG was empty
      const allMetas: BackupSlotMeta[] = [
        ...BACKUP_WEEKDAYS.map((w) => localIdx.rollingSlots[w]).filter((x): x is BackupSlotMeta => Boolean(x)),
        ...localIdx.permanentPreDeleteBackups,
      ];
      for (const meta of allMetas) {
        const snap = this.readAndVerifyBackup(meta.id);
        if (snap.valid && snap.snapshot) {
          await this.persistBackupToPg(meta, snap.snapshot).catch(() => undefined);
        }
      }
    }
  }

  private async persistBackupToPg(meta: BackupSlotMeta, snapshot: BackupSnapshotFile): Promise<void> {
    if (!this.pgPool) return;
    await this.pgPool.query(
      `INSERT INTO crm_backups (id, slot_type, weekday, backup_date_ist, backup_type, created_at, meta, payload)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb, $8::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         slot_type = EXCLUDED.slot_type,
         weekday = EXCLUDED.weekday,
         backup_date_ist = EXCLUDED.backup_date_ist,
         backup_type = EXCLUDED.backup_type,
         meta = EXCLUDED.meta,
         payload = EXCLUDED.payload`,
      [
        meta.id,
        meta.slotType,
        meta.weekday,
        meta.backupDateIST,
        meta.backupType,
        meta.createdAtISO,
        JSON.stringify(meta),
        JSON.stringify(snapshot),
      ]
    );
  }

  private async deleteBackupFromPg(backupId: string): Promise<void> {
    if (!this.pgPool) return;
    await this.pgPool.query(`DELETE FROM crm_backups WHERE id = $1 AND slot_type <> 'PRE_DELETE'`, [backupId]);
  }

  public readAndVerifyBackup(backupId: string): {
    valid: boolean;
    error?: string;
    snapshot?: BackupSnapshotFile;
  } {
    try {
      const filePath = this.resolveSafeBackupFilePath(backupId);
      if (!fs.existsSync(filePath)) {
        return { valid: false, error: `Backup file for "${backupId}" not found on disk.` };
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const check = validateBackupSnapshot(parsed);
      if (!check.valid) {
        return { valid: false, error: check.error };
      }
      return { valid: true, snapshot: parsed as BackupSnapshotFile };
    } catch (err: any) {
      return { valid: false, error: err?.message || 'Failed to read backup file.' };
    }
  }

  public createBackup(params: {
    state: any;
    slotType: 'ROLLING_DAY' | 'PRE_DELETE';
    backupType: 'AUTO_DAILY' | 'MANUAL' | 'PRE_DELETE';
    triggeredBy: string;
    dateOverride?: Date;
    simulateWriteFailure?: boolean;
  }): Promise<{ ok: boolean; meta?: BackupSlotMeta; error?: string }> {
    return this.runSerialized(async () => {
      this.ensureDir();
      const now = params.dateOverride || new Date();
      const backupDateIST = getISTCalendarDateFromDate(now);
      const createdAtISO = now.toISOString();
      const createdAtIST = getISTDateTimeLabel(now);
      const weekday = getISTWeekday(now);
      const idx = this.readIndex();

      const idPrefix =
        params.slotType === 'PRE_DELETE'
          ? `predelete-${backupDateIST}`
          : `rolling-${weekday.toLowerCase()}-${backupDateIST}`;
      const backupId = `${idPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const appendBackupLog = (status: 'Success' | 'Failed', message: string) => {
        idx.recentBackupLogs.unshift({
          id: `blog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: createdAtISO,
          action: params.slotType === 'PRE_DELETE' ? 'Pre-Delete Backup' : params.backupType === 'AUTO_DAILY' ? 'Auto First-Use Backup' : 'Manual Backup',
          weekday,
          backupId,
          status,
          message,
        });
        idx.recentBackupLogs = idx.recentBackupLogs.slice(0, 60);
      };

      try {
        if (params.simulateWriteFailure) {
          throw new Error('Simulated backup write/verification failure');
        }
        const clonedState = cloneFullCrmState(params.state);
        if (!Array.isArray(clonedState.users) || !Array.isArray(clonedState.students)) {
          throw new Error('Current CRM state is invalid for backup.');
        }

        const checksumSha256 = computeBackupChecksum(clonedState);
        const snapshot: BackupSnapshotFile = {
          id: backupId,
          slotType: params.slotType,
          weekday,
          backupDateIST,
          createdAtISO,
          createdAtIST,
          backupType: params.backupType,
          triggeredBy: params.triggeredBy,
          checksumSha256,
          state: clonedState,
        };

        const targetPath = this.resolveSafeBackupFilePath(backupId);
        const tmpPath = `${targetPath}.tmp-${Date.now()}`;
        const rawJson = JSON.stringify(snapshot);
        fs.writeFileSync(tmpPath, rawJson, 'utf8');

        // Verify written temp file BEFORE promoting it or replacing prior weekday slot!
        const readBack = JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
        const integrity = validateBackupSnapshot(readBack);
        if (!integrity.valid) {
          try {
            fs.unlinkSync(tmpPath);
          } catch {}
          throw new Error(integrity.error || 'Post-write backup verification failed.');
        }

        fs.renameSync(tmpPath, targetPath);
        const stats = fs.statSync(targetPath);

        const meta: BackupSlotMeta = {
          id: backupId,
          weekday,
          slotType: params.slotType,
          backupDateIST,
          createdAtISO,
          createdAtIST,
          backupType: params.backupType,
          triggeredBy: params.triggeredBy,
          checksumSha256,
          sizeBytes: stats.size,
          sizeLabel: formatBytesLabel(stats.size),
          status: 'VERIFIED',
          retentionPolicy:
            params.slotType === 'PRE_DELETE'
              ? 'Permanent Pre-Delete Backup (Never Auto-Overwritten)'
              : `Rolling ${weekday} Slot (Overwritten only on next ${weekday})`,
          counts: extractBackupCounts(clonedState),
        };

        if (params.slotType === 'PRE_DELETE') {
          idx.permanentPreDeleteBackups.unshift(meta);
        } else {
          const previousSlot = idx.rollingSlots[weekday];
          idx.rollingSlots[weekday] = meta;
          if (params.backupType === 'AUTO_DAILY') {
            idx.lastDailyAutoBackupDateIST = backupDateIST;
          }
          // Delete old file only for THAT weekday after new verified backup succeeded
          if (previousSlot && previousSlot.id !== backupId) {
            try {
              const oldPath = this.resolveSafeBackupFilePath(previousSlot.id);
              if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            } catch {}
            void this.deleteBackupFromPg(previousSlot.id).catch(() => undefined);
          }
        }

        appendBackupLog(
          'Success',
          `${meta.backupType === 'PRE_DELETE' ? 'Permanent Pre-Delete backup' : `${weekday} rolling slot`} verified (${meta.counts.students} admissions, ${meta.sizeLabel})`
        );
        this.writeIndex(idx);
        await this.persistBackupToPg(meta, snapshot).catch(() => undefined);

        return { ok: true, meta };
      } catch (err: any) {
        const msg = err?.message || 'Backup creation failed';
        appendBackupLog('Failed', `${weekday} backup failed; previous slot preserved untouched (${msg})`);
        try {
          this.writeIndex(idx);
        } catch {}
        return { ok: false, error: msg };
      }
    });
  }

  public async ensureDailyAutoBackupIfDue(
    getState: () => any,
    triggeredBy: string,
    dateOverride?: Date
  ): Promise<{ ran: boolean; meta?: BackupSlotMeta; error?: string }> {
    const now = dateOverride || new Date();
    const todayIST = getISTCalendarDateFromDate(now);
    const weekday = getISTWeekday(now);
    const idx = this.readIndex();
    const existingForWeekday = idx.rollingSlots[weekday];

    if (
      idx.lastDailyAutoBackupDateIST === todayIST &&
      existingForWeekday &&
      existingForWeekday.backupDateIST === todayIST &&
      existingForWeekday.status === 'VERIFIED'
    ) {
      return { ran: false };
    }

    const res = await this.createBackup({
      state: getState(),
      slotType: 'ROLLING_DAY',
      backupType: 'AUTO_DAILY',
      triggeredBy,
      dateOverride: now,
    });
    return { ran: true, meta: res.meta, error: res.error };
  }

  public getBackupsOverview(nowOverride?: Date) {
    const now = nowOverride || new Date();
    const todayIST = getISTCalendarDateFromDate(now);
    const todayWeekday = getISTWeekday(now);
    const idx = this.readIndex();

    const rollingSlots: BackupSlotMeta[] = BACKUP_WEEKDAYS.map((wd) => {
      const existing = idx.rollingSlots[wd];
      if (!existing) {
        return {
          id: `empty-${wd.toLowerCase()}`,
          weekday: wd,
          slotType: 'ROLLING_DAY',
          backupDateIST: '—',
          createdAtISO: '',
          createdAtIST: 'Not captured yet',
          backupType: 'AUTO_DAILY',
          triggeredBy: '—',
          checksumSha256: '—',
          sizeBytes: 0,
          sizeLabel: '0 B',
          status: 'EMPTY',
          retentionPolicy: `Rolling ${wd} Slot (Overwritten only on next ${wd})`,
          counts: {
            users: 0,
            students: 0,
            callLogs: 0,
            campaigns: 0,
            campaignAssignments: 0,
            externalLeads: 0,
            exams: 0,
            examDefinitions: 0,
            examScores: 0,
            attendance: 0,
            attendanceSessions: 0,
            attendanceLogs: 0,
          },
        };
      }
      const check = this.readAndVerifyBackup(existing.id);
      return {
        ...existing,
        status: check.valid ? 'VERIFIED' : 'FAILED',
        errorMessage: check.valid ? undefined : check.error,
      };
    });

    const permanentPreDeleteBackups = idx.permanentPreDeleteBackups.map((meta) => {
      const check = this.readAndVerifyBackup(meta.id);
      return {
        ...meta,
        status: (check.valid ? 'VERIFIED' : 'FAILED') as BackupVerificationStatus,
        errorMessage: check.valid ? undefined : check.error,
      };
    });

    const activeRollingCount = rollingSlots.filter((s) => s.status === 'VERIFIED').length;

    return {
      ok: true,
      todayIST,
      todayWeekday,
      lastDailyAutoBackupDateIST: idx.lastDailyAutoBackupDateIST,
      activeRollingCount,
      totalRollingSlots: 7 as const,
      autoScheduleNote:
        'Automatic daily backups run once per IST day on first valid authenticated system use (and via manual trigger). Automatic backups do not run while the server/website is shut down or completely idle with zero traffic.',
      rollingSlots,
      permanentPreDeleteBackups,
      recentBackupLogs: idx.recentBackupLogs,
    };
  }

  public getAllVerifiedSnapshotsNewestFirst(): {
    meta: BackupSlotMeta;
    snapshot: BackupSnapshotFile;
  }[] {
    const idx = this.readIndex();
    const candidates: BackupSlotMeta[] = [
      ...idx.permanentPreDeleteBackups,
      ...BACKUP_WEEKDAYS.map((w) => idx.rollingSlots[w]).filter((x): x is BackupSlotMeta => Boolean(x)),
    ].sort((a, b) => (b.createdAtISO || '').localeCompare(a.createdAtISO || ''));

    const verified: { meta: BackupSlotMeta; snapshot: BackupSnapshotFile }[] = [];
    for (const meta of candidates) {
      const check = this.readAndVerifyBackup(meta.id);
      if (check.valid && check.snapshot) {
        verified.push({ meta, snapshot: check.snapshot });
      }
    }
    return verified;
  }

  public autoRecoverForNewAdmissions(params: {
    liveState: any;
    incomingStudents: any[];
    existingAdmissionNosBeforeAdd: Set<string>;
  }): AutoRecoveryReport {
    const report: AutoRecoveryReport = {
      autoRecoveredCount: 0,
      restoredEntities: {
        callLogs: 0,
        campaignAssignments: 0,
        attendance: 0,
        attendanceLogs: 0,
        exams: 0,
        examScores: 0,
        examCallFollowups: 0,
      },
      recoveredDetails: [],
      uncertainMatches: [],
    };

    const newlyAdded = params.incomingStudents.filter(
      (st) => st?.admission_no && !params.existingAdmissionNosBeforeAdd.has(String(st.admission_no).trim())
    );
    if (newlyAdded.length === 0) return report;

    const verifiedBackups = this.getAllVerifiedSnapshotsNewestFirst();
    if (verifiedBackups.length === 0) return report;

    const norm = (v: any) => String(v || '').trim().toLowerCase();
    const digits10 = (v: any) => {
      const d = String(v || '').replace(/\D/g, '');
      return d.length >= 10 ? d.slice(-10) : d;
    };

    for (const st of newlyAdded) {
      const targetAdm = String(st.admission_no).trim();
      const targetStudentId = String(st.student_id || st.profile_id || '').trim();
      const targetName = norm(st.user_name || st.student_name);
      const targetFather = norm(st.father_name);
      const targetMobile = digits10(st.student_mobile);

      // 1. Search newest-first for exact admission_no OR student_id match
      let exactHit: {
        meta: BackupSlotMeta;
        snapshot: BackupSnapshotFile;
        backupStudent: any;
      } | null = null;

      let secondaryCandidate: UncertainRecoveryCandidate | null = null;

      for (const { meta, snapshot } of verifiedBackups) {
        const bStudents: any[] = Array.isArray(snapshot.state?.students) ? snapshot.state.students : [];
        const byExact = bStudents.find((bs) => {
          if (bs.deleted_at) return false;
          if (String(bs.admission_no || '').trim() === targetAdm) return true;
          if (targetStudentId && (String(bs.student_id || '').trim() === targetStudentId || String(bs.profile_id || '').trim() === targetStudentId)) {
            return true;
          }
          return false;
        });

        if (byExact) {
          exactHit = { meta, snapshot, backupStudent: byExact };
          break;
        }

        if (!secondaryCandidate && targetName && targetMobile) {
          const bySecondary = bStudents.find((bs) => {
            if (bs.deleted_at) return false;
            const bName = norm(bs.user_name || bs.student_name);
            const bMobile = digits10(bs.student_mobile);
            const bFather = norm(bs.father_name);
            if (!bName || !bMobile) return false;
            if (bName !== targetName || bMobile !== targetMobile) return false;
            if (targetFather && bFather && targetFather !== bFather) return false;
            return true;
          });

          if (bySecondary) {
            const bAdm = String(bySecondary.admission_no).trim();
            const counts = this.countRecoverableRecords(snapshot.state, bAdm);
            const totalLinked =
              counts.callLogs +
              counts.campaignAssignments +
              counts.attendance +
              counts.attendanceLogs +
              counts.exams +
              counts.examScores;
            if (totalLinked > 0) {
              secondaryCandidate = {
                submittedAdmissionNo: targetAdm,
                submittedStudentName: st.user_name || st.student_name || targetAdm,
                submittedMobile: st.student_mobile || '',
                matchedBackupId: meta.id,
                matchedBackupLabel: `${meta.weekday} · ${meta.backupDateIST} (${meta.slotType === 'PRE_DELETE' ? 'Pre-Delete' : 'Rolling'})`,
                matchedStudent: {
                  admission_no: bAdm,
                  student_id: bySecondary.student_id || bySecondary.profile_id,
                  student_name: bySecondary.user_name || bySecondary.student_name || bAdm,
                  father_name: bySecondary.father_name || '—',
                  student_mobile: bySecondary.student_mobile || '—',
                  batch_name: bySecondary.batch_name || 'General',
                },
                matchReason: targetFather
                  ? 'Matched Name + Father Name + 10-digit Mobile with different Admission No.'
                  : 'Matched Student Name + 10-digit Mobile with different Admission No.',
                recoverableCounts: counts,
              };
            }
          }
        }
      }

      if (exactHit) {
        const res = this.mergeRecoveredStudentData({
          liveState: params.liveState,
          liveStudent: st,
          backupState: exactHit.snapshot.state,
          backupStudent: exactHit.backupStudent,
        });
        const totalRestored =
          res.callLogs +
          res.campaignAssignments +
          res.attendance +
          res.attendanceLogs +
          res.exams +
          res.examScores +
          res.examCallFollowups +
          (res.fieldsRestored > 0 ? 1 : 0);

        if (totalRestored > 0) {
          report.autoRecoveredCount += 1;
          report.restoredEntities.callLogs += res.callLogs;
          report.restoredEntities.campaignAssignments += res.campaignAssignments;
          report.restoredEntities.attendance += res.attendance;
          report.restoredEntities.attendanceLogs += res.attendanceLogs;
          report.restoredEntities.exams += res.exams;
          report.restoredEntities.examScores += res.examScores;
          report.restoredEntities.examCallFollowups += res.examCallFollowups;
          report.recoveredDetails.push({
            admissionNo: targetAdm,
            studentName: st.user_name || st.student_name || targetAdm,
            sourceBackupId: exactHit.meta.id,
            sourceBackupLabel: `${exactHit.meta.weekday} · ${exactHit.meta.backupDateIST}`,
            restoredCounts: res,
          });
        }
      } else if (secondaryCandidate) {
        report.uncertainMatches.push(secondaryCandidate);
      }
    }

    return report;
  }

  private countRecoverableRecords(backupState: any, backupAdmNo: string) {
    return {
      callLogs: (backupState.callLogs || []).filter((c: any) => !c.lead_id && c.student_id === backupAdmNo).length,
      campaignAssignments: (backupState.campaignAssignments || []).filter((a: any) => a.student_id === backupAdmNo).length,
      attendance: (backupState.attendance || []).filter((a: any) => a.student_id === backupAdmNo).length,
      attendanceLogs: (backupState.attendanceLogs || []).filter(
        (l: any) => l.matchedStudentAdmissionNo === backupAdmNo || l.rawAdmissionNo === backupAdmNo
      ).length,
      exams: (backupState.exams || []).filter((e: any) => e.student_id === backupAdmNo).length,
      examScores: (backupState.examScores || []).filter((sc: any) => sc.studentId === backupAdmNo).length,
    };
  }

  public mergeRecoveredStudentData(params: {
    liveState: any;
    liveStudent: any;
    backupState: any;
    backupStudent: any;
  }): Record<string, number> {
    const liveAdm = String(params.liveStudent.admission_no).trim();
    const backupAdm = String(params.backupStudent.admission_no).trim();

    let fieldsRestored = 0;
    const backfillKeys = [
      'student_id',
      'profile_id',
      'father_name',
      'mother_name',
      'whatsapp_number',
      'email',
      'gender',
      'dob',
      'category',
      'address',
      'city',
      'state_name',
      'district_name',
      'pin_code',
      'course_type',
      'course_group',
      'course_class',
      'mentor_id',
      'mentor_name',
      'admission_date',
      'last_connected_at',
      'last_call_at',
      'last_call_date',
      'last_call_disposition',
      'call_status_today',
      'active_reminder_date',
    ];
    for (const k of backfillKeys) {
      const curVal = params.liveStudent[k];
      const bakVal = params.backupStudent[k];
      if ((curVal === undefined || curVal === null || curVal === '') && bakVal !== undefined && bakVal !== null && bakVal !== '') {
        params.liveStudent[k] = bakVal;
        fieldsRestored += 1;
      }
    }
    if (Array.isArray(params.backupStudent.batch_history) && params.backupStudent.batch_history.length > 0) {
      const existingHist = Array.isArray(params.liveStudent.batch_history) ? params.liveStudent.batch_history : [];
      const seenHist = new Set(existingHist.map((h: any) => `${h.changedAt}::${h.fromBatch}::${h.toBatch}`));
      params.backupStudent.batch_history.forEach((h: any) => {
        const hk = `${h.changedAt}::${h.fromBatch}::${h.toBatch}`;
        if (!seenHist.has(hk)) {
          existingHist.push(JSON.parse(JSON.stringify(h)));
          seenHist.add(hk);
          fieldsRestored += 1;
        }
      });
      params.liveStudent.batch_history = existingHist;
    }

    // Ensure arrays exist
    if (!Array.isArray(params.liveState.callLogs)) params.liveState.callLogs = [];
    if (!Array.isArray(params.liveState.campaigns)) params.liveState.campaigns = [];
    if (!Array.isArray(params.liveState.campaignAssignments)) params.liveState.campaignAssignments = [];
    if (!Array.isArray(params.liveState.attendance)) params.liveState.attendance = [];
    if (!Array.isArray(params.liveState.attendanceSessions)) params.liveState.attendanceSessions = [];
    if (!Array.isArray(params.liveState.attendanceLogs)) params.liveState.attendanceLogs = [];
    if (!Array.isArray(params.liveState.exams)) params.liveState.exams = [];
    if (!Array.isArray(params.liveState.examDefinitions)) params.liveState.examDefinitions = [];
    if (!Array.isArray(params.liveState.examScores)) params.liveState.examScores = [];
    if (!Array.isArray(params.liveState.examCallFollowups)) params.liveState.examCallFollowups = [];

    // 1. Call logs (dedupe by id OR mentor+calendar_date+student_id)
    let callLogs = 0;
    const existingCallIds = new Set(params.liveState.callLogs.map((c: any) => c.id));
    const existingCallSig = new Set(
      params.liveState.callLogs.map((c: any) => `${c.student_id}::${c.mentor_id}::${c.calendar_date}::${c.call_initiated_at}`)
    );
    (params.backupState.callLogs || [])
      .filter((c: any) => !c.lead_id && c.student_id === backupAdm)
      .forEach((c: any) => {
        const clone = JSON.parse(JSON.stringify(c));
        clone.student_id = liveAdm;
        const sig = `${clone.student_id}::${clone.mentor_id}::${clone.calendar_date}::${clone.call_initiated_at}`;
        if (!existingCallIds.has(clone.id) && !existingCallSig.has(sig)) {
          params.liveState.callLogs.push(clone);
          existingCallIds.add(clone.id);
          existingCallSig.add(sig);
          callLogs += 1;
        }
      });

    // 2. Campaign assignments + parent campaign definition
    let campaignAssignments = 0;
    const liveCampaignIds = new Set(params.liveState.campaigns.map((cp: any) => cp.id));
    const liveAsgIds = new Set(params.liveState.campaignAssignments.map((a: any) => a.id));
    const liveAsgSig = new Set(
      params.liveState.campaignAssignments.map((a: any) => `${a.campaign_id}::${a.student_id}::${a.mentor_id}::${a.assigned_date}`)
    );
    (params.backupState.campaignAssignments || [])
      .filter((a: any) => a.student_id === backupAdm)
      .forEach((a: any) => {
        if (a.campaign_id && !liveCampaignIds.has(a.campaign_id)) {
          const bCamp = (params.backupState.campaigns || []).find((cp: any) => cp.id === a.campaign_id);
          if (bCamp) {
            params.liveState.campaigns.push(JSON.parse(JSON.stringify(bCamp)));
            liveCampaignIds.add(a.campaign_id);
          }
        }
        const clone = JSON.parse(JSON.stringify(a));
        clone.student_id = liveAdm;
        const sig = `${clone.campaign_id}::${clone.student_id}::${clone.mentor_id}::${clone.assigned_date}`;
        if (!liveAsgIds.has(clone.id) && !liveAsgSig.has(sig)) {
          params.liveState.campaignAssignments.push(clone);
          liveAsgIds.add(clone.id);
          liveAsgSig.add(sig);
          campaignAssignments += 1;
        }
      });

    // 3. Attendance rows
    let attendance = 0;
    const liveAttIds = new Set(params.liveState.attendance.map((a: any) => a.id));
    const liveAttSig = new Set(
      params.liveState.attendance.map((a: any) => `${a.student_id}::${a.date}::${a.subject}::${a.time_slot || ''}`)
    );
    (params.backupState.attendance || [])
      .filter((a: any) => a.student_id === backupAdm)
      .forEach((a: any) => {
        const clone = JSON.parse(JSON.stringify(a));
        clone.student_id = liveAdm;
        const sig = `${clone.student_id}::${clone.date}::${clone.subject}::${clone.time_slot || ''}`;
        if (!liveAttIds.has(clone.id) && !liveAttSig.has(sig)) {
          params.liveState.attendance.push(clone);
          liveAttIds.add(clone.id);
          liveAttSig.add(sig);
          attendance += 1;
        }
      });

    // 4. Attendance session logs + parent sessions
    let attendanceLogs = 0;
    const liveSessIds = new Set(params.liveState.attendanceSessions.map((s: any) => s.id));
    const liveAttLogIds = new Set(params.liveState.attendanceLogs.map((l: any) => l.id));
    const liveAttLogSig = new Set(
      params.liveState.attendanceLogs.map((l: any) => `${l.sessionId}::${l.matchedStudentAdmissionNo || l.rawAdmissionNo}`)
    );
    (params.backupState.attendanceLogs || [])
      .filter((l: any) => l.matchedStudentAdmissionNo === backupAdm || l.rawAdmissionNo === backupAdm)
      .forEach((l: any) => {
        if (l.sessionId && !liveSessIds.has(l.sessionId)) {
          const bSess = (params.backupState.attendanceSessions || []).find((s: any) => s.id === l.sessionId);
          if (bSess) {
            params.liveState.attendanceSessions.push(JSON.parse(JSON.stringify(bSess)));
            liveSessIds.add(l.sessionId);
          }
        }
        const clone = JSON.parse(JSON.stringify(l));
        if (clone.matchedStudentAdmissionNo === backupAdm) clone.matchedStudentAdmissionNo = liveAdm;
        if (clone.rawAdmissionNo === backupAdm) clone.rawAdmissionNo = liveAdm;
        const sig = `${clone.sessionId}::${clone.matchedStudentAdmissionNo || clone.rawAdmissionNo}`;
        if (!liveAttLogIds.has(clone.id) && !liveAttLogSig.has(sig)) {
          params.liveState.attendanceLogs.push(clone);
          liveAttLogIds.add(clone.id);
          liveAttLogSig.add(sig);
          attendanceLogs += 1;
        }
      });

    // 5. Legacy exam rows
    let exams = 0;
    const liveExamIds = new Set(params.liveState.exams.map((e: any) => e.id));
    const liveExamSig = new Set(
      params.liveState.exams.map((e: any) => `${e.student_id}::${e.exam_name}::${e.exam_date}`)
    );
    (params.backupState.exams || [])
      .filter((e: any) => e.student_id === backupAdm)
      .forEach((e: any) => {
        const clone = JSON.parse(JSON.stringify(e));
        clone.student_id = liveAdm;
        const sig = `${clone.student_id}::${clone.exam_name}::${clone.exam_date}`;
        if (!liveExamIds.has(clone.id) && !liveExamSig.has(sig)) {
          params.liveState.exams.push(clone);
          liveExamIds.add(clone.id);
          liveExamSig.add(sig);
          exams += 1;
        }
      });

    // 6. Structured exam scores + exam definitions + followups
    let examScores = 0;
    const liveDefIds = new Set(params.liveState.examDefinitions.map((d: any) => d.id));
    const liveScoreIds = new Set(params.liveState.examScores.map((sc: any) => sc.id));
    const liveScoreSig = new Set(
      params.liveState.examScores.map((sc: any) => `${sc.examId}::${sc.studentId}::${sc.subject}`)
    );
    (params.backupState.examScores || [])
      .filter((sc: any) => sc.studentId === backupAdm)
      .forEach((sc: any) => {
        if (sc.examId && !liveDefIds.has(sc.examId)) {
          const bDef = (params.backupState.examDefinitions || []).find((d: any) => d.id === sc.examId);
          if (bDef) {
            params.liveState.examDefinitions.push(JSON.parse(JSON.stringify(bDef)));
            liveDefIds.add(sc.examId);
          }
        }
        const clone = JSON.parse(JSON.stringify(sc));
        clone.studentId = liveAdm;
        const sig = `${clone.examId}::${clone.studentId}::${clone.subject}`;
        if (!liveScoreIds.has(clone.id) && !liveScoreSig.has(sig)) {
          params.liveState.examScores.push(clone);
          liveScoreIds.add(clone.id);
          liveScoreSig.add(sig);
          examScores += 1;
        }
      });

    let examCallFollowups = 0;
    const liveFollowupKeys = new Set(params.liveState.examCallFollowups.map((f: any) => f.key));
    (params.backupState.examCallFollowups || [])
      .filter((f: any) => f.studentId === backupAdm)
      .forEach((f: any) => {
        const clone = JSON.parse(JSON.stringify(f));
        clone.studentId = liveAdm;
        clone.key = `${clone.examId}::${liveAdm}`;
        if (!liveFollowupKeys.has(clone.key)) {
          params.liveState.examCallFollowups.push(clone);
          liveFollowupKeys.add(clone.key);
          examCallFollowups += 1;
        }
      });

    return {
      fieldsRestored,
      callLogs,
      campaignAssignments,
      attendance,
      attendanceLogs,
      exams,
      examScores,
      examCallFollowups,
    };
  }
}

export function executeSafeDeleteAllOperationalData(params: {
  liveState: any;
  backupManager: BackupManager;
  preDeleteBackupId: string;
  confirmationText: string;
}): {
  clearedCounts: {
    students: number;
    callLogs: number;
    campaigns: number;
    campaignAssignments: number;
    externalLeads: number;
    exams: number;
    examDefinitions: number;
    examScores: number;
    attendance: number;
    attendanceSessions: number;
    attendanceLogs: number;
    uploadBatches: number;
  };
  preservedSuperAdmins: number;
  preservedBackupsCount: number;
} {
  if (String(params.confirmationText || '').trim() !== 'DELETE ALL DATA') {
    throw new Error('Confirmation text must match "DELETE ALL DATA" exactly.');
  }
  if (!params.preDeleteBackupId) {
    throw new Error('A verified Pre-Delete backup is required before deleting all data.');
  }

  const idx = params.backupManager.readIndex();
  const isPermanentPreDelete = idx.permanentPreDeleteBackups.some(
    (b) => b.id === params.preDeleteBackupId
  );
  if (!isPermanentPreDelete) {
    throw new Error('Pre-Delete backup record was not found in permanent backup store. Wipe aborted.');
  }
  const verify = params.backupManager.readAndVerifyBackup(params.preDeleteBackupId);
  if (!verify.valid || !verify.snapshot) {
    throw new Error(`Pre-Delete backup verification failed (${verify.error}). Wipe aborted.`);
  }

  const s = params.liveState;
  const clearedCounts = {
    students: Array.isArray(s.students) ? s.students.length : 0,
    callLogs: Array.isArray(s.callLogs) ? s.callLogs.length : 0,
    campaigns: Array.isArray(s.campaigns) ? s.campaigns.length : 0,
    campaignAssignments: Array.isArray(s.campaignAssignments) ? s.campaignAssignments.length : 0,
    externalLeads: Array.isArray(s.externalLeads) ? s.externalLeads.length : 0,
    exams: Array.isArray(s.exams) ? s.exams.length : 0,
    examDefinitions: Array.isArray(s.examDefinitions) ? s.examDefinitions.length : 0,
    examScores: Array.isArray(s.examScores) ? s.examScores.length : 0,
    attendance: Array.isArray(s.attendance) ? s.attendance.length : 0,
    attendanceSessions: Array.isArray(s.attendanceSessions) ? s.attendanceSessions.length : 0,
    attendanceLogs: Array.isArray(s.attendanceLogs) ? s.attendanceLogs.length : 0,
    uploadBatches: Array.isArray(s.uploadBatches) ? s.uploadBatches.length : 0,
  };

  s.students = [];
  s.callLogs = [];
  s.campaigns = [];
  s.campaignAssignments = [];
  s.externalLeads = [];
  s.exams = [];
  s.examDefinitions = [];
  s.examScores = [];
  s.examCallFollowups = [];
  s.attendance = [];
  s.attendanceSessions = [];
  s.attendanceLogs = [];
  s.attendanceOverrides = [];
  s.uploadBatches = [];
  s.notifications = [];
  s.cancelledCalls = [];
  s.admissionOverrides = [];
  s.studentChangeHistory = [];
  s.facultyNotes = [];
  s.batchAllotments = [];
  s.studentAllotments = [];
  s.facultyAllotmentHistory = [];
  s.autoRotationConfig = { enabled: true, frequency_months: 1 };

  if (s.settings && typeof s.settings === 'object') {
    s.settings.batch_statuses = {};
  }

  // Preserve Super Admin / Admin logins strictly
  const superAdmins = (Array.isArray(s.users) ? s.users : []).filter(
    (u: any) => u?.role === 'SUPER_ADMIN'
  );
  if (superAdmins.length > 0) {
    s.users = superAdmins;
  }

  const overview = params.backupManager.getBackupsOverview();
  return {
    clearedCounts,
    preservedSuperAdmins: superAdmins.length,
    preservedBackupsCount:
      overview.activeRollingCount + overview.permanentPreDeleteBackups.length,
  };
}
