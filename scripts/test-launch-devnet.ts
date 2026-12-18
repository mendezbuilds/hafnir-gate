/**
 * Solana Devnet End-to-End Test Launch Script (Raydium CPMM Instant Pool + Optional Meteora DBC).
 *
 * Does NOT rely on the deprecated/failing api.devnet.solana.com requestAirdrop endpoint.
 * Requires a pre-funded Devnet wallet via SOLANA_TEST_KEYPAIR_JSON (JSON byte array).
 *
 * Recommended Devnet SOL balance (>= 0.35 SOL):
 *   - Token creation (Mint + Metaplex Metadata + ATA rent): ~0.0091 SOL
 *   - $1.00 creation fee (to HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT): ~0.005 - 0.01 SOL
 *   - Raydium CPMM initialization (pool state + LP + vaults + fee): ~0.20 SOL
 *   - Initial WSOL test liquidity: 0.05 - 0.10 SOL
 *   - Transaction fees: ~0.001 SOL
 *
 * Usage:
 *   SOLANA_TEST_KEYPAIR_JSON="[...]" HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT="..." npx tsx scripts/test-launch-devnet.ts
 */
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMetadataAccountV3Instruction,
  createMintToInstruction,
  createRaydiumCpmmInitializeInstruction,
  createRevokeAuthorityInstruction,
  createSyncNativeInstruction,
  findAssociatedTokenAddress,
  MINT_ACCOUNT_SIZE,
  sortTokenMints,
} from "../src/lib/services/launchpad/solana-instructions";
import { SOLANA_WSOL_MINT } from "../src/lib/services/launchpad/types";

const MIN_REQUIRED_SOL = 0.35;

async function main() {
  const rpcUrl =
    process.env.SOLANA_DEVNET_RPC_URL?.trim() ||
    "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");

  const rawKp = process.env.SOLANA_TEST_KEYPAIR_JSON?.trim();
  if (!rawKp) {
    const generated = await Keypair.generate();
    console.error("SOLANA_TEST_KEYPAIR_JSON is not set.");
    console.error(
      "Fund a Devnet wallet at https://faucet.solana.com (minimum 0.35 SOL) and set SOLANA_TEST_KEYPAIR_JSON.",
    );
    console.error("Example public address:", generated.publicKey.toBase58());
    process.exit(1);
  }

  const payer: Keypair = await Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(rawKp)),
  );
  const balanceLamports = Number(await connection.getBalance(payer.publicKey));
  const balanceSol = balanceLamports / LAMPORTS_PER_SOL;
  console.log("Solana Devnet Test Wallet:", payer.publicKey.toBase58());
  console.log("Devnet Balance:", balanceSol.toFixed(4), "SOL");

  if (balanceSol < MIN_REQUIRED_SOL) {
    console.error(
      `Insufficient Devnet SOL (${balanceSol.toFixed(4)} < ${MIN_REQUIRED_SOL} SOL). Fund at https://faucet.solana.com`,
    );
    process.exit(1);
  }

  const mintKeypair = await Keypair.generate();
  const rent = await connection.getMinimumBalanceForRentExemption(
    MINT_ACCOUNT_SIZE,
  );
  const ata = await findAssociatedTokenAddress(
    payer.publicKey,
    mintKeypair.publicKey,
  );
  const totalSupply = BigInt("1000000000000000000");

  const bh1 = await connection.getLatestBlockhash("confirmed");
  const tx1 = new Transaction({
    feePayer: payer.publicKey,
    blockhash: bh1.blockhash as never,
    lastValidBlockHeight: bh1.lastValidBlockHeight,
  });

  const devnetTreasury =
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT?.trim() ||
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT?.trim();
  if (devnetTreasury) {
    tx1.add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: new PublicKey(devnetTreasury),
        lamports: BigInt(10_000_000), // 0.01 SOL test fee
      }),
    );
  }

  tx1.add(
    SystemProgram.createAccount({
      fromPubkey: payer.publicKey,
      newAccountPubkey: mintKeypair.publicKey,
      space: MINT_ACCOUNT_SIZE,
      lamports: rent,
      programId: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
    }),
    createInitializeMint2Instruction({
      mint: mintKeypair.publicKey,
      decimals: 9,
      mintAuthority: payer.publicKey,
      freezeAuthority: null,
    }),
    await createMetadataAccountV3Instruction({
      mint: mintKeypair.publicKey,
      mintAuthority: payer.publicKey,
      payer: payer.publicKey,
      updateAuthority: payer.publicKey,
      name: "Hafnir Devnet Test",
      symbol: "HDEV",
      uri: "https://hafnir.app/api/launchpad/metadata/devnet_test",
      isMutable: false,
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: payer.publicKey,
      ata,
      owner: payer.publicKey,
      mint: mintKeypair.publicKey,
    }),
    createMintToInstruction({
      mint: mintKeypair.publicKey,
      destination: ata,
      authority: payer.publicKey,
      amount: totalSupply,
    }),
    createRevokeAuthorityInstruction({
      mint: mintKeypair.publicKey,
      currentAuthority: payer.publicKey,
      authorityType: "mint",
    }),
  );

  await tx1.sign(payer, mintKeypair);
  const sig1 = await connection.sendRawTransaction(await tx1.serialize());
  await connection.confirmTransaction(
    {
      signature: sig1,
      blockhash: bh1.blockhash,
      lastValidBlockHeight: bh1.lastValidBlockHeight,
    },
    "confirmed",
  );
  console.log("TX1 (Mint + Metadata + Revoke):", sig1);

  const quoteMint = new PublicKey(SOLANA_WSOL_MINT);
  const sorted = sortTokenMints(mintKeypair.publicKey, quoteMint);
  const basePoolUnits = (totalSupply * BigInt(80)) / BigInt(100);
  const quoteUnits = BigInt(50_000_000); // 0.05 SOL
  const initAmount0 = sorted.aIsToken0 ? basePoolUnits : quoteUnits;
  const initAmount1 = sorted.aIsToken0 ? quoteUnits : basePoolUnits;

  const wsolAta = await findAssociatedTokenAddress(payer.publicKey, quoteMint);
  const cpmm = await createRaydiumCpmmInitializeInstruction({
    cluster: "devnet",
    creator: payer.publicKey,
    token0Mint: sorted.token0Mint,
    token1Mint: sorted.token1Mint,
    initAmount0,
    initAmount1,
  });

  const bh2 = await connection.getLatestBlockhash("confirmed");
  const tx2 = new Transaction({
    feePayer: payer.publicKey,
    blockhash: bh2.blockhash as never,
    lastValidBlockHeight: bh2.lastValidBlockHeight,
  }).add(
    createAssociatedTokenAccountIdempotentInstruction({
      payer: payer.publicKey,
      ata: wsolAta,
      owner: payer.publicKey,
      mint: quoteMint,
    }),
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: wsolAta,
      lamports: quoteUnits,
    }),
    createSyncNativeInstruction(wsolAta),
    cpmm.instruction,
  );

  await tx2.sign(payer);
  const sig2 = await connection.sendRawTransaction(await tx2.serialize());
  await connection.confirmTransaction(
    {
      signature: sig2,
      blockhash: bh2.blockhash,
      lastValidBlockHeight: bh2.lastValidBlockHeight,
    },
    "confirmed",
  );

  console.log("TX2 (Raydium CPMM Pool Init):", sig2);
  console.log("Pool Address:", cpmm.poolState.toBase58());
  console.log(
    "Explorer:",
    `https://explorer.solana.com/tx/${sig2}?cluster=devnet`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
