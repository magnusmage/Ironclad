// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TermsRegistry} from "../src/TermsRegistry.sol";

/// @notice No-custody / no-value tests (T-18, FR-18). The authoritative source
///         grep is scripts/grep-nocustody.sh; these assert the behaviour at runtime.
contract NoCustodyTest is Test {
    TermsRegistry reg;
    address publisher = address(0xA11CE);

    function setUp() public {
        reg = new TermsRegistry();
        vm.deal(address(this), 10 ether);
    }

    /// Plain ETH is rejected: no receive() and no payable fallback.
    function test_rejectsPlainEther() public {
        (bool ok,) = address(reg).call{value: 1 ether}("");
        assertFalse(ok, "registry accepted a plain ether transfer");
    }

    /// No state-changing function is payable: sending value reverts.
    function test_writesAreNotPayable() public {
        (bool ok1,) = address(reg).call{value: 1 ether}(
            abi.encodeWithSignature("createProgramme(string,address)", "P", address(0x1234))
        );
        assertFalse(ok1, "createProgramme accepted value");

        vm.prank(publisher);
        uint256 id = reg.createProgramme("P", address(0x1234));

        (bool ok2,) = address(reg).call{value: 1 ether}(
            abi.encodeWithSignature(
                "publishVersion(uint256,uint256,bytes32,uint64,string)",
                id, uint256(1), keccak256("n"), uint64(1), "ipfs://x"
            )
        );
        assertFalse(ok2, "publishVersion accepted value");
    }

    /// The registry never ends up holding a balance.
    function test_registryHoldsNoBalance() public {
        vm.prank(publisher);
        uint256 id = reg.createProgramme("P", address(0x1234));
        vm.prank(publisher);
        reg.publishVersion(id, 1, keccak256("n"), uint64(1), "ipfs://x");
        assertEq(address(reg).balance, 0);
    }

    /// Opcode smoke check: no SELFDESTRUCT (0xff) or DELEGATECALL (0xf4) as a real
    /// opcode. PUSH-aware (skips immediate data) and strips the trailing CBOR
    /// metadata, so PUSH bytes and metadata can't false-positive.
    /// (Authoritative T-18 check is the source grep in scripts/grep-nocustody.sh.)
    function test_noDangerousOpcodesInRuntime() public view {
        bytes memory code = address(reg).code;
        uint256 end = code.length;
        // strip Solidity metadata: last 2 bytes are its length (big-endian), + those 2.
        if (end >= 2) {
            uint256 metaLen = (uint256(uint8(code[end - 2])) << 8) | uint256(uint8(code[end - 1]));
            if (metaLen + 2 <= end) end -= (metaLen + 2);
        }
        uint256 i = 0;
        while (i < end) {
            uint8 op = uint8(code[i]);
            assertTrue(op != 0xff, "SELFDESTRUCT opcode present");
            assertTrue(op != 0xf4, "DELEGATECALL opcode present");
            if (op >= 0x60 && op <= 0x7f) {
                i += (op - 0x5f); // PUSH1..PUSH32: skip N immediate bytes
            }
            i += 1;
        }
    }
}
