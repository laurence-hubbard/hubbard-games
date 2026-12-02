import http.client
import json
import threading
import unittest

from server import Room, make_server


class HttpTest(unittest.TestCase):
    def setUp(self):
        self.room = Room()
        self.srv = make_server("127.0.0.1", 0, self.room)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def post(self, path, body):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
        r = c.getresponse()
        out = r.status, json.loads(r.read())
        c.close()
        return out

    def events(self, token):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", f"/api/events?token={token}")
        r = c.getresponse()
        self.assertEqual(r.getheader("Content-Type"), "text/event-stream")

        def next_event():
            ev, data = None, None
            while True:
                line = r.fp.readline().decode().rstrip("\n")
                if line.startswith("event: "):
                    ev = line[7:]
                elif line.startswith("data: "):
                    data = json.loads(line[6:])
                elif line == "" and ev:
                    return ev, data
        return next_event

    def test_page_served(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/")
        r = c.getresponse()
        self.assertEqual(r.status, 200)
        self.assertIn(b"Sprint Huddle", r.read())

    def test_no_path_traversal(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/../server.py")
        r = c.getresponse()
        self.assertNotIn(b"ActionError", r.read())

    def test_join_stream_vote(self):
        status, me = self.post("/api/join", {"token": "admin-token-123", "name": "Laurence"})
        self.assertEqual((status, me["admin"]), (200, True))
        self.post("/api/join", {"token": "ann-token-123", "name": "Ann"})
        nxt = self.events("ann-token-123")
        ev, state = nxt()
        self.assertEqual((ev, state["me"]["name"]), ("state", "Ann"))

        status, res = self.post("/api/action", {"token": "admin-token-123", "type": "round_create", "launch": True,
                                                "round": {"type": "fist", "title": "Confident?", "hidden": False}})
        self.assertEqual(status, 200)
        ev, state = nxt()
        while state["live"] != res["id"]:
            ev, state = nxt()
        status, _ = self.post("/api/action", {"token": "ann-token-123", "type": "vote", "roundId": res["id"], "value": 4})
        self.assertEqual(status, 200)
        ev, state = nxt()
        self.assertEqual(state["rounds"][0]["mine"], 4)

    def test_errors_are_json(self):
        status, body = self.post("/api/action", {"token": "nobody", "type": "react", "emoji": "🎉"})
        self.assertEqual((status, body["code"]), (400, "signed_out"))
        self.post("/api/join", {"token": "ann-token-123", "name": "Ann"})
        status, body = self.post("/api/action", {"token": "ann-token-123", "type": "round_create", "round": {}})
        self.assertEqual((status, body["code"]), (400, "forbidden"))

    def test_reactions_broadcast(self):
        self.post("/api/join", {"token": "ann-token-123", "name": "Ann"})
        self.post("/api/join", {"token": "bob-token-123", "name": "Bob"})
        nxt = self.events("bob-token-123")
        nxt()
        self.post("/api/action", {"token": "ann-token-123", "type": "react", "emoji": "🎉"})
        ev, data = nxt()
        while ev != "react":
            ev, data = nxt()
        self.assertEqual((data["emoji"], data["name"]), ("🎉", "Ann"))


if __name__ == "__main__":
    unittest.main()
