// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface INonfungiblePositionManagerMinimal {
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

    function refundETH() external payable;
}

/// @title HafnirCurveToken
/// @notice Immutable fixed-supply ERC-20 deployed by HafnirBondingCurvePool (no mint, pause, or owner).
contract HafnirCurveToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public immutable totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(
        address indexed owner,
        address indexed spender,
        uint256 value
    );

    constructor(
        string memory _name,
        string memory _symbol,
        uint256 _totalSupply,
        address _initialHolder
    ) {
        require(_totalSupply > 0, "ZERO_SUPPLY");
        require(_initialHolder != address(0), "ZERO_HOLDER");
        name = _name;
        symbol = _symbol;
        totalSupply = _totalSupply;
        balanceOf[_initialHolder] = _totalSupply;
        emit Transfer(address(0), _initialHolder, _totalSupply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(to != address(0), "ZERO_ADDR");
        uint256 bal = balanceOf[msg.sender];
        require(bal >= value, "INSUFFICIENT_BAL");
        unchecked {
            balanceOf[msg.sender] = bal - value;
            balanceOf[to] += value;
        }
        emit Transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(
        address from,
        address to,
        uint256 value
    ) external returns (bool) {
        require(to != address(0), "ZERO_ADDR");
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "INSUFFICIENT_ALLOWANCE");
            unchecked {
                allowance[from][msg.sender] = allowed - value;
            }
        }
        uint256 bal = balanceOf[from];
        require(bal >= value, "INSUFFICIENT_BAL");
        unchecked {
            balanceOf[from] = bal - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
        return true;
    }
}

/// @title HafnirBondingCurvePool
/// @notice Constant-product bonding curve for Robinhood Chain (4663) with automatic
///         graduation and liquidity migration into Uniswap v3 (LP NFT burned to 0xdead).
contract HafnirBondingCurvePool {
    uint256 public constant FEE_BPS = 100; // 1.00%
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant CURVE_ALLOCATION_BPS = 8_000; // 80% curve sale, 20% Uniswap v3 LP
    uint24 public constant UNISWAP_V3_FEE_TIER = 3000;
    int24 public constant TICK_LOWER = -887220;
    int24 public constant TICK_UPPER = 887220;
    address public constant LP_BURN_ADDRESS =
        0x000000000000000000000000000000000000dEaD;

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    address public immutable FACTORY;
    address public immutable CREATOR;
    address public immutable TOKEN;
    address public immutable POSITION_MANAGER;
    address public immutable WETH9;
    address payable public immutable FEE_RECIPIENT;

    uint256 public immutable GRADUATION_ETH_TARGET;
    uint256 public virtualEthReserve;
    uint256 public virtualTokenReserve;
    uint256 public realEthReserve;
    uint256 public curveTokenReserve;
    uint256 public lpTokenReserve;

    bool public graduated;
    address public uniswapPool;
    uint256 public graduationLpTokenId;

    uint256 private _status;

    event HafnirCurveTrade(
        address indexed trader,
        address indexed recipient,
        bool isBuy,
        uint256 amountIn,
        uint256 amountOut,
        uint256 feeEth,
        uint256 realEthReserveAfter,
        bool graduatedAfter
    );

    event HafnirBondingGraduated(
        address indexed token,
        address indexed uniswapPool,
        uint256 ethMigrated,
        uint256 tokensMigrated,
        uint256 lpTokenId
    );

    modifier nonReentrant() {
        require(_status != _ENTERED, "REENTRANCY");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    constructor(
        address _creator,
        string memory _name,
        string memory _symbol,
        uint256 _totalSupply,
        uint256 _virtualEthReserve,
        uint256 _graduationEthTarget,
        address _positionManager,
        address _weth9,
        address payable _feeRecipient
    ) {
        require(_creator != address(0), "ZERO_CREATOR");
        require(_virtualEthReserve > 0, "ZERO_VIRTUAL_ETH");
        require(_graduationEthTarget > 0, "ZERO_GRAD_TARGET");
        require(_positionManager != address(0), "ZERO_PM");
        require(_weth9 != address(0), "ZERO_WETH9");
        require(_feeRecipient != address(0), "ZERO_TREASURY");

        FACTORY = msg.sender;
        CREATOR = _creator;
        POSITION_MANAGER = _positionManager;
        WETH9 = _weth9;
        FEE_RECIPIENT = _feeRecipient;
        GRADUATION_ETH_TARGET = _graduationEthTarget;

        HafnirCurveToken token = new HafnirCurveToken(
            _name,
            _symbol,
            _totalSupply,
            address(this)
        );
        TOKEN = address(token);

        uint256 curveTokens = (_totalSupply * CURVE_ALLOCATION_BPS) /
            BPS_DENOMINATOR;
        uint256 lpTokens = _totalSupply - curveTokens;
        require(curveTokens > 0 && lpTokens > 0, "INVALID_SPLIT");

        virtualEthReserve = _virtualEthReserve;
        virtualTokenReserve = curveTokens;
        curveTokenReserve = curveTokens;
        lpTokenReserve = lpTokens;
        _status = _NOT_ENTERED;
    }

    receive() external payable {
        require(msg.sender == POSITION_MANAGER, "ONLY_PM_REFUND");
    }

    function getBuyQuote(
        uint256 grossEthIn
    ) external view returns (uint256 tokensOut, uint256 feeEth) {
        if (graduated || grossEthIn == 0) return (0, 0);
        feeEth = (grossEthIn * FEE_BPS) / BPS_DENOMINATOR;
        uint256 netEthIn = grossEthIn - feeEth;
        tokensOut =
            (virtualTokenReserve * netEthIn) /
            (virtualEthReserve + netEthIn);
        if (tokensOut > curveTokenReserve) {
            tokensOut = curveTokenReserve;
        }
    }

    function getSellQuote(
        uint256 tokenAmountIn
    ) external view returns (uint256 netEthOut, uint256 feeEth) {
        if (graduated || tokenAmountIn == 0) return (0, 0);
        uint256 grossEthOut = (virtualEthReserve * tokenAmountIn) /
            (virtualTokenReserve + tokenAmountIn);
        if (grossEthOut > realEthReserve) {
            grossEthOut = realEthReserve;
        }
        feeEth = (grossEthOut * FEE_BPS) / BPS_DENOMINATOR;
        netEthOut = grossEthOut - feeEth;
    }

    function getProgressBps() external view returns (uint256) {
        if (graduated) return BPS_DENOMINATOR;
        uint256 pct = (realEthReserve * BPS_DENOMINATOR) /
            GRADUATION_ETH_TARGET;
        return pct > BPS_DENOMINATOR ? BPS_DENOMINATOR : pct;
    }

    function buy(
        address recipient,
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant returns (uint256 tokensOut) {
        require(!graduated, "ALREADY_GRADUATED");
        require(block.timestamp <= deadline, "EXPIRED_DEADLINE");
        require(recipient != address(0), "ZERO_RECIPIENT");
        require(msg.value > 0, "ZERO_ETH_IN");
        require(minTokensOut > 0, "ZERO_MIN_OUT");

        uint256 feeEth = (msg.value * FEE_BPS) / BPS_DENOMINATOR;
        require(feeEth > 0, "FEE_ROUNDS_TO_ZERO");
        uint256 netEthIn = msg.value - feeEth;

        tokensOut =
            (virtualTokenReserve * netEthIn) /
            (virtualEthReserve + netEthIn);
        if (tokensOut > curveTokenReserve) {
            tokensOut = curveTokenReserve;
        }
        require(tokensOut >= minTokensOut, "SLIPPAGE_EXCEEDED");
        require(tokensOut > 0, "ZERO_TOKENS_OUT");

        virtualEthReserve += netEthIn;
        realEthReserve += netEthIn;
        virtualTokenReserve -= tokensOut;
        curveTokenReserve -= tokensOut;

        (bool feeOk, ) = FEE_RECIPIENT.call{value: feeEth}("");
        require(feeOk, "FEE_TRANSFER_FAILED");

        require(
            HafnirCurveToken(TOKEN).transfer(recipient, tokensOut),
            "TOKEN_TRANSFER_FAILED"
        );

        bool didGraduate = false;
        if (realEthReserve >= GRADUATION_ETH_TARGET || curveTokenReserve == 0) {
            _graduate();
            didGraduate = true;
        }

        emit HafnirCurveTrade(
            msg.sender,
            recipient,
            true,
            msg.value,
            tokensOut,
            feeEth,
            realEthReserve,
            didGraduate
        );
    }

    function sell(
        uint256 tokenAmountIn,
        uint256 minEthOut,
        uint256 deadline
    ) external nonReentrant returns (uint256 netEthOut) {
        require(!graduated, "ALREADY_GRADUATED");
        require(block.timestamp <= deadline, "EXPIRED_DEADLINE");
        require(tokenAmountIn > 0, "ZERO_TOKEN_IN");
        require(minEthOut > 0, "ZERO_MIN_OUT");

        require(
            HafnirCurveToken(TOKEN).transferFrom(
                msg.sender,
                address(this),
                tokenAmountIn
            ),
            "TOKEN_PULL_FAILED"
        );

        uint256 grossEthOut = (virtualEthReserve * tokenAmountIn) /
            (virtualTokenReserve + tokenAmountIn);
        require(grossEthOut <= realEthReserve, "INSUFFICIENT_ETH_RESERVE");

        uint256 feeEth = (grossEthOut * FEE_BPS) / BPS_DENOMINATOR;
        netEthOut = grossEthOut - feeEth;
        require(netEthOut >= minEthOut, "SLIPPAGE_EXCEEDED");

        virtualEthReserve -= grossEthOut;
        realEthReserve -= grossEthOut;
        virtualTokenReserve += tokenAmountIn;
        curveTokenReserve += tokenAmountIn;

        if (feeEth > 0) {
            (bool feeOk, ) = FEE_RECIPIENT.call{value: feeEth}("");
            require(feeOk, "FEE_TRANSFER_FAILED");
        }
        (bool payOk, ) = payable(msg.sender).call{value: netEthOut}("");
        require(payOk, "ETH_TRANSFER_FAILED");

        emit HafnirCurveTrade(
            msg.sender,
            msg.sender,
            false,
            tokenAmountIn,
            netEthOut,
            feeEth,
            realEthReserve,
            false
        );
    }

    function graduate() external nonReentrant {
        require(!graduated, "ALREADY_GRADUATED");
        require(
            realEthReserve >= GRADUATION_ETH_TARGET || curveTokenReserve == 0,
            "GRADUATION_NOT_REACHED"
        );
        _graduate();
    }

    function _graduate() internal {
        graduated = true;
        uint256 ethForLp = realEthReserve;
        uint256 tokensForLp = lpTokenReserve + curveTokenReserve;
        curveTokenReserve = 0;
        lpTokenReserve = 0;
        realEthReserve = 0;

        bool tokenIs0 = TOKEN < WETH9;
        address token0 = tokenIs0 ? TOKEN : WETH9;
        address token1 = tokenIs0 ? WETH9 : TOKEN;
        uint256 amount0Desired = tokenIs0 ? tokensForLp : ethForLp;
        uint256 amount1Desired = tokenIs0 ? ethForLp : tokensForLp;

        uint160 sqrtPriceX96 = _computeSqrtPriceX96(
            amount0Desired,
            amount1Desired
        );

        require(
            HafnirCurveToken(TOKEN).approve(POSITION_MANAGER, tokensForLp),
            "APPROVE_PM_FAILED"
        );

        address pool = INonfungiblePositionManagerMinimal(POSITION_MANAGER)
            .createAndInitializePoolIfNecessary{value: 0}(
            token0,
            token1,
            UNISWAP_V3_FEE_TIER,
            sqrtPriceX96
        );

        (uint256 tokenId, , , ) = INonfungiblePositionManagerMinimal(
            POSITION_MANAGER
        ).mint{value: ethForLp}(
            INonfungiblePositionManagerMinimal.MintParams({
                token0: token0,
                token1: token1,
                fee: UNISWAP_V3_FEE_TIER,
                tickLower: TICK_LOWER,
                tickUpper: TICK_UPPER,
                amount0Desired: amount0Desired,
                amount1Desired: amount1Desired,
                amount0Min: 1,
                amount1Min: 1,
                recipient: LP_BURN_ADDRESS,
                deadline: block.timestamp + 300
            })
        );

        INonfungiblePositionManagerMinimal(POSITION_MANAGER).refundETH();

        uniswapPool = pool;
        graduationLpTokenId = tokenId;

        emit HafnirBondingGraduated(
            TOKEN,
            pool,
            ethForLp,
            tokensForLp,
            tokenId
        );
    }

    function _computeSqrtPriceX96(
        uint256 amount0,
        uint256 amount1
    ) internal pure returns (uint160) {
        // Scaled ratio to prevent overflow for 18-decimal supplies:
        // sqrt(amount1 / amount0) * 2^96
        uint256 ratioX128 = (amount1 << 128) / amount0;
        uint256 sqrtRatioX64 = _sqrt(ratioX128);
        return uint160(sqrtRatioX64 << 32);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}

/// @title HafnirBondingCurveFactory
/// @notice Zero-admin factory deploying HafnirBondingCurvePool + HafnirCurveToken on Robinhood Chain (4663).
contract HafnirBondingCurveFactory {
    address public immutable POSITION_MANAGER;
    address public immutable WETH9;
    address payable public immutable FEE_RECIPIENT;
    uint256 public immutable DEFAULT_VIRTUAL_ETH_RESERVE;
    uint256 public immutable DEFAULT_GRADUATION_ETH_TARGET;

    event HafnirCurveCreated(
        address indexed creator,
        address indexed token,
        address indexed pool,
        string name,
        string symbol,
        uint256 totalSupply,
        uint256 graduationEthTarget
    );

    constructor(
        address _positionManager,
        address _weth9,
        address payable _feeRecipient,
        uint256 _defaultVirtualEthReserve,
        uint256 _defaultGraduationEthTarget
    ) {
        require(_positionManager != address(0), "ZERO_PM");
        require(_weth9 != address(0), "ZERO_WETH9");
        require(_feeRecipient != address(0), "ZERO_TREASURY");
        require(_defaultVirtualEthReserve > 0, "ZERO_VIRTUAL_ETH");
        require(_defaultGraduationEthTarget > 0, "ZERO_GRAD_TARGET");

        POSITION_MANAGER = _positionManager;
        WETH9 = _weth9;
        FEE_RECIPIENT = _feeRecipient;
        DEFAULT_VIRTUAL_ETH_RESERVE = _defaultVirtualEthReserve;
        DEFAULT_GRADUATION_ETH_TARGET = _defaultGraduationEthTarget;
    }

    function createTokenAndCurve(
        string calldata name,
        string calldata symbol,
        uint256 totalSupply,
        uint256 minInitialTokensOut,
        uint256 deadline
    ) external payable returns (address token, address pool) {
        HafnirBondingCurvePool curvePool = new HafnirBondingCurvePool(
            msg.sender,
            name,
            symbol,
            totalSupply,
            DEFAULT_VIRTUAL_ETH_RESERVE,
            DEFAULT_GRADUATION_ETH_TARGET,
            POSITION_MANAGER,
            WETH9,
            FEE_RECIPIENT
        );
        token = curvePool.TOKEN();
        pool = address(curvePool);

        emit HafnirCurveCreated(
            msg.sender,
            token,
            pool,
            name,
            symbol,
            totalSupply,
            DEFAULT_GRADUATION_ETH_TARGET
        );

        if (msg.value > 0) {
            curvePool.buy{value: msg.value}(
                msg.sender,
                minInitialTokensOut,
                deadline
            );
        }
    }
}
