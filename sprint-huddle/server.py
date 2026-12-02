#!/usr/bin/env python3
"""Sprint Huddle: live team voting for sprint planning and retros.

One process serves the web page *and* the API on the same port, so a single tunnel
(ngrok, cloudflared, ...) exposes everything:

    python3 server.py                     # http://127.0.0.1:8150
    ngrok http 8150                       # share the https URL it prints

API (all JSON):
    POST /api/join     {token, name, code?}      -> {id, name, admin}
    POST /api/action   {token, type, ...}        -> {ok, ...}
    GET  /api/events?token=...                   Server-Sent Events: "state", "react", "nudge", "reveal"
"""
import argparse
import http.server
import json
import os
import queue
import random
import secrets
import threading
import time
import urllib.parse

ADMIN_NAME = "laurence"
TYPES = {"choice", "dots", "scale", "matrix", "poker", "fist", "agree"}
POKER = ["0", "½", "1", "2", "3", "5", "8", "13", "21", "40", "?", "☕"]
COLUMNS = {"well", "better", "ideas", "kudos"}
REACTIONS = {"👍", "👎", "🎉", "🔥", "😂", "🤔", "😱", "❤️", "👏", "🚀", "🙈", "💯"}
COLORS = ["#ff6b6b", "#ffa94d", "#ffd43b", "#69db7c", "#38d9a9", "#4dabf7", "#748ffc", "#da77f2", "#f783ac", "#a9e34b"]
MAX_TIMER = 3600
MAX_BODY = 64 * 1024


class ActionError(Exception):
    def __init__(self, msg, code="bad_request"):
        super().__init__(msg)
        self.msg = msg
        self.code = code


def need(cond, msg, code="bad_request"):
    if not cond:
        raise ActionError(msg, code)


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def clean_text(v, max_len, what):
    need(isinstance(v, str), f"{what} must be text")
    v = " ".join(v.split())
    need(0 < len(v) <= max_len, f"{what} must be 1-{max_len} characters")
    return v


def new_id():
    return secrets.token_hex(4)


RUNTIME_KEYS = {"id", "series", "run", "status", "votes", "endsAt", "createdAt", "closedAt", "cardId"}


def spec_of(r):
    """The reusable part of a vote (question, options, timer...), without its votes and status."""
    return {k: v for k, v in r.items() if k not in RUNTIME_KEYS}


class Room:
    """All shared state. Thread-safe: every public method takes the lock."""

    def __init__(self, path=None, clock=time.time):
        self.lock = threading.RLock()
        self.path = path
        self.clock = clock
        self.title = "Sprint planning"
        self.users = {}  # id -> {id, name, admin, color}
        self.tokens = {}  # token -> user id
        self.admin_code = f"{random.randint(0, 9999):04d}"
        self.rounds = []
        self.agenda = []  # reusable vote specs the admin prepared: {id, spec}
        self.live = None
        self.cards = []
        self.board_locked = False
        self.online = {}  # user id -> open event streams
        self.listeners = set()
        self.react_times = {}
        self.polled = {}  # user id -> last poll time (people whose network can't hold a stream open)
        self.recent = []  # last events, for pollers: {seq, event, data}
        self.seq = 0
        self.dirty = False
        if path and os.path.exists(path):
            self.load()

    # ------------------------------------------------------------ persistence

    def load(self):
        with open(self.path) as f:
            d = json.load(f)
        self.title = d.get("title", self.title)
        self.users = d.get("users", {})
        self.tokens = d.get("tokens", {})
        self.admin_code = d.get("admin_code", self.admin_code)
        self.rounds = d.get("rounds", [])
        self.live = d.get("live")
        self.cards = d.get("cards", [])
        self.board_locked = d.get("board_locked", False)
        self.agenda = d.get("agenda", [])
        # Older saves kept prepared votes as "draft" rounds: move them to the agenda.
        for r in [r for r in self.rounds if r.get("status") == "draft"]:
            self.rounds.remove(r)
            self.agenda.append({"id": r["id"], "spec": spec_of(r)})

    def save(self):
        if not self.path:
            return
        with self.lock:
            self.dirty = False
            d = {k: getattr(self, k) for k in ("title", "users", "tokens", "admin_code", "rounds", "agenda", "live", "cards", "board_locked")}
            tmp = self.path + ".tmp"
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
            with open(tmp, "w") as f:
                json.dump(d, f)
            os.replace(tmp, self.path)

    # ------------------------------------------------------------ people

    def join(self, token, name, code=None):
        with self.lock:
            need(isinstance(token, str) and 0 < len(token) <= 100, "bad token")
            name = clean_text(name, 24, "Name")
            wants_admin = name.lower() == ADMIN_NAME
            uid = self.tokens.get(token)
            if uid and self.users[uid]["name"].lower() == name.lower():
                return self.public_user(uid)
            same = next((u for u in self.users.values() if u["name"].lower() == name.lower()), None)
            if wants_admin and same:
                need(code is not None, "Laurence is already signed in. Enter the admin code shown on their screen.", "need_code")
                need(str(code).strip() == self.admin_code, "That admin code isn't right.", "need_code")
                self.tokens[token] = same["id"]
            elif same:
                need(not self.is_online(same["id"]), f"Someone called {same['name']} is already here. Try another name.", "name_taken")
                self.tokens[token] = same["id"]
            else:
                uid = new_id()
                self.users[uid] = {"id": uid, "name": name, "admin": wants_admin, "color": COLORS[len(self.users) % len(COLORS)]}
                self.tokens[token] = uid
            self.changed()
            return self.public_user(self.tokens[token])

    def public_user(self, uid):
        u = self.users[uid]
        return {"id": uid, "name": u["name"], "admin": u["admin"]}

    def user_for(self, token):
        uid = self.tokens.get(token) if isinstance(token, str) else None
        need(uid in self.users, "Please sign in again.", "signed_out")
        return self.users[uid]

    # ------------------------------------------------------------ actions

    def act(self, token, msg):
        with self.lock:
            user = self.user_for(token)
            need(isinstance(msg, dict) and isinstance(msg.get("type"), str), "missing action type")
            t = msg["type"]
            handler = getattr(self, "do_" + t, None)
            need(handler is not None, f"unknown action {t}")
            if t not in {"vote", "react", "card_add", "card_vote", "card_delete"}:
                need(user["admin"], "Only the admin can do that.", "forbidden")
            result = handler(user, msg) or {}
            if t != "react":
                self.changed()
            return {"ok": True, **result}

    def find_round(self, rid):
        r = next((r for r in self.rounds if r["id"] == rid), None)
        need(r is not None, "No such vote")
        return r

    def find_card(self, cid):
        c = next((c for c in self.cards if c["id"] == cid), None)
        need(c is not None, "No such card")
        return c

    def new_round(self, spec, series=None, **extra):
        """A fresh vote from a spec. Re-votes share a series; run counts 1, 2, 3..."""
        rid = new_id()
        series = series or rid
        r = {**spec, "id": rid, "series": series, "run": 1 + sum(1 for x in self.rounds if x.get("series") == series),
             "status": "ready", "votes": {}, "endsAt": None, "createdAt": self.clock(), "closedAt": None, **extra}
        self.rounds.append(r)
        return r

    def do_round_create(self, user, msg):
        spec = self.validate_spec(msg.get("round"))
        if msg.get("launch"):
            r = self.new_round(spec)
            self.launch(r)
            return {"id": r["id"]}
        need(len(self.agenda) < 100, "The agenda is full")
        item = {"id": new_id(), "spec": spec}
        self.agenda.append(item)
        return {"id": item["id"]}

    def find_agenda(self, aid):
        a = next((a for a in self.agenda if a["id"] == aid), None)
        need(a is not None, "No such agenda item")
        return a

    def do_agenda_launch(self, user, msg):
        a = self.find_agenda(msg.get("id"))
        r = self.new_round(a["spec"], series=a["id"])
        self.launch(r)
        return {"id": r["id"]}

    def do_agenda_delete(self, user, msg):
        self.agenda.remove(self.find_agenda(msg.get("id")))

    def do_agenda_move(self, user, msg):
        a = self.find_agenda(msg.get("id"))
        by = msg.get("by")
        need(is_int(by), "bad move")
        i = self.agenda.index(a)
        self.agenda.remove(a)
        self.agenda.insert(max(0, min(len(self.agenda), i + by)), a)

    def do_round_revote(self, user, msg):
        old = self.find_round(msg.get("id"))
        r = self.new_round(spec_of(old), series=old.get("series") or old["id"])
        self.launch(r)
        return {"id": r["id"]}

    def validate_spec(self, s):
        need(isinstance(s, dict), "missing vote details")
        typ = s.get("type")
        need(typ in TYPES, "unknown vote type")
        r = {"type": typ, "title": clean_text(s.get("title"), 200, "Question")}
        timer = s.get("timer", 0) or 0
        need(is_int(timer) and 0 <= timer <= MAX_TIMER, f"Timer must be 0-{MAX_TIMER} seconds")
        r["timer"] = timer
        r["hidden"] = True if typ == "poker" else bool(s.get("hidden", False))
        if typ in {"choice", "dots", "matrix"}:
            opts = s.get("options")
            need(isinstance(opts, list), "options must be a list")
            opts = [clean_text(o, 100, "Option") for o in opts]
            need((1 if typ == "matrix" else 2) <= len(opts) <= 20, "Add 2-20 options" if typ != "matrix" else "Add 1-20 rows")
            r["options"] = opts
        if typ == "dots":
            dots = s.get("dots", 3)
            need(is_int(dots) and 1 <= dots <= 20, "Dots per person must be 1-20")
            r["dots"] = dots
        if typ == "matrix":
            cols = s.get("columns") or ["Continue", "Pause", "Stop"]
            need(isinstance(cols, list), "columns must be a list")
            cols = [clean_text(c, 30, "Column") for c in cols]
            need(2 <= len(cols) <= 6, "Add 2-6 columns")
            r["columns"] = cols
        if typ == "scale":
            lo, hi, step = s.get("min", 0), s.get("max", 100), s.get("step", 5)
            need(is_num(lo) and is_num(hi) and lo < hi, "Scale min must be below max")
            need(is_num(step) and 0 < step <= hi - lo, "Bad scale step")
            r.update(min=lo, max=hi, step=step, unit=str(s.get("unit", "%"))[:12])
        return r

    def launch(self, r):
        if self.live and self.live != r["id"]:
            cur = next((x for x in self.rounds if x["id"] == self.live), None)
            if cur and cur["status"] == "open":
                self.close(cur)
        r["status"] = "open"
        r["closedAt"] = None
        r["endsAt"] = self.clock() + r["timer"] if r["timer"] else None
        self.live = r["id"]

    def close(self, r):
        r["status"] = "closed"
        r["endsAt"] = None
        r["closedAt"] = self.clock()
        self.emit("reveal", {"id": r["id"]})

    def do_round_close(self, user, msg):
        r = self.find_round(msg.get("id"))
        if r["status"] == "open":
            self.close(r)

    def do_round_reopen(self, user, msg):
        self.launch(self.find_round(msg.get("id")))

    def do_round_extend(self, user, msg):
        r = self.find_round(msg.get("id"))
        secs = msg.get("seconds", 30)
        need(is_int(secs) and 0 < secs <= MAX_TIMER, "bad seconds")
        need(r["status"] == "open", "That vote isn't open")
        r["endsAt"] = max(r["endsAt"] or self.clock(), self.clock()) + secs

    def do_round_delete(self, user, msg):
        r = self.find_round(msg.get("id"))
        self.rounds.remove(r)
        if self.live == r["id"]:
            self.live = None

    def do_round_unfocus(self, user, msg):
        self.live = None

    def do_vote(self, user, msg):
        r = self.find_round(msg.get("roundId"))
        need(r["status"] == "open", "Voting has closed")
        v = msg.get("value")
        if v is None:
            r["votes"].pop(user["id"], None)
            return
        self.validate_vote(r, v)
        r["votes"][user["id"]] = v

    def validate_vote(self, r, v):
        typ = r["type"]
        if typ == "choice":
            need(is_int(v) and 0 <= v < len(r["options"]), "Pick one of the options")
        elif typ == "dots":
            need(isinstance(v, list) and len(v) == len(r["options"]) and all(is_int(x) and x >= 0 for x in v), "bad dots")
            need(sum(v) <= r["dots"], f"You only have {r['dots']} dots")
        elif typ == "scale":
            need(is_num(v) and r["min"] <= v <= r["max"], "Out of range")
        elif typ == "matrix":
            need(isinstance(v, list) and len(v) == len(r["options"]), "bad matrix vote")
            need(all(x is None or (is_int(x) and 0 <= x < len(r["columns"])) for x in v), "bad matrix vote")
        elif typ == "poker":
            need(v in POKER, "Pick a card")
        elif typ == "fist":
            need(is_int(v) and 0 <= v <= 5, "Pick 0-5")
        elif typ == "agree":
            need(is_int(v) and -2 <= v <= 2, "Pick a level")

    def do_set_title(self, user, msg):
        self.title = clean_text(msg.get("title"), 80, "Title")

    def do_react(self, user, msg):
        emoji = msg.get("emoji")
        need(emoji in REACTIONS, "unknown reaction")
        now = self.clock()
        recent = [t for t in self.react_times.get(user["id"], []) if now - t < 1]
        need(len(recent) < 6, "Easy there!", "slow_down")
        self.react_times[user["id"]] = recent + [now]
        self.emit("react", {"emoji": emoji, "name": user["name"], "color": user["color"]})

    def do_nudge(self, user, msg):
        r = next((x for x in self.rounds if x["id"] == self.live), None)
        need(r is not None and r["status"] == "open", "No open vote to nudge about")
        targets = [uid for uid in self.users if self.is_online(uid) and uid not in r["votes"] and not self.users[uid]["admin"]]
        self.emit("nudge", {"targets": targets})
        return {"nudged": len(targets)}

    def do_card_add(self, user, msg):
        need(not self.board_locked, "The board is locked")
        col = msg.get("column")
        need(col in COLUMNS, "unknown column")
        need(len(self.cards) < 300, "The board is full")
        c = {"id": new_id(), "column": col, "text": clean_text(msg.get("text"), 280, "Card"), "author": user["id"],
             "anon": bool(msg.get("anon")), "votes": {}, "createdAt": self.clock()}
        self.cards.append(c)
        return {"id": c["id"]}

    def do_card_vote(self, user, msg):
        c = self.find_card(msg.get("cardId"))
        v = msg.get("value")
        need(v in (1, -1, 0) and not isinstance(v, bool), "bad card vote")
        if v == 0:
            c["votes"].pop(user["id"], None)
        else:
            c["votes"][user["id"]] = v

    def do_card_delete(self, user, msg):
        c = self.find_card(msg.get("cardId"))
        need(user["admin"] or c["author"] == user["id"], "Only the author or admin can remove a card", "forbidden")
        self.cards.remove(c)

    def do_card_spotlight(self, user, msg):
        c = self.find_card(msg.get("cardId"))
        r = self.new_round(self.validate_spec({"type": "agree", "title": c["text"], "timer": msg.get("timer", 0)}), cardId=c["id"])
        self.launch(r)
        return {"id": r["id"]}

    def do_board_lock(self, user, msg):
        self.board_locked = bool(msg.get("locked"))

    def do_board_clear(self, user, msg):
        self.cards = []

    def do_reset_all(self, user, msg):
        self.rounds, self.cards, self.live = [], [], None

    def is_online(self, uid):
        return bool(self.online.get(uid)) or self.clock() - self.polled.get(uid, -1e9) < 5

    def poll(self, uid, since):
        """Fallback for browsers behind proxies that hold back streamed responses."""
        with self.lock:
            was = self.is_online(uid)
            self.polled[uid] = self.clock()
            if not was:
                self.changed()
            events = [e for e in self.recent if e["seq"] > since] if since >= 0 else []
            return {"state": self.view(uid), "events": events, "seq": self.seq}

    # ------------------------------------------------------------ timers

    def tick(self):
        """Close rounds whose timer ran out. Returns True if anything changed."""
        with self.lock:
            now, done = self.clock(), False
            for uid, t in list(self.polled.items()):
                if now - t >= 5:  # a poller went quiet
                    del self.polled[uid]
                    done = True
            for r in self.rounds:
                if r["status"] == "open" and r["endsAt"] and now >= r["endsAt"]:
                    self.close(r)
                    done = True
            if done:
                self.changed()
            return done

    # ------------------------------------------------------------ what each person sees

    def view(self, uid):
        with self.lock:
            me = self.users[uid]
            name = lambda i: self.users[i]["name"] if i in self.users else "?"  # noqa: E731
            rounds = []
            for r in self.rounds:
                visible = r["status"] == "closed" or (r["status"] == "open" and not r["hidden"])
                out = {k: v for k, v in r.items() if k != "votes"}
                out["voters"] = list(r["votes"].keys())
                out["mine"] = r["votes"].get(uid)
                out["votes"] = [{"id": i, "name": name(i), "value": v} for i, v in r["votes"].items()] if visible else []
                rounds.append(out)
            cards = []
            for c in self.cards:
                cards.append({
                    "id": c["id"], "column": c["column"], "text": c["text"],
                    "author": None if c["anon"] and c["author"] != uid else name(c["author"]),
                    "anon": c["anon"], "mine": c["author"] == uid,
                    "agree": [name(i) for i, v in c["votes"].items() if v > 0],
                    "disagree": [name(i) for i, v in c["votes"].items() if v < 0],
                    "myVote": c["votes"].get(uid, 0),
                })
            people = [{"id": u["id"], "name": u["name"], "admin": u["admin"], "color": u["color"], "online": self.is_online(u["id"])}
                      for u in self.users.values()]
            v = {"now": self.clock() * 1000, "title": self.title, "me": self.public_user(uid), "people": people,
                 "rounds": rounds, "live": self.live, "cards": cards, "boardLocked": self.board_locked, "poker": POKER}
            if me["admin"]:
                v["adminCode"] = self.admin_code
                v["agenda"] = []
                for a in self.agenda:
                    runs = [r for r in self.rounds if r.get("series") == a["id"]]
                    v["agenda"].append({**{k: a["spec"][k] for k in ("type", "title", "timer")}, "id": a["id"], "runs": len(runs),
                                        "lastRun": runs[-1]["id"] if runs else None,
                                        "liveNow": any(r["id"] == self.live and r["status"] == "open" for r in runs)})
            return v

    # ------------------------------------------------------------ live updates

    def changed(self):
        for q in list(self.listeners):
            q.put(("state", None))
        self.dirty = True  # the ticker thread writes it to disk

    def emit(self, event, data):
        self.seq += 1
        self.recent = self.recent[-99:] + [{"seq": self.seq, "event": event, "data": data}]
        for q in list(self.listeners):
            q.put((event, data))

    def connect(self, uid):
        q = queue.Queue()
        with self.lock:
            self.listeners.add(q)
            self.online[uid] = self.online.get(uid, 0) + 1
        self.changed()
        return q

    def disconnect(self, uid, q):
        with self.lock:
            self.listeners.discard(q)
            self.online[uid] = max(0, self.online.get(uid, 1) - 1)
        self.changed()


# ---------------------------------------------------------------- HTTP

HERE = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    room: Room = None
    dev = False  # also serve tests/ at /tests/ (automated browser tests only)
    protocol_version = "HTTP/1.1"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.join(HERE, "public"), **kw)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        # Lets the page and API work through ngrok's free tier without its browser warning on API calls.
        self.send_header("ngrok-skip-browser-warning", "1")
        super().end_headers()

    def send_json(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ActionError("Too much data")
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise ActionError("Invalid JSON")

    def do_POST(self):
        try:
            body = self.read_json()
            if self.path == "/api/join":
                res = self.room.join(body.get("token"), body.get("name"), body.get("code"))
            elif self.path == "/api/action":
                res = self.room.act(body.get("token"), body)
            else:
                return self.send_json(404, {"error": "not found"})
            self.send_json(200, res)
        except ActionError as e:
            self.send_json(400, {"error": e.msg, "code": e.code})
        except (AttributeError, TypeError):
            self.send_json(400, {"error": "Bad request", "code": "bad_request"})

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(url.query)
        if url.path == "/api/events":
            return self.events(qs.get("token", [""])[0])
        if url.path == "/api/poll":
            uid = self.room.tokens.get(qs.get("token", [""])[0])
            if uid not in self.room.users:
                return self.send_json(401, {"error": "signed out", "code": "signed_out"})
            try:
                since = int(qs.get("since", ["-1"])[0])
            except ValueError:
                since = -1
            return self.send_json(200, self.room.poll(uid, since))
        if url.path.startswith("/api/"):
            return self.send_json(404, {"error": "not found"})
        if self.dev and url.path.startswith("/tests/"):
            self.directory = os.path.join(HERE, "tests")
            self.path = self.path[len("/tests"):]
        return super().do_GET()

    def events(self, token):
        uid = self.room.tokens.get(token)
        if uid not in self.room.users:
            return self.send_json(401, {"error": "signed out", "code": "signed_out"})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True
        q = self.room.connect(uid)
        try:
            self.push("state", self.room.view(uid))
            while True:
                try:
                    items = [q.get(timeout=15)]
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                    self.wfile.flush()
                    continue
                while True:  # collapse a burst of changes into one state message
                    try:
                        items.append(q.get_nowait())
                    except queue.Empty:
                        break
                if uid not in self.room.users:
                    break
                sent_state = False
                for ev, data in items:
                    if ev == "state":
                        if not sent_state:
                            self.push("state", self.room.view(uid))
                            sent_state = True
                    else:
                        self.push(ev, data)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            self.room.disconnect(uid, q)

    def push(self, event, data):
        self.wfile.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode())
        self.wfile.flush()


def ticker(room):
    while True:
        time.sleep(0.5)
        room.tick()
        if room.dirty:
            room.save()


def make_server(host, port, room, dev=False):
    handler = type("BoundHandler", (Handler,), {"room": room, "dev": dev})
    srv = http.server.ThreadingHTTPServer((host, port), handler)
    srv.daemon_threads = True
    return srv


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1", help="address to bind (default 127.0.0.1; the tunnel connects locally)")
    ap.add_argument("--port", type=int, default=8150)
    ap.add_argument("--data", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "state.json"))
    args = ap.parse_args()
    room = Room(path=args.data)
    threading.Thread(target=ticker, args=(room,), daemon=True).start()
    srv = make_server(args.host, args.port, room)
    print(f"[sprint-huddle] serving http://{args.host}:{args.port}/  (admin code {room.admin_code})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
