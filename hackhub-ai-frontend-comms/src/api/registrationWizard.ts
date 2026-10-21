// =============================================
// HackHub AI — Registration Wizard API
// Mirrors backend/HackHub-AI/routes/registrationWizardRoutes.js
// =============================================
import apiClient from "./client";
import type { Registration, Team, Payment, PaymentConfig, Hackathon } from "@/types";

export const registrationWizardApi = {
  start: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; hackathon: Hackathon; registration: Registration }>(
        `/registration-wizard/${hackathonId}/start`
      )
      .then((r) => r.data),

  getState: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; registration: Registration | null; team: Team | null; payment: Payment | null }>(
        `/registration-wizard/${hackathonId}/state`
      )
      .then((r) => r.data),

  setTeamChoice: (hackathonId: string, mode: "existing_team" | "individual") =>
    apiClient
      .patch<{ success: boolean; registration: Registration }>(`/registration-wizard/${hackathonId}/team-choice`, {
        mode,
      })
      .then((r) => r.data),

  setTeamDetails: (hackathonId: string, teamName: string, description: string) =>
    apiClient
      .patch<{ success: boolean; registration: Registration; team: Team }>(
        `/registration-wizard/${hackathonId}/team-details`,
        { teamName, description }
      )
      .then((r) => r.data),

  setMembers: (hackathonId: string, memberEmails: string[]) =>
    apiClient
      .patch<{ success: boolean; registration: Registration; team: Team; resolvedMembers: any[] }>(
        `/registration-wizard/${hackathonId}/members`,
        { memberEmails }
      )
      .then((r) => r.data),

  validateMember: (hackathonId: string, email: string) =>
    apiClient
      .post<{ success: boolean; valid: boolean; user?: any; message?: string; code?: string }>(
        `/registration-wizard/${hackathonId}/validate-member`,
        { email }
      )
      .then((r) => r.data),

  validateCode: (hackathonId: string, inviteCode: string) =>
    apiClient
      .post<{
        success: boolean;
        valid: boolean;
        team: {
          id: string;
          teamName: string;
          description: string;
          leaderName: string;
          leaderEmail: string;
          memberCount: number;
          maxTeamSize: number;
          isPaid: boolean;
        };
        message?: string;
      }>(`/registration-wizard/${hackathonId}/validate-code`, { inviteCode })
      .then((r) => r.data),

  joinByCode: (hackathonId: string, inviteCode: string) =>
    apiClient
      .post<{ success: boolean; message: string; registration: Registration; team: Team }>(
        `/registration-wizard/${hackathonId}/join-by-code`,
        { inviteCode }
      )
      .then((r) => r.data),

  setSkills: (
    hackathonId: string,
    payload: {
      skills: string[];
      technologyPreferences?: string[];
      domainInterests?: string[];
      preferredDomain?: string;
      experienceLevel?: string;
    }
  ) =>
    apiClient
      .patch<{ success: boolean; registration: Registration }>(`/registration-wizard/${hackathonId}/skills`, payload)
      .then((r) => r.data),

  setWizardStep: (hackathonId: string, step: import("@/types").RegistrationStep) =>
    apiClient
      .patch<{ success: boolean; registration: Registration }>(`/registration-wizard/${hackathonId}/step`, { step })
      .then((r) => r.data),

  initiatePayment: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; registration: Registration; payment: Payment | null; paymentConfig: PaymentConfig | null }>(
        `/registration-wizard/${hackathonId}/payment/initiate`
      )
      .then((r) => r.data),

  submitPayment: (hackathonId: string, transactionReference: string) =>
    apiClient
      .post<{ success: boolean; registration: Registration; payment: Payment }>(
        `/registration-wizard/${hackathonId}/payment/submit`,
        { transactionReference }
      )
      .then((r) => r.data),

  finalize: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; registration: Registration }>(
        `/registration-wizard/${hackathonId}/finalize`
      )
      .then((r) => r.data),

  resendConfirmation: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; registration: Registration }>(`/registration-wizard/${hackathonId}/resend-confirmation`)
      .then((r) => r.data),

  // Organizer
  listPayments: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; payments: Payment[] }>(`/registration-wizard/${hackathonId}/payments`)
      .then((r) => r.data),

  verifyPayment: (hackathonId: string, paymentId: string, approve: boolean, rejectionReason?: string) =>
    apiClient
      .patch<{ success: boolean; payment: Payment }>(
        `/registration-wizard/${hackathonId}/payments/${paymentId}/verify`,
        { approve, rejectionReason }
      )
      .then((r) => r.data),
};
