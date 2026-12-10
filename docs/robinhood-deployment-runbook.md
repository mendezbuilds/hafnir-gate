# HAFNIR — Robinhood Chain (`4663`) Deployment Runbook

> **CRITICAL SAFETY RULE:** Keep `ROBINHOOD_TRADING_ENABLED="false"` and `NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED="false"` throughout all preparation, treasury verification, contract deployment, Blockscout verification, and database migration steps. Enable them only after every verification gate passes.

---

## 1. Pre-Deployment Requirements

1. **Compiler & EVM Target**
   - `foundry.toml` pins `solc_version = "0.8.39"`, `evm_version = "cancun"`, `optimizer = true`, `optimizer_runs = 200`.
   - Robinhood Chain (`4663`) runs Arbitrum Nitro (verified `ArbOS 61` via `ArbSys(0x64).arbOSVersion() == 116`), which supports Cancun opcodes.
2. **Deployer Key Custody & Funding**
   - Use a hardware wallet (`--ledger` or `--trezor`) or an encrypted Foundry keystore (`--account <name>`). Never pass raw private keys in `.env` files, shell history, or CLI flags.
   - Set `HAFNIR_ROBINHOOD_DEPLOYER` to the exact deployer EOA address. Foundry binds `vm.startBroadcast(deployer)` to this address and fails closed if the hardware/keystore signer does not match.
   - Fund the deployer EOA on Chain ID `4663` with only the ETH needed for deployment gas (e.g. `0.005 ETH`–`0.02 ETH`).
   - Confirm `HAFNIR_ROBINHOOD_DEPLOYER != HAFNIR_ROBINHOOD_TREASURY`.
3. **Treasury (Safe Multisig) Verification**
   - Before accepting a Safe as `HAFNIR_ROBINHOOD_TREASURY` on Chain ID `4663`, record and verify:
     1. On-chain `getOwners()`, `getThreshold()`, fallback handler, and guard (if any).
     2. A live inbound test ETH transfer (e.g. `0.0001 ETH`) to the Safe on `4663` succeeds.
     3. A live outbound transaction signed by the required threshold of production signers executes cleanly on `4663` (proving the Safe UI or documented Safe CLI signing flow works end-to-end).
     4. Fork test (`HafnirFeeRouter.fork.t.sol`) passes with the production Safe address as `FEE_RECIPIENT`.
4. **RPC Readiness**
   - Configure primary `ROBINHOOD_RPC_URL` and secondary `ROBINHOOD_RPC_FALLBACK_URL` (for automatic `viem` `fallback()` transport in the app).

---

## 2. Dry-Run Simulation (NO On-Chain Broadcast)

Run Foundry tests and a **read-only simulation** without `--broadcast`. No wallet funds are spent and no transactions are sent.

```bash
# 1. Run unit and deployment tests
forge test --match-path "foundry/test/DeployHafnirFeeRouter.t.sol" -vvv
forge test --match-path "foundry/test/HafnirFeeRouter*.t.sol" --no-match-path "foundry/test/HafnirFeeRouter.fork.t.sol"

# 2. Run fork tests against Robinhood Chain (4663)
forge test --match-path "foundry/test/HafnirFeeRouter.fork.t.sol" --fork-url robinhood -vvv

# 3. Dry-run deployment script (NO --broadcast)
export HAFNIR_ROBINHOOD_DEPLOYER="0xYOUR_DEPLOYER_EOA"
export HAFNIR_ROBINHOOD_TREASURY="0xYOUR_SAFE_TREASURY"

forge script foundry/script/DeployHafnirUniswapV3FeeRouter.s.sol:DeployHafnirUniswapV3FeeRouter \
  --rpc-url robinhood \
  --chain 4663 \
  -vvvv
```

Confirm in the dry-run output:
- `block.chainid == 4663`
- `validatePreDeployment` and `verifyTreasuryCanReceiveEth` pass
- `ROUTER_DEPLOYED` (or `EXISTING_ROUTER_VERIFIED` if already deployed via `CREATE2`) prints the deterministic router address
- `verifyDeployedRouter` passes all immutable checks (`SWAP_ROUTER`, `WETH9`, `FEE_RECIPIENT`, `FEE_BPS`, `BPS_DENOMINATOR`)

---

## 3. Live Deployment (Explicit `--broadcast`)

Only proceed after dry-run simulation succeeds and treasury evidence is signed off.

```bash
export HAFNIR_ROBINHOOD_DEPLOYER="0xYOUR_DEPLOYER_EOA"
export HAFNIR_ROBINHOOD_TREASURY="0xYOUR_SAFE_TREASURY"

# Hardware wallet example (--ledger); alternatively use --trezor or --account <keystore>
forge script foundry/script/DeployHafnirUniswapV3FeeRouter.s.sol:DeployHafnirUniswapV3FeeRouter \
  --rpc-url robinhood \
  --chain 4663 \
  --ledger \
  --broadcast \
  -vvvv
```

- **Duplicate Deployment Protection:** The script deploys via `CREATE2` (`DEPLOYMENT_SALT = keccak256("HAFNIR_UNISWAP_V3_FEE_ROUTER_V1_4663")`) and checks `predicted.code.length > 0` before broadcasting. Rerunning the script verifies the existing router and returns without deploying a duplicate.

---

## 4. Blockscout Source Verification

```bash
DEPLOYED_ROUTER="0xDEPLOYED_ROUTER_ADDRESS"
CONSTRUCTOR_ARGS=$(cast abi-encode "constructor(address,address,address)" \
  0xCaf681a66D020601342297493863E78C959E5cb2 \
  0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73 \
  "$HAFNIR_ROBINHOOD_TREASURY")

forge verify-contract \
  --chain 4663 \
  --verifier blockscout \
  --verifier-url "https://robinhoodchain.blockscout.com/api" \
  --constructor-args "$CONSTRUCTOR_ARGS" \
  "$DEPLOYED_ROUTER" \
  src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol:HafnirUniswapV3FeeRouter
```

---

## 5. Artifact & Address Recording

`/foundry/broadcast/` is gitignored. Immediately after `--broadcast`:
1. Archive `foundry/broadcast/DeployHafnirUniswapV3FeeRouter.s.sol/4663/run-latest.json` in your secure release/ops record.
2. Record:
   - Network & Chain ID (`4663`)
   - Deployed `HafnirUniswapV3FeeRouter` address
   - Deployment transaction hash & block number
   - `HAFNIR_ROBINHOOD_DEPLOYER` and `HAFNIR_ROBINHOOD_TREASURY`
   - Blockscout verification URL (`https://robinhoodchain.blockscout.com/address/<DEPLOYED_ROUTER>`)
3. Set `HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS="<DEPLOYED_ROUTER>"` in deployment environment config (keep `ROBINHOOD_TRADING_ENABLED="false"` until DB migration is complete).

---

## 6. Database Migration Sequencing

Apply pending Drizzle migrations **before** enabling trading flags:

```bash
pnpm db:migrate
```

Verify `evm_trade_execution` (from `drizzle/0010_nappy_frog_thor.sql`) exists in the target PostgreSQL database before setting `ROBINHOOD_TRADING_ENABLED="true"` and `NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED="true"`.

---

## 7. Failure, Recovery & Rollback

- **Pre-deployment or simulation revert:** No transaction is broadcast and no gas is spent. Fix the failing input/RPC condition and re-run dry-run.
- **Broadcasted deployment with failed verification:** Inspect `foundry/broadcast/DeployHafnirUniswapV3FeeRouter.s.sol/4663/run-latest.json` and Blockscout. Because the router is immutable (`FEE_RECIPIENT` cannot be changed), do **not** point production env vars to a misconfigured router; redeploy with corrected `HAFNIR_ROBINHOOD_TREASURY` (which produces a new `CREATE2` address).
- **Emergency production rollback:**
  1. Set `ROBINHOOD_TRADING_ENABLED="false"` and `NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED="false"` immediately.
  2. Redeploy/restart the application and verify `GET /api/trade/status?network=robinhood` returns `enabled: false`.
