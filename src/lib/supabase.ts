import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isDbConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isDbConfigured) {
  console.info('[Mock Ninja] No Supabase credentials found — running in demo mode. UI is fully functional but data will not persist.');
}

export const supabase = createClient(supabaseUrl || 'https://placeholder.supabase.co', supabaseAnonKey || 'placeholder', {
  auth: {
    persistSession: isDbConfigured,
    autoRefreshToken: isDbConfigured,
    detectSessionInUrl: isDbConfigured,
  },
});
