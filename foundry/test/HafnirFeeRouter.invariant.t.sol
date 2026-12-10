// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "@hafnir/HafnirUniswapV3FeeRouter.sol";
import "@mocks/MockWETH9.sol";
import "@mocks/MockERC20.sol";
import "@mocks/MockSwapRouter02.sol";

contract RouterHandler is Test {
    HafnirUniswapV3FeeRouter public immutable router;
    MockSwapRouter02 public immutable swapRouter;
    MockWETH9 public immutable weth;
    MockERC20 public immutable token;
    address public immutable actor = address(0xCAFE);

    uint256 public cumulativeFees;

    constructor(
        HafnirUniswapV3FeeRouter _router,
        MockSwapRouter02 _swapRouter,
        MockWETH9 _weth,
        MockERC20 _token
    ) {
        router = _router;
        swapRouter = _swapRouter;
        weth = _weth;
        token = _token;
    }

    function buy(uint96 rawEth) external {
        uint256 ethIn = bound(uint256(rawEth), 1000, 10 ether);
        uint256 fee = (ethIn * 100) / 10_000;
        vm.deal(actor, ethIn);
        vm.prank(actor);
        router.buyExactEthForTokens{value: ethIn}(
            address(token),
            3000,
            1,
            block.timestamp + 60,
            actor
        );
        cumulativeFees += fee;
    }

    function sell(uint96 rawTokens) external {
        uint256 bal = token.balanceOf(actor);
        if (bal < 100_000) return;
        uint256 amt = bound(uint256(rawTokens), 100_000, bal);
        uint256 grossWeth = amt / 1000;
        uint256 fee = (grossWeth * 100) / 10_000;
        if (fee == 0 || weth.balanceOf(address(swapRouter)) < grossWeth) return;

        vm.startPrank(actor);
        token.approve(address(router), amt);
        router.sellExactTokensForEth(
            address(token),
            3000,
            amt,
            1,
            block.timestamp + 60,
            actor
        );
        vm.stopPrank();
        cumulativeFees += fee;
    }
}

contract HafnirFeeRouterInvariantTest is Test {
    MockWETH9 internal weth;
    MockSwapRouter02 internal swapRouter;
    MockERC20 internal token;
    HafnirUniswapV3FeeRouter internal router;
    RouterHandler internal handler;

    address payable internal treasury = payable(address(0xFEE1));

    function setUp() public {
        weth = new MockWETH9();
        swapRouter = new MockSwapRouter02(address(weth));
        token = new MockERC20();
        router = new HafnirUniswapV3FeeRouter(
            address(swapRouter),
            address(weth),
            treasury
        );

        vm.deal(address(this), 20_000 ether);
        weth.deposit{value: 10_000 ether}();
        weth.transfer(address(swapRouter), 10_000 ether);

        handler = new RouterHandler(router, swapRouter, weth, token);
        targetContract(address(handler));
    }

    function invariant_RouterHoldsZeroEth() public view {
        assertEq(address(router).balance, 0);
    }

    function invariant_RouterHoldsZeroWeth() public view {
        assertEq(weth.balanceOf(address(router)), 0);
    }

    function invariant_RouterHoldsZeroTokens() public view {
        assertEq(token.balanceOf(address(router)), 0);
    }

    function invariant_TreasuryEqualsCumulativeFees() public view {
        assertEq(treasury.balance, handler.cumulativeFees());
    }
}
