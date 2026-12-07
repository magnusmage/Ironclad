/**
 * integrity/verify.ts — turns a recorded hash + a live read into an integrity
 * state (impl §6). Hash verification happens here, client-side and in the open,
 * so the registry can never be the thing that lies about integrity.
 *
 * Fail-closed (FR-11): anything other than UNCHANGED carries a reason and MUST
 * render as withheld — no Standing may be produced from it.
 */
import type { IntegrityState } from '../view/types';
import type { ReadResult } from '../chain/client';
import type { Hex } from 'viem';

export interface VerifyResult {
  state: IntegrityState;
  recordedHash: string;
  liveHash: string | null;
  reason?: string;
}

/** `recordedHash` from the registry; `live` is the live netlist read + its hash. */
export function verifyVersion(
  recordedHash: string,
  live: ReadResult<Hex>,
  hashLive: (hex: Hex) => string,
): VerifyResult {
  if (!live.ok) {
    return {
      state: 'UNVERIFIABLE',
      recordedHash,
      liveHash: null,
      reason:
        live.reason === 'rpc_unreachable'
          ? 'Could not read the live netlist (RPC unreachable); integrity cannot be confirmed.'
          : live.reason === 'reverted'
            ? 'Reading the live netlist reverted on chain; integrity cannot be confirmed.'
            : `Live netlist malformed: ${live.detail}`,
    };
  }
  const liveHash = hashLive(live.value).toLowerCase();
  if (liveHash === recordedHash.toLowerCase()) {
    return { state: 'UNCHANGED', recordedHash, liveHash };
  }
  return {
    state: 'CHANGED',
    recordedHash,
    liveHash,
    reason: 'The live netlist does not match the hash recorded at publication. The standing is withheld.',
  };
}
