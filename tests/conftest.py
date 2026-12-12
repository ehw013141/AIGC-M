"""pytest 引导：确保仓库根目录在 sys.path，便于 `import api.deepseek_prior`。

同时提供 Phase 2B 测试共用夹具：
- `real_client`：指向仓库真实 api/data 的只读 TestClient；
- `tmp_env`：在 tmp_path 下构造独立 data/output 根并注入 storage，绝不污染真实资产；
- `fake_deepseek`：替换 api.index.http_client，全程零网络、零计费调用。
"""
import io
import json
import os
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from api import index as api_index  # noqa: E402
from api import security  # noqa: E402
from api import storage  # noqa: E402
from api.index import app  # noqa: E402

REAL_DATA_ROOT = os.path.join(str(ROOT), "api", "data")
REAL_OUTPUT_DIR = os.path.join(str(ROOT), "output")


@pytest.fixture(autouse=True)
def _reset_security_state(monkeypatch):
    """每个测试前清空限流/并发状态，并确保安全盾开关回到默认（未配置）。"""
    monkeypatch.delenv(security.ADMIN_TOKEN_ENV, raising=False)
    monkeypatch.delenv(security.MAX_OUTPUT_FILES_ENV, raising=False)
    security.reset_rate_limits()
    security.reset_image_semaphores()
    yield
    security.reset_rate_limits()
    security.reset_image_semaphores()

def _tiny_jpeg_bytes() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (16, 16), (90, 70, 50)).save(buf, format="JPEG", quality=80)
    return buf.getvalue()


@pytest.fixture()
def real_client():
    storage.configure(REAL_DATA_ROOT, REAL_OUTPUT_DIR)
    yield TestClient(app)


@pytest.fixture()
def tmp_env(tmp_path):
    """构造含 1 个正常包 + 1 个损坏包的独立数据根，测试结束恢复真实根目录。"""
    data_root = tmp_path / "data"
    output_dir = tmp_path / "output"
    packs_root = data_root / "packs"
    (data_root / "vault" / "thumbs").mkdir(parents=True)
    (data_root / "core").mkdir(parents=True)
    (output_dir).mkdir(parents=True)

    pack_id = "test_pack"
    prefix = storage.pack_prefix(pack_id)
    pack_dir = packs_root / pack_id
    (pack_dir / "thumbs").mkdir(parents=True)

    thumb_name = "th_test_0001.jpg"
    (pack_dir / "thumbs" / thumb_name).write_bytes(_tiny_jpeg_bytes())

    manifest = {
        "schema_version": "2.0.0",
        "id": pack_id,
        "name": "测试包",
        "subtitle": "",
        "description": "",
        "enabled": True,
        "order": 10,
        "cover": None,
        "default_set_id": None,
        "tags": [],
        "updated_at": "2026-01-01T00:00:00",
    }
    item_id = f"{prefix}_bo_0001"
    scene_id = f"{prefix}_scene_0001"
    wardrobe = {
        "schema_version": "2.0.0",
        "categories": {"bottom": ["长裙"]},
        "slots": {
            "inner_top": [],
            "outerwear": [],
            "bottom": [
                {
                    "id": item_id,
                    "label": "测试长裙",
                    "category": "长裙",
                    "value": "a long pleated skirt",
                    "meta": {},
                    "thumb": thumb_name,
                }
            ],
            "hosiery": [],
            "footwear": [],
            "accessories": [],
        },
        "custom_outfits": [],
    }
    sets_doc = {
        "schema_version": "2.0.0",
        "groups": [{"id": "set_group_01", "label": "测试套组"}],
        "sets": [
            {
                "id": f"{prefix}_set_0001",
                "label": "测试套装",
                "group_id": "set_group_01",
                "value": "test set value",
                "atomic_set": False,
                "replaces_slots": [],
                "recommended_scene_id": scene_id,
                "recipe": {
                    "inner_top_id": None,
                    "outerwear_id": None,
                    "bottom_id": item_id,
                    "hosiery_id": None,
                    "footwear_id": None,
                    "accessory_ids": [],
                },
            }
        ],
    }
    scenes_doc = {
        "schema_version": "2.0.0",
        "groups": [{"id": "scene_group_01", "label": "场景组"}],
        "scenes": [
            {
                "id": scene_id,
                "label": "室内柔光",
                "group_id": "scene_group_01",
                "value": "a quiet room with soft window light",
                "meta": {},
            }
        ],
    }
    for name, payload in (
        ("manifest.json", manifest),
        ("wardrobe.json", wardrobe),
        ("sets.json", sets_doc),
        ("scenes.json", scenes_doc),
    ):
        (pack_dir / name).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    # 损坏包：缺少 sets.json（应进入 invalid_packs 而不是拖垮列表）
    broken_dir = packs_root / "broken_pack"
    broken_dir.mkdir()
    (broken_dir / "manifest.json").write_text(
        json.dumps({**manifest, "id": "broken_pack"}, ensure_ascii=False), encoding="utf-8"
    )

    # Vault 预置 1 单品（带缩略图）+ 1 场景
    vault_thumb = "vault_th_0001.jpg"
    shutil.copyfile(pack_dir / "thumbs" / thumb_name, data_root / "vault" / "thumbs" / vault_thumb)
    (data_root / "vault" / "items.json").write_text(
        json.dumps(
            {
                "schema_version": "2.0.0",
                "items": [
                    {
                        "id": "vault_bo_0001",
                        "slot": "bottom",
                        "label": "Vault 长裙",
                        "category": "长裙",
                        "value": "a long pleated skirt from vault",
                        "meta": {"kind": "maxi_skirt"},
                        "thumb": vault_thumb,
                    }
                ],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    (data_root / "vault" / "scenes.json").write_text(
        json.dumps(
            {
                "schema_version": "2.0.0",
                "scenes": [
                    {
                        "id": "vault_scene_0001",
                        "label": "Vault 场景",
                        "group_id": "scene_group_01",
                        "value": "a wide empty studio",
                        "meta": {},
                    }
                ],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    # 作品库样例图 + 侧车（供 image-story / from-gallery 使用）
    gallery_dir = output_dir / "2026-01-02"
    gallery_dir.mkdir(parents=True)
    from PIL import Image

    Image.new("RGB", (64, 64), (30, 40, 50)).save(gallery_dir / "sample.png", format="PNG")
    (gallery_dir / "sample.json").write_text(
        json.dumps({"final_prompt": "a woman in a long skirt", "metadata": {"clothing_label": "长裙"}}),
        encoding="utf-8",
    )

    storage.configure(str(data_root), str(output_dir))
    api_index.OUTPUT_DIR = str(output_dir)
    try:
        yield {
            "data_root": data_root,
            "output_dir": output_dir,
            "pack_id": pack_id,
            "pack_dir": pack_dir,
            "item_id": item_id,
            "scene_id": scene_id,
            "set_id": f"{prefix}_set_0001",
            "vault_thumb": vault_thumb,
            "client": TestClient(app),
        }
    finally:
        api_index.OUTPUT_DIR = REAL_OUTPUT_DIR
        storage.configure(REAL_DATA_ROOT, REAL_OUTPUT_DIR)


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self.payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self.payload


class FakeDeepSeek:
    """记录请求体并返回固定 chat completion 的假客户端（零网络）。"""

    def __init__(self, content: str):
        self.content = content
        self.calls = []

    async def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "json": json, "headers": headers})
        return FakeResponse(
            {
                "choices": [{"message": {"content": self.content}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 20, "total_tokens": 30},
            }
        )

    def system_prompt(self, index: int = -1) -> str:
        messages = self.calls[index]["json"]["messages"]
        return messages[0]["content"]


@pytest.fixture()
def fake_deepseek(monkeypatch):
    story = {
        "title": "风把裙角吹起来了",
        "content": "出门时风有点大，站在楼下等车的那两分钟，长裙被吹得贴在小腿上。手里的咖啡凉得刚好，就当它是我给这个下午留的注脚。",
        "tags": ["#日常", "#穿搭"],
    }
    xhs = {
        "titles": ["测试标题一", "测试标题二", "测试标题三"],
        "body": "今天这套搭配其实没什么复杂心思，就是想让自己在走路的时候轻一点，结果风一吹反倒更明显了。",
        "tags": ["#穿搭", "#日常"],
    }
    fake = FakeDeepSeek(json.dumps(story, ensure_ascii=False))
    fake.story_payload = story
    fake.xhs_payload_content = json.dumps(xhs, ensure_ascii=False)
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")
    return fake
