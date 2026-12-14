import { useLayoutEffect, useRef } from 'react'

// Close while the dialog is still mounted so the browser can restore its opener,
// including the previous dialog when a detail sheet is stacked above it.
export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return dialog
}

// Inline confirmations can replace the button that opened them. Land on the safe
// choice and restore the trigger only when focus would otherwise fall to the page.
export function usePromptFocus(open: boolean) {
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    if (open) cancel.current?.focus()
    else if (wasOpen.current && document.activeElement === document.body) trigger.current?.focus()
    wasOpen.current = open
  }, [open])
  return { trigger, cancel }
}
