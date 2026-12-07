// Simple Express server to handle API routes in development
import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';

const app = express();
const PORT = 3001;

app.use(cors());
app.use((req, res, next) => {
  // Stripe webhooks and raw file uploads need the unparsed body
  if (req.path === '/api/upload-article-image') return next();
  if (req.path === '/api/stripe-webhook') return next();
  express.json()(req, res, next);
});

// ─── Same-origin Supabase proxy ────────────────────────────────────────────
// Some client networks (corporate filters, ad blockers, broken DNS/CDN routes)
// cannot reach *.supabase.co directly — every browser REST call times out.
// Routing all supabase-js traffic through our own domain keeps data, auth and
// storage working everywhere. The client's apikey + Authorization headers are
// forwarded verbatim, so RLS behaves exactly like direct calls.
const SUPA_PROXY_HOP_BY_HOP = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding',
]);
app.use('/api/supa', async (req, res) => {
  try {
    if (!SUPABASE_URL) {
      return res.status(500).json({ error: 'Supabase not configured' });
    }
    // TEMP debug: echo the raw incoming URL so we can see exactly what
    // Vercel delivers to the function (header-safe encoding).
    res.setHeader('x-supa-dbg', encodeURIComponent(req.originalUrl).slice(0, 200));
    const suffix = req.originalUrl.replace(/^\/api\/supa/, '') || '/';
    const sepIdx = suffix.indexOf('?');
    let path = sepIdx >= 0 ? suffix.slice(0, sepIdx) : suffix;
    const qs = sepIdx >= 0 ? suffix.slice(sepIdx + 1) : '';
    const params = new URLSearchParams(qs);
    // The deep path arrives in different shapes depending on which Vercel
    // route matched — and it can arrive BOTH in the URL AND duplicated as a
    // query artifact. Strip the artifacts unconditionally, then reconstruct
    // the path from them only when the URL itself doesn't carry it:
    //   ?__p=rest/v1/x        vercel.json rewrite
    //   ?rest/v1/x            rewrite with the key dropped (bare param name)
    //   ?path=rest&path=v1    [...path] catch-all injection (repeated params)
    //   ?path=rest/v1/x       catch-all injection (single param)
    //   ?route=rest/v1/x      [...route] catch-all injection
    // Vercel can double-encode injected segments (rest%252Fv1%252Fx decodes
    // once to rest%2Fv1%2Fx — no literal slash) — check every artifact
    // candidate after a second decode too, or it leaks upstream verbatim.
    const deepDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    const isPathy = (s) => s.includes('/') || deepDecode(s).includes('/');
    // A param whose decoded value IS a supabase path (rest/v1/..., auth/v1/...)
    // can only be a routing artifact — Vercel injects the wildcard match under
    // its own name (?match=rest/v1/x for :match*), so the artifact key varies.
    // Legit PostgREST values start with operators (eq., in.(, etc.), never a
    // supabase route — so value-based detection can't hit real filters.
    const isRouteValue = (s) => /^(rest|auth|storage|realtime|functions)\/v?\d*\//.test(deepDecode(s));
    const artifactKeys = [];
    const rebuiltFromVals = [];
    // Vercel catch-all params arrive under names like route/path/match — and
    // can be literally prefixed with dots (the [...route] / [...path] folder
    // names leak in as ?...route= or bare ?...route). Dot-prefixed keys can
    // never be legit PostgREST filters.
    const isArtifactKey = (k) =>
      k === '__p' || k.startsWith('.') || isPathy(k);
    const isSegmentKey = (k) =>
      ['path', 'route', 'match'].includes(k.replace(/^\.+/, ''));
    for (const k of ['path', 'route', 'match']) {
      const vals = params.getAll(k);
      if (vals.length > 1) {
        artifactKeys.push(k);
        rebuiltFromVals.push(vals.map(deepDecode).join('/'));
      }
    }
    for (const [k, v] of params.entries()) {
      if (isArtifactKey(k) || isRouteValue(v) ||
          (isSegmentKey(k) && (isPathy(v) || v === '' || isRouteValue(v)))) {
        if (!artifactKeys.includes(k)) artifactKeys.push(k);
        const dv = (isRouteValue(v) || (isSegmentKey(k) && v)) ? deepDecode(v)
                 : (isPathy(k) ? deepDecode(k) : '');
        if (dv) rebuiltFromVals.push(dv);
      }
    }
    const rebuilt =
      deepDecode(params.get('__p') || '') || rebuiltFromVals.join('/') || '';
    for (const k of artifactKeys) params.delete(k);
    if ((!path || path === '/') && rebuilt) {
      path = '/' + rebuilt.replace(/^\/+/, '');
    }
    const cleanQs = params.toString();
    const target = SUPABASE_URL + path + (cleanQs ? `?${cleanQs}` : '');
    // Lets us verify what was forwarded from the browser devtools.
    res.setHeader('x-supa-proxy-path', path || '/');
    // TEMP debug: echo the exact upstream URL we are about to request.
    res.setHeader('x-supa-fwd', encodeURIComponent(target).slice(0, 200));
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (!SUPA_PROXY_HOP_BY_HOP.has(key.toLowerCase())) headers[key] = value;
    }
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      body = req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : req;
    }
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body,
      duplex: 'half',
      redirect: 'manual',
    });
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      const lk = key.toLowerCase();
      if (!['transfer-encoding', 'connection', 'content-length', 'content-encoding'].includes(lk)) {
        res.setHeader(key, value);
      }
    });
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    console.error('Supabase proxy error:', error);
    res.status(502).json({ error: 'Upstream request failed' });
  }
});

if (!process.env.STRIPE_SECRET_KEY) {
  console.error('❌ ERROR: STRIPE_SECRET_KEY not found in .env file');
  process.exit(1);
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: '2026-01-28.clover',
});

const APP_URL = process.env.APP_URL || 'http://localhost:5173';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || null;
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || null;
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || null;
const APPLICATION_UPLOAD_BUCKET =
  process.env.VITE_APPLICATION_UPLOAD_BUCKET || process.env.APPLICATION_UPLOAD_BUCKET || 'avatars';

const isComplimentaryTier = (tier) => Boolean(tier && (tier.includes('free') || tier.includes('community')));
const sanitizeFileName = (name = 'upload') =>
  name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-');

const supabaseAdmin =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;
const supabaseReadClient =
  SUPABASE_URL && (SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY)
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

// ─── Rate-limited Email Queue ────────────────────────────────────────────

let lastEmailTime = 0;
const EMAIL_RATE_LIMIT_MS = 600; // 600ms = ~1.6 emails/second (under 2/sec limit)

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const sendEmail = async (to, subject, html) => {
  if (!process.env.RESEND_API_KEY || !process.env.APP_FROM_EMAIL) {
    console.warn('Skipping email send because RESEND_API_KEY or APP_FROM_EMAIL is missing.');
    return;
  }

  // Rate limiting: ensure minimum delay between emails
  const now = Date.now();
  const timeSinceLastEmail = now - lastEmailTime;
  if (timeSinceLastEmail < EMAIL_RATE_LIMIT_MS) {
    const waitTime = EMAIL_RATE_LIMIT_MS - timeSinceLastEmail;
    console.log(`Rate limiting: waiting ${waitTime}ms before sending email...`);
    await delay(waitTime);
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.APP_FROM_EMAIL,
      to,
      subject,
      html,
    }),
  });

  lastEmailTime = Date.now();

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to send email: ${errorText}`);
  }

  console.log(`Email sent successfully to: ${to}`);
};

const approvalTemplate = (name, requiresPayment) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Your account is approved</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">${name || 'Hello'}, your registration has been approved. You can now sign in and access your account.</p>
      <a href="${APP_URL}/login" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Sign in</a>
    </div>
  </div>
`;

const registrationPendingTemplate = (name) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Thank You for Registering</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, thank you for registering with Summerland Estates. Your account is currently under review.
      </p>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        Our team will review your application and get back to you shortly. Once approved, you will receive an email with instructions to access your account.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#6b6b6b; margin:0;"><strong>What happens next?</strong></p>
        <ul style="font-size:14px; color:#6b6b6b; margin:12px 0 0; padding-left:20px;">
          <li>Our team reviews your application</li>
          <li>You'll receive an approval email once verified</li>
          <li>Complete any required payment (if applicable)</li>
          <li>Access your full account and start connecting</li>
        </ul>
      </div>
      <p style="font-size:14px; color:#8A8279; margin:24px 0 0;">If you have any questions, please contact us at summerlandestates@summerlandestates.com</p>
    </div>
  </div>
`;

const adminNewRegistrationTemplate = (userData) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates - Admin</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">New Registration Received</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        A new user has registered and is awaiting approval.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Name:</strong> ${userData.name || 'Not provided'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Email:</strong> ${userData.email || 'Not provided'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Profile Type:</strong> ${userData.profileType || 'Not specified'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Selected Tier:</strong> ${userData.tier || 'Not specified'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Phone:</strong> ${userData.phone || 'Not provided'}</p>
      </div>
      <a href="${APP_URL}/admin" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Review in Admin Panel</a>
    </div>
  </div>
`;

const rejectionTemplate = (name, reason) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Update on your registration</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 16px;">${name || 'Hello'}, thank you for your interest in Summerland Estates. At this time we’re unable to approve your registration.</p>
      ${reason ? `<p style="font-size:15px; line-height:1.7; color:#4b4b4b; margin:0;"><strong>Reason:</strong> ${reason}</p>` : ''}
    </div>
  </div>
`;

// ─── User Action Confirmation Templates ──────────────────────────────────────

const eventRegistrationTemplate = (name, eventTitle, eventDate, eventLocation) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">You're Registered!</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, you're confirmed for <strong>${eventTitle}</strong>.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Event:</strong> ${eventTitle}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Date:</strong> ${eventDate}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Location:</strong> ${eventLocation}</p>
      </div>
      <a href="${APP_URL}/events" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View All Events</a>
    </div>
  </div>
`;

const sponsorshipInquiryTemplate = (name, companyName, sponsorshipType) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Sponsorship Inquiry Received</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, thank you for your sponsorship interest. We've received your inquiry and will be in touch shortly.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Company:</strong> ${companyName}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Package:</strong> ${sponsorshipType}</p>
      </div>
      <a href="${APP_URL}/dashboard" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View Dashboard</a>
    </div>
  </div>
`;

const emailBlastConfirmationTemplate = (name, subject, recipientsCount) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Email Blast Submitted</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, your email blast has been submitted for review. You'll receive confirmation once it's approved and sent.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Subject:</strong> ${subject}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Target Audience:</strong> ${recipientsCount || 'Professionals'}</p>
      </div>
      <a href="${APP_URL}/dashboard" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View Status</a>
    </div>
  </div>
`;

const recognitionSubmissionTemplate = (name, nomineeName, category) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Recognition Submitted</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, thank you for recognizing excellence in the industry. Your nomination has been received.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Nominee:</strong> ${nomineeName}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Category:</strong> ${category}</p>
      </div>
      <a href="${APP_URL}/dashboard" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View Dashboard</a>
    </div>
  </div>
`;

// ─── Admin Notification Templates ─────────────────────────────────────────

const adminNewEventRegistrationTemplate = (userData, eventData) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates - Admin</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">New Event Registration</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        A user has registered for an event.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>User:</strong> ${userData.name || userData.email}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Email:</strong> ${userData.email}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Event:</strong> ${eventData.title}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Date:</strong> ${eventData.date}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Location:</strong> ${eventData.location}</p>
      </div>
      <a href="${APP_URL}/admin/events" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Manage Event</a>
    </div>
  </div>
`;

const adminNewSponsorshipTemplate = (sponsorshipData) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates - Admin</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">New Sponsorship Inquiry</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        A new sponsorship inquiry has been received.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Company:</strong> ${sponsorshipData.company_name}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Contact:</strong> ${sponsorshipData.contact_name}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Email:</strong> ${sponsorshipData.email}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Phone:</strong> ${sponsorshipData.phone || 'Not provided'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Type:</strong> ${sponsorshipData.sponsorship_type}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Budget:</strong> ${sponsorshipData.budget_range}</p>
      </div>
      <a href="${APP_URL}/admin/sponsorships" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Manage Sponsorships</a>
    </div>
  </div>
`;

const adminNewEmailBlastTemplate = (emailData) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates - Admin</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">New Email Blast Submission</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        A user has submitted an email blast for review.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Sender:</strong> ${emailData.sender_name} (${emailData.sender_email})</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Subject:</strong> ${emailData.subject}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Target Recipients:</strong> ${emailData.target_recipients || 'Not specified'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Amount Paid:</strong> $${emailData.amount_paid || '0.00'}</p>
      </div>
      <a href="${APP_URL}/admin/email-blasts" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Manage Email Blasts</a>
    </div>
  </div>
`;

const adminNewRecognitionTemplate = (recognitionData) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates - Admin</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">New Recognition Submission</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        A new recognition nomination has been submitted.
      </p>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Nominee:</strong> ${recognitionData.nominee_name}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Company:</strong> ${recognitionData.company || 'Not specified'}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Category:</strong> ${recognitionData.category}</p>
        <p style="font-size:14px; color:#1f1f1f; margin:0;"><strong>Submitted by:</strong> ${recognitionData.submitter_email || recognitionData.submitter_name}</p>
      </div>
      <a href="${APP_URL}/admin" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Review in Admin Panel</a>
    </div>
  </div>
`;

// ─── Admin Action Notification Templates (Status Updates) ────────────────

const statusUpdateTemplate = (name, itemType, itemName, status, adminNotes) => {
  const statusColors = {
    approved: { bg: '#dcfce7', color: '#166534', text: 'Approved' },
    rejected: { bg: '#fee2e2', color: '#991b1b', text: 'Declined' },
    pending: { bg: '#fef3c7', color: '#92400e', text: 'Under Review' },
    completed: { bg: '#dbeafe', color: '#1e40af', text: 'Completed' },
    sent: { bg: '#dcfce7', color: '#166534', text: 'Sent' },
  };
  const statusStyle = statusColors[status] || statusColors.pending;

  return `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:32px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Status Update</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
        ${name || 'Hello'}, there's an update on your ${itemType}.
      </p>
      <div style="background:${statusStyle.bg}; border-radius:12px; padding:16px 20px; margin:24px 0; border-left:4px solid ${statusStyle.color};">
        <p style="font-size:14px; color:${statusStyle.color}; margin:0; font-weight:600;">
          Status: ${statusStyle.text}
        </p>
      </div>
      <div style="background:#f8f4ee; border-radius:12px; padding:20px; margin:24px 0;">
        <p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>${itemType}:</strong> ${itemName}</p>
        ${adminNotes ? `<p style="font-size:14px; color:#1f1f1f; margin:0 0 8px;"><strong>Admin Notes:</strong> ${adminNotes}</p>` : ''}
      </div>
      <a href="${APP_URL}/dashboard" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View in Dashboard</a>
    </div>
  </div>
`;
};

const isMissingColumnError = (error) => error?.code === '42703';

const updateProfileIfColumnsExist = async (userId, updates) => {
  if (!supabaseAdmin) return;

  const { error } = await supabaseAdmin.from('profiles').update(updates).eq('id', userId);

  if (error && !isMissingColumnError(error)) {
    throw error;
  }
};

const updateProfileApplicationData = async (userId, applicationData) => {
  if (!supabaseAdmin) return;

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('application_data')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    throw profileError;
  }

  const { error: updateError } = await supabaseAdmin
    .from('profiles')
    .update({
      application_data: {
        ...(profile?.application_data || {}),
        ...applicationData,
      },
    })
    .eq('id', userId);

  if (updateError) {
    throw updateError;
  }
};

// ---------------------------------------------------------------------------
// Directory sync: `listings` is the read model for the public directory, but
// approval only writes `profiles`. These helpers upsert a listings row from a
// profile + its application_data so approved members actually appear in search.
// ---------------------------------------------------------------------------

const slugifyText = (text) =>
  (text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

const firstNonEmptyString = (...values) =>
  values.find((v) => typeof v === 'string' && v.trim().length > 0)?.trim() || null;

const toStringArray = (value) => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
};

const buildListingRow = (userId, profile, userMetadata = {}) => {
  const ad = {
    ...(profile?.application_data || {}),
    ...(userMetadata?.application_data || {}),
  };
  const name =
    firstNonEmptyString(profile?.full_name, ad.name, userMetadata?.full_name) || 'Member';
  const shortId = userId.replace(/-/g, '').slice(0, 8);

  return {
    user_id: userId,
    slug: `${slugifyText(name) || 'member'}-${shortId}`,
    name,
    // role/location/bio are NOT NULL in `listings` — always emit fallbacks.
    role: firstNonEmptyString(ad.role, ad.professional_title, ad.estates_title, ad.position) || 'Member',
    location: firstNonEmptyString(ad.location, profile?.location) || 'Not provided',
    bio: firstNonEmptyString(ad.bio, ad.individual_bio, ad.agency_bio, ad.description) || '',
    profile_photo: firstNonEmptyString(profile?.avatar_url, ad.profile_photo, ad.photo_url, ad.avatar_url),
    // listings.category CHECK allows Staff|Business|Agency|Estates|Vendor —
    // map the signup profile_type so self-registered accounts aren't all
    // dumped into Staff (that broke the Professionals/Agencies filters).
    category: ({
      'service-provider': 'Business',
      'business': 'Business',
      'agency': 'Agency',
      'estates': 'Estates',
      'vendor': 'Vendor',
    })[firstNonEmptyString(ad.profile_type, userMetadata?.profile_type, profile?.profile_type)] || 'Staff',
    // Self-registered, approved members are owner-verified by definition.
    verified: true,
    claimed: true,
    // listings.account_type has a CHECK constraint: 'professional' | 'estates'.
    account_type:
      firstNonEmptyString(ad.profile_type, userMetadata?.profile_type) === 'estates'
        ? 'estates'
        : 'professional',
    experience_years: parseInt(ad.years_experience ?? ad.experience ?? 0, 10) || 0,
    languages: toStringArray(ad.languages),
    hourly_rate: firstNonEmptyString(ad.hourly_rate, ad.rate_min, ad.rate),
    pricing_tier: profile?.tier || ad.selected_tier || null,
    approved: true,
    updated_at: new Date().toISOString(),
  };
};

// Columns that PostgREST has already reported as unknown for `listings`.
// Cached across calls so batch syncs don't re-discover them per row.
const listingUnknownColumns = new Set();

// Upserts a listings row for the given profile id. Tolerates schema drift: if
// PostgREST reports an unknown column, that column is stripped and retried.
const syncListingForUser = async (userId) => {
  if (!supabaseAdmin || !userId) return;

  const [{ data: profile }, { data: authData }, { data: existing }] = await Promise.all([
    supabaseAdmin.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabaseAdmin.auth.admin.getUserById(userId),
    supabaseAdmin.from('listings').select('id').eq('user_id', userId).maybeSingle(),
  ]);
  if (!profile) return;

  const row = buildListingRow(userId, profile, authData?.user?.user_metadata);

  let attempt = { ...row };
  for (const col of listingUnknownColumns) delete attempt[col];

  for (let i = 0; i < 20; i++) {
    const result = existing?.id
      ? await supabaseAdmin.from('listings').update(attempt).eq('id', existing.id)
      : await supabaseAdmin.from('listings').insert(attempt);

    if (!result.error) return;

    const msg = result.error.message || '';
    // NOT NULL violation: stripping the column can't help — supply a default.
    const nullMatch = /null value in column ['"]([^'"]+)['"]/i.exec(msg);
    if (nullMatch) {
      const nullCol = nullMatch[1].split('.').pop();
      if (nullCol in attempt && attempt[nullCol] === null) {
        attempt[nullCol] = '';
        continue;
      }
    }
    const match =
      /column ['"]([^'"]+)['"]/i.exec(msg) ||
      /Could not find the '([^']+)' column/i.exec(msg) ||
      /'([^']+)' column/i.exec(msg);
    const col = match?.[1]?.split('.').pop();
    if (!col || !(col in attempt)) {
      console.error('Listing sync failed:', msg);
      return;
    }
    delete attempt[col];
    listingUnknownColumns.add(col);
  }
};

const deactivateListingForUser = async (userId) => {
  if (!supabaseAdmin || !userId) return;
  const { error } = await supabaseAdmin
    .from('listings')
    .update({ approved: false })
    .eq('user_id', userId);
  if (error) console.error('Listing deactivation failed:', error.message);
};

const listAllAuthUsers = async () => {
  const allUsers = [];
  let page = 1;
  const perPage = 200;

  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage,
    });

    if (error) {
      throw error;
    }

    const users = data?.users || [];
    allUsers.push(...users);

    if (users.length < perPage) {
      break;
    }

    page += 1;
  }

  return allUsers;
};

const normalizeApplicationRecord = (authUser, profileMap) => {
  const profile = profileMap.get(authUser.id) || {};
  const applicationData = {
    ...(profile.application_data || {}),
    ...(authUser.user_metadata?.application_data || {}),
  };

  return {
    id: authUser.id,
    email: authUser.email,
    full_name:
      profile.full_name ||
      authUser.user_metadata?.full_name ||
      applicationData.name ||
      'Unnamed Applicant',
    avatar_url: profile.avatar_url || null,
    role: profile.role || authUser.user_metadata?.profile_type || null,
    created_at: profile.created_at || authUser.created_at,
    status:
      authUser.user_metadata?.account_status ||
      authUser.user_metadata?.status ||
      applicationData.account_status ||
      (Object.keys(applicationData).length ? 'pending' : 'approved'),
    rejection_reason:
      authUser.user_metadata?.rejection_reason ||
      applicationData.rejection_reason ||
      null,
    profile_type: authUser.user_metadata?.profile_type || applicationData.profile_type || null,
    location: applicationData.location || null,
    phone: applicationData.phone || authUser.user_metadata?.phone || null,
    tier: authUser.user_metadata?.tier || applicationData.selected_tier || null,
    honorary_until: profile.honorary_until || null,
    honorary_tier: profile.honorary_tier || null,
    application_data: applicationData,
    signup_source: authUser.user_metadata?.signup_source || applicationData.signup_source || null,
  };
};

const getProfileApplicationStatus = (profile) =>
  profile?.application_data?.account_status ||
  profile?.application_data?.status ||
  'pending';

const normalizeProfileApplicationRecord = (profile) => {
  const applicationData = profile.application_data || {};

  return {
    id: profile.id,
    email: profile.email,
    full_name: profile.full_name || applicationData.name || 'Unnamed Applicant',
    avatar_url: profile.avatar_url || null,
    role: profile.role || null,
    created_at: profile.created_at,
    status: getProfileApplicationStatus(profile),
    rejection_reason:
      applicationData.rejection_reason ||
      applicationData.review?.rejection_reason ||
      null,
    profile_type: profile.profile_type || applicationData.profile_type || null,
    location: profile.location || applicationData.location || null,
    phone: profile.phone || applicationData.phone || null,
    tier: profile.tier || applicationData.selected_tier || null,
    honorary_until: profile.honorary_until || null,
    honorary_tier: profile.honorary_tier || null,
    application_data: applicationData,
  };
};

const listProfileApplications = async () => {
  if (!supabaseReadClient) {
    throw new Error(
      'Missing Supabase configuration. Set VITE_SUPABASE_URL plus VITE_SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  const { data, error } = await supabaseReadClient
    .from('profiles')
    .select(
      'id, email, full_name, avatar_url, role, created_at, phone, location, tier, profile_type, honorary_until, honorary_tier, application_data'
    )
    .order('created_at', { ascending: false });

  if (error) {
    throw error;
  }

  return (data || [])
    .filter((profile) => profile.role !== 'admin')
    .filter((profile) => profile.application_data || profile.profile_type || profile.tier)
    .map((profile) => normalizeProfileApplicationRecord(profile));
};

const getMembershipApplications = async () => {
  if (!supabaseAdmin) {
    return {
      applications: await listProfileApplications(),
      reviewActionsEnabled: false,
    };
  }

  const authUsers = await listAllAuthUsers();
  const authUserIds = authUsers.map((user) => user.id);

  const { data: profiles, error: profilesError } = await supabaseAdmin
    .from('profiles')
    .select(
      'id, email, full_name, avatar_url, role, created_at, phone, location, tier, profile_type, honorary_until, honorary_tier, application_data'
    )
    .in('id', authUserIds);

  if (profilesError) {
    throw profilesError;
  }

  const profileMap = new Map((profiles || []).map((profile) => [profile.id, profile]));

  return {
    applications: authUsers
      .filter((authUser) => profileMap.get(authUser.id)?.role !== 'admin')
      .map((authUser) => normalizeApplicationRecord(authUser, profileMap))
      .sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime()),
    reviewActionsEnabled: true,
  };
};

// Keep in sync with src/data/pricing.ts — prevents client-side amount tampering.
const PLAN_PRICES = {
  'professional-pro': 0.99,
  'business-pro': 6.99,
  'business-enterprise': 9.99,
  'agency-basic': 7.99,
  'agency-hiring': 10.99,
  'agency-pro': 14.99,
  'estates-basic': 7.99,
  'estates-hiring': 10.99,
  'estates-pro': 14.99,
};

app.post('/api/create-checkout-session', async (req, res) => {
  try {
    const { priceAmount, email, metadata } = req.body;

    const parsedAmount = parseFloat(String(priceAmount).replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: 'Invalid checkout amount' });
    }

    const expected = PLAN_PRICES[metadata?.selectedTier];
    if (expected !== undefined && Math.abs(parsedAmount - expected) > 0.001) {
      return res.status(400).json({ error: 'Checkout amount does not match the selected plan' });
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: metadata.planName || 'Premium Plan',
              description: `${metadata.selectedTier} - Summerland Estates`,
            },
            unit_amount: Math.round(parsedAmount * 100),
          },
          quantity: 1,
        },
      ],
      mode: 'payment',
      customer_email: email,
      metadata: metadata,
      success_url: `${APP_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/checkout`,
    });

    res.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('Stripe error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Stripe webhook — keeps profile tier/payment status in sync with Stripe events.
// Requires STRIPE_WEBHOOK_SECRET in .env (Stripe Dashboard → Developers → Webhooks).
// Register events: checkout.session.completed, customer.subscription.updated,
// customer.subscription.deleted, invoice.payment_failed
app.post(
  '/api/stripe-webhook',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('STRIPE_WEBHOOK_SECRET not configured');
      return res.status(500).json({ error: 'Webhook not configured' });
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        req.headers['stripe-signature'],
        webhookSecret
      );
    } catch (err) {
      console.error('Stripe webhook signature verification failed:', err.message);
      return res.status(400).json({ error: `Webhook Error: ${err.message}` });
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed': {
          const session = event.data.object;
          const email = session.customer_email || session.metadata?.email;
          const tier = session.metadata?.selectedTier;
          if (supabaseAdmin && email) {
            const update = { payment_status: 'paid' };
            if (tier) update.tier = tier;
            const { error } = await supabaseAdmin
              .from('profiles')
              .update(update)
              .eq('email', email);
            if (error) console.error('Webhook profile update failed:', error);
          }
          break;
        }
        case 'customer.subscription.deleted': {
          const subscription = event.data.object;
          if (supabaseAdmin && subscription.metadata?.email) {
            await supabaseAdmin
              .from('profiles')
              .update({ payment_status: 'cancelled' })
              .eq('email', subscription.metadata.email);
          }
          break;
        }
        case 'invoice.payment_failed': {
          const invoice = event.data.object;
          if (supabaseAdmin && invoice.customer_email) {
            await supabaseAdmin
              .from('profiles')
              .update({ payment_status: 'failed' })
              .eq('email', invoice.customer_email);
          }
          break;
        }
        default:
          break;
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Stripe webhook handler error:', err);
      res.status(500).json({ error: 'Webhook handler failed' });
    }
  }
);

app.post(
  '/api/application-upload',
  express.raw({ type: '*/*', limit: '20mb' }),
  async (req, res) => {
    if (!supabaseAdmin) {
      return res.status(500).json({
        error: 'Missing Supabase service role configuration',
      });
    }

    try {
      const fileName = sanitizeFileName(req.headers['x-file-name'] || 'upload');
      const contentType = req.headers['x-file-type'] || 'application/octet-stream';
      const profileType = sanitizeFileName(req.headers['x-profile-type'] || 'general');
      const fieldKey = sanitizeFileName(req.headers['x-field-key'] || 'file');

      if (!req.body || !Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'File body is required' });
      }

      const fileExt = fileName.includes('.') ? fileName.split('.').pop() : '';
      const baseName = sanitizeFileName(fileName.replace(/\.[^/.]+$/, '')) || 'upload';
      const uniqueName = fileExt
        ? `${baseName}-${crypto.randomUUID()}.${fileExt}`
        : `${baseName}-${crypto.randomUUID()}`;
      const filePath = `applications/${profileType}/${fieldKey}/${uniqueName}`;

      const { error: uploadError } = await supabaseAdmin.storage
        .from(APPLICATION_UPLOAD_BUCKET)
        .upload(filePath, req.body, {
          cacheControl: '3600',
          upsert: false,
          contentType,
        });

      if (uploadError) {
        throw uploadError;
      }

      const {
        data: { publicUrl },
      } = supabaseAdmin.storage.from(APPLICATION_UPLOAD_BUCKET).getPublicUrl(filePath);

      res.json({
        name: fileName,
        size: req.body.length,
        type: contentType,
        storagePath: filePath,
        publicUrl: publicUrl || null,
      });
    } catch (error) {
      console.error('Application upload error:', error);
      res.status(500).json({
        error: error.message || 'Failed to upload application file',
      });
    }
  }
);

// ---------------------------------------------------------------------------
// Public directory search — server-side filtering + stable pagination.
// The old client-side approach downloaded the whole listings table (now 60k+
// rows) and PostgREST silently capped it, which is why filters returned 0 and
// ordering reshuffled. This endpoint does it properly in the database.
// ---------------------------------------------------------------------------
const DIRECTORY_CATEGORY_MAP = {
  staff: 'Staff', professionals: 'Staff', professional: 'Staff',
  business: 'Business', 'service-provider': 'Business', 'service providers': 'Business',
  agency: 'Agency', agencies: 'Agency',
  estates: 'Estates', estate: 'Estates',
  vendor: 'Vendor', vendors: 'Vendor',
};
const DIRECTORY_COMFORT_COLS = {
  children: 'willing_to_work_with_kids',
  pets: 'willing_to_work_with_animals',
  travel: 'willing_to_travel',
  overnight: 'willing_to_stay_overnight',
  'live-in': 'willing_to_live_on_site',
  'live in': 'willing_to_live_on_site',
};
const DIRECTORY_TEXT_COLS = ['name', 'role', 'location', 'bio', 'city', 'state', 'contact_name', 'business_email'];
const escapeOr = (v) => String(v).replace(/[%(),."\\]/g, ' ').replace(/\s+/g, ' ').trim();

app.get('/api/directory', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase configuration' });
  }
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(60, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const from = (page - 1) * pageSize;

    // Certifications live in a child table — embed-filter parents that have a
    // matching certification (OR across selected certs). Computed up front so
    // the select can include the !inner join when needed.
    const certs = String(req.query.certifications || '')
      .split(',').map((c) => escapeOr(c)).filter(Boolean).slice(0, 10);

    let query = supabaseAdmin
      .from('listings')
      .select(certs.length ? '*, certifications!inner(certification_name)' : '*', { count: 'exact' })
      .eq('approved', true);

    // Free-text search across the fields people actually search by.
    const q = escapeOr(req.query.q || '');
    if (q) {
      query = query.or(DIRECTORY_TEXT_COLS.map((c) => `${c}.ilike.%${q}%`).join(','));
    }

    // Category — accepts filter keys (staff/business/agency) or raw values.
    const catRaw = String(req.query.category || '').toLowerCase();
    if (catRaw && catRaw !== 'all') {
      const mapped = DIRECTORY_CATEGORY_MAP[catRaw];
      query = query.eq('category', mapped || String(req.query.category));
    }

    // Location — match full phrase plus city/state tokens. Normalize commas
    // and trailing country so "Denver, CO, USA" behaves like "Denver, CO".
    const locRaw = String(req.query.location || '').trim();
    const loc = escapeOr(locRaw.replace(/[,]+/g, ' ').replace(/\s+/g, ' ').trim());
    if (loc && loc.toLowerCase() !== 'all') {
      const ors = [
        `location.ilike.%${loc}%`,
        `city.ilike.%${loc}%`,
        `state.ilike.%${loc}%`,
      ];
      const toks = locRaw.replace(/[^a-zA-Z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1);
      if (toks.length > 1) {
        ors.push(`city.ilike.%${escapeOr(toks[0])}%`, `state.ilike.%${escapeOr(toks[toks.length - 1])}%`);
      }
      query = query.or(ors.join(','));
    }

    if (req.query.availableNow === 'true' || req.query.availableNow === '1') {
      // Null availability counts as available (same rule as the UI mapper).
      query = query.or('availability.eq.true,availability.is.null');
    }
    if (req.query.verifiedOnly === 'true' || req.query.verifiedOnly === '1') {
      query = query.eq('verified', true);
    }
    if (req.query.profileStatus && req.query.profileStatus !== 'all') {
      query = query.eq('profile_status', String(req.query.profileStatus));
    }

    // Service-category multi-select → OR across role/bio (roles hold the real
    // service string for imported profiles, e.g. "wedding planner").
    const titles = String(req.query.titles || req.query.title || '')
      .split(',').map((t) => escapeOr(t.replace(/-/g, ' '))).filter(Boolean).slice(0, 12);
    if (titles.length) {
      const ors = [];
      for (const t of titles) ors.push(`role.ilike.%${t}%`, `bio.ilike.%${t}%`, `location.ilike.%${t}%`);
      // location shouldn't match titles — drop it (kept role/bio only)
      query = query.or(ors.filter((o) => !o.startsWith('location')).join(','));
    }

    // Language — text[] contains (accepts "English" / "english").
    const lang = escapeOr(req.query.language || '');
    if (lang && lang !== 'all') {
      const variants = [...new Set([lang, lang.charAt(0).toUpperCase() + lang.slice(1)])];
      query = query.or(variants.map((v) => `languages.cs.{"${v}"}`).join(','));
    }

    // Years of experience bands.
    const yoe = String(req.query.yearsExperience || '');
    if (yoe === '0-2') query = query.gte('experience_years', 0).lte('experience_years', 2);
    else if (yoe === '3-5') query = query.gte('experience_years', 3).lte('experience_years', 5);
    else if (yoe === '6-10') query = query.gte('experience_years', 6).lte('experience_years', 10);
    else if (yoe === '10+') query = query.gt('experience_years', 10);

    if (req.query.willingDrugTest === 'true' || req.query.willingDrugTest === '1') {
      query = query.or('willing_to_drug_test.eq.true,willing_to_drug_test.is.null');
    }
    if (req.query.hasCar === 'true' || req.query.hasCar === '1') {
      query = query.eq('has_car_and_insurance', true);
    }

    if (certs.length) {
      query = query.or(certs.map((c) => `certifications.certification_name.ilike.*${c}*`).join(','));
    }

    // Comfort-with → boolean columns, ALL must hold (matches the old logic).
    const comfort = String(req.query.comfortWith || '')
      .split(',').map((c) => c.trim()).filter(Boolean);
    for (const c of comfort) {
      const col = DIRECTORY_COMFORT_COLS[c.toLowerCase()];
      if (col) query = query.eq(col, true);
    }

    // Stable ordering — created_at alone ties constantly on bulk imports and
    // reshuffles pages; id breaks ties deterministically. `sort` lets the UI
    // offer Newest / Oldest / Name A–Z / Name Z–A (text searches keep
    // relevance ranking regardless — applied after this fetch).
    const sort = String(req.query.sort || 'newest');
    if (sort === 'oldest') {
      query = query.order('created_at', { ascending: true }).order('id', { ascending: true });
    } else if (sort === 'name_asc') {
      query = query.order('name', { ascending: true }).order('id', { ascending: true });
    } else if (sort === 'name_desc') {
      query = query.order('name', { ascending: false }).order('id', { ascending: true });
    } else {
      query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
    }

    let data, error, count;
    if (q) {
      // Relevance ranking: PostgREST can't ORDER BY match quality, so for
      // text searches pull the top candidates and rank them in JS —
      // name/role hits beat bio/location/email noise ("chef" shouldn't
      // surface a lifeguard academy because its bio mentions catering).
      const ranked = await query.range(0, 999);
      if (ranked.error) {
        console.error('Directory query error:', ranked.error);
        return res.status(500).json({ error: ranked.error.message || 'Directory query failed' });
      }
      data = ranked.data;
      count = ranked.count;
      const ql = q.toLowerCase();
      const terms = ql.split(/\s+/).filter((t) => t.length > 1);
      const score = (r) => {
        const name = (r.name || '').toLowerCase();
        const role = (r.role || '').toLowerCase();
        const bio = `${r.bio || ''} ${r.individual_bio || ''} ${r.agency_bio || ''}`.toLowerCase();
        let s = 0;
        for (const t of terms.length ? terms : [ql]) {
          if (name.includes(t)) s += 40;
          if (role.includes(t)) s += 35;
          if (bio.includes(t)) s += 10;
          if ((r.city || '').toLowerCase().includes(t) || (r.state || '').toLowerCase().includes(t)) s += 3;
        }
        // Exact-phrase bonus keeps multi-word queries tight.
        if (terms.length > 1 && role.includes(ql)) s += 50;
        if (terms.length > 1 && name.includes(ql)) s += 50;
        return s;
      };
      data = (data || [])
        .map((r) => ({ r, s: score(r) }))
        .sort((a, b) => b.s - a.s || String(b.r.created_at).localeCompare(String(a.r.created_at)) || String(b.r.id).localeCompare(String(a.r.id)))
        .slice(from, from + pageSize)
        .map((x) => x.r);
    } else {
      const res2 = await query.range(from, from + pageSize - 1);
      data = res2.data;
      error = res2.error;
      count = res2.count;
    }
    if (error) {
      console.error('Directory query error:', error);
      return res.status(500).json({ error: error.message || 'Directory query failed' });
    }

    // Strip contact PII from list payloads — directory cards never display it,
    // and unclaimed profiles must not leak the on-file email/phone publicly.
    const items = (data || []).map((row) => {
      const { business_email, business_phone, ...rest } = row;
      return rest;
    });

    res.json({
      items,
      total: count ?? items.length,
      page,
      pageSize,
    });
  } catch (error) {
    console.error('Directory endpoint error:', error);
    res.status(500).json({ error: error.message || 'Directory query failed' });
  }
});

// ---------------------------------------------------------------------------
// Unclaimed profile claim/delete (spec Section C).
// Owner proves control of the email/phone on file → 24h token link →
// claim (creates login + links profile) or remove (hide now, purge in 30d,
// undo in 7d, permanent Do-Not-Import suppression).
// ---------------------------------------------------------------------------
const UNCLAIMED_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const DELETE_UNDO_MS = 7 * 24 * 60 * 60 * 1000;
const DELETE_PURGE_MS = 30 * 24 * 60 * 60 * 1000;

const findUnclaimedListing = async (listingRef, contact) => {
  const c = String(contact || '').trim().toLowerCase();
  const digits = c.replace(/\D/g, '');
  if (!c) return null;

  let q = supabaseAdmin
    .from('listings')
    .select('*')
    .eq('approved', true)
    .eq('claimed', false)
    .is('delete_requested_at', null)
    .limit(20);
  // listingRef is slug or uuid
  if (/^[0-9a-f-]{36}$/i.test(listingRef)) q = q.eq('id', listingRef);
  else q = q.eq('slug', listingRef);
  const { data: candidates } = await q;
  if (!candidates?.length) return null;

  return candidates.find((l) => {
    const em = (l.business_email || '').toLowerCase();
    const ph = (l.business_phone || '').replace(/\D/g, '');
    return (em && em === c) || (digits.length >= 7 && ph && ph.endsWith(digits.slice(-10)));
  }) || null;
};

app.post('/api/unclaimed/request', async (req, res) => {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Missing Supabase configuration' });
  try {
    const { listing, contact, action = 'claim' } = req.body || {};
    if (!listing || !contact) return res.status(400).json({ error: 'Listing and contact are required' });
    if (!['claim', 'remove'].includes(action)) return res.status(400).json({ error: 'Invalid action' });

    const row = await findUnclaimedListing(listing, contact);
    // Never reveal whether the contact matched — same response either way.
    if (!row) {
      return res.json({ sent: false, message: 'If those details match a profile on file, a verification link is on its way.' });
    }
    const emailTo = row.business_email;
    if (!emailTo) {
      return res.status(400).json({ error: 'No email on file for this profile — please contact summerlandestates@summerlandestates.com for manual review.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const { error } = await supabaseAdmin.from('unclaimed_tokens').insert({
      listing_id: row.id,
      token,
      action,
      expires_at: new Date(Date.now() + UNCLAIMED_TOKEN_TTL_MS).toISOString(),
    });
    if (error) throw error;

    const link = `${APP_URL}/claim-profile/${row.slug || row.id}?token=${token}`;
    const isRemove = action === 'remove';
    await sendEmail(
      emailTo,
      isRemove
        ? 'Confirm removal of your Summerland Estates profile'
        : 'Claim your Summerland Estates profile',
      `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#4a494f">${isRemove ? 'Remove your profile?' : 'Is this your profile?'}</h2>
        <p>Hello${row.contact_name ? ` ${row.contact_name}` : ''},</p>
        <p>Someone requested ${isRemove ? 'removal of' : 'to claim'} the Summerland Estates profile for <strong>${row.name}</strong>${row.location ? ` (${row.location})` : ''} using the contact details on file.</p>
        <p><a href="${link}" style="display:inline-block;background:#A89F91;color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:600">${isRemove ? 'Review removal' : 'Claim this profile'}</a></p>
        <p style="color:#888;font-size:13px">This link expires in 24 hours. If you didn't request this, you can ignore this email — nothing will change.</p>
        <p style="color:#888;font-size:13px">Summerland Estates · <a href="https://summerlandestates.com">summerlandestates.com</a></p>
      </div>`
    );

    res.json({ sent: true, message: 'If those details match a profile on file, a verification link is on its way.' });
  } catch (error) {
    console.error('Unclaimed request error:', error);
    res.status(500).json({ error: error.message || 'Request failed' });
  }
});

const loadValidToken = async (token) => {
  const { data: t } = await supabaseAdmin
    .from('unclaimed_tokens')
    .select('*, listings(*)')
    .eq('token', token)
    .maybeSingle();
  if (!t || new Date(t.expires_at) < new Date()) return null;
  return t;
};

app.get('/api/unclaimed/token/:token', async (req, res) => {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Missing Supabase configuration' });
  const t = await loadValidToken(req.params.token);
  if (!t) return res.status(404).json({ error: 'This link is invalid or has expired. Request a new one from the profile page.' });
  const l = t.listings || {};
  res.json({
    action: t.action,
    expiresAt: t.expires_at,
    listing: {
      id: l.id, slug: l.slug, name: l.name, role: l.role,
      location: l.location, city: l.city, state: l.state,
      hasEmail: Boolean(l.business_email),
    },
  });
});

const profileTypeForCategory = (category) =>
  ({ Business: 'service-provider', Agency: 'agency', Estates: 'estates' })[category] || 'professional';

app.post('/api/unclaimed/claim', async (req, res) => {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Missing Supabase configuration' });
  try {
    const { token, fullName, password } = req.body || {};
    if (!token || !fullName?.trim() || !password || password.length < 8) {
      return res.status(400).json({ error: 'Name and a password of at least 8 characters are required' });
    }
    const t = await loadValidToken(token);
    if (!t || t.action !== 'claim') return res.status(400).json({ error: 'This link is invalid or has expired' });
    const l = t.listings;
    if (!l?.business_email) return res.status(400).json({ error: 'No email on file — contact summerlandestates@summerlandestates.com' });

    const email = l.business_email.toLowerCase();
    // If an auth account already exists for this email, link it instead of failing.
    let userId = null;
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName.trim(),
        account_status: 'approved',
        profile_type: profileTypeForCategory(l.category),
        claimed_listing_id: l.id,
      },
    });
    if (createErr) {
      if (/already|exists|registered/i.test(createErr.message || '')) {
        return res.status(409).json({ error: 'An account already exists for this email — please log in, then link this profile from your dashboard.' });
      }
      throw createErr;
    }
    userId = created.user.id;

    await Promise.all([
      supabaseAdmin.from('listings').update({
        user_id: userId,
        claimed: true,
        // Claiming proves control of the on-file contact → verified.
        verified: true,
        contact_name: l.contact_name || fullName.trim(),
        updated_at: new Date().toISOString(),
      }).eq('id', l.id),
      supabaseAdmin.from('profiles').upsert({
        id: userId,
        email,
        full_name: fullName.trim(),
        role: profileTypeForCategory(l.category),
        profile_type: profileTypeForCategory(l.category),
        status: 'approved',
        location: l.location,
        phone: l.business_phone || null,
        application_data: { claimed_from_listing: l.id, name: l.name, location: l.location },
      }, { onConflict: 'id' }),
      supabaseAdmin.from('unclaimed_tokens').update({ used_at: new Date().toISOString() }).eq('id', t.id),
    ]);

    res.json({ success: true, email });
  } catch (error) {
    console.error('Unclaimed claim error:', error);
    res.status(500).json({ error: error.message || 'Claim failed' });
  }
});

app.post('/api/unclaimed/delete', async (req, res) => {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Missing Supabase configuration' });
  try {
    const { token } = req.body || {};
    const t = await loadValidToken(token);
    if (!t || t.action !== 'remove') return res.status(400).json({ error: 'This link is invalid or has expired' });
    const l = t.listings;
    const now = new Date();

    await Promise.all([
      // Hidden immediately; restorable for 7 days; purge enforced lazily at 30d.
      supabaseAdmin.from('listings').update({
        approved: false,
        delete_requested_at: now.toISOString(),
        delete_undo_until: new Date(now.getTime() + DELETE_UNDO_MS).toISOString(),
        updated_at: now.toISOString(),
      }).eq('id', l.id),
      // Permanent Do-Not-Import suppression — the profile can never return.
      supabaseAdmin.from('import_suppressions').insert({
        business_name: l.name,
        domain: l.business_website ? String(l.business_website).replace(/^https?:\/\/(www\.)?/, '').split('/')[0] : null,
        city: l.city || null,
        state: l.state || null,
        reason: 'owner-removal',
        created_by: 'unclaimed-owner',
      }),
      supabaseAdmin.from('unclaimed_tokens').update({ used_at: now.toISOString() }).eq('id', t.id),
    ]);

    res.json({ success: true, undoUntil: new Date(now.getTime() + DELETE_UNDO_MS).toISOString() });
  } catch (error) {
    console.error('Unclaimed delete error:', error);
    res.status(500).json({ error: error.message || 'Delete failed' });
  }
});

// Undo within the 7-day window — same token works even after use.
app.post('/api/unclaimed/undo', async (req, res) => {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Missing Supabase configuration' });
  try {
    const { token } = req.body || {};
    const { data: t } = await supabaseAdmin
      .from('unclaimed_tokens')
      .select('*, listings(id, delete_undo_until, approved)')
      .eq('token', token)
      .maybeSingle();
    const l = t?.listings;
    if (!t || !l?.delete_undo_until || new Date(l.delete_undo_until) < new Date()) {
      return res.status(400).json({ error: 'The undo window has closed for this profile.' });
    }
    await supabaseAdmin.from('listings').update({
      approved: true,
      delete_requested_at: null,
      delete_undo_until: null,
      updated_at: new Date().toISOString(),
    }).eq('id', l.id);
    res.json({ success: true });
  } catch (error) {
    console.error('Unclaimed undo error:', error);
    res.status(500).json({ error: error.message || 'Undo failed' });
  }
});

app.get('/api/admin-membership-applications', async (_req, res) => {
  try {
    const result = await getMembershipApplications();
    res.json(result);
  } catch (error) {
    console.error('Membership applications error:', error);
    res.status(500).json({ error: error.message || 'Failed to load membership applications' });
  }
});

app.get('/api/admin-membership-applications/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const result = await getMembershipApplications();
    const application = result.applications.find((entry) => entry.id === userId);

    if (!application) {
      return res.status(404).json({ error: 'Application not found' });
    }

    res.json({
      application,
      reviewActionsEnabled: result.reviewActionsEnabled,
    });
  } catch (error) {
    console.error('Membership application detail error:', error);
    res.status(500).json({ error: error.message || 'Failed to load membership application' });
  }
});

app.post('/api/admin-review-application', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const { userId, action, rejectionReason, reviewedBy } = req.body;

    if (!userId || !['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Invalid review payload' });
    }

    const { data: authUserData, error: authUserError } = await supabaseAdmin.auth.admin.getUserById(userId);

    if (authUserError || !authUserData?.user) {
      throw new Error(authUserError?.message || 'Auth user not found');
    }

    const authUser = authUserData.user;
    const existingUserMetadata = authUser.user_metadata || {};

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('email, full_name, tier, application_data')
      .eq('id', userId)
      .maybeSingle();

    if (profileError) {
      throw new Error(profileError.message || 'Profile not found');
    }

    const accountStatus = action === 'approve' ? 'approved' : 'rejected';
    const selectedTier =
      profile?.tier ||
      existingUserMetadata?.tier ||
      profile?.application_data?.selected_tier ||
      existingUserMetadata?.application_data?.selected_tier ||
      null;
    const paymentStatus = action === 'approve'
      ? (isComplimentaryTier(selectedTier) ? 'not_required' : 'pending')
      : existingUserMetadata?.payment_status || 'pending';

    const { error: metadataUpdateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...existingUserMetadata,
        account_status: accountStatus,
        payment_status: paymentStatus,
        rejection_reason: action === 'reject' ? rejectionReason || null : null,
        reviewed_at: new Date().toISOString(),
        reviewed_by: reviewedBy || null,
      },
    });

    if (metadataUpdateError) {
      throw metadataUpdateError;
    }

    await updateProfileIfColumnsExist(userId, {
      status: accountStatus,
      rejection_reason: action === 'reject' ? rejectionReason || null : null,
      reviewed_at: new Date().toISOString(),
      reviewed_by: reviewedBy || null,
    });

    await updateProfileApplicationData(userId, {
      account_status: accountStatus,
      payment_status: paymentStatus,
      rejection_reason: action === 'reject' ? rejectionReason || null : null,
      reviewed_at: new Date().toISOString(),
      reviewed_by: reviewedBy || null,
    });

    // Keep the public directory in sync with the approval decision.
    if (action === 'approve') {
      await syncListingForUser(userId);
    } else {
      await deactivateListingForUser(userId);
    }

    let emailSent = false;
    let emailError = null;
    try {
      await sendEmail(
        profile?.email || authUser.email,
        action === 'approve'
          ? 'Your Summerland Estates account has been approved'
          : 'Update on your Summerland Estates registration',
        action === 'approve'
          ? approvalTemplate(profile?.full_name || existingUserMetadata.full_name, paymentStatus === 'pending')
          : rejectionTemplate(profile?.full_name || existingUserMetadata.full_name, rejectionReason)
      );
      emailSent = true;
    } catch (sendError) {
      emailError = sendError.message || 'Email delivery failed';
      console.error(`Review ${action} email failed for ${profile?.email || authUser.email}:`, sendError);
    }

    res.json({ success: true, emailSent, emailError });
  } catch (error) {
    console.error('Admin review error:', error);
    res.status(500).json({ error: error.message || 'Failed to review application' });
  }
});

app.get('/api/admin/stats', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const [usersResult, pendingResult] = await Promise.all([
      supabaseAdmin.from('profiles').select('id, status, created_at', { count: 'exact' }),
      supabaseAdmin.from('profiles').select('id', { count: 'exact' }).eq('status', 'pending'),
    ]);

    const totalUsers = usersResult.count ?? 0;
    const pendingApprovals = pendingResult.count ?? 0;
    const activeUsers = (usersResult.data ?? []).filter(u => u.status === 'approved').length;

    res.json({
      totalUsers,
      activeUsers,
      pendingApprovals,
      totalJobs: 0,
      activeJobs: 0,
      totalApplications: totalUsers,
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ error: error.message || 'Failed to load stats' });
  }
});

// Shared helper: verifies the caller's bearer token belongs to an admin profile.
async function requireAdmin(req, res) {
  if (!supabaseAdmin) {
    res.status(500).json({ error: 'Missing Supabase service role configuration' });
    return null;
  }
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) {
    res.status(401).json({ error: 'Invalid session' });
    return null;
  }
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (profile?.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return null;
  }
  return user;
}

app.post('/api/admin-reset-password', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  try {
    const { email, newPassword } = req.body;
    if (!email || !newPassword) {
      return res.status(400).json({ error: 'Email and newPassword are required' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const { data: profiles, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('email', email)
      .limit(1);

    if (profileError) throw profileError;
    if (!profiles?.length) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(
      profiles[0].id,
      { password: newPassword }
    );
    if (error) throw error;

    res.json({ success: true });
  } catch (error) {
    console.error('Admin reset password error:', error);
    res.status(500).json({ error: error.message || 'Failed to reset password' });
  }
});

// One-time backfill + repair: sync every approved profile into `listings`.
// Admin-only. Safe to run repeatedly.
app.post('/api/admin-sync-listings', async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  try {
    // Use the same status derivation as the admin UI (auth user_metadata +
    // application_data), not just profiles.status — approvals written only to
    // user_metadata would otherwise be skipped.
    const result = await getMembershipApplications();
    const approved = (result.applications || []).filter((a) => a.status === 'approved');
    await Promise.all(approved.map((a) => syncListingForUser(a.id)));
    res.json({ success: true, synced: approved.length });
  } catch (error) {
    console.error('Admin sync listings error:', error);
    res.status(500).json({ error: error.message || 'Sync failed' });
  }
});

// Lets a logged-in member refresh their own directory listing after edits.
app.post('/api/sync-my-listing', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return res.status(401).json({ error: 'Invalid session' });

  try {
    await syncListingForUser(user.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Sync failed' });
  }
});

app.post('/api/admin-delete-user', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    // First, delete related records from profiles table (if exists)
    const { error: profileError } = await supabaseAdmin
      .from('profiles')
      .delete()
      .eq('id', userId);

    if (profileError && profileError.code !== 'PGRST116') {
      // PGRST116 = table not found, ignore that
      console.log('Profile deletion note:', profileError.message);
    }

    // Delete user's auth account
    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);

    if (error) {
      throw error;
    }

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    console.error('Admin delete error:', error);
    res.status(500).json({ error: error.message || 'Failed to delete user' });
  }
});

const honoraryProTierByUserType = {
  professional: 'professional-pro',
  business: 'business-pro',
  agency: 'agency-pro',
  estates: 'estates-pro',
};

app.post('/api/admin-grant-honorary', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('profile_type, tier, application_data')
      .eq('id', userId)
      .single();

    if (profileError || !profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    let proTier = honoraryProTierByUserType[profile.profile_type];

    if (!proTier && String(profile.tier || '').endsWith('-pro')) {
      proTier = profile.tier;
    }

    if (!proTier) {
      return res.status(400).json({
        error: `Could not determine Pro tier for profile type: ${profile.profile_type || 'unknown'}`,
      });
    }

    const honoraryUntil = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const applicationData = profile.application_data || {};

    const { error: updateError } = await supabaseAdmin
      .from('profiles')
      .update({
        tier: proTier,
        honorary_until: honoraryUntil,
        honorary_tier: proTier,
        status: 'approved',
        payment_status: 'not_required',
        subscription_status: 'active',
        application_data: {
          ...applicationData,
          honorary_until: honoraryUntil,
          honorary_tier: proTier,
          payment_status: 'not_required',
          account_status: 'approved',
        },
      })
      .eq('id', userId);

    if (updateError) {
      throw updateError;
    }

    res.json({ success: true, tier: proTier, honorary_until: honoraryUntil });
  } catch (error) {
    console.error('Grant honorary error:', error);
    res.status(500).json({ error: error.message || 'Failed to grant honorary membership' });
  }
});

// ─── Upload article image (bypasses RLS via service role) ──────────────────
// Accepts: multipart/form-data with fields: file (binary), folder (string)
// Returns: { url: string }
app.post('/api/upload-article-image', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Storage service not configured. Set SUPABASE_SERVICE_ROLE_KEY in .env' });
  }

  try {
    const contentType = req.headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=(.+)$/);
    if (!boundaryMatch) return res.status(400).json({ error: 'No boundary found' });
    const boundary = boundaryMatch[1].trim();

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);

    const CRLF = Buffer.from('\r\n');
    const boundaryBuf = Buffer.from('--' + boundary);

    let fileBuffer = null, mimeType = 'image/jpeg', fileName = 'upload.jpg', folder = 'content';

    let pos = 0;
    while (pos < body.length) {
      const bPos = body.indexOf(boundaryBuf, pos);
      if (bPos === -1) break;
      pos = bPos + boundaryBuf.length;
      // Check for end boundary
      if (body.slice(pos, pos + 2).equals(Buffer.from('--'))) break;
      // Skip CRLF after boundary
      if (body.slice(pos, pos + 2).equals(CRLF)) pos += 2;

      // Find header/body separator
      const sep = body.indexOf(Buffer.from('\r\n\r\n'), pos);
      if (sep === -1) break;
      const header = body.slice(pos, sep).toString();
      pos = sep + 4;

      // Find next boundary to get end of part data
      const nextBoundary = body.indexOf(boundaryBuf, pos);
      const partEnd = nextBoundary === -1 ? body.length : nextBoundary - 2; // -2 strips trailing \r\n
      const content = body.slice(pos, partEnd);
      pos = nextBoundary === -1 ? body.length : nextBoundary;

      if (header.includes('name="folder"')) {
        folder = content.toString().trim();
      } else if (header.includes('name="file"')) {
        const ctMatch = header.match(/Content-Type:\s*([^\r\n]+)/i);
        if (ctMatch) mimeType = ctMatch[1].trim();
        const fnMatch = header.match(/filename="([^"]+)"/);
        if (fnMatch) fileName = fnMatch[1];
        fileBuffer = content;
      }
    }

    if (!fileBuffer) return res.status(400).json({ error: 'No file found in request' });

    const allowed = ['image/jpeg','image/jpg','image/png','image/gif','image/webp','image/svg+xml'];
    if (!allowed.includes(mimeType)) return res.status(400).json({ error: 'Invalid image type' });

    const ext = fileName.split('.').pop() || 'jpg';
    const safeName = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

    const { error } = await supabaseAdmin.storage
      .from('article-images')
      .upload(safeName, fileBuffer, { contentType: mimeType, upsert: false });

    if (error) throw error;

    const { data } = supabaseAdmin.storage.from('article-images').getPublicUrl(safeName);
    res.json({ url: data.publicUrl });
  } catch (error) {
    console.error('Article image upload error:', error);
    res.status(500).json({ error: error.message || 'Upload failed' });
  }
});

// ─── Google Places API Proxy (avoids CORS from frontend) ───────────────────
const GOOGLE_PLACES_API_KEY = process.env.GOOGLE_PLACES_API_KEY || 'AIzaSyC-WnvF1ZW6s2TMnWQomlGvUbKgEc5MQgs';

app.get('/api/places/autocomplete', async (req, res) => {
  try {
    const { input } = req.query;
    if (!input) return res.status(400).json({ error: 'Input required' });
    
    const url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(input)}&key=${GOOGLE_PLACES_API_KEY}&types=(cities)`;
    const response = await fetch(url);
    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('Places autocomplete error:', error);
    res.status(500).json({ error: 'Failed to fetch predictions' });
  }
});

app.get('/api/places/details', async (req, res) => {
  try {
    const { placeId } = req.query;
    if (!placeId) return res.status(400).json({ error: 'placeId required' });
    
    const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&key=${GOOGLE_PLACES_API_KEY}&fields=address_components,formatted_address,name,geometry`;
    const response = await fetch(url);
    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('Place details error:', error);
    res.status(500).json({ error: 'Failed to fetch place details' });
  }
});

app.get('/api/places/geocode', async (req, res) => {
  try {
    const { address } = req.query;
    if (!address) return res.status(400).json({ error: 'Address required' });
    
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${GOOGLE_PLACES_API_KEY}`;
    const response = await fetch(url);
    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('Geocode error:', error);
    res.status(500).json({ error: 'Failed to geocode address' });
  }
});

app.get('/api/places/reverse-geocode', async (req, res) => {
  try {
    const { lat, lng } = req.query;
    if (!lat || !lng) return res.status(400).json({ error: 'lat and lng required' });
    
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${GOOGLE_PLACES_API_KEY}`;
    const response = await fetch(url);
    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('Reverse geocode error:', error);
    res.status(500).json({ error: 'Failed to reverse geocode' });
  }
});

// ─── Send registration notification emails ─────────────────────────────────
// Sends welcome email to user + notification to admin
app.post('/api/send-registration-emails', async (req, res) => {
  try {
    const { name, email, profileType, tier, phone } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    const adminEmail = process.env.ADMIN_EMAIL || process.env.APP_FROM_EMAIL;

    // Send welcome email to user
    try {
      await sendEmail(
        email,
        'Thank You for Registering - Summerland Estates',
        registrationPendingTemplate(name)
      );
      console.log(`✅ Registration welcome email sent to ${email}`);
    } catch (err) {
      console.error('Failed to send user welcome email:', err.message);
    }

    // Send notification to admin
    if (adminEmail) {
      try {
        await sendEmail(
          adminEmail,
          'New Registration - Summerland Estates',
          adminNewRegistrationTemplate({ name, email, profileType, tier, phone })
        );
        console.log(`✅ Admin notification sent to ${adminEmail}`);
      } catch (err) {
        console.error('Failed to send admin notification:', err.message);
      }
    }

    res.json({ success: true, message: 'Registration emails sent' });
  } catch (error) {
    console.error('Registration email error:', error);
    res.status(500).json({ error: error.message || 'Failed to send emails' });
  }
});

// ─── Email Verification Code ──────────────────────────────────────────────
const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;

const findProfileForVerification = async ({ userId, email }) => {
  let query = supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, application_data');
  if (userId) {
    query = query.eq('id', userId);
  } else {
    query = query.eq('email', String(email).trim().toLowerCase());
  }
  const { data, error } = await query.maybeSingle();

  if (!error && data) {
    return { data, error: null };
  }

  // Fallback: the profiles row may not exist yet (e.g. plain /signup flow).
  // Resolve the auth user by email and create a minimal profile row.
  if (email) {
    try {
      const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
      const authUser = usersData?.users?.find(
        (u) => u.email?.toLowerCase() === String(email).trim().toLowerCase()
      );
      if (authUser) {
        const { data: upserted } = await supabaseAdmin
          .from('profiles')
          .upsert(
            {
              id: authUser.id,
              email: authUser.email,
              full_name: authUser.user_metadata?.full_name || null,
              application_data: {},
            },
            { onConflict: 'id' }
          )
          .select('id, email, full_name, application_data')
          .single();
        if (upserted) {
          return { data: upserted, error: null };
        }
      }
    } catch (lookupError) {
      console.warn('Auth user lookup fallback failed:', lookupError.message);
    }
  }

  return { data, error };
};

app.post('/api/send-verification-code', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const { userId, email } = req.body;
    if (!userId && !email) {
      return res.status(400).json({ error: 'userId or email is required' });
    }

    const { data: profile, error: profileError } = await findProfileForVerification({ userId, email });

    if (profileError || !profile?.email) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MS).toISOString();

    await updateProfileApplicationData(profile.id, {
      email_verification_code: code,
      email_verification_expires: expiresAt,
    });

    await sendEmail(
      profile.email,
      'Verify Your Email - Summerland Estates',
      `<div style="font-family:Georgia,serif;background:#f8f4ee;padding:32px;">
        <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e8dfd4;border-radius:24px;padding:40px;">
          <p style="text-transform:uppercase;letter-spacing:0.18em;font-size:12px;color:#8A8279;margin:0 0 20px;">Summerland Estates</p>
          <h1 style="font-size:26px;color:#1f1f1f;margin:0 0 16px;">Verify your email address</h1>
          <p style="font-size:16px;line-height:1.7;color:#4b4b4b;margin:0 0 24px;">
            ${profile.full_name || 'Hello'}, enter this code in your profile to verify your email address:
          </p>
          <div style="background:#f8f4ee;border-radius:12px;padding:24px;text-align:center;margin:24px 0;">
            <span style="font-size:36px;letter-spacing:0.35em;font-weight:700;color:#1f1f1f;">${code}</span>
          </div>
          <p style="font-size:13px;color:#8A8279;">This code expires in 15 minutes. If you didn't request it, you can ignore this email.</p>
        </div>
      </div>`
    );

    res.json({ success: true });
  } catch (error) {
    console.error('Send verification code error:', error);
    res.status(500).json({ error: error.message || 'Failed to send verification email' });
  }
});

app.post('/api/verify-email-code', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Missing Supabase service role configuration' });
  }

  try {
    const { userId, email, code } = req.body;
    if ((!userId && !email) || !code) {
      return res.status(400).json({ error: 'userId or email, and code are required' });
    }

    const { data: profile, error: profileError } = await findProfileForVerification({ userId, email });

    if (profileError || !profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    const storedCode = profile.application_data?.email_verification_code;
    const expires = profile.application_data?.email_verification_expires;

    if (!storedCode || !expires || new Date(expires) < new Date()) {
      return res.status(400).json({ error: 'Verification code expired. Please request a new one.' });
    }

    if (String(code).trim() !== String(storedCode)) {
      return res.status(400).json({ error: 'Incorrect verification code' });
    }

    await supabaseAdmin
      .from('profiles')
      .update({ email_verified: true })
      .eq('id', profile.id);

    try {
      await supabaseAdmin.auth.admin.updateUserById(profile.id, { email_confirm: true });
    } catch (confirmError) {
      console.warn('Could not confirm auth email:', confirmError.message);
    }

    await updateProfileApplicationData(profile.id, {
      email_verification_code: null,
      email_verification_expires: null,
      email_verified_at: new Date().toISOString(),
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Verify email code error:', error);
    res.status(500).json({ error: error.message || 'Failed to verify email' });
  }
});

// ─── Sync Application Profile ─────────────────────────────────────────────
// Called right after supabase.auth.signUp() during membership application.
// The client often has no session yet (email confirmation pending), so RLS
// silently blocks the client-side profiles write — do it with the service key.
app.post('/api/sync-application-profile', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Supabase admin client not configured' });
  }

  try {
    const {
      userId,
      email,
      fullName,
      role,
      phone,
      location,
      profileType,
      tier,
      applicationData,
      subscriptionStatus,
      subscriptionExpiresAt,
    } = req.body || {};

    if (!userId || !email) {
      return res.status(400).json({ error: 'userId and email are required' });
    }

    const payload = {
      id: userId,
      email,
      full_name: fullName || null,
      role: role || null,
      phone: phone || null,
      location: location || null,
      profile_type: profileType || null,
      tier: tier || null,
      application_data: applicationData || {},
    };
    if (subscriptionStatus) payload.subscription_status = subscriptionStatus;
    if (subscriptionExpiresAt) payload.subscription_expires_at = subscriptionExpiresAt;

    const { error } = await supabaseAdmin
      .from('profiles')
      .upsert(payload, { onConflict: 'id' });

    if (error) throw error;

    res.json({ success: true });
  } catch (error) {
    console.error('Sync application profile error:', error);
    res.status(500).json({ error: error.message || 'Failed to sync profile' });
  }
});

// ─── Newsletter Signup ────────────────────────────────────────────────────
app.post('/api/newsletter-signup', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    // Store in Supabase newsletter_subscribers table
    const { error } = await supabaseAdmin
      .from('newsletter_subscribers')
      .upsert({ email, subscribed_at: new Date().toISOString(), active: true }, { onConflict: 'email' });

    if (error) throw error;

    // Send welcome email
    try {
      await sendEmail(
        email,
        'Welcome to the Summerland Estates Newsletter',
        `<div style="font-family:Georgia,serif;background:#f8f4ee;padding:32px;">
          <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e8dfd4;border-radius:24px;padding:40px;">
            <p style="text-transform:uppercase;letter-spacing:0.18em;font-size:12px;color:#8A8279;margin:0 0 20px;">Summerland Estates</p>
            <h1 style="font-size:26px;color:#1f1f1f;margin:0 0 16px;">You're subscribed!</h1>
            <p style="font-size:16px;line-height:1.7;color:#4b4b4b;">Thank you for joining our newsletter. You'll receive the latest news, placement opportunities, and member updates directly in your inbox.</p>
            <hr style="border:none;border-top:1px solid #e8dfd4;margin:28px 0;">
            <p style="font-size:12px;color:#8A8279;">Summerland Estates • Connecting Estate Professionals</p>
          </div>
        </div>`
      );
    } catch (emailErr) {
      console.error('Newsletter welcome email failed:', emailErr.message);
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Newsletter signup error:', error);
    res.status(500).json({ error: error.message || 'Failed to subscribe' });
  }
});

// ─── Track Profile View ───────────────────────────────────────────────────
app.post('/api/track-profile-view', async (req, res) => {
  try {
    const { profileId, viewerId, viewerName, viewerEmail } = req.body;
    
    if (!profileId) {
      return res.status(400).json({ error: 'Profile ID required' });
    }

    // Don't track if user views their own profile
    if (viewerId === profileId) {
      return res.json({ success: true, message: 'Self view not tracked' });
    }

    // Get profile owner details
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('email, full_name, tier, notification_preferences')
      .eq('id', profileId)
      .maybeSingle();

    if (profileError || !profile) {
      // Imported directory profiles have no account yet — skip silently
      return res.json({ success: true, skipped: true, viewRecorded: false });
    }

    const ownerEmail = profile.email;
    const ownerName = profile.full_name || 'Member';
    const ownerTier = profile.tier || 'professional-basic';
    const tierLimits = getTierLimitsForProfile(ownerTier);

    // Check if this viewer has already been counted in last 24 hours
    const viewKey = `view_${profileId}_${viewerId || viewerEmail || 'anonymous'}`;
    const lastView = await supabaseAdmin
      .from('profile_views')
      .select('created_at')
      .eq('profile_id', profileId)
      .eq('viewer_id', viewerId || viewerEmail || 'anonymous')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const now = new Date();
    const shouldCountView = !lastView.data || 
      (now.getTime() - new Date(lastView.data.created_at).getTime() > 24 * 60 * 60 * 1000);

    if (shouldCountView) {
      // Record the view
      await supabaseAdmin.from('profile_views').insert({
        profile_id: profileId,
        viewer_id: viewerId || viewerEmail || 'anonymous',
        viewer_name: viewerName || 'Anonymous',
        viewer_email: viewerEmail || null,
        created_at: now.toISOString()
      });

      // Send email notification to profile owner if paid and opted in
      if (tierLimits?.canReceiveNotifications) {
        const notificationPreferences = profile.notification_preferences || {};
        if (notificationPreferences.profileViewed?.email !== false) {
          const viewerDisplayName = viewerName || viewerEmail || 'Someone';
          try {
            await sendEmail(
              ownerEmail,
              `${viewerDisplayName} viewed your profile - Summerland Estates`,
              profileViewTemplate(ownerName, viewerDisplayName, now.toLocaleString())
            );
            console.log(`✅ Profile view email sent to ${ownerEmail}`);
          } catch (err) {
            console.error('Failed to send profile view email:', err.message);
          }
        }
      }
    }

    res.json({ success: true, viewRecorded: shouldCountView });
  } catch (error) {
    console.error('Track profile view error:', error);
    res.status(500).json({ error: error.message || 'Failed to track view' });
  }
});

// ─── Get Profile Analytics ────────────────────────────────────────────────
app.get('/api/profile-analytics/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    
    // Get total views
    const { data: views, error: viewsError } = await supabaseAdmin
      .from('profile_views')
      .select('created_at')
      .eq('profile_id', userId);

    if (viewsError) throw viewsError;

    const now = new Date();
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const totalViews = views?.length || 0;
    const weeklyViews = views?.filter(v => new Date(v.created_at) > oneWeekAgo).length || 0;
    const monthlyViews = views?.filter(v => new Date(v.created_at) > oneMonthAgo).length || 0;

    // Get unique viewers count
    const uniqueViewers = new Set(views?.map(v => v.viewer_id) || []).size;

    res.json({
      profileViews: totalViews,
      weeklyViews,
      monthlyViews,
      uniqueViewers,
      lastUpdated: now.toISOString()
    });
  } catch (error) {
    console.error('Profile analytics error:', error);
    res.status(500).json({ error: error.message || 'Failed to get analytics' });
  }
});

// Profile view email template
const profileViewTemplate = (ownerName, viewerName, time) => `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">Someone viewed your profile</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">Hi ${ownerName || 'there'},</p>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;"><strong>${viewerName}</strong> viewed your profile on ${time}.</p>
      <p style="font-size:14px; line-height:1.6; color:#666; margin:0 0 24px;">This is a great opportunity to connect! Consider updating your profile to make it even more impressive.</p>
      <a href="${APP_URL}/my-profile" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">View Your Profile</a>
      <hr style="border:none; border-top:1px solid #e8dfd4; margin:32px 0;">
      <p style="font-size:12px; color:#8A8279; margin:0;">Summerland Estates • Connecting Estate Professionals</p>
    </div>
  </div>
`;

// ─── Sitemap ────────────────────────────────────────────────────────────────
// Legacy alias — the comprehensive sitemap lives at /sitemap.xml below.
app.get('/api/sitemap.xml', (req, res) => res.redirect(301, '/sitemap.xml'));


// ─── Send Email Endpoint (Generic) ──────────────────────────────────────────
app.post('/api/send-email', async (req, res) => {
  try {
    const { to, subject, html } = req.body;
    
    if (!to || !subject || !html) {
      return res.status(400).json({ error: 'Missing required fields: to, subject, html' });
    }

    await sendEmail(to, subject, html);
    
    res.json({ success: true, message: 'Email sent successfully' });
  } catch (error) {
    console.error('Send email error:', error);
    res.status(500).json({ error: error.message || 'Failed to send email' });
  }
});

// ─── Email Blast Payment Endpoint ──────────────────────────────────────────
app.post('/api/create-email-blast-payment', async (req, res) => {
  try {
    const { submissionId, amount } = req.body;
    
    if (!submissionId || !amount) {
      return res.status(400).json({ error: 'Missing required fields: submissionId, amount' });
    }

    // Create a PaymentIntent with the order amount and currency
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(amount * 100), // Convert to cents
      currency: 'usd',
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        submissionId: submissionId,
        type: 'email_blast'
      }
    });

    // Update the submission with the payment intent ID
    if (supabaseAdmin) {
      await supabaseAdmin
        .from('email_blast_submissions')
        .update({ 
          stripe_payment_intent_id: paymentIntent.id,
          updated_at: new Date().toISOString()
        })
        .eq('id', submissionId);
    }

    res.json({ 
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id
    });
  } catch (error) {
    console.error('Email blast payment error:', error);
    res.status(500).json({ error: error.message || 'Failed to create payment' });
  }
});

// ─── Email Notification Endpoints ─────────────────────────────────────────

// Event Registration Notification
app.post('/api/notify-event-registration', async (req, res) => {
  try {
    const { userEmail, userName, eventTitle, eventDate, eventLocation } = req.body;
    
    if (!userEmail || !eventTitle) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Send confirmation to user
    await sendEmail(
      userEmail,
      `You're registered for ${eventTitle}`,
      eventRegistrationTemplate(userName, eventTitle, eventDate, eventLocation)
    );
    
    res.json({ success: true, message: 'Notification sent' });
  } catch (error) {
    console.error('Event notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Admin Event Registration Notification
app.post('/api/notify-admin-event-registration', async (req, res) => {
  try {
    const { userData, eventData } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!userData || !eventData) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await sendEmail(
      adminEmail,
      `New Event Registration: ${eventData.title}`,
      adminNewEventRegistrationTemplate(userData, eventData)
    );
    
    res.json({ success: true, message: 'Admin notified' });
  } catch (error) {
    console.error('Admin notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify admin' });
  }
});

// Sponsorship Inquiry Notification
app.post('/api/notify-sponsorship-inquiry', async (req, res) => {
  try {
    const { userEmail, userName, companyName, sponsorshipType } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!userEmail || !companyName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Send confirmation to user
    await sendEmail(
      userEmail,
      'Sponsorship Inquiry Received',
      sponsorshipInquiryTemplate(userName, companyName, sponsorshipType)
    );
    
    res.json({ success: true, message: 'User notified' });
  } catch (error) {
    console.error('Sponsorship notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Admin Sponsorship Notification
app.post('/api/notify-admin-sponsorship', async (req, res) => {
  try {
    const { sponsorshipData } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!sponsorshipData) {
      return res.status(400).json({ error: 'Missing sponsorship data' });
    }

    await sendEmail(
      adminEmail,
      `New Sponsorship Inquiry: ${sponsorshipData.company_name}`,
      adminNewSponsorshipTemplate(sponsorshipData)
    );
    
    res.json({ success: true, message: 'Admin notified' });
  } catch (error) {
    console.error('Admin sponsorship notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify admin' });
  }
});

// Email Blast Confirmation
app.post('/api/notify-email-blast', async (req, res) => {
  try {
    const { userEmail, userName, subject, recipientsCount } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!userEmail || !subject) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Send confirmation to user
    await sendEmail(
      userEmail,
      'Email Blast Submitted for Review',
      emailBlastConfirmationTemplate(userName, subject, recipientsCount)
    );
    
    res.json({ success: true, message: 'User notified' });
  } catch (error) {
    console.error('Email blast notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Admin Email Blast Notification
app.post('/api/notify-admin-email-blast', async (req, res) => {
  try {
    const { emailData } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!emailData) {
      return res.status(400).json({ error: 'Missing email data' });
    }

    await sendEmail(
      adminEmail,
      `New Email Blast: ${emailData.subject}`,
      adminNewEmailBlastTemplate(emailData)
    );
    
    res.json({ success: true, message: 'Admin notified' });
  } catch (error) {
    console.error('Admin email blast notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify admin' });
  }
});

// Recognition Submission Notification
app.post('/api/notify-recognition', async (req, res) => {
  try {
    const { userEmail, userName, nomineeName, category } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!userEmail || !nomineeName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Send confirmation to user
    await sendEmail(
      userEmail,
      'Recognition Submission Received',
      recognitionSubmissionTemplate(userName, nomineeName, category)
    );
    
    res.json({ success: true, message: 'User notified' });
  } catch (error) {
    console.error('Recognition notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Admin Recognition Notification
app.post('/api/notify-admin-recognition', async (req, res) => {
  try {
    const { recognitionData } = req.body;
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@summerlandestates.com';
    
    if (!recognitionData) {
      return res.status(400).json({ error: 'Missing recognition data' });
    }

    await sendEmail(
      adminEmail,
      `New Recognition: ${recognitionData.nominee_name}`,
      adminNewRecognitionTemplate(recognitionData)
    );
    
    res.json({ success: true, message: 'Admin notified' });
  } catch (error) {
    console.error('Admin recognition notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify admin' });
  }
});

// Nominee approval request — the featured employee must approve before publishing
app.post('/api/notify-recognition-nominee', async (req, res) => {
  try {
    const { nomineeEmail, nomineeName, submitterName, category } = req.body;

    if (!nomineeEmail || !nomineeName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const categoryLabel = String(category || 'recognition').replace(/_/g, ' ');
    await sendEmail(
      nomineeEmail,
      'You have been nominated on Summerland Estates',
      `
      <div style="font-family: Georgia, serif; max-width: 520px; margin: 0 auto; background:#FBF8F4; padding: 32px; border-radius: 16px;">
        <p style="letter-spacing: 3px; color:#8A8279; font-size: 12px; margin:0 0 16px;">SUMMERLAND ESTATES</p>
        <h1 style="font-size: 28px; color:#23231f; margin:0 0 16px;">You've been nominated</h1>
        <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 16px;">
          ${nomineeName}, ${submitterName || 'a Summerland Estates member'} has nominated you for
          <strong>${categoryLabel}</strong>. Before this recognition can be featured on the site,
          we need your sign-off.
        </p>
        <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">
          Sign in to your dashboard and open the Recognition section to approve or decline this feature.
        </p>
        <a href="${APP_URL}/login" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px;">Sign in to review</a>
      </div>`
    );

    res.json({ success: true, message: 'Nominee notified' });
  } catch (error) {
    console.error('Nominee notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify nominee' });
  }
});

// Admin Status Update Notification
app.post('/api/notify-status-update', async (req, res) => {
  try {
    const { userEmail, userName, itemType, itemName, status, adminNotes } = req.body;
    
    if (!userEmail || !itemType || !status) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await sendEmail(
      userEmail,
      `Update on your ${itemType}`,
      statusUpdateTemplate(userName, itemType, itemName, status, adminNotes)
    );
    
    res.json({ success: true, message: 'Status update notification sent' });
  } catch (error) {
    console.error('Status update notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Email the job poster when someone applies for their job. The poster is
// resolved from the job's contact_email, falling back to the posting account.
app.post('/api/notify-job-application', async (req, res) => {
  try {
    const {
      jobId,
      jobTitle,
      applicantName,
      applicantEmail,
      applicantPhone,
      coverLetter,
      resumeUrl,
    } = req.body || {};

    if (!jobId || !applicantName || !applicantEmail) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const { data: job } = await supabaseAdmin
      .from('job_postings')
      .select('user_id, contact_email')
      .eq('id', jobId)
      .maybeSingle();

    if (!job) return res.status(404).json({ error: 'Job not found' });

    let posterEmail = job.contact_email;
    if (!posterEmail && job.user_id) {
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('email')
        .eq('id', job.user_id)
        .maybeSingle();
      posterEmail = profile?.email;
    }

    if (!posterEmail) {
      return res.json({ sent: false, reason: 'no-poster-email' });
    }

    const esc = (s) =>
      String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    await sendEmail(
      posterEmail,
      `New application for ${jobTitle || 'your job'}`,
      `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#333">
        <h2 style="color:#8A8279">New Job Application</h2>
        <p><strong>${esc(applicantName)}</strong> applied for <strong>${esc(jobTitle)}</strong>.</p>
        <table style="margin:16px 0;border-collapse:collapse">
          <tr><td style="padding:4px 16px 4px 0;color:#666">Email</td><td><a href="mailto:${esc(applicantEmail)}">${esc(applicantEmail)}</a></td></tr>
          ${applicantPhone ? `<tr><td style="padding:4px 16px 4px 0;color:#666">Phone</td><td>${esc(applicantPhone)}</td></tr>` : ''}
          ${resumeUrl ? `<tr><td style="padding:4px 16px 4px 0;color:#666">Resume</td><td><a href="${esc(resumeUrl)}">Download resume</a></td></tr>` : ''}
        </table>
        ${coverLetter ? `<div style="background:#f5f2ee;border-radius:8px;padding:12px 16px"><p style="margin:0 0 6px;color:#666;font-size:12px;text-transform:uppercase;letter-spacing:.05em">Cover Message</p><p style="margin:0;white-space:pre-wrap">${esc(coverLetter)}</p></div>` : ''}
        <p style="margin-top:20px;color:#666;font-size:13px">View all applicants in your account under <strong>My Jobs</strong>.</p>
      </div>`
    );

    res.json({ sent: true });
  } catch (error) {
    console.error('Job application notify error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

// Sends SMS via Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// TWILIO_PHONE_NUMBER are configured. Returns false when not configured.
const sendSms = async (to, message) => {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from) return false;

  try {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: message }),
    });
    if (!response.ok) {
      console.error('Twilio SMS failed:', await response.text());
      return false;
    }
    return true;
  } catch (error) {
    console.error('Twilio SMS error:', error.message);
    return false;
  }
};

// ─── Notification delivery (shared by /api/send-notification and
//     /api/notify-job-matches) — direct function call, works on serverless
//     where a self-HTTP call to localhost would fail. ────────────────────────
const deliverNotification = async ({ userId, type, title, body, link }) => {
  // Fetch user profile
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, email, phone, tier, notification_preferences')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) throw profileError;
  if (!profile) return { sent: false, reason: 'user-not-found' };

  const tierLimits = getTierLimitsForProfile(profile.tier);

  const defaultPreferences = {
    newJobPostings: { email: false, sms: false },
    newServiceRequests: { email: false, sms: false },
    newEvents: { email: false, sms: false },
    messageReceived: { email: true, sms: false },
    profileViewed: { email: false, sms: false },
    forumTopics: { email: false, sms: false }
  };

  const preferences = {
    ...defaultPreferences,
    ...(profile.notification_preferences || {})
  };

  const typeMap = {
    'new-job': 'newJobPostings',
    'new-service-request': 'newServiceRequests',
    'new-event': 'newEvents',
    'message': 'messageReceived',
    'profile-view': 'profileViewed',
    'forum-update': 'forumTopics'
  };

  const category = typeMap[type] || 'messageReceived';
  const canNotify = !!tierLimits?.canReceiveNotifications;
  const shouldEmail = canNotify && preferences[category]?.email;
  const shouldSms = canNotify && preferences[category]?.sms && !!profile.phone;

  // Store in-app notification
  const { data: notification, error: insertError } = await supabaseAdmin
    .from('notifications')
    .insert({
      user_id: userId,
      type,
      title,
      message: body,
      link,
      is_read: false,
      email_sent: false,
      sms_sent: false
    })
    .select()
    .single();

  if (insertError) {
    console.error('Failed to insert notification:', insertError);
  }

  // Send email
  if (shouldEmail && profile.email) {
    const html = notificationEmailTemplate(title, body, link);
    await sendEmail(profile.email, title, html);
    if (notification) {
      await supabaseAdmin.from('notifications').update({ email_sent: true }).eq('id', notification.id);
    }
  }

  // SMS via Twilio when configured
  if (shouldSms && profile.phone) {
    const smsSent = await sendSms(profile.phone, `${title}: ${body}`);
    if (!smsSent) {
      console.log('SMS not sent (Twilio not configured) to', profile.phone);
    }
    if (notification && smsSent) {
      await supabaseAdmin.from('notifications').update({ sms_sent: true }).eq('id', notification.id);
    }
  }

  return { sent: !!(shouldEmail || shouldSms) || !!notification };
};

// ─── Generic User Notification Endpoint ────────────────────────────────────
// Sends email/SMS notifications to paid users based on their preferences
app.post('/api/send-notification', async (req, res) => {
  try {
    const { userId, type, title, body, link } = req.body;

    if (!userId || !type || !title || !body) {
      return res.status(400).json({ error: 'Missing required fields: userId, type, title, body' });
    }

    if (!supabaseAdmin) {
      return res.status(503).json({ error: 'Supabase admin client not configured' });
    }

    const result = await deliverNotification({ userId, type, title, body, link });
    if (result.reason === 'user-not-found') {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ success: true, sent: result.sent });
  } catch (error) {
    console.error('Send notification error:', error);
    res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
});

function getTierLimitsForProfile(tier) {
  const tiers = {
    'professional-basic': { canReceiveNotifications: false },
    'professional-free': { canReceiveNotifications: false },
    'professional-pro': { canReceiveNotifications: true },
    'business-free': { canReceiveNotifications: false },
    'business-pro': { canReceiveNotifications: true },
    'business-enterprise': { canReceiveNotifications: true },
    'business-multi': { canReceiveNotifications: true },
    'agency-free': { canReceiveNotifications: false },
    'agency-basic': { canReceiveNotifications: true },
    'agency-hiring': { canReceiveNotifications: true },
    'agency-pro': { canReceiveNotifications: true },
    'estates-free': { canReceiveNotifications: false },
    'estates-basic': { canReceiveNotifications: true },
    'estates-hiring': { canReceiveNotifications: true },
    'estates-pro': { canReceiveNotifications: true }
  };
  return tiers[tier] || { canReceiveNotifications: false };
}

function notificationEmailTemplate(title, body, link) {
  const linkHtml = link ? `<a href="${link}" style="display:inline-block; background:#A89F91; color:#ffffff; text-decoration:none; padding:14px 24px; border-radius:12px; margin-top:16px;">View in App</a>` : '';
  return `
  <div style="font-family: Georgia, serif; background:#f8f4ee; padding:32px;">
    <div style="max-width:640px; margin:0 auto; background:#ffffff; border:1px solid #e8dfd4; border-radius:24px; padding:40px;">
      <p style="text-transform:uppercase; letter-spacing:0.18em; font-size:12px; color:#8A8279; margin:0 0 20px;">Summerland Estates</p>
      <h1 style="font-size:28px; line-height:1.2; color:#1f1f1f; margin:0 0 16px;">${title}</h1>
      <p style="font-size:16px; line-height:1.7; color:#4b4b4b; margin:0 0 24px;">${body}</p>
      ${linkHtml}
    </div>
  </div>
  `;
}

// ─── Notify Matching Users of New Job ─────────────────────────────────────
// Finds paid users whose profile matches the job and sends notifications
// ─── Radius-based geocoding helpers ────────────────────────────────────────
const geocodeCache = new Map();

const geocodeLocation = async (address) => {
  if (!address) return null;
  const key = address.trim().toLowerCase();
  if (geocodeCache.has(key)) return geocodeCache.get(key);

  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${GOOGLE_PLACES_API_KEY}`;
    const response = await fetch(url);
    const data = await response.json();
    const loc = data?.results?.[0]?.geometry?.location || null;
    geocodeCache.set(key, loc);
    return loc;
  } catch {
    geocodeCache.set(key, null);
    return null;
  }
};

const haversineMiles = (a, b) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

app.post('/api/notify-job-matches', async (req, res) => {
  try {
    const {
      jobId,
      serviceId,
      eventId,
      itemType = 'job',
      jobTitle,
      jobDescription,
      jobCategory,
      location,
      radiusMiles = 50,
    } = req.body;

    const itemId = jobId || serviceId || eventId;

    if (!itemId || !jobTitle) {
      return res.status(400).json({ error: 'Missing required fields: jobId/serviceId, jobTitle' });
    }

    if (!supabaseAdmin) {
      return res.status(503).json({ error: 'Supabase admin client not configured' });
    }

    const jobText = `${jobTitle} ${jobCategory || ''} ${jobDescription || ''} ${location || ''}`.toLowerCase();
    const jobKeywords = jobText.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 3);

    const { data: profiles, error } = await supabaseAdmin
      .from('profiles')
      .select('id, email, phone, location, bio, role, tier, notification_preferences')
      .neq('id', req.body.userId || '');

    if (error) throw error;

    // Geocode the posted location once; profile locations are geocoded lazily.
    const jobCoords = location ? await geocodeLocation(location) : null;

    const sent = [];
    for (const p of (profiles || [])) {
      const resumeText = `${p.bio || ''} ${p.role || ''} ${p.location || ''}`.toLowerCase();
      const keywordMatch = jobKeywords.some(k => resumeText.includes(k)) ||
        (p.location && location && location.toLowerCase().includes(p.location.toLowerCase()));

      // Radius check: if the job location geocoded, only notify profiles
      // within the radius (or whose location text matches directly).
      let withinRadius = false;
      if (jobCoords && p.location) {
        if (location && p.location.toLowerCase().includes(location.toLowerCase().split(',')[0])) {
          withinRadius = true;
        } else {
          const profileCoords = await geocodeLocation(p.location);
          if (profileCoords && haversineMiles(jobCoords, profileCoords) <= radiusMiles) {
            withinRadius = true;
          }
        }
      } else if (!jobCoords) {
        // Geocoding unavailable — fall back to keyword/text matching only
        withinRadius = false;
      }

      // Notify every user within the radius. When geocoding is unavailable
      // (no Google Maps key), fall back to keyword/location text matching.
      const matches = jobCoords ? (withinRadius || keywordMatch) : keywordMatch;

      if (matches) {
        const isService = itemType === 'service';
        const isEvent = itemType === 'event';
        try {
          const result = await deliverNotification({
            userId: p.id,
            type: isEvent ? 'new-event' : isService ? 'new-service-request' : 'new-job',
            title: isEvent
              ? `New event near you: ${jobTitle}`
              : isService
                ? `New service request near you: ${jobTitle}`
                : `New job matches your resume: ${jobTitle}`,
            body: isEvent
              ? `A new event (${jobTitle}) in ${location || 'your area'} was just announced${jobCoords ? ` — within ${radiusMiles} miles of you` : ''}.`
              : isService
                ? `A new service request (${jobTitle}) in ${location || 'your area'} was posted${jobCoords ? ` within ${radiusMiles} miles of you` : ''}.`
                : `A new ${jobTitle} position in ${location || 'your area'} looks like a great fit for your profile.`,
            link: `${APP_URL}/${isEvent ? 'event' : isService ? 'service-request' : 'job'}/${itemId}`
          });
          if (result.sent) sent.push(p.id);
        } catch (notifErr) {
          console.error(`Notification to ${p.id} failed:`, notifErr.message);
        }
      }
    }

    res.json({ success: true, matchedUsers: sent.length, sentTo: sent, radiusMiles, geocoded: !!jobCoords });
  } catch (error) {
    console.error('Notify job matches error:', error);
    res.status(500).json({ error: error.message || 'Failed to notify matches' });
  }
});

const SITEMAP_BASE_URL = 'https://summerlandestates.com';
const sitemapStaticRoutes = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  { path: '/search', priority: '0.9', changefreq: 'daily' },
  { path: '/add-listing', priority: '0.8', changefreq: 'monthly' },
  { path: '/open-roles', priority: '0.8', changefreq: 'daily' },
  { path: '/service-requests', priority: '0.8', changefreq: 'daily' },
  { path: '/advertisements', priority: '0.8', changefreq: 'weekly' },
  { path: '/collective', priority: '0.8', changefreq: 'weekly' },
  { path: '/events', priority: '0.7', changefreq: 'weekly' },
  { path: '/news', priority: '0.7', changefreq: 'weekly' },
  { path: '/services', priority: '0.8', changefreq: 'weekly' },
  { path: '/how-it-works', priority: '0.7', changefreq: 'monthly' },
  { path: '/pricing', priority: '0.8', changefreq: 'monthly' },
  { path: '/about', priority: '0.7', changefreq: 'monthly' },
  { path: '/contact', priority: '0.7', changefreq: 'monthly' },
  { path: '/faqs', priority: '0.7', changefreq: 'monthly' },
  { path: '/recognition', priority: '0.6', changefreq: 'monthly' },
  { path: '/privacy', priority: '0.6', changefreq: 'monthly' },
  { path: '/terms', priority: '0.6', changefreq: 'monthly' },
  { path: '/sponsorship', priority: '0.6', changefreq: 'monthly' },
  { path: '/post-job', priority: '0.6', changefreq: 'monthly' },
];

function formatSitemapDate(dateString) {
  const date = dateString ? new Date(dateString) : new Date();
  return date.toISOString().split('T')[0];
}

function buildSitemapUrlNode(loc, lastmod, changefreq, priority) {
  return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
}

async function generateSitemapXml() {
  let profileUrls = [];
  let contentPageUrls = [];
  let jobUrls = [];
  let eventUrls = [];
  let serviceRequestUrls = [];
  let articleUrls = [];

  if (supabaseReadClient) {
    const { data, error } = await supabaseReadClient
      .from('listings')
      .select('slug, updated_at')
      .eq('approved', true)
      .not('slug', 'is', null)
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('Could not fetch listings for sitemap:', error.message);
    } else if (data?.length) {
      profileUrls = data.map((listing) => ({
        path: `/profile/${listing.slug || listing.id}`,
        lastmod: listing.updated_at,
        changefreq: 'weekly',
        priority: '0.6',
      }));
    }

    const { data: contentPages, error: contentError } = await supabaseReadClient
      .from('site_content_pages')
      .select('slug, updated_at')
      .eq('is_published', true);

    if (contentError) {
      if (contentError.code !== '42P01') {
        console.error('Could not fetch content pages for sitemap:', contentError.message);
      }
    } else if (contentPages?.length) {
      contentPageUrls = contentPages
        .filter((page) => page.slug && page.slug !== 'privacy' && page.slug !== 'terms')
        .map((page) => ({
          path: `/pages/${page.slug}`,
          lastmod: page.updated_at,
          changefreq: 'monthly',
          priority: '0.5',
        }));
    }

    const dynamicSources = [
      {
        table: 'job_postings',
        select: 'id, updated_at',
        filter: (q) => q.eq('status', 'active'),
        toUrl: (row) => `/job/${row.id}`,
        changefreq: 'daily',
        priority: '0.7',
      },
      {
        table: 'events',
        select: 'id, updated_at',
        filter: (q) => q.in('status', ['approved', 'published']),
        toUrl: (row) => `/event/${row.id}`,
        changefreq: 'weekly',
        priority: '0.6',
      },
      {
        table: 'service_requests',
        select: 'id, created_at',
        filter: (q) => q.eq('status', 'open'),
        toUrl: (row) => `/service-request/${row.id}`,
        changefreq: 'daily',
        priority: '0.6',
      },
      {
        table: 'articles',
        select: 'slug, updated_at',
        filter: (q) => q.eq('status', 'published'),
        toUrl: (row) => `/articles/${row.slug || row.id}`,
        changefreq: 'weekly',
        priority: '0.6',
      },
    ];

    const collected = { job_postings: [], events: [], service_requests: [], articles: [] };
    for (const source of dynamicSources) {
      const { data: rows, error: sourceError } = await source.filter(
        supabaseReadClient.from(source.table).select(source.select)
      );
      if (sourceError) {
        if (sourceError.code !== '42P01') {
          console.error(`Could not fetch ${source.table} for sitemap:`, sourceError.message);
        }
        continue;
      }
      collected[source.table] = (rows || []).map((row) => ({
        path: source.toUrl(row),
        lastmod: row.updated_at || row.created_at,
        changefreq: source.changefreq,
        priority: source.priority,
      }));
    }
    jobUrls = collected.job_postings;
    eventUrls = collected.events;
    serviceRequestUrls = collected.service_requests;
    articleUrls = collected.articles;
  }

  const today = formatSitemapDate();
  const allUrls = [
    ...sitemapStaticRoutes.map((route) => ({ ...route, lastmod: today })),
    ...profileUrls,
    ...jobUrls,
    ...eventUrls,
    ...serviceRequestUrls,
    ...articleUrls,
    ...contentPageUrls,
  ];

  const urlNodes = allUrls.map((route) =>
    buildSitemapUrlNode(
      `${SITEMAP_BASE_URL}${route.path}`,
      formatSitemapDate(route.lastmod),
      route.changefreq,
      route.priority
    )
  );

  return `<?xml version="1.0" encoding="UTF-8"?>\n<?xml-stylesheet type="text/xsl" href="/sitemap.xsl"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlNodes.join('\n')}\n</urlset>\n`;
}

app.get('/sitemap.xml', async (req, res) => {
  try {
    const xml = await generateSitemapXml();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(xml);
  } catch (error) {
    console.error('Sitemap generation error:', error);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Could not generate sitemap</error>');
  }
});

// Only start the HTTP listener in local dev; Vercel invokes the app directly
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`✅ API server running on http://localhost:${PORT}`);
  });
}

export default app;
