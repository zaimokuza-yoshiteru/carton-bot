import type { Monitor } from '../local/monitor'
import { diagnosticDemo } from './diagnostic'
import { inquiryDemos } from './inquiries'
import { releaseDemo } from './release'

// Only include simulations here. Adapter templates require explicit registration by the host.
export function demoAutomation(getMonitor: () => Monitor) {
  const examples = [inquiryDemos(getMonitor), releaseDemo(getMonitor), diagnosticDemo(getMonitor)]
  return {
    tools: examples.flatMap((example) => example.tools),
    flows: examples.flatMap((example) => example.flows),
    automations: examples.flatMap((example) => example.automations)
  }
}
