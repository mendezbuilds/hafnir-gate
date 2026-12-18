/**
 * Safe Solana Devnet Test Launch Script (no mainnet funds spent).
 *
 * Usage:
 *   npx tsx scripts/test-launch-devnet.ts
 *
 * Optional:
 *   SOLANA_DEVNET_RPC_URL=https://api.devnet.solana.com
 *   SOLANA_TEST_KEYPAIR_JSON="[1,2,...]"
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
  createMintToInstruction,
  createRevokeAuthorityInstruction,
  findAssociatedTokenAddress,
  MINT_ACCOUNT_SIZE,
} from "../src/lib/services/launchpad/solana-instructions";

async function main() {
  const rpcUrl =
    process.env.SOLANA_DEVNET_RPC_URL?.trim() ||
    "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");

  const rawKp = process.env.SOLANA_TEST_KEYPAIR_JSON?.trim();
  const payer: Keypair = rawKp
    ? await Keypair.fromSecretKey(Uint8Array.from(JSON.parse(rawKp)))
    : await Keypair.generate();

  console.log("Solana Devnet Test Wallet:", payer.publicKey.toBase58());

  let balance = Number(await connection.getBalance(payer.publicKey));
  if (balance < 0.05 * LAMPORTS_PER_SOL) {
    console.log("Requesting 1 SOL Devnet airdrop...");
    const sig = await connection.requestAirdrop(
      payer.publicKey,
      1 * LAMPORTS_PER_SOL,
    );
    await connection.confirmTransaction(sig, "confirmed");
    balance = Number(await connection.getBalance(payer.publicKey));
  }
  console.log("Wallet Devnet Balance:", balance / LAMPORTS_PER_SOL, "SOL");

  const mintKeypair = await Keypair.generate();
  const rent = await connection.getMinimumBalanceForRentExemption(
    MINT_ACCOUNT_SIZE,
  );
  const ata = await findAssociatedTokenAddress(
    payer.publicKey,
    mintKeypair.publicKey,
  );

  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: payer.publicKey,
    blockhash: bh.blockhash as never,
    lastValidBlockHeight: bh.lastValidBlockHeight,
  }).add(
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
      amount: BigInt("1000000000000000000"),
    }),
    createRevokeAuthorityInstruction({
      mint: mintKeypair.publicKey,
      currentAuthority: payer.publicKey,
      authorityType: "mint",
    }),
  );

  await tx.sign(payer, mintKeypair);
  const sig = await connection.sendRawTransaction(
    await tx.serialize(),
  );
  await connection.confirmTransaction(
    {
      signature: sig,
      blockhash: bh.blockhash,
      lastValidBlockHeight: bh.lastValidBlockHeight,
    },
    "confirmed",
  );
  console.log("Devnet Test Token Mint:", mintKeypair.publicKey.toBase58());
  console.log(
    "Explorer:",
    `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
