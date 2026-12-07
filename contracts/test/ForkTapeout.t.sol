// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";

/// Stage-1 gate (workbook §14, C-01/C-02): prove the live TapeOut protocol on
/// X Layer behaves as Ironclad's design assumes, by reading real circuits on a
/// mainnet fork — free, no spend. Run:
///   XLAYER_RPC_URL=https://rpc.xlayer.tech forge test --match-contract ForkTapeout -vvv
/// Requires: forge install foundry-rs/forge-std
interface IFactory {
    function isCPU(address) external view returns (bool);
}

interface IProcessor {
    function nextId() external view returns (uint256);
    function netlist(uint256) external view returns (bytes memory);
    function eval(uint256, bytes calldata) external view returns (bytes memory);
}

contract ForkTapeoutTest is Test {
    // Verified live — see docs/TAPEOUT_INTERFACE.md / deployments/xlayer.json
    address constant FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;
    address constant PROCESSOR = 0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355; // OrderGuard
    uint256 constant SAMPLE_CIRCUIT = 1; // exists; 21-byte netlist, hash 0xc738…2524 at pin time

    function setUp() public {
        // Uses the `xlayer` endpoint from foundry.toml ([rpc_endpoints]).
        vm.createSelectFork(vm.rpcUrl("xlayer"));
    }

    function test_ChainIsXLayer() public view {
        assertEq(block.chainid, 196, "not X Layer mainnet");
    }

    function test_ProcessorIsRegisteredCPU() public view {
        assertTrue(IFactory(FACTORY).isCPU(PROCESSOR), "processor is not a registered CPU");
    }

    function test_RealCircuitHasReadableNetlist() public {
        uint256 n = IProcessor(PROCESSOR).nextId();
        assertGt(n, SAMPLE_CIRCUIT, "no circuits taped out");
        bytes memory nl = IProcessor(PROCESSOR).netlist(SAMPLE_CIRCUIT);
        assertGt(nl.length, 0, "empty netlist");
        emit log_named_uint("circuit count (nextId)", n);
        emit log_named_uint("netlist bytes", nl.length);
        emit log_named_bytes32("netlistHash (integrity anchor)", keccak256(nl));
    }

    /// The whole premise: reading a circuit is free and permissionless. This
    /// test sends no value and uses no key — it's a view call on a fork.
    function test_NetlistReadIsFreeAndPure() public view {
        bytes memory a = IProcessor(PROCESSOR).netlist(SAMPLE_CIRCUIT);
        bytes memory b = IProcessor(PROCESSOR).netlist(SAMPLE_CIRCUIT);
        assertEq(keccak256(a), keccak256(b), "netlist not deterministic");
    }
}
