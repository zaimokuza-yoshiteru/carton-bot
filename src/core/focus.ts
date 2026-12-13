import type { Step } from './scenarios'

// A reply or archive should not hide the main operation in the task title.
export function focusStep(steps: Step[]) {
  return (
    steps.findLast((step) => step.stage === 4) ??
    steps.findLast((step) => step.stage === 1 || step.stage === 3) ??
    steps.findLast((step) => step.stage !== 6) ??
    steps.at(-1)
  )
}
