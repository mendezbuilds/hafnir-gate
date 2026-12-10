// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../script/DeployHafnirUniswapV3FeeRouter.s.sol";
import "@mocks/MockWETH9.sol";
import "@mocks/MockSwapRouter02.sol";
import "@mocks/MockMaliciousActors.sol";

contract MockInfraWithFactory {
    address public immutable factory;
    address public immutable WETH9;

    constructor(address _factory, address _weth9) {
        factory = _factory;
        WETH9 = _weth9;
    }
}

contract MockPayableSafeTreasury {
    event SafeReceived(address indexed sender, uint256 value);

    receive() external payable {
        emit SafeReceived(msg.sender, msg.value);
    }
}

contract MockFakeFeeRouter {
    address public immutable SWAP_ROUTER;
    address public immutable WETH9;
    address payable public immutable FEE_RECIPIENT;
    uint256 public immutable FEE_BPS;
    uint256 public immutable BPS_DENOMINATOR;

    constructor(
        address _swapRouter,
        address _weth9,
        address payable _feeRecipient,
        uint256 _feeBps,
        uint256 _bpsDenominator
    ) {
        SWAP_ROUTER = _swapRouter;
        WETH9 = _weth9;
        FEE_RECIPIENT = _feeRecipient;
        FEE_BPS = _feeBps;
        BPS_DENOMINATOR = _bpsDenominator;
    }
}

contract DeployHafnirFeeRouterTest is Test {
    DeployHafnirUniswapV3FeeRouter internal deployerScript;
    address internal deployer = address(0xD391000000000000000000000000000000000001);
    address internal treasury = address(0xfee1000000000000000000000000000000000001);

    function setUp() public {
        deployerScript = new DeployHafnirUniswapV3FeeRouter();
    }

    function _etchRobinhoodInfra() internal {
        vm.chainId(4663);
        MockWETH9 wethImpl = new MockWETH9();
        vm.etch(deployerScript.WETH9_ADDRESS(), address(wethImpl).code);
        vm.etch(deployerScript.UNISWAP_V3_FACTORY(), hex"600160015500");

        MockInfraWithFactory routerImpl = new MockInfraWithFactory(
            deployerScript.UNISWAP_V3_FACTORY(),
            deployerScript.WETH9_ADDRESS()
        );
        vm.etch(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            address(routerImpl).code
        );
        vm.etch(
            deployerScript.UNISWAP_V3_QUOTER_V2(),
            address(routerImpl).code
        );
    }

    // -------------------------------------------------------------------------
    // 1. Chain ID, Deployer & Treasury Validation
    // -------------------------------------------------------------------------

    function test_RejectsWrongChainId() public {
        vm.chainId(1);
        vm.expectRevert("WRONG_CHAIN_ID_4663");
        deployerScript.validatePreDeployment(deployer, treasury);

        vm.expectRevert("WRONG_CHAIN_ID_4663");
        deployerScript.deployForTreasury(deployer, treasury);
    }

    function test_RejectsZeroDeployerOrZeroTreasury() public {
        vm.chainId(4663);

        vm.expectRevert("ZERO_DEPLOYER_ADDRESS");
        deployerScript.validatePreDeployment(address(0), treasury);

        vm.expectRevert("ZERO_TREASURY_ADDRESS");
        deployerScript.validatePreDeployment(deployer, address(0));
    }

    function test_RejectsDeployerTreasuryCollision() public {
        _etchRobinhoodInfra();

        vm.expectRevert("DEPLOYER_MUST_NOT_EQUAL_TREASURY");
        deployerScript.validatePreDeployment(treasury, treasury);

        vm.expectRevert("DEPLOYER_MUST_NOT_EQUAL_TREASURY");
        deployerScript.deployForTreasury(treasury, treasury);
    }

    function test_ConstructorRejectsDeployerOrOriginTreasuryCollision() public {
        _etchRobinhoodInfra();
        address swapRouter = deployerScript.UNISWAP_V3_SWAP_ROUTER_02();
        address weth = deployerScript.WETH9_ADDRESS();

        vm.expectRevert("DEPLOYER_EQ_TREASURY");
        new HafnirUniswapV3FeeRouter(
            swapRouter,
            weth,
            payable(address(this))
        );

        vm.prank(address(0xCAFE), deployer);
        vm.expectRevert("ORIGIN_EQ_TREASURY");
        new HafnirUniswapV3FeeRouter(
            swapRouter,
            weth,
            payable(deployer)
        );
    }

    function test_RejectsScriptOrProtocolAddressesAsTreasury() public {
        vm.chainId(4663);

        vm.expectRevert("TREASURY_CANNOT_BE_CREATE2");
        deployerScript.validatePreDeployment(
            deployer,
            0x4e59b44847b379578588920cA78FbF26c0B4956C
        );

        address[5] memory forbidden = [
            deployerScript.UNISWAP_V3_FACTORY(),
            deployerScript.UNISWAP_V3_POSITION_MANAGER(),
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            deployerScript.UNISWAP_V3_QUOTER_V2(),
            deployerScript.WETH9_ADDRESS()
        ];

        for (uint256 i = 0; i < forbidden.length; i++) {
            vm.expectRevert("TREASURY_CANNOT_BE_PROTOCOL_ADDRESS");
            deployerScript.validatePreDeployment(deployer, forbidden[i]);
        }
    }

    // -------------------------------------------------------------------------
    // 2. Dependency Bytecode & Interface Validation
    // -------------------------------------------------------------------------

    function test_RejectsMissingBytecodeForEveryDependency() public {
        vm.chainId(4663);

        vm.expectRevert("FACTORY_NO_CODE");
        deployerScript.validatePreDeployment(deployer, treasury);

        vm.etch(deployerScript.UNISWAP_V3_FACTORY(), hex"600160015500");
        vm.expectRevert("SWAP_ROUTER_02_NO_CODE");
        deployerScript.validatePreDeployment(deployer, treasury);

        MockInfraWithFactory infra = new MockInfraWithFactory(
            deployerScript.UNISWAP_V3_FACTORY(),
            deployerScript.WETH9_ADDRESS()
        );
        vm.etch(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            address(infra).code
        );
        vm.expectRevert("QUOTER_V2_NO_CODE");
        deployerScript.validatePreDeployment(deployer, treasury);

        vm.etch(deployerScript.UNISWAP_V3_QUOTER_V2(), address(infra).code);
        vm.expectRevert("WETH9_NO_CODE");
        deployerScript.validatePreDeployment(deployer, treasury);
    }

    function test_RejectsInvalidFactoryAndWeth9Responses() public {
        _etchRobinhoodInfra();
        address wrongAddr = address(0xBEEF);

        MockInfraWithFactory badFactory = new MockInfraWithFactory(
            wrongAddr,
            deployerScript.WETH9_ADDRESS()
        );
        MockInfraWithFactory badWeth = new MockInfraWithFactory(
            deployerScript.UNISWAP_V3_FACTORY(),
            wrongAddr
        );

        vm.etch(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            address(badFactory).code
        );
        vm.expectRevert("SWAP_ROUTER_FACTORY_MISMATCH");
        deployerScript.validatePreDeployment(deployer, treasury);

        vm.etch(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            address(badWeth).code
        );
        vm.expectRevert("SWAP_ROUTER_WETH9_MISMATCH");
        deployerScript.validatePreDeployment(deployer, treasury);

        // Restore SwapRouter02, break QuoterV2
        _etchRobinhoodInfra();
        vm.etch(
            deployerScript.UNISWAP_V3_QUOTER_V2(),
            address(badFactory).code
        );
        vm.expectRevert("QUOTER_FACTORY_MISMATCH");
        deployerScript.validatePreDeployment(deployer, treasury);

        vm.etch(deployerScript.UNISWAP_V3_QUOTER_V2(), address(badWeth).code);
        vm.expectRevert("QUOTER_WETH9_MISMATCH");
        deployerScript.validatePreDeployment(deployer, treasury);
    }

    // -------------------------------------------------------------------------
    // 3. Treasury ETH-Receiving Compatibility
    // -------------------------------------------------------------------------

    function test_RejectsRevertingContractTreasury() public {
        _etchRobinhoodInfra();
        MockRevertingTreasury badTreasury = new MockRevertingTreasury();

        vm.expectRevert("TREASURY_CONTRACT_REJECTS_ETH");
        deployerScript.verifyTreasuryCanReceiveEth(address(badTreasury));

        vm.expectRevert("TREASURY_CONTRACT_REJECTS_ETH");
        deployerScript.deployForTreasury(deployer, address(badTreasury));
    }

    function test_AcceptsSafeLikePayableContractTreasury() public {
        _etchRobinhoodInfra();
        MockPayableSafeTreasury safeTreasury = new MockPayableSafeTreasury();

        deployerScript.verifyTreasuryCanReceiveEth(address(safeTreasury));
        HafnirUniswapV3FeeRouter router = deployerScript.deployForTreasury(
            deployer,
            address(safeTreasury)
        );
        assertEq(router.FEE_RECIPIENT(), address(safeTreasury));
    }

    // -------------------------------------------------------------------------
    // 4. Post-Deployment Immutable Verification Failures
    // -------------------------------------------------------------------------

    function test_VerifyDeployedRouterRejectsEveryMismatch() public {
        _etchRobinhoodInfra();

        vm.expectRevert("ROUTER_DEPLOY_NO_CODE");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(0x9999))),
            treasury
        );

        MockFakeFeeRouter badSwapRouter = new MockFakeFeeRouter(
            address(0x1111),
            deployerScript.WETH9_ADDRESS(),
            payable(treasury),
            100,
            10_000
        );
        vm.expectRevert("ROUTER_SWAP_ROUTER_MISMATCH");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(badSwapRouter))),
            treasury
        );

        MockFakeFeeRouter badWeth = new MockFakeFeeRouter(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            address(0x2222),
            payable(treasury),
            100,
            10_000
        );
        vm.expectRevert("ROUTER_WETH9_MISMATCH");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(badWeth))),
            treasury
        );

        MockFakeFeeRouter badTreasury = new MockFakeFeeRouter(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            deployerScript.WETH9_ADDRESS(),
            payable(address(0x3333)),
            100,
            10_000
        );
        vm.expectRevert("ROUTER_TREASURY_MISMATCH");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(badTreasury))),
            treasury
        );

        MockFakeFeeRouter badFeeBps = new MockFakeFeeRouter(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            deployerScript.WETH9_ADDRESS(),
            payable(treasury),
            200,
            10_000
        );
        vm.expectRevert("ROUTER_FEE_BPS_MISMATCH");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(badFeeBps))),
            treasury
        );

        MockFakeFeeRouter badBpsDenom = new MockFakeFeeRouter(
            deployerScript.UNISWAP_V3_SWAP_ROUTER_02(),
            deployerScript.WETH9_ADDRESS(),
            payable(treasury),
            100,
            1000
        );
        vm.expectRevert("ROUTER_BPS_DENOM_MISMATCH");
        deployerScript.verifyDeployedRouter(
            HafnirUniswapV3FeeRouter(payable(address(badBpsDenom))),
            treasury
        );
    }

    // -------------------------------------------------------------------------
    // 5. Deterministic Deployment, Idempotency & Env Configuration
    // -------------------------------------------------------------------------

    function test_DeployForTreasuryIsIdempotentAndDeterministic() public {
        _etchRobinhoodInfra();

        HafnirUniswapV3FeeRouter first = deployerScript.deployForTreasury(
            deployer,
            treasury
        );
        HafnirUniswapV3FeeRouter second = deployerScript.deployForTreasury(
            deployer,
            treasury
        );

        assertEq(address(first), address(second));
        deployerScript.verifyDeployedRouter(first, treasury);
    }

    function test_RunEnvValidationAndDeployment() public {
        _etchRobinhoodInfra();

        vm.setEnv("HAFNIR_ROBINHOOD_DEPLOYER", "");
        vm.setEnv("HAFNIR_ROBINHOOD_TREASURY", "");
        vm.expectRevert();
        deployerScript.run();

        vm.setEnv("HAFNIR_ROBINHOOD_DEPLOYER", "not-an-address");
        vm.setEnv("HAFNIR_ROBINHOOD_TREASURY", vm.toString(treasury));
        vm.expectRevert();
        deployerScript.run();

        vm.setEnv("HAFNIR_ROBINHOOD_DEPLOYER", vm.toString(deployer));
        vm.setEnv("HAFNIR_ROBINHOOD_TREASURY", vm.toString(treasury));

        HafnirUniswapV3FeeRouter router = deployerScript.run();
        deployerScript.verifyDeployedRouter(router, treasury);
    }
}
