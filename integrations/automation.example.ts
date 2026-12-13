import { createTrigger } from './trigger'

// First enable Event for Release rehearsal in the template workspace.
// Run again with the same ID to check the receipt, or supply a new ID to start a new rehearsal.
async function demo() {
  const eventId = process.argv[2] ?? 'demo-42'
  const trigger = createTrigger('demo_tracker')
  const receipt = await trigger.send('RELEASE_READY', eventId)
  console.log(receipt)
}
demo().catch((error) => {
  console.error(error.code === 'ENOENT' ? 'TRIGGER_NOT_CONFIGURED' : error.message)
  process.exitCode = 1
})
