// =============================================
// HackHub AI — Conversation Hooks
// =============================================
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { conversationsApi } from "@/api/conversations";

export function useConversations() {
  return useQuery({
    queryKey: ["conversations"],
    queryFn: () => conversationsApi.list(),
    staleTime: 10_000,
    refetchInterval: 20_000, // near-real-time without a websocket layer
    refetchIntervalInBackground: false,
  });
}

export function useMessages(conversationId: string | undefined) {
  return useQuery({
    queryKey: ["conversations", conversationId, "messages"],
    queryFn: () => conversationsApi.getMessages(conversationId as string),
    enabled: !!conversationId,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });
}

export function useSendMessage(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => conversationsApi.sendMessage(conversationId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["conversations", conversationId, "messages"] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}

export function useOpenThread() {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: ["conversations"] });

  return {
    organizerTeam: useMutation({
      mutationFn: ({ hackathonId, teamId }: { hackathonId: string; teamId: string }) =>
        conversationsApi.openOrganizerTeamThread(hackathonId, teamId),
      onSuccess,
    }),
    myOrganizerTeam: useMutation({
      mutationFn: (hackathonId: string) => conversationsApi.openMyOrganizerTeamThread(hackathonId),
      onSuccess,
    }),
    organizerJudge: useMutation({
      mutationFn: ({ hackathonId, judgeId }: { hackathonId: string; judgeId: string }) =>
        conversationsApi.openOrganizerJudgeThread(hackathonId, judgeId),
      onSuccess,
    }),
    judgeTeam: useMutation({
      mutationFn: ({ hackathonId, judgeId, teamId }: { hackathonId: string; judgeId: string; teamId: string }) =>
        conversationsApi.openJudgeTeamThread(hackathonId, judgeId, teamId),
      onSuccess,
    }),
    myJudgeTeam: useMutation({
      mutationFn: ({ hackathonId, judgeId }: { hackathonId: string; judgeId: string }) =>
        conversationsApi.openMyJudgeTeamThread(hackathonId, judgeId),
      onSuccess,
    }),
    announcement: useMutation({
      mutationFn: (hackathonId: string) => conversationsApi.openAnnouncementThread(hackathonId),
      onSuccess,
    }),
  };
}
