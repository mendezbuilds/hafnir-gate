// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "@hafnir/HafnirUniswapV3FeeRouter.sol";
import "@mocks/MockWETH9.sol";
import "@mocks/MockERC20.sol";
import "@mocks/MockSwapRouter02.sol";

contract HafnirFeeRouterFuzzTest is Test {
    MockWETH9 internal weth;
    MockSwapRouter02 internal swapRouter;
    MockERC20 internal token;
    HafnirUniswapV3FeeRouter internal router;

    address payable internal treasury = payable(address(0xFEE1));
    address internal trader = address(0xA11CE);

    function setUp() public {
        weth = new MockWETH9();
        swapRouter = new MockSwapRouter02(address(weth));
        token = new MockERC20();
        router = new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(weth),
            treasury
        );

        vm.deal(address(this), 2_000_000 ether);
        weth.deposit{value: 1_000_000 ether}();
        weth.transfer(address(swapRouter), 1_000_000 ether);
    }

    function testFuzz_BuyExactEthFeeAccounting(uint96 rawEth) public {
        uint256 grossEth = bound(uint256(rawEth), 100, 10_000 ether);
        uint256 expectedFee = (grossEth * 100) / 10_000;
        uint256 expectedNet = grossEth - expectedFee;
        uint256 expectedTokens = expectedNet * 1000;

        vm.deal(trader, grossEth);
        uint256 treasuryBefore = treasury.balance;

        vm.prank(trader);
        uint256 out = router.buyExactEthForTokens{value: grossEth}(
            address(token),
            3000,
            expectedTokens,
            block.timestamp + 60,
            trader
        );

        assertEq(out, expectedTokens);
        assertEq(treasury.balance - treasuryBefore, expectedFee);
        assertEq(expectedFee + expectedNet, grossEth);
        assertEq(address(router).balance, 0);
    }

    function testFuzz_SellExactTokensFeeAccounting(uint96 rawTokenIn) public {
        // Ensure tokenIn / 1000 >= 100 wei so fee >= 1 wei
        uint256 tokenIn = bound(uint256(rawTokenIn), 100_000, 100_000_000 ether);
        uint256 grossWeth = tokenIn / 1000;
        uint256 expectedFee = (grossWeth * 100) / 10_000;
        uint256 expectedNetEth = grossWeth - expectedFee;

        token.mint(trader, tokenIn);
        vm.startPrank(trader);
        token.approve(address(router), tokenIn);

        uint256 treasuryBefore = treasury.balance;
        uint256 traderBefore = trader.balance;
        uint256 netOut = router.sellExactTokensForEth(
            address(token),
            3000,
            tokenIn,
            expectedNetEth,
            block.timestamp + 60,
            trader
        );
        vm.stopPrank();

        assertEq(netOut, expectedNetEth);
        assertEq(trader.balance - traderBefore, expectedNetEth);
        assertEq(treasury.balance - treasuryBefore, expectedFee);
        assertEq(token.allowance(address(router), address(swapRouter)), 0);
        assertEq(address(router).balance, 0);
    }

    function testFuzz_RejectsDustRoundingToZero(uint256 dustWei) public {
        uint256 amt = bound(dustWei, 1, 99);
        vm.deal(trader, amt);
        vm.prank(trader);
        vm.expectRevert("FEE_ROUNDS_TO_ZERO");
        router.buyExactEthForTokens{value: amt}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            trader
        );
    }
}
