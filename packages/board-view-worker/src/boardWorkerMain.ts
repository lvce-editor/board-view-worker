export { activate, deactivate } from './parts/Main/Main.ts'
import { activate } from './parts/Main/Main.ts'

const main = async (): Promise<void> => {
  await activate()
}

main()
