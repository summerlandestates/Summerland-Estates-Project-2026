import type { FilterState, Listing } from '@/types';
import { mapListingFromRow } from '@/utils/listings';

export interface DirectoryPage {
  items: Listing[];
  total: number;
  page: number;
  pageSize: number;
}

// Server-side directory query — the listings table holds 60k+ rows, so all
// filtering/pagination happens in Postgres via /api/directory instead of
// downloading the table and filtering in the browser.
export async function fetchDirectoryPage(
  filters: FilterState,
  page: number,
  pageSize = 20,
  sort?: string
): Promise<DirectoryPage> {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('pageSize', String(pageSize));
  if (sort && sort !== 'newest') params.set('sort', sort);

  const q = (filters.searchQuery || '').trim();
  if (q) params.set('q', q);
  if (filters.category && filters.category !== 'all') params.set('category', filters.category);
  if (filters.location) params.set('location', filters.location);
  if (filters.availableNow) params.set('availableNow', 'true');
  if (filters.verifiedOnly) params.set('verifiedOnly', 'true');
  if (filters.profileStatus && filters.profileStatus !== 'all') params.set('profileStatus', filters.profileStatus);

  const titles = filters.titles?.length
    ? filters.titles
    : filters.title && filters.title !== 'all'
      ? [filters.title]
      : [];
  if (titles.length) params.set('titles', titles.join(','));

  if (filters.language && filters.language !== 'all') params.set('language', filters.language);
  if (filters.yearsExperience && filters.yearsExperience !== 'all') params.set('yearsExperience', filters.yearsExperience);
  if (filters.willingDrugTest) params.set('willingDrugTest', 'true');
  if (filters.hasCar) params.set('hasCar', 'true');
  if (filters.certifications?.length) params.set('certifications', filters.certifications.join(','));
  if (filters.comfortWith?.length) params.set('comfortWith', filters.comfortWith.join(','));

  const res = await fetch(`/api/directory?${params.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Directory request failed (${res.status})`);
  }
  const data = await res.json();
  return {
    items: (data.items || []).map((row: any, i: number) => mapListingFromRow(row, i)),
    total: data.total ?? 0,
    page: data.page ?? page,
    pageSize: data.pageSize ?? pageSize,
  };
}
