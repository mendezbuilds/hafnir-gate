import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/lib/auth/session";
import {
  CATALOG_NETWORKS,
  validateAndNormalizeCatalogAddress,
} from "@/lib/services/market-catalog";
import { verifyAndAssessAsset } from "@/lib/services/verification";

const paramsSchema = z.object({
  network: z.enum(CATALOG_NETWORKS),
  address: z.string().trim().min(3).max(128),
});

const REFRESH_COOLDOWN_MS = 30_000;
const refreshTimestamps = new Map<string, number>();

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ network: string; address: string }> },
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported network or invalid address" },
      { status: 400 },
    );
  }

  try {
    validateAndNormalizeCatalogAddress(
      parsed.data.network,
      parsed.data.address,
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid token mint or contract address" },
      { status: 400 },
    );
  }

  const rateKey = `${session.user.id}:${parsed.data.network}:${parsed.data.address}`;
  const now = Date.now();
  const last = refreshTimestamps.get(rateKey) ?? 0;
  if (now - last < REFRESH_COOLDOWN_MS) {
    return NextResponse.json(
      { error: "Verification refresh rate limited. Please wait 30 seconds." },
      { status: 429 },
    );
  }
  refreshTimestamps.set(rateKey, now);

  const assessment = await verifyAndAssessAsset(
    parsed.data.network,
    parsed.data.address,
    { forceRefresh: true },
  );
  return NextResponse.json(assessment);
}
