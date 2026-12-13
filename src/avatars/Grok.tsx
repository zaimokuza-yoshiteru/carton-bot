import { useId } from 'react'

export function Grok() {
  const id = useId()
  return (
    <svg viewBox="0 0 140 140" aria-hidden="true">
      <defs>
        <radialGradient id={id} cx=".32" cy=".2" r=".81">
          <stop stopColor="#2c2d30" />
          <stop offset=".52" stopColor="#141417" />
          <stop offset=".96" stopColor="#050506" />
          <stop offset="1" stopColor="#232326" />
        </radialGradient>
      </defs>
      <g className="grok-float">
        <circle cx="70" cy="70" r="60" fill={'url(#' + id + ')'} stroke="#ffffff55" strokeWidth=".9" />
        <g className="grok-look">
          <g className="grok-eyes" transform="rotate(-24)">
            <rect x="54" y="56" width="9.4" height="28" rx="4.7" />
            <rect x="77" y="56" width="9.4" height="28" rx="4.7" />
          </g>
        </g>
      </g>
    </svg>
  )
}
