// Mass import of unclaimed directory profiles (profile-import spec).
// Usage: node scripts/import-profiles.js [file.csv ...]  (defaults to the two round-1 files)
// Requires .env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const SUPA = process.env.VITE_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BATCH = 400;
const FILES = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['profile-import/individuals-import.csv', 'profile-import/companies-import.csv'];

if (!SUPA || !KEY) { console.error('Missing SUPABASE env vars'); process.exit(1); }

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

// ---- CSV parsing (quoted fields, commas inside quotes) ----
function parseCSV(text) {
  const rows = []; let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      row.push(field); field = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = [];
      if (ch === '\r') i++;
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}

const norm = (s) => (s || '').trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ');
const domain = (u) => {
  if (!u) return '';
  try { return new URL(u.startsWith('http') ? u : 'https://' + u).hostname.replace(/^www\./, '').toLowerCase(); }
  catch { return ''; }
};
const slugify = (s, i) =>
  norm(s).replace(/ /g, '-').slice(0, 60) + '-' + i;

async function api(method, resource, body) {
  const res = await fetch(`${SUPA}/rest/v1/${resource}`, {
    method, headers: { ...headers, Prefer: method === 'POST' ? 'return=minimal' : 'count=exact' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text, range: res.headers.get('content-range') };
}

// ---- Load existing keys for dedupe (paged) ----
async function loadExisting() {
  const names = new Set(), emails = new Set(), domains = new Set(), suppressions = new Set();
  let from = 0;
  for (;;) {
    const r = await fetch(
      `${SUPA}/rest/v1/listings?select=name,city,state,business_email,business_website,location&limit=1000&offset=${from}`,
      { headers });
    const data = await r.json();
    if (!Array.isArray(data) || data.length === 0) break;
    for (const l of data) {
      if (l.name) names.add(`${norm(l.name)}|${norm(l.city || '')}|${norm(l.state || '')}`);
      const em = (l.business_email || '').trim().toLowerCase();
      if (em) emails.add(em);
      const d = domain(l.business_website);
      if (d) domains.add(`${d}|${norm(l.city || '')}`);
      // also index legacy rows (location only, no city/state split)
      if (!l.city && l.location) names.add(`${norm(l.name)}|${norm(l.location)}`);
    }
    from += data.length;
    if (data.length < 1000) break;
  }
  const sup = await fetch(`${SUPA}/rest/v1/import_suppressions?select=business_name,domain,city,state&limit=10000`, { headers });
  const supRows = sup.ok ? await sup.json() : [];
  for (const s of (Array.isArray(supRows) ? supRows : [])) {
    suppressions.add(`${norm(s.business_name)}|${norm(s.city)}|${norm(s.state)}`);
    if (s.domain) suppressions.add(`${s.domain.toLowerCase()}|${norm(s.city)}`);
  }
  return { names, emails, domains, suppressions };
}

async function main() {
  console.log('Loading existing profiles for dedupe...');
  const ex = await loadExisting();
  console.log(`Existing keys: ${ex.names.size} names, ${ex.emails.size} emails, ${ex.domains.size} domains, ${ex.suppressions.size} suppressions`);

  const rows = [];
  for (const file of FILES) {
    // Filename hints type; mixed files (e.g. candidates-expansion-*.csv) get a
    // per-row heuristic: business suffixes/keywords → company, else individual.
    const isCompany = /companies/i.test(file);
    const isIndividual = /individuals/i.test(file);
    const companyRe = /\b(llc|inc|corp|company|co\.|group|studio|services|enterprises|holdings|agency|associates|partners|team|crew|collective|solutions|systems|works|boutique|events?|provisions?)\b/i;
    const csv = parseCSV(fs.readFileSync(file, 'utf-8'));
    const hdr = csv[0].map((h) => h.trim());
    for (let i = 1; i < csv.length; i++) {
      const r = {}; hdr.forEach((h, j) => r[h] = csv[i][j] || '');
      r._type = isCompany ? 'company' : isIndividual ? 'individual'
        : companyRe.test(r.business_or_name || '') ? 'company' : 'individual';
      r._file = `${file}#${i}`;
      rows.push(r);
    }
  }
  console.log(`Parsed ${rows.length} rows`);

  let imported = 0, skipped = 0; const errors = []; const batch = [];
  let seq = Date.now() % 100000;

  const flush = async () => {
    if (!batch.length) return;
    const res = await api('POST', 'listings', batch.splice(0));
    if (res.ok) { imported += res.text ? batch.length : 0; return; }
    // retry row-by-row on batch failure
    // (batch was cleared already — re-run using the failed rows is complex; count errors)
    errors.push({ batch: true, error: res.text.slice(0, 300) });
  };

  for (const r of rows) {
    const name = (r.business_or_name || '').trim();
    const city = (r.city || '').trim(), state = (r.state || '').trim();
    const email = (r.email || '').trim().toLowerCase();
    const d = domain(r.website);
    if (!name || !city || !state) { errors.push({ row: r._file, reason: 'missing name/city/state' }); continue; }

    const nameKey = `${norm(name)}|${norm(city)}|${norm(state)}`;
    const domKey = d ? `${d}|${norm(city)}` : '';
    if (ex.names.has(nameKey) || (email && ex.emails.has(email)) || (domKey && ex.domains.has(domKey)) ||
        ex.suppressions.has(nameKey) || (domKey && ex.suppressions.has(domKey))) {
      skipped++;
      ex.names.add(nameKey); if (email) ex.emails.add(email); if (domKey) ex.domains.add(domKey);
      continue;
    }
    ex.names.add(nameKey); if (email) ex.emails.add(email); if (domKey) ex.domains.add(domKey);

    batch.push({
      user_id: null,
      name,
      contact_name: r.contact_name || null,
      role: r.category || 'Member',
      category: r._type === 'company' ? 'Business' : 'Staff',
      location: `${city}, ${state}`,
      city, state,
      business_website: r.website || null,
      business_phone: r.phone || null,
      business_email: email || null,
      account_type: r._type === 'company' ? 'professional' : 'professional',
      approved: true,
      claimed: false,
      do_not_email: (r.do_not_email || '').toUpperCase() === 'YES',
      import_source: r.source || null,
      source_url: r.source_url || null,
      imported_at: new Date().toISOString(),
      slug: `${slugify(name, seq++)}-${Math.random().toString(36).slice(2, 7)}`,
    });
    if (batch.length >= BATCH) {
      const n = batch.length;
      const res = await api('POST', 'listings', batch.splice(0));
      if (res.ok) imported += n;
      else errors.push({ reason: 'batch insert failed', detail: res.text.slice(0, 300) });
      if ((imported + skipped + errors.length) % 4000 < BATCH) console.log(`  progress: ${imported} imported / ${skipped} skipped / ${errors.length} errors`);
    }
  }
  if (batch.length) {
    const n = batch.length;
    const res = await api('POST', 'listings', batch.splice(0));
    if (res.ok) imported += n; else errors.push({ reason: 'batch insert failed', detail: res.text.slice(0, 300) });
  }

  console.log(`\nDONE — imported: ${imported}, skipped (duplicates/suppressed): ${skipped}, errors: ${errors.length}`);
  if (errors.length) {
    fs.writeFileSync('profile-import/import-errors.json', JSON.stringify(errors.slice(0, 200), null, 2));
    console.log('First errors saved to profile-import/import-errors.json');
    errors.slice(0, 5).forEach((e) => console.log('  ', JSON.stringify(e).slice(0, 250)));
  }
}
main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
