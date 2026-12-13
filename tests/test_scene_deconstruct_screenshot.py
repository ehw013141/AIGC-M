# -*- coding: utf-8 -*-
"""deconstruct-scene 回归：photo 缺省零回归 + game_screenshot 追加段注入。

迁移自旧 tests/test_observer_pipeline.py（观察者片场 M1）中的两条场景解构用例。
全部离线 Mock：零网络、零计费。

说明：requirements-dev 未引入 anyio / pytest-anyio，原 `@pytest.mark.anyio`
异步用例实为「coroutine 未 await」的空跑假绿；此处改为普通同步用例，
内部以 `asyncio.run(...)` 真正执行并断言，逻辑与原文件逐条一致。
"""
import asyncio
import json

from api.deepseek_prior import (
    GAME_SCREENSHOT_SCENE_SECTION,
    SCENE_DECONSTRUCT_SYSTEM_PROMPT,
    DeconstructSceneRequest,
    deconstruct_scene_asset,
)

# 微型合法 data URL（仅通过格式校验，不参与解码）
TINY_IMAGE = "data:image/png;base64,iVBORw0KGgo="


# ---------------------------------------------------------------------------
# Mock 上游
# ---------------------------------------------------------------------------
class _FakeResponse:
    def __init__(self, payload, status_code=200, text=None):
        self._payload = payload
        self.status_code = status_code
        self.text = text if text is not None else json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._payload


class ScriptedDeepSeek:
    """可脚本化返回：成功体 / 非 200 / 抛异常（超时等），并记录请求体。"""

    def __init__(self, *, content=None, payload=None, status_code=200, exc=None):
        self.content = content
        self.payload = payload
        self.status_code = status_code
        self.exc = exc
        self.calls = []

    async def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "json": json, "headers": headers})
        if self.exc is not None:
            raise self.exc
        if self.status_code != 200:
            return _FakeResponse({"error": "upstream"}, self.status_code, text="upstream failure body")
        if self.payload is not None:
            return _FakeResponse(self.payload)
        return _FakeResponse(
            {
                "choices": [{"message": {"content": self.content}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 20, "total_tokens": 30},
            }
        )


_SCENE_FAKE_PAYLOAD = {
    "label_zh": "石砌回廊",
    "label_en": "Stone Cloister",
    "value": (
        "a weathered stone cloister with mossy joints, rough timber benches, "
        "and soft overcast daylight falling from an open courtyard"
    ),
    "suggested_group": "石砌回廊",
    "indoor_outdoor": "indoor",
}


async def _call_scene(req, fake):
    return await deconstruct_scene_asset(req, http_client=fake, api_key_override="test-key")


# ---------------------------------------------------------------------------
# deconstruct-scene 回归（photo 零回归 / game_screenshot 注入）
# ---------------------------------------------------------------------------
def test_deconstruct_scene_photo_prompt_unchanged():
    scene_content = json.dumps(_SCENE_FAKE_PAYLOAD, ensure_ascii=False)
    fake = ScriptedDeepSeek(content=scene_content)

    # 缺省 source_type
    res = asyncio.run(
        _call_scene(DeconstructSceneRequest(mode="image", image_data_url=TINY_IMAGE), fake)
    )
    assert res["status"] == "success"
    system_prompt = fake.calls[0]["json"]["messages"][0]["content"]
    assert system_prompt == SCENE_DECONSTRUCT_SYSTEM_PROMPT

    # 显式 photo：与缺省逐字节一致
    fake_photo = ScriptedDeepSeek(content=scene_content)
    asyncio.run(
        _call_scene(
            DeconstructSceneRequest(mode="image", image_data_url=TINY_IMAGE, source_type="photo"),
            fake_photo,
        )
    )
    assert fake_photo.calls[0]["json"] == fake.calls[0]["json"]


def test_deconstruct_scene_game_screenshot_injects_section():
    fake = ScriptedDeepSeek(content=json.dumps(_SCENE_FAKE_PAYLOAD, ensure_ascii=False))
    res = asyncio.run(
        _call_scene(
            DeconstructSceneRequest(
                mode="image", image_data_url=TINY_IMAGE, source_type="game_screenshot"
            ),
            fake,
        )
    )
    assert res["status"] == "success"
    system_prompt = fake.calls[0]["json"]["messages"][0]["content"]
    assert system_prompt == f"{SCENE_DECONSTRUCT_SYSTEM_PROMPT}\n\n{GAME_SCREENSHOT_SCENE_SECTION}"
    low = system_prompt.lower()
    assert "health bars" in low
    assert "skill and inventory bars" in low
    assert "terrain slope" in low
    assert "foreground / midground / background" in low
    assert "pixel art" in low
