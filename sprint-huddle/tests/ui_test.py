"""Browser test: drives tests/ui.test.html in headless Chromium over the DevTools protocol (real time,
so the live event stream works). Teammates are simulated through the API from inside the page.

    python3 -m tests.ui_test                # run
    SHOTS=/some/dir python3 -m tests.ui_test  # also save screenshots at checkpoints
"""
import base64
import glob
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

from server import Room, make_server


class CDP:
    """Just enough of a WebSocket client to talk to Chrome's DevTools."""

    def __init__(self, ws_url):
        host, rest = ws_url[len("ws://"):].split("/", 1)
        h, p = host.split(":")
        self.sock = socket.create_connection((h, int(p)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET /{rest} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.next_id = 0

    def _read(self, n):
        while len(self.buf) < n:
            self.buf += self.sock.recv(65536)
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv(self):
        b0, b1 = self._read(2)
        n = b1 & 0x7F
        if n == 126:
            n = struct.unpack("!H", self._read(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", self._read(8))[0]
        return json.loads(self._read(n))

    def call(self, method, **params):
        self.next_id += 1
        payload = json.dumps({"id": self.next_id, "method": method, "params": params}).encode()
        mask = os.urandom(4)
        n = len(payload)
        head = struct.pack("!B", 0x81) + (struct.pack("!B", 0x80 | n) if n < 126 else struct.pack("!BH", 0x80 | 126, n) if n < 65536 else struct.pack("!BQ", 0x80 | 127, n))
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        while True:
            msg = self._recv()
            if msg.get("id") == self.next_id:
                return msg.get("result", {})

    def eval(self, expr):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True)
        return r.get("result", {}).get("value")


def chrome_path():
    if os.environ.get("CHROME"):
        return os.environ["CHROME"]
    found = sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")))
    return found[-1] if found else None


def main():
    chrome = chrome_path()
    if not chrome:
        print("No headless Chromium found (set CHROME=/path/to/chrome)")
        return 2
    env = dict(os.environ)
    if os.path.exists("/tmp/chromelibs/ldpath"):
        env["LD_LIBRARY_PATH"] = open("/tmp/chromelibs/ldpath").read().strip()
    shots = os.environ.get("SHOTS")
    if shots:
        os.makedirs(shots, exist_ok=True)

    room = Room()
    srv = make_server("127.0.0.1", 0, room, dev=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    profile = tempfile.mkdtemp()
    proc = subprocess.Popen([chrome, "--no-sandbox", "--remote-debugging-port=0", f"--user-data-dir={profile}",
                             "--window-size=1400,1000", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                             f"http://127.0.0.1:{port}/tests/ui.test.html"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    status = 1
    try:
        portfile = os.path.join(profile, "DevToolsActivePort")
        for _ in range(100):
            if os.path.exists(portfile) and open(portfile).read().strip():
                break
            time.sleep(0.1)
        dport = open(portfile).read().split()[0]
        pages = []
        for _ in range(50):
            pages = [t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{dport}/json/list")) if t["type"] == "page"]
            if pages:
                break
            time.sleep(0.1)
        cdp = CDP(pages[0]["webSocketDebuggerUrl"])
        printed, deadline = 0, time.time() + 120
        while time.time() < deadline:
            time.sleep(0.25)
            st = cdp.eval("window.__test && JSON.stringify(window.__test)")
            if not st:
                continue
            st = json.loads(st)
            for line in st["log"][printed:]:
                print(line, flush=True)
            printed = len(st["log"])
            if st.get("shot"):
                if shots:
                    cdp.call("Emulation.setDeviceMetricsOverride", width=1400, height=1000, deviceScaleFactor=1, mobile=False)
                    data = cdp.call("Page.captureScreenshot", format="png")["data"]
                    with open(os.path.join(shots, st["shot"] + ".png"), "wb") as f:
                        f.write(base64.b64decode(data))
                cdp.eval("window.__test.shot = null")
            if st.get("done"):
                status = 0 if not any(line.startswith("FAIL") for line in st["log"]) else 1
                break
        else:
            print("FAIL timeout: the test page never finished")
    finally:
        proc.kill()
        srv.shutdown()
    return status


if __name__ == "__main__":
    sys.exit(main())
