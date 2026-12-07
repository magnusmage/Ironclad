# Limitations

## The one that matters: Ironclad proves the rule, not the inputs

A TapeOut circuit is a pure function. It cannot read chain state, let alone a company's private database. So whoever packs the inputs to the circuit is trusted.

Concretely: Ironclad makes a programme's **terms** tamper-evident and permanently callable. It does **not** make the operator's **ledger** honest. A programme could publish immaculate, frozen terms and still misreport a member's point balance. In that case Ironclad correctly tells the member what the frozen rule says for the balance they entered — but it cannot attest that the balance the operator shows them is the real one.

This is the pure-function gap every project on this protocol shares. Most entries don't mention it. Ironclad states it in the README, in the submission, in the UI footer, and here.

### The upgrade path (v2, labelled v2, not claimed for v1)

The operator periodically commits a **balance snapshot as a Merkle root** on chain. A member can then prove, against terms that were already frozen, that their balance stood at X on date T — producing a Merkle inclusion proof the member holds. That closes the input-integrity gap for the "what was I owed, and when" question without Ironclad ever custodying a balance.

v1 does not implement this. The app shows it as a roadmap panel only.

## Other limitations

- **Operator identity is self-asserted (FR-14).** The publisher address is whoever signed `createProgramme`. The UI labels it self-asserted and links the operator's own published attestation; there is no on-chain identity binding in v1.
- **Combinational rules only.** v1 rules use NAND gates and no state (nLatch = 0). LATCH (sequential) and REF (cross-circuit composition) records exist in the protocol but are out of scope; the parser rejects them loudly rather than guessing.
- **Declared domain, quantised.** The member's points are floored onto the circuit's input grid (see `docs/BIT_LAYOUT.md`). Thresholds are chosen as exact multiples of the grid step so the quantisation never changes a verdict at a boundary; the declared domain is shown to the member.
- **Lost publishing key = append-frozen programme.** There is no recovery path, by design — a recovery key could rewrite history. Existing versions remain valid and callable forever.
- **Fees are upgradeable.** The TapeOut contracts are test-phase and upgradeable; re-read fees before every spend (`scripts/preflight-fees.ts`).
- **Metadata content-addressing.** The spec (clause text, bit layout, tiers, expiry) is carried **inline in the on-chain `metadataURI`**, content-addressed (`ironclad+meta://<keccak(spec)>?spec=<hex(spec)>`, `src/terms/metaspec.ts`). Any client decodes it and accepts it only when `keccak256(compile(spec).netlist)` equals the on-chain netlist hash — the same anchor used for bundled and locally-authored specs. So clause text cannot be swapped under a frozen rule, and a rule renders on every client (including the deployed site) with no external host to keep alive. No DeWEB/IPFS pinning of metadata is required.
