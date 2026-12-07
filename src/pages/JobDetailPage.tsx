import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import NavBar from '@/components/NavBar';
import Footer from '@/components/Footer';
import SEOHead from '@/components/SEOHead';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { sendBackendNotification } from '@/utils/notifications';
import { checkMeteredAccess } from '@/lib/usage';
import UpgradePromptDialog from '@/components/UpgradePromptDialog';
import type { MeteredFeature } from '@/lib/plans';
import ReportButton from '@/components/ReportButton';
import MapLocationLink from '../components/MapLocationLink';
import { ArrowLeft, Briefcase, DollarSign, Calendar, Mail, Phone, User, Building2, Loader2, Send, CheckCircle, Lock } from 'lucide-react';

interface JobPosting {
  id: string;
  job_title: string;
  job_category: string;
  job_description: string;
  members_only?: boolean;
  location: string;
  salary_range: string;
  employment_types: string[];
  days_required: string[];
  hours_per_week: number | null;
  hours_per_day: number | null;
  start_time: string | null;
  end_time: string | null;
  schedule_notes: string | null;
  weekend_work_required: boolean;
  evening_work_required: boolean;
  overnight_stays_required: boolean;
  on_call_required: boolean;
  holidays_required: boolean;
  experience_required: string | null;
  qualifications: string | null;
  personality_fit: string | null;
  drivers_license_required: boolean;
  references_required: boolean;
  drug_test_required: boolean;
  benefits: string[];
  contact_name: string;
  contact_email: string;
  contact_phone: string | null;
  application_instructions: string | null;
  application_deadline: string | null;
  preferred_start_date: string | null;
  travel_required: boolean;
  relocation_assistance: boolean;
  created_at: string;
  user_id: string;
  status: string;
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [job, setJob] = useState<JobPosting | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [hasApplied, setHasApplied] = useState(false);
  const [applicationForm, setApplicationForm] = useState({
    name: '',
    email: '',
    phone: '',
    coverMessage: ''
  });
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [applicantCount, setApplicantCount] = useState(0);
  const [upgradeFeature, setUpgradeFeature] = useState<MeteredFeature | null>(null);
  const [upgradeLimit, setUpgradeLimit] = useState<number | null>(null);
  const isJobOwner = !!user && !!job && job.user_id === user.id;

  useEffect(() => {
    window.scrollTo(0, 0);
    if (id) {
      fetchJob();
      checkExistingApplication();
    }
  }, [id]);

  useEffect(() => {
    if (user && job) {
      checkExistingApplication();
    }
  }, [user, job]);

  const checkExistingApplication = async () => {
    if (!user || !id) return;
    const { data } = await supabase
      .from('job_applications')
      .select('id')
      .eq('job_posting_id', id)
      .eq('applicant_id', user.id)
      .single();
    setHasApplied(!!data);
  };

  const uploadResume = async (file: File): Promise<string | null> => {
    const ext = file.name.split('.').pop() || 'pdf';
    const path = `resumes/${user!.id}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage
      .from('application-documents')
      .upload(path, file, { upsert: true });
    if (error) throw error;
    const { data } = supabase.storage.from('application-documents').getPublicUrl(path);
    return data.publicUrl;
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error('Please sign in to apply', {
        description: 'Sign in and we will bring you right back here.',
      });
      navigate(`/login?next=${encodeURIComponent(`/job/${id}`)}`);
      return;
    }
    if (!job) return;
    if (!applicationForm.name.trim() || !applicationForm.email.trim()) {
      toast.error('Please fill in your name and email');
      return;
    }

    setApplying(true);
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', user.id)
        .maybeSingle();

      const check = await checkMeteredAccess(user.id, profile?.tier, 'jobApplications');
      if (!check.allowed) {
        setUpgradeFeature('jobApplications');
        setUpgradeLimit(check.limit);
        return;
      }

      let resumeUrl: string | null = null;
      if (resumeFile) {
        try {
          resumeUrl = await uploadResume(resumeFile);
        } catch (uploadError) {
          console.error('Resume upload failed:', uploadError);
          toast.error('Resume upload failed — submitting without it');
        }
      }

      const insertPayload: Record<string, unknown> = {
        job_posting_id: job.id,
        applicant_id: user.id,
        applicant_name: applicationForm.name,
        applicant_email: applicationForm.email,
        applicant_phone: applicationForm.phone || null,
        cover_letter: applicationForm.coverMessage || null,
        resume_url: resumeUrl,
      };

      // Tolerate schema drift: drop unknown columns and retry.
      let insertError: { message?: string } | null = null;
      for (let i = 0; i < 5; i++) {
        const { error } = await supabase.from('job_applications').insert(insertPayload);
        if (!error) {
          insertError = null;
          break;
        }
        insertError = error;
        const missingCol = /Could not find the '([^']+)' column/i.exec(error.message || '')?.[1];
        if (!missingCol || !(missingCol in insertPayload)) break;
        delete insertPayload[missingCol];
      }
      if (insertError) throw insertError;

      // Notify job owner (in-app) and email them a copy
      if (job?.user_id) {
        await sendBackendNotification(
          job.user_id,
          'message',
          `New application for ${job.job_title}`,
          `${applicationForm.name} has applied for ${job.job_title}.`,
          `/my-jobs/${job.id}/applicants`
        );
      }
      try {
        await fetch('/api/notify-job-application', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.id,
            jobTitle: job.job_title,
            applicantName: applicationForm.name,
            applicantEmail: applicationForm.email,
            applicantPhone: applicationForm.phone || null,
            coverLetter: applicationForm.coverMessage || null,
            resumeUrl,
          }),
        });
      } catch (notifyError) {
        console.error('Failed to email job application:', notifyError);
      }

      setHasApplied(true);
      setApplicantCount((c) => c + 1);
      toast.success('Application submitted successfully');
      setApplicationForm({ name: '', email: '', phone: '', coverMessage: '' });
      setResumeFile(null);
    } catch (error: any) {
      toast.error('Failed to submit application', { description: error.message });
    } finally {
      setApplying(false);
    }
  };

  const fetchJob = async () => {
    setLoading(true);
    try {
      const { count: appCount } = await supabase
        .from('job_applications')
        .select('id', { count: 'exact', head: true })
        .eq('job_posting_id', id);
      setApplicantCount(appCount || 0);

      const { data, error } = await supabase
        .from('job_postings')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      setJob(data);
    } catch (error) {
      console.error('Error fetching job:', error);
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });
  };

  // DB stores "07:00:00" — display as "7:00 AM".
  const formatTime = (t?: string | null) => {
    if (!t) return null;
    const m = /^(\d{1,2}):(\d{2})/.exec(t.trim());
    if (!m) return t;
    let h = parseInt(m[1], 10);
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m[2]} ${ap}`;
  };

  const getEmploymentTypeBadge = (type: string) => {
    const colors: Record<string, string> = {
      'full-time': 'bg-green-100 text-green-700',
      'part-time': 'bg-blue-100 text-blue-700',
      'contract': 'bg-purple-100 text-purple-700',
      'temporary': 'bg-orange-100 text-orange-700',
      'live-in': 'bg-pink-100 text-pink-700'
    };
    return colors[type] || 'bg-gray-100 text-gray-700';
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <NavBar currentPage="" />
        <main className="pt-32 pb-16">
          <div className="container mx-auto max-w-4xl px-4 animate-pulse">
            <div className="mb-6 h-4 w-40 rounded bg-muted" />
            <div className="rounded-2xl border border-border bg-card p-8">
              <div className="mb-4 h-8 w-2/3 rounded bg-muted" />
              <div className="mb-6 flex gap-3">
                <div className="h-6 w-24 rounded-full bg-muted" />
                <div className="h-6 w-28 rounded-full bg-muted" />
                <div className="h-6 w-20 rounded-full bg-muted" />
              </div>
              <div className="space-y-3">
                <div className="h-3 rounded bg-muted" />
                <div className="h-3 w-5/6 rounded bg-muted" />
                <div className="h-3 w-4/6 rounded bg-muted" />
                <div className="h-3 w-3/6 rounded bg-muted" />
              </div>
              <div className="mt-8 h-11 w-44 rounded-xl bg-muted" />
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="min-h-screen bg-background">
        <NavBar currentPage="" />
        <main className="pt-32 pb-16">
          <div className="container mx-auto px-4 max-w-4xl text-center">
            <Briefcase className="w-16 h-16 mx-auto mb-4 text-gray-300" />
            <h1 className="text-2xl font-bold text-foreground mb-2">Job Not Found</h1>
            <p className="text-muted-foreground mb-6">This job posting may have been removed or is no longer available.</p>
            <Button onClick={() => navigate('/open-roles')} className="bg-[#A89F91] hover:bg-[#8A8279] text-white">
              Browse All Jobs
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const isLoggedIn = !!user;
  const membersOnly = job.members_only === true;
  // Public summary: first couple of sentences, never the full description.
  const jobSummary = (() => {
    const d = (job.job_description || '').trim();
    if (d.length <= 320) return d;
    const cut = d.slice(0, 320);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return (end > 120 ? cut.slice(0, end + 1) : cut) + '…';
  })();
  const goToSignup = () => {
    try { localStorage.setItem('signup_source', 'job_page'); } catch {}
    navigate(`/signup?next=${encodeURIComponent(`/job/${job.id}`)}`);
  };
  const gateCard = (
    <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg text-center">
      <Lock className="w-10 h-10 mx-auto mb-3 text-[#A89F91]" />
      <h2 className="text-xl font-heading font-bold text-foreground mb-2">
        {membersOnly ? 'Members-only job' : 'Create your free account'}
      </h2>
      <p className="text-sm text-muted-foreground mb-5 max-w-md mx-auto">
        {membersOnly
          ? 'This is a members-only posting. Sign in or create a free account to view the full job and apply.'
          : 'Job listings are public, but the full description and Apply button require a free Summerland Estates account — it takes under a minute.'}
      </p>
      <Button onClick={goToSignup} className="bg-[#A89F91] hover:bg-[#948979] text-white rounded-full px-8">
        {membersOnly ? 'Sign in / Join free' : 'Create your free account'}
      </Button>
      {!membersOnly && (
        <p className="mt-3 text-xs text-muted-foreground">
          Already a member? <button className="underline" onClick={() => { try { localStorage.setItem('signup_source', 'job_page'); } catch {} navigate(`/login?next=${encodeURIComponent(`/job/${job.id}`)}`); }}>Log in</button>
        </p>
      )}
    </Card>
  );

  const jobSchema = job ? {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.job_title,
    description: job.job_description || `${job.job_title} position in ${job.location}`,
    datePosted: job.created_at,
    ...(job.application_deadline ? { validThrough: job.application_deadline } : {}),
    employmentType: (job.employment_types || []).map((t) => t.toUpperCase().replace(/-/g, '_')),
    hiringOrganization: {
      '@type': 'Organization',
      name: job.contact_name || 'Summerland Estates',
      sameAs: 'https://summerlandestates.com',
    },
    jobLocation: {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: job.location },
    },
  } : undefined;

  // FAQPage schema synthesized from the job's own fields — lets search engines
  // and AI assistants answer "pay / requirements / how to apply" directly.
  const jobFaqSchema = job ? {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: `What does the ${job.job_title} position pay?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: job.salary_range || 'Compensation is listed in the full job description for Summerland Estates members.',
        },
      },
      {
        '@type': 'Question',
        name: `What are the requirements for the ${job.job_title} role?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: job.qualifications || 'See the full job description for detailed requirements and qualifications.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do I apply for this job?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Create a free Summerland Estates account to view the full description and apply directly through the platform.',
        },
      },
    ].filter((q) => q.acceptedAnswer.text),
  } : undefined;

  return (
    <div className="min-h-screen bg-background page-transition">
      {job && (
        <SEOHead
          title={`${job.job_title} - ${job.location} | Estate Jobs`}
          description={(job.job_description || `${job.job_title} position in ${job.location} via Summerland Estates`).slice(0, 160)}
          canonical={`/job/${job.id}`}
          schema={jobSchema && jobFaqSchema ? [jobSchema, jobFaqSchema] : jobSchema || jobFaqSchema}
        />
      )}
      <NavBar currentPage="" />

      <main className="pt-32 pb-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
          {/* Back Button */}
          <Button
            onClick={() => navigate('/open-roles')}
            variant="ghost"
            className="mb-6 text-foreground hover:bg-muted"
          >
            <ArrowLeft className="w-5 h-5 mr-2" />
            Back to Jobs
          </Button>

          {membersOnly && !isLoggedIn ? (
            <div className="max-w-xl mx-auto">{gateCard}</div>
          ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Main Content */}
            <div className="lg:col-span-2 space-y-6">
              {/* Header Card */}
              <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg">
                <div className="flex items-start gap-4 mb-6">
                  <div className="w-16 h-16 bg-[#A89F91]/10 rounded-2xl flex items-center justify-center flex-shrink-0">
                    <Building2 className="w-8 h-8 text-[#A89F91]" />
                  </div>
                  <div className="flex-1">
                    <h1 className="text-3xl font-heading font-bold text-foreground mb-2">
                      {job.job_title}
                    </h1>
                    <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                      <MapLocationLink
                        location={job.location}
                        iconClassName="w-4 h-4 mr-1"
                      />
                      <span className="flex items-center">
                        <DollarSign className="w-4 h-4 mr-1" />
                        {job.salary_range}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Employment Types */}
                <div className="flex flex-wrap gap-2 mb-6">
                  <Badge className="bg-[#A89F91]/10 text-[#A89F91] border-0">
                    {job.job_category}
                  </Badge>
                  {job.employment_types?.map((type, idx) => (
                    <Badge key={idx} className={`${getEmploymentTypeBadge(type)} border-0`}>
                      {type.replace('-', ' ')}
                    </Badge>
                  ))}
                </div>

                {/* Posted Date */}
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <span className="flex items-center">
                    <Calendar className="w-4 h-4 mr-2" />
                    Posted on {formatDate(job.created_at)}
                  </span>
                  <ReportButton
                    targetType="job"
                    targetId={job.id}
                    targetLabel={job.job_title}
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                  />
                </div>
              </Card>

              {/* Job Description — public gets a summary; full text needs an account */}
              <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg">
                <h2 className="text-xl font-heading font-bold text-foreground mb-4 pb-3 border-b border-gray-100">
                  Job Description
                </h2>
                {isLoggedIn ? (
                  <p className="text-foreground leading-relaxed whitespace-pre-wrap">
                    {job.job_description}
                  </p>
                ) : (
                  <>
                    <p className="text-foreground leading-relaxed whitespace-pre-wrap">
                      {jobSummary}
                    </p>
                    <div className="mt-5 rounded-xl border border-dashed border-[#d6cdc0] bg-[#fbf8f3] p-4">
                      <p className="text-sm text-[#6b665f] mb-3">
                        The full description, requirements, and qualifications are available to free members.
                      </p>
                      <Button size="sm" onClick={goToSignup} className="bg-[#A89F91] hover:bg-[#948979] text-white rounded-full">
                        Unlock full job — it's free
                      </Button>
                    </div>
                  </>
                )}
              </Card>

              {/* Schedule & Hours */}
              <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg">
                <h2 className="text-xl font-heading font-bold text-foreground mb-4 pb-3 border-b border-gray-100">
                  Schedule & Hours
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Hours per Week</span>
                      <span className="font-medium">{job.hours_per_week || 'Not specified'}</span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Hours per Day</span>
                      <span className="font-medium">{job.hours_per_day || 'Not specified'}</span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Start Time</span>
                      <span className="font-medium">{formatTime(job.start_time) || 'Flexible'}</span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">End Time</span>
                      <span className="font-medium">{formatTime(job.end_time) || 'Flexible'}</span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Weekend Work</span>
                      <span className={`font-medium ${job.weekend_work_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.weekend_work_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Evening Work</span>
                      <span className={`font-medium ${job.evening_work_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.evening_work_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Overnight Stays</span>
                      <span className={`font-medium ${job.overnight_stays_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.overnight_stays_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">On-Call</span>
                      <span className={`font-medium ${job.on_call_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.on_call_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Holidays</span>
                      <span className={`font-medium ${job.holidays_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.holidays_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                  </div>
                </div>
                {job.days_required && job.days_required.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-gray-100">
                    <p className="font-medium mb-2">Days Required:</p>
                    <div className="flex flex-wrap gap-2">
                      {job.days_required.map((day, idx) => (
                        <Badge key={idx} className="bg-[#A89F91]/10 text-[#A89F91] border-0 capitalize">
                          {day}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {job.schedule_notes && (
                  <div className="mt-4 pt-4 border-t border-gray-100">
                    <p className="font-medium mb-2">Schedule Notes:</p>
                    <p className="text-muted-foreground">{job.schedule_notes}</p>
                  </div>
                )}
              </Card>

              {/* Requirements */}
              <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg">
                <h2 className="text-xl font-heading font-bold text-foreground mb-4 pb-3 border-b border-gray-100">
                  Requirements
                </h2>
                <div className="space-y-4">
                  {/* Experience */}
                  <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <span className="text-muted-foreground">Experience Required</span>
                    <span className="font-medium">{job.experience_required || 'Not specified'}</span>
                  </div>
                  
                  {/* Qualifications */}
                  {job.qualifications && (
                    <div className="p-3 bg-gray-50 rounded-lg">
                      <p className="text-muted-foreground mb-1">Qualifications</p>
                      <p className="font-medium">{job.qualifications}</p>
                    </div>
                  )}
                  
                  {/* Personality Fit */}
                  {job.personality_fit && (
                    <div className="p-3 bg-gray-50 rounded-lg">
                      <p className="text-muted-foreground mb-1">Personality Fit</p>
                      <p className="font-medium">{job.personality_fit}</p>
                    </div>
                  )}
                  
                  {/* Requirement Checks */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Driver's License</span>
                      <span className={`font-medium ${job.drivers_license_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.drivers_license_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">References</span>
                      <span className={`font-medium ${job.references_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.references_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <span className="text-muted-foreground">Drug Test</span>
                      <span className={`font-medium ${job.drug_test_required ? 'text-orange-600' : 'text-green-600'}`}>
                        {job.drug_test_required ? 'Required' : 'Not Required'}
                      </span>
                    </div>
                  </div>
                </div>
              </Card>

              {/* Benefits */}
              {job.benefits?.length > 0 && (
                <Card className="p-8 bg-white border border-gray-100 rounded-2xl shadow-lg">
                  <h2 className="text-xl font-heading font-bold text-foreground mb-4 pb-3 border-b border-gray-100">
                    Benefits
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {job.benefits.map((benefit, idx) => (
                      <Badge key={idx} className="bg-green-100 text-green-700 border-0 capitalize">
                        {benefit.replace(/_/g, ' ')}
                      </Badge>
                    ))}
                  </div>
                </Card>
              )}
            </div>

            {/* Sidebar */}
            <div className="lg:col-span-1">
              <div className="sticky top-32 space-y-6">
                {/* Apply Card */}
                <Card className="p-6 bg-white border border-gray-100 rounded-2xl shadow-lg">
                  <h3 className="text-lg font-heading font-bold text-foreground mb-4">
                    Apply for this Position
                  </h3>
                  
                  {hasApplied ? (
                    <div className="text-center py-4">
                      <CheckCircle className="w-12 h-12 text-green-500 mx-auto mb-3" />
                      <p className="font-medium text-foreground">Application Submitted</p>
                      <p className="text-sm text-muted-foreground mt-1">The employer will review your application.</p>
                    </div>
                  ) : !isLoggedIn ? (
                    <div className="text-center py-2">
                      <Lock className="w-8 h-8 mx-auto mb-2 text-[#A89F91]" />
                      <p className="text-sm text-muted-foreground mb-4">
                        Create a free account to view the full job and apply — takes under a minute.
                      </p>
                      <Button onClick={goToSignup} className="w-full bg-[#A89F91] hover:bg-[#948979] text-white rounded-full">
                        Create free account & apply
                      </Button>
                    </div>
                  ) : (
                    <form onSubmit={handleApply} className="space-y-4">
                      <div>
                        <Label htmlFor="apply-name" className="text-sm">Your Name</Label>
                        <Input
                          id="apply-name"
                          value={applicationForm.name}
                          onChange={(e) => setApplicationForm({ ...applicationForm, name: e.target.value })}
                          placeholder="Full name"
                          required
                          disabled={!user || applying}
                        />
                      </div>
                      <div>
                        <Label htmlFor="apply-email" className="text-sm">Email</Label>
                        <Input
                          id="apply-email"
                          type="email"
                          value={applicationForm.email}
                          onChange={(e) => setApplicationForm({ ...applicationForm, email: e.target.value })}
                          placeholder="you@email.com"
                          required
                          disabled={!user || applying}
                        />
                      </div>
                      <div>
                        <Label htmlFor="apply-phone" className="text-sm">Phone</Label>
                        <Input
                          id="apply-phone"
                          value={applicationForm.phone}
                          onChange={(e) => setApplicationForm({ ...applicationForm, phone: e.target.value })}
                          placeholder="(optional)"
                          disabled={!user || applying}
                        />
                      </div>
                      <div>
                        <Label htmlFor="apply-message" className="text-sm">Cover Message</Label>
                        <Textarea
                          id="apply-message"
                          value={applicationForm.coverMessage}
                          onChange={(e) => setApplicationForm({ ...applicationForm, coverMessage: e.target.value })}
                          placeholder="Briefly explain why you're a good fit..."
                          rows={4}
                          disabled={!user || applying}
                        />
                      </div>
                      <div>
                        <Label htmlFor="apply-resume" className="text-sm">Resume (optional)</Label>
                        <Input
                          id="apply-resume"
                          type="file"
                          accept=".pdf,.doc,.docx"
                          onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
                          disabled={!user || applying}
                          className="text-sm"
                        />
                        <p className="text-xs text-muted-foreground mt-1">PDF, DOC or DOCX</p>
                      </div>
                      <Button 
                        type="submit"
                        className="w-full bg-[#A89F91] hover:bg-[#8A8279] text-white"
                        disabled={!user || applying}
                      >
                        {applying ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
                        {applying ? 'Submitting...' : 'Apply Now'}
                      </Button>
                    </form>
                  )}
                  
                  {job.application_deadline && (
                    <p className="text-sm text-muted-foreground text-center mt-4">
                      Application deadline: {formatDate(job.application_deadline)}
                    </p>
                  )}

                  {isJobOwner && (
                    <Button
                      variant="outline"
                      className="w-full mt-4 border-[#A89F91] text-[#A89F91] hover:bg-[#A89F91]/10"
                      onClick={() => navigate(`/my-jobs/${job.id}/applicants`)}
                    >
                      <User className="w-4 h-4 mr-2" />
                      View Applicants ({applicantCount})
                    </Button>
                  )}
                </Card>

                {/* Contact Info */}
                <Card className="p-6 bg-white border border-gray-100 rounded-2xl shadow-lg">
                  <h3 className="text-lg font-heading font-bold text-foreground mb-4">
                    Contact Information
                  </h3>
                  <div className="space-y-3">
                    {job.contact_name && (
                      <div className="flex items-center">
                        <User className="w-5 h-5 mr-3 text-[#A89F91]" />
                        <span className="text-foreground">{job.contact_name}</span>
                      </div>
                    )}
                    {job.contact_email && (
                      <div className="flex items-center">
                        <Mail className="w-5 h-5 mr-3 text-[#A89F91]" />
                        <a href={`mailto:${job.contact_email}`} className="text-[#A89F91] hover:underline break-all">
                          {job.contact_email}
                        </a>
                      </div>
                    )}
                    {job.contact_phone && (
                      <div className="flex items-center">
                        <Phone className="w-5 h-5 mr-3 text-[#A89F91]" />
                        <a href={`tel:${job.contact_phone}`} className="text-[#A89F91] hover:underline">
                          {job.contact_phone}
                        </a>
                      </div>
                    )}
                    {!job.contact_name && !job.contact_email && !job.contact_phone && (
                      <p className="text-muted-foreground text-sm">No contact information provided</p>
                    )}
                  </div>
                </Card>

                {/* Additional Info */}
                <Card className="p-6 bg-white border border-gray-100 rounded-2xl shadow-lg">
                  <h3 className="text-lg font-heading font-bold text-foreground mb-4">
                    Additional Information
                  </h3>
                  <div className="space-y-3 text-sm">
                    {job.preferred_start_date && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Preferred Start:</span>
                        <span>{formatDate(job.preferred_start_date)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Travel Required:</span>
                      <span>{job.travel_required ? 'Yes' : 'No'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Relocation Assistance:</span>
                      <span>{job.relocation_assistance ? 'Yes' : 'No'}</span>
                    </div>
                  </div>
                </Card>

                {/* Application Instructions */}
                {job.application_instructions && (
                  <Card className="p-6 bg-white border border-gray-100 rounded-2xl shadow-lg">
                    <h3 className="text-lg font-heading font-bold text-foreground mb-4">
                      How to Apply
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {job.application_instructions}
                    </p>
                  </Card>
                )}
              </div>
            </div>
          </div>
          )}
        </div>
      </main>

      <Footer />

      <UpgradePromptDialog
        open={upgradeFeature !== null}
        onOpenChange={(open) => { if (!open) setUpgradeFeature(null); }}
        feature={upgradeFeature ?? 'jobApplications'}
        limit={upgradeLimit}
      />
    </div>
  );
}
