import { Routes, Route, Navigate } from "react-router-dom";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ProtectedRoute } from "@/components/common/ProtectedRoute";

import { LandingPage } from "@/pages/landing/LandingPage";
import { LoginPage } from "@/pages/auth/LoginPage";
import { RegisterPage } from "@/pages/auth/RegisterPage";
import { ForgotPasswordPage } from "@/pages/auth/ForgotPasswordPage";
import { JudgeActivationPage } from "@/pages/auth/JudgeActivationPage";
import { GithubOAuthCallbackPage } from "@/pages/auth/GithubOAuthCallbackPage";
import { NotFoundPage } from "@/pages/misc/NotFoundPage";
import { SettingsPage } from "@/pages/shared/SettingsPage";
import { NotificationsPage } from "@/pages/shared/NotificationsPage";
import { ProblemLibraryPage } from "@/pages/shared/ProblemLibraryPage";

import { StudentDashboard } from "@/pages/student/StudentDashboard";
import { HackathonListPage } from "@/pages/student/HackathonListPage";
import { StudentHackathonDetailPage } from "@/pages/student/StudentHackathonDetailPage";
import { StudentHackathonRouter } from "@/pages/student/StudentHackathonRouter";
import { StudentHackathonWorkspacePage } from "@/pages/student/StudentHackathonWorkspacePage";
import { RegistrationWizardPage } from "@/pages/student/RegistrationWizardPage";
import { MyRegistrationsPage } from "@/pages/student/MyRegistrationsPage";
import { CertificatesPage } from "@/pages/student/CertificatesPage";
import { MentorChatPage } from "@/pages/student/MentorChatPage";
import { StudentOriginalityPreCheckPage } from "@/pages/student/StudentOriginalityPreCheckPage";
import { MessagesPage } from "@/pages/shared/MessagesPage";

import { OrganizerDashboard } from "@/pages/organizer/OrganizerDashboard";
import { OrganizerHackathonListPage } from "@/pages/organizer/OrganizerHackathonListPage";
import { CreateHackathonPage } from "@/pages/organizer/CreateHackathonPage";
import { OrganizerHackathonManagePage } from "@/pages/organizer/OrganizerHackathonManagePage";
import { ScreeningManagementPage } from "@/pages/organizer/ScreeningManagementPage";

import { JudgeDashboard } from "@/pages/judge/JudgeDashboard";
import { JudgeAssignedHackathonsPage } from "@/pages/judge/JudgeAssignedHackathonsPage";
import { JudgeHackathonWorkspace } from "@/pages/judge/JudgeHackathonWorkspace";
import { JudgeProjectScreeningPage } from "@/pages/judge/JudgeProjectScreeningPage";

import { AdminDashboard } from "@/pages/admin/AdminDashboard";
import { AdminUsersPage } from "@/pages/admin/AdminUsersPage";
import { AdminAnalyticsPage } from "@/pages/admin/AdminAnalyticsPage";
import { CheckoutPage } from "@/pages/shared/CheckoutPage";

function App() {
  return (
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
  );
}

export default App;

