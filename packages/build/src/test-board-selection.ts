// cspell:words prefs

import type { Browser, Locator, Page } from 'playwright'
import assert from 'node:assert/strict'

const readBoardBackground = (page: Page) =>
  page.locator('.BoardView').evaluate((element) => {
    const { backgroundColor, backgroundImage } = getComputedStyle(element)
    return { backgroundColor, backgroundImage }
  })

// Exercise the real static workbench and extension event bridge. Only the
// authenticated backend boundary is mocked; no Trello credentials are used.
export const testBoardSelection = async (
  browser: Browser,
  baseUrl: string,
): Promise<void> => {
  const context = await browser.newContext()
  const backend = 'https://trello-selection.test'
  const previewPath =
    '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/attachments/dddddddddddddddddddddddd/previews/eeeeeeeeeeeeeeeeeeeeeeee/download/image.png'
  const originalImagePath =
    '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/attachments/dddddddddddddddddddddddd/download/design.png'
  const attachmentUrl = `https://trello.com${originalImagePath}`
  const originalImage = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAIAAABrW6giAAAAEElEQVR4nGNwC54JRwyUcgBXkhyx55dDYgAAAABJRU5ErkJggg==',
    'base64',
  )
  let originalImageLoads = 0
  const directAttachmentRequests: string[] = []
  const pastedUrl = 'https://example.com/wiki/Board_(project)?tab=details'
  const autolinkUrl = 'https://example.com/updates'
  const markdownUrl = 'https://example.com/roadmap'
  const description = `# Card notes\n\nA **detailed description** from Trello.\n\nSee (${pastedUrl}), <${autolinkUrl}>, and [the roadmap](${markdownUrl}).\n\n![Design diagram](https://trello.com${previewPath})`
  const refreshedDescription = `${description.replace('Card notes', 'Updated card notes')}\n\n## Follow-up\n\nReview the latest design before the next meeting.`
  await context.route(pastedUrl, (route) =>
    route.fulfill({ body: 'Board project', contentType: 'text/plain' }),
  )
  const releaseDetails = Promise.withResolvers<void>()
  const releaseCardRefresh = Promise.withResolvers<void>()
  const releasePhoto = Promise.withResolvers<void>()
  const releaseRevalidation = Promise.withResolvers<void>()
  let holdRevalidation = false
  let pendingInitialBoard: Readonly<Promise<void>> | undefined
  const releaseImage = Promise.withResolvers<void>()
  const releaseComment = Promise.withResolvers<void>()
  const commentRequests: string[] = []
  let postedComment:
    | {
        data: { text: string }
        date: string
        memberCreator: { fullName: string }
        type: string
      }
    | undefined
  const pastedImage = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGOUKn7BwMDAxMDAgKAAGzUBe6nlFkgAAAAASUVORK5CYII=',
    'base64',
  )
  const pastedAttachmentPath =
    '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/attachments/333333333333333333333333/download/pasted.png'
  const pastedAttachment = {
    name: 'pasted.png',
    url: `https://trello.com${pastedAttachmentPath}`,
  }
  const pastedMarkdown = `![${pastedAttachment.name}](${pastedAttachment.url})`
  const commentAttachmentPath =
    '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/attachments/444444444444444444444444/download/comment.png'
  const commentAttachment = {
    mimeType: 'image/png',
    name: 'comment.png',
    url: `https://trello.com${commentAttachmentPath}`,
  }
  const releaseCommentAttachment = Promise.withResolvers<void>()
  let commentAttachmentUploaded = false
  let savedCardDescription: string | undefined
  const releaseAttachment = Promise.withResolvers<void>()
  let uploadRequests = 0
  let attachmentUploaded = false
  let archiveRequests = 0
  let archived = false
  let detailLoads = 0
  let imageLoads = 0
  let empty = false
  let fail = false
  let connected = true
  const createRequests: { idList: string; name: string }[] = []
  let createdCard:
    | { id: string; idList: string; name: string; pos: number }
    | undefined
  const authPath = '/auth/trello/connect'
  const coverAuthPath = '/auth/trello/covers/connect'
  const visibleCoverPath = '/auth/trello/covers/image/nonce.tag.visible'
  const offscreenCoverPath = '/auth/trello/covers/image/nonce.tag.offscreen'
  const descriptionCoverPath = '/auth/trello/covers/image/nonce.tag.description'
  const visibleCover = {
    attachmentId: '111111111111111111111111',
    expiresAt: Date.now() + 900_000,
    grant: 'test-grant',
    path: visibleCoverPath,
  }
  const offscreenCover = {
    ...visibleCover,
    attachmentId: '222222222222222222222222',
    path: offscreenCoverPath,
  }
  const descriptionCover = {
    ...visibleCover,
    attachmentId: '333333333333333333333333',
    path: descriptionCoverPath,
  }
  let coversConnected = false
  const discoveryLoads: string[] = []
  const proxiedLoads: string[] = []
  const boardLoads: string[] = []
  const coverRequests: string[] = []
  const moveRequests: string[] = []
  let rejectNextMove = false
  const cardEdits: { desc: string; name: string }[] = []
  const initialListId = 'bbbbbbbbbbbbbbbbbbbbbbbb'
  let coveredCardListId = initialListId
  let externalCardEdit = false
  let boardName = 'Engineering'
  await context.route(`${backend}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === authPath) {
      assert.equal(
        new URL(route.request().url()).searchParams.get('ticket'),
        'reconnect',
      )
      connected = true
      await route.fulfill({
        body: 'Trello connected.',
        contentType: 'text/plain',
      })
      return
    }
    if (path === coverAuthPath) {
      assert.equal(
        new URL(route.request().url()).searchParams.get('ticket'),
        'cover-ticket',
      )
      coversConnected = true
      await route.fulfill({
        body: 'Trello cover images connected.',
        contentType: 'text/plain',
      })
      return
    }
    if (
      [visibleCoverPath, offscreenCoverPath, descriptionCoverPath].includes(
        path,
      )
    ) {
      assert.equal(route.request().resourceType(), 'image')
      assert.equal(route.request().headers().authorization, undefined)
      coverRequests.push(path)
      await route.fulfill({
        body: pastedImage,
        contentType: 'image/png',
        headers: { 'Cross-Origin-Resource-Policy': 'cross-origin' },
      })
      return
    }
    assert.equal(route.request().headers().authorization, 'Bearer board-test')
    if (path === '/api/integrations/trello/attachment-image') {
      const imagePath = new URL(route.request().url()).searchParams.get('path')
      if (imagePath === originalImagePath) {
        originalImageLoads++
        await route.fulfill({ body: originalImage, contentType: 'image/png' })
        return
      }
      if (imagePath === previewPath) {
        imageLoads++
        await releaseImage.promise
      } else {
        assert.ok(
          imagePath === pastedAttachmentPath ||
            imagePath === commentAttachmentPath,
        )
      }
      await route.fulfill({ body: pastedImage, contentType: 'image/png' })
      return
    }
    let body: unknown
    let status = 200
    if (route.request().method() === 'PUT') {
      const fields = route.request().postDataJSON()
      if (typeof fields?.name === 'string') {
        cardEdits.push(fields)
        savedCardDescription = fields.desc
        body = {
          ...fields,
          id: path.slice(path.lastIndexOf('/') + 1),
          idList: coveredCardListId,
          pos: 1,
        }
      } else {
        moveRequests.push(path)
        if (rejectNextMove) {
          rejectNextMove = false
          status = 503
          body = { code: 'TRELLO_MOVE_FAILED' }
        } else {
          coveredCardListId = path.slice(path.lastIndexOf('/') + 1)
          body = {}
        }
      }
    } else if (path.endsWith('/covers/status')) {
      body = { configured: true, connected: coversConnected }
    } else if (path.endsWith('/covers/connect')) {
      assert.equal(route.request().method(), 'POST')
      body = { url: `${backend}${coverAuthPath}?ticket=cover-ticket` }
    } else if (path.endsWith('/status')) {
      body = { configured: true, connected }
    } else if (path.endsWith('/connect')) {
      assert.equal(route.request().method(), 'POST')
      connected = false
      body = { url: `${backend}${authPath}?ticket=reconnect` }
    } else if (path.endsWith('/cards')) {
      const { idList, name } = route.request().postDataJSON()
      createRequests.push({ idList, name })
      if (createRequests.length === 1) {
        body = { code: 'TRELLO_CREATE_FAILED' }
        status = 403
      } else {
        assert.equal(connected, true, 'Card retry follows Trello authorization')
        createdCard = { id: 'recovered-card', idList, name, pos: 1000 }
        body = createdCard
      }
    } else if (path.endsWith('/token')) {
      body = { accessToken: 'trello-test' }
    } else if (/^\/api\/integrations\/trello\/boards\/[^/]+$/u.test(path)) {
      assert.equal(
        new URL(route.request().url()).searchParams.get('covers'),
        'lazy',
      )
      boardLoads.push(path)
      await pendingInitialBoard
      const id = path.split('/').at(-1)
      body = {
        cards: [
          ...(archived
            ? []
            : [
                {
                  badges: {
                    attachments: attachmentUploaded ? 2 : 1,
                    comments: 3,
                  },
                  ...(coversConnected && {
                    coverImage: savedCardDescription?.includes(pastedMarkdown)
                      ? descriptionCover
                      : visibleCover,
                  }),
                  ...(savedCardDescription !== undefined && {
                    desc: savedCardDescription,
                  }),
                  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
                  idList: coveredCardListId,
                  labels: [
                    {
                      color: 'yellow',
                      id: 'yellow-label',
                      name: 'In progress',
                    },
                    { color: 'red', id: 'red-label', name: 'Urgent' },
                  ],
                  name: cardEdits.at(-1)?.name ?? 'Card with cover',
                  pos: 1,
                },
              ]),
          {
            badges: { attachments: 0, comments: 0 },
            id: 'card-2',
            idList: externalCardEdit
              ? 'cccccccccccccccccccccccc'
              : 'bbbbbbbbbbbbbbbbbbbbbbbb',
            name: externalCardEdit ? 'Edited in Trello' : 'No activity',
            pos: 2,
          },
          ...Array.from({ length: 500 }, (_, index) => ({
            badges: { attachments: 0, comments: 0 },
            ...(coversConnected &&
              index === 499 && { coverImage: offscreenCover }),
            id: `long-list-card-${index}`,
            idList: 'dddddddddddddddddddddddd',
            ...(index === 499 && {
              labels: Array.from({ length: 6 }, (_, label) => ({
                color: 'blue',
                id: `long-list-label-${label}`,
                name: `Label ${label + 1}`,
              })),
            }),
            name:
              index === 499
                ? 'A long title with a word that wraps: abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz'
                : `Long list card ${index}`,
            pos: index + 1,
          })),
          ...(id === '33333333' && createdCard ? [createdCard] : []),
        ],
        coverConnectionRequired: !coversConnected,
        id,
        lists: [
          { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Todo', pos: 1 },
          { id: 'cccccccccccccccccccccccc', name: 'Doing', pos: 2 },
          { id: 'dddddddddddddddddddddddd', name: 'Done', pos: 3 },
        ],
        name: boardName,
        prefs:
          id === '33333333'
            ? {
                backgroundBottomColor: '#ff58b0',
                backgroundTopColor: '#a82be0',
              }
            : {
                backgroundImage:
                  'https://trello-backgrounds.s3.amazonaws.com/engineering.jpg',
              },
      }
    } else {
      proxiedLoads.push(path)
      status = 404
      body = { error: 'Unexpected backend request.' }
    }
    await route.fulfill({ json: body, status })
  })
  await context.route(
    'https://trello-backgrounds.s3.amazonaws.com/**',
    async (route) => {
      await releasePhoto.promise
      await route.fulfill({
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmL8AAAAASUVORK5CYII=',
          'base64',
        ),
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': 'image/png',
        },
      })
    },
  )
  await context.route('https://api.trello.com/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        headers: {
          'Access-Control-Allow-Headers': 'authorization',
          'Access-Control-Allow-Methods': 'GET, POST, PUT',
          'Access-Control-Allow-Origin': '*',
        },
        status: 204,
      })
      return
    }
    assert.equal(request.headers().authorization, 'Bearer trello-test')
    const url = new URL(request.url())
    if (url.pathname === '/1/search') {
      await route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: {
          boards: [{ id: '22222222', name: 'Engineering' }],
          cards: [
            {
              board: { id: '22222222', name: 'Engineering' },
              id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
              idBoard: '22222222',
              list: { id: 'todo', name: 'Todo' },
              name: 'Card with cover',
            },
          ],
        },
      })
      return
    }
    if (url.pathname === '/1/members/me/boards') {
      discoveryLoads.push(`${url.pathname}${url.search}`)
      if (holdRevalidation) await releaseRevalidation.promise
      await route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: empty
          ? []
          : [
              {
                id: '11111111',
                name: 'Design & research',
                prefs: { backgroundColor: '#22a06b' },
              },
              {
                id: '22222222',
                name: holdRevalidation ? 'Engineering updated' : 'Engineering',
                prefs: {
                  backgroundImage:
                    'https://trello-backgrounds.s3.amazonaws.com/engineering.jpg',
                },
              },
              {
                id: '33333333',
                name: 'Long board name with a gradient background',
                prefs: {
                  backgroundBottomColor: '#8b4dc8',
                  backgroundTopColor: '#0c66e4',
                },
              },
            ],
        status: fail ? 503 : 200,
      })
      return
    }
    if (
      [
        previewPath,
        originalImagePath,
        pastedAttachmentPath,
        commentAttachmentPath,
      ].includes(url.pathname)
    ) {
      directAttachmentRequests.push(url.pathname)
      await route.fulfill({ status: 401 })
      return
    }
    if (url.pathname === '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/attachments') {
      assert.equal(request.method(), 'POST')
      const payload = request.postDataBuffer()
      assert.ok(payload)
      const form = await new Response(new Uint8Array(payload), {
        headers: { 'Content-Type': request.headers()['content-type'] || '' },
      }).formData()
      const file = form.get('file')
      assert.ok(file instanceof File)
      assert.equal(file.type, 'image/png')
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), pastedImage)
      assert.equal(url.searchParams.get('setCover'), 'false')
      const headers = { 'Access-Control-Allow-Origin': '*' }
      if (file.name === commentAttachment.name) {
        await releaseCommentAttachment.promise
        commentAttachmentUploaded = true
        await route.fulfill({ headers, json: commentAttachment })
        return
      }
      assert.equal(file.name, pastedAttachment.name)
      if (++uploadRequests === 1) {
        await route.fulfill({ headers, json: {}, status: 400 })
        return
      }
      await releaseAttachment.promise
      attachmentUploaded = true
      await route.fulfill({ headers, json: pastedAttachment })
      return
    }
    if (url.pathname === '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa/actions/comments') {
      assert.equal(request.method(), 'POST')
      const text = url.searchParams.get('text')
      assert.ok(text)
      commentRequests.push(text)
      const headers = { 'Access-Control-Allow-Origin': '*' }
      if (commentRequests.length === 1) {
        await route.fulfill({ headers, json: {}, status: 503 })
        return
      }
      await releaseComment.promise
      postedComment = {
        data: { text },
        date: new Date().toISOString(),
        memberCreator: { fullName: 'Comment author' },
        type: 'commentCard',
      }
      await route.fulfill({ headers, json: postedComment })
      return
    }
    if (url.pathname === '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa') {
      if (request.method() === 'PUT') {
        assert.equal(url.searchParams.get('closed'), 'true')
        archived = ++archiveRequests === 2
        await route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: { closed: archived, id: 'aaaaaaaaaaaaaaaaaaaaaaaa' },
          status: archived ? 200 : 503,
        })
        return
      }
      const load = ++detailLoads
      if (load === 2) {
        await releaseCardRefresh.promise
      }
      await releaseDetails.promise
      const activityNow = Date.now()
      await route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: {
          actions: [
            ...(postedComment ? [postedComment] : []),
            {
              data: {
                text:
                  load === 1
                    ? 'Please review the [attached design](https://example.com/design).'
                    : 'The design review is complete.',
              },
              date: new Date(activityNow).toISOString(),
              memberCreator: { fullName: 'Board member' },
              type: 'commentCard',
            },
            {
              data: {},
              date: new Date(activityNow - 60_000).toISOString(),
              memberCreator: { fullName: 'Board member' },
              type: 'createCard',
            },
          ],
          attachments: [
            {
              name: 'design.png',
              previews: [
                {
                  scaled: true,
                  url: `https://trello.com${previewPath}`,
                  width: 300,
                },
              ],
              url: attachmentUrl,
            },
            ...(attachmentUploaded ? [pastedAttachment] : []),
            ...(commentAttachmentUploaded ? [commentAttachment] : []),
          ],
          desc:
            savedCardDescription ??
            (load === 1 ? description : refreshedDescription),
        },
      })
      return
    }
    await route.abort('blockedbyclient')
  })
  try {
    const page = await context.newPage()
    const session = await context.newCDPSession(page)
    const lazyImageIssues: string[] = []
    await session.send('Audits.enable')
    session.on('Audits.issueAdded', ({ issue }) => {
      const details = issue.details.lazyLoadImageIssueDetails
      if (details) lazyImageIssues.push(details.url)
    })
    page.on('pageerror', (error) =>
      console.error('Board page error:', error.message),
    )
    const boardOptionsButton = {
      exact: true,
      name: 'More board options',
    }
    const openBoardOptions = async (): Promise<void> => {
      await page
        .getByRole('button', { ...boardOptionsButton, expanded: false })
        .click()
    }
    const bootstrap = new URL('__board-test-bootstrap', baseUrl).href
    await context.route(bootstrap, (route) =>
      route.fulfill({
        body: '<!doctype html><title>Board test setup</title>',
        contentType: 'text/html',
      }),
    )
    await page.goto(bootstrap)
    await page.evaluate(async (backendUrl) => {
      localStorage.setItem(
        'settings',
        JSON.stringify({
          'chat2.backendUrl': backendUrl,
          'chat2.connectedBoardIds': ['22222222'],
          'chat2.useMockBackend': false,
          'layout.backendUrl': backendUrl,
        }),
      )
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('auth-worker', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('auth')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const transaction = db.transaction('auth', 'readwrite')
          transaction.objectStore('auth').put(
            JSON.stringify({
              accounts: [
                {
                  backendUrl,
                  id: 'board-test',
                  profile: { displayName: 'Board test', id: 'board-test' },
                  session: {
                    authAccessToken: 'board-test',
                    authAccessTokenExpiresAt: Date.now() + 3_600_000,
                    userState: 'loggedIn',
                  },
                },
              ],
              activeId: 'board-test',
              revision: 1,
            }),
            'accountSessions',
          )
          transaction.oncomplete = () => {
            db.close()
            resolve()
          }
          transaction.onerror = () => reject(transaction.error)
        }
      })
    }, backend)
    await page.goto(baseUrl)
    await page.locator('.Workbench').waitFor()
    const originalIcons = await page
      .locator('head link[rel~="icon"]')
      .evaluateAll((icons) => icons.map((icon) => icon.getAttribute('href')))
    const readBoardIcon = async (photo = false): Promise<string> => {
      await page.waitForFunction(
        (expectPhoto) =>
          [
            ...globalThis.document.querySelectorAll('head link[rel="icon"]'),
          ].some((icon) => {
            const href = icon.getAttribute('href') || ''
            return (
              href.startsWith('data:image/svg+xml,') &&
              (!expectPhoto ||
                decodeURIComponent(href).includes('<image href="data:image/'))
            )
          }),
        photo,
      )
      const href = await page
        .locator('head link[rel="icon"]')
        .getAttribute('href')
      assert.ok(href)
      await page.evaluate(async (src) => {
        const image = globalThis.document.createElement('img')
        image.src = src
        await image.decode()
        if (image.naturalWidth !== 64)
          throw new Error('Expected a 64px board favicon')
      }, href)
      return decodeURIComponent(href.slice(href.indexOf(',') + 1))
    }
    await page.keyboard.press('Control+Shift+P')
    await page.getByRole('combobox').fill('>Open Board Layout')
    await Promise.all([
      page.waitForRequest(
        'https://trello-backgrounds.s3.amazonaws.com/engineering.jpg',
      ),
      page
        .getByRole('option', { exact: true, name: 'View: Open Board Layout' })
        .click(),
    ])
    const tiles = page.locator('.BoardTile')
    await page
      .getByRole('status')
      .filter({ hasText: 'Loading your Trello boards' })
      .waitFor()
    assert.equal(await tiles.count(), 0)
    assert.equal(
      await page.getByRole('searchbox', { name: 'Search boards' }).count(),
      0,
    )
    releasePhoto.resolve()
    try {
      await page.getByRole('button', { name: 'Open Engineering' }).waitFor()
    } catch (error) {
      console.error(
        'Board discovery state:',
        await page.locator('body').innerText(),
        { discoveryLoads, proxiedLoads, boardLoads },
      )
      throw error
    }
    assert.equal(
      await page.locator('button[name="board-provider:trello"]').count(),
      0,
    )
    const listBackground = await readBoardBackground(page)
    assert.equal(await tiles.count(), 3)
    assert.deepEqual(await page.locator('.BoardTileName').allTextContents(), [
      'Design & research',
      'Engineering',
      'Long board name with a gradient background',
    ])
    assert.equal(
      await page
        .locator('.BoardTileBackground')
        .nth(0)
        .evaluate((element) => element.style.backgroundColor),
      'rgb(34, 160, 107)',
    )
    const tilePhoto = page.locator('.BoardTileImage')
    assert.match(
      (await tilePhoto.getAttribute('src')) || '',
      /^data:image\/png;base64,/u,
    )
    await tilePhoto.evaluate((element) =>
      (element as HTMLImageElement).decode(),
    )
    assert.equal(
      await page
        .locator('.BoardTileBackground')
        .nth(2)
        .evaluate((element) => element.style.backgroundImage),
      'linear-gradient(135deg, rgb(12, 102, 228), rgb(139, 77, 200))',
    )
    const boardSearch = page.getByRole('searchbox', { name: 'Search boards' })
    await boardSearch.fill('cover')
    await page
      .getByRole('button', { name: 'Card with cover Engineering · Todo' })
      .waitFor()
    assert.equal(await page.locator('.BoardSearchResult').count(), 2)
    await page.locator('.BoardTitle').click()
    await page.locator('.BoardSearchResults').waitFor({ state: 'hidden' })
    assert.equal(await boardSearch.inputValue(), 'cover')
    await boardSearch.click()
    await page
      .getByRole('button', { name: 'Card with cover Engineering · Todo' })
      .waitFor()
    await boardSearch.press('Tab')
    const boardResult = page
      .getByRole('group', { name: 'Boards' })
      .getByRole('button', { exact: true, name: 'Engineering' })
    assert.ok(
      await boardResult.evaluate((element) =>
        element.matches(':focus-visible'),
      ),
    )
    assert.equal(await page.locator('.BoardSearchResult').count(), 2)
    await page.keyboard.press('Enter')
    await page
      .getByRole('heading', { exact: true, name: 'Engineering' })
      .waitFor()
    await boardSearch.fill('')
    assert.equal(discoveryLoads.length, 1)
    assert.equal(new URL(page.url()).hash, '#22222222')
    const commandPalette = page.getByRole('combobox', {
      name: 'Type the name of a command to run.',
    })
    for (const shortcut of ['F1', 'Control+Shift+P']) {
      await page.keyboard.press(shortcut)
      await commandPalette.fill('>Open Board Layout', { timeout: 5000 })
      await page
        .getByRole('option', { exact: true, name: 'View: Open Board Layout' })
        .waitFor({ timeout: 5000 })
      await page.keyboard.press('Escape')
      await commandPalette.waitFor({ state: 'hidden' })
    }
    assert.equal(new URL(page.url()).hash, '#22222222')
    assert.ok(
      (await readBoardIcon(true)).includes(
        '<image href="data:image/png;base64,',
      ),
    )
    const columns = page.locator('.BoardColumn')
    for (const [name, total] of [
      ['Todo', '2'],
      ['Doing', '0'],
      ['Done', '500'],
    ] as const) {
      const column = page.getByRole('region', { exact: true, name })
      const title = column.getByRole('heading', { exact: true, name })
      const header = column.locator('.BoardColumnHeader')
      assert.equal(
        await header.evaluate((element) => getComputedStyle(element).contain),
        'strict',
      )
      const count = column.locator('.BoardColumnCount')
      const menu = column.getByRole('button', {
        name: `List actions for ${name}`,
      })
      assert.equal(await count.textContent(), total)
      const titleBox = await title.boundingBox()
      const countBox = await count.boundingBox()
      const menuBox = await menu.boundingBox()
      assert.ok(
        titleBox &&
          countBox &&
          menuBox &&
          titleBox.x + titleBox.width <= countBox.x &&
          countBox.x + countBox.width <= menuBox.x,
        'The count sits between the list title and its actions',
      )
    }
    const todoListActions = page.getByRole('button', {
      name: 'List actions for Todo',
    })
    const doingListActions = page.getByRole('button', {
      name: 'List actions for Doing',
    })
    const todoActions = page.getByRole('group', {
      name: 'List actions for Todo',
    })
    const doingActions = page.getByRole('group', {
      name: 'List actions for Doing',
    })
    await todoListActions.click()
    await todoActions.waitFor({ timeout: 5000 })
    assert.equal(await todoListActions.getAttribute('aria-expanded'), 'true')
    await doingListActions.press('Enter')
    await todoActions.waitFor({ state: 'hidden' })
    await doingActions.waitFor()
    await doingActions.getByRole('button', { name: 'Add card' }).press('Escape')
    await doingActions.waitFor({ state: 'hidden' })
    assert.equal(await doingListActions.getAttribute('aria-expanded'), 'false')
    await doingListActions.and(page.locator(':focus')).waitFor()

    const emptyColumn = columns.nth(1)
    const longColumn = columns.nth(2)
    const emptyColumnBox = await emptyColumn.boundingBox()
    const shortColumnBox = await columns.nth(0).boundingBox()
    const longColumnBox = await longColumn.boundingBox()
    assert.ok(
      emptyColumnBox &&
        shortColumnBox &&
        longColumnBox &&
        emptyColumnBox.height < shortColumnBox.height &&
        shortColumnBox.height < longColumnBox.height,
      'Empty and short columns fit their contents independently of a longer neighbor',
    )
    assert.ok(
      await longColumn
        .locator('.BoardCards')
        .evaluate((element) => element.scrollHeight > element.clientHeight),
      'Long columns keep their cards in a scrollable list',
    )
    const longCards = longColumn.locator('.BoardCards')
    const addCard = longColumn.getByRole('button', {
      name: 'Add a card to Done',
    })
    const footerBottom = async (): Promise<number> => {
      const box = await addCard.boundingBox()
      assert.ok(box, 'Long-list add control stays visible')
      return box.y + box.height
    }
    const initialFooterBottom = await footerBottom()
    assert.ok(initialFooterBottom < 720, 'Add control fits in the viewport')
    const firstLongCard = longCards.locator(
      '[name="board-card:long-list-card-0"]',
    )
    const lastLongCard = longCards.getByRole('option', {
      name: /A long title with a word that wraps:/u,
    })
    await lastLongCard.waitFor({ state: 'detached' })
    await firstLongCard.waitFor()
    assert.ok((await longCards.locator('.BoardCard').count()) < 20)
    const fullScrollHeight = await longCards.evaluate(
      (element) => element.scrollHeight,
    )
    assert.ok(fullScrollHeight > 28_000)
    await page.setViewportSize({ height: 900, width: 1280 })
    await longCards.locator('[name="board-card:long-list-card-12"]').waitFor()
    await page.setViewportSize({ height: 720, width: 1280 })
    await longCards
      .locator('[name="board-card:long-list-card-12"]')
      .waitFor({ state: 'detached' })
    assert.equal(
      await longCards.evaluate((element) => element.children.length),
      (await longCards.locator('.BoardCard').count()) + 2,
      'Cards are direct children of the list between two spacers',
    )
    assert.equal(await longCards.locator('.BoardCardsRange').count(), 0)
    // Focus stays on the list, which points at its active card.
    const activeLongCard = (id: number) =>
      longCards.locator(
        `#BoardCardActive[name="board-card:long-list-card-${id}"]`,
      )
    await longCards.focus()
    await activeLongCard(0).waitFor()
    assert.equal(
      await longCards.getAttribute('aria-activedescendant'),
      'BoardCardActive',
    )
    await longCards.press('ArrowDown')
    await activeLongCard(1).waitFor()
    await longCards.evaluate((element) => {
      element.scrollTop = Math.floor(element.scrollHeight / 2)
    })
    await longCards.locator('[name="board-card:long-list-card-250"]').waitFor()
    await firstLongCard.waitFor({ state: 'detached' })
    assert.equal(await longCards.locator('#BoardCardActive').count(), 0)
    assert.equal(
      await longCards.evaluate((element) => element === document.activeElement),
      true,
      'Scrolling the active card away keeps focus on the list',
    )
    // Keyboard navigation continues from the active card and reveals it.
    await longCards.press('ArrowDown')
    await activeLongCard(2).waitFor()
    await addCard.focus()
    await longCards.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    assert.ok(
      Math.abs((await footerBottom()) - initialFooterBottom) < 2,
      'Scrolling cards does not move the add control',
    )
    await lastLongCard.waitFor()
    assert.ok(
      await lastLongCard.evaluate((card) => {
        const list = card.closest('.BoardCards')!
        return (
          card.getBoundingClientRect().bottom <=
          list.getBoundingClientRect().bottom
        )
      }),
      'The last card fits inside the scrollport',
    )
    assert.equal(
      await longCards.evaluate((element) => element.scrollHeight),
      fullScrollHeight,
    )
    assert.ok((await longCards.locator('.BoardCard').count()) < 20)
    await longCards.evaluate((element) => {
      element.scrollTop = 0
    })
    assert.ok(
      (await columns.nth(0).boundingBox())!.height < longColumnBox.height &&
        (await columns.nth(1).boundingBox())!.height < longColumnBox.height,
      'Empty and short columns remain content-sized',
    )
    const emptyListAdd = emptyColumn.getByRole('button', {
      name: 'Add a card to Doing',
    })
    const emptyListTitle = emptyColumn.getByRole('textbox', {
      name: 'Card title',
    })
    await emptyListAdd.waitFor({ state: 'visible' })
    assert.equal(await emptyColumn.locator('.BoardCards').textContent(), '')
    const emptyListFooter = await emptyListAdd.boundingBox()
    await doingListActions.click()
    await doingActions.getByRole('button', { name: 'Add card' }).click()
    await doingActions.waitFor({ state: 'hidden' })
    await emptyListTitle.and(page.locator(':focus')).waitFor()
    assert.equal(await emptyListTitle.getAttribute('autocomplete'), 'off')
    assert.equal(
      await emptyListTitle.getAttribute('placeholder'),
      'Enter a card title',
    )
    const emptyListTitleBox = await emptyListTitle.boundingBox()
    assert.ok(
      emptyListFooter &&
        emptyListTitleBox &&
        emptyListTitleBox.x === emptyListFooter.x &&
        emptyListTitleBox.width === emptyListFooter.width,
      'The card title field aligns with the list footer',
    )
    assert.ok(
      await emptyColumn
        .getByRole('button', { name: 'Add card', exact: true })
        .isDisabled(),
    )
    await emptyColumn
      .getByRole('button', { name: 'Cancel', exact: true })
      .click()
    await emptyListAdd.waitFor({ state: 'visible' })
    assert.equal(await emptyColumn.locator('.BoardCards').textContent(), '')
    console.log('List actions: click, keyboard dismissal and Add card: pass')
    assert.ok(boardLoads.includes('/api/integrations/trello/boards/22222222'))
    const boardPhoto = await page
      .locator('.BoardViewTrello')
      .evaluate((element) => getComputedStyle(element).backgroundImage)
    assert.match(boardPhoto, /^url\("data:image\/png;base64,/u)
    const connectCovers = page.getByRole('button', {
      name: 'Connect Trello images',
    })
    await connectCovers.waitFor()
    assert.equal(await page.locator('.BoardCardCover').count(), 0)
    assert.deepEqual(coverRequests, [])
    await connectCovers.click()
    const coverConsent = context.waitForEvent('page')
    await page.getByRole('link', { name: 'Continue to Trello' }).click()
    const coverTab = await coverConsent
    await coverTab.getByText('Trello cover images connected.').waitFor()
    await coverTab.close()
    await page.waitForFunction(() => {
      const cover = document.querySelector<HTMLImageElement>('.BoardCardCover')
      return Boolean(cover?.naturalWidth)
    })
    assert.equal(connected, true)
    const offscreenImage = longCards.locator('.BoardCardCover')
    assert.equal(await offscreenImage.count(), 0)
    assert.deepEqual(coverRequests, [visibleCoverPath])
    await longCards.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await offscreenImage.waitFor()
    assert.equal(await offscreenImage.getAttribute('loading'), 'lazy')
    await page.waitForFunction(() => {
      const cover = document.querySelector<HTMLImageElement>(
        '.BoardCardCover[src$=".offscreen"]',
      )
      return Boolean(cover?.naturalWidth)
    })
    assert.deepEqual(coverRequests, [visibleCoverPath, offscreenCoverPath])
    const wrappedCard = lastLongCard
    await wrappedCard.and(longCards.locator('.BoardCardMeasured')).waitFor()
    assert.match(
      (await wrappedCard.getAttribute('class')) ?? '',
      /BoardCardMeasured/u,
    )
    const wrappedTitle = await wrappedCard
      .locator('.BoardCardTitle')
      .textContent()
    await page.addInitScript((title) => {
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof HTMLTextAreaElement &&
              node.name === 'measureTextBlockHeight' &&
              node.value === title
            )
              document.documentElement.dataset.wrappedTitleRemeasured = 'true'
          }
        }
      }).observe(document, { childList: true, subtree: true })
    }, wrappedTitle)
    await page.reload()
    await page
      .getByRole('heading', { exact: true, name: 'Engineering' })
      .waitFor()
    assert.equal(new URL(page.url()).hash, '#22222222')
    assert.ok(
      (await readBoardIcon(true)).includes(
        '<image href="data:image/png;base64,',
      ),
    )
    assert.deepEqual(proxiedLoads, [])
    const cover = page.locator('.BoardCardCover[src$=".visible"]')
    await cover.waitFor({ state: 'visible' })
    assert.equal(await cover.getAttribute('loading'), 'lazy')
    assert.equal(await cover.getAttribute('src'), backend + visibleCoverPath)
    const coverCard = cover.locator('..')
    const labels = coverCard.locator('.BoardCardLabels')
    await labels.waitFor()
    assert.equal(await labels.count(), 1)
    assert.deepEqual(
      await labels.getByRole('img').evaluateAll((elements) =>
        elements.map((element) => ({
          ariaLabel: element.getAttribute('aria-label'),
          className: element.className,
        })),
      ),
      [
        {
          ariaLabel: 'In progress',
          className: 'BoardCardLabel BoardCardLabel-yellow',
        },
        { ariaLabel: 'Urgent', className: 'BoardCardLabel BoardCardLabel-red' },
      ],
    )
    assert.equal(
      await labels.locator('..').evaluate((element) => {
        const children = Array.from(
          element.children,
          (child) => child.className,
        )
        return (
          children.indexOf('BoardCardLabels') <
          children.indexOf('BoardCardTitle')
        )
      }),
      true,
    )
    assert.equal(
      await page
        .locator('.BoardCard')
        .filter({ hasText: 'No activity' })
        .locator('.BoardCardLabels')
        .count(),
      0,
    )
    await page.getByText('Card with cover', { exact: true }).waitFor()
    const badges = page.locator('.BoardCardBadges')
    await badges.waitFor()
    assert.equal(await badges.count(), 1)
    assert.equal(
      await badges
        .getByRole('img', { exact: true, name: '3 comments' })
        .textContent(),
      '3',
    )
    assert.equal(
      await badges
        .getByRole('img', { exact: true, name: '1 attachment' })
        .textContent(),
      '1',
    )
    assert.equal(await page.locator('.BoardCardBadgeIcon').count(), 2)
    await longCards.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await wrappedCard.waitFor()
    const heightClasses = new Set<string>()
    for (const card of [coverCard, wrappedCard]) {
      const name = await card.getAttribute('name')
      assert.ok(name)
      await page.waitForFunction((cardName) => {
        const element = document.getElementsByName(cardName)[0]
        return element && getComputedStyle(element).contain === 'strict'
      }, name)
      assert.equal(await card.getAttribute('style'), null)
      const heightClass = await card.evaluate((element) =>
        Array.from(element.classList).find((name) =>
          name.startsWith('BoardCardHeight-'),
        ),
      )
      assert.ok(heightClass)
      heightClasses.add(heightClass)
      const heights = await card.evaluate((element) => {
        const style = getComputedStyle(element)
        const height = element.getBoundingClientRect().height
        const measured = Number.parseFloat(
          style.getPropertyValue('--BoardCardHeight'),
        )
        const titleHeight =
          element.querySelector('.BoardCardTitle')?.getBoundingClientRect()
            .height ?? 0
        if (!(element instanceof HTMLElement))
          throw new TypeError('Expected card button')
        element.style.contain = 'none'
        element.style.height = 'auto'
        const natural = element.getBoundingClientRect().height
        element.style.removeProperty('contain')
        element.style.removeProperty('height')
        return { height, measured, natural, titleHeight }
      })
      assert.equal(heights.height, heights.measured)
      assert.equal(heights.height, heights.natural)
      assert.ok(heights.titleHeight >= (card === wrappedCard ? 66 : 45))
    }
    assert.equal(heightClasses.size, 2)
    assert.equal(
      await page.locator('html').getAttribute('data-wrapped-title-remeasured'),
      null,
    )
    assert.equal(
      await wrappedCard
        .locator('.BoardCardLabels')
        .evaluate((element) => element.getBoundingClientRect().height),
      28,
    )
    await page.setViewportSize({ height: 720, width: 300 })
    assert.equal(
      await coverCard.evaluate((element) => getComputedStyle(element).contain),
      'none',
    )
    await page.setViewportSize({ height: 720, width: 1280 })

    const cardButton = page.getByRole('option', {
      exact: false,
      name: 'Card with cover',
    })
    const dialog = page.getByRole('dialog', { name: 'Card details' })
    const cardDetailWorkers = (): ReturnType<typeof page.workers> =>
      page
        .workers()
        .filter((worker) =>
          new URL(worker.url()).pathname.endsWith('/cardDetailWorkerMain.js'),
        )
    assert.equal(
      cardDetailWorkers().length,
      0,
      'Board overview leaves the card detail worker unloaded',
    )
    await cardButton.hover()
    await Promise.all([
      page.waitForRequest(
        (request) =>
          new URL(request.url()).pathname ===
            '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa' && request.method() === 'GET',
      ),
      page.mouse.down(),
    ])
    assert.equal(await dialog.count(), 0, 'Pointerdown only starts loading')
    assert.equal(
      cardDetailWorkers().length,
      0,
      'Pointerdown only prefetches card data',
    )
    assert.equal(await page.getByText('Loading card details…').count(), 0)
    await page.mouse.up()
    const cardHash = '#22222222/card/aaaaaaaaaaaaaaaaaaaaaaaa'
    await page.waitForURL((url) => url.hash === cardHash)
    const cardUrl = page.url()
    await page.getByText('Loading card details…', { exact: true }).waitFor()
    const dialogBeforeDetails = await dialog.count()
    const pendingImage = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname ===
        '/api/integrations/trello/attachment-image',
    )
    releaseDetails.resolve()
    await pendingImage
    const dialogBeforeImage = await dialog.count()
    releaseImage.resolve()
    assert.equal(dialogBeforeDetails, 0)
    assert.equal(dialogBeforeImage, 0)
    await dialog
      .getByText('Please review the attached design.', { exact: true })
      .waitFor()
    await dialog.getByRole('heading', { name: 'Card notes' }).waitFor()
    const [detailWorker] = cardDetailWorkers()
    assert.ok(detailWorker, 'Opening a card launches the detail worker')
    await dialog.getByText('A detailed description', { exact: false }).waitFor()
    const image = dialog.locator('.BoardDescriptionImage')
    const inlineImageSource = await image.getAttribute('src')
    assert.match(inlineImageSource || '', /^data:image\/png;base64,/u)
    assert.equal(
      await dialog
        .getByRole('region', { name: 'Comments and activity' })
        .getByRole('link', { exact: true, name: 'attached design' })
        .getAttribute('href'),
      'https://example.com/design',
    )
    assert.equal(
      await image.evaluate(async (element) => {
        const img = element as HTMLImageElement
        await img.decode()
        return img.naturalWidth
      }),
      2,
    )
    assert.equal(
      await image.evaluate((element) => element.getBoundingClientRect().height),
      3,
    )
    assert.equal(
      await dialog.getByRole('combobox', { name: 'Card list' }).inputValue(),
      initialListId,
    )
    const descriptionPreview = dialog.locator('.BoardDescriptionMarkdown')
    assert.equal(await descriptionPreview.count(), 1)
    const pastedLink = descriptionPreview.getByRole('link', {
      exact: true,
      name: pastedUrl,
    })
    assert.equal(await pastedLink.getAttribute('href'), pastedUrl)
    assert.equal(
      await descriptionPreview
        .getByRole('link', { exact: true, name: autolinkUrl })
        .getAttribute('href'),
      autolinkUrl,
    )
    assert.equal(
      await descriptionPreview
        .getByRole('link', { name: 'the roadmap' })
        .getAttribute('href'),
      markdownUrl,
    )
    const [linkedPage] = await Promise.all([
      page.waitForEvent('popup'),
      pastedLink.click(),
    ])
    await linkedPage.getByText('Board project', { exact: true }).waitFor()
    assert.equal(linkedPage.url(), pastedUrl)
    await linkedPage.close()
    const descriptionEdit = dialog.getByRole('button', {
      name: 'Edit',
    })
    assert.equal(
      await descriptionEdit.evaluate((button) => button.getAttribute('type')),
      'button',
    )
    await descriptionEdit.click()
    const descriptionSource = dialog.getByRole('textbox', {
      name: 'Markdown source',
    })
    assert.equal(await descriptionSource.inputValue(), description)
    // Record every value the worker writes over the user's text. Writing a
    // value older than the DOM moves the caret to the end.
    await descriptionSource.evaluate((element: HTMLTextAreaElement) => {
      const property = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )
      if (!property?.get || !property.set) throw new Error('No value property')
      const { get, set } = property
      const { dataset } = document.documentElement
      let overwrites = 0
      Object.defineProperty(element, 'value', {
        configurable: true,
        get(this: HTMLTextAreaElement): string {
          return get.call(this)
        },
        set(this: HTMLTextAreaElement, value: string): void {
          if (value !== get.call(this)) overwrites++
          dataset.descriptionOverwrites = String(overwrites)
          set.call(this, value)
        },
      })
      dataset.descriptionOverwrites = '0'
    })
    const caretOffset = '# Card'.length
    // Editing focuses the description after it renders.
    await descriptionSource.and(page.locator(':focus')).waitFor()
    await descriptionSource.evaluate(
      (element: HTMLTextAreaElement, offset) =>
        element.setSelectionRange(offset, offset),
      caretOffset,
    )
    const typedText = ' typed quickly in the middle'
    await page.keyboard.type(typedText)
    for (const _ of typedText) await page.keyboard.press('Backspace')
    assert.deepEqual(
      await descriptionSource.evaluate((element: HTMLTextAreaElement) => [
        element.value,
        element.selectionStart,
        element.selectionEnd,
      ]),
      [description, caretOffset, caretOffset],
      'Typing in the middle of the description keeps the caret there',
    )
    assert.deepEqual(moveRequests, [])
    await dialog.getByRole('button', { exact: true, name: 'Preview' }).click()
    await descriptionSource.waitFor({ state: 'detached' })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.dataset.descriptionOverwrites,
      ),
      '0',
      'Typed description text is never overwritten by stale renders',
    )
    process.stdout.write(
      'Card description keeps the caret while typing quickly: pass\n',
    )
    const designAttachment = dialog.getByRole('link', {
      exact: true,
      name: 'design.png',
    })
    assert.equal(await designAttachment.getAttribute('href'), attachmentUrl)
    const attachmentTrigger = dialog.getByRole('button', {
      name: 'Preview design.png',
    })
    const preview = page.getByRole('dialog', { name: 'Image preview' })
    const closePreview = preview.getByRole('button', {
      name: 'Close image preview',
    })
    assert.equal(
      originalImageLoads,
      0,
      'The original attachment is loaded on demand',
    )
    await attachmentTrigger.click()
    await closePreview.waitFor()
    assert.equal(
      await dialog.count(),
      0,
      'Card details are inert while previewing',
    )
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute('name') ===
        'board-image-preview-close',
    )
    const previewImage = preview.getByRole('img', { name: 'design.png' })
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLImageElement>('.BoardImagePreviewContent')
          ?.naturalWidth === 4,
    )
    assert.equal(originalImageLoads, 1)
    assert.deepEqual(directAttachmentRequests, [])
    assert.equal(await previewImage.count(), 1)
    await closePreview.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await dialog.waitFor()
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute('name') ===
        'board-attachment-image:0',
    )

    const descriptionImageTrigger = dialog.getByRole('button', {
      name: 'Preview Design diagram',
    })
    await descriptionImageTrigger.press('Enter')
    await closePreview.waitFor()
    const descriptionImage = preview.getByRole('img', {
      name: 'Design diagram',
    })
    assert.equal(await descriptionImage.getAttribute('src'), inlineImageSource)
    await page.mouse.click(2, 2)
    await preview.waitFor({ state: 'hidden' })
    await descriptionImageTrigger.waitFor()
    await descriptionImageTrigger.click()
    await closePreview.click()
    await preview.waitFor({ state: 'hidden' })
    await dialog.getByText('Created this card', { exact: true }).waitFor()
    await dialog.getByText('Just now', { exact: true }).waitFor()
    await dialog.getByText('1 minute ago', { exact: true }).waitFor()
    await dialog.getByRole('heading', { name: 'Card with cover' }).waitFor()
    assert.equal(
      await dialog
        .getByRole('button', { name: /^(Cancel|Save changes)$/u })
        .count(),
      0,
    )
    const dialogBox = await page.locator('.BoardDialog').boundingBox()
    assert.ok(
      dialogBox && dialogBox.width > 900,
      'Card detail uses the full board layout',
    )
    const main = await page.locator('.BoardDialogMain').boundingBox()
    const activity = await page.locator('.BoardDialogActivity').boundingBox()
    assert.ok(
      main && activity && activity.x >= main.x + main.width - 1,
      'Activity is right of description and attachments',
    )
    assert.equal(
      await dialog.evaluate(
        (element) => globalThis.getComputedStyle(element).backgroundColor,
      ),
      'rgba(0, 0, 0, 0.45)',
    )
    if (process.env.BOARD_DETAIL_SCREENSHOT)
      await page.screenshot({ path: process.env.BOARD_DETAIL_SCREENSHOT })
    await page.setViewportSize({ height: 844, width: 390 })
    // Read both sections in one layout snapshot because scroll anchoring
    // can move both of them between separate browser calls.
    const narrowLayout = await dialog.evaluate((element) => {
      const main = element.querySelector('.BoardDialogMain')
      const activity = element.querySelector('.BoardDialogActivity')
      if (!main || !activity) return undefined
      return {
        activityTop: activity.getBoundingClientRect().top,
        mainBottom: main.getBoundingClientRect().bottom,
      }
    })
    assert.ok(
      narrowLayout && narrowLayout.activityTop >= narrowLayout.mainBottom - 1,
      `Activity stacks below details on mobile (viewport=390x844, layout=${JSON.stringify(narrowLayout)})`,
    )
    const panel = await page.locator('.BoardDialog').boundingBox()
    assert.ok(
      panel && panel.x >= 0 && panel.x + panel.width <= 390,
      'Card detail fits mobile',
    )
    if (process.env.BOARD_DETAIL_MOBILE_SCREENSHOT)
      await page.screenshot({
        path: process.env.BOARD_DETAIL_MOBILE_SCREENSHOT,
      })
    const cardTitle = dialog.locator('.BoardDialogTitle > *')
    const titleClickPosition = await cardTitle.evaluate((element) => {
      const style = getComputedStyle(element)
      const text = document.createElement('canvas').getContext('2d')
      if (!text) throw new Error('Unable to measure the title text')
      text.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      return {
        x:
          Number.parseFloat(style.borderLeftWidth) +
          Number.parseFloat(style.paddingLeft) +
          text.measureText('Card').width,
        y: element.clientHeight / 2,
      }
    })
    await cardTitle.click({ position: titleClickPosition })
    const titleInput = dialog.getByRole('textbox', { name: 'Title' })
    await titleInput.and(page.locator(':focus')).waitFor()
    assert.deepEqual(
      await titleInput.evaluate((element: HTMLInputElement) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
      [4, 4],
      'The first click places the caret after Card',
    )
    process.stdout.write(
      'Card title places the caret on the first click: pass\n',
    )
    assert.equal(
      await titleInput.evaluate((element) => element.tagName),
      'TEXTAREA',
      'The dialog title is a textarea so a long title can wrap',
    )
    // Measure a long title without editing it: restore the original value afterward.
    const titleWrap = await titleInput.evaluate(
      (element: HTMLTextAreaElement) => {
        const original = element.value
        const lineHeight = Number.parseFloat(
          getComputedStyle(element).lineHeight,
        )
        element.value =
          'A very long card title that should wrap across several lines in the card dialog instead of being cut off or scrolled sideways'
        const measure = () => ({
          height: element.getBoundingClientRect().height,
          lineHeight,
          overflowsSideways: element.scrollWidth > element.clientWidth,
        })
        const focused = measure()
        element.blur()
        const unfocused = measure()
        element.value = original
        return { focused, unfocused }
      },
    )
    for (const [state, measured] of Object.entries(titleWrap)) {
      assert.ok(
        measured.height > measured.lineHeight * 2,
        `A long card title wraps across several lines when ${state === 'focused' ? 'focused' : 'not focused'}`,
      )
      assert.equal(
        measured.overflowsSideways,
        false,
        `A long card title does not scroll sideways when ${state === 'focused' ? 'focused' : 'not focused'}`,
      )
    }
    process.stdout.write('Card title wraps when long: pass\n')
    await dialog.waitFor()
    await page
      .locator('.BoardDialogOverlay')
      .click({ position: { x: 5, y: 5 } })
    await dialog.waitFor({ state: 'detached' })
    await page.waitForURL((url) => url.hash === '#22222222')
    await page.setViewportSize({ height: 720, width: 1280 })
    // Keyboard activation also loads and revalidates cached details.
    await page.evaluate(() => {
      const selector = '.BoardCardLoading [role="status"]'
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof Element &&
              (node.matches(selector) || node.querySelector(selector))
            ) {
              document.documentElement.dataset.cardLoadingShown = 'true'
              observer.disconnect()
              return
            }
          }
        }
      })
      observer.observe(document, { childList: true, subtree: true })
    })
    // Cards are not focus targets: focus their list and select the card.
    await cardButton.locator('xpath=..').focus()
    await cardButton.locator('xpath=..').press('Home')
    for (let index = 0; index < 20; index++) {
      if ((await cardButton.getAttribute('id')) === 'BoardCardActive') break
      await cardButton.locator('xpath=..').press('ArrowDown')
    }
    assert.equal(await cardButton.getAttribute('id'), 'BoardCardActive')
    await Promise.all([
      page.waitForRequest(
        (request) =>
          new URL(request.url()).pathname ===
            '/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa' && request.method() === 'GET',
      ),
      page.keyboard.press('Enter'),
    ])
    await dialog
      .getByText('Please review the attached design.', { exact: true })
      .waitFor()
    await dialog.getByRole('heading', { name: 'Card notes' }).waitFor()
    assert.equal(
      await page.locator('html').getAttribute('data-card-loading-shown'),
      null,
      'Opening cached details does not flash the loading toast',
    )
    await page.waitForFunction(
      () =>
        globalThis.document.activeElement?.getAttribute('role') === 'dialog',
    )
    const cachedTitle = dialog.getByRole('textbox', { name: 'Title' })
    assert.equal(await cachedTitle.isDisabled(), true)
    assert.equal(await descriptionEdit.isDisabled(), true)
    const dialogTop = () =>
      dialog
        .locator('.BoardDialogHeader')
        .evaluate((header) => header.getBoundingClientRect().top)
    const cachedHeaderTop = await dialogTop()
    releaseCardRefresh.resolve()
    await dialog
      .getByText('The design review is complete.', { exact: true })
      .waitFor()
    await dialog.getByRole('heading', { name: 'Follow-up' }).waitFor()
    assert.equal(
      await dialogTop(),
      cachedHeaderTop,
      'The card header stays in place as the refreshed description grows',
    )
    assert.equal(
      await dialog
        .getByRole('link', { exact: true, name: 'attached design' })
        .count(),
      0,
    )
    assert.equal(detailLoads, 2, 'Each opening makes one card details request')
    assert.equal(await cachedTitle.isEnabled(), true)
    assert.equal(await descriptionEdit.isEnabled(), true)
    assert.equal(imageLoads, 1, 'Revalidation reuses the cached Trello image')

    const commentInput = dialog.getByRole('textbox', {
      name: 'Write a comment',
    })
    const postComment = dialog.getByRole('button', { name: 'Post comment' })
    assert.equal(await postComment.isDisabled(), true)
    await commentInput.fill('   ')
    assert.equal(await postComment.isDisabled(), true)
    const commentText = `See [the project](${pastedUrl}) and [the roadmap](${markdownUrl}).\nThanks! [unsafe](javascript:alert(1)) ![external](https://example.com/image.png)`
    const renderedComment =
      'See the project and the roadmap.\nThanks! [unsafe](javascript:alert(1)) ![external](https://example.com/image.png)'
    await commentInput.fill(`  ${commentText}  `)
    await postComment.click()
    await dialog
      .getByRole('alert')
      .filter({ hasText: 'Trello is temporarily unavailable' })
      .waitFor()
    assert.equal(await commentInput.inputValue(), `  ${commentText}  `)
    await postComment.click()
    assert.equal(
      await dialog.getByRole('button', { name: 'Posting…' }).isDisabled(),
      true,
    )
    assert.equal(
      await dialog.getByText('Comment author', { exact: true }).count(),
      0,
    )
    releaseComment.resolve()
    await dialog.getByText('Comment author', { exact: true }).waitFor()
    const postedActivity = dialog.locator('.BoardActivityText').first()
    assert.equal(await postedActivity.textContent(), renderedComment)
    assert.equal(await postedActivity.getByRole('link').count(), 2)
    const projectLink = postedActivity.getByRole('link', {
      name: 'the project',
    })
    assert.equal(await projectLink.getAttribute('href'), pastedUrl)
    assert.equal(await projectLink.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(
      await postedActivity
        .getByRole('link', { name: 'the roadmap' })
        .getAttribute('href'),
      markdownUrl,
    )
    assert.equal(await commentInput.inputValue(), '')
    assert.deepEqual(commentRequests, [commentText, commentText])
    await page.waitForFunction(
      () =>
        globalThis.document.activeElement?.getAttribute('name') ===
        'board-comment-text',
    )

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await badges.getByRole('img', { exact: true, name: '4 comments' }).waitFor()
    await cardButton.click()
    await dialog.getByText('Comment author', { exact: true }).waitFor()
    assert.deepEqual(
      cardDetailWorkers(),
      [detailWorker],
      'Reopening a card reuses the detail worker',
    )
    assert.equal(await postedActivity.textContent(), renderedComment)
    await postedActivity.scrollIntoViewIfNeeded()
    const { x, y } = await postedActivity.evaluate((element) => {
      const text = element.firstChild
      if (!text) throw new Error('Expected posted comment text')
      const range = element.ownerDocument.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 'See'.length)
      const bounds = range.getBoundingClientRect()
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    })
    await page.mouse.dblclick(x, y)
    const selectedCommentText = await page.evaluate(() =>
      globalThis.getSelection()?.toString(),
    )
    assert.equal(
      selectedCommentText?.trimEnd(),
      'See',
      'Posted comment text can be selected with the mouse',
    )
    assert.equal(await projectLink.getAttribute('href'), pastedUrl)
    const [commentLinkPage] = await Promise.all([
      page.waitForEvent('popup'),
      projectLink.click(),
    ])
    await commentLinkPage.getByText('Board project', { exact: true }).waitFor()
    assert.equal(commentLinkPage.url(), pastedUrl)
    await commentLinkPage.close()
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await dialog.waitFor({ state: 'detached' })
    process.stdout.write(
      'Card comments: validation, failed write, retry, activity, badge, reopen, links and text selection: pass\n',
    )
    await cardButton.click()
    await descriptionEdit.click()
    const markdownSource = dialog.getByRole('textbox', {
      name: 'Markdown source',
    })
    const previousDescription = await markdownSource.inputValue()
    const beforeSelection = 'Unsaved description\n\n'
    const selection = 'Replace this'
    const afterSelection = `\n\n${previousDescription}`
    const descriptionDraft = beforeSelection + selection + afterSelection
    await markdownSource.fill(descriptionDraft)
    const paste = (
      input: Locator,
      image: boolean,
      name: string,
      start: number,
      end: number,
    ): Promise<boolean> =>
      input.evaluate(
        (element: HTMLTextAreaElement, { bytes, image, name, start, end }) => {
          const clipboardData = new DataTransfer()
          if (image) {
            element.setSelectionRange(start, end)
            clipboardData.items.add(
              new File([new Uint8Array(bytes)], name, { type: 'image/png' }),
            )
          } else {
            clipboardData.setData('text/plain', 'Ordinary pasted text')
            clipboardData.items.add(
              new File(['sample'], 'archive.zip', { type: 'application/zip' }),
            )
          }
          return element.dispatchEvent(
            new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData,
            }),
          )
        },
        {
          bytes: [...pastedImage],
          end,
          image,
          name,
          start,
        },
      )
    const pasteDescription = (image: boolean) =>
      paste(
        markdownSource,
        image,
        pastedAttachment.name,
        beforeSelection.length,
        beforeSelection.length + selection.length,
      )
    const assertDescriptionFocused = (message: string): Promise<void> =>
      markdownSource.evaluate((element, message) => {
        if (document.activeElement !== element) throw new Error(message)
      }, message)
    await assertDescriptionFocused('Description is focused before pasting')
    assert.equal(
      await pasteDescription(false),
      true,
      'Native text paste is allowed',
    )
    await pasteDescription(true)
    await dialog
      .getByRole('alert')
      .filter({ hasText: 'Trello rejected this attachment' })
      .waitFor()
    await assertDescriptionFocused(
      'Description stays focused after a failed upload',
    )
    assert.equal(uploadRequests, 1, 'Only supported files are uploaded')
    assert.equal(await markdownSource.inputValue(), descriptionDraft)
    await pasteDescription(true)
    await dialog
      .getByRole('status')
      .filter({ hasText: 'Uploading attachments' })
      .waitFor()
    assert.equal(
      await dialog.getByRole('button', { name: 'Close card' }).isDisabled(),
      true,
    )
    await assertDescriptionFocused('Description stays focused during an upload')
    releaseAttachment.resolve()
    const attachmentLink = dialog.getByRole('link', {
      name: pastedAttachment.name,
    })
    await attachmentLink.waitFor()
    assert.equal(
      await attachmentLink.getAttribute('href'),
      pastedAttachment.url,
    )
    const savedDescriptionWithImage =
      beforeSelection + pastedMarkdown + afterSelection
    assert.equal(await markdownSource.inputValue(), savedDescriptionWithImage)
    const caretAfterImage = (beforeSelection + pastedMarkdown).length
    await page.waitForFunction(
      (caret) => {
        const element = document.querySelector<HTMLTextAreaElement>(
          '[name="edit-card-desc"]',
        )
        return (
          element?.selectionStart === caret && element.selectionEnd === caret
        )
      },
      caretAfterImage,
      { timeout: 5000 },
    )
    await dialog
      .getByRole('status')
      .filter({ hasText: 'Uploading attachments' })
      .waitFor({ state: 'detached' })
    await assertDescriptionFocused('Description stays focused after an upload')
    await dialog.getByRole('button', { exact: true, name: 'Preview' }).click()
    const inlineImage = descriptionPreview.getByRole('img', {
      name: 'pasted.png',
    })
    await inlineImage.waitFor()
    const waitForImage = (selector: string) =>
      page.waitForFunction((value) => {
        const image = document.querySelector<HTMLImageElement>(value)
        return image && image.complete && image.naturalWidth > 0
      }, selector)
    await waitForImage('.BoardDescriptionImage[alt="pasted.png"]')
    assert.deepEqual(cardEdits.shift(), {
      desc: savedDescriptionWithImage,
      name: 'Card with cover',
    })
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await dialog.waitFor({ state: 'detached' })
    await waitForImage('.BoardCardCover[src$=".description"]')
    await badges
      .getByRole('img', { exact: true, name: '2 attachments' })
      .waitFor()
    await cardButton.click()
    await attachmentLink.waitFor()
    await inlineImage.waitFor()
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await dialog.waitFor({ state: 'detached' })
    process.stdout.write(
      'Card image paste: native text paste, upload failure, retry, Markdown selection, preview, cover, badge and reopen: pass\n',
    )
    await cardButton.click()
    await commentInput.fill('Screenshot\n\nReplace this\n\nSee above')
    const commentStart = 'Screenshot\n\n'.length
    await postComment.and(page.locator(':enabled')).waitFor()
    await paste(
      commentInput,
      true,
      commentAttachment.name,
      commentStart,
      commentStart + 'Replace this'.length,
    )
    const uploadingComment = dialog
      .getByRole('status')
      .filter({ hasText: 'Uploading attachments' })
    await uploadingComment.waitFor()
    assert.equal(await postComment.isDisabled(), true)
    releaseCommentAttachment.resolve()
    await uploadingComment.waitFor({ state: 'detached' })
    const commentWithImage = `Screenshot\n\n![comment.png](${commentAttachment.url})\n\nSee above`
    assert.equal(await commentInput.inputValue(), commentWithImage)
    assert.equal(
      await commentInput.evaluate(
        (element) => document.activeElement === element,
      ),
      true,
    )
    assert.equal(savedCardDescription, savedDescriptionWithImage)
    assert.deepEqual(commentRequests, [commentText, commentText])
    await postComment.click()
    const commentImage = dialog
      .locator('.BoardActivityText')
      .getByRole('img', { name: commentAttachment.name })
    await commentImage.waitFor()
    assert.equal(await commentImage.getAttribute('loading'), 'lazy')
    await waitForImage('.BoardActivityText img[alt="comment.png"]')
    assert.deepEqual(lazyImageIssues, [], 'Lazy images have reserved space')
    assert.deepEqual(commentRequests, [
      commentText,
      commentText,
      commentWithImage,
    ])
    assert.deepEqual(directAttachmentRequests, [])
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await dialog.waitFor({ state: 'detached' })
    await cardButton.click()
    await commentImage.waitFor()
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await dialog.waitFor({ state: 'detached' })
    process.stdout.write(
      'Comment image paste: upload, selection, submit and reopen: pass\n',
    )
    const draggedCard = page.locator(
      '[name="board-card:aaaaaaaaaaaaaaaaaaaaaaaa"]',
    )
    const emptyList = emptyColumn
    const dragCardToList = async (): Promise<void> => {
      const cardBox = await draggedCard.boundingBox()
      const listBox = await emptyList.boundingBox()
      assert.ok(cardBox && listBox, 'Card and destination list are visible')
      await page.mouse.move(
        cardBox.x + cardBox.width / 2,
        cardBox.y + cardBox.height / 2,
      )
      await page.mouse.down()
      await page.mouse.move(
        cardBox.x + cardBox.width / 2 + 20,
        cardBox.y + cardBox.height / 2,
        { steps: 3 },
      )
      await page.mouse.move(
        listBox.x + listBox.width / 2,
        listBox.y + listBox.height / 2,
        { steps: 5 },
      )
    }
    for (let index = 0; index < 2; index++) {
      await dragCardToList()
      await page.locator('.BoardCardsDropTarget').waitFor()
      assert.equal(
        await draggedCard.evaluate((element) =>
          element.className.includes('BoardCardDragging'),
        ),
        true,
      )
      await page.keyboard.press('Escape')
      await page.locator('.BoardCardsDropTarget').waitFor({ state: 'detached' })
      await page.mouse.up()
      assert.equal(
        await draggedCard.evaluate((element) =>
          element.className.includes('BoardCardDragging'),
        ),
        false,
      )
    }
    await dragCardToList()
    await page.locator('.BoardCardsDropTarget').waitFor()
    await page.mouse.move(5, 5)
    await page.mouse.up()
    await page.locator('.BoardCardsDropTarget').waitFor({ state: 'detached' })
    assert.deepEqual(moveRequests, [])
    assert.equal(
      await page.locator('.BoardCards').first().locator(draggedCard).count(),
      1,
    )
    await dragCardToList()
    await page.locator('.BoardCardsDropTarget').waitFor()
    const moved = page.waitForResponse(
      (response) => response.request().method() === 'PUT',
    )
    await page.mouse.up()
    await moved
    await page.locator('.BoardCardsDropTarget').waitFor({ state: 'detached' })
    assert.equal(await emptyList.locator(draggedCard).count(), 1)
    assert.deepEqual(moveRequests, [
      '/api/integrations/trello/cards/aaaaaaaaaaaaaaaaaaaaaaaa/list/cccccccccccccccccccccccc',
    ])
    await page
      .getByText('Loading…', { exact: true })
      .waitFor({ state: 'detached' })
    assert.equal(
      await page.evaluate(async () => {
        const cache = await globalThis.caches.open(
          'builtin.board-view.card-details-v1',
        )
        return (
          await cache.matchAll(
            'https://api.trello.com/1/cards/aaaaaaaaaaaaaaaaaaaaaaaa',
            { ignoreSearch: true },
          )
        ).length
      }),
      0,
      'Moving invalidates cached activity',
    )
    await draggedCard.click()
    await dialog
      .getByRole('combobox', { name: 'Card list' })
      .locator('option:checked')
      .filter({ hasText: 'Doing' })
      .waitFor({ state: 'attached' })
    assert.equal(imageLoads, 1, 'Moving a card keeps its cached image')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    process.stdout.write(
      'Card details: pointerdown, staged opening, stale-while-revalidate, cache invalidation, layout and dismissal: pass\n',
    )
    const title = page.getByRole('textbox', { exact: true, name: 'Card title' })
    for (const list of ['Todo', 'Doing', 'Todo']) {
      await page
        .locator(`.BoardAddCard[aria-label="Add a card to ${list}"]`)
        .click()
      await title.waitFor()
      await page.waitForFunction(
        () =>
          globalThis.document.activeElement?.getAttribute('name') ===
          'board-card-title',
        undefined,
        { timeout: 3000 },
      )
      await page.keyboard.press('N')
      await page.waitForFunction(
        (value) =>
          globalThis.document.querySelector<HTMLTextAreaElement>(
            '[name="board-card-title"]',
          )?.value === value,
        'N',
      )
      assert.equal(await title.inputValue(), 'N')
      await title.blur()
      await openBoardOptions()
      await page
        .getByRole('button', { ...boardOptionsButton, expanded: true })
        .waitFor()
      assert.equal(await title.inputValue(), 'N')
      await page
        .locator('.BoardCardComposer')
        .getByRole('button', {
          exact: true,
          name: 'Cancel',
        })
        .click()
      await title.waitFor({ state: 'detached' })
      await page
        .locator(`.BoardAddCard[aria-label="Add a card to ${list}"]`)
        .waitFor()
      await openBoardOptions()
      const refreshButton = page.getByRole('button', {
        exact: true,
        name: 'Refresh board',
      })
      const refreshed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          '/api/integrations/trello/boards/22222222',
      )
      await refreshButton.click()
      await refreshed
      await openBoardOptions()
      await page.waitForFunction(() => {
        const button = globalThis.document.querySelector<HTMLButtonElement>(
          'button[name="board-refresh"]',
        )
        return button && !button.disabled
      })
      assert.equal(await title.count(), 0)
      await page
        .getByRole('button', { ...boardOptionsButton, expanded: true })
        .click()
    }
    process.stdout.write('Add card focuses title on open and reopen: pass\n')
    await openBoardOptions()
    const refresh = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname ===
          '/api/integrations/trello/boards/22222222',
    )
    await page
      .getByRole('button', { exact: true, name: 'Refresh board' })
      .click()
    await refresh
    assert.deepEqual(proxiedLoads, [])
    await openBoardOptions()
    await page
      .getByRole('button', { exact: true, name: 'Connect another board' })
      .click()
    await page.waitForFunction(() =>
      [...globalThis.document.querySelectorAll('head link[rel="icon"]')].every(
        (icon) => !icon.getAttribute('href')?.startsWith('data:image/svg+xml,'),
      ),
    )
    assert.deepEqual(
      await page
        .locator('head link[rel~="icon"]')
        .evaluateAll((icons) => icons.map((icon) => icon.getAttribute('href'))),
      originalIcons,
    )
    empty = true
    await page
      .getByRole('button', { exact: true, name: 'Connect Trello' })
      .click()
    await page.getByText('No open boards found.', { exact: false }).waitFor()
    const rememberedTile = page.locator(
      '.BoardRemembered button[name="board-select:22222222"]',
    )
    assert.equal(await rememberedTile.innerText(), 'Engineering')
    assert.equal(await rememberedTile.getAttribute('class'), 'BoardTile')
    assert.equal(
      await rememberedTile.getAttribute('aria-label'),
      'Open remembered board Engineering',
    )
    await page.setViewportSize({ height: 844, width: 390 })
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    let rememberedTileFocused = false
    for (let index = 0; index < 100 && !rememberedTileFocused; index++) {
      await page.keyboard.press('Tab')
      rememberedTileFocused = await rememberedTile.evaluate(
        (element) => globalThis.document.activeElement === element,
      )
    }
    assert.equal(
      rememberedTileFocused,
      true,
      'Remembered board is keyboard reachable',
    )
    assert.equal(
      await rememberedTile.evaluate(
        (element) => globalThis.getComputedStyle(element).outlineStyle,
      ),
      'solid',
    )
    const rememberedTileBox = await rememberedTile.boundingBox()
    assert.ok(
      rememberedTileBox &&
        rememberedTileBox.x >= 0 &&
        rememberedTileBox.x + rememberedTileBox.width <= 390,
      'Remembered board tile fits a narrow viewport',
    )
    if (process.env.BOARD_REMEMBERED_SCREENSHOT)
      await page.screenshot({ path: process.env.BOARD_REMEMBERED_SCREENSHOT })
    const disconnectedPage = await context.newPage()
    await disconnectedPage.route(
      `${backend}/api/integrations/trello/boards/22222222?covers=lazy`,
      (route) =>
        route.fulfill({
          json: { code: 'TRELLO_CONNECTION_REQUIRED' },
          status: 409,
        }),
    )
    await disconnectedPage.goto(new URL('boards/#22222222', baseUrl).href)
    const disconnectedTile = disconnectedPage.getByRole('button', {
      exact: true,
      name: 'Open remembered board Engineering',
    })
    assert.equal(await disconnectedTile.innerText(), 'Engineering')
    assert.equal(
      await disconnectedTile.getAttribute('name'),
      'board-select:22222222',
    )
    await disconnectedPage.close()
    await page.setViewportSize({ height: 720, width: 1280 })
    fail = true
    await page
      .getByRole('button', { exact: true, name: 'Refresh boards' })
      .click()
    await page.getByRole('alert').waitFor()
    fail = false
    empty = false
    await page.getByRole('button', { exact: true, name: 'Try again' }).click()
    await page.getByRole('alert').waitFor({ state: 'detached' })
    await page.waitForFunction(() => {
      return globalThis.document.querySelectorAll('.BoardTile').length === 3
    })
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(await page.locator('.BoardTile').count(), 3)
    await page.setViewportSize({ height: 844, width: 390 })
    if (process.env.BOARD_SELECTION_SCREENSHOT)
      await page.screenshot({ path: process.env.BOARD_SELECTION_SCREENSHOT })
    const box = await page.locator('.BoardTileGrid').boundingBox()
    assert.ok(
      box && box.x >= 0 && box.x + box.width <= 390,
      'Board selector fits a narrow viewport',
    )
    await page
      .getByRole('button', {
        name: 'Open Long board name with a gradient background',
      })
      .click()
    await page
      .getByRole('heading', { exact: true, name: 'Engineering' })
      .waitFor()
    assert.equal(
      await page.locator('.BoardViewTrello').evaluate(
        (element) =>
          (
            element as unknown as {
              style: { backgroundImage: string }
            }
          ).style.backgroundImage,
      ),
      'linear-gradient(135deg, rgb(168, 43, 224), rgb(255, 88, 176))',
    )
    assert.equal(
      await page.locator('.BoardViewTrello').evaluate(
        (element) =>
          (
            element as unknown as {
              style: { backgroundColor: string }
            }
          ).style.backgroundColor,
      ),
      'rgb(255, 88, 176)',
    )
    await page.getByRole('button', { name: 'More board options' }).focus()
    await page.keyboard.press('Shift+Tab')
    assert.ok(
      await boardSearch.evaluate(
        (element) =>
          globalThis.getComputedStyle(element).outlineStyle === 'solid',
      ),
      'The toolbar search is reachable by keyboard with visible focus',
    )
    await boardSearch.fill('cover')
    await page
      .getByRole('button', { name: 'Card with cover Engineering · Todo' })
      .waitFor()
    const searchResults = page.locator('.BoardSearchResults')
    const cardSuggestion = searchResults
      .getByRole('group', { name: 'Cards' })
      .getByRole('button', { name: 'Card with cover Engineering · Todo' })
    assert.equal(
      await cardSuggestion.locator('.BoardSearchResultTitle').innerText(),
      'Card with cover',
    )
    assert.equal(
      await cardSuggestion.locator('.BoardSearchResultContext').innerText(),
      'Engineering · Todo',
    )
    assert.ok(await cardSuggestion.locator('.BoardSearchCardIcon').isVisible())
    const toolbar = page.locator('.BoardToolbar')
    for (const width of [390, 601, 1280]) {
      await page.setViewportSize({ height: 844, width })
      await page.waitForFunction(
        (width) => globalThis.innerWidth === width,
        width,
      )
      const layout = await toolbar.evaluate((element) => {
        const measure = (target: Element) => {
          const { left, right, width } = target.getBoundingClientRect()
          return { left, right, width }
        }
        const input = element.querySelector('.BoardSearchInput')
        const results = element.querySelector('.BoardSearchResults')
        if (!input || !results) {
          throw new Error('Expected the toolbar search input and results')
        }
        return {
          viewport: globalThis.innerWidth,
          columns: getComputedStyle(element).gridTemplateColumns,
          toolbar: measure(element),
          input: measure(input),
          results: measure(results),
        }
      })
      const details = `${width}px viewport: ${JSON.stringify(layout)}`
      assert.ok(
        layout.results.width > 0 &&
          layout.results.left >= layout.toolbar.left &&
          layout.results.right <= layout.toolbar.right,
        `Search results fit in a ${details}`,
      )
      if (width > 600) {
        const center = (layout.toolbar.left + layout.toolbar.right) / 2
        assert.ok(
          Math.abs((layout.input.left + layout.input.right) / 2 - center) < 1,
          `Search input is centered in a ${details}`,
        )
        assert.ok(
          Math.abs((layout.results.left + layout.results.right) / 2 - center) <
            1,
          `Search results are centered in a ${details}`,
        )
      }
    }
    const gradientIcon = await readBoardIcon()
    assert.ok(gradientIcon.includes('stop-color="#a82be0"'))
    assert.ok(gradientIcon.includes('stop-color="#ff58b0"'))
    await addCard.click()
    await longCards.evaluate((element) => {
      element.scrollTop = 0
    })
    const add = page.getByRole('button', { exact: true, name: 'Add card' })
    const emptyTitleBox = await title.boundingBox()
    await title.fill('1'.repeat(120))
    await add.and(page.locator(':enabled')).waitFor()
    const wrappedTitleBox = await title.boundingBox()
    assert.ok(
      emptyTitleBox &&
        wrappedTitleBox &&
        wrappedTitleBox.height > emptyTitleBox.height,
      'The title grows when an unbroken word wraps',
    )
    assert.equal(wrappedTitleBox.width, emptyTitleBox.width)
    await title.selectText()
    await title.press('Backspace')
    await add.and(page.locator(':disabled')).waitFor()
    assert.equal(await title.inputValue(), '')
    assert.equal((await title.boundingBox())?.height, emptyTitleBox.height)
    await title.press('Enter')
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>('.BoardCardTitleInput')
          ?.value === '',
    )
    assert.equal(createRequests.length, 0)
    process.stdout.write('Add card title grows and shrinks with text: pass\n')
    const draft = 'Retained Trello draft'
    await title.fill(draft)
    await add.and(page.locator(':enabled')).waitFor()
    await title.selectText()
    await title.press('Enter')
    const reconnect = page.getByRole('button', {
      exact: true,
      name: 'Reconnect Trello',
    })
    await reconnect.waitFor()
    await page
      .getByRole('alert')
      .filter({ hasText: 'Trello denied access to add this card' })
      .waitFor()
    assert.equal(await title.inputValue(), draft)
    assert.equal(await longCards.evaluate((element) => element.scrollTop), 0)
    const composer = page.locator('.BoardCardComposer')
    const composerBox = await composer.boundingBox()
    const reconnectBox = await reconnect.boundingBox()
    assert.ok(
      composerBox &&
        reconnectBox &&
        reconnectBox.x >= composerBox.x &&
        reconnectBox.x + reconnectBox.width <=
          composerBox.x + composerBox.width,
      'Reconnect fits inside the composer at a narrow viewport',
    )
    if (process.env.BOARD_RECONNECT_SCREENSHOT)
      await page.screenshot({ path: process.env.BOARD_RECONNECT_SCREENSHOT })
    await title.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    const continueToTrello = page.getByRole('link', {
      name: 'Continue to Trello',
    })
    await continueToTrello.waitFor()
    assert.equal(await add.isDisabled(), true)
    await page.getByRole('button', { name: 'Stop waiting' }).click()
    await reconnect.waitFor()
    assert.equal(await title.inputValue(), draft)
    assert.equal(createRequests.length, 1)
    await reconnect.click()
    const authorized = context.waitForEvent('page')
    await continueToTrello.click()
    const authorizationTab = await authorized
    await authorizationTab.getByText('Trello connected.').waitFor()
    await authorizationTab.close()
    await continueToTrello.waitFor({ state: 'detached' })
    assert.equal(await title.inputValue(), draft)
    assert.equal(
      createRequests.length,
      1,
      'Reconnecting does not submit the draft',
    )
    await title.press('Control+Enter')
    const addedCard = longCards.getByRole('option', { name: draft })
    await longCards.and(page.locator(':focus')).waitFor({ timeout: 5000 })
    await addedCard
      .and(page.locator('#BoardCardActive'))
      .waitFor({ timeout: 5000 })
    assert.ok((await longCards.locator('.BoardCard').count()) < 20)
    await page.waitForFunction(
      () => {
        const card = document.querySelector(
          '[name="board-card:recovered-card"]',
        )
        const cards = card?.closest('.BoardCards')
        if (!card || !cards) return false
        const cardBounds = card.getBoundingClientRect()
        const listBounds = cards.getBoundingClientRect()
        return (
          cards.scrollHeight > cards.clientHeight &&
          cards.scrollHeight - cards.clientHeight - cards.scrollTop <= 1 &&
          cardBounds.top >= listBounds.top &&
          cardBounds.bottom <= listBounds.bottom
        )
      },
      undefined,
      { timeout: 5000 },
    )
    assert.deepEqual(createRequests, [
      { idList: 'dddddddddddddddddddddddd', name: draft },
      { idList: 'dddddddddddddddddddddddd', name: draft },
    ])
    process.stdout.write('Add card recovers from Trello write denial: pass\n')

    // Search from a different board and open the copied card URL in a new tab.
    await boardSearch.fill('')
    await page.locator('.BoardSearchResults').waitFor({ state: 'detached' })
    await boardSearch.fill('cover')
    const cardResult = page.getByRole('button', {
      name: 'Card with cover Engineering · Todo',
    })
    await cardResult.click()
    await page.waitForURL((url) => url.hash === cardHash)
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await page.waitForURL((url) => url.hash === '#22222222')

    const directPage = await context.newPage()
    coveredCardListId = initialListId
    const deepLink = new URL(cardUrl)
    deepLink.searchParams.set('card-url-test', 'retained')
    await directPage.goto(deepLink.href)
    const directDialog = directPage.getByRole('dialog', {
      name: 'Card details',
    })
    const directTitle = directDialog.getByRole('textbox', { name: 'Title' })
    await directTitle.waitFor()
    await directPage.reload()
    await directTitle.and(directPage.locator('textarea:enabled')).waitFor()
    assert.equal(await directTitle.inputValue(), 'Card with cover')
    await directTitle.fill('Renamed card')
    const savedTitle = directPage.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname.endsWith(
          '/cards/aaaaaaaaaaaaaaaaaaaaaaaa',
        ),
    )
    await directTitle.blur()
    assert.equal((await savedTitle).ok(), true)
    await directDialog.getByRole('heading', { name: 'Renamed card' }).waitFor()
    await directDialog
      .getByText('Saving…', { exact: true })
      .waitFor({ state: 'detached' })
    assert.deepEqual(cardEdits, [
      {
        desc: savedDescriptionWithImage,
        name: 'Renamed card',
      },
    ])
    await directPage
      .locator('[name="board-card:aaaaaaaaaaaaaaaaaaaaaaaa"]')
      .filter({ hasText: 'Renamed card' })
      .waitFor()
    await directDialog.getByRole('button', { name: 'Edit' }).click()
    const directMarkdownSource = directDialog.getByRole('textbox', {
      name: 'Markdown source',
    })
    await directMarkdownSource.focus()
    const loadedDescription = await directMarkdownSource.evaluate(
      (element: HTMLTextAreaElement) => {
        const { value } = element
        element.setSelectionRange(value.length, value.length)
        return value
      },
    )
    assert.equal(loadedDescription, savedDescriptionWithImage)
    await directMarkdownSource.press('Enter')
    assert.equal(
      await directMarkdownSource.inputValue(),
      `${loadedDescription}\n`,
    )
    assert.equal(cardEdits.length, 1, 'Plain Enter leaves the draft unsaved')
    const updatedDescription = '# Saved with shortcut\nSecond line'
    await directMarkdownSource.fill(updatedDescription)
    const savedDescription = directPage.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname.endsWith(
          '/cards/aaaaaaaaaaaaaaaaaaaaaaaa',
        ),
    )
    await directMarkdownSource.press('Control+Enter')
    assert.equal((await savedDescription).ok(), true)
    await directDialog
      .getByRole('heading', { name: 'Saved with shortcut' })
      .waitFor()
    await directMarkdownSource.waitFor({ state: 'detached' })
    assert.deepEqual(cardEdits.slice(1), [
      { desc: updatedDescription, name: 'Renamed card' },
    ])
    process.stdout.write('Card description saves with Ctrl+Enter: pass\n')
    await directDialog.getByRole('button', { name: 'Close card' }).click()
    await directPage.waitForURL((url) => url.hash === '#22222222')
    const boardUrl = new URL(directPage.url())
    assert.equal(boardUrl.pathname, deepLink.pathname)
    assert.equal(boardUrl.search, deepLink.search)
    await directDialog.waitFor({ state: 'detached' })
    await directPage.setViewportSize({ height: 844, width: 390 })
    // A phone keeps the board title and search in one compact toolbar row,
    // and leaves the next column visibly peeking in for horizontal scrolling.
    const mobileBoard = await directPage.evaluate(() => {
      const viewportHeight = globalThis.innerHeight
      const toolbar = document.querySelector('.BoardToolbar')
      const columns = document.querySelector('.BoardColumns')
      const cards = document.querySelector('.BoardCards')
      const view = document.querySelector('.BoardView')
      if (!toolbar || !columns || !cards || !view) {
        throw new Error('Expected the board view, toolbar, columns and cards')
      }
      const visibleColumns = [...document.querySelectorAll('.BoardColumn')]
        .map((column) => column.getBoundingClientRect())
        .filter((rect) => rect.right > 0 && rect.left < globalThis.innerWidth)
      const secondColumn = visibleColumns[1]
      return {
        cardListWidth: cards.clientWidth,
        columnOverscroll: getComputedStyle(columns).overscrollBehaviorY,
        peekWidth: secondColumn
          ? Math.min(secondColumn.right, globalThis.innerWidth) -
            Math.max(secondColumn.left, 0)
          : 0,
        toolbarHeight: toolbar.getBoundingClientRect().height,
        viewportHeight,
        viewportOverscroll: getComputedStyle(view).overscrollBehaviorY,
      }
    })
    assert.ok(
      mobileBoard.toolbarHeight <= mobileBoard.viewportHeight * 0.1,
      `The mobile toolbar uses one compact row (${JSON.stringify(mobileBoard)})`,
    )
    assert.ok(
      mobileBoard.peekWidth >= 24,
      `The next board column peeks into a phone viewport (${JSON.stringify(mobileBoard)})`,
    )
    assert.ok(
      mobileBoard.cardListWidth >= 268,
      `Cards keep the measured layout width on a phone (${JSON.stringify(mobileBoard)})`,
    )
    assert.equal(mobileBoard.viewportOverscroll, 'contain')
    assert.equal(mobileBoard.columnOverscroll, 'contain')
    if (process.env.BOARD_MOBILE_TOOLBAR_SCREENSHOT)
      await directPage.screenshot({
        path: process.env.BOARD_MOBILE_TOOLBAR_SCREENSHOT,
      })
    const breadcrumb = directPage.getByRole('navigation', {
      name: 'Breadcrumb',
    })
    const boardHeading = breadcrumb.getByRole('heading', {
      level: 1,
      name: 'Engineering',
    })
    const boardsLink = breadcrumb.getByRole('link', {
      exact: true,
      name: 'Boards',
    })
    const currentBoardLink = boardHeading.getByRole('link', {
      name: 'Engineering',
    })
    await currentBoardLink.waitFor()
    assert.equal(
      await currentBoardLink.evaluate(
        (link) => (link as HTMLAnchorElement).href,
      ),
      boardUrl.href,
    )
    assert.equal(await boardsLink.getAttribute('href'), '#')
    await currentBoardLink.press('Enter')
    assert.equal(directPage.url(), boardUrl.href)
    const headingFont = await boardHeading.evaluate((heading) => {
      const { fontSize, fontWeight } = getComputedStyle(heading)
      return { fontSize, fontWeight }
    })
    assert.deepEqual(
      await boardsLink.evaluate((link) => {
        const { fontSize, fontWeight } = getComputedStyle(link)
        return { fontSize, fontWeight }
      }),
      headingFont,
      'Boards and the current board title share the same typography',
    )
    const cardTile = directPage.locator(
      '[name="board-card:aaaaaaaaaaaaaaaaaaaaaaaa"]',
    )
    await cardTile.click()
    const cardActions = directDialog.getByRole('button', {
      name: 'More card actions',
    })
    const actionPanel = directDialog.getByRole('group', {
      name: 'Card actions',
    })
    await cardActions.focus()
    await directPage.keyboard.press('Enter')
    await actionPanel.waitFor()
    await directPage.keyboard.press('Escape')
    await actionPanel.waitFor({ state: 'detached' })
    assert.equal(
      await cardActions.evaluate((button) => button === document.activeElement),
      true,
    )
    await cardActions.click()
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await actionPanel.getByRole('button', { name: 'Copy card link' }).click()
    await directDialog.getByText('Card link copied.', { exact: true }).waitFor()
    assert.equal(
      await directPage.evaluate(() =>
        globalThis.navigator.clipboard.readText(),
      ),
      deepLink.href,
    )
    await cardActions.click()
    assert.ok(
      await actionPanel.evaluate((panel) => {
        const bounds = panel.getBoundingClientRect()
        return bounds.left >= 0 && bounds.right <= globalThis.innerWidth
      }),
    )
    await actionPanel.getByRole('button', { name: 'Move to list' }).click()
    await actionPanel
      .getByRole('button', { exact: true, name: 'Doing' })
      .click()
    const cardList = directDialog.getByRole('combobox', { name: 'Card list' })
    const selectedList = cardList.locator('option:checked')
    const cardInDoing = directPage
      .locator('.BoardCards')
      .nth(1)
      .locator(cardTile)
    await cardInDoing.waitFor()
    assert.equal(await selectedList.textContent(), 'Doing')
    const movesBeforeSelect = moveRequests.length
    rejectNextMove = true
    await cardList.selectOption({ label: 'Todo' })
    await directDialog.getByRole('alert').waitFor()
    assert.equal(await selectedList.textContent(), 'Doing')
    assert.equal(await cardInDoing.count(), 1)
    await cardList.selectOption({ label: 'Todo' })
    await directPage.locator('.BoardCards').first().locator(cardTile).waitFor()
    assert.equal(await selectedList.textContent(), 'Todo')
    assert.deepEqual(moveRequests.slice(movesBeforeSelect), [
      `/api/integrations/trello/cards/aaaaaaaaaaaaaaaaaaaaaaaa/list/${initialListId}`,
      `/api/integrations/trello/cards/aaaaaaaaaaaaaaaaaaaaaaaa/list/${initialListId}`,
    ])
    await cardActions.click()
    await actionPanel.getByRole('button', { name: 'Archive card' }).click()
    await directDialog
      .getByRole('alert')
      .getByText('Trello is temporarily unavailable.', { exact: false })
      .waitFor()
    assert.equal(await cardTile.count(), 1)
    await cardActions.click()
    await actionPanel.getByRole('button', { name: 'Archive card' }).click()
    await directDialog.waitFor({ state: 'detached' })
    await cardTile.waitFor({ state: 'detached' })
    await directPage.waitForURL((url) => url.hash === '#22222222')
    await directPage.reload()
    await directPage.getByRole('option', { name: 'No activity' }).waitFor()
    assert.equal(await cardTile.count(), 0)
    assert.equal(archiveRequests, 2)
    process.stdout.write(
      'Card actions: keyboard dismissal, copy link, list selector and archive with retry: pass\n',
    )
    await directPage.getByRole('searchbox', { name: 'Search boards' }).focus()
    await directPage.keyboard.press('Shift+Tab')
    assert.ok(
      await currentBoardLink.evaluate(
        (link) => link === globalThis.document.activeElement,
      ),
      'The current board link is keyboard reachable',
    )
    await directPage.keyboard.press('Shift+Tab')
    assert.ok(
      await boardsLink.evaluate(
        (link) =>
          link === globalThis.document.activeElement &&
          globalThis.getComputedStyle(link).outlineStyle === 'solid',
      ),
      'Boards is keyboard reachable with visible focus',
    )
    await directPage.keyboard.press('Enter')
    await directPage
      .getByRole('button', { name: 'Open Engineering', exact: true })
      .waitFor()
    assert.equal(await breadcrumb.count(), 0)
    assert.equal(
      directPage.url(),
      new URL(deepLink.pathname + deepLink.search, deepLink).href,
    )
    assert.deepEqual(
      await readBoardBackground(directPage),
      listBackground,
      'Returning from board detail restores the boards list background',
    )
    await directPage.close()
    process.stdout.write(
      'Card URLs: click, search, direct navigation, reload and dismissal: pass\n',
    )

    holdRevalidation = true
    await Promise.all([
      page.waitForRequest(
        (request) =>
          new URL(request.url()).pathname === '/1/members/me/boards' &&
          request.method() === 'GET',
      ),
      page.goto(new URL('board/', baseUrl).href),
    ])
    await page
      .getByRole('button', { name: 'Open Engineering', exact: true })
      .waitFor()
    await tilePhoto.evaluate((element) =>
      (element as HTMLImageElement).decode(),
    )
    releaseRevalidation.resolve()
    await page
      .getByRole('button', { name: 'Open Engineering updated', exact: true })
      .waitFor()
    assert.equal(
      await page
        .getByRole('button', { name: 'Open Engineering', exact: true })
        .count(),
      0,
    )
    process.stdout.write(
      'Board picker restores photos before revalidation and applies updated Trello boards: pass\n',
    )
    process.stdout.write(
      'standalone Trello discovery, board favicons, clickable board tiles, empty state and retry: pass\n',
    )

    archived = false
    cardEdits.length = 0
    savedCardDescription = undefined
    coveredCardListId = initialListId
    holdRevalidation = false
    const homeUrl = new URL('?test-board-route=retained', baseUrl)
    await page.goto(homeUrl.href)
    const boardsTab = page.getByRole('tab', { exact: true, name: 'Boards' })
    if ((await boardsTab.getAttribute('aria-selected')) !== 'true')
      await boardsTab.click()
    await page
      .getByRole('button', { exact: true, name: 'Open Engineering' })
      .click()

    const homeBoardUrl = new URL('boards/', baseUrl)
    homeBoardUrl.search = homeUrl.search
    homeBoardUrl.hash = '#22222222'
    await page.waitForURL(homeBoardUrl.href)
    await page.evaluate(() =>
      caches.delete('builtin.board-view.board-snapshots-v1'),
    )
    // Record when the board view and its loading status first render.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('boardLoadingProbe')) return
      sessionStorage.removeItem('boardLoadingProbe')
      const probe = globalThis as typeof globalThis & {
        boardStatusShownAt?: number
        boardViewShownAt?: number
      }
      const observer = new MutationObserver(() => {
        if (!probe.boardViewShownAt && document.querySelector('.BoardView'))
          probe.boardViewShownAt = performance.now()
        if (document.querySelector('.BoardStatus')) {
          probe.boardStatusShownAt = performance.now()
          observer.disconnect()
        }
      })
      observer.observe(document, { childList: true, subtree: true })
    })
    await page.evaluate(() => sessionStorage.setItem('boardLoadingProbe', '1'))
    const initialBoard = Promise.withResolvers<void>()
    pendingInitialBoard = initialBoard.promise
    try {
      await page.reload()
      await page
        .locator('.BoardStatus')
        .filter({ hasText: 'Loading…' })
        .waitFor()
      const loadingStatusDelay = await page.evaluate(() => {
        const { boardStatusShownAt, boardViewShownAt } =
          globalThis as typeof globalThis & {
            boardStatusShownAt?: number
            boardViewShownAt?: number
          }
        return Number(boardStatusShownAt) - Number(boardViewShownAt)
      })
      assert.ok(
        loadingStatusDelay >= 400,
        `Slow board loads delay the loading status, got ${loadingStatusDelay}ms`,
      )
      assert.equal(
        await page
          .getByRole('button', { exact: true, name: 'Connect Trello' })
          .count(),
        0,
      )
    } finally {
      pendingInitialBoard = undefined
      initialBoard.resolve()
    }
    await page
      .getByRole('heading', { exact: true, name: 'Engineering' })
      .waitFor()

    const warmReload = Promise.withResolvers<void>()
    pendingInitialBoard = warmReload.promise
    try {
      boardName = 'Engineering renamed in Trello'
      await page.reload()
      await page
        .getByRole('heading', { exact: true, name: 'Engineering' })
        .waitFor()
      await cardButton.waitFor()
      assert.equal(
        await page
          .locator('.BoardStatus')
          .filter({ hasText: 'Loading…' })
          .count(),
        0,
      )
    } finally {
      pendingInitialBoard = undefined
      warmReload.resolve()
    }
    await page.getByRole('heading', { exact: true, name: boardName }).waitFor()
    process.stdout.write(
      'Board reload shows a snapshot before Trello responds and applies changes: pass\n',
    )

    await cardButton.click()
    const cardDetailUrl = new URL(homeBoardUrl)
    cardDetailUrl.hash = cardHash
    await page.waitForURL(cardDetailUrl.href)
    await page.reload()
    await dialog
      .getByRole('heading', { exact: true, name: 'Card with cover' })
      .waitFor()
    await dialog.getByRole('button', { name: 'Close card' }).click()
    await page.waitForURL(homeBoardUrl.href)
    process.stdout.write(
      'Standalone homepage: board and card URLs survive reload\n',
    )

    const originalCard = page.getByRole('option', {
      exact: true,
      name: 'No activity',
    })
    await page.locator('.BoardCards').first().locator(originalCard).waitFor()
    externalCardEdit = true
    const renamedCard = page.getByRole('option', {
      exact: true,
      name: 'Edited in Trello',
    })
    await page
      .locator('.BoardCards')
      .nth(1)
      .locator(renamedCard)
      .waitFor({ timeout: 35_000 })
    assert.equal(await originalCard.count(), 0)
    assert.equal(page.url(), homeBoardUrl.href)
    process.stdout.write('Open board applies external card edits and moves\n')

    await page.locator('.Workbench.AiNativeLayout').waitFor()
    await page.getByRole('button', { exact: true, name: 'Settings' }).click()
    await page.getByRole('menuitem', { exact: true, name: 'Layout' }).hover()
    await page.getByRole('menuitem', { exact: true, name: 'IDE' }).click()
    await page.waitForURL(homeUrl.href, { timeout: 5_000 })
    await page.locator('.Workbench.IdeLayoutFromAi').waitFor()
    const titleBar = page.getByRole('contentinfo', { name: 'Title Bar' })
    await titleBar.waitFor()
    const boardView = page.locator('.BoardView')
    await boardView.waitFor({ state: 'detached' })
    const selectedExplorer = page.getByRole('tab', {
      exact: true,
      name: 'Explorer',
      selected: true,
    })
    await selectedExplorer.waitFor()
    await page.reload()
    await titleBar.waitFor()
    assert.equal(await page.locator('.Workbench.AiNativeLayout').count(), 0)
    await selectedExplorer.waitFor()
    assert.equal(await boardView.count(), 0)
    process.stdout.write('Switch from an open board to the IDE layout: pass\n')
  } finally {
    releaseDetails.resolve()
    releaseCardRefresh.resolve()
    releaseImage.resolve()
    releasePhoto.resolve()
    releaseRevalidation.resolve()
    await context.close()
  }
}
