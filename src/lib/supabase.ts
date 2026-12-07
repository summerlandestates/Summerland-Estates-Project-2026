import { createClient } from '@supabase/supabase-js';

// Route all Supabase traffic through our own domain (/api/supa → *.supabase.co
// upstream). Some visitor networks/ad blockers can't reach supabase.co directly
// and every REST call would time out; the proxy forwards apikey + Authorization
// headers verbatim so RLS behaves identically.
const supabaseUrl = typeof window !== 'undefined'
  ? `${window.location.origin}/api/supa`
  : import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
