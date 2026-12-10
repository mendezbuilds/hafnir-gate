import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  creatorProfileQuerySchema,
  getCreatorProfileData,
  resolveProfileForViewer,
} from "@/lib/services/profile-read";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ username: string }> },
) {
  const { username } = await context.params;
  const session = await getServerSession();

  const resolved = await resolveProfileForViewer(
    username,
    session?.user.id ?? null,
  );

  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.status },
    );
  }

  const sp = request.nextUrl.searchParams;
  const parsedQuery = creatorProfileQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    network: sp.get("network") ?? undefined,
    sort: sp.get("sort") ?? undefined,
  });

  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        error:
          parsedQuery.error.issues[0]?.message ??
          "Invalid creator profile query parameters",
        issues: parsedQuery.error.issues,
      },
      { status: 400 },
    );
  }

  const data = await getCreatorProfileData(resolved, parsedQuery.data);
  return NextResponse.json(data);
}
