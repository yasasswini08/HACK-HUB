import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ProtectedRoute } from "@/components/common/ProtectedRoute";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { Spinner } from "@/components/ui/Spinner";

function lazyNamed<T extends Record<K, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  exportName: K
): LazyExoticComponent<T[K]> {
  return lazy(() =>
    loader().then((mod) => ({ default: mod[exportName] }))
  );
}

const LandingPage = lazyNamed(() => import("@/pages/landing/LandingPage"), "LandingPage");
const LoginPage = lazyNamed(() => import("@/pages/auth/LoginPage"), "LoginPage");
const RegisterPage = lazyNamed(() => import("@/pages/auth/RegisterPage"), "RegisterPage");
const ForgotPasswordPage = lazyNamed(() => import("@/pages/auth/ForgotPasswordPage"), "ForgotPasswordPage");
const JudgeActivationPage = lazyNamed(() => import("@/pages/auth/JudgeActivationPage"), "JudgeActivationPage");
const GithubOAuthCallbackPage = lazyNamed(() => import("@/pages/auth/GithubOAuthCallbackPage"), "GithubOAuthCallbackPage");
const NotFoundPage = lazyNamed(() => import("@/pages/misc/NotFoundPage"), "NotFoundPage");
const SettingsPage = lazyNamed(() => import("@/pages/shared/SettingsPage"), "SettingsPage");
const NotificationsPage = lazyNamed(() => import("@/pages/shared/NotificationsPage"), "NotificationsPage");
const ProblemLibraryPage = lazyNamed(() => import("@/pages/shared/ProblemLibraryPage"), "ProblemLibraryPage");

const StudentDashboard = lazyNamed(() => import("@/pages/student/StudentDashboard"), "StudentDashboard");
const HackathonListPage = lazyNamed(() => import("@/pages/student/HackathonListPage"), "HackathonListPage");
const StudentHackathonRouter = lazyNamed(() => import("@/pages/student/StudentHackathonRouter"), "StudentHackathonRouter");
const StudentHackathonWorkspacePage = lazyNamed(() => import("@/pages/student/StudentHackathonWorkspacePage"), "StudentHackathonWorkspacePage");
const RegistrationWizardPage = lazyNamed(() => import("@/pages/student/RegistrationWizardPage"), "RegistrationWizardPage");
const MyRegistrationsPage = lazyNamed(() => import("@/pages/student/MyRegistrationsPage"), "MyRegistrationsPage");
const CertificatesPage = lazyNamed(() => import("@/pages/student/CertificatesPage"), "CertificatesPage");
const MentorChatPage = lazyNamed(() => import("@/pages/student/MentorChatPage"), "MentorChatPage");
const StudentOriginalityPreCheckPage = lazyNamed(() => import("@/pages/student/StudentOriginalityPreCheckPage"), "StudentOriginalityPreCheckPage");
const MessagesPage = lazyNamed(() => import("@/pages/shared/MessagesPage"), "MessagesPage");

const OrganizerDashboard = lazyNamed(() => import("@/pages/organizer/OrganizerDashboard"), "OrganizerDashboard");
const OrganizerHackathonListPage = lazyNamed(() => import("@/pages/organizer/OrganizerHackathonListPage"), "OrganizerHackathonListPage");
const CreateHackathonPage = lazyNamed(() => import("@/pages/organizer/CreateHackathonPage"), "CreateHackathonPage");
const OrganizerHackathonManagePage = lazyNamed(() => import("@/pages/organizer/OrganizerHackathonManagePage"), "OrganizerHackathonManagePage");
const ScreeningManagementPage = lazyNamed(() => import("@/pages/organizer/ScreeningManagementPage"), "ScreeningManagementPage");

const JudgeDashboard = lazyNamed(() => import("@/pages/judge/JudgeDashboard"), "JudgeDashboard");
const JudgeAssignedHackathonsPage = lazyNamed(() => import("@/pages/judge/JudgeAssignedHackathonsPage"), "JudgeAssignedHackathonsPage");
const JudgeHackathonWorkspace = lazyNamed(() => import("@/pages/judge/JudgeHackathonWorkspace"), "JudgeHackathonWorkspace");
const JudgeProjectScreeningPage = lazyNamed(() => import("@/pages/judge/JudgeProjectScreeningPage"), "JudgeProjectScreeningPage");

const AdminDashboard = lazyNamed(() => import("@/pages/admin/AdminDashboard"), "AdminDashboard");
const AdminUsersPage = lazyNamed(() => import("@/pages/admin/AdminUsersPage"), "AdminUsersPage");
const AdminAnalyticsPage = lazyNamed(() => import("@/pages/admin/AdminAnalyticsPage"), "AdminAnalyticsPage");
const CheckoutPage = lazyNamed(() => import("@/pages/shared/CheckoutPage"), "CheckoutPage");

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream,#FFF8E7)] p-6">
      <Spinner label="Loading page..." />
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary fallbackTitle="Navigation Error" fallbackMessage="Failed to load this page. Please refresh to try again.">
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
      {/* Public */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<LandingPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
      </Route>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/github/callback" element={<GithubOAuthCallbackPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/activate/:token" element={<JudgeActivationPage />} />
      <Route path="/activate" element={<JudgeActivationPage />} />
      <Route path="/judge/activate" element={<JudgeActivationPage />} />
      <Route path="/judge/activate/:token" element={<JudgeActivationPage />} />
      <Route path="/verify/:token" element={<JudgeActivationPage />} />
      <Route path="/verify" element={<JudgeActivationPage />} />
      <Route path="/verify-account/:token" element={<JudgeActivationPage />} />
      <Route path="/verify-account" element={<JudgeActivationPage />} />

      {/* Student */}
      <Route element={<ProtectedRoute allowedRoles={["student"]} />}>
        {/* Dedicated Immersive Student Hackathon Workspace */}
        <Route path="/student/hackathons/:id/workspace" element={<StudentHackathonWorkspacePage />} />
        <Route path="/student/hackathons/:id/workspace/:section" element={<StudentHackathonWorkspacePage />} />
        <Route path="/student/hackathons/:id/:section" element={<StudentHackathonRouter />} />
        <Route path="/student/hackathons/:id" element={<StudentHackathonRouter />} />

        <Route element={<DashboardLayout />}>
          <Route path="/student" element={<StudentDashboard />} />
          <Route path="/student/hackathons" element={<HackathonListPage />} />
          <Route path="/student/hackathons/:id/register" element={<RegistrationWizardPage />} />
          <Route path="/student/hackathons/:id/originality-precheck" element={<StudentOriginalityPreCheckPage />} />
          <Route path="/student/originality-precheck" element={<StudentOriginalityPreCheckPage />} />
          <Route path="/student/my-hackathons" element={<MyRegistrationsPage />} />
          <Route path="/student/my-teams" element={<Navigate to="/student/my-hackathons" replace />} />
          <Route path="/student/certificates" element={<CertificatesPage />} />
          <Route path="/student/problem-library" element={<Navigate to="/student" replace />} />
          <Route path="/student/mentor" element={<MentorChatPage />} />
          <Route path="/student/messages" element={<MessagesPage />} />
          <Route path="/student/notifications" element={<NotificationsPage />} />
          <Route path="/student/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      {/* Organizer */}
      <Route element={<ProtectedRoute allowedRoles={["organizer"]} />}>
        {/* Dedicated Immersive Organizer Hackathon Workspace */}
        <Route path="/organizer/hackathons/:id/workspace" element={<OrganizerHackathonManagePage />} />
        <Route path="/organizer/hackathons/:id/workspace/:section" element={<OrganizerHackathonManagePage />} />
        <Route path="/organizer/hackathons/:id/:section" element={<OrganizerHackathonManagePage />} />
        <Route path="/organizer/hackathons/:id" element={<OrganizerHackathonManagePage />} />

        <Route element={<DashboardLayout />}>
          <Route path="/organizer" element={<OrganizerDashboard />} />
          <Route path="/organizer/hackathons" element={<OrganizerHackathonListPage />} />
          <Route path="/organizer/hackathons/new" element={<CreateHackathonPage />} />
          <Route path="/organizer/problem-library" element={<ProblemLibraryPage />} />
          <Route path="/organizer/hackathons/:id/screening" element={<ScreeningManagementPage />} />
          <Route path="/organizer/hackathons/:id/screening/:teamId" element={<ScreeningManagementPage />} />
          <Route path="/organizer/messages" element={<MessagesPage />} />
          <Route path="/organizer/notifications" element={<NotificationsPage />} />
          <Route path="/organizer/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      {/* Judge */}
      <Route element={<ProtectedRoute allowedRoles={["judge"]} />}>
        {/* Dedicated Immersive Judge Hackathon Workspace */}
        <Route path="/judge/hackathons/:id/workspace" element={<JudgeHackathonWorkspace />} />
        <Route path="/judge/hackathons/:id/workspace/:section" element={<JudgeHackathonWorkspace />} />
        <Route path="/judge/hackathons/:id/:section" element={<JudgeHackathonWorkspace />} />
        <Route path="/judge/hackathons/:id" element={<JudgeHackathonWorkspace />} />

        <Route element={<DashboardLayout />}>
          <Route path="/judge" element={<JudgeDashboard />} />
          <Route path="/judge/hackathons" element={<JudgeAssignedHackathonsPage />} />
          <Route path="/judge/problem-library" element={<ProblemLibraryPage />} />
          <Route path="/judge/hackathons/:id/projects/:teamId/screening" element={<JudgeProjectScreeningPage />} />
          <Route path="/judge/messages" element={<MessagesPage />} />
          <Route path="/judge/notifications" element={<NotificationsPage />} />
          <Route path="/judge/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      {/* Admin */}
      <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
        <Route element={<DashboardLayout />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/users" element={<AdminUsersPage />} />
          <Route path="/admin/analytics" element={<AdminAnalyticsPage />} />
          <Route path="/admin/problem-library" element={<ProblemLibraryPage />} />
          <Route path="/admin/notifications" element={<NotificationsPage />} />
          <Route path="/admin/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      <Route path="/404" element={<NotFoundPage />} />
      <Route path="*" element={<Navigate to="/404" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;

