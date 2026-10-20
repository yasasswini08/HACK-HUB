import React, { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";
import { ProblemLibraryBrowser } from "@/components/problems/ProblemLibraryBrowser";
import { CreateCustomProblemModal } from "@/components/problems/CreateCustomProblemModal";

export function ProblemLibraryPage() {
  const { role } = useAuth();
  const { toast } = useToast();
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Students can browse, but cannot allocate or publish
  const isStudent = role === "student";

  return (
    <div className="space-y-6">
      <ProblemLibraryBrowser
        readOnly={isStudent}
        onOpenCustomCreate={!isStudent ? () => setShowCreateModal(true) : undefined}
      />

      {!isStudent && (
        <CreateCustomProblemModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          toast={toast}
        />
      )}
    </div>
  );
}

export default ProblemLibraryPage;
