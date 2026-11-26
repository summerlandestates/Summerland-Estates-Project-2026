# Summerland Estates — Mass Import Notes (prepared 2026-11-23)

Files in this folder:

| File | Rows (excluding header) | Contents |
|---|---|---|
| `individuals-import.csv` | **18,186** | Individual / service-pro profiles |
| `companies-import.csv` | **18,370** | Company profiles (5,552 from the 2026-11-18 base list + 12,818 new) |
| **Total** | **36,556** | |

Schema (same as the build): `business_or_name, contact_name, category, email, phone, city, state, website, source, source_url, do_not_email`.

Coverage in the import files: individuals — 5,483 with email, 6,252 with phone, 2,085 with website, 79 categories, all 50 states + DC. Companies — 2,084 with email, 12,885 with phone, 13,047 with website, 193 categories, all 50 states + DC.

## How the files were built

- Sources: the 2026-11-18 base list (`summerland-import-2026-11-18/candidates.csv`, 5,565 rows, all companies) plus the 2026-11-22 expansion build (Tranches 1–40, `summerland-import-2026-11-22/candidates-expansion.csv`, 31,004 rows).
- The expansion file does not carry an individual/company flag (in the build, that split lives in the tranche filenames), so the build's own merge (`merge.py`) was re-run with its exact dedupe rules to recover the split. The reproduced kept-set matches `candidates-expansion.csv` row-for-row, and the merge drop counts reproduce exactly: 1,376 name+city duplicates, 130 website-domain+city duplicates, 47 email duplicates, 152 incomplete rows (missing name, city, state, or source URL).
- Dedupe keys (same as `merge.py`): normalized name + city + state; email address when present; website domain + city + state when present (multi-city brands are kept once per city). Expansion rows were deduped against the base list and against each other.
- One difference from the build's headline count (36,569): the base list itself contains **13 internal duplicates** under the same keys (same name+city+state, email, or domain+city as another base row). Those 13 were dropped here, so the base contributes 5,552 rows and the import total is **36,556**. No other rows were dropped.
- `do_not_email = YES` on 100% of rows in both files. These are directory-seeded, unclaimed profiles — the flag must be preserved on import and no email may ever be sent to these addresses.

## QA flags — carried honestly, rows kept unless noted

1. **Private chef vs personal chef labels overlap.** In the final files: "private chefs" 696 rows, "personal chefs" 82 rows, plus 7 rows carrying a combined "private chefs and personal chefs" label. The build's label audit (Tranche 16, `label-audit.md` in the build folder) found the two labels were applied interchangeably across tranches to the same kinds of listings, so the split between the two categories is approximate and the counts do not reliably measure two distinct services. No labels were renamed for this import; a decision is still open between treating them as one bucket or keeping the approximate split. The same audit lists smaller near-duplicate label pairs (e.g., "housekeeping" vs "housekeeping/cleaning", "event planners" vs "event planning", "property watch" vs "home watch service") — all left exactly as collected.
2. **Two placeholder (555-exchange) phone numbers blanked.** Flower Wall Co (Miami, FL) had +1 305-555-4446 and Houston Pest Care Team (Houston, TX) had +1 713-555-0142. Both are 555-exchange numbers, which are not real contact numbers; the phone field was blanked on those two rows in `companies-import.csv`. The rows themselves are kept. (Note: the Flower Wall Co row's website is an Australian domain, flowerwallco.com.au, exactly as published in its source listing — worth a look if that profile is ever featured.)
3. **Listing-only rows were never fully site-verified.** 4,642 rows in the import files (4,639 companies, 3 individuals) are sourced from Places listings (the `source` field contains "Places"). These rows were collected from complete directory listings without opening the business's own website, so their phone, website, and city details have not been confirmed against the business's own site. A sample spot-check of one listing-only file during the build (t177) found most rows verifiable but also a phone mismatch and some dead or hijacked domains, so this class should be treated as lower-confidence until spot-checked. They are flagged here, not hidden or dropped.
4. **Carlstedt's Wholesale Florist — conflicting assessments, reconcile before featuring.** Two rows are in `companies-import.csv` under "florist": Jacksonville, FL and Savannah, GA, both Places-listing sourced. During the build, one leg filed the Savannah, GA location as a listing-only row with its site unreachable, while another leg independently rejected a Savannah Carlstedt's as a wholesale business rather than a retail/service vendor. The rows are kept as collected, but the Savannah row in particular should be reconciled before the profile is featured or promoted.
5. **Catering Unlimited Inc (Charleston, WV) — possible dissolved entity.** One row in `companies-import.csv` (category "catering", phone 304-344-5057), sourced from a ypages.us directory entry rather than the business's own site. A West Virginia Secretary of State result shows a 2020 voluntary dissolution for a "Catering Unlimited, Inc." — possibly the same entity — and the related Zando's Catering Unlimited website no longer resolves. Kept in the file, but flagged: verify the business is still operating before the profile is featured or promoted.

## Not in these files

- Roughly 3,431 profiles toward the original 40,000 goal were never collected (the build stopped at 36,569 before this dedupe pass). The remaining supply sits mostly in sources that need a live browser (rendered directories, search portals, JS-gated rosters) and in a pool of ~137 found-but-unopened candidates recorded in the build's `pool-notes.md`.
- Some source rosters are dated (e.g., a 2007 Alabama music-teachers list, a 2013–14 Mississippi arts roster, a November 2022 Massachusetts JP report). Individuals from those rosters are included as published; a small number may have moved or retired since.
