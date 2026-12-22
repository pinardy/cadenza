/**
 * Guitar techniques in MusicXML, written and read: <technical> <bend> (with <pre-bend/> and
 * <release/>), <hammer-on>, <pull-off>, <tap>, <harmonic><artificial/>, <string> for each note of a
 * chord, <slide> between notes, and <other-technical> for palm mute (P.M.), let ring, vibrato, slides
 * in and out and legato slides. Dead notes are <notehead>x</notehead>, ghost notes a notehead in
 * parentheses.
 */
import { isFretted } from '../model/guitar';
import { hopoLetter } from '../model/guitarTech';
import { isPercussion } from '../model/percussion';
import type { GuitarTech, NoteEvent, Part } from '../model/types';
import { VOICES } from '../model/voices';
import { lane } from '../model/score';

const OTHER = {
  pm: 'P.M.',
  ring: 'let ring',
  legato: 'legato slide',
  vibrato: 'vibrato',
  wide: 'wide vibrato',
  in: { below: 'slide in from below', above: 'slide in from above' },
  out: { down: 'slide out down', up: 'slide out up' },
} as const;

const SMUFL: Record<string, string> = { [OTHER.vibrato]: 'guitarVibratoStroke', [OTHER.wide]: 'guitarWideVibratoStroke' };

function other(text: string): string {
  const smufl = SMUFL[text];
  return `<other-technical${smufl ? ` smufl="${smufl}"` : ''}>${text}</other-technical>`;
}

/** The notehead of a dead or ghost note (empty when it has neither, or has a head of its own). */
export function guitarHeadXml(ev: NoteEvent, own: string): string {
  const g = ev.gtr;
  if (!g?.dead && !g?.ghost) return own;
  const head = g.dead ? 'x' : (/<notehead>(.*)<\/notehead>/.exec(own)?.[1] ?? 'normal');
  return `<notehead${g.ghost ? ' parentheses="yes"' : ''}>${head}</notehead>`;
}

/**
 * The <notations> content for note `i` of `ev` (0 = the first written): slides and hammer-ons to
 * and from the notes around it, and the note's own techniques. `fretted` says the tab gives each
 * note's string already (so it is not written twice).
 */
export function guitarTechXml(ev: NoteEvent, i: number, prev: NoteEvent | undefined, next: NoteEvent | undefined, fretted: boolean): string {
  const g = ev.gtr;
  let out = '';
  // Slides and hammer-ons arriving here.
  if (i === 0 && prev?.gtr && prev.pitches.length && ev.pitches.length) {
    if (prev.gtr.slide) out += '<slide type="stop" number="2"/>';
    const back = prev.gtr.hopo ? hopoLetter(prev, ev) : null;
    if (back) out += `<technical><${back === 'H' ? 'hammer-on' : 'pull-off'} type="stop" number="1"/></technical>`;
  }
  if (!g || !ev.pitches.length) return out;
  const tech: string[] = [];
  // Each note of a chord gives its string, when the tab doesn't already.
  const strings = g.strings?.length === ev.pitches.length ? g.strings : undefined;
  if (strings && !fretted && strings[i]) tech.push(`<string>${strings[i]}</string>`);
  if (i === 0) {
    if (g.bend) {
      tech.push(`<bend><bend-alter>${g.bend.semis}</bend-alter>${g.bend.pre ? '<pre-bend/>' : ''}</bend>`);
      if (g.bend.release) tech.push(`<bend><bend-alter>-${g.bend.semis}</bend-alter><release/></bend>`);
    }
    const letter = g.hopo ? hopoLetter(ev, next) : null;
    if (letter) tech.push(`<${letter === 'H' ? 'hammer-on' : 'pull-off'} type="start" number="1">${letter}</${letter === 'H' ? 'hammer-on' : 'pull-off'}>`);
    if (g.tap) tech.push('<tap>T</tap>');
    if (g.artificial) tech.push('<harmonic><artificial/></harmonic>');
    if (g.pm) tech.push(other(OTHER.pm));
    if (g.ring) tech.push(other(OTHER.ring));
    if (g.vibrato) tech.push(other(g.vibrato === 'wide' ? OTHER.wide : OTHER.vibrato));
    if (g.slideIn) tech.push(other(OTHER.in[g.slideIn]));
    if (g.slideOut) tech.push(other(OTHER.out[g.slideOut]));
    if (g.slide === 'legato' && next?.pitches.length) tech.push(other(OTHER.legato));
  }
  if (tech.length) out += `<technical>${tech.join('')}</technical>`;
  if (i === 0 && g.slide && next?.pitches.length) out += '<slide type="start" line-type="solid" number="2"/>';
  return out;
}

// --- Reading ---------------------------------------------------------------------------------------

/**
 * The techniques a <note> carries (null when none). `slideStart` is a <slide> start that is not
 * written as a glissando ("gliss."); it is kept as a guitar slide, and settleGuitarTech turns it back
 * into a glissando on any staff other than a guitar's.
 */
export function readGuitarTech(note: Element): GuitarTech | null {
  const g: GuitarTech = {};
  const tags = (name: string) => Array.from(note.getElementsByTagName(name));
  const bends = tags('bend');
  for (const b of bends) {
    const alter = Number(b.getElementsByTagName('bend-alter')[0]?.textContent ?? '');
    if (alter > 0) {
      const semis = Math.max(1, Math.min(4, Math.round(alter))) as 1 | 2 | 3 | 4;
      g.bend = { ...(g.bend ?? {}), semis };
    }
    if (b.getElementsByTagName('pre-bend').length) g.bend = { ...(g.bend ?? { semis: 2 }), pre: true };
    if (b.getElementsByTagName('release').length) g.bend = { ...(g.bend ?? { semis: 2 }), release: true };
  }
  if ([...tags('hammer-on'), ...tags('pull-off')].some((h) => h.getAttribute('type') === 'start')) g.hopo = true;
  if (tags('tap').length) g.tap = true;
  if (tags('harmonic').some((h) => h.getElementsByTagName('artificial').length)) g.artificial = true;
  for (const o of tags('other-technical')) {
    const t = (o.textContent ?? '').trim().toLowerCase();
    const smufl = o.getAttribute('smufl') ?? '';
    if (t === 'p.m.' || t === 'pm' || t === 'palm mute') g.pm = true;
    else if (t === 'let ring') g.ring = true;
    else if (t === OTHER.wide || smufl === 'guitarWideVibratoStroke') g.vibrato = 'wide';
    else if (t === OTHER.vibrato || smufl === 'guitarVibratoStroke') g.vibrato = 'normal';
    else if (t === OTHER.in.below) g.slideIn = 'below';
    else if (t === OTHER.in.above) g.slideIn = 'above';
    else if (t === OTHER.out.down) g.slideOut = 'down';
    else if (t === OTHER.out.up) g.slideOut = 'up';
    else if (t === OTHER.legato) g.slide = 'legato';
  }
  const slide = tags('slide').find((s) => s.getAttribute('type') === 'start');
  if (slide && slide.getAttribute('line-type') !== 'wavy' && !/gliss/i.test(slide.textContent ?? '')) g.slide ??= 'shift';
  else if (g.slide === 'legato' && !slide) delete g.slide;
  const head = note.getElementsByTagName('notehead')[0];
  if (head?.getAttribute('parentheses') === 'yes') g.ghost = true;
  return Object.keys(g).length ? g : null;
}

/** The string a <note> names, when it also gives a fret (tablature), else 0. */
export function readTabString(note: Element): number {
  if (!note.getElementsByTagName('fret').length) return 0;
  const s = Number(note.getElementsByTagName('string')[0]?.textContent);
  return Number.isInteger(s) && s >= 1 && s <= 9 ? s : 0;
}

/**
 * Once the part's instrument is known: on a guitar or bass, x noteheads are dead notes; on any
 * other staff, guitar slides go back to glissandi and the rest of the guitar marks go (a drum staff
 * keeps its ghost notes).
 */
export function settleGuitarTech(part: Part): void {
  const fretted = isFretted(part.instrument);
  for (const measure of part.measures) {
    for (const v of VOICES) {
      for (const ev of lane(measure, v)) {
        if (fretted) {
          // An artificial harmonic is read as a harmonic too: it is not a natural one as well.
          if (ev.gtr?.artificial) delete ev.harmonic;
          if (ev.pitches.length && ev.pitches.every((p) => (p.head ?? ev.head) === 'x')) {
            ev.gtr = { ...(ev.gtr ?? {}), dead: true };
            for (const p of ev.pitches) delete p.head;
            delete ev.head;
          }
          continue;
        }
        if (!ev.gtr) continue;
        if (ev.gtr.slide && !ev.gliss) ev.gliss = 'straight';
        // Percussion: ghost notes stay.
        if (ev.gtr.ghost && isPercussion(part.instrument)) ev.gtr = { ghost: true };
        else delete ev.gtr;
      }
    }
  }
}
