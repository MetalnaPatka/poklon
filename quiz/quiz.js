'use strict';
// Slagalica: a menu of quiz games. The same file runs on the website (index.html) and inside the app (QuizScreen.java).
// The questions are in data.js, the word list is reci.bin (see README.md here).
// quiz.start(box, host): host = { connected(), send(bytes), takeOver(), skocko(), exit(), buzz(), words() -> Promise<ArrayBuffer> }
const quiz = (() => {
  const G = [        // id, name, what it is, colour, 8x8 icon
    ['slagalica', 'Slagalica', 'Najduža reč od 12 slova', '#ffb13d', ['.######.', '#......#', '#..##..#', '#.#..#.#', '#.####.#', '#.#..#.#', '#......#', '.######.']],
    ['broj', 'Moj broj', 'Izračunaj zadati broj', '#6ea8ff', ['..#..#..', '..#..#..', '########', '..#..#..', '..#..#..', '########', '..#..#..', '..#..#..']],
    ['skocko', 'Skočko', 'Pogodi skriveni niz', '#45d6e8', ['..###...', '..###...', '#..#..#.', '.#####..', '...#....', '..#.#...', '.#...#..', '........']],
    ['spojnice', 'Spojnice', 'Spoji parove', '#5fe08a', ['##....##', '###..###', '..#..#..', '...##...', '...##...', '..#..#..', '###..###', '##....##']],
    ['znanje', 'Ko zna zna', 'Deset pitanja', '#ff7a90', ['..####..', '.##..##.', '.....##.', '....##..', '...##...', '...##...', '........', '...##...']],
    ['asocijacije', 'Asocijacije', 'Četiri kolone, jedno rešenje', '#b58cff', ['##.##.##', '##.##.##', '........', '##.##.##', '##.##.##', '........', '...##...', '...##...']],
    ['korak', 'Korak po korak', 'Sedam tragova do pojma', '#ff2e57', ['......##', '......##', '....####', '....####', '..######', '..######', '########', '########']]
  ];
  let box, host, game = null, wordData = null;

  // --------------------------------------------------------------- helpers
  const store = {
    get(k, d) { try { const v = localStorage.getItem('quiz.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('quiz.' + k, JSON.stringify(v)); } catch (e) { } }
  };
  const rnd = n => Math.floor(Math.random() * n);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // Takes n things from a list, and none again before all have had their turn.
  function pick(name, list, n) {
    let seen = store.get('seen.' + name, []).filter(i => i < list.length);
    const out = [];
    while (out.length < Math.min(n, list.length)) {
      let left = list.map((x, i) => i).filter(i => !seen.includes(i) && !out.includes(i));
      if (!left.length) { seen = []; continue; }
      const i = left[rnd(left.length)];
      out.push(i);
      seen.push(i);
    }
    store.set('seen.' + name, seen);
    return out.map(i => list[i]);
  }
  function el(tag, cls, text, click) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (click) e.onclick = click;
    return e;
  }
  const svg = (art, color) => `<svg viewBox="0 0 8 8" fill="${color}" aria-hidden="true">${art.map((l, y) => [...l].map((c, x) =>
    c === '#' ? `<rect x="${x + .09}" y="${y + .09}" width=".82" height=".82" rx=".25"/>` : '').join('')).join('')}</svg>`;

  // Answers are compared without accents, spaces and case; Cyrillic counts too, and one slip in a longer word.
  const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'dj', е: 'e', ж: 'z', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n',
    њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c', џ: 'dz', ш: 's' };
  const LAT = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'dj' };
  const norm = s => [...s.toLowerCase()].map(c => CYR[c] || LAT[c] || c).join('').replace(/[^a-z0-9]/g, '');
  function near(a, b) {
    if (a === b) return true;
    if (b.length < 6 || Math.abs(a.length - b.length) > 1 || /\d/.test(b)) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  const same = (guess, answer) => { const g = norm(guess); return g !== '' && answer.split('|').some(a => near(g, norm(a))); };
  const shown = answer => answer.split('|')[0];

  // ------------------------------------------------- the matrix and the clock
  let clock = null;                      // { end, total, over, tick }
  let lastText = '';
  let waiting = 0, lastSent = 0;
  function matrix(text, sign) {          // see Quiz.h: sign 1 = right, 2 = wrong, 3 = won
    lastText = text = String(text).slice(0, 4);
    clearTimeout(waiting);
    const early = 150 - (Date.now() - lastSent);
    if (!sign && early > 0) { waiting = setTimeout(() => { if (game) matrix(text); }, early); return; }     // fast taps: only the last one
    if (!host.connected()) return;
    lastSent = Date.now();
    const left = clock ? Math.max(0, Math.ceil((clock.end - Date.now()) / 1000)) : 0, total = clock ? clock.total : 0;
    const d = [...text.padEnd(4).split('').map(c => c.charCodeAt(0)), left >> 7, left & 127, total >> 7, total & 127, sign || 0].map(v => v | 0x80);
    host.send([...new Array(12).fill(0), 87, ...d, (d.reduce((a, v) => a + v, 0) & 0xFF) | 0x80, 10]);
  }
  function startClock(seconds, over) {
    stopClock();
    clock = { end: Date.now() + seconds * 1000, total: seconds, over, tick: setInterval(tick, 200) };
    tick();
  }
  function stopClock() {
    if (clock) clearInterval(clock.tick);
    clock = null;
    const b = box.querySelector('.qBar');
    if (b) b.style.visibility = 'hidden';
  }
  function tick() {
    if (!clock) return;
    const left = Math.max(0, clock.end - Date.now()), b = box.querySelector('.qBar');
    if (b) {
      b.style.visibility = '';
      b.firstChild.style.width = left / clock.total / 10 + '%';
      b.classList.toggle('hurry', left < 10000);
      b.lastChild.textContent = Math.ceil(left / 1000);
    }
    if (left <= 0) { const over = clock.over; stopClock(); over(); }
  }

  // --------------------------------------------------------------- screens
  let later = [];                        // timers of this game; all stop when it is left
  const after = (ms, f) => later.push(setTimeout(f, ms));
  function clear() {
    later.forEach(clearTimeout);
    later = [];
    stopClock();
    document.onkeydown = null;
  }
  const best = id => store.get('best.' + id, 0);

  function menu() {
    clear();
    if (game && host.connected()) host.send([48]);        // '0': the matrix goes dark
    game = null;
    box.textContent = '';
    const top = el('div', 'top');
    top.append(el('button', 'back', '‹ Nazad', () => host.exit()), el('div', 'qTitle', 'Slagalica'));
    const list = el('div', 'qMenu');
    for (const [id, name, about, color, art] of G) {
      const b = el('button', '', undefined, () => play(id));
      b.innerHTML = svg(art, color);
      const t = el('span');
      t.append(el('b', '', name), el('small', '', about));
      b.append(t);
      if (id !== 'skocko') b.append(el('em', '', best(id) ? 'Rekord ' + best(id) : ''));
      list.append(b);
    }
    box.append(top, list);
    window.scrollTo(0, 0);
  }

  function play(id) {
    host.buzz();
    if (id === 'skocko') { host.skocko(); return; }
    clear();
    host.takeOver();
    game = { id, score: 0 };
    box.textContent = '';
    const top = el('div', 'top');
    top.append(el('button', 'back', '‹ Nazad', menu), el('div', 'qTitle', G.find(g => g[0] === id)[1]));
    const line = el('div', 'qLine'), bar = el('div', 'qBar');
    bar.append(el('i'), el('span'));
    bar.style.visibility = 'hidden';
    game.points = el('b', '', '0');
    line.append(bar, game.points);
    game.body = el('div', 'qBody');
    box.append(top, line, game.body);
    window.scrollTo(0, 0);
    GAMES[id]();
  }
  function add(n) { game.score += n; game.points.textContent = game.score; }
  const body = (...things) => { game.body.textContent = ''; game.body.append(...things); };
  const msg = text => { const m = el('div', 'qMsg', text); m.setAttribute('aria-live', 'polite'); return m; };

  // The end of a game: points, record, once more.
  function finish(...extra) {
    clear();
    const id = game.id, record = game.score > best(id);
    if (record) store.set('best.' + id, game.score);
    const h = el('div', 'qEnd');
    h.append(el('small', '', record ? 'Novi rekord!' : 'Rezultat'), el('b', '', game.score), el('small', '', 'Rekord: ' + best(id)));
    const row = el('div', 'row');
    row.append(el('button', 'qBig soft', 'Igre', menu), el('button', 'qBig', 'Igraj ponovo', () => play(id)));
    body(h, ...extra, row);
    matrix(Math.max(0, game.score), record || game.score > 0 ? 3 : 0);
    window.scrollTo(0, 0);
  }

  // A text field with a button; f gets what was typed.
  function answerField(hint, f) {
    const form = el('form', 'qAsk'), input = el('input');
    input.placeholder = hint;
    input.setAttribute('aria-label', hint);
    for (const a of ['autocomplete', 'autocorrect', 'autocapitalize']) input.setAttribute(a, 'off');
    input.spellcheck = false;
    input.enterKeyHint = 'send';
    form.append(input, el('button', '', 'Pogodi'));
    form.onsubmit = e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      input.value = '';
      host.buzz();
      f(v);
    };
    form.input = input;
    return form;
  }

  // ------------------------------------------------------ Slagalica: words
  const ALPHABET = 'abcčćdxđefghijklqmnwoprsštuvzž';      // in the word list lj = q, nj = w, dž = x
  const TILE = { q: 'LJ', w: 'NJ', x: 'DŽ' };
  const tile = c => TILE[c] || c.toUpperCase();
  const LETTER_BAG = 'aaaaaaaaaaaeeeeeeeeeiiiiiiiiioooooooooouuuu', CONSONANT_BAG = 'bbccčćdddddxđfgghhjjjjkkkkklllllqmmmmmnnnnnnnnwpppprrrrrrrssssssšštttttttvvvvvzzž';
  function loadWords() {
    if (wordData) return Promise.resolve();
    return host.words().then(b => { wordData = new Uint32Array(b); });
  }
  // Every edge: letter (5 bits), last of its group (1), a word ends here (2: 1 = yes, 2 = and it is a common one), where it leads (24)
  function step(at, letter) {
    for (let i = at; i; i++) {
      const e = wordData[i];
      if ((e & 31) === letter) return e;
      if (e >> 5 & 1) return 0;
    }
    return 0;
  }
  const joined = w => w.replace(/dž/g, 'x').replace(/lj/g, 'q').replace(/nj/g, 'w');
  function isWord(w) {
    let at = 1, e = 0;
    for (const c of joined(w)) {
      e = at ? step(at, ALPHABET.indexOf(c)) : 0;
      if (!e) return false;
      at = e >>> 8;
    }
    return (e >> 6 & 3) > 0;
  }
  function longestWord(letters) {
    const have = {};
    for (const c of letters) have[c] = (have[c] || 0) + 1;
    let top = '';
    const PAIR = { q: ['l', 'j'], w: ['n', 'j'], x: ['d', 'ž'] };
    (function walk(at, word) {
      for (let i = at; i; i++) {
        const e = wordData[i], c = ALPHABET[e & 31], ways = [];
        if (have[c]) ways.push([c]);
        else if (PAIR[c] && have[PAIR[c][0]] && have[PAIR[c][1]]) ways.push(PAIR[c]);
        for (const use of ways) {
          use.forEach(u => have[u]--);
          const w = word + c;
          if ((e >> 6 & 3) === 2 && w.length > top.length) top = w;
          if (e >>> 8) walk(e >>> 8, w);
          use.forEach(u => have[u]++);
        }
        if (e >> 5 & 1) break;
      }
    })(1, '');
    return top;
  }
  const pretty = w => [...w].map(tile).join('');
  const ONE = { č: 'c', ć: 'q', š: 's', ž: 'z', đ: 'd' };       // letters as Quiz.h knows them
  const forMatrix = c => c === 'q' ? 'LJ' : c === 'w' ? 'NJ' : c === 'x' ? 'Dz' : ONE[c] || c.toUpperCase();

  function wordGame() {
    let round = 0;
    const ROUNDS = 3;
    body(msg('Učitavam rečnik…'));
    const me = game;
    loadWords().then(() => { if (game === me) next(); }, () => {
      if (game !== me) return;
      body(msg('Rečnik nije učitan. Proveri internet pa probaj ponovo.'), el('button', 'qBig', 'Probaj ponovo', () => play('slagalica')));
    });

    function next() {
      if (round++ === ROUNDS) { finish(); return; }
      let letters;
      do {
        const v = 4 + rnd(3);
        letters = [];
        for (let i = 0; i < 12; i++) { const bag = i < v ? LETTER_BAG : CONSONANT_BAG; letters.push(bag[rnd(bag.length)]); }
      } while (longestWord(letters).length < 7);
      shuffle(letters);
      const word = el('div', 'qWord'), tiles = el('div', 'qTiles'), info = msg(`Krug ${round} od ${ROUNDS}. Svako slovo je jedan poen.`);
      const buttons = letters.map((c, i) => { const b = el('button', '', '', () => use(i)); b.disabled = true; tiles.append(b); return b; });
      const row = el('div', 'row'), undo = el('button', 'qBig soft', 'Obriši', back), ok = el('button', 'qBig', 'Potvrdi', confirm);
      row.append(undo, ok);
      ok.disabled = true;
      body(info, word, tiles, row);
      let used = [], open = false, shownCount = 0;
      const text = () => used.map(i => letters[i]).join('');
      (function reveal() {                                   // the letters come one by one, also on the matrix
        if (shownCount < 12) {
          buttons[shownCount].textContent = tile(letters[shownCount]);
          matrix(forMatrix(letters[shownCount]));
          shownCount++;
          after(280, reveal);
          return;
        }
        open = true;
        startClock(75, () => done(true));
        matrix(0);
        draw();
      })();
      function draw() {
        word.textContent = '';
        used.forEach(i => word.append(el('span', '', tile(letters[i]))));
        buttons.forEach((b, i) => { b.disabled = !open || used.includes(i); });
        ok.disabled = !open || used.length < 2;
        if (open) matrix(joined(text()).length);
      }
      function use(i) { if (!open || used.includes(i)) return; host.buzz(); used.push(i); draw(); }
      function back() { if (!open) return; used.pop(); draw(); }
      document.onkeydown = e => {
        if (!open) return;
        if (e.key === 'Backspace') { e.preventDefault(); back(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (!ok.disabled) confirm(); }
        else { const i = letters.findIndex((c, k) => c === e.key.toLowerCase() && !used.includes(k)); if (i >= 0) use(i); }
      };
      function confirm() {
        host.buzz();
        if (isWord(text())) { done(false); return; }
        info.textContent = `Reč ${pretty(joined(text()))} nije u rečniku. Probaj drugu.`;
        matrix(joined(text()).length, 2);
      }
      function done(late) {
        open = false;
        const w = joined(text()), good = w.length > 1 && isWord(w), n = good ? w.length : 0;
        stopClock();
        if (good) add(n);
        const mine = longestWord(letters);
        draw();
        info.textContent = (late ? 'Vreme je isteklo. ' : '') + (good ? `${pretty(w)}: +${n}. ` : 'Nema poena. ') +
          (mine.length > n ? `Najduža koju znam: ${pretty(mine)} (${mine.length}).` : 'Bolje ni ja ne znam!');
        matrix(n, good ? 1 : 2);
        row.textContent = '';
        row.append(el('button', 'qBig', round === ROUNDS ? 'Kraj' : 'Sledeći krug', next));
      }
    }
  }

  // -------------------------------------------------------------- Moj broj
  const SIGN = { '+': '+', '-': '−', '*': '×', '/': '÷' };
  // Value of a list of numbers, operators and brackets, or null if it is unfinished or does not divide evenly.
  function value(tokens) {
    let i = 0, bad = false;
    function sum() { let v = product(); while (!bad && (tokens[i] === '+' || tokens[i] === '-')) { const o = tokens[i++], w = product(); v = o === '+' ? v + w : v - w; } return v; }
    function product() {
      let v = one();
      while (!bad && (tokens[i] === '*' || tokens[i] === '/')) {
        const o = tokens[i++], w = one();
        if (o === '*') v *= w; else if (w === 0 || v % w) bad = true; else v /= w;
      }
      return v;
    }
    function one() {
      const t = tokens[i++];
      if (typeof t === 'number') return t;
      if (t === '(') { const v = sum(); if (tokens[i++] !== ')') bad = true; return v; }
      bad = true;
      return 0;
    }
    if (!tokens.length) return null;
    const v = sum();
    return bad || i !== tokens.length ? null : v;
  }
  // The nearest result the six numbers can give, with one way to get there.
  function solve(numbers, target) {
    let top = { off: Infinity, text: '', v: 0 };
    const until = Date.now() + 2500;
    const P = { '+': 1, '-': 1, '*': 2, '/': 2 };
    const wrap = (a, o, right) => a.p && (P[a.p] < P[o] || (right && P[a.p] === P[o] && (o === '-' || o === '/' || a.p === '/'))) ? `(${a.t})` : a.t;
    const make = (a, o, b, v) => ({ v, p: o, t: `${wrap(a, o)} ${SIGN[o]} ${wrap(b, o, true)}` });
    (function go(list) {
      for (const x of list) { const off = Math.abs(x.v - target); if (off < top.off) top = { off, text: x.t, v: x.v }; }
      if (!top.off || list.length < 2 || Date.now() > until) return;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const rest = list.filter((x, k) => k !== i && k !== j);
        const [a, b] = list[i].v >= list[j].v ? [list[i], list[j]] : [list[j], list[i]];
        const tries = [make(a, '+', b, a.v + b.v)];
        if (b.v > 1) { tries.push(make(a, '*', b, a.v * b.v)); if (a.v % b.v === 0) tries.push(make(a, '/', b, a.v / b.v)); }
        if (a.v > b.v) tries.push(make(a, '-', b, a.v - b.v));
        for (const t of tries) { go([...rest, t]); if (!top.off) return; }
      }
    })(numbers.map(v => ({ v, t: String(v), p: '' })));
    return top;
  }

  function numberGame() {
    let round = 0;
    const ROUNDS = 3;
    next();
    function next() {
      if (round++ === ROUNDS) { finish(); return; }
      const target = 100 + rnd(900);
      const numbers = [1 + rnd(9), 1 + rnd(9), 1 + rnd(9), 1 + rnd(9), [10, 15, 20][rnd(3)], [25, 50, 75, 100][rnd(4)]];
      const info = msg(`Krug ${round} od ${ROUNDS}. Tačno: 10 poena, do 5 pored: 5, do 10 pored: 2.`);
      const goal = el('div', 'qGoal', '…'), line = el('div', 'qSum'), nums = el('div', 'qNums'), ops = el('div', 'qOps'), row = el('div', 'row');
      let parts = [], open = false;                          // numbers as their index + 100, signs as text
      const nb = numbers.map((v, i) => { const b = el('button', '', v, () => put(100 + i)); nums.append(b); return b; });
      for (const o of ['+', '-', '*', '/', '(', ')']) ops.append(el('button', '', SIGN[o] || o, () => put(o)));
      row.append(el('button', 'qBig soft', 'Obriši', () => { if (open) { parts.pop(); draw(); } }), el('button', 'qBig', 'Potvrdi', () => { if (open) done(false); }));
      body(info, goal, line, nums, ops, row);
      let spin = 0;
      nb.forEach(b => { b.disabled = true; });
      (function roll() {
        if (spin++ < 6) { const r = 100 + rnd(900); goal.textContent = r; if (spin % 2) matrix(r); after(200, roll); return; }
        goal.textContent = target;
        open = true;
        startClock(90, () => done(true));
        matrix(target);
        draw();
      })();
      const tokens = () => parts.map(p => typeof p === 'number' ? numbers[p - 100] : p);
      function put(p) {
        if (!open || (typeof p === 'number' && parts.includes(p))) return;
        const last = parts[parts.length - 1], afterValue = typeof last === 'number' || last === ')';
        const depth = parts.reduce((d, x) => d + (x === '(') - (x === ')'), 0);
        if (typeof p === 'number' || p === '(' ? afterValue : !afterValue || (p === ')' && !depth)) return;       // doesn't fit here
        host.buzz();
        parts.push(p);
        draw();
      }
      function draw() {
        const v = value(tokens());
        line.textContent = '';
        line.append(el('span', '', tokens().map(t => SIGN[t] || t).join(' ') || 'Dodirni brojeve i znake'), el('b', '', v === null ? '' : '= ' + v));
        nb.forEach((b, i) => { b.disabled = !open || parts.includes(100 + i); });
      }
      function done(late) {
        const v = value(tokens());
        if (v === null && !late) { info.textContent = 'Račun nije završen, ili deljenje nije bez ostatka.'; return; }
        open = false;
        stopClock();
        draw();
        const off = v === null ? Infinity : Math.abs(v - target), n = off === 0 ? 10 : off <= 5 ? 5 : off <= 10 ? 2 : 0;
        add(n);
        matrix(v === null || v < 0 || v > 9999 ? 0 : v, n ? 1 : 2);
        info.textContent = (late ? 'Vreme je isteklo. ' : '') + (off === 0 ? 'Tačno! +10' : v === null ? 'Nema rezultata.' : `Pored za ${off}. ` + (n ? '+' + n : 'Nema poena.'));
        row.textContent = '';
        row.append(el('button', 'qBig', round === ROUNDS ? 'Kraj' : 'Sledeći krug', next));
        if (off) after(30, () => { const s = solve(numbers, target); info.textContent += ` Moje rešenje: ${s.text} = ${s.v}`; });
      }
    }
  }

  // -------------------------------------------------------------- Spojnice
  function pairsGame() {
    const sets = pick('spojnice', QUIZ_DATA.spojnice, 2);
    let round = 0;
    next();
    function next() {
      if (round === sets.length) { finish(); return; }
      const [title, ...lines] = sets[round++], pairs = shuffle(lines.map(l => l.split('='))), right = shuffle(pairs.map((p, i) => i));
      const info = msg(title), grid = el('div', 'qPairs'), n = pairs.length;
      const L = pairs.map(p => el('div', '', p[0])), R = right.map(i => el('button', '', pairs[i][1], () => choose(i)));
      for (let i = 0; i < n; i++) grid.append(L[i], R[i]);
      const row = el('div', 'row');
      body(info, grid, row);
      let at = 0, hits = 0, over = false;
      const taken = new Set();
      startClock(90, () => end(true));
      matrix(0);
      mark();
      function mark() { L.forEach((e, i) => e.classList.toggle('now', !over && i === at)); }
      function choose(i) {
        if (over || taken.has(i)) return;
        host.buzz();
        const good = i === at || pairs[i][1] === pairs[at][1];
        if (good) { hits++; add(2); taken.add(i); L[at].classList.add('good'); R[right.indexOf(i)].classList.add('good'); }
        else L[at].classList.add('bad');
        at++;
        matrix(hits, good ? 1 : 2);
        if (at === n) end(false); else mark();
      }
      function end(late) {
        over = true;
        stopClock();
        mark();
        // the right column moves next to its pairs, so the answers can be read
        pairs.forEach((p, i) => { const b = R[right.indexOf(i)]; if (!b.classList.contains('good')) b.classList.add('miss'); grid.append(L[i], b); });
        info.textContent = (late ? 'Vreme je isteklo. ' : '') + `Spojeno ${hits} od ${n}. Ovo su tačni parovi:`;
        row.append(el('button', 'qBig', round === sets.length ? 'Kraj' : 'Sledeće spojnice', next));
      }
    }
  }

  // ------------------------------------------------------------ Ko zna zna
  function knowledgeGame() {
    const list = pick('znanje', QUIZ_DATA.znanje, 10);
    let at = 0;
    next();
    function next() {
      if (at === list.length) { finish(); return; }
      const [q, right, ...wrong] = list[at++].split('|');
      const info = msg(`Pitanje ${at} od ${list.length}. Tačno +10, netačno −5, preskočeno 0.`), ask = el('div', 'qQuestion', q), box4 = el('div', 'qChoices');
      let open = true;
      const bs = shuffle([right, ...wrong]).map(a => { const b = el('button', '', a, () => done(b, a)); box4.append(b); return b; });
      const skip = el('button', 'qBig soft', 'Dalje', () => done(null, null));
      body(info, ask, box4, skip);
      startClock(20, () => done(null, null));
      matrix(at);
      function done(b, a) {
        if (!open) return;
        open = false;
        host.buzz();
        stopClock();
        const good = a === right;
        bs.forEach(x => { if (x.textContent === right) x.classList.add('good'); });
        if (b && !good) b.classList.add('bad');
        if (b) add(good ? 10 : -5);
        matrix(at, b ? good ? 1 : 2 : 0);
        info.textContent = b ? good ? 'Tačno! +10' : 'Netačno. −5' : 'Tačan odgovor je označen.';
        skip.textContent = at === list.length ? 'Kraj' : 'Sledeće pitanje';
        skip.classList.remove('soft');
        skip.onclick = next;
      }
    }
  }

  // ----------------------------------------------------------- Asocijacije
  function associationGame() {
    const [final, ...cols] = pick('asocijacije', QUIZ_DATA.asocijacije, 1)[0];
    const info = msg('Otvori polje, pa pogodi kolonu ili konačno rešenje.'), grid = el('div', 'qCols');
    const opened = cols.map(() => [false, false, false, false]), solved = [false, false, false, false];
    let over = false, may = false, aim = -1;                 // aim: 0-3 a column, 4 the final answer
    const fields = [], heads = [];
    cols.forEach(([answer, ...words], c) => {
      const d = el('div');
      fields.push(words.map((w, i) => { const b = el('button', '', 'ABCD'[c] + (i + 1), () => open(c, i)); d.append(b); return b; }));
      const h = el('button', 'qHead', 'Kolona ' + 'ABCD'[c], () => take(c));
      d.append(h);
      heads.push(h);
      grid.append(d);
    });
    const last = el('button', 'qHead qFinal', 'Konačno rešenje', () => take(4));
    heads.push(last);
    const ask = answerField('', guess), giveUp = el('button', 'qBig soft', 'Odustani', () => end(false, false));
    ask.hidden = true;
    body(info, grid, last, ask, giveUp);
    startClock(240, () => end(false, true));
    matrix(0);
    const allOpen = () => opened.every((o, c) => solved[c] || o.every(Boolean));
    const worth = c => 2 + opened[c].filter(x => !x).length;
    function open(c, i) {
      if (over || solved[c] || opened[c][i]) return;
      if (may && !allOpen() && aim >= 0 && ask.input.value.trim()) { ask.requestSubmit(); return; }
      host.buzz();
      opened[c][i] = true;
      fields[c][i].textContent = cols[c][i + 1];
      fields[c][i].classList.add('open');
      may = true;
      info.textContent = 'Sada možeš da pogađaš: dodirni kolonu ili konačno rešenje.';
    }
    function take(c) {
      if (over || solved[c]) return;
      if (!may && !allOpen()) { info.textContent = 'Prvo otvori jedno polje.'; return; }
      if (c < 4 && !opened[c].some(Boolean)) { info.textContent = 'U toj koloni još ništa nije otvoreno.'; return; }
      host.buzz();
      aim = c;
      heads.forEach((h, i) => h.classList.toggle('now', i === c));
      ask.hidden = false;
      ask.input.placeholder = c < 4 ? 'Rešenje kolone ' + 'ABCD'[c] : 'Konačno rešenje';
      ask.input.focus();
    }
    function solve(c, n) {
      solved[c] = true;
      cols[c].slice(1).forEach((w, i) => { fields[c][i].textContent = w; fields[c][i].classList.add('open'); });
      heads[c].textContent = shown(cols[c][0]);
      heads[c].classList.add(n ? 'good' : 'miss');
    }
    function guess(text) {
      if (over || aim < 0) return;
      const c = aim, good = same(text, c < 4 ? cols[c][0] : final);
      aim = -1;
      ask.hidden = true;
      ask.input.blur();
      heads.forEach(h => h.classList.remove('now'));
      if (!good) {
        may = false;
        info.textContent = `Nije „${text}“. ` + (allOpen() ? 'Probaj ponovo.' : 'Otvori sledeće polje.');
        matrix(Math.max(0, game.score), 2);
        return;
      }
      if (c === 4) { end(true, false); return; }
      const n = worth(c);
      add(n);
      solve(c, n);
      info.textContent = `Tačno! +${n}. Pogađaj dalje ili otvori sledeće polje.`;
      matrix(game.score, 1);
    }
    function end(won, late) {
      if (over) return;
      over = true;
      stopClock();
      let n = 0;
      if (won) { n = 7; solved.forEach((s, c) => { if (!s) n += worth(c); }); add(n); }
      solved.forEach((s, c) => { if (!s) solve(c, won); });
      last.textContent = shown(final);
      last.classList.add(won ? 'good' : 'miss');
      ask.hidden = true;
      info.textContent = won ? `Bravo! +${n}` : late ? 'Vreme je isteklo.' : 'Ovo su rešenja.';
      matrix(game.score, won ? 3 : 0);
      giveUp.textContent = 'Kraj';
      giveUp.classList.remove('soft');
      giveUp.onclick = () => finish();
    }
  }

  // -------------------------------------------------------- Korak po korak
  const WORTH = [30, 25, 20, 15, 10, 7, 5];
  function stepGame() {
    const list = pick('korak', QUIZ_DATA.korak, 3);
    let round = 0;
    next();
    function next() {
      if (round === list.length) { finish(); return; }
      const [answer, ...clues] = list[round++];
      const info = msg(`Pojam ${round} od ${list.length}. Što pre pogodiš, više poena.`), steps = el('div', 'qSteps'), row = el('div', 'row');
      const lines = clues.map((c, i) => { const d = el('div', '', String(WORTH[i])); steps.append(d); return d; });
      const ask = answerField('Koji je to pojam?', guess);
      let at = -1, over = false;
      row.append(el('button', 'qBig soft', 'Sledeći trag', () => { if (!over && at < 6) more(); }));
      body(info, steps, ask, row);
      more();
      function more() {
        if (over) return;
        if (at === 6) { end(false); return; }
        at++;
        lines[at].textContent = clues[at];
        lines[at].classList.add('open');
        startClock(at === 6 ? 20 : 12, more);
        matrix(WORTH[at]);
      }
      function guess(text) {
        if (over) return;
        if (same(text, answer)) { add(WORTH[at]); end(true); return; }
        info.textContent = `Nije „${text}“.`;
        matrix(WORTH[at], 2);
        after(950, () => { if (!over) more(); });
      }
      function end(won) {
        over = true;
        stopClock();
        ask.hidden = true;
        clues.forEach((c, i) => { lines[i].textContent = c; lines[i].classList.add('open'); });
        info.textContent = '';
        info.append(won ? `Tačno! +${WORTH[at]}. ` : 'Traženi pojam: ', el('b', '', shown(answer)));
        matrix(won ? WORTH[at] : 0, won ? 1 : 2);
        row.textContent = '';
        row.append(el('button', 'qBig', round === list.length ? 'Kraj' : 'Sledeći pojam', next));
      }
    }
  }

  const GAMES = { slagalica: wordGame, broj: numberGame, spojnice: pairsGame, znanje: knowledgeGame, asocijacije: associationGame, korak: stepGame };

  return {
    start(b, h) { box = b; host = h; menu(); },
    menu,
    // The phone's back button: from a game to the menu; false = already there.
    back() { if (!game) return false; menu(); return true; },
    // The matrix came back: show again where we are.
    reconnected() { if (game) { host.takeOver(); matrix(lastText); } },
    leave() { clear(); if (game && host.connected()) host.send([48]); game = null; },
    test: { norm, near, same, value, solve, isWord, longestWord, joined, loadWords, pick, get game() { return game; } }
  };
})();
