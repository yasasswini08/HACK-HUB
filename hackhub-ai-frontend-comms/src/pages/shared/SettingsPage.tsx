import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { RoleBadge } from "@/components/common/RoleBadge";
import { initials } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";

export function SettingsPage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[--color-text]">Settings</h1>
        <p className="mt-1 text-sm text-[--color-muted]">Your account details, as stored on HackHub AI.</p>
      </div>

      <Card>
        <CardHeader className="flex-row items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[--color-secondary] text-lg font-semibold text-white">
            {initials(user.name)}
          </div>
          <div>
            <CardTitle>{user.name}</CardTitle>
            <CardDescription>{user.email}</CardDescription>
          </div>
          <div className="ml-auto"><RoleBadge role={user.role} /></div>
        </CardHeader>
        <CardContent className="space-y-4 border-t border-[--color-border] pt-4">
          {user.role === "student" && (
            <>
              <div>
                <p className="text-xs font-medium text-[--color-muted]">Skills</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {user.skills.length ? user.skills.map((s) => <Badge key={s}>{s}</Badge>) : <span className="text-sm text-[--color-muted]">Not set</span>}
                </div>
              </div>
              <div>
                <p className="text-xs font-medium text-[--color-muted]">Interests</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {user.interests.length ? user.interests.map((s) => <Badge key={s} tone="primary">{s}</Badge>) : <span className="text-sm text-[--color-muted]">Not set</span>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-medium text-[--color-muted]">Preferred domain</p>
                  <p className="mt-1 text-sm text-[--color-text]">{user.preferredDomain || "Not set"}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-[--color-muted]">Experience level</p>
                  <p className="mt-1 text-sm capitalize text-[--color-text]">{user.experienceLevel}</p>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-[--color-muted]">
        Profile editing isn't available yet — the backend doesn't currently expose a
        "update my profile" endpoint (only registration, login and read-only "get me").
      </p>
    </div>
  );
}
