import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Scale,
  User,
  MessageSquare,
  Sparkles,
  Send,
  HelpCircle,
  ShieldCheck,
  CheckCircle2,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Dialog } from "@/components/ui/Dialog";
import { useOpenThread, useSendMessage } from "@/hooks/useConversations";
import { StudentMentorshipHub } from "./StudentMentorshipHub";
import { useToast } from "@/hooks/useToast";
import { initials } from "@/lib/utils";
import type { StudentWorkspaceData, WorkspaceJudge } from "@/api/studentWorkspace";

interface JudgesSectionProps {
  data: StudentWorkspaceData;
}

export function JudgesSection({ data }: JudgesSectionProps) {
  const { judges, hackathon, team } = data;
  const navigate = useNavigate();
  const { toast } = useToast();
  const { myJudgeTeam: openJudgeThreadMut } = useOpenThread();

  const [selectedJudge, setSelectedJudge] = useState<WorkspaceJudge | null>(null);
  const [questionSubject, setQuestionSubject] = useState("");
  const [questionBody, setQuestionBody] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleOpenAskModal = (judge: WorkspaceJudge) => {
    setSelectedJudge(judge);
    setQuestionSubject("");
    setQuestionBody("");
  };

  const handleSendQuestion = async () => {
    if (!selectedJudge || !questionBody.trim()) {
      toast("Please enter your question before sending.", "info");
      return;
    }

    if (!team) {
      toast("You must be part of a team to consult judges.", "info");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await openJudgeThreadMut.mutateAsync({
        hackathonId: hackathon._id,
        judgeId: selectedJudge._id,
      });

      const conversationId = res.conversation._id;
      const fullMessage = questionSubject.trim()
        ? `[Subject: ${questionSubject.trim()}]\n\n${questionBody.trim()}`
        : questionBody.trim();

      // Send the initial message to this thread
      // We can use the apiClient or directly route to /student/messages with this thread open
      navigate("/student/messages", {
        state: {
          conversationId,
          initialDraft: fullMessage,
        },
      });

      toast(`Connected to ${selectedJudge.name}. Redirecting to message thread...`, "success");
      setSelectedJudge(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to open judge communication channel", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {team && <StudentMentorshipHub hackathonId={hackathon._id} />}

      {/* 1. Header Banner */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <Badge tone="primary">Mentorship & Clarifications</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Connect with Judges
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Controlled, professional communication channel to seek guidance or clarify technical questions with assigned judges.
            </p>
          </div>
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
            {judges.length} Assigned Judges
          </div>
        </div>
      </div>

      {/* 2. Guidelines Notice */}
      <Card className="p-4 border-2 border-blue-200 bg-blue-50/50">
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
          <div className="text-xs text-blue-900 space-y-1">
            <p className="font-bold">Judge Communication Policy</p>
            <p>
              Direct conversations with judges are recorded and monitored for fair evaluation. Inquiries should focus on problem scope, architectural guidance, or domain clarification. Confidential scoring details and private judge notes are strictly protected.
            </p>
          </div>
        </div>
      </Card>

      {/* 3. Judges List */}
      {judges.length === 0 ? (
        <Card className="p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-100 text-slate-500 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <Scale className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            No judges assigned yet
          </h3>
          <p className="mt-1 text-xs text-[--color-muted] max-w-sm mx-auto">
            Organizers will assign industry judges and mentors once the judging rounds commence.
          </p>
        </Card>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {judges.map((judge) => (
            <Card
              key={judge._id}
              className="p-5 flex flex-col justify-between hover:border-[var(--hackhub-orange)] hover:shadow-md transition-all"
            >
              <div>
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
                    {initials(judge.name)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-base text-[var(--hackhub-ink)] truncate">
                      {judge.name}
                    </h4>
                    <span className="text-xs text-[--color-muted] block truncate">
                      Assigned Hackathon Judge
                    </span>
                  </div>
                </div>

                {judge.expertise && judge.expertise.length > 0 && (
                  <div className="mt-4">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[--color-muted] mb-1.5">
                      Expertise
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {judge.expertise.map((exp, i) => (
                        <span
                          key={i}
                          className="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                        >
                          {exp}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-5 pt-3 border-t border-[--color-border]">
                <Button
                  onClick={() => handleOpenAskModal(judge)}
                  size="sm"
                  className="w-full gap-1.5 text-xs font-bold"
                >
                  <MessageSquare className="h-3.5 w-3.5" /> Ask a Question
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Ask Question Dialog */}
      {selectedJudge && (
        <Dialog
          open={!!selectedJudge}
          onClose={() => setSelectedJudge(null)}
          title={`Ask ${selectedJudge.name} a Question`}
          description="Send a technical question or clarification request to this judge. Responses will be visible in your Messages tab."
        >
          <div className="space-y-4 pt-2">
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                Subject
              </label>
              <Input
                placeholder="e.g. Architecture question regarding API throughput constraint"
                value={questionSubject}
                onChange={(e) => setQuestionSubject(e.target.value)}
                className="mt-1"
              />
            </div>

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                Question Details *
              </label>
              <Textarea
                rows={4}
                placeholder="Explain what your team is working on, the specific question, and any context..."
                value={questionBody}
                onChange={(e) => setQuestionBody(e.target.value)}
                className="mt-1"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => setSelectedJudge(null)}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSendQuestion}
                loading={isSubmitting}
                disabled={!questionBody.trim()}
                className="gap-1.5 font-bold"
              >
                <Send className="h-4 w-4" /> Send Question
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
