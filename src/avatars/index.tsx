import type { ComponentType } from 'react'
import { Grok } from './Grok'
import { Parcel } from './Parcel'

export const avatars: { id: string, name: string, render: ComponentType }[] = [
  { id: 'grok', name: '墨球', render: Grok },
  { id: 'parcel', name: '箱中墨球', render: Parcel }
]

export function Avatar({ id, mood = 'idle' }: { id: string, mood?: string }) {
  const Character = (avatars.find(avatar => avatar.id === id) ?? avatars[0]).render
  return <span className={'character ' + mood}><Character /></span>
}
