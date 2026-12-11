import type { VirtualDomNode } from '@lvce-editor/virtual-dom-worker'
import { AriaRoles } from '@lvce-editor/virtual-dom-worker'
import {
  mergeClassNames,
  VirtualDomElements,
} from '@lvce-editor/virtual-dom-worker'
import type { CardAttachment, CardDetails } from '../BoardView/CardDetails.ts'
/* eslint-disable unicorn/max-nested-calls */
import type { TrelloCard, TrelloList } from '../BoardView/Trello.ts'
import { parseHttpUrl } from '../BoardView/HttpUrl.ts'
import * as EventHandlers from '../EventHandlers/EventHandlers.ts'
import * as UiStrings from '../UiStrings/UiStrings.ts'
import * as Dom from '../VirtualDom/VirtualDom.ts'

const dialogRole = 'dialog'

const primaryButtonClass = mergeClassNames('BoardButton', 'BoardPrimaryButton')
const descriptionInputClass = mergeClassNames(
  'BoardInput',
  'BoardDescriptionInput',
)
const titleInputClass = mergeClassNames('BoardInput', 'BoardDialogTitleInput')
const cardActionMenuClass = mergeClassNames(
  'BoardOverflowMenu',
  'BoardCardActionMenu',
)
const commentInputClass = mergeClassNames('BoardInput', 'BoardCommentInput')
const cardListClass = mergeClassNames('BoardButton', 'BoardCardList')

export interface ImagePreview {
  readonly name: string
  readonly src: string
  readonly trigger: string
}

export interface CardDetailState {
  readonly cardAction?: 'archive' | 'copy' | 'move' | 'upload' | undefined
  readonly cardActionError?: string | undefined
  readonly cardActionMessage?: string | undefined
  readonly cardActionPanel?: 'actions' | 'move' | undefined
  readonly commentDraft?: string | undefined
  readonly commentError?: string | undefined
  readonly descriptionError?: string | undefined
  readonly descriptionRendering?: boolean
  readonly details?: CardDetails | undefined
  readonly detailsError?: string | undefined
  readonly detailsLoading?: boolean
  readonly editDesc?: string
  readonly editDescription?: boolean
  // The value the worker last wrote into the description textarea. Typed text
  // already lives in the DOM and only updates `editDesc`, so stale renders never
  // overwrite newer keystrokes (which would move the caret to the end).
  readonly editDescValue?: string | undefined
  readonly editError?: string | undefined
  readonly editingCard?: TrelloCard | undefined
  readonly editingTitle?: boolean
  readonly editName?: string
  readonly imagePreview?: ImagePreview | undefined
  readonly lists: readonly TrelloList[]
  readonly movingToListId?: string | undefined
  readonly postingComment?: boolean
  readonly renderedDescription?: Dom.Node | undefined
  readonly renderedDescriptionText?: string | undefined
  readonly savingCard?: boolean
}

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
const activityTimeUnits = [
  ['year', 365 * 24 * 60],
  ['month', 30 * 24 * 60],
  ['week', 7 * 24 * 60],
  ['day', 24 * 60],
  ['hour', 60],
  ['minute', 1],
] as const

const renderActivityDate = (value: string, now: number): Dom.Node => {
  const date = new Date(value)
  const minutes = (date.getTime() - now) / 60_000
  const unit = activityTimeUnits.find(([, size]) => Math.abs(minutes) >= size)
  const fallback = Number.isNaN(minutes) ? value : 'Just now'
  const label = unit
    ? relativeTime.format(Math.trunc(minutes / unit[1]), unit[0])
    : fallback
  return [
    {
      childCount: 1,
      className: 'BoardActivityDate',
      title: Number.isNaN(minutes) ? value : date.toLocaleString(),
      type: VirtualDomElements.Span,
    },
    ...Dom.textNode(label),
  ]
}

const cardActionBlocksTextInput = (
  action: CardDetailState['cardAction'],
): boolean => action !== undefined && action !== 'upload'

const renderCommentComposer = (state: CardDetailState): Dom.Node => {
  const {
    cardAction,
    commentDraft = '',
    commentError,
    detailsError,
    detailsLoading,
    postingComment,
    savingCard,
  } = state
  return Dom.form('board-post-comment', 'BoardCommentComposer', [
    [
      {
        ariaLabel: UiStrings.writeAComment,
        childCount: 0,
        className: commentInputClass,
        disabled: Boolean(
          postingComment || cardActionBlocksTextInput(cardAction),
        ),
        name: 'board-comment-text',
        onInput: EventHandlers.handleInput,
        placeholder: UiStrings.writeCommentPlaceholder,
        type: VirtualDomElements.TextArea,
        value: commentDraft,
      },
    ],
    [
      {
        buttonType: 'submit',
        childCount: 1,
        className: primaryButtonClass,
        disabled: Boolean(
          postingComment ||
          cardAction ||
          savingCard ||
          detailsLoading ||
          detailsError ||
          !commentDraft.trim(),
        ),
        type: VirtualDomElements.Button,
      },
      ...Dom.textNode(postingComment ? 'Posting…' : 'Post comment'),
    ],
    ...(commentError
      ? [[boardDialogErrorNode, ...Dom.textNode(commentError)]]
      : []),
  ])
}

const attachmentMarkdown = /^!\[([^\]\n]+)\]\(([^)\s]+)\)$/gmu
const linkMarkdown =
  /(?<![!\\])\[([^\][\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/gu

const renderCommentLinks = (text: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let start = 0
  for (const match of text.matchAll(linkMarkdown)) {
    const [markdown, label, destination] = match
    const href = parseHttpUrl(destination)
    if (!href) continue
    if (start < match.index)
      children.push(Dom.textNode(text.slice(start, match.index)))
    children.push(Dom.link(href, label, 'BoardCommentLink'))
    start = match.index + markdown.length
  }
  if (start < text.length) children.push(Dom.textNode(text.slice(start)))
  return children
}

const renderCommentMarkdown = (
  text: string,
  attachments: Readonly<ReadonlyMap<string, CardAttachment>>,
): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let start = 0
  for (const match of text.matchAll(attachmentMarkdown)) {
    const [markdown, alt, url] = match
    const attachment = attachments.get(url)
    if (!attachment) continue
    children.push(...renderCommentLinks(text.slice(start, match.index)))
    children.push(
      attachment.preview
        ? [
            {
              alt,
              childCount: 0,
              className: 'BoardCommentImage',
              loading: 'lazy',
              src: attachment.preview.src,
              // Trello supplies the per-preview aspect ratio.
              // eslint-disable-next-line virtual-dom/no-inline-style
              style: attachment.preview.style,
              type: VirtualDomElements.Img,
            },
          ]
        : Dom.link(attachment.url, alt, 'BoardAttachmentLink'),
    )
    start = match.index + markdown.length
  }
  children.push(...renderCommentLinks(text.slice(start)))
  return children
}

const renderActivity = (state: CardDetailState, now: number): Dom.Node => {
  const { details, detailsError } = state
  const attachments = new Map(
    details?.attachments.map((attachment) => [
      attachment.url.replaceAll('(', '%28').replaceAll(')', '%29'),
      attachment,
    ]),
  )
  const emptyActivity = detailsError
    ? []
    : [
        Dom.div('BoardDetailEmpty', [
          Dom.textNode('No comments or activity yet'),
        ]),
      ]
  const children: readonly Dom.Node[] = [
    Dom.heading(3, 'BoardDetailHeading', 'Comments and activity'),
    ...(details ? [renderCommentComposer(state)] : []),
    ...(detailsError
      ? [
          [
            boardDetailsErrorNode,
            ...Dom.textNode(detailsError),
            ...Dom.button(
              'board-card-details-retry',
              'Try again',
              'BoardButton',
            ),
          ],
        ]
      : []),
    ...(details?.activities.length
      ? details.activities.map((activity) =>
          Dom.div('BoardActivity', [
            Dom.div('BoardActivityAuthor', [Dom.textNode(activity.author)]),
            Dom.div(
              'BoardActivityText',
              activity.isComment
                ? renderCommentMarkdown(activity.text, attachments)
                : [Dom.textNode(activity.text)],
            ),
            renderActivityDate(activity.date, now),
          ]),
        )
      : emptyActivity),
  ]
  return [
    {
      ariaLabel: UiStrings.commentsAndActivity,
      childCount: children.length,
      className: 'BoardDialogActivity',
      type: VirtualDomElements.Section,
    },
    ...children.flat(),
  ]
}

const renderDescriptionPreview = (state: CardDetailState): Dom.Node => {
  const {
    descriptionError,
    descriptionRendering,
    details,
    detailsError,
    editDesc,
    renderedDescription,
    renderedDescriptionText,
  } = state
  if (detailsError && !details)
    return Dom.div('BoardDetailEmpty', [
      Dom.textNode('Description unavailable'),
    ])
  if (!editDesc)
    return Dom.div('BoardDetailEmpty', [Dom.textNode('No description')])
  if (renderedDescriptionText === editDesc && renderedDescription)
    return renderedDescription.flatMap((node, index) => {
      if (node.type !== VirtualDomElements.Img) return [node]
      return [
        {
          ariaLabel: UiStrings.preview(node.alt || 'description image'),
          buttonType: 'button',
          childCount: 1,
          className: 'BoardDescriptionImageTrigger',
          name: `board-description-image:${index}`,
          onClick: EventHandlers.handleClick,
          // Carry over the preview image's aspect ratio when wrapping it.
          // eslint-disable-next-line virtual-dom/no-inline-style
          style: node.style,
          type: VirtualDomElements.Button,
        },
        { ...node, style: '' },
      ]
    })
  if (descriptionRendering)
    return Dom.div('BoardDescriptionStatus', [
      Dom.textNode('Rendering preview…'),
    ])
  if (!descriptionError)
    return Dom.div('BoardDescriptionStatus', [
      Dom.textNode('Preparing preview…'),
    ])
  return Dom.div('BoardDescriptionStatus', [
    Dom.textNode(descriptionError),
    Dom.button('board-description-retry', 'Try again', 'BoardButton'),
  ])
}

const renderCardList = (
  state: Readonly<CardDetailState>,
  card: Readonly<TrelloCard>,
): Dom.Node => {
  const {
    cardAction,
    detailsLoading,
    lists,
    movingToListId,
    postingComment,
    savingCard,
  } = state
  const listId = movingToListId ?? card.idList
  const options: readonly Pick<TrelloList, 'id' | 'name'>[] = lists.some(
    ({ id }) => id === card.idList,
  )
    ? lists
    : [{ id: card.idList, name: 'Unknown list' }, ...lists]
  return [
    {
      ariaLabel: UiStrings.cardList,
      childCount: options.length,
      className: cardListClass,
      disabled: Boolean(
        cardAction ||
        detailsLoading ||
        postingComment ||
        savingCard ||
        options.length < 2,
      ),
      name: 'board-card-list',
      onInput: EventHandlers.handleInput,
      type: VirtualDomElements.Select,
      value: listId,
    },
    ...options.flatMap(({ id, name }) => [
      {
        childCount: 1,
        selected: id === listId,
        type: VirtualDomElements.Option,
        value: id,
      },
      ...Dom.textNode(name),
    ]),
  ]
}

const renderCardActions = (
  state: Readonly<CardDetailState>,
  card: Readonly<TrelloCard>,
): Dom.Node => {
  const {
    cardAction,
    cardActionPanel,
    detailsLoading,
    lists,
    postingComment,
    savingCard,
  } = state
  const destinations = lists.filter(({ id }) => id !== card.idList)
  const moving = cardActionPanel === 'move'
  const destinationButtons = moving
    ? destinations.flatMap(({ id, name }) =>
        Dom.button(
          `board-card-move:${id}`,
          name,
          'BoardButton BoardCardDestination',
        ),
      )
    : []
  return Dom.div('BoardOverflow', [
    Dom.button('board-card-actions', '', 'BoardButton BoardCardOptionsButton', {
      ariaExpanded: Boolean(cardActionPanel),
      ariaLabel: 'More card actions',
      disabled: Boolean(
        cardAction || detailsLoading || postingComment || savingCard,
      ),
    }),
    ...(cardActionPanel
      ? [
          [
            {
              ariaLabel: UiStrings.cardActions,
              childCount: moving ? destinations.length + 3 : 3,
              className: cardActionMenuClass,
              role: AriaRoles.Group,
              type: VirtualDomElements.Div,
            },
            ...Dom.button('board-card-move', 'Move to list', 'BoardButton', {
              ariaExpanded: moving,
              disabled: destinations.length === 0,
            }),
            ...destinationButtons,
            ...Dom.button(
              'board-card-copy-link',
              'Copy card link',
              'BoardButton',
            ),
            ...Dom.button('board-card-archive', 'Archive card', 'BoardButton'),
          ],
        ]
      : []),
  ])
}

const renderCardActionFeedback = (
  state: Readonly<CardDetailState>,
): readonly Dom.Node[] => {
  const { cardAction, cardActionError, cardActionMessage } = state
  if (cardActionError) {
    return [[boardDialogErrorNode2, ...Dom.textNode(cardActionError)]]
  }
  const progress = {
    archive: 'Archiving…',
    copy: '',
    move: 'Moving…',
    upload: 'Uploading attachments…',
  }
  const message = cardActionMessage || (cardAction && progress[cardAction])
  return message ? [[boardActivityDateNode, ...Dom.textNode(message)]] : []
}

const renderAttachment = (
  attachment: CardAttachment,
  index: number,
): Dom.Node =>
  Dom.div('BoardAttachment', [
    ...(attachment.preview
      ? [
          [
            {
              ariaLabel: UiStrings.preview(attachment.name),
              buttonType: 'button',
              childCount: 1,
              className: 'BoardAttachmentImageTrigger',
              name: `board-attachment-image:${index}`,
              onClick: EventHandlers.handleClick,
              type: VirtualDomElements.Button,
            },
            {
              alt: '',
              childCount: 0,
              className: 'BoardAttachmentPreview',
              src: attachment.preview.src,
              type: VirtualDomElements.Img,
            },
          ],
        ]
      : []),
    Dom.link(attachment.url, attachment.name, 'BoardAttachmentLink'),
  ])

const renderImagePreview = ({ name, src }: ImagePreview): Dom.Node => [
  boardImagePreviewOverlayNode,
  ...Dom.div('BoardImagePreviewFrame', [
    Dom.button('board-image-preview-close', '', 'BoardDialogClose', {
      ariaLabel: 'Close image preview',
    }),
    [
      {
        alt: name,
        childCount: 0,
        className: 'BoardImagePreviewContent',
        src,
        type: VirtualDomElements.Img,
      },
    ],
    Dom.div('BoardImagePreviewCaption', [Dom.textNode(name)]),
  ]),
]

export const renderCardDialog = (
  state: CardDetailState,
  now: number,
): Dom.Node | undefined => {
  const {
    cardAction,
    details,
    detailsError,
    detailsLoading,
    editDesc = '',
    editDescription,
    editDescValue = editDesc,
    editError,
    editingCard,
    editName,
    imagePreview,
    postingComment,
    savingCard,
  } = state
  if (!editingCard || (detailsLoading && !details)) return undefined
  const detailsUnavailable = Boolean(
    detailsError || detailsLoading || postingComment,
  )
  const editingDisabled = detailsUnavailable || Boolean(cardAction)
  const inputsDisabled = cardActionBlocksTextInput(cardAction)
  const title = editName ?? editingCard.name
  const description: Dom.Node = editDescription
    ? [
        boardFieldNode,
        ...Dom.textNode(UiStrings.markdownSource),
        {
          ariaLabel: UiStrings.markdownSource,
          childCount: 0,
          className: descriptionInputClass,
          disabled: inputsDisabled,
          name: 'edit-card-desc',
          onInput: EventHandlers.handleInput,
          type: VirtualDomElements.TextArea,
          value: editDescValue,
        },
      ]
    : renderDescriptionPreview(state)
  const attachments = details?.attachments.length
    ? details.attachments.flatMap(renderAttachment)
    : Dom.div('BoardDetailEmpty', [
        Dom.textNode(
          detailsError && !details
            ? 'Attachments unavailable'
            : 'No attachments',
        ),
      ])
  const cardDialog = [
    {
      ariaHidden: Boolean(imagePreview),
      ariaLabel: UiStrings.cardDetails,
      ariaModal: true,
      childCount: 1,
      className: 'BoardDialogOverlay',
      onClick: EventHandlers.handleDialogOverlayClick,
      onKeyDown: EventHandlers.handleDialogKeyDown,
      onPaste: EventHandlers.handleCardPaste,
      role: dialogRole,
      tabIndex: -1,
      type: VirtualDomElements.Div,
    },
    ...Dom.div('BoardDialog', [
      Dom.div('BoardDialogHeader', [
        renderCardList(state, editingCard),
        Dom.div('BoardDialogControls', [
          renderCardActions(state, editingCard),
          Dom.button('board-card-cancel', '', 'BoardDialogClose', {
            ariaLabel: 'Close card',
            disabled: Boolean(postingComment || cardAction),
          }),
        ]),
      ]),
      Dom.div('BoardDialogBody', [
        Dom.div('BoardDialogMain', [
          // Keep the following form fields in place as feedback appears and disappears.
          Dom.div('BoardCardActionFeedback', renderCardActionFeedback(state)),
          [
            {
              ariaLabel: title,
              childCount: 1,
              className: 'BoardDialogTitle',
              type: VirtualDomElements.H2,
            },
            {
              ariaLabel: UiStrings.title,
              childCount: 0,
              className: titleInputClass,
              disabled: detailsUnavailable || inputsDisabled,
              inputType: 'text',
              name: 'edit-card-name',
              onBlur: EventHandlers.handleBlur,
              onInput: EventHandlers.handleInput,
              type: VirtualDomElements.Input,
              value: title,
            },
          ],
          [
            boardDescriptionSectionNode,
            ...Dom.div('BoardDescriptionHeader', [
              Dom.heading(3, 'BoardDetailHeading', 'Description'),
              [
                {
                  ariaLabel: editDescription ? 'Preview' : 'Edit',
                  className: 'BoardButton',
                  ...(editingDisabled && { disabled: true }),
                  childCount: 0,
                  inputType: 'button',
                  name: 'board-description-edit',
                  onClick: EventHandlers.handleClick,
                  type: VirtualDomElements.Input,
                  value: editDescription ? 'Preview' : 'Edit',
                },
              ],
            ]),
            ...description,
          ],
          [
            {
              ariaLabel: UiStrings.attachments,
              childCount: 1 + (details?.attachments.length || 1),
              className: 'BoardAttachments',
              type: VirtualDomElements.Section,
            },
            ...Dom.heading(3, 'BoardDetailHeading', 'Attachments'),
            ...attachments,
          ],
          ...(editError
            ? [
                [
                  boardDialogErrorNode3,
                  ...Dom.textNode(editError),
                  ...Dom.button(
                    'board-card-save-retry',
                    'Try again',
                    'BoardButton',
                  ),
                ],
              ]
            : []),
          ...(savingCard
            ? [[boardActivityDateNode2, ...Dom.textNode('Saving…')]]
            : []),
        ]),
        renderActivity(state, now),
      ]),
    ]),
  ]
  return Dom.div('BoardCardDialogs', [
    cardDialog,
    ...(imagePreview ? [renderImagePreview(imagePreview)] : []),
  ])
}

const boardDialogErrorNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardDialogError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const boardDetailsErrorNode: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'BoardDetailsError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const boardDialogErrorNode2: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardDialogError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const boardActivityDateNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardActivityDate',
  role: AriaRoles.Status,
  type: VirtualDomElements.Div,
}

const boardImagePreviewOverlayNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.imagePreview,
  ariaModal: true,
  childCount: 1,
  className: 'BoardImagePreviewOverlay',
  onClick: EventHandlers.handleDialogOverlayClick,
  onKeyDown: EventHandlers.handleDialogKeyDown,
  role: dialogRole,
  type: VirtualDomElements.Div,
}

const boardDescriptionSectionNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.description,
  childCount: 2,
  className: 'BoardDescriptionSection',
  type: VirtualDomElements.Section,
}

const boardFieldNode: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'BoardField',
  type: VirtualDomElements.Label,
}

const boardDialogErrorNode3: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'BoardDialogError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const boardActivityDateNode2: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardActivityDate',
  role: AriaRoles.Status,
  type: VirtualDomElements.Div,
}
