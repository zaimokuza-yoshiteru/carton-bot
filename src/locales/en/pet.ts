import type zh from '../zh/pet'

export default {
  idle: 'Default',
  working: 'Working',
  waiting: 'Pending',
  file: 'Choose a video with a .webm extension.',
  play: 'Could not read the video. Choose a playable WebM file.',
  storage: 'Could not save. Check device storage and permissions.',
  help: 'Use your own WebM videos, ideally with a transparent background. Only the default clip is required.',
  local: 'Clips stay on this device.',
  empty: 'Choose default clip',
  choose: 'Choose file',
  replace: 'Replace {slot} clip',
  preview: 'Preview {slot}',
  fallback: 'Use default clip',
  checking: 'Checking video…',
  saving: 'Saving…',
  remove: 'Remove {slot} clip',
  removeAll: 'Remove all',
  confirm: 'Remove saved clips and switch back to Inkball? The original files will stay on your device.',
  keep: 'Keep clips',
  delete: 'Remove clips',
  cancel: 'Cancel',
  save: 'Save and use'
} satisfies Record<keyof typeof zh, string>
