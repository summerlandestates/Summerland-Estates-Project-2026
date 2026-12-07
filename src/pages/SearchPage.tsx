import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';
import SEOHead from '../components/SEOHead';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import DirectoryGrid from '../components/DirectoryGrid';
import { Search, Grid, List, X, Users, ChevronDown } from 'lucide-react';
import { fetchDirectoryPage } from '../lib/directoryApi';
import { getBlockedIds } from '../components/BlockUserButton';
import { languages } from '../data/profileOptions';
import ServiceCategoryPicker from '../components/ServiceCategoryPicker';
import LocationAutocomplete from '../components/LocationAutocomplete';
import { parseSearchIntent, getServiceEmoji } from '../lib/searchIntent';
import type { Listing, FilterState, PricingTier } from '../types';

const SEARCH_EXAMPLES = [
  'What do you need help with?',
  'Find a private chef for a dinner party',
  'Housekeeper for a estate in Aspen',
  'Estate manager for a property in Miami',
  'Wedding planner for a summer event',
  'Security detail for a charity gala',
  'Nanny or newborn care specialist',
  'Event photographer for a holiday party',
];

const experienceOptions = [
  { value: '0-2', label: '0-2 years' },
  { value: '3-5', label: '3-5 years' },
  { value: '6-10', label: '6-10 years' },
  { value: '10+', label: '10+ years' },
];

const comfortWithOptions = [
  'Children',
  'Pets',
  'Large Events',
  'Travel',
  'Overnight',
  'Live-In',
];

const categoryOptions = [
  { value: 'all', label: 'All Categories' },
  { value: 'staff', label: 'Professionals' },
  { value: 'business', label: 'Service Providers' },
  { value: 'agency', label: 'Agencies' },
];

const sortOptions = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
];

// Pill dropdown for the top filter bar — opens a panel, closes on
// click-outside / Escape. Selections apply instantly.
function FilterDropdown({
  label,
  activeCount = 0,
  alignRight = false,
  widthClass = 'w-64',
  children,
}: {
  label: string;
  activeCount?: number;
  alignRight?: boolean;
  widthClass?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
          activeCount > 0
            ? 'border-[#A89F91] bg-[#A89F91]/10 text-foreground'
            : 'border-border bg-background text-foreground hover:border-[#A89F91]/60'
        }`}
      >
        {label}
        {activeCount > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#A89F91] px-1.5 text-xs text-white">
            {activeCount}
          </span>
        )}
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          className={`absolute z-40 mt-2 ${widthClass} rounded-xl border border-border bg-card p-4 shadow-xl ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// Small radio-style option row used inside single-select dropdowns.
function DropdownOption({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
        selected ? 'bg-[#A89F91]/15 font-medium text-foreground' : 'text-foreground hover:bg-muted'
      }`}
    >
      <span
        className={`h-3.5 w-3.5 rounded-full border-2 ${
          selected ? 'border-[#A89F91] bg-[#A89F91]' : 'border-muted-foreground/40'
        }`}
      />
      {children}
    </button>
  );
}

// Removable chip shown under the filter bar for each active filter.
function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#A89F91]/15 px-3 py-1 text-xs font-medium text-foreground">
      {label}
      <button
        type="button"
        onClick={onRemove}
        className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-[#A89F91]/30 hover:text-foreground"
        aria-label={`Remove ${label} filter`}
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

export default function SearchPage() {
  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') || '');
  const [listings, setListings] = useState<Listing[]>([]);
  const [total, setTotal] = useState(0);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortBy, setSortBy] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userTier, setUserTier] = useState<PricingTier | undefined>(undefined);
  const [isPublicView, setIsPublicView] = useState(true);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const itemsPerPage = 12;

  // Filter states
  const [filters, setFilters] = useState<FilterState>({
    searchQuery: '',
    category: 'all',
    location: '',
    availableNow: false,
    verifiedOnly: false,
    profileStatus: 'all',
    title: '',
    titles: [],
    serviceType: '',
    language: '',
    workAvailability: '',
    willingDrugTest: false,
    certifications: [],
    comfortWith: [],
    hasCar: false,
    yearsExperience: '',
    personalityType: '',
    cookingLevel: '',
  });

  useEffect(() => {
    window.scrollTo(0, 0);

    const loggedIn = localStorage.getItem('isLoggedIn') === 'true';
    setIsPublicView(!loggedIn);
    if (loggedIn) {
      const tier = localStorage.getItem('userTier') as PricingTier | undefined;
      setUserTier(tier);
    }

    const placeholderTimer = setInterval(
      () => setPlaceholderIndex((i) => (i + 1) % SEARCH_EXAMPLES.length),
      3500
    );
    return () => clearInterval(placeholderTimer);
  }, []);

  // Server-side search: filters + pagination run in Postgres via
  // /api/directory — the table holds 60k+ rows, so nothing is downloaded
  // wholesale anymore. Debounced so typing doesn't fire a request per key.
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        setError(null);
        const blocked = new Set(getBlockedIds());
        const merged: FilterState = { ...filters, searchQuery: searchQuery || filters.searchQuery };
        const res = await fetchDirectoryPage(merged, currentPage, itemsPerPage, sortBy);
        setListings(res.items.filter((l) => !blocked.has(l.id) && !blocked.has(l.slug)));
        setTotal(res.total);
      } catch (err: any) {
        console.error('Failed to load listings:', err);
        setError(err.message || 'Failed to load profiles');
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, searchQuery, currentPage, sortBy]);

  // Any change to the result set goes back to page 1 — otherwise picking a
  // filter while deep in pagination lands on an empty page.
  useEffect(() => {
    setCurrentPage(1);
  }, [filters, searchQuery, sortBy]);


  const clearFilters = () => {
    setFilters({
      searchQuery: '',
      category: 'all',
      location: '',
      availableNow: false,
      verifiedOnly: false,
      profileStatus: 'all',
      title: '',
      titles: [],
      serviceType: '',
      language: '',
      workAvailability: '',
      willingDrugTest: false,
      certifications: [],
      comfortWith: [],
      hasCar: false,
      yearsExperience: '',
      personalityType: '',
      cookingLevel: '',
    });
    setSearchQuery('');
  };

  const toggleCertification = (cert: string) => {
    setFilters(prev => ({
      ...prev,
      certifications: prev.certifications?.includes(cert)
        ? prev.certifications.filter(c => c !== cert)
        : [...(prev.certifications || []), cert]
    }));
  };

  const toggleComfortWith = (comfort: string) => {
    setFilters(prev => ({
      ...prev,
      comfortWith: prev.comfortWith?.includes(comfort)
        ? prev.comfortWith.filter(c => c !== comfort)
        : [...(prev.comfortWith || []), comfort]
    }));
  };

  const totalPages = Math.max(1, Math.ceil(total / itemsPerPage));
  const currentListings = listings;

  const activeFilterCount = [
    filters.category !== 'all',
    filters.location,
    (filters.titles?.length || 0) > 0,
    filters.availableNow,
    filters.verifiedOnly,
    filters.willingDrugTest,
    filters.hasCar,
    filters.language,
    filters.yearsExperience,
    (filters.certifications?.length || 0) > 0,
    (filters.comfortWith?.length || 0) > 0,
  ].filter(Boolean).length;

  return (
    <div className="min-h-screen bg-background page-transition">
      <SEOHead
        title="Find Estate Professionals - Summerland Estates"
        description="Search and connect with verified estate professionals including private chefs, housekeepers, estate managers, and luxury service providers."
        canonical="/search"
        ogImage="https://summerlandestates.com/images/home-banner.jpg"
        schema={{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'Find Estate Professionals',
          description: 'Search and connect with verified estate professionals.',
          url: 'https://summerlandestates.com/search',
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: currentListings.slice(0, 10).map((listing, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: listing.name,
              description: listing.bio || listing.role,
              url: `https://summerlandestates.com/profile/${listing.slug || listing.id}`,
            })),
          },
        }}
      />
      <NavBar currentPage="search" />
      
      <main className="pt-32 pb-16">
        <div className="container mx-auto px-8 max-w-7xl">
          {/* Header */}
          <div className="mb-8 text-center">
            <h1 className="text-5xl font-heading font-bold text-foreground mb-4">
              What can we help you with?
            </h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              Search services, professionals, or things you need done...
            </p>
          </div>

          {/* Search Bar */}
          <div className="mb-8">
            <div className="relative max-w-2xl mx-auto">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
              <Input
                placeholder={SEARCH_EXAMPLES[placeholderIndex]}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-12 pr-4 py-6 text-lg bg-background border-border rounded-xl"
              />
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setSearchQuery('')}
                >
                  <X className="w-4 h-4" />
                </Button>
              )}
            </div>

            {/* Recommended Services — derived from natural-language intent */}
            {searchQuery.trim().length > 2 && (() => {
              const intent = parseSearchIntent(searchQuery);
              const recommended = [...intent.matchedServices, ...intent.matchedTitles].slice(0, 6);
              if (recommended.length === 0) return null;
              return (
                <div className="max-w-2xl mx-auto mt-3">
                  <p className="text-xs font-medium text-muted-foreground mb-1.5">Recommended Services</p>
                  <div className="flex flex-wrap gap-1.5">
                    {recommended.map((service) => {
                      const active = filters.titles?.includes(service);
                      return (
                        <button
                          key={service}
                          type="button"
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              titles: active
                                ? (prev.titles || []).filter((t) => t !== service)
                                : [...(prev.titles || []), service],
                            }))
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                            active
                              ? 'bg-[#A89F91] text-white border-[#A89F91]'
                              : 'bg-background text-foreground border-border hover:border-[#A89F91]'
                          }`}
                        >
                          <span aria-hidden="true">{getServiceEmoji(service)}</span>
                          {service}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Top filter bar — pill dropdowns + sort + view toggle */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <FilterDropdown label="Category" activeCount={filters.category !== 'all' ? 1 : 0}>
              <div className="space-y-1">
                {categoryOptions.map((opt) => (
                  <DropdownOption
                    key={opt.value}
                    selected={filters.category === opt.value}
                    onSelect={() =>
                      setFilters((prev) => ({ ...prev, category: opt.value, title: '', titles: [] }))
                    }
                  >
                    {opt.label}
                  </DropdownOption>
                ))}
              </div>
            </FilterDropdown>

            {filters.category !== 'agency' && (
              <FilterDropdown label="Services" activeCount={filters.titles?.length || 0} widthClass="w-80">
                <ServiceCategoryPicker
                  selected={filters.titles || []}
                  onChange={(values) => setFilters((prev) => ({ ...prev, titles: values }))}
                  placeholder="All services — select one or more"
                />
              </FilterDropdown>
            )}

            <FilterDropdown label="Location" activeCount={filters.location ? 1 : 0} widthClass="w-72">
              <LocationAutocomplete
                placeholder="City, state, or ZIP..."
                value={filters.location || ''}
                onLocationSelect={(loc) =>
                  setFilters((prev) => ({
                    ...prev,
                    location: [loc.city, loc.state].filter(Boolean).join(', ') || loc.formattedAddress,
                  }))
                }
                onTextChange={(text) => setFilters((prev) => ({ ...prev, location: text }))}
              />
            </FilterDropdown>

            <FilterDropdown label="Experience" activeCount={filters.yearsExperience ? 1 : 0}>
              <div className="space-y-1">
                <DropdownOption
                  selected={!filters.yearsExperience}
                  onSelect={() => setFilters((prev) => ({ ...prev, yearsExperience: '' }))}
                >
                  Any Experience
                </DropdownOption>
                {experienceOptions.map((opt) => (
                  <DropdownOption
                    key={opt.value}
                    selected={filters.yearsExperience === opt.value}
                    onSelect={() => setFilters((prev) => ({ ...prev, yearsExperience: opt.value }))}
                  >
                    {opt.label}
                  </DropdownOption>
                ))}
              </div>
            </FilterDropdown>

            <FilterDropdown label="Language" activeCount={filters.language ? 1 : 0}>
              <div className="max-h-60 space-y-1 overflow-y-auto">
                <DropdownOption
                  selected={!filters.language}
                  onSelect={() => setFilters((prev) => ({ ...prev, language: '' }))}
                >
                  Any Language
                </DropdownOption>
                {languages.map((lang) => (
                  <DropdownOption
                    key={lang}
                    selected={filters.language === lang}
                    onSelect={() => setFilters((prev) => ({ ...prev, language: lang }))}
                  >
                    {lang}
                  </DropdownOption>
                ))}
              </div>
            </FilterDropdown>

            <FilterDropdown
              label="Certifications"
              activeCount={filters.certifications?.length || 0}
              alignRight
            >
              <div className="max-h-60 space-y-2 overflow-y-auto">
                {['CPR / AED', 'First Aid', 'Food Handler', 'ServSafe', 'Butler Certification', 'Newborn Care Specialist', 'CDL'].map((cert) => (
                  <div key={cert} className="flex items-center space-x-2">
                    <Checkbox
                      id={`cert-${cert}`}
                      checked={filters.certifications?.includes(cert)}
                      onCheckedChange={() => toggleCertification(cert)}
                    />
                    <Label htmlFor={`cert-${cert}`} className="text-sm cursor-pointer">{cert}</Label>
                  </div>
                ))}
              </div>
            </FilterDropdown>

            <FilterDropdown
              label="Comfort With"
              activeCount={filters.comfortWith?.length || 0}
              alignRight
            >
              <div className="space-y-2">
                {comfortWithOptions.map((comfort) => (
                  <div key={comfort} className="flex items-center space-x-2">
                    <Checkbox
                      id={`comfort-${comfort}`}
                      checked={filters.comfortWith?.includes(comfort)}
                      onCheckedChange={() => toggleComfortWith(comfort)}
                    />
                    <Label htmlFor={`comfort-${comfort}`} className="text-sm cursor-pointer">{comfort}</Label>
                  </div>
                ))}
              </div>
            </FilterDropdown>

            <FilterDropdown
              label="Requirements"
              activeCount={[filters.verifiedOnly, filters.willingDrugTest, filters.hasCar].filter(Boolean).length}
              alignRight
            >
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="verifiedOnly"
                    checked={filters.verifiedOnly}
                    onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, verifiedOnly: !!checked }))}
                  />
                  <Label htmlFor="verifiedOnly" className="text-sm cursor-pointer">Verified Only</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="willingDrugTest"
                    checked={filters.willingDrugTest}
                    onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, willingDrugTest: !!checked }))}
                  />
                  <Label htmlFor="willingDrugTest" className="text-sm cursor-pointer">Willing to Drug Test</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="hasCar"
                    checked={filters.hasCar}
                    onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasCar: !!checked }))}
                  />
                  <Label htmlFor="hasCar" className="text-sm cursor-pointer">Has Car &amp; Insurance</Label>
                </div>
              </div>
            </FilterDropdown>

            <div className="ml-auto flex flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">{total.toLocaleString()} results</span>
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-muted-foreground">Sort</span>
                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="h-9 w-36 bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sortOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex border border-border rounded-lg overflow-hidden">
                <Button
                  variant={viewMode === 'grid' ? 'default' : 'ghost'}
                  size="sm"
                  onClick={() => setViewMode('grid')}
                  className={viewMode === 'grid' ? 'bg-[#A89F91] text-white' : ''}
                >
                  <Grid className="w-4 h-4" />
                </Button>
                <Button
                  variant={viewMode === 'list' ? 'default' : 'ghost'}
                  size="sm"
                  onClick={() => setViewMode('list')}
                  className={viewMode === 'list' ? 'bg-[#A89F91] text-white' : ''}
                >
                  <List className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </div>

          {/* Active filter chips */}
          {activeFilterCount > 0 && (
            <div className="mb-6 flex flex-wrap items-center gap-2">
              {filters.category !== 'all' && (
                <FilterChip
                  label={categoryOptions.find((c) => c.value === filters.category)?.label || filters.category}
                  onRemove={() => setFilters((prev) => ({ ...prev, category: 'all' }))}
                />
              )}
              {(filters.titles || []).map((t) => (
                <FilterChip
                  key={`title-${t}`}
                  label={t}
                  onRemove={() =>
                    setFilters((prev) => ({ ...prev, titles: (prev.titles || []).filter((x) => x !== t) }))
                  }
                />
              ))}
              {filters.location && (
                <FilterChip label={filters.location} onRemove={() => setFilters((prev) => ({ ...prev, location: '' }))} />
              )}
              {filters.yearsExperience && (
                <FilterChip
                  label={experienceOptions.find((o) => o.value === filters.yearsExperience)?.label || filters.yearsExperience}
                  onRemove={() => setFilters((prev) => ({ ...prev, yearsExperience: '' }))}
                />
              )}
              {filters.language && (
                <FilterChip label={filters.language} onRemove={() => setFilters((prev) => ({ ...prev, language: '' }))} />
              )}
              {(filters.certifications || []).map((cert) => (
                <FilterChip key={`cert-${cert}`} label={cert} onRemove={() => toggleCertification(cert)} />
              ))}
              {(filters.comfortWith || []).map((c) => (
                <FilterChip key={`comfort-${c}`} label={c} onRemove={() => toggleComfortWith(c)} />
              ))}
              {filters.verifiedOnly && (
                <FilterChip label="Verified Only" onRemove={() => setFilters((prev) => ({ ...prev, verifiedOnly: false }))} />
              )}
              {filters.willingDrugTest && (
                <FilterChip label="Willing to Drug Test" onRemove={() => setFilters((prev) => ({ ...prev, willingDrugTest: false }))} />
              )}
              {filters.hasCar && (
                <FilterChip label="Has Car & Insurance" onRemove={() => setFilters((prev) => ({ ...prev, hasCar: false }))} />
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="text-muted-foreground hover:text-foreground"
              >
                Clear all
              </Button>
            </div>
          )}

          {/* Results — full width */}
          <div className="min-w-0">
              {loading ? (
                <div className={viewMode === 'grid' ? 'grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3' : 'space-y-4'}>
                  {Array.from({ length: itemsPerPage }).map((_, i) =>
                    viewMode === 'grid' ? (
                      <div key={i} className="animate-pulse rounded-2xl border border-border bg-card p-6">
                        <div className="mx-auto mb-4 h-24 w-24 rounded-full bg-muted" />
                        <div className="mx-auto mb-2 h-4 w-2/3 rounded bg-muted" />
                        <div className="mx-auto mb-5 h-3 w-1/2 rounded bg-muted" />
                        <div className="space-y-2">
                          <div className="h-3 rounded bg-muted" />
                          <div className="h-3 w-4/5 rounded bg-muted" />
                        </div>
                      </div>
                    ) : (
                      <div key={i} className="flex animate-pulse items-center gap-4 rounded-2xl border border-border bg-card p-5">
                        <div className="h-16 w-16 flex-shrink-0 rounded-full bg-muted" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 w-1/3 rounded bg-muted" />
                          <div className="h-3 w-1/2 rounded bg-muted" />
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : error ? (
                <Card className="p-12 text-center">
                  <Users className="w-16 h-16 mx-auto text-muted-foreground mb-4" />
                  <h3 className="text-xl font-heading font-semibold text-foreground mb-2">
                    Could not load profiles
                  </h3>
                  <p className="text-muted-foreground mb-4">{error}</p>
                </Card>
              ) : currentListings.length === 0 ? (
                <Card className="p-12 text-center">
                  <Users className="w-16 h-16 mx-auto text-muted-foreground mb-4" />
                  <h3 className="text-xl font-heading font-semibold text-foreground mb-2">
                    No results found
                  </h3>
                  <p className="text-muted-foreground mb-4">
                    Try adjusting your filters or search terms
                  </p>
                  <Button
                    variant="outline"
                    onClick={clearFilters}
                    className="border-[#A89F91] text-[#A89F91]"
                  >
                    Clear all filters
                  </Button>
                </Card>
              ) : (
                <DirectoryGrid
                  listings={currentListings}
                  viewMode={viewMode}
                  currentPage={currentPage}
                  totalPages={totalPages}
                  onPageChange={setCurrentPage}
                  userTier={userTier}
                  isPublicView={isPublicView}
                />
              )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
