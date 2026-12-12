# -*- coding: utf-8 -*-
"""作品库 Gallery hd2d_* 筛选回归（全离线，直接构造 output/index.jsonl + 真实图片）。

覆盖：
- filter_type=hd2d_diorama / hd2d_turnaround 真实命中谱系组；
- 无 parent_filename 的存量独立成片按 root 自身 derivative_type 命中；
- 非法 filter_type 仍 400；
- pixel_bead 筛选零回归（组级命中 + stats 口径）。
"""

import json

import pytest
from PIL import Image

from api.index import app  # noqa: F401 - 确保 app 已装配


def _write_png(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 8), (32, 48, 64)).save(path, format="PNG")


def _row(filename, derivative_type, parent_filename="", created_at="2026-02-01T10:00:00"):
    return {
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


ORIGINAL = "AIGC-M_photo_20260201_100001.png"
DIORAMA = "AIGC-M_photo_20260201_100002.png"
STANDALONE_TURNAROUND = "AIGC-M_photo_20260201_100003.png"
PIXEL_BEAD = "AIGC-M_photo_20260201_100004.png"


@pytest.fixture()
def gallery_env(tmp_env):
    output_dir = tmp_env["output_dir"]
    rows = [
        _row(ORIGINAL, "original"),
        _row(DIORAMA, "hd2d_diorama", parent_filename=ORIGINAL, created_at="2026-02-01T10:05:00"),
        # 存量场景：无 parent_filename 的独立三视图成片，只能靠 root 自身类型命中
        _row(STANDALONE_TURNAROUND, "hd2d_turnaround", created_at="2026-02-01T10:06:00"),
        _row(PIXEL_BEAD, "pixel_bead", parent_filename=ORIGINAL, created_at="2026-02-01T10:07:00"),
    ]
    day_dir = output_dir / "2026-02-01"
    for row in rows:
        _write_png(day_dir / row["filename"])
    (output_dir / "index.jsonl").write_text(
        "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n",
        encoding="utf-8",
    )
    return tmp_env


def _gallery(gallery_env, **params):
    query = "&".join(f"{key}={value}" for key, value in params.items())
    url = "/api/gallery" + (f"?{query}" if query else "")
    return gallery_env["client"].get(url)


def test_filter_hd2d_diorama_hits_group_via_child(gallery_env):
    response = _gallery(gallery_env, filter_type="hd2d_diorama")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_groups"] == 1
    group = body["groups"][0]
    assert group["root"]["filename"] == ORIGINAL
    assert group["root"]["derivative_type"] == "original"
    child_types = sorted(child["derivative_type"] for child in group["children"])
    assert child_types == ["hd2d_diorama", "pixel_bead"]
    # 独立三视图 root 不应混入 diorama 筛选
    assert all(child["filename"] != STANDALONE_TURNAROUND for child in group["children"])


def test_filter_hd2d_turnaround_hits_standalone_root_without_parent(gallery_env):
    response = _gallery(gallery_env, filter_type="hd2d_turnaround")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_groups"] == 1
    group = body["groups"][0]
    assert group["root"]["filename"] == STANDALONE_TURNAROUND
    assert group["root"]["derivative_type"] == "hd2d_turnaround"
    assert group["root"]["parent_filename"] == ""
    assert group["children"] == []


def test_filter_type_invalid_still_400(gallery_env):
    response = _gallery(gallery_env, filter_type="hd2d_unknown")
    assert response.status_code == 400
    assert response.json()["detail"] == "非法 filter_type"


def test_filter_pixel_bead_zero_regression(gallery_env):
    response = _gallery(gallery_env, filter_type="pixel_bead")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_groups"] == 1
    group = body["groups"][0]
    assert group["root"]["filename"] == ORIGINAL
    assert any(child["derivative_type"] == "pixel_bead" for child in group["children"])
    assert body["stats"]["pixel_bead_count"] == 1

    unfiltered = _gallery(gallery_env, filter_type="all")
    assert unfiltered.status_code == 200
    assert unfiltered.json()["total_groups"] == 2
