// cspell:words prefs AQID

import { expect, jest, test } from '@jest/globals'
import type { BackendConfiguration } from '../src/parts/BackendConfiguration/BackendConfiguration.ts'
import type { TrelloBoard } from '../src/parts/BoardView/Trello.ts'
import { createTrelloClient, parseBoardId } from '../src/parts/BoardView/Trello.ts'

const board = {
  cards: [
    { desc: '', id: 'b', idList: 'now', name: 'Second', pos: 2 },
    { desc: 'Details', id: 'a', idList: 'now', name: 'First', pos: 1 },
  ],
  id: 'board-id',
  lists: [
    { id: 'later', name: 'Later', pos: 20 },
    { id: 'now', name: 'Now', pos: 10 },
  ],
  name: 'Work',
}

const configuration = async (): Promise<BackendConfiguration> => ({
  accessToken: 'lvce-token',
  baseUrl: 'https://backend.test',
  responseMethod: 'websocket',
})
const loadBoard = (signal: Readonly<AbortSignal>, request: typeof fetch): Promise<TrelloBoard> =>
  createTrelloClient(configuration, request).load('5k8NLHLh', signal)

const requestWith = (data: unknown, status = 200): typeof fetch => jest.fn<typeof fetch>().mockResolvedValue(Response.json(data, { status }))
const requestSequence = (responses: readonly Response[]): jest.MockedFunction<typeof fetch> => {
  const request = jest.fn<typeof fetch>()
  for (const response of responses) request.mockResolvedValueOnce(response)
  return request
}
const boardListRequest = (data: unknown): typeof fetch => requestSequence([Response.json({ accessToken: 'trello-token' }), Response.json(data)])

test('accepts board URLs and IDs, rejecting unrelated URLs', () => {
  expect(parseBoardId(' https://trello.com/b/5k8NLHLh/lvce-editor ')).toBe('5k8NLHLh')
  expect(parseBoardId('677af2a97a77d55c7ffd7bd9')).toBe('677af2a97a77d55c7ffd7bd9')
  expect(() => parseBoardId('https://example.com/b/5k8NLHLh')).toThrow('Enter a Trello board URL')
})

test('loads board cards and cover links through the authenticated backend', async () => {
  const labels = [
    { color: 'yellow', id: 'label-yellow', name: 'In progress' },
    { color: 'red', id: 'label-red', name: 'Urgent' },
    { color: 'rgba(1, 2, 3)', id: 'label-other', name: 'Other' },
    { color: 'green', id: '', name: 'Malformed' },
  ]
  const request = requestSequence([
    Response.json({
      ...board,
      cards: [
        ...board.cards,
        {
          coverImage: {
            attachmentId: '507f1f77bcf86cd799439013',
            expiresAt: 900_000,
            grant: 'grant',
            path: '/auth/trello/covers/image/nonce.tag.ticket',
          },
          id: '507f1f77bcf86cd799439012',
          idList: 'now',
          labels,
          name: 'Cover',
          pos: 3,
        },
        {
          coverImage: {
            attachmentId: '507f1f77bcf86cd799439013',
            expiresAt: 900_000,
            grant: 'grant',
            path: 'https://example.com/auth/trello/covers/image/nonce.tag.ticket',
          },
          id: '507f1f77bcf86cd799439014',
          idList: 'now',
          name: 'No cover',
          pos: 4,
        },
      ],
      prefs: {
        backgroundBottomColor: '#ff58b0',
        backgroundTopColor: '#a82be0',
      },
    }),
  ])
  const result = await loadBoard(new AbortController().signal, request)
  expect(result).toMatchObject({
    backgroundColor: '#ff58b0',
    backgroundGradient: 'linear-gradient(135deg, #a82be0, #ff58b0)',
  })
  expect(decodeURIComponent(result.faviconUrl || '')).toContain('stop-color="#a82be0"')
  expect(result.lists.map((list) => list.name)).toStrictEqual(['Now', 'Later'])
  expect(result.cards.map((card) => card.name)).toStrictEqual(['First', 'Second', 'Cover', 'No cover'])
  expect(result.cards.find((card) => card.name === 'Cover')?.coverImage).toStrictEqual({
    attachmentId: '507f1f77bcf86cd799439013',
    expiresAt: 900_000,
    grant: 'https://backend.test:grant',
    url: 'https://backend.test/auth/trello/covers/image/nonce.tag.ticket',
  })
  expect(result.cards.find((card) => card.name === 'No cover')?.coverImage).toBeUndefined()
  expect(result.cards.find((card) => card.name === 'Cover')?.labels).toStrictEqual([
    { color: 'yellow', id: 'label-yellow', name: 'In progress' },
    { color: 'red', id: 'label-red', name: 'Urgent' },
    { color: 'unknown', id: 'label-other', name: 'Other' },
  ])
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(
    'https://backend.test/api/integrations/trello/boards/5k8NLHLh?covers=lazy',
    expect.objectContaining({
      credentials: 'omit',
      headers: { Authorization: 'Bearer lvce-token' },
    }),
  )
})

test('searches accessible Trello boards and cards with validated board ownership', async () => {
  const request = requestSequence([
    Response.json({ accessToken: 'trello-token' }),
    Response.json({
      boards: [{ id: '5k8NLHLh', name: 'Work' }],
      cards: [
        {
          board: { id: '12345678', name: 'Personal' },
          id: '507f1f77bcf86cd799439011',
          idBoard: '12345678',
          list: { name: 'In Progress' },
          name: 'Chat task',
        },
        {
          id: '507f1f77bcf86cd799439012',
          idBoard: '12345678',
          list: { name: 42 },
          name: 'Another task',
        },
      ],
    }),
  ])
  const client = createTrelloClient(configuration, request)
  await expect(client.search('chat', new AbortController().signal)).resolves.toStrictEqual([
    { id: '5k8NLHLh', kind: 'board', name: 'Work' },
    {
      boardId: '12345678',
      boardName: 'Personal',
      id: '507f1f77bcf86cd799439011',
      kind: 'card',
      listName: 'In Progress',
      name: 'Chat task',
    },
    {
      boardId: '12345678',
      boardName: '',
      id: '507f1f77bcf86cd799439012',
      kind: 'card',
      name: 'Another task',
    },
  ])
  expect(request.mock.calls[1]?.[0]).toContain('/1/search?')
  expect(request.mock.calls[1]?.[0]).toContain('card_board=true')
  expect(request.mock.calls[1]?.[0]).toContain('card_list=true')
  expect(request.mock.calls[1]?.[0]).toContain('cards_limit=20')
  expect(request.mock.calls[1]?.[1]).toMatchObject({
    headers: { Authorization: 'Bearer trello-token' },
  })
})

for (const [status, code] of [
  [400, 'TRELLO_BOARD_NOT_FOUND'],
  [404, 'TRELLO_BOARD_NOT_FOUND'],
  [401, 'TRELLO_ACCESS_DENIED'],
  [403, 'TRELLO_ACCESS_DENIED'],
  [429, 'TRELLO_RATE_LIMITED'],
  [500, 'TRELLO_SERVER_ERROR'],
] as const) {
  test(`maps HTTP ${status} to ${code} without exposing the response body`, async () => {
    const request = requestSequence([Response.json({ code, error: 'secret upstream body' }, { status })])
    await expect(loadBoard(new AbortController().signal, request)).rejects.toMatchObject({
      details: { code, message: expect.not.stringContaining('secret') },
    })
  })
}

test('rejected comments explain the Trello length limit', async () => {
  const request = requestSequence([Response.json({ accessToken: 'trello-token' }), Response.json({ error: 'secret upstream body' }, { status: 414 })])
  const client = createTrelloClient(configuration, request)
  await expect(client.addComment('507f1f77bcf86cd799439011', 'x', new AbortController().signal)).rejects.toMatchObject({
    details: {
      code: 'TRELLO_INVALID_COMMENT',
      message: 'Trello rejected this comment. Check that it is at most 16,384 characters and try again.',
    },
  })
})

test('comment transport failures become TrelloErrors, not raw fetch errors', async () => {
  const offline = jest.fn<typeof fetch>().mockRejectedValue(new TypeError('secret upstream URL'))
  const client = createTrelloClient(configuration, offline)
  const { signal } = new AbortController()
  const attempt = client.addComment('507f1f77bcf86cd799439011', 'x', signal)
  await expect(attempt).rejects.toMatchObject({
    details: { code: 'TRELLO_INVALID_COMMENT' },
  })
  await expect(attempt).rejects.not.toThrow('secret')
})

test('handles transport failures, invalid JSON and malformed board data', async () => {
  const { signal } = new AbortController()
  const offline = jest.fn<typeof fetch>().mockRejectedValue(new Error('secret upstream URL'))
  await expect(loadBoard(signal, offline)).rejects.toMatchObject({
    details: { code: 'TRELLO_REQUEST_FAILED' },
  })
  const malformedBoardRequest = requestWith({ ...board, lists: null })
  await expect(loadBoard(signal, malformedBoardRequest)).rejects.toMatchObject({
    details: { code: 'TRELLO_INVALID_RESPONSE' },
  })
  const invalidJson = jest.fn<typeof fetch>().mockResolvedValue(new Response('not json'))
  await expect(loadBoard(signal, invalidJson)).rejects.toMatchObject({
    details: { code: 'TRELLO_REQUEST_FAILED' },
  })
})

test('passes cancellation to the authenticated backend board request', async () => {
  const controller = new AbortController()
  const boardResponse = Response.json(board)
  jest.spyOn(boardResponse, 'json').mockImplementation(async () => {
    controller.abort()
    return board
  })
  const request = requestSequence([boardResponse])
  await loadBoard(controller.signal, request)
  expect(request.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
})

test('requires LVCE login and never forwards its token to an unrelated backend', async () => {
  const request = requestWith(board)
  const client = createTrelloClient(
    async () => ({
      accessToken: '',
      baseUrl: 'https://other.test',
      responseMethod: 'http',
    }),
    request,
  )
  await expect(client.load('5k8NLHLh', new AbortController().signal)).rejects.toMatchObject({ details: { code: 'TRELLO_LOGIN_REQUIRED' } })
  expect(request).not.toHaveBeenCalled()
})

test('refreshes the LVCE token once for a backend board request', async () => {
  const request = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({}, { status: 401 }))
    .mockResolvedValueOnce(Response.json(board))
  const refreshAccessToken = jest.fn<() => Promise<string>>().mockResolvedValue('new-lvce-token')
  const client = createTrelloClient(async () => ({ ...(await configuration()), refreshAccessToken }), request)
  await client.load('5k8NLHLh', new AbortController().signal)
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[1]?.[1]).toMatchObject({
    credentials: 'omit',
    headers: { Authorization: 'Bearer new-lvce-token' },
    redirect: 'error',
  })
})

test('updates only the selected card title and description through the LVCE backend', async () => {
  const request = requestWith({
    desc: 'Updated details',
    id: '507f1f77bcf86cd799439011',
    idList: 'list',
    name: 'Updated title',
    pos: 1,
  })
  const client = createTrelloClient(configuration, request)
  const updated = await client.updateCard('507f1f77bcf86cd799439011', 'Updated title', 'Updated details', new AbortController().signal)
  expect(updated).toMatchObject({
    desc: 'Updated details',
    name: 'Updated title',
  })
  expect(request).toHaveBeenCalledWith(
    'https://backend.test/api/integrations/trello/cards/507f1f77bcf86cd799439011',
    expect.objectContaining({
      body: JSON.stringify({ desc: 'Updated details', name: 'Updated title' }),
      headers: {
        Authorization: 'Bearer lvce-token',
        'Content-Type': 'application/json',
      },
      method: 'PUT',
    }),
  )
})

test('rejects authorization links outside the trusted backend callback launcher', async () => {
  for (const url of ['https://evil.test/auth/trello/connect?ticket=x', 'https://backend.test/redirect?ticket=x']) {
    const client = createTrelloClient(configuration, requestWith({ url }))
    await expect(client.authorize(new AbortController().signal)).rejects.toThrow('Unable to load this board. Check your connection and try again.')
  }
})

test('supports status, launching consent, and disconnect without Trello credentials', async () => {
  const request = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ configured: true, connected: true }))
    .mockResolvedValueOnce(
      Response.json({
        url: 'https://backend.test/auth/trello/connect?ticket=one-use',
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const client = createTrelloClient(configuration, request)
  const { signal } = new AbortController()
  expect(await client.status(signal)).toStrictEqual({
    configured: true,
    connected: true,
  })
  expect(await client.authorize(signal, 'board')).toBe('https://backend.test/auth/trello/connect?ticket=one-use')
  expect(request.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ returnTarget: 'board' }))
  await client.disconnect(signal)
  expect(request.mock.calls[2]?.[1]?.method).toBe('POST')
})

test('discovers board names and background preferences directly from Trello', async () => {
  const request = requestSequence([
    Response.json({ accessToken: 'trello-token' }),
    Response.json([
      {
        id: '222222221111111133333333',
        name: 'Zebra',
        prefs: {
          backgroundImageScaled: [
            {
              url: 'https://trello-backgrounds.s3.amazonaws.com/zebra-small.jpg',
              width: 480,
            },
            {
              url: 'https://trello-backgrounds.s3.amazonaws.com/zebra-large.jpg',
              width: 1920,
            },
          ],
        },
        shortLink: '22222222',
      },
      {
        extra: 'discard',
        id: '11111111',
        name: 'Alpha',
        prefs: { backgroundColor: '#22a06b' },
      },
      {
        id: '33333333',
        name: 'Gradient',
        prefs: {
          backgroundBottomColor: '#8b4dc8',
          backgroundTopColor: '#0c66e4',
        },
      },
    ]),
    new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'Content-Type': 'image/jpeg' },
    }),
  ])
  const client = createTrelloClient(configuration, request)
  expect(await client.boards(new AbortController().signal)).toStrictEqual([
    { backgroundColor: '#22a06b', id: '11111111', name: 'Alpha' },
    {
      backgroundColor: '#8b4dc8',
      backgroundGradient: 'linear-gradient(135deg, #0c66e4, #8b4dc8)',
      id: '33333333',
      name: 'Gradient',
    },
    {
      backgroundImage: 'data:image/jpeg;base64,AQID',
      fullId: '222222221111111133333333',
      id: '22222222',
      name: 'Zebra',
    },
  ])
  expect(request).toHaveBeenCalledWith(
    'https://backend.test/api/integrations/trello/token',
    expect.objectContaining({
      credentials: 'omit',
      headers: { Authorization: 'Bearer lvce-token' },
    }),
  )
  expect(request).toHaveBeenNthCalledWith(
    2,
    'https://api.trello.com/1/members/me/boards?fields=id%2Cname%2Cprefs%2CshortLink&filter=open',
    expect.objectContaining({
      credentials: 'omit',
      headers: { Authorization: 'Bearer trello-token' },
    }),
  )
  expect(request).toHaveBeenNthCalledWith(
    3,
    'https://trello-backgrounds.s3.amazonaws.com/zebra-small.jpg',
    expect.objectContaining({ credentials: 'omit' }),
  )
})

test('keeps cards usable when the backend has no cover preview', async () => {
  const result = await loadBoard(
    new AbortController().signal,
    requestWith({
      ...board,
      cards: [
        {
          id: '507f1f77bcf86cd799439012',
          idList: 'now',
          name: 'Still usable',
          pos: 1,
        },
      ],
    }),
  )
  expect(result.cards).toStrictEqual([
    expect.objectContaining({
      id: '507f1f77bcf86cd799439012',
      name: 'Still usable',
    }),
  ])
  expect(result.cards[0]?.coverImage).toBeUndefined()
})

test('accepts empty discovery and rejects malformed board lists', async () => {
  const { signal } = new AbortController()
  const emptyBoards = await createTrelloClient(configuration, boardListRequest([])).boards(signal)
  expect(emptyBoards).toStrictEqual([])
  for (const data of [{}, [{ id: '../bad', name: 'Work' }], [{ id: '11111111', name: null }]]) {
    await expect(createTrelloClient(configuration, boardListRequest(data)).boards(signal)).rejects.toMatchObject({
      details: { code: 'TRELLO_INVALID_RESPONSE' },
    })
  }
})

test('normalizes comment and attachment badges without rejecting older boards', async () => {
  const values: readonly unknown[] = [
    undefined,
    null,
    {},
    { attachments: 1, comments: 3 },
    { attachments: '2', comments: -1 },
    { attachments: Infinity, comments: 1.5 },
  ]
  const cards = values.map((badges, index) => ({
    badges,
    id: String(index),
    idList: 'now',
    name: 'Task',
    pos: index,
  }))
  const result = await loadBoard(new AbortController().signal, requestWith({ ...board, cards }))
  expect(result.cards.map(({ attachmentCount, commentCount }) => [commentCount, attachmentCount])).toStrictEqual([
    [0, 0],
    [0, 0],
    [0, 0],
    [3, 1],
    [0, 0],
    [0, 0],
  ])
})

test('archives the card through the scoped Trello connection', async () => {
  const id = '0123456789abcdef01234567'
  const request = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ accessToken: 'trello-token' }))
    .mockResolvedValueOnce(Response.json({ closed: false, id }))
    .mockResolvedValueOnce(Response.json({ accessToken: 'trello-token' }))
    .mockResolvedValueOnce(Response.json({ closed: true, id }))
  const client = createTrelloClient(configuration, request)
  const { signal } = new AbortController()
  await expect(client.archiveCard(id, signal)).rejects.toMatchObject({
    details: { code: 'TRELLO_INVALID_RESPONSE' },
  })
  await client.archiveCard(id, signal)
  expect(request).toHaveBeenLastCalledWith(
    `https://api.trello.com/1/cards/${id}?closed=true&fields=closed`,
    expect.objectContaining({
      credentials: 'omit',
      headers: { Authorization: 'Bearer trello-token' },
      method: 'PUT',
      redirect: 'error',
    }),
  )
})

test('moves a card through the authenticated backend without exposing Trello tokens', async () => {
  const request = jest.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
  const client = createTrelloClient(configuration, request)
  await client.moveCard('0123456789abcdef01234567', '89abcdef0123456701234567', new AbortController().signal)
  expect(request).toHaveBeenCalledWith(
    'https://backend.test/api/integrations/trello/cards/0123456789abcdef01234567/list/89abcdef0123456701234567',
    expect.objectContaining({
      credentials: 'omit',
      headers: { Authorization: 'Bearer lvce-token' },
      method: 'PUT',
      redirect: 'error',
    }),
  )
})

test('reports when Trello needs renewed write permission', async () => {
  const request = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 'TRELLO_REAUTHORIZE_REQUIRED' }, { status: 403 }))
  const client = createTrelloClient(configuration, request)
  await expect(client.moveCard('0123456789abcdef01234567', '89abcdef0123456701234567', new AbortController().signal)).rejects.toMatchObject({
    details: { code: 'TRELLO_REAUTHORIZE_REQUIRED' },
  })
})

const serviceBlamePattern = /Trello is|backend|unavailable/u

test('reports a move without an HTTP response as a network failure without blaming Trello or the backend', async () => {
  const request = jest.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))
  const client = createTrelloClient(configuration, request)
  let error: unknown
  try {
    await client.moveCard('0123456789abcdef01234567', '89abcdef0123456701234567', new AbortController().signal)
  } catch (error_) {
    error = error_
  }
  expect(error).toMatchObject({ details: { code: 'TRELLO_NETWORK_ERROR' } })
  const {
    details: { message },
  } = error as { details: { message: string } }
  expect(message).toContain('internet connection')
  expect(message).not.toMatch(serviceBlamePattern)
})

for (const status of [404, 429, 500, 503]) {
  test(`shows the HTTP ${status} status when a move is rejected`, async () => {
    const request = jest.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }))
    const client = createTrelloClient(configuration, request)
    await expect(client.moveCard('0123456789abcdef01234567', '89abcdef0123456701234567', new AbortController().signal)).rejects.toMatchObject({
      details: {
        code: 'TRELLO_MOVE_FAILED',
        message: `Trello returned HTTP ${status} for this move. Drag the card again to retry.`,
      },
    })
  })
}

test('does not turn a caller abort into a network error', async () => {
  const request = jest.fn<typeof fetch>().mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'))
  const client = createTrelloClient(configuration, request)
  const controller = new AbortController()
  controller.abort()
  await expect(client.moveCard('0123456789abcdef01234567', '89abcdef0123456701234567', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
})

test('rejects malformed card or list IDs before making a request', async () => {
  const request = requestWith({})
  const client = createTrelloClient(configuration, request)
  await expect(client.moveCard('../members/me', 'list', new AbortController().signal)).rejects.toMatchObject({
    details: { code: 'TRELLO_INVALID_MOVE' },
  })
  expect(request).not.toHaveBeenCalled()
})

test('creates cards through the backend without provider credentials', async () => {
  const card = {
    attachmentCount: 0,
    commentCount: 0,
    desc: '',
    id: 'new',
    idList: 'todo',
    name: 'New task',
    pos: 3,
  }
  const request = requestWith(card)
  const client = createTrelloClient(configuration, request)
  expect(await client.createCard('todo', ' New task ', new AbortController().signal)).toStrictEqual(card)
  expect(request).toHaveBeenCalledWith(
    'https://backend.test/api/integrations/trello/cards',
    expect.objectContaining({
      body: JSON.stringify({ idList: 'todo', name: 'New task' }),
      headers: {
        Authorization: 'Bearer lvce-token',
        'Content-Type': 'application/json',
      },
      method: 'POST',
    }),
  )
})

test.each([401, 403, 409])('create failure %s offers reconnect', async (status) => {
  const deniedRequest = requestWith({ secret: 'private' }, status)
  const client = createTrelloClient(configuration, deniedRequest)
  await expect(client.createCard('todo', 'Task', new AbortController().signal)).rejects.toMatchObject({
    details: {
      code: 'TRELLO_WRITE_DENIED',
      message: expect.stringContaining('reconnect Trello'),
    },
  })
  expect(deniedRequest).toHaveBeenCalledTimes(1)
})

test('unconfirmed writes are never retried', async () => {
  const failedRequest = requestWith({ secret: 'private' }, 500)
  const failedClient = createTrelloClient(configuration, failedRequest)
  await expect(failedClient.createCard('todo', 'Task', new AbortController().signal)).rejects.toMatchObject({
    details: {
      code: 'TRELLO_CREATE_FAILED',
      message: 'The card could not be confirmed. Refresh the board before trying again to avoid duplicates. Your title has been kept.',
    },
  })
  expect(failedRequest).toHaveBeenCalledTimes(1)
})

test('loads card attachments and comments directly, discarding unsafe links and unknown activities', async () => {
  const request = requestSequence([
    Response.json({ accessToken: 'trello-token' }),
    Response.json({
      actions: [
        {
          data: { text: '<script>plain text</script>' },
          date: '2026-11-16',
          memberCreator: { fullName: 'A member' },
          type: 'commentCard',
        },
        { data: {}, date: '2026-11-15', type: 'createCard' },
        {
          data: { listAfter: { name: 'Doing' } },
          date: '2026-11-14',
          type: 'updateCard',
        },
        { data: {}, date: '2026-11-13', type: 'unknown' },
      ],
      attachments: [
        { name: 'design.png', url: 'https://example.com/design.png' },
        { name: 'Unsafe', url: 'javascript:alert(1)' },
      ],
      desc: 'Full description',
    }),
  ])
  const details = await createTrelloClient(configuration, request).loadCard('aaaaaaaaaaaaaaaaaaaaaaaa', new AbortController().signal)
  expect(details).toStrictEqual({
    activities: [
      {
        author: 'A member',
        date: '2026-11-16',
        isComment: true,
        text: '<script>plain text</script>',
      },
      {
        author: 'Trello member',
        date: '2026-11-15',
        text: 'Created this card',
      },
      {
        author: 'Trello member',
        date: '2026-11-14',
        text: 'Moved this card to Doing',
      },
    ],
    attachments: [{ name: 'design.png', url: 'https://example.com/design.png' }],
    desc: 'Full description',
  })
  const url = new URL(request.mock.calls[1]?.[0] as string)
  expect(url.origin).toBe('https://api.trello.com')
  expect(url.searchParams.get('attachments')).toBe('true')
  expect(url.searchParams.get('actions')).toBe('commentCard,createCard,updateCard:idList')
})

test('keeps the attachment link if its authenticated preview cannot be loaded', async () => {
  const cardId = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const attachmentId = 'bbbbbbbbbbbbbbbbbbbbbbbb'
  const attachmentPath = `/1/cards/${cardId}/attachments/${attachmentId}`
  const previewPath = `${attachmentPath}/previews/cccccccccccccccccccccccc/download`
  const url = `https://trello.com${attachmentPath}/download/diagram.png`
  const previewUrl = `https://api.trello.com${previewPath}`
  const request = requestSequence([
    Response.json({ accessToken: 'trello-token' }),
    Response.json({
      actions: [],
      attachments: [
        {
          name: 'diagram.png',
          previews: [
            {
              scaled: true,
              url: `https://trello.com${previewPath}/large.webp`,
              width: 600,
            },
            {
              scaled: true,
              url: `https://example.com${previewPath}`,
              width: 300,
            },
            {
              scaled: true,
              url: `https://trello.com${previewPath}`,
              width: 400,
            },
          ],
          url,
        },
      ],
      desc: '',
    }),
    new Response(null, { status: 404 }),
  ])
  const details = await createTrelloClient(configuration, request).loadCard(cardId, new AbortController().signal)
  expect(details.attachments).toStrictEqual([{ name: 'diagram.png', previewUrl, url }])
  expect(request).toHaveBeenCalledTimes(3)
  const fallback = new URL(request.mock.calls[2]?.[0] as string)
  expect(fallback.origin).toBe('https://backend.test')
  expect(fallback.pathname).toBe('/api/integrations/trello/attachment-image')
  expect(fallback.searchParams.get('path')).toBe(previewPath)
  expect(request.mock.calls[2]?.[1]?.headers).toStrictEqual({
    Authorization: 'Bearer lvce-token',
  })
})

test('rejects incomplete card detail responses instead of presenting missing data as empty', async () => {
  const request = requestSequence([Response.json({ accessToken: 'trello-token' }), Response.json({ desc: 'Details' })])
  await expect(createTrelloClient(configuration, request).loadCard('aaaaaaaaaaaaaaaaaaaaaaaa', new AbortController().signal)).rejects.toThrow(
    'Unable to load card details',
  )
})

test('embeds a Trello JPEG without a file extension and leaves the favicon photo lazy', async () => {
  const backgroundImage = 'https://trello-backgrounds.s3.amazonaws.com/photo'
  const request = requestSequence([
    Response.json({
      ...board,
      prefs: {
        backgroundColor: '#22a06b',
        backgroundImage,
        backgroundImageScaled: [{ url: `${backgroundImage}-small`, width: 64 }],
      },
    }),
    new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
      headers: { 'Content-Type': 'application/octet-stream' },
    }),
  ])
  const result = await loadBoard(new AbortController().signal, request)
  expect(request).toHaveBeenCalledTimes(2)
  expect(request.mock.calls[1]?.[0]).toBe(backgroundImage)
  expect(result.backgroundImage).toBe('data:image/jpeg;base64,/9j/')
  expect(result.faviconBackground?.image).toBe(`${backgroundImage}-small`)
  const svg = decodeURIComponent(result.faviconUrl || '')
  expect(svg).toContain('fill="#22a06b"')
  expect(svg).not.toContain('<image')
})
