import { assertEquals } from "@std/assert/equals"
import { buildFrameTimeline, findFrameIndexAtTime, moveItem } from "./merge.ts"

Deno.test("buildFrameTimeline syncs split animated images by frame boundaries", () => {
  assertEquals(buildFrameTimeline([[100, 100], [50, 150]]), [
    { startMs: 0, durationMs: 50 },
    { startMs: 50, durationMs: 50 },
    { startMs: 100, durationMs: 100 },
  ])
})

Deno.test("findFrameIndexAtTime loops animation frames", () => {
  assertEquals(findFrameIndexAtTime([40, 60], 0), 0)
  assertEquals(findFrameIndexAtTime([40, 60], 45), 1)
  assertEquals(findFrameIndexAtTime([40, 60], 100), 0)
  assertEquals(findFrameIndexAtTime([40, 60], 145), 1)
})

Deno.test("moveItem reorders without mutating original list", () => {
  const items = ["left", "middle", "right"]

  assertEquals(moveItem(items, 0, 2), ["middle", "right", "left"])
  assertEquals(items, ["left", "middle", "right"])
})
