# Deploy the bundle

`npm run build` produces `dist/` — a static bundle with **relative paths** (`base: './'`), so the same files work from GitHub Pages (canonical) and a DeWEB container (mirror). It uses **hash routing** (`#/check`), so no server rewrite rules are needed. A `.nojekyll` file is included for GitHub Pages.

Until you run the mainnet deploy ([RUNBOOK_MAINNET.md](RUNBOOK_MAINNET.md)), the bundle reads X Layer mainnet, finds no registry yet, and renders the **committed snapshot** marked `OFFLINE SNAPSHOT` — real recorded data, never empty, never a fabricated standing. After the mainnet deploy it goes live with no code change.

## 1. GitHub Pages (canonical access link)

```bash
npm run build
git init && git add -A && git commit -m "Ironclad"
git branch -M main
git remote add origin git@github.com:<you>/ironclad.git
git push -u origin main
```

Then either:

- **GitHub Actions (recommended):** the workflow in `.github/workflows/pages.yml` builds and publishes on every push. In the repo: Settings → Pages → Source = GitHub Actions. Done.
- **Manual branch:** `npx gh-pages -d dist` (publishes `dist/` to a `gh-pages` branch), then Settings → Pages → Source = `gh-pages` / root.

Your access link is `https://<you>.github.io/ironclad/`.

## 2. Go live on mainnet

After the runbook, point the bundle at your deployed registry/processor and rebuild — either edit `src/app-config.json` (`registry`, `processor`) or build with env:

```bash
VITE_RPC_URL=https://rpc.xlayer.tech VITE_REGISTRY=<REGISTRY> VITE_PROCESSOR=<PROCESSOR> npm run build
```

The `OFFLINE SNAPSHOT` banner disappears and the app reads your real circuits live.

## 3. DeWEB mirror (ecosystem integration)

The same `dist/` publishes to DeWEB unchanged (relative paths). Open a container via the DeWEB opener and upload the bundle through TapeKit:

- DeWEB container opener: `0x536add8f30f03b69f6fbf29d425a816a0dc50106` · `open(address,uint256)` · fee `FEE()` ≈ 0.08 OKB (read live first).
- Constraints: `MAX_PAYLOAD` 16,000 bytes/page, `MAX_PAGE` 200 — the ~390 KB bundle fits comfortably.
- Verify the mirror resolves via TapeKit. If retrieval doesn't work, ship GitHub Pages only and drop the mirror claim rather than overstate it (workbook C-07 / AD-07).

Addresses are in `deployments/xlayer.json`; re-read fees before spending (`scripts/preflight-fees.ts`).

## Local dev vs production

- `npm run dev` reads the local anvil fork via `.env.development` (fork addresses).
- `npm run build` / `npm run preview` use `src/app-config.json` (X Layer mainnet). Preview the production bundle with `npm run preview` → http://localhost:4173.
