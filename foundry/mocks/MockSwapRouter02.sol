// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@hafnir/HafnirUniswapV3FeeRouter.sol";
import "./MockWETH9.sol";

interface IMintableToken {
    function mint(address to, uint256 amount) external;
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

interface IReenterOnSwap {
    function buyExactEthForTokens(
        address tokenOut,
        uint24 feeTier,
        uint256 minTokenOut,
        uint256 deadline,
        address recipient
    ) external payable returns (uint256);
}

contract MockSwapRouter02 is ISwapRouter02 {
    address public immutable weth9;
    // Price ratio: 1 ETH -> 1000 tokens (or 1000 tokens -> 1 ETH)
    uint256 public buyRate = 1000;
    uint256 public sellDivisor = 1000;

    bool public forceRevert;
    bool public shortDeliverWeth;
    bool public reenterOnBuy;
    address public reenterTarget;

    constructor(address _weth9) {
        weth9 = _weth9;
    }

    function setForceRevert(bool v) external {
        forceRevert = v;
    }

    function setShortDeliverWeth(bool v) external {
        shortDeliverWeth = v;
    }

    function setReenterOnBuy(bool v, address target) external {
        reenterOnBuy = v;
        reenterTarget = target;
    }

    function exactInputSingle(
        ExactInputSingleParams calldata params
    ) external payable override returns (uint256 amountOut) {
        require(!forceRevert, "MOCK_ROUTER_REVERT");

        if (reenterOnBuy && reenterTarget != address(0)) {
            IReenterOnSwap(reenterTarget).buyExactEthForTokens{value: msg.value}(
                params.tokenOut,
                params.fee,
                1,
                block.timestamp + 60,
                params.recipient
            );
        }

        if (params.tokenIn == weth9) {
            require(msg.value == params.amountIn, "ETH_INPUT_MISMATCH");
            amountOut = params.amountIn * buyRate;
            require(amountOut >= params.amountOutMinimum, "TOO_LITTLE_RECEIVED");
            IMintableToken(params.tokenOut).mint(params.recipient, amountOut);
        } else if (params.tokenOut == weth9) {
            // Pull tokenIn from caller (HafnirUniswapV3FeeRouter)
            (bool ok, bytes memory data) = params.tokenIn.call(
                abi.encodeWithSelector(
                    0x23b872dd,
                    msg.sender,
                    address(this),
                    params.amountIn
                )
            );
            require(
                ok && (data.length == 0 || abi.decode(data, (bool))),
                "ROUTER_PULL_FAILED"
            );

            amountOut = params.amountIn / sellDivisor;
            require(amountOut >= params.amountOutMinimum, "TOO_LITTLE_RECEIVED");

            uint256 creditAmt = shortDeliverWeth && amountOut > 0
                ? amountOut - 1
                : amountOut;
            MockWETH9(payable(weth9)).transfer(params.recipient, creditAmt);
        } else {
            revert("UNSUPPORTED_PAIR");
        }
    }
}
