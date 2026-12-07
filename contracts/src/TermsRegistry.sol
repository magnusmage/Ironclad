// SPDX-License-Identifier: MIT
pragma solidity 0.8.28; // pinned exactly — immutability is the product (impl §4)

/// @title  TermsRegistry
/// @notice Append-only publication record for Ironclad terms circuits on X Layer.
/// @dev    The only Ironclad contract. It holds no value and has no administrative
///         rewrite path, by design (workbook AD-03, FR-07, FR-13, FR-18):
///         - no `payable`, no value transfer, no `delegatecall`, no `selfdestruct`;
///         - no owner, no pause, no upgrade, no `updateVersion`/`deleteVersion`;
///         - it never calls the processor — hash verification happens client-side.
///         It imports nothing, so the trust boundary is legible to a judge reading
///         the source (impl §5 "must-not-import rule").
contract TermsRegistry {
    struct Version {
        uint256 circuitId;     // circuit on `processor`
        bytes32 netlistHash;   // keccak256(processor.netlist(circuitId)) at publication
        uint64  effectiveFrom;  // operator-declared UTC instant from which this governs
        uint64  publishedAt;    // block.timestamp — makes a backdated effectiveFrom visible
        string  metadataURI;    // content-addressed clause text + declared bit layout + spec
    }

    struct Programme {
        address publisher;     // immutable after creation
        address processor;     // TapeOut processor these circuits live on
        string  name;
        bool    exists;
    }

    // ---- errors ----
    error NotPublisher();
    error ProgrammeUnknown();
    error EmptyField();
    error NoGoverningVersion();

    // ---- events ----
    event ProgrammeCreated(uint256 indexed programmeId, address indexed publisher, address processor, string name);
    event VersionPublished(
        uint256 indexed programmeId,
        uint256 indexed versionIndex,
        uint256 circuitId,
        bytes32 netlistHash,
        uint64  effectiveFrom,
        uint64  publishedAt
    );

    // ---- storage ----
    uint256 private _programmeCount; // programmeIds are 1..N
    mapping(uint256 => Programme) private _programmes;
    mapping(uint256 => Version[]) private _versions;

    // ---- writes (operator only, rare) ----

    /// @notice Create a programme. The caller becomes its permanent publisher.
    function createProgramme(string calldata name, address processor) external returns (uint256 programmeId) {
        if (bytes(name).length == 0 || processor == address(0)) revert EmptyField();
        programmeId = ++_programmeCount;
        _programmes[programmeId] = Programme({ publisher: msg.sender, processor: processor, name: name, exists: true });
        emit ProgrammeCreated(programmeId, msg.sender, processor, name);
    }

    /// @notice Append one immutable version. Reverts for anyone but the publisher (FR-13).
    /// @dev    Does not and cannot modify any existing version (FR-07): there is no
    ///         code path that writes to an existing Version.
    function publishVersion(
        uint256 programmeId,
        uint256 circuitId,
        bytes32 netlistHash,
        uint64  effectiveFrom,
        string calldata metadataURI
    ) external returns (uint256 versionIndex) {
        Programme storage p = _programmes[programmeId];
        if (!p.exists) revert ProgrammeUnknown();
        if (msg.sender != p.publisher) revert NotPublisher();
        if (netlistHash == bytes32(0) || bytes(metadataURI).length == 0) revert EmptyField();

        versionIndex = _versions[programmeId].length;
        _versions[programmeId].push(Version({
            circuitId: circuitId,
            netlistHash: netlistHash,
            effectiveFrom: effectiveFrom,
            publishedAt: uint64(block.timestamp),
            metadataURI: metadataURI
        }));
        emit VersionPublished(programmeId, versionIndex, circuitId, netlistHash, effectiveFrom, uint64(block.timestamp));
    }

    // ---- reads (members, watchdogs, anyone) ----

    function programmeCount() external view returns (uint256) {
        return _programmeCount;
    }

    function getProgramme(uint256 programmeId) external view returns (Programme memory) {
        Programme memory p = _programmes[programmeId];
        if (!p.exists) revert ProgrammeUnknown();
        return p;
    }

    function versionCount(uint256 programmeId) external view returns (uint256) {
        if (!_programmes[programmeId].exists) revert ProgrammeUnknown();
        return _versions[programmeId].length;
    }

    function getVersion(uint256 programmeId, uint256 versionIndex) external view returns (Version memory) {
        if (!_programmes[programmeId].exists) revert ProgrammeUnknown();
        return _versions[programmeId][versionIndex];
    }

    function getVersions(uint256 programmeId) external view returns (Version[] memory) {
        if (!_programmes[programmeId].exists) revert ProgrammeUnknown();
        return _versions[programmeId];
    }

    /// @notice The version governing a given instant, by effectiveFrom ordering.
    /// @dev    Returns the version with the greatest effectiveFrom <= atTimestamp.
    function versionAt(uint256 programmeId, uint64 atTimestamp)
        external
        view
        returns (Version memory version, uint256 versionIndex)
    {
        if (!_programmes[programmeId].exists) revert ProgrammeUnknown();
        Version[] storage vs = _versions[programmeId];
        uint256 n = vs.length;
        bool found;
        for (uint256 i = 0; i < n; i++) {
            if (vs[i].effectiveFrom <= atTimestamp) {
                if (!found || vs[i].effectiveFrom >= vs[versionIndex].effectiveFrom) {
                    versionIndex = i;
                    found = true;
                }
            }
        }
        if (!found) revert NoGoverningVersion();
        version = vs[versionIndex];
    }
}
