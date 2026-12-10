// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import "forge-std/console2.sol";
import "@hafnir/HafnirUniswapV3FeeRouter.sol";

interface IUniswapV3InfraCheck {
    function factory() external view returns (address);
    function WETH9() external view returns (address);
}

/// @title DeployHafnirUniswapV3FeeRouter
/// @notice Deterministic, pre-deployment verified deployment script for HafnirUniswapV3FeeRouter
///         on Robinhood Chain Mainnet (Chain ID 4663).
/// @dev Never stores private keys. Supply signer at CLI runtime via --ledger, --trezor,
///      --account, or --interactive, and pass HAFNIR_ROBINHOOD_DEPLOYER and
///      HAFNIR_ROBINHOOD_TREASURY in the environment.
contract DeployHafnirUniswapV3FeeRouter is Script {
    uint256 public constant ROBINHOOD_CHAIN_ID = 4663;

    address public constant UNISWAP_V3_FACTORY =
        0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    address public constant UNISWAP_V3_POSITION_MANAGER =
        0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3;
    address public constant UNISWAP_V3_SWAP_ROUTER_02 =
        0xCaf681a66D020601342297493863E78C959E5cb2;
    address public constant UNISWAP_V3_QUOTER_V2 =
        0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7;
    address public constant WETH9_ADDRESS =
        0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;

    uint256 public constant EXPECTED_FEE_BPS = 100;
    uint256 public constant EXPECTED_BPS_DENOMINATOR = 10_000;
    bytes32 public constant DEPLOYMENT_SALT =
        keccak256("HAFNIR_UNISWAP_V3_FEE_ROUTER_V1_4663");
    address internal constant ETH_PROBE_SENDER =
        0x000000000000000000000000000000000000bEEF;

    address public lastDeployedRouter;

    function run() external returns (HafnirUniswapV3FeeRouter router) {
        address deployer = vm.envAddress("HAFNIR_ROBINHOOD_DEPLOYER");
        address treasury = vm.envAddress("HAFNIR_ROBINHOOD_TREASURY");
        return deployForTreasury(deployer, treasury);
    }

    function deployForTreasury(
        address deployer,
        address treasury
    ) public returns (HafnirUniswapV3FeeRouter router) {
        validatePreDeployment(deployer, treasury);

        address predictedRouter = computeRouterAddress(treasury);
        if (predictedRouter.code.length > 0) {
            router = HafnirUniswapV3FeeRouter(payable(predictedRouter));
            verifyDeployedRouter(router, treasury);
            console2.log("EXISTING_ROUTER_VERIFIED", address(router));
            console2.log("ROBINHOOD_CHAIN_ID", block.chainid);
            console2.log("FEE_RECIPIENT", treasury);
            return router;
        }
        if (
            lastDeployedRouter != address(0) &&
            lastDeployedRouter.code.length > 0 &&
            HafnirUniswapV3FeeRouter(payable(lastDeployedRouter)).FEE_RECIPIENT() ==
                treasury
        ) {
            router = HafnirUniswapV3FeeRouter(payable(lastDeployedRouter));
            verifyDeployedRouter(router, treasury);
            console2.log("EXISTING_ROUTER_VERIFIED", address(router));
            console2.log("ROBINHOOD_CHAIN_ID", block.chainid);
            console2.log("FEE_RECIPIENT", treasury);
            return router;
        }

        // Simulation-only ETH-receiving check for contract treasuries (e.g. Safe multisig).
        // Executed outside vm.startBroadcast() so no extra transaction is broadcast on-chain.
        verifyTreasuryCanReceiveEth(treasury);

        // Bind broadcast to explicit deployer EOA; Foundry fails closed if the CLI signer
        // (--ledger / --trezor / --account / --interactive) does not match `deployer`.
        vm.startBroadcast(deployer);
        router = new HafnirUniswapV3FeeRouter{salt: DEPLOYMENT_SALT}(
            UNISWAP_V3_SWAP_ROUTER_02,
            WETH9_ADDRESS,
            payable(treasury)
        );
        vm.stopBroadcast();

        lastDeployedRouter = address(router);
        if (CREATE2_FACTORY.code.length > 0) {
            require(
                address(router) == predictedRouter,
                "ROUTER_ADDRESS_PREDICTION_MISMATCH"
            );
        }
        verifyDeployedRouter(router, treasury);

        console2.log("ROUTER_DEPLOYED", address(router));
        console2.log("ROBINHOOD_CHAIN_ID", block.chainid);
        console2.log("DEPLOYER", deployer);
        console2.log("FEE_RECIPIENT", treasury);
    }

    function computeRouterAddress(
        address treasury
    ) public pure returns (address predicted) {
        return computeRouterAddressForDeployer(CREATE2_FACTORY, treasury);
    }

    function computeRouterAddressForDeployer(
        address create2Deployer,
        address treasury
    ) public pure returns (address predicted) {
        bytes32 initCodeHash = keccak256(
            abi.encodePacked(
                type(HafnirUniswapV3FeeRouter).creationCode,
                abi.encode(
                    UNISWAP_V3_SWAP_ROUTER_02,
                    WETH9_ADDRESS,
                    payable(treasury)
                )
            )
        );
        predicted = vm.computeCreate2Address(
            DEPLOYMENT_SALT,
            initCodeHash,
            create2Deployer
        );
    }

    function verifyTreasuryCanReceiveEth(address treasury) public {
        if (treasury.code.length == 0) {
            return;
        }
        vm.deal(ETH_PROBE_SENDER, 1 wei);
        vm.prank(ETH_PROBE_SENDER);
        (bool ok, ) = payable(treasury).call{value: 1 wei}("");
        require(ok, "TREASURY_CONTRACT_REJECTS_ETH");
    }

    function validatePreDeployment(
        address deployer,
        address treasury
    ) public view {
        require(block.chainid == ROBINHOOD_CHAIN_ID, "WRONG_CHAIN_ID_4663");
        require(deployer != address(0), "ZERO_DEPLOYER_ADDRESS");
        require(treasury != address(0), "ZERO_TREASURY_ADDRESS");
        require(deployer != treasury, "DEPLOYER_MUST_NOT_EQUAL_TREASURY");
        require(treasury != CREATE2_FACTORY, "TREASURY_CANNOT_BE_CREATE2");
        require(
            treasury != UNISWAP_V3_FACTORY &&
                treasury != UNISWAP_V3_POSITION_MANAGER &&
                treasury != UNISWAP_V3_SWAP_ROUTER_02 &&
                treasury != UNISWAP_V3_QUOTER_V2 &&
                treasury != WETH9_ADDRESS,
            "TREASURY_CANNOT_BE_PROTOCOL_ADDRESS"
        );

        require(UNISWAP_V3_FACTORY.code.length > 0, "FACTORY_NO_CODE");
        require(
            UNISWAP_V3_SWAP_ROUTER_02.code.length > 0,
            "SWAP_ROUTER_02_NO_CODE"
        );
        require(UNISWAP_V3_QUOTER_V2.code.length > 0, "QUOTER_V2_NO_CODE");
        require(WETH9_ADDRESS.code.length > 0, "WETH9_NO_CODE");

        require(
            IUniswapV3InfraCheck(UNISWAP_V3_SWAP_ROUTER_02).factory() ==
                UNISWAP_V3_FACTORY,
            "SWAP_ROUTER_FACTORY_MISMATCH"
        );
        require(
            IUniswapV3InfraCheck(UNISWAP_V3_SWAP_ROUTER_02).WETH9() ==
                WETH9_ADDRESS,
            "SWAP_ROUTER_WETH9_MISMATCH"
        );
        require(
            IUniswapV3InfraCheck(UNISWAP_V3_QUOTER_V2).factory() ==
                UNISWAP_V3_FACTORY,
            "QUOTER_FACTORY_MISMATCH"
        );
        require(
            IUniswapV3InfraCheck(UNISWAP_V3_QUOTER_V2).WETH9() == WETH9_ADDRESS,
            "QUOTER_WETH9_MISMATCH"
        );
    }

    function verifyDeployedRouter(
        HafnirUniswapV3FeeRouter router,
        address expectedTreasury
    ) public view {
        require(address(router).code.length > 0, "ROUTER_DEPLOY_NO_CODE");
        require(
            router.SWAP_ROUTER() == UNISWAP_V3_SWAP_ROUTER_02,
            "ROUTER_SWAP_ROUTER_MISMATCH"
        );
        require(router.WETH9() == WETH9_ADDRESS, "ROUTER_WETH9_MISMATCH");
        require(
            router.FEE_RECIPIENT() == expectedTreasury,
            "ROUTER_TREASURY_MISMATCH"
        );
        require(
            router.FEE_BPS() == EXPECTED_FEE_BPS,
            "ROUTER_FEE_BPS_MISMATCH"
        );
        require(
            router.BPS_DENOMINATOR() == EXPECTED_BPS_DENOMINATOR,
            "ROUTER_BPS_DENOM_MISMATCH"
        );
    }
}
