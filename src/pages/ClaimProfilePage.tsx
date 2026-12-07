import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';
import SEOHead from '../components/SEOHead';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { BadgeCheck, Mail, Trash2, Loader2, ArrowLeft, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

interface TokenInfo {
  action: 'claim' | 'remove';
  expiresAt: string;
  listing: {
    id: string;
    slug: string;
    name: string;
    role: string;
    location: string;
    city: string | null;
    state: string | null;
    hasEmail: boolean;
  };
}

type Stage = 'request' | 'sent' | 'verify' | 'done' | 'error';

export default function ClaimProfilePage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const actionParam = searchParams.get('action') === 'remove' ? 'remove' : 'claim';

  const [stage, setStage] = useState<Stage>('request');
  const [info, setInfo] = useState<TokenInfo | null>(null);
  const [contact, setContact] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token || !id) return;
    (async () => {
      try {
        const res = await fetch(`/api/unclaimed/token/${token}`);
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          setMessage(j.error || 'This link is invalid or has expired.');
          setStage('error');
          return;
        }
        const data: TokenInfo = await res.json();
        setInfo(data);
        setStage('verify');
      } catch {
        setMessage('Could not verify this link. Please try again.');
        setStage('error');
      }
    })();
  }, [token, id]);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact.trim() || !id) return;
    setBusy(true);
    try {
      const res = await fetch('/api/unclaimed/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listing: id, contact: contact.trim(), action: actionParam }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || 'Something went wrong. Please try again.');
        return;
      }
      setMessage(j.message || 'If those details match a profile on file, a verification link is on its way.');
      setStage('sent');
    } catch {
      toast.error('Network error — please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/unclaimed/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, fullName: fullName.trim(), password }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || 'Claim failed. Please try again.');
        return;
      }
      setStage('done');
    } catch {
      toast.error('Network error — please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/unclaimed/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error || 'Removal failed. Please try again.');
        return;
      }
      setStage('done');
    } catch {
      toast.error('Network error — please try again.');
    } finally {
      setBusy(false);
    }
  };

  const isRemove = info?.action === 'remove' || (!token && actionParam === 'remove');

  return (
    <div className="min-h-screen bg-[#f7f3ee] page-transition">
      <SEOHead
        title="Claim Your Profile - Summerland Estates"
        description="Verify ownership of your Summerland Estates profile."
        canonical="/claim-profile"
      />
      <NavBar currentPage="" />
      <main className="pt-32 pb-16">
        <div className="container mx-auto px-4 max-w-xl">
          <Link to="/search" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground mb-6">
            <ArrowLeft className="w-4 h-4 mr-1" /> Back to Search
          </Link>

          <Card className="rounded-[24px] border border-[#e8dfd3] bg-white shadow-sm">
            <CardContent className="p-6 sm:p-8">
              {/* Stage: request verification (no token) */}
              {stage === 'request' && (
                <div className="text-center">
                  <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${isRemove ? 'bg-red-50 text-red-500' : 'bg-[#A89F91]/10 text-[#A89F91]'}`}>
                    {isRemove ? <Trash2 className="h-7 w-7" /> : <BadgeCheck className="h-7 w-7" />}
                  </div>
                  <h1 className="text-2xl font-heading font-bold text-[#23231f]">
                    {isRemove ? 'Remove this profile' : 'Claim this profile'}
                  </h1>
                  <p className="mt-2 text-sm text-[#6b665f]">
                    {isRemove
                      ? 'Enter the email address or phone number listed on the profile. We\'ll email a secure link to confirm — the profile is hidden immediately and permanently removed from future imports.'
                      : 'Enter the email address or phone number listed on the profile. We\'ll email a secure link so you can claim it, edit it, and start receiving messages.'}
                  </p>
                  <form onSubmit={handleRequest} className="mt-6 space-y-4 text-left">
                    <div>
                      <Label htmlFor="contact" className="text-sm font-medium text-[#3d3a34]">Email or phone on file</Label>
                      <Input
                        id="contact"
                        type="text"
                        value={contact}
                        onChange={(e) => setContact(e.target.value)}
                        placeholder="name@example.com or (555) 123-4567"
                        className="mt-1.5 rounded-xl"
                        required
                      />
                    </div>
                    <Button type="submit" disabled={busy || !contact.trim()} className="w-full rounded-full bg-[#A89F91] text-white hover:bg-[#948979]">
                      {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Mail className="w-4 h-4 mr-2" />}
                      Email me a verification link
                    </Button>
                  </form>
                  <p className="mt-4 text-xs text-[#8a857c]">
                    Wrong details on file? Email <a className="underline" href="mailto:summerlandestates@summerlandestates.com">summerlandestates@summerlandestates.com</a> for manual review.
                  </p>
                </div>
              )}

              {/* Stage: link sent */}
              {stage === 'sent' && (
                <div className="text-center py-6">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-50 text-green-600">
                    <Mail className="h-7 w-7" />
                  </div>
                  <h1 className="text-2xl font-heading font-bold text-[#23231f]">Check your inbox</h1>
                  <p className="mt-2 text-sm text-[#6b665f]">{message}</p>
                  <p className="mt-4 text-xs text-[#8a857c]">The link expires in 24 hours. Nothing changes until you confirm it.</p>
                </div>
              )}

              {/* Stage: verified — claim or remove */}
              {stage === 'verify' && info && (
                <div>
                  <div className="flex items-start gap-3 rounded-2xl bg-green-50 border border-green-200 px-4 py-3">
                    <ShieldCheck className="w-5 h-5 text-green-600 mt-0.5 shrink-0" />
                    <p className="text-sm text-green-800">
                      Identity verified — this link proves you control the contact on file for <strong>{info.listing.name}</strong>.
                    </p>
                  </div>

                  <div className="mt-5 rounded-xl border border-[#ece4d8] p-4">
                    <p className="font-semibold text-[#23231f]">{info.listing.name}</p>
                    <p className="text-sm text-[#6b665f]">{info.listing.role}{info.listing.location ? ` · ${info.listing.location}` : ''}</p>
                  </div>

                  {info.action === 'claim' ? (
                    <form onSubmit={handleClaim} className="mt-6 space-y-4">
                      <div>
                        <Label htmlFor="fullName" className="text-sm font-medium text-[#3d3a34]">Your full name</Label>
                        <Input id="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1.5 rounded-xl" required />
                      </div>
                      <div>
                        <Label htmlFor="password" className="text-sm font-medium text-[#3d3a34]">Choose a password</Label>
                        <Input id="password" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1.5 rounded-xl" required />
                        <p className="mt-1 text-xs text-[#8a857c]">At least 8 characters. You'll use this to log in.</p>
                      </div>
                      <Button type="submit" disabled={busy || !fullName.trim() || password.length < 8} className="w-full rounded-full bg-[#A89F91] text-white hover:bg-[#948979]">
                        {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <BadgeCheck className="w-4 h-4 mr-2" />}
                        Claim profile & create my account
                      </Button>
                    </form>
                  ) : (
                    <div className="mt-6">
                      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                        <p className="font-semibold">What happens when you remove this profile:</p>
                        <ul className="mt-1.5 list-disc pl-5 space-y-0.5 text-red-700">
                          <li>It's hidden from the directory immediately</li>
                          <li>You can undo this for 7 days</li>
                          <li>It's permanently erased within 30 days</li>
                          <li>The name and contact are added to our Do-Not-Import list so it never returns</li>
                        </ul>
                      </div>
                      <Button onClick={handleDelete} disabled={busy} className="mt-4 w-full rounded-full bg-red-600 text-white hover:bg-red-700">
                        {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Trash2 className="w-4 h-4 mr-2" />}
                        Yes, remove this profile
                      </Button>
                      <Button variant="ghost" onClick={() => navigate(`/profile/${info.listing.slug || info.listing.id}`)} className="mt-2 w-full rounded-full">
                        Keep my profile
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Stage: done */}
              {stage === 'done' && (
                <div className="text-center py-6">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-50 text-green-600">
                    <ShieldCheck className="h-7 w-7" />
                  </div>
                  <h1 className="text-2xl font-heading font-bold text-[#23231f]">
                    {isRemove ? 'Profile removed' : 'Profile claimed!'}
                  </h1>
                  <p className="mt-2 text-sm text-[#6b665f]">
                    {isRemove
                      ? 'Your profile has been hidden and scheduled for permanent removal. You can undo this within 7 days using the same link.'
                      : 'Your account is ready. Log in to edit your profile, add a photo, and start receiving messages.'}
                  </p>
                  <div className="mt-6 flex flex-col gap-2">
                    {isRemove ? (
                      <Button variant="outline" onClick={() => navigate('/search')} className="rounded-full">Back to Search</Button>
                    ) : (
                      <>
                        <Button onClick={() => navigate('/login')} className="rounded-full bg-[#A89F91] text-white hover:bg-[#948979]">Log in</Button>
                        <Button variant="outline" onClick={() => navigate('/search')} className="rounded-full">Back to Search</Button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Stage: error */}
              {stage === 'error' && (
                <div className="text-center py-6">
                  <h1 className="text-xl font-heading font-bold text-[#23231f]">Link problem</h1>
                  <p className="mt-2 text-sm text-[#6b665f]">{message || 'This link is invalid or has expired.'}</p>
                  <Button variant="outline" onClick={() => navigate(`/claim-profile/${id}`)} className="mt-4 rounded-full">Request a new link</Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
