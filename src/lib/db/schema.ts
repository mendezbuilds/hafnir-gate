import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Better Auth core user table extended with HAFNIR profile & onboarding fields.
 * Email is nullable so wallet-first accounts can onboard without an email and add/verify one later.
 */
export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    username: text("username"),
    usernameNormalized: text("username_normalized").unique(),
    email: text("email").unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    onboardingCompleted: boolean("onboarding_completed").default(true).notNull(),
    preferredMarketChain: text("preferred_market_chain").default("all").notNull(),
    accountStatus: text("account_status").default("active").notNull(),
    platformRole: text("platform_role").default("user").notNull(),
    canTrade: boolean("can_trade").default(true).notNull(),
    canCreateTokens: boolean("can_create_tokens").default(true).notNull(),
    bio: text("bio"),
    websiteUrl: text("website_url"),
    xHandle: text("x_handle"),
    isPublicProfile: boolean("is_public_profile").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "user_account_status_chk",
      sql`${table.accountStatus} IN ('active', 'restricted', 'suspended')`,
    ),
    check(
      "user_platform_role_chk",
      sql`${table.platformRole} IN ('user', 'moderator', 'admin')`,
    ),
    index("user_account_status_idx").on(table.accountStatus),
    index("user_platform_role_idx").on(table.platformRole),
  ],
);

/**
 * Better Auth session table backing HTTP-only session cookies.
 */
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .$onUpdate(() => new Date())
    .notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

/**
 * Better Auth OAuth & credential account table.
 */
export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .$onUpdate(() => new Date())
    .notNull(),
});

/**
 * Better Auth verification token table (email verification & password reset).
 */
export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/**
 * Better Auth database-backed rate limit table for serverless abuse protection.
 */
export const rateLimit = pgTable(
  "rate_limit",
  {
    id: text("id").primaryKey(),
    key: text("key"),
    count: integer("count"),
    lastRequest: bigint("last_request", { mode: "number" }),
  },
  (table) => [index("rate_limit_last_request_idx").on(table.lastRequest)],
);

/**
 * Verified external wallet identities linked to HAFNIR accounts (0..N per user).
 * Strictly non-custodial: stores public addresses and verification timestamps only.
 */
export const walletIdentity = pgTable(
  "wallet_identity",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    chainFamily: text("chain_family").notNull(),
    chainId: text("chain_id").notNull(),
    address: text("address").notNull(),
    addressNormalized: text("address_normalized").notNull(),
    walletProvider: text("wallet_provider").notNull(),
    label: text("label"),
    isPrimary: boolean("is_primary").default(false).notNull(),
    verifiedAt: timestamp("verified_at").defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("wallet_identity_chain_address_uidx").on(
      table.chainFamily,
      table.addressNormalized,
    ),
    uniqueIndex("wallet_identity_primary_per_family_uidx")
      .on(table.userId, table.chainFamily)
      .where(sql`${table.isPrimary} = true`),
  ],
);

/**
 * Short-lived cryptographic nonces for wallet ownership verification (prevents replay & expiry abuse).
 */
export const walletNonce = pgTable(
  "wallet_nonce",
  {
    id: text("id").primaryKey(),
    nonce: text("nonce").notNull().unique(),
    chainFamily: text("chain_family").notNull(),
    chainId: text("chain_id").notNull(),
    addressNormalized: text("address_normalized").notNull(),
    purpose: text("purpose").notNull(),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    message: text("message").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "wallet_nonce_link_user_chk",
      sql`(${table.purpose} <> 'link' OR ${table.requestedByUserId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Recorded user platform activity (account, wallet, profile, and future trading/launchpad events).
 */
export const platformActivity = pgTable("platform_activity", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  eventType: text("event_type").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  metadata: text("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * User-tracked spot assets across Robinhood Chain and Solana.
 * Stores normalized canonical identifiers and static token metadata (no volatile price snapshots).
 */
export const trackedAsset = pgTable(
  "tracked_asset",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ecosystem: text("ecosystem").notNull(),
    network: text("network").notNull(),
    canonicalId: text("canonical_id").notNull(),
    address: text("address").notNull(),
    addressNormalized: text("address_normalized").notNull(),
    symbol: text("symbol").notNull(),
    name: text("name").notNull(),
    decimals: integer("decimals"),
    metadataJson: text("metadata_json"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("tracked_asset_user_canonical_uidx").on(
      table.userId,
      table.canonicalId,
    ),
    index("tracked_asset_user_network_idx").on(table.userId, table.network),
  ],
);

/**
 * User-tracked perpetual markets (e.g., Hyperliquid), strictly separated from spot assets.
 * Stores immutable venue/symbol identity only (no volatile funding, price, or order-book snapshots).
 */
export const trackedPerpMarket = pgTable(
  "tracked_perp_market",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ecosystem: text("ecosystem").notNull(),
    venue: text("venue").notNull(),
    canonicalId: text("canonical_id").notNull(),
    symbol: text("symbol").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("tracked_perp_market_user_canonical_uidx").on(
      table.userId,
      table.canonicalId,
    ),
    index("tracked_perp_market_user_venue_idx").on(table.userId, table.venue),
  ],
);

/**
 * Persistent user watchlist referencing either a tracked spot asset OR a tracked perpetual market.
 * Enforces strict mutual exclusion between spot and perp references at the database level.
 */
export const userWatchlist = pgTable(
  "user_watchlist",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    instrumentKind: text("instrument_kind").notNull(),
    ecosystem: text("ecosystem").notNull(),
    trackedAssetId: text("tracked_asset_id").references(() => trackedAsset.id, {
      onDelete: "cascade",
    }),
    trackedPerpMarketId: text("tracked_perp_market_id").references(
      () => trackedPerpMarket.id,
      { onDelete: "cascade" },
    ),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_watchlist_user_asset_uidx").on(
      table.userId,
      table.trackedAssetId,
    ),
    uniqueIndex("user_watchlist_user_perp_uidx").on(
      table.userId,
      table.trackedPerpMarketId,
    ),
    index("user_watchlist_user_kind_idx").on(
      table.userId,
      table.instrumentKind,
    ),
    check(
      "user_watchlist_single_instrument_chk",
      sql`(${table.instrumentKind} = 'spot' AND ${table.trackedAssetId} IS NOT NULL AND ${table.trackedPerpMarketId} IS NULL) OR (${table.instrumentKind} = 'perp' AND ${table.trackedPerpMarketId} IS NOT NULL AND ${table.trackedAssetId} IS NULL)`,
    ),
  ],
);

/**
 * Global unified market asset registry for both externally launched tokens and future HAFNIR-native launches.
 */
export const marketAsset = pgTable(
  "market_asset",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    address: text("address").notNull(),
    addressNormalized: text("address_normalized").notNull(),
    canonicalId: text("canonical_id").notNull().unique(),
    name: text("name").notNull(),
    symbol: text("symbol").notNull(),
    decimals: integer("decimals"),
    logoUrl: text("logo_url"),
    metadataUri: text("metadata_uri"),
    origin: text("origin").default("unknown").notNull(),
    launchPlatform: text("launch_platform"),
    mintAuthority: text("mint_authority"),
    freezeAuthority: text("freeze_authority"),
    verificationStatus: text("verification_status")
      .default("discovered")
      .notNull(),
    riskStatus: text("risk_status").default("unassessed").notNull(),
    tradabilityStatus: text("tradability_status")
      .default("unverified")
      .notNull(),
    priceUsd: doublePrecision("price_usd"),
    marketCapUsd: doublePrecision("market_cap_usd"),
    liquidityUsd: doublePrecision("liquidity_usd"),
    volume24hUsd: doublePrecision("volume_24h_usd"),
    change24hPct: doublePrecision("change_24h_pct"),
    bondingCurveProgressPct: doublePrecision("bonding_curve_progress_pct"),
    graduated: boolean("graduated").default(false).notNull(),
    primaryPoolAddress: text("primary_pool_address"),
    providerSource: text("provider_source"),
    tokenCreatedAt: timestamp("token_created_at"),
    firstDiscoveredAt: timestamp("first_discovered_at").defaultNow().notNull(),
    lastMetadataUpdatedAt: timestamp("last_metadata_updated_at"),
    lastMarketDataUpdatedAt: timestamp("last_market_data_updated_at"),
    lastCurveAttemptAt: timestamp("last_curve_attempt_at"),
    curveFailureCount: integer("curve_failure_count").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("market_asset_network_addr_uidx").on(
      table.network,
      table.addressNormalized,
    ),
    index("market_asset_origin_idx").on(table.network, table.origin),
    index("market_asset_discovered_idx").on(table.firstDiscoveredAt),
    index("market_asset_active_idx").on(table.isActive, table.network),
  ],
);

/**
 * Persistent liquidity-pool registry supporting multiple DEX pools per asset.
 */
export const marketPool = pgTable(
  "market_pool",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    poolAddress: text("pool_address").notNull(),
    poolAddressNormalized: text("pool_address_normalized").notNull(),
    baseAssetId: text("base_asset_id")
      .notNull()
      .references(() => marketAsset.id, { onDelete: "cascade" }),
    quoteAssetId: text("quote_asset_id").references(() => marketAsset.id, {
      onDelete: "set null",
    }),
    quoteSymbol: text("quote_symbol").notNull(),
    quoteAddress: text("quote_address").notNull(),
    dexId: text("dex_id").notNull(),
    feeTierBps: integer("fee_tier_bps"),
    priceUsd: doublePrecision("price_usd"),
    liquidityUsd: doublePrecision("liquidity_usd"),
    volume24hUsd: doublePrecision("volume_24h_usd"),
    poolCreatedAt: timestamp("pool_created_at"),
    firstObservedAt: timestamp("first_observed_at").defaultNow().notNull(),
    lastObservedAt: timestamp("last_observed_at").defaultNow().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    providerSource: text("provider_source").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("market_pool_network_addr_uidx").on(
      table.network,
      table.poolAddressNormalized,
    ),
    index("market_pool_base_asset_idx").on(table.baseAssetId),
    index("market_pool_dex_idx").on(table.network, table.dexId),
  ],
);

/**
 * Native HAFNIR token launch lifecycle records (Phase C).
 */
export const nativeTokenLaunch = pgTable(
  "native_token_launch",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id").references(() => marketAsset.id, {
      onDelete: "cascade",
    }),
    creatorUserId: text("creator_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    creatorWallet: text("creator_wallet").notNull(),
    network: text("network").notNull(),
    launchMechanism: text("launch_mechanism").notNull(),
    launchPlatform: text("launch_platform").default("hafnir").notNull(),
    launchProvider: text("launch_provider").notNull(),
    tokenMintAddress: text("token_mint_address").notNull(),
    tokenName: text("token_name").notNull(),
    tokenSymbol: text("token_symbol").notNull(),
    decimals: integer("decimals").default(9).notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    category: text("category").default("community_meme").notNull(),
    websiteUrl: text("website_url"),
    xUrl: text("x_url"),
    telegramUrl: text("telegram_url"),
    discordUrl: text("discord_url"),
    metadataUri: text("metadata_uri").notNull(),
    initialSupply: text("initial_supply").notNull(),
    initialLiquidity: text("initial_liquidity"),
    initialBuyAmount: text("initial_buy_amount"),
    graduationThreshold: text("graduation_threshold"),
    authoritiesRevoked: boolean("authorities_revoked").default(true).notNull(),
    quoteMintAddress: text("quote_mint_address"),
    quoteSymbol: text("quote_symbol"),
    poolAddress: text("pool_address"),
    curveAddress: text("curve_address"),
    txSignature: text("tx_signature").unique(),
    setupTxSignature: text("setup_tx_signature").unique(),
    initialBuyTxSignature: text("initial_buy_tx_signature").unique(),
    creationFeeTxHash: text("creation_fee_tx_hash").unique(),
    creationFeeAmountWei: text("creation_fee_amount_wei"),
    creationFeeEthPriceUsd: numeric("creation_fee_eth_price_usd", {
      precision: 24,
      scale: 8,
    }),
    creationFeeUsdAmount: numeric("creation_fee_usd_amount", {
      precision: 24,
      scale: 8,
    }),
    creationFeeRecipient: text("creation_fee_recipient"),
    idempotencyKey: text("idempotency_key").unique(),
    feeStatus: text("fee_status").default("unpaid").notNull(),
    preparedPayloadJson: text("prepared_payload_json"),
    launchStatus: text("launch_status").default("draft").notNull(),
    graduated: boolean("graduated").default(false).notNull(),
    graduatedPoolAddress: text("graduated_pool_address"),
    errorMessage: text("error_message"),
    confirmedAt: timestamp("confirmed_at"),
    effectsStatus: text("effects_status").default("pending").notNull(), // "pending" | "processing" | "completed" | "failed"
    questCompletedAt: timestamp("quest_completed_at", { withTimezone: true }),
    xpCompletedAt: timestamp("xp_completed_at", { withTimezone: true }),
    achievementsCompletedAt: timestamp("achievements_completed_at", {
      withTimezone: true,
    }),
    effectsAttempts: integer("effects_attempts").default(0).notNull(),
    effectsLastAttemptAt: timestamp("effects_last_attempt_at", {
      withTimezone: true,
    }),
    effectsLeaseExpiresAt: timestamp("effects_lease_expires_at", {
      withTimezone: true,
    }),
    effectsProcessingOwner: text("effects_processing_owner"),
    effectsLastError: text("effects_last_error"),
    effectsCompletedAt: timestamp("effects_completed_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "native_token_launch_effects_status_chk",
      sql`${table.effectsStatus} IN ('pending', 'processing', 'completed', 'failed')`,
    ),
    uniqueIndex("native_token_launch_asset_uidx").on(table.assetId),
    uniqueIndex("native_token_launch_network_mint_uidx").on(
      table.network,
      table.tokenMintAddress,
    ),
    index("native_token_launch_creator_idx").on(
      table.creatorWallet,
      table.createdAt,
    ),
    index("native_token_launch_user_idx").on(
      table.creatorUserId,
      table.createdAt,
    ),
    index("native_token_launch_effects_incomplete_idx")
      .on(table.effectsStatus, table.effectsLastAttemptAt)
      .where(
        sql`${table.launchStatus} = 'confirmed' AND ${table.effectsStatus} <> 'completed'`,
      ),
  ],
);

/**
 * Deduplication and replay-protection ledger for ingested blockchain/webhook events.
 */
export const ingestionEvent = pgTable(
  "ingestion_event",
  {
    id: text("id").primaryKey(),
    eventKey: text("event_key").notNull().unique(),
    network: text("network").notNull(),
    source: text("source").notNull(),
    txSignature: text("tx_signature"),
    eventTimestamp: timestamp("event_timestamp").notNull(),
    processedAt: timestamp("processed_at").defaultNow().notNull(),
  },
  (table) => [
    index("ingestion_event_network_ts_idx").on(
      table.network,
      table.eventTimestamp,
    ),
  ],
);

/**
 * Timestamped verification history for `market_asset` (authorities, extensions, pool quality, route quotes, and risk indicators).
 */
export const assetVerification = pgTable(
  "asset_verification",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => marketAsset.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    verificationStatus: text("verification_status").notNull(),
    tradabilityStatus: text("tradability_status").notNull(),
    riskStatus: text("risk_status").notNull(),
    authorityJson: text("authority_json").notNull(),
    poolVerificationJson: text("pool_verification_json").notNull(),
    quoteVerificationJson: text("quote_verification_json").notNull(),
    riskIndicatorsJson: text("risk_indicators_json").notNull(),
    providerSources: text("provider_sources").notNull(),
    verifiedAt: timestamp("verified_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("asset_verification_asset_ts_idx").on(
      table.assetId,
      table.verifiedAt,
    ),
    index("asset_verification_network_idx").on(
      table.network,
      table.verificationStatus,
    ),
  ],
);

/**
 * Timestamped pool quality and base/quote verification history for `market_pool`.
 */
export const poolVerification = pgTable(
  "pool_verification",
  {
    id: text("id").primaryKey(),
    poolId: text("pool_id")
      .notNull()
      .references(() => marketPool.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    qualityStatus: text("quality_status").notNull(),
    baseQuoteValid: boolean("base_quote_valid").notNull(),
    liquidityUsd: doublePrecision("liquidity_usd"),
    volume24hUsd: doublePrecision("volume_24h_usd"),
    evidenceJson: text("evidence_json"),
    providerSource: text("provider_source").notNull(),
    verifiedAt: timestamp("verified_at").defaultNow().notNull(),
  },
  (table) => [
    index("pool_verification_pool_ts_idx").on(table.poolId, table.verifiedAt),
  ],
);

/**
 * Executable Solana trade & HAFNIR 1% platform fee ledger (Phase D1).
 * Tracks prepared, submitted, confirmed, and failed swaps with idempotent
 * on-chain fee reconciliation. Unconfirmed/failed rows are never realized revenue.
 */
export const solanaTradeExecution = pgTable(
  "solana_trade_execution",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    txSignature: text("tx_signature").unique(),
    network: text("network").default("solana").notNull(),
    productCategory: text("product_category").default("spot").notNull(),
    venue: text("venue").default("jupiter").notNull(),
    userWallet: text("user_wallet").notNull(),
    tokenMint: text("token_mint").notNull(),
    direction: text("direction").notNull(),
    inputMint: text("input_mint").notNull(),
    outputMint: text("output_mint").notNull(),
    inputAmount: text("input_amount").notNull(),
    outputAmount: text("output_amount").notNull(),
    grossSolAmount: text("gross_sol_amount").notNull(),
    hafnirFeeBps: integer("hafnir_fee_bps").default(100).notNull(),
    hafnirFeeAmount: text("hafnir_fee_amount").notNull(),
    feeAsset: text("fee_asset").default("WSOL").notNull(),
    feeRecipient: text("fee_recipient").notNull(),
    feeAccount: text("fee_account").notNull(),
    swapMode: text("swap_mode"),
    feeMint: text("fee_mint"),
    preparedMessageHash: text("prepared_message_hash"),
    slippageBps: integer("slippage_bps").notNull(),
    priceImpactPct: text("price_impact_pct"),
    executionStatus: text("execution_status").default("prepared").notNull(),
    confirmationStatus: text("confirmation_status")
      .default("unconfirmed")
      .notNull(),
    reconciliationStatus: text("reconciliation_status")
      .default("pending")
      .notNull(),
    onChainFeeDelta: text("on_chain_fee_delta"),
    usdValuationStatus: text("usd_valuation_status")
      .default("unavailable")
      .notNull(),
    tradeUsdAmount: numeric("trade_usd_amount", { precision: 24, scale: 8 }),
    valuationSource: text("valuation_source"),
    valuedAt: timestamp("valued_at"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    submittedAt: timestamp("submitted_at"),
    confirmedAt: timestamp("confirmed_at"),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("solana_trade_exec_user_ts_idx").on(table.userId, table.createdAt),
    index("solana_trade_exec_wallet_ts_idx").on(
      table.userWallet,
      table.createdAt,
    ),
    index("solana_trade_exec_status_idx").on(
      table.executionStatus,
      table.reconciliationStatus,
    ),
    index("solana_trade_exec_user_cat_ts_idx").on(
      table.userId,
      table.productCategory,
      table.confirmedAt,
    ),
    check(
      "solana_trade_exec_product_cat_chk",
      sql`${table.productCategory} IN ('spot', 'trench', 'perp')`,
    ),
    check(
      "solana_trade_exec_valuation_chk",
      sql`(${table.usdValuationStatus} = 'unavailable' AND ${table.tradeUsdAmount} IS NULL AND ${table.valuationSource} IS NULL AND ${table.valuedAt} IS NULL) OR (${table.usdValuationStatus} = 'available' AND ${table.tradeUsdAmount} IS NOT NULL AND ${table.valuationSource} IS NOT NULL AND ${table.valuedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Robinhood Chain / EVM non-custodial swap execution & HAFNIR fee reconciliation ledger (Phase D2.3).
 */
export const evmTradeExecution = pgTable(
  "evm_trade_execution",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    txHash: text("tx_hash").unique(),
    approvalTxHash: text("approval_tx_hash"),
    network: text("network").default("robinhood").notNull(),
    chainId: integer("chain_id").default(4663).notNull(),
    productCategory: text("product_category").default("spot").notNull(),
    venue: text("venue").default("uniswap_v3").notNull(),
    userWallet: text("user_wallet").notNull(),
    tokenAddress: text("token_address").notNull(),
    poolAddress: text("pool_address"),
    feeTier: integer("fee_tier").notNull(),
    direction: text("direction").notNull(),
    inputToken: text("input_token").notNull(),
    outputToken: text("output_token").notNull(),
    expectedInputAmount: text("expected_input_amount").notNull(),
    expectedOutputAmount: text("expected_output_amount").notNull(),
    minOutputAmount: text("min_output_amount").notNull(),
    actualInputAmount: text("actual_input_amount"),
    actualOutputAmount: text("actual_output_amount"),
    hafnirFeeBps: integer("hafnir_fee_bps").default(100).notNull(),
    expectedFeeEth: text("expected_fee_eth").notNull(),
    onChainFeeEth: text("on_chain_fee_eth"),
    feeAsset: text("fee_asset").default("ETH").notNull(),
    feeRouterAddress: text("fee_router_address").notNull(),
    feeRecipient: text("fee_recipient").notNull(),
    slippageBps: integer("slippage_bps").notNull(),
    priceImpactPct: text("price_impact_pct"),
    deadline: integer("deadline").notNull(),
    executionStatus: text("execution_status").default("prepared").notNull(),
    confirmationStatus: text("confirmation_status")
      .default("unconfirmed")
      .notNull(),
    reconciliationStatus: text("reconciliation_status")
      .default("pending")
      .notNull(),
    blockNumber: text("block_number"),
    usdValuationStatus: text("usd_valuation_status")
      .default("unavailable")
      .notNull(),
    tradeUsdAmount: numeric("trade_usd_amount", { precision: 24, scale: 8 }),
    valuationSource: text("valuation_source"),
    valuedAt: timestamp("valued_at"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    submittedAt: timestamp("submitted_at"),
    confirmedAt: timestamp("confirmed_at"),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("evm_trade_exec_user_ts_idx").on(table.userId, table.createdAt),
    index("evm_trade_exec_wallet_ts_idx").on(
      table.userWallet,
      table.createdAt,
    ),
    index("evm_trade_exec_status_idx").on(
      table.executionStatus,
      table.reconciliationStatus,
    ),
    index("evm_trade_exec_chain_token_idx").on(
      table.chainId,
      table.tokenAddress,
    ),
    index("evm_trade_exec_user_cat_ts_idx").on(
      table.userId,
      table.productCategory,
      table.confirmedAt,
    ),
    check(
      "evm_trade_exec_product_cat_chk",
      sql`${table.productCategory} IN ('spot', 'trench', 'perp')`,
    ),
    check(
      "evm_trade_exec_valuation_chk",
      sql`(${table.usdValuationStatus} = 'unavailable' AND ${table.tradeUsdAmount} IS NULL AND ${table.valuationSource} IS NULL AND ${table.valuedAt} IS NULL) OR (${table.usdValuationStatus} = 'available' AND ${table.tradeUsdAmount} IS NOT NULL AND ${table.valuationSource} IS NOT NULL AND ${table.valuedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Unified cross-network fee accounting ledger (Phase 1.2).
 * Records only verified on-chain collected fees with relational execution references,
 * raw base-unit amounts, optional USD valuation snapshots, and trusted server-side attribution.
 */
export const platformFeeLedger = pgTable(
  "platform_fee_ledger",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    network: text("network").notNull(), // "solana" | "robinhood"
    chainId: integer("chain_id"),
    productCategory: text("product_category").notNull(), // "spot" (extensible: "trench" | "perp")
    venue: text("venue").notNull(), // "jupiter" | "uniswap_v3"
    solanaExecutionId: text("solana_execution_id")
      .references(() => solanaTradeExecution.id, { onDelete: "restrict" })
      .unique(),
    evmExecutionId: text("evm_execution_id")
      .references(() => evmTradeExecution.id, { onDelete: "restrict" })
      .unique(),
    launchId: text("launch_id")
      .references(() => nativeTokenLaunch.id, { onDelete: "restrict" })
      .unique(),
    txReference: text("tx_reference").notNull(),
    eventName: text("event_name"),
    eventLogIndex: integer("event_log_index"),
    tokenAddress: text("token_address").notNull(),
    direction: text("direction").notNull(),
    feeAssetAddress: text("fee_asset_address").notNull(),
    feeAssetSymbol: text("fee_asset_symbol").notNull(),
    feeAssetDecimals: integer("fee_asset_decimals").notNull(),
    feeBps: integer("fee_bps").notNull(),
    feeAmountRaw: text("fee_amount_raw").notNull(),
    feeRecipient: text("fee_recipient").notNull(),
    feeAccount: text("fee_account"),
    usdValuationStatus: text("usd_valuation_status")
      .default("unavailable")
      .notNull(),
    feeAssetPriceUsd: numeric("fee_asset_price_usd", {
      precision: 24,
      scale: 8,
    }),
    feeUsdAmount: numeric("fee_usd_amount", { precision: 24, scale: 8 }),
    valuationSource: text("valuation_source"),
    valuedAt: timestamp("valued_at"),
    traderUserId: text("trader_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    traderWallet: text("trader_wallet").notNull(),
    creatorUserId: text("creator_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    creatorWallet: text("creator_wallet"),
    referrerUserId: text("referrer_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    attributionStatus: text("attribution_status")
      .default("trader_only")
      .notNull(),
    reconciliationStatus: text("reconciliation_status").notNull(),
    confirmedAt: timestamp("confirmed_at").notNull(),
    reconciledAt: timestamp("reconciled_at").defaultNow().notNull(),
    auditMetadata: text("audit_metadata"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "platform_fee_ledger_exec_ref_chk",
      sql`((${table.solanaExecutionId} IS NOT NULL)::int + (${table.evmExecutionId} IS NOT NULL)::int + (${table.launchId} IS NOT NULL)::int) = 1`,
    ),
    check(
      "platform_fee_ledger_net_exec_chk",
      sql`(${table.network} = 'solana' AND ((${table.solanaExecutionId} IS NOT NULL AND ${table.evmExecutionId} IS NULL AND ${table.launchId} IS NULL) OR (${table.launchId} IS NOT NULL AND ${table.solanaExecutionId} IS NULL AND ${table.evmExecutionId} IS NULL))) OR (${table.network} = 'robinhood' AND ((${table.evmExecutionId} IS NOT NULL AND ${table.solanaExecutionId} IS NULL AND ${table.launchId} IS NULL) OR (${table.launchId} IS NOT NULL AND ${table.solanaExecutionId} IS NULL AND ${table.evmExecutionId} IS NULL)))`,
    ),
    check(
      "platform_fee_ledger_fee_amount_chk",
      sql`${table.feeAmountRaw} ~ '^[1-9][0-9]*$'`,
    ),
    check(
      "platform_fee_ledger_fee_bps_chk",
      sql`${table.feeBps} >= 0 AND ${table.feeBps} <= 10000`,
    ),
    check(
      "platform_fee_ledger_valuation_chk",
      sql`(${table.usdValuationStatus} = 'unavailable' AND ${table.feeAssetPriceUsd} IS NULL AND ${table.feeUsdAmount} IS NULL AND ${table.valuationSource} IS NULL AND ${table.valuedAt} IS NULL) OR (${table.usdValuationStatus} = 'available' AND ${table.feeAssetPriceUsd} IS NOT NULL AND ${table.feeUsdAmount} IS NOT NULL AND ${table.valuationSource} IS NOT NULL AND ${table.valuedAt} IS NOT NULL)`,
    ),
    index("platform_fee_ledger_net_cat_ts_idx").on(
      table.network,
      table.productCategory,
      table.confirmedAt,
    ),
    index("platform_fee_ledger_trader_ts_idx").on(
      table.traderUserId,
      table.confirmedAt,
    ),
    index("platform_fee_ledger_creator_ts_idx").on(
      table.creatorUserId,
      table.confirmedAt,
    ),
    index("platform_fee_ledger_referrer_ts_idx").on(
      table.referrerUserId,
      table.confirmedAt,
    ),
    index("platform_fee_ledger_tx_ref_idx").on(table.network, table.txReference),
  ],
);

/**
 * Unique personal referral code per user (Phase 3.5).
 */
export const referralCode = pgTable("referral_code", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  code: text("code").notNull().unique(),
  codeNormalized: text("code_normalized").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Immutable server-persisted referral attribution between referrer and referred user (Phase 3.5).
 */
export const referralAttribution = pgTable(
  "referral_attribution",
  {
    id: text("id").primaryKey(),
    referrerUserId: text("referrer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    referredUserId: text("referred_user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    referralCodeId: text("referral_code_id")
      .notNull()
      .references(() => referralCode.id, { onDelete: "restrict" }),
    referralCodeUsed: text("referral_code_used").notNull(),
    status: text("status").default("active").notNull(),
    attributedAt: timestamp("attributed_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "referral_attribution_no_self_chk",
      sql`${table.referrerUserId} <> ${table.referredUserId}`,
    ),
    check(
      "referral_attribution_status_chk",
      sql`${table.status} IN ('active', 'revoked')`,
    ),
    index("referral_attribution_referrer_ts_idx").on(
      table.referrerUserId,
      table.attributedAt,
    ),
  ],
);

/**
 * Idempotent referral qualification & reward entitlement ledger (Phase 3.5).
 * Enforces one entitlement per referred user and blocks fabricated rewards when economics are unconfigured.
 */
export const referralRewardLedger = pgTable(
  "referral_reward_ledger",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    attributionId: text("attribution_id")
      .notNull()
      .unique()
      .references(() => referralAttribution.id, { onDelete: "restrict" }),
    referrerUserId: text("referrer_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    referredUserId: text("referred_user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "restrict" }),
    qualifyingVolumeUsd: numeric("qualifying_volume_usd", {
      precision: 24,
      scale: 8,
    }).notNull(),
    thresholdUsd: numeric("threshold_usd", { precision: 24, scale: 8 })
      .default("10000.00000000")
      .notNull(),
    economicsStatus: text("economics_status").default("unconfigured").notNull(),
    rewardStatus: text("reward_status")
      .default("awaiting_economics")
      .notNull(),
    rewardAssetSymbol: text("reward_asset_symbol"),
    rewardAmount: numeric("reward_amount", { precision: 24, scale: 8 }),
    qualifiedAt: timestamp("qualified_at").notNull(),
    approvedAt: timestamp("approved_at"),
    paidAt: timestamp("paid_at"),
    rejectedAt: timestamp("rejected_at"),
    payoutReference: text("payout_reference"),
    auditMetadata: text("audit_metadata"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "referral_reward_ledger_no_self_chk",
      sql`${table.referrerUserId} <> ${table.referredUserId}`,
    ),
    check(
      "referral_reward_ledger_threshold_chk",
      sql`${table.qualifyingVolumeUsd} >= 0.00000000 AND ${table.thresholdUsd} > 0.00000000`,
    ),
    check(
      "referral_reward_ledger_economics_chk",
      sql`(${table.economicsStatus} = 'unconfigured' AND ${table.rewardStatus} = 'awaiting_economics' AND ${table.rewardAssetSymbol} IS NULL AND ${table.rewardAmount} IS NULL) OR (${table.economicsStatus} = 'configured' AND ${table.rewardStatus} IN ('earned', 'pending_review', 'approved', 'paid', 'rejected') AND (${table.rewardAmount} IS NULL OR (${table.rewardAmount} >= 0.00000000 AND ${table.rewardAmount} <= 5.00000000)))`,
    ),
    index("referral_reward_ledger_referrer_status_idx").on(
      table.referrerUserId,
      table.rewardStatus,
      table.qualifiedAt,
    ),
  ],
);

/**
 * Unified trade rewards ledger (Phase 2).
 * Records one immutable row per reconciled TRADE fee per reward type
 * (`cashback` 20% = Trader Rewards, `creator` 25% = Creator Rewards, `referrer` 5% = Referral Rewards).
 * Launch / setup fees NEVER create rows here.
 */
export const tradeRewardLedger = pgTable(
  "trade_reward_ledger",
  {
    id: text("id").primaryKey(),
    feeLedgerId: text("fee_ledger_id")
      .notNull()
      .references(() => platformFeeLedger.id, { onDelete: "restrict" }),
    rewardType: text("reward_type").notNull(), // "cashback" | "creator" | "referrer"
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    network: text("network").notNull(), // "solana" | "robinhood"
    tokenAddress: text("token_address").notNull(),
    feeAssetAddress: text("fee_asset_address").notNull(),
    feeAssetSymbol: text("fee_asset_symbol").notNull(),
    feeAssetDecimals: integer("fee_asset_decimals").notNull(),
    sourceFeeAmountRaw: text("source_fee_amount_raw").notNull(),
    shareBps: integer("share_bps").notNull(), // 2000 | 2500 | 500
    rewardAssetAmountRaw: text("reward_asset_amount_raw").notNull(),
    usdValuationStatus: text("usd_valuation_status")
      .default("unavailable")
      .notNull(), // "available" | "unavailable"
    feeAssetPriceUsd: numeric("fee_asset_price_usd", {
      precision: 24,
      scale: 8,
    }),
    rewardUsdAmount: numeric("reward_usd_amount", {
      precision: 24,
      scale: 8,
    }),
    status: text("status").default("pending").notNull(), // "pending" | "available" | "held_review" | "rejected"
    holdReason: text("hold_reason"),
    confirmedAt: timestamp("confirmed_at").notNull(),
    valuedAt: timestamp("valued_at"),
    reviewedBy: text("reviewed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("trade_reward_ledger_fee_type_uidx").on(
      table.feeLedgerId,
      table.rewardType,
    ),
    check(
      "trade_reward_ledger_type_chk",
      sql`${table.rewardType} IN ('cashback', 'creator', 'referrer')`,
    ),
    check(
      "trade_reward_ledger_network_chk",
      sql`${table.network} IN ('solana', 'robinhood')`,
    ),
    check(
      "trade_reward_ledger_share_bps_chk",
      sql`${table.shareBps} IN (500, 2000, 2500)`,
    ),
    check(
      "trade_reward_ledger_status_chk",
      sql`${table.status} IN ('pending', 'available', 'held_review', 'rejected')`,
    ),
    check(
      "trade_reward_ledger_raw_chk",
      sql`${table.sourceFeeAmountRaw} ~ '^[1-9][0-9]*$' AND ${table.rewardAssetAmountRaw} ~ '^[0-9]+$'`,
    ),
    check(
      "trade_reward_ledger_valuation_chk",
      sql`(${table.usdValuationStatus} = 'unavailable' AND ${table.feeAssetPriceUsd} IS NULL AND ${table.rewardUsdAmount} IS NULL AND ${table.valuedAt} IS NULL) OR (${table.usdValuationStatus} = 'available' AND ${table.feeAssetPriceUsd} IS NOT NULL AND ${table.rewardUsdAmount} IS NOT NULL AND ${table.valuedAt} IS NOT NULL)`,
    ),
    index("trade_reward_ledger_user_status_idx").on(
      table.userId,
      table.status,
      table.confirmedAt,
    ),
    index("trade_reward_ledger_status_val_idx").on(
      table.status,
      table.usdValuationStatus,
    ),
  ],
);

/**
 * Auditable user reward payout requests (0% HAFNIR platform fee, $5 combined minimum, Solana USDC).
 * Reserves requested USD balance while in `requested`, `approved`, or `processing` state.
 */
export const rewardPayoutRequest = pgTable(
  "reward_payout_request",
  {
    id: text("id").primaryKey(),
    referenceId: text("reference_id").notNull().unique(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    network: text("network").notNull(), // "solana" | "robinhood" (legacy rows)
    payoutSource: text("payout_source").default("combined").notNull(), // "combined" | "referral" | "campaign" | "general"
    payoutAsset: text("payout_asset").default("USDC").notNull(),
    payoutAssetMint: text("payout_asset_mint"),
    payoutAmountRaw: text("payout_amount_raw"),
    rewardTypesSummary: text("reward_types_summary"),
    rewardBreakdownJson: text("reward_breakdown_json"),
    destinationType: text("destination_type").notNull(), // "connected" | "external"
    destinationAddress: text("destination_address").notNull(),
    destinationAddressNormalized: text("destination_address_normalized").notNull(),
    walletIdentityId: text("wallet_identity_id").references(
      () => walletIdentity.id,
      { onDelete: "set null" },
    ),
    amountUsd: numeric("amount_usd", { precision: 24, scale: 8 }).notNull(),
    platformFeeUsd: numeric("platform_fee_usd", { precision: 24, scale: 8 })
      .default("0.00000000")
      .notNull(),
    netAmountUsd: numeric("net_amount_usd", { precision: 24, scale: 8 }).notNull(),
    networkFeeNote: text("network_fee_note").notNull(),
    status: text("status").default("requested").notNull(), // "requested" | "approved" | "processing" | "paid" | "rejected" | "failed"
    txSignature: text("tx_signature"),
    failureReason: text("failure_reason"),
    rejectionReason: text("rejection_reason"),
    approvedAt: timestamp("approved_at"),
    approvedBy: text("approved_by").references(() => user.id, {
      onDelete: "set null",
    }),
    rejectedAt: timestamp("rejected_at"),
    rejectedBy: text("rejected_by").references(() => user.id, {
      onDelete: "set null",
    }),
    requestedAt: timestamp("requested_at").defaultNow().notNull(),
    processingAt: timestamp("processing_at"),
    paidAt: timestamp("paid_at"),
    failedAt: timestamp("failed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "reward_payout_request_network_chk",
      sql`${table.network} IN ('solana', 'robinhood')`,
    ),
    check(
      "reward_payout_request_dest_type_chk",
      sql`${table.destinationType} IN ('connected', 'external')`,
    ),
    check(
      "reward_payout_request_status_chk",
      sql`${table.status} IN ('requested', 'approved', 'processing', 'paid', 'rejected', 'failed')`,
    ),
    check(
      "reward_payout_request_payout_source_chk",
      sql`${table.payoutSource} IN ('combined', 'referral', 'campaign', 'general')`,
    ),
    check(
      "reward_payout_request_min_amount_chk",
      sql`${table.amountUsd} >= 5.00000000 AND ${table.platformFeeUsd} = 0.00000000 AND ${table.netAmountUsd} = ${table.amountUsd}`,
    ),
    check(
      "reward_payout_request_paid_tx_chk",
      sql`${table.status} <> 'paid' OR (${table.txSignature} IS NOT NULL AND ${table.paidAt} IS NOT NULL)`,
    ),
    uniqueIndex("reward_payout_request_tx_sig_uidx")
      .on(table.txSignature)
      .where(sql`${table.txSignature} IS NOT NULL`),
    index("reward_payout_request_user_status_idx").on(
      table.userId,
      table.status,
      table.requestedAt,
    ),
  ],
);

/**
 * Immutable audit trail for every payout state transition.
 */
export const rewardPayoutEvent = pgTable(
  "reward_payout_event",
  {
    id: text("id").primaryKey(),
    payoutRequestId: text("payout_request_id")
      .notNull()
      .references(() => rewardPayoutRequest.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actorType: text("actor_type").notNull(), // "user" | "system" | "settlement_verifier"
    actorId: text("actor_id"),
    txSignature: text("tx_signature"),
    note: text("note"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("reward_payout_event_request_idx").on(
      table.payoutRequestId,
      table.createdAt,
    ),
  ],
);

/**
 * Official HAFNIR payout certificates, issued strictly after verified `paid` settlement.
 */
export const rewardPayoutCertificate = pgTable(
  "reward_payout_certificate",
  {
    id: text("id").primaryKey(),
    payoutRequestId: text("payout_request_id")
      .notNull()
      .unique()
      .references(() => rewardPayoutRequest.id, { onDelete: "restrict" }),
    referenceId: text("reference_id").notNull().unique(),
    verificationCode: text("verification_code").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    recipientDisplayName: text("recipient_display_name").notNull(),
    amountUsd: numeric("amount_usd", { precision: 24, scale: 8 }).notNull(),
    rewardCategory: text("reward_category").notNull(),
    rewardTypesSummary: text("reward_types_summary"),
    rewardBreakdownJson: text("reward_breakdown_json"),
    network: text("network").notNull(),
    destinationAddress: text("destination_address").notNull(),
    txSignature: text("tx_signature").notNull(),
    issuedAt: timestamp("issued_at").defaultNow().notNull(),
  },
  (table) => [
    index("reward_payout_certificate_user_idx").on(table.userId, table.issuedAt),
  ],
);

/**
 * Tracks payout-eligibility email notification cycles per user so users are not
 * spammed on every subsequent reward credit while already >= $5 eligible.
 */
export const rewardNotificationCycle = pgTable("reward_notification_cycle", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  isCurrentlyEligible: boolean("is_currently_eligible").default(false).notNull(),
  lastNotifiedCycleAt: timestamp("last_notified_cycle_at"),
  lastEligibleBalanceUsd: numeric("last_eligible_balance_usd", {
    precision: 24,
    scale: 8,
  }),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/**
 * One-time callback states for admin Solflare Universal Link treasury ATA ceremonies.
 * Consumed atomically via single-statement UPDATE ... RETURNING across all serverless instances.
 */
export const treasuryAtaCallbackStates = pgTable(
  "treasury_ata_callback_states",
  {
    stateHash: text("state_hash").primaryKey(),
    sessionId: text("session_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("treasury_ata_cb_session_exp_idx").on(
      table.sessionId,
      table.expiresAt,
    ),
  ],
);

/**
 * Idempotent ledger of claimed Meteora DBC partner fees, DAMM v2 locked LP
 * position fees, and post-migration leftover withdrawals.
 */
export const dbcRevenueClaim = pgTable(
  "dbc_revenue_claim",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    claimType: text("claim_type").notNull(), // "dbc_partner_fee" | "damm_v2_position_fee" | "dbc_leftover"
    cluster: text("cluster").notNull(), // "devnet" | "mainnet-beta"
    poolAddress: text("pool_address").notNull(),
    positionAddress: text("position_address"),
    tokenMint: text("token_mint").notNull(),
    recipientWallet: text("recipient_wallet").notNull(),
    quoteAmountRaw: text("quote_amount_raw").notNull(),
    baseAmountRaw: text("base_amount_raw").notNull(),
    txSignature: text("tx_signature").notNull().unique(),
    status: text("status").notNull().default("confirmed"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("dbc_revenue_claim_cluster_type_idx").on(
      table.cluster,
      table.claimType,
      table.confirmedAt,
    ),
    index("dbc_revenue_claim_pool_idx").on(table.poolAddress, table.confirmedAt),
  ],
);

/**
 * Canonical, idempotent snapshot of every verified & reconciled trade feeding
 * Arena missions, quests, referrals, XP, and achievements from one source of truth.
 */
export const tradeAttributionSnapshot = pgTable(
  "trade_attribution_snapshot",
  {
    id: text("id").primaryKey(),
    executionKey: text("execution_key").notNull().unique(), // "solana:<id>" | "evm:<id>"
    solanaExecutionId: text("solana_execution_id").references(
      () => solanaTradeExecution.id,
      { onDelete: "cascade" },
    ),
    evmExecutionId: text("evm_execution_id").references(
      () => evmTradeExecution.id,
      { onDelete: "cascade" },
    ),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    tokenAddress: text("token_address").notNull(),
    marketBucket: text("market_bucket").notNull(), // "spots" | "bonding" | "graduated"
    isHafnirLaunchpad: boolean("is_hafnir_launchpad").default(false).notNull(),
    isCreatorToken: boolean("is_creator_token").default(false).notNull(),
    tradeUsdAmount: numeric("trade_usd_amount", {
      precision: 24,
      scale: 8,
    }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
    processingStatus: text("processing_status").default("pending").notNull(), // "pending" | "processing" | "completed" | "failed"
    referralCompletedAt: timestamp("referral_completed_at", {
      withTimezone: true,
    }),
    arenaCompletedAt: timestamp("arena_completed_at", { withTimezone: true }),
    xpCompletedAt: timestamp("xp_completed_at", { withTimezone: true }),
    achievementsCompletedAt: timestamp("achievements_completed_at", {
      withTimezone: true,
    }),
    processingAttempts: integer("processing_attempts").default(0).notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    processingOwner: text("processing_owner"),
    lastError: text("last_error"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "trade_attr_bucket_chk",
      sql`${table.marketBucket} IN ('spots', 'bonding', 'graduated')`,
    ),
    check(
      "trade_attr_processing_status_chk",
      sql`${table.processingStatus} IN ('pending', 'processing', 'completed', 'failed')`,
    ),
    index("trade_attr_user_confirmed_idx").on(table.userId, table.confirmedAt),
    index("trade_attr_bucket_confirmed_idx").on(
      table.marketBucket,
      table.confirmedAt,
    ),
    index("trade_attr_incomplete_idx")
      .on(table.processingStatus, table.lastAttemptAt)
      .where(sql`${table.processingStatus} <> 'completed'`),
  ],
);

/**
 * Seasonal Arena campaigns with configurable economics & schedules.
 */
export const arenaCampaign = pgTable(
  "arena_campaign",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    seasonNumber: integer("season_number").notNull(),
    status: text("status").default("not_scheduled").notNull(), // "not_scheduled" | "upcoming" | "active" | "ended" | "frozen"
    economicsStatus: text("economics_status").default("unconfigured").notNull(), // "unconfigured" | "configured"
    prizePoolUsd: numeric("prize_pool_usd", { precision: 24, scale: 8 }),
    eligibleVolumeUsd: numeric("eligible_volume_usd", { precision: 24, scale: 8 }),
    unlockedPoolUsd: numeric("unlocked_pool_usd", { precision: 24, scale: 8 }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    frozenAt: timestamp("frozen_at", { withTimezone: true }),
    frozenBy: text("frozen_by").references(() => user.id, {
      onDelete: "set null",
    }),
    configJson: text("config_json"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "arena_campaign_status_chk",
      sql`${table.status} IN ('not_scheduled', 'upcoming', 'active', 'ended', 'frozen')`,
    ),
    check(
      "arena_campaign_dates_chk",
      sql`(${table.status} = 'not_scheduled' AND ${table.startsAt} IS NULL AND ${table.endsAt} IS NULL) OR (${table.status} <> 'not_scheduled' AND ${table.startsAt} IS NOT NULL AND ${table.endsAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Per-user daily and weekly Arena mission progress & completion.
 */
export const arenaMissionProgress = pgTable(
  "arena_mission_progress",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id").references(() => arenaCampaign.id, {
      onDelete: "set null",
    }),
    periodType: text("period_type").notNull(), // "daily" | "weekly"
    periodKey: text("period_key").notNull(), // "YYYY-MM-DD" | "YYYY-Www"
    missionKey: text("mission_key").notNull(),
    progressUsd: numeric("progress_usd", { precision: 24, scale: 8 })
      .default("0.00000000")
      .notNull(),
    progressCount: integer("progress_count").default(0).notNull(),
    targetUsd: numeric("target_usd", { precision: 24, scale: 8 }),
    targetCount: integer("target_count"),
    pointsAwarded: integer("points_awarded").default(0).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("arena_mission_user_period_key_uidx").on(
      table.userId,
      table.periodType,
      table.periodKey,
      table.missionKey,
    ),
    index("arena_mission_user_period_idx").on(
      table.userId,
      table.periodType,
      table.periodKey,
    ),
  ],
);

/**
 * Idempotent Arena points ledger powering daily, weekly, and seasonal leaderboards.
 */
export const arenaPointsLedger = pgTable(
  "arena_points_ledger",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id").references(() => arenaCampaign.id, {
      onDelete: "set null",
    }),
    periodDayKey: text("period_day_key").notNull(),
    periodWeekKey: text("period_week_key").notNull(),
    sourceType: text("source_type").notNull(), // "daily_mission" | "weekly_mission" | "streak_bonus" | "competition"
    sourceRef: text("source_ref").notNull(),
    points: integer("points").notNull(),
    metadata: text("metadata"),
    awardedAt: timestamp("awarded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("arena_points_user_awarded_idx").on(table.userId, table.awardedAt),
    index("arena_points_day_idx").on(table.periodDayKey, table.points),
    index("arena_points_week_idx").on(table.periodWeekKey, table.points),
    index("arena_points_campaign_idx").on(table.campaignId, table.points),
  ],
);

/**
 * Per-user Arena daily activity streak state.
 */
export const arenaStreak = pgTable("arena_streak", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  currentStreak: integer("current_streak").default(0).notNull(),
  longestStreak: integer("longest_streak").default(0).notNull(),
  lastActiveDay: text("last_active_day"),
  currentRunStartDay: text("current_run_start_day"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/**
 * Special Quests supporting individual completion records & configurable USDC rewards.
 */
export const arenaSpecialQuest = pgTable("arena_special_quest", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  questType: text("quest_type").notNull(), // "token_creation" | "volume"
  marketBucket: text("market_bucket"), // "spots" | "bonding" | "graduated" | null
  targetUsd: numeric("target_usd", { precision: 24, scale: 8 }),
  targetCount: integer("target_count"),
  economicsStatus: text("economics_status").default("unconfigured").notNull(), // "unconfigured" | "configured"
  usdcRewardUsd: numeric("usdc_reward_usd", { precision: 24, scale: 8 }),
  fundedPoolActive: boolean("funded_pool_active").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/**
 * Individual Special Quest progress & USDC reward claim tracking per user.
 */
export const arenaQuestCompletion = pgTable(
  "arena_quest_completion",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    questId: text("quest_id")
      .notNull()
      .references(() => arenaSpecialQuest.id, { onDelete: "cascade" }),
    progressUsd: numeric("progress_usd", { precision: 24, scale: 8 })
      .default("0.00000000")
      .notNull(),
    progressCount: integer("progress_count").default(0).notNull(),
    completed: boolean("completed").default(false).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    usdcRewardUsd: numeric("usdc_reward_usd", { precision: 24, scale: 8 }),
    claimStatus: text("claim_status").default("unconfigured").notNull(), // "unconfigured" | "eligible" | "requested" | "paid"
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    payoutRequestId: text("payout_request_id").references(
      () => rewardPayoutRequest.id,
      { onDelete: "set null" },
    ),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("arena_quest_completion_user_quest_uidx").on(
      table.userId,
      table.questId,
    ),
    index("arena_quest_completion_user_status_idx").on(
      table.userId,
      table.claimStatus,
    ),
  ],
);

/**
 * Separate XP & Level progression (independent of Arena Points & financial rewards).
 */
export const userProgression = pgTable("user_progression", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  totalXp: integer("total_xp").default(0).notNull(),
  level: integer("level").default(1).notNull(),
  showArenaStats: boolean("show_arena_stats").default(true).notNull(),
  showLaunchpadHistory: boolean("show_launchpad_history").default(true).notNull(),
  showActivityHistory: boolean("show_activity_history").default(false).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const userXpLedger = pgTable(
  "user_xp_ledger",
  {
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sourceType: text("source_type").notNull(), // "trade" | "launch" | "mission" | "quest" | "achievement"
    sourceRef: text("source_ref").notNull(),
    xpAmount: integer("xp_amount").notNull(),
    awardedAt: timestamp("awarded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("user_xp_ledger_user_awarded_idx").on(table.userId, table.awardedAt),
  ],
);

/**
 * Achievement definitions and unlocked user badges with rarity tiers.
 */
export const achievementDefinition = pgTable("achievement_definition", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(), // "trading" | "arena" | "launchpad" | "social"
  rarity: text("rarity").notNull(), // "common" | "rare" | "epic" | "legendary"
  metricType: text("metric_type").notNull(),
  thresholdValue: numeric("threshold_value", {
    precision: 24,
    scale: 8,
  }).notNull(),
  xpReward: integer("xp_amount").default(0).notNull(),
});

export const userAchievement = pgTable(
  "user_achievement",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    achievementId: text("achievement_id")
      .notNull()
      .references(() => achievementDefinition.id, { onDelete: "cascade" }),
    sourceRef: text("source_ref"),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("user_achievement_user_ach_uidx").on(
      table.userId,
      table.achievementId,
    ),
  ],
);

/**
 * Guarantees one trade execution is never counted twice for the same Arena mission.
 */
export const arenaMissionTradeEvent = pgTable(
  "arena_mission_trade_event",
  {
    id: text("id").primaryKey(),
    executionKey: text("execution_key").notNull(),
    missionKey: text("mission_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => arenaCampaign.id, { onDelete: "cascade" }),
    periodType: text("period_type").notNull(), // "daily" | "weekly"
    periodKey: text("period_key").notNull(),
    tradeUsdAmount: numeric("trade_usd_amount", {
      precision: 24,
      scale: 8,
    }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("arena_mission_trade_exec_mission_uidx").on(
      table.executionKey,
      table.missionKey,
    ),
    index("arena_mission_trade_user_campaign_idx").on(
      table.userId,
      table.campaignId,
      table.confirmedAt,
    ),
  ],
);

/**
 * Tracks the highest streak bonus awarded per continuous UTC streak run so
 * only the highest milestone applies per run (3d +100, 5d +250 total, 7d +500 total).
 */
export const arenaStreakBonusAward = pgTable(
  "arena_streak_bonus_award",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => arenaCampaign.id, { onDelete: "cascade" }),
    runStartDay: text("run_start_day").notNull(),
    highestMilestoneDays: integer("highest_milestone_days").notNull(),
    totalBonusAwarded: integer("total_bonus_awarded").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("arena_streak_bonus_user_camp_run_uidx").on(
      table.userId,
      table.campaignId,
      table.runStartDay,
    ),
  ],
);

/**
 * Frozen Season Campaign prize awards (separate from the $5 trade rewards balance).
 * Paid manually by admin in USDC on Solana ONLY to the winner's verified linked wallet.
 * Disqualified places remain empty with no automatic replacement.
 */
export const campaignPrizeAward = pgTable(
  "campaign_prize_award",
  {
    id: text("id").primaryKey(),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => arenaCampaign.id, { onDelete: "restrict" }),
    awardType: text("award_type").notNull(), // "trader_prize" | "creator_campaign"
    rank: integer("rank").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    tokenAddress: text("token_address"),
    tokenName: text("token_name"),
    seasonPoints: integer("season_points"),
    eligibleVolumeUsd: numeric("eligible_volume_usd", {
      precision: 24,
      scale: 8,
    }).notNull(),
    eligibleTradeCount: integer("eligible_trade_count").default(0).notNull(),
    distinctTradersCount: integer("distinct_traders_count"),
    flagsJson: text("flags_json"),
    amountUsd: numeric("amount_usd", { precision: 24, scale: 8 }).notNull(),
    payoutAsset: text("payout_asset").default("USDC").notNull(),
    payoutAmountRaw: text("payout_amount_raw").notNull(),
    destinationAddress: text("destination_address"),
    status: text("status").default("pending_review").notNull(), // "pending_review" | "approved" | "disqualified" | "paid"
    disqualifyReason: text("disqualify_reason"),
    txSignature: text("tx_signature"),
    frozenAt: timestamp("frozen_at", { withTimezone: true }).notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by").references(() => user.id, {
      onDelete: "set null",
    }),
    disqualifiedAt: timestamp("disqualified_at", { withTimezone: true }),
    disqualifiedBy: text("disqualified_by").references(() => user.id, {
      onDelete: "set null",
    }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("campaign_prize_award_camp_type_rank_uidx").on(
      table.campaignId,
      table.awardType,
      table.rank,
    ),
    uniqueIndex("campaign_prize_award_tx_sig_uidx")
      .on(table.txSignature)
      .where(sql`${table.txSignature} IS NOT NULL`),
    check(
      "campaign_prize_award_type_chk",
      sql`${table.awardType} IN ('trader_prize', 'creator_campaign')`,
    ),
    check(
      "campaign_prize_award_status_chk",
      sql`${table.status} IN ('pending_review', 'approved', 'disqualified', 'paid')`,
    ),
    check(
      "campaign_prize_award_amount_chk",
      sql`${table.amountUsd} > 0 AND ${table.rank} >= 1`,
    ),
    check(
      "campaign_prize_award_paid_tx_chk",
      sql`${table.status} <> 'paid' OR (${table.txSignature} IS NOT NULL AND ${table.paidAt} IS NOT NULL AND ${table.destinationAddress} IS NOT NULL)`,
    ),
    index("campaign_prize_award_user_idx").on(table.userId, table.status),
  ],
);

/**
 * Public verification certificates for frozen campaign prizes, issued strictly
 * after on-chain verified USDC settlement.
 */
export const campaignPrizeCertificate = pgTable(
  "campaign_prize_certificate",
  {
    id: text("id").primaryKey(),
    awardId: text("award_id")
      .notNull()
      .unique()
      .references(() => campaignPrizeAward.id, { onDelete: "restrict" }),
    referenceId: text("reference_id").notNull().unique(),
    verificationCode: text("verification_code").notNull().unique(),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => arenaCampaign.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    awardType: text("award_type").notNull(), // "trader_prize" | "creator_campaign"
    title: text("title").notNull(), // "Season 1 Trader Prize" | "Season 1 Creator Campaign"
    rank: integer("rank").notNull(),
    tokenName: text("token_name"),
    recipientDisplayName: text("recipient_display_name").notNull(),
    amountUsd: numeric("amount_usd", { precision: 24, scale: 8 }).notNull(),
    network: text("network").default("solana").notNull(),
    destinationAddress: text("destination_address").notNull(),
    txSignature: text("tx_signature").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("campaign_prize_cert_user_idx").on(table.userId, table.issuedAt),
  ],
);
