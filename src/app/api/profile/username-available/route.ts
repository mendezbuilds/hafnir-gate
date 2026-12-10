import { and, eq, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { normalizeUsername, usernameSchema } from "@/lib/profile/validation";

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("username") ?? "";
  const parsed = usernameSchema.safeParse(raw);

  if (!parsed.success) {
    return NextResponse.json(
      {
        available: false,
        error: parsed.error.issues[0]?.message ?? "Invalid username",
      },
      { status: 400 },
    );
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { available: false, error: "Database is not configured" },
      { status: 503 },
    );
  }

  const normalized = normalizeUsername(parsed.data);
  const session = await getServerSession();
  const db = getDb();

  const existing = await db.query.user.findFirst({
    where: session?.user?.id
      ? and(
          eq(user.usernameNormalized, normalized),
          ne(user.id, session.user.id),
        )
      : eq(user.usernameNormalized, normalized),
    columns: { id: true },
  });

  return NextResponse.json({
    available: !existing,
    username: parsed.data,
    error: existing ? "Username is already taken" : null,
  });
}
