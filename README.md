# Hubbard Games

Browser games, built from scratch.

## Sprint Huddle

Live team voting for sprint planning and retros, in the browser. Type your name to
join; votes are recorded against names. Whoever signs in as **Laurence** is the admin
(a second "Laurence" needs the 4-digit admin code shown on the admin's Agenda tab).

- **Seven vote types:** pick one, dot voting, slider (e.g. "% of the sprint on BAU"),
  continue / pause / stop grid (e.g. quarterly projects), planning poker, fist of five,
  and agree / disagree.
- **Timers** with a countdown ring, +30s / +1 min, and auto-close when time runs out.
- **Hidden votes** (optional) so nobody anchors on early answers; results reveal with confetti.
- **Retro board:** Went well / To improve / Ideas / Kudos. Anyone posts (optionally
  anonymously), everyone agrees 👍 or disagrees 👎, and the admin can turn any card into
  a timed team vote.
- **Agenda:** prepare votes before the meeting; items stay after launching so you can
  re-vote later (results are kept and labelled "Re-vote #2", "#3"…).
- **Live extras:** emoji reactions float across everyone's screen, the admin can nudge
  people who haven't voted, and results copy out as Markdown for sprint notes.

```sh
cd sprint-huddle
python3 server.py                     # http://127.0.0.1:8150  (data saved in data/state.json)
python3 -m unittest tests.test_room tests.test_http
```

One Python process (standard library only) serves the page **and** the API on the same
port, so a single tunnel exposes everything. Updates stream to browsers as
Server-Sent Events; if nothing arrives within 4 seconds (some proxies and tunnels buffer
streams) the page falls back to polling every 2 seconds (15 seconds in background tabs).
Add `?poll` to the URL to force polling.

### Sharing it outside your network: Cloudflare Tunnel

The server only listens on `127.0.0.1`, so nothing on this machine is opened to the
internet directly. A tunnel makes it reachable at a public HTTPS address instead.

**How it works.** `cloudflared` runs next to the server and makes **outbound-only**
connections to Cloudflare's network; you don't open any inbound ports on your router or
firewall. Visitors connect to Cloudflare, which passes their requests down that existing
connection to `cloudflared`, which forwards them to `http://127.0.0.1:8150`.

```
colleague's browser ──https──▶ Cloudflare ◀──outbound connection── cloudflared ──▶ server.py (127.0.0.1:8150)
```

There are two kinds of tunnel:

| | Quick Tunnel (what this setup uses) | Named tunnel |
| --- | --- | --- |
| Account needed | No account, no domain | A Cloudflare account and a domain added to Cloudflare |
| Address | Random `*.trycloudflare.com`, **changes every time `cloudflared` restarts** | Your own fixed hostname, e.g. `huddle.example.com` |
| Limits | Up to 200 in-flight requests (more get `429`); **no Server-Sent Events** (so pages use the polling fallback); no uptime guarantee; meant for testing and development | Intended for production use |
| Start it | `cloudflared tunnel --url http://127.0.0.1:8150` | Create the tunnel and a DNS route in the dashboard or CLI, then `cloudflared tunnel run` |

**Pricing.** Quick Tunnels are free and need no account. Cloudflare Tunnel itself no
longer requires buying Argo (the paid product it used to be part of), and Cloudflare's
docs list no per-request or bandwidth charge for it, though their terms on the Free, Pro
and Business plans restrict serving video and other large files. A named tunnel needs a
domain on Cloudflare; Cloudflare Registrar sells domains at cost (no markup), so the only
outlay is the domain registration itself. Cloudflare's Zero Trust plans page advertises a
free plan (with paid tiers for larger teams and extra access controls), but the pages
checked when this was written (December 2026) didn't publish user limits or prices —
check the Cloudflare dashboard for current figures before relying on them.

*Why not ngrok?* We started on ngrok's free plan, which has a monthly cap on HTTP
requests; the polling fallback used it up in an afternoon. ngrok's paid plans lift the cap
and give a fixed address.

**Running it as services (Linux, systemd user units).** On the host this runs as two
user services, `sprint-huddle` (the server) and `sprint-huddle-tunnel` (`cloudflared`):

```sh
systemctl --user enable --now sprint-huddle sprint-huddle-tunnel     # start (and on boot)
systemctl --user disable --now sprint-huddle-tunnel sprint-huddle    # pause
journalctl --user -u sprint-huddle-tunnel | grep -o 'https://.*trycloudflare.com' | tail -1   # current link
```

## Iron Precinct

Neo Harbor, 2097. Rogue signal jammers have cut the district off. Pilot a
transforming police mech — a heavily armoured **walker** or a fast **hover**
pursuit mode — destroy the jammers, then take down the Siegebreaker.

### Play

No build step or install needed — Python 3 (standard library only) runs the server:

```sh
cd iron-precinct
python3 server.py
```

Then open <http://localhost:8137> and choose **SOLO** or **TWO-PLAYER**.

By default the server listens on `127.0.0.1` and, if Tailscale is installed, on this
machine's Tailscale address — so other devices on your tailnet can join, but nothing
else on your network can. Use `--host` / `--port` to change that.

### Two-player

1. Run `python3 server.py` on one machine.
2. On each laptop, open `http://<that machine's Tailscale name or IP>:8137` and choose **TWO-PLAYER**.
3. Player 1 (first to join) picks a mode and presses **START**.

| Mode | What happens |
| --- | --- |
| **Co-op** | The full mission, together. 1.5× enemies and a tougher boss. A destroyed mech respawns beside its partner after 5 s; the mission fails only if both are down at once. No friendly fire. |
| **Versus** | One-on-one in the city — no AI enemies. Respawn after 3 s far from your rival; pickups keep appearing. The minimap doesn't show your rival. First to **10 kills** wins. |

Player 1's browser runs the game and the server relays it to Player 2, so if Player 1
closes their laptop the match pauses ("WAITING FOR PLAYER 1…"). Pause is disabled in
two-player. After a match, press R or click to return both players to the lobby.

### Controls

| Input | Action |
| --- | --- |
| WASD / arrows | Move |
| Mouse | Aim |
| Left click | Pulse cannons |
| Right click | Homing missiles |
| Space / Q | Transform walker ⇄ hover |
| P / Esc | Pause |
| R | Restart after win / loss |

### Tech

- [Three.js](https://threejs.org/) r160 (vendored in `iron-precinct/vendor/`, MIT licence)
- Plain ES modules — no bundler
- Sound effects are synthesized with the Web Audio API; all models are built from code

### Code map

| File | What it does |
| --- | --- |
| `src/main.js` | Renderer, camera, game state and main loop |
| `src/levels.js` | Level definitions — add new districts here |
| `src/level.js` | City generation, collision, line of sight |
| `src/player.js` | The mech: movement, transform, weapons |
| `src/enemies.js` | Drones, turrets, rammers, jammers, boss, crates |
| `src/projectiles.js` | Bullets, bolts, homing missiles, mortars |
| `src/effects.js` | Explosions, sparks, trails |
| `src/pickups.js` | Health and missile pickups |
| `src/hud.js` | HUD, minimap, overlays |
| `src/audio.js` | Synthesized sound effects |
| `server.py` | Serves the game and relays two-player messages (stdlib WebSocket) |
| `src/game.js` | Builds a game world for a mode/role; the `step` loop |
| `src/modes.js` | Solo / co-op / versus rules: spawning, respawns, win & loss |
| `src/sync.js` | Host → guest snapshots and replayed events |
| `src/net.js` | Browser WebSocket client |

Dev helpers: `?autostart` skips the title screen, `?level=N` picks a level,
`?mode=coop|versus` runs a two-player game on one page, and `window.game` /
`game.step(dt)` are exposed for debugging and automated tests.

### Tests

```sh
cd iron-precinct
python3 -m unittest tests.test_server      # server
bash tests/run_browser_tests.sh             # game, in headless Chromium
```
