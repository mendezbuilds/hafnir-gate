import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CATALOG_NETWORKS,
  getCatalogAssetByNetworkAndAddress,
  mapCatalogAssetToSpotAsset,
} from "@/lib/services/market-catalog";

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

  const found = await getCatalogAssetByNetworkAndAddress(
    parsed.data.network,
    parsed.data.address,
  );

  if (!found) {
    return NextResponse.json(
      { error: "Asset not found in catalog" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    asset: mapCatalogAssetToSpotAsset(found.asset),
    catalogRecord: {
      id: found.asset.id,
      origin: found.asset.origin,
      launchPlatform: found.asset.launchPlatform,
      mintAuthority: found.asset.mintAuthority,
      freezeAuthority: found.asset.freezeAuthority,
      verificationStatus: found.asset.verificationStatus,
      riskStatus: found.asset.riskStatus,
      tradabilityStatus: found.asset.tradabilityStatus,
      graduated: found.asset.graduated,
      bondingCurveProgressPct: found.asset.bondingCurveProgressPct,
      firstDiscoveredAt: found.asset.firstDiscoveredAt,
      tokenCreatedAt: found.asset.tokenCreatedAt,
    },
    pools: found.pools,
    fetchedAt: Date.now(),
  });
}
