import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ScrollToTop } from './components/ScrollToTop';
import { FullPageSpinner } from './components/ui/Spinner';
import { ToastProvider } from './components/ui/Toast';
import { ServerWarmupNotice } from './components/ServerWarmupNotice';
import { AuthProvider } from './features/auth/AuthProvider';
import { RedirectIfAuthenticated, RequireAuth, RequireRole } from './features/auth/guards';
import { LoginPage } from './features/auth/pages/LoginPage';
import { PlatformLoginPage } from './features/platform/pages/PlatformLoginPage';
import { PlatformAuthProvider } from './features/platform/PlatformAuthProvider';
import { RequirePlatformAuth } from './features/platform/RequirePlatformAuth';
import { toApiError } from './lib/api/errors';
import { NotFoundPage } from './pages/NotFoundPage';

// Each area loads on demand: someone on the login page doesn't download the platform screens.
const LandingPage = lazy(() =>
  import('./features/landing/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const TermsOfServicePage = lazy(() =>
  import('./features/legal/TermsOfServicePage').then((m) => ({ default: m.TermsOfServicePage })),
);
const RefundPolicyPage = lazy(() =>
  import('./features/legal/RefundPolicyPage').then((m) => ({ default: m.RefundPolicyPage })),
);
const CookiePolicyPage = lazy(() =>
  import('./features/legal/CookiePolicyPage').then((m) => ({ default: m.CookiePolicyPage })),
);
const AcceptInvitePage = lazy(() =>
  import('./features/auth/pages/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage })),
);
const ResetPasswordPage = lazy(() =>
  import('./features/auth/pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./features/auth/pages/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  })),
);
const SignupPage = lazy(() =>
  import('./features/auth/pages/SignupPage').then((m) => ({ default: m.SignupPage })),
);
const VerifyEmailPage = lazy(() =>
  import('./features/auth/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })),
);
const WaitingApprovalPage = lazy(() =>
  import('./features/auth/pages/WaitingApprovalPage').then((m) => ({
    default: m.WaitingApprovalPage,
  })),
);
const ChangePasswordPage = lazy(() =>
  import('./features/auth/pages/ChangePasswordPage').then((m) => ({
    default: m.ChangePasswordPage,
  })),
);
const TenantsPage = lazy(() =>
  import('./features/platform/pages/TenantsPage').then((m) => ({ default: m.TenantsPage })),
);
const PlatformLayout = lazy(() =>
  import('./features/platform/PlatformLayout').then((m) => ({ default: m.PlatformLayout })),
);
const AdminLayout = lazy(() =>
  import('./layouts/AdminLayout').then((m) => ({ default: m.AdminLayout })),
);
const AgentLayout = lazy(() =>
  import('./layouts/AgentLayout').then((m) => ({ default: m.AgentLayout })),
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const DashboardPage = lazy(() =>
  import('./features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const ReportsPage = lazy(() =>
  import('./features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const ImportsPage = lazy(() =>
  import('./features/imports/ImportsPage').then((m) => ({ default: m.ImportsPage })),
);
const TeamPage = lazy(() =>
  import('./features/team/TeamPage').then((m) => ({ default: m.TeamPage })),
);
const AgentPage = lazy(() =>
  import('./features/team/AgentPage').then((m) => ({ default: m.AgentPage })),
);
const AdminLeadsPage = lazy(() =>
  import('./features/leads/pages/AdminLeadsPage').then((m) => ({ default: m.AdminLeadsPage })),
);
const MyLeadsPage = lazy(() =>
  import('./features/leads/pages/MyLeadsPage').then((m) => ({ default: m.MyLeadsPage })),
);
const LeadDetailPage = lazy(() =>
  import('./features/leads/pages/LeadDetailPage').then((m) => ({ default: m.LeadDetailPage })),
);

function AdminLeadRedirect() {
  const { id = '' } = useParams();
  return <Navigate to={`/admin/leads?lead=${encodeURIComponent(id)}`} replace />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Retry network blips and 5xx once; a 4xx won't fix itself.
      retry: (failureCount, error) => {
        const status = toApiError(error).status;
        return failureCount < 1 && (status === null || status >= 500);
      },
    },
  },
});

export function AppRoutes() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/terms" element={<TermsOfServicePage />} />
        <Route path="/refund-policy" element={<RefundPolicyPage />} />
        <Route path="/cookie-policy" element={<CookiePolicyPage />} />

        {/* Signed-out screens (paths match the links the backend emails) */}
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RedirectIfAuthenticated />}>
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        </Route>
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        {/* Business signup (AUTH-10) */}
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/signup/waiting" element={<WaitingApprovalPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />

        {/* Business admins */}
        <Route element={<RequireAuth />}>
          {/* TEAM-6: first login with a temporary password */}
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="leads" element={<AdminLeadsPage />} />
              {/* Old lead links open the drawer on the Leads page. */}
              <Route path="leads/:id" element={<AdminLeadRedirect />} />
              <Route path="team" element={<TeamPage />} />
              <Route path="team/:id" element={<AgentPage />} />
              <Route path="imports" element={<ImportsPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>
          </Route>

          {/* Agents */}
          <Route element={<RequireRole roles={['agent']} />}>
            <Route path="/agent" element={<AgentLayout />}>
              <Route index element={<MyLeadsPage />} />
              <Route path="follow-ups" element={<MyLeadsPage defaultTab="due" />} />
              <Route
                path="leads/:id"
                element={<LeadDetailPage listPath="/agent" detailBasePath="/agent/leads" />}
              />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="notifications" element={<NotificationsPage />} />
            </Route>
          </Route>
        </Route>

        {/* Platform owner: separate session */}
        <Route path="/platform/login" element={<PlatformLoginPage />} />
        <Route element={<RequirePlatformAuth />}>
          <Route path="/platform" element={<PlatformLayout />}>
            <Route index element={<TenantsPage />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ScrollToTop />
          <ServerWarmupNotice />
          <AuthProvider>
            <PlatformAuthProvider>
              <ToastProvider>
                <AppRoutes />
              </ToastProvider>
            </PlatformAuthProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
