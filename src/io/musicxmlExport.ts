/**
 * MusicXML export (score-partwise), the format Sibelius, MuseScore, Dorico and Finale all exchange.
 */
import { accidentalName, printedAccidentals } from '../model/accidentals';
import { eventTicks, TICKS_PER_QUARTER, tupletStack } from '../model/durations';
import { kindOf, parseChord } from '../model/chords';
import { samePitch, spellMidi } from '../model/pitch';
import { fretEvent, tabMode, tuningOf, type FretPos } from '../model/guitar';
import { capoTuning } from '../model/chordView';
import { capoOf, chordViewsXml } from './chordViewXml';
// Guitar techniques
import { guitarHeadXml, guitarTechXml } from './guitarXml';
import { titleCreatorsXml, titleCreditsXml } from './titleXml';
import { hasMovements, isMovementEnd, isMovementStart, movementBreakAfter, strongerBreak } from '../model/movements';
import { barNumber, capacityAt, clefAt, clefAtEnd, instrumentBlocks, pickupTicks, timeAt } from '../model/score';
// Staves: cross-staff notes, cues and ossias.
import { CUE_LABEL_PREFIX, crossStaffNumber, realParts } from '../model/staves';
import { displayKeyAt, displayScore, transpositionOf } from '../model/written';
import { barMarkers, clefSpots, endingRun, MARKER_LABELS, markerAtStart } from '../model/structure';
import { playedRepeats, signAt, sourceBar } from '../model/barRepeats';
import { tempoBpm } from '../model/tempo';
import { rehearsalLabels } from '../model/textmarks';
import type { Articulation, BarMarker, Clef, DurationBase, FreeText, GlissStyle, GraceNote, Lyric, NoteEvent, Part, Pitch, Score, VoiceNo } from '../model/types';
import { octaveAbove } from '../model/lines';
import type { OctaveLine } from '../model/types';
// Drag items
import type { Offset } from '../model/types';
import { drumKit, drumSoundFor, headOf, staffLines, type DrumKit } from '../model/percussion';
import { VERSE_KINDS, verseLyric } from '../model/text';
import { isTremoloPair } from '../model/tremolo';
import { beamValues, laneRuns } from '../model/stems';
// Theory tools: figured bass and Roman numerals.
import { figuredBassXml, romanXml } from './theoryXml';

/** Text leftovers: the id given to the <direction> of staff and system text, so it reads back as such. */
export const FREE_TEXT_PREFIX = 'cadenza-text-';
import { allEvents, VOICES, voiceEvents } from '../model/voices';
import { SCORE_LAYOUT, STAFF_DISTANCE_BASE, SYSTEM_DISTANCE_BASE, viewLayout } from '../model/layouts';

export const TYPE_NAMES: Record<DurationBase, string> = {
  w: 'whole',
  h: 'half',
  q: 'quarter',
  '8': 'eighth',
  '16': '16th',
  '32': '32nd',
  '64': '64th',
};

const CLEF_XML: Record<Clef, { sign: string; line: number; octave?: number }> = {
  treble: { sign: 'G', line: 2 },
  treble8vb: { sign: 'G', line: 2, octave: -1 },
  bass: { sign: 'F', line: 4 },
  alto: { sign: 'C', line: 3 },
  tenor: { sign: 'C', line: 4 },
  percussion: { sign: 'percussion', line: 2 },
};

// --- Percussion: unpitched notes, noteheads, and the drum map as score instruments ---------------

/** A percussion part being written: its drum map and its MusicXML part id. */
interface PercPart {
  kit: DrumKit;
  pid: string;
}

/** The <score-instrument> id of a drum map's General MIDI key. */
const instrumentId = (perc: PercPart, gm: number) => `${perc.pid}-I${gm}`;

/** <pitch>, or <unpitched> with its place on the staff on a percussion staff. */
function pitchXml(p: Pitch, perc: PercPart | null): string {
  if (perc) return `<unpitched><display-step>${p.step}</display-step><display-octave>${p.octave}</display-octave></unpitched>`;
  return `<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ''}<octave>${p.octave}</octave></pitch>`;
}

/** <instrument>: which sound of the drum map plays the note. */
function noteInstrumentXml(p: Pitch, ev: Pick<NoteEvent, 'head'> | undefined, perc: PercPart | null): string {
  if (!perc) return '';
  const sound = drumSoundFor(perc.kit, p, headOf(p, ev));
  return sound ? `<instrument id="${instrumentId(perc, sound.gm)}"/>` : '';
}

function noteheadXml(p: Pitch, ev?: Pick<NoteEvent, 'head'>): string {
  const head = headOf(p, ev);
  return head ? `<notehead>${head}</notehead>` : '';
}

/** A percussion part's sounds in <score-part>: names, then MIDI channel 10 keys (1-based). */
function percussionInstrumentsXml(perc: PercPart): string {
  const names = perc.kit.sounds.map((s) => `<score-instrument id="${instrumentId(perc, s.gm)}"><instrument-name>${esc(s.name)}</instrument-name></score-instrument>`);
  const midi = perc.kit.sounds.map(
    (s) => `<midi-instrument id="${instrumentId(perc, s.gm)}"><midi-channel>10</midi-channel><midi-unpitched>${s.gm + 1}</midi-unpitched></midi-instrument>`,
  );
  return names.join('') + midi.join('');
}

const percPart = (instrument: string, bi: number): PercPart | null => {
  const kit = drumKit(instrument);
  return kit ? { kit, pid: `P${bi + 1}` } : null;
};

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

/** The largest tick count that divides every duration, so "divisions" can write each one as a whole number. */
function divisionUnit(score: Score): number {
  let unit = TICKS_PER_QUARTER;
  score.parts.forEach((part) =>
    part.measures.forEach((measure, m) => {
      const cap = capacityAt(score, m);
      unit = gcd(unit, cap);
      for (const ev of allEvents(measure)) unit = gcd(unit, eventTicks(ev, cap));
    }),
  );
  return unit;
}

/** Articulations, ornaments and bowings, in the groups MusicXML files them under. */
function markingsXml(artics: Articulation[]): string {
  const has = (a: Articulation) => artics.includes(a);
  const articulations =
    (has('accent') ? '<accent/>' : '') +
    (has('marcato') ? '<strong-accent type="up"/>' : '') +
    (has('staccato') ? '<staccato/>' : '') +
    (has('tenuto') ? '<tenuto/>' : '');
  return (
    (has('trill') ? '<ornaments><trill-mark/></ornaments>' : '') +
    (has('upbow') ? '<technical><up-bow/></technical>' : '') +
    (has('downbow') ? '<technical><down-bow/></technical>' : '') +
    (articulations ? `<articulations>${articulations}</articulations>` : '') +
    (has('fermata') ? '<fermata type="upright"/>' : '')
  );
}

// --- Glissando ---
function glissXml(style: GlissStyle, type: 'start' | 'stop'): string {
  return style === 'wavy'
    ? `<glissando type="${type}" line-type="wavy" number="1"/>`
    : `<slide type="${type}" line-type="solid" number="1"${type === 'start' ? '>gliss.</slide>' : '/>'}`;
}

// --- Nested tuplets ---
/** The time modification of a tuplet note: all its tuplets' ratios multiplied (15 in the time of 8 for a triplet in a quintuplet). */
function timeModXml(ev: NoteEvent): string {
  const stack = tupletStack(ev);
  const actual = stack.reduce((n, r) => n * r.actual, 1);
  const normal = stack.reduce((n, r) => n * r.normal, 1);
  return `<time-modification><actual-notes>${actual}</actual-notes><normal-notes>${normal}</normal-notes></time-modification>`;
}

/**
 * Brackets for a note in a nested tuplet: numbered by depth (1 outside, 2 inside), each with its own
 * count, so a reader knows which ratio belongs to which bracket. Starts go outside in, stops inside out.
 */
function nestedTupletMarks(ev: NoteEvent, prev: NoteEvent | undefined, next: NoteEvent | undefined): string {
  const stack = tupletStack(ev);
  const count = (tag: string, n: number) => `<${tag}><tuplet-number>${n}</tuplet-number></${tag}>`;
  const starts = stack
    .map((r, d) => (prev && tupletStack(prev)[d]?.id === r.id ? '' : `<tuplet type="start" number="${d + 1}" bracket="yes">${count('tuplet-actual', r.actual)}${count('tuplet-normal', r.normal)}</tuplet>`))
    .join('');
  const stops = stack
    .map((r, d) => (next && tupletStack(next)[d]?.id === r.id ? '' : `<tuplet type="stop" number="${d + 1}"/>`))
    .reverse()
    .join('');
  return starts + stops;
}

function noteXml(
  ev: NoteEvent,
  cap: number,
  unit: number,
  prev: NoteEvent | undefined,
  next: NoteEvent | undefined,
  accidentals: (string | null)[],
  voice: number,
  staff: number | null,
  lyric = '',
  perc: PercPart | null = null,
  beams: string[] = [],
): string {
  const duration = eventTicks(ev, cap) / unit;
  // Stems and beams: a stem turned by hand, and the beams of a score whose beaming was changed by hand.
  const stemXml = ev.stem ? `<stem>${ev.stem}</stem>` : '';
  const beamXml = beams.map((b, n) => `<beam number="${n + 1}">${b}</beam>`).join('');
  // Staves: cue notes are <cue/> notes with a cue-sized type (and no <tie>: <tied> shows their ties).
  const cue = ev.cue ? '<cue/>' : '';
  const lead = `<voice>${voice}</voice>` + (ev.measureRest ? '' : `<type${ev.cue ? ' size="cue"' : ''}>${TYPE_NAMES[ev.base]}</type>${'<dot/>'.repeat(ev.dots)}`);
  const timeMod = ev.tuplet ? timeModXml(ev) : '';
  const staffXml = staff ? `<staff>${staff}</staff>` : '';
  // Brackets, slurs and articulations are marked once per note or chord, on its first notehead.
  // Text leftovers: a two-note tremolo is a 2:1 time modification with <tremolo> start and stop, and no bracket.
  const pair = isTremoloPair(ev);
  const tupletMarks = !ev.tuplet || pair
    ? ''
    : ev.innerTuplets?.length
      ? nestedTupletMarks(ev, prev, next)
      : (prev?.tuplet?.id !== ev.tuplet.id ? '<tuplet type="start" bracket="yes"/>' : '') +
        (next?.tuplet?.id !== ev.tuplet.id ? '<tuplet type="stop"/>' : '');
  const slurMarks = (ev.slurEnd ? '<slur type="stop" number="1"/>' : '') + (ev.slurStart ? '<slur type="start" number="1"/>' : '');
  // Glissando: <slide> for a straight line, <glissando> for a wavy one. Only drawn to a note, never a rest.
  const glissMarks =
    (prev?.gliss && ev.pitches.length ? glissXml(prev.gliss, 'stop') : '') + (ev.gliss && next?.pitches.length ? glissXml(ev.gliss, 'start') : '');
  const wrap = (inner: string) => (inner ? `<notations>${inner}</notations>` : '');
  if (!ev.pitches.length) {
    return (
      `      <note>${cue}<rest${ev.measureRest ? ' measure="yes"' : ''}/><duration>${duration}</duration>` +
      `${lead}${timeMod}${staffXml}${beamXml}${wrap(tupletMarks)}</note>\n`
    );
  }
  return ev.pitches
    .map((p, i) => {
      const stop = !!prev?.tie && prev.pitches.some((q) => samePitch(p, q));
      const start = !!ev.tie && !!next && next.pitches.some((q) => samePitch(p, q));
      const ties = (stop ? '<tie type="stop"/>' : '') + (start ? '<tie type="start"/>' : '');
      const tied = (stop ? '<tied type="stop"/>' : '') + (start ? '<tied type="start"/>' : '');
      const acc = accidentalXml(p, accidentals[i]);
      return (
        `      <note>${cue}${i > 0 ? '<chord/>' : ''}` +
        pitchXml(p, perc) +
        `<duration>${duration}</duration>${ev.cue ? '' : ties}${noteInstrumentXml(p, ev, perc)}${lead}${acc}${timeMod}${stemXml}${guitarHeadXml(ev, noteheadXml(p, ev))}${staffXml}${i === 0 ? beamXml : ''}` +
        `${wrap(tied + (i === 0 ? slurMarks + glissMarks + tupletMarks + markingsXml(ev.artics ?? []) + tremoloPairXml(ev, prev, next) : '') + stringMarksXml(ev, i) + linesXml(ev, i) + guitarTechXml(ev, i, prev, next, tabFrets.has(ev.id)))}${i === 0 ? lyric : ''}</note>\n`
      );
    })
    .join('');
}

// --- Grace notes -------------------------------------------------------------------------------

/** A note's grace notes: <grace/> notes with a type but no duration, beamed when there are several short ones. */
function gracesXml(graces: GraceNote[], accidentals: (string | null)[][], voice: number, staff: number | null, perc: PercPart | null = null): string {
  const beamed = graces.length > 1 && graces.every((g) => g.base !== 'q');
  return graces
    .map((g, gi) => {
      const beam = !beamed ? '' : `<beam number="1">${gi === 0 ? 'begin' : gi === graces.length - 1 ? 'end' : 'continue'}</beam>`;
      return g.pitches
        .map((p, i) => {
          const acc = accidentalXml(p, accidentals[gi]?.[i] ?? null);
          return (
            `      <note><grace${g.slash ? ' slash="yes"' : ''}/>${i > 0 ? '<chord/>' : ''}` +
            pitchXml(p, perc) +
            `${noteInstrumentXml(p, undefined, perc)}<voice>${voice}</voice><type>${TYPE_NAMES[g.base]}</type>${acc}${noteheadXml(p)}${staff ? `<staff>${staff}</staff>` : ''}${i === 0 ? beam : ''}</note>\n`
          );
        })
        .join('');
    })
    .join('');
}

/** A note's <accidental>: the one the bar rules print, or (courtesy accidentals) a forced one, cautionary or in parentheses. */
function accidentalXml(p: Pitch, printed: string | null): string {
  if (p.courtesy) return `<accidental ${p.courtesy === 'bracketed' ? 'parentheses' : 'cautionary'}="yes">${printed ?? accidentalName(p.alter)}</accidental>`;
  return printed ? `<accidental>${printed}</accidental>` : '';
}

/** Accidentals for a bar's notes with their grace notes in playing order; grace rows come out separately. */
function barAccidentals(events: NoteEvent[], key: number, tiedIn: NoteEvent['pitches']) {
  const flat = events.flatMap((ev) => [...(ev.graces ?? []).map((g): NoteEvent => ({ id: g.id, base: g.base, dots: 0, pitches: g.pitches })), ev]);
  const rows = printedAccidentals(flat, key, tiedIn);
  let i = 0;
  return events.map((ev) => {
    const graces = rows.slice(i, i + (ev.graces?.length ?? 0));
    i += graces.length;
    return { graces, note: rows[i++] };
  });
}

// --- Drag items: hand offsets as relative-x / relative-y, in tenths (up is positive in MusicXML) ---
function rel(...offs: (Offset | undefined)[]): string {
  const dx = offs.reduce((n, o) => n + (o?.dx ?? 0), 0);
  const dy = offs.reduce((n, o) => n + (o?.dy ?? 0), 0);
  return (dx ? ` relative-x="${Math.round(dx * 10)}"` : '') + (dy ? ` relative-y="${Math.round(-dy * 10)}"` : '');
}

// --- Lyrics and chord symbols ---

/** A syllable, marked as a whole word or as the start, middle or end of one. */
function lyricXml(lyric: Lyric, joinedBefore: boolean, verse = 1, offset?: Offset): string {
  const syllabic = joinedBefore ? (lyric.hyphen ? 'middle' : 'end') : lyric.hyphen ? 'begin' : 'single';
  return `<lyric number="${verse}"${rel(offset && { dx: 0, dy: offset.dy })}><syllabic>${syllabic}</syllabic><text>${esc(lyric.text)}</text></lyric>`;
}

// --- Text and string markings ---

/** Text leftovers: <tremolo type="start"> on the first note of a two-note tremolo, type="stop" on the second. */
function tremoloPairXml(ev: NoteEvent, prev: NoteEvent | undefined, next: NoteEvent | undefined): string {
  if (!isTremoloPair(ev)) return '';
  const id = ev.tuplet?.id;
  if (ev.tremolo2 && next?.tuplet?.id === id) return `<ornaments><tremolo type="start">${ev.tremolo2}</tremolo></ornaments>`;
  if (prev?.tremolo2 && prev.tuplet?.id === id) return `<ornaments><tremolo type="stop">${prev.tremolo2}</tremolo></ornaments>`;
  return '';
}

/** Text leftovers: staff text and system text as <words>, with their style, place and dragged offset (in tenths). */
function freeTextXml(t: FreeText, staff: number | null, unit: number): string {
  const attrs =
    (t.style === 'italic' ? ' font-style="italic"' : '') +
    (t.style === 'bold' ? ' font-weight="bold"' : '') +
    (t.style === 'boxed' ? ' enclosure="rectangle"' : '') +
    (t.offset?.dx ? ` relative-x="${Math.round(t.offset.dx * 10)}"` : '') +
    (t.offset?.dy ? ` relative-y="${Math.round(-t.offset.dy * 10)}"` : '');
  const placement = t.place === 'below' ? 'below' : 'above';
  const system = t.place === 'system' ? ' system="only-top"' : '';
  const offset = t.tick ? `<offset>${Math.round(t.tick / unit)}</offset>` : '';
  const staffXml = staff && t.place !== 'system' ? `<staff>${staff}</staff>` : '';
  return `      <direction placement="${placement}"${system} id="${FREE_TEXT_PREFIX}${esc(t.id)}"><direction-type><words${attrs}>${esc(t.text)}</words></direction-type>${offset}${staffXml}</direction>\n`;
}

/**
 * Fingering for the i-th note of a chord (counted from the bottom), then on the first: string
 * number and harmonic under <technical>, tremolo slashes under <ornaments>.
 */
function stringMarksXml(ev: NoteEvent, i: number): string {
  const j = ev.pitches.length - 1 - i;
  const finger = ev.fingering && j < ev.fingering.length ? `<fingering${rel(ev.offsets?.fingering)}>${ev.fingering[j]}</fingering>` : '';
  const first = i === 0;
  // Guitar and rhythm section: a note on a tab staff gives its string and fret.
  const fret = tabFrets.get(ev.id)?.[i];
  const stringFret = fret ? `<string>${fret.string}</string><fret>${fret.fret}</fret>` : first && ev.stringNo ? `<string>${ev.stringNo}</string>` : '';
  const technical = finger + stringFret + (first && ev.harmonic ? '<harmonic><natural/></harmonic>' : '');
  return (
    (technical ? `<technical>${technical}</technical>` : '') +
    (first && ev.tremolo ? `<ornaments><tremolo type="single">${ev.tremolo}</tremolo></ornaments>` : '')
  );
}

/** Pedalling: MusicXML's pedal types for our marks. */
const PEDAL_TYPES = { down: 'start', up: 'stop', change: 'change' } as const;

/** Tempo text (bold, with the tempo it sets), expression text (italic) and pizz./arco (with its sound), as directions. */
function textDirectionsXml(ev: NoteEvent, staff: number | null, pedalLines = false): string {
  const staffXml = staff ? `<staff>${staff}</staff>` : '';
  const dir = (placement: string, words: string, sound = '') =>
    `      <direction placement="${placement}"><direction-type>${words}</direction-type>${staffXml}${sound}</direction>\n`;
  let xml = '';
  // Drag items: hand offsets travel as relative-x / relative-y.
  const o = ev.offsets ?? {};
  if (ev.tempoText) {
    const bpm = tempoBpm(ev.tempoText);
    xml += dir('above', `<words font-weight="bold"${rel(o.tempo)}>${esc(ev.tempoText)}</words>`, bpm ? `<sound tempo="${Math.round(bpm * 100) / 100}"/>` : '');
  }
  if (ev.pizz) xml += dir('above', `<words${rel(o.pizz)}>${ev.pizz === 'pizz' ? 'pizz.' : 'arco'}</words>`, `<sound pizzicato="${ev.pizz === 'pizz' ? 'yes' : 'no'}"/>`);
  if (ev.exprText) xml += dir('below', `<words font-style="italic"${rel(o.expr)}>${esc(ev.exprText)}</words>`);
  // Pedalling: Ped. and * signs, or (Lines and ornaments) a bracket line.
  if (ev.pedal) xml += dir('below', pedalLines ? `<pedal type="${PEDAL_TYPES[ev.pedal]}" line="yes" sign="no"/>` : `<pedal type="${PEDAL_TYPES[ev.pedal]}" line="no" sign="yes"${rel(o.pedal)}/>`);
  return xml;
}

/** A chord symbol. The kind's text attribute keeps the quality exactly as typed; text that is not a chord travels whole as a "none" kind. */
function harmonyXml(text: string, staff: number | null, offset?: Offset): string {
  const chord = parseChord(text);
  const staffXml = staff ? `<staff>${staff}</staff>` : '';
  const step = (tag: string, s: string, alter: number) =>
    `<${tag}-step>${s}</${tag}-step>${alter ? `<${tag}-alter>${alter}</${tag}-alter>` : ''}`;
  const body = chord
    ? `<root>${step('root', chord.root, chord.alter)}</root><kind text="${esc(chord.quality)}">${kindOf(chord.quality)}</kind>` +
      (chord.bass ? `<bass>${step('bass', chord.bass.step, chord.bass.alter)}</bass>` : '')
    : `<root><root-step text="">C</root-step></root><kind text="${esc(text)}">none</kind>`;
  return `      <harmony${rel(offset)}>${body}${staffXml}</harmony>\n`;
}

/** Divisions, key, time and clefs: all in the first bar, and whatever changes later. */
function attributesXml(score: Score, m: number, block: Part[], unit: number): string {
  const bar = score.bars[m];
  // Bar structure: a clef change in any staff of the instrument.
  const clefChange = m > 0 && block.some((part) => clefAt(part, m) !== clefAtEnd(part, m - 1));
  if (m > 0 && bar.key === undefined && !bar.time && !clefChange) return '';
  let xml = '      <attributes>';
  if (m === 0) xml += `<divisions>${TICKS_PER_QUARTER / unit}</divisions>`;
  // Transposing instruments: each part has its own (written) key signature.
  if (m === 0 || bar.key !== undefined) xml += `<key><fifths>${displayKeyAt(score, block[0], m, false)}</fifths></key>`;
  if (m === 0 || bar.time) {
    const t = timeAt(score, m);
    xml += `<time${t.symbol ? ` symbol="${t.symbol}"` : ''}><beats>${t.beats}</beats><beat-type>${t.beatType}</beat-type></time>`;
  }
  if (m === 0) {
    if (block.length > 1) xml += `<staves>${block.length}</staves>`;
    block.forEach((part, si) => {
      const c = CLEF_XML[part.clef];
      const number = block.length > 1 ? ` number="${si + 1}"` : '';
      // Guitar and rhythm section: tablature only is a TAB clef on a staff of one line per string.
      const tab = tabMode(part);
      if (tab === 'only') xml += `<clef${number}><sign>TAB</sign><line>5</line></clef>`;
      else xml += `<clef${number}><sign>${c.sign}</sign><line>${c.line}</line>${c.octave ? `<clef-octave-change>${c.octave}</clef-octave-change>` : ''}</clef>`;
    });
    block.forEach((part, si) => (xml += staffDetailsXml(part, block.length > 1 ? si + 1 : null, capoOf(score, part))));
    // Percussion: a single-line staff says so.
    block.forEach((part, si) => {
      if (staffLines(part.instrument) === 1) xml += `<staff-details${block.length > 1 ? ` number="${si + 1}"` : ''}><staff-lines>1</staff-lines></staff-details>`;
    });
    xml += transposeXml(block[0].instrument);
  } else if (clefChange) {
    block.forEach((part, si) => {
      const clef = clefAt(part, m);
      if (clef === clefAtEnd(part, m - 1)) return;
      const c = CLEF_XML[clef];
      xml += `<clef${block.length > 1 ? ` number="${si + 1}"` : ''}><sign>${c.sign}</sign><line>${c.line}</line>${c.octave ? `<clef-octave-change>${c.octave}</clef-octave-change>` : ''}</clef>`;
    });
  }
  return `${xml}</attributes>\n`;
}

/** One MusicXML part: a single staff, or the braced staves of one instrument. */
function partXml(score: Score, block: Part[], bi: number, unit: number, written: Part[]): string {
  let xml = `  <part id="P${bi + 1}">\n`;
  const perc = percPart(block[0].instrument, bi);
  // Each staff's voices in order, for ties and tuplet brackets that cross barlines. A bar without
  // an extra voice counts as a rest there, so a tie never jumps over it.
  const gap: NoteEvent = { id: '', base: 'w', dots: 0, pitches: [] };
  const flat = block.map((part) => VOICES.map((v) => part.measures.flatMap((m) => voiceEvents(m, v) ?? [gap])));
  const cursor = block.map(() => VOICES.map(() => 0));
  // Hairpins take turns with numbers 1 and 2 (3 and 4 in voice 2, and so on), so one can end on the note where the next begins.
  const wedge = block.map(() => VOICES.map((v) => 2 * v - 1));
  // Drag items: where each open hairpin's end was dragged, for its stop.
  const wedgeEnd = block.map(() => VOICES.map(() => ''));
  // Whether the last syllable in each voice ended with a hyphen, so the next one is part of the same word.
  const joined = block.map(() => VOICES.map(() => false));
  // Text leftovers: the same for verses 2 to 5, by verse.
  const joinedVerse = VERSE_KINDS.map(() => block.map(() => VOICES.map(() => false)));
  const rehearsals = rehearsalLabels(score);
  const beamed = score.parts.some((p) => p.measures.some((mm) => VOICES.some((v) => voiceEvents(mm, v)?.some((e) => e.beam))));
  for (let m = 0; m < score.bars.length; m++) {
    const cap = capacityAt(score, m);
    // Bar structure: a pickup bar is measure 0, marked implicit (it does not count as a bar).
    const implicit = m === 0 && pickupTicks(score) ? ' implicit="yes"' : '';
    // Movements: measure numbers run on through the file (they must be unique); the number shown,
    // which starts again at 1 in each movement, goes in the text attribute (MusicXML 4.0).
    const shown = barNumber(score, m);
    const plain = pickupTicks(score) ? m : m + 1;
    xml += `    <measure number="${plain}"${implicit}${shown !== plain ? ` text="${shown}"` : ''}>\n`;
    xml += printXml(score, m, block, bi);
    if (bi === 0) xml += movementTitleXml(score, m);
    xml += leftBarlineXml(score, m);
    xml += attributesXml(score, m, block, unit);
    xml += slashStyleXml(block, m);
    xml += repeatStyleXml(score, written, m);
    if (bi === 0) xml += markerXml(score, m, true);
    const rehearsal = rehearsals.get(m);
    if (bi === 0 && rehearsal) {
      xml += `      <direction placement="above"><direction-type><rehearsal enclosure="square"${rel(score.bars[m].offsets?.rehearsal)}>${esc(rehearsal)}</rehearsal></direction-type></direction>\n`;
    }
    if (m === 0 && bi === 0) {
      xml +=
        '      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        `<per-minute>${score.tempo}</per-minute></metronome></direction-type><sound tempo="${score.tempo}"/></direction>\n`;
    }
    // Text leftovers: system text with the first instrument, staff text with its own staff.
    for (const t of score.bars[m].texts ?? []) {
      if (t.place === 'system' ? bi === 0 : block.some((p) => p.id === t.partId)) {
        const si = block.findIndex((p) => p.id === t.partId);
        xml += freeTextXml(t, block.length > 1 && si >= 0 ? si + 1 : null, unit);
      }
    }
    let begun = false;
    block.forEach((part, si) => {
      const staff = block.length > 1 ? si + 1 : null;
      const direction = (inner: string) =>
        `      <direction placement="below"><direction-type>${inner}</direction-type>${staff ? `<staff>${staff}</staff>` : ''}</direction>\n`;
      const measure = part.measures[m];
      VOICES.map((v) => voiceEvents(measure, v)).forEach((events, vi) => {
        if (!events) {
          cursor[si][vi] += 1;
          return;
        }
        if (begun) xml += `      <backup><duration>${cap / unit}</duration></backup>\n`;
        begun = true;
        const lane = flat[si][vi];
        const before = lane[cursor[si][vi] - 1];
        const accidentals = barAccidentals(events, displayKeyAt(score, part, m, false), before?.tie ? before.pitches : []);
        // Clef changes in the middle of the bar go in front of the note they stand before.
        const clefsBefore = midBarClefs(part, m, cap, VOICES[vi], staff);
        // Stems and beams: once beaming is changed anywhere, every beam is written out.
        const beams = beamed ? beamValues(events, laneRuns(score, m, events)) : [];
        let at = 0;
        events.forEach((ev, ei) => {
          xml += clefsBefore.get(at) ?? '';
          at += eventTicks(ev, cap);
          const idx = cursor[si][vi] + ei;
          const closing = wedge[si][vi];
          // Drag items: hand offsets as relative-x / relative-y.
          const o = ev.offsets ?? {};
          if (ev.dynamic) xml += direction(`<dynamics${rel(o.dynamic)}><${ev.dynamic}/></dynamics>`);
          if (ev.hairpinStart) {
            wedge[si][vi] += wedge[si][vi] % 2 ? 1 : -1;
            xml += direction(`<wedge type="${ev.hairpinStart === 'cresc' ? 'crescendo' : 'diminuendo'}" number="${wedge[si][vi]}"${rel(o.hairpin, o.hairpinStart)}/>`);
            wedgeEnd[si][vi] = rel(o.hairpin, o.hairpinEnd);
          }
          if (ev.chordSymbol) xml += harmonyXml(ev.chordSymbol, staff, o.chord);
          xml += textDirectionsXml(ev, staff, !!score.pedalLines);
          if (ev.graces?.length && ev.pitches.length) xml += gracesXml(ev.graces, accidentals[ei].graces, si * 4 + vi + 1, staff, perc);
          let sung = ev.lyric && ev.pitches.length ? lyricXml(ev.lyric, joined[si][vi], 1, o.lyric) : '';
          if (sung) joined[si][vi] = !!ev.lyric?.hyphen;
          for (let n = 2; n <= VERSE_KINDS.length; n++) {
            const verse = verseLyric(ev, n);
            if (!verse || !ev.pitches.length) continue;
            sung += lyricXml(verse, joinedVerse[n - 1][si][vi], n, o[VERSE_KINDS[n - 1]]);
            joinedVerse[n - 1][si][vi] = !!verse.hyphen;
          }
          // Theory tools: a Roman numeral at this moment, figured bass just before its note.
          if (ev.roman) xml += romanXml(ev.roman, displayKeyAt(score, part, m, false), staff);
          if (ev.figuredBass && ev.pitches.length) xml += figuredBassXml(ev.figuredBass, eventTicks(ev, cap) / unit);
          // Staves: the cue's label, and the staff a cross-staff note is drawn on.
          if (ev.cueLabel) xml += `      <direction placement="above" id="${CUE_LABEL_PREFIX}${esc(ev.id)}"><direction-type><words font-size="8" font-style="italic">${esc(ev.cueLabel)}</words></direction-type>${staff ? `<staff>${staff}</staff>` : ''}</direction>\n`;
          // Lines and ornaments: an octave line starts before its first event and stops after its last.
          if (vi === 0 && ev.octave) xml += octaveShiftXml(ev.octave, staff, o.octave);
          xml += noteXml(ev, cap, unit, lane[idx - 1], lane[idx + 1], accidentals[ei].note, si * 4 + vi + 1, crossStaffNumber(ev, staff, block.length), sung, perc, beams[ei]);
          if (vi === 0 && ev.octaveEnd) xml += octaveStopXml(lane.slice(0, idx + 1), staff);
          if (ev.hairpinEnd) xml += direction(`<wedge type="stop" number="${closing}"${wedgeEnd[si][vi]}/>`);
        });
        xml += clefsBefore.get(at) ?? '';
        cursor[si][vi] += events.length;
      });
    });
    if (bi === 0) xml += markerXml(score, m, false);
    xml += rightBarlineXml(score, m);
    xml += '    </measure>\n';
  }
  return `${xml}  </part>\n`;
}

// --- Transposing instruments ---

/** <transpose>: what to add to the written pitch to get the sounding pitch, whole octaves apart. */
function transposeXml(instrumentId: string): string {
  const t = transpositionOf(instrumentId);
  if (!t) return '';
  const octaves = Math.trunc(t.steps / 7);
  const diatonic = t.steps - octaves * 7;
  const chromatic = t.semitones - octaves * 12;
  return `<transpose><diatonic>${diatonic}</diatonic><chromatic>${chromatic}</chromatic>${octaves ? `<octave-change>${octaves}</octave-change>` : ''}</transpose>`;
}

/** MusicXML holds written pitch for transposing instruments (the score itself stores sounding pitch). */
export function toMusicXml(stored: Score, movement?: { number: number; title: string }): string {
  const shown = displayScore(stored, false);
  // Bar repeats: MusicXML has both the sign and the notes it stands for.
  const score = playedRepeats(shown, true);
  // Guitar and rhythm section: frets for the notes of tab staves, from the sounding pitches.
  tabFrets = new Map();
  for (const part of playedRepeats(stored).parts) {
    if (!tabMode(part)) continue;
    // With a capo, frets count from it.
    const tuning = capoTuning(tuningOf(part), capoOf(stored, part));
    for (const measure of part.measures) for (const v of VOICES) for (const ev of voiceEvents(measure, v) ?? []) if (ev.pitches.length) tabFrets.set(ev.id, fretEvent(ev, tuning));
  }
  // Braced staves become one MusicXML part with several staves.
  // Staves: ossias are left out (MusicXML has no ossia staff); the menu says so when exporting.
  const partBlocks = instrumentBlocks(realParts(score.parts));
  const unit = divisionUnit(score);
  let xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtd/partwise.dtd">\n' +
    '<score-partwise version="4.0">\n';
  if (score.title) xml += `  <work><work-title>${esc(score.title)}</work-title></work>\n`;
  // Movements: one movement on its own says which it is; a whole score names its first movement.
  if (movement) {
    xml += `  <movement-number>${movement.number}</movement-number>\n`;
    if (movement.title.trim()) xml += `  <movement-title>${esc(movement.title.trim())}</movement-title>\n`;
  } else if (hasMovements(score) && score.bars[0].movement?.title.trim()) {
    xml += `  <movement-title>${esc(score.bars[0].movement.title.trim())}</movement-title>\n`;
  }
  xml += '  <identification>\n';
  if (score.composer) xml += `    <creator type="composer">${esc(score.composer)}</creator>\n`;
  xml += titleCreatorsXml(score);
  xml += '    <encoding><software>Cadenza</software></encoding>\n' + chordViewsXml(score) + '  </identification>\n';
  xml += titleCreditsXml(score);
  xml += '  <part-list>\n';
  partBlocks.forEach((block, i) => {
    const perc = percPart(block[0].instrument, i);
    xml += `    <score-part id="P${i + 1}"><part-name>${esc(block[0].name)}</part-name>${perc ? percussionInstrumentsXml(perc) : ''}</score-part>\n`;
  });
  xml += '  </part-list>\n';
  partBlocks.forEach((block, bi) => {
    xml += partXml(score, block, bi, unit, block.map((p) => shown.parts.find((q) => q.id === p.id) ?? p));
  });
  return `${xml}</score-partwise>\n`;
}

// --- Bar structure: repeats, endings and jump markings -------------------------------------------

function endingXml(score: Score, m: number, edge: 'start' | 'stop'): string {
  const run = endingRun(score, m);
  const ending = score.bars[m].ending;
  if (!run || !ending) return '';
  const number = ending.numbers.join(', ');
  if (edge === 'start') return run[0] === m ? `<ending number="${number}" type="start">${esc(ending.numbers.join(', '))}.</ending>` : '';
  if (run[1] !== m) return '';
  // An ending closed by a repeat has a hook at its end; the last ending usually runs on without one.
  return `<ending number="${number}" type="${score.bars[m].repeatEnd ? 'stop' : 'discontinue'}"/>`;
}

function leftBarlineXml(score: Score, m: number): string {
  const bar = score.bars[m];
  const ending = endingXml(score, m, 'start');
  if (!bar.repeatStart && !ending) return '';
  const style = bar.repeatStart ? '<bar-style>heavy-light</bar-style>' : '';
  const repeat = bar.repeatStart ? '<repeat direction="forward"/>' : '';
  return `      <barline location="left">${style}${ending}${repeat}</barline>\n`;
}

function rightBarlineXml(score: Score, m: number): string {
  const bar = score.bars[m];
  // Movements: a movement ends with a final barline, like the score.
  const last = m === score.bars.length - 1 || isMovementEnd(score, m);
  const ending = endingXml(score, m, 'stop');
  if (!bar.repeatEnd && !ending && !last && bar.barline !== 'double') return '';
  const style = bar.repeatEnd || last ? 'light-heavy' : bar.barline === 'double' ? 'light-light' : 'regular';
  const times = bar.repeatTimes && bar.repeatTimes !== 2 ? ` times="${bar.repeatTimes}"` : '';
  const repeat = bar.repeatEnd ? `<repeat direction="backward"${times}/>` : '';
  return `      <barline location="right"><bar-style>${style}</bar-style>${ending}${repeat}</barline>\n`;
}

/**
 * Clef changes in the middle of bar m of a staff, as <attributes> to write before the event starting
 * at each tick of this voice (where the small clef is drawn; see clefSpots). A change with no event
 * after it comes at the end of the bar, under the bar length.
 */
function midBarClefs(part: Part, m: number, cap: number, voice: VoiceNo, staff: number | null): Map<number, string> {
  const out = new Map<number, string>();
  for (const spot of clefSpots(part, m, cap)) {
    if (spot.voice !== voice) continue;
    const c = CLEF_XML[spot.clef];
    out.set(spot.at, (out.get(spot.at) ?? '') + `      <attributes><clef${staff ? ` number="${staff}"` : ''}><sign>${c.sign}</sign><line>${c.line}</line>${c.octave ? `<clef-octave-change>${c.octave}</clef-octave-change>` : ''}</clef></attributes>\n`);
  }
  return out;
}

/** Segno and coda (at the start of the bar) or jumps' words (at its end), each with the <sound> that makes it play. */
function markerXml(score: Score, m: number, atStart: boolean): string {
  return barMarkers(score.bars[m])
    .filter((k) => markerAtStart(k) === atStart)
    .map((k) => oneMarkerXml(k))
    .join('');
}

function oneMarkerXml(marker: BarMarker): string {
  const SOUND: Record<string, string> = {
    segno: 'segno="segno"',
    coda: 'coda="coda"',
    fine: 'fine="yes"',
    tocoda: 'tocoda="coda"',
    dc: 'dacapo="yes"',
    dcalfine: 'dacapo="yes"',
    dcalcoda: 'dacapo="yes"',
    ds: 'dalsegno="segno"',
    dsalfine: 'dalsegno="segno"',
    dsalcoda: 'dalsegno="segno"',
  };
  const type = marker === 'segno' ? '<segno/>' : marker === 'coda' ? '<coda/>' : `<words>${esc(MARKER_LABELS[marker])}</words>`;
  return `      <direction placement="above"><direction-type>${type}</direction-type><sound ${SOUND[marker]}/></direction>\n`;
}

// --- Page layout: system and page breaks -----------------------------------------------------------

/**
 * A break after the previous bar starts this measure on a new system or page. MusicXML holds one
 * layout, so the full score's is written (parts' own layouts stay in the app). Gaps dragged by hand
 * are written as distances in tenths (one layout unit is a tenth): a base distance plus the gap.
 */
function printXml(score: Score, m: number, block: Part[] = [], bi = 0): string {
  const layout = viewLayout(score, SCORE_LAYOUT);
  const kind = m > 0 ? strongerBreak(movementBreakAfter(score, m - 1), layout.breaks?.[m - 1]) : undefined;
  const systemGap = layout.systemGaps?.[m];
  let inner = systemGap ? `<system-layout><system-distance>${SYSTEM_DISTANCE_BASE + systemGap}</system-distance></system-layout>` : '';
  if (m === 0) {
    block.forEach((part, j) => {
      const gap = layout.staffGaps?.[part.id];
      if (gap && (bi > 0 || j > 0)) inner += `<staff-layout number="${j + 1}"><staff-distance>${STAFF_DISTANCE_BASE + gap}</staff-distance></staff-layout>`;
    });
  }
  if (!kind && !inner) return '';
  const attr = kind ? ` ${kind === 'page' ? 'new-page' : 'new-system'}="yes"` : '';
  return inner ? `      <print${attr}>${inner}</print>\n` : `      <print${attr}/>\n`;
}

// --- Guitar and rhythm section: tablature and slashes ---

/** String and fret of each note of each event on a tab staff, by event id (set while exporting). */
let tabFrets = new Map<string, (FretPos | null)[]>();

/** <staff-details>: the tuning and capo of a fretted part (and six or four lines when it shows tablature only). */
function staffDetailsXml(part: Part, staff: number | null, capo: number): string {
  const mode = tabMode(part);
  if (!mode && !capo) return '';
  const strings = tuningOf(part).strings;
  const lines = mode === 'only' ? `<staff-lines>${strings.length}</staff-lines>` : '';
  const tunings = strings
    .map((n, i) => {
      const p = spellMidi(n, 0);
      return `<staff-tuning line="${i + 1}"><tuning-step>${p.step}</tuning-step>${p.alter ? `<tuning-alter>${p.alter}</tuning-alter>` : ''}<tuning-octave>${p.octave}</tuning-octave></staff-tuning>`;
    })
    .join('');
  return `<staff-details${staff ? ` number="${staff}"` : ''}>${lines}${tunings}${capo ? `<capo>${capo}</capo>` : ''}</staff-details>`;
}

/** <measure-style><slash>: where slash bars start and stop on each staff. */
function slashStyleXml(block: Part[], m: number): string {
  let inner = '';
  block.forEach((part, si) => {
    const now = part.measures[m]?.slash;
    const before = m > 0 ? part.measures[m - 1]?.slash : undefined;
    if (now === before) return;
    const number = block.length > 1 ? ` number="${si + 1}"` : '';
    if (before) inner += `<measure-style${number}><slash type="stop"/></measure-style>`;
    if (now) inner += `<measure-style${number}><slash type="start" use-stems="${now === 'rhythm' ? 'yes' : 'no'}"/></measure-style>`;
  });
  return inner ? `      <attributes>${inner}</attributes>
` : '';
}

// --- Bar repeats -------------------------------------------------------------------------------------

/** <measure-style><measure-repeat>: where bars shown as repeat signs start on each staff, and the first bar after them. */
function repeatStyleXml(score: Score, block: Part[], m: number): string {
  const at = (part: Part, bar: number) => (sourceBar(score, part, bar) === null ? undefined : signAt(part, bar)?.span);
  let inner = '';
  block.forEach((part, si) => {
    const now = at(part, m);
    const before = at(part, m - 1);
    if (now === before) return;
    const number = block.length > 1 ? ` number="${si + 1}"` : '';
    if (before) inner += `<measure-style${number}><measure-repeat type="stop"/></measure-style>`;
    if (now) inner += `<measure-style${number}><measure-repeat type="start"${now > 1 ? ` slashes="${now}"` : ''}>${now}</measure-repeat></measure-style>`;
  });
  return inner ? `      <attributes>${inner}</attributes>\n` : '';
}

// --- Lines and ornaments -----------------------------------------------------------------------------

const OCTAVE_XML: Record<OctaveLine, { type: 'up' | 'down'; size: number }> = {
  // MusicXML says which way the written notes were moved: under an 8va they are written lower.
  '8va': { type: 'down', size: 8 },
  '8vb': { type: 'up', size: 8 },
  '15ma': { type: 'down', size: 15 },
  '15mb': { type: 'up', size: 15 },
};

function octaveShiftXml(kind: OctaveLine, staff: number | null, offset?: Offset): string {
  const { type, size } = OCTAVE_XML[kind];
  return (
    `      <direction placement="${octaveAbove(kind) ? 'above' : 'below'}"><direction-type><octave-shift type="${type}" size="${size}" number="1"${rel(offset)}/></direction-type>` +
    `${staff ? `<staff>${staff}</staff>` : ''}</direction>\n`
  );
}

/** The stop goes straight after the line's last event; its size is the size of the line it ends. */
function octaveStopXml(upTo: NoteEvent[], staff: number | null): string {
  const start = [...upTo].reverse().find((e) => e.octave);
  const size = start?.octave ? OCTAVE_XML[start.octave].size : 8;
  return `      <direction><direction-type><octave-shift type="stop" size="${size}" number="1"/></direction-type>${staff ? `<staff>${staff}</staff>` : ''}</direction>\n`;
}

const ORNAMENT_XML: Partial<Record<Articulation, string>> = { mordent: '<mordent/>', invmordent: '<inverted-mordent/>', turn: '<turn/>', invturn: '<inverted-turn/>' };
const ARTIC_XML: Partial<Record<Articulation, string>> = {
  breath: '<breath-mark/>',
  caesura: '<caesura/>',
  fall: '<falloff/>',
  doit: '<doit/>',
  scoop: '<scoop/>',
  plop: '<plop/>',
};
const ACCIDENTAL_MARKS: Record<number, string> = { [-1]: 'flat', 0: 'natural', 1: 'sharp' };

/** Ornaments, breaths, jazz marks, trill lines (a wavy line) and arpeggios, on the first notehead (arpeggios on every one). */
function linesXml(ev: NoteEvent, i: number): string {
  const artics = ev.artics ?? [];
  let xml = ev.arpeggio ? (ev.arpeggio === 'plain' ? '<arpeggiate number="1"/>' : `<arpeggiate number="1" direction="${ev.arpeggio}"/>`) : '';
  if (i > 0) return xml;
  const accidental = ev.trillAlter !== undefined ? `<accidental-mark placement="above">${ACCIDENTAL_MARKS[ev.trillAlter]}</accidental-mark>` : '';
  let ornaments = artics.map((a) => ORNAMENT_XML[a] ?? '').join('');
  // A trill mark's accidental (markingsXml writes the trill mark itself).
  if (artics.includes('trill') && !ev.trillStart) ornaments += accidental;
  if (ev.trillStart) ornaments += `<trill-mark/>${accidental}<wavy-line type="start" number="1"/>`;
  if (ev.trillEnd) ornaments += '<wavy-line type="stop" number="1"/>';
  if (ornaments) xml += `<ornaments>${ornaments}</ornaments>`;
  const marks = artics.map((a) => ARTIC_XML[a] ?? '').join('');
  if (marks) xml += `<articulations>${marks}</articulations>`;
  return xml;
}

// --- Movements ------------------------------------------------------------------------------------

/** Id of the words direction that carries a movement's title, so an import can find it again. */
export const MOVEMENT_TITLE_ID = 'cadenza-movement';

/**
 * A movement after the first: its title as large bold words over its first bar. MusicXML has no
 * movements inside one file, so the break (<print new-system>), the number shown (measure text) and
 * this title together stand for it; the direction's id lets Cadenza read the movement back in.
 */
function movementTitleXml(score: Score, m: number): string {
  if (!isMovementStart(score, m)) return '';
  const title = score.bars[m].movement?.title.trim() ?? '';
  return (
    `      <direction placement="above" id="${MOVEMENT_TITLE_ID}-${m}"><direction-type>` +
    `<words font-size="14" font-weight="bold">${esc(title)}</words></direction-type></direction>\n`
  );
}
