import { ActivityAuditEvent, ActivityAuditType, Role } from '../types/crm';

export interface ClientAuditPayload {
  id?: string;
  activityType: ActivityAuditType;
  module: string;
  description: string;
  status?: 'Success' | 'Failed';
  errorMessage?: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  recipient?: string;
  recipientId?: string;
  reportName?: string;
  format?: 'PDF' | 'Excel' | 'CSV' | 'JSON';
  filtersUsed?: string;
  totalRecords?: number;
  successfulRecords?: number;
  failedRecords?: number;
  duplicateRecords?: number;
  recordId?: string;
  fieldName?: string;
  previousValue?: string;
  newValue?: string;
  changes?: { fieldName: string; previousValue: string; newValue: string }[];
  userId?: string;
  userName?: string;
  userRole?: Role | 'SYSTEM';
  isReportDownload?: boolean;
}

type AuditRecorderFn = (payload: ClientAuditPayload) => ActivityAuditEvent | null;

let registeredRecorder: AuditRecorderFn | null = null;

export function registerAuditRecorder(fn: AuditRecorderFn): void {
  registeredRecorder = fn;
}

export function trackClientAudit(payload: ClientAuditPayload): ActivityAuditEvent | null {
  try {
    if (registeredRecorder) {
      return registeredRecorder(payload);
    }
  } catch (err) {
    console.warn('[Narayana Audit] Tracking notice:', err);
  }
  return null;
}

export function getActiveSessionActor(): { id: string; name: string; role: Role } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem('narayana_crm_auth_session');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.id && parsed?.name && parsed?.role) {
      return { id: parsed.id, name: parsed.name, role: parsed.role };
    }
  } catch {}
  return null;
}
