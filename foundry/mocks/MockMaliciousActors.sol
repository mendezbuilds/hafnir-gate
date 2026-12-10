// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockRevertingTreasury {
    receive() external payable {
        revert("TREASURY_REJECTS_ETH");
    }
}

interface ISellReenter {
    function sellExactTokensForEth(
        address tokenIn,
        uint24 feeTier,
        uint256 amountIn,
        uint256 minEthOut,
        uint256 deadline,
        address recipient
    ) external returns (uint256);
}

contract MockReentrantRecipient {
    address public router;
    address public token;
    bool public attemptReenter;

    constructor(address _router, address _token) {
        router = _router;
        token = _token;
        attemptReenter = true;
    }

    receive() external payable {
        if (attemptReenter) {
            attemptReenter = false;
            ISellReenter(router).sellExactTokensForEth(
                token,
                3000,
                1000,
                1,
                block.timestamp + 60,
                address(this)
            );
        }
    }
}
