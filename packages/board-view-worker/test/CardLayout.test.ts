import { expect, test } from '@jest/globals'
import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import type { TrelloCard } from '../src/parts/BoardView/Trello.ts'
import type * as Dom from '../src/parts/VirtualDom/VirtualDom.ts'
import {
  getCardHeight,
  getCardScrollTop,
  getFirstVisibleCardId,
  getNavigatedCardId,
  indexCardLists,
  renderCardWindow,
} from '../src/parts/BoardView/CardLayout.ts'

const titleHeight = 21
const cards: readonly TrelloCard[] = Array.from({ length: 100 }, (_, i) => ({
  desc: '',
  id: `card-${i}`,
  idList: 'list',
  name: `Card ${i}`,
  pos: i,
}))
// Each card is 47px tall plus its 10px gap.
const step = getCardHeight(cards[0], titleHeight) + 10
const heights = new Map(cards.map((card) => [card.name, titleHeight]))
const list = indexCardLists(cards, heights).get('list')!
const renderCard = (card: Readonly<TrelloCard>): Dom.Node => [
  {
    childCount: 0,
    name: `board-card:${card.id}`,
    type: VirtualDomElements.A,
  },
]

test('renders a flat window with one spacer above and one below the cards', () => {
  const viewport = { height: 5 * step, scrollTop: 40 * step, width: 300 }
  const nodes = renderCardWindow(list, viewport, renderCard)
  // Every child is a single node: no nested range wrappers.
  expect(nodes.every((node) => node.length === 1)).toBe(true)
  const [top, ...rest] = nodes.map(([node]) => node)
  const bottom = rest.pop()!
  expect(top).toMatchObject({ childCount: 0, className: 'BoardCardsSpacer' })
  expect(bottom).toMatchObject({ childCount: 0, className: 'BoardCardsSpacer' })
  expect(rest.map((node) => node.name)).toEqual(
    Array.from({ length: 8 }, (_, i) => `board-card:card-${38 + i}`),
  )
  expect(top.style).toBe(`height:${38 * step}px`)
  expect(bottom.style).toBe(`height:${(100 - 46) * step}px`)
})

test('scrolling moves cards between the spacers', () => {
  const viewport = { height: 5 * step, scrollTop: 0, width: 300 }
  const atTop = renderCardWindow(list, viewport, renderCard)
  expect(atTop[0][0].style).toBe('height:0px')
  expect(atTop[1][0].name).toBe('board-card:card-0')
  const atEnd = renderCardWindow(
    list,
    { ...viewport, scrollTop: 100 * step },
    renderCard,
  )
  expect(atEnd.at(-1)![0].style).toBe('height:0px')
  expect(atEnd.at(-2)![0].name).toBe('board-card:card-99')
})

test('renders every card without a measured viewport', () => {
  const nodes = renderCardWindow(list, undefined, renderCard)
  expect(nodes).toHaveLength(100)
})

test('navigates cards with arrow, Home and End keys', () => {
  expect(getNavigatedCardId(list, undefined, 'ArrowDown')).toBe('card-0')
  expect(getNavigatedCardId(list, 'card-5', 'ArrowDown')).toBe('card-6')
  expect(getNavigatedCardId(list, 'card-99', 'ArrowDown')).toBe('card-99')
  expect(getNavigatedCardId(list, 'card-5', 'ArrowUp')).toBe('card-4')
  expect(getNavigatedCardId(list, 'card-0', 'ArrowUp')).toBe('card-0')
  expect(getNavigatedCardId(list, 'card-5', 'Home')).toBe('card-0')
  expect(getNavigatedCardId(list, 'card-5', 'End')).toBe('card-99')
  expect(getNavigatedCardId(list, 'card-5', 'Tab')).toBeUndefined()
})

test('activates the first visible card when the list receives focus', () => {
  const viewport = { height: 5 * step, scrollTop: 0, width: 300 }
  expect(getFirstVisibleCardId(list, viewport)).toBe('card-0')
  expect(
    getFirstVisibleCardId(list, { ...viewport, scrollTop: 10 * step }),
  ).toBe('card-10')
  expect(
    getFirstVisibleCardId(list, { ...viewport, scrollTop: 10 * step + 5 }),
  ).toBe('card-10')
  expect(
    getFirstVisibleCardId(list, { ...viewport, scrollTop: 10 * step - 5 }),
  ).toBe('card-9')
  expect(getFirstVisibleCardId(list, undefined)).toBe('card-0')
})

test('reveals an active card in short lists that are not virtualized', () => {
  const short = indexCardLists(cards.slice(0, 5), heights).get('list')!
  const viewport = { height: 2 * step, scrollTop: 0, width: 300 }
  expect(getCardScrollTop(short, viewport, 'card-0')).toBeUndefined()
  expect(getCardScrollTop(short, viewport, 'card-4')).toBe(3 * step)
})
