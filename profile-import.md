Hope you are doing well. Thank you for everything you have been
building for us - I really appreciate it. Here is the full round of
work for Summerland Estates: the big profile import, sign-in and
dashboard upgrades, a homepage rework, and a few fixes. The import is
the priority, then sign-in and the dashboard.

One quick note: we are also preparing a second batch of roughly 10,000
more profiles that will follow as a separate import once it is ready,
so please keep that in mind for the dedupe.

1. Mass import of profiles (two attached CSVs)

- individuals-import.csv - 18,186 rows
- companies-import.csv - 18,370 rows
- 36,556 profiles total

Please import these as unclaimed Summerland Estates profiles:

- Individuals file goes to individual / service-pro profiles.
Companies file goes to company profiles.
- Preserve these fields on every profile: name (business_or_name),
contact name where present, category, city, state, website, phone, and
email.
- These are directory-seeded profiles that the real people and
businesses can claim later. They are not emailed invitations - the
do_not_email column is YES on every row and must be respected: please
do not send any email to these addresses, and keep the flag stored on
the profile.
- Please dedupe against profiles already on the site (same name + city
+ state, same email, or same website domain + city) so nobody ends up
with two profiles.
- When it is done, please report back: how many imported, how many
skipped as duplicates, and any rows that errored and why.

A separate import-notes.md is attached with the full detail on how the
lists were built and a few data-quality flags to be aware of. Nothing
in there blocks the import - it is just so you know what is in the
data.

2. Sign-in: Google and LinkedIn, and make joining dead simple

- Please add "Continue with Google" and "Continue with LinkedIn"
sign-in / sign-up alongside the current email registration, on both
the join and login pages.
- Joining should take under a minute: social sign-in creates the
account and a basic profile in one flow, with the fewest possible
fields and steps. No long forms up front - let people fill in their
profile after they are in.
- Navigation should be just as simple for every kind of user
(professional, company/agency, family/principal): plain labels,
nothing buried more than one click from the main menu.

3. One dashboard for everything a user posts and receives

Everything a member does on the site should be visible and manageable
from their own dashboard:

- My Articles - articles they have posted, with edit/unpublish controls.
- My Jobs - jobs they have posted, with working
publish/unpublish/close controls (see the bug fix in section 8).
- My Applications - jobs they have applied to, with the status of each
application.
- Candidates - for employers: the people who applied to their jobs, in
one place, with the applicant's profile and contact path.
- Also in the same dashboard: their events, service requests, and
forum posts, so nothing a user creates lives somewhere they cannot
find it again.

4. Homepage rework

- Show all of the profiles on the homepage - the full directory
(searchable and filterable by category and city/state), not just a
featured few. With the import, this becomes tens of thousands of
profiles, so it needs fast search and pagination, but every profile
should be reachable from the homepage directory.
- Show the events and the articles on the homepage too - a visible
events section and a visible articles section, not hidden pages.
- Big, obvious action buttons on the homepage: Post Article, Post
Event, Post Service Request, and Post to the Forum - so a visitor can
start any of those in one click (sign-in prompt only when needed, then
straight into the form).
- Keep the three clear doors for our audiences: professionals looking
for work, companies/agencies hiring, and estate
owners/families/principals hiring for a role or a one-off. The "post a
one-off request" flow for principals (a private chef for one weekend,
a house manager for a month) should be as easy as posting a regular
job.

Design specifics for the homepage and search page:
- The three homepage hero buttons (Become a Provider, Find
Professionals, View Jobs & Service Requests) should be larger, with
larger font, and all the same green color - right now they are three
different colors (tan, white/outline, green). One consistent green for
all three.
- Update the logo at the bottom left of the site - it is outdated;
replace it with the current Summerland Estates logo.
- Category buttons on the search page: add a row of clickable category
buttons/tiles at the top of the search ("What can we help you with?")
page that people can tap to filter, the same way JusVox shows its
category strip (Court Reporters, Legal Videographers, Notaries, etc.
with icons). Summerland's categories should cover the full range of
services, for example: Music, Tutors, Event Planning, Housekeeping,
plus the existing ones (Private Chef, Estate Manager, Nanny, Personal
Assistant, and the rest of the service categories from the import
list). Tapping a category filters the profile results below it.

5. Unclaimed profiles: an easy "remove my listing" system for business owners

Many of the imported profiles belong to real businesses that never
signed up. The owner of a business must be able to delete their
listing easily - here is the system to build:

- Every unclaimed profile shows two owner options side by side: "Claim
this profile" and "Remove this listing."
- Clicking Remove starts a short verification (the owner proves it is
their business in one of three ways, easiest first):
  1. Email link - a one-click, signed removal link emailed to the
email address already shown on the profile (link expires in 48 hours).
One click on that link deletes the profile - no login and no account
creation required.
  2. Phone code - a verification code sent by text or automated call
to the phone number shown on the profile; entering the code deletes
the profile.
  3. Manual review - if neither matches (details changed since the
listing was created), a short form: business name, their name, work
email, and one proof document (business license, utility bill, or
storefront photo). Reviewed within 2 business days.
- Deletion is immediate and complete once verified - the profile, its
contact details, and its search result all come down. No retention
screens, no "are you sure" maze beyond one confirmation.
- The owner gets a confirmation email that the listing was removed.
- Every removed business goes onto a permanent do-not-import
suppression list (business name + website domain + city) that is
checked against all future imports, so a removed listing can never
come back in a later data import.
- Admin side: a removal-request queue showing pending manual reviews,
completed removals, and the suppression list, with a simple audit log
of who removed what and when.
- Anyone (not just the owner) can also use a small "Report an
inaccuracy" link on a profile to flag wrong details for review - that
flags the profile; it does not delete it.

6. Speed: the site must run and work quicker

Performance is a requirement, not a polish item - the site has to feel
fast with 36,000+ profiles on it:

- Page caching and a CDN for static assets; image compression and lazy
loading sitewide.
- Database indexing and optimized queries for the directory search,
jobs board, and homepage.
- Targets: Largest Contentful Paint under 2.5 seconds and green Core
Web Vitals scores on mobile for the homepage, search, profile, and job
pages.
- Please report the before/after PageSpeed scores for those four page
types when this round is done.

7. SEO: metadata, canonical tags, and schema so Google can rank the site

Please set up the full technical SEO foundation so the profiles, jobs,
articles, and events can rank for their content and keywords. The goal
is bigger than rankings alone: every single person's profile and every
page of the site must be easily found on Google AND on ChatGPT (and
the other AI search tools) when someone searches for that person, that
service, or that service in that city.

- Every profile and every page indexable: no profile, job, article,
event, or service-request page hidden behind a login, blocked by
robots, or marked noindex. Every profile gets its own clean, permanent
URL and is included in the sitemap, so a search for a person's or
business's name can land on their Summerland profile.
- Content readable by search engines and AI: pages must be fully
readable in the served HTML (server-rendered, not dependent on
JavaScript or a logged-in session to show the content). Each profile
page needs real, unique text - name, category/service, city and state,
about/services detail - not an empty shell, because both Google and AI
tools rank and cite pages with actual content.
- Let the AI crawlers in: robots.txt must explicitly ALLOW the AI
search crawlers (GPTBot, ChatGPT-User, OAI-SearchBot, PerplexityBot,
ClaudeBot, Google-Extended) everywhere the public content is - do not
block them. Add an llms.txt file at the site root describing what
Summerland Estates is, its main sections, and links to the key
directories, so AI tools can understand and cite the site correctly.

- Metadata: unique meta title and meta description templates for every
page type - profiles, jobs, articles, events, service requests,
category pages, and category + city pages (for example: "Private Chefs
in Miami, FL | Summerland Estates", "Estate Manager Jobs in Los
Angeles | Summerland Estates"). No duplicate titles or descriptions.
- Canonical tags on every page, self-referencing, with
filtered/sorted/paginated search URLs canonicalized back to the clean
page so filters do not create duplicate content.
- Schema (JSON-LD) throughout: Organization and WebSite (with
SearchAction) sitewide; LocalBusiness / ProfessionalService on company
profiles and Person on individual profiles; JobPosting on every job
(with datePosted, validThrough, employmentType, and baseSalary
wherever the posting has them - this is what gets jobs into Google for
Jobs); Article on articles; Event on events; BreadcrumbList on all
inner pages.
- Sitemaps: XML sitemaps for pages, profiles, jobs, articles, and
events that update automatically as content is added (the 36,556
imported profiles must all be in the profile sitemap); robots.txt
pointing to the sitemaps; please submit them in Google Search Console
and Bing Webmaster Tools.
- Keyword landing pages: build category + city landing pages for the
top services and metros (the homepage category buttons should link to
these), combining the directory listings and live jobs for that
service in that city, with a short written intro on each page so there
is real content to rank.
- Sharing tags: Open Graph and Twitter card tags with the correct
Summerland Estates logo and images on profiles, jobs, articles, and
events.
- Clean, readable URLs (no ID-only URLs where a name/city URL is
possible), descriptive image alt text, and internal linking between
related profiles, jobs, and articles.

8. Fixes and earlier items

- Job management bugs (seen live on Nov 23): in My Jobs, Unpublish
fails with "Failed to update job status," and changing a job's status
on the Edit page fails with "Failed to update job posting." Deleting
through Admin > Jobs works fine. Please fix both so employers can
unpublish and close their own postings. (Speed is covered in its own
section above.)
- Richer profile pages: show category/service, city and state, website
link, and a clear "Claim this profile" / contact path at a glance.
- Internships section: add Internships as its own section/category
(estate management trainees, private chef stages, household
internships), separate from regular jobs.
- Email alerts: a professional can subscribe to a category + city (or
a saved search) and get an email when a matching job is posted; a
profile owner can be notified about relevant new postings.

9. Turning Summerland into an app

Please also give me your recommendation and a quote for making
Summerland Estates available as an app:

- First, make the site installable as a progressive web app (PWA) -
"Add to Home Screen" on phones, app icon, full-screen, fast - so
members can use it like an app right away.
- Then your plan and price for iOS and Android store apps (the same
approach as the JusVox app, if that works here), including what you
would need from me for the Apple and Google developer accounts.

Thank you so much, Ubaid - please start with the import, then sign-in
and the dashboard. I am happy to answer questions on any of it, and I
really appreciate your work on this.



Following up on my email from earlier today - here is the second batch
of Summerland Estates profiles I mentioned, ready for import.

Attached:
- individuals-import-round2.csv - 1,714 rows
- companies-import-round2.csv - 8,587 rows
- 10,301 profiles total

Same handling as the first batch, please:

- Import as unclaimed profiles, preserving name, contact name where
present, category, city, state, website, phone, and email.
- The do_not_email column is YES on every row and must be respected -
no emails to these addresses, and please keep the flag stored on the
profile.
- Dedupe against everything already on the site, including the first
batch from today (same name + city + state, same email, or same
website domain + city).
- When it is done, please report back: how many imported, how many
skipped as duplicates, and any rows that errored and why.

One note on the split: the individuals file holds named professionals
from roster sources (certified dog trainers, music instructors, solo
performers) plus rows where the listing is under a person's own name;
everything else is in the companies file.

Thank you so much, Ubaid.