import React, { useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { Button } from '../../components/ui/Button';
import { RestoLogo } from '../../components/common/RestoLogo';
import { PWAInstallControl } from '../../components/common/PWAInstallControl';
import { Lock, User, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { getDashboardForRole } from '../../app/guards/RoleBasedGuard';

export const AdminLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { loginAsync } = useAuthStore();

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const from = (location.state as { from?: { pathname: string } })?.from?.pathname;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!loginId.trim() || !password) {
      setError('Please enter your login identifier and password.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await loginAsync(loginId.trim(), password);
      if (!res.success || !res.role) {
        setError(res.error || 'Invalid username or password.');
        setIsLoading(false);
        return;
      }

      // Role-Based & Terminal-Aware Automatic Redirection:
      const profile = useAuthStore.getState().currentProfile;
      const targetDashboard = getDashboardForRole(res.role, profile);
      const targetBase = targetDashboard.split('?')[0];
      const destination = from && from.startsWith(targetBase)
        ? from
        : targetDashboard;

      navigate(destination, { replace: true });
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1220] flex items-center justify-center p-4 text-white font-sans select-none">
      <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-3xl p-8 shadow-elevated">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <RestoLogo
            size="xl"
            className="mx-auto mb-3 shadow-lg border border-slate-700/70"
          />
          <h1 className="text-xl font-extrabold tracking-wide">RESTO OS</h1>
          <p className="text-[11px] font-bold uppercase tracking-widest text-brand-purple mt-0.5">
            A product of HackifyPro
          </p>
          <p className="text-xs text-slate-400 mt-1">Management & Administrative Console Login</p>
        </div>

        {error && (
          <div className="p-3 bg-red-950/80 border border-red-800 text-red-200 rounded-xl text-xs mb-4 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-login-id" className="block text-xs font-semibold text-slate-400 mb-1">
              Admin / Owner Email or Login ID
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-login-id"
                type="text"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="Enter your authorized email"
                className="w-full pl-9 pr-3 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-purple"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-400 mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full pl-9 pr-9 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-purple font-mono"
                required
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <Button type="submit" variant="primary" className="w-full mt-2" size="lg" disabled={isLoading}>
            {isLoading ? 'Verifying Credentials...' : 'Authorize & Open Dashboard'}
          </Button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-800 text-center space-y-3">
          <div className="flex justify-center">
            <PWAInstallControl role="admin" variant="dark" compactOnMobile={false} />
          </div>
          <Link to="/staff/login" className="block text-xs text-brand-purple hover:underline font-semibold">
            Switch to General Staff Terminal Login (Waiter, Kitchen, Counter) →
          </Link>
          <Link to="/home" className="block text-[11px] text-slate-400 hover:text-slate-200 transition-colors">
            ← Return to Customer Dining Menu
          </Link>
        </div>
      </div>
    </div>
  );
};
