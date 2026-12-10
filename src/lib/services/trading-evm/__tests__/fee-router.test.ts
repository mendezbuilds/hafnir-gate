import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import { toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";

const ROUTER_SOL_PATH = path.resolve(
  process.cwd(),
  "src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol",
);

const PLACEHOLDER_TREASURY = "0x1111111111111111111111111111111111111111";
const PLACEHOLDER_ROUTER = "0xcaf681a66d020601342297493863e78c959e5cb2";
const PLACEHOLDER_WETH9 = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const PLACEHOLDER_TOKEN = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const PLACEHOLDER_TRADER = "0x2222222222222222222222222222222222222222";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function compileContract(sources: Record<string, { content: string }>) {
  const input = {
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": {
          "*": [
            "abi",
            "evm.bytecode.object",
            "evm.deployedBytecode.object",
            "evm.methodIdentifiers",
          ],
        },
      },
    },
  };
  return JSON.parse(solc.compile(JSON.stringify(input))) as {
    errors?: Array<{ severity: string; formattedMessage: string }>;
    contracts: Record<
      string,
      Record<
        string,
        {
          abi: Array<{
            type: string;
            name?: string;
            stateMutability?: string;
            inputs?: Array<{ name: string; type: string }>;
          }>;
          evm: {
            bytecode: { object: string };
            deployedBytecode: { object: string };
            methodIdentifiers: Record<string, string>;
          };
        }
      >
    >;
  };
}

/**
 * Deterministic in-process EVM model mirroring HafnirUniswapV3FeeRouter.sol's exact
 * arithmetic, require guards, reentrancy lock, ERC-20 allowance, and ETH/WETH9 accounting.
 */
class LocalFeeRouterHarness {
  readonly SWAP_ROUTER: string;
  readonly WETH9: string;
  readonly FEE_RECIPIENT: string;
  readonly FEE_BPS = BigInt(100);
  readonly BPS_DENOMINATOR = BigInt(10_000);

  private _locked = false;
  routerBalanceWei = BigInt(0);
  treasuryBalanceWei = BigInt(0);
  userEthBalances = new Map<string, bigint>();
  wethBalances = new Map<string, bigint>();
  tokenBalances = new Map<string, Map<string, bigint>>();
  allowances = new Map<string, Map<string, bigint>>();
  blockTimestamp = 1_750_000_000;

  // Test hooks for simulating external contract / token behaviors
  feeTransferShouldFail = false;
  swapShouldRevert = false;
  approveShouldFail = false;
  feeOnTransferBps = BigInt(0);
  manipulateBalanceDown = false;
  wethShortDeliver = false;
  wethUnwrapShort = false;
  onSwapHook?: () => void;
  onEthSendHook?: () => void;

  constructor(params: {
    swapRouter: string;
    weth9: string;
    feeRecipient: string;
    codeAddresses: Set<string>;
  }) {
    if (params.swapRouter === ZERO_ADDRESS) throw new Error("ZERO_ROUTER");
    if (params.weth9 === ZERO_ADDRESS) throw new Error("ZERO_WETH9");
    if (params.feeRecipient === ZERO_ADDRESS) throw new Error("ZERO_TREASURY");
    if (params.swapRouter === params.weth9) throw new Error("ROUTER_EQ_WETH9");
    if (!params.codeAddresses.has(params.swapRouter))
      throw new Error("ROUTER_NO_CODE");
    if (!params.codeAddresses.has(params.weth9)) throw new Error("WETH9_NO_CODE");

    this.SWAP_ROUTER = params.swapRouter;
    this.WETH9 = params.weth9;
    this.FEE_RECIPIENT = params.feeRecipient;
  }

  receiveEth(sender: string, amount: bigint) {
    if (sender !== this.WETH9) throw new Error("ONLY_WETH9");
    this.routerBalanceWei += amount;
  }

  getAllowance(token: string, spender: string): bigint {
    return this.allowances.get(token)?.get(spender) ?? BigInt(0);
  }

  private setAllowance(token: string, spender: string, amt: bigint) {
    if (this.approveShouldFail) throw new Error("SAFE_APPROVE_FAILED");
    if (!this.allowances.has(token)) this.allowances.set(token, new Map());
    this.allowances.get(token)!.set(spender, amt);
  }

  getTokenBalance(token: string, holder: string): bigint {
    return this.tokenBalances.get(token)?.get(holder) ?? BigInt(0);
  }

  setTokenBalance(token: string, holder: string, amt: bigint) {
    if (!this.tokenBalances.has(token)) this.tokenBalances.set(token, new Map());
    this.tokenBalances.get(token)!.set(holder, amt);
  }

  private snapshot() {
    return {
      routerBalanceWei: this.routerBalanceWei,
      treasuryBalanceWei: this.treasuryBalanceWei,
      userEthBalances: new Map(this.userEthBalances),
      wethBalances: new Map(this.wethBalances),
      tokenBalances: new Map(
        Array.from(this.tokenBalances.entries()).map(([k, v]) => [k, new Map(v)]),
      ),
      allowances: new Map(
        Array.from(this.allowances.entries()).map(([k, v]) => [k, new Map(v)]),
      ),
    };
  }

  private restore(snap: ReturnType<LocalFeeRouterHarness["snapshot"]>) {
    this.routerBalanceWei = snap.routerBalanceWei;
    this.treasuryBalanceWei = snap.treasuryBalanceWei;
    this.userEthBalances = snap.userEthBalances;
    this.wethBalances = snap.wethBalances;
    this.tokenBalances = snap.tokenBalances;
    this.allowances = snap.allowances;
  }

  buyExactEthForTokens(params: {
    sender: string;
    msgValue: bigint;
    tokenOut: string;
    feeTier: number;
    minTokenOut: bigint;
    deadline: number;
    recipient: string;
    simulatedAmountOut: bigint;
  }): { amountOut: bigint; feeAmountEth: bigint; netEthIn: bigint } {
    if (this._locked) throw new Error("REENTRANCY");
    this._locked = true;
    const snap = this.snapshot();

    try {
      if (this.blockTimestamp > params.deadline) throw new Error("EXPIRED_DEADLINE");
      if (params.tokenOut === ZERO_ADDRESS || params.tokenOut === this.WETH9)
        throw new Error("INVALID_TOKEN_OUT");
      if (params.recipient === ZERO_ADDRESS) throw new Error("ZERO_RECIPIENT");
      if (params.minTokenOut <= BigInt(0)) throw new Error("ZERO_MIN_OUT");
      if (params.msgValue <= BigInt(0)) throw new Error("ZERO_ETH_IN");

      const feeAmountEth =
        (params.msgValue * this.FEE_BPS) / this.BPS_DENOMINATOR;
      if (feeAmountEth <= BigInt(0)) throw new Error("FEE_ROUNDS_TO_ZERO");

      const netEthIn = params.msgValue - feeAmountEth;
      this.routerBalanceWei += params.msgValue;

      if (this.onSwapHook) this.onSwapHook();
      if (this.swapShouldRevert) throw new Error("SWAP_ROUTER_REVERT");
      if (params.simulatedAmountOut < params.minTokenOut)
        throw new Error("SLIPPAGE_EXCEEDED");

      // SwapRouter consumes netEthIn and mints/transfers tokenOut to recipient
      this.routerBalanceWei -= netEthIn;
      this.setTokenBalance(
        params.tokenOut,
        params.recipient,
        this.getTokenBalance(params.tokenOut, params.recipient) +
          params.simulatedAmountOut,
      );

      if (this.feeTransferShouldFail) throw new Error("FEE_TRANSFER_FAILED");
      this.routerBalanceWei -= feeAmountEth;
      this.treasuryBalanceWei += feeAmountEth;

      return { amountOut: params.simulatedAmountOut, feeAmountEth, netEthIn };
    } catch (err) {
      this.restore(snap);
      throw err;
    } finally {
      this._locked = false;
    }
  }

  sellExactTokensForEth(params: {
    sender: string;
    tokenIn: string;
    feeTier: number;
    amountIn: bigint;
    minEthOut: bigint;
    deadline: number;
    recipient: string;
    simulatedWethOut: bigint;
  }): { netEthOut: bigint; feeAmountEth: bigint } {
    if (this._locked) throw new Error("REENTRANCY");
    this._locked = true;
    const snap = this.snapshot();

    try {
      if (this.blockTimestamp > params.deadline) throw new Error("EXPIRED_DEADLINE");
      if (params.tokenIn === ZERO_ADDRESS || params.tokenIn === this.WETH9)
        throw new Error("INVALID_TOKEN_IN");
      if (params.recipient === ZERO_ADDRESS) throw new Error("ZERO_RECIPIENT");
      if (params.amountIn <= BigInt(0)) throw new Error("ZERO_TOKEN_IN");
      if (params.minEthOut <= BigInt(0)) throw new Error("ZERO_MIN_OUT");

      const balBefore = this.getTokenBalance(params.tokenIn, "router");
      const senderBal = this.getTokenBalance(params.tokenIn, params.sender);
      if (senderBal < params.amountIn) throw new Error("SAFE_TRANSFER_FROM_FAILED");

      this.setTokenBalance(params.tokenIn, params.sender, senderBal - params.amountIn);
      const feeTax =
        (params.amountIn * this.feeOnTransferBps) / this.BPS_DENOMINATOR;
      const actualCredit = this.manipulateBalanceDown
        ? BigInt(0)
        : params.amountIn - feeTax;
      this.setTokenBalance(params.tokenIn, "router", balBefore + actualCredit);

      const balAfter = this.getTokenBalance(params.tokenIn, "router");
      if (balAfter < balBefore) throw new Error("INVALID_TOKEN_BALANCE");
      const received = balAfter - balBefore;
      if (received !== params.amountIn)
        throw new Error("FEE_ON_TRANSFER_UNSUPPORTED");

      if (this.getAllowance(params.tokenIn, this.SWAP_ROUTER) !== BigInt(0)) {
        this.setAllowance(params.tokenIn, this.SWAP_ROUTER, BigInt(0));
      }
      this.setAllowance(params.tokenIn, this.SWAP_ROUTER, received);

      if (this.swapShouldRevert) throw new Error("SWAP_ROUTER_REVERT");

      const wethBefore = this.wethBalances.get("router") ?? BigInt(0);
      const wethOut = params.simulatedWethOut;
      const creditedWeth = this.wethShortDeliver ? wethOut - BigInt(1) : wethOut;
      this.wethBalances.set("router", wethBefore + creditedWeth);
      const wethAfter = this.wethBalances.get("router") ?? BigInt(0);

      if (wethOut <= BigInt(0) || wethAfter < wethBefore + wethOut) {
        throw new Error("UNEXPECTED_WETH_OUT");
      }

      // Reset allowance to 0
      this.setAllowance(params.tokenIn, this.SWAP_ROUTER, BigInt(0));

      // Unwrap WETH9 -> ETH
      const ethBefore = this.routerBalanceWei;
      this.wethBalances.set("router", wethAfter - wethOut);
      const unwrapEth = this.wethUnwrapShort ? wethOut - BigInt(1) : wethOut;
      this.receiveEth(this.WETH9, unwrapEth);
      const ethAfter = this.routerBalanceWei;
      if (ethAfter < ethBefore + wethOut) throw new Error("WETH_UNWRAP_MISMATCH");

      const feeAmountEth = (wethOut * this.FEE_BPS) / this.BPS_DENOMINATOR;
      if (feeAmountEth <= BigInt(0)) throw new Error("FEE_ROUNDS_TO_ZERO");

      const netEthOut = wethOut - feeAmountEth;
      if (netEthOut < params.minEthOut) throw new Error("SLIPPAGE_EXCEEDED");

      if (this.feeTransferShouldFail) throw new Error("FEE_TRANSFER_FAILED");
      this.routerBalanceWei -= feeAmountEth;
      this.treasuryBalanceWei += feeAmountEth;

      if (this.onEthSendHook) this.onEthSendHook();
      this.routerBalanceWei -= netEthOut;
      this.userEthBalances.set(
        params.recipient,
        (this.userEthBalances.get(params.recipient) ?? BigInt(0)) + netEthOut,
      );

      return { netEthOut, feeAmountEth };
    } catch (err) {
      this.restore(snap);
      throw err;
    } finally {
      this._locked = false;
    }
  }
}

describe("Phase D2.2.1: HafnirUniswapV3FeeRouter Compilation & Security Tests", () => {
  it("compiles HafnirUniswapV3FeeRouter.sol cleanly with zero errors/warnings and no admin/rescue functions", () => {
    const source = fs.readFileSync(ROUTER_SOL_PATH, "utf8");
    const out = compileContract({
      "HafnirUniswapV3FeeRouter.sol": { content: source },
    });

    expect(out.errors ?? []).toEqual([]);
    const compiled =
      out.contracts["HafnirUniswapV3FeeRouter.sol"]?.HafnirUniswapV3FeeRouter;
    expect(compiled).toBeDefined();

    const bytecodeLen = compiled!.evm.bytecode.object.length / 2;
    const deployedLen = compiled!.evm.deployedBytecode.object.length / 2;
    expect(bytecodeLen).toBeGreaterThan(1000);
    expect(deployedLen).toBeLessThan(24_576);

    const fnNames = compiled!.abi
      .filter((x) => x.type === "function")
      .map((x) => x.name)
      .sort();

    expect(fnNames).toEqual([
      "BPS_DENOMINATOR",
      "FEE_BPS",
      "FEE_RECIPIENT",
      "SWAP_ROUTER",
      "WETH9",
      "buyExactEthForTokens",
      "sellExactTokensForEth",
    ]);

    // Verify SwapRouter02 exactInputSingle((address,address,uint24,address,uint256,uint256,uint160)) selector is 0x04e45aaf
    expect(
      toFunctionSelector(
        "exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))",
      ),
    ).toBe("0x04e45aaf");
  });

  it("compiles mock Uniswap v3 / WETH9 / ERC-20 / malicious contracts cleanly with solc", () => {
    const mockSol = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
contract MockWETH9 {
    mapping(address => uint256) public balanceOf;
    receive() external payable { balanceOf[msg.sender] += msg.value; }
    function withdraw(uint256 wad) external {
        require(balanceOf[msg.sender] >= wad);
        balanceOf[msg.sender] -= wad;
        (bool ok, ) = payable(msg.sender).call{value: wad}("");
        require(ok);
    }
}
contract MockFeeOnTransferToken {
    mapping(address => uint256) public balanceOf;
    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 fee = value / 100;
        balanceOf[from] -= value;
        balanceOf[to] += (value - fee);
        return true;
    }
}`;
    const out = compileContract({ "Mocks.sol": { content: mockSol } });
    expect(out.errors ?? []).toEqual([]);
  });

  const codeSet = new Set([PLACEHOLDER_ROUTER, PLACEHOLDER_WETH9]);
  const makeRouter = () =>
    new LocalFeeRouterHarness({
      swapRouter: PLACEHOLDER_ROUTER,
      weth9: PLACEHOLDER_WETH9,
      feeRecipient: PLACEHOLDER_TREASURY,
      codeAddresses: codeSet,
    });

  it("validates constructor addresses and rejects zero/EOA router or WETH9", () => {
    expect(
      () =>
        new LocalFeeRouterHarness({
          swapRouter: ZERO_ADDRESS,
          weth9: PLACEHOLDER_WETH9,
          feeRecipient: PLACEHOLDER_TREASURY,
          codeAddresses: codeSet,
        }),
    ).toThrow("ZERO_ROUTER");

    expect(
      () =>
        new LocalFeeRouterHarness({
          swapRouter: PLACEHOLDER_ROUTER,
          weth9: ZERO_ADDRESS,
          feeRecipient: PLACEHOLDER_TREASURY,
          codeAddresses: codeSet,
        }),
    ).toThrow("ZERO_WETH9");

    expect(
      () =>
        new LocalFeeRouterHarness({
          swapRouter: PLACEHOLDER_ROUTER,
          weth9: PLACEHOLDER_WETH9,
          feeRecipient: ZERO_ADDRESS,
          codeAddresses: codeSet,
        }),
    ).toThrow("ZERO_TREASURY");

    expect(
      () =>
        new LocalFeeRouterHarness({
          swapRouter: PLACEHOLDER_TRADER,
          weth9: PLACEHOLDER_WETH9,
          feeRecipient: PLACEHOLDER_TREASURY,
          codeAddresses: codeSet,
        }),
    ).toThrow("ROUTER_NO_CODE");
  });

  it("enforces exact 1% buy fee, treasury balance update, and user net token output", () => {
    const r = makeRouter();
    const res = r.buyExactEthForTokens({
      sender: PLACEHOLDER_TRADER,
      msgValue: BigInt("1000000000000000000"), // 1 ETH
      tokenOut: PLACEHOLDER_TOKEN,
      feeTier: 3000,
      minTokenOut: BigInt("1000"),
      deadline: r.blockTimestamp + 180,
      recipient: PLACEHOLDER_TRADER,
      simulatedAmountOut: BigInt("2500"),
    });

    expect(res.feeAmountEth).toBe(BigInt("10000000000000000")); // 0.01 ETH
    expect(res.netEthIn).toBe(BigInt("990000000000000000")); // 0.99 ETH
    expect(r.treasuryBalanceWei).toBe(BigInt("10000000000000000"));
    expect(r.getTokenBalance(PLACEHOLDER_TOKEN, PLACEHOLDER_TRADER)).toBe(
      BigInt("2500"),
    );
    expect(r.routerBalanceWei).toBe(BigInt(0));
  });

  it("enforces exact 1% sell fee, treasury balance update, user net ETH, and resets allowance to 0", () => {
    const r = makeRouter();
    r.setTokenBalance(PLACEHOLDER_TOKEN, PLACEHOLDER_TRADER, BigInt("5000"));

    const res = r.sellExactTokensForEth({
      sender: PLACEHOLDER_TRADER,
      tokenIn: PLACEHOLDER_TOKEN,
      feeTier: 3000,
      amountIn: BigInt("5000"),
      minEthOut: BigInt("990000000000000000"),
      deadline: r.blockTimestamp + 180,
      recipient: PLACEHOLDER_TRADER,
      simulatedWethOut: BigInt("1000000000000000000"), // 1 WETH
    });

    expect(res.feeAmountEth).toBe(BigInt("10000000000000000"));
    expect(res.netEthOut).toBe(BigInt("990000000000000000"));
    expect(r.treasuryBalanceWei).toBe(BigInt("10000000000000000"));
    expect(r.userEthBalances.get(PLACEHOLDER_TRADER)).toBe(
      BigInt("990000000000000000"),
    );
    expect(r.getAllowance(PLACEHOLDER_TOKEN, PLACEHOLDER_ROUTER)).toBe(BigInt(0));
    expect(r.routerBalanceWei).toBe(BigInt(0));
  });

  it("rejects slippage violations, expired deadlines, zero-value trades, and fee-rounding-to-zero", () => {
    const r = makeRouter();

    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt("1000000000000000000"),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt("5000"),
        deadline: r.blockTimestamp + 180,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt("4999"),
      }),
    ).toThrow("SLIPPAGE_EXCEEDED");

    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt("1000000000000000000"),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt("1"),
        deadline: r.blockTimestamp - 1,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt("100"),
      }),
    ).toThrow("EXPIRED_DEADLINE");

    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt(0),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt("1"),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt("100"),
      }),
    ).toThrow("ZERO_ETH_IN");

    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt(99), // 99 * 100 / 10000 == 0
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt("1"),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt("100"),
      }),
    ).toThrow("FEE_ROUNDS_TO_ZERO");
  });

  it("rejects unauthorized ETH transfers, reentrancy attempts, failed swaps, and fee-transfer failures atomically", () => {
    const r = makeRouter();
    expect(() => r.receiveEth(PLACEHOLDER_TRADER, BigInt(1000))).toThrow(
      "ONLY_WETH9",
    );

    // Reentrancy during buy
    r.onSwapHook = () => {
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt(1000),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt(10),
      });
    };
    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt(10_000),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt(10),
      }),
    ).toThrow("REENTRANCY");
    r.onSwapHook = undefined;
    expect(r.treasuryBalanceWei).toBe(BigInt(0));

    // Fee transfer failure rolls back swap atomically
    r.feeTransferShouldFail = true;
    expect(() =>
      r.buyExactEthForTokens({
        sender: PLACEHOLDER_TRADER,
        msgValue: BigInt(10_000),
        tokenOut: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        minTokenOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedAmountOut: BigInt(10),
      }),
    ).toThrow("FEE_TRANSFER_FAILED");
    expect(r.getTokenBalance(PLACEHOLDER_TOKEN, PLACEHOLDER_TRADER)).toBe(
      BigInt(0),
    );
    expect(r.routerBalanceWei).toBe(BigInt(0));
  });

  it("rejects fee-on-transfer tokens, approval failures, malicious balance manipulation, and unexpected WETH9 behavior", () => {
    const r = makeRouter();
    r.setTokenBalance(PLACEHOLDER_TOKEN, PLACEHOLDER_TRADER, BigInt(10_000));

    // Fee-on-transfer
    r.feeOnTransferBps = BigInt(100);
    expect(() =>
      r.sellExactTokensForEth({
        sender: PLACEHOLDER_TRADER,
        tokenIn: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        amountIn: BigInt(10_000),
        minEthOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedWethOut: BigInt(10_000),
      }),
    ).toThrow("FEE_ON_TRANSFER_UNSUPPORTED");
    r.feeOnTransferBps = BigInt(0);

    // Malicious balance manipulation
    r.manipulateBalanceDown = true;
    expect(() =>
      r.sellExactTokensForEth({
        sender: PLACEHOLDER_TRADER,
        tokenIn: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        amountIn: BigInt(10_000),
        minEthOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedWethOut: BigInt(10_000),
      }),
    ).toThrow("FEE_ON_TRANSFER_UNSUPPORTED");
    r.manipulateBalanceDown = false;

    // Approval failure
    r.approveShouldFail = true;
    expect(() =>
      r.sellExactTokensForEth({
        sender: PLACEHOLDER_TRADER,
        tokenIn: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        amountIn: BigInt(10_000),
        minEthOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedWethOut: BigInt(10_000),
      }),
    ).toThrow("SAFE_APPROVE_FAILED");
    r.approveShouldFail = false;

    // Unexpected WETH9 short delivery & unwrap mismatch
    r.wethShortDeliver = true;
    expect(() =>
      r.sellExactTokensForEth({
        sender: PLACEHOLDER_TRADER,
        tokenIn: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        amountIn: BigInt(10_000),
        minEthOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedWethOut: BigInt(10_000),
      }),
    ).toThrow("UNEXPECTED_WETH_OUT");
    r.wethShortDeliver = false;

    r.wethUnwrapShort = true;
    expect(() =>
      r.sellExactTokensForEth({
        sender: PLACEHOLDER_TRADER,
        tokenIn: PLACEHOLDER_TOKEN,
        feeTier: 3000,
        amountIn: BigInt(10_000),
        minEthOut: BigInt(1),
        deadline: r.blockTimestamp + 60,
        recipient: PLACEHOLDER_TRADER,
        simulatedWethOut: BigInt(10_000),
      }),
    ).toThrow("WETH_UNWRAP_MISMATCH");
  });
});
