import { signal } from "@preact/signals"
import type { JSX } from "preact"
import Sortable, { type SortableEvent } from "sortablejs"
import { Link, Route, Router, Switch } from "wouter"
import { mergeAnimatedImages, moveItem, type OutputFormat } from "./merge.ts"

type ConItem = {
  id: string
  file: File
  name: string
  url: string
}

type MergeResult = {
  file: File
  format: OutputFormat
  url: string
  width: number
  height: number
  frameCount: number
}

const outputFormats: OutputFormat[] = ["gif", "mp4", "webm", "webp", "png"]
const videoFormats = new Set<OutputFormat>(["mp4", "webm"])

const items = signal<ConItem[]>([])
const result = signal<MergeResult | null>(null)
const error = signal("")
const isBusy = signal(false)
const outputFormat = signal<OutputFormat>("gif")

let mergeToken = 0
let sortable: Sortable | null = null
let sortableNode: HTMLElement | null = null

const isImageFile = (file: File) =>
  file.type.startsWith("image/") || /\.(gif|webp|png|jpe?g)$/i.test(file.name)

const revokeResult = () => {
  if (result.value) URL.revokeObjectURL(result.value.url)
  result.value = null
}

const makeItem = (file: File): ConItem => ({
  id: crypto.randomUUID(),
  file,
  name: file.name || "image",
  url: URL.createObjectURL(file),
})

const mergeCurrentItems = async () => {
  const currentToken = ++mergeToken
  const currentItems = items.value
  const currentFormat = outputFormat.value

  if (currentItems.length < 2) {
    revokeResult()
    return
  }

  isBusy.value = true
  error.value = ""

  try {
    const merged = await mergeAnimatedImages(
      currentItems.map((item) => item.file),
      { format: currentFormat },
    )
    const url = URL.createObjectURL(merged.file)

    if (currentToken !== mergeToken) {
      URL.revokeObjectURL(url)
      return
    }

    revokeResult()
    result.value = { ...merged, url }
  } catch (caught) {
    if (currentToken === mergeToken) {
      revokeResult()
      error.value =
        caught instanceof Error ? caught.message : "합치기에 실패했습니다."
    }
  } finally {
    if (currentToken === mergeToken) isBusy.value = false
  }
}

const afterItemsChanged = () => {
  if (items.value.length < 2) {
    mergeToken += 1
    isBusy.value = false
    error.value = ""
    revokeResult()
    return
  }

  void mergeCurrentItems()
}

const addFiles = (files: File[]) => {
  const imageFiles = files.filter(isImageFile)
  if (imageFiles.length === 0) return

  items.value = [...items.value, ...imageFiles.map(makeItem)]
  afterItemsChanged()
}

const removeItem = (id: string) => {
  const item = items.value.find((candidate) => candidate.id === id)
  if (item) URL.revokeObjectURL(item.url)
  items.value = items.value.filter((candidate) => candidate.id !== id)
  afterItemsChanged()
}

const removeItemById = (id: string) => () => removeItem(id)

const setOutputFormat = (format: OutputFormat) => () => {
  outputFormat.value = format
  afterItemsChanged()
}

const filesFromClipboard = (items: DataTransferItemList) =>
  [...items]
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)

const handleFileInput = (event: JSX.TargetedEvent<HTMLInputElement, Event>) => {
  addFiles([...(event.currentTarget.files ?? [])])
  event.currentTarget.value = ""
}

const handleDrag = (event: JSX.TargetedDragEvent<HTMLElement>) => {
  event.preventDefault()
}

const handleDrop = (event: JSX.TargetedDragEvent<HTMLElement>) => {
  event.preventDefault()
  addFiles([...(event.dataTransfer?.files ?? [])])
}

const handlePaste = (event: JSX.TargetedClipboardEvent<HTMLElement>) => {
  const files = event.clipboardData
    ? filesFromClipboard(event.clipboardData.items)
    : []
  if (files.length === 0) return

  event.preventDefault()
  addFiles(files)
}

const bindSortable = (node: HTMLDivElement | null) => {
  if (node === null) {
    sortable?.destroy()
    sortable = null
    sortableNode = null
    return
  }

  if (node === sortableNode) return

  sortable?.destroy()
  sortableNode = node
  sortable = Sortable.create(node, {
    animation: 150,
    direction: "horizontal",
    draggable: ".merge-item",
    filter: ".merge-item__remove,input",
    forceFallback: true,
    ghostClass: "merge-item--ghost",
    ignore: ".merge-item__remove,input",
    onEnd: (event: SortableEvent) => {
      const oldIndex = event.oldDraggableIndex ?? event.oldIndex
      const newIndex = event.newDraggableIndex ?? event.newIndex
      if (
        oldIndex === undefined ||
        newIndex === undefined ||
        oldIndex === newIndex
      )
        return
      items.value = moveItem(items.value, oldIndex, newIndex)
      afterItemsChanged()
    },
  })
}

const MediaPreview = ({ result }: { result: MergeResult }) =>
  videoFormats.has(result.format) ? (
    <video src={result.url} autoplay controls loop muted playsInline />
  ) : (
    <img src={result.url} alt="합친 콘" />
  )

const MergePanel = () => (
  <section
    class="panel merge-panel"
    onDragEnter={handleDrag}
    onDragOver={handleDrag}
    onDrop={handleDrop}
    onPaste={handlePaste}
    tabIndex={0}
  >
    <div class="merge-layout">
      <h2>콘 합치기</h2>

      <div class="merge-strip" ref={bindSortable}>
        {items.value.map((item) => (
          <article class="merge-item" key={item.id} data-id={item.id}>
            <img src={item.url} alt={item.name} draggable={false} />
            <button
              class="merge-item__remove"
              type="button"
              aria-label={`${item.name} 삭제`}
              onClick={removeItemById(item.id)}
            >
              ×
            </button>
          </article>
        ))}
        <label class="merge-slot" aria-label="이미지 추가">
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={handleFileInput}
          />
          +
        </label>
      </div>

      <div class="preview-cell">
        {result.value && <MediaPreview result={result.value} />}
      </div>

      <div class="format-switch" role="group" aria-label="출력 형식">
        {outputFormats.map((format) => (
          <button
            type="button"
            class={outputFormat.value === format ? "is-active" : ""}
            onClick={setOutputFormat(format)}
          >
            {format}
          </button>
        ))}
      </div>

      <div class="download-row">
        {result.value && (
          <a href={result.value.url} download={result.value.file.name}>
            다운로드
          </a>
        )}
      </div>
    </div>

    {error.value && <p class="error">{error.value}</p>}

    {isBusy.value && <div class="busy" aria-label="합치는 중" />}
  </section>
)

const EmptyPanel = ({ index }: { index: number }) => (
  <section class="panel panel--empty" aria-label={`빈 패널 ${index}`} />
)

const Dashboard = () => (
  <main class="app-shell">
    <div class="panel-grid">
      <Link href="/merge" className="panel tool-card">
        <h2>콘 합치기</h2>
      </Link>
      {[1, 2, 3, 4, 5].map((index) => (
        <EmptyPanel key={index} index={index} />
      ))}
    </div>
  </main>
)

const MergePage = () => (
  <main class="app-shell">
    <nav class="page-nav">
      <Link href="/">←</Link>
    </nav>
    <MergePanel />
  </main>
)

export const App = () => (
  <Router>
    <Switch>
      <Route path="/merge" component={MergePage} />
      <Route path="/" component={Dashboard} />
      <Route component={Dashboard} />
    </Switch>
  </Router>
)
