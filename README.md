# Poker coach

A no-limit Texas Hold'em trainer. Double-click `index.html` to play: no install, no server, no network.
Play money only. Settings and progress are saved in the browser.

`tests.html` runs the checks.

## On an iPhone's Home Screen

On the live GitHub Pages link, Share, then Add to Home Screen installs it with its own icon, full screen,
in the black and red look. `manifest.webmanifest` and the tags in `index.html` set the name, icons and
colours; the manifest link is added by a script only over http or https, because a static link logs a CORS
error when the page is opened from a file. `viewport-fit=cover` lets the page reach the screen edges, and
`styles.css` pads the bars, sheet and pages with `env(safe-area-inset-*)` so nothing sits under the status
bar or home indicator. Fields are 16 px on a touch screen so Safari does not zoom when one is tapped.

The icons (`icons/`) and the launch pictures iOS shows while the app starts (`launch/`, one per iPhone size in
both orientations, each the loading screen's first frame) are committed. To redraw them after editing
`icons/icon.svg` or adding an iPhone size, run `./render.sh`; it needs Google Chrome and `sips` (both on a
Mac), and uses ImageMagick to make the launch pictures smaller when it is installed.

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
