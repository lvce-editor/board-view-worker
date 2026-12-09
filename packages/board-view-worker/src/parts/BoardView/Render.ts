import type { VirtualDomNode } from '@lvce-editor/virtual-dom-worker'
import { AriaRoles } from '@lvce-editor/virtual-dom-worker'
import {
  mergeClassNames,
  VirtualDomElements,
} from '@lvce-editor/virtual-dom-worker'
import type {
  BoardError,
  TrelloBoard,
  TrelloBoardSummary,
  TrelloCard,
  TrelloSearchResult,
} from './Trello.ts'
import { getBoardHash } from '../BoardUrl/BoardUrl.ts'
/* eslint-disable unicorn/max-nested-calls */
import * as EventHandlers from '../EventHandlers/EventHandlers.ts'
import * as UiStrings from '../UiStrings/UiStrings.ts'
import * as Dom from '../VirtualDom/VirtualDom.ts'
import {
  canVirtualize,
  getCardHeight,
  renderCardWindow,
  type CardList,
  type CardViewport,
} from './CardLayout.ts'
import { maxTrelloTextLength } from './TrelloLimits.ts'

const imgRole = 'img'
const sequentialTabIndex = 0

const primaryButtonClass = mergeClassNames('BoardButton', 'BoardPrimaryButton')
const cardTitleInputClass = mergeClassNames('BoardInput', 'BoardCardTitleInput')
const cancelCardClass = mergeClassNames('BoardButton', 'BoardCancelCard')
const cardButtonClass = mergeClassNames('BoardCard', 'BoardCardButton')
const activeCardClass = 'BoardCardActive'
const activeCardElementId = 'BoardCardActive'
const searchInputClass = mergeClassNames('BoardInput', 'BoardSearchInput')
const unsafeClassCharacter = /[^a-zA-Z0-9-]/gu

interface CardDraft {
  readonly error?: BoardError | undefined
  readonly listId: string
  readonly saving: boolean
  readonly title: string
}

export interface BoardState {
  readonly accountConnected?: boolean
  readonly authorizationUrl?: string | undefined
  readonly authorizing?: boolean
  readonly authorizingCovers?: boolean
  readonly board: TrelloBoard | undefined
  readonly boardId: string
  readonly boards: readonly TrelloBoardSummary[]
  readonly cardDraft?: CardDraft | undefined
  readonly connectedIds: readonly string[]
  readonly connectedNames: Readonly<Record<string, string>>
  readonly discoveringBoards?: boolean
  readonly draggedCardId?: string | undefined
  readonly dropTargetId?: string | undefined
  readonly editingCardId?: string | undefined
  readonly error: BoardError | undefined
  readonly listActionsId?: string | undefined
  readonly loading: boolean
  // Fast loads finish before the delayed loading status appears.
  readonly loadingStatusDelayed?: boolean
  readonly optionsOpen?: boolean
  readonly providerSelected: boolean
  readonly searchError?: BoardError | undefined
  readonly searchLoading?: boolean
  readonly searchQuery?: string
  readonly searchResults?: readonly TrelloSearchResult[]
}

const authorizationActions = (
  state: Readonly<BoardState>,
  action: string,
  label: string,
): readonly Dom.Node[] => {
  const { authorizationUrl, authorizing, loading } = state
  const buttonLabel = authorizing ? 'Preparing connection…' : label
  const buttonClass =
    action === 'board-authorize' ? primaryButtonClass : 'BoardButton'
  return [
    authorizationUrl
      ? Dom.link(authorizationUrl, 'Continue to Trello', primaryButtonClass)
      : Dom.button(action, buttonLabel, buttonClass, {
          disabled: loading || Boolean(authorizing),
        }),
    ...(authorizing
      ? [
          Dom.button(
            'board-cancel-authorization',
            'Stop waiting',
            'BoardButton',
          ),
        ]
      : []),
  ]
}

const renderComposer = (
  state: BoardState,
  listId: string,
  listName: string,
): Dom.Node => {
  const { authorizing, cardDraft: draft, loading } = state
  const busy = loading || Boolean(authorizing)
  if (draft?.listId !== listId)
    return Dom.button(
      `board-add:${listId}`,
      'Add a card',
      'BoardButton BoardAddCard',
      {
        ariaLabel: `Add a card to ${listName}`,
        disabled: Boolean(draft?.saving) || busy,
      },
    )
  return Dom.form('board-create-card', 'BoardCardComposer', [
    [
      {
        ariaLabel: UiStrings.cardTitle,
        autocomplete: 'off',
        childCount: 0,
        className: cardTitleInputClass,
        disabled: draft.saving || busy,
        name: 'board-card-title',
        onBlur: EventHandlers.handleBlur,
        onInput: EventHandlers.handleCardTitleInput,
        onKeyDown: EventHandlers.handleCardTitleKeyDown,
        placeholder: UiStrings.enterACardTitle,
        rows: 1,
        spellcheck: false,
        type: VirtualDomElements.TextArea,
        value: draft.title,
      },
    ],
    ...(draft.error
      ? [[boardCardErrorNode, ...Dom.textNode(draft.error.message)]]
      : []),
    ...(draft.error?.code === 'TRELLO_WRITE_DENIED'
      ? [
          Dom.div(
            'BoardCardActions',
            authorizationActions(
              state,
              'board-reconnect-card',
              'Reconnect Trello',
            ),
          ),
        ]
      : []),
    Dom.div('BoardCardActions', [
      [
        {
          buttonType: 'submit',
          childCount: 1,
          className: primaryButtonClass,
          disabled:
            draft.saving ||
            busy ||
            !draft.title.trim() ||
            draft.title.trim().length > maxTrelloTextLength,
          type: VirtualDomElements.Button,
        },
        ...Dom.textNode(draft.saving ? 'Adding…' : 'Add card'),
      ],
      Dom.button('board-cancel-card', 'Cancel', cancelCardClass, {
        disabled: draft.saving || busy,
      }),
    ]),
  ])
}

const renderBoardTile = (
  board: TrelloBoardSummary,
  loading: boolean,
  ariaLabel = `Open ${board.name}`,
): Dom.Node => {
  const { backgroundImage } = board
  const image: Dom.Node = backgroundImage
    ? [
        {
          alt: '',
          childCount: 0,
          className: 'BoardTileImage',
          src: backgroundImage,
          type: VirtualDomElements.Img,
        },
      ]
    : []
  return [
    {
      ariaLabel,
      buttonType: 'button',
      childCount: 2,
      className: 'BoardTile',
      disabled: loading,
      name: `board-select:${board.id}`,
      onClick: EventHandlers.handleClick,
      type: VirtualDomElements.Button,
    },
    {
      childCount: image.length,
      className: 'BoardTileBackground',
      // Keep Trello's per-board colors and gradients on each thumbnail.
      // eslint-disable-next-line virtual-dom/no-inline-style
      style: [
        board.backgroundColor && `background-color:${board.backgroundColor}`,
        board.backgroundGradient &&
          `background-image:${board.backgroundGradient}`,
        board.backgroundColor &&
          !board.backgroundGradient &&
          'background-image:none',
      ]
        .filter(Boolean)
        .join(';'),
      type: VirtualDomElements.Span,
    },
    ...image,
    boardTileNameNode,
    ...Dom.textNode(board.name),
  ]
}

const renderBoardTiles = (state: BoardState): Dom.Node => {
  const { boards, loading, searchQuery = '' } = state
  const query = searchQuery.trim().toLocaleLowerCase()
  const matchingBoards = query
    ? boards.filter((board) => board.name.toLocaleLowerCase().includes(query))
    : boards
  return Dom.div(
    'BoardTileGrid',
    matchingBoards.map((board) => renderBoardTile(board, loading)),
  )
}

const renderBoardSearch = (state: BoardState): Dom.Node => {
  const {
    boards,
    searchError,
    searchLoading,
    searchQuery = '',
    searchResults = [],
  } = state
  const query = searchQuery.trim().toLocaleLowerCase()
  const matchingBoards = boards.some((board) =>
    board.name.toLocaleLowerCase().includes(query),
  )
  const showEmpty = searchResults.length === 0 && !searchLoading && !searchError
  const emptyContent = [
    matchingBoards
      ? renderBoardTiles(state)
      : Dom.div('BoardSearchEmpty', [Dom.textNode('No boards or cards found')]),
  ]
  const renderSearchResult = (result: TrelloSearchResult): Dom.Node => {
    const isBoard = result.kind === 'board'
    const boardName =
      result.boardName ||
      boards.find((board) => board.id === result.boardId)?.name
    const context = [boardName, result.listName].filter(Boolean).join(' · ')
    const contextNodes = context
      ? [boardSearchResultContextNode, ...Dom.textNode(context)]
      : []
    return [
      {
        buttonType: 'button',
        childCount: 2,
        className: 'BoardSearchResult',
        name: isBoard
          ? `board-select:${result.id}`
          : `board-search-card:${result.id}`,
        onClick: EventHandlers.handleClick,
        type: VirtualDomElements.Button,
      },
      {
        ariaHidden: true,
        childCount: 0,
        className: mergeClassNames(
          'BoardSearchResultIcon',
          isBoard ? 'BoardSearchBoardIcon' : 'BoardSearchCardIcon',
        ),
        type: VirtualDomElements.Span,
      },
      {
        childCount: context ? 2 : 1,
        className: 'BoardSearchResultText',
        type: VirtualDomElements.Span,
      },
      boardSearchResultTitleNode,
      ...Dom.textNode(result.name),
      ...contextNodes,
    ]
  }
  const renderSearchGroup = (
    label: string,
    results: readonly TrelloSearchResult[],
  ): readonly Dom.Node[] =>
    results.length > 0
      ? [
          [
            {
              ariaLabel: label,
              childCount: results.length + 1,
              className: 'BoardSearchGroup',
              role: AriaRoles.Group,
              type: VirtualDomElements.Div,
            },
            boardSearchGroupLabelNode,
            ...Dom.textNode(label),
            ...results.flatMap(renderSearchResult),
          ],
        ]
      : []
  return Dom.div('BoardSearch', [
    [
      {
        ariaLabel: UiStrings.searchBoards,
        autoComplete: 'off',
        childCount: 0,
        className: searchInputClass,
        inputType: 'search',
        name: 'board-search',
        onBlur: EventHandlers.handleBlur,
        onInput: EventHandlers.handleInput,
        placeholder: UiStrings.searchBoardsAndCards,
        spellcheck: false,
        type: VirtualDomElements.Input,
        value: searchQuery,
      },
    ],
    ...(query
      ? [
          Dom.div('BoardSearchResults', [
            ...(searchLoading
              ? [
                  Dom.div('BoardSearchStatus', [
                    Dom.textNode('Searching Trello…'),
                  ]),
                ]
              : []),
            ...(searchError
              ? [
                  Dom.div('BoardSearchError', [
                    Dom.textNode(searchError.message),
                  ]),
                ]
              : []),
            ...renderSearchGroup(
              'Boards',
              searchResults.filter((result) => result.kind === 'board'),
            ),
            ...renderSearchGroup(
              'Cards',
              searchResults.filter((result) => result.kind === 'card'),
            ),
            ...(showEmpty ? emptyContent : []),
          ]),
        ]
      : []),
  ])
}

const connectionHelp = (state: BoardState): string => {
  const { boards, error } = state
  if (!error && boards.length === 0)
    return 'No open boards found. Create a board in Trello, then refresh this list.'
  return 'Trello is connected. Choose a board to open it.'
}

const renderConnection = (state: BoardState): readonly Dom.Node[] => {
  const { accountConnected, authorizing, loading, searchQuery } = state
  return accountConnected
    ? [
        Dom.div('BoardCredentialsHelp', [Dom.textNode(connectionHelp(state))]),
        renderBoardSearch(state),
        ...(searchQuery ? [] : [renderBoardTiles(state)]),
        Dom.button('board-check-account', 'Refresh boards', 'BoardButton', {
          disabled: loading,
        }),
        Dom.button(
          'board-disconnect-account',
          'Disconnect Trello',
          'BoardButton',
          { disabled: loading },
        ),
      ]
    : [
        Dom.div('BoardCredentialsHelp', [
          Dom.textNode(
            authorizing
              ? 'Allow access in Trello. This view will update when you finish.'
              : 'Sign in to LVCE, then authorize Trello to read your boards and add cards.',
          ),
        ]),
        Dom.div(
          'BoardAuthorizationActions',
          authorizationActions(state, 'board-authorize', 'Authorize Trello'),
        ),
      ]
}
const renderSetup = (state: BoardState): Dom.Node => {
  const {
    boards,
    connectedIds,
    connectedNames,
    loading,
    providerSelected,
    searchQuery,
  } = state
  const showProviderGrid = !providerSelected
  const rememberedIds = connectedIds.filter((id) =>
    boards.every((board) => board.id !== id && board.fullId !== id),
  )
  return Dom.div('BoardSetup', [
    Dom.heading(2, 'BoardSetupTitle', 'Connect a board'),
    ...(showProviderGrid
      ? [
          Dom.div('BoardProviderGrid', [
            Dom.button(
              'board-provider:trello',
              'Connect Trello',
              'BoardProviderCard',
              { ariaLabel: 'Connect Trello' },
            ),
          ]),
        ]
      : [
          Dom.div('BoardProviderSetup', [
            Dom.button('board-providers', 'All providers', 'BoardBackButton'),
            Dom.heading(3, 'BoardProviderTitle', 'Connect a Trello board'),
          ]),
          Dom.div('BoardIntro', [
            Dom.textNode(
              'Bring your lists and cards into the editor. Add, edit, and move cards here to update them in Trello.',
            ),
          ]),
          ...renderConnection(state),
          ...(!searchQuery && rememberedIds.length > 0
            ? [
                Dom.div('BoardRemembered', [
                  Dom.heading(3, 'BoardRememberedTitle', 'Remembered boards'),
                  ...rememberedIds.map((id) => {
                    const name = connectedNames[id] ?? id
                    return renderBoardTile(
                      { id, name },
                      loading,
                      `Open remembered board ${name}`,
                    )
                  }),
                ]),
              ]
            : []),
        ]),
  ])
}

const renderBadges = (card: Readonly<TrelloCard>): readonly Dom.Node[] => {
  const badges: Dom.Node[] = []
  for (const [count, label, icon] of [
    [card.commentCount, 'comment', 'Comment'],
    [card.attachmentCount, 'attachment', 'Attachment'],
  ] as const) {
    if (!count) continue
    const description = `${count} ${label}${count === 1 ? '' : 's'}`
    badges.push([
      {
        ariaLabel: description,
        childCount: 2,
        className: 'BoardCardBadge',
        role: imgRole,
        title: description,
        type: VirtualDomElements.Span,
      },
      {
        ariaHidden: true,
        childCount: 0,
        className: mergeClassNames(
          'BoardCardBadgeIcon',
          `BoardCardBadge${icon}Icon`,
        ),
        type: VirtualDomElements.Span,
      },
      ...Dom.textNode(String(count)),
    ])
  }
  return badges.length > 0 ? [Dom.div('BoardCardBadges', badges)] : []
}

const renderError = (state: Readonly<BoardState>): Dom.Node | undefined => {
  const { authorizationUrl, board, error, loading } = state
  if (!error) return undefined
  const children: readonly Dom.Node[] = [
    Dom.heading(2, 'BoardErrorTitle', error.code),
    Dom.textNode(error.message),
    ...(error.code === 'TRELLO_REAUTHORIZE_REQUIRED'
      ? [
          Dom.button('board-reconnect', 'Reconnect Trello', 'BoardButton'),
          ...(authorizationUrl
            ? [
                Dom.link(
                  authorizationUrl,
                  'Continue to Trello',
                  primaryButtonClass,
                ),
              ]
            : []),
        ]
      : []),
    Dom.button(
      board ? 'board-retry' : 'board-check-account',
      'Try again',
      'BoardButton',
      { disabled: loading },
    ),
  ]
  return [
    {
      childCount: children.length,
      className: 'BoardError',
      role: AriaRoles.Alert,
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

const renderListActions = (
  state: Readonly<BoardState>,
  listId: string,
  listName: string,
): Dom.Node => {
  const { authorizing, cardDraft, listActionsId, loading } = state
  const expanded = listActionsId === listId
  const disabled = loading || Boolean(authorizing || cardDraft?.saving)
  const label = `List actions for ${listName}`
  return Dom.div(
    'BoardListActions',
    [
      Dom.button(
        `list-actions:${listId}`,
        '…',
        'BoardButton BoardListActionsButton',
        {
          ariaExpanded: expanded,
          ariaLabel: label,
          disabled,
          title: 'List actions',
        },
      ),
      ...(expanded
        ? [
            [
              {
                ariaLabel: label,
                childCount: 1,
                className: 'BoardOverflowMenu',
                role: AriaRoles.Group,
                type: VirtualDomElements.Div,
              },
              ...Dom.button(`board-add:${listId}`, 'Add card', 'BoardButton', {
                disabled,
              }),
            ],
          ]
        : []),
    ],
    { onKeyDown: 'handleDialogKeyDown' },
  )
}

const toClassPart = (value: string): string =>
  value.replaceAll(
    unsafeClassCharacter,
    (character) => `_${character.codePointAt(0)!.toString(16)}_`,
  )

// Hosts may assign fractional view uids, such as 0.25.
export const getCardHeightClassName = (uid: number, cardId: string): string =>
  `BoardCardHeight-${toClassPart(String(uid))}-${toClassPart(cardId)}`

type CardHeightClass = (
  card: Readonly<TrelloCard>,
  titleHeight: number,
) => string

const renderCss = (heights: Readonly<ReadonlyMap<string, number>>): string =>
  heights
    .entries()
    .map(
      ([className, height]: readonly [string, number]) =>
        `.${className}{--BoardCardHeight:${height}px;--BoardCardContainment:strict}`,
    )
    .toArray()
    .join('\n')

const renderColumns = (
  state: BoardState,
  board: TrelloBoard,
  lists: Readonly<ReadonlyMap<string, Readonly<CardList>>>,
  listViewportById: Readonly<ReadonlyMap<string, Readonly<CardViewport>>>,
  activeCardId: string | undefined,
  cardHeightClass: CardHeightClass,
): Dom.Node => {
  const { dropTargetId } = state
  const children: readonly Dom.Node[] = board.lists.map((list) => [
    {
      ariaLabel: list.name,
      childCount: 3,
      className: `BoardColumn${dropTargetId === list.id ? ' BoardCardsDropTarget' : ''}`,
      name: `board-list:${list.id}`,
      onDragOver: EventHandlers.handleBoardDragOver,
      onDrop: EventHandlers.handleBoardDrop,
      type: VirtualDomElements.Section,
    },
    ...Dom.div('BoardColumnHeader', [
      [
        {
          childCount: 1,
          className: 'BoardColumnTitle',
          title: list.name,
          type: VirtualDomElements.H2,
        },
        ...Dom.textNode(list.name),
      ],
      [
        boardColumnCountNode,
        ...Dom.textNode(String(lists.get(list.id)?.cards.length ?? 0)),
      ],
      renderListActions(state, list.id, list.name),
    ]),
    ...renderCardList(
      state,
      list.id,
      list.name,
      lists.get(list.id),
      listViewportById.get(list.id),
      activeCardId,
      cardHeightClass,
    ),
    ...renderComposer(state, list.id, list.name),
  ])
  return [
    {
      ariaLabel: board.name,
      childCount: children.length,
      className: 'BoardColumns',
      tabIndex: sequentialTabIndex,
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

const renderToolbar = (state: BoardState): Dom.Node => {
  const { board, boardId, cardDraft, loading, optionsOpen } = state
  const overviewDisabled = loading || Boolean(cardDraft?.saving)
  const children: readonly Dom.Node[] = [
    board
      ? [
          boardBreadcrumbNode,
          {
            className: 'BoardBreadcrumbOverview',
            name: 'board-overview',
            ...(overviewDisabled
              ? { ariaDisabled: true }
              : { href: '#', onClick: 'handleClick' }),
            childCount: 1,
            type: VirtualDomElements.A,
          },
          ...Dom.textNode('Boards'),
          spanNode,
          ...Dom.textNode('/'),
          ...Dom.heading(1, 'BoardTitle', [
            [
              // The breadcrumb opens the selected board in this tab.
              // eslint-disable-next-line virtual-dom/secure-links
              {
                childCount: 1,
                href: getBoardHash(boardId),
                type: VirtualDomElements.A,
              },
              ...Dom.textNode(board.name),
            ],
          ]),
        ]
      : Dom.heading(1, 'BoardTitle', 'Boards'),
    ...(board ? [renderBoardSearch(state)] : []),
    ...(board
      ? [
          Dom.div(
            'BoardOverflow',
            [
              Dom.button(
                'board-options',
                '…',
                'BoardButton BoardOptionsButton',
                {
                  ariaExpanded: Boolean(optionsOpen),
                  ariaLabel: 'More board options',
                  disabled: loading,
                },
              ),
              ...(optionsOpen
                ? [
                    [
                      boardOverflowMenuNode,
                      ...Dom.button(
                        'board-refresh',
                        'Refresh board',
                        'BoardButton',
                        {
                          disabled: loading || Boolean(cardDraft?.saving),
                        },
                      ),
                      ...Dom.button(
                        'board-change',
                        'Connect another board',
                        'BoardButton',
                      ),
                      ...Dom.button(
                        'board-disconnect',
                        'Forget board',
                        'BoardButton',
                      ),
                      ...Dom.button(
                        'board-disconnect-account',
                        'Disconnect Trello',
                        'BoardButton',
                        { disabled: loading },
                      ),
                    ],
                  ]
                : []),
            ],
            { onKeyDown: 'handleDialogKeyDown' },
          ),
        ]
      : []),
  ]
  return [
    {
      childCount: children.length,
      className: board
        ? 'BoardToolbar'
        : 'BoardToolbar BoardToolbarWithoutBoard',
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

const getBoardStyle = (board: TrelloBoard | undefined): string => {
  const color = board?.backgroundColor ?? 'var(--BoardBackground)'
  // The workbench splits inline style declarations at literal semicolons.
  const image = board?.backgroundImage
    ? `url("${board.backgroundImage.replace(';', '\\3b ')}")`
    : (board?.backgroundGradient ?? 'none')
  return `background-color:${color};background-image:${image}`
}

const renderCardLabels = (
  labels: TrelloCard['labels'],
): readonly Dom.Node[] => {
  if (!labels?.length) return []
  return [
    Dom.div(
      'BoardCardLabels',
      labels.map((label) => [
        {
          ariaLabel: label.name,
          childCount: 0,
          className: mergeClassNames(
            'BoardCardLabel',
            `BoardCardLabel-${label.color}`,
          ),
          role: imgRole,
          type: VirtualDomElements.Span,
        },
      ]),
    ),
  ]
}

const renderStatus = (state: BoardState): readonly Dom.Node[] => {
  const { authorizing, discoveringBoards, loading, loadingStatusDelayed } =
    state
  if (!loading && !authorizing) return []
  // Keep the status node in place while it is delayed, so showing it later
  // updates an existing node instead of appending a new last child.
  if (!authorizing && loadingStatusDelayed)
    return [[boardStatusPlaceholderNode]]
  const loadingMessage = discoveringBoards
    ? 'Loading your Trello boards…'
    : 'Loading…'
  return [
    [
      boardStatusNode,
      ...Dom.textNode(
        authorizing ? 'Waiting for Trello authorization…' : loadingMessage,
      ),
    ],
  ]
}

const renderCoverAuthorization = (state: BoardState): readonly Dom.Node[] => {
  const { authorizing, authorizingCovers, board } = state
  if (!board?.coverConnectionRequired || (authorizing && !authorizingCovers))
    return []
  return [
    Dom.div(
      'BoardCoverAuthorization',
      authorizationActions(
        state,
        'board-authorize-covers',
        'Connect Trello images',
      ),
    ),
  ]
}

// Cards are non-focusable options of their list. Focus stays on the list, which
// points at the active card with aria-activedescendant. An anchor without href
// is used because, unlike a div, it reflects name as an attribute, which the
// list's delegated event listeners and focus restoration rely on.
const renderCard = (
  card: Readonly<TrelloCard>,
  heightClass: string,
  draggable: boolean,
  dragging: boolean,
  active: boolean,
): Dom.Node => {
  const children: readonly Dom.Node[] = [
    ...(card.coverImage
      ? [
          [
            {
              alt: '',
              childCount: 0,
              className: 'BoardCardCover',
              loading: 'lazy',
              referrerPolicy: 'no-referrer',
              src: card.coverImage.url,
              type: VirtualDomElements.Img,
            },
          ],
        ]
      : []),
    ...renderCardLabels(card.labels),
    Dom.div('BoardCardTitle', [Dom.textNode(card.name)]),
    ...renderBadges(card),
  ]
  return [
    {
      childCount: children.length,
      className: mergeClassNames(
        cardButtonClass,
        active ? activeCardClass : '',
        dragging ? 'BoardCardDragging' : '',
        heightClass ? 'BoardCardMeasured' : '',
        heightClass,
      ),
      draggable,
      // The renderer removes hyphenated aria attributes by their exact name.
      ...(active && { 'aria-selected': 'true', id: activeCardElementId }),
      name: `board-card:${card.id}`,
      role: AriaRoles.Option,
      type: VirtualDomElements.A,
    },
    ...children.flat(),
  ]
}

const renderCardList = (
  state: BoardState,
  listId: string,
  listName: string,
  list: Readonly<CardList> | undefined,
  viewport: CardViewport | undefined,
  activeCardId: string | undefined,
  cardHeightClass: CardHeightClass,
): Dom.Node => {
  const { draggedCardId, editingCardId, loading } = state
  const toNode = (
    card: Readonly<TrelloCard>,
    titleHeight: number | undefined,
  ): Dom.Node =>
    renderCard(
      card,
      titleHeight === undefined ? '' : cardHeightClass(card, titleHeight),
      !editingCardId && !loading,
      draggedCardId === card.id,
      activeCardId === card.id,
    )
  const children = list ? renderCardWindow(list, viewport, toNode) : []
  const activeRendered = children.some(
    ([node]) => node?.id === activeCardElementId,
  )
  const hasCards = Boolean(list?.cards.length)
  return Dom.div('BoardCardsViewport', [
    [
      {
        ...(activeRendered && { ariaActivedescendant: activeCardElementId }),
        ...(hasCards && { ariaLabel: `Cards in ${listName}` }),
        childCount: children.length,
        className: 'BoardCards',
        'data-list': listId,
        onClick: EventHandlers.handleClick,
        onDragEnd: EventHandlers.handleBoardDragEnd,
        onDragStart: EventHandlers.handleBoardDragStart,
        onFocus: EventHandlers.handleBoardCardsFocus,
        onKeyDown: EventHandlers.handleBoardCardsKeyDown,
        onPointerDown: EventHandlers.handleCardPointerDown,
        onScroll: EventHandlers.handleBoardCardsScroll,
        role: AriaRoles.ListBox,
        ...(hasCards && { tabIndex: sequentialTabIndex }),
        type: VirtualDomElements.Div,
      },
      ...children.flat(),
    ],
    ...(list && canVirtualize(list)
      ? [[boardCardsResizeProbeNode, ...Dom.div('BoardCardsResizeTarget', [])]]
      : []),
  ])
}

export const render = (
  state: BoardState,
  cardDialog: Dom.Node | undefined,
  lists: Readonly<ReadonlyMap<string, Readonly<CardList>>>,
  listViewportById: Readonly<ReadonlyMap<string, Readonly<CardViewport>>>,
  activeCardId: string | undefined,
  uid: number,
): { readonly css: string; readonly dom: Dom.Node } => {
  const { board, boardId, discoveringBoards, loading } = state
  const heights = new Map<string, number>()
  const cardHeightClass: CardHeightClass = (card, titleHeight) => {
    const className = getCardHeightClassName(uid, card.id)
    heights.set(className, getCardHeight(card, titleHeight))
    return className
  }
  const errorNode = renderError(state)
  const setup =
    board || (loading && (boardId || discoveringBoards))
      ? []
      : [renderSetup(state)]
  const children: readonly Dom.Node[] = [
    renderToolbar(state),
    ...(errorNode ? [errorNode] : []),
    ...renderCoverAuthorization(state),
    ...(board
      ? [
          renderColumns(
            state,
            board,
            lists,
            listViewportById,
            activeCardId,
            cardHeightClass,
          ),
          ...(board.lists.length === 0
            ? [
                Dom.div('BoardEmpty', [
                  Dom.textNode('This board has no open lists yet.'),
                ]),
              ]
            : []),
        ]
      : setup),
    ...renderStatus(state),
    ...(cardDialog ? [cardDialog] : []),
  ]
  const dom: Dom.Node = [
    {
      childCount: children.length,
      className: mergeClassNames('BoardView', board ? 'BoardViewTrello' : ''),
      // Trello supplies the selected board's runtime theme variables.
      // eslint-disable-next-line virtual-dom/no-inline-style
      style: getBoardStyle(board),
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
  return { css: renderCss(heights), dom }
}

const boardCardErrorNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardCardError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const boardTileNameNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardTileName',
  type: VirtualDomElements.Span,
}

const boardSearchResultTitleNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardSearchResultTitle',
  type: VirtualDomElements.Span,
}

const boardSearchResultContextNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardSearchResultContext',
  type: VirtualDomElements.Span,
}

const boardSearchGroupLabelNode: Readonly<VirtualDomNode> = {
  ariaHidden: true,
  childCount: 1,
  className: 'BoardSearchGroupLabel',
  type: VirtualDomElements.Div,
}

const boardColumnCountNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardColumnCount',
  type: VirtualDomElements.Span,
}

const boardBreadcrumbNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.breadcrumb,
  childCount: 3,
  className: 'BoardBreadcrumb',
  type: VirtualDomElements.Nav,
}

const spanNode: Readonly<VirtualDomNode> = {
  ariaHidden: true,
  childCount: 1,
  type: VirtualDomElements.Span,
}

const boardOverflowMenuNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.boardOptions,
  childCount: 4,
  className: 'BoardOverflowMenu',
  role: AriaRoles.Group,
  type: VirtualDomElements.Div,
}

const boardStatusPlaceholderNode: Readonly<VirtualDomNode> = {
  childCount: 0,
  className: 'BoardStatusPlaceholder',
  type: VirtualDomElements.Div,
}

const boardStatusNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'BoardStatus',
  role: AriaRoles.Status,
  type: VirtualDomElements.Div,
}

const boardCardsResizeProbeNode: Readonly<VirtualDomNode> = {
  ariaHidden: true,
  childCount: 1,
  className: 'BoardCardsResizeProbe',
  onScroll: EventHandlers.handleBoardCardsResize,
  type: VirtualDomElements.Div,
}
