# -*- coding: utf-8 -*-
"""HD-2D 箱庭 M1 后端链路测试（全离线，零真实网络 / 零真实计费）。

覆盖：
- clean-sprite 单小人：二值 Alpha、无关白边、整数倍放大、主调色板；
- clean-sprite 三视图：谷底法 3 块分离、脚底基线、3x1 / 4x1 sheet 宽度；
- 三视图粘连异常：不 500，降级 fallback；
- 全透明 / 损坏图：400；
- /api/generate skip_archive：零磁盘写入；默认 False 正常归档；
- /api/hd2d/extract：Mock DeepSeek 成功 / 坏 JSON / 超时 / 缺 Key；
- /api/hd2d/save-composite：归档契约、路径穿越与非法图像拒绝。
"""

import base64
import io
import json
import re

import httpx
import numpy as np
import pytest
from PIL import Image, ImageDraw

from api import index as api_index
from api import security
from api.index import app

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
SINGLE_FACTOR = 4
LOGICAL_HEIGHT = 96


# ------------------------------------------------------------------ 工具


def _png_data_url(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _decode_data_url(data_url: str) -> Image.Image:
    assert data_url.startswith("data:image/png;base64,")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def _alpha_values(image: Image.Image):
    return set(np.unique(np.array(image.getchannel("A"))).tolist())


def _single_figure() -> Image.Image:
    """带白色半透明描边（模拟生成图溢色白边）的多色块单小人。"""
    img = Image.new("RGBA", (160, 260), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    palette = [
        (200, 48, 48, 255),
        (40, 160, 80, 255),
        (50, 80, 200, 255),
        (230, 200, 60, 255),
        (120, 60, 160, 255),
        (30, 170, 180, 255),
        (240, 130, 40, 255),
        (90, 90, 210, 255),
    ]
    for index, color in enumerate(palette):
        draw.rectangle([50, 30 + index * 25, 110, 52 + index * 25], fill=color)
    # 1-2px 半透明白边：清洗后应完全消失，不得留白/灰毛边
    draw.rectangle([48, 28, 112, 232], outline=(255, 255, 255, 70), width=2)
    return img


def _turnaround_figure(glued: bool = False) -> Image.Image:
    """三视图合成图：glued=True 时三人水平粘连（无透明间隔）。"""
    img = Image.new("RGBA", (360, 240), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    color_sets = [
        [(200, 40, 40, 255), (240, 120, 60, 255)],
        [(40, 160, 80, 255), (60, 200, 140, 255)],
        [(50, 80, 200, 255), (90, 130, 240, 255)],
    ]
    if glued:
        spans = [(30, 110), (110, 190), (190, 290)]
    else:
        spans = [(30, 90), (140, 190), (250, 320)]
    for index, (x0, x1) in enumerate(spans):
        top = 40 + index * 15
        for offset, color in enumerate(color_sets[index]):
            draw.rectangle([x0, top + offset * 40, x1, top + 35 + offset * 40], fill=color)
        draw.rectangle([x0, 196, x1, 210], fill=(30, 30, 30, 255))
    return img


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self.payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self.payload


class FakeChatClient:
    """Mock DeepSeek 客户端：返回固定 content 或抛出指定异常。"""

    def __init__(self, content=None, exc=None):
        self.content = content
        self.exc = exc
        self.calls = []

    async def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "json": json, "headers": headers})
        if self.exc is not None:
            raise self.exc
        return FakeResponse(
            {
                "choices": [{"message": {"content": self.content}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 20, "total_tokens": 30},
            }
        )


def _extract_payload() -> dict:
    return {
        "diorama_prompt": "45-degree high-angle 3D pixel diorama, empty flat landing area, no tilt-shift blur.",
        "sprite_prompt": "Slightly top-down 3/4 view, 2.8 head-body 32-bit flat pixel full-body chibi, black bob hair, red knit sweater and pleated skirt, white sneakers, no ground shadow.",
        "turnaround_prompt": "Three equal-proportion 32-bit pixel sprites on one transparent canvas: front, side, back, same foot baseline, same hairstyle/outfit colors, uniform neutral light, no shadow.",
        "lighting_hint": {
            "light_angle_deg": 315,
            "ambient_hex": "#b8c4d6",
            "rim_hex": "#fff2c9",
            "shadow_opacity": 0.35,
        },
    }


# ------------------------------------------------------------------ clean-sprite：单小人


def test_clean_single_binary_alpha_scale_and_palette(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={
            "image_data_url": _png_data_url(_single_figure()),
            "mode": "single",
            "logical_height": LOGICAL_HEIGHT,
            "upscale_factor": SINGLE_FACTOR,
            "alpha_threshold": 180,
            "palette_colors": 40,
            "erode_px": 1,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"

    cleaned = _decode_data_url(body["image_url"])
    assert set(np.unique(np.array(cleaned.getchannel("A"))).tolist()) <= {0, 255}
    assert 255 in _alpha_values(cleaned)

    # 逻辑尺寸整数倍放大准确
    assert body["size"]["height"] == LOGICAL_HEIGHT * SINGLE_FACTOR
    assert body["size"]["width"] % SINGLE_FACTOR == 0
    assert body["size"]["width"] == body["logical_size"]["width"] * SINGLE_FACTOR
    assert cleaned.size == (body["size"]["width"], body["size"]["height"])

    # 无白色溢色毛边：不透明像素中不应出现近白像素
    arr = np.array(cleaned)
    opaque = arr[..., 3] == 255
    near_white = opaque & (arr[..., :3] > 245).all(axis=-1)
    assert int(near_white.sum()) == 0

    assert len(body["palette_hex"]) >= 6
    for hex_color in body["palette_hex"]:
        assert HEX_RE.match(hex_color)


def test_decontaminate_alpha_clears_faint_foot_halo_preserves_solid():
    """脚底防硬化（只按 Alpha）：alpha=40 灰晕彻底清零，紧邻 alpha=255 白足袋 100% 保留。"""
    from api.hd2d_pipeline import HD2D_FAINT_ALPHA_MAX, _decontaminate_alpha

    # 常量语义清晰：低于该值的极低 Alpha 像素在扩散回填前被剥离
    assert 0 < HD2D_FAINT_ALPHA_MAX < 180

    img = Image.new("RGBA", (24, 24), (0, 0, 0, 0))
    px = img.load()
    # 实心纯白足袋 6x4（alpha=255）
    for y in range(16, 20):
        for x in range(9, 15):
            px[x, y] = (255, 255, 255, 255)
    # 紧邻脚底一圈半透明灰晕（alpha=40, RGB=(240,240,240)）
    for y in range(20, 24):
        for x in range(6, 18):
            px[x, y] = (240, 240, 240, 40)

    out = _decontaminate_alpha(img, alpha_threshold=180, erode_px=0)
    arr = np.array(out)

    # 半透明灰晕被彻底清零，不硬化成实心脚底
    halo = arr[20:24, 6:18]
    assert (halo[..., 3] == 0).all()
    # 紧邻的实心白足袋像素完整保留：alpha=255 且 RGB 仍为纯白
    foot = arr[16:20, 9:15]
    assert (foot[..., 3] == 255).all()
    assert (foot[..., :3] == 255).all()


def test_clean_sprite_image_does_not_harden_faint_foot_halo(tmp_env):
    """端到端：脚底半透明灰晕不硬化——清洗后不透明内容不会向下蔓延覆盖灰晕区。"""
    img = Image.new("RGBA", (60, 100), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # 上身实心色块（占用上部约 60% 高度）
    for i, color in enumerate([(200, 48, 48, 255), (40, 160, 80, 255), (50, 80, 200, 255)]):
        draw.rectangle([20, 8 + i * 20, 40, 26 + i * 20], fill=color)
    # 脚底实心白足袋
    draw.rectangle([22, 64, 38, 72], fill=(255, 255, 255, 255))
    # 脚底半透明灰晕（alpha=40），位于足袋下方、占底部约 25% 高度
    draw.rectangle([14, 74, 46, 98], fill=(240, 240, 240, 40))

    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={
            "image_data_url": _png_data_url(img),
            "mode": "single",
            "logical_height": LOGICAL_HEIGHT,
            "upscale_factor": SINGLE_FACTOR,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    cleaned = _decode_data_url(body["image_url"])
    alpha = np.array(cleaned.getchannel("A"))
    assert set(np.unique(alpha).tolist()) <= {0, 255}

    # 不透明内容包围盒高度应明显小于整幅，证明底部灰晕区被清零而非被硬化填充
    rows = np.flatnonzero((alpha > 0).any(axis=1))
    assert rows.size > 0
    opaque_span = int(rows[-1]) - int(rows[0]) + 1
    assert opaque_span < int(cleaned.height * 0.85)

    # 整幅底部 15% 区域应完全透明（灰晕未硬化成实心脚底）
    bottom_band = alpha[int(cleaned.height * 0.85) :, :]
    assert (bottom_band == 0).all()



def test_clean_turnaround_auto_split_and_sheets(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={
            "image_data_url": _png_data_url(_turnaround_figure()),
            "mode": "turnaround",
            "logical_height": LOGICAL_HEIGHT,
            "upscale_factor": SINGLE_FACTOR,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["split_confidence"] == "auto"
    assert set(body["frames"].keys()) == {"front", "side", "back"}

    cell_w = body["cell_size"]["width"]
    cell_h = body["cell_size"]["height"]
    bottoms = []
    for key in ("front", "side", "back"):
        frame = _decode_data_url(body["frames"][key])
        assert frame.size == (cell_w, cell_h)
        alpha = np.array(frame.getchannel("A"))
        assert set(np.unique(alpha).tolist()) <= {0, 255}
        rows = np.flatnonzero((alpha > 0).any(axis=1))
        assert rows.size > 0
        bottoms.append(int(rows[-1]))
    # 脚底同一基线
    assert len(set(bottoms)) == 1

    sheet_3 = _decode_data_url(body["sheet_3x1_url"])
    sheet_4 = _decode_data_url(body["sheet_4x1_url"])
    assert sheet_3.size == (cell_w * 3, cell_h)
    assert sheet_4.size == (cell_w * 4, cell_h)
    assert len(body["palette_hex"]) >= 6
    assert all(HEX_RE.match(c) for c in body["palette_hex"])


def test_clean_turnaround_glued_fallback_no_500(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={
            "image_data_url": _png_data_url(_turnaround_figure(glued=True)),
            "mode": "turnaround",
            "logical_height": LOGICAL_HEIGHT,
            "upscale_factor": SINGLE_FACTOR,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["split_confidence"] == "fallback"
    assert set(body["frames"].keys()) == {"front", "side", "back"}
    sheet_3 = _decode_data_url(body["sheet_3x1_url"])
    assert sheet_3.width == body["cell_size"]["width"] * 3


# ------------------------------------------------------------------ clean-sprite：非法输入


@pytest.mark.parametrize(
    "image_data_url",
    [
        _png_data_url(Image.new("RGBA", (64, 64), (0, 0, 0, 0))),  # 全透明
        "data:image/png;base64,bm90YXBuZw==",  # 解码成功但非图片
        "not-a-data-url",
    ],
)
def test_clean_sprite_rejects_invalid_images(tmp_env, image_data_url):
    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={"image_data_url": image_data_url, "mode": "single"},
    )
    assert response.status_code == 400
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "IMAGE_INVALID"


def test_clean_sprite_rejects_out_of_range_params(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/clean-sprite",
        json={"image_data_url": _png_data_url(_single_figure()), "logical_height": 300},
    )
    assert response.status_code == 400
    assert response.json()["error_code"] == "IMAGE_INVALID"


# ------------------------------------------------------------------ /api/generate skip_archive


def _patch_provider(monkeypatch):
    async def fake_post(url, headers, payload, timeout=None):
        return FakeResponse({"data": [{"b64_json": _png_b64()}]})

    monkeypatch.setattr(api_index, "_http_post", fake_post)


def _png_b64() -> str:
    buf = io.BytesIO()
    Image.new("RGB", (32, 48), (90, 60, 40)).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_generate_skip_archive_writes_nothing(tmp_env, monkeypatch):
    _patch_provider(monkeypatch)
    output_dir = tmp_env["output_dir"]
    before = {path for path in output_dir.rglob("*")}

    response = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "x", "skip_archive": True},
        headers={"X-Image-Provider": "seedream_5_5", "X-Image-Api-Key": "test-key"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["url"].startswith("data:image/png;base64,")
    assert body["filename"]
    assert body["archived_path"] is None
    assert body["archived_meta_path"] is None

    after = {path for path in output_dir.rglob("*")}
    assert after == before
    assert not (output_dir / "index.jsonl").exists()


def test_generate_default_still_archives(tmp_env, monkeypatch):
    _patch_provider(monkeypatch)
    output_dir = tmp_env["output_dir"]

    response = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Image-Provider": "seedream_5_5", "X-Image-Api-Key": "test-key"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["archived_path"]
    assert body["filename"]

    index_path = output_dir / "index.jsonl"
    assert index_path.exists()
    lines = [json.loads(line) for line in index_path.read_text(encoding="utf-8").splitlines() if line]
    assert len(lines) == 1
    assert lines[0]["filename"] == body["filename"]

    archived = output_dir / body["archived_path"].split("/", 1)[1]
    assert archived.is_file()


# ------------------------------------------------------------------ /api/hd2d/extract


def test_hd2d_extract_success_mock_deepseek(tmp_env, monkeypatch):
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract",
        json={
            "image_data_url": _png_data_url(_single_figure()),
            "sidecar_context": {"hairstyle": "black bob", "outfit": "red knit + pleated skirt"},
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"

    payload = _extract_payload()
    # 箱庭原样透传；小人 / 三视图在原描述基础上强兜底追加 32-bit 像素精灵外壳（不删减内容）
    assert body["diorama_prompt"] == payload["diorama_prompt"]
    assert payload["sprite_prompt"] in body["sprite_prompt"]
    assert payload["turnaround_prompt"] in body["turnaround_prompt"]
    assert body["lighting_hint"]["ambient_hex"] == "#B8C4D6"
    assert body["lighting_hint"]["rim_hex"] == "#FFF2C9"
    assert body["lighting_hint"]["shadow_opacity"] == 0.35

    # 词权红线：系统提示必须显式要求完整保留发型/穿搭/色块/配饰
    system_prompt = fake.calls[-1]["json"]["messages"][0]["content"]
    for keyword in ("hairstyle", "outfit", "color blocks", "accessories", "ZERO SELF-REVIEW"):
        assert keyword in system_prompt
    # 参考图与 sidecar 上下文均进入请求
    content_parts = fake.calls[-1]["json"]["messages"][1]["content"]
    assert any(part.get("type") == "image_url" for part in content_parts)
    assert "black bob" in json.dumps(content_parts, ensure_ascii=False)


def test_hd2d_extract_pose_mode_defaults_standing(tmp_env, monkeypatch):
    """缺省 pose_mode 安全回落 standing；系统提示含站立归一指令，且词权红线仍在。"""
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 200, response.text
    system_prompt = fake.calls[-1]["json"]["messages"][0]["content"]
    assert 'POSE_MODE = "standing"' in system_prompt
    assert "natural upright RPG idle standing pose" in system_prompt
    assert "Strip weight-bearing furniture" in system_prompt
    # standing 去地面化：不再要求踩在地面上，改为同脚底高度悬浮于透明背景
    assert "planted flat on the ground" not in system_prompt
    assert "feet aligned at the same level" in system_prompt
    for keyword in ("hairstyle", "outfit", "accessories"):
        assert keyword in system_prompt

    from api.hd2d_prompts import Hd2dExtractRequest

    assert Hd2dExtractRequest.model_validate({"image_data_url": "x"}).pose_mode == "standing"


def test_hd2d_extract_pose_mode_preserve_differs(tmp_env, monkeypatch):
    """standing 与 preserve 系统指令必须不同，且各自含对应姿态关键词。"""
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    standing_prompt = fake.calls[-1]["json"]["messages"][0]["content"]

    response = tmp_env["client"].post(
        "/api/hd2d/extract",
        json={"image_data_url": _png_data_url(_single_figure()), "pose_mode": "preserve"},
    )
    assert response.status_code == 200, response.text
    preserve_prompt = fake.calls[-1]["json"]["messages"][0]["content"]
    assert preserve_prompt != standing_prompt
    assert 'POSE_MODE = "preserve"' in preserve_prompt
    assert "Preserve the reference subject" in preserve_prompt


def test_hd2d_pose_preserve_strips_furniture_and_locks_proportions():
    """preserve 指令须显式禁承重家具 / 环境接触物，并锁死 3.2–3.5 头身比例。"""
    from api.hd2d_prompts import build_hd2d_system_prompt

    prompt = build_hd2d_system_prompt("preserve")
    for banned in (
        "strictly NO chair",
        "NO stool",
        "NO bench",
        "NO table",
        "NO desk",
        "NO window sill or wooden ledge",
        "NO railing",
        "NO cushion",
        "NO bed",
        "NO cups or props set down on a tabletop",
    ):
        assert banned in prompt, banned
    # P2-②a：字面互斥收窄——不再是容易误删手持茶杯的 “NO tabletop cups or props”
    assert "NO tabletop cups or props" not in prompt
    assert "floats cleanly in empty alpha transparency" in prompt
    # 承重家具禁令取代旧的“保留隐含座椅”表述
    assert "implied seat / furniture as part of the pose" not in prompt
    assert "keep the implied seat" not in prompt
    # P1-④ 已撤销：不添加坐姿降级引导句，preserve 保持“保留原姿势 + 零承重家具”字面意图
    for removed in ("lower the hips", "weight-bearing stance", "FLOATING-POSE GUARD"):
        assert removed not in prompt, removed
    # 比例锁：与 standing sprite 同一头身比，禁腿部拉长 / 透视畸变
    assert "strictly maintain the exact same 3.2-to-3.5-head heroic-chibi limb proportions" in prompt
    assert "avoid photographic leg elongation or foreshortening distortion" in prompt


def test_hd2d_pose_preserve_keeps_attribute_redline():
    """preserve 去家具不得削弱词权红线：发型 / 穿搭 / 露肤剪裁 / 配饰原样保留。"""
    from api.hd2d_prompts import POSE_PRESERVE_DIRECTIVE, POSE_STANDING_DIRECTIVE

    prompt = POSE_PRESERVE_DIRECTIVE
    for keep in (
        "NEVER removes, downgrades or alters",
        "hairstyle",
        "outfit style",
        "skin exposure / cut",
        "accessories",
        "aesthetic attributes",
    ):
        assert keep in prompt, keep
    # 手持小物仍保留、承重家具不保留
    assert "hand-held props" in prompt
    # P2-②b：挎包 / 臂弯包等佩戴或斜挎在身上的配饰不被误删
    assert (
        "worn or slung on the body (shoulder / crossbody / forearm bags stay on the character)"
        in prompt
    )
    # P2-⑤：preserve 移植 standing 版下半身鞋袜补全句（坐姿遮挡脚部概率更高）
    assert (
        "If the lower body or shoes are occluded, complete reasonable shoes / socks "
        "that match the visible outfit style and color palette"
    ) in prompt
    assert "never substitute footwear that clashes with the garment genre" in prompt
    # POSE_STANDING_DIRECTIVE 的补全句仍存在（未被误删 / 未回退）
    assert "If the lower body or shoes are occluded, complete " in POSE_STANDING_DIRECTIVE
    # standing / turnaround 指令零回退
    assert "natural upright RPG idle standing pose" in POSE_STANDING_DIRECTIVE
    assert "Strip weight-bearing furniture" in POSE_STANDING_DIRECTIVE
    assert "strict standard standing turnaround" in prompt


def test_hd2d_system_prompt_turnaround_strict_orthographic():
    """三视图提示词须含严格 90° 正侧、禁 3/4 角、禁看镜头、180° 正背硬约束。"""
    from api.hd2d_prompts import HD2D_EXTRACT_SYSTEM_PROMPT

    prompt = HD2D_EXTRACT_SYSTEM_PROMPT
    assert "strict orthographic 3-view character turnaround" in prompt
    assert "neutral upright standing posture" in prompt
    assert "strict 0-degree straight front view" in prompt
    assert "strict 90-degree pure side profile view" in prompt
    assert "NOT a 3/4 angle" in prompt
    assert "head NOT turned toward camera" in prompt
    assert "strict 180-degree straight back view" in prompt


def test_hd2d_system_prompt_ground_material_fidelity():
    """箱庭地面材质须按原图忠实提取，并条件性隔离瓦顶 / 地面 tile 撞词（非全局禁瓷砖）。"""
    from api.hd2d_prompts import HD2D_EXTRACT_SYSTEM_PROMPT

    prompt = HD2D_EXTRACT_SYSTEM_PROMPT
    # 规则 1：按原图实提地面材质，禁泛写 tile floor / ground
    assert (
        "Faithfully extract the ground surface genuinely under the subject's feet "
        "from the source photo"
    ) in prompt
    assert 'Never lazily collapse it into a generic "tile floor" or "ground"' in prompt
    assert "never borrow roof or wall textures for the ground" in prompt
    # 规则 2a：仅有瓦顶+地面并存时，屋顶用瓦片词、地面换无重叠平面词
    assert "CONDITIONAL WORD-ROOT ISOLATION" in prompt
    assert "never a global ban" in prompt
    assert "curved clay roof tiles / tiled eaves" in prompt
    assert "flat square stone flagstones / pavers" in prompt
    assert "flat wooden floorboards" in prompt
    # 规则 2b：无瓦顶的现代瓷砖地面须忠实保留观感，证明并非全局禁瓷砖
    assert "modern indoor ceramic-tile floor WITHOUT a tiled roof" in prompt
    assert "faithfully retain the ceramic-tile look" in prompt
    assert "flat smooth square glazed ceramic flooring / floor slabs" in prompt
    assert "never render a 3D corrugated or ridged tile surface" in prompt
    # 规则 3：落脚区连续沿用原图同款平面材质
    assert (
        "continuous with the source photo's actual flat ground surface, level and unobstructed"
        in prompt
    )
    assert "foreground and background never split into two different ground surfaces" in prompt
    # 既有 diorama 红线字面连续性未被破坏
    assert "NO humans" in prompt
    assert "the center-bottom must stay flat and unobstructed for the sprite" in prompt
    assert "Strictly forbid tilt-shift blur" in prompt


def test_hd2d_ground_rules_inherited_by_both_pose_modes():
    """地面材质约束位于系统基座，standing / preserve 两种姿态均须继承。"""
    from api.hd2d_prompts import build_hd2d_system_prompt

    for pose_mode in ("standing", "preserve"):
        prompt = build_hd2d_system_prompt(pose_mode)
        assert "GROUND MATERIAL FIDELITY" in prompt, pose_mode
        assert "CONDITIONAL WORD-ROOT ISOLATION" in prompt, pose_mode
        assert (
            "continuous with the source photo's actual flat ground surface, level and unobstructed"
            in prompt
        ), pose_mode
        assert "flat smooth square glazed ceramic flooring / floor slabs" in prompt, pose_mode


def test_hd2d_sprite_shell_enforced_when_extractor_omits_style(tmp_env, monkeypatch):
    """DeepSeek 漏画风词时后端外壳强兜底：sprite / turnaround 必含 32-bit 比例锁与禁底座后缀。"""
    from api.hd2d_prompts import (
        HD2D_EXTRACT_SYSTEM_PROMPT,
        HD2D_SPRITE_STYLE_PREFIX,
        HD2D_SPRITE_STYLE_SUFFIX,
    )

    # 故意不含任何 32-bit / 比例 / 悬浮锁词，模拟 DeepSeek 输出遗漏画风词
    payload = {
        "diorama_prompt": "A quiet shrine path diorama, empty landing area, no people.",
        "sprite_prompt": "black bob hair, red knit sweater, pleated skirt, white sneakers",
        "turnaround_prompt": "front, side, back views of the same character",
        "lighting_hint": {
            "light_angle_deg": 300,
            "ambient_hex": "#B8C4D6",
            "rim_hex": "#FFF2C9",
            "shadow_opacity": 0.35,
        },
    }
    fake = FakeChatClient(content=json.dumps(payload, ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 200, response.text
    body = response.json()

    for key, original in (
        ("sprite_prompt", payload["sprite_prompt"]),
        ("turnaround_prompt", payload["turnaround_prompt"]),
    ):
        prompt = body[key]
        # 外壳锁词被强兜底补齐
        assert HD2D_SPRITE_STYLE_PREFIX in prompt
        assert HD2D_SPRITE_STYLE_SUFFIX in prompt
        # 比例锁（3.2-3.5 头身 32-bit）、禁地砖 / 禁阴影悬浮词
        assert "3.2-to-3.5-head" in prompt
        assert "32-bit JRPG pixel-art" in prompt
        assert "NO floor tile" in prompt
        assert "NO isometric square base" in prompt
        assert "NO drop shadow" in prompt
        # 词权红线：原描述被完整保留（只追加、不删减）
        assert original in prompt

    # 三视图系统提示仍保留 strict 90° 纯正侧视锁死（外壳叠加不破坏正交约束）
    assert "strict 90-degree pure side profile view" in HD2D_EXTRACT_SYSTEM_PROMPT


def test_hd2d_extract_bad_json_returns_422(tmp_env, monkeypatch):
    fake = FakeChatClient(content="这不是 JSON")
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 422
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "JSON_INVALID"


def test_hd2d_extract_schema_invalid_returns_422(tmp_env, monkeypatch):
    fake = FakeChatClient(content=json.dumps({"diorama_prompt": "only one field"}))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 422
    assert response.json()["error_code"] == "SCHEMA_INVALID"


def test_hd2d_extract_timeout_returns_504(tmp_env, monkeypatch):
    fake = FakeChatClient(exc=httpx.TimeoutException("simulated timeout"))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 504
    body = response.json()
    assert body["status"] == "error"
    assert body["error_code"] == "TIMEOUT"


def test_hd2d_extract_missing_key_returns_400(tmp_env, monkeypatch):
    fake = FakeChatClient(content=json.dumps(_extract_payload()))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)

    response = tmp_env["client"].post(
        "/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}
    )
    assert response.status_code == 400
    assert response.json()["error_code"] == "AUTH_INVALID"
    assert fake.calls == []


# ------------------------------------------------------------------ /api/hd2d/save-composite


def test_save_composite_archives_with_derivative_type(tmp_env):
    output_dir = tmp_env["output_dir"]
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": _png_data_url(_turnaround_figure()),
            "derivative_type": "hd2d_turnaround",
            "source_filename": "hd2d_turnaround.png",
            "metadata": {"note": "m1-test", "model": "mock-composite"},
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["filename"]
    assert body["archived_path"].startswith("output/")

    archived = output_dir / body["archived_path"].split("/", 1)[1]
    assert archived.is_file()

    meta_path = output_dir / body["archived_meta_path"].split("/", 1)[1]
    record = json.loads(meta_path.read_text(encoding="utf-8"))
    assert record["metadata"]["derivative_type"] == "hd2d_turnaround"
    assert record["metadata"]["source_filename"] == "hd2d_turnaround.png"
    assert record["metadata"]["note"] == "m1-test"

    index_path = output_dir / "index.jsonl"
    lines = [json.loads(line) for line in index_path.read_text(encoding="utf-8").splitlines() if line]
    assert lines[-1]["derivative_type"] == "hd2d_turnaround"


def test_save_composite_writes_parent_filename_when_source_given(tmp_env):
    """source_filename 非空时：侧车 metadata 与 index.jsonl 同步写 parent_filename 挂回谱系。"""
    output_dir = tmp_env["output_dir"]
    source = "AIGC-M_photo_20260201_100001.png"
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": _png_data_url(_turnaround_figure()),
            "derivative_type": "hd2d_turnaround",
            "source_filename": source,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()

    meta_path = output_dir / body["archived_meta_path"].split("/", 1)[1]
    record = json.loads(meta_path.read_text(encoding="utf-8"))
    assert record["metadata"]["source_filename"] == source
    assert record["metadata"]["parent_filename"] == source

    index_path = output_dir / "index.jsonl"
    lines = [json.loads(line) for line in index_path.read_text(encoding="utf-8").splitlines() if line]
    assert lines[-1]["parent_filename"] == source


def test_save_composite_omits_parent_filename_without_source(tmp_env):
    """source_filename 为空：不写 parent_filename（成片自成 root，不产生假谱系）。"""
    output_dir = tmp_env["output_dir"]
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": _png_data_url(_turnaround_figure()),
            "derivative_type": "hd2d_diorama",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()

    meta_path = output_dir / body["archived_meta_path"].split("/", 1)[1]
    record = json.loads(meta_path.read_text(encoding="utf-8"))
    assert record["metadata"]["source_filename"] == ""
    assert "parent_filename" not in record["metadata"]

    index_path = output_dir / "index.jsonl"
    lines = [json.loads(line) for line in index_path.read_text(encoding="utf-8").splitlines() if line]
    assert lines[-1]["parent_filename"] == ""


def test_save_composite_rejects_path_traversal(tmp_env):
    output_dir = tmp_env["output_dir"]
    before = {path for path in output_dir.rglob("*")}
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": _png_data_url(_single_figure()),
            "derivative_type": "hd2d_diorama",
            "source_filename": "../../evil.png",
        },
    )
    assert response.status_code == 400
    assert response.json()["error_code"] == "INVALID_FILENAME"
    assert {path for path in output_dir.rglob("*")} == before


def test_save_composite_rejects_broken_image(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": "data:image/png;base64,bm90YXBuZw==",
            "derivative_type": "hd2d_diorama",
        },
    )
    assert response.status_code == 400
    assert response.json()["error_code"] == "IMAGE_INVALID"


def test_save_composite_rejects_invalid_derivative_type(tmp_env):
    response = tmp_env["client"].post(
        "/api/hd2d/save-composite",
        json={
            "image_data_url": _png_data_url(_single_figure()),
            "derivative_type": "not-a-type",
        },
    )
    assert response.status_code == 422


# ------------------------------------------------------------------ Phase 3D 安全盾：口令锁 / BYOK / 分桶

ADMIN_TOKEN = "test-admin-token-not-real"


def _lock_on(monkeypatch) -> None:
    monkeypatch.setenv(security.ADMIN_TOKEN_ENV, ADMIN_TOKEN)


def _save_composite_body() -> dict:
    return {
        "image_data_url": _png_data_url(_turnaround_figure()),
        "derivative_type": "hd2d_turnaround",
        "source_filename": "hd2d_turnaround.png",
    }


def _clean_sprite_body() -> dict:
    return {
        "image_data_url": _png_data_url(_single_figure()),
        "mode": "single",
        "logical_height": LOGICAL_HEIGHT,
        "upscale_factor": SINGLE_FACTOR,
    }


def test_save_composite_requires_admin_token_no_byok_bypass(tmp_env, monkeypatch):
    """写盘端点只认口令：任何 BYOK Key 都不得旁路，命中锁时零磁盘写入。"""
    _lock_on(monkeypatch)
    client = tmp_env["client"]
    output_dir = tmp_env["output_dir"]
    before = {path for path in output_dir.rglob("*")}

    for headers in (
        {},
        {"X-Image-Api-Key": "sk-image-not-real"},
        {"X-Deepseek-Api-Key": "sk-deepseek-not-real"},
        {"X-Image-Api-Key": "sk-image-not-real", "X-Deepseek-Api-Key": "sk-deepseek-not-real"},
        {"X-Admin-Token": "wrong-token"},
    ):
        response = client.post("/api/hd2d/save-composite", json=_save_composite_body(), headers=headers)
        assert response.status_code == 403, (headers, response.text)
        assert response.json()["code"] == "ADMIN_AUTH_REQUIRED"

    # 全部被盾拦下：不得产生任何归档文件 / 索引
    assert {path for path in output_dir.rglob("*")} == before

    ok = client.post(
        "/api/hd2d/save-composite",
        json=_save_composite_body(),
        headers={"X-Admin-Token": ADMIN_TOKEN},
    )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["status"] == "success"
    assert (output_dir / body["archived_path"].split("/", 1)[1]).is_file()


def test_extract_lock_admin_token_or_byok_deepseek_key(tmp_env, monkeypatch):
    """extract：口令 或 自带 DeepSeek Key 二选一，.env 服务端 Key 不构成旁路。"""
    _lock_on(monkeypatch)
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    client = tmp_env["client"]

    blocked = client.post("/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())})
    assert blocked.status_code == 403, blocked.text
    assert blocked.json()["code"] == "ADMIN_AUTH_REQUIRED"
    assert fake.calls == []

    byok = client.post(
        "/api/hd2d/extract",
        json={"image_data_url": _png_data_url(_single_figure())},
        headers={"X-Deepseek-Api-Key": "sk-byok-not-real"},
    )
    assert byok.status_code == 200, byok.text
    assert byok.json()["status"] == "success"
    assert fake.calls[-1]["headers"]["Authorization"] == "Bearer sk-byok-not-real"

    # 口令放行：此时沿用服务端 .env Key（管理员获授权使用服务端额度）
    monkeypatch.setenv("DEEPSEEK_API_KEY", "server-key-not-real")
    # .env 服务端 Key 不得单独构成旁路：无口令、无 Header Key 仍应 403
    env_only = client.post("/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())})
    assert env_only.status_code == 403, env_only.text
    assert env_only.json()["code"] == "ADMIN_AUTH_REQUIRED"

    admin = client.post(
        "/api/hd2d/extract",
        json={"image_data_url": _png_data_url(_single_figure())},
        headers={"X-Admin-Token": ADMIN_TOKEN},
    )
    assert admin.status_code == 200, admin.text
    assert admin.json()["status"] == "success"
    assert fake.calls[-1]["headers"]["Authorization"] == "Bearer server-key-not-real"


def test_clean_sprite_lock_admin_token_or_any_byok_key(tmp_env, monkeypatch):
    """clean-sprite：口令 或 任一 BYOK Key（生图 / DeepSeek）放行，全无则 403。"""
    _lock_on(monkeypatch)
    client = tmp_env["client"]

    blocked = client.post("/api/hd2d/clean-sprite", json=_clean_sprite_body())
    assert blocked.status_code == 403, blocked.text
    assert blocked.json()["code"] == "ADMIN_AUTH_REQUIRED"

    for headers in (
        {"X-Image-Api-Key": "sk-image-not-real"},
        {"X-Deepseek-Api-Key": "sk-deepseek-not-real"},
        {"X-Admin-Token": ADMIN_TOKEN},
    ):
        response = client.post("/api/hd2d/clean-sprite", json=_clean_sprite_body(), headers=headers)
        assert response.status_code == 200, (headers, response.text)
        assert response.json()["status"] == "success"


def test_hd2d_rate_buckets_share_prior_quota():
    """extract / clean-sprite 的 POST 必须落到既有 prior 桶，不得返回 None。"""
    assert security.rate_bucket("POST", "/api/hd2d/extract") == "prior"
    assert security.rate_bucket("POST", "/api/hd2d/clean-sprite") == "prior"
    # 只读请求不进桶；写盘端点仅口令锁、不额外重复计费
    assert security.rate_bucket("GET", "/api/hd2d/extract") is None
    assert security.rate_bucket("POST", "/api/hd2d/save-composite") is None


def test_hd2d_extract_rate_limited_by_shared_prior_bucket(tmp_env, monkeypatch):
    """共用 prior 配额：同一身份第 16 次调用应 429，并带 Retry-After。"""
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")
    client = tmp_env["client"]

    limit, _window = security.RATE_LIMITS["prior"]
    statuses = [
        client.post("/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())}).status_code
        for _ in range(limit + 1)
    ]
    assert statuses[:limit] == [200] * limit
    assert statuses[limit] == 429
    assert len(fake.calls) == limit

    limited = client.post("/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())})
    assert limited.status_code == 429
    assert limited.json()["code"] == "RATE_LIMITED"
    assert int(limited.headers["Retry-After"]) >= 1


def test_hd2d_endpoints_pass_when_admin_lock_disabled(tmp_env, monkeypatch):
    """锁未开启：三端点均不因安全盾被误拦（无口令 / 无 BYOK 也放行）。"""
    fake = FakeChatClient(content=json.dumps(_extract_payload(), ensure_ascii=False))
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key-not-real")
    assert security.admin_lock_enabled() is False
    client = tmp_env["client"]

    extract = client.post("/api/hd2d/extract", json={"image_data_url": _png_data_url(_single_figure())})
    sprite = client.post("/api/hd2d/clean-sprite", json=_clean_sprite_body())
    composite = client.post("/api/hd2d/save-composite", json=_save_composite_body())

    assert extract.status_code == 200, extract.text
    assert sprite.status_code == 200, sprite.text
    assert composite.status_code == 200, composite.text
    assert 403 not in {extract.status_code, sprite.status_code, composite.status_code}
