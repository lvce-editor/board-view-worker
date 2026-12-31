import { expect, test } from '@jest/globals'
import { readPreference } from '../src/parts/BoardPreference/BoardPreference.ts'

const createRead =
  (preferences: Readonly<Record<string, unknown>>) =>
  async (key: string): Promise<unknown> =>
    preferences[key]

test('reads a setting saved before Boards had its own namespace', async () => {
  const read = createRead({ 'chat2.connectedBoardIds': ['5k8NLHLh'], 'chat2.optimisticImageUpload': false })
  expect(await readPreference(read, 'connectedBoardIds')).toStrictEqual(['5k8NLHLh'])
  expect(await readPreference(read, 'optimisticImageUpload')).toBe(false)
  expect(await readPreference(read, 'connectedBoardNames')).toBeUndefined()
})

test('ignores the old setting once the new one has a value', async () => {
  const read = createRead({
    'boards.backendUrl': '',
    'boards.connectedBoardIds': [],
    'chat2.backendUrl': 'https://chat.test',
    'chat2.connectedBoardIds': ['5k8NLHLh'],
  })
  expect(await readPreference(read, 'connectedBoardIds')).toStrictEqual([])
  expect(await readPreference(read, 'backendUrl')).toBe('')
})
