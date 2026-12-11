import { describe, it, expect } from "vitest"
import {
  serializeCameraDirectionForArchive,
  resolveArchiveCameraDirection,
} from "../src/utils/archiveReplay"

describe("archive camera_direction 写入", () => {
  it("合法五档原样写入（含新增 Over / Back）", () => {
    for (const dir of [
      "Three-Quarter",
      "Front-Facing",
      "Side-Profile",
      "Over-Shoulder",
      "Back-Facing",
    ]) {
      expect(serializeCameraDirectionForArchive(dir)).toBe(dir)
    }
  })

  it("缺省/非法值回落安全默认，不破坏旧档 schema", () => {
    expect(serializeCameraDirectionForArchive(undefined)).toBe("Three-Quarter")
    expect(serializeCameraDirectionForArchive(null)).toBe("Three-Quarter")
    expect(serializeCameraDirectionForArchive("")).toBe("Three-Quarter")
    expect(serializeCameraDirectionForArchive("  ")).toBe("Three-Quarter")
    expect(serializeCameraDirectionForArchive("Sideways")).toBe("Three-Quarter")
  })
})

describe("archive camera_direction 还原", () => {
  it("新档 Over / Back 写入后可无损还原（snapshot 优先）", () => {
    for (const dir of ["Over-Shoulder", "Back-Facing"]) {
      const metadata = { camera_direction: serializeCameraDirectionForArchive(dir) }
      const snapshot = { camera_direction: metadata.camera_direction }
      expect(resolveArchiveCameraDirection(snapshot, metadata)).toBe(dir)
    }
  })

  it("旧版 v1 归档仅有 metadata Three-Quarter 时兼容还原", () => {
    expect(resolveArchiveCameraDirection({}, { camera_direction: "Three-Quarter" })).toBe(
      "Three-Quarter"
    )
    // 旧档通常无 state_snapshot 字段，undefined 也不能抛错
    expect(resolveArchiveCameraDirection(undefined, { camera_direction: "Three-Quarter" })).toBe(
      "Three-Quarter"
    )
  })

  it("snapshot 与 metadata 同时存在时 snapshot 优先", () => {
    expect(
      resolveArchiveCameraDirection(
        { camera_direction: "Back-Facing" },
        { camera_direction: "Three-Quarter" }
      )
    ).toBe("Back-Facing")
    // snapshot 值非法时与既有 `snap || meta` 读取语义一致：不回落 metadata，交由调用方保留默认
    expect(
      resolveArchiveCameraDirection(
        { camera_direction: "bogus" },
        { camera_direction: "Side-Profile" }
      )
    ).toBeNull()
  })

  it("缺字段/非法值返回 null，调用方保留既有默认", () => {
    expect(resolveArchiveCameraDirection({}, {})).toBeNull()
    expect(resolveArchiveCameraDirection(undefined, undefined)).toBeNull()
    expect(resolveArchiveCameraDirection({ camera_direction: "nonsense" }, {})).toBeNull()
  })
})
