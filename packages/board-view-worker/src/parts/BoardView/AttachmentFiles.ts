// Browsers may report an empty MIME type for dragged or pasted text files, so
// those fall back to their extension.
const textAttachmentPattern = /\.(?:html?|txt)$/iu
const textAttachmentTypes: ReadonlySet<string> = new Set([
  'text/html',
  'text/plain',
])

export const isImageAttachmentFile = (file: Readonly<File>): boolean =>
  file.type.startsWith('image/')

export const isSupportedAttachmentFile = (file: Readonly<File>): boolean =>
  isImageAttachmentFile(file) ||
  textAttachmentTypes.has(file.type) ||
  (file.type === '' && textAttachmentPattern.test(file.name))
