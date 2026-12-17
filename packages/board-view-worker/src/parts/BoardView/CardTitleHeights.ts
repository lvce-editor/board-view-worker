import type { BoardHost } from './BoardView.ts'
import type { TrelloBoard } from './Trello.ts'
import { openCardCache, readCardCache, writeCardCache } from './CardCache.ts'

// Keep these metrics in sync with .BoardCardTitle in board.css.
const titleWidth = 218
const titleFont = 'system-ui, Ubuntu, "Droid Sans", sans-serif'
const titleFontSize = 14
const titleLineHeight = 21
const cacheName = 'builtin.board-view.title-heights-v1'
const batchSize = 16
const collapsibleSpace = /[\t\n\r ]+/g
const edgeSpace = /^ | $/g
type GetHeight = (title: string) => number | undefined

interface CardTitleHeights {
  readonly dispose: () => void
  readonly ensure: (title: string) => Promise<void>
  readonly get: () => ReadonlyMap<string, number>
  readonly update: (board: Readonly<TrelloBoard> | undefined) => void
}

const hash = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return new Uint8Array(digest).toHex()
}

const isMeasuredHeight = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value % titleLineHeight === 0

const measureTitle = async (title: string, execute: BoardHost['execute']): Promise<number | undefined> => {
  // The renderer measures a textarea. Match the title's collapsed whitespace.
  const text = title.replaceAll(collapsibleSpace, ' ').replaceAll(edgeSpace, '')
  if (!text) return 0
  try {
    const height = await execute('MeasureTextHeight.measureTextBlockHeight', text, titleFont, titleFontSize, `${titleLineHeight}px`, titleWidth)
    return isMeasuredHeight(height) && height > 0 ? height : undefined
  } catch {
    // Older hosts can leave cards at their natural height.
    return undefined
  }
}

const readCachedHeights = async (
  cache: Readonly<Cache> | undefined,
  key: string | undefined,
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  try {
    const response = await readCardCache(cache, key)
    return (await response?.json()) as Readonly<Record<string, unknown>> | undefined
  } catch {
    return undefined
  }
}

const fillHeights = async (
  boardId: string,
  titles: readonly string[],
  getHeight: GetHeight,
  execute: BoardHost['execute'],
  signal: Readonly<AbortSignal>,
): Promise<Readonly<ReadonlyMap<string, number>>> => {
  const cache = await openCardCache(cacheName)
  const cacheKey =
    cache &&
    `https://board-title-heights.invalid/${await hash(
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- navigator is missing in some Node.js test environments
      JSON.stringify([boardId, globalThis.navigator?.userAgent, titleWidth, titleFont, titleFontSize, titleLineHeight]),
    )}`
  const cached = await readCachedHeights(cache, cacheKey)
  const heights = new Map<string, number>()
  const updated = new Map<string, number>()
  let cacheMiss = false
  for (let index = 0; index < titles.length && !signal.aborted; index += batchSize) {
    await Promise.all(
      titles.slice(index, index + batchSize).map(async (title) => {
        const key = cache && (await hash(title))
        const saved = key && cached?.[key]
        const height = getHeight(title) ?? (isMeasuredHeight(saved) ? saved : await measureTitle(title, execute))
        if (height === undefined) return
        heights.set(title, height)
        if (!key) {
          return
        }

        updated.set(key, height)
        if (height !== saved) cacheMiss = true
      }),
    )
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cacheMiss is set by the async callbacks awaited above; TypeScript keeps the initial narrowing
  if (cacheMiss && cacheKey && !signal.aborted) {
    await writeCardCache(cache, cacheKey, Response.json(Object.fromEntries(updated)))
  }
  return heights
}

export const createCardTitleHeights = (execute: BoardHost['execute'], notify: () => Promise<void>): CardTitleHeights => {
  let previousCards: TrelloBoard['cards'] | undefined
  let heights: ReadonlyMap<string, number> = new Map()
  let controller: AbortController | undefined
  return {
    dispose(): void {
      controller?.abort()
    },
    async ensure(title): Promise<void> {
      if (heights.has(title)) return
      const height = await measureTitle(title, execute)
      if (height !== undefined) heights = new Map(heights).set(title, height)
    },
    get: () => heights,
    update(board): void {
      const cards = board?.cards
      if (cards === previousCards) return
      previousCards = cards
      controller?.abort()
      const titles = new Set(cards?.map(({ name }) => name))
      heights = new Map(heights.entries().filter(([title]: readonly [string, number]) => titles.has(title)))
      if (!board || titles.size === heights.size) return

      const previous = heights
      const request = new AbortController()
      controller = request
      void fillHeights(board.id, titles.values().toArray(), (title) => previous.get(title), execute, request.signal)
        .then(async (measured) => {
          if (request.signal.aborted || measured.size === previous.size) return
          heights = new Map([...heights, ...measured])
          await notify()
        })
        .catch(() => {
          // Height measurement is optional for rendering the board.
        })
    },
  }
}
