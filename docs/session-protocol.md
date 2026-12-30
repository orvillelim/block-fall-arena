# Session protocol

How the client and the server talk during a two-player match. The schemas are in `shared/src/`; if this page and the schemas disagree, the schemas are right.

There are two main objects:

| Object | What it is | Who gets it |
|---|---|---|
| `GameRoomState` | The room both players share | Both players, the same copy |
| `SessionPayload` | The result of one placed piece | The other player only |

Clients run their own game. The Worker owns `GameRoomState` and routes each `SessionPayload`. This happens in the room's Durable Object, which holds both connections.

## Connecting

1. `POST /api/rooms` returns `201 { "roomId": "QKRTAB" }`.
2. `GET /api/rooms/QKRTAB` says whether a new player can join: `200 { "roomId": "QKRTAB" }`, `404 { "error": "room_not_found" }`, or `409` with `room_full` or `room_unavailable`. Skip this if you have a `token` for the room, because your own seat can make it look full.
3. Open a WebSocket to `/ws/QKRTAB`.
4. Send `join`. The server answers with `joined`, then `game_room_state`.
5. Send the text `ping` every 2 seconds. The server answers `pong`. After 5 seconds of silence during a match, the player counts as disconnected.

Each IP address can create 10 rooms per minute, and check rooms or open connections 60 times per minute in total. Past that, the server answers `429`. A browser can't read that answer for a WebSocket, so the client treats it as a lost connection and tries again.

Messages are JSON text, up to 4,096 characters. Unknown fields are rejected.

## GameRoomState

```json
{
  "type": "game_room_state", "version": 1, "revision": 42,
  "roomId": "QKRTAB", "matchId": "m1", "status": "playing",
  "players": {
    "player1": { "name": "JollyPanda42", "score": 1200, "ready": true, "connection": "connected" },
    "player2": { "name": "LuckyFox17", "score": 800, "ready": true, "connection": "connected" }
  },
  "nextShapes": { "startIndex": 38, "queue": ["T", "I", "S", "O", "L", "J", "Z", "T", "I", "S", "O", "Z", "J", "T", "L", "I", "O", "S"] },
  "winner": null, "reason": null, "startsInMs": 0, "reconnectWithinMs": null
}
```

| Field | Meaning | Players | Worker |
|---|---|---|---|
| `revision` | Goes up with every change. Ignore a state older than the one you have | Read | Write |
| `matchId` | Null before the first match. Never changes during a match | Read | Write once per match |
| `status` | See [Status changes](#status-changes) | Read | Write |
| `players[id]` | Null when the seat is empty | Read | Write |
| `players[id].ready` | Ready to start, or to play again | Read, set by sending `ready` | Write |
| `players[id].connection` | `connected` or `disconnected` | **Read and write, own only** | Write, when a connection drops |
| `nextShapes` | The shape sequence both players share | Read | Write |
| `winner` | Set when `finished` | Read | Write |
| `reason` | Set when `finished`, `failed` or `closed` | Read | Write |
| `startsInMs` | Countdown left. Set when `playing` | Read | Write |
| `reconnectWithinMs` | Time left before the match ends. Set in `connection_error` | Read | Write |

It is sent to both players when anyone joins, and when the status, connectivity, `ready`, seats or shape queue change. A new score alone doesn't trigger it, because `SessionPayload` already carries that.

### Next shapes

Both players get the same shapes in the same order. The faster player is just further along.

With `seq` as the number of pieces you have locked:

```
current shape = queue[seq - startIndex]
next shape    = queue[seq + 1 - startIndex]
```

There are always at least 14 shapes past the leading player. `startIndex` moves up as old shapes are dropped.

## SessionPayload

Sent each time a piece locks, even if it cleared nothing.

```json
{ "type": "session_payload", "matchId": "m1", "seq": 41, "ackSeq": 37, "myScore": 1200, "currentClearedLines": 2, "myBoard": "…200 characters…" }
```

The other player receives:

```json
{ "type": "session_payload", "matchId": "m1", "seq": 41, "enemyScore": 1200, "enemyClearedLines": 2, "enemyBoard": "…200 characters…" }
```

| Field | Meaning |
|---|---|
| `seq` | Pieces the sender has locked in this match: 1, 2, 3 and so on |
| `ackSeq` | `seq` of the newest payload received from the enemy, or 0 |
| `myScore` / `enemyScore` | Total score |
| `currentClearedLines` / `enemyClearedLines` | Lines cleared by this piece, 0 to 4 |
| `myBoard` / `enemyBoard` | The sender's board after this piece. See [Boards](#boards) |

### Boards

A board is exactly 200 characters: 20 rows of 10 squares, starting at the top left.

| Character | Meaning |
|---|---|
| `.` | Empty |
| `I` `O` `T` `S` `Z` `J` `L` | A block of that shape |
| `X` | Garbage |

It is the board once lines are cleared and garbage is added. Blocks that a cleared line leaves without any connection to the floor fall until they land. If they fill a row, it clears too, but isn't counted in `currentClearedLines` or the score. The falling piece isn't included. It has [its own message](#fallingpiece).

### Garbage

Each client works out its own garbage from `enemyClearedLines`. The server has no part in it.

| Lines cleared with one piece | Garbage rows |
|---|---|
| 1 | 0 |
| 2 | 1 |
| 3 | 2 |
| 4 | 4 |

- New rows wait until the player's current piece locks. Then they push in from the bottom.
- Lines that piece clears first cancel waiting rows, using the same table. The enemy still gets the full attack.
- Every row has one gap, in a random column. Filling it clears the row like any other.
- Blocks pushed off the top lose the match.

### Routing

1. The sender is known from the connection, never from the message.
2. An old `matchId` is ignored. A `seq` already received is ignored. If one is missing, the server sends `resend`.
3. The sender's `score` in `GameRoomState` is updated.
4. `my…` fields become `enemy…` fields, and the payload goes to the other player only.
5. The server keeps the payload until the receiver's `ackSeq` covers it, and sends it again after a reconnect.

### What the client must do

- Keep the last 50 payloads it sent.
- On `resend { afterSeq }`, send every payload after `afterSeq` again, in order. Then repeat `topped_out` if it had been sent.
- Ignore an enemy payload whose `seq` it already has.

## FallingPiece

Where a player's falling piece is now, so the other player can watch it. Both directions use the same message, and the server passes it on unchanged.

```json
{ "type": "falling_piece", "matchId": "m1", "seq": 41, "rotation": 1, "x": 3, "y": 7 }
```

| Field | Meaning |
|---|---|
| `seq` | Pieces the sender has locked so far. The shape is the one at this position in the sequence |
| `rotation` | Clockwise quarter turns, 0 to 3 |
| `x`, `y` | Top left of the shape's box on the board. Can be negative |

- It is only for show: never saved, confirmed or sent again. The next one replaces it.
- Clients send the newest position at most every 100 ms, and only after the piece moved.
- The server drops it unless the match is `playing`.
- Ignore it if `seq` isn't the `seq` of the newest payload from the enemy. A new payload removes the piece.
- After `bad_message`, stop sending it until the next `join`: the room's server is older than this message.

## Other messages

| From | Message | Purpose |
|---|---|---|
| Client | `join { version, name, token?, ackSeq? }` | Take a seat, or take the same seat back with `token` |
| Client | `ready` | Start, or play again |
| Client | `connection { status }` | Say you are `disconnected` (tab hidden) or `connected` (back) |
| Client | `topped_out { matchId, seq }` | You lost. Send it after the payload for your last piece |
| Client | `leave` | Give up the seat. Loses the match if one is running |
| Server | `joined { playerId, token, lastSeq, resume? }` | Which player you are. Keep `token` private. See [Keeping the seat](#keeping-the-seat) |
| Server | `resend { afterSeq }` | Payloads after this one are missing |
| Server | `error { code }` | The message was refused |

### Error and close codes

| Error | Meaning |
|---|---|
| `bad_message` | Wrong format, or not allowed now |
| `version_unsupported` | The client is out of date and needs a reload |
| `not_joined` | Send `join` first |
| `room_not_found`, `room_full`, `room_unavailable` | Can't join this room |

| Close code | Meaning | Reconnect? |
|---|---|---|
| 1000 | You left, or the room closed | No |
| 1008 | Too many or too many bad messages, or wrong version | No |
| 1011 | Server error | Yes |
| 4001 | Another tab or connection took this seat | No |
| 4003, 4004 | Room full or unavailable, room not found | No |
| 4008 | No pings arrived, or the connection never sent `join` | Yes |
| Anything else | Connection lost | Yes, with growing, slightly random delays |

## Status changes

| From | To | When |
|---|---|---|
| `waiting` | `ready` | The second player joins |
| `ready` | `playing` | Both sent `ready` and are connected |
| `ready` | `waiting` | A player leaves |
| `playing` | `connection_error` | A player disconnects. Both games pause |
| `connection_error` | `playing` | Both are connected again |
| `connection_error` | `finished` | A player used up their 60 seconds: `disconnected` |
| `connection_error` | `failed` | Both are gone when the time runs out: `both_disconnected` |
| `playing`, `connection_error` | `finished` | `topped_out` or `left` |
| Any before `finished` | `failed` | `internal_error` or `restore_failed` |
| `finished`, `failed` | `playing` | Both sent `ready` |
| `finished`, `failed` | `waiting` | One wants to play again but the other has gone |
| `finished`, `failed` | `ready` | A new player takes the empty seat. Not after `restore_failed` |
| Any outside a match | `closed` | `expired` after 10 minutes, or `abandoned` when everyone leaves |

`failed` is the fallback when a match can't go on. It has no winner. Both can send `ready` to try again, except after `restore_failed`.

## Disconnecting and coming back

- Each player has **60 seconds in total per match**. Hiding the tab uses the same time.
- Both games freeze during `connection_error`, and start again after a 3-second countdown (`startsInMs`).
- To come back:
  1. Connect and send `join` with `token`, and with `ackSeq` if you still have the game.
  2. Send payloads after `lastSeq` from `joined`, or restore the game from `resume`.
  3. Send `connection` with `connected`. Play doesn't resume before this.
- Outside a match, a seat is kept for 30 seconds after its connection is lost. A player who had sent `ready` still counts as ready when they come back, so the match can start at once.
- Once the seat is free, anyone can take it, also after a match.
- If both players top out together, the first `topped_out` to arrive loses.

### Keeping the seat

The client saves only the room ID and its `token`, in `localStorage`. The server keeps each player's newest board, so the client doesn't have to.

- On `join`, the server compares the `token` with the one it has for each seat. If it matches, the player gets the seat back, and any older tab is closed with 4001.
- After a reload or in a new tab, leave out `ackSeq`. `joined` then has `resume`, with both boards. Start from those, with `lastSeq` as your `seq` and the scores from `game_room_state`. The payloads that follow bring any garbage that wasn't on your board yet.
- The piece that was falling starts again from the top.
- All windows of one browser are the same player. To try both players on one computer, open the second one in a private window or another browser.
