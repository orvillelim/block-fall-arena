# Server

The multiplayer server: a Cloudflare Worker, with one Durable Object per room. It serves the game page, creates rooms, routes each player's results to the other, and handles pausing and reconnecting. It doesn't run the game; each client does that for itself.

How the client and server talk is described in [`docs/session-protocol.md`](../docs/session-protocol.md). Putting it online is described in [`docs/deploy.md`](../docs/deploy.md).

## Folders

| Folder | Holds |
|---|---|
| `server/` | The Worker |
| `client/` | The game page |
| `shared/` | Message formats and room ID rules, used by both |

Each folder has its own `package.json`, lockfile and `node_modules`. Nothing is installed at the root. Zod is only installed in `shared/`, so import it from there.

## Playing locally

From the root of the repository:

```bash
npm run setup        # once, installs all three folders
npm run dev:server   # first terminal
npm run dev:client   # second terminal
```

Open http://localhost:5173 in two windows **side by side**. A hidden tab pauses the match.

The page sends `/api` and `/ws` on to the server at `localhost:8797`.

## Checks

| Command | Checks |
|---|---|
| `npm run typecheck` | Types, in both projects |
| `npm run test` | Server and client tests |
| `npm run test:e2e` | A full match between two browsers, with the built page served by the Worker |
| `npm run build` | The page, and a trial build of the Worker |

The browser tests need Chromium: `npx --prefix client playwright install chromium`.

## Main files

| File | Job |
|---|---|
| `src/index.ts` | Creates rooms and connects players to them |
| `src/game-room.ts` | One room: its connections and its state |
| `src/session-router.ts` | Puts results in order and passes them on |
| `src/shape-queue.ts` | The shapes both players get |
| `src/room-store.ts` | Saves the room |
| `src/limits.ts` | Every time limit and size cap |
