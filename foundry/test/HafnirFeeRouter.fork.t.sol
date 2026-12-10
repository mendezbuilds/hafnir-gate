// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "@hafnir/HafnirUniswapV3FeeRouter.sol";
import "@mocks/MockERC20.sol";

interface IUniswapV3FactoryFork {
    function feeAmountTickSpacing(uint24 fee) external view returns (int24);
    function getPool(
        address tokenA,
        address tokenB,
        uint24 fee
    ) external view returns (address);
}

interface INonfungiblePositionManagerFork {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function factory() external view returns (address);
    function WETH9() external view returns (address);
    function createAndInitializePoolIfNecessary(
        address token0,
        address token1,
        uint24 fee,
        uint160 sqrtPriceX96
    ) external payable returns (address pool);
    function mint(
        MintParams calldata params
    )
        external
        payable
        returns (
            uint256 tokenId,
            uint128 liquidity,
            uint256 amount0,
            uint256 amount1
        );
}

interface IQuoterV2Fork {
    struct QuoteExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    function factory() external view returns (address);
    function WETH9() external view returns (address);
    function quoteExactInputSingle(
        QuoteExactInputSingleParams memory params
    )
        external
        returns (
            uint256 amountOut,
            uint160 sqrtPriceX96After,
            uint32 initializedTicksCrossed,
            uint256 gasEstimate
        );
}

interface ISwapRouter02Fork {
    function factory() external view returns (address);
    function WETH9() external view returns (address);
}

interface IWETH9Deposit {
    function deposit() external payable;
    function approve(address spender, uint256 value) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

contract HafnirFeeRouterForkTest is Test {
    address internal constant FACTORY =
        0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address internal constant POSITION_MANAGER =
        0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3;
    address internal constant SWAP_ROUTER_02 =
        0xCaf681a66D020601342297493863E78C959E5cb2;
    address internal constant QUOTER_V2 =
        0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7;
    address internal constant WETH9 =
        0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant USDG =
        0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;

    HafnirUniswapV3FeeRouter internal router;
    MockERC20 internal testToken;

    address payable internal treasury = payable(address(0xFEE1));
    address internal trader = address(0xA11CE);
    address internal recipient = address(0xB0B);

    function setUp() public {
        router = new HafnirUniswapV3FeeRouter(
            SWAP_ROUTER_02,
            WETH9,
            treasury
        );
        testToken = new MockERC20();
    }

    function testFork_VerifyDeployedUniswapV3Infrastructure() public view {
        assertEq(block.chainid, 4663);
        assertGt(FACTORY.code.length, 0);
        assertGt(POSITION_MANAGER.code.length, 0);
        assertGt(SWAP_ROUTER_02.code.length, 0);
        assertGt(QUOTER_V2.code.length, 0);
        assertGt(WETH9.code.length, 0);

        assertEq(ISwapRouter02Fork(SWAP_ROUTER_02).factory(), FACTORY);
        assertEq(ISwapRouter02Fork(SWAP_ROUTER_02).WETH9(), WETH9);
        assertEq(INonfungiblePositionManagerFork(POSITION_MANAGER).factory(), FACTORY);
        assertEq(INonfungiblePositionManagerFork(POSITION_MANAGER).WETH9(), WETH9);
        assertEq(IQuoterV2Fork(QUOTER_V2).factory(), FACTORY);
        assertEq(IQuoterV2Fork(QUOTER_V2).WETH9(), WETH9);

        assertEq(IUniswapV3FactoryFork(FACTORY).feeAmountTickSpacing(100), 1);
        assertEq(IUniswapV3FactoryFork(FACTORY).feeAmountTickSpacing(500), 10);
        assertEq(IUniswapV3FactoryFork(FACTORY).feeAmountTickSpacing(3000), 60);
        assertEq(IUniswapV3FactoryFork(FACTORY).feeAmountTickSpacing(10000), 200);
    }

    function testFork_BuyLiveUsdgPoolViaRealSwapRouter02() public {
        uint256 grossEth = 0.01 ether;
        uint256 expectedFee = (grossEth * 100) / 10_000;
        uint256 netEthIn = grossEth - expectedFee;

        (uint256 quotedUsdg, , , ) = IQuoterV2Fork(QUOTER_V2)
            .quoteExactInputSingle(
                IQuoterV2Fork.QuoteExactInputSingleParams({
                    tokenIn: WETH9,
                    tokenOut: USDG,
                    amountIn: netEthIn,
                    fee: 3000,
                    sqrtPriceLimitX96: 0
                })
            );
        assertGt(quotedUsdg, 0);

        uint256 minOut = (quotedUsdg * 99) / 100;
        uint256 treasuryBefore = treasury.balance;
        vm.deal(trader, grossEth);

        vm.prank(trader);
        uint256 actualOut = router.buyExactEthForTokens{value: grossEth}(
            USDG,
            3000,
            minOut,
            block.timestamp + 120,
            recipient
        );

        assertEq(actualOut, quotedUsdg);
        assertEq(treasury.balance - treasuryBefore, expectedFee);
        assertEq(address(router).balance, 0);
        assertEq(IWETH9Deposit(WETH9).balanceOf(address(router)), 0);
    }

    function testFork_CreatePoolAndExecuteBuySellAgainstRealSwapRouter02() public {
        // Deploy & seed a local 1:1 testToken/WETH9 pool via real PositionManager
        uint256 tokenLiq = 100 ether;
        uint256 wethLiq = 100 ether;
        testToken.mint(address(this), tokenLiq);
        vm.deal(address(this), wethLiq);
        IWETH9Deposit(WETH9).deposit{value: wethLiq}();

        testToken.approve(POSITION_MANAGER, tokenLiq);
        IWETH9Deposit(WETH9).approve(POSITION_MANAGER, wethLiq);

        bool tokenIs0 = address(testToken) < WETH9;
        address token0 = tokenIs0 ? address(testToken) : WETH9;
        address token1 = tokenIs0 ? WETH9 : address(testToken);
        uint256 amount0 = tokenIs0 ? tokenLiq : wethLiq;
        uint256 amount1 = tokenIs0 ? wethLiq : tokenLiq;

        // 1:1 price => sqrtPriceX96 = 2^96 = 79228162514264337593543950336
        uint160 sqrtPrice1to1 = 79228162514264337593543950336;
        address pool = INonfungiblePositionManagerFork(POSITION_MANAGER)
            .createAndInitializePoolIfNecessary(
                token0,
                token1,
                3000,
                sqrtPrice1to1
            );
        assertTrue(pool != address(0));

        INonfungiblePositionManagerFork(POSITION_MANAGER).mint(
            INonfungiblePositionManagerFork.MintParams({
                token0: token0,
                token1: token1,
                fee: 3000,
                tickLower: -887220,
                tickUpper: 887220,
                amount0Desired: amount0,
                amount1Desired: amount1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp + 120
            })
        );

        // 1. Buy 1 ETH -> testToken via real SwapRouter02
        uint256 grossBuyEth = 1 ether;
        uint256 expectedBuyFee = 0.01 ether;
        uint256 netBuyEth = 0.99 ether;

        (uint256 quotedTokens, , , ) = IQuoterV2Fork(QUOTER_V2)
            .quoteExactInputSingle(
                IQuoterV2Fork.QuoteExactInputSingleParams({
                    tokenIn: WETH9,
                    tokenOut: address(testToken),
                    amountIn: netBuyEth,
                    fee: 3000,
                    sqrtPriceLimitX96: 0
                })
            );
        assertGt(quotedTokens, 0);

        vm.deal(trader, grossBuyEth);
        uint256 treasuryBefore = treasury.balance;
        vm.prank(trader);
        uint256 tokensBought = router.buyExactEthForTokens{value: grossBuyEth}(
            address(testToken),
            3000,
            quotedTokens,
            block.timestamp + 120,
            trader
        );
        assertEq(tokensBought, quotedTokens);
        assertEq(testToken.balanceOf(trader), quotedTokens);
        assertEq(treasury.balance - treasuryBefore, expectedBuyFee);

        // 2. Sell half of bought tokens -> ETH via real SwapRouter02 + real WETH9
        uint256 sellAmount = tokensBought / 2;
        (uint256 quotedGrossWeth, , , ) = IQuoterV2Fork(QUOTER_V2)
            .quoteExactInputSingle(
                IQuoterV2Fork.QuoteExactInputSingleParams({
                    tokenIn: address(testToken),
                    tokenOut: WETH9,
                    amountIn: sellAmount,
                    fee: 3000,
                    sqrtPriceLimitX96: 0
                })
            );
        uint256 expectedSellFee = (quotedGrossWeth * 100) / 10_000;
        uint256 expectedNetEth = quotedGrossWeth - expectedSellFee;

        uint256 recipientEthBefore = recipient.balance;
        treasuryBefore = treasury.balance;

        vm.startPrank(trader);
        testToken.approve(address(router), sellAmount);
        uint256 actualNetEth = router.sellExactTokensForEth(
            address(testToken),
            3000,
            sellAmount,
            expectedNetEth,
            block.timestamp + 120,
            recipient
        );
        vm.stopPrank();

        assertEq(actualNetEth, expectedNetEth);
        assertEq(recipient.balance - recipientEthBefore, expectedNetEth);
        assertEq(treasury.balance - treasuryBefore, expectedSellFee);
        assertEq(testToken.allowance(address(router), SWAP_ROUTER_02), 0);
        assertEq(address(router).balance, 0);
        assertEq(IWETH9Deposit(WETH9).balanceOf(address(router)), 0);
        assertEq(testToken.balanceOf(address(router)), 0);

        // 3. Slippage protection revert & atomic rollback against real SwapRouter02
        uint256 treasurySnap = treasury.balance;
        vm.deal(trader, 0.1 ether);
        vm.prank(trader);
        vm.expectRevert();
        router.buyExactEthForTokens{value: 0.1 ether}(
            address(testToken),
            3000,
            type(uint256).max,
            block.timestamp + 120,
            trader
        );
        assertEq(treasury.balance, treasurySnap);
        assertEq(trader.balance, 0.1 ether);
    }
}
