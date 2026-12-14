/* Cards are integers 0-51: rank 2..14 is (c>>2)+2, suit is c&3. */
(function (PC) {
  'use strict';
  var RANKS = '23456789TJQKA';
  var SUITS = 'shdc';
  var SYMBOLS = ['♠', '♥', '♦', '♣'];
  var NAMES = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];

  function rank(c) { return (c >> 2) + 2; }
  function suit(c) { return c & 3; }
  function parse(s) { return (RANKS.indexOf(s[0]) << 2) | SUITS.indexOf(s[1]); }
  function parseAll(s) { return s.split(/\s+/).filter(Boolean).map(parse); }
  function rankText(r) { return r === 10 ? '10' : RANKS[r - 2]; }
  function label(c) { return rankText(rank(c)) + SYMBOLS[suit(c)]; }
  function plural(r) { return NAMES[r] + (r === 6 ? 'es' : 's'); }

  /* mulberry32: a seeded generator so tests and simulations repeat exactly. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function deck() { var d = []; for (var i = 0; i < 52; i++) d.push(i); return d; }
  function shuffle(a, rand) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  PC.cards = {
    rank: rank, suit: suit, parse: parse, parseAll: parseAll, label: label, rankText: rankText,
    names: NAMES, plural: plural, symbols: SYMBOLS, rng: rng, deck: deck, shuffle: shuffle
  };
})(window.PC = window.PC || {});
