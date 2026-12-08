import React from 'react';
import {
  User,
  BadgeCheck,
  Mail,
  Phone,
  Shield,
  Store,
  MapPin,
  Clock,
  Wifi,
  Volume2,
  Terminal,
  Calendar,
} from 'lucide-react';
import { Profile, Restaurant } from '../../types';
import { formatDateTime } from '../../utils/date';
import { notificationEventService } from '../../services/firebase/notificationEventService';
import { dbAdapter } from '../../services/databaseAdapter';

export interface StaffProfileStat {
  label: string;
  value: string | number;
  sublabel?: string;
  accentClass?: string;
}

interface StaffProfilePanelProps {
  role: 'waiter' | 'kitchen' | 'counter';
  profile: Profile | null;
  restaurant: Restaurant;
  terminalLabel?: string | null;
  stationLabel?: string | null;
  stats: StaffProfileStat[];
  extraActions?: React.ReactNode;
}

export const StaffProfilePanel: React.FC<StaffProfilePanelProps> = ({
  role,
  profile,
  restaurant,
  terminalLabel,
  stationLabel,
  stats,
  extraActions,
}) => {
  const diag = notificationEventService.getDiagnosticsSnapshot();
  const voiceSettings = dbAdapter.getVoiceSettings();

  const roleTitle =
    role === 'waiter'
      ? 'Floor Waiter & Captain'
      : role === 'kitchen'
      ? 'Kitchen Line / KDS Chef'
      : 'Cashier & Front Desk POS';

  const initials = (profile?.full_name || roleTitle)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="space-y-5">
      {/* Top Profile Identity Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-card">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-brand-orange to-brand-purple text-white font-black text-xl flex items-center justify-center shadow-lg shrink-0">
              {initials || <User className="w-7 h-7" />}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg sm:text-xl font-extrabold text-white truncate">
                  {profile?.full_name || 'Active Staff Member'}
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                    profile?.is_active !== false
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-red-500/15 text-red-300 border-red-500/40'
                  }`}
                >
                  {profile?.is_active !== false ? 'Active Duty' : 'Inactive'}
                </span>
              </div>
              <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{profile?.custom_role_name || roleTitle}</span>
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono">
                <span>Staff ID: {profile?.staff_id || profile?.id || 'Assigned'}</span>
                {profile?.username && <span>• @{profile.username}</span>}
                {profile?.role_id && <span>• Role: {profile.role_id.toUpperCase()}</span>}
              </div>
            </div>
          </div>

          {extraActions && <div className="shrink-0">{extraActions}</div>}
        </div>

        {/* Station Shift Summary Metrics */}
        {stats.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-5">
            {stats.map((st) => (
              <div
                key={st.label}
                className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1"
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  {st.label}
                </span>
                <p className={`text-lg sm:text-xl font-black tabular-nums ${st.accentClass || 'text-white'}`}>
                  {st.value}
                </p>
                {st.sublabel && (
                  <span className="text-[10px] text-slate-500 block">{st.sublabel}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Contact / Terminal Info + Restaurant & Branch Info */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Shield className="w-4 h-4 text-brand-orange" />
            <h4 className="font-extrabold text-sm uppercase tracking-wider text-white">
              Staff Account &amp; Terminal Information
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Mail className="w-3 h-3" /> Email Address
              </span>
              <p className="font-semibold text-slate-200 break-all">
                {profile?.email || 'Not configured'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Phone className="w-3 h-3" /> Mobile / Contact
              </span>
              <p className="font-mono font-semibold text-slate-200">
                {profile?.phone || 'Not configured'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Terminal className="w-3 h-3" /> Assigned Terminal / Desk
              </span>
              <p className="font-semibold text-amber-300">
                {terminalLabel ||
                  profile?.assigned_terminal_name ||
                  stationLabel ||
                  roleTitle}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3" /> Last Login
              </span>
              <p className="font-mono text-slate-300">
                {profile?.last_login_at ? formatDateTime(profile.last_login_at) : 'Current active session'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Wifi className="w-3 h-3" /> Realtime Sync
              </span>
              <p
                className={`font-bold ${
                  diag.firestoreConnected === 'CONNECTED' ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {diag.firestoreConnected === 'CONNECTED'
                  ? 'Live Cloud Sync Connected'
                  : diag.firebaseConfigured
                  ? diag.firestoreConnected
                  : 'Local Terminal Mode'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Volume2 className="w-3 h-3" /> Audio &amp; Voice Alerts
              </span>
              <p className="font-semibold text-slate-200">
                {voiceSettings.voice_enabled
                  ? `Voice ON (${voiceSettings.language === 'hi' ? 'Hindi' : 'English'})`
                  : 'Chime Alerts Only'}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Store className="w-4 h-4 text-brand-purple" />
            <h4 className="font-extrabold text-sm uppercase tracking-wider text-white">
              Restaurant &amp; Branch Information
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1 sm:col-span-2">
              <span className="text-[10px] uppercase font-bold text-slate-500">Restaurant Name</span>
              <p className="font-extrabold text-white text-sm">{restaurant.name}</p>
              {restaurant.tagline && (
                <p className="text-[11px] text-slate-400">{restaurant.tagline}</p>
              )}
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1 sm:col-span-2">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <MapPin className="w-3 h-3" /> Branch Address
              </span>
              <p className="text-slate-200">
                {restaurant.address}
                {restaurant.city ? `, ${restaurant.city}` : ''}
                {restaurant.postal_code ? ` - ${restaurant.postal_code}` : ''}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500">Branch Support Phone</span>
              <p className="font-mono font-semibold text-slate-200">{restaurant.phone}</p>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Calendar className="w-3 h-3" /> GSTIN / FSSAI
              </span>
              <p className="font-mono text-[11px] text-slate-300">
                {restaurant.gstin || '29ABCDE1234F1Z5'} · {restaurant.fssai_license || '11223344556677'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
