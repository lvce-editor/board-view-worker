// cspell:words AQID

import type { ViewContext, VirtualDomViewInstance } from '@lvce-editor/api'
import { expect, jest, test } from '@jest/globals'
import type { CardDetailHost } from '../src/parts/CardDetail/CardDetailProtocol.ts'
import { createSession } from '../src/parts/BoardView/BoardSession.ts'
import {
  createInstance as createBoardInstance,
  type BoardHost,
} from '../src/parts/BoardView/BoardView.ts'
import { indexCardLists } from '../src/parts/BoardView/CardLayout.ts'
import { renderDescriptionMarkdown } from '../src/parts/BoardView/DescriptionMarkdown.ts'
import { render } from '../src/parts/BoardView/Render.ts'
import { TrelloError, type TrelloBoard } from '../src/parts/BoardView/Trello.ts'
import { maxTrelloTextLength } from '../src/parts/BoardView/TrelloLimits.ts'
import { createCardDetail } from '../src/parts/CardDetail/CardDetail.ts'

const createInstance = (
  context: ViewContext,
  host: BoardHost,
): ReturnType<typeof createBoardInstance> =>
  createBoardInstance(context, host, createCardDetail)

const board: TrelloBoard = {
  cards: [
    {
      desc: 'Details',
      id: 'one',
      idList: 'todo',
      labels: [
        { color: 'yellow', id: 'yellow', name: 'In progress' },
        { color: 'red', id: 'red', name: 'Urgent' },
      ],
      name: 'A task',
      pos: 1,
    },
  ],
  id: 'board',
  lists: [
    { id: 'todo', name: 'Todo', pos: 1 },
    { id: 'empty', name: 'Empty', pos: 2 },
  ],
  name: 'Work',
}
const createHost = (): BoardHost => ({
  addAttachment: jest.fn<BoardHost['addAttachment']>(),
  addComment: jest.fn<BoardHost['addComment']>(),
  archiveCard: jest.fn<BoardHost['archiveCard']>().mockResolvedValue(undefined),
  authorize: jest
    .fn<BoardHost['authorize']>()
    .mockResolvedValue(
      'https://backend.test/auth/trello/connect?ticket=one-use',
    ),
  boards: jest
    .fn<BoardHost['boards']>()
    .mockResolvedValue([{ id: '5k8NLHLh', name: 'Work' }]),
  cachedBoard: jest.fn<BoardHost['cachedBoard']>().mockResolvedValue(undefined),
  cachedBoards: jest
    .fn<BoardHost['cachedBoards']>()
    .mockResolvedValue(undefined),
  createCard: jest.fn<BoardHost['createCard']>().mockResolvedValue({
    desc: '',
    id: 'new',
    idList: 'todo',
    name: 'New task',
    pos: 2,
  }),
  createFavicon: jest
    .fn<BoardHost['createFavicon']>()
    .mockResolvedValue('data:image/svg+xml,photo'),
  execute: jest.fn<BoardHost['execute']>().mockResolvedValue(undefined),
  load: jest.fn<BoardHost['load']>().mockResolvedValue(board),
  loadAttachmentImage: jest.fn<BoardHost['loadAttachmentImage']>(),
  loadCard: jest.fn<BoardHost['loadCard']>().mockImplementation(async (id) => ({
    activities: [],
    attachments: [],
    desc: id === 'new' ? '' : 'Details',
  })),
  loadDescriptionImages: async (markdown) => markdown,
  moveCard: jest.fn<BoardHost['moveCard']>().mockResolvedValue(undefined),
  read: jest.fn<BoardHost['read']>().mockResolvedValue([]),
  renderDescriptionMarkdown: jest
    .fn<BoardHost['renderDescriptionMarkdown']>()
    .mockImplementation(async (text) => renderDescriptionMarkdown(text)),
  revoke: jest.fn<BoardHost['revoke']>().mockResolvedValue(undefined),
  search: jest.fn<BoardHost['search']>().mockResolvedValue([]),
  session: createSession(),
  status: jest
    .fn<BoardHost['status']>()
    .mockResolvedValue({ configured: true, connected: true }),
  updateCard: jest
    .fn<BoardHost['updateCard']>()
    .mockImplementation(async (id, name, desc) => ({
      desc,
      id,
      idList: 'todo',
      name,
      pos: 1,
    })),
  write: jest.fn<BoardHost['write']>().mockResolvedValue(undefined),
  writeClipboardText: jest
    .fn<BoardHost['writeClipboardText']>()
    .mockResolvedValue(undefined),
})

const coverImage = {
  attachmentId: 'attachment',
  expiresAt: 900_000,
  grant: 'grant',
  url: 'https://backend.test/auth/trello/covers/image/nonce.tag.ticket',
}
const withCover = (
  image: NonNullable<TrelloBoard['cards'][number]['coverImage']>,
): TrelloBoard => ({
  ...board,
  cards: board.cards.map((card) => ({ ...card, coverImage: image })),
})

const createContext = (): ViewContext => ({
  requestRerender: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
  showContextMenu: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
  uid: 1,
  viewId: 'chat2.views.board',
})
const activeCardOne = /"id":"BoardCardActive","name":"board-card:one"/u
const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('keeps cover URLs stable across board polls and renews them before expiry', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'], now: 0 })
  const host = createHost()
  const id = '5k8NLHLh'
  const initial = { ...coverImage, expiresAt: 85_000 }
  const renewed = { ...coverImage, url: coverImage.url + '-renewed' }
  host.session.set(id, { board: withCover(initial) })
  jest.mocked(host.load).mockResolvedValue(withCover(renewed))
  const view = await createInstance(createContext(), host)
  try {
    await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
    await flush()
    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)?.board.cards[0]?.coverImage).toBe(initial)
    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)?.board.cards[0]?.coverImage).toBe(renewed)
    jest
      .mocked(host.load)
      .mockResolvedValue({ ...board, coverConnectionRequired: true })
    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)?.board.cards[0]?.coverImage).toBeUndefined()
    expect(JSON.stringify(await view.render())).toContain(
      'Connect Trello images',
    )
  } finally {
    view.dispose?.()
    jest.useRealTimers()
  }
})

test('polls the open board, recovers from failure and discards a response after disposal', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] })
  const host = createHost()
  const context = createContext()
  const id = '5k8NLHLh'
  const updated = {
    ...board,
    cards: [
      {
        ...board.cards[0],
        coverImage,
        idList: 'empty',
        name: 'External edit',
      },
    ],
  }
  const pending = Promise.withResolvers<TrelloBoard>()
  jest
    .mocked(host.load)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(updated)
    .mockReturnValueOnce(pending.promise)
  jest.mocked(host.read).mockResolvedValue([id])
  host.session.set(id, { board })
  const view = await createInstance(context, host)
  try {
    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)?.board).toBe(board)
    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)?.board.cards[0]).toEqual(updated.cards[0])
    expect(JSON.stringify(await view.render())).toContain('External edit')
    await jest.advanceTimersByTimeAsync(15_000)
    const signal = jest.mocked(host.load).mock.lastCall?.[1]
    view.dispose?.()
    expect(signal?.aborted).toBe(true)
    pending.resolve(board)
    await jest.advanceTimersByTimeAsync(30_000)
    expect(host.session.get(id)?.board.cards[0]).toEqual(updated.cards[0])
    expect(host.load).toHaveBeenCalledTimes(3)
  } finally {
    jest.useRealTimers()
  }
})

test('keeps the cached frame on identical data and clears it when access is denied', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] })
  const context = createContext()
  const host = createHost()
  const id = '5k8NLHLh'
  const pending = Promise.withResolvers<TrelloBoard>()
  jest
    .mocked(host.execute)
    .mockImplementation(async (command) =>
      command === 'Layout.getHref'
        ? `https://example.com/boards/#${id}`
        : undefined,
    )
  jest.mocked(host.cachedBoard).mockResolvedValue(board)
  jest
    .mocked(host.load)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(
      new TrelloError({
        code: 'TRELLO_ACCESS_DENIED',
        message: 'Trello denied access.',
      }),
    )
  const view = await createInstance(context, host)
  try {
    await flush()
    expect(host.session.get(id)?.board).toBe(board)
    expect(host.load).toHaveBeenCalledTimes(1)
    const renders = jest.mocked(context.requestRerender).mock.calls.length
    pending.resolve(structuredClone(board))
    await flush()
    expect(context.requestRerender).toHaveBeenCalledTimes(renders)
    expect(host.session.get(id)?.board).toBe(board)

    await jest.advanceTimersByTimeAsync(15_000)
    expect(host.session.get(id)).toBeUndefined()
    expect(JSON.stringify(await view.render())).toContain(
      'Trello denied access.',
    )
  } finally {
    view.dispose?.()
    jest.useRealTimers()
  }
})

const boardTile = async (
  view: VirtualDomViewInstance,
  id: string,
): Promise<unknown> => {
  const dom = await view.render()
  return dom.find((node) => node.name === `board-select:${id}`)
}

test('shows setup, renders empty lists and saves only board IDs', async () => {
  const host = createHost()
  jest
    .mocked(host.status)
    .mockResolvedValueOnce({ configured: true, connected: false })
  const context = createContext()
  const view = await createInstance(context, host)
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Connect Trello')
  expect(JSON.stringify(await view.render())).not.toContain('BoardViewTrello')
  expect(JSON.stringify(await view.render())).not.toContain('Trello API key')
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Trello board')
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('BoardViewTrello')
  expect(dom).toContain('A task')
  expect(dom).toContain('BoardCardLabel-yellow')
  expect(dom).toContain('BoardCardLabel-red')
  expect(dom).toContain('In progress')
  expect(dom).toContain('Urgent')
  expect(dom).not.toContain('No cards')
  expect(dom).toContain('Add a card to Empty')
  expect(dom).toContain('list-actions:todo')
  expect(dom).toContain('list-actions:empty')
  expect(dom).toContain('List actions for Todo')
  expect(dom).toContain('List actions for Empty')
  expect(dom).toContain('"title":"List actions"')
  expect(host.execute).toHaveBeenCalledWith('WindowTitle.set', 'Work')
  expect(host.write).toHaveBeenCalledWith('chat2.connectedBoardIds', [
    '5k8NLHLh',
  ])
  expect(host.write).toHaveBeenCalledWith('chat2.connectedBoardNames', {
    '5k8NLHLh': 'Work',
  })
  await view.handleEvent?.({ name: 'board-change', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain('BoardViewTrello')
  expect(JSON.stringify(await view.render())).toContain('Connect Trello')
  expect(host.execute).toHaveBeenLastCalledWith('WindowTitle.set', 'Boards')
  expect(JSON.stringify(await view.render())).not.toContain('Trello API key')
  expect(JSON.stringify(view.saveState?.())).not.toContain('private')
  expect(dom).not.toContain('private')
  expect(context.requestRerender).toHaveBeenCalled()
  view.dispose?.()
  await flush()
  expect(host.execute).toHaveBeenLastCalledWith(
    'WindowTitle.set',
    'Lvce Editor',
  )
})

test('searches connected boards by name and opens the selected result', async () => {
  const host = createHost()
  jest.mocked(host.boards).mockResolvedValue([
    { id: '5k8NLHLh', name: 'Lvce Editor' },
    { id: '12345678', name: 'Personal Tasks' },
  ])
  jest
    .mocked(host.search)
    .mockImplementation(async (query) =>
      query === 'missing'
        ? []
        : [{ id: '12345678', kind: 'board', name: 'Personal Tasks' }],
    )
  const view = await createInstance(createContext(), host)
  await flush()
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'missing',
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'No boards or cards found',
  )
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'personal',
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('Personal Tasks')
  expect(dom).toContain('BoardSearchResult')
  expect(dom).not.toContain('Lvce Editor')
  await view.handleEvent?.({ name: 'board-search', type: 'input', value: '' })
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardSearchResults',
  )
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'personal',
  })
  await view.handleEvent?.({ name: 'board-search', type: 'blur' })
  expect(JSON.stringify(await view.render())).toContain('BoardSearchResults')
  await view.handleEvent?.({ name: 'board-select:12345678', type: 'click' })
  await flush()
  expect(host.load).toHaveBeenCalledWith('12345678', expect.any(AbortSignal))
  expect(JSON.stringify(await view.render())).toContain('BoardViewTrello')
  view.dispose?.()
})

test('keeps board actions in an accessible, keyboard-dismissible overflow menu', async () => {
  const host = createHost()
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  host.session.set('5k8NLHLh', { board })
  const view = await createInstance(createContext(), host)

  const closed = JSON.stringify(await view.render())
  expect(closed).toContain('More board options')
  expect(closed).not.toContain('board-chat')
  expect(closed).not.toContain('board-ide')
  expect(closed).not.toContain('Refresh board')

  await view.handleEvent?.({ name: 'board-options', type: 'click' })
  const open = JSON.stringify(await view.render())
  expect(open).toContain('Board options')
  expect(open).toContain('Refresh board')
  expect(open).toContain('Connect another board')
  expect(open).toContain('Forget board')
  expect(open).toContain('Disconnect Trello')
  expect(open).toContain('"ariaExpanded":true')

  view.handleDialogKeyDown('Escape')
  expect(JSON.stringify(await view.render())).not.toContain('Refresh board')

  await view.handleEvent?.({ name: 'board-options', type: 'click' })
  await view.handleEvent?.({ name: 'board-refresh', type: 'click' })
  await flush()
  expect(host.load).toHaveBeenCalledWith('5k8NLHLh', expect.any(AbortSignal))
  expect(JSON.stringify(await view.render())).not.toContain('Refresh board')
  view.dispose?.()
})

test('matches remembered short IDs with board summaries after reload', async () => {
  const host = createHost()
  const fullId = '677af2a97a77d55c7ffd7bd9'
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh', fullId])
  jest.mocked(host.boards).mockResolvedValue([
    {
      backgroundColor: '#ff58b0',
      backgroundGradient: 'linear-gradient(135deg, #a82be0, #ff58b0)',
      fullId,
      id: '5k8NLHLh',
      name: 'Lvce Editor',
    },
  ])
  const view = await createInstance(createContext(), host)
  await flush()
  const beforeOpen = JSON.stringify(await view.render())
  expect(beforeOpen).toContain('Lvce Editor')
  expect(beforeOpen).toContain('linear-gradient(135deg, #a82be0, #ff58b0)')
  expect(beforeOpen).not.toContain('Remembered boards')
  expect(host.write).toHaveBeenCalledWith('chat2.connectedBoardNames', {
    '5k8NLHLh': 'Lvce Editor',
    [fullId]: 'Lvce Editor',
  })
  await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
  await flush()
  expect(host.load).toHaveBeenCalledWith('5k8NLHLh', expect.any(AbortSignal))
  view.dispose?.()
})

test('searches Trello cards remotely and opens the owning board and card', async () => {
  const host = createHost()
  const cardId = '507f1f77bcf86cd799439011'
  jest.mocked(host.search).mockResolvedValue([
    {
      boardId: '12345678',
      boardName: 'Personal',
      id: cardId,
      kind: 'card',
      listName: 'Next up',
      name: 'Chat task',
    },
  ])
  jest.mocked(host.load).mockResolvedValue({
    ...board,
    cards: [{ ...board.cards[0], id: cardId, name: 'Chat task' }],
    id: '12345678',
    name: 'Personal',
  })
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'chat',
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  await flush()
  const results = JSON.stringify(await view.render())
  expect(results).toContain('Chat task')
  expect(results).toContain('Personal · Next up')
  await view.handleEvent?.({ name: 'board-search', type: 'blur' })
  await view.handleEvent?.({
    name: `board-search-card:${cardId}`,
    type: 'click',
  })
  await flush()
  expect(host.load).toHaveBeenCalledWith('12345678', expect.any(AbortSignal))
  expect(host.loadCard).toHaveBeenCalledWith(
    cardId,
    expect.any(AbortSignal),
    expect.any(Function),
  )
  expect(JSON.stringify(await view.render())).toContain('BoardDialogOverlay')
  view.dispose?.()
})

test('ignores late search results after blur and preserves the query', async () => {
  const host = createHost()
  let resolveSearch:
    | ((results: Awaited<ReturnType<BoardHost['search']>>) => void)
    | undefined
  jest
    .mocked(host.search)
    .mockImplementation(
      () => new Promise((resolve) => (resolveSearch = resolve)),
    )
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({ name: 'board-search', type: 'click' })
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'chat',
  })
  await new Promise((resolve) => setTimeout(resolve, 275))
  expect(host.search).toHaveBeenCalledTimes(1)
  await view.handleEvent?.({ name: 'board-search', type: 'blur' })
  await new Promise((resolve) => setTimeout(resolve, 1))
  expect(JSON.stringify(await view.render())).toContain('BoardSearchResults')
  expect(JSON.stringify(await view.render())).toContain('"value":"chat"')
  resolveSearch?.([{ id: '12345678', kind: 'board', name: 'Chat Board' }])
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain('Chat Board')
  await view.handleEvent?.({
    name: 'board-search',
    type: 'input',
    value: 'chats',
  })
  await new Promise((resolve) => setTimeout(resolve, 275))
  expect(host.search).toHaveBeenCalledTimes(2)
  view.dispose?.()
})

test('renders each selected board background and clears it when switching boards', async () => {
  const host = createHost()
  jest.mocked(host.load).mockImplementation(async (id) => ({
    ...board,
    backgroundColor: id === '5k8NLHLh' ? '#ff58b0' : '#9b42c8',
    backgroundGradient:
      id === '5k8NLHLh'
        ? 'linear-gradient(135deg, #a82be0, #ff58b0)'
        : 'linear-gradient(135deg, #5b2ca0, #9b42c8)',
    id,
  }))
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'linear-gradient(135deg, #a82be0, #ff58b0)',
  )
  await view.handleEvent?.({ name: 'board-change', type: 'click' })
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '12345678',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('linear-gradient(135deg, #5b2ca0, #9b42c8)')
  expect(dom).not.toContain('linear-gradient(135deg, #a82be0, #ff58b0)')
  view.dispose?.()
})

test('stale completion and disposed requests cannot replace current state', async () => {
  const host = createHost()
  const first = Promise.withResolvers<TrelloBoard>()
  const second = Promise.withResolvers<TrelloBoard>()
  jest
    .mocked(host.load)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const context = createContext()
  const view = await createInstance(context, host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '11111111',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '22222222',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  second.resolve({ ...board, name: 'Current' })
  await flush()
  first.resolve({ ...board, name: 'Stale' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Current')
  expect(JSON.stringify(await view.render())).not.toContain('Stale')
  expect(jest.mocked(host.write).mock.calls).toEqual([
    ['chat2.connectedBoardIds', ['22222222']],
    ['chat2.connectedBoardNames', { '22222222': 'Current' }],
  ])
  expect(jest.mocked(host.load).mock.calls[0]?.[1].aborted).toBe(true)
  const pending = Promise.withResolvers<TrelloBoard>()
  jest.mocked(host.load).mockReturnValueOnce(pending.promise)
  await view.handleEvent?.({ name: 'board-refresh', type: 'click' })
  view.dispose?.()
  const notifications = jest.mocked(context.requestRerender).mock.calls.length
  pending.resolve({ ...board, name: 'Disposed' })
  await flush()
  expect(jest.mocked(context.requestRerender).mock.calls).toHaveLength(
    notifications,
  )
})

test('refreshing a renamed board updates the window title', async () => {
  const host = createHost()
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  host.session.set('5k8NLHLh', { board })
  const view = await createInstance(createContext(), host)
  jest
    .mocked(host.load)
    .mockResolvedValueOnce({ ...board, name: 'Renamed board' })
  await view.handleEvent?.({ name: 'board-refresh', type: 'click' })
  await flush()
  expect(host.execute).toHaveBeenLastCalledWith(
    'WindowTitle.set',
    'Renamed board',
  )
})

test('shows readable failure and recovers on retry', async () => {
  const host = createHost()
  jest.mocked(host.load).mockRejectedValueOnce(
    new TrelloError({
      code: 'TRELLO_SERVER_ERROR',
      message: 'Try again shortly.',
    }),
  )
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('TRELLO_SERVER_ERROR')
  await view.handleEvent?.({ name: 'board-retry', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('A task')
  expect(JSON.stringify(await view.render())).not.toContain(
    'TRELLO_SERVER_ERROR',
  )
})

test('restores remembered IDs, never credentials, and disconnects', async () => {
  const host = createHost()
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  jest
    .mocked(host.status)
    .mockResolvedValueOnce({ configured: true, connected: false })
  const view = await createInstance(createContext(), host)
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Connect Trello')
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('5k8NLHLh')
  expect(host.load).not.toHaveBeenCalled()
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-disconnect', type: 'click' })
  expect(host.write).toHaveBeenCalledWith('chat2.connectedBoardIds', [])
  expect(host.write).toHaveBeenLastCalledWith('chat2.connectedBoardNames', {})
  expect(JSON.stringify(await view.render())).toContain('Connect Trello')
})

test('groups cards without dropping empty columns', () => {
  const coveredBoard: TrelloBoard = {
    ...board,
    cards: [
      ...board.cards,
      {
        coverImage,
        desc: '',
        id: 'covered',
        idList: 'todo',
        name: 'Covered task',
        pos: 2,
      },
    ],
  }
  const { dom } = render(
    {
      accountConnected: true,
      board: coveredBoard,
      boardId: '5k8NLHLh',
      boards: [],
      connectedIds: [],
      connectedNames: {},
      error: undefined,
      loading: false,
      providerSelected: false,
    },
    undefined,
    indexCardLists(coveredBoard.cards, new Map()),
    new Map(),
    undefined,
    0,
  )
  expect(dom.filter((node) => node.className === 'BoardColumn')).toHaveLength(2)
  expect(
    dom.filter((node) => String(node.className).includes('BoardCardButton')),
  ).toHaveLength(2)
  expect(JSON.stringify(dom)).toContain('BoardCardCover')
  expect(JSON.stringify(dom)).toContain(coverImage.url)
  expect(JSON.stringify(dom)).toContain('A task')
  const readColumnText = (className: string): readonly (string | undefined)[] =>
    dom.flatMap((node, index) =>
      node.className === className ? [dom[index + 1].text] : [],
    )
  expect(readColumnText('BoardColumnTitle')).toEqual(['Todo', 'Empty'])
  expect(readColumnText('BoardColumnCount')).toEqual(['2', '0'])
})

test('saves a title on blur and updates the board after Trello confirms', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  const previousFocusContext = view.getContext?.() || {}
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  expect(
    view.renderFocus?.(previousFocusContext, view.getContext?.() || {}),
  ).toBe('[role="dialog"]')
  expect(JSON.stringify(await view.render())).toContain('BoardDialogOverlay')
  expect(JSON.stringify(await view.render())).not.toContain('"autoFocus":true')
  expect(JSON.stringify(await view.render())).toContain('Details')
  expect(JSON.stringify(await view.render())).not.toContain('edit-card-desc')
  await view.handleEvent?.({ name: 'board-description-edit', type: 'click' })
  expect(JSON.stringify(await view.render())).toContain('edit-card-desc')
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: 'Renamed',
  })
  await view.handleEvent?.({
    name: 'edit-card-desc',
    type: 'input',
    value: 'New details',
  })
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  await flush()
  expect(host.updateCard).toHaveBeenCalledWith(
    'one',
    'Renamed',
    'New details',
    expect.anything(),
  )
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('Renamed')
  expect(dom).toContain('BoardDialogOverlay')
  expect(host.session.get('5k8NLHLh')?.board.cards[0]).toMatchObject({
    desc: 'New details',
    name: 'Renamed',
  })
})

test('saves description changes when returning to the preview', async () => {
  const host = createHost()
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: '  ',
  })
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  expect(host.updateCard).not.toHaveBeenCalled()

  await view.handleEvent?.({ name: 'board-description-edit', type: 'click' })
  await view.handleEvent?.({
    name: 'edit-card-desc',
    type: 'input',
    value: 'Revised description',
  })
  await view.handleEvent?.({ name: 'board-description-edit', type: 'click' })
  await flush()
  expect(host.updateCard).toHaveBeenCalledWith(
    'one',
    'A task',
    'Revised description',
    expect.any(AbortSignal),
  )
  expect(JSON.stringify(await view.render())).toContain('Revised description')
  await view.handleEvent?.({ name: 'board-card-cancel', type: 'click' })
  expect(host.updateCard).toHaveBeenCalledTimes(1)
})

test('retains the draft after a failed card save and lets users retry or cancel', async () => {
  const host = createHost()
  jest.mocked(host.updateCard).mockRejectedValueOnce(
    new TrelloError({
      code: 'TRELLO_ACCESS_DENIED',
      message: 'Reconnect Trello and allow board editing.',
    }),
  )
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: 'Draft title',
  })
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  await flush()
  const failedDom = JSON.stringify(await view.render())
  expect(failedDom).toContain('Draft title')
  expect(failedDom).toContain('Reconnect Trello and allow board editing.')
  expect(failedDom).toContain('BoardDialogOverlay')
  expect(host.session.get('5k8NLHLh')?.board.cards[0]?.name).toBe('A task')
  await view.handleEvent?.({ name: 'board-card-cancel', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  const oldFocusContext = view.getContext?.() || {}
  view.handleDialogKeyDown('Escape')
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )
  // Focus returns to the card's list, which points at the closed card.
  expect(view.renderFocus?.(oldFocusContext, view.getContext?.() || {})).toBe(
    '[data-list="todo"]',
  )
  const restoredDom = JSON.stringify(await view.render())
  expect(restoredDom).toContain('"ariaActivedescendant":"BoardCardActive"')
  expect(restoredDom).toMatch(activeCardOne)
})

type DomNode = Readonly<Record<string, unknown>>
const renderNodes = async (
  view: Readonly<VirtualDomViewInstance>,
): Promise<readonly DomNode[]> => view.render()

test('keeps focus on the card list and moves the active card with the keyboard', async () => {
  const host = createHost()
  jest.mocked(host.load).mockResolvedValue({
    ...board,
    cards: [
      ...board.cards,
      { desc: '', id: 'two', idList: 'todo', name: 'Second', pos: 2 },
      { desc: '', id: 'three', idList: 'todo', name: 'Third', pos: 3 },
    ],
  })
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  const getActive = async (): Promise<unknown> => {
    const dom = await renderNodes(view)
    const list = dom.find((node) => node['data-list'] === 'todo')
    const active = dom.filter((node) => node.id === 'BoardCardActive')
    expect(active.length).toBeLessThanOrEqual(1)
    expect(list?.ariaActivedescendant).toBe(
      active.length > 0 ? 'BoardCardActive' : undefined,
    )
    return active[0]?.name
  }
  const nodes = await renderNodes(view)
  const list = nodes.find((node) => node['data-list'] === 'todo')
  expect(list).toMatchObject({ role: 'listbox', tabIndex: 0 })
  expect(await getActive()).toBeUndefined()
  view.handleBoardCardsFocus('todo')
  expect(await getActive()).toBe('board-card:one')
  view.handleBoardCardsKeyDown('todo', 'ArrowDown')
  view.handleBoardCardsKeyDown('todo', 'ArrowDown')
  view.handleBoardCardsKeyDown('todo', 'ArrowDown')
  expect(await getActive()).toBe('board-card:three')
  view.handleBoardCardsKeyDown('todo', 'Home')
  expect(await getActive()).toBe('board-card:one')
  view.handleBoardCardsKeyDown('todo', 'End')
  view.handleBoardCardsKeyDown('todo', 'ArrowUp')
  expect(await getActive()).toBe('board-card:two')
  // Pointer presses on a card make it the active card of its list.
  view.handleCardPointerDown('board-card:three', 2, true)
  expect(await getActive()).toBe('board-card:three')
  view.handleBoardCardsKeyDown('todo', 'Enter')
  await flush()
  expect(host.loadCard).toHaveBeenCalledWith(
    'three',
    expect.anything(),
    expect.anything(),
  )
  expect(JSON.stringify(await view.render())).toContain('BoardDialogOverlay')
  // The empty list is not a focus target.
  const finalNodes = await renderNodes(view)
  const empty = finalNodes.find((node) => node['data-list'] === 'empty')
  expect(empty?.tabIndex).toBeUndefined()
})

test('a new card press ends a drag whose dragend was lost', async () => {
  const view = await createInstance(createContext(), createHost())
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  view.handleBoardDragStart('board-card:one')
  expect(JSON.stringify(await view.render())).toContain('BoardCardDragging')
  view.handleCardPointerDown('board-card:one', 0, true)
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain('BoardCardDragging')
})

test('moves one card into an empty list and keeps the saved board in session', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()

  view.handleBoardDragStart('board-card:one')
  view.handleBoardDragOver('board-list:empty')
  expect(JSON.stringify(await view.render())).toContain('BoardCardsDropTarget')
  view.handleBoardDrop('board-list:empty')
  await flush()

  expect(host.moveCard).toHaveBeenCalledWith('one', 'empty', expect.anything())
  const moved = await view.render()
  expect(JSON.stringify(moved)).not.toContain('BoardCardsDropTarget')
  expect(JSON.stringify(moved)).toContain('board-card:one')
  expect(host.session.get('5k8NLHLh')?.board.cards[0]?.idList).toBe('empty')
  view.dispose?.()
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  const reloaded = await createInstance(createContext(), host)
  expect(JSON.stringify(await reloaded.render())).toContain('A task')
})

test('same-list and cancelled drops do not persist a move', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()

  view.handleBoardDragStart('board-card:one')
  view.handleBoardDrop('board-list:todo')
  view.handleBoardDragStart('board-card:one')
  view.handleBoardDragOver('board-list:empty')
  view.handleBoardDragEnd()

  expect(host.moveCard).not.toHaveBeenCalled()
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardCardsDropTarget',
  )
})

test('failed moves restore the original list and show recoverable feedback', async () => {
  const host = createHost()
  jest.mocked(host.moveCard).mockRejectedValue(new Error('network failure'))
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()

  view.handleBoardDragStart('board-card:one')
  view.handleBoardDrop('board-list:empty')
  await flush()

  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('TRELLO_MOVE_FAILED')
  expect(dom).toContain('Add a card to Empty')
  expect(host.session.get('5k8NLHLh')?.board.cards[0]?.idList).toBe('todo')
})

test('keeps connected boards across layout changes without saving credentials', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: 'https://trello.com/b/5k8NLHLh/work',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  view.dispose?.()
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  const restored = await createInstance(createContext(), host)
  expect(JSON.stringify(await restored.render())).toContain('A task')
  await restored.handleEvent?.({ name: 'board-refresh', type: 'click' })
  await flush()
  expect(host.load).toHaveBeenLastCalledWith('5k8NLHLh', expect.anything())
  await restored.handleEvent?.({ name: 'board-disconnect', type: 'click' })
  expect(host.write).toHaveBeenCalledWith('chat2.connectedBoardIds', [])
  expect(host.write).toHaveBeenLastCalledWith('chat2.connectedBoardNames', {})
  expect(host.session.get('5k8NLHLh')).toBeUndefined()
})

test('offers browser authorization and cancels polling when the view is disposed', async () => {
  const host = createHost()
  jest
    .mocked(host.status)
    .mockResolvedValue({ configured: true, connected: false })
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Authorize Trello')
  const setupDom = await view.render()
  expect(setupDom.some((node) => node.name === 'board-id')).toBe(false)
  await view.handleEvent?.({ name: 'board-authorize', type: 'click' })
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('Continue to Trello')
  expect(dom).toContain('Waiting for Trello authorization')
  expect(JSON.stringify(view.saveState?.())).not.toContain('one-use')
  const signal = jest.mocked(host.authorize).mock.calls[0][0]
  view.dispose?.()
  expect(signal.aborted).toBe(true)
  await flush()
})

test('disconnects the Trello account and clears all cached boards', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-disconnect-account', type: 'click' })
  await flush()
  expect(host.revoke).toHaveBeenCalledTimes(1)
  expect(host.session.get('5k8NLHLh')).toBeUndefined()
  expect(JSON.stringify(await view.render())).toContain('Authorize Trello')
  expect(JSON.stringify(await view.render())).not.toContain('A task')
})

test('an expired Trello connection offers authorization again', async () => {
  const host = createHost()
  jest.mocked(host.load).mockRejectedValue(
    new TrelloError({
      code: 'TRELLO_CONNECTION_REQUIRED',
      message: 'Connect Trello again.',
    }),
  )
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Authorize Trello')
})

test.each([
  ['lvce://-/', 'desktop'],
  ['lvce-oss://-/', 'desktop'],
  ['https://lvce-editor.github.io/board-view-worker/boards/', 'board'],
  ['https://lvce-editor.github.io/lvce-editor/boards/', 'editor'],
  ['https://lvce-editor.github.io/chat-view-2/', undefined],
] as const)(
  'updates automatically after consent from %s',
  async (href, target) => {
    jest.useFakeTimers()
    const host = createHost()
    jest
      .mocked(host.execute)
      .mockImplementation(async (command) =>
        command === 'Layout.getHref' ? href : undefined,
      )
    jest
      .mocked(host.status)
      .mockResolvedValueOnce({ configured: true, connected: false })
      .mockResolvedValueOnce({ configured: true, connected: false })
    const view = await createInstance(createContext(), host)
    try {
      await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
      await jest.advanceTimersByTimeAsync(0)
      await view.handleEvent?.({ name: 'board-authorize', type: 'click' })
      await jest.advanceTimersByTimeAsync(0)
      expect(host.authorize).toHaveBeenCalledWith(expect.anything(), target)
      expect(host.execute).not.toHaveBeenCalledWith('Layout.focusWindow')
      expect(JSON.stringify(await view.render())).toContain(
        'Continue to Trello',
      )
      await jest.advanceTimersByTimeAsync(2000)
      const dom = JSON.stringify(await view.render())
      expect(
        jest
          .mocked(host.execute)
          .mock.calls.flat()
          .filter((command) => command === 'Layout.focusWindow'),
      ).toHaveLength(target === 'desktop' ? 1 : 0)
      expect(dom).toContain('Trello board')
      expect(dom).not.toContain('Continue to Trello')
      expect(dom).not.toContain('Waiting for Trello')
    } finally {
      view.dispose?.()
      jest.useRealTimers()
    }
  },
)

test('opens remembered boards after reload without requesting Trello credentials', async () => {
  const host = createHost()
  jest.mocked(host.boards).mockResolvedValue([])
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(await boardTile(view, '5k8NLHLh')).toMatchObject({
    ariaLabel: 'Open remembered board 5k8NLHLh',
    className: 'BoardTile',
    disabled: false,
  })
  expect(JSON.stringify(await view.render())).toContain('Remembered boards')
  await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('A task')
  expect(host.load).toHaveBeenCalledWith('5k8NLHLh', expect.anything())
})

test('shows saved names for remembered boards when Trello is disconnected', async () => {
  const host = createHost()
  jest.mocked(host.read).mockImplementation(async (key) =>
    key === 'chat2.connectedBoardIds'
      ? ['5k8NLHLh', '22222222']
      : {
          '22222222': null,
          '33333333': 'Forgotten',
          '5k8NLHLh': 'Engineering',
        },
  )
  jest
    .mocked(host.status)
    .mockResolvedValue({ configured: true, connected: false })
  const view = await createInstance(createContext(), host)
  await flush()
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(await boardTile(view, '5k8NLHLh')).toMatchObject({
    ariaLabel: 'Open remembered board Engineering',
    disabled: false,
  })
  expect(await boardTile(view, '22222222')).toMatchObject({
    ariaLabel: 'Open remembered board 22222222',
  })
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('"text":"Engineering"')
  expect(dom).not.toContain('Forgotten')
  expect(host.boards).not.toHaveBeenCalled()
  view.dispose?.()
})

test('discovers named boards and opens a board tile directly', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  const dom = await view.render()
  expect(
    dom.find((node) => node.name === 'board-select:5k8NLHLh'),
  ).toMatchObject({
    ariaLabel: 'Open Work',
    className: 'BoardTile',
    disabled: false,
  })
  expect(JSON.stringify(dom)).toContain('BoardTileGrid')
  expect(host.load).not.toHaveBeenCalled()
  await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
  await flush()
  expect(host.load).toHaveBeenCalledWith('5k8NLHLh', expect.anything())
  expect(JSON.stringify(await view.render())).toContain('A task')
})

test('discovers Trello boards automatically on entry and reload', async () => {
  const host = createHost()

  const firstView = await createInstance(createContext(), host)
  await flush()
  expect(host.status).toHaveBeenCalledTimes(1)
  expect(host.boards).toHaveBeenCalledTimes(1)
  expect(await boardTile(firstView, '5k8NLHLh')).toMatchObject({
    ariaLabel: 'Open Work',
    disabled: false,
  })

  firstView.dispose?.()
  const reloadedView = await createInstance(createContext(), host)
  await flush()
  expect(host.status).toHaveBeenCalledTimes(2)
  expect(host.boards).toHaveBeenCalledTimes(2)
  expect(await boardTile(reloadedView, '5k8NLHLh')).toMatchObject({
    ariaLabel: 'Open Work',
    disabled: false,
  })
  reloadedView.dispose?.()
})

test('keeps a cached board list on a transient error and clears it when Trello disconnects', async () => {
  const host = createHost()
  const pending =
    Promise.withResolvers<Awaited<ReturnType<BoardHost['status']>>>()
  jest
    .mocked(host.cachedBoards)
    .mockResolvedValue([{ id: '11111111', name: 'Cached board' }])
  jest.mocked(host.status).mockReturnValueOnce(pending.promise)
  const view = await createInstance(createContext(), host)
  await flush()
  expect(await boardTile(view, '11111111')).toMatchObject({
    ariaLabel: 'Open Cached board',
    disabled: false,
  })
  pending.reject(new Error('Offline'))
  await flush()
  expect(await boardTile(view, '11111111')).toBeDefined()

  jest
    .mocked(host.status)
    .mockResolvedValue({ configured: true, connected: false })
  await view.handleEvent?.({ name: 'board-check-account', type: 'click' })
  await flush()
  expect(await boardTile(view, '11111111')).toBeUndefined()
  expect(JSON.stringify(await view.render())).toContain('Authorize Trello')
  view.dispose?.()
})

test.each([
  ['a fast load without the loading status', 499, false],
  ['a slow load with the loading status', 500, true],
])('renders %s', async (_name, loadTime, showsStatus) => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] })
  const host = createHost()
  const pendingBoard = Promise.withResolvers<TrelloBoard>()
  jest.mocked(host.load).mockReturnValue(pendingBoard.promise)
  jest.mocked(host.read).mockResolvedValue(['12345678'])
  jest.mocked(host.execute).mockImplementation(async (command) => {
    if (command === 'Layout.getHref')
      return 'https://example.com/board#12345678'
    return undefined
  })
  const context = createContext()
  const view = await createInstance(context, host)
  try {
    expect(JSON.stringify(await view.render())).not.toContain('Loading…')
    jest.mocked(context.requestRerender).mockClear()
    await jest.advanceTimersByTimeAsync(loadTime)
    expect(context.requestRerender).toHaveBeenCalledTimes(showsStatus ? 1 : 0)
    expect(JSON.stringify(await view.render()).includes('Loading…')).toBe(
      showsStatus,
    )
    pendingBoard.resolve(board)
    await flush()
    const loadedDom = JSON.stringify(await view.render())
    expect(loadedDom).toContain('A task')
    expect(loadedDom).not.toContain('Loading…')
    await jest.advanceTimersByTimeAsync(1000)
    expect(JSON.stringify(await view.render())).not.toContain('Loading…')
  } finally {
    view.dispose?.()
    jest.useRealTimers()
  }
})

test('restores the board from its URL hash before saved view state', async () => {
  const host = createHost()
  const pendingBoard = Promise.withResolvers<TrelloBoard>()
  jest.mocked(host.load).mockReturnValue(pendingBoard.promise)
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh', '12345678'])
  jest.mocked(host.execute).mockImplementation(async (command) => {
    if (command === 'Layout.getHref')
      return 'https://example.com/board?workspace=one#12345678'
    return undefined
  })
  const view = await createInstance(
    { ...createContext(), state: { boardId: '5k8NLHLh' } },
    host,
  )
  const pendingDom = JSON.stringify(await view.render())
  expect(pendingDom).not.toContain('Loading…')
  expect(pendingDom).not.toContain('Connect Trello')
  await new Promise((resolve) => setTimeout(resolve, 500))
  const slowDom = JSON.stringify(await view.render())
  expect(slowDom).toContain('Loading…')
  expect(slowDom).not.toContain('Connect Trello')
  pendingBoard.resolve(board)
  await flush()
  expect(host.load).toHaveBeenCalledWith('12345678', expect.any(AbortSignal))
  expect(JSON.stringify(await view.render())).toContain('A task')
  view.dispose?.()
})

test('renders Markdown descriptions safely with images and safe links', async () => {
  const host = createHost()
  jest.mocked(host.loadCard).mockResolvedValue({
    activities: [],
    attachments: [],
    desc: '# Summary\n\n**Bold** and [docs](https://example.com)\n\n![diagram](https://example.com/diagram.png) <script>alert(1)</script> [unsafe](javascript:alert(1))',
  })
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('BoardDescriptionMarkdown')
  expect(dom).toContain('BoardDescriptionImage')
  expect(dom).toContain('https://example.com/diagram.png')
  expect(dom).toContain('https://example.com')
  expect(dom).toContain(' <script>alert(1)</script> ')
  expect(dom).not.toContain('"href":"javascript:')
  view.dispose?.()
})

test('does not start the description worker until a description preview is used', async () => {
  const host = createHost()
  const view = await createInstance(createContext(), host)
  expect(host.renderDescriptionMarkdown).not.toHaveBeenCalled()
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  expect(host.renderDescriptionMarkdown).not.toHaveBeenCalled()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await flush()
  expect(host.renderDescriptionMarkdown).toHaveBeenCalledTimes(1)
  view.dispose?.()
})

test('discards a description result after switching cards', async () => {
  const host = createHost()
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<BoardHost['renderDescriptionMarkdown']>>
    >()
  jest.mocked(host.renderDescriptionMarkdown).mockReturnValue(pending.promise)
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({ name: 'board-card-cancel', type: 'click' })
  pending.resolve(renderDescriptionMarkdown('stale description'))
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain('stale description')
  view.dispose?.()
})

test('recovers when the description worker rejects a conversion', async () => {
  const host = createHost()
  jest
    .mocked(host.renderDescriptionMarkdown)
    .mockRejectedValueOnce(new Error('worker failed'))
    .mockImplementation(async (text) => renderDescriptionMarkdown(text))
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'Unable to render the description preview.',
  )
  await view.handleEvent?.({ name: 'board-description-retry', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'BoardDescriptionMarkdown',
  )
  view.dispose?.()
})

test('selection updates the board URL hash and clearing selection removes it', async () => {
  const host = createHost()
  jest.mocked(host.execute).mockImplementation(async (command) => {
    if (command === 'Layout.getHref')
      return 'https://example.com/board?workspace=one#old'
    return undefined
  })
  const view = await createInstance(createContext(), host)
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
  expect(host.execute).toHaveBeenCalledWith('Layout.setHash', '#5k8NLHLh')
  await view.handleEvent?.({ name: 'board-change', type: 'click' })
  expect(host.execute).toHaveBeenCalledWith('Layout.setHash', '')
  view.dispose?.()
})

test('shows the existing empty state for an automatically discovered empty account', async () => {
  const host = createHost()
  jest.mocked(host.boards).mockResolvedValue([])
  const view = await createInstance(createContext(), host)
  await flush()
  expect(JSON.stringify(await view.render())).toContain('No open boards found')
  expect(host.status).toHaveBeenCalledTimes(1)
  expect(host.boards).toHaveBeenCalledTimes(1)
  view.dispose?.()
})

test('keeps the Trello connection flow for disconnected accounts on entry', async () => {
  const host = createHost()
  jest
    .mocked(host.status)
    .mockResolvedValue({ configured: true, connected: false })
  const view = await createInstance(createContext(), host)
  await flush()
  expect(host.status).toHaveBeenCalledTimes(1)
  expect(host.boards).not.toHaveBeenCalled()
  expect(JSON.stringify(await view.render())).toContain('Connect Trello')
  await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Authorize Trello')
  view.dispose?.()
})

test('empty discovery disables selection and can be refreshed', async () => {
  const host = createHost()
  jest.mocked(host.boards).mockResolvedValueOnce([])
  const view = await createInstance(createContext(), host)
  await flush()
  expect(JSON.stringify(await view.render())).toContain('No open boards found')
  expect(await boardTile(view, '5k8NLHLh')).toBeUndefined()
  await view.handleEvent?.({ name: 'board-check-account', type: 'click' })
  await flush()
  expect(await boardTile(view, '5k8NLHLh')).toMatchObject({
    disabled: false,
  })
})

test('failed discovery retries the board list instead of loading an empty ID', async () => {
  const host = createHost()
  jest.mocked(host.boards).mockRejectedValueOnce(new Error('offline'))
  const view = await createInstance(createContext(), host)
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'Unable to connect Trello',
  )
  await view.handleEvent?.({ name: 'board-check-account', type: 'click' })
  await flush()
  expect(host.boards).toHaveBeenCalledTimes(2)
  expect(host.load).not.toHaveBeenCalled()
  expect(await boardTile(view, '5k8NLHLh')).toMatchObject({
    disabled: false,
  })
})

test.each(['navigate', 'disconnect', 'dispose'])(
  'late discovery cannot restore options after %s',
  async (action) => {
    const host = createHost()
    const pending =
      Promise.withResolvers<readonly { id: string; name: string }[]>()
    jest.mocked(host.boards).mockReturnValueOnce(pending.promise)
    const view = await createInstance(createContext(), host)
    await flush()
    expect(JSON.stringify(await view.render())).not.toContain(
      'Loading your Trello boards',
    )
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(JSON.stringify(await view.render())).toContain(
      'Loading your Trello boards',
    )
    if (action === 'dispose') view.dispose?.()
    else
      await view.handleEvent?.({
        name:
          action === 'navigate'
            ? 'board-providers'
            : 'board-disconnect-account',
        type: 'click',
      })
    await flush()
    pending.resolve([{ id: '11111111', name: 'Stale options' }])
    await flush()
    expect(JSON.stringify(await view.render())).not.toContain('Stale options')
    expect(jest.mocked(host.boards).mock.calls[0][0].aborted).toBe(true)
  },
)

const openBoard = async (
  host: BoardHost,
): Promise<Awaited<ReturnType<typeof createInstance>>> => {
  host.session.set('5k8NLHLh', { board })
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  return createInstance(createContext(), host)
}

test('requests title focus only when opening a valid card composer', async () => {
  const view = await openBoard(createHost())
  let previous = view.getContext?.() || {}
  await view.handleEvent?.({ name: 'board-add:missing', type: 'click' })
  expect(view.renderFocus?.(previous, view.getContext?.() || {})).toBe('')
  for (const list of ['todo', 'empty', 'todo']) {
    await view.handleEvent?.({ name: `board-add:${list}`, type: 'click' })
    const current = view.getContext?.() || {}
    expect(view.renderFocus?.(previous, current)).toBe(
      '[name="board-card-title"]',
    )
    await view.handleEvent?.({
      name: 'board-card-title',
      type: 'input',
      value: 'Draft',
    })
    expect(view.renderFocus?.(current, view.getContext?.() || {})).toBe('')
    previous = current
  }
  await view.handleEvent?.({ name: 'board-cancel-card', type: 'click' })
  expect(view.renderFocus?.(previous, view.getContext?.() || {})).toBe('')
  await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
  expect(view.renderFocus?.(previous, view.getContext?.() || {})).toBe(
    '[name="board-card-title"]',
  )
})

test('adds a card to its list, prevents duplicate submissions and updates the cached board', async () => {
  const host = createHost()
  const pending =
    Promise.withResolvers<Awaited<ReturnType<BoardHost['createCard']>>>()
  jest.mocked(host.createCard).mockReturnValue(pending.promise)
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  expect(host.createCard).not.toHaveBeenCalled()
  await view.handleEvent?.({
    name: 'board-card-title',
    type: 'input',
    value: ' New task ',
  })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  expect(host.createCard).toHaveBeenCalledTimes(1)
  expect(host.createCard).toHaveBeenCalledWith(
    'todo',
    'New task',
    expect.any(AbortSignal),
  )
  expect(JSON.stringify(await view.render())).toContain('Adding…')
  pending.resolve({
    desc: '',
    id: 'new',
    idList: 'todo',
    name: 'New task',
    pos: 2,
  })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('New task')
  expect(JSON.stringify(await view.render())).not.toContain('BoardCardComposer')
  expect(host.session.get('5k8NLHLh')?.board.cards).toHaveLength(2)
  expect(JSON.stringify(view.saveState?.())).not.toContain('New task')
})

test('dismisses a blurred card composer without interrupting a submit', async () => {
  const host = createHost()
  const pending =
    Promise.withResolvers<Awaited<ReturnType<BoardHost['createCard']>>>()
  jest.mocked(host.createCard).mockReturnValue(pending.promise)
  const view = await openBoard(host)

  await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
  await view.handleEvent?.({ name: 'board-card-title', type: 'blur' })
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain('BoardCardComposer')

  await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
  await view.handleEvent?.({
    name: 'board-card-title',
    type: 'input',
    value: 'Submitted after blur',
  })
  await view.handleEvent?.({ name: 'board-card-title', type: 'blur' })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  await flush()

  expect(host.createCard).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(await view.render())).toContain('Adding…')
  pending.resolve({
    desc: '',
    id: 'new',
    idList: 'todo',
    name: 'Submitted after blur',
    pos: 2,
  })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Submitted after blur')
})

test('retains failed card titles, supports cancel and ignores invalid lists', async () => {
  const host = createHost()
  jest.mocked(host.createCard).mockRejectedValue(
    new TrelloError({
      code: 'TRELLO_WRITE_DENIED',
      message:
        'Trello denied access to add this card. If you have permission to add cards to this board, reconnect Trello and try again. Your title has been kept.',
    }),
  )
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-add:missing', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain('BoardCardComposer')
  await view.handleEvent?.({ name: 'board-add:empty', type: 'click' })
  await view.handleEvent?.({
    name: 'board-card-title',
    type: 'input',
    value: 'Keep this title',
  })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('Keep this title')
  expect(JSON.stringify(await view.render())).toContain(
    'If you have permission to add cards to this board, reconnect Trello and try again.',
  )
  expect(JSON.stringify(await view.render())).toContain(
    'Your title has been kept.',
  )
  await view.handleEvent?.({ name: 'board-cancel-card', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain('Keep this title')
})

test.each(['board-change', 'dispose'])(
  'late card creation after %s cannot change the current board',
  async (action) => {
    const host = createHost()
    const pending =
      Promise.withResolvers<Awaited<ReturnType<BoardHost['createCard']>>>()
    jest.mocked(host.createCard).mockReturnValue(pending.promise)
    const view = await openBoard(host)
    await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
    await view.handleEvent?.({
      name: 'board-card-title',
      type: 'input',
      value: 'Stale card',
    })
    await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
    if (action === 'dispose') view.dispose?.()
    else await view.handleEvent?.({ name: action, type: 'click' })
    expect(jest.mocked(host.createCard).mock.calls[0]?.[2].aborted).toBe(true)
    pending.resolve({
      desc: '',
      id: 'stale',
      idList: 'todo',
      name: 'Stale card',
      pos: 2,
    })
    await flush()
    expect(host.session.get('5k8NLHLh')?.board.cards).toHaveLength(1)
    expect(JSON.stringify(await view.render())).not.toContain('Stale card')
  },
)

test('newly created cards can be edited without losing existing cards', async () => {
  const host = createHost()
  jest.mocked(host.updateCard).mockResolvedValue({
    desc: '',
    id: 'new',
    idList: 'todo',
    name: 'Edited new task',
    pos: 2,
  })
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-add:todo', type: 'click' })
  await view.handleEvent?.({
    name: 'board-card-title',
    type: 'input',
    value: 'New task',
  })
  await view.handleEvent?.({ name: 'board-create-card', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:new', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: 'Edited new task',
  })
  view.handleDialogKeyDown('Enter', 'edit-card-name', false, true)
  await flush()
  expect(host.updateCard).not.toHaveBeenCalled()
  view.handleDialogKeyDown('Enter', 'edit-card-name', false, false)
  await flush()
  expect(host.updateCard).toHaveBeenCalledWith(
    'new',
    'Edited new task',
    '',
    expect.any(AbortSignal),
  )
  expect(
    host.session.get('5k8NLHLh')?.board.cards.map((card) => card.name),
  ).toEqual(['A task', 'Edited new task'])
})

test('pressing Enter in the card title saves once and moves focus to the card dialog', async () => {
  const host = createHost()
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: '  Renamed by Enter  ',
  })
  const previous = view.getContext?.() || {}
  view.handleDialogKeyDown('Enter', 'edit-card-name', false, false)
  await flush()
  expect(host.updateCard).toHaveBeenCalledTimes(1)
  expect(host.updateCard).toHaveBeenCalledWith(
    'one',
    'Renamed by Enter',
    expect.anything(),
    expect.anything(),
  )
  expect(view.renderFocus?.(previous, view.getContext?.() || {})).toBe(
    '[role="dialog"]',
  )
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  await flush()
  expect(host.updateCard).toHaveBeenCalledTimes(1)
})

test('pressing Enter in an unchanged card title still moves focus to the card dialog', async () => {
  const host = createHost()
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  const previous = view.getContext?.() || {}
  view.handleDialogKeyDown('Enter', 'edit-card-name', false, false)
  await flush()
  expect(host.updateCard).not.toHaveBeenCalled()
  expect(view.renderFocus?.(previous, view.getContext?.() || {})).toBe(
    '[role="dialog"]',
  )
})

test('comments over the Trello length limit are not sent and keep the draft', async () => {
  const host = createHost()
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  const text = 'x'.repeat(maxTrelloTextLength + 1)
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: text,
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
  expect(host.addComment).not.toHaveBeenCalled()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain(
    'Comments can be at most 16,384 characters (this one has 16,385).',
  )
  expect(dom).toContain(text.slice(0, 100))
  view.dispose?.()
})

test('a comment of exactly the Trello length limit is still posted', async () => {
  const host = createHost()
  jest.mocked(host.addComment).mockResolvedValueOnce({
    author: 'Board member',
    date: '',
    text: 'Long comment',
  })
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  const text = 'x'.repeat(maxTrelloTextLength)
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: text,
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
  expect(host.addComment).toHaveBeenCalledWith(
    'one',
    text,
    expect.any(AbortSignal),
  )
  view.dispose?.()
})

test('ctrl+enter in the comment field posts the draft like the Post comment button', async () => {
  const host = createHost()
  jest.mocked(host.addComment).mockResolvedValueOnce({
    author: 'Board member',
    date: '',
    text: 'Thanks for the update',
  })
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: 'Thanks for the update',
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
  expect(host.addComment).toHaveBeenCalledTimes(1)
  expect(host.addComment).toHaveBeenCalledWith(
    'one',
    'Thanks for the update',
    expect.any(AbortSignal),
  )
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('Thanks for the update')
  expect(dom).not.toContain('"value":"Thanks for the update"')
})

const attachmentUrl = (name: string): string =>
  `https://trello.com/1/cards/one/attachments/5f0000000000000000000001/download/${name}`

const pasteIntoCommentAndPost = async (
  host: BoardHost,
  files: readonly File[],
): Promise<void> => {
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: 'See ',
  })
  view.handleCardPaste(files, 'board-comment-text', 4, 4)
  await flush()
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
}

test('pasted text and html files upload as attachments and insert links into the comment', async () => {
  const host = createHost()
  jest.mocked(host.addAttachment).mockResolvedValueOnce({
    name: 'notes.txt',
    url: attachmentUrl('notes.txt'),
  })
  jest.mocked(host.addComment).mockResolvedValueOnce({
    author: 'Board member',
    date: '',
    text: 'See',
  })
  const notes = new File(['hello'], 'notes.txt', { type: 'text/plain' })
  await pasteIntoCommentAndPost(host, [notes])
  expect(host.addAttachment).toHaveBeenCalledWith(
    'one',
    notes,
    expect.any(AbortSignal),
  )
  expect(host.addComment).toHaveBeenCalledWith(
    'one',
    `See \n\n[notes.txt](${attachmentUrl('notes.txt')})`,
    expect.any(AbortSignal),
  )
})

test('html files with an empty MIME type are accepted by extension', async () => {
  const host = createHost()
  jest
    .mocked(host.addAttachment)
    .mockResolvedValueOnce({ name: 'page.htm', url: attachmentUrl('page.htm') })
  jest.mocked(host.addComment).mockResolvedValueOnce({
    author: 'Board member',
    date: '',
    text: 'See',
  })
  const page = new File(['<p>hi</p>'], 'page.htm', { type: '' })
  await pasteIntoCommentAndPost(host, [page])
  expect(host.addAttachment).toHaveBeenCalledWith(
    'one',
    page,
    expect.any(AbortSignal),
  )
  expect(host.addComment).toHaveBeenCalledWith(
    'one',
    `See \n\n[page.htm](${attachmentUrl('page.htm')})`,
    expect.any(AbortSignal),
  )
})

test('pasted images still insert image markdown', async () => {
  const host = createHost()
  jest.mocked(host.addAttachment).mockResolvedValueOnce({
    name: 'photo.png',
    url: attachmentUrl('photo.png'),
  })
  jest.mocked(host.addComment).mockResolvedValueOnce({
    author: 'Board member',
    date: '',
    text: 'See',
  })
  const photo = new File([new Uint8Array([1, 2, 3])], 'photo.png', {
    type: 'image/png',
  })
  await pasteIntoCommentAndPost(host, [photo])
  expect(host.addComment).toHaveBeenCalledWith(
    'one',
    `See \n\n![photo.png](${attachmentUrl('photo.png')})`,
    expect.any(AbortSignal),
  )
})

test('pasted files of unsupported types are not uploaded', async () => {
  const host = createHost()
  const archive = new File(['zip'], 'archive.zip', {
    type: 'application/zip',
  })
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  view.handleCardPaste([archive], 'board-comment-text', 0, 0)
  await flush()
  expect(host.addAttachment).not.toHaveBeenCalled()
})

test('plain enter, empty drafts, ime composition and in-flight posts do not submit the comment', async () => {
  const host = createHost()
  const post =
    Promise.withResolvers<Awaited<ReturnType<BoardHost['addComment']>>>()
  jest.mocked(host.addComment).mockReturnValueOnce(post.promise)
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()

  // plain Enter inserts a newline natively and must not post
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: 'Draft',
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', false, false)
  await flush()
  expect(host.addComment).not.toHaveBeenCalled()

  // IME composition must not submit
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, true)
  await flush()
  expect(host.addComment).not.toHaveBeenCalled()

  // whitespace-only draft does nothing
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: ' '.repeat(3),
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
  expect(host.addComment).not.toHaveBeenCalled()

  // a repeated ctrl+enter while posting posts only once
  await view.handleEvent?.({
    name: 'board-comment-text',
    type: 'input',
    value: 'Draft',
  })
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  view.handleDialogKeyDown('Enter', 'board-comment-text', true, false)
  await flush()
  expect(host.addComment).toHaveBeenCalledTimes(1)
  post.resolve({ author: 'Board member', date: '', text: 'Draft' })
  await flush()
})

test('the card dialog first renders with details and its prepared description', async () => {
  const host = createHost()
  const details =
    Promise.withResolvers<Awaited<ReturnType<BoardHost['loadCard']>>>()
  const preview =
    Promise.withResolvers<
      Awaited<ReturnType<BoardHost['renderDescriptionMarkdown']>>
    >()
  jest.mocked(host.loadCard).mockReturnValue(details.promise)
  jest.mocked(host.renderDescriptionMarkdown).mockReturnValue(preview.promise)
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )

  details.resolve({
    activities: [{ author: 'Board member', date: '', text: 'A comment' }],
    attachments: [],
    desc: 'Full description',
  })
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )

  preview.resolve(renderDescriptionMarkdown('Full description'))
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('BoardDialogOverlay')
  expect(dom).toContain('Full description')
  expect(dom).toContain('A comment')
  expect(host.renderDescriptionMarkdown).toHaveBeenCalledTimes(1)
  view.dispose?.()
})

test('failed detail loads can be retried and saving waits for complete details', async () => {
  const host = createHost()
  jest.mocked(host.loadCard).mockRejectedValueOnce(new Error('Offline'))
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  expect(host.updateCard).not.toHaveBeenCalled()
  await flush()
  expect(JSON.stringify(await view.render())).toContain(
    'Unable to load card details',
  )
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  expect(host.updateCard).not.toHaveBeenCalled()
  await view.handleEvent?.({ name: 'board-card-details-retry', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain(
    'Unable to load card details',
  )
  await view.handleEvent?.({
    name: 'edit-card-name',
    type: 'input',
    value: 'Renamed',
  })
  await view.handleEvent?.({ name: 'edit-card-name', type: 'blur' })
  await flush()
  expect(host.updateCard).toHaveBeenCalledWith(
    'one',
    'Renamed',
    'Details',
    expect.anything(),
  )
})

test('a late detail response cannot replace the next card or reopen a closed dialog', async () => {
  const host = createHost()
  const pending = Promise.withResolvers<{
    readonly desc: string
    readonly attachments: []
    readonly activities: []
  }>()
  jest.mocked(host.loadCard).mockImplementationOnce(() => pending.promise)
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  const signal = jest.mocked(host.loadCard).mock.calls[0]?.[1]
  await view.handleEvent?.({ name: 'board-card-cancel', type: 'click' })
  expect(signal?.aborted).toBe(true)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  pending.resolve({ activities: [], attachments: [], desc: 'Stale details' })
  await flush()
  const dom = JSON.stringify(await view.render())
  expect(dom).toContain('Details')
  expect(dom).not.toContain('Stale details')
  await view.handleEvent?.({ name: 'board-card-cancel', type: 'click' })
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )
})

test('copies a shareable card link and retains the card dialog', async () => {
  const host = createHost()
  jest
    .mocked(host.execute)
    .mockImplementation(async (command) =>
      command === 'Layout.getHref'
        ? 'https://example.test/boards/?theme=dark#5k8NLHLh'
        : undefined,
    )
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({ name: 'board-card-actions', type: 'click' })
  await view.handleEvent?.({ name: 'board-card-copy-link', type: 'click' })
  await flush()
  expect(host.writeClipboardText).toHaveBeenCalledWith(
    'https://example.test/boards/?theme=dark#5k8NLHLh/card/one',
  )
  expect(JSON.stringify(await view.render())).toContain('Card link copied.')
  view.dispose?.()
})

test('clicking the card dialog backdrop closes it while interior clicks preserve it', async () => {
  const host = createHost()
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  const dialogView = view as VirtualDomViewInstance & {
    handleDialogOverlayClick(className: unknown): void
  }
  dialogView.handleDialogOverlayClick('BoardDialog')
  expect(JSON.stringify(await view.render())).toContain('BoardDialogOverlay')
  dialogView.handleDialogOverlayClick('BoardDialogOverlay')
  await flush()
  expect(JSON.stringify(await view.render())).not.toContain(
    'BoardDialogOverlay',
  )
  expect(host.updateCard).not.toHaveBeenCalled()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  expect(JSON.stringify(await view.render())).toContain('BoardDialogOverlay')
})

test('synchronizes the favicon for cached, refreshed and closed boards', async () => {
  const host = createHost()
  const icon = 'data:image/svg+xml,cached'
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  host.session.set('5k8NLHLh', { board: { ...board, faviconUrl: icon } })
  const view = await createInstance(createContext(), host)
  expect(host.execute).toHaveBeenCalledWith('WindowTitle.setFavicon', icon)
  jest.mocked(host.load).mockResolvedValueOnce({
    ...board,
    faviconUrl: 'data:image/svg+xml,refreshed',
  })
  await view.handleEvent?.({ name: 'board-refresh', type: 'click' })
  await flush()
  expect(host.execute).toHaveBeenCalledWith(
    'WindowTitle.setFavicon',
    'data:image/svg+xml,refreshed',
  )
  jest.mocked(host.execute).mockClear()
  await view.handleEvent?.({ name: 'board-change', type: 'click' })
  expect(host.execute).toHaveBeenCalledWith('WindowTitle.setFavicon', '')
  jest.mocked(host.execute).mockClear()
  await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
  expect(host.execute).toHaveBeenCalledWith(
    'WindowTitle.setFavicon',
    'data:image/svg+xml,refreshed',
  )
  jest.mocked(host.execute).mockClear()
  view.dispose?.()
  await flush()
  expect(host.execute).toHaveBeenCalledWith('WindowTitle.setFavicon', '')
})

test('an old workspace-title lookup cannot clear a reopened board favicon', async () => {
  const host = createHost()
  const icon = 'data:image/svg+xml,current'
  const { promise: workspace, resolve: resolveWorkspace } =
    Promise.withResolvers<string>()
  jest
    .mocked(host.execute)
    .mockImplementation(async (command) =>
      command === 'Workspace.getPath' ? workspace : undefined,
    )
  jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
  host.session.set('5k8NLHLh', { board: { ...board, faviconUrl: icon } })
  const first = await createInstance(createContext(), host)
  first.dispose?.()
  await flush()
  const reopened = await createInstance(createContext(), host)
  resolveWorkspace('/workspace')
  await flush()
  const faviconCalls = jest
    .mocked(host.execute)
    .mock.calls.filter(
      (call: readonly unknown[]) => call[0] === 'WindowTitle.setFavicon',
    )
  expect(faviconCalls.at(-1)?.[1]).toBe(icon)
  reopened.dispose?.()
  await flush()
})

test.each(['authorization', 'search'])(
  'clears a departed board favicon when %s loading fails',
  async (action) => {
    const host = createHost()
    const icon = 'data:image/svg+xml,previous'
    jest.mocked(host.read).mockResolvedValue(['5k8NLHLh'])
    host.session.set('5k8NLHLh', { board: { ...board, faviconUrl: icon } })
    const view = await createInstance(createContext(), host)
    try {
      jest.mocked(host.load).mockRejectedValue(
        new TrelloError({
          code: 'TRELLO_CONNECTION_REQUIRED',
          message: 'Reconnect Trello.',
        }),
      )
      if (action === 'search') {
        jest.mocked(host.search).mockResolvedValue([
          {
            boardId: '12345678',
            id: '507f1f77bcf86cd799439011',
            kind: 'card',
            name: 'Task',
          },
        ])
        await view.handleEvent?.({
          name: 'board-search',
          type: 'input',
          value: 'Task',
        })
        await new Promise((resolve) => setTimeout(resolve, 300))
        await flush()
        await view.handleEvent?.({
          name: 'board-search-card:507f1f77bcf86cd799439011',
          type: 'click',
        })
      } else {
        await view.handleEvent?.({ name: 'board-refresh', type: 'click' })
      }
      await flush()
      const faviconCalls = jest
        .mocked(host.execute)
        .mock.calls.filter(
          (call: readonly unknown[]) => call[0] === 'WindowTitle.setFavicon',
        )
      expect(faviconCalls.at(-1)?.[1]).toBe('')
    } finally {
      view.dispose?.()
      await flush()
    }
  },
)

test.each(['complete', 'leave'])(
  'renders before the favicon photo finishes and handles %s',
  async (action) => {
    const host = createHost()
    const pending = Promise.withResolvers<string>()
    const colorIcon = 'data:image/svg+xml,color'
    const photoIcon = 'data:image/svg+xml,photo'
    jest.mocked(host.createFavicon).mockReturnValue(pending.promise)
    jest.mocked(host.load).mockResolvedValue({
      ...board,
      faviconBackground: { image: 'https://backgrounds.test/photo.png' },
      faviconUrl: colorIcon,
    })
    const view = await createInstance(createContext(), host)
    try {
      await flush()
      await view.handleEvent?.({ name: 'board-provider:trello', type: 'click' })
      await flush()
      await view.handleEvent?.({ name: 'board-select:5k8NLHLh', type: 'click' })
      await flush()
      expect(JSON.stringify(await view.render())).toContain('A task')
      expect(host.createFavicon).toHaveBeenCalledTimes(1)
      expect(host.execute).toHaveBeenCalledWith(
        'WindowTitle.setFavicon',
        colorIcon,
      )
      if (action === 'leave')
        await view.handleEvent?.({ name: 'board-change', type: 'click' })
      pending.resolve(photoIcon)
      await flush()
      const calls = jest
        .mocked(host.execute)
        .mock.calls.filter(
          (call: readonly unknown[]) => call[0] === 'WindowTitle.setFavicon',
        )
      expect(calls.at(-1)?.[1]).toBe(action === 'leave' ? '' : photoIcon)
      expect(host.session.get('5k8NLHLh')?.board.faviconUrl).toBe(
        action === 'leave' ? colorIcon : photoIcon,
      )
    } finally {
      view.dispose?.()
      pending.resolve(photoIcon)
      await flush()
    }
  },
)

test('restores the description caret once after inserting a pasted image', async () => {
  const host = createHost()
  jest.mocked(host.addAttachment).mockResolvedValueOnce({
    name: 'photo.png',
    url: attachmentUrl('photo.png'),
  })
  const photo = new File([new Uint8Array([1, 2, 3])], 'photo.png', {
    type: 'image/png',
  })
  const view = await openBoard(host)
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  await view.handleEvent?.({ name: 'board-description-edit', type: 'click' })
  expect(view.renderSelections?.()).toEqual([])
  view.handleCardPaste([photo], 'edit-card-desc', 0, 0)
  await flush()
  await flush()
  const caret = `![photo.png](${attachmentUrl('photo.png')})`.length
  expect(view.renderSelections?.()).toEqual([
    { end: caret, name: 'edit-card-desc', start: caret },
  ])
  expect(view.renderSelections?.()).toEqual([])
})

test('the card detail host reads the optimistic image upload preference', async () => {
  const host = createHost()
  jest
    .mocked(host.read)
    .mockImplementation(async (key) =>
      key === 'chat2.optimisticImageUpload' ? false : [],
    )
  const detailHosts: CardDetailHost[] = []
  const view = await createBoardInstance(
    createContext(),
    host,
    (cardDetailHost) => {
      detailHosts.push(cardDetailHost)
      return createCardDetail(cardDetailHost)
    },
  )
  await view.handleEvent?.({
    name: 'board-id',
    type: 'input',
    value: '5k8NLHLh',
  })
  await view.handleEvent?.({ name: 'board-connect', type: 'submit' })
  await flush()
  await view.handleEvent?.({ name: 'board-card:one', type: 'click' })
  await flush()
  expect(await detailHosts[0]?.readOptimisticImageUpload()).toBe(false)
  // A missing preference keeps the declared default, which is on.
  jest.mocked(host.read).mockResolvedValue(undefined)
  expect(await detailHosts[0]?.readOptimisticImageUpload()).toBe(true)
})
