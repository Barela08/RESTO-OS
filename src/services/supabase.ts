import { createClient } from '@supabase/supabase-js';

const rawSupabaseUrl: string =
  (import.meta.env?.VITE_SUPABASE_URL as string)?.trim() ||
  (import.meta.env?.NEXT_PUBLIC_SUPABASE_URL as string)?.trim() ||
  '';

const rawSupabaseAnonKey: string =
  (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY as string)?.trim() ||
  (import.meta.env?.VITE_SUPABASE_ANON_KEY as string)?.trim() ||
  (import.meta.env?.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY as string)?.trim() ||
  (import.meta.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY as string)?.trim() ||
  '';

export const isValidSupabaseUrl = (value?: string): value is string => {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.supabase.co');
  } catch {
    return false;
  }
};

export const isLiveSupabaseConfigured = (): boolean => {
  return (
    isValidSupabaseUrl(rawSupabaseUrl) &&
    !rawSupabaseUrl.includes('your-project') &&
    !rawSupabaseUrl.includes('demo-resto-os') &&
    !rawSupabaseUrl.includes('unconfigured') &&
    Boolean(rawSupabaseAnonKey) &&
    !rawSupabaseAnonKey.startsWith('your-') &&
    !rawSupabaseAnonKey.startsWith('demo-') &&
    !rawSupabaseAnonKey.startsWith('unconfigured')
  );
};

export const getSupabaseConfig = () => ({
  url: rawSupabaseUrl,
  hasAnonKey: Boolean(rawSupabaseAnonKey),
  isLive: isLiveSupabaseConfigured(),
});

// Safe inert client when Supabase env vars are absent (Firestore is the authoritative backend)
const safeClientUrl = isValidSupabaseUrl(rawSupabaseUrl)
  ? rawSupabaseUrl
  : 'https://unconfigured.supabase.co';
const safeClientKey = rawSupabaseAnonKey || 'unconfigured-anon-key';

export const supabase = createClient(safeClientUrl, safeClientKey, {
  auth: {
    persistSession: isLiveSupabaseConfigured(),
    autoRefreshToken: isLiveSupabaseConfigured(),
    detectSessionInUrl: isLiveSupabaseConfigured(),
  },
  realtime: {
    params: {
      eventsPerSecond: 15,
    },
  },
});
