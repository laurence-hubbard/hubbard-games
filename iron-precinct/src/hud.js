const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'), hp: $('hp-fill'), mode: $('mode'), missiles: $('missiles'), score: $('score'),
      objective: $('objective'), bossBar: $('boss-bar'), bossFill: $('boss-fill'), banner: $('banner'),
      toast: $('toast'), vignette: $('vignette'), crosshair: $('crosshair'), minimap: $('minimap'),
      stall: $('stall'), partner: $('partner'), scoreLabel: $('score-label'), menu: $('menu'), lobby: $('lobby'),
      screen: $('screen'), title: $('screen-title'), sub: $('screen-sub'), controls: $('controls'), cta: $('screen-cta'),
    };
    this.cache = {};
    this.hurtV = 0;
    this.bannerT = 0;
    this.toastT = 0;
    this.mm = this.el.minimap.getContext('2d');
    this.buildMinimapBase();
  }

  set(key, el, prop, value) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    el[prop] = value;
  }

  buildMinimapBase() {
    const L = this.game.level, S = 200, s = S / (L.half * 2);
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#0b1220';
    g.fillRect(0, 0, S, S);
    g.fillStyle = '#2b3a55';
    for (const b of L.buildings) {
      if (b.h <= 3) continue;
      g.fillRect((b.minX + L.half) * s, (b.minZ + L.half) * s, (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
    }
    this.mmBase = c;
    this.mmScale = s;
  }

  /** Players drawn on the minimap: everyone, or just yourself in versus. */
  minimapPlayers() {
    const { game } = this;
    return game.mode.minimapShowsOthers ? game.players : [game.player];
  }

  drawMinimap() {
    const { game } = this, g = this.mm, s = this.mmScale, h = game.level.half;
    const X = (x) => (x + h) * s, Z = (z) => (z + h) * s;
    g.drawImage(this.mmBase, 0, 0);
    for (const e of game.enemies.list) {
      if (!e.alive || e.type === 'crate') continue;
      if (e.type === 'jammer') {
        g.fillStyle = Math.floor(game.time * 4) % 2 ? '#ffd24a' : '#ff8a2a';
        g.fillRect(X(e.pos.x) - 4, Z(e.pos.z) - 4, 8, 8);
      } else if (e.type === 'boss') {
        g.fillStyle = '#ff7a1a';
        g.beginPath(); g.arc(X(e.pos.x), Z(e.pos.z), 6, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = '#ff3a4a';
        g.fillRect(X(e.pos.x) - 1.5, Z(e.pos.z) - 1.5, 3, 3);
      }
    }
    g.fillStyle = '#4dff7a';
    for (const p of game.pickups.list) g.fillRect(X(p.g.position.x) - 1.5, Z(p.g.position.z) - 1.5, 3, 3);
    for (const p of this.minimapPlayers()) {
      if (p.dead) continue;
      g.save();
      g.translate(X(p.pos.x), Z(p.pos.z));
      g.rotate(-p.aimYaw + Math.PI);
      g.fillStyle = p === game.player ? '#8ff7ff' : '#ffa45a';
      g.beginPath(); g.moveTo(0, -6); g.lineTo(4, 4); g.lineTo(-4, 4); g.closePath(); g.fill();
      g.restore();
    }
  }

  showScreen(title, sub, cta, showControls = false) {
    this.el.title.textContent = title;
    this.el.sub.innerHTML = sub;
    // Phones have no R key or mouse: "PRESS R OR CLICK TO ..." / "CLICK OR PRESS P TO ..." become "TAP TO ...".
    this.el.cta.textContent = this.game.input.touch?.enabled ? cta.replace(/PRESS \S+ OR CLICK|CLICK OR PRESS \S+|CLICK/, 'TAP') : cta;
    this.el.controls.classList.toggle('hidden', !showControls);
    this.el.cta.classList.remove('hidden');
    this.el.menu.classList.add('hidden');
    this.el.lobby.classList.add('hidden');
    this.el.screen.classList.remove('hidden');
  }

  hideScreen() { this.el.screen.classList.add('hidden'); }

  setPlaying(on) {
    this.el.hud.classList.toggle('hidden', !on);
    this.el.crosshair.classList.toggle('hidden', !on);
  }

  banner(text, dur = 2.5) {
    this.el.banner.textContent = text;
    this.el.banner.style.opacity = 1;
    this.bannerT = dur;
  }

  toast(text) {
    this.el.toast.textContent = text;
    this.el.toast.style.opacity = 1;
    this.toastT = 1.2;
  }

  hurt() { this.hurtV = 0.8; }

  update(dt) {
    const { game, el } = this, p = game.player;
    const hpPct = Math.round((p.hp / p.maxHp) * 100);
    this.set('hp', el.hp.style, 'width', hpPct + '%');
    this.set('hpLow', el.hp, 'className', hpPct < 30 ? 'low' : '');
    this.set('mode', el.mode, 'textContent', 'MODE: ' + p.stats.label);
    this.set('mis', el.missiles, 'textContent', 'MISSILES: ' + p.missiles);
    const rival = game.players.find((q) => q !== p);
    // The HUD elements outlive a match, so always set mode-specific lines (never leave last match's).
    const versus = game.mode.name === 'versus' && rival;
    const coop = game.mode.name === 'coop' && rival;
    this.set('scoreLabel', el.scoreLabel, 'textContent', versus ? 'KILLS' : 'SCORE');
    this.set('score', el.score, 'textContent', versus ? `YOU ${p.kills} — ${rival.kills} RIVAL` : String(game.score));
    this.set('partnerOn', el.partner, 'className', coop ? 'stat' : 'stat hidden');
    if (coop) {
      const txt = rival.dead ? 'PARTNER  DOWN — respawning' : `PARTNER  ${Math.round((rival.hp / rival.maxHp) * 100)}%`;
      this.set('partner', el.partner, 'textContent', txt);
    }
    this.set('obj', el.objective, 'textContent', game.objectiveText());
    const boss = game.boss;
    const showBoss = !!(boss && boss.alive);
    this.set('bossOn', el.bossBar, 'className', showBoss ? '' : 'hidden');
    if (showBoss) this.set('bossHp', el.bossFill.style, 'width', (boss.hp / boss.maxHp) * 100 + '%');

    el.crosshair.style.left = game.input.mouse.x + 'px';
    el.crosshair.style.top = game.input.mouse.y + 'px';

    this.hurtV = Math.max(0, this.hurtV - dt * 2);
    const lowPulse = hpPct < 30 && !p.dead ? 0.25 + 0.15 * Math.sin(game.time * 6) : 0;
    el.vignette.style.opacity = Math.max(this.hurtV, lowPulse).toFixed(2);
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) el.banner.style.opacity = 0; }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) el.toast.style.opacity = 0; }
    const stalled = game.role === 'guest' && game.state === 'playing' && game.lastSnapAt &&
      performance.now() - game.lastSnapAt > 2000;
    this.set('stall', el.stall, 'className', stalled ? '' : 'hidden');
    this.drawMinimap();
  }
}
