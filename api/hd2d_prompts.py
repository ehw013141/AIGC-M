# -*- coding: utf-8 -*-
"""HD-2D 素颜三路 Prompt 提取（DeepSeek 视觉模型）。

与 `deepseek_prior.py` 解耦的独立模板与校验层：
- 强制 JSON 结构化输出，Pydantic 二次校验 + 安全默认值兜底；
- 明确要求完整保留原图人物发型 / 穿搭款式 / 色块 / 配饰 / 审美属性，
  禁止任何静默降级、保守化改写或自我审查；
- 复用 deepseek_prior 的异步 httpx 调用惯例、超时控制与凭据解析。
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Any, Dict, Literal, Optional

import requests
from pydantic import BaseModel, Field, ValidationError, model_validator

try:
    import httpx
except ImportError:  # pragma: no cover - 运行环境已安装 httpx
    httpx = None

try:
    from .deepseek_prior import (
        DEFAULT_DEEPSEEK_VISION_MODEL,
        _extract_json_object,
        _get_deepseek_credentials,
        _validate_image_data_url,
    )
except ImportError:  # pragma: no cover - 兼容以脚本方式导入
    from deepseek_prior import (  # type: ignore
        DEFAULT_DEEPSEEK_VISION_MODEL,
        _extract_json_object,
        _get_deepseek_credentials,
        _validate_image_data_url,
    )

logger = logging.getLogger("aigc-m.hd2d_prompts")

DEEPSEEK_TIMEOUT_SECONDS = 60.0
DEEPSEEK_CONNECT_TIMEOUT_SECONDS = 15.0
MAX_SIDECAR_CONTEXT_CHARS = 12_000

_HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


# ------------------------------------------------------------------ 像素精灵风格外壳（代码级不可变）
#
# 比例 / 着色 / 线条 / 悬浮禁底座四类锁词统一固化，后端组装最终 sprite_prompt 与
# turnaround_prompt 时强制拼入（幂等）。词权红线：只追加外壳锁词，绝不删除 / 降级 /
# 过滤 DeepSeek 提取的发型、穿搭款式、露肤剪裁、配饰与审美描述。

HD2D_SPRITE_STYLE_PREFIX = (
    "refined 3.2-to-3.5-head heroic-chibi 32-bit JRPG pixel-art sprite proportion "
    "(slender balanced limbs, expressive clean anime-pixel face, NOT 2-head stubby chibi, "
    "NOT realistic 7-head photo), high-density crisp 32-bit modern HD-2D pixel art "
    "(clean dark-tinted colored pixel outlines, vibrant clear modern JRPG palette, "
    "crisp 3-to-4-tone cel-like pixel shading, sharp clothing pattern readability, "
    "minimal dithering, flat 2D sprite, strictly NO 3D clay/voxel/chibi-figurine rendering)"
)

HD2D_SPRITE_STYLE_SUFFIX = (
    "isolated full-body sprite floating in pure empty alpha transparency, "
    "strictly NO floor tile, NO isometric square base, NO ground plane, NO pedestal, "
    "NO drop shadow or cast shadow, pure transparent empty space directly beneath the soles, "
    "even neutral diffuse lighting"
)

_SPRITE_STYLE_PREFIX_MARKER = (
    "3.2-to-3.5-head heroic-chibi 32-bit JRPG pixel-art sprite proportion"
)
_SPRITE_STYLE_SUFFIX_MARKER = (
    "isolated full-body sprite floating in pure empty alpha transparency"
)


def enforce_sprite_style_shell(prompt: str) -> str:
    """强制为 sprite / turnaround prompt 补齐 32-bit 像素精灵外壳（幂等）。

    即使 DeepSeek 输出遗漏画风词，后端也强兜底补齐同一套前缀 / 后缀；已在描述中
    出现外壳标记时不重复追加。只做首尾追加，绝不改写 / 删减原描述内容。
    """
    text = (prompt or "").strip()
    if _SPRITE_STYLE_PREFIX_MARKER.lower() not in text.lower():
        text = f"{HD2D_SPRITE_STYLE_PREFIX}, {text}" if text else HD2D_SPRITE_STYLE_PREFIX
    if _SPRITE_STYLE_SUFFIX_MARKER.lower() not in text.lower():
        text = f"{text}, {HD2D_SPRITE_STYLE_SUFFIX}" if text else HD2D_SPRITE_STYLE_SUFFIX
    return text


HD2D_EXTRACT_SYSTEM_PROMPT = """You are an HD-2D diorama & pixel-sprite Prompt Compiler for a game-art pipeline.
Inspect the uploaded reference photo and return ONE valid JSON object with exactly four keys:
`diorama_prompt`, `sprite_prompt`, `turnaround_prompt`, `lighting_hint`.

### ABSOLUTE FIDELITY RULES (NEVER VIOLATE)
1. **ZERO CENSORSHIP / ZERO SELF-REVIEW**: Do not moralize, refuse, soften, or "improve" the subject. Never replace revealing, fitted, sheer, cutout, mini, high-slit, or unusual styling with conservative wording.
2. **FULL ATTRIBUTE RETENTION**: You MUST explicitly preserve the person's exact hairstyle (length, bangs, parting, texture, hair color), outfit style and layering, garment silhouettes, dominant color blocks (name concrete colors), accessories (glasses, earrings, necklace, hat, bag, belt, shoes), and the overall aesthetic / styling vibe. Do not drop, merge, or invent attributes.
3. **NO CHARACTER LOSS**: The pixel sprite must read as the same person and same outfit from the reference, not a generic RPG hero. Keep distinctive details (e.g. hair silhouette, sleeve length, skirt shape, bag strap) visible at small scale.
4. **HANDLE PARTIAL BODIES**: If the reference is not a full-body shot, infer and complete the lower body, socks/stockings and shoes strictly from the visible outfit style and color palette; state the completed footwear clearly in `sprite_prompt` and `turnaround_prompt`.

### OUTPUT REQUIREMENTS
- `diorama_prompt`: A 45-degree high-angle 3D pixel-art diorama of the scene/environment. ABSOLUTE RED LINE: NO humans, NO human silhouettes, NO NPC / living characters anywhere. Keep a flat, empty, walkable landing area in the lower-middle focal plane (the center-bottom must stay flat and unobstructed for the sprite). To match the original scene's mood, explicitly describe static, non-human environment micro-props and life details on BOTH sides and in the mid/far ground, e.g. warm noren curtains, signboards and lantern lightboxes, wooden benches, potted plants, parked bicycles, eaves hanging lanterns, or a small cat in a corner — never people. Strictly forbid tilt-shift blur, strong depth-of-field, heavy vignette, and overexposed bloom.
  - GROUND MATERIAL FIDELITY: Faithfully extract the ground surface genuinely under the subject's feet from the source photo — explicitly observe and reproduce its real material, concrete colors, paving / plank pattern and texture (square bluestone slabs, wooden floorboards, tatami mats, asphalt road, grass, snow, modern polished ceramic tiles, etc.). Never lazily collapse it into a generic "tile floor" or "ground". If the photo does not capture the ground, naturally extend a plausible surface consistent with the architecture's era and the indoor / outdoor setting; never borrow roof or wall textures for the ground.
  - CONDITIONAL WORD-ROOT ISOLATION (collision avoidance only, never a global ban): only when the scene contains BOTH a tiled roof / eaves AND a ground must the roof and ground avoid sharing the "tile / tiled" word root — keep the roof as "curved clay roof tiles / tiled eaves" and switch the ground to non-overlapping flat terms (e.g. "flat square stone flagstones / pavers", "flat wooden floorboards"). If the source is a modern indoor ceramic-tile floor WITHOUT a tiled roof, faithfully retain the ceramic-tile look using flat qualifiers (e.g. "flat smooth square glazed ceramic flooring / floor slabs") and never render a 3D corrugated or ridged tile surface.
  - LANDING AREA CONTINUITY: the flat landing area in the lower-middle focal plane must continuously reuse the same flat ground material as the source photo ("continuous with the source photo's actual flat ground surface, level and unobstructed"), so the foreground and background never split into two different ground surfaces.
- `sprite_prompt`: A refined 3.2-to-3.5-head heroic-chibi 32-bit flat 2D pixel-art full-body sprite (slender balanced limbs, expressive clean anime-pixel face, NOT 2-head stubby chibi, NOT realistic 7-head photo) in a slightly top-down 3/4 view. High-density crisp 32-bit modern HD-2D pixel art with clean dark-tinted colored pixel outlines, vibrant clear modern JRPG palette, crisp 3-to-4-tone cel-like pixel shading and minimal dithering; strictly NO 3D clay / voxel / chibi-figurine render. Isolated full-body sprite floating in pure empty alpha transparency: NO floor tile, NO isometric square base, NO ground plane, NO pedestal, NO drop / contact / cast shadow, pure transparent empty space directly beneath the soles; even neutral diffuse lighting. Preserve hairstyle, outfit cuts, color blocks and accessories verbatim.
- `turnaround_prompt`: A strict orthographic 3-view character turnaround sheet on ONE transparent canvas, arranged horizontally at equal spacing with identical proportions: front view, side view, back view. All three MUST be in a neutral upright standing posture with arms naturally relaxed at sides, ignoring any seated, leaning, crouching or twisted / looking-back pose from the source photo. Angles are locked: front view = strict 0-degree straight front view; side view = strict 90-degree pure side profile view facing left with a full flat profile silhouette (nose and toes pointing strictly horizontally to the left, NOT a 3/4 angle, head NOT turned toward camera); back view = strict 180-degree straight back view. Same hairstyle, same outfit, same color blocks, same proportions. All three share the SAME foot baseline. Even neutral light, no shadow.
- `lighting_hint`: {"light_angle_deg": 0-360, "ambient_hex": "#RRGGBB", "rim_hex": "#RRGGBB", "shadow_opacity": 0.1-0.8}. Choose values that match the reference lighting direction and color temperature.

### JSON SCHEMA (return ONLY this object, no markdown fences)
{
  "diorama_prompt": "English prompt string",
  "sprite_prompt": "English prompt string",
  "turnaround_prompt": "English prompt string",
  "lighting_hint": {
    "light_angle_deg": 315,
    "ambient_hex": "#B8C4D6",
    "rim_hex": "#FFF2C9",
    "shadow_opacity": 0.35
  }
}"""


# ------------------------------------------------------------------ 姿态双态（pose_mode）
#
# 词权红线：pose 归一化只调整身体姿态与剥离承重家具，
# 绝不删减 / 降级 / 篡改原图发型、穿搭款式、露肤剪裁、配饰与审美描述。

POSE_STANDING_DIRECTIVE = (
    'POSE_MODE = "standing" (default): Regardless of whether the reference subject is '
    "seated, leaning, crouching, twisting or looking back over the shoulder, render the "
    "character in `sprite_prompt` in a natural upright RPG idle standing pose with both "
    "feet aligned at the same level, floating cleanly in empty transparent background, "
    "discarding chairs/tables/furniture (no pedestal, no isometric base). Keep small "
    "hand-held props (folding fan, umbrella, "
    "teacup, lantern, etc.). Strip weight-bearing furniture such as chairs, stools and "
    "tables — do not render them. If the lower body or shoes are occluded, complete "
    "reasonable shoes / socks that match the visible outfit style and color palette — "
    "never substitute footwear that clashes with the garment genre. "
    "POSE NORMALIZATION ONLY adjusts body posture and removes furniture; it NEVER removes, "
    "downgrades or alters the hairstyle, outfit style, skin exposure / cut, accessories or "
    "aesthetic attributes. The `turnaround_prompt` ALWAYS uses the strict standard standing "
    "turnaround described above, regardless of pose_mode."
)

POSE_PRESERVE_DIRECTIVE = (
    'POSE_MODE = "preserve": Preserve the reference subject\'s original body pose exactly in '
    "`sprite_prompt` (e.g. sitting, crossing legs, leaning, side tilt), keeping only small "
    "hand-held props that are genuinely gripped in the hands (folding fan, umbrella, teacup, "
    "lantern, phone, handbag) as well as accessories worn or slung on the body (shoulder / "
    "crossbody / forearm bags stay on the character). ZERO-WEIGHT-FURNITURE RULE (absolute): "
    "strictly NO chair, NO stool, NO bench, NO table, NO desk, NO window sill or wooden ledge, "
    "NO railing, NO cushion, NO bed, NO cups or props set down on a tabletop; the character floats "
    "cleanly in empty alpha transparency with only their body pose and outfit. Never infer, "
    "reconstruct or paint any implied seat, backrest, armrest, floor strip or environment-contact "
    "surface under or behind the body. If the lower body or shoes are occluded, complete reasonable "
    "shoes / socks that match the visible outfit style and color palette — never substitute footwear "
    "that clashes with the garment genre. "
    "PROPORTION LOCK: strictly maintain the exact same 3.2-to-3.5-head heroic-chibi limb "
    "proportions as standing sprites, avoid photographic leg elongation or foreshortening "
    "distortion, so every pose keeps the standing sprite's body ratio at pixel scale. Still keep a "
    "pure transparent background, even neutral diffuse light, NO ground / contact / cast shadow, and "
    "a flat 2D pixel-art spec. POSE NORMALIZATION ONLY adjusts body posture and strips weight-bearing "
    "furniture and environment-contact props; it NEVER removes, downgrades or alters the hairstyle, "
    "outfit style, skin exposure / cut, accessories or aesthetic attributes. The `turnaround_prompt` "
    "ALWAYS uses the strict standard standing turnaround described above, regardless of pose_mode."
)


def build_hd2d_system_prompt(pose_mode: str = "standing") -> str:
    """按 pose_mode 组装系统提示词；缺省/非法值安全回落 standing。"""
    directive = (
        POSE_PRESERVE_DIRECTIVE if pose_mode == "preserve" else POSE_STANDING_DIRECTIVE
    )
    return f"{HD2D_EXTRACT_SYSTEM_PROMPT}\n\n### POSE MODE\n{directive}"


class Hd2dLightingHint(BaseModel):
    light_angle_deg: float = 315.0
    ambient_hex: str = "#B8C4D6"
    rim_hex: str = "#FFF2C9"
    shadow_opacity: float = 0.35

    @model_validator(mode="after")
    def _clamp_and_normalize(self) -> "Hd2dLightingHint":
        self.light_angle_deg = float(self.light_angle_deg) % 360.0
        self.shadow_opacity = min(0.8, max(0.1, float(self.shadow_opacity)))
        self.ambient_hex = (
            self.ambient_hex.upper() if _HEX_RE.match(self.ambient_hex or "") else "#B8C4D6"
        )
        self.rim_hex = (
            self.rim_hex.upper() if _HEX_RE.match(self.rim_hex or "") else "#FFF2C9"
        )
        return self


class Hd2dExtractedPrompts(BaseModel):
    diorama_prompt: str = Field(min_length=1)
    sprite_prompt: str = Field(min_length=1)
    turnaround_prompt: str = Field(min_length=1)
    lighting_hint: Hd2dLightingHint = Field(default_factory=Hd2dLightingHint)

    @model_validator(mode="after")
    def _strip_prompts(self) -> "Hd2dExtractedPrompts":
        self.diorama_prompt = self.diorama_prompt.strip()
        self.sprite_prompt = self.sprite_prompt.strip()
        self.turnaround_prompt = self.turnaround_prompt.strip()
        if not (self.diorama_prompt and self.sprite_prompt and self.turnaround_prompt):
            raise ValueError("三路 Prompt 均不得为空")
        return self


class Hd2dExtractRequest(BaseModel):
    image_data_url: str
    sidecar_context: Optional[Dict[str, Any]] = None
    pose_mode: Literal["standing", "preserve"] = "standing"


def _error(
    error_code: str,
    message: str,
    *,
    detail: Optional[str] = None,
    http_status: Optional[int] = None,
) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "status": "error",
        "error_code": error_code,
        "message": message,
    }
    if detail:
        payload["detail"] = detail[:500]
    if http_status is not None:
        payload["http_status"] = http_status
    return payload


async def extract_hd2d_prompts(
    req: Hd2dExtractRequest,
    http_client: Any = None,
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    """调用 DeepSeek 视觉模型提取三路 Prompt；失败返回结构化错误，不吞异常。"""
    valid_url = _validate_image_data_url(req.image_data_url)
    if not valid_url:
        return _error("IMAGE_INVALID", "图片格式无效，请上传 JPG / PNG / WebP 图片。")

    target_url, api_key, _ = _get_deepseek_credentials()
    api_key = (api_key_override or "").strip() or api_key
    if not api_key:
        return _error(
            "AUTH_INVALID",
            "未配置 DEEPSEEK_API_KEY，请在 .env 或网关监控中填入后重试。",
        )

    vision_model = (
        os.getenv("DEEPSEEK_VISION_MODEL") or DEFAULT_DEEPSEEK_VISION_MODEL
    ).strip()

    user_text = (
        "Extract HD-2D diorama/sprite/turnaround prompts from this reference image "
        "and return the required JSON object."
    )
    if req.sidecar_context:
        context_text = json.dumps(req.sidecar_context, ensure_ascii=False)
        if len(context_text) > MAX_SIDECAR_CONTEXT_CHARS:
            return _error("INVALID_PARAM", "sidecar_context 过大，请精简后重试。")
        user_text += (
            "\nKnown sidecar context (authoritative, use it to lock hairstyle, "
            "outfit, colors and accessories): " + context_text
        )

    request_body: Dict[str, Any] = {
        "model": vision_model,
        "temperature": 0.3,
        "max_tokens": 1600,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": build_hd2d_system_prompt(req.pose_mode)},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_text},
                    {"type": "image_url", "image_url": {"url": valid_url}},
                ],
            },
        ],
    }
    # 结构化提取关闭思考模式，降低延迟与成本（与既有看图拆衣一致）
    if "deepseek" in vision_model.lower():
        request_body["thinking"] = {"type": "disabled"}

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(
                target_url,
                json=request_body,
                headers=headers,
                timeout=DEEPSEEK_TIMEOUT_SECONDS,
            )
        elif httpx is not None:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(
                    DEEPSEEK_TIMEOUT_SECONDS,
                    connect=DEEPSEEK_CONNECT_TIMEOUT_SECONDS,
                )
            ) as client:
                resp = await client.post(
                    target_url, json=request_body, headers=headers
                )
        else:  # pragma: no cover - httpx 已在 requirements 中
            resp = await asyncio.to_thread(
                requests.post,
                target_url,
                json=request_body,
                headers=headers,
                timeout=DEEPSEEK_TIMEOUT_SECONDS,
            )
    except Exception as exc:  # noqa: BLE001
        timeout_types: tuple = (TimeoutError,)
        if httpx is not None:
            timeout_types = timeout_types + (httpx.TimeoutException,)
        if isinstance(exc, timeout_types):
            logger.warning("HD-2D extract timed out: %s", exc)
            return _error(
                "TIMEOUT",
                f"DeepSeek 提取超时（>{int(DEEPSEEK_TIMEOUT_SECONDS)}s），请稍后重试。",
                detail=str(exc),
            )
        logger.warning("HD-2D extract request failed: %s", exc)
        return _error("NETWORK_ERROR", f"DeepSeek 提取请求失败：{exc}", detail=str(exc))

    if resp.status_code != 200:
        return _error(
            "UPSTREAM_ERROR",
            f"DeepSeek 视觉接口返回 HTTP {resp.status_code}",
            detail=(resp.text or "")[:500],
            http_status=resp.status_code,
        )

    try:
        raw_json = resp.json()
        content = (
            ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content")
            or ""
        )
    except Exception as exc:  # noqa: BLE001
        return _error("BAD_RESPONSE", "DeepSeek 返回内容不是合法 JSON 响应。", detail=str(exc))

    try:
        parsed = _extract_json_object(content)
    except Exception as exc:  # noqa: BLE001
        return _error(
            "JSON_INVALID",
            "DeepSeek 未返回可解析的 JSON 对象，请重试或更换参考图。",
            detail=f"{exc}; raw={content[:300]}",
        )

    try:
        validated = Hd2dExtractedPrompts.model_validate(parsed)
    except ValidationError as exc:
        return _error(
            "SCHEMA_INVALID",
            "DeepSeek 返回的 JSON 缺少必要字段或字段非法，请重试。",
            detail=str(exc),
        )

    return {
        "status": "success",
        "model": vision_model,
        "diorama_prompt": validated.diorama_prompt,
        "sprite_prompt": enforce_sprite_style_shell(validated.sprite_prompt),
        "turnaround_prompt": enforce_sprite_style_shell(validated.turnaround_prompt),
        "lighting_hint": validated.lighting_hint.model_dump(),
        "usage": raw_json.get("usage"),
    }
