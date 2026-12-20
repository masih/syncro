# Syncro

> Overengineered cryptography for a 30-minute therapy session; as Alan Turing intended.

Stateless, pure-browser retrospective board for engineering teams. No backend, no accounts, no database — share a link, run the retro, export Markdown.

## What it does

- **Zero-friction join:** Optional display name only; no login or workspace setup.
- **6-phase flow:** Check-in → blind Write → Group → blind Vote → Discuss → Actions & Review → read-only Close.
- **Facilitator controls:** Shared timer, phase progression, topic focus, live participation stats (check-ins, card counts, votes left), and inline editing.
- **Stateless output:** Closed outcomes are stored locally in the browser and exported as Markdown.
- **Customizable templates:** Edit or extend retro templates in `templates/retro-templates.json`, or customize columns per session.

## Security & Sync

All room state syncs directly between browsers over public `wss://` relays (port 443) and `BroadcastChannel` for same-browser tabs.

- **Post-quantum E2E encryption:** **ML-KEM-768** (FIPS 203) ephemeral forward-secret key exchange, **ML-DSA-65** (FIPS 204) signed Facilitator state updates, and **AES-256-GCM** with HKDF-SHA-256, AAD binding, replay protection, and 256-byte payload padding. The 256-bit room key and Facilitator fingerprint live only in the URL fragment (`#...`).
- **Commit-reveal privacy:** Blind cards and blind votes are cryptographically sealed with SHA-256 commitments until Reveal so peers cannot peek early or alter values.
- **Optional CRDT sync (`yjs`):** Enabled by default so rooms survive Facilitator reloads/disconnects, while Facilitator-only state stays isolated outside the CRDT. Disable via `?crdt=0` or `VITE_ENABLE_CRDT=false`.

## Development

```sh
npm install
npm run dev        # local dev server
npm run typecheck  # TypeScript check
npm run build      # static production bundle in dist/
```

Deployed automatically to GitHub Pages via `.github/workflows/pages.yml` when pushing to `main` (requires **Settings → Pages → Source: GitHub Actions**).

PRs welcome.
