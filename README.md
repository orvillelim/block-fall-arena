# Blockfall Arena

A two-player online falling-block game built with TypeScript, Three.js, and a Cloudflare Worker (one Durable Object per room). Clients run the game locally for instant feedback while the server replays every locked piece using shared rules to validate moves, calculate scores and garbage rows, and detect top-outs.

Live at [https://blockfall-arena.orville-lim95.workers.dev/](https://blockfall-arena.orville-lim95.workers.dev/)

## How to run it

### Prerequisites

- `Node.js` and `npm`
- Chromium for browser and end-to-end tests:
  ```bash
  npx --prefix client playwright install chromium
  ```

### Local development

From the repository root:

```bash
npm run setup        # installs dependencies in shared/, server/, and client/
npm run dev:server   # terminal 1: Cloudflare Worker on http://localhost:8797
npm run dev:client   # terminal 2: Vite dev server on http://localhost:5173
```

Open `http://localhost:5173` in two (1 incognito window) browser windows **side by side** (hiding a tab pauses the match). Create a room in one window and join with the room code or invite link in the other.

Vite proxies `/api` and `/ws` to `http://localhost:8797`.

### Deploying

Deployment runs on a single Cloudflare Worker that serves both the built client assets and the API/WebSocket routes:

```bash
npm run deploy
```

This runs type checks, all unit/browser/e2e tests, and builds before deploying. See [`docs/deploy.md`](docs/deploy.md) for one-time Wrangler setup, rollbacks, and free-plan limits.



## Scopes (What is finished):&#160;

- [x] Create game room link that other player can join
- [x] Can Join the game via link or room ID
- [x] Each player sees their own board and their opponent's board, live.
- [x] Both players get the same sequence of pieces.
- [x] Clearing 2 or more rows at once sends "garbage" rows to the bottom of the opponent's board: 2 rows cleared sends 1 garbage row, 3 sends 2 and 4 sends 4. Each garbage row has one empty square, so it can still be cleared. 
- [x] The last player still in the game wins, and both screens show the result.
- [x] Pause the game when a player leaving or losing their connection in the middle of a game. with 60 seconds of paused time.
- [x] Design the system so that player (browser) can only send coordinates of where the piece land, the server replay the game to calculate and validate legal moves, and calculate garbage line.
- [x] Flagging potential illegal moves, logging the game state and stopping the game.
- [x] Automated tests for the game rules, for example clearing rows, rotating, hitting walls and other
  pieces, and garbage rows.
- [x] Rematch, via "Play again" button after the game ends
- [x] Preview next piece
- [x] Ghost or guide where the piece will land ()

### What is left out:

1\. Spectator view - allowing link to be shareable for online viewers, not part of must have and doesn't add value for the gaming experience.

## What is next, ranked with highest priority:

1. Linked account to record  contacts, analytics (demographics),  wins and loses - This way we can track daily active users, and get some feedbacks based on data or through messaging/email.
2. Friend list - Generally games are more fun when their friend group can play with them.
3. Smoother game Animations and sounds -  building animation engine too that will be extendible to use for themes and presets
4. Themes or presets blocks - I think generally gamers prefer to have some level of customization.

## How AI tools were used

AI coding assistants (primarily Claude Opus 5.6 is used as a pair-programming tool throughout development, while architecture, product decisions, and final review stayed human-driven.

### Where AI helped

- **Iterative feature delivery:** Implementing the game using the Three.js board renderer, WebSocket room lifecycle, reconnect handling, cascading block gravity, and server-side move validation.
- **Automated verification:** Writing unit tests (Vitest), headless browser canvas tests (Vitest + Playwright), Cloudflare Durable Object tests, and two-browser end-to-end tests so every change was checked by real test runs rather than manual inspection alone.
- **Living documentation:** Keeping [`docs/session-protocol.md`](docs/session-protocol.md), [`docs/anti-cheat-notes.md`](docs/anti-cheat-notes.md), and [`docs/deploy.md`](docs/deploy.md) aligned with protocol and deployment changes.

### Where human judgment and steering were used

- **Choosing network protocol and provider** - Websocket for bi-directional communication, and Cloudflare's WebSocket Hibernation API build on durable object. Considering requirements between game requirement, time and cost.
- **System & state boundaries:** Clean separation between authoritative `GameRoomState`, per-move `PieceLocked`/`SessionPayload` transactions, and one Cloudflare Durable Object per room with SQLite persistence.
- **Parallel planning & handoffs:** Ran client UI and Worker backend in parallel sessions.

- **Security and anti-cheat boundaries:** Deciding to move game rules into `shared/src/game/` so the server replays every locked piece instead of trusting client-reported scores and clears, replacing a single-seed shape generator with per-shuffle randomness, and flagging illegal moves for manual review instead of auto-banning (to avoid punishing bugs).
- **Simplifying state ownership:** Refactoring overly split client helpers back into `roomSession.ts` and storing only the rejoin token in the browser while restoring match state from the Worker.
- **Debugging real-environment edge cases:** Catching and fixing issues surfaced by live play and e2e runs—such as CSP restrictions with Zod JIT compilation, reconnect ready-state deadlocks, Wrangler port collisions (`8787` → `8797`), and e2e headless rendering freezes under parallel browsers.

## Tests and checks

## Run from the repository root:

| Command | What it runs |
|---|---|
| `npm run typecheck` | TypeScript checks for `server/` and `client/` (including e2e tests) |
| `npm run test` | Worker tests, client unit tests, and headless Chromium rendering tests |
| `npm run test:e2e` | Builds the client and plays full two-browser matches against the Worker |
| `npm run build` | Builds the client bundle and runs a dry-run Worker build |

  

### Limitations

- Cloudflare's free limit - estimated about 345 matches of 5 minute game.

### Game Controls

| Key | Action |
|---|---|
| `←` / `→` | Move left / right |
| `↓` | Soft drop |
| `↑` or `X` | Rotate clockwise |
| `Z` | Rotate counter-clockwise |
| `Space` | Hard drop |


## Further reading

- [`docs/session-protocol.md`](docs/session-protocol.md) — WebSocket messages, room state machine, and validation checks
- [`docs/anti-cheat-notes.md`](docs/anti-cheat-notes.md) — Threat model, server guarantees, and known gaps
- [`docs/deploy.md`](docs/deploy.md) — Deployment, observability, rollbacks, and limits

## Project layout

| Folder | Role |
|---|---|
| `client/` | Three.js browser client (Vite) |
| `server/` | Cloudflare Worker and `GameRoom` Durable Object (Wrangler) |
| `shared/` | Game rules, Zod message schemas, and room ID validation |
| `docs/` | Protocol, anti-cheat notes, and deployment guide |

Each package (`shared/`, `server/`, `client/`) has its own `package.json`, lockfile, and `node_modules`.