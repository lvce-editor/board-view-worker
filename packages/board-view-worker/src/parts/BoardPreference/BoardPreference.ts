type BoardPreference = 'backendUrl' | 'connectedBoardIds' | 'connectedBoardNames' | 'optimisticImageUpload'

export const getPreferenceKey = (name: BoardPreference): string => `boards.${name}`

// Earlier versions kept board settings in the namespace of the chat extension.
// An old value counts only until the setting has a value of its own.
const getLegacyPreferenceKey = (name: BoardPreference): string => `chat2.${name}`

export const readPreference = async (read: (key: string) => Promise<unknown>, name: BoardPreference): Promise<unknown> => {
  const value = await read(getPreferenceKey(name))
  return value ?? read(getLegacyPreferenceKey(name))
}
