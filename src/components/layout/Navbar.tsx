import React, { useState } from 'react';
import {
  Menu,
  X,
  Users,
  FileSpreadsheet,
  PhoneCall,
  BarChart3,
  SlidersHorizontal,
  ChevronRight,
  LogOut,
  Layers,
  Calendar,
  Briefcase,
  History,
  FileText,
  UserCheck,
  CalendarCheck2,
  GraduationCap,
  ShieldAlert,
  ShieldCheck,
  ArrowLeft,
} from 'lucide-react';
import { AcademicSession, ImpersonationInfo, User } from '../../types/crm';
import { ManualReminderRequest, NotificationCenter } from '../common/NotificationCenter';
import { ThemeSwitcher } from '../common/ThemeSwitcher';
import { cleanMentorDisplayText } from '../../services/callQualityEngine';

interface NavbarProps {
  currentUser: User;
  activeTab: string;
  onSelectTab: (tab: string, anchorId?: string) => void;
  activeSession: AcademicSession;
  allSessions: AcademicSession[];
  onSelectSession: (sessionId: string) => void;
  onLogout: () => void;
  impersonatedBy?: ImpersonationInfo | null;
  onReturnToAdmin?: () => Promise<void>;
  manualReminderRequest?: ManualReminderRequest | null;
}

const ADMIN_MODULES = [
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3, accent: 'text-amber-400' },
  { id: 'mentor-tracking', label: 'Mentor Tracking', icon: UserCheck, accent: 'text-emerald-400' },
  { id: 'students', label: 'Student Directory', icon: Users, accent: 'text-blue-400' },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck2, accent: 'text-cyan-400' },
  { id: 'upload-center', label: 'Upload Center', icon: FileSpreadsheet, accent: 'text-teal-400' },
  { id: 'cross-batch', label: 'Cross-Batch', icon: Layers, accent: 'text-purple-400' },
  { id: 'leads', label: 'External Leads', icon: Briefcase, accent: 'text-sky-400' },
  { id: 'exam-analysis', label: 'Exam Analysis', icon: GraduationCap, accent: 'text-emerald-300' },
  { id: 'reports', label: 'Reports & Audit', icon: FileText, accent: 'text-indigo-400' },
  { id: 'call-quality', label: 'Call Quality Review', icon: ShieldCheck, accent: 'text-rose-400' },
  { id: 'settings', label: 'Users & Settings', icon: SlidersHorizontal, accent: 'text-slate-300' },
];

const MENTOR_MODULES = [
  { id: 'todays-priorities', label: "Today's Priorities", icon: BarChart3, accent: 'text-amber-400' },
  { id: 'my-students', label: 'My Students', icon: UserCheck, accent: 'text-blue-400' },
  { id: 'assigned-calls', label: 'Assigned Calls', icon: PhoneCall, accent: 'text-indigo-400' },
  { id: 'outreach-calls', label: 'Outreach Calls', icon: Briefcase, accent: 'text-cyan-400' },
  { id: 'todays-call-log', label: "Today's Call Log", icon: History, accent: 'text-emerald-400' },
];

const FACULTY_MODULES = [
  { id: 'faculty-dashboard', label: 'Faculty Dashboard', icon: BarChart3, accent: 'text-amber-400' },
  { id: 'faculty-students', label: 'Batch Students', icon: Users, accent: 'text-blue-400' },
  { id: 'faculty-calls', label: 'Assigned Calls', icon: PhoneCall, accent: 'text-indigo-400' },
  { id: 'faculty-notes', label: 'Faculty Notes', icon: FileText, accent: 'text-emerald-400' },
];

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  activeTab,
  onSelectTab,
  activeSession,
  allSessions,
  onSelectSession,
  onLogout,
  impersonatedBy,
  onReturnToAdmin,
  manualReminderRequest,
}) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [returningToAdmin, setReturningToAdmin] = useState(false);
  const isAdmin = currentUser.role === 'SUPER_ADMIN';
  const isFaculty = currentUser.role === 'FACULTY';

  const handleNavClick = (tab: string, anchorId?: string) => {
    onSelectTab(tab, anchorId);
    setIsDrawerOpen(false);
  };

  const activeModulesList = isFaculty ? FACULTY_MODULES : isAdmin ? ADMIN_MODULES : MENTOR_MODULES;

  const activeModuleTitle =
    activeModulesList.find((m) => m.id === activeTab)?.label ||
    (isFaculty ? 'Faculty Workstation' : isAdmin ? 'Calling Analytics Dashboard' : 'Mentor Workstation');

  return (
    <>
      {/* FLOATING SPATIAL TILTED NAVY SIDEBAR (Desktop lg+) */}
      <aside className="hidden lg:flex fixed top-[18px] left-[18px] h-[calc(100vh-36px)] w-[228px] flex-col np-sidebar-spatial p-3.5 z-40 select-none print:hidden">
        <div
          onClick={() => handleNavClick(isAdmin ? 'dashboard' : 'todays-priorities')}
          className="px-0.5 pt-0.5 pb-3.5 cursor-pointer flex flex-col items-center"
        >
          <div
            className="flex items-center justify-center"
            style={{ background: '#ffffff', padding: '6px 12px', borderRadius: '10px' }}
          >
            <img
              src="/assets/logo.png"
              alt="Narayana Prodigy"
              className="h-[36px] w-auto object-contain block mx-auto"
            />
          </div>
          <div className="text-[9px] text-[#9fb2d6] font-bold mt-2.5 text-center tracking-wider truncate">
            {isFaculty ? 'FACULTY PORTAL' : isAdmin ? 'CRM · MASTER OPERATIONS' : 'MENTOR WORKSTATION'}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#8198c1] px-3 py-1.5">
            Workspace
          </div>

          {activeModulesList.map((mod) => {
            const Icon = mod.icon;
            const isActive = activeTab === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => handleNavClick(mod.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-[12.5px] font-semibold cursor-pointer text-left ${
                  isActive
                    ? 'np-nav-active text-white'
                    : 'np-nav-item text-[#dce6ff] hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : mod.accent}`} />
                <span className="truncate">{mod.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 pt-3 border-t border-white/15 text-center text-[9px] text-[#9fb2d6] leading-relaxed">
          <div>EMPOWERING EVERY LEARNER</div>
        </div>
      </aside>

      {/* LIQUID GLASS FLOATING TOPBAR */}
      <header className="sticky top-0 z-30 lg:pl-[264px] px-3 sm:px-6 pt-[14px] sm:pt-[18px] pb-1 print:hidden space-y-2">
        {impersonatedBy && onReturnToAdmin && (
          <div className="max-w-[1600px] mx-auto px-4 py-2.5 rounded-2xl bg-amber-500 text-slate-950 border border-amber-300 shadow-lg flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-extrabold">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Direct Login Active: Viewing as <strong>{currentUser.name}</strong> ({currentUser.role === 'SUPER_ADMIN' ? 'Admin' : 'Mentor'}) · Initiated by {impersonatedBy.impersonatedByName}
              </span>
            </div>
            <button
              type="button"
              disabled={returningToAdmin}
              onClick={async () => {
                setReturningToAdmin(true);
                try {
                  await onReturnToAdmin();
                } finally {
                  setReturningToAdmin(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{returningToAdmin ? 'Returning...' : 'Return to Admin'}</span>
            </button>
          </div>
        )}
        <div className="max-w-[1600px] mx-auto np-top-liquid px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left: Mobile Drawer Trigger & Page Context */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-xl np-chip text-slate-700 cursor-pointer"
              aria-label="Open Navigation Menu"
              title="Open Navigation Menu"
            >
              <Menu className="w-5 h-5 text-[#14213d]" />
            </button>

            <button
              type="button"
              onClick={() => handleNavClick(isAdmin ? 'dashboard' : 'todays-priorities')}
              className="lg:hidden shrink-0 cursor-pointer flex items-center"
              aria-label="Narayana Prodigy Home"
            >
              <div
                className="flex items-center"
                style={{ background: '#ffffff', padding: '6px 12px', borderRadius: '10px' }}
              >
                <img
                  src="/assets/logo.png"
                  alt="Narayana Prodigy"
                  className="h-[28px] lg:h-[36px] w-auto object-contain block"
                />
              </div>
            </button>

            <div className="min-w-0">
              <strong className="block text-sm sm:text-[17px] font-extrabold text-[#102044] tracking-tight truncate">
                {activeTab === 'dashboard' ? 'Calling Analytics Dashboard' : activeModuleTitle}
              </strong>
              <small className="block text-[10px] font-semibold text-[#71809b] truncate">
                {isAdmin ? 'Track · Analyze · Optimize' : 'Narayana Prodigy · Mentor Portal'}
              </small>
            </div>
          </div>

          {/* Right: Neumorphic Session Selector + Liquid NotificationCenter + Profile + Clay Sign Out */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden md:flex items-center gap-2 np-neu px-3 py-1.5 text-xs">
              <Calendar className="w-3.5 h-3.5 text-[#7c5cff]" />
              <span className="text-[#71809b] font-semibold text-[11px]">Session:</span>
              <select
                value={activeSession.id}
                onChange={(e) => onSelectSession(e.target.value)}
                className="bg-transparent border-0 shadow-none! p-0! font-extrabold text-[#102044] text-xs focus:outline-none cursor-pointer"
              >
                {allSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <ThemeSwitcher compact className="hidden md:inline-flex" />

            {/* In-CRM Notification Center Bell + Popover + Admin Reminder Modal */}
            <NotificationCenter
              currentUser={currentUser}
              manualRequest={manualReminderRequest}
            />

            <div className="flex items-center gap-2.5 pl-2 border-l border-[var(--border-subtle)]">
              <div className="hidden sm:flex flex-col text-right">
                <span className="text-xs font-extrabold text-[#102044] flex items-center justify-end gap-1.5">
                  <span>{cleanMentorDisplayText(currentUser.name)}</span>
                  {isAdmin ? (
                    <span className="np-badge y text-[9px] py-0.5! px-2!">
                      ADMIN
                    </span>
                  ) : (
                    <span className="np-badge v text-[9px] py-0.5! px-2!">
                      MENTOR
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-semibold text-[#71809b] truncate max-w-[140px]">
                  {cleanMentorDisplayText(currentUser.department) || 'Academic Operations'}
                </span>
              </div>

              <button
                type="button"
                onClick={onLogout}
                className="np-clay-v flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold cursor-pointer"
                title="Sign out of session"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </div>

        {/* MOBILE / TABLET COMPACT HORIZONTAL SPATIAL MODULE BAR */}
        <div className="lg:hidden mt-2.5 np-sidebar-spatial transform-none! px-2.5 py-2 flex items-center gap-1.5 overflow-x-auto">
          {activeModulesList.map((mod) => {
            const Icon = mod.icon;
            const isActive = activeTab === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => handleNavClick(mod.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'np-nav-active text-white'
                    : 'np-nav-item text-[#dce6ff] hover:text-white'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-white' : mod.accent}`} />
                <span>{mod.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* MOBILE / TABLET HAMBURGER DRAWER */}
      {isDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden np-spatial-veil">
          <div
            className="fixed inset-0"
            onClick={() => setIsDrawerOpen(false)}
          />

          <div className="relative flex-1 flex flex-col max-w-[85vw] sm:max-w-xs w-full np-sidebar-spatial transform-none! rounded-r-[30px]! rounded-l-none! text-[#e8efff] shadow-2xl z-50 animate-slide-right">
            <div className="p-4 border-b border-white/15 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div
                  className="inline-block"
                  style={{ background: '#ffffff', padding: '6px 12px', borderRadius: '10px' }}
                >
                  <img
                    src="/assets/logo.png"
                    alt="Narayana Prodigy"
                    className="h-[36px] w-auto object-contain block"
                  />
                </div>
                <p className="text-[10px] text-[#9fb2d6] font-semibold mt-1.5">
                  Student Relation CRM
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                className="p-1.5 rounded-xl text-[#c2d2ed] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-white/5 border-b border-white/10 flex items-center justify-between gap-2">
              <div>
                <div className="text-[9px] font-bold text-[#9fb2d6] uppercase tracking-wider">
                  Authenticated Session
                </div>
                <div className="text-xs font-bold text-white mt-0.5">{cleanMentorDisplayText(currentUser.name)}</div>
                <div className="text-[10px] text-[#c2d2ed]">
                  {isFaculty ? 'Faculty Member' : isAdmin ? 'Administrator' : 'Academic Mentor'} · {cleanMentorDisplayText(currentUser.department) || 'Academic Operations'}
                </div>
              </div>
            </div>

            <div className="px-3.5 py-2.5 border-b border-white/10">
              <label className="block text-[9px] font-bold text-[#9fb2d6] uppercase tracking-wider mb-1.5">
                Appearance Theme
              </label>
              <ThemeSwitcher compact className="w-full justify-between" />
            </div>

            <div className="px-3.5 py-2.5 border-b border-white/10">
              <label className="block text-[9px] font-bold text-[#9fb2d6] uppercase tracking-wider mb-1">
                Academic Session
              </label>
              <select
                value={activeSession.id}
                onChange={(e) => onSelectSession(e.target.value)}
                className="w-full p-2 rounded-xl bg-[#0d2b61] border border-white/20 text-white text-xs font-bold"
              >
                {allSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#8198c1] px-2.5 py-1">
                Navigation Modules
              </div>
              {activeModulesList.map((mod) => {
                const Icon = mod.icon;
                const isActive = activeTab === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => handleNavClick(mod.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold cursor-pointer ${
                      isActive ? 'np-nav-active text-white' : 'np-nav-item text-[#d8e4fa]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className={`w-4 h-4 ${isActive ? 'text-white' : mod.accent}`} />
                      <span>{mod.label}</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                  </button>
                );
              })}
            </div>

            <div className="p-3 border-t border-white/15 flex items-center justify-center gap-2 text-[10px] text-[#9fb2d6]">
              <span>Narayana Prodigy CRM · Master Edition</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
