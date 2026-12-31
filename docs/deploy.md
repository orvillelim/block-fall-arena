# Putting the game online

One Cloudflare Worker, `blockfall-arena`, serves the page, the API and the WebSockets. All its settings are in `server/wrangler.jsonc`. It needs no secrets.

## Once per computer

```bash
npm run setup
cd server && npx wrangler login
```

## Deploy

From the root of the repository, on an up-to-date `main`:

```bash
npm run deploy
```

This runs the type checks and every test, builds the page and the Worker, and deploys only if all of that passes. The address is printed at the end: `https://blockfall-arena.<your-subdomain>.workers.dev`.

A match that is being played can finish first: its room moves to the new version up to 15 minutes later. If `PROTOCOL_VERSION` changed, that stops the match, so choose a quiet moment.

## Check it

1. Open `/api/health`. It should show `{"ok":true}`.
2. Play a match between two computers on different networks, for example with one on a phone's hotspot. Reload the page once during the match.
3. Follow the logs while playing: `cd server && npx wrangler tail`. They are also in the dashboard, under the Worker's Observability tab.

## Checking a flagged match

The server stops a match when a move isn't possible, and writes one log line. Nobody is punished automatically: it can be cheating, or a bug in the game.

1. In the Cloudflare dashboard, open the Worker's Observability tab and search for `illegal_move`. Logs are kept for at most 7 days.
2. `check` says what was wrong. They are explained under [Illegal moves](session-protocol.md#illegal-moves).
3. Draw the piece (`shape`, `rotation`, `x`, `y`) on `boardBefore`, which has the 20 rows from the top.
   - **Probably cheating:** the piece is far from any place it could land, or the same player is flagged again.
   - **Probably a bug:** the piece is almost right, or many players are flagged after a deploy.

The line has the room, the match and `player1` or `player2`, but no names.

## Go back to an earlier version

```bash
cd server
npx wrangler versions list
npx wrangler rollback <version-id>
```

- The page and the server go back together. Rooms keep their saved data.
- Cloudflare refuses if the Durable Object class was added, renamed or deleted since that version.
- If `PROTOCOL_VERSION` changed in between, open pages have to be reloaded, and rooms from the other version stop working.

## Limits of the free plan

| Limit per day | What it means here |
|---|---|
| 13,000 GB-s of room time | Probably the first one reached: about 29 hours of active rooms, or 345 five-minute matches |
| 100,000 room requests | 20 incoming messages count as 1. Outgoing messages and our pings are free |
| 100,000 rows written | Each save is one row, and so is each alarm that is set |

Showing the enemy's falling piece costs an estimated 100 to 150 room requests per five-minute match, and 300 at most. With 345 matches a day, that is 35,000 to 52,000 of the 100,000, or all of it in the worst case. `PIECE_SEND_MS` in `client/src/services/roomSession.ts` sets how often it is sent.

They reset at 00:00 UTC. Past a limit, rooms stop working until then: players see "Couldn't create a room. Try again." or "Connection lost. Reconnecting…".

## Limits for each player

Each IP address can create 10 rooms per minute, and check rooms or open connections 60 times per minute in total. Cloudflare counts this separately at each of its locations, so it slows down abuse but isn't exact. Change it under `ratelimits` in `server/wrangler.jsonc`.

## Before promoting it widely

- **Name and look:** only the name was changed. The Tetris Company has also won in court over a game that copied the look (*Tetris Holding v. Xio*, 2012). Get legal advice first.
- **Cheating:** the server checks every move, but can't stop bots. See [`anti-cheat-notes.md`](anti-cheat-notes.md).
- **Phones:** they can open an invite, but there are no touch controls.
- **Address:** Cloudflare recommends your own domain over `workers.dev` for anything important.
