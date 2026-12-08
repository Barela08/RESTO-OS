import React, { useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { Button } from '../../components/ui/Button';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  ShieldCheck,
  HelpCircle,
} from 'lucide-react';
import { getDashboardForRole } from '../../app/guards/RoleBasedGuard';
import { RestoLogo } from '../../components/common/RestoLogo';
import { PWAInstallControl } from '../../components/common/PWAInstallControl';

export const StaffLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { loginAsync, authError } = useAuthStore();

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const stateError = (location.state as { error?: string } | null)?.error || authError || null;
  const [errorMessage, setErrorMessage] = useState<string | null>(stateError);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [forgotPasswordMsg, setForgotPasswordMsg] = useState(false);

  const fromLocation = (location.state as { from?: { pathname: string } })?.from?.pathname;

  const navigateForRole = (role: Parameters<typeof getDashboardForRole>[0]) => {
    const profile = useAuthStore.getState().currentProfile;
    const targetDashboard = getDashboardForRole(role, profile);
    const targetBase = targetDashboard.split('?')[0];
    let destination = targetDashboard;
    if (fromLocation && fromLocation.startsWith(targetBase)) {
      destination = fromLocation;
    }
    navigate(destination, { replace: true });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setForgotPasswordMsg(false);

    if (!loginId.trim() || !password) {
      setErrorMessage('Please enter both Login ID and Password.');
      return;
    }

    setIsLoading(true);

    try {
      const result = await loginAsync(loginId.trim(), password);

      if (!result.success || !result.role) {
        setErrorMessage(result.error || 'Invalid login credentials.');
        if (result.errorCode === 'LOCKED' && result.lockedUntil) {
          setLockedUntil(result.lockedUntil);
        }
        setIsLoading(false);
        return;
      }

      navigateForRole(result.role);
    } catch (err: any) {
      setErrorMessage(err.message || 'An error occurred during authentication.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1220] flex items-center justify-center p-4 text-white font-sans select-none">
      <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-3xl p-8 shadow-2xl relative">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <RestoLogo
            size="xl"
            className="mx-auto mb-3 shadow-lg ring-4 ring-slate-800/80"
          />
          <h1 className="text-2xl font-black tracking-wide text-white">RESTO OS</h1>
          <p className="text-[11px] font-bold uppercase tracking-widest text-brand-orange mt-0.5">
            A product of HackifyPro
          </p>
          <p className="text-xs text-slate-400 mt-1 font-medium">
            Unified Staff Terminal & Management Authentication
          </p>
        </div>

        {/* Error / Lockout Banner */}
        {errorMessage && (
          <div className="mb-4 p-3.5 bg-red-950/80 border border-red-800 text-red-200 rounded-2xl text-xs flex items-start gap-2.5 shadow-sm animate-pulse-subtle">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">{errorMessage}</p>
              {lockedUntil && (
                <p className="text-[11px] text-red-300 mt-1">
                  Brute force rate limit enforced: Locked until {new Date(lockedUntil).toLocaleTimeString()}.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Forgot Password Notice */}
        {forgotPasswordMsg && (
          <div className="mb-4 p-3 bg-blue-950/80 border border-blue-800 text-blue-200 rounded-2xl text-xs flex items-start gap-2 shadow-sm">
            <HelpCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Password Reset Policy</p>
              <p className="text-[11px] text-blue-300 mt-0.5">
                Staff credentials can be reset directly by the restaurant Owner or Administrator in the Staff Management console.
              </p>
            </div>
          </div>
        )}

        {/* Authentication Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="staff-login-id" className="block text-xs font-bold text-slate-300 mb-1.5">
              Login ID / Username or Email
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="staff-login-id"
                type="text"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="Enter your assigned email or login ID"
                className="w-full pl-10 pr-4 py-3 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-orange focus:ring-1 focus:ring-brand-orange transition-all"
                required
                autoComplete="username"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="staff-password" className="block text-xs font-bold text-slate-300">
                Password
              </label>
              <button
                type="button"
                onClick={() => setForgotPasswordMsg(!forgotPasswordMsg)}
                className="text-[11px] text-brand-orange hover:underline font-semibold"
              >
                Forgot Password?
              </button>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="staff-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full pl-10 pr-10 py-3 bg-slate-900 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-orange focus:ring-1 focus:ring-brand-orange transition-all font-mono"
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            variant="orange"
            size="lg"
            className="w-full mt-2 font-bold shadow-lg"
            disabled={isLoading}
          >
            {isLoading ? 'Verifying Credentials...' : 'Authorize & Open Terminal'}
          </Button>
        </form>

        {/* Security Assurance Badge & Navigation */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 space-y-3">
          <div className="flex justify-center">
            <PWAInstallControl role="waiter" variant="dark" compactOnMobile={false} />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-green-500" />
              <span>Server-Verified Sessions</span>
            </span>
            <span className="font-mono text-[10px]">HackifyPro Cloud POS</span>
          </div>
          <div className="flex items-center justify-between text-xs pt-1">
            <Link to="/admin/login" className="text-brand-orange hover:underline font-semibold">
              Admin Console Login →
            </Link>
            <Link to="/home" className="text-slate-400 hover:text-slate-200 transition-colors">
              Customer Menu
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
