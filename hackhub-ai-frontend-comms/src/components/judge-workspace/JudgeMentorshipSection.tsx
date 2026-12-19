import { useState, useEffect } from "react";
import {
  Users,
  Calendar,
  MessageSquare,
  FileText,
  Sparkles,
  Send,
  Plus,
  CheckCircle2,
  Clock,
  Info,
  Eye,
  Download,
  Lock,
  GitBranch,
  ExternalLink,
  Paperclip,
  Upload,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Spinner } from "@/components/ui/Spinner";
import { cn, formatDate } from "@/lib/utils";
import { submissionsApi } from "@/api/submissions";
import { mentorshipApi } from "@/api/mentorship";
import {
  PresentationPreviewModal,
  type PreviewFileTarget,
} from "@/components/student-workspace/PresentationPreviewModal";
import {
  useMentorWorkspace,
  useCreateMentorshipSession,
  useUpdateMentorshipSession,
  useReplyToMentorQuery,
  useRecordMentorFeedback,
} from "@/hooks/useMentorship";
import { useToast } from "@/hooks/useToast";

export function JudgeMentorshipSection({
  hackathonId,
  roundId,
  roundNumber,
  externalTab,
}: {
  hackathonId: string;
  roundId?: string;
  roundNumber?: number;
  externalTab?: "teams" | "sessions" | "queries" | "feedback" | "history";
}) {
  const { toast } = useToast();
  const [selectedRoundId, setSelectedRoundId] = useState<string | undefined>(roundId);
  const [selectedRoundNumber, setSelectedRoundNumber] = useState<number | undefined>(roundNumber);

  useEffect(() => {
    setSelectedRoundId(roundId);
    setSelectedRoundNumber(roundNumber);
  }, [roundId, roundNumber]);

  const { data, isLoading, refetch } = useMentorWorkspace(
    hackathonId,
    selectedRoundId,
    selectedRoundNumber
  );
  const createSessionMut = useCreateMentorshipSession(hackathonId);
  const updateSessionMut = useUpdateMentorshipSession();
  const replyQueryMut = useReplyToMentorQuery();
  const recordFeedbackMut = useRecordMentorFeedback(hackathonId);

  const [tab, setTab] = useState<"teams" | "sessions" | "queries" | "feedback" | "history">(
    externalTab || "teams"
  );

  useEffect(() => {
    if (externalTab) {
      setTab(externalTab);
    }
  }, [externalTab]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [previewTarget, setPreviewTarget] = useState<PreviewFileTarget | null>(null);

  const formatFileSize = (bytes?: number) => {
    if (!bytes) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleDownloadFile = async (fileId: string, originalName: string) => {
    try {
      const blob = await submissionsApi.fetchSubmissionFileBlob(hackathonId, fileId, "download");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = originalName || "presentation";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to download original file", "error");
    }
  };

  // Session form
  const [sessionTitle, setSessionTitle] = useState("");
  const [sessionType, setSessionType] = useState<"one_to_one" | "group">("one_to_one");
  const [sessionDate, setSessionDate] = useState("");
  const [sessionLink, setSessionLink] = useState("");
  const [sessionAgenda, setSessionAgenda] = useState("");
  const [sessionTeams, setSessionTeams] = useState<string[]>([]);

  // Query replies
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Feedback form
  const [strengthsText, setStrengthsText] = useState("");
  const [suggestionsText, setSuggestionsText] = useState("");
  const [improvementsText, setImprovementsText] = useState("");
  const [concernsText, setConcernsText] = useState("");
  const [feedbackCategory, setFeedbackCategory] = useState<
    "observation" | "concern" | "architecture" | "suggestion" | "general"
  >("observation");
  const [shareWithTeam, setShareWithTeam] = useState(true);
  const [pendingAttachments, setPendingAttachments] = useState<any[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [archNote, setArchNote] = useState("");
  const [techStackText, setTechStackText] = useState("");
  const [followUpText, setFollowUpText] = useState("");
  const [overallNote, setOverallNote] = useState("");

  // Clear staged attachments when switching team or round (prevents cross-team attachment leaks!)
  useEffect(() => {
    setPendingAttachments([]);
  }, [selectedTeamId, selectedRoundId, selectedRoundNumber]);

  if (isLoading) return <Spinner label="Loading Mentorship Workspace..." />;

  const activeRoundObj = data?.round || null;
  const activeRoundId = selectedRoundId || activeRoundObj?._id || roundId;
  const activeRoundNumber = Number(activeRoundObj?.roundNumber || selectedRoundNumber || roundNumber || 1);
  const isRound2Plus = activeRoundNumber >= 2;
  const availableRounds = data?.availableRounds || [];

  const handleUploadMentorFile = async (file: File | null) => {
    if (!file || !activeTeam) return;
    setUploadingAttachment(true);
    try {
      const res = await mentorshipApi.uploadMentorAttachment(hackathonId, activeTeam.team._id, file, {
        roundId: activeRoundId,
        roundNumber: activeRoundNumber,
      });
      if (res.attachment) {
        setPendingAttachments((prev) => [...prev, res.attachment]);
        toast(`Attached ${file.name} (PDF/DOCX). Save feedback to link it.`, "success");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to upload attachment (PDF/DOCX only)", "error");
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDownloadMentorAttachment = async (feedbackId: string, attachmentId: string, fileName: string) => {
    try {
      const blob = await mentorshipApi.downloadMentorAttachmentBlob(feedbackId, attachmentId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName || "mentor-note";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to download attachment", "error");
    }
  };

  const teams = data?.assignedTeams || [];
  const sessions = data?.sessions || [];
  const queries = data?.queries || [];
  const feedbacks = data?.feedbacks || [];

  const activeTeam =
    teams.find((t) => t.team._id === selectedTeamId) || teams[0] || null;

  const handleScheduleSession = async () => {
    const targets = sessionTeams.length > 0 ? sessionTeams : activeTeam ? [activeTeam.team._id] : [];
    if (!sessionTitle.trim() || !sessionDate || targets.length === 0) {
      toast("Provide title, date/time, and select at least one assigned team.", "info");
      return;
    }
    try {
      await createSessionMut.mutateAsync({
        teamIds: targets,
        sessionType,
        title: sessionTitle.trim(),
        agenda: sessionAgenda.trim(),
        scheduledAt: new Date(sessionDate).toISOString(),
        meetingLink: sessionLink.trim(),
        roundId: activeRoundId,
      });
      setSessionTitle("");
      setSessionAgenda("");
      setSessionLink("");
      toast("Mentorship session scheduled and team notified.", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create session", "error");
    }
  };

  const handleReplyQuery = async (queryId: string) => {
    const response = (replyDrafts[queryId] || "").trim();
    if (!response) {
      toast("Enter a response before submitting.", "info");
      return;
    }
    try {
      await replyQueryMut.mutateAsync({ queryId, response, status: "answered" });
      setReplyDrafts((prev) => ({ ...prev, [queryId]: "" }));
      toast("Reply sent to team.", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to send reply", "error");
    }
  };

  const handleRecordFeedback = async () => {
    if (!activeTeam) {
      toast("Select an assigned team first.", "info");
      return;
    }
    const splitLines = (s: string) =>
      s
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean);

    try {
      await recordFeedbackMut.mutateAsync({
        teamId: activeTeam.team._id,
        roundId: activeRoundId,
        roundNumber: activeRoundNumber,
        category: feedbackCategory,
        strengthsObserved: splitLines(strengthsText),
        technicalSuggestions: splitLines(suggestionsText),
        improvementRecommendations: splitLines(improvementsText),
        concernsRaised: splitLines(concernsText),
        architectureSuggestions: archNote.trim(),
        technologyRecommendations: splitLines(techStackText),
        followUpActions: splitLines(followUpText),
        overallGuidanceNote: overallNote.trim(),
        isSharedWithTeam: shareWithTeam,
        attachmentIds:
          pendingAttachments.length > 0
            ? pendingAttachments.map((a) => a.attachmentId).filter(Boolean)
            : undefined,
      });
      setStrengthsText("");
      setSuggestionsText("");
      setImprovementsText("");
      setConcernsText("");
      setFeedbackCategory("observation");
      setShareWithTeam(true);
      setPendingAttachments([]);
      setArchNote("");
      setTechStackText("");
      setFollowUpText("");
      setOverallNote("");
      toast("Structured mentor observation recorded (non-scoring).", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save feedback", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* Non-Scoring Isolation Banner */}
      <Card className="p-5 bg-[#E0F2FE]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-white text-[#0284C7] shrink-0">
              <Info className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#1F2937] font-[var(--font-display)]">
                Round {activeRoundNumber} — Mentor Guidance Workspace
              </h2>
              <p className="text-xs text-[#1F2937]/80">
                {data?.nonScoringNotice ||
                  "Mentorship Guidance Only (Non-Scoring): Mentor observations, attachments, sessions, and Q&A cannot assign scores or determine qualification."}
              </p>
            </div>
          </div>
          <Badge tone="info" className="self-start sm:self-center">
            {teams.length} Assigned {teams.length === 1 ? "Team" : "Teams"} · Non-Scoring
          </Badge>
        </div>

        {availableRounds.length > 1 && (
          <div className="mt-3 pt-3 border-t border-[#0284C7]/20 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase text-slate-600">Round:</span>
            {availableRounds.map((r) => {
              const isSel = Number(r.roundNumber) === activeRoundNumber;
              return (
                <button
                  key={r._id}
                  type="button"
                  onClick={() => {
                    setSelectedRoundId(r._id);
                    setSelectedRoundNumber(r.roundNumber);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-bold border-2 transition-all",
                    isSel
                      ? "bg-[#0284C7] text-white border-[var(--hackhub-ink)]"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                  )}
                >
                  R{r.roundNumber}: {r.title}
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-[#0284C7]/20 flex flex-wrap gap-2">
          {[
            { id: "teams", label: "Assigned Teams & Project Summaries", icon: Users },
            { id: "sessions", label: `Sessions (${sessions.length})`, icon: Calendar },
            { id: "queries", label: `Ask a Mentor Inbox (${queries.filter((q) => q.status === "open").length})`, icon: MessageSquare },
            { id: "feedback", label: `Feedback & Progress (${feedbacks.length})`, icon: Sparkles },
            { id: "history", label: "Mentorship History", icon: CheckCircle2 },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as any)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border-2 transition-all",
                  active
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-white text-[#1F2937] border-slate-200 hover:bg-slate-50"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </Card>

      {teams.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">
          No teams have been assigned to you as a Round 1 Mentor yet. Check back once the organizer allocates teams.
        </Card>
      ) : (
        <>
          {/* TEAM SELECTOR PILLS */}
          <div className="flex flex-wrap gap-2">
            {teams.map((t) => {
              const isSel = activeTeam?.team?._id === t.team._id;
              return (
                <button
                  key={t.team._id}
                  type="button"
                  onClick={() => setSelectedTeamId(t.team._id)}
                  className={cn(
                    "rounded-xl px-3 py-1.5 text-xs font-bold border-2 transition-all",
                    isSel
                      ? "border-[var(--hackhub-ink)] bg-[var(--hackhub-ink)] text-white"
                      : "border-slate-200 bg-white text-[#1F2937] hover:border-[var(--hackhub-ink)]"
                  )}
                >
                  {t.team.teamName}
                  {t.openQueries > 0 && (
                    <span className="ml-1.5 rounded-full bg-amber-400 text-[#1F2937] px-1.5 py-0.2 text-[10px]">
                      {t.openQueries} Q
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {tab === "teams" && activeTeam && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#1F2937]">{activeTeam.team.teamName}</h3>
                  <Badge tone={activeTeam.submission?.status === "submitted" ? "success" : "warning"}>
                    {activeTeam.submission?.status || "no submission"}
                  </Badge>
                </div>
                <p className="font-semibold text-slate-700">
                  Project: {activeTeam.submission?.title || "Not submitted yet"}
                </p>

                {isRound2Plus && activeTeam.submission?.githubLink && (
                  <div className="rounded-xl border-2 border-[#0284C7]/30 bg-[#F0F9FF] p-3.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-[#1F2937] flex items-center gap-1.5">
                        <GitBranch className="h-3.5 w-3.5 text-[#0284C7]" />
                        Submitted GitHub Repository
                      </span>
                      {activeTeam.submission.repoVisibility && (
                        <Badge tone={activeTeam.submission.repoVisibility === "private" ? "warning" : "success"}>
                          {activeTeam.submission.repoVisibility}
                        </Badge>
                      )}
                    </div>
                    <a
                      href={activeTeam.submission.githubLink}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-[#0284C7] hover:underline inline-flex items-center gap-1 break-all"
                    >
                      {activeTeam.submission.githubLink}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                    <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 font-mono">
                      <span>Branch: <strong>{activeTeam.submission.branch || "default"}</strong></span>
                      {activeTeam.submission.commitSha && (
                        <span>Commit: <strong>{String(activeTeam.submission.commitSha).slice(0, 10)}</strong></span>
                      )}
                    </div>
                    {activeTeam.submission.setupInstructions && (
                      <p className="text-[11px] text-slate-700">
                        <strong>Setup:</strong> {activeTeam.submission.setupInstructions}
                      </p>
                    )}
                    {activeTeam.executionSummary && (
                      <div className="pt-2 border-t border-sky-200 flex flex-wrap gap-2">
                        <Badge tone={activeTeam.executionSummary.status === "COMPLETED" || activeTeam.executionSummary.status === "completed" ? "success" : "warning"}>
                          Exec: {activeTeam.executionSummary.status || "pending"}
                        </Badge>
                        {(activeTeam.executionSummary.buildStatus || activeTeam.executionSummary.buildResult?.status) && (
                          <Badge tone="muted">
                            Build: {activeTeam.executionSummary.buildStatus || activeTeam.executionSummary.buildResult?.status}
                          </Badge>
                        )}
                        {(activeTeam.executionSummary.testStatus || activeTeam.executionSummary.testResult?.status) && (
                          <Badge tone="muted">
                            Tests: {activeTeam.executionSummary.testStatus || activeTeam.executionSummary.testResult?.status}
                          </Badge>
                        )}
                        {(activeTeam.executionSummary.runtimeStatus || activeTeam.executionSummary.runtimeResult?.status) && (
                          <Badge tone="muted">
                            Runtime: {activeTeam.executionSummary.runtimeStatus || activeTeam.executionSummary.runtimeResult?.status}
                          </Badge>
                        )}
                      </div>
                    )}
                    {(activeTeam.aiReport?.overallFeedback || activeTeam.aiReport?.round2Report?.["1_executiveSummary"]?.summary || activeTeam.aiReport?.executiveSummary?.summary) && (
                      <div className="pt-2 border-t border-sky-200 text-[11px] text-slate-700">
                        <strong>Read-Only AI Summary:</strong>{" "}
                        {activeTeam.aiReport.overallFeedback ||
                          activeTeam.aiReport.round2Report?.["1_executiveSummary"]?.summary ||
                          activeTeam.aiReport.executiveSummary?.summary}
                      </div>
                    )}
                  </div>
                )}
                {activeTeam.submission?.presentationFile?.fileId ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex items-start gap-2">
                        <span className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1F2937]/20 bg-[#FF6534] text-white font-extrabold text-[10px] uppercase">
                          {activeTeam.submission.presentationFile.fileType || "DECK"}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1F2937] truncate">
                            {activeTeam.submission.presentationFile.originalName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {[
                              formatFileSize(activeTeam.submission.presentationFile.sizeBytes),
                              `v${
                                activeTeam.submission.presentationFile.documentVersion ||
                                activeTeam.submission.version ||
                                1
                              }`,
                              activeTeam.submission.presentationFile.uploadedByName
                                ? `Uploaded by ${activeTeam.submission.presentationFile.uploadedByName}`
                                : null,
                              activeTeam.submission.presentationFile.uploadedAt
                                ? new Date(
                                    activeTeam.submission.presentationFile.uploadedAt
                                  ).toLocaleString()
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 shrink-0">
                        <Lock className="h-3 w-3" /> Read-only
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          const pf = activeTeam.submission.presentationFile;
                          setPreviewTarget({
                            fileId: pf.fileId,
                            name: pf.originalName || "Presentation",
                            mimeType: pf.mimeType || "",
                            fileType: pf.fileType,
                            sizeBytes: pf.sizeBytes,
                            uploadedAt: pf.uploadedAt,
                            uploadedByName: pf.uploadedByName,
                            documentVersion:
                              pf.documentVersion || activeTeam.submission.version || 1,
                          });
                        }}
                        className="h-8 px-3 bg-[#FF6534] hover:bg-[#e85525] text-white font-bold text-xs"
                      >
                        <Eye className="h-3.5 w-3.5 mr-1.5" />
                        Preview Presentation
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          handleDownloadFile(
                            activeTeam.submission.presentationFile.fileId,
                            activeTeam.submission.presentationFile.originalName
                          )
                        }
                        className="h-8 px-3 border-slate-300 bg-white text-xs font-bold text-[#1F2937]"
                      >
                        <Download className="h-3.5 w-3.5 mr-1.5" />
                        Download Original
                      </Button>
                    </div>
                  </div>
                ) : activeTeam.submission?.presentationFile?.originalName ? (
                  <p className="text-slate-600 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-[#FF6534]" />
                    Presentation: <strong>{activeTeam.submission.presentationFile.originalName}</strong>
                  </p>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 p-2.5 text-slate-400">
                    No presentation uploaded by this team yet.
                  </div>
                )}

                {Array.isArray(activeTeam.submission?.supportingDocuments) &&
                  activeTeam.submission.supportingDocuments.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-1.5">
                      <p className="font-bold uppercase text-[10px] text-slate-500">
                        Supporting Documents ({activeTeam.submission.supportingDocuments.length})
                      </p>
                      <div className="space-y-1.5">
                        {activeTeam.submission.supportingDocuments.map((sd: any) => (
                          <div
                            key={sd.fileId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-800 truncate">{sd.originalName}</p>
                              <p className="text-[10px] font-mono text-slate-500">
                                {(sd.fileType || "FILE").toUpperCase()} ·{" "}
                                {formatFileSize(sd.sizeBytes)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setPreviewTarget({
                                    fileId: sd.fileId,
                                    name: sd.originalName || "Supporting Document",
                                    mimeType: sd.mimeType || "",
                                    fileType: sd.fileType,
                                    sizeBytes: sd.sizeBytes,
                                    uploadedAt: sd.uploadedAt,
                                    uploadedByName: sd.uploadedByName,
                                    documentVersion: sd.documentVersion || 1,
                                  })
                                }
                                className="h-7 px-2 text-[11px] font-bold"
                              >
                                <Eye className="h-3 w-3 mr-1" /> Preview
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleDownloadFile(sd.fileId, sd.originalName)}
                                className="h-7 px-2 text-[11px] font-bold"
                              >
                                <Download className="h-3 w-3 mr-1" /> Download
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                <div className="pt-2 border-t border-slate-100">
                  <p className="font-bold uppercase text-[10px] text-slate-500 mb-1">Team Members</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(activeTeam.team.members || []).map((m: any, idx: number) => (
                      <Badge key={idx} tone="default">
                        {m.user?.name || m.name || "Member"}
                      </Badge>
                    ))}
                  </div>
                </div>
              </Card>

              <Card className="p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#1F2937]">Read-Only AI Evaluation Summary</h3>
                  <Badge tone="info">
                    {activeTeam.aiReport?.status === "completed"
                      ? `${activeTeam.aiReport.totalScore}/100`
                      : "Pending"}
                  </Badge>
                </div>
                {activeTeam.aiReport ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {(activeTeam.aiReport.criterionScores || []).map((cs: any) => (
                        <div key={cs.key} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                          <span className="font-bold block text-slate-700">{cs.key.replace(/_/g, " ")}</span>
                          <span className="text-[#FF6534] font-extrabold">
                            {cs.score}/{cs.maxScore}
                          </span>
                        </div>
                      ))}
                    </div>
                    {activeTeam.aiReport.improvementSuggestions?.length > 0 && (
                      <div>
                        <p className="font-bold text-[10px] uppercase text-slate-500 mb-1">AI Suggested Focus Areas</p>
                        <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                          {activeTeam.aiReport.improvementSuggestions.slice(0, 3).map((s: string, i: number) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-slate-500">AI evaluation report has not run yet.</p>
                )}
              </Card>
            </div>
          )}

          {tab === "sessions" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-5 space-y-3 text-xs">
                <h3 className="text-base font-bold text-[#1F2937]">Schedule Mentorship Session</h3>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={sessionType}
                    onChange={(e) => setSessionType(e.target.value as any)}
                    className="rounded-xl border-2 border-slate-200 bg-white px-3 py-2 font-semibold"
                  >
                    <option value="one_to_one">One-to-One Session</option>
                    <option value="group">Group Session</option>
                  </select>
                  <Input
                    type="datetime-local"
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                  />
                </div>
                <Input
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  placeholder="Session title (e.g., Architecture Deep-Dive)"
                />
                <Input
                  value={sessionLink}
                  onChange={(e) => setSessionLink(e.target.value)}
                  placeholder="Meeting link or room location"
                />
                <Textarea
                  rows={2}
                  value={sessionAgenda}
                  onChange={(e) => setSessionAgenda(e.target.value)}
                  placeholder="Session agenda"
                />
                {sessionType === "group" && (
                  <div className="flex flex-wrap gap-2">
                    {teams.map((t) => (
                      <label key={t.team._id} className="flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={sessionTeams.includes(t.team._id)}
                          onChange={(e) =>
                            setSessionTeams((prev) =>
                              e.target.checked
                                ? [...prev, t.team._id]
                                : prev.filter((id) => id !== t.team._id)
                            )
                          }
                        />
                        {t.team.teamName}
                      </label>
                    ))}
                  </div>
                )}
                <Button onClick={handleScheduleSession} disabled={createSessionMut.isPending}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Schedule Session
                </Button>
              </Card>

              <Card className="p-5 space-y-3 text-xs">
                <h3 className="text-base font-bold text-[#1F2937]">Scheduled &amp; Past Sessions</h3>
                <div className="space-y-2.5 max-h-96 overflow-y-auto">
                  {sessions.map((s) => (
                    <div key={s._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#1F2937]">{s.title}</span>
                        <Badge tone={s.status === "completed" ? "success" : "info"}>
                          {s.sessionType.replace(/_/g, "-")} · {s.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-600 flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {formatDate(s.scheduledAt)} · Teams:{" "}
                        {s.teams.map((tm) => tm.teamName).join(", ")}
                      </p>
                      {s.status === "scheduled" && (
                        <div className="pt-1 flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => updateSessionMut.mutate({ sessionId: s._id, status: "completed" })}
                          >
                            Mark Completed
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                  {sessions.length === 0 && <p className="text-slate-500">No sessions scheduled yet.</p>}
                </div>
              </Card>
            </div>
          )}

          {tab === "queries" && (
            <Card className="p-5 space-y-3 text-xs">
              <h3 className="text-base font-bold text-[#1F2937]">Ask a Mentor — Team Queries</h3>
              {queries.length === 0 ? (
                <p className="text-slate-500 py-4 text-center">No questions submitted by your assigned teams yet.</p>
              ) : (
                <div className="space-y-3">
                  {queries.map((q) => {
                    const tmName = typeof q.team === "object" ? q.team.teamName : q.team;
                    return (
                      <div key={q._id} className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-[#1F2937]">
                            [{tmName}] {q.subject}
                          </span>
                          <Badge tone={q.status === "open" ? "warning" : "success"}>{q.status}</Badge>
                        </div>
                        <p className="text-slate-700">{q.question}</p>
                        {q.response ? (
                          <div className="rounded-lg bg-white border border-emerald-200 p-2.5 text-emerald-950">
                            <strong>Your Reply:</strong> {q.response}
                          </div>
                        ) : (
                          <div className="flex gap-2 pt-1">
                            <Input
                              value={replyDrafts[q._id] || ""}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({ ...prev, [q._id]: e.target.value }))
                              }
                              placeholder="Write mentorship response..."
                            />
                            <Button size="sm" onClick={() => handleReplyQuery(q._id)}>
                              <Send className="h-3.5 w-3.5 mr-1" /> Reply
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {tab === "feedback" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-5 space-y-3 text-xs">
                <h3 className="text-base font-bold text-[#1F2937]">
                  Record Mentor Observation for {activeTeam?.team?.teamName}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    aria-label="Observation category"
                    value={feedbackCategory}
                    onChange={(e) => setFeedbackCategory(e.target.value as any)}
                    className="rounded-xl border-2 border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#1F2937]"
                  >
                    <option value="observation">General Observation</option>
                    <option value="concern">Technical Concern</option>
                    <option value="architecture">Architecture Note</option>
                    <option value="suggestion">Improvement Suggestion</option>
                    <option value="general">General Guidance</option>
                  </select>
                  <label className="flex items-center gap-2 rounded-xl border-2 border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareWithTeam}
                      onChange={(e) => setShareWithTeam(e.target.checked)}
                      className="h-4 w-4 accent-[#FF6534]"
                    />
                    Share with team on published results
                  </label>
                </div>
                <Textarea
                  rows={2}
                  value={strengthsText}
                  onChange={(e) => setStrengthsText(e.target.value)}
                  placeholder="Strengths observed (one per line)"
                />
                <Textarea
                  rows={2}
                  value={concernsText}
                  onChange={(e) => setConcernsText(e.target.value)}
                  placeholder="Concerns / risks raised (one per line, non-scoring)"
                />
                <Textarea
                  rows={2}
                  value={suggestionsText}
                  onChange={(e) => setSuggestionsText(e.target.value)}
                  placeholder="Technical suggestions (one per line)"
                />
                <Textarea
                  rows={2}
                  value={improvementsText}
                  onChange={(e) => setImprovementsText(e.target.value)}
                  placeholder="Improvement recommendations (one per line)"
                />
                <Input
                  value={archNote}
                  onChange={(e) => setArchNote(e.target.value)}
                  placeholder="Architecture suggestions"
                />
                <Input
                  value={techStackText}
                  onChange={(e) => setTechStackText(e.target.value)}
                  placeholder="Recommended technologies (one per line)"
                />
                <Textarea
                  rows={2}
                  value={followUpText}
                  onChange={(e) => setFollowUpText(e.target.value)}
                  placeholder="Follow-up action items for progress tracking (one per line)"
                />
                <Textarea
                  rows={2}
                  value={overallNote}
                  onChange={(e) => setOverallNote(e.target.value)}
                  placeholder="Overall guidance summary"
                />
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[11px] text-slate-700 flex items-center gap-1">
                      <Paperclip className="h-3.5 w-3.5" /> Optional PDF/DOCX Attachment
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1 text-[11px] font-bold hover:bg-slate-100">
                      <Upload className="h-3 w-3" />
                      {uploadingAttachment ? "Uploading..." : "Attach PDF/DOCX"}
                      <input
                        type="file"
                        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        className="hidden"
                        disabled={uploadingAttachment}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.target.value = "";
                          handleUploadMentorFile(f);
                        }}
                      />
                    </label>
                  </div>
                  {pendingAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {pendingAttachments.map((att: any, idx: number) => (
                        <span
                          key={att.attachmentId || idx}
                          className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-300 px-2.5 py-0.5 text-[10px] font-semibold"
                        >
                          <FileText className="h-3 w-3 text-[#0284C7]" />
                          {att.fileName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <Button onClick={handleRecordFeedback} disabled={recordFeedbackMut.isPending || uploadingAttachment}>
                  Save Mentor Observation (Non-Scoring)
                </Button>
              </Card>

              <Card className="p-5 space-y-3 text-xs">
                <h3 className="text-base font-bold text-[#1F2937]">Recorded Feedback &amp; Team Progress</h3>
                <div className="space-y-3 max-h-[500px] overflow-y-auto">
                  {feedbacks.map((fb) => {
                    const tmName = typeof fb.team === "object" ? fb.team.teamName : fb.team;
                    return (
                      <div key={fb._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                          <div className="flex items-center gap-1.5">
                            <span>{tmName}</span>
                            {(fb as any).category && (
                              <Badge tone="warning">
                                {String((fb as any).category).replace(/_/g, " ")}
                              </Badge>
                            )}
                          </div>
                          <span className="text-slate-400">{formatDate(fb.createdAt)}</span>
                        </div>
                        {fb.overallGuidanceNote && <p className="text-slate-700">{fb.overallGuidanceNote}</p>}
                        {Array.isArray((fb as any).concernsRaised) && (fb as any).concernsRaised.length > 0 && (
                          <div className="text-[11px] text-rose-800">
                            <strong>Concerns:</strong> {(fb as any).concernsRaised.join("; ")}
                          </div>
                        )}
                        {Array.isArray((fb as any).attachments) && (fb as any).attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {(fb as any).attachments.map((att: any) => (
                              <button
                                key={att.attachmentId}
                                type="button"
                                onClick={() =>
                                  handleDownloadMentorAttachment(fb._id, att.attachmentId, att.fileName)
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-300 px-2.5 py-0.5 text-[10px] font-bold text-[#0284C7] hover:bg-sky-50"
                              >
                                <Download className="h-3 w-3" /> {att.fileName}
                              </button>
                            ))}
                          </div>
                        )}
                        {fb.followUpActions.length > 0 && (
                          <div className="space-y-1 pt-1">
                            <p className="text-[10px] font-bold uppercase text-slate-500">Follow-up Progress</p>
                            {fb.followUpActions.map((act) => (
                              <div key={act._id} className="flex items-center gap-2 bg-white rounded-lg p-2 border border-slate-100">
                                <CheckCircle2
                                  className={cn(
                                    "h-4 w-4 shrink-0",
                                    act.addressed ? "text-emerald-600" : "text-slate-300"
                                  )}
                                />
                                <div>
                                  <p className={act.addressed ? "line-through text-slate-500" : "text-slate-800"}>
                                    {act.actionText}
                                  </p>
                                  {act.teamNote && <p className="text-[10px] text-emerald-700">Team note: {act.teamNote}</p>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {feedbacks.length === 0 && <p className="text-slate-500">No feedback logged yet.</p>}
                </div>
              </Card>
            </div>
          )}

          {tab === "history" && (
            <div className="space-y-4 text-xs">
              <Card className="p-5 space-y-3">
                <h3 className="text-base font-bold text-[#1F2937]">
                  Completed Mentorship History &amp; Answered Queries
                </h3>
                <p className="text-slate-500">
                  Historical log of non-scoring guidance sessions, Q&amp;A replies, and team action progress.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-2">
                    <p className="font-bold text-[#1F2937] uppercase text-[11px]">Past Sessions</p>
                    {sessions.filter((s) => s.status === "completed").length === 0 ? (
                      <p className="text-slate-500">No completed sessions recorded yet.</p>
                    ) : (
                      sessions
                        .filter((s) => s.status === "completed")
                        .map((s) => (
                          <div key={s._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                            <p className="font-bold text-[#1F2937]">{s.title}</p>
                            <p className="text-[11px] text-slate-500">{formatDate(s.scheduledAt)}</p>
                            {s.summaryNotes && <p className="text-slate-700">{s.summaryNotes}</p>}
                          </div>
                        ))
                    )}
                  </div>
                  <div className="space-y-2">
                    <p className="font-bold text-[#1F2937] uppercase text-[11px]">Answered Team Queries</p>
                    {queries.filter((q) => q.status !== "open").length === 0 ? (
                      <p className="text-slate-500">No answered queries yet.</p>
                    ) : (
                      queries
                        .filter((q) => q.status !== "open")
                        .map((q) => (
                          <div key={q._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                            <p className="font-bold text-[#1F2937]">{q.subject}</p>
                            <p className="text-slate-600">Q: {q.question}</p>
                            <p className="text-emerald-700 font-medium">Reply: {q.response}</p>
                          </div>
                        ))
                    )}
                  </div>
                </div>
              </Card>
            </div>
          )}
        </>
      )}

      <PresentationPreviewModal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        hackathonId={hackathonId}
        file={previewTarget}
        onDownloadOriginal={handleDownloadFile}
      />
    </div>
  );
}
