import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mentorshipApi } from "@/api/mentorship";

export function useOrganizerMentorshipOverview(hackathonId: string | undefined, roundId?: string) {
  return useQuery({
    queryKey: ["mentorship", "organizer", hackathonId, roundId],
    queryFn: () => mentorshipApi.getOrganizerOverview(hackathonId as string, roundId),
    enabled: !!hackathonId,
  });
}

export function useAssignMentor(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      teamId: string;
      mentorId: string;
      roundId?: string;
      capacity?: number;
      availabilityStatus?: string;
      expertise?: string[];
      reassign?: boolean;
    }) => mentorshipApi.assignMentor(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useUpdateMentorSettings(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ mentorId, ...payload }: { mentorId: string; capacity?: number; availabilityStatus?: string; expertise?: string[] }) =>
      mentorshipApi.updateMentorSettings(hackathonId, mentorId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useRemoveMentorAssignment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assignmentId: string) => mentorshipApi.removeAssignment(hackathonId, assignmentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useMentorWorkspace(
  hackathonId: string | undefined,
  roundId?: string,
  roundNumber?: number,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ["mentorship", "mentor", hackathonId, roundId, roundNumber],
    queryFn: () => mentorshipApi.getMentorWorkspace(hackathonId as string, roundId, roundNumber),
    enabled: !!hackathonId && (options?.enabled ?? true),
  });
}

export function useCreateMentorshipSession(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      teamIds: string[];
      sessionType: "one_to_one" | "group";
      title: string;
      agenda?: string;
      scheduledAt: string;
      durationMinutes?: number;
      meetingLink?: string;
      location?: string;
      roundId?: string;
    }) => mentorshipApi.createSession(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useUpdateMentorshipSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, ...payload }: { sessionId: string; status?: string; summaryNotes?: string; meetingLink?: string }) =>
      mentorshipApi.updateSession(sessionId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useReplyToMentorQuery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ queryId, response, status }: { queryId: string; response: string; status?: "answered" | "resolved" }) =>
      mentorshipApi.replyToQuery(queryId, { response, status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useRecordMentorFeedback(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      teamId,
      ...payload
    }: {
      teamId: string;
      roundId?: string;
      roundNumber?: number;
      category?: "observation" | "concern" | "architecture" | "suggestion" | "general";
      strengthsObserved?: string[];
      technicalSuggestions?: string[];
      improvementRecommendations?: string[];
      concernsRaised?: string[];
      architectureSuggestions?: string;
      technologyRecommendations?: string[];
      followUpActions?: Array<{ actionText: string; addressed?: boolean } | string>;
      overallGuidanceNote?: string;
      isSharedWithTeam?: boolean;
      attachmentIds?: string[];
      attachments?: any[];
    }) => mentorshipApi.recordFeedback(hackathonId, teamId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useStudentMentorshipDashboard(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["mentorship", "student", hackathonId],
    queryFn: () => mentorshipApi.getStudentDashboard(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useSubmitStudentMentorQuery(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { subject: string; question: string }) => mentorshipApi.submitStudentQuery(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useUpdateFollowUpActionProgress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ feedbackId, actionId, addressed, teamNote }: { feedbackId: string; actionId: string; addressed?: boolean; teamNote?: string }) =>
      mentorshipApi.updateFollowUpAction(feedbackId, actionId, { addressed, teamNote }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mentorship"] }),
  });
}

export function useSmartAllocateMentors(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload?: {
      preview?: boolean;
      regenerate?: boolean;
      roundId?: string;
      defaultCapacity?: number;
      mentorIds?: string[];
    }) => mentorshipApi.smartAllocate(hackathonId, payload),
    onSuccess: (_data, variables) => {
      if (!variables?.preview) {
        qc.invalidateQueries({ queryKey: ["mentorship"] });
      }
    },
  });
}
