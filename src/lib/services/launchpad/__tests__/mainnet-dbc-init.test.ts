import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Connection, Keypair, PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMainnetDbcInitCli } from "../../../../../scripts/init-mainnet-dbc-config";
import {
  CREATE_CONFIG_DISCRIMINATOR,
  HAFNIR_DBC_DEVNET_CURVE_PARAMS,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
  HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG,
  HAFNIR_DBC_MAINNET_CURVE_PARAMS,
  METEORA_DBC_POOL_CONFIG_SIZE,
  poolConfigAccountDiscriminator,
} from "../meteora-dbc-config";
import {
  prepareMainnetDbcConfigInit,
  resolveMainnetDbcInitRecipients,
  runMainnetDbcConfigInit,
  SOLANA_MAINNET_GENESIS_HASH,
  verifyMainnetDbcConfigPostInit,
} from "../mainnet-dbc-init";
import { METEORA_DBC_PROGRAM_ID } from "../solana-instructions";
import { SOLANA_USDC_MAINNET_MINT, SOLANA_WSOL_MINT } from "../types";

async function genPk(): Promise<PublicKey> {
  return (await Keypair.generate()).publicKey;
}

describe("Mainnet Meteora DBC PoolConfig Initializer", () => {
  const prevClaimer = process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
  const prevLeftover = process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;
  const prevSolRecipient = process.env.HAFNIR_SOLANA_FEE_RECIPIENT;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
    delete process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;
    delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
  });

  afterEach(() => {
    if (prevClaimer !== undefined) {
      process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = prevClaimer;
    } else {
      delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
    }
    if (prevLeftover !== undefined) {
      process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER = prevLeftover;
    } else {
      delete process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;
    }
    if (prevSolRecipient !== undefined) {
      process.env.HAFNIR_SOLANA_FEE_RECIPIENT = prevSolRecipient;
    } else {
      delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
    }
  });

  it("resolves Mainnet recipients from env, fails closed when missing, and rejects Devnet recipient & wrong quote mint", async () => {
    // Missing Mainnet recipients -> fail closed
    const missingRes = resolveMainnetDbcInitRecipients();
    expect(missingRes.ok).toBe(false);

    // Incorrect quote mint -> rejected
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const badQuoteRes = resolveMainnetDbcInitRecipients(SOLANA_USDC_MAINNET_MINT);
    expect(badQuoteRes.ok).toBe(false);
    if (!badQuoteRes.ok) {
      expect(badQuoteRes.error).toContain("WSOL");
    }

    // Valid Mainnet recipient resolution
    const okRes = resolveMainnetDbcInitRecipients();
    expect(okRes).toEqual({
      ok: true,
      feeClaimer: mainnetAddr,
      leftoverReceiver: mainnetAddr,
      quoteMint: SOLANA_WSOL_MINT,
    });

    // Devnet recipient rejected for Mainnet
    process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = HAFNIR_DBC_DEVNET_FEE_CLAIMER;
    const devnetRejected = resolveMainnetDbcInitRecipients();
    expect(devnetRejected.ok).toBe(false);
  });

  it("rejects Devnet RPC URLs, non-Mainnet genesis hashes, already initialized PoolConfig, and insufficient payer balance", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerPk = await genPk();
    const configPk = await genPk();

    const mockConn = {
      getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
      getAccountInfo: vi.fn().mockResolvedValue(null),
      getMinimumBalanceForRentExemption: vi.fn().mockResolvedValue(3_028_200),
      getBalance: vi.fn().mockResolvedValue(19_460_515),
      getLatestBlockhash: vi.fn().mockResolvedValue({
        blockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 100,
      }),
      simulateTransaction: vi.fn().mockResolvedValue({ value: { err: null } }),
    } as unknown as Connection;

    // 1. Devnet RPC URL rejected
    const devnetUrlRes = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://api.devnet.solana.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
    });
    expect(devnetUrlRes.ok).toBe(false);

    // 2. Non-Mainnet genesis hash rejected
    (mockConn.getGenesisHash as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    );
    const badGenesisRes = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
    });
    expect(badGenesisRes.ok).toBe(false);

    // 3. Already initialized PoolConfig rejected
    (mockConn.getAccountInfo as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: Buffer.alloc(METEORA_DBC_POOL_CONFIG_SIZE),
    });
    const alreadyInitRes = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
    });
    expect(alreadyInitRes.ok).toBe(false);
    if (!alreadyInitRes.ok) {
      expect(alreadyInitRes.error).toContain("already initialized");
    }

    // 4. Insufficient payer balance rejected
    (mockConn.getBalance as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      1_000_000,
    );
    const lowBalRes = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
    });
    expect(lowBalRes.ok).toBe(false);
    if (!lowBalRes.ok) {
      expect(lowBalRes.error).toContain("Insufficient payer SOL balance");
    }
  });

  it("constructs valid Mainnet create_config instruction and dry-run never broadcasts transactions", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerPk = await genPk();
    const configPk = await genPk();

    const sendRawTransaction = vi.fn();
    const confirmTransaction = vi.fn();

    const mockConn = {
      getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
      getAccountInfo: vi.fn().mockResolvedValue(null),
      getMinimumBalanceForRentExemption: vi.fn().mockResolvedValue(3_028_200),
      getBalance: vi.fn().mockResolvedValue(19_460_515),
      getLatestBlockhash: vi.fn().mockResolvedValue({
        blockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 100,
      }),
      simulateTransaction: vi.fn().mockResolvedValue({ value: { err: null } }),
      sendRawTransaction,
      confirmTransaction,
    } as unknown as Connection;

    const dryRunRes = await runMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
      dryRun: true,
    });

    expect(dryRunRes.ok).toBe(true);
    if (dryRunRes.ok) {
      expect(dryRunRes.mode).toBe("dry_run");
      expect(dryRunRes.txSignature).toBeUndefined();
      expect(dryRunRes.prepared.feeClaimer).toBe(mainnetAddr);
      expect(dryRunRes.prepared.leftoverReceiver).toBe(mainnetAddr);
      expect(dryRunRes.prepared.quoteMint).toBe(SOLANA_WSOL_MINT);
      expect(dryRunRes.prepared.simulation.ok).toBe(true);
      const ix = dryRunRes.prepared.instruction;
      expect(ix.programId.equals(METEORA_DBC_PROGRAM_ID)).toBe(true);
      expect(
        Buffer.from(ix.data).subarray(0, 8).equals(CREATE_CONFIG_DISCRIMINATOR),
      ).toBe(true);
      expect(ix.keys[0]?.pubkey.equals(configPk)).toBe(true);
      expect(ix.keys[1]?.pubkey.toBase58()).toBe(mainnetAddr);
      expect(ix.keys[2]?.pubkey.toBase58()).toBe(mainnetAddr);
      expect(ix.keys[3]?.pubkey.toBase58()).toBe(SOLANA_WSOL_MINT);
      expect(ix.keys[4]?.pubkey.equals(payerPk)).toBe(true);
    }
    expect(sendRawTransaction).not.toHaveBeenCalled();
    expect(confirmTransaction).not.toHaveBeenCalled();
  });

  it("handles post-initialization verification failures cleanly", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const configPk = await genPk();

    const mockConn = {
      getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
      getTransaction: vi.fn().mockResolvedValue(null),
      getAccountInfo: vi.fn().mockResolvedValue(null),
    } as unknown as Connection;

    const missingTxRes = await verifyMainnetDbcConfigPostInit({
      connection: mockConn,
      configAddress: configPk.toBase58(),
      txSignature: "5".repeat(64),
    });
    expect(missingTxRes.ok).toBe(false);

    (mockConn.getTransaction as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      meta: { err: { InstructionError: [0, "Custom"] } },
    });
    const failedTxRes = await verifyMainnetDbcConfigPostInit({
      connection: mockConn,
      configAddress: configPk.toBase58(),
      txSignature: "5".repeat(64),
    });
    expect(failedTxRes.ok).toBe(false);

    // Valid tx but missing PoolConfig account on-chain -> fail closed
    (mockConn.getTransaction as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      meta: { err: null },
    });
    const missingAcctRes = await verifyMainnetDbcConfigPostInit({
      connection: mockConn,
      configAddress: configPk.toBase58(),
      txSignature: "5".repeat(64),
    });
    expect(missingAcctRes.ok).toBe(false);
  });

  it("encodes exact approved HAFNIR tokenomics and curve parameters in create_config instruction data", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerPk = await genPk();
    const configPk = await genPk();

    const mockConn = {
      getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
      getAccountInfo: vi.fn().mockResolvedValue(null),
      getMinimumBalanceForRentExemption: vi.fn().mockResolvedValue(3_028_200),
      getBalance: vi.fn().mockResolvedValue(19_460_515),
      getLatestBlockhash: vi.fn().mockResolvedValue({
        blockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 100,
      }),
      simulateTransaction: vi.fn().mockResolvedValue({ value: { err: null } }),
    } as unknown as Connection;

    const prep = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: configPk,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;

    const buf = Buffer.from(prep.data.instruction.data);
    expect(buf.subarray(0, 8).equals(CREATE_CONFIG_DISCRIMINATOR)).toBe(true);
    expect(buf.readBigUInt64LE(8)).toBe(
      HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator,
    ); // 1.25% base fee (12,500,000)
    expect(prep.data.parameters.grossFeeBps).toBe(125);
    expect(buf[36]).toBe(0); // collectFeeMode = QuoteToken
    expect(buf[37]).toBe(1); // DAMM v2
    expect(buf[39]).toBe(0); // SPL token
    expect(buf[40]).toBe(9); // 9 decimals
    expect(buf[42]).toBe(50); // 50% partner locked LP
    expect(buf[44]).toBe(50); // 50% creator locked LP
    expect(buf.readBigUInt64LE(45)).toBe(BigInt("85000000000")); // 85 SOL
    expect(buf[110]).toBe(1); // fixedTokenSupplyFlag
    expect(buf.readBigUInt64LE(111)).toBe(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW); // 1B pre
    expect(buf.readBigUInt64LE(119)).toBe(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW); // 1B post
    expect(buf[127]).toBe(0); // 0% creator trading fee
  });

  it("validates signer authorization, rejects missing/mismatched signers, blocks failed simulation, and handles submission/timeout/post-init verification", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerKp = await Keypair.generate();
    const configKp = await Keypair.generate();
    const wrongKp = await Keypair.generate();

    const validConfigBuf = Buffer.alloc(460);
    poolConfigAccountDiscriminator().copy(validConfigBuf, 0, 0, 8);
    Buffer.from(new PublicKey(SOLANA_WSOL_MINT).toBytes()).copy(
      validConfigBuf,
      8,
      0,
      32,
    );
    Buffer.from(new PublicKey(mainnetAddr).toBytes()).copy(
      validConfigBuf,
      40,
      0,
      32,
    );
    Buffer.from(new PublicKey(mainnetAddr).toBytes()).copy(
      validConfigBuf,
      72,
      0,
      32,
    );
    validConfigBuf.writeBigUInt64LE(
      HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator,
      104,
    );
    validConfigBuf[233] = 1;
    validConfigBuf[235] = 9;
    validConfigBuf[239] = 50;
    validConfigBuf[241] = 50;
    validConfigBuf[244] = 1;
    validConfigBuf.writeBigUInt64LE(
      HAFNIR_DBC_DEVNET_CURVE_PARAMS.migrationQuoteThresholdLamports,
      264,
    );
    validConfigBuf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 344);
    validConfigBuf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 352);

    const makeConn = () =>
      ({
        getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
        getAccountInfo: vi.fn().mockResolvedValue(null),
        getMinimumBalanceForRentExemption: vi.fn().mockResolvedValue(3_028_200),
        getBalance: vi.fn().mockResolvedValue(19_460_515),
        getLatestBlockhash: vi.fn().mockResolvedValue({
          blockhash: "11111111111111111111111111111111",
          lastValidBlockHeight: 100,
        }),
        simulateTransaction: vi.fn().mockResolvedValue({ value: { err: null } }),
        sendRawTransaction: vi.fn().mockResolvedValue("5".repeat(64)),
        confirmTransaction: vi
          .fn()
          .mockResolvedValue({ value: { err: null } }),
        getTransaction: vi.fn().mockResolvedValue({ meta: { err: null } }),
      }) as unknown as Connection;

    // 1. Missing signer in execute mode
    const conn1 = makeConn();
    const missingSigner = await runMainnetDbcConfigInit({
      connection: conn1,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      dryRun: false,
    });
    expect(missingSigner.ok).toBe(false);

    // 2. Invalid / mismatched payer signer
    const invalidPayer = await runMainnetDbcConfigInit({
      connection: conn1,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: wrongKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(invalidPayer.ok).toBe(false);

    // 3. Failed simulation blocks broadcast
    const connSimFail = makeConn();
    (
      connSimFail.simulateTransaction as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      value: { err: { InstructionError: [0, "Custom"] } },
    });
    const simFailRes = await runMainnetDbcConfigInit({
      connection: connSimFail,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(simFailRes.ok).toBe(false);
    expect(connSimFail.sendRawTransaction).not.toHaveBeenCalled();

    // 4. Submission failure
    const connSendFail = makeConn();
    (
      connSendFail.sendRawTransaction as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(new Error("RPC 503"));
    const sendFailRes = await runMainnetDbcConfigInit({
      connection: connSendFail,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(sendFailRes.ok).toBe(false);

    // 5. Confirmation timeout
    const connTimeout = makeConn();
    (
      connTimeout.confirmTransaction as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(new Error("TransactionExpiredBlockheightExceededError"));
    const timeoutRes = await runMainnetDbcConfigInit({
      connection: connTimeout,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(timeoutRes.ok).toBe(false);

    // 6. Valid execution with real Keypair signing + post-init verification
    const connOk = makeConn();
    (connOk.getAccountInfo as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(null) // pre-check: uninitialized
      .mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: validConfigBuf,
      }); // post-init check: initialized & valid
    const okRes = await runMainnetDbcConfigInit({
      connection: connOk,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.mode).toBe("executed");
      expect(okRes.txSignature).toBe("5".repeat(64));
      expect(
        okRes.prepared.transaction.signatures.every((s) =>
          s.some((b) => b !== 0),
        ),
      ).toBe(true);
    }

    // 7. Duplicate initialization attempt rejected
    (connOk.getAccountInfo as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: validConfigBuf,
    });
    const dupRes = await runMainnetDbcConfigInit({
      connection: connOk,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerKp.publicKey,
      configPubkey: configKp.publicKey,
      payerKeypair: payerKp,
      configKeypair: configKp,
      dryRun: false,
    });
    expect(dupRes.ok).toBe(false);
  });

  it("enforces --config-keypair on --execute, rejects mismatched config pubkey, warns on ephemeral dry-run, and never leaks secrets", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerKp = await Keypair.generate();
    const configKp = await Keypair.generate();
    const wrongConfigPk = (await genPk()).toBase58();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hafnir-dbc-cli-"));
    const payerPath = path.join(tmpDir, "payer.json");
    const configPath = path.join(tmpDir, "config.json");
    const payerSecretArr = Array.from(payerKp.secretKey);
    const configSecretArr = Array.from(configKp.secretKey);
    fs.writeFileSync(payerPath, JSON.stringify(payerSecretArr));
    fs.writeFileSync(configPath, JSON.stringify(configSecretArr));

    const validConfigBuf = Buffer.alloc(460);
    poolConfigAccountDiscriminator().copy(validConfigBuf, 0, 0, 8);
    Buffer.from(new PublicKey(SOLANA_WSOL_MINT).toBytes()).copy(
      validConfigBuf,
      8,
      0,
      32,
    );
    Buffer.from(new PublicKey(mainnetAddr).toBytes()).copy(
      validConfigBuf,
      40,
      0,
      32,
    );
    Buffer.from(new PublicKey(mainnetAddr).toBytes()).copy(
      validConfigBuf,
      72,
      0,
      32,
    );
    validConfigBuf.writeBigUInt64LE(
      HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator,
      104,
    );
    validConfigBuf[233] = 1;
    validConfigBuf[235] = 9;
    validConfigBuf[239] = 50;
    validConfigBuf[241] = 50;
    validConfigBuf[244] = 1;
    validConfigBuf.writeBigUInt64LE(
      HAFNIR_DBC_DEVNET_CURVE_PARAMS.migrationQuoteThresholdLamports,
      264,
    );
    validConfigBuf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 344);
    validConfigBuf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 352);

    try {
      const logs: string[] = [];
      const errors: string[] = [];
      const makeConn = () =>
        ({
          getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
          getAccountInfo: vi.fn().mockResolvedValue(null),
          getMinimumBalanceForRentExemption: vi
            .fn()
            .mockResolvedValue(3_028_200),
          getBalance: vi.fn().mockResolvedValue(19_460_515),
          getLatestBlockhash: vi.fn().mockResolvedValue({
            blockhash: "11111111111111111111111111111111",
            lastValidBlockHeight: 100,
          }),
          simulateTransaction: vi
            .fn()
            .mockResolvedValue({ value: { err: null } }),
          sendRawTransaction: vi.fn().mockResolvedValue("5".repeat(64)),
          confirmTransaction: vi
            .fn()
            .mockResolvedValue({ value: { err: null } }),
          getTransaction: vi.fn().mockResolvedValue({ meta: { err: null } }),
        }) as unknown as Connection;

      // 1. --execute without --config-keypair fails before signing or broadcasting
      const conn1 = makeConn();
      const noCfgRes = await runMainnetDbcInitCli(
        ["--execute", "--payer-keypair", payerPath],
        {
          connection: conn1,
          rpcUrl: "https://rpc.example.com",
          log: (m) => logs.push(m),
          error: (m) => errors.push(m),
        },
      );
      expect(noCfgRes.exitCode).toBe(1);
      expect(errors.join("\n")).toContain("--config-keypair");
      expect(conn1.sendRawTransaction).not.toHaveBeenCalled();

      // 2. Mismatched --config vs --config-keypair fails closed
      errors.length = 0;
      const mismatchRes = await runMainnetDbcInitCli(
        [
          "--execute",
          "--payer-keypair",
          payerPath,
          "--config-keypair",
          configPath,
          "--config",
          wrongConfigPk,
        ],
        {
          connection: conn1,
          rpcUrl: "https://rpc.example.com",
          log: (m) => logs.push(m),
          error: (m) => errors.push(m),
        },
      );
      expect(mismatchRes.exitCode).toBe(1);
      expect(errors.join("\n")).toContain("Mismatched PoolConfig keypair");
      expect(conn1.sendRawTransaction).not.toHaveBeenCalled();

      // 3. Dry-run with ephemeral keypair works and emits clear warning
      logs.length = 0;
      const prevMainnetCfg = process.env.METEORA_DBC_CONFIG_MAINNET;
      // Non-empty whitespace prevents loadEnvLocal() from injecting .env.local while .trim() stays falsy
      process.env.METEORA_DBC_CONFIG_MAINNET = " ";
      let dryEphemeral: Awaited<ReturnType<typeof runMainnetDbcInitCli>>;
      try {
        dryEphemeral = await runMainnetDbcInitCli(
          ["--dry-run", "--payer", payerKp.publicKey.toBase58()],
          {
            connection: makeConn(),
            rpcUrl: "https://rpc.example.com",
            log: (m) => logs.push(m),
            error: (m) => errors.push(m),
          },
        );
      } finally {
        if (prevMainnetCfg === undefined) {
          delete process.env.METEORA_DBC_CONFIG_MAINNET;
        } else {
          process.env.METEORA_DBC_CONFIG_MAINNET = prevMainnetCfg;
        }
      }
      expect(dryEphemeral.exitCode).toBe(0);
      expect(dryEphemeral.output?.ephemeralConfigKeypair).toBe(true);
      expect(String(dryEphemeral.output?.warning)).toContain(
        "cannot be reused for --execute",
      );

      // 4. --execute with valid persistent --config-keypair succeeds through mocked execution and leaks no secret material
      logs.length = 0;
      errors.length = 0;
      const connExec = makeConn();
      (connExec.getAccountInfo as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          owner: METEORA_DBC_PROGRAM_ID,
          data: validConfigBuf,
        });
      const execOk = await runMainnetDbcInitCli(
        [
          "--execute",
          "--payer-keypair",
          payerPath,
          "--config-keypair",
          configPath,
        ],
        {
          connection: connExec,
          rpcUrl: "https://rpc.example.com",
          log: (m) => logs.push(m),
          error: (m) => errors.push(m),
        },
      );
      expect(execOk.exitCode).toBe(0);
      expect(execOk.output?.mode).toBe("executed");
      expect(execOk.output?.ephemeralConfigKeypair).toBe(false);
      expect(execOk.output?.warning).toBeNull();
      expect(execOk.output?.configAddress).toBe(configKp.publicKey.toBase58());
      const combinedOutput = [...logs, ...errors].join("\n");
      expect(combinedOutput).not.toContain(JSON.stringify(payerSecretArr));
      expect(combinedOutput).not.toContain(JSON.stringify(configSecretArr));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects the legacy 100 bps Mainnet PoolConfig address in prepareMainnetDbcConfigInit", async () => {
    const mainnetAddr = (await genPk()).toBase58();
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = mainnetAddr;
    const payerPk = await genPk();
    const mockConn = {
      getGenesisHash: vi.fn().mockResolvedValue(SOLANA_MAINNET_GENESIS_HASH),
    } as unknown as Connection;

    const res = await prepareMainnetDbcConfigInit({
      connection: mockConn,
      rpcUrl: "https://rpc.example.com",
      payerPubkey: payerPk,
      configPubkey: new PublicKey(HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/legacy 100 bps/i);
    }
  });
});
