# Poker coach

A no-limit Texas Hold'em trainer. Double-click `index.html` to play: no install, no server, no network.
Play money only. Settings and progress are saved in the browser.

`tests.html` runs the checks.

## Friends' rooms

The dealer and connection for playing with friends are in `js/room.js`; the screens for them are not built yet.
Only a room uses the network: it connects to a small server in `server/`, a Cloudflare Worker with one
Durable Object per room, which deploys from `main`.

Every hand, solo or with friends, is shuffled by `js/deal.js` from `crypto.getRandomValues`. In a room the
server shows the SHA-256 fingerprint of its secret before the players add their own random bytes. After the
hand it reveals both, and each player's app rebuilds the deck to check it. The reveal lets anyone who looks
work out every card of that finished hand, folded ones too.

`node server/journey.mjs` checks rooms end to end in Cloudflare's local runtime.
