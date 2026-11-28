'use strict';

/* ==========================================================================
   NEON RUN — прототип бесконечного раннера (Canvas 2D, ES6+)
   Платформа: браузер, десктоп + мобильные. Без внешних зависимостей.
   ========================================================================== */

(function () {
  /* ---------------------------- DOM ---------------------------- */
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });

  const $ = (id) => document.getElementById(id);
  const el = {
    score: $('score'),
    best: $('best'),
    coins: $('coins'),
    powerbar: $('powerbar'),
    ovStart: $('overlay-start'),
    ovPause: $('overlay-pause'),
    ovOver: $('overlay-over'),
    overScore: $('over-score'),
    overCoins: $('over-coins'),
    overBest: $('over-best'),
    record: $('record-badge'),
    pauseBtn: $('pauseBtn'),
    ovShop: $('overlay-shop'),
    shopCoins: $('shop-coins'),
    shopGrid: $('skins'),
    shopNote: $('shop-note'),
  };

  function on(id, ev, fn) {
    const node = $(id);
    if (node) node.addEventListener(ev, fn);
  }

  /* --------------------------- утилиты --------------------------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const hash = (i) => {
    const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  /* --------------------------- конфиг --------------------------- */
  const CFG = {
    laneLerp: 14,        // скорость плавного перехода между полосами
    gravity: 2600,       // px/с²
    jumpVel: 900,        // начальная скорость прыжка
    jumpClear: 70,       // высота, выше которой низкое препятствие перепрыгнуто
    maxZ: 1000,          // дальняя граница спавна (в единицах глубины)
    despawnZ: -90,
    startSpeed: 340,     // глубина/с
    maxSpeed: 900,
    speedGrow: 8,        // прирост скорости в секунду
    boostMul: 1.42,
    magnetRange: 340,
    coinValue: 10,
  };

  /* ------------------------- геометрия сцены ------------------------- */
  const L = { w: 0, h: 0, cx: 0, horizon: 0, base: 0, laneW: 160, zScale: 250, dpr: 1 };
  let vigGrad = null;

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    L.dpr = Math.min(window.devicePixelRatio || 1, 2);
    L.w = w;
    L.h = h;
    canvas.width = Math.round(w * L.dpr);
    canvas.height = Math.round(h * L.dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);

    L.cx = w / 2;
    L.horizon = h * 0.3;
    L.base = h * 0.9;
    L.laneW = Math.min(w * 0.235, h * 0.205, 210);

    vigGrad = ctx.createRadialGradient(
      L.cx, h * 0.55, Math.min(w, h) * 0.32,
      L.cx, h * 0.55, Math.max(w, h) * 0.8
    );
    vigGrad.addColorStop(0, 'rgba(0,0,0,0)');
    vigGrad.addColorStop(1, 'rgba(0,0,0,0.58)');
  }

  // Перспективная проекция: z = 0 — плоскость игрока, z→∞ — горизонт
  const proj = (z) => L.zScale / (L.zScale + z);
  const screenX = (xLane, z) => L.cx + xLane * L.laneW * proj(z);
  const groundY = (z) => L.horizon + (L.base - L.horizon) * proj(z);

  /* --------------------------- состояние --------------------------- */
  const G = {
    state: 'menu',            // menu | play | pause | over
    time: 0,
    elapsed: 0,
    distance: 0,
    speed: CFG.startSpeed,
    score: 0,
    coins: 0,
    lane: { pos: 0, target: 0 },
    jump: { h: 0, v: 0, grounded: true },
    spawnTimer: 0,
    shake: 0,
    flash: 0,
    pw: { shield: false, magnet: 0, boost: 0, invuln: 0 },
    toast: { text: '', t: 0 },
    best: 0,
    bank: 0,
    runBanked: false,
  };

  /* ------------------------- пулы объектов ------------------------- */
  const obstacles = [];
  const coinsArr = [];
  const powers = [];
  const parts = [];

  for (let i = 0; i < 26; i++) obstacles.push({ active: false, z: 0, x: 0, type: 'low' });
  for (let i = 0; i < 100; i++) coinsArr.push({ active: false, z: 0, x: 0, h: 0, spin: 0 });
  for (let i = 0; i < 10; i++) powers.push({ active: false, z: 0, x: 0, kind: 'shield' });

  function take(pool) {
    for (let i = 0; i < pool.length; i++) if (!pool[i].active) return pool[i];
    return null;
  }

  /* ---------------------------- storage ---------------------------- */
  const store = {
    get(k, def) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? def : Number(v) || 0;
      } catch (e) {
        return def;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, String(v));
      } catch (e) {
        /* приватный режим / file:// — молча пропускаем */
      }
    },
  };

  G.best = store.get('neonrun.best', 0);
  G.bank = store.get('neonrun.coins', 0);

  /* ---------------------------- скины ---------------------------- */
  const SKINS = [
    {
      id: 'classic', name: 'Классик', price: 0,
      pal: { body1: '#54eaff', body2: '#2a7bd6', cap: '#ff4fd8', pack: '#ff4fd8', shoes: '#38e1ff', pants: '#1b2340', face: '#f7d3b6', glow: '' },
    },
    {
      id: 'neon', name: 'Неон', price: 80,
      pal: { body1: '#c6ff4d', body2: '#5fb800', cap: '#ffb800', pack: '#23231f', shoes: '#c6ff4d', pants: '#26330f', face: '#f7d3b6', glow: '#c6ff4d' },
    },
    {
      id: 'ice', name: 'Лёд', price: 200,
      pal: { body1: '#c9f6ff', body2: '#2fa8cc', cap: '#ffffff', pack: '#2a7bd6', shoes: '#ffffff', pants: '#1b3a4a', face: '#ffe2cc', glow: '#a8f5ff' },
    },
    {
      id: 'gold', name: 'Золото', price: 500,
      pal: { body1: '#ffe89a', body2: '#c8940c', cap: '#fff3b0', pack: '#7a5000', shoes: '#ffd166', pants: '#4a3200', face: '#f7d3b6', glow: '#ffd166' },
    },
    {
      id: 'shadow', name: 'Тень', price: 800,
      pal: { body1: '#4b4f6b', body2: '#15161f', cap: '#7a55e0', pack: '#0f1017', shoes: '#38e1ff', pants: '#0d0e16', face: '#8e93ad', glow: '#7a55e0' },
    },
    {
      id: 'crimson', name: 'Кармин', price: 1200,
      pal: { body1: '#ff7a8a', body2: '#a81432', cap: '#1b1d2b', pack: '#ffd166', shoes: '#ffd166', pants: '#2a0e16', face: '#ffd9c2', glow: '#ff4f6d' },
    },
  ];

  const shop = {
    owned: ['classic'],
    selected: 'classic',

    load: function () {
      try {
        const raw = localStorage.getItem('neonrun.owned');
        const arr = raw ? JSON.parse(raw) : [];
        if (Array.isArray(arr)) {
          for (let i = 0; i < arr.length; i++) {
            const id = arr[i];
            if (id !== 'classic' && shop.owned.indexOf(id) === -1 && SKINS.some(function (s) { return s.id === id; })) {
              shop.owned.push(id);
            }
          }
        }
        const sel = localStorage.getItem('neonrun.skin');
        if (sel && shop.owned.indexOf(sel) !== -1) shop.selected = sel;
      } catch (e) { /* нет хранилища — играем со стартовым скином */ }
    },

    save: function () {
      try {
        localStorage.setItem('neonrun.owned', JSON.stringify(shop.owned));
        localStorage.setItem('neonrun.skin', shop.selected);
      } catch (e) { /* ignore */ }
    },

    palette: function () {
      const cur = SKINS.filter(function (s) { return s.id === shop.selected; })[0];
      return (cur || SKINS[0]).pal;
    },

    isOwned: function (id) {
      return shop.owned.indexOf(id) !== -1;
    },

    buy: function (id) {
      const s = SKINS.filter(function (x) { return x.id === id; })[0];
      if (!s) return 'none';
      if (shop.isOwned(id)) return 'owned';
      if (G.bank < s.price) return 'poor';
      G.bank -= s.price;
      shop.owned.push(id);
      shop.selected = id;
      store.set('neonrun.coins', G.bank);
      shop.save();
      return 'ok';
    },

    select: function (id) {
      if (!shop.isOwned(id)) return false;
      shop.selected = id;
      shop.save();
      return true;
    },
  };

  shop.load();


  /* --------------------------- управление --------------------------- */
  function move(dir) {
    if (G.state !== 'play') return;
    G.lane.target = clamp(G.lane.target + dir, -1, 1);
  }

  function jump() {
    if (G.state !== 'play') return;
    if (!G.jump.grounded) return;
    G.jump.v = CFG.jumpVel;
    G.jump.grounded = false;
  }

  /* --------------------------- жизненный цикл --------------------------- */
  function startGame() {
    G.state = 'play';
    G.elapsed = 0;
    G.distance = 0;
    G.score = 0;
    G.coins = 0;
    G.speed = CFG.startSpeed;
    G.lane.pos = 0;
    G.lane.target = 0;
    G.jump.h = 0;
    G.jump.v = 0;
    G.jump.grounded = true;
    G.spawnTimer = 0.7;
    G.pw.shield = false;
    G.pw.magnet = 0;
    G.pw.boost = 0;
    G.pw.invuln = 0;
    G.toast.t = 0;
    G.shake = 0;
    G.flash = 0;
    G.runBanked = false;
    if (el.ovShop) el.ovShop.classList.add('hidden');

    for (const o of obstacles) o.active = false;
    for (const c of coinsArr) c.active = false;
    for (const p of powers) p.active = false;
    parts.length = 0;

    if (el.ovStart) el.ovStart.classList.add('hidden');
    if (el.ovPause) el.ovPause.classList.add('hidden');
    if (el.ovOver) el.ovOver.classList.add('hidden');
    if (el.pauseBtn) el.pauseBtn.classList.remove('hidden');
    syncHUD(true);
    last = 0;
  }

  function toMenu() {
    G.state = 'menu';
    if (!G.runBanked && G.coins > 0) {
      G.bank += G.coins;
      G.runBanked = true;
      store.set('neonrun.coins', G.bank);
    }
    G.coins = 0;
    G.score = 0;
    G.jump.h = 0;
    G.jump.v = 0;
    G.jump.grounded = true;
    for (const o of obstacles) o.active = false;
    for (const c of coinsArr) c.active = false;
    for (const p of powers) p.active = false;
    if (el.ovOver) el.ovOver.classList.add('hidden');
    if (el.ovPause) el.ovPause.classList.add('hidden');
    if (el.ovStart) el.ovStart.classList.remove('hidden');
    if (el.pauseBtn) el.pauseBtn.classList.add('hidden');
    syncHUD(true);
  }

  function togglePause() {
    if (G.state === 'play') {
      G.state = 'pause';
      if (el.ovPause) el.ovPause.classList.remove('hidden');
    } else if (G.state === 'pause') {
      G.state = 'play';
      if (el.ovPause) el.ovPause.classList.add('hidden');
      last = 0;
    }
  }

  function gameOver() {
    G.state = 'over';
    G.shake = 1;
    G.flash = 1;

    const px = screenX(G.lane.pos, 0);
    const py = L.base - G.jump.h - L.laneW * 0.7;
    burst(px, py, 28, ['#38e1ff', '#ff4fd8', '#ffd166', '#ffffff']);

    const finalScore = Math.floor(G.score);
    const isRecord = finalScore > G.best;
    if (isRecord) {
      G.best = finalScore;
      store.set('neonrun.best', G.best);
    }
    if (!G.runBanked) {
      G.bank += G.coins;
      G.runBanked = true;
      store.set('neonrun.coins', G.bank);
    }
    if (el.overScore) el.overScore.textContent = finalScore;
    if (el.overCoins) el.overCoins.textContent = G.coins;
    if (el.overBest) el.overBest.textContent = G.best;
    if (el.record) el.record.classList.toggle('hidden', !isRecord || finalScore === 0);
    if (el.pauseBtn) el.pauseBtn.classList.add('hidden');

    setTimeout(() => {
      if (G.state === 'over' && el.ovOver) el.ovOver.classList.remove('hidden');
    }, 420);

    syncHUD(true);
  }

  /* --------------------------- магазин --------------------------- */
  let shopFrom = 'menu';
  let shopOpen = false;
  let noteTimer = 0;

  function shopNote(text) {
    if (!el.shopNote) return;
    el.shopNote.textContent = text;
    el.shopNote.classList.add('show');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () {
      if (el.shopNote) el.shopNote.classList.remove('show');
    }, 1800);
  }

  function renderShop() {
    if (el.shopCoins) el.shopCoins.textContent = G.bank;
    if (!el.shopGrid) return;
    el.shopGrid.innerHTML = '';

    SKINS.forEach(function (s) {
      const owned = shop.isOwned(s.id);
      const active = shop.selected === s.id;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'skin-card' + (active ? ' is-active' : '');
      card.setAttribute('data-skin', s.id);

      const fig = document.createElement('span');
      fig.className = 'skin-fig';
      fig.style.background = 'linear-gradient(180deg,' + s.pal.body1 + ' 0%,' + s.pal.body2 + ' 100%)';
      if (s.pal.glow) fig.style.boxShadow = '0 0 24px ' + s.pal.glow;

      const cap = document.createElement('span');
      cap.className = 'skin-cap';
      cap.style.background = s.pal.cap;
      const shoe = document.createElement('span');
      shoe.className = 'skin-shoe';
      shoe.style.background = s.pal.shoes;

      fig.appendChild(cap);
      fig.appendChild(shoe);

      const name = document.createElement('span');
      name.className = 'skin-name';
      name.textContent = s.name;

      const price = document.createElement('span');
      price.className = 'skin-price';
      if (active) price.textContent = 'выбран';
      else if (owned) price.textContent = 'выбрать';
      else price.textContent = s.price + ' монет';

      card.appendChild(fig);
      card.appendChild(name);
      card.appendChild(price);
      card.addEventListener('click', function () {
        onSkinClick(s.id);
      });
      el.shopGrid.appendChild(card);
    });
  }

  function onSkinClick(id) {
    const s = SKINS.filter(function (x) { return x.id === id; })[0];
    if (!s) return;

    if (shop.isOwned(id)) {
      if (shop.selected === id) return;
      shop.select(id);
      renderShop();
      return;
    }

    const res = shop.buy(id);
    if (res === 'poor') {
      shopNote('Не хватает ' + (s.price - G.bank) + ' монет');
      return;
    }
    if (res === 'ok') {
      renderShop();
      syncHUD(true);
      shopNote('Скин «' + s.name + '» открыт');
    }
  }

  function openShop(from) {
    shopFrom = from === 'over' ? 'over' : 'menu';
    shopOpen = true;
    if (el.ovStart) el.ovStart.classList.add('hidden');
    if (el.ovOver) el.ovOver.classList.add('hidden');
    if (el.ovPause) el.ovPause.classList.add('hidden');
    renderShop();
    if (el.ovShop) el.ovShop.classList.remove('hidden');
  }

  function closeShop() {
    shopOpen = false;
    if (el.ovShop) el.ovShop.classList.add('hidden');
    if (shopFrom === 'over') {
      if (el.ovOver) el.ovOver.classList.remove('hidden');
    } else if (el.ovStart) {
      el.ovStart.classList.remove('hidden');
    }
  }

  /* --------------------------- спавн --------------------------- */
  function spawnRow() {
    const zBase = CFG.maxZ;
    const lanes = [0, 1, 2];
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = randInt(0, i);
      const t = lanes[i];
      lanes[i] = lanes[j];
      lanes[j] = t;
    }

    // минимум одна свободная полоса — непроходимых комбинаций нет
    const blockCount = Math.random() < 0.72 ? 1 : 2;
    const blocked = lanes.slice(0, blockCount);
    const free = lanes.slice(blockCount);

    blocked.forEach((lane, i) => {
      const o = take(obstacles);
      if (!o) return;
      o.active = true;
      o.z = zBase + i * 14;
      o.x = lane - 1;
      o.type = Math.random() < 0.52 ? 'low' : 'tall';
    });

    if (free.length && Math.random() < 0.8) {
      const lane = free[randInt(0, free.length - 1)];
      const air = Math.random() < 0.3;
      const n = randInt(2, 4);
      for (let i = 0; i < n; i++) {
        const c = take(coinsArr);
        if (!c) break;
        c.active = true;
        c.z = zBase + 24 + i * 44;
        c.x = lane - 1;
        c.h = air ? 105 : 0;
        c.spin = Math.random() * 6.283;
      }
    }

    if (Math.random() < 0.11) {
      const p = take(powers);
      if (p) {
        const lane = free.length ? free[randInt(0, free.length - 1)] : randInt(0, 2);
        p.active = true;
        p.z = zBase + 34;
        p.x = lane - 1;
        const r = Math.random();
        p.kind = r < 0.45 ? 'shield' : r < 0.78 ? 'magnet' : 'boost';
      }
    }
  }

  function applyPower(kind) {
    if (kind === 'shield') {
      G.pw.shield = true;
      G.toast = { text: 'ЩИТ', t: 1.3 };
    } else if (kind === 'magnet') {
      G.pw.magnet = 8;
      G.toast = { text: 'МАГНИТ', t: 1.3 };
    } else {
      G.pw.boost = 5;
      G.toast = { text: 'УСКОРЕНИЕ', t: 1.3 };
    }
  }

  /* --------------------------- столкновения --------------------------- */
  function hitObstacle(o) {
    if (G.pw.invuln > 0) return;
    const sx = screenX(o.x, 0);
    const sy = groundY(0) - L.laneW * 0.35;

    if (G.pw.shield) {
      G.pw.shield = false;
      G.pw.invuln = 1.3;
      G.shake = 0.5;
      o.active = false;
      burst(sx, sy, 22, ['#38e1ff', '#bff4ff', '#ffffff']);
      return;
    }
    gameOver();
  }

  function collide() {
    const px = G.lane.pos;

    for (const o of obstacles) {
      if (!o.active || o.z > 40 || o.z < -22) continue;
      if (Math.abs(o.x - px) > 0.55) continue;
      if (o.type === 'low' && G.jump.h > CFG.jumpClear) continue;
      hitObstacle(o);
      return;
    }

    for (const c of coinsArr) {
      if (!c.active || c.z > 40 || c.z < -22) continue;
      if (Math.abs(c.x - px) > 0.5) continue;
      if (c.h > 40 && G.jump.h < 50) continue;
      c.active = false;
      G.coins++;
      G.score += CFG.coinValue;
      const cz = Math.max(c.z, 0);
      burst(screenX(c.x, cz), groundY(cz) - c.h * proj(cz) - L.laneW * 0.12, 9, ['#ffd166', '#fff3b0']);
    }

    for (const p of powers) {
      if (!p.active || p.z > 40 || p.z < -22) continue;
      if (Math.abs(p.x - px) > 0.5) continue;
      p.active = false;
      applyPower(p.kind);
      burst(screenX(p.x, Math.max(p.z, 0)), groundY(Math.max(p.z, 0)) - L.laneW * 0.5, 14, ['#38e1ff', '#ff4fd8', '#a6ff4d']);
    }
  }

  /* --------------------------- update --------------------------- */
  function update(dt) {
    G.time += dt;
    G.shake = Math.max(0, G.shake - dt * 2.4);
    G.flash = Math.max(0, G.flash - dt * 2.2);
    if (G.toast.t > 0) G.toast.t = Math.max(0, G.toast.t - dt);
    updateParticles(dt);

    if (G.state === 'menu') {
      G.distance += 150 * dt;
      G.lane.pos += (Math.sin(G.time * 1.3) * 0.55 - G.lane.pos) * Math.min(1, dt * 3);
      return;
    }
    if (G.state !== 'play') return;

    G.elapsed += dt;

    if (G.pw.magnet > 0) G.pw.magnet = Math.max(0, G.pw.magnet - dt);
    if (G.pw.boost > 0) G.pw.boost = Math.max(0, G.pw.boost - dt);
    if (G.pw.invuln > 0) G.pw.invuln = Math.max(0, G.pw.invuln - dt);

    const boost = G.pw.boost > 0 ? CFG.boostMul : 1;
    G.speed = Math.min(CFG.maxSpeed, CFG.startSpeed + G.elapsed * CFG.speedGrow) * boost;

    const dz = G.speed * dt;
    G.distance += dz;
    G.score += dz * 0.12;

    // плавная смена полосы
    G.lane.pos += (G.lane.target - G.lane.pos) * Math.min(1, dt * CFG.laneLerp);

    // прыжок
    if (!G.jump.grounded) {
      G.jump.h += G.jump.v * dt;
      G.jump.v -= CFG.gravity * dt;
      if (G.jump.h <= 0) {
        G.jump.h = 0;
        G.jump.v = 0;
        G.jump.grounded = true;
      }
    }

    // спавн: частота растёт со временем
    G.spawnTimer -= dt;
    if (G.spawnTimer <= 0) {
      spawnRow();
      G.spawnTimer = Math.max(0.44, 0.95 - G.elapsed * 0.012);
    }

    // движение мира к игроку
    for (const o of obstacles) {
      if (!o.active) continue;
      o.z -= dz;
      if (o.z < CFG.despawnZ) o.active = false;
    }
    for (const c of coinsArr) {
      if (!c.active) continue;
      c.z -= dz;
      c.spin += dt * 6;
      if (c.z < CFG.despawnZ) c.active = false;
    }
    for (const p of powers) {
      if (!p.active) continue;
      p.z -= dz;
      if (p.z < CFG.despawnZ) p.active = false;
    }

    // магнит подтягивает монеты
    if (G.pw.magnet > 0) {
      for (const c of coinsArr) {
        if (!c.active || c.z > CFG.magnetRange || c.z < -20) continue;
        c.x += (G.lane.pos - c.x) * Math.min(1, dt * 5);
        c.h += (G.jump.h - c.h) * Math.min(1, dt * 4);
      }
    }

    collide();
    syncHUD(false);
  }

  /* --------------------------- частицы --------------------------- */
  function burst(x, y, n, colors) {
    for (let i = 0; i < n; i++) {
      if (parts.length > 280) break;
      const a = Math.random() * Math.PI * 2;
      const sp = rand(60, 400);
      parts.push({
        x: x,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 90,
        life: 0,
        max: rand(0.4, 1.0),
        size: rand(2, 5),
        color: colors[randInt(0, colors.length - 1)],
      });
    }
  }

  function updateParticles(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt;
      if (p.life >= p.max) {
        parts.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 900 * dt;
      p.vx *= 0.98;
    }
  }

  /* --------------------------- отрисовка --------------------------- */
  function roundRect(x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, L.horizon + 60);
    g.addColorStop(0, '#04040c');
    g.addColorStop(0.55, '#131033');
    g.addColorStop(1, '#3b1a5e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, L.w, L.horizon + 60);

    const rg = ctx.createRadialGradient(L.cx, L.horizon, 0, L.cx, L.horizon, Math.max(L.w, L.h) * 0.55);
    rg.addColorStop(0, 'rgba(255,79,216,0.34)');
    rg.addColorStop(0.5, 'rgba(120,80,255,0.12)');
    rg.addColorStop(1, 'rgba(255,79,216,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, L.w, L.horizon + 60);

    ctx.fillStyle = '#070713';
    ctx.fillRect(0, L.horizon + 58, L.w, L.h - L.horizon - 58);
  }

  function drawSkyline() {
    const slot = 74;
    const layers = [
      { sp: 0.1, color: '#120d2b', hMul: 0.55 },
      { sp: 0.24, color: '#1c1445', hMul: 1.0 },
    ];

    for (const ly of layers) {
      const off = (G.distance * ly.sp) % slot;
      const count = Math.ceil(L.w / slot) + 2;
      for (let i = -1; i < count; i++) {
        const seed = i * 1.37 + ly.sp * 977;
        const bw = 34 + hash(seed) * 32;
        const bh = (16 + hash(seed + 3.3) * 90) * ly.hMul;
        const bx = i * slot - off + (slot - bw) / 2;

        ctx.fillStyle = ly.color;
        ctx.fillRect(bx, L.horizon + 2 - bh, bw, bh);

        if (ly.sp > 0.2) {
          ctx.fillStyle = 'rgba(120,200,255,0.16)';
          for (let wy = L.horizon + 2 - bh + 9; wy < L.horizon - 8; wy += 13) {
            for (let wx = bx + 6; wx < bx + bw - 8; wx += 12) {
              if (hash(wx * 0.31 + wy * 0.17) > 0.62) ctx.fillRect(wx, wy, 5, 6);
            }
          }
        }
      }
    }
  }

  function dashQuad(xLane, z0, z1) {
    const p0 = proj(z0);
    const p1 = proj(z1);
    const x0 = L.cx + xLane * L.laneW * p0;
    const x1 = L.cx + xLane * L.laneW * p1;
    const w0 = Math.max(1, L.laneW * 0.045 * p0);
    const w1 = Math.max(1, L.laneW * 0.045 * p1);
    const y0 = groundY(z0);
    const y1 = groundY(z1);

    ctx.beginPath();
    ctx.moveTo(x0 - w0, y0);
    ctx.lineTo(x0 + w0, y0);
    ctx.lineTo(x1 + w1, y1);
    ctx.lineTo(x1 - w1, y1);
    ctx.closePath();
    ctx.fill();
  }

  function drawRoad() {
    const zTop = 4200;
    const halfTop = L.laneW * 1.62 * proj(zTop);
    const halfBot = L.laneW * 1.62;
    const yTop = groundY(zTop);
    const yBot = groundY(0);

    const g = ctx.createLinearGradient(0, yTop, 0, yBot);
    g.addColorStop(0, '#161029');
    g.addColorStop(1, '#241b42');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(L.cx - halfTop, yTop);
    ctx.lineTo(L.cx + halfTop, yTop);
    ctx.lineTo(L.cx + halfBot, yBot);
    ctx.lineTo(L.cx - halfBot, yBot);
    ctx.closePath();
    ctx.fill();

    // неоновые борта
    ctx.strokeStyle = 'rgba(56,225,255,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(L.cx - halfTop, yTop);
    ctx.lineTo(L.cx - halfBot, yBot);
    ctx.moveTo(L.cx + halfTop, yTop);
    ctx.lineTo(L.cx + halfBot, yBot);
    ctx.stroke();

    // разметка между полосами
    ctx.fillStyle = 'rgba(150,185,255,0.34)';
    const dash = 40;
    const cycle = dash * 2.1;
    const scroll = G.distance % cycle;
    for (let z0 = -scroll; z0 < 3000; z0 += cycle) {
      const za = Math.max(0, z0);
      const zb = Math.max(0, z0 + dash);
      if (zb - za < 1) continue;
      dashQuad(-0.5, za, zb);
      dashQuad(0.5, za, zb);
    }
  }

  function drawObstacle(o) {
    const p = proj(o.z);
    if (p < 0.03) return;
    const sx = screenX(o.x, o.z);
    const gy = groundY(o.z);
    const w = L.laneW * 0.84 * p;

    if (o.type === 'low') {
      const h = L.laneW * 0.44 * p;

      ctx.fillStyle = '#2b2440';
      ctx.fillRect(sx - w * 0.36, gy - h, w * 0.1, h);
      ctx.fillRect(sx + w * 0.26, gy - h, w * 0.1, h);

      const g = ctx.createLinearGradient(0, gy - h, 0, gy);
      g.addColorStop(0, '#ffb457');
      g.addColorStop(1, '#ff5a2c');
      ctx.fillStyle = g;
      roundRect(sx - w / 2, gy - h, w, h, Math.max(2, w * 0.06));
      ctx.fill();

      ctx.save();
      roundRect(sx - w / 2, gy - h, w, h, Math.max(2, w * 0.06));
      ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      for (let i = -1; i < 6; i++) {
        const x0 = sx - w / 2 + i * w * 0.26;
        ctx.beginPath();
        ctx.moveTo(x0, gy - h);
        ctx.lineTo(x0 + w * 0.09, gy - h);
        ctx.lineTo(x0 + w * 0.09 - h * 0.7, gy);
        ctx.lineTo(x0 - h * 0.7, gy);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else {
      const h = L.laneW * 1.55 * p;
      const g = ctx.createLinearGradient(sx - w / 2, 0, sx + w / 2, 0);
      g.addColorStop(0, '#3a2a63');
      g.addColorStop(0.45, '#7a55e0');
      g.addColorStop(1, '#3a2a63');
      ctx.fillStyle = g;
      roundRect(sx - w / 2, gy - h, w, h, Math.max(2, w * 0.09));
      ctx.fill();

      ctx.fillStyle = 'rgba(56,225,255,0.42)';
      for (let r = 0; r < 3; r++) {
        const yy = gy - h + h * (0.14 + r * 0.26);
        ctx.fillRect(sx - w * 0.33, yy, w * 0.66, Math.max(1, h * 0.1));
      }

      ctx.fillStyle = 'rgba(255,79,216,0.75)';
      ctx.fillRect(sx - w / 2, gy - h * 0.08, w, Math.max(1, h * 0.055));
    }
  }

  function drawCoin(c) {
    const p = proj(c.z);
    if (p < 0.03) return;
    const r = L.laneW * 0.115 * p;
    if (r < 0.8) return;
    const sx = screenX(c.x, c.z);
    const gy = groundY(c.z) - c.h * p;
    const wob = 0.3 + Math.abs(Math.cos(c.spin)) * 0.7;

    ctx.save();
    ctx.translate(sx, gy - r * 1.6);
    ctx.scale(wob, 1);

    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.12, 0, 0, r);
    g.addColorStop(0, '#fffbe0');
    g.addColorStop(0.55, '#ffd166');
    g.addColorStop(1, '#d99a15');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,245,190,0.9)';
    ctx.lineWidth = Math.max(1, r * 0.14);
    ctx.stroke();
    ctx.restore();
  }

  function drawPower(pw) {
    const p = proj(pw.z);
    if (p < 0.04) return;
    const s = L.laneW * 0.3 * p;
    if (s < 2) return;
    const sx = screenX(pw.x, pw.z);
    const gy = groundY(pw.z) - L.laneW * 0.52 * p;
    const col = pw.kind === 'shield' ? '#38e1ff' : pw.kind === 'magnet' ? '#ff4fd8' : '#a6ff4d';

    ctx.save();
    ctx.translate(sx, gy);
    ctx.rotate(Math.sin(G.time * 2 + pw.z * 0.02) * 0.14);

    ctx.fillStyle = 'rgba(8,10,22,0.86)';
    roundRect(-s / 2, -s / 2, s, s, s * 0.28);
    ctx.fill();

    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.2, s * 0.09);
    roundRect(-s / 2, -s / 2, s, s, s * 0.28);
    ctx.stroke();

    ctx.fillStyle = col;
    ctx.font = '700 ' + Math.max(7, s * 0.52) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pw.kind === 'shield' ? 'S' : pw.kind === 'magnet' ? 'M' : 'B', 0, s * 0.03);
    ctx.restore();
  }

  function limb(x, y, len, w, ang) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    const r = w / 2;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.arcTo(r, len, 0, len, r);
    ctx.arcTo(-r, len, 0, len, r);
    ctx.lineTo(-r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPlayer() {
    const sx = screenX(G.lane.pos, 0);
    const gy = groundY(0);
    const h = G.jump.h;
    const unit = L.laneW / 150;
    const running = G.state === 'play';
    const bob = running ? Math.abs(Math.sin(G.distance * 0.03)) * 5 * (1 - Math.min(1, h / 80)) : 0;
    const feetY = gy - h - bob;

    // тень
    const shScale = 1 - Math.min(0.55, h / 280);
    ctx.fillStyle = 'rgba(0,0,0,' + (0.42 * shScale).toFixed(3) + ')';
    ctx.beginPath();
    ctx.ellipse(sx, gy + 4, 52 * unit * shScale, 13 * unit * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(sx, feetY);
    ctx.scale(unit, unit);

    const phase = G.distance * 0.045;
    const air = !G.jump.grounded;
    const legA = air ? 0.6 : Math.sin(phase) * 0.78;
    const legB = air ? -0.4 : Math.sin(phase + Math.PI) * 0.78;
    const pal = shop.palette();

    // ноги
    ctx.fillStyle = pal.pants;
    limb(-11, -64, 60, 20, legA);
    limb(11, -64, 60, 20, legB);

    // кроссовки
    ctx.save();
    ctx.translate(-11, -64);
    ctx.rotate(legA);
    ctx.fillStyle = pal.shoes;
    roundRect(-12, 54, 24, 12, 6);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(11, -64);
    ctx.rotate(legB);
    ctx.fillStyle = pal.shoes;
    roundRect(-12, 54, 24, 12, 6);
    ctx.fill();
    ctx.restore();

    // руки (за корпусом)
    ctx.fillStyle = pal.body2;
    limb(-28, -118, 52, 16, air ? -1.1 : -Math.sin(phase) * 0.85);
    limb(28, -118, 52, 16, air ? 1.1 : Math.sin(phase) * 0.85);

    // рюкзак
    ctx.fillStyle = pal.pack;
    roundRect(-19, -118, 38, 36, 11);
    ctx.fill();

    // корпус (премиальные скины подсвечиваются)
    if (pal.glow) {
      ctx.shadowColor = pal.glow;
      ctx.shadowBlur = 22;
    }
    const g = ctx.createLinearGradient(0, -132, 0, -60);
    g.addColorStop(0, pal.body1);
    g.addColorStop(1, pal.body2);
    ctx.fillStyle = g;
    roundRect(-27, -130, 54, 72, 19);
    ctx.fill();
    ctx.shadowBlur = 0;

    // голова
    ctx.fillStyle = pal.face;
    ctx.beginPath();
    ctx.arc(0, -152, 22, 0, Math.PI * 2);
    ctx.fill();

    // кепка
    ctx.fillStyle = pal.cap;
    ctx.beginPath();
    ctx.arc(0, -157, 22, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-3, -159, 30, 7);

    ctx.restore();
  }

  function drawParticles() {
    for (const p of parts) {
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  function drawObjects() {
    const list = [];
    for (const o of obstacles) if (o.active && o.z > -20) list.push([o.z, 0, o]);
    for (const c of coinsArr) if (c.active && c.z > -20) list.push([c.z, 1, c]);
    for (const p of powers) if (p.active && p.z > -20) list.push([p.z, 2, p]);
    list.sort((a, b) => b[0] - a[0]);

    for (const it of list) {
      if (it[1] === 0) drawObstacle(it[2]);
      else if (it[1] === 1) drawCoin(it[2]);
      else drawPower(it[2]);
    }
  }

  function drawFx() {
    if (vigGrad) {
      ctx.fillStyle = vigGrad;
      ctx.fillRect(0, 0, L.w, L.h);
    }

    if (G.pw.boost > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(166,255,77,0.32)';
      ctx.lineWidth = 2;
      const cx = L.cx;
      const cy = L.base - L.laneW * 0.6;
      for (let i = 0; i < 14; i++) {
        const t = (G.time * 1.3 + i * 0.37) % 1;
        const ang = (i / 14) * Math.PI * 2;
        const r0 = 100 + t * 240;
        const r1 = r0 + 70;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0 * 0.62);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1 * 0.62);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (G.toast.t > 0 && G.toast.text) {
      ctx.globalAlpha = Math.min(1, G.toast.t * 1.6);
      ctx.fillStyle = '#e6f8ff';
      ctx.font = '800 ' + Math.round(L.h * 0.042) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(G.toast.text, L.cx, L.base - L.laneW * 2.1);
      ctx.globalAlpha = 1;
    }

    if (G.flash > 0) {
      ctx.fillStyle = 'rgba(255,80,90,' + (G.flash * 0.35).toFixed(3) + ')';
      ctx.fillRect(0, 0, L.w, L.h);
    }
  }

  function render() {
    ctx.save();
    if (G.shake > 0) {
      const s = G.shake * G.shake * 18;
      ctx.translate(rand(-s, s), rand(-s, s));
    }
    drawSky();
    drawSkyline();
    drawRoad();
    drawObjects();
    drawPlayer();
    drawParticles();
    ctx.restore();
    drawFx();
  }

  /* --------------------------- HUD --------------------------- */
  let hudSig = '';
  let lastScore = -1;
  let lastCoins = -1;
  let lastBest = -1;

  function syncHUD(force) {
    const sc = Math.floor(G.score);
    if (sc !== lastScore) {
      lastScore = sc;
      if (el.score) el.score.textContent = sc;
      const shownBest = Math.max(Math.floor(G.best), sc);
      if (shownBest !== lastBest) {
        lastBest = shownBest;
        if (el.best) el.best.textContent = shownBest;
      }
    }
    if (G.coins !== lastCoins) {
      lastCoins = G.coins;
      if (el.coins) el.coins.textContent = G.coins;
    }

    const sig = (G.pw.shield ? 1 : 0) + '|' + Math.ceil(G.pw.magnet) + '|' + Math.ceil(G.pw.boost);
    if (force || sig !== hudSig) {
      hudSig = sig;
      if (el.powerbar) {
        let html = '';
        if (G.pw.shield) html += '<span class="pw shield">щит</span>';
        if (G.pw.magnet > 0) html += '<span class="pw magnet">магнит <b>' + Math.ceil(G.pw.magnet) + '</b></span>';
        if (G.pw.boost > 0) html += '<span class="pw boost">ускорение <b>' + Math.ceil(G.pw.boost) + '</b></span>';
        el.powerbar.innerHTML = html;
      }
    }
  }

  /* --------------------------- ввод --------------------------- */
  const KEY_LEFT = ['arrowleft', 'a', 'ф'];
  const KEY_RIGHT = ['arrowright', 'd', 'в'];
  const KEY_JUMP = [' ', 'arrowup', 'w', 'ц', 'enter'];

  window.addEventListener('keydown', function (e) {
    const k = (e.key || '').toLowerCase();

    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' ', 'spacebar'].indexOf(k) !== -1) {
      e.preventDefault();
    }

    if (G.state === 'menu' || G.state === 'over') {
      if (KEY_JUMP.indexOf(k) !== -1) startGame();
      return;
    }

    if (k === 'p' || k === 'escape' || k === 'з') {
      togglePause();
      return;
    }
    if (G.state !== 'play') return;

    if (KEY_LEFT.indexOf(k) !== -1) move(-1);
    else if (KEY_RIGHT.indexOf(k) !== -1) move(1);
    else if (KEY_JUMP.indexOf(k) !== -1) jump();
  }, { passive: false });

  let touch = null;
  canvas.addEventListener('pointerdown', function (e) {
    touch = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
  });
  canvas.addEventListener('pointerup', function (e) {
    if (!touch || (touch.id !== undefined && e.pointerId !== undefined && e.pointerId !== touch.id)) {
      touch = null;
      return;
    }
    const dx = e.clientX - touch.x;
    const dy = e.clientY - touch.y;
    const dt = Date.now() - touch.t;
    touch = null;

    if (G.state !== 'play') return;

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 26) {
      move(dx > 0 ? 1 : -1);
    } else if (dy < -26) {
      jump();
    } else if (dt < 320 && Math.abs(dx) < 18 && Math.abs(dy) < 18) {
      jump();
    }
  });
  canvas.addEventListener('pointercancel', function () {
    touch = null;
  });

  /* --------------------------- кнопки --------------------------- */
  on('startBtn', 'click', startGame);
  on('restartBtn', 'click', startGame);
  on('resumeBtn', 'click', togglePause);
  on('menuBtn', 'click', toMenu);
  on('menuBtn2', 'click', toMenu);
  on('pauseBtn', 'click', togglePause);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && G.state === 'play') togglePause();
  });

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () {
    setTimeout(resize, 150);
  });

  /* --------------------------- цикл --------------------------- */
  let last = 0;

  function frame(ts) {
    if (!last) last = ts;
    let dt = (ts - last) / 1000;
    last = ts;
    if (dt > 1 / 30) dt = 1 / 30;
    if (dt < 0) dt = 0;

    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  resize();
  syncHUD(true);
  requestAnimationFrame(frame);

  /* --------------------------- отладочный API --------------------------- */
  window.NeonRun = {
    G: G,
    CFG: CFG,
    L: L,
    obstacles: obstacles,
    coinsArr: coinsArr,
    powers: powers,
    startGame: startGame,
    toMenu: toMenu,
    togglePause: togglePause,
    update: update,
    render: render,
    resize: resize,
    move: move,
    jump: jump,
    syncHUD: syncHUD,
  };
})();
