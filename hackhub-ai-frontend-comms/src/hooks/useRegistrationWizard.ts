// =============================================
// HackHub AI — Registration Wizard Hooks
// =============================================
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registrationWizardApi } from "@/api/registrationWizard";
import { hackathonKeys } from "./useHackathons";

const wizardKey = (hackathonId: string) => ["registration-wizard", hackathonId];
const paymentsKey = (hackathonId: string) => ["registration-wizard", "payments", hackathonId];

export function useWizardState(hackathonId: string | undefined) {
  return useQuery({
    queryKey: wizardKey(hackathonId as string),
    queryFn: () => registrationWizardApi.getState(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useStartWizard(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationWizardApi.start(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useSetTeamChoice(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mode: "existing_team" | "individual") => registrationWizardApi.setTeamChoice(hackathonId, mode),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useSetTeamDetails(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ teamName, description }: { teamName: string; description: string }) =>
      registrationWizardApi.setTeamDetails(hackathonId, teamName, description),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useSetMembers(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberEmails: string[]) => registrationWizardApi.setMembers(hackathonId, memberEmails),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useValidateMember(hackathonId: string) {
  return useMutation({
    mutationFn: (email: string) => registrationWizardApi.validateMember(hackathonId, email),
  });
}

export function useValidateCode(hackathonId: string) {
  return useMutation({
    mutationFn: (inviteCode: string) => registrationWizardApi.validateCode(hackathonId, inviteCode),
  });
}

export function useJoinByCode(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (inviteCode: string) => registrationWizardApi.joinByCode(hackathonId, inviteCode),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: wizardKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registrations", "my"] });
      qc.invalidateQueries({ queryKey: ["my-registrations"] });
    },
  });
}

export function useSetSkills(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      skills: string[];
      technologyPreferences?: string[];
      domainInterests?: string[];
      preferredDomain?: string;
      experienceLevel?: string;
    }) => registrationWizardApi.setSkills(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useSetWizardStep(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (step: import("@/types").RegistrationStep) => registrationWizardApi.setWizardStep(hackathonId, step),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useInitiatePayment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationWizardApi.initiatePayment(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useSubmitPayment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (transactionReference: string) => registrationWizardApi.submitPayment(hackathonId, transactionReference),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

export function useFinalizeRegistration(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationWizardApi.finalize(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: wizardKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["registrations", "my"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace"] });
      qc.invalidateQueries({ queryKey: ["my-registrations"] });
    },
  });
}

export function useResendConfirmation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationWizardApi.resendConfirmation(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: wizardKey(hackathonId) }),
  });
}

// ---------------------------------------------
// Organizer — payment verification
// ---------------------------------------------
export function usePendingPayments(hackathonId: string | undefined) {
  return useQuery({
    queryKey: paymentsKey(hackathonId as string),
    queryFn: () => registrationWizardApi.listPayments(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useVerifyPayment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ paymentId, approve, rejectionReason }: { paymentId: string; approve: boolean; rejectionReason?: string }) =>
      registrationWizardApi.verifyPayment(hackathonId, paymentId, approve, rejectionReason),
    onSuccess: () => qc.invalidateQueries({ queryKey: paymentsKey(hackathonId) }),
  });
}
