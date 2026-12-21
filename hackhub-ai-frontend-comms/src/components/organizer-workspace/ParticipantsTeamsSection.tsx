import { useState, useEffect } from "react";
import {
  Users,
  UserCheck,
  CreditCard,
  Sparkles,
  Lock,
  Target,
  GitBranch,
  Search,
  IndianRupee,
  Check,
  X,
  ArrowRight,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathonRegistrations } from "@/hooks/useRegistrations";
import { usePendingPayments, useVerifyPayment } from "@/hooks/useRegistrationWizard";
import { useHackathonPayments } from "@/hooks/usePayments";
import { useOrganizerGithubChangeRequests } from "@/hooks/useGithubChangeRequests";
import { TeamFormationPanel, TeamFinalisationPanel } from "./TeamFormationAndFinalisation";
import { ProblemBankAllocationPanel } from "./ProblemBankAllocationPanel";
import { OrganizerGithubRequestsSection } from "./OrganizerGithubRequestsSection";
import { formatDate, cn, computeRegistrationStatus } from "@/lib/utils";
import type { Hackathon } from "@/types";

export type ParticipantsTeamsSubTab =
  | "registrations"
  | "payments"
  | "formation"
  | "finalisation"
  | "problems"
  | "github-requests";

const VALID_PARTICIPANTS_TABS: ParticipantsTeamsSubTab[] = [
  "registrations",
  "payments",
  "formation",
  "finalisation",
  "problems",
  "github-requests",
];

interface ParticipantsTeamsSectionProps {
  hackathon: Hackathon;
  initialTab?: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ParticipantsTeamsSection({
  hackathon: h,
  initialTab,
  toast,
}: ParticipantsTeamsSectionProps) {
  const { data: pendingPaymentsData } = usePendingPayments(h._id);
  const { data: githubData } = useOrganizerGithubChangeRequests({ status: "pending" });

  const pendingPaymentsCount = pendingPaymentsData?.payments?.length ?? 0;
  const pendingGithubCount = githubData?.counts?.pending ?? 0;

  const [activeTab, setActiveTab] = useState<ParticipantsTeamsSubTab>(
    initialTab && VALID_PARTICIPANTS_TABS.includes(initialTab as ParticipantsTeamsSubTab)
      ? (initialTab as ParticipantsTeamsSubTab)
      : "registrations"
  );

  useEffect(() => {
    if (initialTab && VALID_PARTICIPANTS_TABS.includes(initialTab as ParticipantsTeamsSubTab)) {
      setActiveTab(initialTab as ParticipantsTeamsSubTab);
    }
  }, [initialTab]);

  const tabs: Array<{
    id: ParticipantsTeamsSubTab;
    label: string;
    icon: typeof Users;
    badge?: number;
  }> = [
    { id: "registrations", label: "A. Registrations", icon: UserCheck },
    { id: "payments", label: "B. Payments", icon: CreditCard, badge: pendingPaymentsCount },
    { id: "formation", label: "C. Team Formation", icon: Sparkles },
    { id: "finalisation", label: "D. Team Finalisation", icon: Lock },
    { id: "problems", label: "E. Problem Bank & Allocation", icon: Target },
    { id: "github-requests", label: "GitHub Requests", icon: GitBranch, badge: pendingGithubCount },
  ];

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
                Participants &amp; Teams
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Manage participant registrations, payment verification, team formation, team finalisation, and problem allocation.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <StatusBadge status={computeRegistrationStatus(h)} />
            <Badge tone="primary">
              {h.registrationCount} / {h.maxRegistrations} registered
            </Badge>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all border-2",
                  isActive
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-slate-50 text-[#1F2937]/75 border-slate-200 hover:bg-[#F0F9FF] hover:border-[var(--hackhub-ink)]/40"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {typeof tab.badge === "number" && tab.badge > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                      isActive ? "bg-white text-[#FF6534]" : "bg-amber-100 text-amber-900 border border-amber-300"
                    )}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "registrations" && (
        <RegistrationsSubsection
          hackathonId={h._id}
          onGoToPayments={() => setActiveTab("payments")}
        />
      )}

      {activeTab === "payments" && (
        <PaymentsSubsection hackathonId={h._id} toast={toast} />
      )}

      {activeTab === "formation" && (
        <TeamFormationPanel
          hackathonId={h._id}
          hackathon={h}
          toast={toast}
          onGoToFinalisation={() => setActiveTab("finalisation")}
        />
      )}

      {activeTab === "finalisation" && (
        <TeamFinalisationPanel hackathonId={h._id} hackathon={h} toast={toast} />
      )}

      {activeTab === "problems" && (
        <ProblemBankAllocationPanel hackathonId={h._id} hackathon={h} toast={toast} />
      )}

      {activeTab === "github-requests" && <OrganizerGithubRequestsSection />}
    </div>
  );
}

// =============================================
// A. REGISTRATIONS SUBSECTION
// =============================================
function RegistrationsSubsection({
  hackathonId,
  onGoToPayments,
}: {
  hackathonId: string;
  onGoToPayments: () => void;
}) {
  const { data, isLoading } = useHackathonRegistrations(hackathonId);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState("all");

  if (isLoading) return <Spinner label="Loading registrations..." />;

  const regs = data?.registrations ?? [];

  const filtered = regs.filter((r) => {
    const s = typeof r.student === "string" ? null : r.student;
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (modeFilter !== "all" && r.teamFormationMode !== modeFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const name = (s?.name || "").toLowerCase();
      const email = (s?.email || "").toLowerCase();
      const domain = (r.preferredDomain || s?.preferredDomain || "").toLowerCase();
      if (!name.includes(q) && !email.includes(q) && !domain.includes(q)) return false;
    }
    return true;
  });

  const registeredCount = regs.filter((r) => r.status === "registered").length;
  const pendingPayCount = regs.filter((r) => r.status === "pending_payment" || r.status === "payment_review").length;
  const withdrawnCount = regs.filter((r) => r.status === "withdrawn" || r.status === "rejected").length;

  return (
    <div className="space-y-4">
      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 font-mono">Total Records</p>
          <p className="text-xl font-bold text-[#1F2937] mt-0.5">{regs.length}</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 font-mono">Confirmed</p>
          <p className="text-xl font-bold text-emerald-700 mt-0.5">{registeredCount}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 font-mono">Payment Pending</p>
          <p className="text-xl font-bold text-amber-700 mt-0.5">{pendingPayCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 font-mono">Withdrawn / Rejected</p>
          <p className="text-xl font-bold text-slate-700 mt-0.5">{withdrawnCount}</p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by student name, email, or domain..."
            className="pl-8 text-xs h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-xs h-9 w-40">
            <option value="all">All Statuses</option>
            <option value="registered">Registered</option>
            <option value="payment_review">Payment Review</option>
            <option value="pending_payment">Pending Payment</option>
            <option value="draft">Draft</option>
            <option value="withdrawn">Withdrawn</option>
            <option value="rejected">Rejected</option>
          </Select>
          <Select value={modeFilter} onChange={(e) => setModeFilter(e.target.value)} className="text-xs h-9 w-40">
            <option value="all">All Modes</option>
            <option value="existing_team">Existing Team</option>
            <option value="individual">Individual (AI)</option>
          </Select>
        </div>
      </div>

      {regs.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No registrations yet"
          description="Once students register, their records will appear here."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title="No matching registrations"
          description="Try clearing your search query or status filter."
        />
      ) : (
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
          <CardContent className="divide-y divide-[--color-border] p-0">
            {filtered.map((r) => {
              const s = typeof r.student === "string" ? null : r.student;
              const isPaymentAction = r.status === "payment_review" || r.status === "pending_payment";
              return (
                <div key={r._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 hover:bg-slate-50/70">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-[--color-text]">{s?.name ?? "Student"}</p>
                      <StatusBadge status={r.status} />
                      {r.teamFormationMode && (
                        <Badge tone="muted" className="text-[10px] capitalize">
                          {r.teamFormationMode.replace(/_/g, " ")}
                        </Badge>
                      )}
                      {r.team ? (
                        <Badge tone="success" className="text-[10px]">Team Assigned</Badge>
                      ) : (
                        <Badge tone="warning" className="text-[10px]">Unassigned</Badge>
                      )}
                    </div>
                    <p className="text-xs text-[--color-muted]">{s?.email}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px] text-slate-600">
                      {(r.preferredDomain || s?.preferredDomain) && (
                        <span className="rounded bg-[#F0F9FF] border border-[#BAE6FD] px-1.5 py-0.5 font-semibold text-[#0284C7]">
                          {r.preferredDomain || s?.preferredDomain}
                        </span>
                      )}
                      {(r.experienceLevel || s?.experienceLevel) && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 capitalize">
                          {r.experienceLevel || s?.experienceLevel}
                        </span>
                      )}
                      {(r.skills || s?.skills || []).slice(0, 4).map((sk, idx) => (
                        <span key={idx} className="rounded bg-slate-50 border border-slate-200 px-1.5 py-0.5">
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isPaymentAction && (
                      <Button size="sm" variant="outline" onClick={onGoToPayments} className="text-xs font-bold">
                        Verify Payment <ArrowRight className="h-3 w-3 ml-1" />
                      </Button>
                    )}
                    <span className="text-xs font-mono text-[--color-muted]">
                      {formatDate(r.registeredAt || r.withdrawnAt || "", false)}
                    </span>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// =============================================
// B. PAYMENTS SUBSECTION
// =============================================
function PaymentsSubsection({
  hackathonId,
  toast,
}: {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: pendingData, isLoading: pendingLoading } = usePendingPayments(hackathonId);
  const { data: allPaymentsData, isLoading: allLoading } = useHackathonPayments(hackathonId);
  const verifyMut = useVerifyPayment(hackathonId);

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const pendingPayments = pendingData?.payments ?? [];
  const allPayments = allPaymentsData?.payments ?? [];

  const handleApprove = async (paymentId: string) => {
    try {
      await verifyMut.mutateAsync({ paymentId, approve: true });
      toast("Payment verified.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to verify payment", "error");
    }
  };

  const handleReject = async (paymentId: string) => {
    try {
      await verifyMut.mutateAsync({ paymentId, approve: false, rejectionReason: rejectReason });
      toast("Payment rejected. Student will be asked to resubmit.", "info");
      setRejectingId(null);
      setRejectReason("");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to reject payment", "error");
    }
  };

  const filteredPayments = allPayments.filter((p) => {
    if (statusFilter !== "all" && p.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const student = typeof p.submittedBy === "string" ? null : p.submittedBy;
      const name = (student?.name || "").toLowerCase();
      const email = (student?.email || "").toLowerCase();
      const ref = (p.transactionReference || p.gatewayPaymentId || "").toLowerCase();
      if (!name.includes(q) && !email.includes(q) && !ref.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Pending Manual Verification Queue */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-bold text-[#1F2937]">
            <IndianRupee className="h-4 w-4 text-[#0284C7]" />
            Payments Awaiting Verification ({pendingPayments.length})
          </CardTitle>
          <CardDescription className="text-xs text-[#64748B]">
            Confirm each transaction reference against your payment records before approving.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {pendingLoading ? (
            <div className="p-6">
              <Spinner label="Loading pending payments..." />
            </div>
          ) : pendingPayments.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">
              No manual payments awaiting verification right now.
            </div>
          ) : (
            <div className="divide-y divide-[--color-border]">
              {pendingPayments.map((p) => {
                const student = typeof p.submittedBy === "string" ? null : p.submittedBy;
                return (
                  <div key={p._id} className="space-y-2 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-[--color-text]">{student?.name ?? "Student"}</p>
                        <p className="text-xs text-[--color-muted]">{student?.email}</p>
                      </div>
                      <Badge tone="primary">₹{p.amount}</Badge>
                    </div>
                    <p className="text-sm text-[--color-text]">
                      Reference: <code className="rounded bg-slate-100 px-1.5 py-0.5">{p.transactionReference}</code>
                    </p>
                    {rejectingId === p._id ? (
                      <div className="flex items-center gap-2">
                        <Input
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Reason for rejection"
                          className="flex-1"
                        />
                        <Button size="sm" variant="danger" onClick={() => handleReject(p._id)} loading={verifyMut.isPending}>
                          Confirm reject
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRejectingId(null)}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="success" onClick={() => handleApprove(p._id)} loading={verifyMut.isPending}>
                          <Check className="h-3.5 w-3.5" /> Verify
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setRejectingId(p._id)}>
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Complete Payment Records Ledger */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
        <CardHeader className="border-b border-slate-100 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937]">
                All Payment Records ({allPayments.length})
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Complete history of gateway and manual transaction submissions.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-48">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search reference or name..."
                  className="pl-8 text-xs h-8"
                />
              </div>
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-xs h-8 w-36">
                <option value="all">All Statuses</option>
                <option value="verified">Verified</option>
                <option value="paid">Paid</option>
                <option value="submitted">Submitted</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
                <option value="failed">Failed</option>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {allLoading ? (
            <div className="p-6">
              <Spinner label="Loading payment ledger..." />
            </div>
          ) : filteredPayments.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">
              No payment records match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Amount</th>
                    <th className="py-2.5 px-4">Reference / ID</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayments.map((p) => {
                    const student = typeof p.submittedBy === "string" ? null : p.submittedBy;
                    return (
                      <tr key={p._id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <p className="font-bold text-[#1F2937]">{student?.name || "Student"}</p>
                          <p className="text-[11px] text-[#64748B]">{student?.email || "—"}</p>
                        </td>
                        <td className="py-2.5 px-4 font-mono font-bold">₹{p.amount}</td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700">
                          {p.transactionReference || p.gatewayPaymentId || "—"}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusBadge status={p.status} />
                          {p.rejectionReason && (
                            <p className="text-[10px] text-rose-600 mt-0.5">{p.rejectionReason}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-[#64748B] font-mono">
                          {formatDate(p.verifiedAt || p.submittedAt || p.createdAt, false)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
