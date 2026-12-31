import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'placeholder-key';

export const isSupabaseConfigured = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
// This app only uses password sign-in and explicit OTP verification. An old
// email fragment must never replace a signed-in account in this browser.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { detectSessionInUrl: false },
});

// OTP sessions are short-lived and isolated from the dashboard and other tabs.
let nextFlow = 0;
export function createEmailAuth() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      storageKey: 'tecido-no-email-otp-' + (++nextFlow),
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
}
