import { expect, jest, test } from '@jest/globals'
import { diffTree } from '@lvce-editor/virtual-dom-worker'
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

const openDescriptionEditor = async (): Promise<DescriptionEditor> => {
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
    renderDescriptionMarkdown: async () => [],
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
