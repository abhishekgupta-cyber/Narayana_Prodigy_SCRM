import React, { useState, useEffect } from 'react';
import {
  Users,
  UserPlus,
  Search,
  Filter,
  Phone,
  Mail,
  Building2,
  Trash2,
  Edit2,
  CheckCircle2,
  AlertCircle,
  X,
  Target,
  KeyRound,
  ShieldCheck,
  Eye,
  EyeOff,
  UserX,
  UserCheck,
  FileText,
  Download,
  RefreshCw,
  Cloud,
  CloudOff,
  GitBranch,
  LogIn,
  Loader2,
  Upload,
  FileSpreadsheet,
} from 'lucide-react';
import { Role, User } from '../../types/crm';
import { crmDb } from '../../services/db';
import { trackClientAudit } from '../../services/auditTracker';
import { generateSampleTemplate, parseBulkStaffUsers } from '../../services/excelIngestion';
import { SpatialModal } from '../common/SpatialModal';

interface UserManagementViewProps {
  currentUser: User;
  onTrackMentor?: (mentorId: string) => void;
  onDirectLogin?: (user: User) => Promise<void>;
  onRefreshAll: () => void;
}

const DESIGNATION_SUGGESTIONS = [
  'Senior Academic Mentor',
  'Student Relation Officer',
  'Faculty & Academic Coordinator',
  'IIT-JEE Prodigy Lead',
  'NEET Academic Relations Officer',
  'Foundation Academic Counselor',
];

export const UserManagementView: React.FC<UserManagementViewProps> = ({
  currentUser,
  onDirectLogin,
  onRefreshAll,
}) => {
  const [users, setUsers] = useState<User[]>(crmDb.getUsers());
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'MENTOR' | 'SUPER_ADMIN' | 'FACULTY'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);

  // Form State (Section 4.2: Passwords never displayed)
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<Role>('MENTOR');
  const [department, setDepartment] = useState('Senior Academic Mentor');
  const [mobileNumber, setMobileNumber] = useState('');
  const [dailyCallGoal, setDailyCallGoal] = useState(60);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [successToast, setSuccessToast] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [directLoggingUserId, setDirectLoggingUserId] = useState<string | null>(null);
  const [serverHealth, setServerHealth] = useState<Awaited<ReturnType<typeof crmDb.getServerHealth>> | null>(null);
  const [isSyncingNow, setIsSyncingNow] = useState(false);

  // Bulk Excel/CSV Staff Upload State
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkParsedUsers, setBulkParsedUsers] = useState<Omit<User, 'id'>[]>([]);
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [bulkDuplicateCount, setBulkDuplicateCount] = useState(0);
  const [bulkIsParsing, setBulkIsParsing] = useState(false);
  const [bulkIsImporting, setBulkIsImporting] = useState(false);
  const [bulkErrorMsg, setBulkErrorMsg] = useState('');

  const loadHealth = async () => {
    const health = await crmDb.getServerHealth();
    setServerHealth(health);
  };

  const refreshList = () => {
    setUsers([...crmDb.getUsers()]);
    void loadHealth();
    onRefreshAll();
  };

  const handleSyncNow = async () => {
    setActionError('');
    setIsSyncingNow(true);
    try {
      const res = await crmDb.triggerCloudSyncNow();
      setServerHealth({
        ok: true,
        appVersion: res.appVersion,
        version: res.version,
        persistenceMode: res.persistenceMode,
        dbError: res.dbError,
        hostEnvironment: res.hostEnvironment,
        githubSyncConfigured: res.githubSyncConfigured,
        lastGithubSyncStatus: res.lastGithubSyncStatus as any,
      });
      setUsers([...crmDb.getUsers()]);
      onRefreshAll();
      const dbLabel =
        res.persistenceMode === 'POSTGRESQL_CLOUD'
          ? 'Neon Cloud DB'
          : res.dbError
          ? 'Local Mode ONLY (Neon DB auth/connection failed)'
          : 'Local Mode ONLY (DATABASE_URL missing)';
      const ghMsg = res.lastGithubSyncStatus?.message || 'GitHub disabled';
      if (res.lastGithubSyncStatus?.status === 'error') {
        setActionError(`Synced ${dbLabel} (${res.usersCount} staff), but GitHub reported an error: ${ghMsg}`);
      } else {
        const ghPart = res.lastGithubSyncStatus?.status === 'disabled' ? '' : ` · GitHub: ${ghMsg}`;
        showSuccess(`Synced ${dbLabel} (${res.usersCount} staff, v${res.version})${ghPart}`);
      }
    } catch (err: any) {
      setActionError(err.message || 'Sync failed.');
    } finally {
      setIsSyncingNow(false);
    }
  };

  useEffect(() => {
    void loadHealth();
    const unsubscribe = crmDb.subscribe(() => {
      setUsers([...crmDb.getUsers()]);
    });
    return unsubscribe;
  }, []);

  const handleOpenAdd = () => {
    setEditingUser(null);
    setName('');
    setEmail('');
    setUsername('');
    setPassword('');
    setRole('MENTOR');
    setDepartment('Senior Academic Mentor');
    setMobileNumber('');
    setDailyCallGoal(60);
    setMustChangePassword(true);
    setFormError('');
    setActionError('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (user: User) => {
    setEditingUser(user);
    setName(user.name);
    setEmail(user.email);
    setUsername(user.username || user.email || '');
    setPassword(''); // Never prefilled per Section 4.2
    setRole(user.role);
    setDepartment(user.department || 'Senior Academic Mentor');
    setMobileNumber(user.mobile_number || '');
    setDailyCallGoal(user.daily_call_goal ?? (user.role === 'SUPER_ADMIN' ? 0 : 60));
    setMustChangePassword(user.must_change_password || false);
    setFormError('');
    setActionError('');
    setIsModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!name.trim()) {
      setFormError('Staff name is required.');
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setFormError('A valid email address is required.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanUsername = username.trim().toLowerCase() || cleanEmail;

    setIsSaving(true);
    try {
      if (editingUser) {
        await crmDb.updateUserAsync(
          editingUser.id,
          {
            name: name.trim(),
            email: cleanEmail,
            username: cleanUsername,
            role,
            department: department.trim(),
            mobile_number: mobileNumber.trim(),
            daily_call_goal: Number(dailyCallGoal),
            must_change_password: mustChangePassword,
            ...(password.trim() ? { password_hash: crmDb.hashPassword(password.trim()) } : {}),
          },
          currentUser
        );
        const linkedCount = crmDb.getLastAutoLinkedCount();
        const linkNote =
          linkedCount > 0 ? ` · Auto-linked ${linkedCount} existing student(s).` : '';
        const roleLabel =
          role === 'SUPER_ADMIN' ? 'Admin' : role === 'FACULTY' ? 'Faculty Member' : 'Mentor';
        showSuccess(
          (password.trim()
            ? `User ${name.trim()} (${roleLabel}) & new password saved to Cloud DB & synced to code.`
            : `User ${name.trim()} (${roleLabel}) updated in Cloud DB & code.`) + linkNote
        );
      } else {
        if (!password.trim()) {
          setFormError('Password is required for new user.');
          setIsSaving(false);
          return;
        }

        await crmDb.addUserAsync(
          {
            name: name.trim(),
            email: cleanEmail,
            username: cleanUsername,
            role,
            department: department.trim(),
            mobile_number: mobileNumber.trim(),
            daily_call_goal: Number(dailyCallGoal),
            status: 'ACTIVE',
            must_change_password: mustChangePassword,
            password_hash: crmDb.hashPassword(password.trim()),
          },
          currentUser
        );
        const linkedCount = crmDb.getLastAutoLinkedCount();
        const linkNote =
          linkedCount > 0 ? ` · Auto-linked ${linkedCount} existing unmapped student(s)!` : '';
        const createdLabel =
          role === 'SUPER_ADMIN'
            ? 'Administrator'
            : role === 'FACULTY'
            ? 'Faculty Member'
            : 'Academic Mentor';
        showSuccess(`New ${createdLabel} created & synced to Cloud DB + code.${linkNote}`);
      }

      setIsModalOpen(false);
      refreshList();
    } catch (err: any) {
      setFormError(err.message || 'Operation failed.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenBulkUpload = () => {
    setBulkFileName('');
    setBulkParsedUsers([]);
    setBulkErrors([]);
    setBulkDuplicateCount(0);
    setBulkErrorMsg('');
    setBulkIsParsing(false);
    setBulkIsImporting(false);
    setIsBulkModalOpen(true);
  };

  const handleBulkFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBulkErrorMsg('');
    setBulkIsParsing(true);
    try {
      const result = await parseBulkStaffUsers(file, users, (plainPw) =>
        crmDb.hashPassword(plainPw)
      );
      setBulkFileName(file.name);
      setBulkParsedUsers(result.records);
      setBulkErrors(result.errors);
      setBulkDuplicateCount(result.duplicateCount);
      if (result.records.length === 0 && result.errors.length > 0) {
        setBulkErrorMsg('No valid new staff rows could be parsed. Review the row errors below.');
      }
    } catch (err: any) {
      setBulkFileName(file.name);
      setBulkParsedUsers([]);
      setBulkErrors([]);
      setBulkErrorMsg(err?.message || 'Failed to parse the staff Excel/CSV file.');
    } finally {
      setBulkIsParsing(false);
    }
  };

  const handleConfirmBulkImport = async () => {
    if (bulkParsedUsers.length === 0) return;
    setBulkErrorMsg('');
    setBulkIsImporting(true);
    try {
      const res = await crmDb.addUsersBulkAsync(
        bulkParsedUsers,
        bulkFileName || 'Staff_Bulk_Import.xlsx',
        currentUser
      );
      setIsBulkModalOpen(false);
      const parts = [`Imported ${res.addedCount} staff account(s) & synced to Cloud DB`];
      if (res.skippedDuplicates > 0) {
        parts.push(`${res.skippedDuplicates} duplicate(s) skipped`);
      }
      if (res.linkedStudentsCount > 0) {
        parts.push(`${res.linkedStudentsCount} existing student(s) auto-linked`);
      }
      showSuccess(parts.join(' · ') + '.');
      refreshList();
    } catch (err: any) {
      setBulkErrorMsg(err?.message || 'Bulk staff import failed.');
    } finally {
      setBulkIsImporting(false);
    }
  };

  const handleToggleStatus = async (user: User) => {
    setActionError('');
    if (user.id === currentUser.id) {
      setActionError('You cannot deactivate your own active administrator account.');
      return;
    }

    const nextStatus = user.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await crmDb.updateUserAsync(user.id, { status: nextStatus }, currentUser);
      showSuccess(`User account ${user.name} is now ${nextStatus}.`);
      refreshList();
    } catch (err: any) {
      setActionError(err.message || 'Failed to update user status.');
    }
  };

  const handleDeleteUser = async (user: User) => {
    setActionError('');
    if (user.id === currentUser.id) {
      setActionError('You cannot delete your own active administrator account.');
      setConfirmDeleteUserId(null);
      return;
    }
    try {
      await crmDb.deleteUserAsync(user.id, currentUser);
      setConfirmDeleteUserId(null);
      showSuccess(`User account ${user.name} permanently deleted.`);
      refreshList();
    } catch (err: any) {
      setConfirmDeleteUserId(null);
      setActionError(err.message || 'Failed to delete user.');
    }
  };

  const showSuccess = (msg: string) => {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(''), 4000);
  };

  const handleDirectLoginClick = async (target: User) => {
    setActionError('');
    if (currentUser.role !== 'SUPER_ADMIN') {
      setActionError('Only Super Administrators can perform Direct Login.');
      return;
    }
    if (target.id === currentUser.id) {
      setActionError('You are already logged into this account.');
      return;
    }
    if (target.status === 'INACTIVE') {
      setActionError(`Account ${target.name} is INACTIVE. Activate it before Direct Login.`);
      return;
    }
    if (!onDirectLogin) {
      setActionError('Direct Login handler is unavailable.');
      return;
    }
    setDirectLoggingUserId(target.id);
    try {
      await onDirectLogin(target);
    } catch (err: any) {
      setActionError(err?.message || 'Direct Login failed.');
    } finally {
      setDirectLoggingUserId(null);
    }
  };

  // Staff KPI summary
  const totalStaffCount = users.length;
  const activeStaffCount = users.filter((u) => (u.status || 'ACTIVE') === 'ACTIVE').length;
  const inactiveStaffCount = users.filter((u) => u.status === 'INACTIVE').length;
  const mentorRoleCount = users.filter((u) => u.role === 'MENTOR').length;
  const facultyRoleCount = users.filter((u) => u.role === 'FACULTY').length;
  const adminRoleCount = users.filter((u) => u.role === 'SUPER_ADMIN').length;

  // Filtered list
  const filteredUsers = users.filter((u) => {
    if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
    if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.username && u.username.toLowerCase().includes(q)) ||
        (u.department && u.department.toLowerCase().includes(q)) ||
        (u.mobile_number && u.mobile_number.includes(q))
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Staff Hierarchy KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold text-slate-500 uppercase">Total Staff Accounts</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {totalStaffCount}
          </div>
          <div className="text-[10px] text-slate-500">
            {adminRoleCount} Admin · {mentorRoleCount} Mentors · {facultyRoleCount} Faculty
          </div>
        </div>
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold text-slate-500 uppercase">Active Accounts</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {activeStaffCount}
          </div>
          <div className="text-[10px] text-slate-500">Eligible for Direct Login</div>
        </div>
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold text-slate-500 uppercase">Deactivated Accounts</div>
          <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
            {inactiveStaffCount}
          </div>
          <div className="text-[10px] text-slate-500">Audit history retained</div>
        </div>
        <div className="np-tile p-4">
          <div className="text-[10px] font-bold text-slate-500 uppercase">RBAC Security</div>
          <div className="text-sm font-extrabold text-indigo-800 mt-2">
            Direct Login Protected
          </div>
          <div className="text-[10px] text-slate-500">Passwords never exposed</div>
        </div>
      </div>
      {/* Toast */}
      {successToast && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-2xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successToast}</span>
        </div>
      )}

      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            onClick={() => setActionError('')}
            className="text-rose-600 hover:text-rose-800 font-bold px-1.5 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Control Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col md:flex-row items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Mentor & Staff User Management (Section 4.2)
          </h2>
          <p className="text-xs text-slate-500">
            Manage calling staff, designations, and security credentials. Deactivated staff retain historical audit logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              setActionError('');
              try {
                const list = await crmDb.exportDefaultUsersCode();
                const blob = new Blob([JSON.stringify(list, null, 2) + '\n'], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'defaultUsers.json';
                a.click();
                URL.revokeObjectURL(url);
                trackClientAudit({
                  activityType: 'Download',
                  module: 'Users & Settings',
                  description: `Exported defaultUsers.json (${list.length} staff accounts)`,
                  fileName: 'defaultUsers.json',
                  fileType: 'JSON',
                  fileSize: blob.size,
                  format: 'JSON',
                  totalRecords: list.length,
                  userId: currentUser.id,
                  userName: currentUser.name,
                  userRole: currentUser.role,
                });
                showSuccess(`Exported defaultUsers.json (${list.length} staff accounts) ready for GitHub.`);
              } catch (err: any) {
                setActionError(err.message || 'Failed to export defaultUsers.json');
              }
            }}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
            title="Download updated src/data/defaultUsers.json file"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span>Export defaultUsers.json</span>
          </button>

          <button
            type="button"
            onClick={handleSyncNow}
            disabled={isSyncingNow}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
            title="Pull latest Neon DB + sync local defaultUsers.json + commit to GitHub"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-700 ${isSyncingNow ? 'animate-spin' : ''}`} />
            <span>{isSyncingNow ? 'Syncing...' : 'Sync Cloud & GitHub Now'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenBulkUpload}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
            title="Upload multiple mentors, faculty, or admins together via Excel or CSV"
          >
            <Upload className="w-3.5 h-3.5 text-indigo-600" />
            <span>Bulk Upload (Excel/CSV)</span>
          </button>

          <button
            onClick={handleOpenAdd}
            className="np-clay-v px-4 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add New Staff / Mentor</span>
          </button>
        </div>
      </div>

      {/* Live Cloud & GitHub Sync Status Bar */}
      {serverHealth?.ok && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
            serverHealth.persistenceMode === 'POSTGRESQL_CLOUD'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5">
            {serverHealth.persistenceMode === 'POSTGRESQL_CLOUD' ? (
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <CloudOff className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div>
              <span className="font-bold">
                {serverHealth.persistenceMode === 'POSTGRESQL_CLOUD'
                  ? `Neon Cloud DB Connected (v${serverHealth.appVersion || '2.2.0'} · Sync Rev #${serverHealth.version ?? 0})`
                  : `Local Mode Only — Cloud Sync Disconnected on ${serverHealth.hostEnvironment === 'RENDER' ? 'Render' : 'This Host'}`}
              </span>
              {serverHealth.persistenceMode !== 'POSTGRESQL_CLOUD' && (
                <p className="text-[11px] text-rose-800 mt-0.5">
                  {serverHealth.dbError ? (
                    serverHealth.dbError
                  ) : (
                    <>
                      Edits made here are NOT saved to Neon DB because <code className="font-mono font-bold">DATABASE_URL</code> is missing in this host&apos;s Environment Variables.
                    </>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            {serverHealth.githubSyncConfigured && serverHealth.lastGithubSyncStatus?.status !== 'disabled' && (
              <>
                <GitBranch
                  className={`w-3.5 h-3.5 shrink-0 ${
                    serverHealth.lastGithubSyncStatus?.status === 'error'
                      ? 'text-rose-600'
                      : 'text-blue-700'
                  }`}
                />
                <span
                  className={`font-semibold ${
                    serverHealth.lastGithubSyncStatus?.status === 'error'
                      ? 'text-rose-800'
                      : 'text-slate-700'
                  }`}
                >
                  GitHub Auto-Sync: {serverHealth.lastGithubSyncStatus?.message || 'Configured & ready'}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by name, email, or mobile..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500 bg-white"
          />
        </div>

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as any)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white cursor-pointer font-semibold"
        >
          <option value="ALL">All Roles</option>
          <option value="MENTOR">Mentors Only</option>
          <option value="SUPER_ADMIN">Administrators</option>
          <option value="FACULTY">Faculty Members</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white cursor-pointer font-semibold"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active Staff</option>
          <option value="INACTIVE">Deactivated Staff</option>
        </select>
      </div>

      {/* Users Spreadsheet Table */}
      <div className="np-glass-card rounded-2xl overflow-hidden">
        <div className="np-table-solid overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Designation</th>
                <th className="py-3 px-4">Direct Contact</th>
                <th className="py-3 px-4">Daily Target</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    No users matching criteria.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{u.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{u.email}</div>
                      {u.username && u.username !== u.email && (
                        <div className="text-[10px] text-amber-700 font-mono">ID: {u.username}</div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`np-badge text-[10px] ${
                          u.role === 'SUPER_ADMIN' ? 'y' : u.role === 'FACULTY' ? 'v' : 'b'
                        }`}
                      >
                        {u.role === 'SUPER_ADMIN' ? 'ADMIN' : u.role === 'FACULTY' ? 'FACULTY' : 'MENTOR'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800">
                      {u.department || 'Senior Academic Mentor'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700">
                      {u.mobile_number || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700">
                      {u.daily_call_goal > 0 ? `${u.daily_call_goal} calls/day` : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`np-badge text-[10px] ${
                          u.status === 'ACTIVE' ? 'g' : 'r'
                        }`}
                      >
                        {u.status || 'ACTIVE'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* Direct Login Button (Super Admin verified session switch, replaces Track Calls) */}
                        {currentUser.role === 'SUPER_ADMIN' && u.id !== currentUser.id && (
                          <button
                            type="button"
                            disabled={u.status === 'INACTIVE' || directLoggingUserId === u.id}
                            onClick={() => void handleDirectLoginClick(u)}
                            className="np-clay px-3 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            title={
                              u.status === 'INACTIVE'
                                ? 'Activate account before Direct Login'
                                : `Switch directly into ${u.name}'s account with Return to Admin banner`
                            }
                          >
                            {directLoggingUserId === u.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <LogIn className="w-3 h-3" />
                            )}
                            <span>{directLoggingUserId === u.id ? 'Switching...' : 'Direct Login'}</span>
                          </button>
                        )}

                        <button
                          onClick={() => handleOpenEdit(u)}
                          className="p-1.5 hover:bg-slate-100 text-slate-600 rounded cursor-pointer"
                          title="Edit credentials / designation"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => handleToggleStatus(u)}
                          className={`p-1.5 rounded cursor-pointer ${
                            u.status === 'ACTIVE'
                              ? 'hover:bg-amber-50 text-amber-600'
                              : 'hover:bg-emerald-50 text-emerald-600'
                          }`}
                          title={u.status === 'ACTIVE' ? 'Deactivate staff member' : 'Reactivate staff member'}
                        >
                          {u.status === 'ACTIVE' ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                        </button>

                        {u.id !== currentUser.id && (
                          confirmDeleteUserId === u.id ? (
                            <div className="inline-flex items-center gap-1 ml-1">
                              <button
                                onClick={() => handleDeleteUser(u)}
                                className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                onClick={() => setConfirmDeleteUserId(null)}
                                className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[10px] font-bold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteUserId(u.id)}
                              className="p-1.5 hover:bg-rose-50 text-rose-600 rounded cursor-pointer"
                              title="Permanently delete staff member"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal (Section 4.2 - Spatial UI) */}
      <SpatialModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        maxWidthClass="max-w-lg"
        zIndexClass="z-[60]"
        subtitle="Admin Console · RBAC Security"
        title={editingUser ? `Update Account: ${editingUser.name}` : 'Register New Academic Staff Member'}
      >
        <form onSubmit={handleSaveUser} className="space-y-4 text-xs">
          {formError && (
            <div className="p-2.5 bg-rose-500/20 border border-rose-300/40 text-rose-100 rounded-xl font-semibold">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
                Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Basarat Ansari Sir"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-xs text-slate-900 bg-white/95"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
                Role <span className="text-rose-400">*</span>
              </label>
              <select
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as Role;
                  setRole(nextRole);
                  if (nextRole === 'SUPER_ADMIN') {
                    setDailyCallGoal(0);
                  } else if (dailyCallGoal === 0) {
                    setDailyCallGoal(60);
                  }
                }}
                className="w-full rounded-xl px-3 py-2 text-xs text-slate-900 bg-white/95 font-bold"
              >
                <option value="MENTOR">Academic Mentor</option>
                <option value="SUPER_ADMIN">Super Administrator</option>
                <option value="FACULTY">Faculty Member</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
                Institutional Email <span className="text-rose-400">*</span>
              </label>
              <input
                type="email"
                required
                placeholder="name@narayanagroup.com"
                value={email}
                onChange={(e) => {
                  const prevEmailLower = email.trim().toLowerCase();
                  const nextVal = e.target.value;
                  setEmail(nextVal);
                  if (!username.trim() || username.trim().toLowerCase() === prevEmailLower) {
                    setUsername(nextVal.trim().toLowerCase());
                  }
                }}
                className="w-full rounded-xl px-3 py-2 text-xs text-slate-900 bg-white/95"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
                Login Username / Staff ID
              </label>
              <input
                type="text"
                placeholder="Auto-filled from email or custom ID"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-xs font-mono text-slate-900 bg-white/95"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
              Direct Mobile Number
            </label>
            <input
              type="text"
              placeholder="+91 98765 43210"
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-xs text-slate-900 bg-white/95"
            />
          </div>

          {/* Designation with Free-text Suggestions (Section 4.2) */}
          <div>
            <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
              Designation / Operational Role
            </label>
            <input
              type="text"
              list="designations-list"
              placeholder="e.g. Senior Academic Mentor"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-xs text-slate-900 bg-white/95"
            />
            <datalist id="designations-list">
              {DESIGNATION_SUGGESTIONS.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>

          {/* Secure Password Input (Section 4.2: Never visible, bcrypt hashed) */}
          <div className="np-spatial-inner-card p-3.5 space-y-2">
            <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase">
              {editingUser ? 'Reset Password (leave empty to keep current)' : 'Account Password'}
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder={editingUser ? 'Enter new password to reset' : 'Set secure initial password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl pl-3 pr-10 py-2 text-xs text-slate-900 bg-white/95"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-800"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-[#cdd7ff]/80">
              Staff can sign in with their <strong>Email</strong>, <strong>Username</strong>, or <strong>10-digit Mobile Number</strong>.
            </p>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="mustChange"
                checked={mustChangePassword}
                onChange={(e) => setMustChangePassword(e.target.checked)}
                className="rounded text-amber-500 focus:ring-amber-500"
              />
              <label htmlFor="mustChange" className="text-white font-medium">
                Force password reset on first login
              </label>
            </div>
          </div>

          {/* Daily Target */}
          <div>
            <label className="block text-[11px] font-bold text-[#cdd7ff] uppercase mb-1">
              Daily Call Goal Target
            </label>
            <input
              type="number"
              min="0"
              value={dailyCallGoal}
              onChange={(e) => setDailyCallGoal(Number(e.target.value))}
              className="w-32 rounded-xl px-3 py-1.5 text-xs text-slate-900 bg-white/95 font-mono font-bold"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/15">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="np-clay px-5 py-2 disabled:opacity-60 font-bold cursor-pointer"
            >
              {isSaving ? 'Saving...' : editingUser ? 'Save Changes' : 'Create User'}
            </button>
          </div>
        </form>
      </SpatialModal>

      {/* Bulk Excel/CSV Staff Upload Modal */}
      <SpatialModal
        isOpen={isBulkModalOpen}
        onClose={() => {
          if (!bulkIsImporting) setIsBulkModalOpen(false);
        }}
        maxWidthClass="max-w-3xl"
        zIndexClass="z-[60]"
        subtitle="Admin Console · Bulk Staff & Mentor Onboarding"
        title="Bulk Upload Staff & Mentors (Excel / CSV)"
      >
        <div className="space-y-4 text-xs">
          <div className="np-spatial-inner-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-bold text-white flex items-center gap-1.5">
                <FileSpreadsheet className="w-4 h-4 text-amber-300" />
                <span>Step 1: Prepare your Excel/CSV sheet</span>
              </div>
              <p className="text-[11px] text-[#cdd7ff]/85">
                Required columns: <strong>Name</strong>, <strong>Email</strong>, <strong>Password</strong>. Optional: Username, Role (MENTOR / FACULTY / SUPER_ADMIN), Designation, Mobile Number, Daily Call Goal, Force Password Reset.
              </p>
            </div>
            <button
              type="button"
              onClick={() => generateSampleTemplate('STAFF')}
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer border border-white/20"
            >
              <Download className="w-3.5 h-3.5 text-amber-300" />
              <span>Download Sample Excel</span>
            </button>
          </div>

          <div className="np-spatial-inner-card p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="font-bold text-white">Step 2: Select Staff Excel / CSV File</div>
                <p className="text-[11px] text-[#cdd7ff]/80">
                  Existing unmapped students whose mentor name matches will automatically link upon import.
                </p>
              </div>
              <label className="np-clay px-4 py-2 font-bold inline-flex items-center gap-2 cursor-pointer shrink-0">
                {bulkIsParsing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{bulkIsParsing ? 'Reading File...' : bulkFileName ? 'Choose Different File' : 'Upload .xlsx / .csv'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => void handleBulkFileChange(e)}
                />
              </label>
            </div>

            {bulkErrorMsg && (
              <div className="p-2.5 bg-rose-500/20 border border-rose-300/40 text-rose-100 rounded-xl font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{bulkErrorMsg}</span>
              </div>
            )}

            {bulkFileName && (
              <div className="grid grid-cols-3 gap-2.5 pt-1">
                <div className="rounded-xl bg-white/10 p-2.5 border border-white/15">
                  <div className="text-[10px] text-[#cdd7ff]/80 uppercase font-bold">File</div>
                  <div className="font-bold text-white truncate" title={bulkFileName}>
                    {bulkFileName}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-500/20 p-2.5 border border-emerald-300/30">
                  <div className="text-[10px] text-emerald-100 uppercase font-bold">Ready to Create</div>
                  <div className="text-base font-extrabold text-white tabular-nums">
                    {bulkParsedUsers.length}
                  </div>
                </div>
                <div className="rounded-xl bg-amber-500/20 p-2.5 border border-amber-300/30">
                  <div className="text-[10px] text-amber-100 uppercase font-bold">Skipped / Errors</div>
                  <div className="text-base font-extrabold text-white tabular-nums">
                    {bulkErrors.length} {bulkDuplicateCount > 0 ? `(${bulkDuplicateCount} dup)` : ''}
                  </div>
                </div>
              </div>
            )}
          </div>

          {bulkParsedUsers.length > 0 && (
            <div className="rounded-xl overflow-hidden border border-white/20 bg-white/95 text-slate-900">
              <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 font-bold text-[11px] text-slate-700 flex items-center justify-between">
                <span>Preview Ready Accounts ({bulkParsedUsers.length})</span>
                <span className="text-emerald-700">Passwords hashed securely before upload</span>
              </div>
              <div className="max-h-56 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Email</th>
                      <th className="py-2 px-3">Login ID</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3">Mobile</th>
                      <th className="py-2 px-3">Target</th>
                      <th className="py-2 px-3">1st-Login Reset</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bulkParsedUsers.slice(0, 50).map((u, i) => (
                      <tr key={`${u.email}-${i}`}>
                        <td className="py-1.5 px-3 font-bold text-slate-900">{u.name}</td>
                        <td className="py-1.5 px-3 font-mono">{u.email}</td>
                        <td className="py-1.5 px-3 font-mono text-slate-600">{u.username}</td>
                        <td className="py-1.5 px-3 font-bold">{u.role}</td>
                        <td className="py-1.5 px-3 font-mono">{u.mobile_number || '—'}</td>
                        <td className="py-1.5 px-3 font-mono">{u.daily_call_goal}</td>
                        <td className="py-1.5 px-3">
                          {u.must_change_password ? 'Required' : 'Optional'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {bulkParsedUsers.length > 50 && (
                  <div className="p-2 text-center text-[10px] text-slate-500 bg-slate-50 border-t border-slate-200">
                    Showing first 50 rows of {bulkParsedUsers.length} ready staff accounts.
                  </div>
                )}
              </div>
            </div>
          )}

          {bulkErrors.length > 0 && (
            <div className="rounded-xl p-3 bg-amber-500/15 border border-amber-300/35 text-amber-100 space-y-1 max-h-32 overflow-y-auto">
              <div className="font-bold text-[11px] uppercase">Skipped Rows / Warnings:</div>
              {bulkErrors.slice(0, 20).map((errMsg, idx) => (
                <div key={idx} className="text-[11px]">
                  • {errMsg}
                </div>
              ))}
              {bulkErrors.length > 20 && (
                <div className="text-[10px] opacity-80">...and {bulkErrors.length - 20} more warning(s).</div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/15">
            <button
              type="button"
              disabled={bulkIsImporting}
              onClick={() => setIsBulkModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={bulkParsedUsers.length === 0 || bulkIsImporting || bulkIsParsing}
              onClick={() => void handleConfirmBulkImport()}
              className="np-clay px-5 py-2 disabled:opacity-50 font-bold cursor-pointer inline-flex items-center gap-1.5"
            >
              {bulkIsImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {bulkIsImporting
                  ? 'Importing & Linking...'
                  : `Import ${bulkParsedUsers.length} Staff Account(s)`}
              </span>
            </button>
          </div>
        </div>
      </SpatialModal>
    </div>
  );
};
