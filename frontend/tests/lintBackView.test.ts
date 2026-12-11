import { describe, it, expect } from "vitest"
import { lintPrompt } from "../src/prompt/lint"

describe("lint 背面视野方向一致性", () => {
  it("Back + 强正面姿态 -> warn back-view-front-pose-conflict", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "looking directly at the lens, meeting the camera eye contact",
      cameraDirection: "Back-Facing",
      cameraHeight: "Eye-Level",
      shotType: "full body shot",
    })
    const hit = issues.find(i => i.id === "back-view-front-pose-conflict")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("warn")
    expect(hit!.suggestion).toBeTruthy()
  })

  it("Front + 背对/回眸姿态 -> warn front-view-back-pose-conflict", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "standing with her back squared to the camera",
      cameraDirection: "Front-Facing",
      cameraHeight: "Eye-Level",
      shotType: "full body shot",
    })
    const hit = issues.find(i => i.id === "front-view-back-pose-conflict")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("warn")
    expect(hit!.suggestion).toBeTruthy()
  })

  it("Ground-Level + 特写 -> info ground-level-close-auto-downgraded", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "relaxed posture",
      cameraDirection: "Three-Quarter",
      cameraHeight: "Ground-Level",
      shotType: "close-up portrait shot",
    })
    const hit = issues.find(i => i.id === "ground-level-close-auto-downgraded")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("info")
  })

  it("mirror + Back -> info back-view-reflection-info", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "relaxed posture",
      cameraDirection: "Back-Facing",
      cameraHeight: "Eye-Level",
      captureMode: "mirror_selfie",
      shotType: "full body shot",
    })
    const hit = issues.find(i => i.id === "back-view-reflection-info")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("info")
  })

  it("Over-Shoulder + 托腮/直视 -> warn over-shoulder-front-pose-conflict", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "resting her chin on both hands with a dreamy stare",
      cameraDirection: "Over-Shoulder",
      cameraHeight: "Eye-Level",
      shotType: "full body shot",
    })
    const hit = issues.find(i => i.id === "over-shoulder-front-pose-conflict")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("warn")
  })
})
