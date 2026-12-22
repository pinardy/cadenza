/**
 * Export: the commands behind the Export dialog. Every format the app writes is here, with its options:
 * MusicXML (plain or compressed), MIDI, audio (WAV, MP3, WebM), graphics (SVG, PNG or JPEG of a passage, a
 * page or every page; or a picture copied to the clipboard), every part in one zip, and the app's own
 * file; and PDF (see exportPdf below). Graphics use the page layout of the view on screen, as printing
 * does. Share (src/ui/SharePanel.tsx) makes its files with the same makers (shareFile below).
 */
import { strToU8 } from 'fflate';
import { hasMp3Encoder, recordOpus } from '../audio/encodeAudio';
import { encodeMp3InWorker, Mp3Cancelled } from '../audio/mp3Encode';
import type { PracticeMix, StemSource } from '../audio/stemPlan';
import { locate } from '../model/score';
import { titleDetails } from '../model/titlePage';
import type { Score } from '../model/types';
import type { CropPassage } from '../render/exportCrop';
import type { Layout } from '../render/engrave';
import type { ExportJob, GraphicsOptions, Picture } from '../render/exportGraphics';
import { download } from '../io/files';
import { exportName, pageNames } from '../io/exportNames';
import { partsZipFiles, toMxl, zipFiles, zipInstruments, type PartsZipOptions } from '../io/exportParts';
import { pdfPlan, type PdfView, type PdfWhat } from '../io/exportPdfPlan';
import type { Imposition, SheetSize } from '../io/imposition';
import { toMidi } from '../io/midi';
import { toMusicXml } from '../io/musicxmlExport';
import { visiblePartIds } from './commands/shared';
import { instrumentPartIds, layoutForView } from './commands/view';
import { store, type EditorState } from './store';
import { getPencil } from './pencilMarks';
// Pencil marks: already loaded for the screen (this module itself loads only when exporting).
import { drawPencilOnPages } from '../render/pencil';
import { layoutKeyOf } from '../model/layouts';

function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

function failed(err: unknown, fallback: string): void {
  notify(err instanceof Error ? err.message : fallback, 'error');
}

/** Score or shown part: what the export covers. */
export type ExportScope = 'score' | 'view';

/** The score, or the part on screen as a score of its own. */
function scoped(s: EditorState, scope: ExportScope): { score: Score; label?: string } {
  if (scope === 'score' || s.view === 'all') return { score: s.score };
  const ids = visiblePartIds(s);
  const inst = zipInstruments(s.score).find((i) => i.ids[0] === ids[0]);
  return { score: { ...s.score, parts: s.score.parts.filter((p) => ids.includes(p.id)) }, label: inst?.label };
}

/** A file made for saving or sharing. */
export interface ExportFile {
  name: string;
  data: string | Uint8Array;
  mime: string;
}

const save = (f: ExportFile) => download(f.name, f.data, f.mime);

// --- MusicXML, MIDI, native ------------------------------------------------------------------------

function musicXmlFile(opts: { compressed: boolean; scope: ExportScope }): ExportFile {
  const s = store.get();
  const { score, label } = scoped(s, opts.scope);
  const xml = toMusicXml(score);
  if (opts.compressed) return { name: exportName(s.score.title, [label], 'mxl'), data: toMxl(xml), mime: 'application/vnd.recordare.musicxml' };
  return { name: exportName(s.score.title, [label], 'musicxml'), data: xml, mime: 'application/vnd.recordare.musicxml+xml' };
}

function midiFile(opts: { scope: ExportScope }): ExportFile {
  const s = store.get();
  const { score, label } = scoped(s, opts.scope);
  return { name: exportName(s.score.title, [label], 'mid'), data: toMidi(score), mime: 'audio/midi' };
}

export function exportMusicXmlAs(opts: { compressed: boolean; scope: ExportScope }): void {
  save(musicXmlFile(opts));
}

export function exportMidiAs(opts: { scope: ExportScope }): void {
  save(midiFile(opts));
}

// "Save a copy": a file chosen now; the score keeps its own file (src/state/saveFile.ts).
export { saveCopy as exportNative } from './saveFile';

// --- Audio ---------------------------------------------------------------------------------------

export type AudioFormat = 'wav' | 'mp3' | 'webm';

/** What to make: the whole mix, one file per instrument in a zip, or a practice track (see audio/stemPlan.ts). */
export type AudioMake = { what: 'mix' } | { what: 'stems'; click: boolean; countIn: boolean } | { what: 'practice'; mix: PracticeMix; label: string; click: boolean; countIn: boolean };

let busy = false;

/** Of each format's progress, the share taken by rendering (the rest is encoding or recording). */
const RENDER_SHARE: Record<AudioFormat, number> = { wav: 1, mp3: 0.7, webm: 0.25 };

/**
 * Render the score with the playback instruments and save it as WAV, MP3 or WebM (Opus). One notice
 * stays up for the whole export with the percentage done and Cancel; once dismissed (or replaced by
 * another notice) it is not shown again until the file is saved.
 */
export async function exportAudioAs(opts: { format: AudioFormat; kbps: number; make?: AudioMake }): Promise<void> {
  if (busy) return;
  busy = true;
  const { score, practice } = store.get();
  const make = opts.make ?? { what: 'mix' };
  // Clicks sound as the metronome is set (at full volume where it is turned right down).
  const clicks = make.what === 'mix' ? {} : { click: make.click, countIn: make.countIn, sound: practice.clickSound, volume: practice.clickVolume || 1 };
  const abort = new AbortController();
  let encoding: { cancel(): void } | null = null;
  const actions = [
    {
      label: 'Cancel',
      run: () => {
        abort.abort();
        encoding?.cancel();
      },
    },
  ];
  const label = make.what === 'stems' ? 'Making a file for each instrument…' : `Making the ${{ wav: 'audio', mp3: 'MP3', webm: 'WebM' }[opts.format]} file…`;
  let shown: EditorState['notice'] = { text: label, kind: 'info', actions };
  store.set({ notice: shown });
  const progress = (fraction: number, note = '') => {
    if (store.get().notice !== shown) return;
    shown = { text: `${label} ${Math.floor(Math.max(0, Math.min(1, fraction)) * 100)}%${note}`, kind: 'info', actions };
    store.set({ notice: shown });
  };
  const share = RENDER_SHARE[opts.format];
  try {
    if (make.what === 'stems') {
      if (opts.format === 'webm') throw new Error('One file per instrument comes as WAV or MP3.');
      const [{ renderStems }, { stemNames }, { storedZip }] = await Promise.all([import('../audio/stems'), import('../audio/stemPlan'), import('../io/storedZip')]);
      let part = '';
      const files = await renderStems(score, { format: opts.format, kbps: opts.kbps, ...clicks, signal: abort.signal, onStep: (name) => (part = ` (${name})`), onProgress: (f) => progress(f, part) });
      const names = stemNames(score.title, files.map((f) => f.label), opts.format);
      download(exportName(score.title, ['Stems'], 'zip'), storedZip(files.map((f, i) => ({ ...f, name: names[i] }))), 'application/zip');
      notify(`Saved ${files.length} audio file${files.length === 1 ? '' : 's'} in a zip file.`);
      return;
    }
    const { renderScoreAudio } = await import('../audio/exportAudio');
    const track = make.what === 'practice' ? { practice: make.mix, ...clicks } : {};
    const named = make.what === 'practice' ? [make.mix.how === 'without' ? `without ${make.label}` : `${make.label} louder`] : [];
    const { channels, sampleRate } = await renderScoreAudio(score, { onProgress: (f) => progress(f * share), signal: abort.signal }, track);
    if (opts.format === 'wav') {
      const { encodeWav } = await import('../audio/wav');
      download(exportName(score.title, named, 'wav'), encodeWav(channels, sampleRate), 'audio/wav');
    } else if (opts.format === 'mp3') {
      // MP3: encoded in a worker, its own Cancel ending the job.
      const job = encodeMp3InWorker(channels, sampleRate, opts.kbps, (f) => progress(share + f * (1 - share)));
      encoding = job;
      download(exportName(score.title, named, 'mp3'), await job.result, 'audio/mpeg');
    } else {
      // WebM is recorded as it plays, so it takes as long as the music.
      const seconds = Math.round((channels[0]?.length ?? 0) / sampleRate);
      const note = ` (recording takes as long as the music, about ${seconds} seconds)`;
      progress(share, note);
      const blob = await recordOpus(channels, sampleRate, opts.kbps, (f) => progress(share + f * (1 - share), note), abort.signal);
      download(exportName(score.title, named, 'webm'), new Uint8Array(await blob.arrayBuffer()), 'audio/webm');
    }
    notify('Audio file saved.');
  } catch (err) {
    if (err instanceof Mp3Cancelled || (err as { name?: string } | null)?.name === 'AbortError') notify('Audio export cancelled.');
    else failed(err, 'The audio file could not be made.');
  } finally {
    busy = false;
  }
}

/** For the Export dialog: the instruments heard in the mix (each can be a file, or be left out), and its length in seconds. */
export async function audioChoices(): Promise<{ sources: StemSource[]; seconds: number }> {
  const { score } = store.get();
  const [{ audioPlan }, { stemSources }] = await Promise.all([import('../audio/exportAudio'), import('../audio/stemPlan')]);
  const { notes, seconds } = audioPlan(score);
  return { sources: stemSources(score, notes), seconds };
}

/** Whether MP3 can be made here (the encoder package is installed). */
export async function mp3Available(): Promise<boolean> {
  return hasMp3Encoder();
}

// --- Graphics -------------------------------------------------------------------------------------

/** What printing would draw for the view on screen. */
function viewJob(s: EditorState): ExportJob {
  const { layout, staff } = layoutForView(s.score, s.view, s.page.staffSize);
  const shown = s.view === 'all' ? undefined : s.score.parts.find((x) => x.id === s.view)?.name;
  return {
    visible: visiblePartIds(s),
    layout,
    page: { size: s.page.pageSize, staff },
    multiRests: s.view !== 'all' && s.page.multiRests,
    partName: shown,
    concertPitch: s.concertPitch,
  };
}

/** The selected passage (bars and staves), or the bar of the selected note on its staff. */
export function selectedPassage(s: Pick<EditorState, 'score' | 'range' | 'selection'>): CropPassage | null {
  if (s.range) return { fromBar: s.range.fromBar, toBar: s.range.toBar, partIds: s.range.partIds };
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return null;
  return { fromBar: loc.measureIdx, toBar: loc.measureIdx, partIds: [s.selection.partId] };
}

async function pictures(opts: GraphicsOptions): Promise<{ pics: Picture[]; s: EditorState }> {
  const s = store.get();
  const { makeGraphics } = await import('../render/exportGraphics');
  const pics = await makeGraphics(s.score, viewJob(s), opts, selectedPassage(s), s.selection);
  if (!pics.length) throw new Error(opts.what === 'passage' ? 'Select a passage to export first.' : 'There is nothing to export.');
  return { pics, s };
}

async function bytesOf(data: string | Blob): Promise<Uint8Array> {
  return typeof data === 'string' ? strToU8(data) : new Uint8Array(await data.arrayBuffer());
}

/** Save the pictures: one file, or a zip of the pages. */
export async function exportGraphics(opts: GraphicsOptions): Promise<void> {
  notify('Making the picture…');
  try {
    const { pics, s } = await pictures(opts);
    const shown = s.view === 'all' ? undefined : zipInstruments(s.score).find((i) => i.ids.includes(s.view))?.label;
    const ext = opts.format;
    const mime = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg' }[ext];
    const what = opts.what === 'passage' ? `bars ${(selectedPassage(s)?.fromBar ?? 0) + 1}-${(selectedPassage(s)?.toBar ?? 0) + 1}` : undefined;
    if (pics.length === 1) {
      const pic = pics[0];
      const page = opts.what === 'page' && pic.page ? `page ${pic.page}` : undefined;
      download(exportName(s.score.title, [shown, what ?? page], ext), await bytesOf(pic.data), mime);
    } else {
      const names = pageNames(s.score.title, [shown], ext, pics.length);
      const files: Record<string, Uint8Array> = {};
      for (let i = 0; i < pics.length; i++) files[names[i]] = await bytesOf(pics[i].data);
      download(exportName(s.score.title, [shown, ext.toUpperCase()], 'zip'), zipFiles(files), 'application/zip');
    }
    notify(pics.length === 1 ? 'Picture saved.' : `${pics.length} pages saved in a zip file.`);
  } catch (err) {
    failed(err, 'The picture could not be made.');
  }
}

/** Whether this browser lets a page put a picture on the clipboard. */
export function canCopyImage(): boolean {
  return typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;
}

/** Copy a PNG of the passage or page to the clipboard. */
export async function copyGraphic(opts: Omit<GraphicsOptions, 'format' | 'what'> & { what: 'passage' | 'page' }): Promise<void> {
  if (!canCopyImage()) {
    notify('This browser cannot copy pictures. Save a PNG file instead.', 'error');
    return;
  }
  try {
    // Safari wants the clipboard item made straight away, with the picture still to come.
    const png = pictures({ ...opts, format: 'png' }).then(({ pics }) => pics[0].data as Blob);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    notify('Picture copied. Paste it into another app.');
  } catch (err) {
    failed(err, 'The picture could not be copied.');
  }
}

// --- All parts -------------------------------------------------------------------------------------

/** Every part (and the full score) as MusicXML, MIDI and SVG pages, in one zip. */
export async function exportPartsZip(opts: PartsZipOptions): Promise<void> {
  const s = store.get();
  notify('Making the parts…');
  try {
    const { pageSvgs } = await import('../render/exportGraphics');
    // Engrave every view first (async: fonts), then build the zip.
    const views: { key: string; svgs: string[] }[] = [];
    if (opts.svg) {
      const jobs: { key: string; job: ExportJob }[] = [];
      if (opts.full) jobs.push({ key: '', job: { ...viewJob({ ...s, view: 'all' }) } });
      for (const { ids, name } of instrumentPartIds(s.score)) {
        const { layout, staff } = layoutForView(s.score, ids[0], s.page.staffSize);
        jobs.push({
          key: ids.join(','),
          job: { visible: ids, layout, page: { size: s.page.pageSize, staff }, multiRests: s.page.multiRests, partName: name, concertPitch: s.concertPitch },
        });
      }
      for (const { key, job } of jobs) views.push({ key, svgs: await pageSvgs(s.score, job) });
    }
    const files = partsZipFiles(s.score, opts, (ids) => views.find((v) => v.key === (ids ? ids.join(',') : ''))?.svgs ?? []);
    if (!Object.keys(files).length) throw new Error('Choose at least one kind of file.');
    download(exportName(s.score.title, ['Parts'], 'zip'), zipFiles(files), 'application/zip');
    notify(`Saved ${Object.keys(files).length} files in a zip file.`);
  } catch (err) {
    failed(err, 'The parts could not be made.');
  }
}

// --- PDF -------------------------------------------------------------------------------------------

let pdfBusy = false;

/** Two pages on each sheet of a PDF: how they are ordered, and the paper. */
export type PdfImposition = { layout: Exclude<Imposition, 'single'>; sheet: SheetSize };

/** The job for one view of a PDF: as printing draws it (the view on screen, the full score, or a part). */
function pdfJob(s: EditorState, view: PdfView): ExportJob {
  // As printing: note names (theory tools) print too.
  const noteNames = s.noteNames === 'off' ? undefined : s.noteNames;
  if (view.kind === 'view') return { ...viewJob(s), noteNames };
  if (view.kind === 'score') return { ...viewJob({ ...s, view: 'all' }), noteNames };
  const { layout, staff } = layoutForView(s.score, view.ids[0], s.page.staffSize);
  const name = s.score.parts.find((p) => p.id === view.ids[0])?.name;
  return { visible: view.ids, layout, page: { size: s.page.pageSize, staff }, multiRests: s.page.multiRests, partName: name, concertPitch: s.concertPitch, noteNames };
}

/** The layout key whose pencil marks go on a PDF view (marks belong to the view they were drawn in). */
function pdfMarkView(s: EditorState, view: PdfView): string {
  return layoutKeyOf(s.score, view.kind === 'view' ? s.view : view.kind === 'score' ? 'all' : view.ids[0]);
}

/**
 * Save a PDF straight away (no print dialog): the view on screen, the full score, every part in a
 * zip, or every part in one PDF with a bookmark for each. Vector pages with the fonts embedded;
 * jsPDF and svg2pdf load only now.
 */
async function pdfFiles(what: PdfWhat, imposition?: PdfImposition): Promise<{ files: Record<string, Uint8Array>; zip?: string }> {
  const s = store.get();
  const [{ pdfPageSvgs }, { buildPdf }] = await Promise.all([import('../render/exportGraphics'), import('../render/exportPdf')]);
  // Pencil marks go in as they print (unless printing them is turned off).
  const pencil = getPencil();
  const instruments = zipInstruments(s.score);
  const shown = s.view === 'all' ? undefined : instruments.find((i) => i.ids.includes(s.view))?.label;
  const plan = pdfPlan(s.score.title, what, shown, instruments);
  if (!plan.files.length) throw new Error('There are no parts to export.');
  const files: Record<string, Uint8Array> = {};
  for (const file of plan.files) {
    const sections = file.views.map((view) => {
      const marks = pencil.print ? (pages: SVGSVGElement[], layout: Layout) => drawPencilOnPages(pages, layout, s.score, pdfMarkView(s, view), pencil.partsInScore) : undefined;
      return { label: view.kind === 'part' ? view.label : undefined, pages: pdfPageSvgs(s.score, pdfJob(s, view), marks) };
    });
    files[file.name] = await buildPdf({ title: s.score.title, composer: s.score.composer, details: titleDetails(s.score), size: s.page.pageSize, sections, outline: file.outline, imposition });
  }
  return { files, zip: plan.zip };
}

/** `imposition` puts two pages on each sheet: side by side, or as a booklet to fold (see io/imposition). */
export async function exportPdf(opts: { what: PdfWhat; imposition?: PdfImposition }): Promise<void> {
  if (pdfBusy) return;
  pdfBusy = true;
  notify('Making the PDF…');
  try {
    const plan = await pdfFiles(opts.what, opts.imposition);
    const { files } = plan;
    if (plan.zip) {
      download(plan.zip, zipFiles(files), 'application/zip');
      notify(`Saved ${Object.keys(files).length} PDFs in a zip file.`);
    } else {
      const [name, data] = Object.entries(files)[0];
      download(name, data, 'application/pdf');
      notify('PDF saved.');
    }
  } catch (err) {
    failed(err, 'The PDF could not be made.');
  } finally {
    pdfBusy = false;
  }
}

// --- Share -----------------------------------------------------------------------------------------

/** What Share offers: the view on screen as PDF, MusicXML or MIDI, or the whole score as MP3. */
export type ShareKind = 'pdf' | 'musicxml' | 'midi' | 'mp3';

/**
 * Make one file to share, named after the score's title. MP3 takes a while (rendering and encoding,
 * with `onProgress` from 0 to 1) and stops with an AbortError when `signal` aborts.
 */
export async function shareFile(kind: ShareKind, opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<ExportFile> {
  if (kind === 'musicxml') return musicXmlFile({ compressed: false, scope: 'view' });
  if (kind === 'midi') return midiFile({ scope: 'view' });
  if (kind === 'pdf') {
    const [[name, data]] = Object.entries((await pdfFiles('view')).files);
    return { name, data, mime: 'application/pdf' };
  }
  const { score } = store.get();
  const share = RENDER_SHARE.mp3;
  const { renderScoreAudio } = await import('../audio/exportAudio');
  const { channels, sampleRate } = await renderScoreAudio(score, { onProgress: (f) => opts.onProgress?.(f * share), signal: opts.signal });
  const job = encodeMp3InWorker(channels, sampleRate, 192, (f) => opts.onProgress?.(share + f * (1 - share)));
  opts.signal?.addEventListener('abort', () => job.cancel());
  return { name: exportName(score.title, [], 'mp3'), data: await job.result, mime: 'audio/mpeg' };
}
