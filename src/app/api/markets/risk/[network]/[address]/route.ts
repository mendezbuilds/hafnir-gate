import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CATALOG_NETWORKS,
  validateAndNormalizeCatalogAddress,
} from "@/lib/services/market-catalog";
import { verifyAndAssessAsset } from "@/lib/services/verification";

const paramsSchema = z.object({
  network: z.enum(CATALOG_NETWORKS),
  address: z.string().trim().min(3).max(128),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ network: string; address: string }> },
) {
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

  const assessment = await verifyAndAssessAsset(
    parsed.data.network,
    parsed.data.address,
  );

  return NextResponse.json({
    network: assessment.network,
    address: assessment.address,
    canonicalId: assessment.canonicalId,
    verificationStatus: assessment.verificationStatus,
    tradabilityStatus: assessment.tradabilityStatus,
    riskStatus: assessment.riskStatus,
    riskIndicators: assessment.riskIndicators,
    authority: assessment.authority,
    verifiedAt: assessment.verifiedAt,
    expiresAt: assessment.expiresAt,
    cached: assessment.cached,
  });
}
