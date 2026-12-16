/* Chibi characters drawn from a small spec: every part is original vector art made by code.
   A spec holds an index into each part and colour list, so it is small enough to send to a room. */
(function (PC) {
  'use strict';
  var SKIN = ['#ffe0c7', '#f6c9a3', '#e8b088', '#c98d62', '#9a6643', '#6b4430'];
  var HAIR = ['#1f1b1a', '#5a3825', '#a8662f', '#e8c36a', '#d8d8d8', '#d9465b', '#4a7fd6', '#8e5bd1'];
  var CLOTH = ['#2b2f36', '#c62828', '#1e5bb8', '#2e7d32', '#f2c14e', '#8e5bd1', '#e86fa3', '#eeeeee'];
  var BACK = ['#1d5b40', '#33424d', '#5a2f3a', '#2c3e70', '#6b5a1e', '#3d2d5c'];
  var PARTS = {
    hair: ['Short', 'Spiky', 'Bob', 'Long', 'Ponytail', 'Buns', 'Curly', 'Buzz'],
    eyes: ['Round', 'Happy', 'Sleepy', 'Wink', 'Sparkle', 'Focused'],
    mouth: ['Smile', 'Grin', 'Oh', 'Smirk', 'Cat', 'Flat'],
    outfit: ['Hoodie', 'Suit', 'Tee', 'Dealer vest', 'Jacket', 'Sweater'],
    extra: ['None', 'Sunglasses', 'Cap', 'Headphones', 'Visor', 'Cat ears', 'Crown']
  };
  var COLORS = { skin: SKIN, hairColor: HAIR, outfitColor: CLOTH, back: BACK };

  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function m(v) { return Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))); }
    return '#' + ((1 << 24) + (m(r) << 16) + (m(g) << 8) + m(b)).toString(16).slice(1);
  }
  function light(hex) {
    var n = parseInt(hex.slice(1), 16);
    return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255;
  }
  /* an outline that stands out from its fill and from the dark page: lighter on near-black, darker on the rest */
  function edge(hex) { return light(hex) < 0.2 ? shade(hex, 0.3) : shade(hex, -0.4); }
  function near(a, b) {
    var x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
    return Math.hypot((x >> 16) - (y >> 16), ((x >> 8) & 255) - ((y >> 8) & 255), (x & 255) - (y & 255)) < 160;
  }
  /* a detail colour for trims and stripes that still shows on white or yellow cloth */
  function trim(hex) { return light(hex) > 0.6 ? shade(hex, -0.35) : shade(hex, 0.3); }

  function hairBack(i, c, ex) {
    var line = ' stroke="' + edge(c) + '" stroke-width="1.6" stroke-linejoin="round"';
    switch (i) {
      case 2: return '<path d="M20 58 C16 26 40 14 60 14 C80 14 104 26 100 58 L102 92 C102 98 96 100 90 98 L30 98 C24 100 18 98 18 92 Z" fill="' + c + '"' + line + '/>';
      case 3: return '<path d="M20 58 C16 24 40 13 60 13 C80 13 104 24 100 58 L106 124 L14 124 Z" fill="' + c + '"' + line + '/>';
      case 4: return '<path d="M92 34 C118 34 120 70 110 96 C106 106 98 104 100 94 C106 72 104 52 90 46 Z" fill="' + c + '"' + line + '/>' +
        '<path d="M96 38 C102 36 108 38 110 42" stroke="' + edge(c) + '" stroke-width="4" fill="none" stroke-linecap="round"/>';
      case 5: return '<circle cx="28" cy="24" r="14" fill="' + c + '"' + line + '/><circle cx="92" cy="24" r="14" fill="' + c + '"' + line + '/>';
      case 6: return [[26, 40], [22, 60], [94, 40], [98, 60], [36, 24], [84, 24], [60, 16]].slice(0, ex === 2 ? 4 : 7).map(function (p) {
        return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="15" fill="' + c + '"' + line + '/>';
      }).join('');
      default: return '';
    }
  }
  function hairFront(i, c, ex) {
    var f = '" fill="' + c + '" stroke="' + edge(c) + '" stroke-width="1.6" stroke-linejoin="round"/>';
    switch (i) {
      case 0: return '<path d="M23 62 C20 28 40 17 60 17 C80 17 100 28 97 62 L92 50 C86 42 80 40 74 45 L68 36 L62 45 L54 36 L48 45 C42 40 32 42 28 52 Z' + f;
      case 1: if (ex === 2) return '<path d="M22 62 L14 46 L26 48 L22 38 L98 38 L94 48 L106 46 L98 62 C94 48 82 42 60 42 C38 42 26 48 22 62 Z' + f;
        return '<path d="M22 62 L14 32 L30 36 L26 12 L44 26 L50 4 L62 24 L74 4 L78 26 L96 12 L90 36 L106 32 L98 62 C94 48 82 42 60 42 C38 42 26 48 22 62 Z' + f;
      case 2: return '<path d="M23 64 C20 28 40 19 60 19 C80 19 100 28 97 64 L95 49 L25 49 Z' + f;
      case 3: return '<path d="M23 66 C20 26 40 18 60 18 C82 18 100 28 97 66 C92 48 80 38 66 36 C58 46 40 50 28 50 Z' + f;
      case 4: return '<path d="M23 62 C20 28 40 18 60 18 C80 18 100 28 97 62 C90 44 74 36 52 40 C40 44 30 50 23 62 Z' + f;
      case 5: return '<path d="M23 60 C22 30 40 20 60 20 C80 20 98 30 97 60 C94 46 84 40 72 42 L60 34 L48 42 C36 40 26 46 23 60 Z' + f;
      case 6: return [[30, 44], [42, 34], [56, 30], [70, 31], [84, 36], [92, 46]].map(function (p) {
        return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="11' + f;
      }).join('');
      case 7: return '<path d="M25 58 C24 30 42 22 60 22 C78 22 96 30 95 58 C92 48 82 42 60 42 C38 42 28 48 25 58 Z" fill="' + c + '" opacity=".8"/>';
    }
    return '';
  }
  function eyes(i) {
    var ink = '#2a1f1d';
    function round(x) { return '<ellipse cx="' + x + '" cy="66" rx="6.5" ry="8" fill="' + ink + '"/><circle cx="' + (x + 2.2) + '" cy="62.5" r="2.4" fill="#fff"/>'; }
    function happy(x) { return '<path d="M' + (x - 7) + ' 68 Q' + x + ' 58 ' + (x + 7) + ' 68" stroke="' + ink + '" stroke-width="3" fill="none" stroke-linecap="round"/>'; }
    switch (i) {
      case 1: return happy(45) + happy(75);
      case 2: return '<path d="M38 67 Q45 71 52 67 M68 67 Q75 71 82 67" stroke="' + ink + '" stroke-width="3" fill="none" stroke-linecap="round"/>';
      case 3: return round(45) + happy(75);
      case 4: return '<ellipse cx="45" cy="66" rx="7.5" ry="9" fill="' + ink + '"/><ellipse cx="75" cy="66" rx="7.5" ry="9" fill="' + ink + '"/>' +
        '<path d="M47 59 l1.4 3 3 1.4 -3 1.4 -1.4 3 -1.4 -3 -3 -1.4 3 -1.4z M77 59 l1.4 3 3 1.4 -3 1.4 -1.4 3 -1.4 -3 -3 -1.4 3 -1.4z" fill="#fff"/>' +
        '<circle cx="42" cy="70" r="1.6" fill="#fff"/><circle cx="72" cy="70" r="1.6" fill="#fff"/>';
      case 5: return round(45) + round(75) + '<path d="M36 55 L53 59 M84 55 L67 59" stroke="' + ink + '" stroke-width="3" stroke-linecap="round"/>';
      default: return round(45) + round(75);
    }
  }
  function mouth(i, dark) {
    var ink = '#2a1f1d', w = dark ? '3.2' : '2.5';
    switch (i) {
      case 1: return '<path d="M52 78 Q60 90 68 78 Z" fill="#7a2a2a" stroke="' + ink + '" stroke-width="2" stroke-linejoin="round"/>';
      case 2: return '<ellipse cx="60" cy="82" rx="4" ry="5" fill="#7a2a2a" stroke="' + ink + '" stroke-width="2"/>';
      case 3: return '<path d="M54 82 Q62 84 68 77" stroke="' + ink + '" stroke-width="' + w + '" fill="none" stroke-linecap="round"/>';
      case 4: return '<path d="M52 79 Q56 84 60 79 Q64 84 68 79" stroke="' + ink + '" stroke-width="' + w + '" fill="none" stroke-linecap="round"/>';
      case 5: return '<path d="M54 81 L66 81" stroke="' + ink + '" stroke-width="' + w + '" stroke-linecap="round"/>';
      default: return '<path d="M53 79 Q60 86 67 79" stroke="' + ink + '" stroke-width="' + w + '" fill="none" stroke-linecap="round"/>';
    }
  }
  function outfit(i, c) {
    var dark = shade(c, -0.25), detail = trim(c), cord = light(c) > 0.6 ? '#3a3f47' : '#fff';
    var base = '<path d="M30 140 C30 112 42 98 60 98 C78 98 90 112 90 140 Z" fill="' + c + '"/>';
    switch (i) {
      case 0: return '<path d="M34 108 C40 94 80 94 86 108 C78 102 42 102 34 108 Z" fill="' + dark + '"/>' + base +
        '<rect x="46" y="114" width="28" height="10" rx="3" fill="' + dark + '"/><path d="M54 100 l-2 12 M66 100 l2 12" stroke="' + cord + '" stroke-width="1.6" stroke-linecap="round"/>';
      case 1: return base + '<path d="M52 98 L60 116 L68 98 Z" fill="#f4f4f4"/><path d="M60 102 l-3 4 3 20 3 -20 z" fill="' + (near(c, '#c62828') ? '#1b1b1b' : '#c62828') + '"/>' +
        '<path d="M50 98 L60 122 L46 110 Z M70 98 L60 122 L74 110 Z" fill="' + dark + '"/>';
      case 2: return base + '<path d="M50 98 Q60 108 70 98" stroke="' + dark + '" stroke-width="3" fill="none"/>';
      case 3: return '<path d="M30 140 C30 112 42 98 60 98 C78 98 90 112 90 140 Z" fill="#f4f4f4"/>' +
        '<path d="M30 140 C30 112 40 100 50 99 L58 140 Z M90 140 C90 112 80 100 70 99 L62 140 Z" fill="' + c + '" stroke="' + (light(c) > 0.6 ? shade(c, -0.45) : dark) + '" stroke-width="1.5"/>' +
        '<path d="M52 103 l8 4 8 -4 v8 l-8 -4 -8 4 z" fill="#1b1b1b"/>';
      case 4: return base + '<path d="M60 100 V140" stroke="' + dark + '" stroke-width="2.5"/><path d="M48 98 L60 110 L72 98 L76 104 L60 116 L44 104 Z" fill="' + detail + '"/>';
      case 5: return base + '<path d="M33 112 H87 M31 121 H89" stroke="' + detail + '" stroke-width="4"/><path d="M50 98 Q60 106 70 98" stroke="' + dark + '" stroke-width="4" fill="none"/>';
    }
    return base;
  }
  function extra(i, hairColor, hair) {
    switch (i) {
      case 1: return '<path d="M32 60 H88 L86 66 C84 74 70 76 66 68 L62 62 H58 L54 68 C50 76 36 74 34 66 Z" fill="#141414"/><path d="M38 63 l8 0" stroke="#5c6b78" stroke-width="2"/>';
      case 2: return '<path d="M22 50 C22 22 42 14 60 14 C80 14 98 22 98 48 Z" fill="#c62828"/><path d="M60 47 H110 C110 54 96 56 86 54 L60 52 Z" fill="#8e1c1c"/><circle cx="60" cy="16" r="3" fill="#8e1c1c"/>';
      case 3: return '<path d="M20 64 C16 20 104 20 100 64" stroke="#5c6b78" stroke-width="8" fill="none"/><path d="M20 64 C16 20 104 20 100 64" stroke="#2b2f36" stroke-width="5" fill="none"/>' +
        '<rect x="12" y="56" width="14" height="22" rx="6" fill="#2b2f36" stroke="#7d8c99" stroke-width="1.6"/><rect x="94" y="56" width="14" height="22" rx="6" fill="#2b2f36" stroke="#7d8c99" stroke-width="1.6"/>';
      case 4: return (hair === 7 ? '' : '<path d="M26 46 C26 30 94 30 94 46 Z" fill="' + hairColor + '"/>') + '<path d="M20 44 C34 36 86 36 100 44 L96 48 C80 42 40 42 24 48 Z" fill="#2e7d32"/><path d="M24 46 C40 40 80 40 96 46 C92 58 28 58 24 46 Z" fill="#43a047" stroke="#c8e6c9" stroke-width="1.4"/>';
      case 5: return '<path d="M24 36 L22 8 L44 24 Z M96 36 L98 8 L76 24 Z" fill="' + hairColor + '" stroke="' + edge(hairColor) + '" stroke-width="1.6" stroke-linejoin="round"/><path d="M27 30 L26 16 L37 25 Z M93 30 L94 16 L83 25 Z" fill="#f4a5b8"/>';
      case 6: return '<path d="M38 26 L40 8 L50 18 L60 4 L70 18 L80 8 L82 26 Z" fill="#f2c14e" stroke="#b8861a" stroke-width="1.5"/><circle cx="60" cy="16" r="2.6" fill="#c62828"/>';
    }
    return '';
  }

  /* The id names the round clip, so two drawings on one page never share one. */
  function inner(spec, id) {
    var skin = SKIN[spec.skin], hc = HAIR[spec.hairColor];
    return '<clipPath id="' + id + '"><circle cx="60" cy="70" r="58"/><rect x="-10" y="-10" width="140" height="80"/></clipPath>' +
      '<circle cx="60" cy="70" r="58" fill="' + BACK[spec.back] + '"/><g clip-path="url(#' + id + ')">' +
      hairBack(spec.hair, hc, spec.extra) + outfit(spec.outfit, CLOTH[spec.outfitColor]) +
      '<rect x="54" y="88" width="12" height="12" fill="' + shade(skin, -0.12) + '"/>' +
      '<circle cx="23" cy="68" r="7" fill="' + skin + '"/><circle cx="97" cy="68" r="7" fill="' + skin + '"/>' +
      '<ellipse cx="60" cy="60" rx="37" ry="35" fill="' + skin + '"/>' +
      '<ellipse cx="38" cy="77" rx="6" ry="3.5" fill="#ff8a9a" opacity=".45"/><ellipse cx="82" cy="77" rx="6" ry="3.5" fill="#ff8a9a" opacity=".45"/>' +
      eyes(spec.eyes) + mouth(spec.mouth, spec.skin >= 4) + hairFront(spec.hair, hc, spec.extra) + extra(spec.extra, hc, spec.hair) + '</g>';
  }

  var SIZES = {
    skin: SKIN.length, hair: PARTS.hair.length, hairColor: HAIR.length, eyes: PARTS.eyes.length, mouth: PARTS.mouth.length,
    outfit: PARTS.outfit.length, outfitColor: CLOTH.length, extra: PARTS.extra.length, back: BACK.length
  };
  /* what someone sits down with before designing their own */
  var DEFAULT = { skin: 1, hair: 0, hairColor: 1, eyes: 0, mouth: 1, outfit: 0, outfitColor: 2, extra: 4, back: 0 };

  /* A whole spec from anything, such as saved or received data: a bad part falls back to the default. */
  function clean(spec) {
    var out = {};
    Object.keys(SIZES).forEach(function (part) {
      var v = spec && spec[part];
      out[part] = Number.isInteger(v) && v >= 0 && v < SIZES[part] ? v : DEFAULT[part];
    });
    return out;
  }

  var count = 0;
  function svg(spec, size, label) {
    var name = String(label || 'Chibi character').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
    return '<svg viewBox="0 0 120 130" width="' + size + '" height="' + Math.round(size * 130 / 120) + '" role="img" aria-label="' + name + '">' +
      inner(clean(spec), 'chibi-clip-' + (++count)) + '</svg>';
  }

  function random(rand) {
    rand = rand || Math.random;
    var out = {};
    Object.keys(SIZES).forEach(function (part) { out[part] = Math.floor(rand() * SIZES[part]); });
    return out;
  }

  /* Each bot keeps one look, in the order of the bot names. */
  var BOTS = [
    [2, 4, 3, 3, 0, 4, 6, 0, 3], [4, 1, 0, 5, 3, 1, 0, 1, 1], [0, 7, 7, 1, 1, 2, 1, 3, 5],
    [3, 5, 5, 4, 4, 5, 5, 0, 2], [4, 6, 0, 0, 0, 0, 3, 0, 4], [0, 3, 3, 2, 2, 3, 3, 0, 0],
    [5, 0, 0, 5, 5, 4, 4, 2, 1], [2, 2, 2, 1, 1, 5, 7, 6, 3], [1, 4, 7, 4, 4, 2, 6, 5, 5]
  ].map(function (row) {
    var out = {};
    Object.keys(SIZES).forEach(function (part, i) { out[part] = row[i]; });
    return out;
  });

  PC.chibi = { svg: svg, clean: clean, random: random, PARTS: PARTS, COLORS: COLORS, DEFAULT: DEFAULT, BOTS: BOTS };
})(window.PC = window.PC || {});
