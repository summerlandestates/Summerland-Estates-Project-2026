import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

interface LinkedInSignInProps {
  onStart?: () => void;
  onError?: (message: string) => void;
  disabled?: boolean;
}

function LinkedInIcon() {
  return (
    <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="#0A66C2">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.225 0z" />
    </svg>
  );
}

// "Continue with LinkedIn" — Supabase linkedin_oidc OAuth flow. The consent
// screen runs on linkedin.com and shows OUR app name/logo (the OAuth client
// is registered under Summerland), then redirects through /auth/callback.
export default function LinkedInSignIn({ onStart, onError, disabled = false }: LinkedInSignInProps) {
  const { signInWithLinkedIn } = useAuth();
  const [pending, setPending] = useState(false);

  const handleClick = async () => {
    if (pending || disabled) return;
    setPending(true);
    onStart?.();
    const { error } = await signInWithLinkedIn();
    if (error) {
      setPending(false);
      onError?.(error.message || 'LinkedIn sign-in failed. Please try again.');
    }
    // On success the browser navigates away — no need to reset.
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || pending}
      className="mx-auto flex h-[44px] w-full max-w-[400px] items-center justify-center gap-3 rounded-full border border-[#DADCE0] bg-white px-6 text-sm font-medium text-[#1F1F1F] shadow-sm transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-70"
    >
      {pending ? <Loader2 className="h-5 w-5 animate-spin text-gray-500" /> : <LinkedInIcon />}
      {pending ? 'Redirecting to LinkedIn…' : 'Continue with LinkedIn'}
    </button>
  );
}
