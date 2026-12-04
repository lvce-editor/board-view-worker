import type { VirtualDomNode } from '@lvce-editor/virtual-dom-worker'
import { AriaRoles } from '@lvce-editor/virtual-dom-worker'
import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import * as EventHandlers from '../EventHandlers/EventHandlers.ts'
import * as Dom from '../VirtualDom/VirtualDom.ts'

// Keep the card detail node in place while the toast is delayed.
export const renderCardLoadingPlaceholder = (): Dom.Node => [
  boardCardLoadingPlaceholderNode,
]

export const renderCardLoading = (): Dom.Node => [
  boardCardLoadingNode,
  statusNode,
  ...Dom.textNode('Loading card details…'),
  ...Dom.button('board-card-cancel', '', 'BoardDialogClose', {
    ariaLabel: 'Close card',
  }),
]

export const renderCardStartupError = (): Dom.Node =>
  Dom.div(
    'BoardCardLoading',
    [
      [alertNode, ...Dom.textNode('Unable to load card details. Try again.')],
      Dom.button('board-card-details-retry', 'Try again', 'BoardButton'),
      Dom.button('board-card-cancel', '', 'BoardDialogClose', {
        ariaLabel: 'Close card',
      }),
    ],
    { onKeyDown: 'handleDialogKeyDown' },
  )

const boardCardLoadingPlaceholderNode: Readonly<VirtualDomNode> = {
  childCount: 0,
  className: 'BoardCardLoadingPlaceholder',
  type: VirtualDomElements.Div,
}

const boardCardLoadingNode: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'BoardCardLoading',
  onKeyDown: EventHandlers.handleDialogKeyDown,
  type: VirtualDomElements.Div,
}

const statusNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  role: AriaRoles.Status,
  type: VirtualDomElements.Span,
}

const alertNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  role: AriaRoles.Alert,
  type: VirtualDomElements.Span,
}
