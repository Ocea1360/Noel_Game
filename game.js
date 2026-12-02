/* ============================================================
   Traîneau Étoilé — jeu de Noël pour smartphone (PWA)
   HTML5 Canvas + JavaScript vanilla. Aucune dépendance externe.
   Sections :
     1. Logique pure (testable sous Node)
     2. Sauvegarde locale
     3. Audio (Web Audio API)
     4. Sprites dessinés en code (mis en cache)
     5. Scène et rendu
     6. Boucle de jeu
     7. Interface (menus HTML)
     8. Démarrage
   ============================================================ */
(function (root) {
'use strict';

/* ============================================================
   1. LOGIQUE PURE (aucune dépendance au DOM)
   ============================================================ */
var Logic = {};
var GAME_SECONDS = 60;                 // durée d'une partie
var MIN_COUNTED_SECONDS = 15;          // une partie compte dans les stats à partir de 15 s

// Deux modes au choix du joueur (autonomie). lives = 0 → pas de limite de vies.
var MODES = {
  zen:  { label: 'Zen',  lives: 0, speedMul: 1.0,  rampMul: 1.0 },
  defi: { label: 'Défi', lives: 3, speedMul: 1.12, rampMul: 1.15 }
};

/** Numéro de jour (heure locale) : sert pour la série et les défis du jour. */
Logic.dayNumber = function (d) {
  d = d || new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
};

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
Logic.rng = function (seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Série de jours avec « jour de grâce ».
 * - même jour : rien ne change
 * - jour suivant : série + 1
 * - 1 jour manqué : si un jour de grâce est disponible, la série continue (grâce consommée)
 * - sinon : nouvelle série (le record de série est conservé)
 * - un jour de grâce est regagné tous les 7 jours de série
 */
Logic.updateStreak = function (s, today) {
  var o = { streak: s.streak, best: s.best, last: s.last, grace: s.grace, note: '' };
  if (s.last == null) { o.streak = 1; o.last = today; o.best = Math.max(s.best || 0, 1); o.note = 'start'; return o; }
  var gap = today - s.last;
  if (gap <= 0) return o;
  if (gap === 1) { o.streak = s.streak + 1; o.note = 'up'; }
  else if (gap === 2 && s.grace) { o.streak = s.streak + 1; o.grace = false; o.note = 'grace'; }
  else { o.streak = 1; o.note = 'restart'; }
  o.last = today;
  if (o.streak % 7 === 0 && !o.grace) o.grace = true;
  o.best = Math.max(s.best || 0, o.streak);
  return o;
};

/** Difficulté en fonction du temps : très facile 10 s, puis montée douce (smoothstep). */
Logic.difficulty = function (t, skill, mode) {
  var m = MODES[mode] || MODES.zen;
  var ramp = Math.max(0, Math.min(1, (t - 8) / 52));
  var e = ramp * ramp * (3 - 2 * ramp);
  return {
    speed: (105 + 175 * e) * skill * m.speedMul,                 // px/s
    interval: Math.max(0.35, (0.95 - 0.5 * e * m.rampMul) / Math.sqrt(skill)),
    coal: t < 10 ? 0 : 0.08 + 0.17 * e * m.rampMul                // aucun obstacle avant 10 s
  };
};

/** Ajustement adaptatif léger du niveau (0.85 → 1.2) selon le taux de boules attrapées. */
Logic.adaptSkill = function (skill, rate) {
  if (!(rate >= 0)) return skill;
  if (rate > 0.85) skill += 0.04; else if (rate < 0.6) skill -= 0.05;
  return Math.max(0.85, Math.min(1.2, Math.round(skill * 1000) / 1000));
};

/** Multiplicateur de combo : ×1 puis +1 toutes les 4 prises, max ×8. */
Logic.comboMult = function (streak) { return Math.min(8, 1 + Math.floor(streak / 4)); };

/** Interpolation du score « fantôme » (meilleure partie) à l'instant t. */
Logic.ghostAt = function (curve, t) {
  if (!curve || !curve.length) return 0;
  var i = Math.floor(t);
  if (i >= curve.length - 1) return curve[curve.length - 1];
  var f = t - i;
  return curve[i] + (curve[i + 1] - curve[i]) * f;
};

/* ---- Défis du jour : 3 par jour (facile / moyen / difficile), déterministes ---- */
var CH_POOL = [
  [ { id: 'boules',  metric: 'baubles',      scope: 'day',  targets: [25, 35, 45], text: function (n) { return 'Attrape ' + n + ' boules'; } },
    { id: 'parties', metric: 'games',        scope: 'day',  targets: [2, 3],       text: function (n) { return 'Joue ' + n + ' parties'; } } ],
  [ { id: 'cadeaux', metric: 'gifts',        scope: 'day',  targets: [5, 7, 9],    text: function (n) { return 'Attrape ' + n + ' cadeaux'; } },
    { id: 'etoiles', metric: 'stars',        scope: 'day',  targets: [2, 3],       text: function (n) { return 'Attrape ' + n + ' étoiles filantes'; } },
    { id: 'combo',   metric: 'maxCombo',     scope: 'game', targets: [3, 4, 5],    text: function (n) { return 'Atteins un combo ×' + n; } } ],
  [ { id: 'score',   metric: 'score',        scope: 'game', targets: [500, 800, 1200], text: function (n) { return 'Marque ' + n + ' points en une partie'; } },
    { id: 'propre',  metric: 'cleanBaubles', scope: 'game', targets: [20, 25, 30], text: function (n) { return n + ' boules sans toucher de charbon'; } } ]
];

Logic.pickChallenges = function (day) {
  var r = Logic.rng(day * 7919 + 13);
  return CH_POOL.map(function (tier) {
    var c = tier[Math.floor(r() * tier.length)];
    var target = c.targets[Math.floor(r() * c.targets.length)];
    return { id: c.id, metric: c.metric, scope: c.scope, target: target, text: c.text(target) };
  });
};

Logic.newDaily = function (day) {
  return { day: day, prog: { baubles: 0, gifts: 0, stars: 0, games: 0 },
           best: { score: 0, maxCombo: 0, cleanBaubles: 0 }, done: [false, false, false] };
};

Logic.challengeValue = function (ch, daily) {
  return (ch.scope === 'day' ? daily.prog[ch.metric] : daily.best[ch.metric]) || 0;
};

/** Intègre une partie aux défis du jour ; renvoie les indices de défis nouvellement réussis. */
Logic.applyRunToDaily = function (daily, st, day, counted) {
  if (!daily || daily.day !== day) daily = Logic.newDaily(day);
  daily.prog.baubles += st.baubles; daily.prog.gifts += st.gifts; daily.prog.stars += st.stars;
  if (counted) daily.prog.games += 1;
  daily.best.score = Math.max(daily.best.score, st.score);
  daily.best.maxCombo = Math.max(daily.best.maxCombo, st.maxCombo);
  daily.best.cleanBaubles = Math.max(daily.best.cleanBaubles, st.cleanBaubles);
  var list = Logic.pickChallenges(day), newly = [];
  list.forEach(function (ch, i) {
    if (!daily.done[i] && Logic.challengeValue(ch, daily) >= ch.target) { daily.done[i] = true; newly.push(i); }
  });
  return { daily: daily, newly: newly };
};

/* ---- Apparences (déblocage uniquement par le jeu) ---- */
var SKINS = [
  { id: 'rouge',  name: 'Rouge féerie',   body: '#d62839', dark: '#8f1d2c', trim: '#ffd166', trail: '#ffe9a8', req: null },
  { id: 'or',     name: 'Or scintillant', body: '#f0b429', dark: '#b5810f', trim: '#fff3c4', trail: '#ffd84d', req: { type: 'baubles',    n: 100, text: '100 boules attrapées' } },
  { id: 'givre',  name: 'Givre bleu',     body: '#4ea8de', dark: '#2a6f9e', trim: '#e8f6ff', trail: '#bfe9ff', req: { type: 'dailyDone',  n: 4,   text: '4 défis du jour réussis' } },
  { id: 'sapin',  name: 'Vert sapin',     body: '#2d9a5a', dark: '#17613a', trim: '#ffd166', trail: '#9dffb8', req: { type: 'bestStreak', n: 3,   text: 'une série de 3 jours' } },
  { id: 'aurore', name: 'Aurore',         body: '#9b5de5', dark: '#5f2eb0', trim: '#f15bb5', trail: '#7bf1ff', req: { type: 'bestScore',  n: 1500, text: 'un score de 1500 points' } }
];
Logic.skinProgress = function (skin, st) {
  if (!skin.req) return { cur: 1, need: 1, done: true };
  var cur = st[skin.req.type] || 0;
  return { cur: Math.min(cur, skin.req.n), need: skin.req.n, done: cur >= skin.req.n };
};

/* ---- Code / lien de défi partageable (sans serveur) ----
   Format : T + (Z|D) + score en base 36 + « - » + somme de contrôle (3 car.).
   La somme de contrôle évite les fautes de frappe ; elle N'EST PAS une protection
   contre la triche (tout est local). */
Logic.checksum = function (s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  var b = (h >>> 0).toString(36);
  return ('000' + b).slice(-3).toUpperCase();
};
Logic.makeCode = function (mode, score) {
  var body = 'T' + (mode === 'defi' ? 'D' : 'Z') + Math.max(0, Math.floor(score)).toString(36).toUpperCase();
  return body + '-' + Logic.checksum(body + 'noel');
};
Logic.parseCode = function (str) {
  if (typeof str !== 'string') return null;
  var m = /^T([ZD])([0-9A-Z]{1,5})-([0-9A-Z]{3})$/.exec(str.replace(/\s+/g, '').toUpperCase());
  if (!m) return null;
  var body = 'T' + m[1] + m[2];
  if (Logic.checksum(body + 'noel') !== m[3]) return null;
  var score = parseInt(m[2], 36);
  if (!(score >= 0 && score <= 99999)) return null;
  return { mode: m[1] === 'D' ? 'defi' : 'zen', score: score, code: body + '-' + m[3] };
};

if (typeof module !== 'undefined' && module.exports) {   // export pour les tests Node
  module.exports = { Logic: Logic, MODES: MODES, SKINS: SKINS, GAME_SECONDS: GAME_SECONDS };
}
if (typeof document === 'undefined') return;            // sous Node : on s'arrête ici

/* ============================================================
   2. SAUVEGARDE LOCALE (localStorage, aucune donnée envoyée)
   ============================================================ */
var KEY = 'traineau-etoile-v1';
function defaultSave() {
  return {
    v: 1,
    best: { zen: { score: 0, curve: [] }, defi: { score: 0, curve: [] } },
    hist: { zen: [], defi: [] },
    totals: { baubles: 0, gifts: 0, stars: 0, games: 0, dailyDone: 0, playSeconds: 0 },
    streak: { streak: 0, best: 0, last: null, grace: true },
    daily: Logic.newDaily(-1),
    skin: 'rouge', unlocked: ['rouge'],
    mode: 'zen', skill: 1,
    opts: { sound: true, vibrate: true },
    friend: null,
    metrics: { install: null, days: {} }     // stats locales anonymes (jour → {g: parties, s: secondes})
  };
}
function loadSave() {
  var d = defaultSave();
  try {
    var raw = root.localStorage.getItem(KEY);
    if (!raw) return d;
    var o = JSON.parse(raw);
    Object.keys(d).forEach(function (k) {
      if (o[k] === undefined || o[k] === null) return;
      if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && typeof o[k] === 'object') {
        d[k] = Object.assign({}, d[k], o[k]);
      } else d[k] = o[k];
    });
  } catch (e) { /* sauvegarde illisible : on repart de zéro */ }
  return d;
}
var S = loadSave();
function save() { try { root.localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* mode privé / quota */ } }

/* ============================================================
   3. AUDIO (Web Audio API — tout est synthétisé)
   ============================================================ */
var SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98]; // pentatonique de Do
var Snd = {
  ctx: null, master: null, amb: null,
  init: function () {
    if (this.ctx) return;
    try {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch (e) { this.ctx = null; }
  },
  resume: function () { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(function () {}); },
  suspend: function () { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(function () {}); },
  tone: function (f, dur, type, vol, delay, glide) {
    if (!this.ctx || !S.opts.sound) return;
    var c = this.ctx, t0 = c.currentTime + (delay || 0);
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t0);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  },
  bell: function (f, vol, delay) {          // son de clochette : fondamentale + harmoniques
    this.tone(f, 0.8, 'sine', vol, delay);
    this.tone(f * 2.76, 0.3, 'sine', vol * 0.22, delay);
  },
  thud: function () {
    if (!this.ctx || !S.opts.sound) return;
    this.tone(150, 0.25, 'triangle', 0.5, 0, 55);
    var c = this.ctx, n = c.sampleRate * 0.18, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = 500; g.gain.value = 0.35;
    s.buffer = buf; s.connect(f); f.connect(g); g.connect(this.master); s.start();
  },
  catchNote: function (streak) { this.bell(SCALE[streak % SCALE.length], 0.22); },
  gift: function (streak) { var i = streak % (SCALE.length - 2); this.bell(SCALE[i], 0.2); this.bell(SCALE[i + 2], 0.16, 0.06); },
  star: function () { [0, 2, 4, 5, 7].forEach(function (k, i) { Snd.bell(SCALE[k], 0.18, i * 0.07); }); },
  levelUp: function () { this.bell(SCALE[5], 0.2); this.bell(SCALE[7], 0.2, 0.09); },
  click: function () { this.tone(660, 0.07, 'sine', 0.12); },
  endJingle: function (record) {
    var seq = record ? [0, 2, 3, 5, 4, 7] : [4, 3, 2, 0];
    seq.forEach(function (k, i) { Snd.bell(SCALE[k], 0.2, i * 0.13); });
  },
  startAmbient: function () {               // boîte à musique très douce, notes aléatoires pentatoniques
    if (this.amb || !this.ctx) return;
    var idx = 2;
    this.amb = root.setInterval(function () {
      if (document.hidden || !S.opts.sound) return;
      if (Math.random() < 0.7) {
        idx = Math.max(0, Math.min(5, idx + Math.floor(Math.random() * 3) - 1));
        Snd.bell(SCALE[idx] / 2, 0.05);
      }
    }, 650);
  }
};
function vib(ms) { if (S.opts.vibrate && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} } }

/* ============================================================
   4. SPRITES (dessinés une fois, réutilisés à chaque image)
   ============================================================ */
function makeSprite(w, h, fn) {
  var cv = document.createElement('canvas');
  cv.width = w * 2; cv.height = h * 2;
  var c = cv.getContext('2d');
  c.scale(2, 2); c.translate(w / 2, h / 2);   // origine au centre, résolution ×2
  fn(c);
  cv.lw = w; cv.lh = h;
  return cv;
}
function drawSprite(c, sp, x, y, rot, s) {
  c.save(); c.translate(x, y); if (rot) c.rotate(rot);
  var k = s || 1;
  c.drawImage(sp, -sp.lw * k / 2, -sp.lh * k / 2, sp.lw * k, sp.lh * k);
  c.restore();
}
function rrect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}
function starPath(c, cx, cy, R, r) {
  c.beginPath();
  for (var i = 0; i < 10; i++) {
    var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R;
    c[i ? 'lineTo' : 'moveTo'](cx + rr * Math.cos(a), cy + rr * Math.sin(a));
  }
  c.closePath();
}

var BAUBLE_COLORS = [['#ff5a6a', '#9c1126'], ['#ffd25a', '#b07a00'], ['#5aa9ff', '#1b4f9c'], ['#4fe0cf', '#117a70'], ['#cf8bff', '#5f2aa0']];
var sprites = {};
function buildSprites() {
  sprites.bauble = BAUBLE_COLORS.map(function (col, v) {
    return makeSprite(36, 46, function (c) {
      c.translate(0, 4);
      c.fillStyle = '#e8c35a'; c.fillRect(-3.5, -19, 7, 6);
      c.strokeStyle = '#e8c35a'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, -22, 3, 0, 7); c.stroke();
      var g = c.createRadialGradient(-4, -4, 1.5, 0, 0, 14);
      g.addColorStop(0, '#fff'); g.addColorStop(0.2, col[0]); g.addColorStop(1, col[1]);
      c.fillStyle = g; c.beginPath(); c.arc(0, 0, 13, 0, 7); c.fill();
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 2.2;
      if (v % 3 === 0) { c.beginPath(); c.arc(0, 0, 13, 0.5, 2.6); c.stroke(); }                         // bande
      else if (v % 3 === 1) { for (var i = 0; i < 5; i++) { c.beginPath(); c.arc(-6 + i * 3, 5 - (i % 2) * 6, 1.4, 0, 7); c.fillStyle = 'rgba(255,255,255,.7)'; c.fill(); } }
      else { c.beginPath(); c.moveTo(-12, 2); c.quadraticCurveTo(0, 8, 12, 2); c.stroke(); }
      c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.ellipse(-5, -6, 3, 4.5, -0.6, 0, 7); c.fill();
    });
  });
  sprites.gift = [['#e63946', '#ffd166'], ['#2a9d8f', '#fff'], ['#6a4cff', '#ffd6f5']].map(function (col) {
    return makeSprite(40, 40, function (c) {
      c.fillStyle = col[0]; rrect(c, -14, -8, 28, 22, 3); c.fill();
      c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(-14, 6, 28, 8);
      c.fillStyle = col[0]; rrect(c, -16, -13, 32, 8, 3); c.fill();
      c.fillStyle = col[1]; c.fillRect(-3, -13, 6, 27);
      c.beginPath(); c.ellipse(-6, -17, 6, 4, -0.5, 0, 7); c.ellipse(6, -17, 6, 4, 0.5, 0, 7); c.fill();
      c.beginPath(); c.arc(0, -15, 2.6, 0, 7); c.fill();
    });
  });
  sprites.coal = makeSprite(36, 36, function (c) {
    c.beginPath();
    var pts = [12, 9, 13, 8, 12, 10, 13, 9, 11];
    pts.forEach(function (r, i) { var a = i / pts.length * 6.283; c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); });
    c.closePath();
    var g = c.createRadialGradient(-3, -3, 1, 0, 0, 14); g.addColorStop(0, '#5a5a66'); g.addColorStop(1, '#0c0c12');
    c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(255,90,90,.75)'; c.lineWidth = 2; c.stroke();   // liseré rouge : visible sur fond sombre
    c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(-5, -5, 3, 2); c.fillRect(2, 2, 2, 2);
  });
  sprites.star = makeSprite(44, 44, function (c) {
    starPath(c, 0, 0, 17, 7.5);
    var g = c.createLinearGradient(0, -17, 0, 17); g.addColorStop(0, '#fff8c4'); g.addColorStop(1, '#ffb703');
    c.fillStyle = g; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke();
  });
  sprites.glow = makeSprite(80, 80, function (c) {
    var g = c.createRadialGradient(0, 0, 2, 0, 0, 38);
    g.addColorStop(0, 'rgba(255,240,170,.9)'); g.addColorStop(1, 'rgba(255,200,80,0)');
    c.fillStyle = g; c.fillRect(-40, -40, 80, 80);
  });
  sprites.dot = makeSprite(16, 16, function (c) {
    var g = c.createRadialGradient(0, 0, 0, 0, 0, 8);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(-8, -8, 16, 16);
  });
}
var sleighSprites = {};
function sleighSprite(skin) {   // Père Noël + traîneau, tourné vers +x ; origine au centre du traîneau
  if (sleighSprites[skin.id]) return sleighSprites[skin.id];
  return (sleighSprites[skin.id] = makeSprite(100, 90, function (c) {
    c.translate(-4, 12);
    // patins
    c.strokeStyle = '#f0d98a'; c.lineWidth = 3; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-36, 19); c.lineTo(30, 19); c.quadraticCurveTo(46, 19, 45, 6); c.stroke();
    c.lineWidth = 2; c.beginPath(); c.moveTo(-18, 19); c.lineTo(-18, 10); c.moveTo(16, 19); c.lineTo(16, 10); c.stroke();
    // hotte (sac de cadeaux) derrière le Père Noël
    c.fillStyle = '#a06a32'; c.beginPath(); c.ellipse(-24, -14, 15, 14, 0, 0, 7); c.fill();
    c.fillStyle = '#7d4f22'; c.fillRect(-30, -29, 12, 5);
    c.fillStyle = '#ffd166'; c.fillRect(-34, -34, 7, 7); c.fillStyle = '#e63946'; c.fillRect(-26, -37, 8, 8);
    c.fillStyle = '#2a9d8f'; c.fillRect(-19, -33, 6, 6);
    // Père Noël
    c.fillStyle = '#e11d2e'; rrect(c, -7, -30, 22, 24, 7); c.fill();
    c.fillStyle = '#111'; c.fillRect(-7, -16, 22, 4); c.fillStyle = '#ffd166'; c.fillRect(1, -16.5, 6, 5);
    c.fillStyle = '#e11d2e'; c.beginPath(); c.ellipse(16, -18, 8, 4, -0.2, 0, 7); c.fill();       // bras
    c.fillStyle = '#fff'; c.beginPath(); c.arc(24, -17, 3.5, 0, 7); c.fill();                      // moufle
    c.fillStyle = '#ffd2b0'; c.beginPath(); c.arc(4, -37, 7.5, 0, 7); c.fill();                    // visage
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(6, -30, 8.5, 7, 0, 0, 7); c.fill();             // barbe
    c.beginPath(); c.ellipse(8, -35, 5, 2.2, 0, 0, 7); c.fill();                                   // moustache
    c.fillStyle = '#f08a8a'; c.beginPath(); c.arc(10, -37.5, 1.8, 0, 7); c.fill();                 // nez
    c.fillStyle = '#222'; c.beginPath(); c.arc(7, -40, 1.1, 0, 7); c.fill();
    c.fillStyle = '#e11d2e'; c.beginPath(); c.moveTo(-5, -41); c.quadraticCurveTo(2, -62, 18, -50); c.lineTo(14, -41); c.closePath(); c.fill();
    c.fillStyle = '#fff'; rrect(c, -6, -44, 21, 5.5, 2.7); c.fill();
    c.beginPath(); c.arc(18, -50, 3.6, 0, 7); c.fill();
    // caisse du traîneau
    var g = c.createLinearGradient(0, -8, 0, 14); g.addColorStop(0, skin.body); g.addColorStop(1, skin.dark);
    c.fillStyle = g; c.beginPath(); c.moveTo(-38, -8); c.quadraticCurveTo(-40, 12, -26, 14); c.lineTo(28, 14);
    c.quadraticCurveTo(44, 12, 47, -8); c.quadraticCurveTo(36, -3, 28, -8); c.closePath(); c.fill();
    c.strokeStyle = skin.trim; c.lineWidth = 2.5; c.beginPath(); c.moveTo(-38, -8); c.lineTo(28, -8); c.quadraticCurveTo(36, -3, 47, -8); c.stroke();
    c.fillStyle = skin.trim; starPath(c, 4, 3, 5, 2.2); c.fill();
  }));
}
function drawReindeer(c, x, y, t, ph, scarf) {   // petit renne de profil, regarde vers +x
  var bob = Math.sin(t * 9 + ph) * 2.2;
  c.save(); c.translate(x, y + bob); c.scale(0.78, 0.78);
  c.strokeStyle = '#6b3f1d'; c.lineWidth = 3; c.lineCap = 'round';
  for (var i = 0; i < 4; i++) {
    var a = Math.sin(t * 9 + ph + i * 1.6) * 0.8, bx = (i < 2 ? -9 : 9) + (i % 2) * 3;
    c.beginPath(); c.moveTo(bx, 5); c.lineTo(bx + Math.sin(a) * 8, 5 + Math.cos(a) * 10); c.stroke();
  }
  c.fillStyle = '#a56a38'; c.beginPath(); c.ellipse(0, 0, 14, 8, 0, 0, 7); c.fill();
  c.beginPath(); c.moveTo(8, -3); c.lineTo(14, -14); c.lineTo(20, -11); c.lineTo(13, 1); c.closePath(); c.fill();
  c.beginPath(); c.ellipse(19, -12, 7, 5, 0.35, 0, 7); c.fill();
  c.fillStyle = '#2b1a0e'; c.beginPath(); c.arc(25, -10, 2.2, 0, 7); c.fill();
  c.beginPath(); c.arc(19, -14, 1.2, 0, 7); c.fill();
  c.strokeStyle = '#d9b48a'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(16, -16); c.lineTo(13, -26); c.moveTo(14, -21); c.lineTo(9, -24); c.moveTo(14, -21); c.lineTo(17, -25); c.stroke();
  c.fillStyle = scarf; c.fillRect(9, -6, 8, 4);
  c.fillStyle = '#fff'; c.beginPath(); c.arc(-14, -2, 3, 0, 7); c.fill();
  c.fillStyle = '#ffd166'; c.beginPath(); c.arc(12, 0, 2, 0, 7); c.fill();   // clochette
  c.restore();
}

/* ============================================================
   5. SCÈNE ET RENDU
   ============================================================ */
var W = 360, H = 640, scale = 1, dpr = 1;
var canvas = document.getElementById('c'), ctx = canvas.getContext('2d', { alpha: false });
var bg = null, aurora = null, farTile = null, nearTile = null;
var stars = [], flakes = [];
var sceneT = 0, scroll1 = 0, scroll2 = 0;

function groundY() { return H - 62; }
function sleighY() { return H - 158; }

function resize() {
  var iw = root.innerWidth, ih = root.innerHeight;
  dpr = Math.min(root.devicePixelRatio || 1, 2);
  canvas.width = Math.round(iw * dpr); canvas.height = Math.round(ih * dpr);
  scale = canvas.width / W;
  H = canvas.height / scale;
  buildScene();
}
function offscreen(w, h) { var cv = document.createElement('canvas'); cv.width = Math.ceil(w * scale); cv.height = Math.ceil(h * scale); var c = cv.getContext('2d'); c.scale(scale, scale); cv.c = c; return cv; }

function drawFir(c, x, base, h, w, lights, snow) {
  var i;
  c.fillStyle = '#5a3a1e'; c.fillRect(x - w * 0.06, base - h * 0.12, w * 0.12, h * 0.12);
  for (i = 0; i < 3; i++) {
    var apex = base - h + i * h * 0.26, bot = apex + h * 0.5, hw = w * (0.32 + 0.17 * i) / 1;
    var g = c.createLinearGradient(0, apex, 0, bot); g.addColorStop(0, '#1d7a55'); g.addColorStop(1, '#0c3f35');
    c.fillStyle = g; c.beginPath(); c.moveTo(x, apex); c.lineTo(x + hw, bot); c.lineTo(x - hw, bot); c.closePath(); c.fill();
    if (snow) { c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.moveTo(x, apex); c.lineTo(x + hw * 0.42, apex + (bot - apex) * 0.42); c.quadraticCurveTo(x, apex + (bot - apex) * 0.3, x - hw * 0.42, apex + (bot - apex) * 0.42); c.closePath(); c.fill(); }
    if (lights) {
      for (var k = 0; k < 4; k++) {
        var f = (k + 0.6) / 4.2, lx = x + (k % 2 ? 1 : -1) * hw * f * 0.7, ly = apex + (bot - apex) * (0.35 + f * 0.55);
        c.fillStyle = ['#ff5a6a', '#ffd25a', '#5aa9ff', '#7dffb0'][(k + i) % 4];
        c.beginPath(); c.arc(lx, ly, 2.4, 0, 7); c.fill();
      }
    }
  }
  if (lights) { c.fillStyle = '#ffe27a'; starPath(c, x, base - h - 4, 8, 3.4); c.fill(); }
}
function buildScene() {
  var r = Logic.rng(2024), i, c;
  // Ciel dégradé + lune
  bg = offscreen(W, H); c = bg.c;
  var g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#050a30'); g.addColorStop(0.5, '#1b1b5f'); g.addColorStop(0.82, '#5b2f86'); g.addColorStop(1, '#c0568e');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  var mg = c.createRadialGradient(80, 150, 6, 80, 150, 80); mg.addColorStop(0, 'rgba(255,248,210,.9)'); mg.addColorStop(0.25, 'rgba(255,240,190,.35)'); mg.addColorStop(1, 'rgba(255,240,190,0)');
  c.fillStyle = mg; c.fillRect(0, 70, 170, 160);
  c.fillStyle = '#fff6d0'; c.beginPath(); c.arc(80, 150, 20, 0, 7); c.fill();
  c.fillStyle = '#f0e2a8'; c.beginPath(); c.arc(74, 145, 4, 0, 7); c.arc(88, 156, 3, 0, 7); c.fill();
  // Aurore (couche séparée, pulsée à l'affichage)
  aurora = offscreen(W, H * 0.6); c = aurora.c;
  [['rgba(80,255,190,.35)', 90, 40], ['rgba(150,120,255,.3)', 160, 50]].forEach(function (b) {
    var ag = c.createLinearGradient(0, b[1] - b[2], 0, b[1] + b[2] * 2); ag.addColorStop(0, 'rgba(0,0,0,0)'); ag.addColorStop(0.35, b[0]); ag.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = ag; c.beginPath(); c.moveTo(0, b[1]);
    for (var x = 0; x <= W; x += 20) c.lineTo(x, b[1] + Math.sin(x / 55 + b[1]) * 26);
    c.lineTo(W, b[1] + b[2] * 2); for (x = W; x >= 0; x -= 20) c.lineTo(x, b[1] + b[2] * 2 + Math.sin(x / 40) * 14);
    c.closePath(); c.fill();
  });
  // Étoiles du ciel
  stars = []; for (i = 0; i < 28; i++) stars.push({ x: r() * W, y: r() * H * 0.62, r: 0.8 + r() * 1.4, ph: r() * 6.28, sp: 1 + r() * 2 });
  // Flocons
  if (!flakes.length) for (i = 0; i < 55; i++) flakes.push({ x: Math.random() * W, y: Math.random() * 700, r: 0.9 + Math.random() * 1.9, v: 18 + Math.random() * 34, ph: Math.random() * 6.28 });
  // Collines lointaines + village (tuile qui défile en boucle)
  farTile = offscreen(W, 120); c = farTile.c;
  c.fillStyle = '#2b2c70'; c.beginPath(); c.moveTo(0, 120);
  for (var x = 0; x <= W; x += 10) c.lineTo(x, 60 + Math.sin(x / 360 * 6.283 * 2) * 18 + Math.sin(x / 360 * 6.283 * 5) * 5);
  c.lineTo(W, 120); c.closePath(); c.fill();
  [40, 150, 265].forEach(function (hx, k) {
    var hy = 78 + Math.sin(hx / 360 * 12.566) * 14;
    c.fillStyle = '#1a1b52'; c.fillRect(hx, hy, 24, 16);
    c.fillStyle = '#e8eefc'; c.beginPath(); c.moveTo(hx - 3, hy); c.lineTo(hx + 12, hy - 11); c.lineTo(hx + 27, hy); c.closePath(); c.fill();
    c.fillStyle = '#ffd27a'; c.fillRect(hx + 4, hy + 4, 6, 6); c.fillRect(hx + 14, hy + 4, 6, 6);
  });
  // Sol enneigé + sapins décorés (tuile du premier plan)
  nearTile = offscreen(W, 110); c = nearTile.c;
  var gy = 48;
  [[40, 62, 40, false], [112, 70, 46, true], [200, 56, 36, false], [262, 78, 52, true], [330, 60, 38, false]].forEach(function (t) {
    [-W, 0, W].forEach(function (o) { drawFir(c, t[0] + o, gy + 10, t[1], t[2], t[3], !t[3]); });
  });
  var sg = c.createLinearGradient(0, gy, 0, 110); sg.addColorStop(0, '#f2f6ff'); sg.addColorStop(1, '#a9bde8');
  c.fillStyle = sg; c.beginPath(); c.moveTo(0, 110); c.lineTo(0, gy + 10);
  for (x = 0; x <= W; x += 10) c.lineTo(x, gy + 8 + Math.sin(x / 360 * 6.283 * 3) * 6);
  c.lineTo(W, 110); c.closePath(); c.fill();
}

/* ---------- Particules, textes flottants, traînée ---------- */
var MAXP = 140, parts = [], pIdx = 0, floats = [];
function sparkle(x, y, color, n, spd) {
  for (var i = 0; i < n; i++) {
    var a = Math.random() * 6.283, v = (0.4 + Math.random()) * (spd || 90);
    var p = { x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life: 0.5 + Math.random() * 0.4, max: 0.9, s: 3 + Math.random() * 4, col: color };
    if (parts.length < MAXP) parts.push(p); else { parts[pIdx] = p; pIdx = (pIdx + 1) % MAXP; }
  }
}
function floatText(x, y, text, color, size) {
  if (floats.length > 8) floats.shift();
  floats.push({ x: x, y: y, text: text, col: color || '#fff', size: size || 16, life: 0.9 });
}

/* ---------- Jeu : état global ---------- */
var state = 'menu';          // 'menu' | 'play' | 'pause' | 'end'
var run = null;
var sleigh = { x: W / 2, tx: W / 2, face: 1, trailT: 0 };
var drag = null, keys = { l: false, r: false };
var debug = /[?&]debug/.test(root.location.search);
var timeScale = 1;

function skinById(id) { for (var i = 0; i < SKINS.length; i++) if (SKINS[i].id === id) return SKINS[i]; return SKINS[0]; }
function catchHalf() { return 34 * (run && run.fx.large > 0 ? 1.55 : 1) * (run && run.t < 10 ? 1.2 : 1); }

function textOutline(c, s, x, y) { c.fillStyle = 'rgba(0,0,20,.55)'; c.fillText(s, x + 1.5, y + 1.5); c.fillStyle = '#fff'; c.fillText(s, x, y); }

function render() {
  var c = ctx, i;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(bg, 0, 0, canvas.width, canvas.height);
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.globalAlpha = 0.55 + 0.45 * Math.sin(sceneT * 0.6); c.drawImage(aurora, 0, 0, W, H * 0.6); c.globalAlpha = 1;
  for (i = 0; i < stars.length; i++) {            // étoiles scintillantes
    var s = stars[i]; c.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(sceneT * s.sp + s.ph));
    c.fillStyle = '#fff'; c.fillRect(s.x, s.y, s.r, s.r);
  }
  c.globalAlpha = 1;
  var gy = groundY();
  var o1 = -(scroll1 % W), o2 = -(scroll2 % W);
  c.drawImage(farTile, o1, gy - 105, W, 120); c.drawImage(farTile, o1 + W, gy - 105, W, 120);
  c.drawImage(nearTile, o2, gy - 48, W, 110); c.drawImage(nearTile, o2 + W, gy - 48, W, 110);

  // Traînée de lumière
  var skin = skinById(S.skin);
  c.globalCompositeOperation = 'lighter';
  for (i = 0; i < parts.length; i++) {
    var p = parts[i]; if (p.life <= 0) continue;
    c.globalAlpha = Math.max(0, p.life / p.max); c.fillStyle = p.col;
    c.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
  }
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;

  // Objets qui tombent
  if (run && (state === 'play' || state === 'pause' || state === 'end')) {
    for (i = 0; i < run.items.length; i++) {
      var it = run.items[i];
      if (it.t === 'b') drawSprite(c, sprites.bauble[it.v % 5], it.x, it.y, Math.sin(it.rot) * 0.25);
      else if (it.t === 'g') drawSprite(c, sprites.gift[it.v % 3], it.x, it.y, Math.sin(it.rot) * 0.3);
      else if (it.t === 'c') drawSprite(c, sprites.coal, it.x, it.y, it.rot);
      else {
        c.globalCompositeOperation = 'lighter'; c.globalAlpha = 0.6 + 0.4 * Math.sin(sceneT * 8);
        drawSprite(c, sprites.glow, it.x, it.y, 0, 1.1); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
        drawSprite(c, sprites.star, it.x, it.y, it.rot * 0.5, 0.95 + 0.1 * Math.sin(sceneT * 6));
      }
    }
  }

  // Traîneau + rennes (retournés selon la direction)
  var sy = sleighY() + Math.sin(sceneT * 3) * 2.5;
  var blink = run && run.invul > 0 && Math.floor(sceneT * 14) % 2 === 0;
  if (!(state === 'play' && blink)) {
    c.save(); c.translate(sleigh.x, sy); c.scale(sleigh.face, 1);
    var t9 = sceneT;
    drawReindeer(c, 84, -6, t9, 1.5, '#4fd1a5'); drawReindeer(c, 58, 0, t9, 0, '#ff5a6a');
    c.strokeStyle = '#7a4a22'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(22, -9); c.lineTo(50, -4); c.moveTo(66, -6); c.lineTo(76, -9); c.stroke();
    drawSprite(c, sleighSprite(skin), 0, 0, 0, 1);
    c.restore();
    if (state === 'play' || state === 'pause') {      // bulle dorée = zone de capture
      var ch = catchHalf(), big = run.fx.large > 0;
      c.strokeStyle = big ? 'rgba(255,230,120,.85)' : 'rgba(255,230,140,.3)'; c.lineWidth = big ? 3 : 2;
      c.beginPath(); c.ellipse(sleigh.x, sy - 20, ch, 9, 0, 0, 7); c.stroke();
    }
  }

  // Flocons au premier plan
  c.fillStyle = 'rgba(255,255,255,.85)';
  for (i = 0; i < flakes.length; i++) { var f = flakes[i]; c.beginPath(); c.arc(f.x + Math.sin(f.ph + sceneT) * 8, f.y, f.r, 0, 7); c.fill(); }

  // Textes flottants
  c.textAlign = 'center';
  for (i = 0; i < floats.length; i++) {
    var ft = floats[i]; c.globalAlpha = Math.min(1, ft.life * 1.6); c.font = 'bold ' + ft.size + 'px system-ui,sans-serif';
    c.fillStyle = 'rgba(0,0,20,.6)'; c.fillText(ft.text, ft.x + 1, ft.y + 1); c.fillStyle = ft.col; c.fillText(ft.text, ft.x, ft.y);
  }
  c.globalAlpha = 1;
  if (run && (state === 'play' || state === 'pause')) drawHUD(c);
}

function drawHUD(c) {
  var r = run, t = r.t, left = Math.max(0, GAME_SECONDS - t);
  // Barre de temps
  c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(0, 0, W, 5);
  c.fillStyle = left < 10 ? '#ff8a5a' : '#ffd166'; c.fillRect(0, 0, W * left / GAME_SECONDS, 5);
  // Score + comparaison avec le fantôme (meilleure partie)
  c.textAlign = 'left'; c.font = 'bold 32px system-ui,sans-serif'; textOutline(c, String(r.score), 14, 42);
  var gh = Math.round(Logic.ghostAt(r.ghost, t)), small = '';
  if (r.bestScore > 0) { var d = r.score - gh; small = '👻 ' + (d >= 0 ? '+' : '−') + Math.abs(d) + ' · record ' + r.bestScore; }
  else small = 'Premier score !';
  c.font = '600 12px system-ui,sans-serif'; c.fillStyle = r.score >= gh && r.bestScore > 0 ? '#9dffb8' : '#fff'; c.fillText(small, 15, 58);
  // Barre d'objectif : vers le record (ou 150 pour la 1re partie) ; repère ami
  var target = r.bestScore > 0 ? r.bestScore : 400, goal = target;
  if (r.score >= target) goal = Math.ceil(r.score * 1.1 / 10) * 10 + 10;
  var bx = 14, bw = W - 14 - 70, by = 66;
  c.fillStyle = 'rgba(255,255,255,.18)'; rrect(c, bx, by, bw, 7, 3.5); c.fill();
  c.fillStyle = r.score >= target ? '#ffd166' : '#6ee7a8'; if (r.score > 0) { rrect(c, bx, by, Math.max(7, bw * Math.min(1, r.score / goal)), 7, 3.5); c.fill(); }
  if (r.friend && r.friend.mode === r.mode) {
    var fx = bx + bw * Math.min(1, r.friend.score / goal);
    c.fillStyle = '#ff9ecb'; c.fillRect(fx - 1, by - 3, 2.5, 13); c.font = '10px system-ui'; c.fillText('ami', fx - 8, by + 22);
  }
  // Combo
  var m = Logic.comboMult(r.combo);
  if (m > 1) { c.textAlign = 'right'; c.font = 'bold ' + (20 + Math.min(8, m) + Math.sin(sceneT * 10) * 1.5) + 'px system-ui'; c.fillStyle = '#ffd166'; c.fillText('×' + m, W - 62, 40); }
  // Vies (mode Défi)
  if (MODES[r.mode].lives) {
    c.textAlign = 'right'; c.font = '18px system-ui';
    var hs = ''; for (var i = 0; i < MODES[r.mode].lives; i++) hs += i < r.lives ? '♥' : '♡';
    c.fillStyle = '#ff6b81'; c.fillText(hs, W - 62, 62);
  }
  // Bonus actifs
  var chips = [['magnet', 'AIMANT', '#7bd8ff'], ['double', 'POINTS ×2', '#ffb703'], ['large', 'GRANDE HOTTE', '#9dffb8']], cy = 92;
  c.textAlign = 'left'; c.font = 'bold 11px system-ui';
  chips.forEach(function (k) {
    var v = r.fx[k[0]]; if (v <= 0) return;
    c.fillStyle = 'rgba(0,0,30,.5)'; rrect(c, 14, cy, 104, 18, 9); c.fill();
    c.fillStyle = k[2]; rrect(c, 14, cy, Math.max(8, 104 * v / 7), 18, 9); c.globalAlpha = 0.35; c.fill(); c.globalAlpha = 1;
    c.fillStyle = '#fff'; c.fillText(k[1], 22, cy + 13); cy += 22;
  });
  // Message de début
  if (t < 2) { c.textAlign = 'center'; c.globalAlpha = Math.min(1, (2 - t)); c.font = 'bold 22px system-ui'; textOutline(c, 'Glisse pour attraper les boules !', W / 2, H * 0.4); c.globalAlpha = 1; }
}

/* ============================================================
   6. BOUCLE DE JEU
   ============================================================ */
function startRun() {
  Snd.init(); Snd.resume(); Snd.startAmbient();
  var today = Logic.dayNumber();
  if (S.daily.day !== today) S.daily = Logic.newDaily(today);
  var st = Logic.updateStreak(S.streak, today);
  S.streak = { streak: st.streak, best: st.best, last: st.last, grace: st.grace };
  if (S.metrics.install == null) S.metrics.install = today;
  var b = S.best[S.mode];
  var now = Date.now();
  if (now - sess.last > 300000) { sess.start = now; sess.nextRemind = now + 20 * 60000; }   // nouvelle session après 5 min d'inactivité
  sess.last = now;
  run = {
    mode: S.mode, t: 0, score: 0, combo: 0, maxCombo: 1, baubles: 0, gifts: 0, stars: 0, hits: 0, missed: 0,
    lives: MODES[S.mode].lives, invul: 0, items: [], spawnTimer: 0.7, nextStar: 9 + Math.random() * 5, lastX: sleigh.x,
    fx: { magnet: 0, double: 0, large: 0 }, curve: [0], missStreak: 0, shake: 0, skill: S.skill,
    ghost: b.curve || [], bestScore: b.score || 0,
    friend: S.friend, ended: false, streakNote: st.note
  };
  state = 'play';
  showScreen(null); el('btnPause').classList.remove('hidden');
}

function spawnItem(d) {
  var r = run, maxDx = 130 + 40 * Math.min(1, r.t / 30);
  var x = Math.max(28, Math.min(W - 28, r.lastX + (Math.random() * 2 - 1) * maxDx)); r.lastX = x;
  var coal = d.coal * (r.missStreak >= 3 ? 0.4 : 1);   // coup de pouce discret si le joueur enchaîne les ratés
  var roll = Math.random(), type = 'b';
  if (roll < coal) type = 'c'; else if (roll < coal + 0.12) type = 'g';
  r.items.push({ t: type, x: x, y: -26, v: (Math.random() * 5) | 0, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 2.4, speed: d.speed, r: 14 });
}
function spawnPower() { run.items.push({ t: 's', x: 40 + Math.random() * (W - 80), y: -26, v: 0, rot: 0, spin: 1.5, speed: 120, r: 17 }); }

function collect(it) {
  var r = run, mult, pts, dbl = r.fx.double > 0 ? 2 : 1, before = Logic.comboMult(r.combo);
  if (it.t === 'b' || it.t === 'g') {
    r.combo++; mult = Logic.comboMult(r.combo); r.maxCombo = Math.max(r.maxCombo, mult); r.missStreak = 0;
    if (it.t === 'b') { r.baubles++; pts = 5 * mult * dbl; Snd.catchNote(r.combo); sparkle(it.x, it.y, '#ffe9a8', 7); }
    else { r.gifts++; pts = 20 * mult * dbl; Snd.gift(r.combo); vib(12); sparkle(it.x, it.y, '#ffd6f5', 12); }
    r.score += pts; floatText(it.x, it.y - 18, '+' + pts, it.t === 'g' ? '#ffd6f5' : '#fff', it.t === 'g' ? 20 : 16);
    if (mult > before) { Snd.levelUp(); floatText(sleigh.x, sleighY() - 64, 'COMBO ×' + mult + ' !', '#ffd166', 20); }
  } else {                                           // étoile filante : bonus surprise (jamais payant, jamais un tirage)
    r.stars++; r.score += 15; Snd.star(); vib(25); sparkle(it.x, it.y, '#fff3b0', 18, 140);
    var k = Math.floor(Math.random() * 4);
    if (k === 0) { r.fx.magnet = 7; floatText(it.x, it.y - 20, 'AIMANT !', '#7bd8ff', 22); }
    else if (k === 1) { r.fx.double = 7; floatText(it.x, it.y - 20, 'POINTS ×2 !', '#ffb703', 22); }
    else if (k === 2) { r.fx.large = 7; floatText(it.x, it.y - 20, 'GRANDE HOTTE !', '#9dffb8', 22); }
    else { floatText(it.x, it.y - 20, 'PLUIE D\'OR !', '#ffe08a', 22); for (var i = 0; i < 14; i++) r.items.push({ t: 'b', x: 24 + Math.random() * (W - 48), y: -20 - i * 30, v: 1, rot: Math.random() * 6, spin: 1, speed: 150, r: 14 }); }
  }
}
function hitCoal(it) {
  var r = run; r.hits++; r.combo = 0; r.invul = 1.2; r.shake = 0.35; r.missStreak++;
  if (r.lives > 0 || MODES[r.mode].lives) r.lives--;
  Snd.thud(); vib(40); sparkle(it.x, it.y, '#aab', 14);
  floatText(sleigh.x, sleighY() - 60, MODES[r.mode].lives ? 'Aïe !' : 'Oups !', '#ff9aa8', 22);
}

function updateRun(h) {
  var r = run, i, d = Logic.difficulty(r.t, r.skill, r.mode);
  r.t += h; r.invul = Math.max(0, r.invul - h); r.shake = Math.max(0, r.shake - h);
  for (var k in r.fx) r.fx[k] = Math.max(0, r.fx[k] - h);
  // Spawns
  r.spawnTimer -= h;
  if (r.spawnTimer <= 0 && r.t < GAME_SECONDS - 1.5) { spawnItem(d); r.spawnTimer += d.interval * (0.85 + Math.random() * 0.3); }
  if (r.t >= r.nextStar && r.t < GAME_SECONDS - 6) { spawnPower(); r.nextStar = r.t + 11 + Math.random() * 7; }
  // Objets
  var ch = catchHalf(), sy = sleighY(), gy = groundY();
  for (i = r.items.length - 1; i >= 0; i--) {
    var it = r.items[i];
    it.y += it.speed * h; it.rot += it.spin * h;
    if (r.fx.magnet > 0 && it.t !== 'c' && it.y > 60) it.x += (sleigh.x - it.x) * Math.min(1, 2.6 * h);
    var dx = Math.abs(it.x - sleigh.x), inBand = it.y + it.r > sy - 26 && it.y - it.r < sy + 4, gone = false;
    if (inBand) {
      if (it.t === 'c') { if (dx < ch * 0.78 && r.invul <= 0) { hitCoal(it); gone = true; } }
      else if (dx < ch + it.r * 0.3) { collect(it); gone = true; }
    }
    if (!gone && it.y > gy) {                        // tombé dans la neige
      gone = true;
      if (it.t === 'b' || it.t === 'g') {
        r.missed++; r.missStreak++; sparkle(it.x, gy, '#cfe0ff', 4, 40);
        if (it.t === 'b') r.missB = (r.missB || 0) + 1;
        if (r.t > 10) r.combo = 0;                   // pas de reset pendant les 10 premières secondes
      }
    }
    if (gone) { r.items[i] = r.items[r.items.length - 1]; r.items.pop(); }
  }
  // Courbe du score (fantôme)
  var sec = Math.floor(r.t); while (r.curve.length <= sec) r.curve.push(r.score);
  if (r.t >= GAME_SECONDS) endRun('time');
  else if (MODES[r.mode].lives && r.lives <= 0) endRun('lives');
}

function stepScene(h) {
  var i;
  sceneT += h; scroll1 += 7 * h; scroll2 += 20 * h;
  // Mouvement du traîneau
  if (keys.l) sleigh.tx -= 430 * h; if (keys.r) sleigh.tx += 430 * h;
  sleigh.tx = Math.max(30, Math.min(W - 30, sleigh.tx));
  var dx = sleigh.tx - sleigh.x;
  if (Math.abs(dx) > 7) sleigh.face = dx > 0 ? 1 : -1;
  sleigh.x += dx * (1 - Math.exp(-22 * h));
  // Traînée
  sleigh.trailT -= h;
  if (sleigh.trailT <= 0 && state === 'play') {
    sleigh.trailT = 0.035; var sk = skinById(S.skin);
    sparkle(sleigh.x - sleigh.face * 36 + (Math.random() - 0.5) * 8, sleighY() + 14 + Math.random() * 6, sk.trail, 1, 25);
  }
  for (i = parts.length - 1; i >= 0; i--) { var p = parts[i]; p.life -= h; p.x += p.vx * h; p.y += p.vy * h; p.vy += 120 * h; p.vx *= 0.98; }
  for (i = floats.length - 1; i >= 0; i--) { floats[i].life -= h; floats[i].y -= 34 * h; if (floats[i].life <= 0) floats.splice(i, 1); }
  for (i = 0; i < flakes.length; i++) { var f = flakes[i]; f.y += f.v * h; if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; } }
}

var lastTs = 0;
function frame(ts) {
  root.requestAnimationFrame(frame);
  var dt = Math.min((ts - lastTs) / 1000, 0.05); lastTs = ts;
  if (!(dt > 0) || state === 'pause') { render(); return; }
  dt *= timeScale;
  var n = Math.max(1, Math.ceil(dt / (1 / 60) - 1e-6)), h = dt / n;
  for (var i = 0; i < n; i++) { stepScene(h); if (state === 'play') updateRun(h); }
  var shake = run && run.shake > 0 && state === 'play';
  if (shake) { ctx.save(); ctx.translate((Math.random() - 0.5) * 8 * scale, (Math.random() - 0.5) * 8 * scale); }
  render();
  if (shake) ctx.restore();
}

/* ---------- Saisie : glisser = déplacer (relatif, le doigt ne cache pas le traîneau) ---------- */
function logicalX(e) { return e.clientX / root.innerWidth * W; }
canvas.addEventListener('pointerdown', function (e) {
  Snd.init(); Snd.resume();
  if (state !== 'play') return;
  drag = { id: e.pointerId, sx: logicalX(e), ox: sleigh.tx };
  try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
  e.preventDefault();
});
canvas.addEventListener('pointermove', function (e) {
  if (!drag || drag.id !== e.pointerId) return;
  sleigh.tx = Math.max(30, Math.min(W - 30, drag.ox + (logicalX(e) - drag.sx) * 1.15));
  e.preventDefault();
});
function endDrag(e) { if (drag && drag.id === e.pointerId) drag = null; }
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
root.addEventListener('keydown', function (e) {                // confort sur ordinateur
  if (e.key === 'ArrowLeft' || e.key === 'a') keys.l = true;
  else if (e.key === 'ArrowRight' || e.key === 'd') keys.r = true;
  else if (e.key === 'Escape' || e.key === 'p') { if (state === 'play') pauseRun(); else if (state === 'pause') resumeRun(); }
});
root.addEventListener('keyup', function (e) {
  if (e.key === 'ArrowLeft' || e.key === 'a') keys.l = false;
  if (e.key === 'ArrowRight' || e.key === 'd') keys.r = false;
});

/* ---------- Pause, fin, sauvegarde des résultats ---------- */
function pauseRun() {
  if (state !== 'play') return;
  state = 'pause'; drag = null; Snd.suspend();
  el('btnSoundP').textContent = S.opts.sound ? '🔊' : '🔇';
  showScreen('pause');
}
function resumeRun() { if (state !== 'pause') return; state = 'play'; Snd.resume(); showScreen(null); }

var lastResult = null;
function endRun(reason) {
  var r = run; if (!r || r.ended) return; r.ended = true;
  var mode = r.mode, dur = Math.min(r.t, GAME_SECONDS), counted = dur >= MIN_COUNTED_SECONDS;
  r.curve.push(r.score);
  var st = { score: r.score, baubles: r.baubles, gifts: r.gifts, stars: r.stars, maxCombo: r.maxCombo, hits: r.hits,
             cleanBaubles: r.hits === 0 ? r.baubles : 0, missed: r.missed, duration: dur, mode: mode };
  var today = Logic.dayNumber();
  var prevBest = S.best[mode].score, isRecord = false;
  S.totals.baubles += st.baubles; S.totals.gifts += st.gifts; S.totals.stars += st.stars; S.totals.playSeconds += Math.round(dur);
  if (counted) S.totals.games++;
  if (st.score > prevBest) { S.best[mode] = { score: st.score, curve: r.curve.slice() }; isRecord = true; }
  if (counted) { S.hist[mode].push(st.score); if (S.hist[mode].length > 7) S.hist[mode].shift(); }
  var dres = Logic.applyRunToDaily(S.daily, st, today, counted);
  S.daily = dres.daily; S.totals.dailyDone += dres.newly.length;
  // Déblocages : uniquement par le jeu
  var prog = skinStats(), unlocked = [];
  SKINS.forEach(function (sk) { if (S.unlocked.indexOf(sk.id) < 0 && Logic.skinProgress(sk, prog).done) { S.unlocked.push(sk.id); unlocked.push(sk); } });
  // Ajustement adaptatif léger (seulement si assez de boules vues)
  var seen = r.baubles + (r.missB || 0);
  if (reason !== 'quit' && seen >= 15) S.skill = Logic.adaptSkill(S.skill, r.baubles / seen);
  // Stats locales anonymes
  var md = S.metrics.days[today] || (S.metrics.days[today] = { g: 0, s: 0 });
  if (counted) md.g++; md.s += Math.round(dur);
  var keysD = Object.keys(S.metrics.days); if (keysD.length > 90) { keysD.sort(function (a, b) { return a - b; }).slice(0, keysD.length - 90).forEach(function (k) { delete S.metrics.days[k]; }); }
  sess.last = Date.now();
  save();
  lastResult = { st: st, prevBest: prevBest, isRecord: isRecord, newly: dres.newly, unlocked: unlocked, reason: reason, counted: counted, mode: mode, tree: r.baubles };
  el('btnPause').classList.add('hidden');
  if (reason === 'quit') { state = 'menu'; renderMenu(); showScreen('menu'); return; }
  state = 'end'; Snd.endJingle(isRecord); vib(isRecord ? [30, 40, 60] : 20);
  renderEnd(); showScreen('end'); el('end').scrollTop = 0;
}
function skinStats() { return { baubles: S.totals.baubles, dailyDone: S.totals.dailyDone, bestStreak: S.streak.best, bestScore: Math.max(S.best.zen.score, S.best.defi.score) }; }
var sess = { start: 0, last: 0, nextRemind: Infinity };

/* ============================================================
   7. INTERFACE (menus HTML)
   ============================================================ */
function el(id) { return document.getElementById(id); }
var SCREENS = ['menu', 'pause', 'end', 'settings'];
function showScreen(name) { SCREENS.forEach(function (s) { el(s).classList.toggle('hidden', s !== name); }); }
var toastT = 0;
function toast(msg) { var t = el('toast'); t.textContent = msg; t.classList.add('show'); root.clearTimeout(toastT); toastT = root.setTimeout(function () { t.classList.remove('show'); }, 2800); }
function pct(a, b) { return Math.max(0, Math.min(100, Math.round(a / b * 100))); }

function challengesHTML(daily) {
  return Logic.pickChallenges(daily.day).map(function (ch, i) {
    var v = Math.min(ch.target, Logic.challengeValue(ch, daily)), done = daily.done[i];
    return '<div class="ch' + (done ? ' done' : '') + '"><span class="t">' + (done ? '✓ ' : '') + ch.text + '</span><span>' + v + '/' + ch.target +
      '</span><div class="bar' + (done ? ' gold' : '') + '"><i style="width:' + pct(v, ch.target) + '%"></i></div></div>';
  }).join('');
}
function ensureDaily() { var d = Logic.dayNumber(); if (S.daily.day !== d) { S.daily = Logic.newDaily(d); save(); } }

function renderMenu() {
  ensureDaily();
  var st = S.streak, today = Logic.dayNumber();
  var shown = (st.last != null && today - st.last > 2) || (st.last != null && today - st.last === 2 && !st.grace) ? 0 : st.streak;   // affichage honnête d'une série déjà rompue
  el('mSeries').textContent = '❄️ Série : ' + shown + (shown > 1 ? ' jours' : ' jour') + (st.grace ? ' · 🛡️ jour de grâce' : '');
  el('mBest').textContent = '🏆 Record : ' + S.best[S.mode].score;
  el('modeZen').classList.toggle('on', S.mode === 'zen'); el('modeDefi').classList.toggle('on', S.mode === 'defi');
  el('mChallenges').innerHTML = challengesHTML(S.daily);
  var prog = skinStats(), hint = '';
  el('mSkins').innerHTML = SKINS.map(function (sk) {
    var p = Logic.skinProgress(sk, prog), open = S.unlocked.indexOf(sk.id) >= 0 || p.done;
    return '<button class="skin' + (S.skin === sk.id ? ' on' : '') + (open ? '' : ' locked') + '" data-id="' + sk.id + '" aria-label="' + sk.name + (open ? '' : ' (verrouillé)') + '">' +
      '<div class="sw" style="background:linear-gradient(135deg,' + sk.body + ',' + sk.dark + ')">' + (open ? '' : '🔒') + '</div>' + sk.name + (open ? '' : '<br>' + p.cur + '/' + p.need) + '</button>';
  }).join('');
  var cur = skinById(S.skin); hint = cur.name;
  el('mSkinHint').textContent = hint;
  var fc = el('friendCard');
  if (S.friend) { fc.hidden = false; fc.innerHTML = '🎯 <b>Défi d\'un ami</b> : ' + S.friend.score + ' pts en mode ' + MODES[S.friend.mode].label + ' <button class="btn-sec" id="btnFriendX" style="min-height:32px;padding:4px 10px;margin-left:6px" aria-label="Effacer le défi">✕</button>'; el('btnFriendX').onclick = function () { S.friend = null; save(); renderMenu(); }; }
  else fc.hidden = true;
}

function drawTree(cv, n) {
  var c = cv.getContext('2d'), w = cv.width, h = cv.height, r = Logic.rng(n * 31 + 5);
  c.clearRect(0, 0, w, h);
  var x = w / 2;
  c.fillStyle = '#5a3a1e'; c.fillRect(x - 14, h - 40, 28, 34);
  var tiers = [[40, 120, 112], [90, 190, 72], [150, 260, 30]];
  tiers.forEach(function (t, i) { var g = c.createLinearGradient(0, t[0], 0, t[1]); g.addColorStop(0, '#26a06a'); g.addColorStop(1, '#0c4a3c'); c.fillStyle = g; c.beginPath(); c.moveTo(x, t[0] - 20 + i * 4); c.lineTo(x + 40 + i * 42, t[1] + 28); c.lineTo(x - 40 - i * 42, t[1] + 28); c.closePath(); c.fill(); });
  c.fillStyle = '#ffe27a'; starPath(c, x, 22, 17, 7.5); c.fill();
  var shown = Math.min(n, 40);
  for (var i = 0; i < shown; i++) {                      // une boule par boule attrapée (max 40)
    var fy = 50 + r() * 245, half = (fy - 36) * 0.42 + 6, bx = x + (r() * 2 - 1) * half * 0.85;
    var col = BAUBLE_COLORS[i % 5]; var g2 = c.createRadialGradient(bx - 2, fy - 2, 1, bx, fy, 8);
    g2.addColorStop(0, '#fff'); g2.addColorStop(0.3, col[0]); g2.addColorStop(1, col[1]); c.fillStyle = g2; c.beginPath(); c.arc(bx, fy, 8, 0, 7); c.fill();
  }
}

function renderEnd() {
  var L = lastResult, st = L.st, mode = L.mode, i;
  el('eTitle').textContent = L.isRecord ? '🏆 Nouveau record !' : (L.reason === 'lives' ? 'Plus de vies…' : 'Bravo !');
  // Score qui monte rapidement
  var target = st.score, t0 = performance.now(), box = el('eScore');
  (function tick(now) { var f = Math.min(1, (now - t0) / 600); box.textContent = Math.round(target * (1 - Math.pow(1 - f, 3))); if (f < 1 && state === 'end') root.requestAnimationFrame(tick); })(t0);
  var rec = el('eRecord'), near = el('eNear'), lines = [];
  if (L.isRecord) rec.textContent = L.prevBest > 0 ? '+' + (st.score - L.prevBest) + ' points par rapport à ton ancien record (' + L.prevBest + ')' : 'Premier score enregistré !';
  else rec.textContent = '';
  // Quasi-réussite : ce qui a manqué, exprimé en chiffres concrets (jamais de hasard : tout vient de l'habileté)
  if (!L.isRecord && L.prevBest > 0) {
    var gap = L.prevBest - st.score;
    lines.push(gap === 0 ? 'Égalité avec ton record ! Un seul point de plus…' : 'Plus que ' + gap + ' point' + (gap > 1 ? 's' : '') + ' pour battre ton record (' + L.prevBest + ') !');
    var why = []; if (st.missed) why.push(st.missed + ' objet' + (st.missed > 1 ? 's' : '') + ' tombé' + (st.missed > 1 ? 's' : '') + ' dans la neige'); if (st.hits) why.push(st.hits + ' charbon' + (st.hits > 1 ? 's' : '') + ' touché' + (st.hits > 1 ? 's' : ''));
    if (why.length) lines.push('À améliorer : ' + why.join(' · '));
  }
  if (L.reason === 'lives') lines.push('Astuce : le mode Zen n\'a pas de limite de vies.');
  near.innerHTML = lines.join('<br>');
  drawTree(el('eTree'), L.tree);
  el('eTreeCap').textContent = L.tree + ' boule' + (L.tree > 1 ? 's' : '') + ' accrochée' + (L.tree > 1 ? 's' : '') + ' à ton sapin';
  // Défis du jour (barres) + presque-réussis
  el('eChallenges').innerHTML = challengesHTML(S.daily);
  var closest = null;
  Logic.pickChallenges(S.daily.day).forEach(function (ch, k) { if (S.daily.done[k]) return; var v = Logic.challengeValue(ch, S.daily), rem = ch.target - v; if (rem > 0 && rem / ch.target <= 0.35 && (!closest || rem / ch.target < closest.f)) closest = { f: rem / ch.target, rem: rem, text: ch.text }; });
  if (closest) el('eChallenges').insertAdjacentHTML('beforeend', '<div class="small">Presque ! Plus que ' + closest.rem + ' pour « ' + closest.text + ' ».</div>');
  if (L.newly.length) { Snd.bell(SCALE[7], 0.15, 0.9); el('eChallenges').insertAdjacentHTML('beforeend', '<div class="small" style="color:#ffe08a">🎉 Défi réussi !</div>'); }
  // Déblocage
  var u = el('eUnlock');
  if (L.unlocked.length) {
    u.innerHTML = '<h2>🎁 Débloqué !</h2>' + L.unlocked.map(function (sk) { return '<div class="gift-row"><b>' + sk.name + '</b> <button class="btn-sec equip" data-id="' + sk.id + '">Équiper</button></div>'; }).join('');
    u.querySelectorAll('.equip').forEach(function (b) { b.onclick = function () { S.skin = b.dataset.id; save(); b.textContent = '✓ Équipé'; Snd.click(); }; });
  } else {
    var prog = skinStats(), nxt = null;
    SKINS.forEach(function (sk) { if (S.unlocked.indexOf(sk.id) < 0) { var p = Logic.skinProgress(sk, prog), f = p.cur / p.need; if (!nxt || f > nxt.f) nxt = { f: f, sk: sk, p: p }; } });
    u.innerHTML = nxt ? '<h2>Prochain déblocage</h2><div class="ch"><span class="t">' + nxt.sk.name + ' — ' + nxt.sk.req.text + '</span><span>' + nxt.p.cur + '/' + nxt.p.need + '</span><div class="bar gold"><i style="width:' + pct(nxt.p.cur, nxt.p.need) + '%"></i></div></div>' : '<h2>Toutes les apparences sont débloquées ✨</h2>';
  }
  // Historique des 7 dernières parties (progression visible)
  var h = S.hist[mode], mx = Math.max.apply(null, h.concat([1]));
  el('eHist').innerHTML = h.map(function (v, k) { return '<i class="' + (k === h.length - 1 ? 'cur' : '') + '" style="height:' + Math.max(6, Math.round(v / mx * 44)) + 'px" title="' + v + '"></i>'; }).join('');
  el('eHistCap').textContent = h.length > 1 ? 'Dernière : ' + h[h.length - 1] + ' · meilleure : ' + S.best[mode].score : '';
  // Défi ami
  var fr = el('eFriend');
  if (S.friend && S.friend.mode === mode) { fr.hidden = false; var diff = st.score - S.friend.score; fr.innerHTML = '🎯 Défi ami (' + S.friend.score + ') : ' + (diff > 0 ? '<b>tu l\'as battu de ' + diff + ' points !</b> 🎉' : (diff === 0 ? 'égalité parfaite !' : 'il te manque <b>' + (-diff) + '</b> points.')); }
  else fr.hidden = true;
  // Rappel « Pause ? » : doux, ignorable, jamais bloquant
  el('eBreak').classList.toggle('hidden', !(Date.now() >= sess.nextRemind));
}

function share() {
  if (!lastResult) return;
  var code = Logic.makeCode(lastResult.mode, lastResult.st.score);
  var url = root.location.origin + root.location.pathname + '?d=' + code;
  var text = 'J\'ai fait ' + lastResult.st.score + ' points au Traîneau Étoilé 🎅 Peux-tu faire mieux ? Code : ' + code;
  if (navigator.share) { navigator.share({ title: 'Traîneau Étoilé', text: text, url: url }).catch(function () {}); return; }
  var full = text + ' ' + url;
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(full).then(function () { toast('Lien copié ! Colle-le dans un message.'); }, function () { toast('Code : ' + code); });
  else toast('Code : ' + code);
}
function applyFriendCode(str, silent) {
  var p = Logic.parseCode(str);
  if (!p) { if (!silent) toast('Code non reconnu. Vérifie les caractères.'); return false; }
  S.friend = { code: p.code, mode: p.mode, score: p.score }; save(); renderMenu();
  toast('Défi reçu : bats ' + p.score + ' points en mode ' + MODES[p.mode].label + ' !'); return true;
}
function exportStats() {
  var days = Object.keys(S.metrics.days).map(Number).sort(function (a, b) { return a - b; }), inst = S.metrics.install;
  var played = days.map(function (d) { return d - inst; });
  var g = 0, s = 0; days.forEach(function (d) { g += S.metrics.days[d].g; s += S.metrics.days[d].s; });
  var out = { version: 1, joursJoues_depuisInstall: played, parties: g, dureeMoyenneSec: g ? Math.round(s / g) : 0,
              J1: played.indexOf(1) >= 0, J7: played.indexOf(7) >= 0, serieMax: S.streak.best, niveauAdaptatif: S.skill };
  var txt = JSON.stringify(out);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { toast('Statistiques copiées (rien n\'a été envoyé).'); }, function () { toast(txt); });
  else toast(txt);
}

function bindUI() {
  function tap(id, fn) { el(id).addEventListener('click', function () { Snd.init(); Snd.resume(); fn(); }); }
  tap('btnPlay', startRun);
  tap('btnReplay', startRun);                            // rejouer en 1 tap, aucun écran intermédiaire
  tap('btnBreakOk', function () { sess.nextRemind = Date.now() + 20 * 60000; el('eBreak').classList.add('hidden'); });
  tap('btnMenu', function () { state = 'menu'; renderMenu(); showScreen('menu'); });
  tap('btnShare', share);
  tap('btnPause', pauseRun); tap('btnResume', resumeRun);
  tap('btnQuit', function () { endRun('quit'); toast('Partie quittée : ton score et tes progrès sont gardés.'); });
  tap('btnSoundP', function () { S.opts.sound = !S.opts.sound; save(); el('btnSoundP').textContent = S.opts.sound ? '🔊' : '🔇'; });
  tap('btnSettings', function () { el('optSound').checked = S.opts.sound; el('optVibe').checked = S.opts.vibrate; showScreen('settings'); });
  tap('btnSetClose', function () { renderMenu(); showScreen(state === 'end' ? 'end' : 'menu'); });
  tap('btnFriendOk', function () { if (applyFriendCode(el('friendInput').value)) el('friendInput').value = ''; });
  tap('btnExport', exportStats);
  tap('btnReset', function () { if (root.confirm('Effacer tous tes scores, défis et déblocages ?')) { S = defaultSave(); save(); renderMenu(); toast('Données effacées.'); } });
  el('optSound').addEventListener('change', function (e) { S.opts.sound = e.target.checked; save(); });
  el('optVibe').addEventListener('change', function (e) { S.opts.vibrate = e.target.checked; save(); if (e.target.checked) vib(20); });
  el('modeZen').addEventListener('click', function () { S.mode = 'zen'; save(); Snd.init(); Snd.click(); renderMenu(); });
  el('modeDefi').addEventListener('click', function () { S.mode = 'defi'; save(); Snd.init(); Snd.click(); renderMenu(); });
  el('mSkins').addEventListener('click', function (e) {
    var b = e.target.closest('.skin'); if (!b) return;
    var sk = skinById(b.dataset.id), p = Logic.skinProgress(sk, skinStats());
    if (S.unlocked.indexOf(sk.id) >= 0 || p.done) { if (S.unlocked.indexOf(sk.id) < 0) S.unlocked.push(sk.id); S.skin = sk.id; save(); Snd.init(); Snd.click(); renderMenu(); }
    else toast('À débloquer : ' + sk.req.text + ' (' + p.cur + '/' + p.need + ')');
  });
  // Mise en pause automatique si l'app passe en arrière-plan ; sauvegarde si la page est fermée
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (state === 'play') pauseRun(); Snd.suspend(); } else if (state !== 'pause') Snd.resume(); });
  root.addEventListener('pagehide', function () { if (state === 'play' || state === 'pause') endRun('quit'); });
  root.addEventListener('resize', function () { resize(); });
}

/* ============================================================
   8. DÉMARRAGE
   ============================================================ */
function init() {
  buildSprites(); resize(); bindUI();
  // Lien de défi (?d=CODE) : on le range puis on nettoie l'adresse
  var m = /[?&]d=([A-Za-z0-9-]+)/.exec(root.location.search);
  if (m) { applyFriendCode(m[1], true); try { root.history.replaceState(null, '', root.location.pathname); } catch (e) {} }
  renderMenu(); showScreen('menu');
  root.requestAnimationFrame(frame);
  if ('serviceWorker' in navigator) root.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  if (debug) root.__noel = { get run() { return run; }, get state() { return state; }, sleigh: sleigh, sleighY: sleighY, endRun: endRun, S: function () { return S; }, set speed(v) { timeScale = v; }, catchHalf: catchHalf, W: W };
}
init();

})(typeof window !== 'undefined' ? window : globalThis);
