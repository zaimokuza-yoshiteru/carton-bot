import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTrigger } from './trigger'

// First enable Event for Release rehearsal in the template workspace.
// Run again with the same ID to check the receipt, or supply a new ID to start a new rehearsal.
async function demo() {
  const [eventId = 'demo-42', mode, port, folder, ...extra] = process.argv.slice(2)
  if (
    eventId.startsWith('--') ||
    (mode !== undefined &&
      (mode !== '--demo' || !port || !/^carton-demo-[a-zA-Z0-9]{6}$/.test(folder ?? '') || extra.length))
  ) {
    throw Error('EXPECTED_EVENT_ID_AND_OPTIONAL_DEMO_ARGUMENTS')
  }
  const trigger = createTrigger('demo_tracker', mode ? { port, home: join(tmpdir(), folder) } : undefined)
  const receipt = await trigger.send('RELEASE_READY', eventId)
  console.log(receipt)
}
demo().catch((error) => {
  console.error(error.code === 'ENOENT' ? 'TRIGGER_NOT_CONFIGURED' : error.message)
  process.exitCode = 1
})
