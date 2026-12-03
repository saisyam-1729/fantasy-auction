/** Small line icons for the navigation (inherit the text colour). */
import type { ReactNode } from 'react'

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

export const HomeIcon = () => (
  <Svg>
    <path d="M3 11.5 12 4l9 7.5" />
    <path d="M5.5 10v9.5h13V10" />
    <path d="M10 19.5v-5h4v5" />
  </Svg>
)
export const EventsIcon = () => (
  <Svg>
    <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </Svg>
)
export const LeaguesIcon = () => (
  <Svg>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5" />
    <circle cx="17" cy="9.5" r="2.4" />
    <path d="M16.5 14.2c2.3.1 3.7 1.5 4 4.3" />
  </Svg>
)
export const BoardIcon = () => (
  <Svg>
    <path d="M4 20V13h4.5v7M9.8 20V6h4.4v14M15.5 20v-9H20v9" />
    <path d="M3 20h18" />
  </Svg>
)
export const HelpIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8" />
    <path d="M12 17h.01" />
  </Svg>
)
