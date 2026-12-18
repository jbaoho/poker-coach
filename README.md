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

## Offline copy and updates

Over https or localhost (never from a file), `js/settings.js` registers `sw.js`, which saves a whole copy of
the 21 files `index.html` loads: `index.html`, `styles.css`, the font and the 18 scripts. Solo play, lessons
and Settings then work offline after one visit; Settings ends with "Saved for offline on <date>" or "Not saved
for offline". The worker answers only same-origin GETs for those files, and only to the app's own page. `tests.html` and its scripts,
`server/`, the icons, the launch pictures, other sites and the room WebSocket always go to the network.

When the app opens, and when it comes back after 10 minutes or more hidden, it fetches the 21 files again
past the browser's cache. If any bytes differ and all 21 arrive with status 200, they are saved whole as the
next copy; a failed or partial download keeps the current copy. The next copy is used only at a page load, so
files never come from two copies, and Home shows a Reload bar once it is ready. Host a room, Join and `#room=`
links check first: a newer copy reloads the app onto the same screen with the code kept before any
connection is made, and with no connection the app says rooms need one and opens no socket. In an installed
app `navigator.storage.persist()` asks the system to keep the copy.

When a file is added to or removed from `index.html`, change the list at the top of `sw.js` to match;
`node server/offline.mjs` fails when they differ, and also checks the room's reconnect after sleep.

### Turning the offline copy off

Phones keep the worker until it is replaced. To retire it, deploy a `sw.js` that clears the copy and removes
itself, and stop registering it:

```js
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((names) => Promise.all(names.map((n) => caches.delete(n))))
    .then(() => self.registration.unregister())
    .then(() => self.clients.matchAll()).then((all) => all.forEach((c) => c.navigate(c.url)))));
```

Keep that file deployed until installed copies have opened the app once, then delete `sw.js` and the
registration in `js/settings.js`. A browser can also clear it by hand: in Chrome, Application, Service
workers, Unregister; in Safari on iPhone, Settings, Safari, Advanced, Website Data, remove the site.

## Friends' rooms

**Playground** on Home (and "Open in playground" in a solo hand's review): pick your two cards, 1 to 9 opponents
(each a pair of cards or "Any two") and the flop, turn and river from a 52-card picker, and it shows every
player's chance to win or tie with the counting written out: the count, each next card, outs against the rule of 4
and 2, and what you finish with. It counts every deal when there are 2,000,000 or fewer and otherwise draws 20,000
from a fixed seed, in 30 ms slices; a new pick cancels the count. The counting is `playground` in `js/equity.js`,
the screen is `js/playground.js`.

**Play with friends** on Home: design a chibi character, then host a room or join one by its six-character
code or `#room=` link, with 2 to 10 seats. The host chooses the seats, turn clock, whether the coach gives
hints and whether bots fill empty seats. Where hints are on, each player can hide the coach for themselves;
this browser remembers it. Apart from the update check above, only a room uses the network: it connects to a small server in
`server/`, a Cloudflare Worker with one Durable Object per room, which deploys from `main`. The screens are
in `js/friends.js`, the dealer and connection in `js/room.js`.

**Chat** is in every friends' room, in the lobby and at the table. Anyone in the room may talk, unless the host
removed them; bots never do. A message is one line, cut at 200 characters, and a person may send 5 in 10
seconds. Each person reads what was said since they first joined the room, including after a dropped
connection, never what came before. While someone types, a thinking bubble with three dots shows over their
chibi for everyone else, and a sent message shows over their seat for 5 seconds. Typing is passed on and
never kept. The room server keeps the last 50 messages, under their own storage key apart from the table,
until the room closes. A chat message never sends a notification. The box is `js/chat.js`, in its own
`<section id="chat">` beside `#app`: the table redraws everything inside `#app` on every table message, which
would empty a box there and drop an iPhone's keyboard. Chat signals and messages repaint only the felt, the
Chat button and the box, so the bet buttons and slider stay put during your turn. On a phone it opens from a Chat button in the room
bar, above the bet buttons; on a wide screen with the coach shown it sits under the coach, and in the lobby
it is always open.

Every hand, solo or with friends, is shuffled by `js/deal.js` from `crypto.getRandomValues`. In a room the
server seals each of the 52 cards on its own with SHA-256 and sends every player the seals before they add
their own random bytes, which decide where each sealed card goes. An app is only ever sent what opens the
cards its player may see: their own, the board, and hands shown at showdown or by choice afterwards. After
the hand each app checks those against the seals, so folded cards stay sealed. The server itself knows every
card, a card nobody opens is never checked, and the check trusts that every player was shown the same seals
and bytes.

## Turn alerts

In a friends' room whose host chose **No clock**, each seated player gets an **Alerts on/off** button in the room
bar. Turning it on asks the browser for notification permission and subscribes to web push from that tap. When
the turn reaches a player who is not both connected and looking at the room, the room server sends one
notification ("Your turn in room CODE", the last move and the pot; never cards), at most one per turn. A player who
goes away during their own turn gets one reminder a minute later. Tapping it opens the app at that seat
(`#room=CODE`; this browser remembers the room it last sat in, and Leave room forgets it). Rooms with a turn clock
are unchanged and show no button.

- **Where it works.** Android Chrome, and Chrome, Edge, Firefox and Safari on a Mac or PC (while the browser runs).
  On an iPhone or iPad only the Home Screen app (iOS 16.4 or later) can; in a Safari tab the button explains how to
  add it. A page opened from a file has no service worker, so there is no button.
- **No clock means waiting.** The room no longer checks or folds an away player after 5 seconds; it waits, and the
  host's waiting line offers **Play their turn** (a check when free, otherwise a fold). An empty no-clock room stays
  open 24 hours; rooms with a clock still close after 30 minutes.
- **Turning off.** Tap the button again, or switch notifications off for the site in the browser's settings.
- **The server.** `server/push.js` encrypts each alert (aes128gcm, RFC 8291) and signs it with VAPID (RFC 8292)
  using Web Crypto only; nothing is installed. The signing key is made the first time it is needed and kept in its
  own Durable Object (`Keys`, migration `v2`); nobody sets or rotates a secret. Only push-service hosts are accepted
  as endpoints, and a 404 or 410 answer deletes the subscription. Endpoints live only in the room's storage.
- **Service worker.** `sw.js` shows every push as a notification tagged by room (a push that shows nothing makes
  Safari withdraw permission), sets the app badge, and a tap focuses the open app or opens it at the room.

`node server/offline.mjs` checks the offline file list and the reconnect after sleep without a browser.
`node server/journey.mjs` checks rooms end to end in Cloudflare's local runtime.
