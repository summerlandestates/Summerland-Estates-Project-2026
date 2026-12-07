import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { Loader2 } from 'lucide-react';

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const handled = useRef(false);

  useEffect(() => {
    const finish = async () => {
      if (handled.current) return;
      handled.current = true;

      // Supabase parses tokens from the URL hash automatically on load.
      // Give the client a moment, then check for a session.
      let session = null;
      for (let i = 0; i < 20; i++) {
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          session = data.session;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      if (!session?.user) {
        navigate('/login');
        return;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('role, status, application_data')
        .eq('id', session.user.id)
        .maybeSingle();

      // New social sign-up: no profile row exists yet. Create a minimal one so
      // the account works everywhere, then send them into the join flow to
      // finish their application (fewest steps, per the spec).
      if (!profile) {
        const meta = session.user.user_metadata || {};
        await supabase.from('profiles').insert({
          id: session.user.id,
          email: session.user.email,
          full_name: meta.full_name || meta.name || session.user.email,
          status: 'pending',
        }).then(({ error }) => {
          if (error) console.error('Auto-profile creation failed:', error);
        });
        sessionStorage.removeItem('authRedirect');
        // Job-gated signups return straight to the job (Apply unlocked);
        // everyone else continues into the join/application flow.
        try {
          const next = sessionStorage.getItem('post_auth_next');
          if (next && next.startsWith('/') && !next.startsWith('//')) {
            sessionStorage.removeItem('post_auth_next');
            navigate(next, { replace: true });
            return;
          }
        } catch {}
        navigate('/add-listing', { replace: true });
        return;
      }

      const status =
        profile?.status ||
        profile?.application_data?.account_status ||
        session.user.user_metadata?.account_status;

      // Return the user to the page they were trying to reach, if any.
      const stored = sessionStorage.getItem('authRedirect');
      const returnTo =
        stored && stored.startsWith('/') && !stored.startsWith('//') ? stored : null;
      if (returnTo) sessionStorage.removeItem('authRedirect');

      if (profile?.role === 'admin') {
        navigate(returnTo || '/admin/dashboard', { replace: true });
      } else if (status === 'pending') {
        navigate('/registration-pending', { replace: true });
      } else {
        navigate(returnTo || '/dashboard', { replace: true });
      }
    };

    finish();
  }, [navigate]);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
      <Loader2 className="w-10 h-10 animate-spin text-[#A89F91]" />
      <p className="text-muted-foreground">Signing you in...</p>
    </div>
  );
}
