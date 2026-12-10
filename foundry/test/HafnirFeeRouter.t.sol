// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "@hafnir/HafnirUniswapV3FeeRouter.sol";
import "@mocks/MockWETH9.sol";
import "@mocks/MockERC20.sol";
import "@mocks/MockSwapRouter02.sol";
import "@mocks/MockMaliciousActors.sol";

contract HafnirFeeRouterTest is Test {
    MockWETH9 internal weth;
    MockSwapRouter02 internal swapRouter;
    MockERC20 internal token;
    HafnirUniswapV3FeeRouter internal router;

    address payable internal treasury = payable(address(0xFEE1));
    address internal trader = address(0xA11CE);
    address internal recipient = address(0xB0B);

    function setUp() public {
        weth = new MockWETH9();
        swapRouter = new MockSwapRouter02(address(weth));
        token = new MockERC20();
        router = new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(weth),
            treasury
        );

        // Pre-fund MockSwapRouter02 with WETH liquidity for sells
        vm.deal(address(this), 1000 ether);
        weth.deposit{value: 500 ether}();
        weth.transfer(address(swapRouter), 500 ether);

        vm.deal(trader, 100 ether);
    }

    // -------------------------------------------------------------------------
    // 1. Constructor Validation
    // -------------------------------------------------------------------------

    function test_ConstructorRejectsInvalidAddresses() public {
        vm.expectRevert("ZERO_ROUTER");
        new HafnirUniswapV3FeeRouter(address(0), address(weth), treasury);

        vm.expectRevert("ZERO_WETH9");
        new HafnirUniswapV3FeeRouter(address(swapRouter), address(0), treasury);

        vm.expectRevert("ZERO_TREASURY");
        new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(weth),
            payable(address(0))
        );

        vm.expectRevert("ROUTER_EQ_WETH9");
        new HafnirUniswapV3FeeRouter(address(weth), address(weth), treasury);

        vm.expectRevert("ROUTER_NO_CODE");
        new HafnirUniswapV3FeeRouter(address(0x1234), address(weth), treasury);

        vm.expectRevert("WETH9_NO_CODE");
        new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(0x5678),
            treasury
        );
    }

    // -------------------------------------------------------------------------
    // 2. Buy: ETH -> Token & 1% Fee
    // -------------------------------------------------------------------------

    function test_BuyExactEthForTokens_CollectsOnePercentFee() public {
        uint256 grossEth = 10 ether;
        uint256 expectedFee = 0.1 ether;
        uint256 expectedNetEth = 9.9 ether;
        uint256 expectedTokens = expectedNetEth * 1000;

        uint256 treasuryBefore = treasury.balance;

        vm.prank(trader);
        uint256 amountOut = router.buyExactEthForTokens{value: grossEth}(
            address(token),
            3000,
            expectedTokens,
            block.timestamp + 120,
            recipient
        );

        assertEq(amountOut, expectedTokens);
        assertEq(token.balanceOf(recipient), expectedTokens);
        assertEq(treasury.balance - treasuryBefore, expectedFee);
        assertEq(address(router).balance, 0);
        assertEq(address(swapRouter).balance, expectedNetEth);
    }

    // -------------------------------------------------------------------------
    // 3. Sell: Token -> ETH, 1% Fee, & Allowance Reset
    // -------------------------------------------------------------------------

    function test_SellExactTokensForEth_CollectsOnePercentFeeAndResetsAllowance()
        public
    {
        uint256 tokenIn = 10_000 ether; // yields 10 WETH at 1000:1
        uint256 expectedFee = 0.1 ether;
        uint256 expectedNetEth = 9.9 ether;

        token.mint(trader, tokenIn);
        vm.startPrank(trader);
        token.approve(address(router), tokenIn);

        uint256 treasuryBefore = treasury.balance;
        uint256 recipientBefore = recipient.balance;

        uint256 netOut = router.sellExactTokensForEth(
            address(token),
            3000,
            tokenIn,
            expectedNetEth,
            block.timestamp + 120,
            recipient
        );
        vm.stopPrank();

        assertEq(netOut, expectedNetEth);
        assertEq(recipient.balance - recipientBefore, expectedNetEth);
        assertEq(treasury.balance - treasuryBefore, expectedFee);
        assertEq(token.allowance(address(router), address(swapRouter)), 0);
        assertEq(token.balanceOf(address(router)), 0);
        assertEq(weth.balanceOf(address(router)), 0);
        assertEq(address(router).balance, 0);
    }

    function test_SellSupportsNonStandardNoReturnERC20AndResetsZero() public {
        MockNoReturnERC20 usdtLike = new MockNoReturnERC20();
        uint256 tokenIn = 5_000 ether; // 5 WETH
        usdtLike.mint(trader, tokenIn);

        vm.startPrank(trader);
        usdtLike.approve(address(router), tokenIn);
        uint256 netOut = router.sellExactTokensForEth(
            address(usdtLike),
            3000,
            tokenIn,
            4.95 ether,
            block.timestamp + 120,
            recipient
        );
        vm.stopPrank();

        assertEq(netOut, 4.95 ether);
        assertEq(usdtLike.allowance(address(router), address(swapRouter)), 0);
    }

    // -------------------------------------------------------------------------
    // 4. Slippage, Deadline, Zero-Value, and Rounding Guards
    // -------------------------------------------------------------------------

    function test_EnforcesMinOutAndDeadlinesAndZeroGuards() public {
        // Expired deadline
        vm.prank(trader);
        vm.expectRevert("EXPIRED_DEADLINE");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            1,
            block.timestamp - 1,
            recipient
        );

        // Zero minTokenOut
        vm.prank(trader);
        vm.expectRevert("ZERO_MIN_OUT");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            0,
            block.timestamp + 60,
            recipient
        );

        // Zero msg.value
        vm.prank(trader);
        vm.expectRevert("ZERO_ETH_IN");
        router.buyExactEthForTokens{value: 0}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            recipient
        );

        // Fee rounds to zero (< 100 wei)
        vm.prank(trader);
        vm.expectRevert("FEE_ROUNDS_TO_ZERO");
        router.buyExactEthForTokens{value: 99}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            recipient
        );

        // Zero recipient & router-as-recipient on buy
        vm.prank(trader);
        vm.expectRevert("ZERO_RECIPIENT");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            address(0)
        );

        vm.prank(trader);
        vm.expectRevert("ROUTER_RECIPIENT");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            address(router)
        );

        // Zero recipient & router-as-recipient on sell
        token.mint(trader, 1000 ether);
        vm.startPrank(trader);
        token.approve(address(router), 2000 ether);
        vm.expectRevert("ZERO_RECIPIENT");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            address(0)
        );
        vm.expectRevert("ROUTER_RECIPIENT");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            address(router)
        );
        vm.stopPrank();

        // Buy slippage breach
        vm.prank(trader);
        vm.expectRevert("TOO_LITTLE_RECEIVED");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            1000 ether,
            block.timestamp + 60,
            recipient
        );

        // Sell slippage breach (post-fee netEthOut < minEthOut)
        token.mint(trader, 1000 ether); // 1 WETH gross -> 0.99 ETH net
        vm.startPrank(trader);
        token.approve(address(router), 1000 ether);
        vm.expectRevert("SLIPPAGE_EXCEEDED");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            0.991 ether,
            block.timestamp + 60,
            recipient
        );
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 5. Reentrancy Protection
    // -------------------------------------------------------------------------

    function test_BlocksReentrancyOnBuyAndSell() public {
        // Reentrancy via SwapRouter callback on buy
        swapRouter.setReenterOnBuy(true, address(router));
        vm.prank(trader);
        vm.expectRevert("REENTRANCY");
        router.buyExactEthForTokens{value: 1 ether}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            recipient
        );
        swapRouter.setReenterOnBuy(false, address(0));

        // Reentrancy via ETH recipient fallback on sell
        MockReentrantRecipient evilRecipient = new MockReentrantRecipient(
            address(router),
            address(token)
        );
        token.mint(trader, 1000 ether);
        token.mint(address(evilRecipient), 1000 ether);
        vm.prank(address(evilRecipient));
        token.approve(address(router), 1000 ether);

        vm.startPrank(trader);
        token.approve(address(router), 1000 ether);
        vm.expectRevert("USER_ETH_TRANSFER_FAILED");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            address(evilRecipient)
        );
        vm.stopPrank();

        // Reentrancy via malicious ERC20 transferFrom: inner buy reverts REENTRANCY,
        // causing transferFrom to bubble revert and _safeTransferFrom to revert SAFE_TRANSFER_FROM_FAILED.
        MockReentrantERC20 evilToken = new MockReentrantERC20();
        evilToken.setRouterTarget(address(router));
        evilToken.mint(trader, 1000 ether);
        vm.startPrank(trader);
        evilToken.approve(address(router), 1000 ether);
        vm.expectRevert("SAFE_TRANSFER_FROM_FAILED");
        router.sellExactTokensForEth(
            address(evilToken),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            recipient
        );
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 6. Fee-on-Transfer, Approval Failure, Unauthorized WETH, & Rollback
    // -------------------------------------------------------------------------

    function test_RejectsFeeOnTransferAndApprovalFailure() public {
        MockFeeOnTransferERC20 fotToken = new MockFeeOnTransferERC20();
        fotToken.mint(trader, 1000 ether);
        vm.startPrank(trader);
        fotToken.approve(address(router), 1000 ether);
        vm.expectRevert("FEE_ON_TRANSFER_UNSUPPORTED");
        router.sellExactTokensForEth(
            address(fotToken),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            recipient
        );
        vm.stopPrank();

        MockFailingApproveERC20 badApprove = new MockFailingApproveERC20();
        badApprove.setFailSpenderCaller(address(router));
        badApprove.mint(trader, 1000 ether);
        vm.startPrank(trader);
        badApprove.approve(address(router), 1000 ether);
        vm.expectRevert("SAFE_APPROVE_FAILED");
        router.sellExactTokensForEth(
            address(badApprove),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            recipient
        );
        vm.stopPrank();
    }

    function test_RejectsDirectEthFromNonWethAndUnexpectedWethBehavior() public {
        vm.prank(trader);
        (bool ok, ) = address(router).call{value: 1 ether}("");
        assertFalse(ok);

        // Short WETH delivery from router
        token.mint(trader, 1000 ether);
        vm.startPrank(trader);
        token.approve(address(router), 1000 ether);
        swapRouter.setShortDeliverWeth(true);
        vm.expectRevert("UNEXPECTED_WETH_OUT");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            recipient
        );
        swapRouter.setShortDeliverWeth(false);

        // Short WETH withdraw unwrap
        weth.setShortWithdraw(true);
        vm.expectRevert("WETH_UNWRAP_MISMATCH");
        router.sellExactTokensForEth(
            address(token),
            3000,
            1000 ether,
            1,
            block.timestamp + 60,
            recipient
        );
        weth.setShortWithdraw(false);
        vm.stopPrank();
    }

    function test_AtomicRollbackOnSwapOrFeeTransferFailure() public {
        // Failed swap leaves trader & treasury balances unchanged
        uint256 traderBefore = trader.balance;
        uint256 treasuryBefore = treasury.balance;
        swapRouter.setForceRevert(true);

        vm.prank(trader);
        vm.expectRevert("MOCK_ROUTER_REVERT");
        router.buyExactEthForTokens{value: 2 ether}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            recipient
        );
        swapRouter.setForceRevert(false);

        assertEq(trader.balance, traderBefore);
        assertEq(treasury.balance, treasuryBefore);
        assertEq(token.balanceOf(recipient), 0);

        // Reverting treasury rolls back entire buy
        MockRevertingTreasury badTreasury = new MockRevertingTreasury();
        HafnirUniswapV3FeeRouter routerBadTreasury = new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(weth),
            payable(address(badTreasury))
        );

        vm.prank(trader);
        vm.expectRevert("FEE_TRANSFER_FAILED");
        routerBadTreasury.buyExactEthForTokens{value: 2 ether}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            recipient
        );
        assertEq(token.balanceOf(recipient), 0);
        assertEq(trader.balance, traderBefore);
    }
}
