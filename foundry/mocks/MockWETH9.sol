// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockWETH9 {
    string public name = "Wrapped Ether";
    string public symbol = "WETH";
    uint8 public decimals = 18;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    bool public shortWithdraw;

    function setShortWithdraw(bool _short) external {
        shortWithdraw = _short;
    }

    receive() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 wad) external {
        require(balanceOf[msg.sender] >= wad, "INSUFFICIENT_WETH");
        balanceOf[msg.sender] -= wad;
        uint256 sendAmt = shortWithdraw && wad > 0 ? wad - 1 : wad;
        (bool ok, ) = payable(msg.sender).call{value: sendAmt}("");
        require(ok, "ETH_SEND_FAIL");
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(balanceOf[msg.sender] >= value, "INSUFFICIENT_WETH");
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) external returns (bool) {
        if (from != msg.sender) {
            uint256 allowed = allowance[from][msg.sender];
            if (allowed != type(uint256).max) {
                require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
                allowance[from][msg.sender] = allowed - value;
            }
        }
        require(balanceOf[from] >= value, "INSUFFICIENT_WETH");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        return true;
    }
}
