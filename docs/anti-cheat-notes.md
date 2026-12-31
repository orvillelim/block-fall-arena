# Anti-cheat notes

The server plays every move itself, instead of believing the results that clients report. The messages and checks are described in [`session-protocol.md`](session-protocol.md#piecelocked).

## How it works

- **Clients only say where each piece landed.** The server places the piece on its own board, and works out cleared lines, score, garbage and top-outs.
- **An illegal move stops the match, with no winner, and is flagged for a person to check.** Nobody is punished automatically, because a bug in our own code would look the same as cheating. See [Checking a flagged match](deploy.md#checking-a-flagged-match).
- **Taking more than 60 seconds of play over one piece loses the match.** Otherwise a player who is about to lose could just stop sending pieces.
- **Shapes and garbage gaps come from the server,** and can't be predicted from earlier ones.

Why clients don't send every key press: replaying those means matching the browser's exact timing for falling and locking. The server can't check that timing, and a modified client can make it up.

## What the server still trusts

- **A player's own connectivity** (`connection`). Pauses are limited to 60 seconds in total.
- **The falling piece** (`falling_piece`). It is only for show, so a false one changes nothing in the match.

## Known gaps

- **Bots:** a program can play well using only legal moves.
- **Reading ahead:** `nextShapes` holds more shapes than the screen shows. Sending fewer would help, but leaves less margin for network delay.
- **Ignoring falling speed:** a modified client can hold a piece still to think, up to 60 seconds for each piece.
- **Delaying garbage:** a modified client can put it off for up to 10 seconds of play.
- **Pausing on purpose:** hiding the tab pauses the match, up to 60 seconds in total.
- **Escaping a loss:** a losing player can send an illegal move on purpose, to get "no winner". That does no harm while results aren't kept. Fix it before adding rankings or saved results.

Encrypting payloads doesn't help. The browser needs the key to draw the game, so its user can read it too. `wss://` already protects the traffic from everyone else.
