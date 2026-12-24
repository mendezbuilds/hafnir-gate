import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  runMainnetDbcConfigInit,
  verifyMainnetDbcConfigPostInit,
} from "../src/lib/services/launchpad/mainnet-dbc-init";

function loadEnvLocal(): void {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!match) continue;
    const key = match[1]!;
    if (!process.env[key]) {
      process.env[key] = match[2]!
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
}

function getFlagValue(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx < 0 || idx + 1 >= args.length) return null;
  return args[idx + 1]!.trim();
}

async function loadKeypairFromFile(filePath: string): Promise<Keypair> {
  const raw = fs.readFileSync(filePath, "utf8");
  const secret = Uint8Array.from(JSON.parse(raw) as number[]);
  return await Keypair.fromSecretKey(secret);
}

export interface MainnetDbcInitCliDeps {
  connection?: Connection;
  rpcUrl?: string;
  log?: (msg: string) => void;
  error?: (msg: string) => void;
}

export async function runMainnetDbcInitCli(
  args: string[],
  deps: MainnetDbcInitCliDeps = {},
): Promise<{ exitCode: number; output?: Record<string, unknown> }> {
  loadEnvLocal();
  const log = deps.log ?? ((msg: string) => console.log(msg));
  const error = deps.error ?? ((msg: string) => console.error(msg));

  const executeMode = args.includes("--execute");
  const dryRun = !executeMode;
  const verifyConfig = getFlagValue(args, "--verify");
  const txSig = getFlagValue(args, "--tx");
  const payerFlag = getFlagValue(args, "--payer");
  const payerKeypairPath =
    getFlagValue(args, "--payer-keypair") ??
    process.env.HAFNIR_MAINNET_PAYER_KEYPAIR_PATH?.trim() ??
    null;
  const configFlag = getFlagValue(args, "--config");
  const configKeypairPath = getFlagValue(args, "--config-keypair");

  const rpcUrl =
    deps.rpcUrl ??
    (process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com");
  const connection = deps.connection ?? new Connection(rpcUrl, "confirmed");

  if (verifyConfig) {
    const res = await verifyMainnetDbcConfigPostInit({
      connection,
      configAddress: verifyConfig,
      txSignature: txSig ?? undefined,
    });
    if (!res.ok) {
      error(`VERIFICATION FAILED: ${res.error}`);
      return { exitCode: 1 };
    }
    log(`VERIFICATION PASSED: ${verifyConfig}`);
    return { exitCode: 0 };
  }

  let payerKeypair: Keypair | undefined;
  let payerPubkey: PublicKey;
  if (payerKeypairPath) {
    payerKeypair = await loadKeypairFromFile(payerKeypairPath);
    payerPubkey = payerKeypair.publicKey;
  } else if (process.env.HAFNIR_MAINNET_PAYER_KEYPAIR_JSON?.trim()) {
    const secret = Uint8Array.from(
      JSON.parse(
        process.env.HAFNIR_MAINNET_PAYER_KEYPAIR_JSON.trim(),
      ) as number[],
    );
    payerKeypair = await Keypair.fromSecretKey(secret);
    payerPubkey = payerKeypair.publicKey;
  } else if (payerFlag) {
    payerPubkey = new PublicKey(payerFlag);
  } else if (process.env.HAFNIR_SOLANA_FEE_RECIPIENT?.trim()) {
    payerPubkey = new PublicKey(process.env.HAFNIR_SOLANA_FEE_RECIPIENT.trim());
  } else {
    error(
      "Missing payer: pass --payer <pubkey> for dry-run or --payer-keypair <path> for execution.",
    );
    return { exitCode: 1 };
  }

  if (executeMode && !configKeypairPath) {
    error(
      "Missing --config-keypair <path>: --execute requires an explicit persistent PoolConfig keypair file and never generates an ephemeral keypair.",
    );
    return { exitCode: 1 };
  }

  let configKeypair: Keypair | undefined;
  let configPubkey: PublicKey;
  let ephemeralConfigKeypair = false;

  if (configKeypairPath) {
    configKeypair = await loadKeypairFromFile(configKeypairPath);
    configPubkey = configKeypair.publicKey;
    if (configFlag) {
      const expectedConfig = new PublicKey(configFlag);
      if (!configPubkey.equals(expectedConfig)) {
        error(
          `Mismatched PoolConfig keypair: loaded ${configPubkey.toBase58()} from --config-keypair, expected ${expectedConfig.toBase58()} from --config.`,
        );
        return { exitCode: 1 };
      }
    }
  } else if (configFlag) {
    configPubkey = new PublicKey(configFlag);
  } else if (process.env.METEORA_DBC_CONFIG_MAINNET?.trim() && dryRun) {
    configPubkey = new PublicKey(process.env.METEORA_DBC_CONFIG_MAINNET.trim());
  } else {
    configKeypair = await Keypair.generate();
    configPubkey = configKeypair.publicKey;
    ephemeralConfigKeypair = true;
  }

  const result = await runMainnetDbcConfigInit({
    connection,
    rpcUrl,
    payerPubkey,
    configPubkey,
    payerKeypair,
    configKeypair,
    dryRun,
  });

  if (!result.ok) {
    error(`INITIALIZATION CHECK FAILED: ${result.error}`);
    return { exitCode: 1 };
  }

  const p = result.prepared;
  const output: Record<string, unknown> = {
    mode: result.mode,
    cluster: p.cluster,
    programId: p.programId,
    configAddress: p.configAddress,
    ephemeralConfigKeypair,
    warning: ephemeralConfigKeypair
      ? "Ephemeral PoolConfig keypair generated for dry-run only; its secret key is not persisted and this address cannot be reused for --execute. Pass --config-keypair <path> for both --dry-run and --execute."
      : null,
    payerAddress: p.payerAddress,
    feeClaimer: p.feeClaimer,
    leftoverReceiver: p.leftoverReceiver,
    quoteMint: p.quoteMint,
    rentLamports: p.rentLamports,
    estimatedTxFeeLamports: p.estimatedTxFeeLamports,
    requiredLamports: p.requiredLamports,
    payerBalanceLamports: p.payerBalanceLamports,
    parameters: p.parameters,
    simulation: p.simulation,
    txSignature: result.txSignature ?? null,
  };
  log(JSON.stringify(output, null, 2));
  return { exitCode: 0, output };
}

const isEntrypoint =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;

if (isEntrypoint) {
  runMainnetDbcInitCli(process.argv.slice(2))
    .then((res) => {
      if (res.exitCode !== 0) process.exit(res.exitCode);
    })
    .catch((err) => {
      console.error("FATAL:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
