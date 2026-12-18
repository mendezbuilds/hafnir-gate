/**
 * Deployment & verification script for HafnirBondingCurveFactory on Robinhood Chain (4663).
 *
 * Usage (requires explicit authorization & env configuration):
 *   ROBINHOOD_DEPLOYER_PRIVATE_KEY=0x... \
 *   HAFNIR_ROBINHOOD_TREASURY=0x... \
 *   HAFNIR_ROBINHOOD_VIRTUAL_ETH_RESERVE=1500000000000000000 \
 *   HAFNIR_ROBINHOOD_GRADUATION_ETH_TARGET=4000000000000000000 \
 *   npx tsx scripts/deploy-robinhood-bonding-factory.ts
 */
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  isAddress,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhoodChain } from "../src/lib/market-engine/providers/robinhood-rpc";
import {
  HAFNIR_BONDING_FACTORY_ABI,
  HAFNIR_BONDING_FACTORY_BYTECODE,
} from "../src/lib/services/launchpad/bonding-curve-artifact";
import { verifyBondingFactoryOnChain } from "../src/lib/services/launchpad/robinhood-bonding";
import { ROBINHOOD_UNISWAP_V3 } from "../src/lib/services/launchpad/robinhood-launchpad";

async function main() {
  const privateKey = process.env.ROBINHOOD_DEPLOYER_PRIVATE_KEY?.trim();
  const treasuryRaw = process.env.HAFNIR_ROBINHOOD_TREASURY?.trim();
  const virtualEthRaw = process.env.HAFNIR_ROBINHOOD_VIRTUAL_ETH_RESERVE?.trim();
  const gradEthRaw = process.env.HAFNIR_ROBINHOOD_GRADUATION_ETH_TARGET?.trim();
  const rpcUrl =
    process.env.ROBINHOOD_RPC_URL?.trim() ||
    "https://rpc.mainnet.chain.robinhood.com";

  if (!privateKey || !privateKey.startsWith("0x")) {
    throw new Error("ROBINHOOD_DEPLOYER_PRIVATE_KEY (0x-prefixed) is required.");
  }
  if (!treasuryRaw || !isAddress(treasuryRaw)) {
    throw new Error("Valid HAFNIR_ROBINHOOD_TREASURY address is required.");
  }
  if (!virtualEthRaw || !gradEthRaw) {
    throw new Error(
      "HAFNIR_ROBINHOOD_VIRTUAL_ETH_RESERVE and HAFNIR_ROBINHOOD_GRADUATION_ETH_TARGET (in wei) are required.",
    );
  }

  const treasury = getAddress(treasuryRaw);
  if (treasury === zeroAddress) {
    throw new Error("HAFNIR_ROBINHOOD_TREASURY cannot be the zero address.");
  }

  const account = privateKeyToAccount(privateKey as `0x${string}`);
  const publicClient = createPublicClient({
    chain: robinhoodChain,
    transport: http(rpcUrl, { timeout: 15_000 }),
  });
  const walletClient = createWalletClient({
    account,
    chain: robinhoodChain,
    transport: http(rpcUrl, { timeout: 15_000 }),
  });

  const hash = await walletClient.deployContract({
    abi: HAFNIR_BONDING_FACTORY_ABI,
    bytecode: HAFNIR_BONDING_FACTORY_BYTECODE,
    args: [
      ROBINHOOD_UNISWAP_V3.positionManager,
      ROBINHOOD_UNISWAP_V3.weth9,
      treasury,
      BigInt(virtualEthRaw),
      BigInt(gradEthRaw),
    ],
  });
  console.log("Deployment tx hash:", hash);

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (!receipt.contractAddress || receipt.status !== "success") {
    throw new Error("Deployment failed or missing contractAddress.");
  }

  const factoryAddress = getAddress(receipt.contractAddress);
  const verification = await verifyBondingFactoryOnChain(
    publicClient,
    factoryAddress,
  );
  if (!verification.ok) {
    throw new Error(`Post-deployment verification failed: ${verification.error}`);
  }

  console.log("Verified HafnirBondingCurveFactory:", factoryAddress);
  console.log(
    `Set HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS=${factoryAddress} in your environment.`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
