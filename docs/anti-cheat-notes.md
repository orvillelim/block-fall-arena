# Anti-cheat notes

**Not implemented.** This is input for a separate planning session.

## What the server trusts today

Clients run their own game and report the results. The server believes:

- the score (`myScore`)
- lines cleared by each piece (`currentClearedLines`)
- the board shown to the enemy (`myBoard`)
- top-outs (`topped_out`)
- a player's own connectivity (`connection`)

It does make sure a player can only act for their own seat, that payloads arrive once and in order, and that messages have the right format.

## Known gaps

- **False results:** a modified client can report any score or cleared lines.
- **False boards:** the server checks a board's format, not whether the player really has it.
- **Ignored garbage:** nothing proves a player added the garbage they were sent.
- **Hidden top-outs:** a player who has lost can simply not say so.
- **Reading ahead:** `nextShapes` holds more shapes than the screen shows.
- **Bots:** a program can play well using only legal moves.
- **Pausing on purpose:** hiding the tab pauses the match, up to 60 seconds in total.

## Ideas so far

| Idea | Stops | Cost |
|---|---|---|
| Check the score against the points for the lines cleared | Made-up scores | Small |
| Limit lines to what the placed pieces could fill, and limit pieces per second | Impossible lines and speeds | Small |
| Send fewer shapes ahead | Most reading ahead | Small, but less margin for network delay |
| Clients send inputs and the server replays the game | Everything above except bots | Large: needs shared, repeatable game rules and a different `SessionPayload` |

Encrypting payloads doesn't help. The browser needs the key to draw the game, so its user can read it too. `wss://` already protects the traffic from everyone else.
