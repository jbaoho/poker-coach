# Poker coach

A no-limit Texas Hold'em trainer. Double-click `index.html` to play: no install, no server, no network.
Play money only. Settings and progress are saved in the browser.

`tests.html` runs the checks.

## Friends' rooms

**Play with friends** on Home: design a chibi character, then host a room or join one by its six-character
code or `#room=` link, with 2 to 10 seats. The host chooses the seats, turn clock, whether the coach gives
hints and whether bots fill empty seats. Where hints are on, each player can hide the coach for themselves;
this browser remembers it. Only a room uses the network: it connects to a small server in
`server/`, a Cloudflare Worker with one Durable Object per room, which deploys from `main`. The screens are
in `js/friends.js`, the dealer and connection in `js/room.js`.

Every hand, solo or with friends, is shuffled by `js/deal.js` from `crypto.getRandomValues`. In a room the
server seals each of the 52 cards on its own with SHA-256 and sends every player the seals before they add
their own random bytes, which decide where each sealed card goes. An app is only ever sent what opens the
cards its player may see: their own, the board, and hands shown at showdown or by choice afterwards. After
the hand each app checks those against the seals, so folded cards stay sealed. The server itself knows every
card, a card nobody opens is never checked, and the check trusts that every player was shown the same seals
and bytes.

`node server/journey.mjs` checks rooms end to end in Cloudflare's local runtime.
