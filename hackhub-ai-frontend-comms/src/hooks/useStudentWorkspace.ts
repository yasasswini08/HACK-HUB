import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  fetchStudentWorkspace,
  askHackHubAssistant,
  type StudentWorkspaceData,
  type AssistantResponse,
} from "@/api/studentWorkspace";

export const workspaceKeys = {
  all: ["student-workspace"] as const,
  detail: (hackathonId: string) => ["student-workspace", hackathonId] as const,
};

export function useStudentWorkspace(hackathonId: string | undefined) {
  return useQuery<StudentWorkspaceData>({
    queryKey: workspaceKeys.detail(hackathonId ?? ""),
    queryFn: () => fetchStudentWorkspace(hackathonId as string),
    enabled: !!hackathonId,
    staleTime: 10_000,
    refetchInterval: 15_000, // keep workspace, round status, and deadline synced promptly
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useAskAssistant(hackathonId: string | undefined) {
  return useMutation<AssistantResponse, Error, string>({
    mutationFn: (question: string) => {
      if (!hackathonId) throw new Error("Hackathon ID required");
      return askHackHubAssistant(hackathonId, question);
    },
  });
}

export function useInvalidateWorkspace() {
  const queryClient = useQueryClient();
  return (hackathonId: string) => {
    queryClient.invalidateQueries({ queryKey: workspaceKeys.detail(hackathonId) });
  };
}
