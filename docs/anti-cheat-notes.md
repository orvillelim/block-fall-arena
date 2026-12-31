# Anti-cheat notes

**Decided, not finished yet.** The server will play every move itself, instead of believing the results that clients report.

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
- **Guessing every shape:** all shapes of a match come from one 32-bit number. A program can find it by trying them all against the first shapes dealt, and then knows the rest.
- **Ignoring falling speed:** a modified client can hold a piece still to think.
- **Bots:** a program can play well using only legal moves.
- **Pausing on purpose:** hiding the tab pauses the match, up to 60 seconds in total.

## What we decided

**Clients send where each piece landed, and the server plays it.** It places the piece on its own board, and works out cleared lines, score, garbage and top-outs.

- **Why not every key press:** replaying those means matching the browser's exact timing for falling and locking. The server can't check that timing, and a modified client can make it up.
- **Why not the shape:** the server deals the shapes, so it already knows it.

**An illegal move stops the match, with no winner, and is flagged for a person to check.** Nobody is punished automatically, because a bug in our own code would look the same as cheating.

**Taking more than 60 seconds of play over one piece loses the match.** Otherwise a player who is about to lose could just stop sending pieces.

| Gap | Stopped by this? |
|---|---|
| False results and boards | Yes |
| Hidden top-outs | Yes, with the time limit |
| Ignored garbage | Yes, with a deadline for adding it |
| Ignoring falling speed | Only partly: up to 60 seconds for each piece |
| Guessing every shape | No, but a better source of random numbers does |
| Reading ahead, bots, pausing on purpose | No |

**Before adding rankings or saved results:** a losing player can send an illegal move on purpose, to get "no winner" instead of a loss. That does no harm while results aren't kept.

Encrypting payloads doesn't help. The browser needs the key to draw the game, so its user can read it too. `wss://` already protects the traffic from everyone else.
