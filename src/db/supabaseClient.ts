/// <reference types="vite/client" />
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

function isPublicKey(value: string): boolean {
  if (/^sb_publishable_[\w-]{20,}$/.test(value)) return true;
  // Legacy anon keys are JWTs. Never accept a service role key.
  try {
    const parts = value.split('.');
    return parts.length === 3 && JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon';
  } catch {
    return false;
  }
}

if (!url || !/^https:\/\/[\w.-]+(:\d+)?\/?$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(url) || !key || !isPublicKey(key)) {
  throw new Error('Configure VITE_SUPABASE_URL and a public VITE_SUPABASE_ANON_KEY before starting the journal.');
}

export const supabase = createClient(url, key, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
