// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
}

interface IWETH9 is IERC20Minimal {
    function withdraw(uint256 wad) external;
}

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(
        ExactInputSingleParams calldata params
    ) external payable returns (uint256 amountOut);
}

/// @title HafnirUniswapV3FeeRouter
/// @notice Stateless, non-upgradeable, zero-admin Uniswap v3 SwapRouter02 wrapper for
///         Robinhood Chain (Chain ID 4663) enforcing HAFNIR's 1% (100 bps) native ETH fee
///         on both ETH -> Token buys and Token -> ETH sells.
/// @dev TRAPPED ASSET NOTICE: This contract has NO owner, NO admin, and NO token/ETH rescue
///      functions. Any ERC-20 tokens or ETH sent directly to this contract outside of
///      normal WETH9 unwrapping will be permanently inaccessible.
contract HafnirUniswapV3FeeRouter {
    uint256 public constant FEE_BPS = 100; // 1.00%
    uint256 public constant BPS_DENOMINATOR = 10_000;

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    address public immutable SWAP_ROUTER;
    address public immutable WETH9;
    address payable public immutable FEE_RECIPIENT;

    uint256 private _status;

    event HafnirSwapExecuted(
        address indexed trader,
        address indexed recipient,
        address indexed token,
        bool isBuy,
        uint24 feeTier,
        uint256 grossAmountIn,
        uint256 netAmountOut,
        uint256 feeAmountEth
    );

    modifier nonReentrant() {
        require(_status != _ENTERED, "REENTRANCY");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    constructor(
        address _swapRouter,
        address _weth9,
        address payable _feeRecipient
    ) {
        require(_swapRouter != address(0), "ZERO_ROUTER");
        require(_weth9 != address(0), "ZERO_WETH9");
        require(_feeRecipient != address(0), "ZERO_TREASURY");
        require(_swapRouter != _weth9, "ROUTER_EQ_WETH9");
        require(_feeRecipient != _swapRouter, "TREASURY_EQ_ROUTER");
        require(_feeRecipient != _weth9, "TREASURY_EQ_WETH9");
        require(_feeRecipient != address(this), "TREASURY_EQ_SELF");
        require(msg.sender != _feeRecipient, "DEPLOYER_EQ_TREASURY");
        require(tx.origin != _feeRecipient, "ORIGIN_EQ_TREASURY");
        require(_swapRouter.code.length > 0, "ROUTER_NO_CODE");
        require(_weth9.code.length > 0, "WETH9_NO_CODE");

        SWAP_ROUTER = _swapRouter;
        WETH9 = _weth9;
        FEE_RECIPIENT = _feeRecipient;
        _status = _NOT_ENTERED;
    }

    /// @notice Accepts native ETH solely from WETH9 during sell unwrapping.
    receive() external payable {
        require(msg.sender == WETH9, "ONLY_WETH9");
    }

    /// @notice Buys `tokenOut` with native ETH, deducting 1% ETH fee from gross `msg.value`.
    function buyExactEthForTokens(
        address tokenOut,
        uint24 feeTier,
        uint256 minTokenOut,
        uint256 deadline,
        address recipient
    ) external payable nonReentrant returns (uint256 amountOut) {
        require(block.timestamp <= deadline, "EXPIRED_DEADLINE");
        require(tokenOut != address(0) && tokenOut != WETH9, "INVALID_TOKEN_OUT");
        require(recipient != address(0), "ZERO_RECIPIENT");
        require(recipient != address(this), "ROUTER_RECIPIENT");
        require(minTokenOut > 0, "ZERO_MIN_OUT");
        require(msg.value > 0, "ZERO_ETH_IN");

        uint256 feeAmountEth = (msg.value * FEE_BPS) / BPS_DENOMINATOR;
        require(feeAmountEth > 0, "FEE_ROUNDS_TO_ZERO");

        uint256 netEthIn = msg.value - feeAmountEth;

        amountOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle{value: netEthIn}(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WETH9,
                tokenOut: tokenOut,
                fee: feeTier,
                recipient: recipient,
                amountIn: netEthIn,
                amountOutMinimum: minTokenOut,
                sqrtPriceLimitX96: 0
            })
        );

        require(amountOut >= minTokenOut, "SLIPPAGE_EXCEEDED");

        (bool feeOk, ) = FEE_RECIPIENT.call{value: feeAmountEth}("");
        require(feeOk, "FEE_TRANSFER_FAILED");

        emit HafnirSwapExecuted(
            msg.sender,
            recipient,
            tokenOut,
            true,
            feeTier,
            msg.value,
            amountOut,
            feeAmountEth
        );
    }

    /// @notice Sells `amountIn` of `tokenIn` for native ETH, deducting 1% ETH fee from unwrapped output.
    /// @dev Rejects fee-on-transfer tokens where actual received balance != `amountIn`.
    function sellExactTokensForEth(
        address tokenIn,
        uint24 feeTier,
        uint256 amountIn,
        uint256 minEthOut,
        uint256 deadline,
        address recipient
    ) external nonReentrant returns (uint256 netEthOut) {
        require(block.timestamp <= deadline, "EXPIRED_DEADLINE");
        require(tokenIn != address(0) && tokenIn != WETH9, "INVALID_TOKEN_IN");
        require(recipient != address(0), "ZERO_RECIPIENT");
        require(recipient != address(this), "ROUTER_RECIPIENT");
        require(amountIn > 0, "ZERO_TOKEN_IN");
        require(minEthOut > 0, "ZERO_MIN_OUT");
        require(tokenIn.code.length > 0, "TOKEN_NO_CODE");

        uint256 received = _pullExactTokens(tokenIn, msg.sender, amountIn);

        if (IERC20Minimal(tokenIn).allowance(address(this), SWAP_ROUTER) != 0) {
            _safeApprove(tokenIn, SWAP_ROUTER, 0);
        }
        _safeApprove(tokenIn, SWAP_ROUTER, received);

        uint256 wethOut;
        {
            uint256 wethBefore = IWETH9(WETH9).balanceOf(address(this));
            wethOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: tokenIn,
                    tokenOut: WETH9,
                    fee: feeTier,
                    recipient: address(this),
                    amountIn: received,
                    amountOutMinimum: 1,
                    sqrtPriceLimitX96: 0
                })
            );
            uint256 wethAfter = IWETH9(WETH9).balanceOf(address(this));
            require(
                wethOut > 0 && wethAfter >= wethBefore + wethOut,
                "UNEXPECTED_WETH_OUT"
            );
        }

        _safeApprove(tokenIn, SWAP_ROUTER, 0);

        uint256 feeAmountEth;
        (netEthOut, feeAmountEth) = _unwrapAndDistributeEth(
            wethOut,
            minEthOut,
            recipient
        );

        emit HafnirSwapExecuted(
            msg.sender,
            recipient,
            tokenIn,
            false,
            feeTier,
            amountIn,
            netEthOut,
            feeAmountEth
        );
    }

    function _pullExactTokens(
        address tokenIn,
        address from,
        uint256 amountIn
    ) private returns (uint256 received) {
        uint256 balBefore = IERC20Minimal(tokenIn).balanceOf(address(this));
        _safeTransferFrom(tokenIn, from, address(this), amountIn);
        uint256 balAfter = IERC20Minimal(tokenIn).balanceOf(address(this));
        require(balAfter >= balBefore, "INVALID_TOKEN_BALANCE");
        received = balAfter - balBefore;
        require(received == amountIn, "FEE_ON_TRANSFER_UNSUPPORTED");
    }

    function _unwrapAndDistributeEth(
        uint256 wethOut,
        uint256 minEthOut,
        address recipient
    ) private returns (uint256 netEthOut, uint256 feeAmountEth) {
        uint256 ethBefore = address(this).balance;
        IWETH9(WETH9).withdraw(wethOut);
        uint256 ethAfter = address(this).balance;
        require(ethAfter >= ethBefore + wethOut, "WETH_UNWRAP_MISMATCH");

        feeAmountEth = (wethOut * FEE_BPS) / BPS_DENOMINATOR;
        require(feeAmountEth > 0, "FEE_ROUNDS_TO_ZERO");

        netEthOut = wethOut - feeAmountEth;
        require(netEthOut >= minEthOut, "SLIPPAGE_EXCEEDED");

        (bool feeOk, ) = FEE_RECIPIENT.call{value: feeAmountEth}("");
        require(feeOk, "FEE_TRANSFER_FAILED");

        (bool userOk, ) = payable(recipient).call{value: netEthOut}("");
        require(userOk, "USER_ETH_TRANSFER_FAILED");
    }

    function _safeTransferFrom(
        address token,
        address from,
        address to,
        uint256 value
    ) private {
        // selector for transferFrom(address,address,uint256): 0x23b872dd
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(0x23b872dd, from, to, value)
        );
        require(
            ok && (data.length == 0 || abi.decode(data, (bool))),
            "SAFE_TRANSFER_FROM_FAILED"
        );
    }

    function _safeApprove(address token, address spender, uint256 value) private {
        // selector for approve(address,uint256): 0x095ea7b3
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(0x095ea7b3, spender, value)
        );
        require(
            ok && (data.length == 0 || abi.decode(data, (bool))),
            "SAFE_APPROVE_FAILED"
        );
    }
}
