/**
 * Deployment & verification script for HafnirUniswapV3FeeRouter on Robinhood Chain (Chain ID 4663).
 *
 * Usage (requires explicit authorization & env configuration):
 *   ROBINHOOD_DEPLOYER_PRIVATE_KEY=0x... HAFNIR_ROBINHOOD_TREASURY=0x... npx tsx scripts/deploy-robinhood-fee-router.ts
 *
 * Optional:
 *   ROBINHOOD_RPC_URL=https://rpc.mainnet.chain.robinhood.com
 */
import fs from "node:fs";
import path from "node:path";
import solc from "solc";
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
import { verifyFeeRouterOnChain } from "../src/lib/services/trading-evm/config";
import { ROBINHOOD_UNISWAP_V3_ADDRESSES } from "../src/lib/services/trading-evm/types";

const SOL_PATH = path.resolve(
  process.cwd(),
  "src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol",
);

export function compileFeeRouterSolidity() {
  const source = fs.readFileSync(SOL_PATH, "utf8");
  const input = {
    language: "Solidity",
    sources: {
      "HafnirUniswapV3FeeRouter.sol": { content: source },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object"],
        },
      },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input))) as {
    errors?: Array<{ severity: string; formattedMessage: string }>;
    contracts?: Record<
      string,
      Record<string, { abi: unknown[]; evm: { bytecode: { object: string } } }>
    >;
  };

  const fatal = (output.errors ?? []).filter((e) => e.severity === "error");
  if (fatal.length > 0) {
    throw new Error(
      `Solidity compilation failed:\n${fatal.map((e) => e.formattedMessage).join("\n")}`,
    );
  }

  const contract =
    output.contracts?.["HafnirUniswapV3FeeRouter.sol"]?.[
      "HafnirUniswapV3FeeRouter"
    ];
  if (!contract?.evm?.bytecode?.object) {
    throw new Error("Compiled bytecode missing for HafnirUniswapV3FeeRouter");
  }

  return {
    abi: contract.abi,
    bytecode: `0x${contract.evm.bytecode.object}` as `0x${string}`,
  };
}

async function main() {
  const privateKey = process.env.ROBINHOOD_DEPLOYER_PRIVATE_KEY?.trim();
  const treasuryRaw = process.env.HAFNIR_ROBINHOOD_TREASURY?.trim();
  const rpcUrl =
    process.env.ROBINHOOD_RPC_URL?.trim() ||
    "https://rpc.mainnet.chain.robinhood.com";

  if (!privateKey || !privateKey.startsWith("0x")) {
    throw new Error(
      "ROBINHOOD_DEPLOYER_PRIVATE_KEY (0x-prefixed) is required.",
    );
  }
  if (!treasuryRaw || !isAddress(treasuryRaw)) {
    throw new Error("Valid HAFNIR_ROBINHOOD_TREASURY address is required.");
  }

  const treasury = getAddress(treasuryRaw);
  if (treasury === zeroAddress) {
    throw new Error("HAFNIR_ROBINHOOD_TREASURY cannot be the zero address.");
  }

  const account = privateKeyToAccount(privateKey as `0x${string}`);
  if (account.address.toLowerCase() === treasury.toLowerCase()) {
    throw new Error(
      "Deployer account must not equal HAFNIR_ROBINHOOD_TREASURY (enforced by contract constructor).",
    );
  }

  const { abi, bytecode } = compileFeeRouterSolidity();
  const publicClient = createPublicClient({
    chain: robinhoodChain,
    transport: http(rpcUrl, { timeout: 15_000 }),
  });
  const walletClient = createWalletClient({
    account,
    chain: robinhoodChain,
    transport: http(rpcUrl, { timeout: 15_000 }),
  });

  console.log("Deploying HafnirUniswapV3FeeRouter to Robinhood Chain (4663)...");
  console.log("  Deployer:", account.address);
  console.log("  SwapRouter02:", ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02);
  console.log("  WETH9:", ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9);
  console.log("  Treasury:", treasury);

  const hash = await walletClient.deployContract({
    abi,
    bytecode,
    args: [
      ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02,
      ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
      treasury,
    ],
  });
  console.log("Deployment tx hash:", hash);

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (!receipt.contractAddress || receipt.status !== "success") {
    throw new Error("Deployment transaction failed or missing contractAddress.");
  }

  const deployedAddress = getAddress(receipt.contractAddress);
  console.log("Deployed HafnirUniswapV3FeeRouter at:", deployedAddress);

  const verification = await verifyFeeRouterOnChain(
    publicClient,
    deployedAddress,
  );
  if (!verification.ok) {
    throw new Error(`Post-deployment verification failed: ${verification.error}`);
  }

  console.log("Verified on-chain configuration:", verification.data);
  console.log(
    `Set HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS=${deployedAddress} in your environment.`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
