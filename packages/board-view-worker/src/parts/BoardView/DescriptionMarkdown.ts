import { VirtualDomElements } from '@lvce-editor/virtual-dom-worker'
import * as Dom from '../VirtualDom/VirtualDom.ts'
import { parseHttpUrl } from './HttpUrl.ts'

type InlineToken = {
  readonly endIndex: number
  readonly node: Dom.Node
}

const parseLinkToken = (
  text: string,
  index: number,
): InlineToken | undefined => {
  const image = text.startsWith('![', index)
  if (!image && !text.startsWith('[', index)) return undefined
  const labelStart = index + (image ? 2 : 1)
  const labelEnd = text.indexOf('](', labelStart)
  if (labelEnd <= labelStart) return undefined
  const destinationStart = labelEnd + 2
  const destinationEnd = text.indexOf(')', destinationStart)
  if (destinationEnd <= destinationStart) return undefined
  const destination = text.slice(destinationStart, destinationEnd)
  const url = parseHttpUrl(destination)
  if (!url || destination.includes(' ')) return undefined
  const label = text.slice(labelStart, labelEnd)
  const node = image
    ? [
        {
          alt: label,
          childCount: 0,
          className: 'BoardDescriptionImage',
          loading: 'lazy',
          src: url,
          type: VirtualDomElements.Img,
        },
      ]
    : Dom.link(url, label, 'BoardDescriptionLink')
  return { endIndex: destinationEnd + 1, node }
}

const autoLinkPattern = /<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>"`]+)/iuy
const urlContinuation = /[\p{L}\p{N}_@/:]/u
const trailingPunctuation = /[.,!?;:]/u

const trimBareUrl = (value: string): string => {
  let openParentheses = 0
  let closeParentheses = 0
  for (const char of value) {
    if (char === '(') openParentheses++
    else if (char === ')') closeParentheses++
  }
  let end = value.length
  while (end > 0) {
    const char = value[end - 1]
    if (char === ')' && closeParentheses > openParentheses) {
      closeParentheses--
    } else if (!trailingPunctuation.test(char)) {
      break
    }
    end--
  }
  return value.slice(0, end)
}

const parseAutoLink = (
  text: string,
  index: number,
): InlineToken | undefined => {
  if (
    text[index] !== '<' &&
    index > 0 &&
    urlContinuation.test(text[index - 1])
  ) {
    return undefined
  }
  autoLinkPattern.lastIndex = index
  const match = autoLinkPattern.exec(text)
  if (!match) return undefined
  const [, enclosed, bare] = match
  const label = enclosed ?? trimBareUrl(bare)
  const url = parseHttpUrl(label)
  if (!url) return undefined
  return {
    endIndex: index + (enclosed ? match[0] : label).length,
    node: Dom.link(url, label, 'BoardDescriptionLink'),
  }
}

const parseFormattedToken = (
  text: string,
  index: number,
): InlineToken | undefined => {
  const bold = text.startsWith('**', index)
  let marker = ''
  if (bold) {
    marker = '**'
  } else if (text[index] === '`') {
    marker = '`'
  }
  if (!marker) return undefined
  const contentStart = index + marker.length
  const endIndex = text.indexOf(marker, contentStart)
  if (endIndex <= contentStart) return undefined
  const type = bold ? VirtualDomElements.Strong : VirtualDomElements.Code
  return {
    endIndex: endIndex + marker.length,
    node: [
      { childCount: 1, type: type },
      ...Dom.textNode(text.slice(contentStart, endIndex)),
    ],
  }
}

const renderInline = (text: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let textStart = 0
  let index = 0
  while (index < text.length) {
    const token =
      parseLinkToken(text, index) ||
      parseFormattedToken(text, index) ||
      parseAutoLink(text, index)
    if (!token) {
      index++
      continue
    }
    if (index > textStart) {
      children.push(Dom.textNode(text.slice(textStart, index)))
    }
    children.push(token.node)
    index = token.endIndex
    textStart = index
  }
  if (textStart < text.length) {
    children.push(Dom.textNode(text.slice(textStart)))
  }
  return children
}

const parseHeading = (
  line: string,
): { readonly level: number; readonly text: string } | undefined => {
  let level = 0
  while (line[level] === '#' && level < 6) level++
  if (level === 0 || line[level] !== ' ') return undefined
  const text = line.slice(level).trim()
  return text ? { level, text } : undefined
}

const parseListItem = (line: string): string | undefined => {
  if (
    (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('+ ')) &&
    line.length > 2
  ) {
    return line.slice(2)
  }
  return undefined
}

export const renderDescriptionMarkdown = (text: string): Dom.Node => {
  const blocks: Dom.Node[] = []
  let paragraph: string[] = []
  let list: string[] = []
  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const inline = paragraph.flatMap((line, index) => [
      ...(index ? [Dom.textNode('\n')] : []),
      ...renderInline(line),
    ])
    blocks.push([
      { childCount: inline.length, type: VirtualDomElements.P },
      ...inline.flat(),
    ])
    paragraph = []
  }
  const flushList = (): void => {
    if (list.length === 0) return
    blocks.push([
      { childCount: list.length, type: VirtualDomElements.Ul },
      ...list.flatMap((item) => {
        const inline = renderInline(item)
        return [
          { childCount: inline.length, type: VirtualDomElements.Li },
          ...inline.flat(),
        ]
      }),
    ])
    list = []
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    const heading = parseHeading(trimmed)
    const item = parseListItem(trimmed)
    if (!trimmed) {
      flushParagraph()
      flushList()
    } else if (heading) {
      flushParagraph()
      flushList()
      blocks.push(
        Dom.heading(
          heading.level as 1 | 2 | 3 | 4 | 5 | 6,
          'BoardDescriptionHeading',
          renderInline(heading.text),
        ),
      )
    } else if (item) {
      flushParagraph()
      list.push(item)
    } else {
      flushList()
      paragraph.push(line)
    }
  }
  flushParagraph()
  flushList()
  return Dom.div('BoardDescriptionMarkdown', blocks)
}
