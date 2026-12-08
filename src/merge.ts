import * as gifencModule from "gifenc"
import {
  BufferTarget,
  canEncodeVideo,
  CanvasSource,
  Output,
  type VideoCodec,
  WebMOutputFormat,
} from "mediabunny"

export type OutputFormat = "gif" | "mp4" | "webm" | "webp" | "png"

type GifPalette = number[][]

type GifEncoder = {
  writeFrame: (
    index: Uint8Array,
    width: number,
    height: number,
    options: { palette: GifPalette; delay: number; repeat?: number },
  ) => void
  finish: () => void
  bytes: () => Uint8Array
}

type Gifenc = {
  GIFEncoder: () => GifEncoder
  quantize: (
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: { format?: "rgb565" | "rgb444" | "rgba4444" },
  ) => GifPalette
  applyPalette: (
    rgba: Uint8Array | Uint8ClampedArray,
    palette: GifPalette,
    format?: "rgb565" | "rgb444" | "rgba4444",
  ) => Uint8Array
}

type GifencModule = Partial<Gifenc> & { default?: Partial<Gifenc> }

type DecodedFrame = {
  image: VideoFrame
  durationMs: number
}

type DecodedImage = {
  width: number
  height: number
  frames: DecodedFrame[]
}

type MergeContext = {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  images: DecodedImage[]
  scaledWidths: number[]
  width: number
  height: number
  timeline: TimelineFrame[]
}

export type TimelineFrame = {
  startMs: number
  durationMs: number
}

const gifenc = (gifencModule as GifencModule).GIFEncoder
  ? (gifencModule as Gifenc)
  : ((gifencModule as GifencModule).default as Gifenc)
const { GIFEncoder, applyPalette, quantize } = gifenc

const extensionByFormat: Record<OutputFormat, string> = {
  gif: "gif",
  mp4: "mp4",
  webm: "webm",
  webp: "webp",
  png: "png",
}

const mimeTypeByFormat: Record<OutputFormat, string> = {
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm;codecs=vp9",
  webp: "image/webp",
  png: "image/png",
}

const webmCodecCandidates: VideoCodec[] = ["vp9", "vp8"]

export const timelineToVideoFrameTimes = (timeline: TimelineFrame[]) =>
  timeline.map(({ startMs, durationMs }) => ({
    timestampUs: Math.round(startMs * 1000),
    durationUs: Math.round(durationMs * 1000),
  }))

const videoBitrate = ({ width, height }: MergeContext) =>
  Math.max(250_000, Math.min(8_000_000, width * height * 12))

export const normalizeFrameDurationMs = (
  durationMs: number | null | undefined,
) => Math.max(20, Math.round(durationMs ?? 100))

const totalDurationMs = (durations: number[]) =>
  durations.reduce(
    (sum, duration) => sum + normalizeFrameDurationMs(duration),
    0,
  )

export const buildFrameTimeline = (
  durationLists: number[][],
): TimelineFrame[] => {
  const lists = durationLists
    .filter((durations) => durations.length > 0)
    .map((durations) => durations.map(normalizeFrameDurationMs))

  if (lists.length === 0) return []

  const totalMs = Math.max(...lists.map(totalDurationMs))
  const boundaries = new Set([0, totalMs])

  lists
    .filter((durations) => durations.length > 1)
    .forEach((durations) => {
      const loopMs = totalDurationMs(durations)

      for (let loopStartMs = 0; loopStartMs < totalMs; loopStartMs += loopMs) {
        durations.reduce((elapsedMs, durationMs) => {
          const boundaryMs = loopStartMs + elapsedMs + durationMs
          if (boundaryMs > 0 && boundaryMs < totalMs) boundaries.add(boundaryMs)
          return elapsedMs + durationMs
        }, 0)
      }
    })

  const sorted = [...boundaries].sort((a, b) => a - b)

  return sorted.slice(0, -1).map((startMs, index) => ({
    startMs,
    durationMs: sorted[index + 1] - startMs,
  }))
}

export const findFrameIndexAtTime = (durations: number[], timeMs: number) => {
  if (durations.length <= 1) return 0

  const normalized = durations.map(normalizeFrameDurationMs)
  const loopMs = totalDurationMs(normalized)
  const loopedMs = ((timeMs % loopMs) + loopMs) % loopMs

  let elapsedMs = 0
  const index = normalized.findIndex((durationMs) => {
    elapsedMs += durationMs
    return loopedMs < elapsedMs
  })

  return Math.max(0, index)
}

export const moveItem = <T>(
  items: readonly T[],
  oldIndex: number,
  newIndex: number,
) => {
  if (
    oldIndex === newIndex ||
    oldIndex < 0 ||
    newIndex < 0 ||
    oldIndex >= items.length ||
    newIndex >= items.length
  )
    return [...items]

  const next = [...items]
  const [item] = next.splice(oldIndex, 1)
  next.splice(newIndex, 0, item)
  return next
}

const fileType = (file: File) => {
  if (file.type.startsWith("image/")) return file.type

  const extension = file.name.split(".").pop()?.toLowerCase()
  if (extension === "gif") return "image/gif"
  if (extension === "webp") return "image/webp"
  if (extension === "png") return "image/png"
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg"

  return file.type
}

const decodeImage = async (file: File): Promise<DecodedImage> => {
  if (typeof ImageDecoder === "undefined") {
    throw new Error("ImageDecoder를 지원하는 브라우저가 필요합니다.")
  }

  const decoder = new ImageDecoder({
    data: await file.arrayBuffer(),
    type: fileType(file),
  })
  const frames: DecodedFrame[] = []

  try {
    await decoder.tracks.ready
    const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 1
    const maxFrameCount =
      Number.isFinite(frameCount) && frameCount > 0 ? frameCount : 300

    for (let frameIndex = 0; frameIndex < maxFrameCount; frameIndex += 1) {
      try {
        const { image } = await decoder.decode({ frameIndex })
        frames.push({
          image,
          durationMs: normalizeFrameDurationMs(
            image.duration === null ? null : image.duration / 1000,
          ),
        })
      } catch (caught) {
        if (frames.length > 0) break
        throw caught
      }
    }
  } finally {
    decoder.close()
  }

  const [firstFrame] = frames
  if (!firstFrame) throw new Error(`${file.name} 파일을 읽을 수 없습니다.`)

  return {
    width: firstFrame.image.displayWidth,
    height: firstFrame.image.displayHeight,
    frames,
  }
}

const closeDecodedImages = (images: DecodedImage[]) =>
  images
    .flatMap((image) => image.frames)
    .forEach((frame) => frame.image.close())

const drawMergedFrame = ({
  canvas,
  context,
  images,
  scaledWidths,
  height,
  startMs,
}: {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  images: DecodedImage[]
  scaledWidths: number[]
  height: number
  startMs: number
}) => {
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = "high"

  images.reduce((x, image, imageIndex) => {
    const frameIndex = findFrameIndexAtTime(
      image.frames.map((frame) => frame.durationMs),
      startMs,
    )
    context.drawImage(
      image.frames[frameIndex].image,
      x,
      0,
      scaledWidths[imageIndex],
      height,
    )
    return x + scaledWidths[imageIndex]
  }, 0)

  return context.getImageData(0, 0, canvas.width, canvas.height).data
}

const createMergeContext = async (files: File[]): Promise<MergeContext> => {
  const images = await Promise.all(files.map(decodeImage))
  const height = Math.max(1, Math.min(...images.map((image) => image.height)))
  const scaledWidths = images.map((image) =>
    Math.max(1, Math.round(image.width * (height / image.height))),
  )
  const width = scaledWidths.reduce((sum, scaledWidth) => sum + scaledWidth, 0)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) {
    closeDecodedImages(images)
    throw new Error("캔버스를 만들 수 없습니다.")
  }

  return {
    canvas,
    context,
    images,
    scaledWidths,
    width,
    height,
    timeline: buildFrameTimeline(
      images.map((image) => image.frames.map((frame) => frame.durationMs)),
    ),
  }
}

const createFile = (data: BlobPart[], format: OutputFormat, type: string) =>
  new File(data, `merged-con.${extensionByFormat[format]}`, { type })

const canvasBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("출력 파일을 만들 수 없습니다.")),
      type,
    ),
  )

const encodeGif = (merge: MergeContext) => {
  const gif = GIFEncoder()

  merge.timeline.forEach((frame) => {
    const rgba = drawMergedFrame({ ...merge, startMs: frame.startMs })
    const palette = quantize(rgba, 256, { format: "rgb565" })
    const index = applyPalette(rgba, palette, "rgb565")
    gif.writeFrame(index, merge.width, merge.height, {
      palette,
      delay: frame.durationMs,
      repeat: 0,
    })
  })

  gif.finish()

  const bytes = gif.bytes()
  const output = new Uint8Array(bytes.length)
  output.set(bytes)
  return createFile([output.buffer as ArrayBuffer], "gif", mimeTypeByFormat.gif)
}

const wait = (durationMs: number) =>
  new Promise((resolve) => setTimeout(resolve, durationMs))

const supportedVideoType = (format: "mp4" | "webm") => {
  const preferred = mimeTypeByFormat[format]
  if (MediaRecorder.isTypeSupported(preferred)) return preferred
  if (format === "mp4" && MediaRecorder.isTypeSupported("video/mp4")) {
    return "video/mp4"
  }
  if (format === "webm" && MediaRecorder.isTypeSupported("video/webm")) {
    return "video/webm"
  }
  throw new Error(`${format} 출력을 지원하지 않는 브라우저입니다.`)
}

const createWebCodecsWebmConfig = async (merge: MergeContext) => {
  if (typeof VideoEncoder === "undefined") return null

  for (const codec of webmCodecCandidates) {
    const supported = await canEncodeVideo(codec, {
      width: merge.width,
      height: merge.height,
      bitrate: videoBitrate(merge),
      latencyMode: "quality",
      hardwareAcceleration: "prefer-hardware",
    })
    if (supported) return { codec, bitrate: videoBitrate(merge) }
  }

  return null
}

const encodeWebmWithWebCodecs = async (merge: MergeContext) => {
  const supported = await createWebCodecsWebmConfig(merge)
  if (!supported) throw new Error("WebCodecs WebM 인코딩을 지원하지 않습니다.")

  const target = new BufferTarget()
  const output = new Output({
    format: new WebMOutputFormat(),
    target,
  })
  const source = new CanvasSource(merge.canvas, {
    codec: supported.codec,
    bitrate: supported.bitrate,
    keyFrameInterval: 2,
    latencyMode: "quality",
    hardwareAcceleration: "prefer-hardware",
  })
  output.addVideoTrack(source)
  await output.start()

  for (const [index, time] of timelineToVideoFrameTimes(
    merge.timeline,
  ).entries()) {
    drawMergedFrame({ ...merge, startMs: merge.timeline[index].startMs })
    await source.add(
      time.timestampUs / 1_000_000,
      time.durationUs / 1_000_000,
      {
        keyFrame: index === 0,
      },
    )
  }

  source.close()
  const mimeType = await output.getMimeType()
  await output.finalize()
  if (!target.buffer) throw new Error("WebM 출력 파일을 만들 수 없습니다.")

  return createFile([target.buffer], "webm", mimeType)
}

const ffmpegFrameName = (index: number) =>
  `frame-${index.toString().padStart(5, "0")}.png`

const blobBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

const writeFfmpegFrames = async (
  ffmpeg: InstanceType<typeof import("@ffmpeg/ffmpeg").FFmpeg>,
  merge: MergeContext,
) => {
  const frameNames: string[] = []

  for (const frame of merge.timeline) {
    const index = frameNames.length
    const name = ffmpegFrameName(index)
    drawMergedFrame({ ...merge, startMs: frame.startMs })
    await ffmpeg.writeFile(
      name,
      await blobBytes(await canvasBlob(merge.canvas, "image/png")),
    )
    frameNames.push(name)
  }

  const concat = merge.timeline.flatMap((frame, index) => [
    `file '${frameNames[index]}'`,
    `duration ${frame.durationMs / 1000}`,
  ])
  concat.push(`file '${frameNames.at(-1) ?? frameNames[0]}'`)
  await ffmpeg.writeFile("frames.txt", concat.join("\n"))

  return frameNames
}

const encodeWebmWithFfmpeg = async (merge: MergeContext) => {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg")
  const ffmpeg = new FFmpeg()
  const outputPath = "merged-con.webm"

  try {
    await ffmpeg.load()
    const frameNames = await writeFfmpegFrames(ffmpeg, merge)
    const code = await ffmpeg.exec([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "frames.txt",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-pix_fmt",
      "yuv420p",
      "-deadline",
      "realtime",
      "-cpu-used",
      "6",
      "-b:v",
      "0",
      "-crf",
      "36",
      outputPath,
    ])
    if (code !== 0) throw new Error("ffmpeg.wasm WebM 출력에 실패했습니다.")

    const data = await ffmpeg.readFile(outputPath)
    if (typeof data === "string") {
      throw new Error("ffmpeg.wasm WebM 출력에 실패했습니다.")
    }

    await Promise.all([
      ...frameNames.map((name) => ffmpeg.deleteFile(name)),
      ffmpeg.deleteFile("frames.txt"),
      ffmpeg.deleteFile(outputPath),
    ])

    return createFile(
      [data.buffer as ArrayBuffer],
      "webm",
      mimeTypeByFormat.webm,
    )
  } finally {
    ffmpeg.terminate()
  }
}

const encodeWebm = async (merge: MergeContext) => {
  try {
    return await encodeWebmWithWebCodecs(merge)
  } catch {
    return await encodeWebmWithFfmpeg(merge)
  }
}

const encodeRealtimeVideo = async (
  merge: MergeContext,
  format: "mp4" | "webm",
) => {
  const mimeType = supportedVideoType(format)
  const stream = merge.canvas.captureStream(60)
  const chunks: Blob[] = []
  const recorder = new MediaRecorder(stream, { mimeType })
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve()
    recorder.onerror = () => reject(new Error("비디오 출력에 실패했습니다."))
  })

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }

  recorder.start()

  for (const frame of merge.timeline) {
    drawMergedFrame({ ...merge, startMs: frame.startMs })
    await wait(frame.durationMs)
  }

  recorder.stop()
  await stopped
  stream.getTracks().forEach((track) => track.stop())

  return createFile([new Blob(chunks, { type: mimeType })], format, mimeType)
}

const encodeStill = async (merge: MergeContext, format: "png" | "webp") => {
  drawMergedFrame({ ...merge, startMs: 0 })
  const blob = await canvasBlob(merge.canvas, mimeTypeByFormat[format])
  return createFile([blob], format, mimeTypeByFormat[format])
}

export const mergeAnimatedImages = async (
  files: File[],
  options: { format?: OutputFormat } = {},
) => {
  if (files.length < 2) throw new Error("이미지 2개 이상이 필요합니다.")
  if (files.some((file) => !fileType(file).startsWith("image/"))) {
    throw new Error("이미지만 합칠 수 있습니다.")
  }

  const format = options.format ?? "gif"
  const merge = await createMergeContext(files)

  try {
    const file =
      format === "gif"
        ? encodeGif(merge)
        : format === "webm"
          ? await encodeWebm(merge)
          : format === "mp4"
            ? await encodeRealtimeVideo(merge, format)
            : await encodeStill(merge, format)

    return {
      file,
      width: merge.width,
      height: merge.height,
      frameCount:
        format === "png" || format === "webp" ? 1 : merge.timeline.length,
      format,
    }
  } finally {
    closeDecodedImages(merge.images)
  }
}
