import {
  Boxes,
  BrainCircuit,
  BookOpenText,
  Cpu,
  Workflow,
  Radio,
  ShieldCheck,
  Wrench,
  ListChecks,
  Send,
  TextSearch,
  type LucideIcon
} from 'lucide-react'
import { connectors } from './core/catalog'

import brand from './avatars/assistant.png'

export function Logo() {
  return <img className="brand-mark" src={brand} alt="" draggable={false} />
}

const glyphs: Record<string, LucideIcon> = {
  memory: BookOpenText,
  skills: Boxes,
  bot: Workflow,
  collector: Radio,
  read: TextSearch,
  analysis: BrainCircuit,
  approval: ShieldCheck,
  reply: Send,
  local: Cpu,
  tool: Wrench,
  verify: ListChecks
}
export const stageIcons = ['collector', 'read', 'analysis', 'approval', 'tool', 'verify', 'reply']

export function Icon({ id, size = 30 }: { id: string; size?: number }) {
  const name = connectors.find((item) => item.id === id)?.icon ?? id
  const Generic = Object.hasOwn(glyphs, name) ? glyphs[name] : Boxes
  const logos: Record<string, React.ReactNode> = {
    teams: (
      <>
        <circle cx="20" cy="8" r="6" fill="#7975d8" />
        <circle cx="31" cy="10" r="4" fill="#5651b9" />
        <rect x="23" y="16" width="14" height="15" rx="5" fill="#5550b8" />
        <path d="M10 16H29V26A9.5 9.5 0 0 1 10 26Z" fill="#817ddc" />
        <rect x="1" y="11" width="19" height="19" rx="2" fill="#4d48b8" />
        <path d="M6 16H15M10.5 16V26" stroke="white" strokeWidth="2.5" />
      </>
    ),
    outlook: (
      <>
        <rect x="11" y="4" width="23" height="27" rx="2" fill="#0364bc" />
        <path d="M11 11H34V27H11Z" fill="#47beee" />
        <path d="M23 11H34V18H23Z" fill="#1596ed" />
        <path d="M11 16L24 24L37 16V32H11Z" fill="#086dc3" />
        <path d="M11 33L37 16V33Z" fill="#28a8ea" />
        <rect x="1" y="11" width="19" height="19" rx="2" fill="#075eb1" />
        <ellipse cx="10.5" cy="20.5" rx="4.6" ry="5.6" fill="none" stroke="#fff" strokeWidth="2.3" />
      </>
    ),
    bitbucket: (
      <>
        <path d="M2 5H36L31 34H7Z" fill="#2684ff" />
        <path d="M36 5L31 34H7L15 23H23L24 15Z" fill="#0956c9" />
        <path d="M14 15H24L23 23H15Z" fill="white" />
      </>
    ),
    jira: (
      <>
        <path d="M16 3H35V22H28L26 12H20Z" fill="#2684ff" />
        <path d="M9 10H28V29H21L19 19H13Z" fill="#176ce4" />
        <path d="M2 17H21V36H18Q13 36 13 31V25H8Q2 25 2 17Z" fill="#1252bf" />
      </>
    ),
    confluence: (
      <>
        <path d="M3 27Q9 15 17 19L34 26L30 34L15 27Q12 25 10 31Z" fill="#176ce4" />
        <path d="M35 11Q29 23 21 19L4 12L8 4L23 11Q26 13 28 7Z" fill="#2684ff" />
      </>
    ),
    devin: (
      <>
        <rect width="35" height="35" x="1.5" y="1.5" rx="11" fill="#151921" />
        <path
          d="M8 19L16 11L24 19L16 27ZM15 19L23 11L31 19L23 27Z"
          stroke="#89e4ff"
          fill="none"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      </>
    )
  }
  if (Object.hasOwn(logos, name))
    return (
      <svg width={size} height={size} viewBox="0 0 38 38" aria-hidden="true">
        {logos[name]}
      </svg>
    )
  return <Generic size={size} strokeWidth={1.8} aria-hidden="true" />
}
