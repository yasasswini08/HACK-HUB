import { Sparkles } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";

export function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <div className="mx-auto max-w-2xl animate-fade-in py-10">
      <EmptyState
        icon={<Sparkles className="h-6 w-6" />}
        title={title}
        description={description}
        action={
          <Badge tone="warning" className="text-xs">
            No backend endpoint yet — UI preview only
          </Badge>
        }
      />
    </div>
  );
}
