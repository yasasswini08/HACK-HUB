import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";
import { ProblemLibraryBrowser } from "@/components/problems/ProblemLibraryBrowser";
import { CreateCustomProblemModal } from "@/components/problems/CreateCustomProblemModal";

export function ProblemLibraryPage() {
  const { role } = useAuth();
  const { toast } = useToast();
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Problem Library is restricted to organizers, judges, and admins.
  // Students must access only their team's assigned problem statement in their workspace.
  if (role === "student") {
    return <Navigate to="/student" replace />;
  }

  return (
    <div className="space-y-6">
      <ProblemLibraryBrowser
        readOnly={false}
        onOpenCustomCreate={() => setShowCreateModal(true)}
      />

      <CreateCustomProblemModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        toast={toast}
      />
    </div>
  );
}

export default ProblemLibraryPage;
