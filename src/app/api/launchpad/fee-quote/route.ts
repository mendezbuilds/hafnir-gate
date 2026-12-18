import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  computeOneUsdInEthWei,
  computeOneUsdInSolLamports,
  resolveRobinhoodBondingFactoryAddress,
  resolveRobinhoodTreasuryAddress,
  resolveSolanaLaunchTreasuryAddress,
  ROBINHOOD_CREATION_FEE_USD,
} from "@/lib/services/launchpad";
import { resolveRobinhoodFeeRouterAddress } from "@/lib/services/trading-evm/config";

export async function GET(request?: NextRequest) {
  const network = request?.nextUrl?.searchParams.get("network") ?? "robinhood";

  if (network === "solana" || network === "solana-devnet") {
    const cluster = network === "solana" ? "mainnet-beta" : "devnet";
    const treasury = resolveSolanaLaunchTreasuryAddress(cluster);
    const quote = await computeOneUsdInSolLamports();
    return NextResponse.json({
      network,
      amountUsd: ROBINHOOD_CREATION_FEE_USD,
      nativeSymbol: "SOL",
      treasuryConfigured: treasury.ok,
      treasuryAddress: treasury.ok ? treasury.address : null,
      feeRouterConfigured: true,
      bondingFactoryConfigured: Boolean(
        network === "solana-devnet"
          ? process.env.METEORA_DBC_CONFIG_DEVNET?.trim()
          : process.env.METEORA_DBC_CONFIG_MAINNET?.trim(),
      ),
      quoteAvailable: quote.ok,
      amountWei: quote.ok ? quote.data.feeLamports.toString() : null,
      amountEthFormatted: quote.ok ? quote.data.feeSolFormatted : null,
      ethPriceUsd: quote.ok ? quote.data.solPriceUsd : null,
      unavailableReason: !treasury.ok
        ? treasury.error
        : !quote.ok
          ? quote.error
          : null,
    });
  }

  const treasury = resolveRobinhoodTreasuryAddress();
  const feeRouter = resolveRobinhoodFeeRouterAddress();
  const bondingFactory = resolveRobinhoodBondingFactoryAddress();
  const quote = await computeOneUsdInEthWei();

  return NextResponse.json({
    network: "robinhood",
    amountUsd: ROBINHOOD_CREATION_FEE_USD,
    nativeSymbol: "ETH",
    treasuryConfigured: treasury.ok,
    treasuryAddress: treasury.ok ? treasury.address : null,
    feeRouterConfigured: feeRouter.ok,
    bondingFactoryConfigured: bondingFactory.ok,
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
