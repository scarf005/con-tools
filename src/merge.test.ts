import { test } from "vite-plus/test"
import { assertEquals } from "@std/assert/equals"
import {
  buildFrameTimeline,
  findFrameIndexAtTime,
  moveItem,
  timelineToVideoFrameTimes,
} from "./merge.ts"

test("buildFrameTimeline syncs split animated images by frame boundaries", () => {
  assertEquals(
    buildFrameTimeline([
      [100, 100],
      [50, 150],
    ]),
    [
      { startMs: 0, durationMs: 50 },
      { startMs: 50, durationMs: 50 },
      { startMs: 100, durationMs: 100 },
    ],
  )
})

test("findFrameIndexAtTime loops animation frames", () => {
  assertEquals(findFrameIndexAtTime([40, 60], 0), 0)
  assertEquals(findFrameIndexAtTime([40, 60], 45), 1)
  assertEquals(findFrameIndexAtTime([40, 60], 100), 0)
  assertEquals(findFrameIndexAtTime([40, 60], 145), 1)
})

test("timelineToVideoFrameTimes converts frame timing to microseconds", () => {
  assertEquals(
    timelineToVideoFrameTimes([
      { startMs: 0, durationMs: 50 },
      { startMs: 50, durationMs: 150 },
    ]),
    [
      { timestampUs: 0, durationUs: 50_000 },
      { timestampUs: 50_000, durationUs: 150_000 },
    ],
  )
})

test("moveItem reorders without mutating original list", () => {
  const items = ["left", "middle", "right"]

  assertEquals(moveItem(items, 0, 2), ["middle", "right", "left"])
  assertEquals(items, ["left", "middle", "right"])
})
