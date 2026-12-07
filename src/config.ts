/**
 * App configuration: the addresses and RPCs the client reads from. Generated
 * into app-config.json by scripts/export-snapshot.ts (from the deployed chain
 * state) and overridable at build time with Vite env vars so the same bundle can
 * point at the fork in dev and at X Layer mainnet for the submission.
 */
import raw from './app-config.json';

export interface AppConfig {
  chainId: 196;
  rpcUrls: string[];
  factory: string;
  registry: string;
  processor: string;
  processorImplBaseline: string | null;
  tapeNameArea: number; // area code 2 = X Layer
  label: string;
}

const env = (import.meta as any).env ?? {};

export const CONFIG: AppConfig = {
  ...(raw as AppConfig),
  rpcUrls: [env.VITE_RPC_URL, ...(raw as AppConfig).rpcUrls].filter(Boolean),
  registry: env.VITE_REGISTRY ?? (raw as AppConfig).registry,
  processor: env.VITE_PROCESSOR ?? (raw as AppConfig).processor,
};
