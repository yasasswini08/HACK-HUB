import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { paymentsApi, type VerifyPaymentPayload } from "@/api/payments";

export function usePaymentStatus(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["payments", "status", hackathonId],
    queryFn: () => paymentsApi.getStatus(hackathonId!),
    enabled: !!hackathonId,
  });
}

export function useHackathonPayments(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["payments", "all", hackathonId],
    queryFn: () => paymentsApi.getAll(hackathonId!),
    enabled: !!hackathonId,
  });
}

export function useCreatePaymentOrder(hackathonId: string) {
  return useMutation({
    mutationFn: () => paymentsApi.createOrder(hackathonId),
  });
}

export function useVerifyOnlinePayment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: VerifyPaymentPayload) => paymentsApi.verifyOnline(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payments", "status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registrationWizard", hackathonId] });
      qc.invalidateQueries({ queryKey: ["myRegistrations"] });
    },
  });
}
