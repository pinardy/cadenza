import type { ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none" />,
  rewind: (
    <>
      <path d="M19 6v12l-9-6z" fill="currentColor" stroke="none" />
      <path d="M6 6v12" />
    </>
  ),
  undo: <path d="M9 7 4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2" transform="translate(0 -2.5)" />,
  redo: <path d="M15 7l4.5 4.5L15 16M19 11.5h-9a5 5 0 0 0 0 10h2" transform="translate(0 -2.5)" />,
  sliders: <path d="M5 7h9M18 7h1M5 17h1M10 17h9M16 4.5v5M8 14.5v5" />,
  /** Score setup: a cog (the sliders mean the mixer elsewhere). */
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" />
      <circle cx="12" cy="12" r="6.6" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  left: <path d="M15 5l-7 7 7 7" />,
  right: <path d="M9 5l7 7-7 7" />,
  pencil: <path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19zM14.5 6l3.5 3.5" />,
  erase: <path d="M9 5h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7zM12 9.5l5 5M17 9.5l-5 5" />,
  piano: <path d="M3.5 5.5h17v13h-17zM8 5.5v8M12 5.5v8M16 5.5v8M8 13.5v5M12 13.5v5M16 13.5v5" />,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 10.5v5.5M13.5 10.5v5.5" />,
  speaker: <path d="M4 10v4h3.5L12 18V6L7.5 10zM15.5 9.5a3.5 3.5 0 0 1 0 5M17.8 7a7 7 0 0 1 0 10" />,
  mute: <path d="M4 10v4h3.5L12 18V6L7.5 10zM16 10l4 4M20 10l-4 4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  chord: (
    <g transform="translate(3 0)">
      <ellipse cx="9" cy="17" rx="3.2" ry="2.3" fill="currentColor" stroke="none" transform="rotate(-20 9 17)" />
      <ellipse cx="9" cy="11.5" rx="3.2" ry="2.3" fill="currentColor" stroke="none" transform="rotate(-20 9 11.5)" />
      <ellipse cx="9" cy="6" rx="3.2" ry="2.3" fill="currentColor" stroke="none" transform="rotate(-20 9 6)" />
      <path d="M12 16.2V2.8" strokeWidth="1.6" />
    </g>
  ),
  cresc: <path d="M20.5 7 3.5 12l17 5" strokeWidth="1.6" />,
  dim: <path d="M3.5 7l17 5-17 5" strokeWidth="1.6" />,
  triplet: (
    <>
      <path d="M3.5 10.5V7.5h5M15.5 7.5h5v3" strokeWidth="1.5" />
      <text x="12" y="11.2" textAnchor="middle" fontSize="10.5" fontStyle="italic" fontWeight="700" fontFamily="Georgia, 'Times New Roman', serif" fill="currentColor" stroke="none">
        3
      </text>
      <ellipse cx="5.5" cy="18" rx="2.2" ry="1.6" fill="currentColor" stroke="none" transform="rotate(-20 5.5 18)" />
      <ellipse cx="12" cy="18" rx="2.2" ry="1.6" fill="currentColor" stroke="none" transform="rotate(-20 12 18)" />
      <ellipse cx="18.5" cy="18" rx="2.2" ry="1.6" fill="currentColor" stroke="none" transform="rotate(-20 18.5 18)" />
    </>
  ),
  slur: (
    <>
      <path d="M4 11.5C7.5 4.5 15.5 3 20.5 7.5" strokeWidth="1.9" />
      <ellipse cx="5.2" cy="18.4" rx="2.5" ry="1.8" fill="currentColor" stroke="none" transform="rotate(-20 5.2 18.4)" />
      <ellipse cx="12" cy="16" rx="2.5" ry="1.8" fill="currentColor" stroke="none" transform="rotate(-20 12 16)" />
      <ellipse cx="18.8" cy="13.6" rx="2.5" ry="1.8" fill="currentColor" stroke="none" transform="rotate(-20 18.8 13.6)" />
    </>
  ),
  tie: (
    <>
      <ellipse cx="6.4" cy="11.6" rx="3.1" ry="2.3" fill="currentColor" stroke="none" transform="rotate(-20 6.4 11.6)" />
      <path d="M9.3 11V2.8" strokeWidth="1.5" />
      <path d="M7 17.2c4 3.6 10.2 3.3 14-1.2" strokeWidth="1.8" />
    </>
  ),
  // --- Glissando: a slanted line (straight or wavy) between two noteheads.
  gliss: (
    <>
      <ellipse cx="5" cy="18.5" rx="3.1" ry="2.2" fill="currentColor" stroke="none" transform="rotate(-20 5 18.5)" />
      <ellipse cx="19" cy="5.5" rx="3.1" ry="2.2" fill="currentColor" stroke="none" transform="rotate(-20 19 5.5)" />
      <path d="M8.6 16 15.4 8" strokeWidth="1.8" />
    </>
  ),
  glissWavy: (
    <>
      <ellipse cx="5" cy="18.5" rx="3.1" ry="2.2" fill="currentColor" stroke="none" transform="rotate(-20 5 18.5)" />
      <ellipse cx="19" cy="5.5" rx="3.1" ry="2.2" fill="currentColor" stroke="none" transform="rotate(-20 19 5.5)" />
      <path d="M8.4 16.2c1.9.4 2.6-.5 1.8-2.1s.1-2.5 1.8-2.1 2.6-.5 1.8-2.1.1-2.5 1.8-2.1" strokeWidth="1.6" />
    </>
  ),
  // --- Score library: a stack of scores, and the "more actions" dots.
  library: <path d="M8 3.5h11.5v14M5 6.5h11v14H5zM8 11h5M8 14.5h5" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  // --- Practice: a metronome with its pendulum swung to one side.
  metronome: <path d="M10 3.5h4l4 16.5H6zM7.2 15.5h9.6M12 15.5 16.5 6.5" />,
  // Command search: a magnifying glass.
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>
  ),
  // Guitar and rhythm section: beat slashes, and rhythm slashes (slash heads on stems, beamed).
  beatSlashes: (
    <g strokeWidth="2.6" strokeLinecap="butt">
      <path d="M2.5 15.5l4-7M9 15.5l4-7M15.5 15.5l4-7" />
      <path d="M1 12h22" strokeWidth="0.8" />
    </g>
  ),
  rhythmSlashes: (
    <g strokeLinecap="butt">
      <path d="M3 18l3.5-5.5M10.5 18l3.5-5.5M17 18l3.5-5.5" strokeWidth="2.6" />
      <path d="M7 15V4.5M14.5 15V4.5M21 15V4.5" strokeWidth="1.3" />
      <path d="M6.4 4.5h15.2" strokeWidth="2.6" />
    </g>
  ),
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
