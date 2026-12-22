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
  /** A drum with a pair of sticks. */
  drum: (
    <>
      <ellipse cx="12" cy="12" rx="7.5" ry="2.8" />
      <path d="M4.5 12v5.2c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V12M4.5 3.5l6 7M19.5 3.5l-6 7" />
    </>
  ),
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
  /* Score templates in the New score dialog, one per sort of line-up (templateKind). */
  'tmpl-blank': (
    <>
      <rect x="4.5" y="3.5" width="15" height="17" rx="2" strokeDasharray="2.6 2.4" strokeWidth="1.5" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>
  ),
  'tmpl-choir': (
    <>
      <circle cx="12" cy="7" r="2.6" />
      <circle cx="5.5" cy="9" r="2.1" />
      <circle cx="18.5" cy="9" r="2.1" />
      <path d="M7 20c.3-3.6 2.3-5.8 5-5.8s4.7 2.2 5 5.8M1.8 18.5c.3-2.6 1.7-4 3.7-4 .8 0 1.5.2 2.1.6M22.2 18.5c-.3-2.6-1.7-4-3.7-4-.8 0-1.5.2-2.1.6" />
    </>
  ),
  'tmpl-strings': (
    <>
      <path d="M12 9.2c-2.6 0-4.1 1.1-4.1 3 0 1.3 1 1.7 1 2.6s-1.4 1.3-1.4 3.2c0 2 1.9 3.3 4.5 3.3s4.5-1.3 4.5-3.3c0-1.9-1.4-2.3-1.4-3.2s1-1.3 1-2.6c0-1.9-1.5-3-4.1-3z" />
      <path d="M12 2.5v15M10.3 17.5h3.4" strokeWidth="1.5" />
    </>
  ),
  'tmpl-piano': <path d="M3.5 5.5h17v13h-17zM8 5.5v8M12 5.5v8M16 5.5v8M8 13.5v5M12 13.5v5M16 13.5v5" />,
  'tmpl-solo': (
    <>
      <ellipse cx="6.5" cy="15" rx="2.8" ry="2.1" fill="currentColor" stroke="none" transform="rotate(-20 6.5 15)" />
      <path d="M9 14.2V3.5c1.8 1.3 4.2 2 4.6 5" />
      <path d="M12.5 13h8v7.5h-8zM15.2 13v4.5M17.8 13v4.5" strokeWidth="1.5" />
    </>
  ),
  'tmpl-winds': (
    <>
      <rect x="2.5" y="9.8" width="19" height="4.4" rx="2.2" />
      <circle cx="10" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="13.2" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16.4" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <path d="M5.5 9.8v-2" />
    </>
  ),
  'tmpl-brass': <path d="M2.5 12h10M12.5 12l8-5v10zM5.5 12V8.5M8 12V8.5M10.5 12V8.5M4 12v3.5h8.5V12" />,
  'tmpl-band': (
    <>
      <ellipse cx="12" cy="11" rx="8" ry="2.8" />
      <path d="M4 11v6.2c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8V11M4.5 12.5 8 19.5 12 13.8l4 5.7 3.5-7" strokeWidth="1.5" />
      <path d="M9.5 8.2 5 2.5M14.5 8.2 19 2.5" />
    </>
  ),
  'tmpl-orchestra': (
    <>
      <path d="M4.5 19.5 16 8" />
      <path d="M3 21l1-3 2.2 2.2z" fill="currentColor" />
      <path d="M14.5 3.5c3 .3 5.7 2.9 6 6" strokeWidth="1.5" />
      <path d="M12.5 6c1.8.3 5.3 3.4 5.5 5.5" strokeWidth="1.5" />
    </>
  ),
  'tmpl-guitar': (
    <>
      <path d="M14.4 9.6 19.6 4.4M18.4 3.2l2.4 2.4" />
      <path d="M14.3 9.7c-1-1-2.6-1.2-3.6-.2-.6.6-.6 1.4-1.4 1.8-.9.5-2.4.1-3.6 1.3-1.8 1.8-1.4 4.8.7 6.9s5.1 2.5 6.9.7c1.2-1.2.8-2.7 1.3-3.6.4-.8 1.2-.8 1.8-1.4 1-1 .8-2.6-.2-3.6z" />
      <circle cx="11.3" cy="12.7" r="1.3" />
    </>
  ),
  'tmpl-leadsheet': (
    <>
      <text x="3" y="9.5" fontSize="8.5" fontWeight="700" fontFamily="Georgia, 'Times New Roman', serif" fill="currentColor" stroke="none">
        C7
      </text>
      <path d="M2.5 13h19M2.5 16h19M2.5 19h19" strokeWidth="1.2" />
      <ellipse cx="16.5" cy="17.5" rx="2" ry="1.5" fill="currentColor" stroke="none" transform="rotate(-20 16.5 17.5)" />
      <path d="M18.3 17V8.5" strokeWidth="1.4" />
    </>
  ),
  'tmpl-mixed': <path d="M6 3h12a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 18 21H6a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 6 3zM8 7.5h8M8 10h8M8 14h8M8 16.5h8" />,
  // Menu icons (src/ui/menuIcons.tsx).
  file: <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4" />,
  fileNew: <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M12.5 11.5v6M9.5 14.5h6" />,
  fileLines: <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 15h5M10 18h3" />,
  fileStar: <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M12.5 11l1 2.2 2.3.2-1.8 1.6.6 2.3-2.1-1.3-2.1 1.3.6-2.3-1.8-1.6 2.3-.2z" />,
  folder: <path d="M3.5 18.5v-12h6l2 2.5h9v9.5z" />,
  save: <path d="M5 4.5h11.5L19 7v12.5H5zM8 4.5v5h7v-5M8 19.5v-6h8v6" />,
  saveAs: <path d="M5 4.5h11.5L19 7v5M5 4.5v15h6M8 4.5v5h7v-5M13.5 20l.6-2.6 5-5a1.2 1.2 0 0 1 1.8 1.8l-5 5z" />,
  exportOut: <path d="M12 15V4M8 8l4-4 4 4M5 13v6.5h14V13" />,
  share: (
    <>
      <circle cx="6.5" cy="12" r="2.3" />
      <circle cx="17" cy="6" r="2.3" />
      <circle cx="17" cy="18" r="2.3" />
      <path d="M8.5 10.9 15 7.1M8.5 13.1l6.5 3.8" />
    </>
  ),
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.700l-1.2 1.200M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.700l1.2-1.2" />,
  printer: <path d="M7.5 8V4h9v4M7.5 17H4.500V8h15v9h-3M7.5 13.500h9v6.500h-9z" />,
  printerMany: <path d="M7.5 8V4h9v4M7.5 17H4.500V8h15v9h-3M7.5 13.500h9v6.500h-9zM10 16h4M10 18h4" />,
  scissors: (
    <>
      <circle cx="6.5" cy="7" r="2.5" />
      <circle cx="6.5" cy="17" r="2.5" />
      <path d="M8.6 8.4 20 17M8.6 15.6 20 7" />
    </>
  ),
  copy: <path d="M9 8.500h10.500v11H9zM15 8.500v-4H4.500v11H9" />,
  clipboard: <path d="M9 5H6v15.500h12V5h-3M9 3.500h6v3.500H9z" />,
  clipboardNote: (
    <>
      <path d="M9 5H6v15.500h12V5h-3M9 3.500h6v3.500H9zM13.5 16v-5.5" />
      <ellipse cx="12" cy="16" rx="1.5" ry="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  repeat: <path d="M17 3.5 20 6.500l-3 3M20 6.500H8a4 4 0 0 0-4 4v1M7 20.500l-3-3 3-3M4 17.500h12a4 4 0 0 0 4-4v-1" />,
  selectAll: <path d="M4.5 4.500h15v15h-15z" strokeDasharray="3 2.6" />,
  funnel: <path d="M4 5h16l-6 7.500V19l-4-2v-4.500z" />,
  replace: <path d="M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3" />,
  goTo: <path d="M4 12h11M11 7.500l4.5 4.500L11 16.500M19.5 5v14" />,
  transpose: <path d="M8 19V5M4.5 8.5 8 5l3.5 3.500M16 5v14M12.5 15.5 16 19l3.5-3.5" />,
  explode: <path d="M4 12h6M10 12l9-6.500M10 12h9M10 12l9 6.5" />,
  reduce: <path d="M20 12h-6M14 12 5 5.500M14 12H5M14 12l-9 6.5" />,
  flipV: <path d="M4 12h16M7 8.5 12 4l5 4.500M7 15.500l5 4.5 5-4.5" />,
  flipH: <path d="M12 4v16M8.5 7 4 12l4.5 5M15.5 7 20 12l-4.5 5" />,
  barAdd: <path d="M4 6v12M10 6v12M4 12h6M17 8.500v7M13.5 12h7" />,
  barInsert: <path d="M5 6v12M19 6v12M12 8.500v7M8.5 12h7" />,
  barDelete: <path d="M5 6v12M19 6v12M9.5 9.500l5 5M14.5 9.500l-5 5" />,
  crosshair: (
    <>
      <circle cx="12" cy="12" r="6" />
      <path d="M12 3v5M12 16v5M3 12h5M16 12h5" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5M10.5 8v5M8 10.500h5" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5M8 10.500h5" />
    </>
  ),
  zoomReset: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
      <circle cx="10.5" cy="10.5" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  page: <path d="M6.5 3.500h11v17h-11zM9.5 8h5M9.5 11.500h5M9.5 15h5" />,
  scroll: <path d="M3.5 7.500h17v9h-17zM6.5 10.500h11M6.5 13.500h11" />,
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.500S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  eyeOff: <path d="M4 4l16 16M9.5 5.900A9 9 0 0 1 12 5.500c6 0 9.5 6.5 9.5 6.500a15 15 0 0 1-2.6 3.300M6.3 7.400A15 15 0 0 0 2.5 12s3.5 6.5 9.5 6.500a9 9 0 0 0 4-1" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.400M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </>
  ),
  moon: <path d="M19.5 14.500A8 8 0 0 1 9.5 4.500a8 8 0 1 0 10 10z" />,
  monitor: <path d="M3.5 5h17v11.500h-17zM9 20h6M12 16.500V20" />,
  keypad: <path d="M5 4.500h14v15H5zM5 9.500h14M5 14.500h14M9.7 4.500v15M14.3 4.500v15" />,
  panelRight: <path d="M3.5 5h17v14h-17zM14.5 5v14" />,
  list: <path d="M9 7h10.500M9 12h10.500M9 17h10.500M4.5 7h.500M4.5 12h.500M4.5 17h.500" />,
  timeline: <path d="M3.5 9h17v6h-17zM8 9v6M12.5 9v6M17 9v6" />,
  expand: <path d="M4.5 9.500v-5h5M19.5 9.500v-5h-5M4.5 14.500v5h5M19.5 14.500v5h-5" />,
  palette: (
    <>
      <path d="M12 3.500a8.5 8.5 0 1 0 0 17c1.6 0 2-1 1.4-2.2-.700-1.5.200-2.8 1.8-2.800h2a3.3 3.3 0 0 0 3.3-3.300C20.5 7.4 16.7 3.5 12 3.500z" />
      <circle cx="8" cy="11" r="1" fill="currentColor" stroke="none" />
      <circle cx="11" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="8.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  record: <circle cx="12" cy="12" r="6" fill="currentColor" stroke="none" />,
  mic: <path d="M12 3.500a2.8 2.8 0 0 1 2.8 2.800v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.500zM6 11a6 6 0 0 0 12 0M12 17v3.500M9 20.500h6" />,
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  film: <path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4" />,
  systemBreak: <path d="M19 5v6.500a2 2 0 0 1-2 2H5.500M9 10l-3.5 3.500L9 17" />,
  pageBreak: <path d="M6.5 9V3.500h11V9M6.5 15v5.500h11V15M3.5 12h3M9 12h2M13 12h2M17.5 12h3" />,
  noBreak: <path d="M4 12h16M8 8.5 4.5 12 8 15.500M16 8.500l3.5 3.5-3.5 3.5" />,
  textT: <path d="M5.5 6.500v-2h13v2M12 4.500v15M9 19.500h6" />,
  textUnder: <path d="M7 4.500v6a5 5 0 0 0 10 0v-6M5 20h14" />,
  staffLines: <path d="M3.5 6h17M3.5 9h17M3.5 12h17M3.5 15h17M3.5 18h17" strokeWidth="1.3" />,
  restore: <path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.300M4.5 6.500V12H10" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.500V12l3 2" />
    </>
  ),
  bookmark: <path d="M7 4h10v16.500l-5-4-5 4z" />,
  compare: <path d="M4 5h6.500v14H4zM13.5 5H20v14h-6.500z" />,
  comment: <path d="M4.5 5h15v11h-8L7 20v-4H4.500z" />,
  comments: <path d="M3.5 4.500h12v8.500H9l-3 3v-3H3.500zM18 9h2.500v8H18v3l-3-3h-4" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M8.3 12.300l2.6 2.6 4.8-5.5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M9.7 9.700a2.4 2.4 0 1 1 3.4 2.200c-.700.4-1.1.900-1.1 1.700M12 16.500v.100" />
    </>
  ),
  keyboard: <path d="M3 6.500h18v11H3zM6.5 10h.500M10 10h.500M13.5 10h.500M17 10h.500M7.5 14h9" />,
  sparkle: <path d="M11 4l1.8 5.200L18 11l-5.2 1.800L11 18l-1.8-5.200L4 11l5.2-1.800zM18.5 15.500l.700 1.8 1.8.700-1.8.700-.700 1.8-.700-1.8-1.8-.700 1.8-.700z" />,
  compass: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M15.5 8.5 13.5 13.500l-5 2 2-5z" />
    </>
  ),
  stemUp: (
    <>
      <ellipse cx="10" cy="17" rx="3.2" ry="2.3" fill="currentColor" stroke="none" />
      <path d="M13 17V4.5" />
    </>
  ),
  stemDown: (
    <>
      <ellipse cx="14" cy="7" rx="3.2" ry="2.3" fill="currentColor" stroke="none" />
      <path d="M11 7v12.5" />
    </>
  ),
  stemFlip: (
    <>
      <ellipse cx="7.5" cy="16.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <path d="M10 16.500V6M15 5v13M12.5 8 15 5l2.5 3M12.5 15l2.5 3 2.5-3" />
    </>
  ),
  beam: (
    <>
      <ellipse cx="6.5" cy="17.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <ellipse cx="15.5" cy="16" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <path d="M9 17.500V7M18 16V5.5" />
      <path d="M9 7l9-1.5" strokeWidth="3" strokeLinecap="butt" />
    </>
  ),
  beamBreak: (
    <>
      <ellipse cx="6.5" cy="17.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <ellipse cx="15.5" cy="17.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <path d="M9 17.500V6M18 17.500V6" />
      <path d="M9 7h3.500M18 7h3" strokeWidth="3" strokeLinecap="butt" />
    </>
  ),
  noBeam: (
    <>
      <ellipse cx="6.5" cy="17.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <ellipse cx="15.5" cy="17.5" rx="2.6" ry="1.9" fill="currentColor" stroke="none" />
      <path d="M9 17.500V6M18 17.500V6M9 6c2 1 2.5 2.5 2 4.500M18 6c2 1 2.5 2.5 2 4.5" />
    </>
  ),
  staffUp: <path d="M4 7h16M4 17h16M12 15V9.500M9.5 12 12 9.500l2.5 2.5" />,
  staffDown: <path d="M4 7h16M4 17h16M12 9v5.500M9.5 12l2.5 2.5 2.5-2.5" />,
  ossia: <path d="M8 6h8M8 8.500h8M4 13.500h16M4 16h16M4 18.500h16" strokeWidth="1.4" />,
  barline: <path d="M4 7h16M4 17h16M12 7v10" strokeWidth="1.5" />,
  barlineDouble: <path d="M4 7h16M4 17h16M10.5 7v10M13.5 7v10" strokeWidth="1.5" />,
  barlineEnd: (
    <>
      <path d="M4 7h16M4 17h16M11 7v10" strokeWidth="1.5" />
      <path d="M15 7v10" strokeWidth="3.2" strokeLinecap="butt" />
    </>
  ),
  repeatStart: (
    <>
      <path d="M8 6v12" strokeWidth="3.2" strokeLinecap="butt" />
      <path d="M12 6v12" strokeWidth="1.5" />
      <circle cx="16" cy="10" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="16" cy="14" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  repeatEnd: (
    <>
      <path d="M16 6v12" strokeWidth="3.2" strokeLinecap="butt" />
      <path d="M12 6v12" strokeWidth="1.5" />
      <circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="8" cy="14" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  repeatBoth: (
    <>
      <path d="M12 6v12" strokeWidth="3.2" strokeLinecap="butt" />
      <path d="M8.5 6v12M15.5 6v12" strokeWidth="1.3" />
      <circle cx="5" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="5" cy="14" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="14" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  ending: <path d="M4.5 17V7h15M8.5 11.500l1.5-1v6" />,
  ghost: <path d="M9 6c-3 2-3 10 0 12M15 6c3 2 3 10 0 12M11.5 14.500h1" />,
};

/** Whether there is an icon of this name (tests). */
export const hasIcon = (name: string): boolean => name in PATHS;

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
