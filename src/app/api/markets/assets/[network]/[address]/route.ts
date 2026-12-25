import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildSpotCanonicalId,
  coinGeckoOnchainAdapter,
  marketDataEngine,
  rankPoolsForToken,
  robinhoodRpcAdapter,
  SolanaPumpFunAdapter,
} from "@/lib/market-engine";

const paramsSchema = z.object({
  network: z.enum(["robinhood", "solana"]),
  address: z.string().trim().min(3).max(128),
});

const pumpFunClassifier = new SolanaPumpFunAdapter(coinGeckoOnchainAdapter);

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ network: string; address: string }> },
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported network or invalid token address" },
      { status: 400 },
    );
  }

  const { network, address } = parsed.data;
  const canonicalId = buildSpotCanonicalId(network, address);

  const [metadataRes, poolsRes, originRes, rpcDetailsRes] = await Promise.all([
    marketDataEngine.getTokenMetadata(network, address),
    marketDataEngine.discoverPools({
      network,
      tokenAddress: address,
      limit: 12,
    }),
    network === "solana"
      ? pumpFunClassifier.classifySolanaMint(address)
      : Promise.resolve(null),
    network === "robinhood"
      ? robinhoodRpcAdapter.getTokenContractDetails(address)
      : Promise.resolve(null),
  ]);

  const pools = poolsRes.status === "live" && poolsRes.data ? poolsRes.data : [];
  const sortedPools = rankPoolsForToken(pools, address);
  const primaryPool = sortedPools[0] ?? null;

  const isLive = poolsRes.status === "live" || metadataRes.status === "live";

  return NextResponse.json(
    {
      canonicalId,
      network,
      address,
      metadata: metadataRes.status === "live" ? metadataRes.data : null,
      rpcDetails: rpcDetailsRes?.status === "live" ? rpcDetailsRes.data : null,
      primaryPool,
      pools: sortedPools,
      originClassification: originRes?.classification ?? null,
      bondingCurve: originRes?.bondingCurve ?? null,
      bondingCurveStatus: originRes
        ? {
            status:
              originRes.classification === "pumpfun"
                ? "live"
                : originRes.classification === "not_pumpfun"
                  ? "not_pumpfun"
                  : "unavailable",
            reason: originRes.reason,
          }
        : null,
      poolsStatus: {
        status: poolsRes.status,
        providerName: poolsRes.providerName,
        reason: poolsRes.unavailableReason,
      },
      fetchedAt: Date.now(),
    },
    {
      headers: {
        "Cache-Control": isLive
          ? "public, s-maxage=15, stale-while-revalidate=30"
          : "no-store",
      },
    },
  );
}
