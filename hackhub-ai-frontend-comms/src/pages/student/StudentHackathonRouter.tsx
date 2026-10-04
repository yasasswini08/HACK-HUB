import { useParams } from "react-router-dom";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { useMyRegistrations } from "@/hooks/useRegistrations";
import { StudentHackathonWorkspacePage } from "./StudentHackathonWorkspacePage";
import { StudentHackathonDetailPage } from "./StudentHackathonDetailPage";

export function StudentHackathonRouter() {
  const { id } = useParams<{ id: string }>();
  const { data: myRegs, isLoading } = useMyRegistrations();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--hackhub-cream)] flex items-center justify-center p-6">
        <Spinner label="Loading hackathon details..." />
      </div>
    );
  }

  const isRegistered = (myRegs?.registrations || []).some((r) => {
    const hid = typeof r.hackathon === "string" ? r.hackathon : (r.hackathon?._id || (r.hackathon as any)?.id);
    return String(hid) === String(id) && r.status === "registered";
  });

  return (
    <ErrorBoundary fallbackTitle="Hackathon Workspace" fallbackMessage="An unexpected issue occurred while displaying the hackathon.">
      {isRegistered ? <StudentHackathonWorkspacePage /> : <StudentHackathonDetailPage />}
    </ErrorBoundary>
  );
}
