import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { walletIdentity } from "@/lib/db/schema";
import { linkWalletToAuthenticatedUser } from "@/lib/wallet/service";

const linkWalletSchema = z.object({
  nonce: z.string().min(16),
  chainFamily: z.enum(["evm", "solana"]),
  chainId: z.string().min(1),
  address: z.string().min(1),
  signature: z.string().min(1),
  walletProvider: z.string().min(1).max(40),
});

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const wallets = await db.query.walletIdentity.findMany({
    where: eq(walletIdentity.userId, session.user.id),
  });

  return NextResponse.json({ wallets });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = linkWalletSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid wallet verification payload" },
      { status: 400 },
    );
  }

  const result = await linkWalletToAuthenticatedUser({
    userId: session.user.id,
    ...parsed.data,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  const db = getDb();
  const wallets = await db.query.walletIdentity.findMany({
    where: eq(walletIdentity.userId, session.user.id),
  });

  return NextResponse.json({ wallets }, { status: 201 });
}
