import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  getDevnetDbcPoolSnapshot,
  listDevnetLaunchedTokens,
} from "@/lib/services/launchpad/devnet-dbc-terminal";

export async function GET(request: NextRequest) {
  try {
    const mintParam = request.nextUrl.searchParams.get("mint")?.trim();
    const tokens = await listDevnetLaunchedTokens();

    if (mintParam) {
      const match = tokens.find(
        (t) => t.tokenMintAddress === mintParam,
      );
      if (!match) {
        return NextResponse.json(
          { error: "Solana Devnet token not found in HAFNIR launches." },
          { status: 404 },
        );
      }
      const snapshot = await getDevnetDbcPoolSnapshot({
        mintAddress: match.tokenMintAddress,
        poolAddress: match.poolAddress,
      }).catch(() => null);

      return NextResponse.json({
        network: "solana-devnet",
        token: match,
        snapshot,
      });
    }

    return NextResponse.json({
      network: "solana-devnet",
      tokens,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load Solana Devnet launches",
      },
      { status: 500 },
    );
  }
}
