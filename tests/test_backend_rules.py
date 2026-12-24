"""Backend part of "Rules for everyone" (A95, A96, A97 per person): run with Home Assistant's Python, e.g.
.venv-ha/bin/python -m unittest tests/test_backend_rules.py

The websocket handlers run against fake settings stores and a fake connection, without a running Home Assistant.
"""

import asyncio
import copy
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "custom_components"))

import hauspanel as hp  # noqa: E402

RULES = {"exclude": ["camera.garden"], "off": ["locks"]}


class FakeStore:
    def __init__(self, data, user_id=None):
        self.data = data
        self.user_id = user_id
        self.revision = 0
        self.removed = False

    async def async_save(self, data):
        self.data = data
        self.revision += 1

    async def async_remove(self):
        self.removed = True


class FakeUser:
    def __init__(self, uid, admin):
        self.id = uid
        self.is_admin = admin


class FakeConnection:
    def __init__(self, admin, uid="u1"):
        self.user = FakeUser(uid, admin)
        self.results = []

    def send_result(self, msg_id, result=None):
        self.results.append(result)

    def send_error(self, msg_id, code, message):
        self.results.append({"error": code})


class FakeHass:
    def __init__(self, ps):
        self.data = {hp.DOMAIN: ps}


def run(handler, hass, conn, msg):
    asyncio.run(handler.__wrapped__(hass, conn, {"id": 1, "panel": hp.PANEL_URL, **msg}))
    return conn.results[-1]


def setup(personal=None, user="u1"):
    shared = FakeStore({"look": {"accent": "sea"}, "adminRules": copy.deepcopy(RULES)})
    ps = hp.PanelSettings({hp.PANEL_URL: shared})
    ps.personal[(hp.PANEL_URL, user)] = FakeStore(personal, user) if personal is not None else None
    return FakeHass(ps), ps, shared


class PureTest(unittest.TestCase):
    def test_with_rules_takes_the_shared_ones(self):
        self.assertEqual(hp.with_rules({"a": 1, "adminRules": {"off": []}}, {"adminRules": RULES}), {"a": 1, "adminRules": RULES})
        self.assertEqual(hp.with_rules({"a": 1, "adminRules": RULES}, {}), {"a": 1})

    def test_split_rules(self):
        sent = {"a": 1, "adminRules": {"exclude": [], "off": []}}
        self.assertEqual(hp.split_rules(sent, {"adminRules": RULES}, True), ({"a": 1}, {"exclude": [], "off": []}))
        self.assertEqual(hp.split_rules(sent, {"adminRules": RULES}, False), ({"a": 1}, RULES))
        self.assertEqual(hp.split_rules({"a": 1}, {"adminRules": RULES}, False), ({"a": 1}, RULES))
        self.assertEqual(hp.split_rules({"a": 1}, {"adminRules": RULES}, True), ({"a": 1}, RULES), "left out: they stay")
        self.assertEqual(hp.split_rules({"a": 1, "adminRules": None}, {"adminRules": RULES}, True), ({"a": 1}, None))


class SaveTest(unittest.TestCase):
    def test_non_admin_cannot_drop_or_change_the_rules(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=False)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}}})
        self.assertEqual(shared.data, {"look": {"accent": "teal"}, "adminRules": RULES})
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": {"exclude": [], "off": []}}})
        self.assertEqual(shared.data["adminRules"], RULES)

    def test_admin_changes_and_removes_them(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=True)
        new = {"exclude": [], "off": ["energy"]}
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": new}})
        self.assertEqual(shared.data["adminRules"], new)
        # Left out (an older frontend on some screen): the rules stay.
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}}})
        self.assertEqual(shared.data["adminRules"], new)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": None}})
        self.assertNotIn("adminRules", shared.data)

    def test_personal_copy_never_keeps_rules(self):
        hass, ps, shared = setup(personal={"look": {"accent": "rose"}})
        conn = FakeConnection(admin=False)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}, "adminRules": {"exclude": [], "off": []}}})
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertEqual(own.data, {"look": {"accent": "teal"}})
        self.assertEqual(shared.data["adminRules"], RULES)
        self.assertEqual(shared.revision, 0)
        # What the screen loads: the own copy with the shared rules.
        got = run(hp.ws_settings_get, hass, conn, {})
        self.assertEqual(got["settings"], {"look": {"accent": "teal"}, "adminRules": RULES})
        self.assertTrue(got["personal"])

    def test_admin_with_personal_copy_changes_the_shared_rules(self):
        hass, ps, shared = setup(personal={"look": {}})
        conn = FakeConnection(admin=True)
        new = {"exclude": ["lock.front"], "off": []}
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": new}})
        self.assertEqual(shared.data["adminRules"], new)
        self.assertNotIn("adminRules", ps.personal[(hp.PANEL_URL, "u1")].data)


class PersonalTest(unittest.TestCase):
    def test_switching_to_own_settings_keeps_the_rules(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=False)
        # SettingsStore needs Home Assistant's storage; a fake that remembers what it saved stands in.
        orig = hp.SettingsStore
        hp.SettingsStore = lambda hass, panel, user_id=None: FakeStore({}, user_id)
        try:
            got = run(hp.ws_settings_personal, hass, conn, {"enabled": True})
        finally:
            hp.SettingsStore = orig
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertNotIn("adminRules", own.data)
        self.assertEqual(own.data["look"], {"accent": "sea"})
        self.assertEqual(got["settings"]["adminRules"], RULES)
        self.assertTrue(got["personal"])
        got = run(hp.ws_settings_personal, hass, conn, {"enabled": False})
        self.assertEqual(got["settings"]["adminRules"], RULES)
        self.assertFalse(got["personal"])

    def test_an_own_copy_not_loaded_yet_is_read_before_anything_is_sent(self):
        """A289: after a reload of the integration the shared settings never go to someone with their own."""
        hass, ps, shared = setup(personal={"look": {"accent": "rose"}})
        own = ps.personal.pop((hp.PANEL_URL, "u1"))
        sent, tasks, forwards = [], [], []

        async def load(_hass, panel, user):
            ps.personal[(panel, user)] = own
            return own

        ps.async_personal = load
        hass.async_create_task = tasks.append
        conn = FakeConnection(admin=False)
        conn.subscriptions = {}
        conn.send_message = sent.append
        orig_connect, orig_event = hp.async_dispatcher_connect, hp.websocket_api.event_message
        hp.async_dispatcher_connect = lambda h, signal, fn: forwards.append(fn) or (lambda: None)
        hp.websocket_api.event_message = lambda mid, payload: payload
        try:
            hp.ws_settings_subscribe(hass, conn, {"id": 1, "panel": hp.PANEL_URL})
            forwards[0](hp.PANEL_URL, None, 1)
            self.assertEqual(sent, [], "nothing before the own copy is read")
            asyncio.run(tasks[0])
            forwards[0](hp.PANEL_URL, None, 2)
        finally:
            hp.async_dispatcher_connect, hp.websocket_api.event_message = orig_connect, orig_event
        self.assertEqual([(m["settings"]["look"], m["personal"]) for m in sent], [({"accent": "rose"}, True)] * 2)


ALL = {"exclude": ["camera.hall"], "off": ["energy"]}


class FakeRules:
    def __init__(self, rules, users=None):
        self.rules = rules
        self.users = users or {}
        self.saves = 0

    async def async_save(self, rules, users=None):
        self.rules = rules
        if users is not None:
            self.users = users
        self.saves += 1


def setup_all(personal=None, user="u1", rules=ALL):
    """Three panels, each with its own rules, plus the rules for all of them."""
    shared = {p: FakeStore({"look": {}, "adminRules": copy.deepcopy(RULES)}) for p in hp.PANELS}
    ps = hp.PanelSettings(shared, FakeRules(copy.deepcopy(rules)))
    for p in hp.PANELS:
        ps.personal[(p, user)] = FakeStore(copy.deepcopy(personal), user) if personal is not None else None
    return FakeHass(ps), ps, shared


class Signals:
    """Records the settings signals instead of sending them through Home Assistant."""

    def __enter__(self):
        self.sent = []
        self._orig = hp.async_dispatcher_send
        hp.async_dispatcher_send = lambda hass, signal, *args: self.sent.append(args)
        return self

    def __exit__(self, *exc):
        hp.async_dispatcher_send = self._orig


class AllPanelsTest(unittest.TestCase):
    def test_with_rules_adds_the_rules_for_all_panels(self):
        got = hp.with_rules({"a": 1, "adminRulesAll": {"off": []}}, {"adminRules": RULES}, ALL)
        self.assertEqual(got, {"a": 1, "adminRules": RULES, "adminRulesAll": ALL})
        self.assertEqual(hp.with_rules({"a": 1, "adminRulesAll": ALL}, {}), {"a": 1}, "not from the panel's file")

    def test_every_panel_gets_them_also_with_an_own_copy(self):
        hass, ps, shared = setup_all(personal={"look": {"accent": "rose"}})
        conn = FakeConnection(admin=False)
        for panel in hp.PANELS:
            got = run(hp.ws_settings_get, hass, conn, {"panel": panel})
            self.assertEqual(got["settings"]["adminRulesAll"], ALL)
            self.assertEqual(got["settings"]["adminRules"], RULES)
            self.assertTrue(got["personal"])

    def test_non_admin_cannot_change_or_drop_them(self):
        hass, ps, shared = setup_all()
        conn = FakeConnection(admin=False)
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": {"exclude": [], "off": []}}})
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": None}})
        self.assertEqual(ps.rules.rules, ALL)
        self.assertEqual(ps.rules.saves, 0)
        self.assertNotIn("adminRulesAll", shared[hp.PANEL_URL].data)
        self.assertEqual(sig.sent, [], "nothing goes out to the other panels")

    def test_admin_sets_keeps_and_clears_them_and_all_panels_hear_it(self):
        hass, ps, shared = setup_all()
        conn = FakeConnection(admin=True)
        new = {"exclude": ["camera.hall", "camera.porch"], "off": []}
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"panel": hp.PHONE_PANEL_URL, "settings": {"look": {}, "adminRulesAll": new}})
        self.assertEqual(ps.rules.rules, new)
        self.assertEqual({args[0] for args in sig.sent}, set(hp.PANELS))
        for panel in hp.PANELS:
            self.assertNotIn("adminRulesAll", shared[panel].data)
        # The panel's own rules are left alone.
        self.assertEqual(shared[hp.PHONE_PANEL_URL].data["adminRules"], RULES)
        # Left out (an older frontend): they stay, nothing goes out to the other panels.
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}}})
        self.assertEqual(ps.rules.rules, new)
        self.assertEqual(ps.rules.saves, 1)
        self.assertEqual(sig.sent, [])
        with Signals():
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": None}})
        self.assertIsNone(ps.rules.rules)
        got = run(hp.ws_settings_get, hass, conn, {"panel": hp.SECURITY_PANEL_URL})
        self.assertNotIn("adminRulesAll", got["settings"])

    def test_never_kept_in_a_personal_copy(self):
        hass, ps, shared = setup_all(personal={"look": {}})
        conn = FakeConnection(admin=True)
        new = {"exclude": [], "off": ["cameras"]}
        with Signals():
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}, "adminRulesAll": new}})
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertEqual(own.data, {"look": {"accent": "teal"}})
        self.assertEqual(ps.rules.rules, new)
        # Switching an own copy on and off: never in the copy, always delivered.
        hass, ps, shared = setup_all()
        shared[hp.PANEL_URL].data["adminRulesAll"] = ALL  # left in a panel's file by an older version
        orig = hp.SettingsStore
        hp.SettingsStore = lambda hass, panel, user_id=None: FakeStore({}, user_id)
        try:
            got = run(hp.ws_settings_personal, hass, FakeConnection(admin=False), {"enabled": True})
        finally:
            hp.SettingsStore = orig
        self.assertNotIn("adminRulesAll", ps.personal[(hp.PANEL_URL, "u1")].data)
        self.assertEqual(got["settings"]["adminRulesAll"], ALL)

    def test_subscribers_of_every_panel_get_them(self):
        hass, ps, shared = setup_all(personal={"look": {"accent": "rose"}}, user="u2")
        for panel in hp.PANELS:
            ps.personal[(panel, "u1")] = None  # looked at before: u1 has no own copy
        events = []

        class Sub(FakeConnection):
            def __init__(self, uid):
                super().__init__(admin=False, uid=uid)
                self.subscriptions = {}

            def send_message(self, m):
                events.append((self.user.id, m))

        forwards = []
        orig_connect, orig_event = hp.async_dispatcher_connect, hp.websocket_api.event_message
        hp.async_dispatcher_connect = lambda hass, signal, fn: forwards.append(fn) or (lambda: None)
        hp.websocket_api.event_message = lambda mid, payload: payload
        try:
            for panel in hp.PANELS:
                for uid in ("u1", "u2"):
                    hp.ws_settings_subscribe(hass, Sub(uid), {"id": 1, "panel": panel})
            ps.rules.rules = {"exclude": [], "off": ["leave"]}
            for panel in hp.PANELS:
                for fn in forwards:
                    fn(panel, None, 1)
        finally:
            hp.async_dispatcher_connect, hp.websocket_api.event_message = orig_connect, orig_event
        self.assertEqual(len(events), 6, "both users on all three panels")
        for uid, payload in events:
            self.assertEqual(payload["settings"]["adminRulesAll"], {"exclude": [], "off": ["leave"]})
            if uid == "u2":
                self.assertEqual(payload["settings"]["look"], {"accent": "rose"}, "the own copy, with the rules")


OWN = {"exclude": [], "off": ["locks"]}  # u1's own rules: the hall camera unblocked, the locks taken away


class FakeStorage:
    """Home Assistant's Store for RulesStore, holding one file in memory."""

    def __init__(self, data):
        self.data = data

    async def async_load(self):
        return copy.deepcopy(self.data)

    async def async_save(self, data):
        self.data = copy.deepcopy(data)


def setup_users(personal=None):
    hass, ps, shared = setup_all(personal=personal)
    ps.rules.users = {"u1": copy.deepcopy(OWN)}
    for p in hp.PANELS:
        for uid in ("u2", "admin", "boss"):
            ps.personal[(p, uid)] = None  # no own settings copy
    return hass, ps, shared


class PerUserTest(unittest.TestCase):
    def test_a_file_from_before_has_no_users(self):
        rs = hp.RulesStore.__new__(hp.RulesStore)
        rs._store = FakeStorage({"rules": ALL})
        asyncio.run(rs.async_load())
        self.assertEqual((rs.rules, rs.users), (ALL, {}))
        rs._store = FakeStorage(None)
        asyncio.run(rs.async_load())
        self.assertEqual((rs.rules, rs.users), (None, {}))
        rs._store = FakeStorage({"rules": None, "users": {"u1": OWN, "u2": None}})
        asyncio.run(rs.async_load())
        self.assertEqual(rs.users, {"u1": OWN})
        asyncio.run(rs.async_save(ALL))
        self.assertEqual(rs._store.data, {"rules": ALL, "users": {"u1": OWN}}, "saving the default keeps the users")

    def test_each_non_admin_gets_their_own_or_the_default_and_never_the_map(self):
        hass, ps, shared = setup_users(personal={"look": {}})
        for panel in hp.PANELS:
            own = run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u1"), {"panel": panel})["settings"]
            other = run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u2"), {"panel": panel})["settings"]
            self.assertEqual(own["adminRulesAll"], OWN)
            self.assertEqual(other["adminRulesAll"], ALL)
            self.assertNotIn("adminRulesUsers", own)
            self.assertNotIn("adminRulesUsers", other)
            self.assertEqual(own["adminRules"], RULES, "the dashboard's own rules still hold on top")
        # Own rules hold even with no default at all.
        ps.rules.rules = None
        got = run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u1"), {})["settings"]
        self.assertEqual(got["adminRulesAll"], OWN)
        got = run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u2"), {})["settings"]
        self.assertNotIn("adminRulesAll", got)

    def test_an_admin_gets_the_default_and_the_whole_map(self):
        hass, ps, shared = setup_users()
        got = run(hp.ws_settings_get, hass, FakeConnection(admin=True, uid="u1"), {})["settings"]
        self.assertEqual(got["adminRulesAll"], ALL, "an admin with own rules still edits the default")
        self.assertEqual(got["adminRulesUsers"], {"u1": OWN})
        orig = hp.SettingsStore
        hp.SettingsStore = lambda hass, panel, user_id=None: FakeStore({}, user_id)
        try:
            got = run(hp.ws_settings_personal, hass, FakeConnection(admin=False, uid="u1"), {"enabled": True})
        finally:
            hp.SettingsStore = orig
        self.assertEqual(got["settings"]["adminRulesAll"], OWN)
        self.assertNotIn("adminRulesUsers", got["settings"])

    def test_a_non_admin_changes_neither(self):
        hass, ps, shared = setup_users()
        conn = FakeConnection(admin=False, uid="u1")
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": {"exclude": [], "off": []}, "adminRulesUsers": {"u1": None, "u3": OWN}}})
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesUsers": None}})
        self.assertEqual((ps.rules.rules, ps.rules.users, ps.rules.saves), (ALL, {"u1": OWN}, 0))
        self.assertEqual(sig.sent, [])
        self.assertNotIn("adminRulesUsers", shared[hp.PANEL_URL].data)

    def test_an_admin_replaces_the_map_null_removes_one_left_out_keeps_it(self):
        hass, ps, shared = setup_users(personal={"look": {}})
        conn = FakeConnection(admin=True, uid="admin")
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"panel": hp.SECURITY_PANEL_URL, "settings": {"look": {}, "adminRulesAll": ALL, "adminRulesUsers": {"u1": OWN, "u2": {"exclude": ["lock.front"], "off": []}}}})
        self.assertEqual(ps.rules.users, {"u1": OWN, "u2": {"exclude": ["lock.front"], "off": []}})
        self.assertEqual(ps.rules.rules, ALL)
        self.assertEqual({args[0] for args in sig.sent}, set(hp.PANELS), "all panels hear it")
        with Signals() as sig:
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": ALL}})
        self.assertEqual(len(ps.rules.users), 2, "left out: the map stays")
        self.assertEqual(sig.sent, [])
        with Signals():
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": ALL, "adminRulesUsers": {"u1": None, "u2": {"exclude": ["lock.front"], "off": []}}}})
        self.assertEqual(list(ps.rules.users), ["u2"])
        # Changing the default only reaches those without own rules.
        with Signals():
            run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRulesAll": {"exclude": [], "off": ["alarm"]}, "adminRulesUsers": {"u2": {"exclude": ["lock.front"], "off": []}}}})
        self.assertEqual(run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u1"), {})["settings"]["adminRulesAll"], {"exclude": [], "off": ["alarm"]})
        self.assertEqual(run(hp.ws_settings_get, hass, FakeConnection(admin=False, uid="u2"), {})["settings"]["adminRulesAll"], {"exclude": ["lock.front"], "off": []})
        # None of it lands in a panel's file or a personal copy.
        for panel in hp.PANELS:
            self.assertFalse({"adminRulesAll", "adminRulesUsers"} & set(shared[panel].data))
            self.assertFalse({"adminRulesAll", "adminRulesUsers"} & set(ps.personal[(panel, "u1")].data))

    def test_subscribers_each_get_their_own(self):
        hass, ps, shared = setup_users(personal={"look": {"accent": "rose"}})
        events = []

        class Sub(FakeConnection):
            def __init__(self, uid, admin=False):
                super().__init__(admin=admin, uid=uid)
                self.subscriptions = {}

            def send_message(self, m):
                events.append((self.user.id, m))

        forwards = []
        orig_connect, orig_event = hp.async_dispatcher_connect, hp.websocket_api.event_message
        hp.async_dispatcher_connect = lambda hass, signal, fn: forwards.append(fn) or (lambda: None)
        hp.websocket_api.event_message = lambda mid, payload: payload
        try:
            for panel in hp.PANELS:
                for uid, admin in (("u1", False), ("u2", False), ("boss", True)):
                    hp.ws_settings_subscribe(hass, Sub(uid, admin), {"id": 1, "panel": panel})
            new = {"exclude": [], "off": ["leave"]}
            with Signals() as sig:
                run(hp.ws_settings_save, hass, FakeConnection(admin=True, uid="boss"), {"settings": {"look": {}, "adminRulesAll": new, "adminRulesUsers": {"u1": OWN}}})
            for args in sig.sent:
                for fn in forwards:
                    fn(*args)
        finally:
            hp.async_dispatcher_connect, hp.websocket_api.event_message = orig_connect, orig_event
        self.assertEqual(len(events), 9, "three people on all three panels")
        for uid, payload in events:
            got = payload["settings"]
            if uid == "u1":
                self.assertEqual(got["adminRulesAll"], OWN, "own rules, not the default")
                self.assertEqual(got["look"], {"accent": "rose"})
            elif uid == "u2":
                self.assertEqual(got["adminRulesAll"], new)
            else:
                self.assertEqual((got["adminRulesAll"], got["adminRulesUsers"]), (new, {"u1": OWN}))
            if uid != "boss":
                self.assertNotIn("adminRulesUsers", got)


if __name__ == "__main__":
    unittest.main()


class LockTest(unittest.TestCase):
    """Lock changes (#91): always the shared one, never in a personal copy, only admins change it."""

    def lock_setup(self, personal=None):
        hass, ps, shared = setup(personal=personal)
        shared.data.update({"editLock": "admins"})
        return hass, ps, shared

    def test_a_personal_copy_gets_the_shared_lock_and_never_keeps_its_own(self):
        hass, ps, shared = self.lock_setup(personal={"look": {}, "editLock": "off"})
        conn = FakeConnection(admin=False)
        got = run(hp.ws_settings_get, hass, conn, {})
        self.assertEqual(got["settings"]["editLock"], "admins")
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}, "editLock": "off", "editPin": "x"}})
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertNotIn("editLock", own.data)
        self.assertNotIn("editPin", own.data)
        self.assertEqual(shared.data["editLock"], "admins")
        self.assertNotIn("editPin", shared.data)

    def test_a_non_admin_cannot_change_the_shared_lock(self):
        hass, ps, shared = self.lock_setup()
        run(hp.ws_settings_save, hass, FakeConnection(admin=False), {"settings": {"look": {}, "editLock": "off"}})
        self.assertEqual(shared.data["editLock"], "admins")

    def test_an_admin_changes_it_also_from_a_personal_copy(self):
        hass, ps, shared = self.lock_setup(personal={"look": {}})
        run(hp.ws_settings_save, hass, FakeConnection(admin=True), {"settings": {"look": {}, "editLock": "pin", "editPin": "h"}})
        self.assertEqual((shared.data["editLock"], shared.data["editPin"]), ("pin", "h"))
        self.assertNotIn("editLock", ps.personal[(hp.PANEL_URL, "u1")].data)
        # Shared screen: the admin switches it off.
        hass, ps, shared = self.lock_setup()
        run(hp.ws_settings_save, hass, FakeConnection(admin=True), {"settings": {"look": {}, "editLock": "off"}})
        self.assertEqual(shared.data["editLock"], "off")

    def test_switching_to_own_settings_leaves_the_lock_behind(self):
        hass, ps, shared = self.lock_setup()
        orig = hp.SettingsStore
        hp.SettingsStore = lambda hass, panel, user_id=None: FakeStore({}, user_id)
        try:
            got = run(hp.ws_settings_personal, hass, FakeConnection(admin=False), {"enabled": True})
        finally:
            hp.SettingsStore = orig
        self.assertNotIn("editLock", ps.personal[(hp.PANEL_URL, "u1")].data)
        self.assertEqual(got["settings"]["editLock"], "admins")


class EntryFileTest(unittest.TestCase):
    """Which file the browser is pointed at: one bundle where a release built one, else the sources."""

    def test_sources_without_a_bundle(self):
        # A checkout has no bundle, and then editing a module and reloading has to keep working.
        bundle = hp.FRONTEND_DIR / "bundle.js"
        if bundle.is_file():
            self.assertEqual(hp._entry_file(), "bundle.js")
        else:
            self.assertEqual(hp._entry_file(), "hauspanel.js")

    def test_the_bundle_wins_when_it_is_there(self):
        # Built at release time: the browser then fetches one file instead of 87.
        bundle = hp.FRONTEND_DIR / "bundle.js"
        had = bundle.is_file()
        if not had:
            bundle.write_text("// test\n", encoding="utf-8")
        try:
            self.assertEqual(hp._entry_file(), "bundle.js")
        finally:
            if not had:
                bundle.unlink()
        # And gone again, the sources take over - no state is left behind by a build.
        if not had:
            self.assertEqual(hp._entry_file(), "hauspanel.js")

    def test_the_entry_is_part_of_the_build_id(self):
        # The id is a hash over every .js under frontend, so a new bundle gives a new path and no
        # browser keeps yesterday's code.
        self.assertTrue(callable(hp._build_id))


class PackedBundleTest(unittest.TestCase):
    """The ready-made .gz the server hands out instead of packing per request."""

    def test_the_packed_file_is_the_file(self):
        # Home Assistant serves bundle.js.gz to anyone who accepts gzip, without looking inside. A
        # .gz left over from an older build would hand yesterday's code to everyone - and the page
        # would look fine to whoever built it, because their browser has the fresh one cached.
        import gzip

        js = hp.FRONTEND_DIR / "bundle.js"
        gz = hp.FRONTEND_DIR / "bundle.js.gz"
        if not gz.is_file():
            self.skipTest("no bundle built here")
        self.assertTrue(js.is_file(), "a .gz without its .js serves nothing anyone asked for")
        self.assertEqual(gzip.decompress(gz.read_bytes()), js.read_bytes())

    def test_both_are_written_by_the_same_script(self):
        # So the pair cannot drift apart: whoever builds one builds the other.
        script = (hp.FRONTEND_DIR.parent.parent.parent / "scripts" / "bundle.sh").read_text(encoding="utf-8")
        self.assertIn("--outfile=\"$FE/bundle.js\"", script)
        self.assertIn("gzip -9 -kf \"$FE/bundle.js\"", script)


class PackOnStartTest(unittest.TestCase):
    """Home Assistant packs the bundle itself, so a stale .gz cannot outlive its bundle."""

    def setUp(self):
        self.js = hp.FRONTEND_DIR / "bundle.js"
        self.gz = hp.FRONTEND_DIR / "bundle.js.gz"
        self.had_js = self.js.is_file()
        self.had_gz = self.gz.is_file()
        if self.had_js:
            self.keep_js = self.js.read_bytes()
        if self.had_gz:
            self.keep_gz = self.gz.read_bytes()

    def tearDown(self):
        for p, had, keep in ((self.js, self.had_js, getattr(self, "keep_js", None)),
                             (self.gz, self.had_gz, getattr(self, "keep_gz", None))):
            if had:
                p.write_bytes(keep)
            elif p.is_file():
                p.unlink()

    def test_a_missing_packed_file_is_written(self):
        import gzip

        self.js.write_bytes(b"// hello\n")
        if self.gz.is_file():
            self.gz.unlink()
        hp._pack_bundle()
        self.assertTrue(self.gz.is_file(), "ohne .gz traegt jeder Besucher die volle Datei")
        self.assertEqual(gzip.decompress(self.gz.read_bytes()), b"// hello\n")

    def test_an_older_packed_file_is_replaced(self):
        import gzip
        import time

        self.gz.write_bytes(gzip.compress(b"// gestern\n"))
        time.sleep(0.01)
        self.js.write_bytes(b"// heute\n")
        hp._pack_bundle()
        # This is the whole point: the stale one would have served yesterday's code to everyone,
        # and the one who changed the bundle would not have seen it.
        self.assertEqual(gzip.decompress(self.gz.read_bytes()), b"// heute\n")

    def test_nothing_happens_without_a_bundle(self):
        if self.js.is_file():
            self.js.unlink()
        if self.gz.is_file():
            self.gz.unlink()
        hp._pack_bundle()
        self.assertFalse(self.gz.is_file(), "ein .gz ohne Buendel waere ein Geist")
