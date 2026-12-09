import { expect, test } from '@jest/globals'
import { getCardHeightClassName } from '../src/parts/BoardView/Render.ts'

const validClassName = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/u

test('keeps integer view uids readable', () => {
  expect(getCardHeightClassName(12, 'card-2')).toBe('BoardCardHeight-12-card-2')
})

test('escapes fractional view uids so the class stays a valid selector', () => {
  const className = getCardHeightClassName(0.5977798168827886, 'aaaa')
  expect(className).toBe('BoardCardHeight-0_2e_5977798168827886-aaaa')
  expect(className).toMatch(validClassName)
})

test('escapes unsafe card id characters', () => {
  expect(getCardHeightClassName(1, 'a.b c')).toMatch(validClassName)
})
