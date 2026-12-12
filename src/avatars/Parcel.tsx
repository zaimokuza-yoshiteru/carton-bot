import { useId } from 'react'

export function Parcel() {
  const id = useId()
  const paint = (part:string) => 'url(#'+id+part+')'
  return <svg viewBox="0 0 144 144" aria-hidden="true" className="parcel-art">
    <defs>
      <radialGradient id={id+'ball'} cx=".32" cy=".22" r=".8">
        <stop stopColor="#363639"/><stop offset=".45" stopColor="#19191b"/><stop offset=".93" stopColor="#070708"/><stop offset="1" stopColor="#262426"/>
      </radialGradient>
      <linearGradient id={id+'face'} x2=".3" y2="1">
        <stop stopColor="#f8c88e"/><stop offset=".58" stopColor="#ecad6b"/><stop offset="1" stopColor="#d68b4d"/>
      </linearGradient>
      <linearGradient id={id+'side'} x2="1" y2=".3">
        <stop stopColor="#af5c34"/><stop offset="1" stopColor="#c77d46"/>
      </linearGradient>
      <linearGradient id={id+'tape'} x2=".05" y2="1">
        <stop stopColor="#fff3c8"/><stop offset="1" stopColor="#ffe0a0"/>
      </linearGradient>
    </defs>
    <g className="parcel-body" strokeLinejoin="round" strokeLinecap="round">
      <path d="M16 67 64 48 128 62 130 101 73 120 17 101Z" fill="#8a4a28"/>
      <path d="m16 67 48-19 64 14-44 24Z" fill="#5a311e" stroke="#f2c48c" strokeWidth="2.5"/>
      <g className="parcel-rise">
        <g className="parcel-bob">
          <circle cx="70" cy="54" r="47" fill={paint('ball')} stroke="#ffffff54" strokeWidth="1.1"/>
          <g className="parcel-look">
            <g transform="rotate(-17 70 54)">
              <g className="parcel-eyes" fill="#fffbd7">
                <rect x="56" y="42" width="8" height="23" rx="4"/>
                <rect x="79" y="42" width="8" height="23" rx="4"/>
              </g>
            </g>
          </g>
        </g>
      </g>
      <path d="M16 67 83 84 84 138 20 119Q17 118 17 115Z" fill={paint('face')}/>
      <path d="M83 84 128 62 127 113Q127 116 124 117L84 138Z" fill={paint('side')}/>
      <path d="M16 67 83 84 128 62" stroke="#ffdea8" strokeWidth="2.6" fill="none"/>
      <path d="M84 86v50" stroke="#ffdfae" strokeOpacity=".36" strokeWidth="1.5"/>
      <path d="m42 74 17 4 .6 29-4-3-4 1-5-3-4 1Z" fill={paint('tape')}/>
      <path d="m28 108 12 3m-12 2 20 5" stroke="#945022" strokeWidth="2.8" opacity=".75"/>
      <g className="parcel-stamp" transform="matrix(1 -.49 0 1 94 104)">
        <rect width="23" height="13" rx="1.7" fill="#ffe5b1"/>
        <path d="M4 3v7m3-7v7m4-7v7m2-7v7m4-7v7m2-7v7" strokeWidth="1.4" stroke="#864920"/>
      </g>
      <g className="parcel-flaps">
        <path d="m17 68 66 17-13 15-63-18Z" fill="#7e441c" opacity=".25"/>
        <path d="m16 66 67 18-14 12-65-18Z" fill="#f9cd94" stroke="#ffe0af" strokeWidth="1.5"/>
        <path d="m42 73 17 4-14 13-16-5Z" fill="#fff0c5"/>
        <path d="m83 84 45-23 12 11-45 24Z" fill="#e8a661" stroke="#ffd297" strokeWidth="1.5"/>
      </g>
      <g className="parcel-lid">
        <path d="M16 67 64 45 128 62 83 84Z" fill="#ffdb9f"/>
        <path d="M41 74 88 51 104 55 58 78Z" fill="#fff6d6"/>
        <path d="M41 56 106 73" stroke="#ac7642" strokeWidth="1.6"/>
      </g>
    </g>
  </svg>
}
