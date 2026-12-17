import type { ViewEvent } from '@lvce-editor/api'
import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import type { CardAttachment, CardDetails } from '../BoardView/CardDetails.ts'
import type { TrelloCard } from '../BoardView/Trello.ts'
import type {
  CardDetailAction,
  CardDetailFocus,
  CardDetailSelection,
  ConnectCardDetail,
} from './CardDetailProtocol.ts'
import { isImageAttachmentFile } from '../BoardView/AttachmentFiles.ts'
import { TrelloError } from '../BoardView/TrelloError.ts'
import { maxTrelloTextLength } from '../BoardView/TrelloLimits.ts'
import {
  renderCardDialog,
  type CardDetailState,
  type ImagePreview,
} from './RenderCardDetail.ts'

const markdownImageAltCharacters = /[[\]\\\r\n]/gu

interface TextSelection {
  readonly end: number
  readonly start: number
}

const attachmentMarkdown = (
  attachment: CardAttachment,
  image: boolean,
): string => {
  const label =
    attachment.name.replaceAll(markdownImageAltCharacters, '') ||
    (image ? 'Image' : 'Attachment')
  const url = attachment.url.replaceAll('(', '%28').replaceAll(')', '%29')
  return image ? `![${label}](${url})` : `[${label}](${url})`
}

const insertAttachmentMarkdown = (
  text: string,
  { end, start }: TextSelection,
  attachment: CardAttachment,
  image: boolean,
): { readonly text: string; readonly selection: TextSelection } => {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const prefix = before && !before.endsWith('\n\n') ? '\n\n' : ''
  const suffix = after && !after.startsWith('\n\n') ? '\n\n' : ''
  const markdown = attachmentMarkdown(attachment, image)
  const inserted = `${before}${prefix}${markdown}`
  return {
    selection: { end: inserted.length, start: inserted.length },
    text: inserted + suffix + after,
  }
}

interface TextEdit {
  // End of the replaced text in the old text.
  readonly deleteEnd: number
  // End of the replacement in the new text.
  readonly insertEnd: number
  readonly start: number
}

// Locate the single contiguous edit between two texts. A pure insertion or
// deletion next to equal characters has several valid positions; prefer the
// one closest to the known caret.
const diffText = (before: string, after: string, caret: number): TextEdit => {
  const shortest = Math.min(before.length, after.length)
  let prefix = 0
  while (prefix < shortest && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (
    suffix < shortest &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++
  const lowest = shortest - suffix
  if (lowest > prefix) {
    return {
      deleteEnd: before.length - suffix,
      insertEnd: after.length - suffix,
      start: prefix,
    }
  }
  const start = Math.min(Math.max(caret, lowest), prefix)
  return {
    deleteEnd: start + before.length - shortest,
    insertEnd: start + after.length - shortest,
    start,
  }
}

// Map a selection captured in `before` onto `after`, which differs by a single
// contiguous edit (one input event while an upload was running).
export const mapTextSelection = (
  before: string,
  after: string,
  selection: TextSelection,
  caret = selection.end,
): TextSelection => {
  if (before === after) return selection
  const edit = diffText(before, after, caret)
  const { end, start } = selection
  // The edit is after the selection.
  if (end <= edit.start) return selection
  // The edit is before the selection.
  if (start >= edit.deleteEnd) {
    const delta = after.length - before.length
    return { end: end + delta, start: start + delta }
  }
  // The edit replaced the selection: insert where that edit ended.
  return { end: edit.insertEnd, start: edit.insertEnd }
}

type ImageDraftField = 'commentDraft' | 'editDesc'

const textAreaNames: Readonly<Record<ImageDraftField, string>> = {
  commentDraft: 'board-comment-text',
  editDesc: 'edit-card-desc',
}

// Where pasted attachments go, kept in sync with typing during the upload.
// `caret` estimates the user's caret: the end of their latest edit.
interface UploadAnchor {
  caret: TextSelection | undefined
  readonly field: ImageDraftField
  selection: TextSelection
  text: string
}

// Insert an uploaded attachment at the anchor. The caret to restore stays
// where the user is typing, otherwise it goes after the inserted link.
const insertAtAnchor = (
  anchor: Readonly<UploadAnchor>,
  attachment: CardAttachment,
  image: boolean,
): UploadAnchor & { readonly restoreCaret: TextSelection } => {
  const { caret, selection, text } = anchor
  const insert = insertAttachmentMarkdown(text, selection, attachment, image)
  const delta = insert.text.length - text.length
  const mapCaret = (offset: number): number => {
    if (offset <= selection.start) return offset
    if (offset >= selection.end) return offset + delta
    return insert.selection.start
  }
  const nextCaret = caret
    ? { end: mapCaret(caret.end), start: mapCaret(caret.start) }
    : insert.selection
  return {
    caret: caret && nextCaret,
    field: anchor.field,
    restoreCaret: nextCaret,
    selection: insert.selection,
    text: insert.text,
  }
}

const createUploadPlaceholder = (): string =>
  `<image-upload id="${crypto.randomUUID()}">`

// Replace [start, end) of the anchor draft. Typing the user already made keeps
// its place; without it the caret goes to `restoreAt`.
const spliceAnchor = (
  anchor: Readonly<UploadAnchor>,
  start: number,
  end: number,
  replacement: string,
  restoreAt: number,
): TextSelection => {
  const { caret, selection, text } = anchor
  const delta = replacement.length - (end - start)
  const mapOffset = (offset: number): number => {
    if (offset <= start) return offset
    if (offset >= end) return offset + delta
    return restoreAt
  }
  const nextCaret = caret && {
    end: mapOffset(caret.end),
    start: mapOffset(caret.start),
  }
  Object.assign(anchor, {
    caret: nextCaret,
    selection: {
      end: mapOffset(selection.end),
      start: mapOffset(selection.start),
    },
    text: text.slice(0, start) + replacement + text.slice(end),
  })
  return nextCaret ?? { end: restoreAt, start: restoreAt }
}

// Put a placeholder at the pasted position so it shows before the upload ends.
const insertPlaceholder = (
  anchor: Readonly<UploadAnchor>,
  placeholder: string,
): TextSelection => {
  const { end, start } = anchor.selection
  const restoreAt = start + placeholder.length
  const restore = spliceAnchor(anchor, start, end, placeholder, restoreAt)
  Object.assign(anchor, { selection: { end: restoreAt, start: restoreAt } })
  return restore
}

// A placeholder stands in for the text it replaced (the pasted selection).
interface PendingPlaceholder {
  readonly placeholder: string
  readonly replaced: string
}

// Replace the placeholder with its link. Without a link, the placeholder gives
// back the text it replaced, as if the paste had never happened.
// Returns undefined when the user already deleted the placeholder.
const settlePlaceholder = (
  anchor: Readonly<UploadAnchor>,
  placeholder: string,
  markdown: string | undefined,
  replaced: string,
): TextSelection | undefined => {
  const start = anchor.text.indexOf(placeholder)
  if (start === -1) return undefined
  const end = start + placeholder.length
  if (markdown === undefined)
    return spliceAnchor(anchor, start, end, replaced, start + replaced.length)
  const before = anchor.text.slice(0, start)
  const after = anchor.text.slice(end)
  const prefix = before && !before.endsWith('\n\n') ? '\n\n' : ''
  const suffix = after && !after.startsWith('\n\n') ? '\n\n' : ''
  const link = `${prefix}${markdown}${suffix}`
  const restoreAt = start + prefix.length + markdown.length
  return spliceAnchor(anchor, start, end, link, restoreAt)
}

export const createCardDetail: ConnectCardDetail = (host) => {
  let state: CardDetailState = { lists: [] }
  let publishedState: CardDetailState | undefined
  let disposed = false
  let descriptionGeneration = 0
  let pendingDescriptionKey: string | undefined
  let attachmentUpload: Promise<void> | undefined
  let cardSave: Promise<boolean> | undefined
  let focus: CardDetailFocus
  let imagePreviewFocus: string | undefined
  // Restores the caret after the worker changes a textarea value.
  let pendingSelection: CardDetailSelection | undefined
  let uploadAnchor: UploadAnchor | undefined
  // Off until the preference is read, so a paste that races the read keeps the
  // existing insert-after-upload behavior.
  let optimisticImageUpload = false
  const moveUploadAnchor = (field: ImageDraftField, text: string): void => {
    if (uploadAnchor?.field !== field || uploadAnchor.text === text) return
    const { caret, selection } = uploadAnchor
    const previousCaret = (caret ?? selection).end
    const { insertEnd } = diffText(uploadAnchor.text, text, previousCaret)
    uploadAnchor.caret = { end: insertEnd, start: insertEnd }
    uploadAnchor.selection = mapTextSelection(
      uploadAnchor.text,
      text,
      selection,
      previousCaret,
    )
    uploadAnchor.text = text
  }
  const notify = (): void => {
    if (disposed || publishedState === state) return
    publishedState = state
    const {
      cardAction,
      commentDraft,
      detailsLoading,
      editDescription,
      editError,
      editingTitle,
      imagePreview,
      postingComment,
      savingCard,
    } = state
    host.publish({
      busy: Boolean(
        cardAction ||
        commentDraft ||
        detailsLoading ||
        editDescription ||
        editError ||
        editingTitle ||
        imagePreview ||
        postingComment ||
        savingCard,
      ),
      dialog: renderCardDialog(state, Date.now()),
      focus,
      imagePreviewFocus,
      saving: Boolean(savingCard),
      selection: pendingSelection,
    })
    pendingSelection = undefined
  }
  // Mirror the anchor draft into state and move the caret to `restore`.
  const syncAnchorDraft = (
    anchor: Readonly<UploadAnchor>,
    restore: TextSelection,
  ): void => {
    const { editDescription } = state
    if (editDescription || anchor.field === 'commentDraft')
      pendingSelection = { name: textAreaNames[anchor.field], ...restore }
    state = {
      ...state,
      ...(anchor.field === 'commentDraft' && {
        commentDraft: anchor.text,
        commentError: undefined,
      }),
      ...(anchor.field === 'editDesc' && {
        editDesc: anchor.text,
        editError: undefined,
        ...(editDescription && { editDescValue: anchor.text }),
      }),
    }
  }
  // Only touch the draft while the same card is still open.
  const settleUploadPlaceholder = (
    card: TrelloCard,
    anchor: Readonly<UploadAnchor>,
    placeholder: string,
    markdown: string | undefined,
    replaced = '',
  ): void => {
    const { editingCard } = state
    if (disposed || editingCard?.id !== card.id) return
    moveUploadAnchor(anchor.field, state[anchor.field] || '')
    const restore = settlePlaceholder(anchor, placeholder, markdown, replaced)
    if (!restore) return
    syncAnchorDraft(anchor, restore)
    notify()
  }
  // Insert an uploaded link at the pasted position, keeping typed text in place.
  const insertUploadedLink = (
    anchor: Readonly<UploadAnchor>,
    attachment: CardAttachment,
    image: boolean,
  ): void => {
    // Keep the pasted position when the user kept typing during the upload.
    moveUploadAnchor(anchor.field, state[anchor.field] || '')
    const { caret, restoreCaret, selection, text } = insertAtAnchor(
      anchor,
      attachment,
      image,
    )
    Object.assign(anchor, { caret, selection, text })
    const { editDescription } = state
    if (editDescription || anchor.field === 'commentDraft')
      pendingSelection = { name: textAreaNames[anchor.field], ...restoreCaret }
  }
  // Show placeholders at the pasted position before the upload starts.
  const showPlaceholders = (
    anchor: Readonly<UploadAnchor> | undefined,
    count: number,
  ): readonly PendingPlaceholder[] => {
    if (!anchor || count === 0) return []
    const pending: PendingPlaceholder[] = []
    let restore: TextSelection | undefined
    for (let index = 0; index < count; index++) {
      const { end, start } = anchor.selection
      const placeholder = createUploadPlaceholder()
      pending.push({
        placeholder,
        replaced: anchor.text.slice(start, end),
      })
      restore = insertPlaceholder(anchor, placeholder)
    }
    if (restore) syncAnchorDraft(anchor, restore)
    notify()
    return pending
  }
  const placeUploadedLink = (
    card: TrelloCard,
    anchor: Readonly<UploadAnchor>,
    placeholder: string | undefined,
    attachment: CardAttachment,
    image: boolean,
  ): void => {
    if (placeholder === undefined) insertUploadedLink(anchor, attachment, image)
    else
      settleUploadPlaceholder(
        card,
        anchor,
        placeholder,
        attachmentMarkdown(attachment, image),
      )
  }
  const readOptimisticImageUpload = async (): Promise<void> => {
    try {
      const enabled = await host.readOptimisticImageUpload()
      if (!disposed) optimisticImageUpload = enabled
    } catch {
      optimisticImageUpload = false
    }
  }
  const prepareDescription = async (
    text: string,
  ): Promise<
    Pick<
      CardDetailState,
      'descriptionError' | 'renderedDescription' | 'renderedDescriptionText'
    >
  > => {
    if (!text) return {}
    try {
      const markdown = await host.renderDescriptionMarkdown(text)
      return {
        renderedDescription: await host.loadDescriptionImages(markdown),
        renderedDescriptionText: text,
      }
    } catch {
      return { descriptionError: 'Unable to render the description preview.' }
    }
  }
  const renderDescription = async (text: string): Promise<void> => {
    const {
      editDescription,
      editingCard,
      renderedDescription,
      renderedDescriptionText,
    } = state
    if (!text || !editingCard || editDescription || disposed) return
    if (renderedDescriptionText === text && renderedDescription) return
    const key = `${editingCard.id}\0${text}`
    if (pendingDescriptionKey === key) return
    const requestGeneration = ++descriptionGeneration
    const cardId = editingCard.id
    pendingDescriptionKey = key
    state = {
      ...state,
      descriptionError: undefined,
      descriptionRendering: true,
      renderedDescription: undefined,
      renderedDescriptionText: undefined,
    }
    notify()
    const preview = await prepareDescription(text)
    const {
      editDesc: currentEditDesc,
      editDescription: isEditingDescription,
      editingCard: currentEditingCard,
    } = state
    if (requestGeneration !== descriptionGeneration) return
    pendingDescriptionKey = undefined
    if (
      disposed ||
      isEditingDescription ||
      currentEditDesc !== text ||
      currentEditingCard?.id !== cardId
    )
      return
    state = { ...state, ...preview, descriptionRendering: false }
    notify()
  }
  // Saving during an upload renders the description before the upload changes
  // it; render it again so the preview does not stay on the outdated text.
  const refreshDescriptionPreview = (cardId: string): void => {
    const { editDesc, editDescription, editingCard } = state
    if (!editDescription && editDesc && editingCard?.id === cardId)
      void renderDescription(editDesc)
  }
  const persistCard = async (
    card: TrelloCard,
    name: string,
    desc: string,
  ): Promise<boolean> => {
    state = { ...state, editError: undefined, savingCard: true }
    notify()
    try {
      const updated = await host.updateCard(name, desc)
      if (disposed) return false
      const { details } = state
      const attachmentCount = Math.max(
        updated.attachmentCount ?? 0,
        details?.attachments.length ?? 0,
      )
      const changes = { ...updated, attachmentCount }
      const updatedCard = { ...card, ...changes }
      host.applyChange(changes)
      state = {
        ...state,
        ...(details && { details: { ...details, desc } }),
        editingCard: updatedCard,
        savingCard: false,
      }
      notify()
      return true
    } catch (error) {
      if (disposed) return false
      state = {
        ...state,
        editError:
          error instanceof TrelloError
            ? error.details.message
            : 'Unable to save this card. Check your connection and try again.',
        savingCard: false,
      }
      notify()
      return false
    }
  }
  const saveCard = async (): Promise<boolean> => {
    while (attachmentUpload || cardSave) {
      if (attachmentUpload) await attachmentUpload
      else if (cardSave && !(await cardSave)) return false
      if (disposed) return false
    }
    const {
      details,
      detailsError,
      detailsLoading,
      editDesc = '',
      editingCard,
      editName,
      postingComment,
    } = state
    if (!editingCard || detailsError || detailsLoading) return true
    if (postingComment) return false
    const name = editName?.trim() || editingCard.name
    if (
      name === editingCard.name &&
      editDesc === (details?.desc ?? editingCard.desc ?? '')
    )
      return true
    const save = persistCard(editingCard, name, editDesc)
    cardSave = save
    try {
      return await save
    } finally {
      if (cardSave === save) cardSave = undefined
    }
  }
  const finishTitleEdit = (): void => {
    const { editingCard, editingTitle, editName } = state
    if (!editingCard || !editingTitle) return
    state = {
      ...state,
      editingTitle: false,
      editName: editName?.trim() || editingCard.name,
    }
    void saveCard()
    notify()
  }
  const dismissEditor = async (): Promise<void> => {
    const { cardAction, editError, postingComment: alreadyPosting } = state
    if (alreadyPosting || cardAction) return
    const canClose = Boolean(editError) || (await saveCard())
    const { editingCard, postingComment } = state
    if (!canClose || disposed || !editingCard || postingComment) return
    host.close()
  }
  const closeCardActions = (): void => {
    state = { ...state, cardActionPanel: undefined }
    focus = { ...focus, focusCardActions: !focus.focusCardActions }
  }
  const runCardAction = async (
    action: NonNullable<CardDetailState['cardAction']>,
    perform: (card: TrelloCard) => Promise<void>,
    movingToListId?: string,
  ): Promise<void> => {
    const {
      cardAction,
      detailsLoading,
      editingCard,
      postingComment,
      savingCard,
    } = state
    if (
      !editingCard ||
      cardAction ||
      detailsLoading ||
      postingComment ||
      savingCard
    )
      return
    state = {
      ...state,
      cardAction: action,
      cardActionError: undefined,
      cardActionMessage: undefined,
      cardActionPanel: undefined,
      movingToListId,
    }
    notify()
    try {
      await perform(editingCard)
    } catch (error) {
      if (!disposed) {
        const failureMessage = {
          archive:
            'Unable to archive this card. Refresh the board to check its status before trying again.',
          copy: 'Unable to copy the card link.',
          move: 'Unable to move this card. Refresh the board to check its list before trying again.',
          upload:
            'Unable to confirm the image upload. Reopen the card to check its attachments before retrying.',
        }
        state = {
          ...state,
          cardActionError:
            error instanceof TrelloError
              ? error.details.message
              : failureMessage[action],
        }
      }
    } finally {
      if (!disposed) {
        state = { ...state, cardAction: undefined, movingToListId: undefined }
        if (action !== 'upload')
          focus = { ...focus, focusCardActions: !focus.focusCardActions }
        notify()
      }
    }
  }
  const uploadAttachments = async (
    files: readonly File[],
    target?: {
      readonly field: ImageDraftField
      readonly selection: TextSelection
    },
  ): Promise<void> => {
    const { details, detailsError } = state
    if (attachmentUpload || !details || detailsError) return
    const anchor: UploadAnchor | undefined = target && {
      caret: undefined,
      field: target.field,
      selection: target.selection,
      text: state[target.field] || '',
    }
    uploadAnchor = anchor
    // With the optimistic setting, each pasted file shows a placeholder at the
    // pasted position right away; the upload later replaces it.
    const placeholderCount = anchor && optimisticImageUpload ? files.length : 0
    // Placeholders that no finished upload has replaced yet.
    const unsettled: PendingPlaceholder[] = []
    const upload = runCardAction('upload', async (card) => {
      // Insert only once the action runs, so a refused action leaves no placeholder.
      unsettled.push(...showPlaceholders(anchor, placeholderCount))
      try {
        for (const file of files) {
          const attachment = await host.addAttachment(file)
          const image = isImageAttachmentFile(file)
          const { details, editDescription, editingCard } = state
          if (disposed || !details || editingCard?.id !== card.id) return
          const attachmentCount =
            Math.max(
              editingCard.attachmentCount ?? 0,
              details.attachments.length,
            ) + 1
          if (anchor)
            placeUploadedLink(
              card,
              anchor,
              unsettled[0]?.placeholder,
              attachment,
              image,
            )
          unsettled.shift()
          const draft = anchor?.text ?? ''
          host.applyChange({ attachmentCount })
          state = {
            ...state,
            details: {
              ...details,
              attachments: [...details.attachments, attachment],
            },
            editingCard: { ...editingCard, attachmentCount },
            ...(anchor?.field === 'commentDraft' && {
              commentDraft: draft,
              commentError: undefined,
            }),
            ...(anchor?.field === 'editDesc' && {
              editDesc: draft,
              editError: undefined,
              ...(editDescription && { editDescValue: draft }),
            }),
          }
          notify()
          if (anchor?.field === 'editDesc') refreshDescriptionPreview(card.id)
        }
      } finally {
        // A failed, skipped or abandoned upload must not leave its placeholder.
        if (anchor)
          for (const { placeholder, replaced } of unsettled)
            settleUploadPlaceholder(
              card,
              anchor,
              placeholder,
              undefined,
              replaced,
            )
        if (anchor?.field === 'editDesc') refreshDescriptionPreview(card.id)
      }
    })
    attachmentUpload = upload
    try {
      await upload
    } finally {
      if (attachmentUpload === upload) attachmentUpload = undefined
      if (uploadAnchor === anchor) uploadAnchor = undefined
    }
  }
  const copyCardLink = (): Promise<void> =>
    runCardAction('copy', async () => {
      await host.copyCardLink()
      if (!disposed)
        state = { ...state, cardActionMessage: 'Card link copied.' }
    })
  const changeCardPlacement = (listId?: string): Promise<void> =>
    runCardAction(
      listId ? 'move' : 'archive',
      async () => {
        const saved = await saveCard()
        if (disposed || !saved) return
        if (listId) await host.moveCard(listId)
        else await host.archiveCard()
        const { editingCard } = state
        if (disposed || !editingCard) return
        host.applyChange(listId ? { idList: listId } : null)
        if (listId)
          state = { ...state, editingCard: { ...editingCard, idList: listId } }
        else host.close(true)
      },
      listId,
    )
  const moveCardToList = async (listId: string): Promise<void> => {
    const { editingCard, lists } = state
    if (
      listId !== editingCard?.idList &&
      lists.some(({ id }) => id === listId)
    ) {
      await changeCardPlacement(listId)
    }
  }
  const showDetails = (
    details: CardDetails,
    loading: boolean,
    preview?: Awaited<ReturnType<typeof prepareDescription>>,
  ): void => {
    const { details: previousDetails, editDesc, editDescription } = state
    const firstDetails = !previousDetails
    // A refresh while editing must not replace the user's unsaved draft.
    const nextDesc = editDescription ? (editDesc ?? '') : details.desc
    const descriptionChanged = firstDetails || editDesc !== nextDesc
    if (descriptionChanged) {
      descriptionGeneration++
      pendingDescriptionKey = undefined
    }
    state = {
      ...state,
      details,
      detailsLoading: loading,
      editDesc: nextDesc,
      ...(descriptionChanged && {
        descriptionError: undefined,
        descriptionRendering: false,
        renderedDescription: undefined,
        renderedDescriptionText: undefined,
        ...preview,
      }),
    }
    if (firstDetails) focus = { ...focus, focusEditor: !focus.focusEditor }
    if (descriptionChanged && !preview && details.desc) {
      void renderDescription(details.desc)
    } else {
      notify()
    }
  }
  const postComment = async (): Promise<void> => {
    const {
      cardAction,
      commentDraft,
      details,
      detailsError,
      detailsLoading,
      editingCard,
      postingComment,
      savingCard,
    } = state
    const text = commentDraft?.trim()
    if (
      !text ||
      cardAction ||
      !editingCard ||
      !details ||
      detailsError ||
      detailsLoading ||
      postingComment ||
      savingCard
    )
      return

    if (text.length > maxTrelloTextLength) {
      // Keep the draft so the user can shorten it; nothing is sent.
      state = {
        ...state,
        commentError: `Comments can be at most ${maxTrelloTextLength.toLocaleString('en-US')} characters (this one has ${text.length.toLocaleString('en-US')}).`,
      }
      focus = { ...focus, focusComment: !focus.focusComment }
      notify()
      return
    }

    state = { ...state, commentError: undefined, postingComment: true }
    notify()
    try {
      const activity = await host.addComment(text)
      if (disposed) return
      const commentCount = (editingCard.commentCount ?? 0) + 1
      host.applyChange({ commentCount })
      state = {
        ...state,
        commentDraft: '',
        details: { ...details, activities: [activity, ...details.activities] },
        editingCard: { ...editingCard, commentCount },
        postingComment: false,
      }
    } catch (error) {
      if (disposed) return
      state = {
        ...state,
        commentError:
          error instanceof TrelloError
            ? error.details.message
            : 'Unable to confirm the comment. Check the activity before retrying.',
        postingComment: false,
      }
    }
    focus = { ...focus, focusComment: !focus.focusComment }
    notify()
  }
  const loadCardDetails = async (): Promise<void> => {
    const {
      cardAction,
      detailsLoading,
      editingCard,
      postingComment,
      savingCard,
    } = state
    if (
      !editingCard ||
      savingCard ||
      detailsLoading ||
      postingComment ||
      cardAction
    )
      return
    state = { ...state, detailsError: undefined, detailsLoading: true }
    try {
      const details = await host.loadCard()
      if (disposed) return
      if (!details) throw new Error('Card details request failed')
      // Keep the existing staged opening on a cold load.
      const { details: previousDetails } = state
      const preview = previousDetails
        ? undefined
        : await prepareDescription(details.desc)
      if (!disposed) showDetails(details, false, preview)
    } catch {
      if (disposed) return
      const { details } = state
      if (!details) focus = { ...focus, focusEditor: !focus.focusEditor }
      state = {
        ...state,
        detailsError: details
          ? 'Unable to refresh card details. Try again.'
          : 'Unable to load card details. Try again.',
        detailsLoading: false,
      }
      notify()
    }
  }
  const handleDescriptionClick = (name: string | undefined): boolean => {
    if (name === 'board-description-edit') {
      const { editDesc, editDescription } = state
      state = {
        ...state,
        editDescription: !editDescription,
        editDescValue: editDescription ? undefined : (editDesc ?? ''),
      }
      if (editDescription) {
        void saveCard()
        void renderDescription(editDesc || '')
      } else {
        focus = { ...focus, focusDescription: !focus.focusDescription }
        descriptionGeneration++
        pendingDescriptionKey = undefined
      }
      return true
    }
    if (name === 'board-description-retry') {
      const { editDesc } = state
      void renderDescription(editDesc || '')
      return true
    }
    return false
  }
  const handleCardActionClick = (name: string | undefined): boolean => {
    const { cardAction, cardActionPanel, editingCard } = state
    if (cardAction) return true
    if (!editingCard) return false
    if (name === 'board-card-actions') {
      state = {
        ...state,
        cardActionPanel: cardActionPanel ? undefined : 'actions',
      }
      return true
    }
    if (!cardActionPanel) return false
    if (name === 'board-card-move') {
      state = {
        ...state,
        cardActionPanel: cardActionPanel === 'move' ? 'actions' : 'move',
      }
      return true
    }
    if (name === 'board-card-archive') {
      void changeCardPlacement()
      return true
    }
    if (name === 'board-card-copy-link') {
      void copyCardLink()
      return true
    }
    if (cardActionPanel === 'move' && name?.startsWith('board-card-move:')) {
      void moveCardToList(name.slice('board-card-move:'.length))
      return true
    }
    return false
  }
  const closeImagePreview = (): void => {
    const { imagePreview } = state
    if (!imagePreview) return
    imagePreviewFocus = imagePreview.trigger
    focus = { ...focus, focusImagePreview: !focus.focusImagePreview }
    state = { ...state, imagePreview: undefined }
  }
  const openImagePreview = (
    name: string,
    src: string,
    trigger: string,
  ): ImagePreview => {
    const imagePreview = { name, src, trigger }
    imagePreviewFocus = 'board-image-preview-close'
    focus = { ...focus, focusImagePreview: !focus.focusImagePreview }
    state = { ...state, imagePreview }
    return imagePreview
  }
  const handleImageClick = (trigger: string | undefined): boolean => {
    const { details, renderedDescription } = state
    if (trigger?.startsWith('board-attachment-image:')) {
      const index = Number(trigger.slice('board-attachment-image:'.length))
      const attachment = details?.attachments[index]
      if (!attachment?.preview) return true
      const preview = openImagePreview(
        attachment.name,
        attachment.preview.src,
        trigger,
      )
      if (attachment.previewUrl !== attachment.url) {
        void host
          .loadAttachmentImage(attachment.url)
          .then((src) => {
            const { imagePreview } = state
            if (disposed || !src || imagePreview !== preview) return
            state = { ...state, imagePreview: { ...preview, src } }
            notify()
          })
          .catch(() => {
            // The loaded thumbnail remains available if the original fails.
          })
      }
      return true
    }
    if (!trigger?.startsWith('board-description-image:')) return false
    const index = Number(trigger.slice('board-description-image:'.length))
    const image = renderedDescription?.[index]
    if (
      image?.type === VirtualDomElements.Img &&
      typeof image.src === 'string'
    ) {
      const name =
        typeof image.alt === 'string' && image.alt
          ? image.alt
          : 'Description image'
      openImagePreview(name, image.src, trigger)
    }
    return true
  }
  const handleClick = (name: string | undefined): void => {
    if (
      handleCardActionClick(name) ||
      handleDescriptionClick(name) ||
      handleImageClick(name)
    )
      return
    switch (name) {
      case 'board-card-cancel':
        void dismissEditor()
        break
      case 'board-card-details-retry':
        void loadCardDetails()
        break
      case 'board-card-save-retry':
        void saveCard()
        break
      case undefined:
        break
    }
  }
  const handleInput = (name: string | undefined, value: string): void => {
    const { postingComment } = state
    switch (name) {
      case 'board-card-list':
        void moveCardToList(value)
        break
      case 'board-comment-text':
        if (!postingComment) {
          moveUploadAnchor('commentDraft', value)
          state = { ...state, commentDraft: value, commentError: undefined }
        }
        break
      case 'edit-card-desc':
        // The textarea already shows this value; rendering it again could
        // overwrite newer keystrokes that are still in flight.
        descriptionGeneration++
        pendingDescriptionKey = undefined
        moveUploadAnchor('editDesc', value)
        state = { ...state, editDesc: value, editError: undefined }
        break
      case 'edit-card-name':
        state = {
          ...state,
          editError: undefined,
          editingTitle: true,
          editName: value,
        }
        break
      case undefined:
        break
    }
  }
  const handleEvent = ({ name, type, value }: Readonly<ViewEvent>): void => {
    const { imagePreview } = state
    if (imagePreview) {
      if (name === 'board-image-preview-close') closeImagePreview()
      return
    }
    if (type === 'input' && typeof value === 'string') handleInput(name, value)
    if (type === 'blur' && name === 'edit-card-name') finishTitleEdit()
    if (type === 'submit' && name === 'board-post-comment') void postComment()
    if (type === 'click') handleClick(name)
  }
  const open = ({
    card,
    focus: initialFocus,
    lists,
  }: Extract<CardDetailAction, { readonly type: 'open' }>): void => {
    focus = initialFocus
    state = {
      editDesc: card.desc || '',
      editingCard: card,
      editName: card.name,
      lists,
    }
    void readOptimisticImageUpload()
    void loadCardDetails()
  }
  const refresh = ({
    card,
    descriptionChanged,
    lists,
  }: Extract<CardDetailAction, { readonly type: 'refresh' }>): void => {
    const { details } = state
    state = { ...state, editingCard: card, editName: card.name, lists }
    if (details && descriptionChanged)
      showDetails({ ...details, desc: card.desc }, false)
  }
  const handleKey = ({
    ctrlKey,
    isComposing,
    key,
    targetName,
  }: Extract<CardDetailAction, { readonly type: 'key' }>): void => {
    const { cardActionPanel, editDescription, imagePreview } = state
    if (imagePreview) {
      if (key === 'Escape') closeImagePreview()
      return
    }
    if (key === 'Escape') {
      if (cardActionPanel) closeCardActions()
      else void dismissEditor()
    }
    if (key !== 'Enter' || isComposing === true) return
    if (
      ctrlKey === true &&
      targetName === 'edit-card-desc' &&
      editDescription
    ) {
      handleDescriptionClick('board-description-edit')
    } else if (ctrlKey === true && targetName === 'board-comment-text') {
      void postComment()
    } else if (targetName === 'edit-card-name') {
      finishTitleEdit()
      // Move focus to the card dialog so the title input is no longer focused,
      // which signals that the title has been or will be saved. This applies
      // even when the title is unchanged, so the state is replaced to publish
      // the new focus flag.
      focus = { ...focus, focusEditor: !focus.focusEditor }
      state = { ...state }
      notify()
    }
  }
  const handlePaste = ({
    files,
    selectionEnd,
    selectionStart,
    targetName,
  }: Extract<CardDetailAction, { readonly type: 'paste' }>): void => {
    const { editDescription } = state
    let field: ImageDraftField | undefined
    if (targetName === 'board-comment-text') field = 'commentDraft'
    else if (targetName === 'edit-card-desc' && editDescription)
      field = 'editDesc'
    if (!field) {
      void uploadAttachments(files)
      return
    }
    const length = state[field]?.length ?? 0
    void uploadAttachments(files, {
      field,
      selection: {
        end: typeof selectionEnd === 'number' ? selectionEnd : length,
        start: typeof selectionStart === 'number' ? selectionStart : length,
      },
    })
  }
  return (action) => {
    if (disposed) return
    const { imagePreview } = state
    switch (action.type) {
      case 'cached': {
        const { details, detailsLoading } = state
        if (!details && detailsLoading) showDetails(action.details, true)
        break
      }
      case 'dispose':
        disposed = true
        return
      case 'event':
        handleEvent(action.event)
        break
      case 'key':
        handleKey(action)
        break
      case 'open':
        open(action)
        break
      case 'overlay':
        if (imagePreview) closeImagePreview()
        else void dismissEditor()
        break
      case 'paste':
        if (!imagePreview) handlePaste(action)
        break
      case 'refresh':
        refresh(action)
        break
    }
    notify()
  }
}
