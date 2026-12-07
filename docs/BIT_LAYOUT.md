# Declared bit layout (v1 tier-and-expiry rule)

The circuit's inputs and outputs are a byte string with a declared field layout, published in each version's metadata. Packing is **LSB-first, field-major**: signal `2 + i` carries global input bit `i`; constants are signals 0 (false) and 1 (true); outputs are the last `nOut` signals. This matches the verified TAP-02 format (`docs/TAPEOUT_INTERFACE.md`) and the evaluator in `src/tap02/`.

`nIn = 16`, `nOut = 6`. The whole input space (2¹⁶ = 65,536) is exhaustively checkable, which is what lets C-01/C-04 be proven rather than sampled (workbook C-01 fallback).

## Inputs (16 bits)

| Field | Bits | Global bit range | Unit | Domain (real) | Meaning |
|---|---|---|---|---|---|
| `points` | 10 | 0–9 | 10 points / LSB | 0 – 10,230 | points balance, floored to the nearest 10 |
| `monthsSinceActivity` | 5 | 10–14 | 1 month | 0 – 31 | months since the last qualifying activity |
| `qualifyingPurchase` | 1 | 15 | — | 0 / 1 | a qualifying purchase occurred in the current window |

A member value `v` for a field is encoded as `floor(v / unit)`, range-checked against the domain and rejected at the form if out of range (FR-11). Thresholds are declared as exact multiples of the unit, so flooring never flips a verdict at a boundary.

## Outputs (6 bits)

| Field | Bits | Global bit range | Values |
|---|---|---|---|
| `tier` | 2 | 0–1 | 0 = base (Bronze/Member), 1 = Silver/Green, 2 = Gold |
| `expired` | 1 | 2 | 0 = not expired, 1 = points expired |
| `clause` | 3 | 3–5 | clause code `C<n>` that decided the verdict |

## Semantics (the reference the compiler is proven against)

```
monthsExpired = monthsSinceActivity >= expiry.months
expired       = monthsExpired AND NOT (resetOnQualifyingPurchase AND qualifyingPurchase)
tier          = expired ? base
              : points >= gold.minPoints   ? Gold
              : points >= silver.minPoints ? Silver
              : base
clause        = expired ? expiry.clause
              : the clause of the attained tier
```

All thresholds are per-version and declared in the terms spec (`src/terms/reference.ts`). The compiler (`src/terms/compile.ts`) synthesises this to NAND gates and `proveAgainstSpec` checks the compiled truth table against these semantics over all 65,536 inputs (C-04).

## Packing, by example

Member: 4,200 points, 7 months, qualifying purchase = yes.

```
points  field = floor(4200/10) = 420  -> bits 0–9   = 0110100100 (LSB first)
months  field = 7                     -> bits 10–14 = 11100
purchase      = 1                     -> bit  15    = 1
input bytes (LSB-first)               = 0x a4 9d
```

Reproduce the on-chain result: `cast call <PROCESSOR> 'eval(uint256,bytes)(bytes)' <CIRCUIT_ID> 0xa49d --rpc-url <RPC>`.
