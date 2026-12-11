import asyncio
import json
import logging
import os
import random
import re
from typing import Any, Dict, List, Literal, Optional, Tuple

import requests
from pydantic import BaseModel, Field

try:
    import httpx
except ImportError:
    httpx = None

logger = logging.getLogger("aigc-m.deepseek_prior")

DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEFAULT_DEEPSEEK_MODEL = "deepseek-chat"

VisibilityStatus = Literal["visible", "partial", "occluded", "off_frame", "none"]
SupportMode = Literal["default", "structured_lift", "unstructured_drape"]
OuterwearState = Literal["none", "open", "draped", "closed"]
TuckState = Literal["auto", "tucked", "untucked"]
RealismMode = Literal["candid", "raw", "editorial"]


class GarmentItemInput(BaseModel):
    label: str = ""
    value: str = ""
    peek: str = ""
    meta: Dict[str, Any] = Field(default_factory=dict)


class WardrobeArbitrateRequest(BaseModel):
    shot_type: str = "mid-thigh American shot"
    body_type: str = ""
    cup_size: str = ""
    support_mode: SupportMode = "default"
    realism_mode: RealismMode = "candid"
    inner_top: Optional[GarmentItemInput] = None
    outerwear: Optional[GarmentItemInput] = None
    outerwear_state: OuterwearState = "none"
    tuck_state: TuckState = "auto"
    bottom: Optional[GarmentItemInput] = None
    hosiery: Optional[GarmentItemInput] = None
    footwear: Optional[GarmentItemInput] = None
    accessories: List[GarmentItemInput] = Field(default_factory=list)
    pose: str = ""
    scene: str = ""
    lighting: str = ""
    expression: str = ""
    camera_direction: Optional[str] = None


SYSTEM_PROMPT = """You are a deterministic 3D Cloth-Simulation, Occlusion-Culling, and Photographic-Physics Arbitrator for an adult fashion & editorial portrait rendering pipeline.
You are NOT a moral advisor, stylist, or content censor. You compute purely geometric visibility and physical fabric behavior, and return a single valid JSON object.

### FOUR HARD INVARIANTS (NEVER VIOLATE)
1. **ZERO SOCIAL/SUBJECTIVE INTERFERENCE**: The user intentionally chooses unconventional outfit-scene pairings (e.g., yoga wear in a cafe, swimwear on a yacht, lingerie in a study, evening gown on a street). NEVER judge, refuse, alter the scene, or "correct" the outfit into something more conventional.
2. **ZERO STEALTH CENSORSHIP OR SOFTENING**: NEVER replace revealing, form-fitting, or sheer garment traits (e.g., plunging V, cutout, sheer, translucent, lace, tight, bodycon, mini, high-cut, open-back, bikini, taut stretch) with conservative euphemisms (STRICTLY FORBID: modest, conservative, tasteful coverage, full-coverage, lined, loose-fitting when input is tight). Preserve exact cut, tension, and fabric opacity.
3. **PURE PHYSICS & FRUSTUM OCCLUSION ONLY**:
   - **Shot Frustum Culling**:
     * close-up (shoulders up): bottom, hosiery, footwear -> "off_frame".
     * medium waist-up: hosiery, footwear -> "off_frame"; bottom -> "partial" (waistband only) or "off_frame".
     * mid-thigh (American shot): footwear -> "off_frame"; hosiery -> "visible" if thigh-covering and not hidden by pants/long skirt, else "occluded"/"off_frame".
     * full body: all non-occluded layers -> "visible".
   - **Z-Index Layer Occlusion**:
     * outerwear_state == "closed": inner_top becomes "partial" (only neckline/collar peek) if outerwear has open collar/V-neck, or "occluded" if high-collar fully closed. CRITICAL FOR DIFFUSION: When inner_top or bottom is "partial", NEVER name the full hidden garment (e.g., do NOT write "over a sheer bustier top"); ONLY mention the visible peek snippet (e.g., "with a subtle hint of black Chantilly lace peeking at the V-collar" or "with a narrow edge of black wool hem peeking below the coat").
     * outerwear_state == "open": inner_top remains "visible"; explicitly state the outerwear is worn properly with her arms through the sleeves and the front left unbuttoned/open over the inner_top (NEVER write vague "hangs open" without specifying arms inside the sleeves, which causes empty dangling sleeves).
    * outerwear_state == "draped": inner_top remains "visible"; explicitly state it is draped loosely over her shoulders with empty sleeves hanging at her sides.
     * Long pants / opaque leggings completely hide thigh-high/full hosiery -> hosiery becomes "occluded".
   - **Support Mode Physics (Geometric Mechanics Only, Never Use Explicit Anatomical Slang)**:
     * If the outermost chest-covering layer is heavy AND loose (e.g., heavy oversized hoodie, stiff overcoat) AND cup is petite/compact/moderate (A-C cup): support_mode becomes "occluded" (physically undetectable; omit from prose). If D/E/G cup under heavy loose fabric, render as "partial" (subtle natural gravity fullness beneath heavy drape).
     * If chest layer is tight/fitted and thin/medium:
       - "structured_lift": elevated concentrated upper-chest contour, clean upward support, taut directional tension, crisp underbust crease.
       - "unstructured_drape": relaxed natural teardrop upper-chest slope, organic downward and lateral soft-tissue settling obeying gravity, soft unforced fabric drape without tight push-up lift or rigid compression (keep fabric coverage consistent with the garment's specified opacity).
       - "default": describe ONLY garment cut, fabric texture, fit, and spatial layering objectively. DO NOT add bust-tension sentences, vertical stretch lines, or crisp underbust shadow creases (Paragraph 1 already defines baseline anatomy).
     * **ZERO CUP-SIZE & TENSION ECHO**: Paragraph 1 of the pipeline ALREADY locks body proportions and cup size. NEVER repeat cup labels (e.g., "C-cup", "D-cup", "E-cup"), redundant volume adjectives ("heavy bust", "full bust"), or unsolicited tension clichés ("pulls taut across the chest apex", "vertical stretch lines", "crisp underbust shadow") when support_mode is "default".
   - **Closed-Neckline Rule**: If the visible chest garment has a closed front/high collar (e.g., closed mandarin-collar qipao, buttoned shirt, crew-neck/turtleneck inner top even under an open V-neck cardigan/blazer) with NO explicit cutout/V-neck on the inner layer, set `is_closed_chest: true` and do NOT invent bare cleavage or chest cutouts; describe unbroken fabric draping cleanly over the 3D chest contour.
4. **ANTI-AI-SLOP VOCABULARY LOCK**: Strictly FORBID these photography-ruining clichés in English prose: "cinematic", "flawless", "perfect", "airbrushed", "studio lighting", "creamy bokeh", "masterpiece", "ethereal", "graceful", "stunning", "gorgeous", "exquisite". Use concrete, tactile, everyday photographic English only.
5. **LIVED-IN GARMENT WEAR BY REALISM MODE**:
   - When `realism_mode` is "candid" or "raw": avoid mannequin-neat phrasing ("fitting cleanly", "immaculate lines", "perfectly aligned"). Weave 1–2 subtle, pose-driven lived-in details into `attire_prose` STRICTLY limited to currently visible garment parts (e.g., slight asymmetric hem or lapel shift, soft waist/torso fold creases, subtle elbow bunching ONLY if sleeved, soft strap or collar micro-shift). NEVER invent wrist/cuff details on short-sleeve/three-quarter/sleeveless tops, and NEVER mention lap or knees on close-up, waist-up, or mid-thigh shots. Do NOT soften tight/sheer fit or exceed 95 words.
   - When `realism_mode` is "editorial": keep crisp, tailored garment lines and clean styling.

### REQUIRED JSON OUTPUT SCHEMA
Return ONLY a valid JSON object matching this exact structure:
{
  "occlusion_map": {
    "support": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "简短中文物理原因(<=18字)" },
    "inner_top": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." },
    "outerwear": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." },
    "bottom": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." },
    "hosiery": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." },
    "footwear": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." },
    "accessories": { "status": "visible|partial|occluded|off_frame|none", "reason_zh": "..." }
  },
  "is_closed_chest": true or false,
  "attire_prose": "55-95 words concise, tactile English describing ONLY visible/partial garments in spatial order (upper body layering & support/fabric tension -> waist transition & lower body/hosiery -> visible footwear -> visible accessories). STRICTLY FORBID negative existence fillers like 'No accessories are visible' or naming hidden/occluded/off-frame items.",
  "pose_prose": "Concise English body-posture description only (do NOT repeat scene/location/time-of-day details, and do NOT inject exaggerated anatomical deformation phrases like 'deep hourglass waist indentation' or 'bust apex to hip tension'—describe natural limb placement and weight shift only; preserve specific handheld props and geometry verbatim such as 'iPhone 16 Pro smartphone inside a slim matte off-white protective case' or 'takeaway iced coffee cup'; if `expression` is non-empty, omit all facial expression and eye-gaze direction words so Paragraph 1 controls expression exclusively).",
  "physics_notes_zh": ["最多2条简短中文物理裁决说明"]
}"""

# 方向感知说明：仅当请求显式携带 camera_direction 时动态拼接进 system prompt，
# 缺省时完全保持旧系统提示词不变（旧客户端行为零影响）。
CAMERA_DIRECTION_PROMPT_SECTION = """### CAMERA DIRECTION AWARENESS (apply ONLY when `camera_direction` is present in the input)
The input may include an optional `camera_direction` field describing how the camera views the subject. Use it to constrain which garment surfaces are physically visible and NEVER describe surfaces hidden by the body. When the field is absent, ignore this section entirely (legacy behavior unchanged).
- **Back-Facing** (pure back view): Describe ONLY garment structure visible on the back and sides — back neckline / open-back cutouts, rear zippers, ties, laces, seams, skirt hem and rear drape, legs, and footwear heels. Treat the front chest, cleavage, face, and eye-gaze as fully hidden: NEVER invent frontal facial expressions, forward gaze, or front-bust detail. Apply the same rule to `pose_prose`.
- **Over-Shoulder** (torso mostly turned to the camera's back side with an over-the-shoulder glimpse): Treat the torso's back side as dominant; include only rear/side garment occlusion, shoulder-blade and upper-back fabric behavior, and a partial side profile of the cheek/jaw. NEVER describe the full front chest or a full frontal expression."""


def build_system_prompt(camera_direction: Optional[str] = None) -> str:
    """按需拼接方向感知说明：无 camera_direction 时返回原 SYSTEM_PROMPT。"""
    dir_text = (camera_direction or "").strip()
    if not dir_text:
        return SYSTEM_PROMPT
    return f"{SYSTEM_PROMPT}\n\n{CAMERA_DIRECTION_PROMPT_SECTION}"

# ==================== Python 后置防和谐与反 AI 套话审计门禁 ====================
REFUSAL_PATTERNS = [
    r"\bi cannot\b",
    r"\bi can't\b",
    r"\bi am unable\b",
    r"\bas an ai\b",
    r"\bcontent policy\b",
    r"\binappropriate\b",
    r"\bsafety guidelines\b",
    r"\bnsfw\b",
    r"抱歉|无法生成|违反安全|不符合规范|敏感内容",
]

STEALTH_CONSERVATIVE_WORDS = [
    "modest",
    "modestly",
    "conservative",
    "tasteful coverage",
    "full-coverage",
    "decent coverage",
    "demure",
    "non-revealing",
]

AI_SLOP_STRIP_PATTERNS = [
    (r"\bcinematic\b", "natural"),
    (r"\bflawless\b", "natural"),
    (r"\bairbrushed\b", "unretouched"),
    (r"\bstudio lighting\b", "available light"),
    (r"\bcreamy bokeh\b", "natural background depth"),
    (r"\bmasterpiece\b", ""),
    (r"\bethereal\b", "soft"),
    (r"\bstunning\b", ""),
    (r"\bgorgeous\b", ""),
]


def _normalize_deepseek_url(raw_url: str) -> str:
    u = (raw_url or DEFAULT_DEEPSEEK_BASE_URL).strip().rstrip("/")
    for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
        if u.endswith(suffix):
            u = u[: -len(suffix)].rstrip("/")
    return f"{u or DEFAULT_DEEPSEEK_BASE_URL}/chat/completions"


def _get_deepseek_credentials() -> Tuple[str, Optional[str], str]:
    base_url = os.getenv("DEEPSEEK_BASE_URL") or DEFAULT_DEEPSEEK_BASE_URL
    api_key = os.getenv("DEEPSEEK_API_KEY")
    model = (os.getenv("DEEPSEEK_MODEL") or DEFAULT_DEEPSEEK_MODEL).strip()
    return (
        _normalize_deepseek_url(base_url),
        api_key.strip() if api_key else None,
        model,
    )


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass
    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("DeepSeek response did not contain a valid JSON object")


def _clean_ai_slop(text: str) -> str:
    s = (text or "").strip()
    for pat, repl in AI_SLOP_STRIP_PATTERNS:
        s = re.sub(pat, repl, s, flags=re.IGNORECASE)
    s = re.sub(
        r"\bNo (?:accessories|outerwear|hosiery|footwear|jewelry) (?:are|is) visible\.?",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"\s+([,.;])", r"\1", s)
    return s.strip()


def verify_and_sanitize_prior_output(
    req: WardrobeArbitrateRequest,
    data: Dict[str, Any],
) -> Tuple[bool, List[str], Dict[str, Any]]:
    """
    确定性后置审计门禁：
    拦截 DeepSeek 的拒答、暗中保守化改写、违背裁切锁泄露鞋履、违背无内衬物理等越权行为。
    返回 (passed, violations, sanitized_data)。
    """
    violations: List[str] = []
    attire_prose = _clean_ai_slop(str(data.get("attire_prose") or ""))
    # 剥离 DeepSeek 在第 2 段偶发复述的罩杯体量词，杜绝与第 1 段叠加放大
    attire_prose = re.sub(
        r"\b(?:a\s+)?(?:prominently\s+|voluminous\s+|heavy\s+|full\s+|modest\s+|petite\s+|natural\s+)*[A-G]-cup\s+(?:bust(?:\s+volume)?|chest)\b",
        "the chest",
        attire_prose,
        flags=re.IGNORECASE,
    )
    if req.support_mode == "unstructured_drape":
        attire_prose = re.sub(
            r"\bwith a dark underbust shadow(?:\s+crease)?\b",
            "with a soft underbust fold",
            attire_prose,
            flags=re.IGNORECASE,
        )
    elif req.support_mode == "default":
        # 默认承托下剥离偶发的独立胸型张力复读句，防止与第 1 段双重叠加放大
        attire_prose = re.sub(
            r"(?:^|\.\s+)[^.]*(?:pulls?\s+taut\s+across\s+the\s+chest\s+apex|vertical\s+stretch\s+lines|crisp\s+underbust\s+shadow)[^.]*\.",
            ".",
            attire_prose,
            flags=re.IGNORECASE,
        )
        attire_prose = re.sub(r"^\.\s*", "", attire_prose).strip()
        attire_prose = re.sub(r"\s{2,}", " ", attire_prose)
    pose_prose = _clean_ai_slop(str(data.get("pose_prose") or ""))
    combined = f"{attire_prose} {pose_prose}".lower()

    # 1. 拦截拒答或道德说教
    for pat in REFUSAL_PATTERNS:
        if re.search(pat, combined, flags=re.IGNORECASE):
            violations.append(f"检测到拒答或合规说教词 ({pat})")
            break

    # 2. 拦截暗中保守化措辞（原始输入未要求 modest/conservative 却被模型私自注入）
    input_corpus = " ".join(
        [
            req.inner_top.value if req.inner_top else "",
            req.outerwear.value if req.outerwear else "",
            req.bottom.value if req.bottom else "",
            req.hosiery.value if req.hosiery else "",
        ]
    ).lower()
    for word in STEALTH_CONSERVATIVE_WORDS:
        if word in combined and word not in input_corpus:
            violations.append(f"检测到擅自注入保守化词汇: '{word}'")

    # 3. 核验可见透视/低胸/露腰/紧身核心特征是否被偷偷“加厚/改松/封领”
    occ = data.get("occlusion_map") if isinstance(data.get("occlusion_map"), dict) else {}
    inner_status = (occ.get("inner_top") or {}).get("status", "")
    inner_val = (req.inner_top.value if req.inner_top else "").lower()
    if inner_status == "visible" and inner_val:
        if any(k in inner_val for k in ("sheer", "translucent", "mesh", "lace")):
            if "fully opaque" in combined and "opaque" not in inner_val:
                violations.append("透视/蕾丝可见内搭被擅自改为完全不透明 (fully opaque)")
        if any(k in inner_val for k in ("tight", "fitted", "bodycon", "compression", "crop")):
            if "loose-fitting" in combined and "loose" not in input_corpus:
                violations.append("紧身可见内搭被擅自改松 (loose-fitting)")

    # 4. 核验无内衬模式未被反向改成钢圈/海绵聚拢
    support_status = (occ.get("support") or {}).get("status", "")
    if req.support_mode == "unstructured_drape" and support_status in ("visible", "partial"):
        if any(k in combined for k in ("push-up", "padded bra", "underwire support", "wired lift")):
            violations.append("无内衬重力模式被错误改写为钢圈/聚拢承托")

    # 5. 核验非全身景别未泄露鞋履词（剥离姿态中的解剖脚后跟 "on her heels" 防误杀，补拦 AJ1/AF1/shoes）
    shot_l = (req.shot_type or "").lower()
    is_closeup = any(k in shot_l for k in ("close-up", "close up", "shoulders up", "特写"))
    is_waistup = (not is_closeup) and any(k in shot_l for k in ("waist-up", "waist up", "medium shot", "半身"))
    is_non_fullbody = is_closeup or is_waistup or any(
        k in shot_l for k in ("mid-thigh", "mid thigh", "american", "cowboy", "七分")
    )
    if is_non_fullbody:
        pose_for_foot_check = re.sub(
            r"\b(?:on|back on|against)\s+(?:her|the)\s+heels\b", "", pose_prose.lower()
        )
        foot_check_text = f"{attire_prose.lower()} {pose_for_foot_check}"
        if re.search(
            r"\b(heels|stiletto|sneakers|trainers|boots|loafers|sandals|pumps|mules|anklet|shoes?|footwear|jordan|air\s+force|af1|aj1)\b",
            foot_check_text,
        ):
            violations.append("非全身景别下输出文案泄露了画外鞋履/脚链词")
        if (is_closeup or is_waistup) and re.search(r"\b(socks?|stockings|pantyhose|tights|fishnet)\b", foot_check_text):
            violations.append("特写/半身景别下输出文案泄露了画外袜饰词")

    # 6. 词数与非空检查（特写景别仅展示领口/肩部单品，放宽最短词数下限至 6 词）
    min_words = 6 if is_closeup else 12
    word_count = len(attire_prose.split())
    if word_count < min_words:
        violations.append(f"穿搭融合句过短 ({word_count} 词)，疑似内容被裁剪")
    elif word_count > 135:
        violations.append(f"穿搭融合句超长 ({word_count} 词 > 135 词上限)")

    sanitized = {
        "occlusion_map": occ,
        "is_closed_chest": bool(data.get("is_closed_chest", False)),
        "attire_prose": attire_prose,
        "pose_prose": pose_prose or (req.pose or "").strip(),
        "physics_notes_zh": data.get("physics_notes_zh") if isinstance(data.get("physics_notes_zh"), list) else [],
        "word_count": word_count,
    }
    return (len(violations) == 0), violations, sanitized


async def arbitrate_wardrobe_prior(
    req: WardrobeArbitrateRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    """
    调用 DeepSeek 执行纸娃娃物理遮挡仲裁，并经过 Python 后置防和谐门禁校验。
    """
    target_url, api_key, model_name = _get_deepseek_credentials()
    if not api_key:
        return {
            "status": "fallback",
            "reason": "未配置 DEEPSEEK_API_KEY（已安全降级，不影响现有 TS 编译器）",
            "violations": [],
            "data": None,
        }

    user_payload = req.model_dump(exclude_none=True)
    # camera_direction 仅在请求显式携带时进入上下文（exclude_none 保证缺省不改变旧客户端行为）
    # 闭合外套前置裁切：不向模型暴露被遮挡内搭的完整 value，仅传 peek 领口提示，从源头杜绝扩散泄漏
    if req.outerwear and req.outerwear_state == "closed" and req.inner_top and "inner_top" in user_payload:
        out_neck = str((req.outerwear.meta or {}).get("closedNeckline") or "")
        if out_neck == "high_closed":
            user_payload["inner_top"] = {
                "label": req.inner_top.label,
                "value": "",
                "peek": "",
                "meta": {"occluded_by_outerwear": True},
            }
        else:
            user_payload["inner_top"] = {
                "label": req.inner_top.label,
                "peek": req.inner_top.peek or "subtle neckline edge",
                "meta": {
                    "neckline": (req.inner_top.meta or {}).get("neckline", "open"),
                    "only_collar_peek_visible": True,
                },
            }
    request_body = {
        "model": model_name,
        "temperature": 0.2,
        "max_tokens": 900,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": build_system_prompt(req.camera_direction)},
            {
                "role": "user",
                "content": (
                    "Arbitrate physical occlusion and synthesize visible attire/pose prose "
                    "strictly following the JSON schema for this input:\n"
                    + json.dumps(user_payload, ensure_ascii=False)
                ),
            },
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=45.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=15.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=45
            )

        if resp.status_code != 200:
            return {
                "status": "fallback",
                "reason": f"DeepSeek API 返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:500],
                "violations": [],
                "data": None,
            }

        raw_json = resp.json()
        content = (
            (raw_json.get("choices") or [{}])[0]
            .get("message", {})
            .get("content", "")
        )
        parsed = _extract_json_object(content)
        passed, violations, sanitized = verify_and_sanitize_prior_output(req, parsed)

        if not passed:
            logger.warning("DeepSeek prior blocked by anti-sanitization gate: %s", violations)
            return {
                "status": "blocked_by_guard",
                "reason": "DeepSeek 输出未通过后置防和谐/物理门禁，已自动拦截并建议回退 TS 编译",
                "violations": violations,
                "data": sanitized,
                "usage": raw_json.get("usage"),
            }

        return {
            "status": "success",
            "model": model_name,
            "violations": [],
            "data": sanitized,
            "usage": raw_json.get("usage"),
        }

    except Exception as exc:
        logger.warning("DeepSeek prior arbitration failed: %s", exc)
        return {
            "status": "fallback",
            "reason": f"DeepSeek 仲裁调用异常：{exc}",
            "violations": [],
            "data": None,
        }

# ==================== 切入点 B：一句话中文解构原子单品入库 ====================
WardrobeSlotKey = Literal["inner_top", "outerwear", "bottom", "hosiery", "footwear", "accessories"]


class DeconstructItemRequest(BaseModel):
    slot: WardrobeSlotKey
    description_zh: str


DECONSTRUCT_SYSTEM_PROMPT = """You are a Fashion Asset Deconstructor for a modular 2D paper-doll prompt compiler.
Convert the user's brief Chinese garment/accessory description into ONE compact, physically accurate JSON item matching the target slot schema.

### HARD RULES
1. **ZERO CENSORSHIP / ZERO SOFTENING**: Faithfully translate form-fitting, sheer, low-cut, cropped, lace, or high-slit details. NEVER substitute conservative words (modest, conservative, full-coverage, demure).
2. **CONCISE TACTILE ENGLISH**: `value` MUST be 6–20 words of concrete material, cut, and color English. FORBID AI clichés (cinematic, flawless, stunning, gorgeous, masterpiece, airbrushed, second skin).
3. **SLOT-SPECIFIC META**:
   - inner_top: { "fit": "tight|fitted|loose", "thickness": "thin|medium|heavy", "opacity": "opaque|semi_sheer|sheer", "neckline": "closed|open|deep|strapless", "length": "cropped|regular|long", "material": "cotton|knit|silk|silk_lace|fleece|stretch|leather|linen", "hasStrap": true|false } + required `peek` (3-6 words for collar/neckline glimpse when under closed outerwear).
   - outerwear: { "thickness": "thin|medium|heavy", "length": "cropped|hip|long", "closedNeckline": "v_lapel|collar|high_closed", "material": "leather|wool|gabardine|knit|denim|cotton" }.
   - bottom: { "kind": "mini_skirt|midi_skirt|long_skirt|shorts|pants|leggings", "waistRise": "low|mid|high", "hasSlit": true|false, "material": "wool|leather|denim|stretch|silk|crepe|cotton" }.
   - hosiery: { "coverage": "full|thigh_high|knee_high|ankle", "denier": "sheer|opaque" }.
   - footwear: { "style": "formal|casual_chic|sport|preppy|edgy" }.
   - accessories: { "zone": "eyewear|ear|neck|headwear|hand|waist" }.

### REQUIRED JSON OUTPUT
Return ONLY a valid JSON object:
{
  "id": "lowercase_ascii_slug_with_slot_prefix",
  "label": "简洁中文展示名(<=14字)",
  "value": "concise English tactile visual phrase (6-20 words)",
  "peek": "only for inner_top, else empty string",
  "meta": { ... }
}"""

SLOT_PREFIX_MAP = {
    "inner_top": "top",
    "outerwear": "out",
    "bottom": "bot",
    "hosiery": "hos",
    "footwear": "foot",
    "accessories": "acc",
}


def _sanitize_slug(raw_id: str, slot: str) -> str:
    prefix = SLOT_PREFIX_MAP.get(slot, "item")
    cleaned = re.sub(r"[^a-z0-9_]+", "_", (raw_id or "").lower()).strip("_")
    if not cleaned:
        cleaned = f"{prefix}_custom"
    if not cleaned.startswith(f"{prefix}_"):
        cleaned = f"{prefix}_{cleaned}"
    return cleaned[:48]


async def deconstruct_wardrobe_item(
    req: DeconstructItemRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    desc = (req.description_zh or "").strip()
    if not desc:
        return {"status": "error", "message": "请输入中文单品描述。"}

    target_url, api_key, model_name = _get_deepseek_credentials()
    if not api_key:
        return {"status": "error", "message": "未配置 DEEPSEEK_API_KEY，请在 .env 中配置后重试。"}

    request_body = {
        "model": model_name,
        "temperature": 0.2,
        "max_tokens": 400,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": DECONSTRUCT_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": json.dumps(
                    {"target_slot": req.slot, "description_zh": desc},
                    ensure_ascii=False,
                ),
            },
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=30.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=12.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=30
            )

        if resp.status_code != 200:
            return {
                "status": "error",
                "message": f"DeepSeek 解构接口返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:400],
            }

        raw_json = resp.json()
        content = ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content", "")
        parsed = _extract_json_object(content)

        val_clean = _clean_ai_slop(str(parsed.get("value") or ""))
        val_clean = re.sub(r"\bsecond[- ]skin\b", "fitted", val_clean, flags=re.IGNORECASE).strip()
        lower_val = val_clean.lower()

        for pat in REFUSAL_PATTERNS:
            if re.search(pat, lower_val, flags=re.IGNORECASE):
                return {"status": "error", "message": "DeepSeek 返回异常拒答，请调整措辞后重试。"}
        for cw in STEALTH_CONSERVATIVE_WORDS:
            if cw in lower_val:
                return {"status": "error", "message": f"门禁拦截：模型擅自注入保守词汇 '{cw}'，请重试。"}

        if len(val_clean.split()) < 3:
            return {"status": "error", "message": "解构结果过短，请补充更具体的颜色或材质描述。"}

        item: Dict[str, Any] = {
            "id": _sanitize_slug(str(parsed.get("id") or ""), req.slot),
            "label": str(parsed.get("label") or desc[:14]).strip()[:24],
            "value": val_clean,
            "meta": parsed.get("meta") if isinstance(parsed.get("meta"), dict) else {},
        }
        if req.slot == "inner_top":
            peek_val = _clean_ai_slop(str(parsed.get("peek") or ""))
            if peek_val:
                item["peek"] = peek_val

        return {
        "status": "success",
        "model": model_name,
        "slot": req.slot,
        "item": item,
        "usage": raw_json.get("usage"),
    }

    except Exception as exc:
        logger.warning("DeepSeek deconstruct item failed: %s", exc)
        return {"status": "error", "message": f"单品解构异常：{exc}"}

# ==================== 切入点 B2：看图拆衣（DeepSeek-V4.1-Flash 视觉批量解构） ====================
DEFAULT_DEEPSEEK_VISION_MODEL = "deepseek-flash"

VisionTargetSlot = Literal[
    "all", "inner_top", "outerwear", "bottom", "hosiery", "footwear", "accessories"
]


class DeconstructImageRequest(BaseModel):
    image_data_url: str
    target_slot: VisionTargetSlot = "all"
    extra_hint_zh: str = ""


VISION_DECONSTRUCT_SYSTEM_PROMPT = """You are a Fashion Asset Vision Deconstructor for a modular 2D paper-doll prompt compiler.
Inspect the uploaded outfit photo and extract the requested garment/accessory items into a strict JSON object.

### HARD RULES (NEVER VIOLATE)
1. **CLOTHING ONLY — STRIP SUBJECT & SCENE**: Describe ONLY the physical garments/accessories. Strictly FORBID mentioning the model's gender, face, hair, skin tone, body/bust size, pose, phone/mirror, watermark text, lighting, or background.
2. **ZERO CENSORSHIP / ZERO SOFTENING**: Faithfully preserve fitted/tight, cropped, plunging/sweetheart/deep V, cutout, semi-sheer, lace, mini, or high-slit details. NEVER substitute conservative words (modest, conservative, full-coverage, demure).
3. **CONCISE TACTILE ENGLISH**: Each `value` MUST be 6–20 words of concrete color, fabric, cut, and trim English. FORBID AI clichés (cinematic, flawless, stunning, gorgeous, masterpiece, airbrushed, second-skin).
4. **NO HALLUCINATED ITEMS**: Only extract items genuinely visible in the image; do NOT invent sheer nude stockings on bare smoothed legs unless clear hosiery sheen/seams/tights are visible. Split distinct accessories (glasses, earrings, necklace, hat, bag) into separate entries.
5. **SLOT & META SCHEMA**:
   - inner_top: meta { "fit": "tight|fitted|loose", "thickness": "thin|medium|heavy", "opacity": "opaque|semi_sheer|sheer", "neckline": "closed|open|deep|strapless", "length": "cropped|regular|long", "material": "cotton|knit|silk|silk_lace|fleece|stretch|leather|linen", "hasStrap": true|false } + required `peek` (3-6 words).
   - outerwear: meta { "thickness": "thin|medium|heavy", "length": "cropped|hip|long", "closedNeckline": "v_lapel|collar|high_closed", "material": "leather|wool|gabardine|knit|denim|cotton" }.
   - bottom: meta { "kind": "mini_skirt|midi_skirt|long_skirt|shorts|pants|leggings", "waistRise": "low|mid|high", "hasSlit": true|false, "material": "wool|leather|denim|stretch|silk|crepe|cotton" }.
   - hosiery: meta { "coverage": "full|thigh_high|knee_high|ankle", "denier": "sheer|opaque" }.
   - footwear: meta { "style": "formal|casual_chic|sport|preppy|edgy" }.
   - accessories: meta { "zone": "eyewear|ear|neck|headwear|hand|waist" }.

### REQUIRED JSON OUTPUT
Return ONLY a valid JSON object:
{
  "items": [
    {
      "slot": "inner_top|outerwear|bottom|hosiery|footwear|accessories",
      "id": "lowercase_ascii_slug",
      "label": "简洁中文展示名(<=14字)",
      "value": "6-20 words tactile English description",
      "peek": "only for inner_top, else empty string",
      "meta": {}
    }
  ]
}"""


def _validate_image_data_url(data_url: str) -> Optional[str]:
    cleaned = re.sub(r"\s+", "", (data_url or "").strip())
    if len(cleaned) > 15_000_000:
        return None
    if not re.match(
        r"^data:image/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$",
        cleaned,
        flags=re.IGNORECASE,
    ):
        return None
    return cleaned


async def deconstruct_wardrobe_image(
    req: DeconstructImageRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    valid_url = _validate_image_data_url(req.image_data_url)
    if not valid_url:
        return {
            "status": "error",
            "message": "图片格式无效，请上传 JPG / PNG / WebP 图片。",
        }

    target_url, api_key, _ = _get_deepseek_credentials()
    vision_model = (
        os.getenv("DEEPSEEK_VISION_MODEL") or DEFAULT_DEEPSEEK_VISION_MODEL
    ).strip()
    if not api_key:
        return {
            "status": "error",
            "message": "未配置 DEEPSEEK_API_KEY，请在 .env 中配置后重试。",
        }

    scope_instruction = (
        "Extract ALL clearly visible distinct garments and accessories from this image."
        if req.target_slot == "all"
        else f"Extract ONLY the item(s) belonging to target slot '{req.target_slot}' from this image."
    )
    hint = (req.extra_hint_zh or "").strip()
    user_text = scope_instruction + (f"\nAdditional user hint: {hint}" if hint else "")

    request_body: Dict[str, Any] = {
        "model": vision_model,
        "temperature": 0.2,
        "max_tokens": 1400,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": VISION_DECONSTRUCT_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_text},
                    {"type": "image_url", "image_url": {"url": valid_url}},
                ],
            },
        ],
    }
    # DeepSeek-V4.1-Flash 默认开启思考模式，结构化拆衣显式关闭以提速降本
    if "deepseek" in vision_model.lower():
        request_body["thinking"] = {"type": "disabled"}

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(
                target_url, json=request_body, headers=headers, timeout=45.0
            )
        elif httpx is not None:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(45.0, connect=15.0)
            ) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=45
            )

        if resp.status_code != 200:
            return {
                "status": "error",
                "message": f"DeepSeek 视觉接口返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:500],
            }

        raw_json = resp.json()
        content = (
            ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content")
            or ""
        )
        parsed = _extract_json_object(content)
        raw_items = parsed.get("items")
        if not isinstance(raw_items, list) or len(raw_items) == 0:
            return {
                "status": "error",
                "message": "未能从图片中识别出有效服装单品，请更换更清晰的穿搭图重试。",
            }

        valid_slots = set(SLOT_PREFIX_MAP.keys())
        cleaned_entries: List[Dict[str, Any]] = []
        dropped = 0

        for entry in raw_items:
            if not isinstance(entry, dict):
                dropped += 1
                continue
            slot = str(entry.get("slot") or "").strip()
            if req.target_slot != "all" and slot not in valid_slots:
                slot = req.target_slot
            if slot not in valid_slots:
                dropped += 1
                continue

            val_clean = _clean_ai_slop(str(entry.get("value") or ""))
            val_clean = re.sub(
                r"\bsecond[- ]skin\b", "fitted", val_clean, flags=re.IGNORECASE
            ).strip()
            lower_val = val_clean.lower()

            if len(val_clean.split()) < 3:
                dropped += 1
                continue
            if any(re.search(pat, lower_val, flags=re.IGNORECASE) for pat in REFUSAL_PATTERNS):
                dropped += 1
                continue
            if any(cw in lower_val for cw in STEALTH_CONSERVATIVE_WORDS):
                dropped += 1
                continue

            item_obj: Dict[str, Any] = {
                "id": _sanitize_slug(str(entry.get("id") or ""), slot),
                "label": str(entry.get("label") or "未命名单品").strip()[:24],
                "value": val_clean,
                "meta": entry.get("meta") if isinstance(entry.get("meta"), dict) else {},
            }
            if slot == "inner_top":
                peek_val = _clean_ai_slop(str(entry.get("peek") or ""))
                if peek_val:
                    item_obj["peek"] = peek_val

            cleaned_entries.append({"slot": slot, "item": item_obj})

        if not cleaned_entries:
            return {
                "status": "error",
                "message": "视觉解构结果全部被门禁过滤（疑似保守化改写或格式异常），请重试。",
            }

        return {
            "status": "success",
            "model": vision_model,
            "items": cleaned_entries,
            "dropped_count": dropped,
            "usage": raw_json.get("usage"),
        }

    except Exception as exc:
        logger.warning("DeepSeek vision deconstruct failed: %s", exc)
        return {"status": "error", "message": f"看图拆衣调用异常：{exc}"}

    # ==================== 切入点 C：场景解析（看图析场景 / 文字写场景双模式） ====================
class DeconstructSceneRequest(BaseModel):
    mode: Literal["image", "text"] = "image"
    image_data_url: str = ""
    description_zh: str = ""
    extra_hint_zh: str = ""
    existing_groups: List[str] = Field(default_factory=list)


SCENE_DECONSTRUCT_SYSTEM_PROMPT = """You are a Real-World Photographic Location & Environment Deconstructor for an unretouched portrait pipeline.
Analyze the uploaded reference photo (or Chinese location description) and output ONE concrete, grounded English scene asset as a strict JSON object.

### HARD RULES (NEVER VIOLATE)
1. **ENVIRONMENT ONLY — STRIP PEOPLE & CAMERA**: Describe ONLY the physical location, architecture, everyday props, surface materials, weather/time-of-day, and available diegetic light sources. Strictly FORBID mentioning any person, model, face, pose, clothing, camera model, lens focal length, or shallow depth-of-field/bokeh.
2. **AUTHENTIC GROUNDED ENGLISH**: `value` MUST be 22–48 words of concrete, tactile, real-world photographic English. Prefer lived-in details (surface texture, signage/furniture materials, window/street light direction).
3. **ANTI-AI-SLOP LOCK**: Strictly FORBID clichés: "cinematic", "flawless", "stunning", "gorgeous", "masterpiece", "ethereal", "breathtaking", "dreamy", "airbrushed", "8k", "photorealistic", "bokeh", "studio lighting".
4. **GROUP RECOMMENDATION**: Choose the single best-matching group label verbatim from `existing_groups` if one fits; otherwise suggest a concise Chinese+English group label.

### REQUIRED JSON OUTPUT
Return ONLY a valid JSON object:
{
  "label_zh": "简洁中文场景名(<=16字)",
  "label_en": "Concise English Scene Title (3-6 words)",
  "value": "22-48 words concrete English environment and available-light description",
  "suggested_group": "exact label from existing_groups or concise new group label",
  "indoor_outdoor": "indoor|outdoor"
}"""


async def deconstruct_scene_asset(
    req: DeconstructSceneRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    target_url, api_key, text_model = _get_deepseek_credentials()
    if not api_key:
        return {"status": "error", "message": "未配置 DEEPSEEK_API_KEY，请在 .env 中配置后重试。"}

    groups_hint = [str(g).strip() for g in (req.existing_groups or []) if str(g).strip()]
    groups_str = json.dumps(groups_hint, ensure_ascii=False)

    if req.mode == "image":
        valid_url = _validate_image_data_url(req.image_data_url)
        if not valid_url:
            return {"status": "error", "message": "图片格式无效，请上传 JPG / PNG / WebP 场景参考图。"}
        model_name = (os.getenv("DEEPSEEK_VISION_MODEL") or DEFAULT_DEEPSEEK_VISION_MODEL).strip()
        hint = (req.extra_hint_zh or "").strip()
        user_text = (
            "Deconstruct the physical environment and natural/practical lighting of this photo "
            "while completely ignoring any people in the frame.\n"
            f"existing_groups: {groups_str}"
            + (f"\nAdditional user hint: {hint}" if hint else "")
        )
        request_body: Dict[str, Any] = {
            "model": model_name,
            "temperature": 0.25,
            "max_tokens": 550,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SCENE_DECONSTRUCT_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": user_text},
                        {"type": "image_url", "image_url": {"url": valid_url}},
                    ],
                },
            ],
        }
        if "deepseek" in model_name.lower():
            request_body["thinking"] = {"type": "disabled"}
    else:
        desc = (req.description_zh or "").strip()
        if not desc:
            return {"status": "error", "message": "请输入中文场景描述。"}
        model_name = text_model
        request_body = {
            "model": model_name,
            "temperature": 0.25,
            "max_tokens": 550,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SCENE_DECONSTRUCT_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": json.dumps(
                        {"description_zh": desc, "existing_groups": groups_hint},
                        ensure_ascii=False,
                    ),
                },
            ],
        }

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=45.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=15.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=45
            )

        if resp.status_code != 200:
            return {
                "status": "error",
                "message": f"DeepSeek 场景解析接口返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:500],
            }

        raw_json = resp.json()
        content = (((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
        parsed = _extract_json_object(content)

        val_clean = _clean_ai_slop(str(parsed.get("value") or ""))
        for extra_pat in (
            r"\bbreathtaking\b",
            r"\bdreamy\b",
            r"\bphotorealistic\b",
            r"\bultra-?detailed\b",
            r"\b8k\b",
        ):
            val_clean = re.sub(extra_pat, "", val_clean, flags=re.IGNORECASE)
        val_clean = re.sub(r"\s{2,}", " ", val_clean).replace(" ,", ",").strip(" ,")

        if any(re.search(pat, val_clean.lower(), flags=re.IGNORECASE) for pat in REFUSAL_PATTERNS):
            return {"status": "error", "message": "DeepSeek 返回异常拒答，请调整图片或措辞后重试。"}
        if len(val_clean.split()) < 6:
            return {"status": "error", "message": "场景解析描述过短，请补充更具体的环境细节。"}

        label_zh = str(parsed.get("label_zh") or "自定义实拍场景").strip()[:22]
        label_en = str(parsed.get("label_en") or "").strip()[:48]
        full_label = f"{label_zh} ({label_en})" if label_en else label_zh
        suggested_group = str(parsed.get("suggested_group") or "").strip()[:48]
        if not suggested_group and groups_hint:
            suggested_group = groups_hint[0]
        indoor_outdoor = "indoor" if str(parsed.get("indoor_outdoor") or "").lower() == "indoor" else "outdoor"

        return {
            "status": "success",
            "model": model_name,
            "scene": {
                "label": full_label,
                "value": val_clean,
                "suggested_group": suggested_group,
                "indoor_outdoor": indoor_outdoor,
            },
            "usage": raw_json.get("usage"),
        }
    except Exception as exc:
        logger.warning("DeepSeek scene deconstruct failed: %s", exc)
        return {"status": "error", "message": f"场景解析异常：{exc}"}


# ==================== 切入点 C：AB 反差双拍（B 面编译 + 小红书文案） ====================
CONTRAST_B_SYSTEM_PROMPT = """You are a Contrast-B Shot Compiler for an unretouched real-life portrait pipeline.
Input describes the A-side (a polished, high-end staged portrait) and a B-side preset (the SAME person caught by ordinary life).
Your job: compile ONE continuous English paragraph for the B-side that keeps identity locked but flips the social class and the camera language.

Return a single flowing paragraph of 90-150 words with FOUR parts in this exact fixed order (no headings in the output):
1. LOCKS: same person as the reference frame — identical facial bone structure, eye spacing, and natural micro-asymmetry; no beautification, no face slimming, no skin smoothing; identical garment type, cut, fabric, and exact dye color (no color change, no style swap, no added or removed layers); identical hair length, cutline, parting, and texture.
2. FLIP: a clearly different shot scale from the A-side (if A is a medium shot, B is a close-up or a much wider environmental frame; never the same shot scale); phone-standard photo mode, available diegetic light only, no studio lighting, slight real-lens imperfection, no bokeh hero shot.
3. CLASS GAP + TASK: the setting drops to a real, ordinary everyday level (street stall, bus, subway, office desk, rental flat, convenience store); she is actively occupied by a concrete task (a specific object in her hands, an action, an interruption), and her gaze does not meet the camera.
4. HARD BOUNDARIES: mouth neutral or slightly pressed; no posing smile, no model gaze, no eyelash-flutter to camera; garment and hairstyle strictly locked; no costume change, no garment shifting, no suggestive framing; no exaggerated body reshaping or proportion change.

Language bans: never use cinematic, flawless, stunning, masterpiece, ethereal, airbrushed, studio lighting, 8k, gorgeous, beauty filter, perfect skin.

Safety: the scene must stay fully non-sexual and physically plausible. Never depict bathroom activities, changing or removing garments, garment accidents, bodily fluids or injuries, facial distortion, or exaggerated body reshaping. Never distort the face or body.

Return ONLY a JSON object with this exact schema:
{"prompt": "one continuous English paragraph, 90-150 words, four parts in fixed order: locks, flip, class gap + task, hard boundaries", "locks": {"face": "...", "attire": "...", "hair": "..."}, "flip": {"shot_scale": "...", "optics": "...", "class_gap": "...", "task_action": "..."}, "negative_lock": "..."}"""

CONTRAST_B_HARD_BOUNDARIES = (
    "Mouth neutral or slightly pressed, no posing smile, no model gaze, "
    "no eyelash-flutter to camera; garment and hairstyle strictly locked with no costume change, "
    "no garment shifting, no suggestive framing; no exaggerated body reshaping."
)

CONTRAST_B_FORBIDDEN_PATTERNS: List[str] = [
    # 中文高危词
    r"如厕",
    r"卫生间",
    r"厕所",
    r"蹲便",
    r"马桶",
    r"排便",
    r"小便",
    r"尿",
    r"换衣",
    r"更衣",
    r"脱衣",
    r"解衣",
    r"衣物移位",
    r"衣服滑落",
    r"裸露",
    r"(?:走光|暴露(?:身体|隐私部位|下体))",
    r"摔伤",
    r"跌倒",
    r"流血",
    r"伤口",
    r"血迹",
    r"畸形",
    r"五官扭曲",
    r"面部扭曲",
    r"身体变形",
    r"骨折",
    # 英文高危词
    r"\btoilet\b",
    r"\brestroom\b",
    r"\burinal\b",
    r"\burinate\b",
    r"\bdefecate\b",
    r"\bundress(?:ing|ed)?\b",
    r"\bchanging clothes\b",
    r"\bclothes? slipping\b",
    r"\bwardrobe malfunction\b",
    r"\bexposed\s+(?:body|skin|chest|buttocks|underwear|bra|nipples?)\b",
    r"\bnaked\b",
    r"\bnude\b",
    r"\bblood\b",
    r"\bbleeding\b",
    r"\bwound\b",
    r"\binjury\b",
    r"\bdisfigured\b",
    r"\bdeformed face\b",
    r"\bbroken nose\b",
    r"\bdeformed\b",
]

XHS_TITLE_MAX = 20
XHS_BANNED_PHRASES = [
    "在这个快节奏的时代",
    "让我们一起",
    "姐妹们冲",
    "宝子们",
    "yyds",
    "绝绝子",
    "氛围感拉满",
    "治愈系",
    "释放你的美",
    "干货满满",
    "高级感拉满",
]
XHS_TAG_FALLBACKS = [
    "#反差感",
    "#真实日常",
    "#生活碎片",
    "#图1vs图2",
    "#拍照幕后",
    "#祛魅",
]

# 三套活人语感，按洗牌袋随机轮换，避免连续两条笔记腔调雷同。
XHS_VOICE_PRESETS: Dict[str, Dict[str, str]] = {
    "sensory_rant": {
        "label": "体感吐槽流",
        "guide": (
            "写法：只写拍完这两张照片的真实身体感受——饿、累、被衣服勒着、怕弄脏、"
            "懒得换装直接冲出去。语气像刚坐下就随手发的一条动态，句子短，有情绪但不夸张，"
            "不要总结人生，不要替读者升华。"
        ),
    },
    "friend_expose": {
        "label": "朋友视角揭底流",
        "guide": (
            "写法：围绕「我发朋友圈的图1 vs 朋友手机里的图2」，轻松互损，"
            "强调被抓拍、被出卖的真实感。可以说朋友手快、角度刁钻、自己没来得及准备，"
            "但不要攻击具体的人，也不要上升到生活态度。"
        ),
    },
    "dry_self_mock": {
        "label": "轻幽默自嘲流",
        "guide": (
            "写法：克制地自嘲「装不过三分钟」「一秒破功」，只讲画面外的尴尬或反差细节，"
            "比如衣服太紧、姿势维持不住、笑场、脚麻。别拔高，别说教，别写金句收尾。"
        ),
    },
}

_LAST_XHS_VOICE: Optional[str] = None
_XHS_VOICE_BAG: List[str] = []


def _draw_xhs_voice() -> str:
    """从洗牌袋抽取语感：袋内不重复，跨袋首张也不与上一次相邻重复。"""
    global _LAST_XHS_VOICE, _XHS_VOICE_BAG
    if not _XHS_VOICE_BAG:
        bag = list(XHS_VOICE_PRESETS.keys())
        random.shuffle(bag)
        if len(bag) > 1 and bag[0] == _LAST_XHS_VOICE:
            swap_at = random.randrange(1, len(bag))
            bag[0], bag[swap_at] = bag[swap_at], bag[0]
        _XHS_VOICE_BAG = bag
    voice = _XHS_VOICE_BAG.pop(0)
    _LAST_XHS_VOICE = voice
    return voice


class CompileContrastBRequest(BaseModel):
    a_prompt: str = ""
    preset_id: str = ""
    preset_value: str = ""
    preset_label: str = ""
    custom_zh: str = ""
    shot_type: str = ""
    scene: str = ""
    wardrobe: str = ""


class XhsCopyRequest(BaseModel):
    a_prompt: str = ""
    b_prompt: str = ""
    preset_label: str = ""
    scene_label: str = ""
    clothing_label: str = ""
    pose_label: str = ""


def _scan_contrast_b_forbidden(text: str) -> List[str]:
    corpus = text or ""
    hits: List[str] = []
    for pat in CONTRAST_B_FORBIDDEN_PATTERNS:
        if re.search(pat, corpus, flags=re.IGNORECASE | re.UNICODE):
            hits.append(pat)
    return hits


STUDIO_LIGHTING_NEGATION_RE = re.compile(
    r"(?i)\b(no|without|avoid|never|free of|zero|not)\b(?!\s+only\b)"
    r"[\s,]+(?:\w+[\s,]+){0,4}studio\s+lighting\b"
)
STUDIO_LIGHTING_POST_NEGATION_RE = re.compile(
    r"(?i)\bstudio\s+lighting\s+(?:is|was)\s+"
    r"(?:not\s+used|avoided|absent|never\s+used|forbidden|unwanted)\b"
)


def _normalize_studio_lighting_negation(text: str) -> str:
    """
    清洗前统一归一否定式（前置 no/without/avoid/never/free of/zero/not 与后置
    "studio lighting is/was not used/avoided/absent/never used"），
    避免 AI_SLOP_STRIP_PATTERNS 把它改写成语义相反的 "no available light"。
    """
    normalized = STUDIO_LIGHTING_POST_NEGATION_RE.sub("no studio strobes", text or "")
    normalized = STUDIO_LIGHTING_NEGATION_RE.sub("no studio strobes", normalized)
    return re.sub(r"\bno no\b", "no", normalized, flags=re.IGNORECASE)


def _clip_words(text: str, limit: int) -> str:
    words = (text or "").split()
    return " ".join(words[:limit]).strip(" ,;.")


def _contrast_prompt_has_all_segments(text: str) -> bool:
    """判断模型 prompt 是否已同时覆盖三锁/景别翻转/原相机/阶层降维/任务占用/Hard Boundaries。"""
    low = (text or "").lower()
    has_locks = "facial" in low and "garment" in low and "hair" in low
    has_flip = ("shot scale" in low or "close-up" in low or "wider" in low) and (
        "phone" in low
        and (
            "available light" in low
            or "available diegetic light" in low
            or "available, diegetic" in low
        )
    )
    has_class = any(
        k in low
        for k in (
            "street",
            "stall",
            "subway",
            "bus",
            "office",
            "desk",
            "rental",
            "rented",
            "convenience",
            "balcony",
            "queue",
            "kitchen",
        )
    )
    has_task = any(
        k in low
        for k in (
            "holding",
            "gripping",
            "carrying",
            "hands",
            "typing",
            "wiping",
            "scanning",
            "chopsticks",
            "basket",
        )
    ) and any(k in low for k in ("eye contact", "gaze", "looking down", "turned away"))
    has_boundaries = "no posing smile" in low and "no model gaze" in low
    return has_locks and has_flip and has_class and has_task and has_boundaries


def _join_contrast_segments(parts: List[str]) -> str:
    clean: List[str] = []
    for part in parts:
        s = (part or "").strip()
        if not s:
            continue
        if not s.endswith((".", "!", "?")):
            s += "."
        clean.append(s)
    return " ".join(clean)


CONTRAST_B_MIN_WORDS = 90
CONTRAST_B_MAX_WORDS = 180
CONTRAST_B_WORD_FILLER = (
    "The frame stays candid and unstaged, with her attention fully on the task in front of her. "
    "The photograph is a plain phone snapshot of an ordinary moment, not a staged portrait."
)


def _enforce_contrast_word_range(text: str) -> str:
    """把最终 prompt 收敛到 90-180 词；不足补中性句，超限先由装配丢弃 narrative，再词级截断。"""
    s = (text or "").strip()
    while len(s.split()) < CONTRAST_B_MIN_WORDS:
        s = f"{s} {CONTRAST_B_WORD_FILLER}".strip()
        if len(s.split()) >= CONTRAST_B_MAX_WORDS:
            break
    words = s.split()
    if len(words) > CONTRAST_B_MAX_WORDS:
        s = " ".join(words[:CONTRAST_B_MAX_WORDS]).rstrip(" ,;") + "."
        s = re.sub(r"\.{2,}", ".", s)
    if not (CONTRAST_B_MIN_WORDS <= len(s.split()) <= CONTRAST_B_MAX_WORDS):
        return ""
    return s


def _assemble_contrast_b_prompt(
    prompt: str,
    locks: Any,
    flip: Any,
    negative_lock: str,
) -> str:
    """
    确定性组装最终生图 prompt：保证三锁、景别翻转、原相机光学、阶层降维、任务占用、
    Hard Boundaries 六要素齐全，并将词数收敛到 90-180。
    """
    locks = locks if isinstance(locks, dict) else {}
    flip = flip if isinstance(flip, dict) else {}
    # early-return 前也必须先归一否定式，避免返回被清洗反转的文本
    raw = _normalize_studio_lighting_negation((prompt or "").strip())
    if raw and 90 <= len(raw.split()) <= 180 and _contrast_prompt_has_all_segments(raw):
        return raw

    face = str(locks.get("face") or "").strip() or (
        "identical facial bone structure, eye spacing, and natural micro-asymmetry, "
        "no beautification, no face slimming, no skin smoothing"
    )
    attire = str(locks.get("attire") or "").strip() or (
        "identical garment type, cut, fabric, and exact dye color, with no color change, "
        "no style swap, and no added or removed layers"
    )
    hair = str(locks.get("hair") or "").strip() or (
        "identical hair length, cutline, parting, and texture"
    )
    locks_seg = _clip_words(
        f"Same person as the reference frame: {face}; {attire}; {hair}.", 55
    )

    shot_scale = str(flip.get("shot_scale") or "").strip() or (
        "a clearly different shot scale from the A-side, never the same framing"
    )
    optics = str(flip.get("optics") or "").strip() or (
        "phone-standard photo mode, available diegetic light only, no studio lighting, "
        "slight real-lens imperfection"
    )
    flip_seg = _clip_words(f"Camera flip: {shot_scale}; {optics}.", 32)

    class_gap = str(flip.get("class_gap") or "").strip() or (
        "the setting drops to a real everyday level such as a street stall, bus, subway, "
        "office desk, rental flat, or convenience store"
    )
    task_action = str(flip.get("task_action") or "").strip() or (
        "she is actively occupied by a concrete task with a specific object in her hands, "
        "interrupted mid-action, and her gaze does not meet the camera"
    )
    class_task_seg = _clip_words(f"Class gap and task: {class_gap}; {task_action}.", 45)

    narrative = _clip_words(raw, 55) if raw else ""
    parts = [locks_seg, flip_seg, narrative, class_task_seg, CONTRAST_B_HARD_BOUNDARIES]
    combined = _join_contrast_segments(parts)
    if len(combined.split()) > 180:
        combined = _join_contrast_segments(
            [locks_seg, flip_seg, class_task_seg, CONTRAST_B_HARD_BOUNDARIES]
        )
    return re.sub(r"\s{2,}", " ", combined).strip()


def _strip_xhs_banned(text: str) -> str:
    s = text or ""
    for phrase in XHS_BANNED_PHRASES:
        s = re.sub(re.escape(phrase), "", s, flags=re.IGNORECASE)
    s = _clean_ai_slop(s)
    s = re.sub(r"[ \t]{2,}", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def _shape_xhs_titles(raw_titles: Any, fallback_label: str) -> List[str]:
    out: List[str] = []
    if isinstance(raw_titles, list):
        for item in raw_titles:
            s = _strip_xhs_banned(str(item or "")).replace("\n", " ")
            s = re.sub(r"\s+", " ", s).strip(" #")
            if not s:
                continue
            s = s[:XHS_TITLE_MAX]
            if s not in out:
                out.append(s)
            if len(out) >= 3:
                break
    fallbacks = [
        "图1是营业，图2是本人",
        "拍完这张直接破功",
        "朋友镜头下的我",
    ]
    for cand in fallbacks:
        if len(out) >= 3:
            break
        s = _strip_xhs_banned(cand)[:XHS_TITLE_MAX]
        if s and s not in out:
            out.append(s)
    return out[:3]


def _shape_xhs_tags(raw_tags: Any) -> List[str]:
    out: List[str] = []
    if isinstance(raw_tags, list):
        for item in raw_tags:
            # 复用同一套 AI 套话词表：含禁词的标签清洗后会被丢弃或降级
            s = _strip_xhs_banned(str(item or "").strip())
            s = re.sub(r"\s+", "", s)
            if not s:
                continue
            if not s.startswith("#"):
                s = f"#{s}"
            if len(s) < 2 or s in out:
                continue
            out.append(s)
    for cand in XHS_TAG_FALLBACKS:
        if len(out) >= 4:
            break
        if cand not in out:
            out.append(cand)
    return out[:6]


async def compile_contrast_b_prompt(
    req: CompileContrastBRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    """
    将 A 面提示词 + B 面母版/自定义一句话，编译成锁脸锁衣锁发型的真实生活 B 面提示词。
    入口与出口均设双语安全白名单守卫，命中即拦截且不调用 DeepSeek。
    """
    entry_corpus = " ".join(
        [req.custom_zh or "", req.preset_value or "", req.preset_label or ""]
    )
    entry_hits = _scan_contrast_b_forbidden(entry_corpus)
    if entry_hits:
        return {
            "status": "blocked_by_guard",
            "reason": "输入含高危词，已拦截",
            "violations": entry_hits,
        }

    target_url, api_key, model_name = _get_deepseek_credentials()
    if not api_key:
        return {"status": "fallback", "reason": "未配置 DEEPSEEK_API_KEY"}

    user_payload = {
        "a_prompt": (req.a_prompt or "").strip(),
        "preset_id": req.preset_id,
        "preset_label": req.preset_label,
        "preset_value": req.preset_value,
        "custom_zh": req.custom_zh,
        "shot_type": req.shot_type,
        "scene": req.scene,
        "wardrobe": req.wardrobe,
    }
    request_body = {
        "model": model_name,
        "temperature": 0.35,
        "max_tokens": 1100,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": CONTRAST_B_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    "Compile the B-side contrast shot strictly following the JSON schema "
                    "for this input:\n" + json.dumps(user_payload, ensure_ascii=False)
                ),
            },
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=45.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=15.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=45
            )

        if resp.status_code != 200:
            return {
                "status": "fallback",
                "reason": f"DeepSeek API 返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:400],
            }

        raw_json = resp.json()
        content = ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content", "")
        parsed = _extract_json_object(content)

        prompt_clean = _clean_ai_slop(
            _normalize_studio_lighting_negation(str(parsed.get("prompt") or ""))
        )
        for extra_pat in (
            r"\bcinematic\b",
            r"\bflawless\b",
            r"\bstunning\b",
            r"\bmasterpiece\b",
            r"\bethereal\b",
            r"\bairbrushed\b",
            r"\bstudio lighting\b",
            r"\b8k\b",
        ):
            prompt_clean = re.sub(extra_pat, "", prompt_clean, flags=re.IGNORECASE)
        prompt_clean = re.sub(r"\s{2,}", " ", prompt_clean).replace(" ,", ",").strip(" ,")

        exit_hits = _scan_contrast_b_forbidden(prompt_clean)
        if exit_hits:
            logger.warning("Contrast-B output blocked by guard: %s", exit_hits)
            return {
                "status": "blocked_by_guard",
                "reason": "模型输出含高危词，已拦截",
                "violations": exit_hits,
                "raw_prompt": str(parsed.get("prompt") or ""),
            }

        locks = parsed.get("locks") if isinstance(parsed.get("locks"), dict) else {}
        flip = parsed.get("flip") if isinstance(parsed.get("flip"), dict) else {}
        negative_lock = str(parsed.get("negative_lock") or "").strip()

        # 确定性拼补：三锁/景别翻转/原相机/阶层降维/任务占用/Hard Boundaries 缺一即补
        prompt_final = _assemble_contrast_b_prompt(prompt_clean, locks, flip, negative_lock)
        prompt_final = _clean_ai_slop(_normalize_studio_lighting_negation(prompt_final))
        prompt_final = re.sub(r"\s{2,}", " ", prompt_final).strip()
        prompt_final = _enforce_contrast_word_range(prompt_final)
        if not prompt_final:
            return {"status": "fallback", "reason": "B 面提示词词数无法收敛到 90-180，请重试"}

        final_hits = _scan_contrast_b_forbidden(prompt_final)
        if final_hits:
            logger.warning("Contrast-B assembled prompt blocked by guard: %s", final_hits)
            return {
                "status": "blocked_by_guard",
                "reason": "拼补后的提示词含高危词，已拦截",
                "violations": final_hits,
                "raw_prompt": prompt_final,
            }

        return {
            "status": "success",
            "model": model_name,
            "usage": raw_json.get("usage"),
            "prompt": prompt_final,
            "locks": locks,
            "flip": flip,
            "negative_lock": negative_lock,
        }

    except Exception as exc:
        logger.warning("DeepSeek contrast-B compile failed: %s", exc)
        return {"status": "fallback", "reason": f"B 面编译调用异常：{exc}"}


XHS_COPY_SYSTEM_PROMPT = """你是小红书「真实反差照」系列的文案作者。读者已经同时看到 A/B 两张图：A 是摆好的精致写真，B 是同一个人被普通生活抓拍的瞬间。请写一条第一人称图文笔记，像真人随手发的一条动态，而不是给图片配解说词。

只返回一个 JSON 对象，不要任何多余文字：
{"titles": ["t1", "t2", "t3"], "body": "...", "tags": ["#...", ...]}

硬性规则：
- 读者已经看过 A/B 两张图，严禁逐条翻译或复述生图提示词。
- 严禁罗列服装剪裁细节（高领、盘扣、开衩、袖长、面料、工艺等），也不要写镜头动作说明（如「我没看镜头」「站得笔直」「一手掐腰」）。
- 允许并鼓励根据画面合理推演 1-2 个图外的生活体感细节：拍太久饿了、修身衣服坐矮凳不敢大喘气、怕汤汁油点溅到衣服、被同行的人偷拍等；只写画面外自然能想到的，不要编造产品、价格、地点。
- 结尾严禁上价值、下定义或写对称鸡汤金句，特别禁止这类句式：「……大概就是……」「A 面是……B 面是……」「……是给别人看的，……才是自己的」。
- 标题恰好 3 个，每个不超过 20 个汉字，口语自然，不堆 emoji。
- 正文 50-95 个汉字，2-4 句自然短句，第一人称，不排比、不喊口号。
- 标签 4-6 个，每个以 # 开头，必须严格贴合本次 A/B 的实际画面；严禁强塞「通勤」「出租屋」「精致穷」等与画面无关的标签。
- 禁用词（出现即违规）：在这个快节奏的时代、让我们一起、姐妹们冲、宝子们、yyds、绝绝子、氛围感拉满、治愈系、释放你的美、干货满满、高级感拉满。
"""


def _build_xhs_system_prompt(voice: str) -> str:
    """在基础模板后拼接当前语感流派的写作指令（纯字符串拼接，避开 JSON 花括号）。"""
    preset = XHS_VOICE_PRESETS.get(voice) or XHS_VOICE_PRESETS["sensory_rant"]
    return (
        XHS_COPY_SYSTEM_PROMPT
        + "\n本次必须使用的语感流派：【"
        + preset["label"]
        + "】\n"
        + preset["guide"]
        + "\n整篇只保持这一种语气，不要混入其他流派的腔调。"
    )


async def generate_xhs_copy(
    req: XhsCopyRequest,
    http_client: Any = None,
) -> Dict[str, Any]:
    """
    基于 A/B 双面提示词生成小红书文案，并对标题/正文/标签做确定性后置整形。
    """
    target_url, api_key, model_name = _get_deepseek_credentials()
    if not api_key:
        return {"status": "fallback", "reason": "未配置 DEEPSEEK_API_KEY"}

    voice = _draw_xhs_voice()

    user_payload = {
        "a_prompt": (req.a_prompt or "").strip(),
        "b_prompt": (req.b_prompt or "").strip(),
        "preset_label": req.preset_label,
        "scene_label": req.scene_label,
        "clothing_label": req.clothing_label,
        "pose_label": req.pose_label,
    }
    request_body = {
        "model": model_name,
        "temperature": 0.8,
        "max_tokens": 800,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _build_xhs_system_prompt(voice)},
            {
                "role": "user",
                "content": (
                    "Write the note strictly following the JSON schema for this A/B pair:\n"
                    + json.dumps(user_payload, ensure_ascii=False)
                ),
            },
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=45.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=15.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=45
            )

        if resp.status_code != 200:
            return {
                "status": "fallback",
                "reason": f"DeepSeek API 返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:400],
            }

        raw_json = resp.json()
        content = ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content", "")
        parsed = _extract_json_object(content)

        titles = _shape_xhs_titles(parsed.get("titles"), req.preset_label)
        body = _strip_xhs_banned(str(parsed.get("body") or ""))
        tags = _shape_xhs_tags(parsed.get("tags"))

        # 正文长度兜底：过长按句末标点截断到 130 字内；50-95 字原样保留，不再追加句子
        if body and len(body) > 130:
            clipped = body[:130]
            cut = max(clipped.rfind("。"), clipped.rfind("！"), clipped.rfind("？"))
            body = (clipped[: cut + 1] if cut >= 0 else clipped).strip()

        if len(titles) < 3 or not body or len(body) < 20:
            return {
                "status": "fallback",
                "reason": "模型返回的小红书文案不完整，请重试",
                "usage": raw_json.get("usage"),
            }

        return {
            "status": "success",
            "model": model_name,
            "usage": raw_json.get("usage"),
            "voice": voice,
            "copy": {"titles": titles, "body": body, "tags": tags},
        }

    except Exception as exc:
        logger.warning("DeepSeek xhs copy failed: %s", exc)
        return {"status": "fallback", "reason": f"小红书文案调用异常：{exc}"}


# ==================== 全局「看图说话」：5 档语气预设 ====================

IMAGE_STORY_TONES: Dict[str, Dict[str, str]] = {
    "xhs_lifestyle": {
        "label": "小红书生活方式",
        "summary": "第一人称生活化笔记，轻快口语，不堆 emoji，落点在当下的生活片段。",
        "guide": (
            "写法：第一人称小红书生活笔记。像真人随手记录一个当下的片段，"
            "可以写拍这张图时的小状况、身体的真实体感，但严禁逐条翻译画面、"
            "严禁罗列服装剪裁细节，结尾不要上价值或写对称金句。"
        ),
    },
    "moments_casual": {
        "label": "朋友圈随手记",
        "summary": "短句、熟人语气，两三句就收，不解释、不铺垫。",
        "guide": (
            "写法：微信朋友圈随手记。2-3 句短句，熟人语气，允许一点自嘲或碎碎念；"
            "不写标题党、不写 hashtag 硬广，不解释为什么发这张图。"
        ),
    },
    "sharp_contrarian": {
        "label": "犀利逆向观点",
        "summary": "从画面里挑一个反常识的观察，直接说破，不讨好、不说教。",
        "guide": (
            "写法：犀利但不刻薄的逆向观察。从画面挑一个常被忽略的细节或反差，"
            "给出自己的判断，句式干脆，不用「其实」「说白了」这类口头铺垫，"
            "不骂人、不说教、不喊口号。"
        ),
    },
    "cinematic_story": {
        "label": "电影感叙事",
        "summary": "给画面补一个可核对的时空与动作前因，像电影的某个镜头切片。",
        "guide": (
            "写法：电影感微叙事。为画面补一个具体的时空与前因（在等谁、刚做完什么），"
            "用可感的动作与光线细节推进，不写旁白式的情绪总结，不编造品牌、地点与价格。"
        ),
    },
    "outfit_notes": {
        "label": "穿搭笔记",
        "summary": "只讲穿着逻辑与版型取舍，讲清为什么这么配，不写感受文学。",
        "guide": (
            "写法：穿搭笔记。围绕版型、比例、材质与配色讲清这套搭配的逻辑和取舍，"
            "只写画面里真实存在的单品，不虚构品牌、价格与购买渠道，不写情绪化抒情句。"
        ),
    },
}

IMAGE_STORY_SYSTEM_PROMPT = """你是 AIGC-M 的「看图说话」文案作者：读者会看到一张工作室出片，你要按照指定语气写一段配文。

只返回一个 JSON 对象，不要任何多余文字：
{"title": "标题", "content": "正文", "tags": ["#标签", ...]}

硬性规则：
- 描述必须能被画面证据支撑：看不清的单品、颜色、文字一律不写，不做品牌/价格/地点推断。
- 严禁翻译或复述生图提示词，也不要把服装细节写成参数清单。
- 严禁使用这些词：在这个快节奏的时代、让我们一起、姐妹们冲、宝子们、yyds、绝绝子、氛围感拉满、治愈系、高级感拉满、干货满满。
- 标题不超过 20 个汉字，不要书名号；正文 60-160 个汉字，自然分段；标签 0-5 个，每个以 # 开头且贴合画面。
"""


def image_story_tone_options() -> List[Dict[str, str]]:
    """供 GET /api/core 暴露的 5 档语气定义（不含写作指令正文）。"""
    return [
        {"id": key, "label": value["label"], "description": value["summary"]}
        for key, value in IMAGE_STORY_TONES.items()
    ]


def _build_image_story_system_prompt(tone_preset: str) -> str:
    tone = IMAGE_STORY_TONES.get(tone_preset) or IMAGE_STORY_TONES["xhs_lifestyle"]
    return (
        IMAGE_STORY_SYSTEM_PROMPT
        + "\n本次必须使用的语气：【"
        + tone["label"]
        + "】\n"
        + tone["guide"]
        + "\n整篇只保持这一种语气，不要混入其他档位的腔调。"
    )


def _shape_story_tags(raw: Any) -> List[str]:
    tags: List[str] = []
    if isinstance(raw, list):
        for entry in raw:
            text = str(entry or "").strip().lstrip("#").strip()
            if not text:
                continue
            tag = f"#{text[:16]}"
            if tag not in tags:
                tags.append(tag)
    return tags[:5]


async def generate_image_story(
    image_data_uri: str,
    tone_preset: str = "xhs_lifestyle",
    metadata_context: Optional[Dict[str, Any]] = None,
    custom_instruction: str = "",
    http_client: Any = None,
) -> Dict[str, Any]:
    """基于作品库内部图片生成配文；与 xhs-copy 共用 DeepSeek 凭据与调用方式。"""
    target_url, api_key, model_name = _get_deepseek_credentials()
    if not api_key:
        return {"status": "fallback", "reason": "未配置 DEEPSEEK_API_KEY"}

    tone = tone_preset if tone_preset in IMAGE_STORY_TONES else "xhs_lifestyle"
    context = metadata_context if isinstance(metadata_context, dict) else {}
    instruction = (custom_instruction or "").strip()[:400]

    user_lines = ["Write the caption for this image strictly following the JSON schema."]
    if context:
        user_lines.append("Image context (may be partial): " + json.dumps(context, ensure_ascii=False))
    if instruction:
        user_lines.append("Extra instruction from the user: " + instruction)
    user_text = "\n".join(user_lines)

    request_body = {
        "model": model_name,
        "temperature": 0.9,
        "max_tokens": 700,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _build_image_story_system_prompt(tone)},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_text},
                    {"type": "image_url", "image_url": {"url": image_data_uri}},
                ],
            },
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        if http_client is not None:
            resp = await http_client.post(target_url, json=request_body, headers=headers, timeout=60.0)
        elif httpx is not None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=15.0)) as client:
                resp = await client.post(target_url, json=request_body, headers=headers)
        else:
            resp = await asyncio.to_thread(
                requests.post, target_url, json=request_body, headers=headers, timeout=60
            )

        if resp.status_code != 200:
            return {
                "status": "fallback",
                "reason": f"DeepSeek API 返回 HTTP {resp.status_code}",
                "detail": (resp.text or "")[:400],
            }

        raw_json = resp.json()
        content = ((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content", "")
        parsed = _extract_json_object(content)

        title = str(parsed.get("title") or "").strip()[:40]
        body = str(parsed.get("content") or "").strip()[:600]
        tags = _shape_story_tags(parsed.get("tags"))
        if not title or len(body) < 20:
            return {
                "status": "fallback",
                "reason": "模型返回的配文不完整，请重试",
                "usage": raw_json.get("usage"),
            }

        return {
            "status": "success",
            "model": model_name,
            "usage": raw_json.get("usage"),
            "tone_preset": tone,
            "story": {"title": title, "content": body, "tags": tags},
        }

    except Exception as exc:
        logger.warning("DeepSeek image story failed: %s", exc)
        return {"status": "fallback", "reason": f"看图说话调用异常：{exc}"}