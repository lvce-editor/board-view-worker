import { expect, jest, test } from '@jest/globals'
import { diffTree, VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import type { CardAttachment } from '../src/parts/BoardView/CardDetails.ts'
import type { TrelloCard } from '../src/parts/BoardView/Trello.ts'
import type {
  CardDetailAction,
  CardDetailFrame,
  CardDetailHost,
} from '../src/parts/CardDetail/CardDetailProtocol.ts'
import type { Node } from '../src/parts/VirtualDom/VirtualDom.ts'
import {
  createCardDetail,
  mapTextSelection,
} from '../src/parts/CardDetail/CardDetail.ts'
import { textNode } from '../src/parts/VirtualDom/VirtualDom.ts'

const card: TrelloCard = {
  desc: 'Details',
  id: 'one',
  idList: 'todo',
  name: 'A task',
  pos: 1,
}

const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

interface DescriptionEditor {
  readonly dispatch: (action: CardDetailAction) => Promise<void>
  readonly host: CardDetailHost
  readonly input: (value: string) => Promise<void>
  readonly lastDialog: () => Node
  readonly lastSelection: () => CardDetailFrame['selection']
}

const openDescriptionEditor = async ({
  optimisticImageUpload = false,
  renderDescriptionMarkdown = async (): Promise<Node> => [],
}: {
  readonly optimisticImageUpload?: boolean
  readonly renderDescriptionMarkdown?: CardDetailHost['renderDescriptionMarkdown']
} = {}): Promise<DescriptionEditor> => {
  const frames: CardDetailFrame[] = []
  const host: CardDetailHost = {
    addAttachment: jest.fn<CardDetailHost['addAttachment']>(),
    addComment: jest.fn<CardDetailHost['addComment']>(),
    applyChange: jest.fn<CardDetailHost['applyChange']>(),
    archiveCard: jest.fn<CardDetailHost['archiveCard']>(),
    close: jest.fn<CardDetailHost['close']>(),
    copyCardLink: jest.fn<CardDetailHost['copyCardLink']>(),
    loadAttachmentImage: jest.fn<CardDetailHost['loadAttachmentImage']>(),
    loadCard: jest.fn<CardDetailHost['loadCard']>().mockResolvedValue({
      activities: [],
      attachments: [],
      desc: 'Details',
    }),
    loadDescriptionImages: async (markdown) => markdown,
    moveCard: jest.fn<CardDetailHost['moveCard']>(),
    publish: (frame) => {
      frames.push(frame)
    },
    readOptimisticImageUpload: async () => optimisticImageUpload,
    renderDescriptionMarkdown,
    updateCard: jest
      .fn<CardDetailHost['updateCard']>()
      .mockImplementation(async (name, desc) => ({ ...card, desc, name })),
  }
  const dispatchCardDetail = createCardDetail(host)
  const dispatch = async (action: CardDetailAction): Promise<void> => {
    await dispatchCardDetail(action)
    await flush()
  }
  const lastDialog = (): Node => {
    const dialog = frames.at(-1)?.dialog
    if (!dialog) throw new Error('The card dialog was not rendered')
    return dialog
  }
  const input = (value: string): Promise<void> =>
    dispatch({
      event: { name: 'edit-card-desc', type: 'input', value },
      type: 'event',
    })
  await dispatch({
    card,
    focus: {
      focusCardActions: false,
      focusComment: false,
      focusDescription: false,
      focusEditor: false,
      focusImagePreview: false,
    },
    lists: [{ id: 'todo', name: 'Todo', pos: 1 }],
    type: 'open',
  })
  await dispatch({
    event: { name: 'board-description-edit', type: 'click' },
    type: 'event',
  })
  const lastSelection = (): CardDetailFrame['selection'] =>
    frames.findLast(({ selection }) => selection)?.selection
  return { dispatch, host, input, lastDialog, lastSelection }
}

const getDescriptionValue = (dialog: Node): unknown =>
  dialog.find((node) => node.name === 'edit-card-desc')?.value

const getValuePatches = (
  oldDialog: Node,
  newDialog: Node,
): readonly unknown[] =>
  diffTree([...oldDialog], [...newDialog]).filter(
    (patch: Readonly<{ key?: unknown; type: number }>) => patch.key === 'value',
  )

test('typing in the description never patches the textarea value', async () => {
  const { input, lastDialog } = await openDescriptionEditor()
  const opened = lastDialog()
  expect(getDescriptionValue(opened)).toBe('Details')
  // Keystrokes reach the worker after the DOM already contains newer text.
  // Writing back an older value would move the caret to the end.
  await input('Det tails')
  await input('Det extra tails')
  const typed = lastDialog()
  expect(getValuePatches(opened, typed)).toEqual([])
})

test('a background refresh keeps the description draft and caret', async () => {
  const { dispatch, input, lastDialog } = await openDescriptionEditor()
  const opened = lastDialog()
  await input('Draft details')
  await dispatch({
    card: { ...card, desc: 'Changed elsewhere' },
    descriptionChanged: true,
    lists: [{ id: 'todo', name: 'Todo', pos: 1 }],
    type: 'refresh',
  })
  expect(getValuePatches(opened, lastDialog())).toEqual([])
  await dispatch({
    event: { name: 'board-description-edit', type: 'click' },
    type: 'event',
  })
  await dispatch({
    event: { name: 'board-description-edit', type: 'click' },
    type: 'event',
  })
  expect(getDescriptionValue(lastDialog())).toBe('Draft details')
})

test('an image pasted while typing is inserted at the pasted position', async () => {
  const { dispatch, host, input, lastDialog, lastSelection } =
    await openDescriptionEditor()
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  const beforePaste = lastDialog()
  await dispatch({
    files: [
      new File([new Uint8Array([1])], 'photo.png', { type: 'image/png' }),
    ],
    selectionEnd: 5,
    selectionStart: 5,
    targetName: 'edit-card-desc',
    type: 'paste',
  })
  // Keep typing while the upload is running.
  await input('Hello world, and more')
  await input('Oh, Hello world, and more')
  expect(getValuePatches(beforePaste, lastDialog())).toEqual([])
  const uploading = lastDialog()
  upload.resolve({ name: 'photo.png', url: 'https://trello.test/photo.png' })
  await flush()
  await flush()
  const expected =
    'Oh, Hello\n\n![photo.png](https://trello.test/photo.png)\n\n world, and more'
  expect(getDescriptionValue(lastDialog())).toBe(expected)
  expect(getValuePatches(uploading, lastDialog())).toEqual([
    expect.objectContaining({ key: 'value', value: expected }),
  ])
  // The caret stays after the text typed last instead of moving to the end.
  expect(lastSelection()).toEqual({
    end: 'Oh, '.length,
    name: 'edit-card-desc',
    start: 'Oh, '.length,
  })
})

test('the caret follows an image inserted at the pasted position', async () => {
  const { dispatch, host, input, lastSelection } = await openDescriptionEditor()
  jest.mocked(host.addAttachment).mockResolvedValueOnce({
    name: 'photo.png',
    url: 'https://trello.test/photo.png',
  })
  await input('Hello world')
  await dispatch({
    files: [
      new File([new Uint8Array([1])], 'photo.png', { type: 'image/png' }),
    ],
    selectionEnd: 5,
    selectionStart: 5,
    targetName: 'edit-card-desc',
    type: 'paste',
  })
  await flush()
  const caret = 'Hello\n\n![photo.png](https://trello.test/photo.png)'.length
  expect(lastSelection()).toEqual({
    end: caret,
    name: 'edit-card-desc',
    start: caret,
  })
})

test('the caret follows typing after the pasted position', async () => {
  const { dispatch, host, input, lastSelection } = await openDescriptionEditor()
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await dispatch({
    files: [
      new File([new Uint8Array([1])], 'photo.png', { type: 'image/png' }),
    ],
    selectionEnd: 5,
    selectionStart: 5,
    targetName: 'edit-card-desc',
    type: 'paste',
  })
  await input('Hello there world')
  upload.resolve({ name: 'photo.png', url: 'https://trello.test/photo.png' })
  await flush()
  await flush()
  const caret = 'Hello\n\n![photo.png](https://trello.test/photo.png)\n\n there'
    .length
  expect(lastSelection()).toEqual({
    end: caret,
    name: 'edit-card-desc',
    start: caret,
  })
})

test('maps a pasted selection through edits made during an upload', () => {
  const selection = { end: 5, start: 5 }
  expect(mapTextSelection('Hello world', 'Hello world', selection)).toBe(
    selection,
  )
  // Typing after the selection keeps it.
  expect(mapTextSelection('Hello world', 'Hello world!', selection)).toEqual({
    end: 5,
    start: 5,
  })
  // Typing at the pasted caret keeps the image before the new text.
  expect(mapTextSelection('Hello world', 'Hello, world', selection)).toEqual({
    end: 5,
    start: 5,
  })
  // Typing before the selection shifts it.
  expect(mapTextSelection('Hello world', 'Oh Hello world', selection)).toEqual({
    end: 8,
    start: 8,
  })
  // Typing over a selected range inserts after the typed replacement.
  expect(
    mapTextSelection('Replace this text', 'New text', { end: 12, start: 0 }),
  ).toEqual({ end: 3, start: 3 })
})

const imageFile = (name: string): File =>
  new File([new Uint8Array([1])], name, { type: 'image/png' })

const pasteImages = (
  dispatch: DescriptionEditor['dispatch'],
  names: readonly string[] = ['photo.png'],
): Promise<void> =>
  dispatch({
    files: names.map(imageFile),
    selectionEnd: 5,
    selectionStart: 5,
    targetName: 'edit-card-desc',
    type: 'paste',
  })

const photoUrl = 'https://trello.test/photo.png'
const placeholderPattern = /^Hello<image-upload id="[^"]+"> world$/u

test('the optimistic setting shows a placeholder before the upload finishes', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  expect(getDescriptionValue(lastDialog())).toMatch(placeholderPattern)
  expect(host.addAttachment).toHaveBeenCalledTimes(1)
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe(
    `Hello\n\n![photo.png](${photoUrl})\n\n world`,
  )
})

test('the optimistic placeholder keeps text typed during the upload', async () => {
  const { dispatch, host, input, lastDialog, lastSelection } =
    await openDescriptionEditor({ optimisticImageUpload: true })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await input(`Oh, ${getDescriptionValue(lastDialog())}`)
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe(
    `Oh, Hello\n\n![photo.png](${photoUrl})\n\n world`,
  )
  // The caret stays where the user is typing, before the replaced placeholder.
  expect(lastSelection()).toEqual({
    end: 'Oh, '.length,
    name: 'edit-card-desc',
    start: 'Oh, '.length,
  })
})

test('a failed upload removes the optimistic placeholder', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  jest
    .mocked(host.addAttachment)
    .mockRejectedValueOnce(new Error('Upload failed'))
  await input('Hello world')
  await pasteImages(dispatch)
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe('Hello world')
})

test('several optimistic placeholders are replaced in paste order', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  jest
    .mocked(host.addAttachment)
    .mockResolvedValueOnce({
      name: 'a.png',
      url: 'https://trello.test/a.png',
    })
    .mockResolvedValueOnce({
      name: 'b.png',
      url: 'https://trello.test/b.png',
    })
  await input('Hello world')
  await pasteImages(dispatch, ['a.png', 'b.png'])
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe(
    'Hello\n\n![a.png](https://trello.test/a.png)\n\n![b.png](https://trello.test/b.png)\n\n world',
  )
})

test('deleting an optimistic placeholder leaves no link when the upload finishes', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await input('Hello world!')
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe('Hello world!')
})

test('a failed upload restores the text the pasted image replaced', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  jest
    .mocked(host.addAttachment)
    .mockRejectedValueOnce(new Error('Upload failed'))
  await input('Hello world')
  await dispatch({
    files: [imageFile('photo.png')],
    selectionEnd: 5,
    selectionStart: 0,
    targetName: 'edit-card-desc',
    type: 'paste',
  })
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe('Hello world')
})

test('a paste refused by a running card action leaves no placeholder', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
  })
  const copy = Promise.withResolvers<void>()
  jest.mocked(host.copyCardLink).mockReturnValueOnce(copy.promise)
  await input('Hello world')
  await dispatch({
    event: { name: 'board-card-actions', type: 'click' },
    type: 'event',
  })
  await dispatch({
    event: { name: 'board-card-copy-link', type: 'click' },
    type: 'event',
  })
  await pasteImages(dispatch)
  await flush()
  expect(host.addAttachment).not.toHaveBeenCalled()
  expect(JSON.stringify(lastDialog())).not.toContain('image-upload')
  copy.resolve()
  await flush()
})

test('with the optimistic setting off, nothing is inserted until the upload finishes', async () => {
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor()
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await flush()
  expect(JSON.stringify(lastDialog())).not.toContain('image-upload')
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  expect(getDescriptionValue(lastDialog())).toBe(
    `Hello\n\n![photo.png](${photoUrl})\n\n world`,
  )
})

// Renders each description as a text node. Drafts typed by the test resolve
// when the test decides; the card's initial description resolves right away.
const createControlledMarkdown = (): {
  readonly render: CardDetailHost['renderDescriptionMarkdown']
  readonly resolve: (fragment: string) => Promise<void>
} => {
  const pending: { readonly finish: () => void; readonly text: string }[] = []
  const render = async (text: string): Promise<Node> => {
    if (!text.startsWith('Hello')) return textNode(text)
    return new Promise((resolve) => {
      pending.push({ finish: (): void => resolve(textNode(text)), text })
    })
  }
  // Finish the oldest pending render whose text contains `fragment`.
  const resolve = async (fragment: string): Promise<void> => {
    const index = pending.findIndex(({ text }) => text.includes(fragment))
    if (index === -1) throw new Error(`No pending render for ${fragment}`)
    const [{ finish }] = pending.splice(index, 1)
    finish()
    await flush()
    await flush()
  }
  return { render, resolve }
}

const getDescriptionPreview = (dialog: Node): string => {
  const index = dialog.findIndex(
    (node) =>
      node.type === VirtualDomElements.Text && node.text === 'Description',
  )
  return JSON.stringify(dialog.slice(index + 1, index + 8))
}

const uploadedDescription = `Hello\n\n![photo.png](${photoUrl})\n\n world`

// The Preview button is disabled during an upload; Ctrl+Enter still saves.
const saveDescription = (
  dispatch: DescriptionEditor['dispatch'],
): Promise<void> =>
  dispatch({
    ctrlKey: true,
    isComposing: false,
    key: 'Enter',
    targetName: 'edit-card-desc',
    type: 'key',
  })

test('saving during an optimistic upload renders the description again once the upload finishes', async () => {
  const markdown = createControlledMarkdown()
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
    renderDescriptionMarkdown: markdown.render,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await saveDescription(dispatch)
  // The preview of the draft with the placeholder finishes first.
  await markdown.resolve('<image-upload')
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  await markdown.resolve('![photo.png]')
  const preview = getDescriptionPreview(lastDialog())
  expect(preview).not.toContain('Preparing preview')
  expect(preview).not.toContain('Rendering preview')
  expect(preview).toContain(JSON.stringify(uploadedDescription))
  expect(host.updateCard).toHaveBeenLastCalledWith(
    'A task',
    uploadedDescription,
  )
})

test('an upload finishing while the saved description is still rendering renders it again', async () => {
  const markdown = createControlledMarkdown()
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
    renderDescriptionMarkdown: markdown.render,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await saveDescription(dispatch)
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  // The outdated placeholder preview finishes after the upload.
  await markdown.resolve('<image-upload')
  await markdown.resolve('![photo.png]')
  const preview = getDescriptionPreview(lastDialog())
  expect(preview).not.toContain('Rendering preview')
  expect(preview).toContain(JSON.stringify(uploadedDescription))
})

test('saving during an upload with the optimistic setting off renders the inserted image', async () => {
  const markdown = createControlledMarkdown()
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    renderDescriptionMarkdown: markdown.render,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await saveDescription(dispatch)
  await markdown.resolve('Hello world')
  upload.resolve({ name: 'photo.png', url: photoUrl })
  await flush()
  await flush()
  await markdown.resolve('![photo.png]')
  const preview = getDescriptionPreview(lastDialog())
  expect(preview).not.toContain('Preparing preview')
  expect(preview).toContain(JSON.stringify(uploadedDescription))
})

test('a failed upload after saving renders the description without the placeholder', async () => {
  const markdown = createControlledMarkdown()
  const { dispatch, host, input, lastDialog } = await openDescriptionEditor({
    optimisticImageUpload: true,
    renderDescriptionMarkdown: markdown.render,
  })
  const upload = Promise.withResolvers<CardAttachment>()
  jest.mocked(host.addAttachment).mockReturnValueOnce(upload.promise)
  await input('Hello world')
  await pasteImages(dispatch)
  await saveDescription(dispatch)
  await markdown.resolve('<image-upload')
  upload.reject(new Error('offline'))
  await flush()
  await flush()
  await markdown.resolve('Hello world')
  const preview = getDescriptionPreview(lastDialog())
  expect(preview).not.toContain('Preparing preview')
  expect(preview).toContain(JSON.stringify('Hello world'))
})
