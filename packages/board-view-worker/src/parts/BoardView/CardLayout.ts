import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import type { TrelloCard } from './Trello.ts'
import * as Dom from '../VirtualDom/VirtualDom.ts'

const minVirtualCards = 9
const minMeasuredClientWidth = 268 // 244px container plus 24px inline padding.
const cardGap = 10

export interface CardViewport {
  readonly height: number
  readonly scrollTop: number
  readonly width: number
}

interface CardRow {
  readonly card: Readonly<TrelloCard>
  readonly titleHeight: number | undefined
}

export interface CardList {
  readonly cards: readonly CardRow[]
  readonly indices: Readonly<ReadonlyMap<string, number>>
  readonly offsets: readonly number[] | undefined
}

type RenderCard = (
  card: Readonly<TrelloCard>,
  titleHeight: number | undefined,
) => Dom.Node

// Keep these box metrics in sync with board.css.
export const getCardHeight = (
  card: Readonly<TrelloCard>,
  titleHeight: number,
): number => {
  const coverHeight = card.coverImage ? 142 : 0
  const labelCount = card.labels?.length ?? 0
  const labelHeight = labelCount ? 4 + Math.ceil(labelCount / 5) * 12 : 0
  const badgeHeight = card.commentCount || card.attachmentCount ? 28 : 0
  return 2 + 24 + coverHeight + labelHeight + titleHeight + badgeHeight
}

const indexList = (cards: readonly CardRow[]): CardList => {
  const indices = new Map<string, number>()
  const offsets = [0]
  let offset = 0
  for (const [index, { card, titleHeight }] of cards.entries()) {
    indices.set(card.id, index)
    if (titleHeight === undefined) {
      continue
    }

    offset += getCardHeight(card, titleHeight) + cardGap
    offsets.push(offset)
  }
  return {
    cards,
    indices,
    offsets: offsets.length === cards.length + 1 ? offsets : undefined,
  }
}

export const indexCardLists = (
  cards: readonly Readonly<TrelloCard>[] | undefined,
  heights: Readonly<ReadonlyMap<string, number>>,
): ReadonlyMap<string, CardList> => {
  const grouped = Map.groupBy(cards ?? [], (card) => card.idList)
  return new Map(
    grouped
      .entries()
      .map(([id, list]: readonly [string, readonly Readonly<TrelloCard>[]]) => [
        id,
        indexList(
          list.map((card) => ({ card, titleHeight: heights.get(card.name) })),
        ),
      ]),
  )
}

export const canVirtualize = ({ cards }: Readonly<CardList>): boolean =>
  cards.length >= minVirtualCards

const getOffsets = (
  list: Readonly<CardList>,
  viewport: CardViewport | undefined,
): readonly number[] | undefined =>
  viewport &&
  viewport.height > 0 &&
  viewport.width >= minMeasuredClientWidth &&
  canVirtualize(list)
    ? list.offsets
    : undefined

const lowerBound = (offsets: readonly number[], position: number): number => {
  let start = 0
  let end = offsets.length
  while (start < end) {
    const middle = Math.floor((start + end) / 2)
    if (offsets[middle] < position) start = middle + 1
    else end = middle
  }
  return start
}

// Keep each rendered card in the same position in the DOM tree while scrolling.
// The renderer patches children by position, so moving a button to another
// slot would transfer focus or drag state to a different card.
const renderRange = (
  list: Readonly<CardList>,
  offsets: readonly number[],
  first: number,
  last: number,
  pinned: readonly number[],
  renderCard: RenderCard,
  start: number,
  end: number,
): Dom.Node => {
  const limit = Math.min(end, list.cards.length)
  if (
    (limit <= first || start >= last) &&
    pinned.every((index) => index < start || index >= limit)
  )
    return [
      {
        childCount: 0,
        // The scroll window's spacer must match the measured card heights.
        // eslint-disable-next-line virtual-dom/no-inline-style
        style: `height:${offsets[limit] - offsets[Math.min(start, limit)]}px`,
        type: VirtualDomElements.Div,
      },
    ]
  if (end - start === 1) {
    const { card, titleHeight } = list.cards[start]
    return renderCard(card, titleHeight)
  }
  const middle = (start + end) / 2
  return Dom.div('BoardCardsRange', [
    renderRange(list, offsets, first, last, pinned, renderCard, start, middle),
    renderRange(list, offsets, first, last, pinned, renderCard, middle, end),
  ])
}

export const renderCardWindow = (
  list: Readonly<CardList>,
  viewport: CardViewport | undefined,
  focusedCardId: string | undefined,
  draggedCardId: string | undefined,
  renderCard: RenderCard,
): readonly Dom.Node[] => {
  const offsets = getOffsets(list, viewport)
  if (!offsets || !viewport)
    return list.cards.map(({ card, titleHeight }) =>
      renderCard(card, titleHeight),
    )

  const { height, scrollTop } = viewport
  const total = offsets.at(-1)!
  const top = Math.min(scrollTop, Math.max(0, total - height))
  const first = Math.max(0, lowerBound(offsets, top) - 2)
  const last = Math.min(
    list.cards.length,
    lowerBound(offsets, top + height) + 1,
  )
  const pinned = [focusedCardId, draggedCardId]
    .map((id) => (id === undefined ? undefined : list.indices.get(id)))
    .filter((index) => index !== undefined)
  const end = 2 ** Math.ceil(Math.log2(list.cards.length))
  return [renderRange(list, offsets, first, last, pinned, renderCard, 0, end)]
}

export const getCardScrollTop = (
  list: Readonly<CardList>,
  viewport: CardViewport,
  cardId: string,
): number | undefined => {
  const offsets = getOffsets(list, viewport)
  const index = list.indices.get(cardId)
  if (!offsets || index === undefined) return undefined
  const { height, scrollTop } = viewport
  const start = offsets[index]
  const end = offsets[index + 1]
  const target = Math.min(start, Math.max(end - height, scrollTop))
  return target === scrollTop ? undefined : target
}
