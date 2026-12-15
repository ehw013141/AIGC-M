# -*- coding: utf-8 -*-
"""后置成片转绘（Style Restyle）纯后端底座 R1 回归（全离线，零网络零计费）。

覆盖：
- 真实落盘 `api/data/restyle/styles.json` 的 5 条预设完整性（ID 集合 / 字段 / 正则 / 表情锁）；
- `GET /api/restyle/styles` 正常返回、实时热读、管理员口令锁开启时 GET 免密；
- 预设文件缺失 / JSON 损坏 / 结构非法 → 结构化 500 JSON；
- `archive_and_embed_metadata` 条件写入 restyle 字段，非转绘条目零冗余键；
- 作品库 `GET /api/gallery` 谱系归组 / label 透传 / index 缺字段回读侧车兜底 /
  `filter_type=style_restyle` / `stats.style_restyle_count` / 旧筛选零回归。
"""

import base64
import io
import json
import os
import re

import pytest
from PIL import Image
from fastapi.testclient import TestClient

from api import gallery_api
from api import index as api_index
from api.index import app

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REAL_STYLES_PATH = os.path.join(ROOT, "api", "data", "restyle", "styles.json")

STYLE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_]{0,47}$")
EXPECTED_IDS = [
    "ffr_asano",
    "vp_yoshinari",
    "bdo_early_2d",
    "slam_dunk_inoue",
    "oh_great",
]
EXPECTED_LABELS = {
    "ffr_asano": "FFR古典立绘",
    "vp_yoshinari": "吉成钢厚涂",
    "bdo_early_2d": "黑沙早期2D",
    "slam_dunk_inoue": "灌篮高手彩稿",
    "oh_great": "大暮维人彩插",
}
REQUIRED_TEXT_FIELDS = ("label", "subtitle", "axis_tag", "prompt_zh")


def _minimum_valid_payload():
    styles = []
    for style_id in EXPECTED_IDS:
        styles.append(
            {
                "id": style_id,
                "label": EXPECTED_LABELS[style_id],
                "subtitle": "副标题",
                "axis_tag": "轴",
                "prompt_zh": "严格保持原图构图并保留原始微表情",
            }
        )
    return {"schema_version": "1.0.0", "styles": styles}


def _png_data_uri():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (40, 60, 80)).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _write_png(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 8), (32, 48, 64)).save(path, format="PNG")


# ------------------------------------------------------------------ 真实数据文件完整性


def test_real_styles_json_contract():
    assert os.path.isfile(REAL_STYLES_PATH), "缺少 api/data/restyle/styles.json"
    with open(REAL_STYLES_PATH, "r", encoding="utf-8") as fh:
        payload = json.load(fh)

    assert isinstance(payload, dict)
    assert payload.get("schema_version") == "1.0.0"
    styles = payload.get("styles")
    assert isinstance(styles, list)
    assert len(styles) == 5

    ids = [entry.get("id") for entry in styles]
    assert ids == EXPECTED_IDS
    assert len(set(ids)) == len(ids), "画风 id 存在重复"

    for entry in styles:
        style_id = entry["id"]
        assert STYLE_ID_RE.match(style_id), f"id 不符合命名规范：{style_id}"
        assert entry["label"] == EXPECTED_LABELS[style_id]
        label = entry["label"]
        assert isinstance(label, str) and 0 < len(label) <= 8, f"label 超长：{label}"
        for field in ("subtitle", "axis_tag"):
            value = entry.get(field)
            assert isinstance(value, str) and value.strip(), f"{style_id} 缺 {field}"
        prompt_zh = entry.get("prompt_zh")
        assert isinstance(prompt_zh, str) and prompt_zh.strip(), f"{style_id} 缺 prompt_zh"
        # 精简表情锁：每条 prompt 必须锁定原始微表情
        assert "原始微表情" in prompt_zh, f"{style_id} 缺少表情锁"
        assert len(prompt_zh) >= 100, f"{style_id} prompt_zh 过短"


# ------------------------------------------------------------------ GET /api/restyle/styles


def test_restyle_styles_endpoint_success(real_client):
    response = real_client.get("/api/restyle/styles")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["schema_version"] == "1.0.0"
    styles = body["styles"]
    assert [entry["id"] for entry in styles] == EXPECTED_IDS
    for entry in styles:
        for field in ("id",) + REQUIRED_TEXT_FIELDS:
            assert entry.get(field), f"{entry.get('id')} 缺字段 {field}"


def test_restyle_styles_hot_reload_from_disk(tmp_path, monkeypatch):
    data_root = tmp_path / "data"
    styles_dir = data_root / "restyle"
    styles_dir.mkdir(parents=True)
    styles_path = styles_dir / "styles.json"
    styles_path.write_text(
        json.dumps(_minimum_valid_payload(), ensure_ascii=False), encoding="utf-8"
    )
    monkeypatch.setattr(api_index, "DATA_ROOT", str(data_root))
    client = TestClient(app)

    first = client.get("/api/restyle/styles")
    assert first.status_code == 200, first.text
    assert first.json()["styles"][0]["subtitle"] == "副标题"

    changed = _minimum_valid_payload()
    changed["schema_version"] = "1.0.1"
    changed["styles"][0]["subtitle"] = "刷新后的副标题"
    styles_path.write_text(json.dumps(changed, ensure_ascii=False), encoding="utf-8")

    second = client.get("/api/restyle/styles")
    assert second.status_code == 200, second.text
    body = second.json()
    assert body["schema_version"] == "1.0.1"
    assert body["styles"][0]["subtitle"] == "刷新后的副标题"


def test_restyle_styles_get_exempt_from_admin_lock(real_client, monkeypatch):
    monkeypatch.setenv("AIGC_M_ADMIN_TOKEN", "offline-test-admin-token")
    # 口令锁确实已开启：受保护写端点无口令返回 403
    blocked = real_client.post("/api/hd2d/save-composite", json={})
    assert blocked.status_code == 403, blocked.text
    assert blocked.json()["code"] == "ADMIN_AUTH_REQUIRED"
    # 只读 GET 免密直接可浏览
    response = real_client.get("/api/restyle/styles")
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "success"


def test_restyle_styles_missing_file_returns_structured_500(tmp_path, monkeypatch):
    monkeypatch.setattr(api_index, "DATA_ROOT", str(tmp_path / "empty_data"))
    client = TestClient(app)
    response = client.get("/api/restyle/styles")
    assert response.status_code == 500, response.text
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "RESTYLE_STYLES_NOT_FOUND"
    assert body["message"]


def test_restyle_styles_corrupt_json_returns_structured_500(tmp_path, monkeypatch):
    data_root = tmp_path / "data"
    styles_dir = data_root / "restyle"
    styles_dir.mkdir(parents=True)
    (styles_dir / "styles.json").write_text('{"schema_version": "1.0.0", "styles": [', encoding="utf-8")
    monkeypatch.setattr(api_index, "DATA_ROOT", str(data_root))
    client = TestClient(app)
    response = client.get("/api/restyle/styles")
    assert response.status_code == 500, response.text
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "RESTYLE_STYLES_INVALID_JSON"
    assert body["message"]


@pytest.mark.parametrize(
    "payload",
    [
        [],  # 顶层非对象
        {"styles": []},  # 缺 schema_version
        {"schema_version": "1.0.0"},  # 缺 styles
        {"schema_version": "1.0.0", "styles": "oops"},  # styles 非数组
        {"schema_version": "1.0.0", "styles": ["oops"]},  # 条目非对象
        {
            "schema_version": "1.0.0",
            "styles": [
                {
                    "id": "Bad-ID!",
                    "label": "异常",
                    "subtitle": "x",
                    "axis_tag": "x",
                    "prompt_zh": "x",
                }
            ],
        },  # id 非法
        {
            "schema_version": "1.0.0",
            "styles": [
                {"id": "dup_style", "label": "a", "subtitle": "x", "axis_tag": "x", "prompt_zh": "x"},
                {"id": "dup_style", "label": "b", "subtitle": "x", "axis_tag": "x", "prompt_zh": "x"},
            ],
        },  # id 重复
        {
            "schema_version": "1.0.0",
            "styles": [
                {"id": "empty_prompt", "label": "a", "subtitle": "x", "axis_tag": "x", "prompt_zh": ""}
            ],
        },  # prompt_zh 为空
    ],
)
def test_restyle_styles_invalid_schema_returns_structured_500(tmp_path, monkeypatch, payload):
    data_root = tmp_path / "data"
    styles_dir = data_root / "restyle"
    styles_dir.mkdir(parents=True)
    (styles_dir / "styles.json").write_text(
        json.dumps(payload, ensure_ascii=False), encoding="utf-8"
    )
    monkeypatch.setattr(api_index, "DATA_ROOT", str(data_root))
    client = TestClient(app)
    response = client.get("/api/restyle/styles")
    assert response.status_code == 500, response.text
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "RESTYLE_STYLES_INVALID_SCHEMA"
    assert body["message"]


# ------------------------------------------------------------------ 归档 index_line 条件写入


def test_archive_style_restyle_writes_index_fields(tmp_env):
    output_dir = tmp_env["output_dir"]
    _, info = api_index.archive_and_embed_metadata(
        _png_data_uri(),
        "restyle prompt",
        "mock-model",
        "3:4",
        "1024x1536",
        "1024x1536",
        extra_metadata={
            "derivative_type": "style_restyle",
            "parent_filename": "AIGC-M_photo_original.png",
            "restyle_style_id": "ffr_asano",
            "restyle_style_label": "FFR古典立绘",
        },
    )
    assert info.get("archived_path"), info

    lines = (output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    row = json.loads(lines[0])
    assert row["derivative_type"] == "style_restyle"
    assert row["parent_filename"] == "AIGC-M_photo_original.png"
    assert row["restyle_style_id"] == "ffr_asano"
    assert row["restyle_style_label"] == "FFR古典立绘"

    record = json.loads(
        (output_dir.parent / info["archived_meta_path"]).read_text(encoding="utf-8")
    )
    assert record["metadata"]["restyle_style_id"] == "ffr_asano"
    assert record["metadata"]["restyle_style_label"] == "FFR古典立绘"


def test_archive_plain_original_has_no_restyle_keys(tmp_env):
    output_dir = tmp_env["output_dir"]
    api_index.archive_and_embed_metadata(
        _png_data_uri(),
        "plain prompt",
        "mock-model",
        "3:4",
        "1024x1536",
        "1024x1536",
    )
    lines = (output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    row = json.loads(lines[0])
    assert row["derivative_type"] == "original"
    assert "restyle_style_id" not in row
    assert "restyle_style_label" not in row

    # 空串 / 空白 restyle 字段同样不得落盘冗余键
    api_index.archive_and_embed_metadata(
        _png_data_uri(),
        "blank restyle prompt",
        "mock-model",
        "3:4",
        "1024x1536",
        "1024x1536",
        extra_metadata={"restyle_style_id": "   ", "restyle_style_label": ""},
    )
    lines = (output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 2
    row = json.loads(lines[1])
    assert "restyle_style_id" not in row
    assert "restyle_style_label" not in row


# ------------------------------------------------------------------ 作品库 Gallery 谱系扩展

ORIGINAL = "AIGC-M_photo_20260201_100001.png"
RESTYLE_INLINE = "AIGC-M_photo_20260201_100002.png"
RESTYLE_SIDECAR = "AIGC-M_photo_20260201_100003.png"
PIXEL_BEAD = "AIGC-M_photo_20260201_100004.png"
STANDALONE_RESTYLE = "AIGC-M_photo_20260201_100005.png"


def _row(filename, derivative_type, parent_filename="", created_at="2026-02-01T10:00:00", **extra):
    row = {
        "created_at": created_at,
        "image": f"output/2026-02-01/{filename}",
        "meta": f"output/2026-02-01/{filename.rsplit('.', 1)[0]}.json",
        "model": "mock-model",
        "aspect_ratio": "16:9",
        "resolved_size": "1280x720",
        "realism_mode": "",
        "clothing": "",
        "pose": "",
        "scene": "",
        "filename": filename,
        "derivative_type": derivative_type,
        "parent_filename": parent_filename,
    }
    row.update(extra)
    return row


@pytest.fixture()
def restyle_gallery_env(tmp_env):
    output_dir = tmp_env["output_dir"]
    day_dir = output_dir / "2026-02-01"  # 与 index 行 image 路径的日期目录一致
    day_dir.mkdir(parents=True, exist_ok=True)
    rows = [
        _row(ORIGINAL, "original"),
        _row(
            RESTYLE_INLINE,
            "style_restyle",
            parent_filename=ORIGINAL,
            created_at="2026-02-01T10:05:00",
            restyle_style_id="ffr_asano",
            restyle_style_label="FFR古典立绘",
        ),
        # 旧记录：index 行缺 restyle 字段，靠侧车 metadata 兜底 label
        _row(
            RESTYLE_SIDECAR,
            "style_restyle",
            parent_filename=ORIGINAL,
            created_at="2026-02-01T10:06:00",
        ),
        _row(
            PIXEL_BEAD,
            "pixel_bead",
            parent_filename=ORIGINAL,
            created_at="2026-02-01T10:07:00",
        ),
        # 无 parent_filename 的存量独立转绘成片：按 root 自身类型命中
        _row(
            STANDALONE_RESTYLE,
            "style_restyle",
            created_at="2026-02-01T10:08:00",
            restyle_style_id="oh_great",
            restyle_style_label="大暮维人彩插",
        ),
    ]
    for row in rows:
        _write_png(day_dir / row["filename"])
    (day_dir / f"{ORIGINAL.rsplit('.', 1)[0]}.json").write_text(
        json.dumps({"metadata": {"derivative_type": "original"}}, ensure_ascii=False),
        encoding="utf-8",
    )
    # 侧车故意写不同 label，用于验证「index 已有 label 时不回读覆盖」
    (day_dir / f"{RESTYLE_INLINE.rsplit('.', 1)[0]}.json").write_text(
        json.dumps(
            {"metadata": {"restyle_style_label": "侧车不应覆盖"}}, ensure_ascii=False
        ),
        encoding="utf-8",
    )
    (day_dir / f"{RESTYLE_SIDECAR.rsplit('.', 1)[0]}.json").write_text(
        json.dumps(
            {
                "metadata": {
                    "derivative_type": "style_restyle",
                    "parent_filename": ORIGINAL,
                    "restyle_style_id": "vp_yoshinari",
                    "restyle_style_label": "吉成钢厚涂",
                }
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (output_dir / "index.jsonl").write_text(
        "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n",
        encoding="utf-8",
    )
    return tmp_env


def _gallery(env, **params):
    query = "&".join(f"{key}={value}" for key, value in params.items())
    url = "/api/gallery" + (f"?{query}" if query else "")
    return env["client"].get(url)


def _all_items(body):
    items = {}
    for group in body["groups"]:
        for member in [group["root"]] + group["children"]:
            items[member["filename"]] = member
    return items


def test_gallery_restyle_child_grouped_and_label_passthrough(restyle_gallery_env):
    response = _gallery(restyle_gallery_env, filter_type="all")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["stats"]["style_restyle_count"] == 3
    assert body["stats"]["pixel_bead_count"] == 1
    assert body["stats"]["contrast_b_count"] == 0

    items = _all_items(body)
    inline = items[RESTYLE_INLINE]
    assert inline["derivative_type"] == "style_restyle"
    assert inline["parent_filename"] == ORIGINAL
    assert inline["restyle_style_id"] == "ffr_asano"
    # index 行已有 label，必须原样透传，绝不被侧车值覆盖
    assert inline["restyle_style_label"] == "FFR古典立绘"

    original = items[ORIGINAL]
    assert original["restyle_style_id"] == ""
    assert original["restyle_style_label"] == ""

    groups = {group["group_id"]: group for group in body["groups"]}
    main_group = groups[f"2026-02-01/{ORIGINAL}"]
    child_names = {child["filename"] for child in main_group["children"]}
    assert {RESTYLE_INLINE, RESTYLE_SIDECAR, PIXEL_BEAD}.issubset(child_names)
    assert STANDALONE_RESTYLE not in child_names


def test_gallery_restyle_label_sidecar_fallback_only_when_missing(restyle_gallery_env):
    response = _gallery(restyle_gallery_env, filter_type="all")
    assert response.status_code == 200, response.text
    items = _all_items(response.json())
    sidecar_item = items[RESTYLE_SIDECAR]
    # index 行缺失 restyle_style_label → 回读侧车补齐
    assert sidecar_item["restyle_style_label"] == "吉成钢厚涂"
    # 本规格仅补齐 label，id 缺失保持空串（不额外扩展回读字段）
    assert sidecar_item["restyle_style_id"] == ""
    # 已有 label 的条目不受侧车差异值影响
    assert items[RESTYLE_INLINE]["restyle_style_label"] == "FFR古典立绘"


def test_gallery_sidecar_io_only_for_missing_restyle_label(restyle_gallery_env, monkeypatch):
    calls = []
    original_sidecar = gallery_api._gallery_sidecar

    def spy(date_folder, filename):
        calls.append((date_folder, filename))
        return original_sidecar(date_folder, filename)

    monkeypatch.setattr(gallery_api, "_gallery_sidecar", spy)
    response = _gallery(restyle_gallery_env, filter_type="all")
    assert response.status_code == 200, response.text
    assert {name for _, name in calls} == {RESTYLE_SIDECAR}


def test_gallery_filter_style_restyle_hits_lineage_and_standalone(restyle_gallery_env):
    response = _gallery(restyle_gallery_env, filter_type="style_restyle")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_groups"] == 2
    groups = {group["group_id"]: group for group in body["groups"]}
    assert f"2026-02-01/{ORIGINAL}" in groups
    assert f"2026-02-01/{STANDALONE_RESTYLE}" in groups
    standalone = groups[f"2026-02-01/{STANDALONE_RESTYLE}"]
    assert standalone["root"]["derivative_type"] == "style_restyle"
    assert standalone["root"]["restyle_style_label"] == "大暮维人彩插"
    assert standalone["children"] == []
    # 统计口径在 filter_type 应用前：仍为全量 3 条转绘
    assert body["stats"]["style_restyle_count"] == 3


def test_gallery_legacy_filters_zero_regression(restyle_gallery_env):
    all_resp = _gallery(restyle_gallery_env, filter_type="all")
    assert all_resp.status_code == 200
    assert all_resp.json()["total_groups"] == 2

    pixel_resp = _gallery(restyle_gallery_env, filter_type="pixel_bead")
    assert pixel_resp.status_code == 200, pixel_resp.text
    pixel_body = pixel_resp.json()
    assert pixel_body["total_groups"] == 1
    assert pixel_body["groups"][0]["root"]["filename"] == ORIGINAL
    assert pixel_body["stats"]["pixel_bead_count"] == 1

    contrast_resp = _gallery(restyle_gallery_env, filter_type="contrast_b")
    assert contrast_resp.status_code == 200, contrast_resp.text
    assert contrast_resp.json()["total_groups"] == 0

    invalid = _gallery(restyle_gallery_env, filter_type="style_restyle_unknown")
    assert invalid.status_code == 400
    assert invalid.json()["detail"] == "非法 filter_type"
