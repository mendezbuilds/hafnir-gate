import { NextResponse } from "next/server";
import {
  computeOneUsdInEthWei,
  resolveRobinhoodTreasuryAddress,
  ROBINHOOD_CREATION_FEE_USD,
} from "@/lib/services/launchpad";
import { resolveRobinhoodFeeRouterAddress } from "@/lib/services/trading-evm/config";

export async function GET() {
  const treasury = resolveRobinhoodTreasuryAddress();
  const feeRouter = resolveRobinhoodFeeRouterAddress();
  const quote = await computeOneUsdInEthWei();

  return NextResponse.json({
    amountUsd: ROBINHOOD_CREATION_FEE_USD,
    treasuryConfigured: treasury.ok,
    treasuryAddress: treasury.ok ? treasury.address : null,
    feeRouterConfigured: feeRouter.ok,
    quoteAvailable: quote.ok,
    amountWei: quote.ok ? quote.data.feeWei.toString() : null,
    amountEthFormatted: quote.ok ? quote.data.feeEthFormatted : null,
    ethPriceUsd: quote.ok ? quote.data.ethPriceUsd : null,
    unavailableReason: !treasury.ok
      ? treasury.error
      : !quote.ok
        ? quote.error
        : null,
  });
}
