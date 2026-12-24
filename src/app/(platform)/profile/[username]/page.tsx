import { Suspense } from "react";
import { notFound } from "next/navigation";
import { UserProfileClient } from "@/features/profile/components/UserProfileClient";
import { getServerSession } from "@/lib/auth/session";
import { resolveProfileForViewer } from "@/lib/services/profile-read";

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const session = await getServerSession();
  const resolved = await resolveProfileForViewer(
    username,
    session?.user.id ?? null,
  );

  if (!resolved.ok) {
    notFound();
  }

  return (
    <Suspense fallback={null}>
      <UserProfileClient profile={resolved.profile} />
    </Suspense>
  );
}
