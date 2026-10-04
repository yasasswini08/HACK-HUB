import { ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { useAuth } from "@/hooks/useAuth";

export function AdminDashboard() {
  const { user } = useAuth();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[--color-text]">Welcome, {user?.name.split(" ")[0]}</h1>
        <p className="mt-1 text-sm text-[--color-muted]">Platform administration.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Admin API isn't built out yet</CardTitle>
          <CardDescription>
            The backend's <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">/api/admin</code> routes
            are referenced in code comments but not yet implemented — <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">server.js</code> has
            them commented out as "future". Admin accounts today are assigned directly in MongoDB.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between rounded-xl border border-[--color-border] p-3.5">
            <span className="text-sm text-[--color-text]">Create organizer / judge accounts</span>
            <Badge tone="warning">No endpoint yet</Badge>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[--color-border] p-3.5">
            <span className="text-sm text-[--color-text]">Platform-wide analytics</span>
            <Badge tone="warning">No endpoint yet</Badge>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[--color-border] p-3.5">
            <span className="text-sm text-[--color-text]">Audit logs</span>
            <Badge tone="warning">No endpoint yet</Badge>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
