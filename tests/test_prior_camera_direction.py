"""Backend camera-direction prompt and arbitrate path tests.

Fully offline: DeepSeek credentials and HTTP calls are mocked, no real network.
"""
import asyncio
import json

from api import deepseek_prior as prior


FULL_BODY_OUTPUT = {
    "occlusion_map": {
        "support": {"status": "visible", "reason_zh": "locked support shape"},
        "inner_top": {"status": "none", "reason_zh": "no inner top"},
        "outerwear": {"status": "none", "reason_zh": "no outerwear"},
        "bottom": {"status": "visible", "reason_zh": "visible full body"},
        "hosiery": {"status": "none", "reason_zh": "no hosiery"},
        "footwear": {"status": "visible", "reason_zh": "visible full body"},
        "accessories": {"status": "none", "reason_zh": "no accessories"},
    },
    "is_closed_chest": False,
    "attire_prose": (
        "a fitted charcoal wool dress settling naturally over the torso, "
        "a matte leather belt cinching the waist, and knee-high leather boots "
        "completing the look"
    ),
    "pose_prose": "standing with her weight shifted onto one hip, shoulders relaxed",
    "physics_notes_zh": [],
}


class _FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._payload


class _FakeAsyncClient:
    """Records request body; never touches the network."""

    def __init__(self, payload=None, status_code=200):
        self.payload = payload or {
            "choices": [{"message": {"content": json.dumps(FULL_BODY_OUTPUT)}}],
            "usage": {"total_tokens": 123},
        }
        self.status_code = status_code
        self.captured = None

    async def post(self, url, json=None, headers=None, timeout=None):
        self.captured = {"url": url, "json": json, "headers": headers, "timeout": timeout}
        return _FakeResponse(self.payload, self.status_code)


def _mock_credentials(monkeypatch):
    monkeypatch.setattr(
        prior,
        "_get_deepseek_credentials",
        lambda: ("https://example.invalid/chat/completions", "test-key", "deepseek-chat"),
    )


def _make_request(**overrides):
    base = dict(
        shot_type="full body shot",
        body_type="slim athletic frame",
        cup_size="full bust",
        support_mode="default",
        realism_mode="candid",
        pose="standing with her weight shifted onto one hip",
        scene="sunlit loft",
        lighting="soft window daylight",
        expression="",
    )
    base.update(overrides)
    return prior.WardrobeArbitrateRequest(**base)


def _run(req, client):
    return asyncio.run(prior.arbitrate_wardrobe_prior(req, http_client=client))


def _split_messages(body):
    msgs = body["messages"]
    system = next(m["content"] for m in msgs if m["role"] == "system")
    user = next(m["content"] for m in msgs if m["role"] == "user")
    return system, user


def _user_payload(user):
    return json.loads(user.split("\n", 1)[1])


# ---------------- build_system_prompt pure function ----------------

def test_default_system_prompt_unchanged():
    assert prior.build_system_prompt() == prior.SYSTEM_PROMPT
    assert prior.build_system_prompt(None) == prior.SYSTEM_PROMPT
    assert prior.build_system_prompt("") == prior.SYSTEM_PROMPT
    assert prior.build_system_prompt("   ").strip() == prior.SYSTEM_PROMPT.strip()
    assert "CAMERA DIRECTION AWARENESS" not in prior.SYSTEM_PROMPT
    assert "CAMERA DIRECTION AWARENESS" not in prior.build_system_prompt(None)


def test_system_prompt_injects_for_back_and_over():
    back = prior.build_system_prompt("Back-Facing")
    over = prior.build_system_prompt("Over-Shoulder")
    assert back.startswith(prior.SYSTEM_PROMPT)
    assert over.startswith(prior.SYSTEM_PROMPT)
    assert "CAMERA DIRECTION AWARENESS" in back
    assert "Back-Facing" in back
    assert "CAMERA DIRECTION AWARENESS" in over
    assert "Over-Shoulder" in over


# ---------------- arbitrate end-to-end (fully mocked) ----------------

def test_default_request_omits_direction_from_context(monkeypatch):
    _mock_credentials(monkeypatch)
    client = _FakeAsyncClient()
    result = _run(_make_request(camera_direction=None), client)

    body = client.captured["json"]
    system, user = _split_messages(body)
    assert system == prior.SYSTEM_PROMPT
    assert "CAMERA DIRECTION AWARENESS" not in system
    assert "camera_direction" not in _user_payload(user)
    assert result["status"] == "success"


def test_back_facing_direction_reaches_system_and_user(monkeypatch):
    _mock_credentials(monkeypatch)
    client = _FakeAsyncClient()
    result = _run(_make_request(camera_direction="Back-Facing"), client)

    body = client.captured["json"]
    system, user = _split_messages(body)
    assert "CAMERA DIRECTION AWARENESS" in system
    assert "Back-Facing" in system
    payload = _user_payload(user)
    assert payload["camera_direction"] == "Back-Facing"
    assert result["status"] == "success"


def test_over_shoulder_direction_reaches_system_and_user(monkeypatch):
    _mock_credentials(monkeypatch)
    client = _FakeAsyncClient()
    _run(_make_request(camera_direction="Over-Shoulder"), client)

    body = client.captured["json"]
    system, user = _split_messages(body)
    assert "CAMERA DIRECTION AWARENESS" in system
    assert "Over-Shoulder" in system
    payload = _user_payload(user)
    assert payload["camera_direction"] == "Over-Shoulder"


def test_success_path_returns_sanitized_payload(monkeypatch):
    _mock_credentials(monkeypatch)
    client = _FakeAsyncClient()
    result = _run(_make_request(camera_direction="Back-Facing"), client)

    assert result["status"] == "success"
    assert result["violations"] == []
    data = result["data"]
    assert "wool dress" in data["attire_prose"]
    assert data["word_count"] >= 12
    assert "shoulders relaxed" in data["pose_prose"]
    assert result["usage"] == {"total_tokens": 123}


def test_no_credentials_falls_back_without_network(monkeypatch):
    monkeypatch.setattr(prior, "_get_deepseek_credentials", lambda: ("", None, "deepseek-chat"))
    client = _FakeAsyncClient()
    result = _run(_make_request(camera_direction="Back-Facing"), client)

    assert result["status"] == "fallback"
    assert client.captured is None
