/**
 * Narayana Prodigy Student Relation Call Management CRM
 * Root Application Container with Rigid RBAC, Session Authority & Zero Leakage
 */

import React, { useState, useEffect } from 'react';
import { AcademicSession, ImpersonationInfo, User } from './types/crm';
import { crmDb } from './services/db';
import { Navbar } from './components/layout/Navbar';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { MentorWorkstation } from './components/mentor/MentorWorkstation';
import { FacultyWorkstation } from './components/faculty/FacultyWorkstation';
import { PrismaSchemaModal } from './components/common/PrismaSchemaModal';
import { TestRunnerModal } from './components/common/TestRunnerModal';
import { ManualReminderRequest } from './components/common/NotificationCenter';
import { LoginPage } from './components/auth/LoginPage';
import { useThemeMode } from './services/theme';

const getDefaultTabForRole = (role?: User['role']): string => {
  if (role === 'SUPER_ADMIN') return 'dashboard';
  if (role === 'FACULTY') return 'faculty-dashboard';
  return 'todays-priorities';
};

export default function App() {
  useThemeMode();
  // Authentication State
  const [authenticatedUser, setAuthenticatedUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem('narayana_crm_auth_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Global Academic Session State (Section 5)
  const [activeSession, setActiveSession] = useState<AcademicSession>(() => {
    return crmDb.getActiveSession();
  });
  const [allSessions, setAllSessions] = useState<AcademicSession[]>(() => {
    return crmDb.getSessions();
  });

  // Active Navigation Tab
  const [activeTab, setActiveTab] = useState<string>(() => {
    return getDefaultTabForRole(authenticatedUser?.role);
  });

  const [trackedMentorRequest, setTrackedMentorRequest] = useState<{ mentorId: string; ts: number } | null>(null);
  const [manualReminderRequest, setManualReminderRequest] = useState<ManualReminderRequest | null>(null);
  const [impersonatedBy, setImpersonatedBy] = useState<ImpersonationInfo | null>(() =>
    crmDb.getImpersonationInfo()
  );

  const [showPrismaModal, setShowPrismaModal] = useState<boolean>(false);
  const [showTestRunnerModal, setShowTestRunnerModal] = useState<boolean>(false);

  // Restore authoritative server session & subscribe to real-time sync updates
  useEffect(() => {
    let active = true;

    const unsubscribe = crmDb.subscribe(() => {
      if (!active) return;
      setAllSessions([...crmDb.getSessions()]);
      setActiveSession(crmDb.getActiveSession());
      setImpersonatedBy(crmDb.getImpersonationInfo());
      setAuthenticatedUser((prev) => {
        if (!prev) return null;
        if (!crmDb.hasServerSession()) {
          try {
            localStorage.removeItem('narayana_crm_auth_session');
          } catch {}
          return null;
        }
        const latest = crmDb.getUsers().find((u) => u.id === prev.id);
        if (latest) {
          if (latest.status === 'INACTIVE') {
            crmDb.disconnectServerSync();
            try {
              localStorage.removeItem('narayana_crm_auth_session');
            } catch {}
            return null;
          }
          if (
            latest.name !== prev.name ||
            latest.department !== prev.department ||
            latest.role !== prev.role ||
            latest.email !== prev.email ||
            latest.username !== prev.username ||
            latest.mobile_number !== prev.mobile_number
          ) {
            if (latest.role !== prev.role) {
              setActiveTab(getDefaultTabForRole(latest.role));
            }
            const updated = {
              ...prev,
              name: latest.name,
              department: latest.department,
              role: latest.role,
              email: latest.email,
              username: latest.username,
              mobile_number: latest.mobile_number,
            };
            try {
              localStorage.setItem('narayana_crm_auth_session', JSON.stringify(updated));
            } catch {}
            return updated;
          }
        }
        return prev;
      });
    });

    if (authenticatedUser) {
      if (crmDb.hasServerSession()) {
        void crmDb.restoreServerSession().then((serverUser) => {
          if (!active) return;
          setImpersonatedBy(crmDb.getImpersonationInfo());
          if (!serverUser) {
            try {
              localStorage.removeItem('narayana_crm_auth_session');
            } catch {}
            setAuthenticatedUser(null);
          } else {
            setAuthenticatedUser(serverUser);
            try {
              localStorage.setItem('narayana_crm_auth_session', JSON.stringify(serverUser));
            } catch {}
          }
        });
      } else {
        // Legacy local-only stored session without server token: require clean server sign-in
        try {
          localStorage.removeItem('narayana_crm_auth_session');
        } catch {}
        setAuthenticatedUser(null);
      }
    }

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Handle Session Change (Section 5)
  const handleSelectSession = (sessionId: string) => {
    crmDb.setActiveSession(sessionId);
    setActiveSession(crmDb.getActiveSession());
  };

  // Handle Tab & Optional Section Anchor Scroll
  const handleSelectTab = (tab: string, anchorId?: string) => {
    setActiveTab(tab);
    if (anchorId) {
      setTimeout(() => {
        const el = document.getElementById(anchorId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Handle Login
  const handleLoginSuccess = (user: User) => {
    setAuthenticatedUser(user);
    setAllSessions([...crmDb.getSessions()]);
    setActiveSession(crmDb.getActiveSession());
    try {
      localStorage.setItem('narayana_crm_auth_session', JSON.stringify(user));
    } catch (e) {
      console.warn('Failed to save session:', e);
    }

    setActiveTab(getDefaultTabForRole(user.role));
  };

  // Handle Logout
  const handleLogout = () => {
    void crmDb.logoutFromServer();
    setImpersonatedBy(null);
    try {
      localStorage.removeItem('narayana_crm_auth_session');
    } catch (e) {
      console.warn('Failed to clear session:', e);
    }
    setAuthenticatedUser(null);
  };

  // Super Admin Direct Login into another active user's account
  const handleDirectLogin = async (targetUser: User) => {
    const res = await crmDb.directLoginAsUserAsync(targetUser.id);
    setAuthenticatedUser(res.user);
    setImpersonatedBy(res.impersonatedBy || null);
    setActiveTab(getDefaultTabForRole(res.user.role));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Return to original Super Admin session
  const handleReturnToAdmin = async () => {
    const res = await crmDb.returnToAdminAsync();
    setAuthenticatedUser(res.user);
    setImpersonatedBy(null);
    setActiveTab('settings');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Unauthenticated State: Section 4.1 Strict Zero-Leakage Login Gateway
  if (!authenticatedUser) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  // Authenticated State: Strict Role-Based View
  return (
    <div className="np-crm-root min-h-screen flex flex-col selection:bg-amber-400 selection:text-slate-950">
      <div className="np-mesh" aria-hidden="true" />
      {/* Floating Tilted Spatial Navy Sidebar (lg+) + Liquid Glass Topbar */}
      <Navbar
        currentUser={authenticatedUser}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        activeSession={activeSession}
        allSessions={allSessions}
        onSelectSession={handleSelectSession}
        onLogout={handleLogout}
        impersonatedBy={impersonatedBy}
        onReturnToAdmin={handleReturnToAdmin}
        manualReminderRequest={manualReminderRequest}
      />

      {/* Main Dynamic Workspace with strict role boundaries */}
      <main className="relative z-10 flex-1 pb-16 lg:pl-[264px]">
        {authenticatedUser.role === 'SUPER_ADMIN' ? (
          <AdminDashboard
            currentUser={authenticatedUser}
            initialTab={activeTab}
            activeSessionId={activeSession.id}
            trackedMentorRequest={trackedMentorRequest}
            onTrackMentor={(mentorId) => {
              setTrackedMentorRequest({ mentorId, ts: Date.now() });
              setActiveTab('mentor-tracking');
            }}
            onDirectLogin={handleDirectLogin}
            onRequestManualReminder={(req) => {
              setManualReminderRequest({ ...req, ts: Date.now() });
            }}
            onOpenPrismaSchema={() => setShowPrismaModal(true)}
            onOpenTestRunner={() => setShowTestRunnerModal(true)}
          />
        ) : authenticatedUser.role === 'FACULTY' ? (
          <FacultyWorkstation
            currentUser={authenticatedUser}
            activeSessionId={activeSession.id}
            initialTab={
              activeTab === 'faculty-students' ||
              activeTab === 'faculty-calls' ||
              activeTab === 'faculty-notes' ||
              activeTab === 'faculty-dashboard'
                ? activeTab
                : 'faculty-dashboard'
            }
            onSelectTab={(tab) => setActiveTab(tab)}
          />
        ) : (
          <MentorWorkstation
            currentUser={authenticatedUser}
            activeSessionId={activeSession.id}
            initialTab={
              activeTab === 'my-students' ||
              activeTab === 'assigned-calls' ||
              activeTab === 'outreach-calls' ||
              activeTab === 'todays-call-log' ||
              activeTab === 'todays-priorities'
                ? activeTab
                : 'todays-priorities'
            }
            onSelectTab={(tab) => setActiveTab(tab)}
          />
        )}
      </main>

      {/* Minimal Footer Audit Signature */}
      <footer className="relative z-10 px-4 sm:px-6 pb-5 lg:pl-[264px] text-center text-xs print:hidden">
        <div className="max-w-[1600px] mx-auto np-top-liquid px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <strong className="text-[#14213d] font-extrabold">Narayana Prodigy</strong>
            <span className="opacity-40">·</span>
            <span className="text-[#5b6784] font-semibold">Calling Analytics &amp; Student Relations</span>
          </div>
          <div className="flex items-center gap-3 text-[#5b6784] text-[11px]">
            <span>Active Session: <strong className="text-[#14213d]">{authenticatedUser.name}</strong></span>
            <span>·</span>
            <button
              onClick={handleLogout}
              className="np-clay-rose px-3 py-1 text-[11px] font-bold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </footer>

      {/* Prisma Schema Modal */}
      {showPrismaModal && (
        <PrismaSchemaModal onClose={() => setShowPrismaModal(false)} />
      )}

      {/* Acceptance Test Runner Modal */}
      {showTestRunnerModal && (
        <TestRunnerModal onClose={() => setShowTestRunnerModal(false)} />
      )}
    </div>
  );
}
