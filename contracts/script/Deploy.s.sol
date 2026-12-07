// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {TermsRegistry} from "../src/TermsRegistry.sol";

/// @notice Deploys TermsRegistry. No key in any file — pass --interactive or a
///         hardware signer at runtime (impl §8). Records nothing payable.
///
///   forge script script/Deploy.s.sol --rpc-url $XLAYER_RPC_URL --interactive --broadcast
contract Deploy is Script {
    function run() external returns (TermsRegistry reg) {
        vm.startBroadcast();
        reg = new TermsRegistry();
        vm.stopBroadcast();
        console.log("TermsRegistry deployed at:", address(reg));
    }
}
