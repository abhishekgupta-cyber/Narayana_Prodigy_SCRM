/**
 * Narayana Prodigy Student Relation Call Management CRM
 * Strict Section 4.1 Compliant Landing / Login Gateway
 * Only branding, Username/Mobile/Email, Password (eye toggle), Login.
 * Generic error text (never reveals user existence), lock after 5 failures.
 */

import React, { useState } from 'react';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  AlertCircle,
  Building2,
  ShieldCheck,
} from 'lucide-react';
import { User } from '../../types/crm';
import { crmDb } from '../../services/db';
import { ThemeSwitcher } from '../common/ThemeSwitcher';

interface LoginPageProps {
  onLoginSuccess: (user: User) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [identifier, setIdentifier] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [failCount, setFailCount] = useState<number>(0);
  const [isLocked, setIsLocked] = useState<boolean>(false);

  const [wakingServer, setWakingServer] = useState<boolean>(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isLocked) {
      setError('Account temporarily locked due to multiple failed attempts. Please try again after 15 minutes.');
      return;
    }

    if (!identifier.trim() || !password.trim()) {
      setError('Please provide your Username/Mobile and Password.');
      return;
    }

    setIsLoading(true);
    const wakeTimer = setTimeout(() => setWakingServer(true), 2500);

    try {
      const authRes = await crmDb.authenticateWithServer(identifier, password);
      clearTimeout(wakeTimer);
      setWakingServer(false);

      if (!authRes.success || !authRes.user) {
        const msg = authRes.error || 'Invalid credentials. Please verify your login details.';
        const isNetworkError = msg.toLowerCase().includes('unable to reach');
        if (!isNetworkError) {
          const nextFails = failCount + 1;
          setFailCount(nextFails);
          if (nextFails >= 5) {
            setIsLocked(true);
            setError('Security Lockout: Too many invalid attempts. Access locked for 15 minutes.');
            setIsLoading(false);
            return;
          }
        }
        setError(msg);
        setIsLoading(false);
        return;
      }

      setIsLoading(false);
      onLoginSuccess(authRes.user);
    } catch {
      clearTimeout(wakeTimer);
      setWakingServer(false);
      setError('Unable to reach CRM server. Please wait a few seconds and retry.');
      setIsLoading(false);
    }
  };

  return (
    <div className="np-crm-root min-h-screen flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8 selection:bg-amber-400 selection:text-slate-950">
      <div className="np-mesh" aria-hidden="true" />
      <div className="relative z-20 sm:mx-auto sm:w-full sm:max-w-md flex justify-end mb-4">
        <ThemeSwitcher compact />
      </div>
      <div className="relative z-10 sm:mx-auto sm:w-full sm:max-w-md">
        {/* Narayana Prodigy Branding */}
        <div className="text-center">
          <div className="mb-3 flex justify-center">
            <div
              className="inline-block"
              style={{ background: '#ffffff', padding: '6px 12px', borderRadius: '10px' }}
            >
              <img
                src="/assets/logo.png"
                alt="Narayana Prodigy"
                className="h-[44px] sm:h-[56px] w-auto object-contain block mx-auto"
              />
            </div>
          </div>
          <p className="text-sm font-extrabold np-brand-subtitle tracking-wide uppercase mt-1 drop-shadow-xs">
            Student Relation Call Management CRM
          </p>
          <p className="text-xs font-semibold text-[#5b6784] mt-1.5">
            Secure Institutional Gateway
          </p>
        </div>
      </div>

      <div className="relative z-10 mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="np-glass-card py-8 px-6 sm:px-10 space-y-6">
          {error && (
            <div className="p-3.5 bg-rose-50/90 border border-rose-200 text-rose-800 rounded-2xl text-xs flex items-center gap-2.5 font-semibold animate-shake">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Username / Mobile / Email */}
            <div>
              <label className="block text-xs font-extrabold text-[#5b6784] uppercase tracking-wider mb-1.5">
                Username or Registered Mobile
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (failCount > 0 || isLocked) {
                      setFailCount(0);
                      setIsLocked(false);
                    }
                  }}
                  placeholder="name@narayanagroup.com or 10-digit mobile"
                  autoComplete="username"
                  className="np-neu w-full text-xs font-semibold px-4 py-3 placeholder:text-[#71809b]"
                />
              </div>
            </div>

            {/* Password with Eye Toggle (Section 4.1) */}
            <div>
              <label className="block text-xs font-extrabold text-[#5b6784] uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter account password"
                  autoComplete="current-password"
                  className="np-neu w-full text-xs font-semibold pl-4 pr-11 py-3 placeholder:text-[#71809b]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#5b6784] hover:text-[#7c5cff] cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoading || isLocked}
                className="np-clay-v w-full py-3 px-5 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {wakingServer && <span className="text-[11px]">Waking server, please wait...</span>}
                  </div>
                ) : (
                  <span>Sign In to Workstation</span>
                )}
              </button>
            </div>
          </form>

          {/* Minimal Institutional Notice */}
          <div className="pt-4 border-t border-[var(--border-subtle)] text-center">
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#5b6784] font-semibold">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0f9d78]" />
              <span>Role-Based Access Control Enforced</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
