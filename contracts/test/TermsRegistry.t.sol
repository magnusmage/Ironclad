// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TermsRegistry} from "../src/TermsRegistry.sol";

/// @notice Append-only / publisher-gating / field-integrity tests (T-06, T-07, T-13).
contract TermsRegistryTest is Test {
    TermsRegistry reg;

    address publisher = address(0xA11CE);
    address stranger = address(0xB0B);
    address processor = address(0x3219771F4934e4B93e06F971fB491B3b472Ef089);

    function setUp() public {
        reg = new TermsRegistry();
    }

    function _create() internal returns (uint256 id) {
        vm.prank(publisher);
        id = reg.createProgramme("Aurora Rewards", processor);
    }

    // ---- T-07: every field of every version is readable and correct ----
    function test_T07_allFieldsReadable() public {
        uint256 id = _create();
        vm.warp(1_760_000_000); // fixed block time so publishedAt is deterministic

        vm.startPrank(publisher);
        uint256 i0 = reg.publishVersion(id, 1, keccak256("n1"), uint64(1_704_067_200), "ipfs://v1");
        uint256 i1 = reg.publishVersion(id, 3, keccak256("n3"), uint64(1_759_276_800), "ipfs://v3");
        vm.stopPrank();

        assertEq(i0, 0);
        assertEq(i1, 1);
        assertEq(reg.versionCount(id), 2);

        TermsRegistry.Version memory v0 = reg.getVersion(id, 0);
        assertEq(v0.circuitId, 1);
        assertEq(v0.netlistHash, keccak256("n1"));
        assertEq(v0.effectiveFrom, uint64(1_704_067_200));
        assertEq(v0.publishedAt, uint64(1_760_000_000)); // from block, not caller
        assertEq(v0.metadataURI, "ipfs://v1");

        TermsRegistry.Programme memory p = reg.getProgramme(id);
        assertEq(p.publisher, publisher);
        assertEq(p.processor, processor);
        assertEq(p.name, "Aurora Rewards");
        assertTrue(p.exists);
    }

    // ---- T-06: an existing version cannot be edited or deleted ----
    function test_T06_noMutationPathExists() public {
        uint256 id = _create();
        vm.prank(publisher);
        reg.publishVersion(id, 1, keccak256("n1"), uint64(1), "ipfs://v1");

        TermsRegistry.Version memory before = reg.getVersion(id, 0);

        // No function exists to mutate or delete a version. Probe candidate selectors.
        string[5] memory sigs = [
            "updateVersion(uint256,uint256,uint256)",
            "deleteVersion(uint256,uint256)",
            "setVersion(uint256,uint256,uint256)",
            "setPublisher(uint256,address)",
            "upgradeTo(address)"
        ];
        for (uint256 k = 0; k < sigs.length; k++) {
            (bool ok,) = address(reg).call(abi.encodeWithSignature(sigs[k], id, 0, 0));
            assertFalse(ok, "a mutation selector unexpectedly succeeded");
        }

        // Appending a later version never touches the earlier one.
        vm.prank(publisher);
        reg.publishVersion(id, 2, keccak256("n2"), uint64(2), "ipfs://v2");
        TermsRegistry.Version memory stillThere = reg.getVersion(id, 0);
        assertEq(stillThere.circuitId, before.circuitId);
        assertEq(stillThere.netlistHash, before.netlistHash);
        assertEq(stillThere.metadataURI, before.metadataURI);
    }

    // ---- T-13: only the publisher can append ----
    function test_T13_onlyPublisherAppends() public {
        uint256 id = _create();

        vm.prank(stranger);
        vm.expectRevert(TermsRegistry.NotPublisher.selector);
        reg.publishVersion(id, 1, keccak256("n1"), uint64(1), "ipfs://v1");

        // publisher succeeds
        vm.prank(publisher);
        reg.publishVersion(id, 1, keccak256("n1"), uint64(1), "ipfs://v1");
        assertEq(reg.versionCount(id), 1);
    }

    function test_unknownProgrammeReverts() public {
        vm.prank(publisher);
        vm.expectRevert(TermsRegistry.ProgrammeUnknown.selector);
        reg.publishVersion(999, 1, keccak256("n"), uint64(1), "ipfs://x");
    }

    function test_emptyFieldReverts() public {
        uint256 id = _create();
        vm.startPrank(publisher);
        vm.expectRevert(TermsRegistry.EmptyField.selector);
        reg.publishVersion(id, 1, bytes32(0), uint64(1), "ipfs://x"); // zero hash
        vm.expectRevert(TermsRegistry.EmptyField.selector);
        reg.publishVersion(id, 1, keccak256("n"), uint64(1), ""); // empty metadata
        vm.stopPrank();
    }

    function test_versionAt_governingVersion() public {
        uint256 id = _create();
        vm.startPrank(publisher);
        reg.publishVersion(id, 1, keccak256("n1"), uint64(100), "ipfs://v1");
        reg.publishVersion(id, 2, keccak256("n2"), uint64(200), "ipfs://v2");
        reg.publishVersion(id, 3, keccak256("n3"), uint64(300), "ipfs://v3");
        vm.stopPrank();

        (TermsRegistry.Version memory v, uint256 idx) = reg.versionAt(id, 250);
        assertEq(idx, 1);
        assertEq(v.circuitId, 2);

        (, uint256 idx2) = reg.versionAt(id, 1000);
        assertEq(idx2, 2);

        vm.expectRevert(TermsRegistry.NoGoverningVersion.selector);
        reg.versionAt(id, 50); // before the first effectiveFrom
    }

    function test_backdatedEffectiveFromIsVisible() public {
        uint256 id = _create();
        vm.warp(2_000_000_000);
        vm.prank(publisher);
        reg.publishVersion(id, 1, keccak256("n1"), uint64(1_000_000_000), "ipfs://v1");
        TermsRegistry.Version memory v = reg.getVersion(id, 0);
        // the operator declared a far-earlier effectiveFrom than the block timestamp:
        // backdating is provable because publishedAt is recorded from the block.
        assertLt(v.effectiveFrom, v.publishedAt);
    }
}
