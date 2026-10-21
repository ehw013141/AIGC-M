// frontend/src/prompt/lint.ts
export type LintIssue = {
  id: string
  level: "error" | "warn" | "info"
  message: string
  suggestion?: string
}

export type LintContext = {
  styleId: string
  aspectRatio?: string
  shotType?: string
  pose?: string
  clothing?: string
  scene?: string
  lighting?: string
  hasImages?: boolean
}

export function lintPrompt(prompt: string, ctx: LintContext): LintIssue[] {
  const issues: LintIssue[] = []
  const p = (prompt || "").toLowerCase()
  const shot = (ctx.shotType || "").toLowerCase()
  const scene = (ctx.scene || "").toLowerCase()
  const light = (ctx.lighting || "").toLowerCase()

  const isMidThigh =
    shot.includes("mid-thigh") ||
    shot.includes("american") ||
    shot.includes("cowboy") ||
    shot.includes("七分")

  if (isMidThigh && p.includes("full-body lock")) {
    issues.push({
      id: "midthigh-fullbody-conflict",
      level: "error",
      message: "检测到七分身构图与 FULL-BODY LOCK 冲突，可能导致画面出现双脚。",
      suggestion: "点击右上角「智能编译」自动净化并注入 MID-THIGH CROP LOCK。",
    })
  }

  const isNightScene =
    scene.includes("night") ||
    scene.includes("midnight") ||
    scene.includes("speakeasy") ||
    scene.includes("jazz bar")
  const isDayLight =
    light.includes("sunlight") ||
    light.includes("daylight") ||
    light.includes("overcast") ||
    light.includes("noon")

  if (isNightScene && isDayLight) {
    issues.push({
      id: "night-daylight-conflict",
      level: "info",
      message: "当前为夜景/暗调室内场景，但选择了白天自然光型，引擎已自动修正为实景环境光。",
    })
  }

  return issues
}
