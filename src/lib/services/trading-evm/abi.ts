import { parseAbi } from "viem";

/**
 * ABI for HafnirUniswapV3FeeRouter (src/lib/services/trading-evm/HafnirUniswapV3FeeRouter.sol).
 */
export const HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI = parseAbi([
  "function FEE_BPS() view returns (uint256)",
  "function BPS_DENOMINATOR() view returns (uint256)",
  "function SWAP_ROUTER() view returns (address)",
  "function WETH9() view returns (address)",
  "function FEE_RECIPIENT() view returns (address)",
  "function buyExactEthForTokens(address tokenOut, uint24 feeTier, uint256 minTokenOut, uint256 deadline, address recipient) payable returns (uint256 amountOut)",
  "function sellExactTokensForEth(address tokenIn, uint24 feeTier, uint256 amountIn, uint256 minEthOut, uint256 deadline, address recipient) returns (uint256 netEthOut)",
  "event HafnirSwapExecuted(address indexed trader, address indexed recipient, address indexed token, bool isBuy, uint24 feeTier, uint256 grossAmountIn, uint256 netAmountOut, uint256 feeAmountEth)",
]);

/**
 * ABI for Uniswap v3 QuoterV2 on Robinhood Chain (Chain ID 4663).
 */
export const UNISWAP_V3_QUOTER_V2_ABI = parseAbi([
  "function factory() view returns (address)",
  "function WETH9() view returns (address)",
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

/**
 * ABI for Uniswap v3 Factory.
 */
export const UNISWAP_V3_FACTORY_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
]);

/**
 * Minimal ABI for Uniswap v3 Pool state inspection.
 */
export const UNISWAP_V3_POOL_ABI = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
]);
