Summerland Estates: new profile import (26,039), profile fixes, and two new builds

Hi Ubaid,

I am putting everything new for Summerland Estates into one email so
nothing gets lost. The full brief is attached as a PDF
(ubaid-package-2026-11-30.pdf). Nothing in here has been sent before.

Attached:

1. Four new import files, 26,039 new profiles in total. All seeding
only, every row marked do not email, same format as the last batch.
   - candidates-expansion-3.csv: 10,319 rows (events and estate core
services, all 50 states plus DC)
   - candidates-expansion-4.csv: 10,391 rows (driving, photo and video)
   - candidates-expansion-5.csv: 4,543 rows (holiday services and home tech)
   - candidates-expansion-6.csv: 786 rows (gap categories like towing,
tree service, pond care)
2. ubaid-package-2026-11-30.pdf, the full brief.
3. The profile design mockup we chose, in three forms so you can open
it however is easiest: summerland-profile-design.html (open in any
browser), summerland-profile-design.pdf (same mockup as a PDF), and
summerland-profile-design.png (a screenshot). Please build the profile
pages to match this mockup: the photo on the left with all the details
below it, and the About on the right. It also shows the Unclaimed
Account header and the owner claim and delete system.

The work, in priority order:

1. Import the new profiles, and create every one of them as an
Unclaimed Account (see below).
2. Fix the missing profiles bug. People who sign up on their own never
get a public profile. Two examples checked in the admin on Nov 28:
Carmel Gardens (gardensofcarmel@gmail.com, Mooresville NC, joined Oct
27) and OurCheff (contact@ourcheff.com, Tampa FL, joined Nov 18). Both
are approved, active Business accounts and neither has a public
profile. Please find why profile generation fails for self registered
accounts, fix it, and backfill the approved accounts that are missing
profiles.
3. One very simple profile layout for every account type: self
signups, claimed profiles, and imported listings all in the same
single template.
4. Homepage must list at least 20 profiles (it shows 4 now), and Find
Professionals must surface every profile. Right now all 1,000 listings
are classified "Service Providers" and the Professionals and Agencies
filters return 0.
5. The rest of the audit fix list is in the PDF, in order: search and
filter fixes, job description truncation, duplicate articles and
events, unsupported numbers on the About and Advertisements pages,
footer and 404 fixes, and a much shorter signup form.

Unclaimed profiles and owner delete (important):

- Every imported profile must visibly say "Unclaimed Account" at the
top, with Claim this profile and Remove this profile buttons, plus a
small "Unclaimed" tag on directory cards.
- An owner must be able to remove their own unclaimed profile without
creating an account first: they enter the email or phone on file, get
a verification link (expires in 24 hours), and can claim, edit, or
delete from there.
- Deletion hides the profile right away, erases it within 30 days, can
be undone for 7 days, and puts the name and email on a permanent Do
Not Import list so it never comes back in a future import.

Signup-gated jobs (after the profile fix and the short signup form):

- Job listings stay public and browsable for Google (title, location,
pay, short summary). The full description and the Apply action require
a free account, with a short signup (name, category, location, email,
password) and the member landing back on the same job after signup.
- Please also add an admin "Members-only" flag on jobs that hides even
the summary until sign in, and track daily signups and how many came
from a job page.

Two things are still my decision, so please do not build them yet: the
Community Wall (I still need to decide members only vs public read)
and whether we run one more import wave for second tier cities. Both
are noted at the end of the PDF.

Thank you. Happy to walk through any of it.

