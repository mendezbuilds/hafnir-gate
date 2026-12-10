// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockERC20 {
    string public name = "Mock Token";
    string public symbol = "MOCK";
    uint8 public decimals = 18;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 value) external virtual returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(balanceOf[msg.sender] >= value, "INSUFFICIENT_BAL");
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) external virtual returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
            allowance[from][msg.sender] = allowed - value;
        }
        require(balanceOf[from] >= value, "INSUFFICIENT_BAL");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        return true;
    }
}

/// @notice Non-standard ERC20 (USDT-style): void returns and requires 0->N approval.
contract MockNoReturnERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 value) external {
        require(
            value == 0 || allowance[msg.sender][spender] == 0,
            "MUST_RESET_ZERO"
        );
        allowance[msg.sender][spender] = value;
    }

    function transferFrom(address from, address to, uint256 value) external {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
        allowance[from][msg.sender] = allowed - value;
        require(balanceOf[from] >= value, "INSUFFICIENT_BAL");
        balanceOf[from] -= value;
        balanceOf[to] += value;
    }
}

/// @notice Deducts a 1% transfer tax on transferFrom.
contract MockFeeOnTransferERC20 is MockERC20 {
    function transferFrom(
        address from,
        address to,
        uint256 value
    ) external override returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
        allowance[from][msg.sender] = allowed - value;
        require(balanceOf[from] >= value, "INSUFFICIENT_BAL");
        balanceOf[from] -= value;
        uint256 fee = value / 100;
        balanceOf[to] += (value - fee);
        return true;
    }
}

/// @notice Returns false when router calls approve() to test _safeApprove failure.
contract MockFailingApproveERC20 is MockERC20 {
    address public failSpenderCaller;

    function setFailSpenderCaller(address _caller) external {
        failSpenderCaller = _caller;
    }

    function approve(
        address spender,
        uint256 value
    ) external override returns (bool) {
        if (msg.sender == failSpenderCaller) {
            return false;
        }
        allowance[msg.sender][spender] = value;
        return true;
    }
}

interface IRentryTarget {
    function buyExactEthForTokens(
        address tokenOut,
        uint24 feeTier,
        uint256 minTokenOut,
        uint256 deadline,
        address recipient
    ) external payable returns (uint256);
}

/// @notice Attempts reentrancy into the router during transferFrom.
contract MockReentrantERC20 is MockERC20 {
    address public routerTarget;

    function setRouterTarget(address _target) external {
        routerTarget = _target;
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) external override returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
        allowance[from][msg.sender] = allowed - value;
        require(balanceOf[from] >= value, "INSUFFICIENT_BAL");
        balanceOf[from] -= value;
        balanceOf[to] += value;

        if (routerTarget != address(0) && msg.sender == routerTarget) {
            IRentryTarget(routerTarget).buyExactEthForTokens{value: 0}(
                address(this),
                3000,
                1,
                block.timestamp + 60,
                from
            );
        }
        return true;
    }
}
