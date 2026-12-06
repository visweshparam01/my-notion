# Commonplace

An offline-first workspace and second brain. It has:

- nested pages and a block editor
- databases with table, board and calendar views
- tasks with deadlines, and templates
- `[[links]]` with backlinks, plus an Obsidian-style graph
- global search, and voice capture with on-device Whisper

It installs on Android and desktop Chrome and syncs through a private GitHub repository of your own.

To publish it and connect your devices, follow **[SETUP.md](SETUP.md)**.

## Keyboard

| Keys | What it does |
| --- | --- |
| `Ctrl K` | Search everything |
| `Ctrl Alt N` | New page |
| `Ctrl Shift M` | Capture a thought by voice |
| `/` in a page | Insert a block (heading, to-do, table, code, image, database…) |
| `[[` in a page | Link to another page (or create one) |

## How it is built

All parts are free and open source:

- **React** and **Vite** for the app, installable as a PWA via **vite-plugin-pwa** (Workbox).
- **Tiptap** (ProseMirror) for the editor, with **lowlight** for code highlighting.
- **SQLite** (the official WASM build) on each device, stored in the browser's private file system (OPFS). It holds document history, full-text search (FTS5), links, tasks and the image cache.
- **Yjs** CRDTs for every page and for the workspace, so edits made offline on several devices merge.
- A **private GitHub repository** as the sync relay, reached through the GitHub REST API with a fine-grained access token. Each device uploads gzipped batches of Yjs updates, which are later folded into snapshots.
- **d3-force** for the graph, **@dnd-kit** for board and calendar drag-and-drop, and **marked** and **fflate** for Markdown import/export and backups.
- **Transformers.js** running **Whisper** (tiny.en or base.en) in a Web Worker for speech-to-text.
