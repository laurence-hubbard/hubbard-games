import json
import os
import tempfile
import unittest

from server import ActionError, Room


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class RoomTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.room = Room(clock=self.clock)
        self.admin = self.room.join("tok-admin", "Laurence")
        self.ann = self.room.join("tok-ann", "Ann")
        self.bob = self.room.join("tok-bob", "Bob")

    def act(self, token, **msg):
        return self.room.act(token, msg)

    def launch(self, **spec):
        spec.setdefault("title", "Question?")
        r = self.act("tok-admin", type="round_create", round=spec, launch=True)
        return r["id"]

    def round_view(self, token, rid):
        uid = self.room.tokens[token]
        return next(r for r in self.room.view(uid)["rounds"] if r["id"] == rid)

    # ------------------------------------------------------------ joining

    def test_laurence_is_admin_others_are_not(self):
        self.assertTrue(self.admin["admin"])
        self.assertFalse(self.ann["admin"])

    def test_admin_name_is_case_insensitive(self):
        room = Room(clock=self.clock)
        self.assertTrue(room.join("t", "  laurence ")["admin"])

    def test_second_laurence_needs_the_admin_code(self):
        with self.assertRaises(ActionError) as e:
            self.room.join("tok-imposter", "Laurence")
        self.assertEqual(e.exception.code, "need_code")
        with self.assertRaises(ActionError):
            self.room.join("tok-imposter", "Laurence", code="nope")
        again = self.room.join("tok-laptop", "Laurence", code=self.room.admin_code)
        self.assertTrue(again["admin"])
        self.assertEqual(again["id"], self.admin["id"])  # same person, new device

    def test_rejoin_with_same_token_keeps_identity(self):
        self.assertEqual(self.room.join("tok-ann", "Ann")["id"], self.ann["id"])

    def test_name_taken_while_online(self):
        self.room.online[self.ann["id"]] = 1
        with self.assertRaises(ActionError):
            self.room.join("tok-other", "ann")

    def test_name_reused_when_offline_keeps_votes(self):
        self.assertEqual(self.room.join("tok-ann-phone", "Ann")["id"], self.ann["id"])

    def test_bad_names(self):
        for bad in ["", "   ", "x" * 40]:
            with self.assertRaises(ActionError):
                self.room.join("t-" + bad, bad)

    def test_non_admin_cannot_create_rounds(self):
        with self.assertRaises(ActionError):
            self.act("tok-ann", type="round_create", round={"type": "fist", "title": "x"})

    def test_unknown_token_rejected(self):
        with self.assertRaises(ActionError):
            self.act("nope", type="react", emoji="🎉")

    # ------------------------------------------------------------ rounds

    def test_choice_vote_and_change_vote(self):
        rid = self.launch(type="choice", options=["A", "B"])
        self.act("tok-ann", type="vote", roundId=rid, value=0)
        self.act("tok-ann", type="vote", roundId=rid, value=1)
        votes = {v["name"]: v["value"] for v in self.round_view("tok-bob", rid)["votes"]}
        self.assertEqual(votes, {"Ann": 1})

    def test_invalid_votes_rejected(self):
        cases = [
            ({"type": "choice", "options": ["A", "B"]}, [2, -1, "A", True]),
            ({"type": "dots", "options": ["A", "B"], "dots": 3}, [[2, 2], [1], [-1, 1]]),
            ({"type": "scale", "min": 0, "max": 100}, [101, -5, "lots"]),
            ({"type": "matrix", "options": ["P1", "P2"], "columns": ["Go", "Stop"]}, [[0, 2], [0]]),
            ({"type": "poker"}, ["4", 4]),
            ({"type": "fist"}, [6, -1]),
            ({"type": "agree"}, [3, -3]),
        ]
        for spec, bad_values in cases:
            rid = self.launch(**spec)
            for v in bad_values:
                with self.assertRaises(ActionError, msg=f"{spec['type']} {v!r}"):
                    self.act("tok-ann", type="vote", roundId=rid, value=v)

    def test_valid_votes_accepted(self):
        cases = [
            ({"type": "dots", "options": ["A", "B"], "dots": 3}, [2, 1]),
            ({"type": "scale", "min": 0, "max": 100}, 35),
            ({"type": "matrix", "options": ["P1", "P2"], "columns": ["Go", "Stop"]}, [0, 1]),
            ({"type": "poker"}, "8"),
            ({"type": "fist"}, 4),
            ({"type": "agree"}, -2),
        ]
        for spec, value in cases:
            rid = self.launch(**spec)
            self.act("tok-ann", type="vote", roundId=rid, value=value)

    def test_hidden_round_hides_values_until_closed(self):
        rid = self.launch(type="poker")
        self.act("tok-ann", type="vote", roundId=rid, value="5")
        self.act("tok-bob", type="vote", roundId=rid, value="8")
        bob_view = self.round_view("tok-bob", rid)
        self.assertEqual(bob_view["votes"], [])
        self.assertEqual(sorted(bob_view["voters"]), sorted([self.ann["id"], self.bob["id"]]))
        self.assertEqual(bob_view["mine"], "8")
        self.act("tok-admin", type="round_close", id=rid)
        self.assertEqual(len(self.round_view("tok-bob", rid)["votes"]), 2)

    def test_open_round_visible_live_when_not_hidden(self):
        rid = self.launch(type="fist", hidden=False)
        self.act("tok-ann", type="vote", roundId=rid, value=3)
        self.assertEqual(self.round_view("tok-bob", rid)["votes"][0]["value"], 3)

    def test_cannot_vote_on_closed_round(self):
        rid = self.launch(type="fist")
        self.act("tok-admin", type="round_close", id=rid)
        with self.assertRaises(ActionError):
            self.act("tok-ann", type="vote", roundId=rid, value=3)

    def test_timer_closes_round(self):
        rid = self.launch(type="fist", timer=60)
        self.clock.t += 59
        self.assertFalse(self.room.tick())
        self.clock.t += 2
        self.assertTrue(self.room.tick())
        self.assertEqual(self.round_view("tok-ann", rid)["status"], "closed")

    def test_extend_timer(self):
        rid = self.launch(type="fist", timer=60)
        self.act("tok-admin", type="round_extend", id=rid, seconds=30)
        self.clock.t += 80
        self.room.tick()
        self.assertEqual(self.round_view("tok-ann", rid)["status"], "open")

    def test_launching_a_round_closes_the_live_one(self):
        a = self.launch(type="fist")
        b = self.launch(type="agree")
        self.assertEqual(self.round_view("tok-ann", a)["status"], "closed")
        self.assertEqual(self.room.view(self.ann["id"])["live"], b)

    def agenda(self, token="tok-admin"):
        return self.room.view(self.room.tokens[token]).get("agenda")

    def test_agenda_item_stays_after_launch_and_can_rerun(self):
        a = self.act("tok-admin", type="round_create", round={"type": "fist", "title": "Later"}, launch=False)
        self.assertIsNone(self.agenda("tok-ann"))  # agenda stays private to the admin
        self.assertEqual([x["title"] for x in self.agenda()], ["Later"])
        r1 = self.act("tok-admin", type="agenda_launch", id=a["id"])
        self.assertEqual(self.round_view("tok-ann", r1["id"])["status"], "open")
        self.act("tok-ann", type="vote", roundId=r1["id"], value=2)
        self.act("tok-admin", type="round_close", id=r1["id"])
        self.assertEqual(self.agenda()[0]["runs"], 1)
        r2 = self.act("tok-admin", type="agenda_launch", id=a["id"])
        second = self.round_view("tok-ann", r2["id"])
        self.assertEqual((second["status"], second["run"], second["mine"]), ("open", 2, None))  # a fresh vote
        self.assertEqual(self.round_view("tok-ann", r1["id"])["votes"][0]["value"], 2)  # first results kept
        self.assertEqual(self.agenda()[0]["runs"], 2)

    def test_revote_a_finished_round(self):
        rid = self.launch(type="choice", options=["A", "B"])
        self.act("tok-ann", type="vote", roundId=rid, value=0)
        self.act("tok-admin", type="round_close", id=rid)
        new = self.act("tok-admin", type="round_revote", id=rid)["id"]
        fresh = self.round_view("tok-ann", new)
        self.assertEqual((fresh["title"], fresh["options"], fresh["run"], fresh["status"]), ("Question?", ["A", "B"], 2, "open"))

    def test_agenda_reorder_and_delete(self):
        ids = [self.act("tok-admin", type="round_create", round={"type": "fist", "title": t})["id"] for t in "ABC"]
        self.act("tok-admin", type="agenda_move", id=ids[2], by=-2)
        self.assertEqual([x["title"] for x in self.agenda()], ["C", "A", "B"])
        self.act("tok-admin", type="agenda_delete", id=ids[0])
        self.assertEqual([x["title"] for x in self.agenda()], ["C", "B"])

    def test_old_draft_rounds_move_to_the_agenda(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "state.json")
            with open(path, "w") as f:
                json.dump({"users": {}, "tokens": {}, "rounds": [
                    {"id": "r1", "type": "fist", "title": "Old draft", "timer": 0, "hidden": True, "status": "draft",
                     "votes": {}, "endsAt": None, "createdAt": 1, "closedAt": None}]}, f)
            room = Room(path=path, clock=self.clock)
            room.join("t1", "Laurence")
            v = room.view(room.tokens["t1"])
            self.assertEqual(([a["title"] for a in v["agenda"]], v["rounds"]), (["Old draft"], []))

    def test_bad_round_specs(self):
        for spec in [
            {"type": "nope", "title": "x"},
            {"type": "choice", "title": "x", "options": ["only one"]},
            {"type": "fist", "title": ""},
            {"type": "scale", "title": "x", "min": 10, "max": 5},
            {"type": "fist", "title": "x", "timer": 99999},
        ]:
            with self.assertRaises(ActionError, msg=spec):
                self.act("tok-admin", type="round_create", round=spec)

    # ------------------------------------------------------------ retro board

    def test_cards_agree_disagree(self):
        c = self.act("tok-ann", type="card_add", column="well", text="Deploys were smooth")
        self.act("tok-bob", type="card_vote", cardId=c["id"], value=1)
        self.act("tok-admin", type="card_vote", cardId=c["id"], value=-1)
        card = self.room.view(self.ann["id"])["cards"][0]
        self.assertEqual(card["author"], "Ann")
        self.assertEqual(sorted(card["agree"]), ["Bob"])
        self.assertEqual(sorted(card["disagree"]), ["Laurence"])

    def test_anonymous_card_hides_author_from_others(self):
        self.act("tok-ann", type="card_add", column="better", text="Too many meetings", anon=True)
        self.assertIsNone(self.room.view(self.bob["id"])["cards"][0]["author"])
        self.assertTrue(self.room.view(self.ann["id"])["cards"][0]["mine"])

    def test_locked_board_rejects_cards(self):
        self.act("tok-admin", type="board_lock", locked=True)
        with self.assertRaises(ActionError):
            self.act("tok-ann", type="card_add", column="well", text="x")

    def test_only_author_or_admin_deletes_card(self):
        c = self.act("tok-ann", type="card_add", column="ideas", text="Pairing Fridays")
        with self.assertRaises(ActionError):
            self.act("tok-bob", type="card_delete", cardId=c["id"])
        self.act("tok-admin", type="card_delete", cardId=c["id"])
        self.assertEqual(self.room.view(self.ann["id"])["cards"], [])

    def test_spotlight_card_starts_agree_round(self):
        c = self.act("tok-ann", type="card_add", column="well", text="Standups were short")
        r = self.act("tok-admin", type="card_spotlight", cardId=c["id"], timer=60)
        live = self.round_view("tok-bob", r["id"])
        self.assertEqual((live["type"], live["title"], live["status"]), ("agree", "Standups were short", "open"))

    # ------------------------------------------------------------ polling fallback

    def test_poll_returns_state_and_new_events(self):
        uid = self.ann["id"]
        first = self.room.poll(uid, -1)
        self.assertEqual(first["state"]["me"]["name"], "Ann")
        self.assertEqual(first["events"], [])
        self.act("tok-bob", type="react", emoji="🎉")
        second = self.room.poll(uid, first["seq"])
        self.assertEqual([e["event"] for e in second["events"]], ["react"])
        self.assertEqual(self.room.poll(uid, second["seq"])["events"], [])

    def test_polling_counts_as_online_until_it_stops(self):
        self.room.poll(self.ann["id"], -1)
        online = lambda: {p["name"]: p["online"] for p in self.room.view(self.bob["id"])["people"]}  # noqa: E731
        self.assertTrue(online()["Ann"])
        self.clock.t += 10
        self.room.tick()
        self.assertFalse(online()["Ann"])

    # ------------------------------------------------------------ persistence & privacy

    def test_save_and_load(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "state.json")
            room = Room(path=path, clock=self.clock)
            room.join("t1", "Laurence")
            rid = room.act("t1", {"type": "round_create", "round": {"type": "fist", "title": "Q"}, "launch": True})["id"]
            room.act("t1", {"type": "vote", "roundId": rid, "value": 4})
            room.save()
            again = Room(path=path, clock=self.clock)
            self.assertEqual(again.join("t1", "Laurence")["admin"], True)
            self.assertEqual(again.view(again.tokens["t1"])["rounds"][0]["mine"], 4)

    def test_view_never_leaks_tokens_or_admin_code_to_non_admins(self):
        blob = json.dumps(self.room.view(self.ann["id"]))
        self.assertNotIn("tok-", blob)
        self.assertNotIn(f'"adminCode": "{self.room.admin_code}"', blob)
        self.assertIn(self.room.admin_code, json.dumps(self.room.view(self.admin["id"])))


if __name__ == "__main__":
    unittest.main()
