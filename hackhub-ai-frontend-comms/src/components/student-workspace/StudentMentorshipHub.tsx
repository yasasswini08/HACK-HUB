import { useState } from "react";
import {
  Calendar,
  MessageSquare,
  Send,
  CheckCircle2,
  Clock,
  Sparkles,
  Info,
  Download,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { mentorshipApi } from "@/api/mentorship";
import {
  useStudentMentorshipDashboard,
  useSubmitStudentMentorQuery,
  useUpdateFollowUpActionProgress,
} from "@/hooks/useMentorship";
import { useToast } from "@/hooks/useToast";
import { cn, formatDate } from "@/lib/utils";

export function StudentMentorshipHub({ hackathonId }: { hackathonId: string }) {
  const { toast } = useToast();
  const { data, isLoading, refetch } = useStudentMentorshipDashboard(hackathonId);
  const submitQueryMut = useSubmitStudentMentorQuery(hackathonId);
  const toggleActionMut = useUpdateFollowUpActionProgress();

  const [subject, setSubject] = useState("");
  const [question, setQuestion] = useState("");
  const [teamNotes, setTeamNotes] = useState<Record<string, string>>({});

  if (isLoading || !data) return null;

  const handleAsk = async () => {
    if (!subject.trim() || !question.trim()) {
      toast("Enter both a subject and your question for your mentor.", "info");
      return;
    }
    try {
      await submitQueryMut.mutateAsync({ subject: subject.trim(), question: question.trim() });
      setSubject("");
      setQuestion("");
      toast("Question sent to your Round 1 mentor.", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to submit mentor question", "error");
    }
  };

  const handleToggleFollowUp = async (feedbackId: string, actionId: string, currentAddressed: boolean) => {
    try {
      await toggleActionMut.mutateAsync({
        feedbackId,
        actionId,
        addressed: !currentAddressed,
        teamNote: teamNotes[actionId],
      });
      toast(!currentAddressed ? "Marked follow-up action addressed." : "Re-opened follow-up item.", "success");
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update progress", "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Round 1 Mentorship Header */}
      <Card className="p-5 bg-[#E0F2FE]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-white text-[#0284C7] shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#1F2937]">
                Round 1 — Assigned Mentor &amp; Guidance Hub
              </h3>
              <p className="text-xs text-[#1F2937]/80">
                {data.assignedMentor
                  ? `Assigned Mentor: ${data.assignedMentor.name} (${data.assignedMentor.availabilityStatus})`
                  : "No mentor assigned to your team yet."}
              </p>
            </div>
          </div>
          <Badge tone="info" className="text-[11px]">
            Guidance Only · Non-Scoring
          </Badge>
        </div>
        <p className="mt-2.5 text-[11px] text-[#1F2937]/75 flex items-center gap-1.5">
          <Info className="h-3.5 w-3.5 shrink-0" />
          {data.nonScoringNotice}
        </p>
      </Card>

      {data.assignedMentor && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Ask a Mentor */}
          <Card className="p-5 space-y-3 text-xs">
            <h4 className="text-sm font-bold text-[#1F2937] flex items-center gap-1.5">
              <MessageSquare className="h-4 w-4 text-[#FF6534]" />
              Ask a Mentor ({data.assignedMentor.name})
            </h4>
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Topic / Question Subject"
            />
            <Textarea
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask technical questions, architecture doubts, or request deck feedback..."
            />
            <Button size="sm" onClick={handleAsk} disabled={submitQueryMut.isPending}>
              <Send className="h-3.5 w-3.5 mr-1" /> Send Question
            </Button>

            {data.queries.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2 max-h-60 overflow-y-auto">
                {data.queries.map((q) => (
                  <div key={q._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                    <div className="flex justify-between font-bold">
                      <span>{q.subject}</span>
                      <Badge tone={q.status === "open" ? "warning" : "success"}>{q.status}</Badge>
                    </div>
                    <p className="text-slate-600">{q.question}</p>
                    {q.response && (
                      <div className="rounded-lg bg-white border border-emerald-200 p-2 text-emerald-950">
                        <strong>Mentor Reply:</strong> {q.response}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Mentorship Sessions & Follow-up Guidance */}
          <div className="space-y-5">
            <Card className="p-5 space-y-3 text-xs">
              <h4 className="text-sm font-bold text-[#1F2937] flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-[#0284C7]" />
                Scheduled Sessions ({data.sessions.length})
              </h4>
              {data.sessions.length === 0 ? (
                <p className="text-slate-500">No mentorship sessions scheduled yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.sessions.map((s) => (
                    <div key={s._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="flex justify-between font-bold">
                        <span>{s.title}</span>
                        <Badge tone={s.status === "completed" ? "success" : "info"}>{s.status}</Badge>
                      </div>
                      <p className="text-[11px] text-slate-600 flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {formatDate(s.scheduledAt)} ({s.durationMinutes} mins)
                      </p>
                      {s.meetingLink && (
                        <a
                          href={s.meetingLink}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-bold text-[#0284C7] underline"
                        >
                          Join Meeting Link
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-3 text-xs">
              <h4 className="text-sm font-bold text-[#1F2937] flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Mentor Feedback &amp; Progress Tracking ({data.feedbacks.length})
              </h4>
              {data.feedbacks.length === 0 ? (
                <p className="text-slate-500">No structured feedback recorded yet.</p>
              ) : (
                <div className="space-y-3 max-h-72 overflow-y-auto">
                  {data.feedbacks.map((fb) => (
                    <div key={fb._id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="warning" className="text-[10px]">
                          Mentor Observation (Non-Scoring)
                        </Badge>
                        {(fb as any).category && (
                          <Badge tone="info" className="text-[10px]">
                            {String((fb as any).category).replace(/_/g, " ")}
                          </Badge>
                        )}
                      </div>
                      {fb.overallGuidanceNote && <p className="text-slate-700">{fb.overallGuidanceNote}</p>}
                      {Array.isArray((fb as any).concernsRaised) && (fb as any).concernsRaised.length > 0 && (
                        <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                          <strong>Concerns Raised:</strong> {(fb as any).concernsRaised.join("; ")}
                        </div>
                      )}
                      {Array.isArray((fb as any).attachments) && (fb as any).attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {(fb as any).attachments.map((att: any) => (
                            <button
                              key={att.attachmentId}
                              type="button"
                              onClick={async () => {
                                try {
                                  const blob = await mentorshipApi.downloadMentorAttachmentBlob(
                                    fb._id,
                                    att.attachmentId
                                  );
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement("a");
                                  a.href = url;
                                  a.download = att.fileName || "mentor-note";
                                  document.body.appendChild(a);
                                  a.click();
                                  a.remove();
                                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                                } catch (e) {
                                  toast(
                                    e instanceof Error ? e.message : "Failed to download attachment",
                                    "error"
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-300 px-2.5 py-0.5 text-[10px] font-bold text-[#0284C7] hover:bg-sky-50"
                            >
                              <Download className="h-3 w-3" /> {att.fileName}
                            </button>
                          ))}
                        </div>
                      )}
                      {fb.technicalSuggestions.length > 0 && (
                        <ul className="list-disc pl-4 text-slate-600">
                          {fb.technicalSuggestions.map((ts, i) => (
                            <li key={i}>{ts}</li>
                          ))}
                        </ul>
                      )}
                      {fb.followUpActions.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <p className="text-[10px] font-bold uppercase text-slate-500">Follow-up Items</p>
                          {fb.followUpActions.map((act) => (
                            <div key={act._id} className="rounded-lg bg-white border border-slate-200 p-2 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className={cn("font-semibold", act.addressed && "line-through text-slate-400")}>
                                  {act.actionText}
                                </span>
                                <Button
                                  size="sm"
                                  variant={act.addressed ? "outline" : "primary"}
                                  onClick={() => handleToggleFollowUp(fb._id, act._id, act.addressed)}
                                >
                                  {act.addressed ? "Addressed" : "Mark Addressed"}
                                </Button>
                              </div>
                              <Input
                                value={teamNotes[act._id] ?? act.teamNote ?? ""}
                                onChange={(e) =>
                                  setTeamNotes((prev) => ({ ...prev, [act._id]: e.target.value }))
                                }
                                placeholder="Optional progress note for mentor..."
                                className="h-7 text-[11px]"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
