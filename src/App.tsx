import { Suspense } from 'react';
import { lazyRetry } from '@/lib/lazyRetry';
import { BrowserRouter as Router, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from './contexts/AuthContext';
import PageTransition from './components/PageTransition';
import CookieConsent from './components/CookieConsent';
import AdminLayout from './components/AdminLayout';
import SEOHead from './components/SEOHead';

// Landing & core auth pages stay eager for fast first paint.
import DirectoryPage from './pages/DirectoryPage';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import AboutPage from './pages/AboutPage';
import ContactPage from './pages/ContactPage';

// Everything else lazy-loads on first navigation.
const ProfilePage = lazyRetry(() => import('./pages/ProfilePage'));
const AddListingPage = lazyRetry(() => import('./pages/AddListingPage'));
const AdvertisementsPage = lazyRetry(() => import('./pages/AdvertisementsPage'));
const CollectivePage = lazyRetry(() => import('./pages/CollectivePage'));
const JobPostingPage = lazyRetry(() => import('./pages/JobPostingPage'));
const ServiceRequestsPage = lazyRetry(() => import('./pages/ServiceRequestsPage'));
const SavedProfilesPage = lazyRetry(() => import('./pages/SavedProfilesPage'));
const ComparisonPage = lazyRetry(() => import('./pages/ComparisonPage'));
const NotificationSettingsPage = lazyRetry(() => import('./pages/NotificationSettingsPage'));
const NewsPage = lazyRetry(() => import('./pages/NewsPage'));
const FAQsPage = lazyRetry(() => import('./pages/FAQsPage'));
const PrivacyPage = lazyRetry(() => import('./pages/PrivacyPage'));
const TermsPage = lazyRetry(() => import('./pages/TermsPage'));
const ContentPageView = lazyRetry(() => import('./pages/ContentPageView'));
const MyArticlesPage = lazyRetry(() => import('./pages/MyArticlesPage'));
const AccountManagementPage = lazyRetry(() => import('./pages/AccountManagementPage'));
const VerifyEmailPage = lazyRetry(() => import('./pages/VerifyEmailPage'));
const ForgotPasswordPage = lazyRetry(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazyRetry(() => import('./pages/ResetPasswordPage'));
const AdminLoginPage = lazyRetry(() => import('./pages/AdminLoginPage'));
const AdminDashboard = lazyRetry(() => import('./pages/AdminDashboard'));
const AdminUsersPage = lazyRetry(() => import('./pages/AdminUsersPage'));
const AdminContentPage = lazyRetry(() => import('./pages/AdminContentPage'));
const AdminContentPageEditor = lazyRetry(() => import('./pages/AdminContentPageEditor'));
const UpgradePlansPage = lazyRetry(() => import('./pages/UpgradePlansPage'));
const AdminSettingsPage = lazyRetry(() => import('./pages/AdminSettingsPage'));
const MyProfilePage = lazyRetry(() => import('./pages/MyProfilePage'));
const EditProfilePage = lazyRetry(() => import('./pages/EditProfilePage'));
const SettingsPage = lazyRetry(() => import('./pages/SettingsPage'));
const CheckoutPage = lazyRetry(() => import('./pages/CheckoutPage'));
const PaymentSuccessPage = lazyRetry(() => import('./pages/PaymentSuccessPage'));
const OpenRolesPage = lazyRetry(() => import('./pages/OpenRolesPage'));
const AdminJobsPage = lazyRetry(() => import('./pages/AdminJobsPage'));
const AdminJobEditPage = lazyRetry(() => import('./pages/AdminJobEditPage'));
const MyJobsPage = lazyRetry(() => import('./pages/MyJobsPage'));
const ClaimProfilePage = lazyRetry(() => import('./pages/ClaimProfilePage'));
const JobApplicantsPage = lazyRetry(() => import('./pages/JobApplicantsPage'));
const JobDetailPage = lazyRetry(() => import('./pages/JobDetailPage'));
const ServiceRequestDetailPage = lazyRetry(() => import('./pages/ServiceRequestDetailPage'));
const RecognitionPage = lazyRetry(() => import('./pages/RecognitionPage'));
const EventsPage = lazyRetry(() => import('./pages/EventsPage'));
const SearchPage = lazyRetry(() => import('./pages/SearchPage'));
const AdminApplicationsPage = lazyRetry(() => import('./pages/AdminApplicationsPage'));
const AdminApplicationDetailPage = lazyRetry(() => import('./pages/AdminApplicationDetailPage'));
const AdminArticlesPage = lazyRetry(() => import('./pages/AdminArticlesPage'));
const AdminNewsletterPage = lazyRetry(() => import('./pages/AdminNewsletterPage'));
const AdminRecognitionPage = lazyRetry(() => import('./pages/AdminRecognitionPage'));
const AdminEventsPage = lazyRetry(() => import('./pages/AdminEventsPage'));
const AdminReportsPage = lazyRetry(() => import('./pages/AdminReportsPage'));
const AdminEventDetailPage = lazyRetry(() => import('./pages/AdminEventDetailPage'));
const EventSubmissionPage = lazyRetry(() => import('./pages/EventSubmissionPage'));
const EventDetailPage = lazyRetry(() => import('./pages/EventDetailPage'));
const UserDashboard = lazyRetry(() => import('./pages/UserDashboard'));
const NotificationsPage = lazyRetry(() => import('./pages/NotificationsPage'));
const ConversationsPage = lazyRetry(() => import('./pages/ConversationsPage'));
const RegistrationPendingPage = lazyRetry(() => import('./pages/RegistrationPendingPage'));
const ArticlePage = lazyRetry(() => import('./pages/ArticlePage'));
const SponsorshipPage = lazyRetry(() => import('./pages/SponsorshipPage'));
const EmailBlastPage = lazyRetry(() => import('./pages/EmailBlastPage'));
const AdminSponsorshipsPage = lazyRetry(() => import('./pages/AdminSponsorshipsPage'));
const AdminEmailBlastsPage = lazyRetry(() => import('./pages/AdminEmailBlastsPage'));
const AdminPromoCodesPage = lazyRetry(() => import('./pages/AdminPromoCodesPage'));
const HowItWorksPage = lazyRetry(() => import('./pages/HowItWorksPage'));
const ServicesPage = lazyRetry(() => import('./pages/ServicesPage'));
const AuthCallbackPage = lazyRetry(() => import('./pages/AuthCallbackPage'));
const NotFoundPage = lazyRetry(() => import('./pages/NotFoundPage'));

const RouteLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <div className="w-8 h-8 border-2 border-[#A89F91] border-t-transparent rounded-full animate-spin" />
  </div>
);

// Wraps private/auth pages so they never inherit stale indexable head tags.
function Private({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <SEOHead title={title} description={`${title} - Summerland Estates member area.`} noIndex />
      {children}
    </>
  );
}

function AppRoutes() {
  const location = useLocation();
  
  return (
    <PageTransition>
      <CookieConsent />
      <Suspense fallback={<RouteLoader />}>
      <Routes location={location}>
          <Route path="/" element={<DirectoryPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/verify-email" element={<Private title="Verify Email"><VerifyEmailPage /></Private>} />
          <Route path="/auth/callback" element={<Private title="Signing In"><AuthCallbackPage /></Private>} />
          <Route path="/forgot-password" element={<Private title="Forgot Password"><ForgotPasswordPage /></Private>} />
          <Route path="/reset-password" element={<Private title="Reset Password"><ResetPasswordPage /></Private>} />
          <Route path="/my-profile" element={<MyProfilePage />} />
          <Route path="/my-profile/edit" element={<Private title="Edit Profile"><EditProfilePage /></Private>} />
          <Route path="/my-jobs" element={<Private title="My Jobs"><MyJobsPage /></Private>} />
          <Route path="/my-jobs/:jobId/applicants" element={<Private title="Job Applicants"><JobApplicantsPage /></Private>} />
          <Route path="/my-jobs/edit/:id" element={<Private title="Edit Job"><AdminJobEditPage type="job" scope="owner" /></Private>} />
          <Route path="/my-articles" element={<MyArticlesPage />} />
          <Route path="/settings" element={<Private title="Settings"><SettingsPage /></Private>} />
          <Route path="/admin/login" element={<Private title="Admin Sign In"><AdminLoginPage /></Private>} />
          <Route element={<AdminLayout />}>
            <Route path="/admin/dashboard" element={<Private title="Admin: Admin Dashboard"><AdminDashboard /></Private>} />
            <Route path="/admin/users" element={<Private title="Admin: Manage Users"><AdminUsersPage /></Private>} />
            <Route path="/admin/content" element={<Private title="Admin: Content Pages"><AdminContentPage /></Private>} />
            <Route path="/admin/content/pages/:id" element={<Private title="Admin: Edit Page"><AdminContentPageEditor /></Private>} />
            <Route path="/admin/settings" element={<Private title="Admin: Admin Settings"><AdminSettingsPage /></Private>} />
          </Route>
          <Route path="/profile/:slug" element={<ProfilePage />} />
          <Route path="/claim-profile/:id" element={<ClaimProfilePage />} />
          <Route path="/add-listing" element={<AddListingPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/advertisements" element={<AdvertisementsPage />} />
          <Route path="/collective" element={<CollectivePage />} />
          <Route path="/post-job" element={<JobPostingPage />} />
          <Route path="/service-requests" element={<ServiceRequestsPage />} />
          <Route path="/messaging" element={<Private title="Messages"><ConversationsPage /></Private>} />
          <Route path="/messaging/:id" element={<Private title="Messages"><ConversationsPage /></Private>} />
          <Route path="/conversation/:id" element={<Private title="Conversation"><ConversationsPage /></Private>} />
          <Route path="/notification-settings" element={<Private title="Notification Settings"><NotificationSettingsPage /></Private>} />
          <Route path="/notifications" element={<Private title="Notifications"><NotificationsPage /></Private>} />
          <Route path="/saved-profiles" element={<Private title="Saved Profiles"><SavedProfilesPage /></Private>} />
          <Route path="/compare" element={<Private title="Compare Profiles"><ComparisonPage /></Private>} />
          <Route path="/news" element={<NewsPage />} />
          <Route path="/faqs" element={<FAQsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/pages/:slug" element={<ContentPageView />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/pricing" element={<UpgradePlansPage />} />
          <Route path="/upgrade" element={<UpgradePlansPage />} />
          <Route path="/account" element={<Private title="Account"><AccountManagementPage /></Private>} />
          <Route path="/payment-success" element={<Private title="Payment Complete"><PaymentSuccessPage /></Private>} />
          <Route path="/checkout" element={<Private title="Checkout"><CheckoutPage /></Private>} />
          <Route path="/open-roles" element={<OpenRolesPage />} />
          <Route path="/job/:id" element={<JobDetailPage />} />
          <Route path="/service-request/:id" element={<ServiceRequestDetailPage />} />
          <Route path="/recognition" element={<RecognitionPage />} />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/event/:id" element={<EventDetailPage />} />
          <Route element={<AdminLayout />}>
            <Route path="/admin/jobs" element={<Private title="Admin: Manage Jobs"><AdminJobsPage /></Private>} />
            <Route path="/admin/jobs/edit/:id" element={<Private title="Admin: Edit Job"><AdminJobEditPage type="job" /></Private>} />
            <Route path="/admin/services/edit/:id" element={<Private title="Admin: Edit Service Request"><AdminJobEditPage type="service" /></Private>} />
            <Route path="/admin/applications" element={<Private title="Admin: Applications"><AdminApplicationsPage /></Private>} />
            <Route path="/admin/applications/:id" element={<Private title="Admin: Application Detail"><AdminApplicationDetailPage /></Private>} />
            <Route path="/admin/newsletter" element={<Private title="Admin: Newsletter"><AdminNewsletterPage /></Private>} />
            <Route path="/admin/articles" element={<Private title="Admin: Manage Articles"><AdminArticlesPage /></Private>} />
            <Route path="/admin/recognition" element={<Private title="Admin: Recognition"><AdminRecognitionPage /></Private>} />
            <Route path="/admin/events" element={<Private title="Admin: Manage Events"><AdminEventsPage /></Private>} />
            <Route path="/admin/event/:id" element={<Private title="Admin: Event Detail"><AdminEventDetailPage /></Private>} />
            <Route path="/admin/reports" element={<Private title="Admin: Reports"><AdminReportsPage /></Private>} />
          </Route>
          <Route path="/submit-event" element={<EventSubmissionPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/articles/:slug" element={<ArticlePage />} />
          <Route path="/dashboard" element={<UserDashboard />} />
          <Route path="/registration-pending" element={<Private title="Registration Pending"><RegistrationPendingPage /></Private>} />
          <Route path="/sponsorship" element={<SponsorshipPage />} />
          <Route path="/email-blast" element={<EmailBlastPage />} />
          <Route element={<AdminLayout />}>
            <Route path="/admin/sponsorships" element={<Private title="Admin: Sponsorships"><AdminSponsorshipsPage /></Private>} />
            <Route path="/admin/email-blasts" element={<Private title="Admin: Email Blasts"><AdminEmailBlastsPage /></Private>} />
            <Route path="/admin/promo-codes" element={<Private title="Admin: Promo Codes"><AdminPromoCodesPage /></Private>} />
          </Route>
          {/* Legacy/external path aliases — direct loads and refreshes must work */}
          <Route path="/jobs" element={<Navigate to="/open-roles" replace />} />
          <Route path="/placements" element={<Navigate to="/open-roles" replace />} />
          <Route path="/register" element={<Navigate to="/add-listing" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      </PageTransition>
    );
  }

function App() {
  return (
    <AuthProvider>
      <Toaster position="top-right" richColors />
      <Router>
        <AppRoutes />
      </Router>
    </AuthProvider>
  );
}

export default App;
