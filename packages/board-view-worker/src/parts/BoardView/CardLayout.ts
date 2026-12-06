import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import type * as Dom from '../VirtualDom/VirtualDom.ts'
import type { TrelloCard } from './Trello.ts'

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

const renderSpacer = (height: number): Dom.Node => [
  {
    childCount: 0,
    className: 'BoardCardsSpacer',
    // The scroll window's spacers must match the measured card heights.
    // eslint-disable-next-line virtual-dom/no-inline-style
    style: `height:${height}px`,
    type: VirtualDomElements.Div,
  },
]

// Cards are identified by name rather than by DOM position: focus stays on the
// list (aria-activedescendant) and list listeners read the target card's name,
// so a flat window can reuse card nodes while scrolling.
export const renderCardWindow = (
  list: Readonly<CardList>,
  viewport: CardViewport | undefined,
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
  return [
    renderSpacer(offsets[first]),
    ...list.cards
      .slice(first, last)
      .map(({ card, titleHeight }) => renderCard(card, titleHeight)),
    renderSpacer(total - offsets[last]),
  ]
}

// Short lists are not virtualized, but their measured offsets still let the
// worker reveal the active card, which does not receive DOM focus itself.
const getMeasuredOffsets = (
  list: Readonly<CardList>,
  viewport: CardViewport,
): readonly number[] | undefined =>
  viewport.height > 0 && viewport.width >= minMeasuredClientWidth
    ? list.offsets
    : undefined

export const getCardScrollTop = (
  list: Readonly<CardList>,
  viewport: CardViewport,
  cardId: string,
): number | undefined => {
  const offsets = getMeasuredOffsets(list, viewport)
  const index = list.indices.get(cardId)
  if (!offsets || index === undefined) return undefined
  const { height, scrollTop } = viewport
  const start = offsets[index]
  const end = offsets[index + 1]
  const target = Math.min(start, Math.max(end - height, scrollTop))
  return target === scrollTop ? undefined : target
}

export const getFirstVisibleCardId = (
  list: Readonly<CardList>,
  viewport: CardViewport | undefined,
): string | undefined => {
  const { cards } = list
  if (cards.length === 0) return undefined
  const offsets = viewport && getMeasuredOffsets(list, viewport)
  if (!offsets || !viewport) return cards[0].card.id
  const { scrollTop } = viewport
  let index = lowerBound(offsets, scrollTop)
  if (index > 0 && (index >= offsets.length || offsets[index] > scrollTop))
    index--
  return cards[Math.min(index, cards.length - 1)].card.id
}

export const getNavigatedCardId = (
  list: Readonly<CardList>,
  activeCardId: string | undefined,
  key: string,
): string | undefined => {
  const { cards, indices } = list
  if (cards.length === 0) return undefined
  const index =
    activeCardId === undefined ? undefined : indices.get(activeCardId)
  const lastIndex = cards.length - 1
  switch (key) {
    case 'ArrowDown':
      return cards[index === undefined ? 0 : Math.min(lastIndex, index + 1)]
        .card.id
    case 'ArrowUp':
      return cards[index === undefined ? 0 : Math.max(0, index - 1)].card.id
    case 'End':
      return cards[lastIndex].card.id
    case 'Home':
      return cards[0].card.id
    default:
      return undefined
  }
}
