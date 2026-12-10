import { Activity } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge, EmptyState, GlassPanel } from "@/components/ui";
import { requireServerSession } from "@/lib/auth/session";
import { getUserPlatformActivity } from "@/lib/services/activity";

export default async function ActivityPage() {
  const { user } = await requireServerSession("/activity");
  const activities = await getUserPlatformActivity(user.id, 30);

  return (
    <PageContainer>
      <PageHeader
        title="Platform Activity"
        description="Account security, profile updates, and verified wallet events"
        actions={<Badge variant="emerald">{activities.length} Recorded</Badge>}
      />

      <GlassPanel padding="none" className="overflow-hidden">
        {activities.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No Recorded Activity Yet"
              description="Account events, profile updates, and verified wallet connections will appear here."
            />
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {activities.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-white/[0.02]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
                    <Badge
                      variant="silver"
                      className="font-mono text-[10px] uppercase"
                    >
                      {item.category}
                    </Badge>
                    <p className="truncate text-sm font-medium text-[#f4f8fa]">
                      {item.title}
                    </p>
                  </div>
                  <p className="mt-1 text-xs text-[#96aab6]">{item.detail}</p>
                </div>
                <span className="font-mono text-xs text-[#5e727e]">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </GlassPanel>
    </PageContainer>
  );
}
