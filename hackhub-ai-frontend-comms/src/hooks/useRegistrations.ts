import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registrationsApi } from "@/api/registrations";
import { hackathonKeys } from "./useHackathons";

export function useMyRegistrations() {
  return useQuery({ queryKey: ["registrations", "my"], queryFn: () => registrationsApi.getMy() });
}

export function useHackathonRegistrations(hackathonId: string | undefined, status?: "registered" | "withdrawn") {
  return useQuery({
    queryKey: ["registrations", "hackathon", hackathonId, status],
    queryFn: () => registrationsApi.getForHackathon(hackathonId as string, status),
    enabled: !!hackathonId,
  });
}

export function useRegisterForHackathon(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationsApi.register(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["registrations", "my"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useWithdrawRegistration(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => registrationsApi.withdraw(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["registrations", "my"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}
