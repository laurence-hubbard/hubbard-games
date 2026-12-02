// Sprint Huddle front end: sign in, live state over a streamed event feed, voting, retro board, admin tools.

const $ = (id) => document.getElementById(id);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NGROK = { 'ngrok-skip-browser-warning': '1' }; // skip ngrok's free-tier warning page on API calls

const TYPE_INFO = {
  choice: { icon: '☝️', label: 'Pick one', help: 'Choose one option.' },
  dots: { icon: '🔵', label: 'Dot voting', help: 'Spread your dots. Stack them on what matters most.' },
  scale: { icon: '🎚️', label: 'Slider', help: 'Slide to your number.' },
  matrix: { icon: '🧮', label: 'Continue / Pause / Stop', help: 'Give each item a verdict.' },
  poker: { icon: '🃏', label: 'Planning poker', help: 'Pick a card. Everyone flips together.' },
  fist: { icon: '✊', label: 'Fist of five', help: 'How confident are you?' },
  agree: { icon: '⚖️', label: 'Agree / disagree', help: 'How much do you agree?' },
};
const AGREE = [
  { v: -2, face: '😠', label: 'Strongly disagree', color: '#e03131' },
  { v: -1, face: '🙁', label: 'Disagree', color: '#ff8787' },
  { v: 0, face: '😐', label: 'Neutral', color: '#adb5bd' },
  { v: 1, face: '🙂', label: 'Agree', color: '#69db7c' },
  { v: 2, face: '😍', label: 'Strongly agree', color: '#2f9e44' },
];
const FIST = ['✊', '☝️', '✌️', '🤟', '🖖', '🖐️'];
const FIST_LABEL = ['Block', 'Big concerns', 'Some concerns', 'OK', 'Good', 'All in'];
const REACTIONS = ['👍', '👎', '🎉', '🔥', '😂', '🤔', '😱', '❤️', '👏', '🚀', '🙈', '💯'];
const COLUMNS = [
  { id: 'well', icon: '🌞', label: 'Went well' },
  { id: 'better', icon: '🌧️', label: 'To improve' },
  { id: 'ideas', icon: '💡', label: 'Ideas' },
  { id: 'kudos', icon: '🙌', label: 'Kudos' },
];
const TEMPLATES = [
  { name: '💼 BAU this sprint', type: 'scale', title: 'How much of this sprint should go on BAU?', min: 0, max: 100, step: 5, unit: '%', timer: 90, hidden: true },
  { name: '🗺️ Quarterly projects', type: 'matrix', title: 'Quarterly projects: continue, pause or stop?', options: 'Project A\nProject B\nProject C', columns: 'Continue\nPause\nStop', timer: 180, hidden: true },
  { name: '🎯 Prioritise', type: 'dots', title: 'Where should we focus this sprint?', options: 'Project A\nProject B\nProject C\nTech debt', dots: 3, timer: 120, hidden: false },
  { name: '✊ Sprint confidence', type: 'fist', title: 'How confident are we in this sprint plan?', timer: 60, hidden: true },
  { name: '🃏 Estimate a story', type: 'poker', title: 'Estimate: ', timer: 60, hidden: true },
  { name: '⚖️ Retro statement', type: 'agree', title: 'This sprint went well', timer: 45, hidden: false },
  { name: '🍕 Team lunch', type: 'choice', title: 'Team lunch this Friday?', options: 'Pizza\nSushi\nTacos\nSalad', timer: 30, hidden: false },
];

let token = localStorage.getItem('huddle-token');
if (!token) { token = crypto.getRandomValues(new Uint32Array(4)).join('-'); localStorage.setItem('huddle-token', token); }
let S = null; // latest state from the server
let clockOffset = 0; // server clock - our clock (ms)
let signedIn = false;
let tab = 'live';
let liveKey = '';
const localVotes = {}; // round id -> my vote as I'm editing it (so fast clicks don't fight the server)
let muted = localStorage.getItem('huddle-muted') === '1';

// ------------------------------------------------------------------ server calls

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...NGROK }, body: JSON.stringify({ token, ...body }) });
  const j = await r.json().catch(() => ({ error: 'The server sent something odd. Try again.' }));
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.code = j.code; throw e; }
  return j;
}

/** An action; errors become a toast (returns null). */
async function act(type, extra = {}) {
  try {
    const res = await api('/api/action', { type, ...extra });
    pollNow = true; // poll mode: show the result of my own action immediately
    return res;
  } catch (e) {
    if (e.code === 'signed_out') showJoin();
    else if (e.code !== 'slow_down') toast(e.message, 'error');
    return null;
  }
}

let gotState = false;
let pollMode = new URLSearchParams(location.search).has('poll'); // ?poll forces the fallback

/** Live updates: a streamed event feed, or (if something on the network holds the stream back) polling every second. */
async function stream() {
  while (signedIn && !pollMode) {
    const abort = new AbortController();
    gotState = false;
    const watchdog = setTimeout(() => { if (!gotState) { pollMode = true; abort.abort(); } }, 4000);
    try {
      const r = await fetch('/api/events?token=' + encodeURIComponent(token), { headers: NGROK, cache: 'no-store', signal: abort.signal });
      if (r.status === 401) { clearTimeout(watchdog); if (!(await rejoin())) return; continue; }
      if (!r.ok || !r.body) throw new Error('stream failed');
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { handleEvent(buf.slice(0, i)); buf = buf.slice(i + 2); }
      }
    } catch { /* network blip or watchdog: retry / fall back below */ }
    clearTimeout(watchdog);
    if (!signedIn) return;
    if (pollMode) break;
    $('offline').classList.remove('hidden');
    await sleep(1500);
  }
  if (signedIn && pollMode) poll();
}

async function poll() {
  let since = -1;
  while (signedIn) {
    try {
      const r = await fetch(`/api/poll?token=${encodeURIComponent(token)}&since=${since}`, { headers: NGROK, cache: 'no-store' });
      if (r.status === 401) { if (!(await rejoin())) return; continue; }
      const d = await r.json();
      for (const e of d.events) dispatch(e.event, e.data);
      since = d.seq;
      onState(d.state);
    } catch {
      $('offline').classList.remove('hidden');
    }
    // Every 2s while the tab is visible; a background tab checks only every 15s (saves requests on metered tunnels).
    const until = Date.now() + (document.hidden ? 15000 : 2000);
    while (Date.now() < until && !(pollNow && !document.hidden)) await sleep(200);
    pollNow = false;
  }
}
let pollNow = false;
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollNow = true; }); // catch up as soon as the tab is back

function handleEvent(chunk) {
  let ev = 'message', data = '';
  for (const line of chunk.split('\n')) {
    if (line.startsWith('event: ')) ev = line.slice(7);
    else if (line.startsWith('data: ')) data += line.slice(6);
  }
  if (!data) return;
  dispatch(ev, JSON.parse(data));
}

function dispatch(ev, d) {
  if (ev === 'state') onState(d);
  else if (ev === 'react') floatReaction(d);
  else if (ev === 'nudge') onNudge(d);
  else if (ev === 'reveal') onReveal(d);
}

// ------------------------------------------------------------------ sign in

function showJoin(msg = '') {
  signedIn = false;
  $('app').classList.add('hidden');
  $('join').classList.remove('hidden');
  $('join-name').value = localStorage.getItem('huddle-name') || '';
  $('join-error').textContent = msg;
  $('join-name').focus();
}

async function join(name, code) {
  const me = await api('/api/join', { name, code: code || undefined });
  localStorage.setItem('huddle-name', me.name);
  signedIn = true;
  $('join').classList.add('hidden');
  $('app').classList.remove('hidden');
  if (!S) $('offline').classList.remove('hidden');
  if (pollMode) poll(); else stream();
  return me;
}

async function rejoin() {
  const name = localStorage.getItem('huddle-name');
  if (!name) { showJoin(); return false; }
  try { await api('/api/join', { name }); return true; } catch (e) { showJoin(e.message); return false; }
}

$('join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  unlockAudio();
  try {
    await join($('join-name').value, $('join-code').value);
  } catch (err) {
    if (err.code === 'need_code') { $('join-code-row').classList.remove('hidden'); $('join-code').focus(); }
    $('join-error').textContent = err.message;
  }
});

$('sign-out').addEventListener('click', () => {
  localStorage.removeItem('huddle-name');
  localStorage.setItem('huddle-token', (token = crypto.getRandomValues(new Uint32Array(4)).join('-')));
  location.reload();
});

// ------------------------------------------------------------------ state

function liveRound() { return S && S.rounds.find((r) => r.id === S.live); }

function onState(d) {
  gotState = true;
  $('offline').classList.add('hidden');
  const before = liveRound();
  clockOffset = d.now - Date.now();
  S = d;
  const now = liveRound();
  if (now && now.status === 'open' && (!before || before.id !== now.id || before.status !== 'open')) {
    if (tab !== 'live') switchTab('live');
    if (!S.me.admin) toast(`${TYPE_INFO[now.type].icon} New vote: ${now.title}`);
    sound('ding');
  }
  render();
}

function render() {
  document.body.classList.toggle('admin', S.me.admin);
  $('room-title').textContent = S.title;
  document.title = `${S.title} · Sprint Huddle`;
  const me = S.people.find((p) => p.id === S.me.id);
  $('me-chip').innerHTML = `${avatar(me)} <b>${h(S.me.name)}</b>${S.me.admin ? ' <span class="pill">admin</span>' : ''}`;
  renderPeople();
  renderLive();
  renderBoard();
  renderResults();
  if (S.me.admin) renderAgenda();
  else if (tab === 'agenda') switchTab('live');
}

function initials(name) { return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(); }
function avatar(p, extra = '') {
  if (!p) return '';
  return `<span class="avatar ${p.online ? '' : 'away'} ${extra}" style="background:${p.color}" title="${h(p.name)}${p.online ? '' : ' (away)'}">${h(initials(p.name))}${p.admin ? '<i class="crown">👑</i>' : ''}</span>`;
}
const person = (id) => S.people.find((p) => p.id === id);
const personByName = (name) => S.people.find((p) => p.name === name);

function renderPeople() {
  const r = liveRound(), voting = r && r.status === 'open';
  const sorted = [...S.people].sort((a, b) => b.online - a.online);
  $('people').innerHTML = sorted.map((p) => {
    const voted = voting && r.voters.includes(p.id);
    return `<span class="who">${avatar(p, voted ? 'voted' : voting && p.online ? 'waiting' : '')}${voted ? '<i class="tick">✓</i>' : ''}</span>`;
  }).join('') + `<span class="count">${S.people.filter((p) => p.online).length} here</span>`;
}

// ------------------------------------------------------------------ tabs

function switchTab(t) {
  tab = t;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('active', b.dataset.tab === t);
  for (const id of ['live', 'board', 'results', 'agenda']) $('tab-' + id).classList.toggle('hidden', id !== t);
}
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => switchTab(b.dataset.tab));

// ------------------------------------------------------------------ live vote

function renderLive() {
  const r = liveRound();
  const key = r ? `${r.id}:${r.status}:${S.me.admin}:${unrun().length}` : `none:${S.me.admin}:${S.rounds.map((x) => x.id + x.status).join()}:${JSON.stringify(S.agenda || [])}`;
  const el = $('tab-live');
  if (key !== liveKey) {
    liveKey = key;
    el.innerHTML = r ? liveSkeleton(r) : idleHTML();
    if (r && r.status === 'open') { delete localVotes[r.id]; $('vote-area').appendChild(buildControl(r)); }
    bindAdminButtons(el);
  }
  if (!r) return;
  if (r.status === 'open') syncControl(r);
  const voters = r.voters.length, online = S.people.filter((p) => p.online).length;
  $('live-progress').innerHTML = r.status === 'open'
    ? `<div class="progress"><div style="width:${online ? Math.min(100, (voters / online) * 100) : 0}%"></div></div>
       <span><b>${voters}</b> of ${online} voted${r.hidden ? ' · votes stay hidden until the end 🤫' : ''}</span>`
    : `<span>Voting closed · <b>${voters}</b> vote${voters === 1 ? '' : 's'}</span>`;
  const showResults = r.status === 'closed' || !r.hidden;
  $('live-results').innerHTML = showResults ? resultsHTML(r) : hiddenHTML(r);
  const nudge = el.querySelector('[data-do="nudge"]');
  if (nudge) nudge.textContent = `👋 Nudge (${S.people.filter((p) => p.online && !p.admin && !r.voters.includes(p.id)).length})`;
}

function liveSkeleton(r) {
  const info = TYPE_INFO[r.type];
  const admin = S.me.admin ? (r.status === 'open'
    ? `<button class="btn primary" data-do="close" data-id="${r.id}">⏹ Close &amp; reveal</button>
       <button class="btn" data-do="extend" data-id="${r.id}" data-s="30">+30s</button>
       <button class="btn" data-do="extend" data-id="${r.id}" data-s="60">+1 min</button>
       <button class="btn" data-do="nudge">👋 Nudge</button>`
    : `<button class="btn" data-do="reopen" data-id="${r.id}">↻ Reopen</button>
       ${unrun().length ? `<button class="btn primary" data-do="next">▶ Next on agenda: ${h(unrun()[0].title.slice(0, 40))}</button>` : ''}
       <button class="btn" data-do="revote" data-id="${r.id}">🔁 Re-vote</button>
       <button class="btn" data-do="unfocus">Clear the stage</button>`) : '';
  return `<div class="stage ${r.status}">
    <div class="stage-head">
      <div>
        <span class="badge">${info.icon} ${info.label}</span>
        <h1>${h(r.title)}${runTag(r)}</h1>
        <p class="hint">${r.status === 'open' ? info.help + (r.type === 'dots' ? ` You have ${r.dots} dot${r.dots === 1 ? '' : 's'}.` : '') : 'Here is what the team said.'}</p>
      </div>
      ${r.status === 'open' && r.endsAt ? timerHTML(r) : ''}
    </div>
    ${r.status === 'open' ? '<div id="vote-area"></div>' : ''}
    <div id="live-progress" class="live-progress"></div>
    <div id="live-results" class="results"></div>
    ${admin ? `<div class="admin-bar">${admin}</div>` : ''}
  </div>`;
}

function idleHTML() {
  const drafts = S.agenda || [];
  const last = [...S.rounds].reverse().find((r) => r.status === 'closed');
  if (S.me.admin) {
    return `<div class="idle"><div class="idle-emoji">🎬</div><h1>Ready when you are</h1>
      ${drafts.length ? `<p>Launch something from your agenda:</p><div class="draft-list">${drafts.map(draftRow).join('')}</div>`
        : '<p>Nothing on the agenda yet. Quick start:</p>'}
      <div class="templates big">${TEMPLATES.map((t, i) => `<button class="chip" data-do="template-launch" data-i="${i}">${t.name}</button>`).join('')}</div>
      <p class="hint">Quick start launches a template straight away. To change the wording first, use the 🛠️ Agenda tab.</p></div>`;
  }
  return `<div class="idle"><div class="idle-emoji bob">☕</div><h1>Waiting for the next vote…</h1>
    <p>Laurence will launch it in a moment. Meanwhile, add thoughts to the 🧠 Retro board, or throw a reaction 👇</p>
    ${last ? `<div class="last"><p class="hint">Last result: <b>${h(last.title)}</b></p><div class="results">${resultsHTML(last)}</div></div>` : ''}</div>`;
}

const unrun = () => (S.agenda || []).filter((a) => !a.runs);
const runTag = (r) => (r.run > 1 ? ` <span class="badge revote">🔁 Re-vote #${r.run}</span>` : '');

/** An agenda item: stays on the agenda after launching so it can be re-voted later. */
function draftRow(a, i, all) {
  const status = a.liveNow ? '<span class="pill live">● live</span>' : a.runs ? `<span class="hint">run ${a.runs}×</span>` : '<span class="hint">not run yet</span>';
  return `<div class="draft ${a.runs ? 'ran' : ''}"><span class="badge">${TYPE_INFO[a.type].icon}</span><span class="grow">${h(a.title)}</span>
    ${status}<span class="hint">${a.timer ? fmtTime(a.timer) : 'no timer'}</span>
    <button class="btn small primary" data-do="alaunch" data-id="${a.id}">${a.runs ? '🔁 Re-vote' : '🚀 Launch'}</button>
    ${all ? `<button class="icon-btn" data-do="amove" data-id="${a.id}" data-by="-1" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
    <button class="icon-btn" data-do="amove" data-id="${a.id}" data-by="1" title="Move down" ${i === all.length - 1 ? 'disabled' : ''}>↓</button>` : ''}
    <button class="icon-btn" data-do="adelete" data-id="${a.id}" title="Remove from agenda">🗑</button></div>`;
}

function hiddenHTML(r) {
  const cards = r.voters.map((id) => person(id)).filter(Boolean)
    .map((p) => `<div class="face-down" style="--c:${p.color}"><span>${h(initials(p.name))}</span></div>`).join('');
  return `<div class="face-downs">${cards || '<p class="hint">No votes yet…</p>'}</div>`;
}

function timerHTML(r) {
  return `<div class="timer" data-ends="${r.endsAt * 1000}" data-total="${r.timer}">
    <svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="44"/><circle class="fg" cx="50" cy="50" r="44"/></svg>
    <span class="t">--</span></div>`;
}

function bindAdminButtons(root) {
  for (const b of root.querySelectorAll('[data-do]')) {
    b.addEventListener('click', async () => {
      const id = b.dataset.id;
      switch (b.dataset.do) {
        case 'close': return act('round_close', { id });
        case 'extend': return act('round_extend', { id, seconds: Number(b.dataset.s) });
        case 'reopen': return act('round_reopen', { id });
        case 'alaunch': return act('agenda_launch', { id });
        case 'adelete': return act('agenda_delete', { id });
        case 'amove': return act('agenda_move', { id, by: Number(b.dataset.by) });
        case 'revote': return act('round_revote', { id });
        case 'delete': return act('round_delete', { id });
        case 'unfocus': return act('round_unfocus');
        case 'next': { const d = unrun()[0]; return d && act('agenda_launch', { id: d.id }); }
        case 'nudge': { const res = await act('nudge'); if (res) toast(res.nudged ? `👋 Nudged ${res.nudged} ${res.nudged === 1 ? 'person' : 'people'}` : 'Everyone has voted 🎉'); return; }
        case 'template-launch': { const t = TEMPLATES[b.dataset.i]; return act('round_create', { round: specFromTemplate(t), launch: true }); }
      }
    });
  }
}

// ------------------------------------------------------------------ vote controls

function setVote(r, value) {
  localVotes[r.id] = value;
  syncControl(r);
  sound('click');
  clearTimeout(setVote.timer);
  setVote.timer = setTimeout(() => act('vote', { roundId: r.id, value }), r.type === 'scale' ? 200 : 0);
}
const myVote = (r) => (r.id in localVotes ? localVotes[r.id] : r.mine);

function buildControl(r) {
  const wrap = document.createElement('div');
  wrap.className = 'control control-' + r.type;
  const btn = (html, cls, onClick, title = '') => {
    const b = document.createElement('button');
    b.className = cls;
    b.innerHTML = html;
    b.title = title;
    b.addEventListener('click', onClick);
    wrap.appendChild(b);
    return b;
  };
  if (r.type === 'choice') {
    r.options.forEach((o, i) => btn(`<span class="dot"></span>${h(o)}`, 'opt', () => setVote(r, myVote(r) === i ? null : i)).dataset.v = i);
  } else if (r.type === 'dots') {
    wrap.innerHTML = `<div class="dots-left"></div>` + r.options.map((o, i) => `
      <div class="dot-row" data-i="${i}"><span class="grow">${h(o)}</span>
        <button class="round-btn minus" data-i="${i}">−</button><span class="dots"></span><button class="round-btn plus" data-i="${i}">+</button></div>`).join('');
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('.round-btn');
      if (!b) return;
      const i = Number(b.dataset.i), cur = [...(myVote(r) || r.options.map(() => 0))];
      const used = cur.reduce((a, c) => a + c, 0);
      if (b.classList.contains('plus')) { if (used >= r.dots) { toast('Out of dots! Take one back first.'); return; } cur[i]++; }
      else if (cur[i] > 0) cur[i]--;
      else return;
      setVote(r, cur.some((x) => x) ? cur : null);
    });
  } else if (r.type === 'scale') {
    wrap.innerHTML = `<div class="scale-value"><b>–</b><span>${h(r.unit)}</span></div>
      <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${(r.min + r.max) / 2}" />
      <div class="scale-ends"><span>${r.min}${h(r.unit)}</span><span>${r.max}${h(r.unit)}</span></div>
      <p class="hint scale-hint">Drag the slider to vote.</p>`;
    const range = wrap.querySelector('input');
    range.addEventListener('input', () => setVote(r, Number(range.value)));
  } else if (r.type === 'matrix') {
    wrap.innerHTML = `<table class="matrix"><tr><th></th>${r.columns.map((c) => `<th>${h(c)}</th>`).join('')}</tr>
      ${r.options.map((o, i) => `<tr><td>${h(o)}</td>${r.columns.map((c, j) => `<td><button class="pill-btn col-${j}" data-i="${i}" data-j="${j}">${h(c)}</button></td>`).join('')}</tr>`).join('')}</table>`;
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('.pill-btn');
      if (!b) return;
      const i = Number(b.dataset.i), j = Number(b.dataset.j), cur = [...(myVote(r) || r.options.map(() => null))];
      cur[i] = cur[i] === j ? null : j;
      setVote(r, cur.some((x) => x !== null) ? cur : null);
    });
  } else if (r.type === 'poker') {
    S.poker.forEach((c) => (btn(`<span>${h(c)}</span>`, 'card', () => setVote(r, myVote(r) === c ? null : c)).dataset.v = c));
  } else if (r.type === 'fist') {
    FIST.forEach((f, i) => (btn(`<span class="big-emoji">${f}</span><b>${i}</b><small>${FIST_LABEL[i]}</small>`, 'face-btn', () => setVote(r, myVote(r) === i ? null : i)).dataset.v = i));
  } else if (r.type === 'agree') {
    AGREE.forEach((a) => (btn(`<span class="big-emoji">${a.face}</span><small>${a.label}</small>`, 'face-btn', () => setVote(r, myVote(r) === a.v ? null : a.v)).dataset.v = a.v));
  }
  const clear = document.createElement('button');
  clear.className = 'link clear-vote';
  clear.textContent = 'Clear my vote';
  clear.addEventListener('click', () => setVote(r, null));
  wrap.appendChild(clear);
  return wrap;
}

function syncControl(r) {
  const wrap = document.querySelector('#vote-area .control');
  if (!wrap) return;
  const mine = myVote(r);
  wrap.querySelector('.clear-vote').classList.toggle('hidden', mine == null);
  if (['choice', 'poker', 'fist', 'agree'].includes(r.type)) {
    for (const b of wrap.querySelectorAll('[data-v]')) b.classList.toggle('selected', mine != null && String(mine) === b.dataset.v);
  } else if (r.type === 'dots') {
    const cur = mine || r.options.map(() => 0), used = cur.reduce((a, c) => a + c, 0);
    wrap.querySelector('.dots-left').innerHTML = `Your dots: ${'<i class="d on"></i>'.repeat(r.dots - used)}${'<i class="d"></i>'.repeat(used)} <b>${r.dots - used}</b> left`;
    for (const row of wrap.querySelectorAll('.dot-row')) {
      const n = cur[row.dataset.i];
      row.querySelector('.dots').innerHTML = n ? '<i class="d on"></i>'.repeat(n) : '<span class="hint">0</span>';
      row.classList.toggle('selected', n > 0);
    }
  } else if (r.type === 'scale') {
    const range = wrap.querySelector('input');
    if (mine != null && document.activeElement !== range) range.value = mine;
    wrap.querySelector('.scale-value b').textContent = mine == null ? '–' : mine;
    wrap.querySelector('.scale-hint').textContent = mine == null ? 'Drag the slider to vote.' : 'Got it ✓ You can keep adjusting until time runs out.';
    wrap.classList.toggle('voted', mine != null);
  } else if (r.type === 'matrix') {
    const cur = mine || [];
    for (const b of wrap.querySelectorAll('.pill-btn')) b.classList.toggle('selected', cur[b.dataset.i] === Number(b.dataset.j));
  }
}

// ------------------------------------------------------------------ results

const nameChips = (names) => names.map((n) => { const p = personByName(n); return p ? avatar(p, 'tiny') : ''; }).join('');
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const round1 = (x) => Math.round(x * 10) / 10;

function bars(rows, total, { sort = false } = {}) {
  const list = rows.map((r, i) => ({ ...r, i }));
  if (sort) list.sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...list.map((r) => r.n));
  return `<div class="bars">${list.map((r) => `
    <div class="bar-row ${r.n === max && r.n > 0 ? 'top' : ''}">
      <div class="bar-label">${r.n === max && r.n > 0 ? '👑 ' : ''}${h(r.label)}</div>
      <div class="bar"><div class="fill" style="width:${(r.n / max) * 100}%;${r.color ? `background:${r.color}` : ''}"></div>
        <span class="bar-n">${r.n}${total ? ` <small>(${Math.round((r.n / total) * 100)}%)</small>` : ''}</span></div>
      <div class="bar-who">${nameChips(r.names || [])}</div>
    </div>`).join('')}</div>`;
}

function resultsHTML(r) {
  const votes = r.votes;
  if (!votes.length) return '<p class="hint">No votes.</p>';
  const by = (pred) => votes.filter(pred).map((v) => v.name);
  switch (r.type) {
    case 'choice':
      return bars(r.options.map((o, i) => ({ label: o, n: by((v) => v.value === i).length, names: by((v) => v.value === i) })), votes.length);
    case 'dots':
      return bars(r.options.map((o, i) => ({
        label: o, n: votes.reduce((a, v) => a + (v.value[i] || 0), 0),
        names: votes.flatMap((v) => Array(v.value[i] || 0).fill(v.name)),
      })), 0, { sort: true });
    case 'scale': {
      const vals = votes.map((v) => v.value), span = r.max - r.min;
      const seen = {};
      const pins = votes.map((v) => {
        const k = v.value, stack = (seen[k] = (seen[k] || 0) + 1) - 1, p = personByName(v.name);
        return `<div class="pin" style="left:${((v.value - r.min) / span) * 100}%;bottom:${stack * 30}px" title="${h(v.name)}: ${v.value}${h(r.unit)}">${p ? avatar(p, 'tiny') : ''}<b>${v.value}</b></div>`;
      }).join('');
      const md = median(vals), mn = round1(mean(vals));
      return `<div class="headline">Team says <b>${md}${h(r.unit)}</b> <small>(median)</small></div>
        <div class="scale-line"><div class="track"></div>${pins}
          <div class="marker" style="left:${((md - r.min) / span) * 100}%"><span>median</span></div></div>
        <div class="stats"><span>Average <b>${mn}${h(r.unit)}</b></span><span>Range <b>${Math.min(...vals)}–${Math.max(...vals)}${h(r.unit)}</b></span><span><b>${vals.length}</b> votes</span></div>`;
    }
    case 'matrix': {
      const rows = r.options.map((o, i) => {
        const counts = r.columns.map((_, j) => votes.filter((v) => v.value[i] === j));
        const max = Math.max(...counts.map((c) => c.length));
        const winners = counts.map((c, j) => (c.length === max && max > 0 ? j : -1)).filter((j) => j >= 0);
        const verdict = !max ? '—' : winners.length > 1 ? '🤷 Split' : r.columns[winners[0]];
        return `<tr><td class="row-label">${h(o)}</td>${counts.map((c, j) => `
          <td class="heat col-${j}" style="--a:${max ? c.length / votes.length : 0}" title="${h(c.map((v) => v.name).join(', '))}"><b>${c.length}</b></td>`).join('')}
          <td class="verdict ${winners.length === 1 ? 'col-' + winners[0] : ''}">${h(verdict)}</td></tr>`;
      }).join('');
      return `<table class="matrix results-matrix"><tr><th></th>${r.columns.map((c) => `<th>${h(c)}</th>`).join('')}<th>Verdict</th></tr>${rows}</table>`;
    }
    case 'poker': {
      const num = (c) => (c === '½' ? 0.5 : Number(c));
      const numeric = votes.filter((v) => !Number.isNaN(num(v.value)));
      const vals = numeric.map((v) => num(v.value));
      const same = votes.every((v) => v.value === votes[0].value);
      let talk = '';
      if (vals.length > 1 && !same) {
        const lo = numeric.filter((v) => num(v.value) === Math.min(...vals)), hi = numeric.filter((v) => num(v.value) === Math.max(...vals));
        talk = `<p class="callout">🗣️ ${h(lo.map((v) => v.name).join(' & '))} (${h(lo[0].value)}) and ${h(hi.map((v) => v.name).join(' & '))} (${h(hi[0].value)}): what do you each know?</p>`;
      }
      const deckNums = S.poker.map(num).filter((x) => !Number.isNaN(x));
      const suggest = vals.length ? deckNums.find((x) => x >= mean(vals)) : null;
      return `<div class="flipped">${votes.map((v) => { const p = personByName(v.name); return `<div class="card flip" style="--c:${p ? p.color : '#888'}"><span>${h(v.value)}</span><small>${h(v.name)}</small></div>`; }).join('')}</div>
        ${same ? '<div class="headline">🎉 Consensus!</div>' : vals.length ? `<div class="stats"><span>Average <b>${round1(mean(vals))}</b></span><span>Suggested <b>${suggest === 0.5 ? '½' : suggest}</b></span></div>` : ''}${talk}`;
    }
    case 'fist': {
      const vals = votes.map((v) => v.value);
      const low = votes.filter((v) => v.value <= 2);
      return `${bars(FIST.map((f, i) => ({ label: `${f} ${i} · ${FIST_LABEL[i]}`, n: by((v) => v.value === i).length, names: by((v) => v.value === i) })), votes.length)}
        <div class="stats"><span>Average <b>${round1(mean(vals))}</b> / 5</span></div>
        ${low.length ? `<p class="callout">⚠️ ${h(low.map((v) => v.name).join(', '))} ${low.length === 1 ? 'has' : 'have'} concerns. Worth hearing them out before committing.</p>` : '<div class="headline">💪 The team is in!</div>'}`;
    }
    case 'agree': {
      const counts = AGREE.map((a) => votes.filter((v) => v.value === a.v));
      const net = votes.reduce((a, v) => a + v.value, 0);
      const verdict = net > 0 ? '👍 The team agrees' : net < 0 ? '👎 The team disagrees' : '🤷 The team is split';
      return `<div class="headline">${verdict}</div>
        <div class="stack">${counts.map((c, i) => c.length ? `<div style="flex:${c.length};background:${AGREE[i].color}" title="${AGREE[i].label}: ${h(c.map((v) => v.name).join(', '))}">${AGREE[i].face} ${c.length}</div>` : '').join('')}</div>
        ${bars(AGREE.map((a, i) => ({ label: `${a.face} ${a.label}`, n: counts[i].length, names: counts[i].map((v) => v.name), color: a.color })).reverse(), votes.length)}`;
    }
  }
  return '';
}

function renderResults() {
  const closed = S.rounds.filter((r) => r.status === 'closed').reverse();
  $('results').innerHTML = closed.length ? closed.map((r) => `
    <div class="panel result-card">
      <div class="result-head"><span class="badge">${TYPE_INFO[r.type].icon} ${TYPE_INFO[r.type].label}</span>
        <h2>${h(r.title)}${runTag(r)}</h2><span class="hint">${new Date(r.closedAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        ${S.me.admin ? `<span class="grow"></span><button class="btn small" data-do="revote" data-id="${r.id}" title="Start a fresh vote on the same question">🔁 Re-vote</button><button class="btn small" data-do="reopen" data-id="${r.id}" title="Reopen this vote, keeping its votes">↻ Reopen</button><button class="btn small" data-do="delete" data-id="${r.id}">🗑</button>` : ''}</div>
      <div class="results">${resultsHTML(r)}</div></div>`).join('')
    : '<div class="idle"><div class="idle-emoji">📊</div><p>Finished votes will appear here.</p></div>';
  bindAdminButtons($('results'));
}

// ------------------------------------------------------------------ markdown summary

function summaryMarkdown() {
  const lines = [`# ${S.title} (${new Date().toLocaleDateString()})`, ''];
  for (const r of S.rounds.filter((x) => x.status === 'closed')) {
    lines.push(`## ${r.title}${r.run > 1 ? ` (re-vote #${r.run})` : ''}`, `_${TYPE_INFO[r.type].label} · ${r.votes.length} votes_`, '');
    const vs = r.votes;
    if (!vs.length) { lines.push('No votes.', ''); continue; }
    if (r.type === 'choice') r.options.forEach((o, i) => lines.push(`- ${o}: ${vs.filter((v) => v.value === i).length}`));
    if (r.type === 'dots') r.options.map((o, i) => [o, vs.reduce((a, v) => a + (v.value[i] || 0), 0)]).sort((a, b) => b[1] - a[1]).forEach(([o, n]) => lines.push(`- ${o}: ${n} dots`));
    if (r.type === 'scale') { const vals = vs.map((v) => v.value); lines.push(`- Median **${median(vals)}${r.unit}**, average ${round1(mean(vals))}${r.unit}, range ${Math.min(...vals)}–${Math.max(...vals)}${r.unit}`); }
    if (r.type === 'matrix') r.options.forEach((o, i) => lines.push(`- ${o}: ${r.columns.map((c, j) => `${c} ${vs.filter((v) => v.value[i] === j).length}`).join(', ')}`));
    if (r.type === 'poker') lines.push(`- ${vs.map((v) => `${v.name}: ${v.value}`).join(', ')}`);
    if (r.type === 'fist') lines.push(`- Average ${round1(mean(vs.map((v) => v.value)))} / 5 (${vs.map((v) => `${v.name} ${v.value}`).join(', ')})`);
    if (r.type === 'agree') AGREE.slice().reverse().forEach((a) => { const n = vs.filter((v) => v.value === a.v).length; if (n) lines.push(`- ${a.label}: ${n}`); });
    lines.push('');
  }
  if (S.cards.length) {
    lines.push('## Retro board', '');
    for (const col of COLUMNS) {
      const cards = S.cards.filter((c) => c.column === col.id).sort((a, b) => score(b) - score(a));
      if (!cards.length) continue;
      lines.push(`### ${col.icon} ${col.label}`);
      for (const c of cards) lines.push(`- ${c.text} (👍 ${c.agree.length} / 👎 ${c.disagree.length})`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

$('copy-summary').addEventListener('click', async () => {
  const text = summaryMarkdown();
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('📋 Summary copied. Paste it into your sprint notes.');
});

// ------------------------------------------------------------------ retro board

const score = (c) => c.agree.length - c.disagree.length;

function buildBoard() {
  $('board').innerHTML = COLUMNS.map((c) => `
    <div class="column col-${c.id}" data-col="${c.id}">
      <h3>${c.icon} ${c.label} <span class="n"></span></h3>
      <form class="add-card">
        <textarea maxlength="280" rows="2" placeholder="Add a card… (Enter to post)"></textarea>
        <div class="row"><label class="check"><input type="checkbox" /> anonymous</label><button class="btn small primary">Add</button></div>
      </form>
      <div class="cards"></div>
    </div>`).join('');
  for (const col of $('board').querySelectorAll('.column')) {
    const form = col.querySelector('form'), ta = form.querySelector('textarea');
    const post = async () => {
      const text = ta.value.trim();
      if (!text) return;
      if (await act('card_add', { column: col.dataset.col, text, anon: form.querySelector('input').checked })) { ta.value = ''; sound('pop'); }
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); post(); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post(); } });
  }
  $('board').addEventListener('click', (e) => {
    const b = e.target.closest('[data-card]');
    if (!b) return;
    const c = S.cards.find((x) => x.id === b.dataset.card);
    if (!c) return;
    const a = b.dataset.act;
    if (a === 'up' || a === 'down') {
      const want = a === 'up' ? 1 : -1;
      act('card_vote', { cardId: c.id, value: c.myVote === want ? 0 : want });
      sound('click');
    } else if (a === 'del') act('card_delete', { cardId: c.id });
    else if (a === 'spot') act('card_spotlight', { cardId: c.id, timer: 45 });
  });
}
buildBoard();
$('board-sort').addEventListener('change', () => S && renderBoard());
$('board-lock').addEventListener('click', () => act('board_lock', { locked: !S.boardLocked }));
$('board-clear').addEventListener('click', () => confirm('Remove every card from the board?') && act('board_clear'));

function renderBoard() {
  $('board-lock').textContent = S.boardLocked ? '🔓 Unlock board' : '🔒 Lock board';
  $('board-hint').textContent = S.boardLocked ? '🔒 The board is locked: no new cards, but you can still agree or disagree.' : "Add what's on your mind. Everyone can agree 👍 or disagree 👎.";
  for (const col of $('board').querySelectorAll('.column')) {
    col.querySelector('form').classList.toggle('hidden', S.boardLocked);
    let cards = S.cards.filter((c) => c.column === col.dataset.col);
    if ($('board-sort').checked) cards = [...cards].sort((a, b) => score(b) - score(a) || b.agree.length - a.agree.length);
    col.querySelector('.n').textContent = cards.length || '';
    col.querySelector('.cards').innerHTML = cards.map((c) => `
      <div class="retro-card ${c.mine ? 'mine' : ''}">
        <p>${h(c.text)}</p>
        <div class="card-foot">
          <span class="author">${c.author ? h(c.author) : '🕵️ Anonymous'}${c.mine && c.anon ? ' (you, anonymously)' : ''}</span>
          <span class="grow"></span>
          ${S.me.admin ? `<button class="icon-btn" data-card="${c.id}" data-act="spot" title="Put this to a team vote (45s)">🎯</button>` : ''}
          ${S.me.admin || c.mine ? `<button class="icon-btn" data-card="${c.id}" data-act="del" title="Remove">🗑</button>` : ''}
          <button class="vote-btn up ${c.myVote > 0 ? 'on' : ''}" data-card="${c.id}" data-act="up" title="${h(c.agree.join(', ') || 'Agree')}">👍 ${c.agree.length}</button>
          <button class="vote-btn down ${c.myVote < 0 ? 'on' : ''}" data-card="${c.id}" data-act="down" title="${h(c.disagree.join(', ') || 'Disagree')}">👎 ${c.disagree.length}</button>
        </div>
        ${c.agree.length + c.disagree.length ? `<div class="agree-meter"><div style="width:${(c.agree.length / (c.agree.length + c.disagree.length)) * 100}%"></div></div>` : ''}
      </div>`).join('') || '<p class="hint empty">Nothing yet</p>';
  }
}

// ------------------------------------------------------------------ agenda (admin)

let createType = 'choice';
const TYPE_FIELDS = { choice: ['options', 'hidden'], dots: ['options', 'dots', 'hidden'], scale: ['scale', 'hidden'], matrix: ['options', 'columns', 'hidden'], poker: [], fist: ['hidden'], agree: ['hidden'] };

function setCreateType(t) {
  createType = t;
  for (const b of $('types').children) b.classList.toggle('selected', b.dataset.t === t);
  for (const f of ['options', 'columns', 'dots', 'scale', 'hidden']) {
    for (const el of document.querySelectorAll('.opt-' + f)) el.classList.toggle('hidden', !TYPE_FIELDS[t].includes(f));
  }
  document.querySelector('.opt-options .hint').textContent = t === 'matrix' ? '(one item per line, e.g. your projects)' : '(one per line)';
}

$('types').innerHTML = Object.entries(TYPE_INFO).map(([t, i]) => `<button type="button" class="type-btn" data-t="${t}"><span>${i.icon}</span>${i.label}</button>`).join('');
for (const b of $('types').children) b.addEventListener('click', () => setCreateType(b.dataset.t));
$('templates').innerHTML = TEMPLATES.map((t, i) => `<button type="button" class="chip" data-i="${i}">${t.name}</button>`).join('');
for (const b of $('templates').children) b.addEventListener('click', () => fillForm(TEMPLATES[b.dataset.i]));
setCreateType('choice');

function fillForm(t) {
  setCreateType(t.type);
  $('c-title').value = t.title;
  if (t.options) $('c-options').value = t.options;
  if (t.columns) $('c-columns').value = t.columns;
  if (t.dots) $('c-dots').value = t.dots;
  if (t.type === 'scale') { $('c-min').value = t.min; $('c-max').value = t.max; $('c-step').value = t.step; $('c-unit').value = t.unit; }
  $('c-timer').value = String(t.timer);
  $('c-hidden').checked = !!t.hidden;
  $('c-title').focus();
}

const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
function specFromTemplate(t) {
  return { type: t.type, title: t.title.trim() || 'Estimate', timer: t.timer, hidden: !!t.hidden, options: lines(t.options), columns: lines(t.columns),
    dots: t.dots, min: t.min, max: t.max, step: t.step, unit: t.unit };
}

$('create').addEventListener('submit', async (e) => {
  e.preventDefault();
  const launch = e.submitter?.dataset.launch === '1';
  const spec = { type: createType, title: $('c-title').value, timer: Number($('c-timer').value), hidden: $('c-hidden').checked };
  if (TYPE_FIELDS[createType].includes('options')) spec.options = lines($('c-options').value);
  if (createType === 'matrix') spec.columns = lines($('c-columns').value);
  if (createType === 'dots') spec.dots = Number($('c-dots').value);
  if (createType === 'scale') Object.assign(spec, { min: Number($('c-min').value), max: Number($('c-max').value), step: Number($('c-step').value), unit: $('c-unit').value });
  try {
    await api('/api/action', { type: 'round_create', round: spec, launch });
    $('create-error').textContent = '';
    $('c-title').value = '';
    toast(launch ? '🚀 Launched!' : '＋ Added to the agenda');
    if (launch) switchTab('live');
  } catch (err) {
    $('create-error').textContent = err.message;
  }
});

function renderAgenda() {
  const drafts = S.agenda || [];
  $('drafts').innerHTML = drafts.length ? drafts.map(draftRow).join('') : '<p class="hint">Empty. Add votes with "＋ Add to agenda".</p>';
  bindAdminButtons($('drafts'));
  if (document.activeElement !== $('room-title-input')) $('room-title-input').value = S.title;
  $('admin-code').textContent = S.adminCode || '';
}
$('room-title-input').addEventListener('change', (e) => act('set_title', { title: e.target.value }));
$('reset-all').addEventListener('click', () => confirm('Delete every vote, result and retro card? This cannot be undone.') && act('reset_all'));

// ------------------------------------------------------------------ timers

let lastBeep = -1;
setInterval(() => {
  for (const el of document.querySelectorAll('.timer[data-ends]')) {
    const left = Math.max(0, (Number(el.dataset.ends) - (Date.now() + clockOffset)) / 1000);
    const total = Number(el.dataset.total) || 1;
    el.querySelector('.t').textContent = fmtTime(Math.ceil(left));
    el.querySelector('.fg').style.strokeDashoffset = String(276.5 * (1 - left / total));
    el.classList.toggle('warn', left <= 20 && left > 10);
    el.classList.toggle('urgent', left <= 10);
    const s = Math.ceil(left);
    if (s <= 5 && s > 0 && s !== lastBeep) { lastBeep = s; sound('tick'); }
  }
}, 200);

function fmtTime(s) { return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`; }

// ------------------------------------------------------------------ reactions, nudges, reveal

$('reactions').innerHTML = REACTIONS.map((e) => `<button title="Send ${e} to everyone">${e}</button>`).join('');
for (const b of $('reactions').children) b.addEventListener('click', () => act('react', { emoji: b.textContent }));

function floatReaction({ emoji, name, color }) {
  const el = document.createElement('div');
  el.className = 'floater';
  el.style.left = 8 + Math.random() * 84 + '%';
  el.style.setProperty('--drift', (Math.random() - 0.5) * 120 + 'px');
  el.innerHTML = `<span class="e">${h(emoji)}</span><span class="n" style="background:${color}">${h(name)}</span>`;
  $('floaters').appendChild(el);
  setTimeout(() => el.remove(), 3200);
  sound('pop', 0.4);
}

function onNudge({ targets }) {
  if (!S || !targets.includes(S.me.id)) return;
  document.body.classList.remove('shake');
  void document.body.offsetWidth;
  document.body.classList.add('shake');
  toast('👋 Laurence is waiting for your vote!');
  sound('nudge');
  switchTab('live');
}

function onReveal({ id }) {
  if (S && S.live === id) { confetti(); sound('reveal'); }
}

// ------------------------------------------------------------------ toast, confetti, sound

function toast(msg, kind = '') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 3200);
}

function confetti() {
  const c = $('confetti'), ctx = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const colors = ['#6c4cff', '#ff6b6b', '#ffd43b', '#38d9a9', '#4dabf7', '#f783ac'];
  const parts = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight * 0.35, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 16 - 4,
    r: Math.random() * 6, s: 5 + Math.random() * 7, c: colors[Math.floor(Math.random() * colors.length)],
  }));
  let frames = 0;
  (function tick() {
    ctx.clearRect(0, 0, c.width, c.height);
    for (const p of parts) {
      p.vy += 0.45; p.x += p.vx; p.y += p.vy; p.vx *= 0.99; p.r += 0.2;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    if (++frames < 150) requestAnimationFrame(tick); else ctx.clearRect(0, 0, c.width, c.height);
  })();
}

let audioCtx = null;
function unlockAudio() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ } }
  audioCtx?.resume?.();
}
addEventListener('pointerdown', unlockAudio, { once: true });

function sound(kind, vol = 1) {
  if (muted || !audioCtx || audioCtx.state !== 'running') return;
  const t = audioCtx.currentTime;
  const note = (f, start, dur, type = 'sine', peak = 0.12) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + start);
    g.gain.exponentialRampToValueAtTime(peak * vol, t + start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t + start); o.stop(t + start + dur + 0.02);
  };
  if (kind === 'click') note(880, 0, 0.05, 'triangle', 0.06);
  else if (kind === 'pop') note(600, 0, 0.08, 'sine', 0.08);
  else if (kind === 'tick') note(1200, 0, 0.08, 'square', 0.05);
  else if (kind === 'ding') { note(988, 0, 0.3); note(1319, 0.08, 0.4); }
  else if (kind === 'nudge') { note(523, 0, 0.12, 'square', 0.08); note(523, 0.18, 0.12, 'square', 0.08); }
  else if (kind === 'reveal') [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.08, 0.35, 'triangle', 0.1));
}

function syncMute() { $('mute').textContent = muted ? '🔇' : '🔊'; }
$('mute').addEventListener('click', () => { muted = !muted; localStorage.setItem('huddle-muted', muted ? '1' : '0'); syncMute(); });
syncMute();

// ------------------------------------------------------------------ boot

(async () => {
  const name = localStorage.getItem('huddle-name');
  if (!name) return showJoin();
  try { await join(name); } catch (e) { showJoin(e.code === 'need_code' ? '' : e.message); if (e.code === 'need_code') $('join-code-row').classList.remove('hidden'); }
})();
