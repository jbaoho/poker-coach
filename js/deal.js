/* The shuffle. Before each hand the dealer seals all 52 cards, each on its own, and shows every player
   the seals. Only then do the players add their own random bytes, which decide which sealed card goes to
   which place. A player is sent the opening of their own cards, everyone the openings of the board and of
   hands shown at the table, so folded cards stay sealed. Each card is also sealed to its one position, so
   no card can be opened at two. An unopened card is never checked.
   Apps do not compare what they were shown: the check holds only while every player is shown the same
   seals and bytes. It also takes every dealt player to be a real person connected through the shuffle,
   and then neither the dealer nor one player can pick the order. A dealer that supplies a seat's bytes
   itself, for an away player or a seat of its own, chooses them last and can. */
(function (PC) {
  'use strict';
  var C = PC.cards;

  /* SHA-256 (FIPS 180-4) by hand: crypto.subtle may be missing on a page opened from a file. */
  var ROUND = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function turn(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256(bytes) {
    var length = bytes.length, size = ((length + 72) >> 6) << 6, data = new Uint8Array(size), i, j;
    data.set(bytes);
    data[length] = 0x80;
    var view = new DataView(data.buffer);
    view.setUint32(size - 8, Math.floor(length / 0x20000000));
    view.setUint32(size - 4, (length << 3) >>> 0);
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Int32Array(64);
    for (i = 0; i < size; i += 64) {
      for (j = 0; j < 16; j++) w[j] = view.getInt32(i + j * 4);
      for (j = 16; j < 64; j++) {
        var x = w[j - 15], y = w[j - 2];
        w[j] = (w[j - 16] + (turn(x, 7) ^ turn(x, 18) ^ (x >>> 3)) + w[j - 7] + (turn(y, 17) ^ turn(y, 19) ^ (y >>> 10))) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
      for (j = 0; j < 64; j++) {
        var one = (k + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + ROUND[j] + w[j]) | 0;
        var two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0;
      }
      [a, b, c, d, e, f, g, k].forEach(function (v, n) { h[n] = (h[n] + v) | 0; });
    }
    var out = new Uint8Array(32), made = new DataView(out.buffer);
    h.forEach(function (v, n) { made.setInt32(n * 4, v); });
    return out;
  }

  function hex(bytes) {
    return Array.prototype.map.call(bytes, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }
  /* null unless the text is exactly that many bytes of lower-case hex */
  function unhex(text, size) {
    if (typeof text !== 'string' || text.length !== size * 2 || !/^[0-9a-f]*$/.test(text)) return null;
    var out = new Uint8Array(size);
    for (var i = 0; i < size; i++) out[i] = parseInt(text.substr(i * 2, 2), 16);
    return out;
  }
  function random(size) { return crypto.getRandomValues(new Uint8Array(size)); }

  /* A whole number below n from 32-bit words. Words past the last full multiple of n are thrown
     away: keeping them would make the low numbers slightly more likely. */
  function below(next, n) {
    var limit = 4294967296 - (4294967296 % n), word;
    do { word = next(); } while (word >= limit);
    return word % n;
  }

  /* 32-bit words from SHA-256(secret, each player's bytes in seat order, block number). */
  function words(secret, extras) {
    var size = extras.reduce(function (sum, x) { return sum + x.length; }, secret.length);
    var input = new Uint8Array(size + 4), at = secret.length, block = 0, view, i = 8;
    input.set(secret);
    extras.forEach(function (x) { input.set(x, at); at += x.length; });
    var number = new DataView(input.buffer);
    return function () {
      if (i === 8) {
        number.setUint32(size, block++);
        view = new DataView(sha256(input).buffer);
        i = 0;
      }
      return view.getUint32(4 * i++);
    };
  }

  /* Fisher-Yates over a fresh deck; cards are dealt from the front. */
  function deck(secret, extras) {
    var next = words(secret, extras || []), d = C.deck();
    for (var i = d.length - 1; i > 0; i--) {
      var j = below(next, i + 1), t = d[i];
      d[i] = d[j]; d[j] = t;
    }
    return d;
  }

  /* A deck nobody else needs to check, for solo play. */
  function fresh() { return deck(random(32)); }

  /* The bytes that open the card sealed at a position. They come from the hand's secret, which is never
     sent: one opening tells nothing about another. */
  function salt(secret, at) {
    var input = new Uint8Array(secret.length + 1);
    input.set(secret);
    input[secret.length] = at;
    return hex(sha256(input).subarray(0, 16));
  }

  /* SHA-256 of the position, the card and the 16 bytes; null if those are not readable. */
  function seal(at, card, opening) {
    var bytes = unhex(opening, 16);
    if (!bytes) return null;
    var input = new Uint8Array(18);
    input[0] = at; input[1] = card;
    input.set(bytes, 2);
    return hex(sha256(input));
  }

  /* The same facts sealed under the card. The last byte makes it 19 bytes, one more than seal hashes:
     alike, the two would be equal wherever a card sits at its own number, and give that card away. */
  function cardSeal(card, at, opening) {
    var bytes = unhex(opening, 16);
    if (!bytes) return null;
    var input = new Uint8Array(19);
    input[0] = card; input[1] = at;
    input.set(bytes, 2);
    input[18] = 1;
    return hex(sha256(input));
  }

  /* 104 seals: one per position, then one per card naming its position. The secret shuffles which card is
     sealed where. */
  function seals(secret) {
    var cards = deck(secret), byPosition = [], byCard = [];
    cards.forEach(function (card, at) {
      byPosition[at] = seal(at, card, salt(secret, at));
      byCard[card] = cardSeal(card, at, salt(secret, at));
    });
    return byPosition.concat(byCard);
  }

  /* Whether these bytes open that card at that position. A card has one seal of its own, so it opens at
     one position only, whatever the position seals hold. */
  function opens(list, at, card, opening) {
    var byPosition = seal(at, card, opening);
    return byPosition !== null && byPosition === list[at] && cardSeal(card, at, opening) === list[52 + card];
  }

  /* One short value that stands for all the seals. */
  function fingerprint(list) {
    return hex(sha256(Uint8Array.from(list.join(''), function (c) { return c.charCodeAt(0); })));
  }

  /* Player bytes {seat: hex} as the list the shuffle takes; null if any is malformed. */
  function inSeatOrder(bytes) {
    var list = Object.keys(bytes).sort(function (a, b) { return a - b; }).map(function (seat) { return unhex(bytes[seat], 16); });
    return list.indexOf(null) < 0 ? list : null;
  }

  /* Which sealed position fills each place of the deck. The players' bytes come after the seals, so the
     dealer cannot seal a card for a place. */
  function arrange(list, extras) { return deck(unhex(fingerprint(list), 32), extras); }

  /* The two places of a player's cards: one each from left of the button, then a second. */
  function holePlaces(player, button, players) {
    var first = (player - button - 1 + players) % players;
    return [first, players + first];
  }

  function count(list, n) { return Array.isArray(list) && list.length === n; }

  /* Whether every list the check reads is there: a dealer must not silence it by leaving one out. */
  function readable(saw) {
    return count(saw.seals, 104) && Array.isArray(saw.seats) && Array.isArray(saw.board) && count(saw.boardSalts, saw.board.length) &&
      !!saw.bytes && !!saw.shown && !!saw.shownSalts &&
      Object.keys(saw.shown).every(function (seat) { return count(saw.shown[seat], 2) && count(saw.shownSalts[seat], 2); }) &&
      (!saw.mine || (count(saw.mine.cards, 2) && count(saw.mine.salts, 2)));
  }

  /* The deck check. Returns '' when every card this app saw is the one sealed at its place, else what
     differs. saw is what the app was shown:
     {seals, seats (in table order), button (a seat), bytes: {seat: hex}, board, boardSalts,
     shown: {seat: cards}, shownSalts: {seat: salts}, mine: {seat, cards, salts}, seat (own), sent (hex),
     from (the seats that could add bytes; left out by an app that never saw the shuffle)} */
  function verify(saw) {
    var extras = readable(saw) && inSeatOrder(saw.bytes);
    if (!extras) return 'the deal is not readable';
    /* a dealer that could add bytes after seeing the players' could try order after order */
    var from = saw.from && saw.from.map(String);
    if (from && Object.keys(saw.bytes).some(function (seat) { return from.indexOf(seat) < 0; })) return 'bytes were added for a seat that sent none';
    if (saw.sent && saw.bytes[saw.seat] !== saw.sent) return 'your random bytes were left out';
    var order = arrange(saw.seals, extras), n = saw.seats.length, button = saw.seats.indexOf(saw.button);
    var opened = [];
    function hand(seat, cards, salts) {
      holePlaces(saw.seats.indexOf(seat), button, n).forEach(function (place, i) { opened.push([place, cards[i], salts[i]]); });
    }
    Object.keys(saw.shown).forEach(function (seat) { hand(Number(seat), saw.shown[seat], saw.shownSalts[seat]); });
    if (saw.mine) hand(saw.mine.seat, saw.mine.cards, saw.mine.salts);
    saw.board.forEach(function (card, i) { opened.push([2 * n + i, card, saw.boardSalts[i]]); });
    var sealed = opened.every(function (o) { return opens(saw.seals, order[o[0]], o[1], o[2]); });
    return sealed ? '' : 'the cards are not the ones that were sealed';
  }

  PC.deal = {
    sha256: sha256, hex: hex, unhex: unhex, random: random, below: below, deck: deck, fresh: fresh,
    salt: salt, seal: seal, cardSeal: cardSeal, seals: seals, opens: opens, fingerprint: fingerprint, inSeatOrder: inSeatOrder, arrange: arrange,
    holePlaces: holePlaces, verify: verify
  };
})(window.PC = window.PC || {});
