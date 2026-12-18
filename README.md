# IG Archive Studio

Dual-runtime Instagram Direct archive viewer and search studio backed by browser `SQLite WASM` + `OPFS` FTS5 trigram or zero-dependency local Node.js `node:sqlite`.

**Live:** [leducisme.cv/ins-json/](https://leducisme.cv/ins-json/) · **Stack:** JavaScript, SQLite WASM, OPFS, FTS5, Node.js (`node:sqlite`) · **Author:** [Lê Đức](https://leducisme.cv)


<p align="center">
  <a href="https://leducisme.cv/ins-json/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/preview-light.png" />
      <img alt="IG Archive Studio — Browser SQLite WASM &amp; OPFS interface" src="./docs/preview-dark.png" width="100%" />
    </picture>
  </a>
</p>

---

## Architecture — Dual Runtime

IG Archive Studio requires no build step and automatically detects its runtime environment on load:

1. **Browser-Only Static Mode (Vercel / Client-Side)**
   - Deployed as a static site (`vercel.json` with `outputDirectory: "public"`).
   - Large JSON exports (hundreds of MB to 1 GB+) are streamed via `ReadableStream` inside a Web Worker and indexed locally using `@sqlite.org/sqlite-wasm` (`opfs-sahpool`, with automatic in-memory fallback if OPFS is unavailable).
   - JSON archives never leave the browser, bypassing serverless payload limits and preserving privacy.
2. **Local Node.js Server (`node:sqlite` + FTS5 trigram, zero dependencies)**
   - Run `npm start` with Node.js `>= 22.13` (recommended `22.19+`) to index archives directly from disk (`archives/`) and browse from desktop or mobile over LAN Wi-Fi.

## Key Features

- **Streaming Worker Ingestion** — Chunked JSON parsing in background workers (`worker_threads` on Node, Web Worker in browser) to avoid memory spikes on massive exports.
- **Format Auto-Detection & Mojibake Repair** — Handles both Instagram Web GraphQL JSON and Meta Accounts Center exports, automatically repairing Meta's UTF-8/Latin-1 Vietnamese mojibake.
- **High-Speed Vietnamese Search (`FTS5` trigram + Hybrid)** — Supports accent-insensitive fuzzy matching, exact diacritic matching, case-sensitive `Aa`, `/regex/`, short `< 3`-char strings, and single emojis with accurate `<mark>` highlighting.
- **Bidirectional Windowing & Timeline Scrubber** — Keeps at most `360` rendered DOM message nodes with scroll anchoring and instant timeline scrubbing.
- **Media CDN Preview & Lightbox** — Previews images, videos, GIFs, stickers, audio, and XMA shares (`no-referrer`), paginated media gallery, mobile swipe lightbox, jump-to-message, and thread analytics.
- **Mobile-First Minimalist UI** — Dark (*Obsidian Studio*) and Light (*Warm Paper*) themes, mobile Bottom Thumb Dock, Filter Bottom Sheet, and per-archive OPFS cache deletion.

### Search shortcuts

Press `/` to focus search when you’re outside an editable control and neither the filter sheet nor the inspector drawer is open. `Ctrl+K` or `Cmd+K` focuses search and selects its text, even from another field. Neither shortcut takes over while the lightbox is open.

In search, use `Enter` or `↓` for the next match and `Shift+Enter` or `↑` for the previous match. `Esc` closes the lightbox first; otherwise it closes the filter sheet and inspector drawer.

## Local Usage (Node.js)

Requires **Node.js >= 22.13** (`npm install` is not required):

```bash
npm start
```

Open `http://localhost:3456` on desktop (or the printed LAN IP from mobile on the same Wi-Fi), then drop `.json` exports in the UI or place them in `archives/`.

## Deploy on Vercel

Connect this repository to Vercel (or run `vercel --prod`). Vercel reads `vercel.json` automatically (`outputDirectory: "public"` with `application/wasm` headers for `/vendor/sqlite/sqlite3.wasm`).

## Privacy & Git Hygiene

- Browser mode keeps all SQLite indexes locally inside OPFS or tab memory.
- `.gitignore` excludes `*.har`, `*.json` (except `package.json`, `package-lock.json`, `vercel.json`), `archives/`, and `.cache/` so personal conversations or session cookies are never committed.