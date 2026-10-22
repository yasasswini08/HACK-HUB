import apiClient from "./client";

export interface JudgeAccount {
  id: string;
  name: string;
  email: string;
  accountStatus: "pending_activation" | "active" | "deactivated";
  invitationEmailStatus?: "pending" | "sent" | "failed";
  invitationEmailError?: string;
  lastInvitationSentAt?: string;
  createdAt: string;
  isExisting?: boolean;
}

export const judgeAccountsApi = {
  create: (hackathonId: string, data: { name: string; email: string }) =>
    apiClient
      .post<{ success: boolean; message: string; judge: JudgeAccount; emailStatus: string; activationUrl?: string }>(
        "/judge-accounts",
        {
          name: data.name.trim(),
          email: data.email.trim(),
          hackathonIds: [hackathonId],
        }
      )
      .then((r) => r.data),

  list: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; judges: JudgeAccount[] }>(`/judge-accounts/${hackathonId}`)
      .then((r) => r.data),

  resendActivation: (hackathonId: string, judgeId: string) =>
    apiClient
      .post<{ success: boolean; message: string; emailStatus: string; activationUrl?: string }>(
        `/judge-accounts/${hackathonId}/${judgeId}/resend`
      )
      .then((r) => r.data),

  remove: (hackathonId: string, judgeId: string) =>
    apiClient
      .delete<{ success: boolean; message: string }>(`/judge-accounts/${hackathonId}/${judgeId}`)
      .then((r) => r.data),
};
