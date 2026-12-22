import { useEffect, useId, useState } from 'react';
import { MP3_BITRATES, OPUS_BITRATES, opusMime } from '../audio/encodeAudio';
import { isGroupEnd } from '../model/score';
import { rangeLabel } from '../model/range';
import { AudioMakeChoice, audioMakeOf, audioWarning, possible, type AudioChoices, type AudioMakeSettings } from './AudioMakeChoice';
import {
  audioChoices,
  canCopyImage,
  copyGraphic,
  exportAudioAs,
  exportGraphics,
  exportMidiAs,
  exportMusicXmlAs,
  exportNative,
  exportPartsZip,
  exportPdf,
  mp3Available,
  type AudioFormat,
} from '../state/exportCommands';
import { useEditor } from '../state/store';
import type { GraphicsWhat } from '../render/exportGraphics';
import type { Background } from '../render/exportSvg';
import type { PdfWhat } from '../io/exportPdfPlan';
import { sheetLayout, type Imposition, type SheetSize } from '../io/imposition';
import { PAGE_SIZES, type PageSizeId } from '../model/pages';
import { Check, Choice } from './Choice';
import { Modal } from './Modal';

/**
 * Export: every format in one dialog (replacing the list of export items in the File menu), as two
 * choices: what to export (the full score, the part on screen, or every part) and its format. Formats
 * that a choice of "what" cannot make are left out, with a note on where to find them.
 */
type Target = 'score' | 'part' | 'parts';
type Format = 'pdf' | 'musicxml' | 'midi' | 'audio' | 'graphics' | 'native' | 'zip';

const FORMATS: { id: Format; label: string; detail: string }[] = [
  { id: 'pdf', label: 'PDF', detail: 'To print or share' },
  { id: 'musicxml', label: 'MusicXML', detail: 'For other notation apps' },
  { id: 'midi', label: 'MIDI', detail: 'For sequencers and DAWs' },
  { id: 'audio', label: 'Audio', detail: 'WAV, MP3 or WebM' },
  { id: 'graphics', label: 'Images', detail: 'SVG, PNG or JPEG' },
  { id: 'zip', label: 'Zip of files', detail: 'MusicXML, MIDI and SVG' },
  { id: 'native', label: 'Cadenza file', detail: 'Opens again in Cadenza' },
];

/** Which formats each choice of "what" can make. */
const MAKES: Record<Target, readonly Format[]> = {
  score: ['pdf', 'musicxml', 'midi', 'audio', 'graphics', 'native'],
  part: ['pdf', 'musicxml', 'midi', 'graphics'],
  parts: ['pdf', 'zip'],
};

/** The last choices, kept while the app is open. */
const last = {
  target: null as Target | null,
  format: 'pdf' as Format,
  compressed: false,
  audio: 'wav' as AudioFormat,
  mp3Kbps: 192,
  opusKbps: 128,
  make: { what: 'mix', part: null, how: 'without', click: false, countIn: false } as AudioMakeSettings,
  what: 'page' as GraphicsWhat,
  image: 'svg' as 'svg' | 'png' | 'jpg',
  scale: 2 as 1 | 2 | 4,
  background: 'white' as Background,
  parts: { musicxml: true, midi: true, svg: true, full: true },
  partsPdf: 'parts-one' as 'parts-one' | 'parts-zip',
  pdfLayout: 'single' as Imposition,
  /** The paper for two pages on a sheet; until one is chosen, it follows the page layout (sheetFor). */
  pdfSheet: null as SheetSize | null,
};

/** The paper twice the size of the score's. */
const DOUBLE_PAPER: Record<PageSizeId, string> = { a4: 'A3', letter: 'Tabloid, 11 × 17 in' };

/**
 * The paper two pages go on unless one was chosen: a booklet is for the printer at hand, so the
 * score's own paper (pages scaled down); two pages side by side stay full size on paper twice as large.
 */
const sheetFor = (layout: Imposition): SheetSize => (layout === 'booklet' ? 'fit' : 'double');

/** The format: a grid of cards, each with a line on what it is for. */
function FormatChoice({ value, options, onChange }: { value: Format; options: { id: Format; label: string; detail: string }[]; onChange: (v: Format) => void }) {
  const name = useId();
  return (
    <fieldset className="export-formats">
      <legend>Format</legend>
      <div className="export-format-grid">
        {options.map((o) => (
          <label key={o.id} className={`export-format${value === o.id ? ' is-on' : ''}`}>
            <input type="radio" name={name} checked={value === o.id} onChange={() => onChange(o.id)} />
            <span className="export-format-label">{o.label}</span>
            <span className="export-format-detail">{o.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function ExportPanel({ onClose }: { onClose: () => void }) {
  const range = useEditor((s) => s.range);
  const hasSelection = useEditor((s) => !!s.selection);
  const partName = useEditor((s) => (s.view === 'all' ? null : (s.score.parts.find((p) => p.id === s.view)?.name ?? null)));
  const instruments = useEditor((s) => s.score.parts.filter((_, i) => !isGroupEnd(s.score.parts, i)).length);

  /** Whether `t` can be chosen now: a part must be on screen, and "All parts" needs instruments. */
  const targetOk = (t: Target) => (t === 'part' ? !!partName : t === 'parts' ? instruments > 0 : true);
  /** Whether `t` can make `f`. Pictures are of the view on screen: the part, or the full score. */
  const makes = (t: Target, f: Format) => MAKES[t].includes(f) && !(f === 'graphics' && t === 'score' && partName);

  // The last choice where it still can be made; at first, the part on screen, else the full score.
  const [target, setTargetState] = useState<Target>(() => (last.target && targetOk(last.target) ? last.target : partName ? 'part' : 'score'));
  const [format, setFormat] = useState<Format>(() => (makes(target, last.format) ? last.format : 'pdf'));
  const [compressed, setCompressed] = useState(last.compressed);
  const [wantedAudio, setAudio] = useState<AudioFormat>(last.audio);
  const [wantedMake, setMake] = useState(last.make);
  const [heard, setHeard] = useState<AudioChoices | null>(null);
  const [mp3Kbps, setMp3Kbps] = useState(last.mp3Kbps);
  const [opusKbps, setOpusKbps] = useState(last.opusKbps);
  const [what, setWhat] = useState<GraphicsWhat>(range ? 'passage' : last.what);
  const [image, setImage] = useState(last.image);
  const [scale, setScale] = useState(last.scale);
  const [background, setBackground] = useState<Background>(last.background);
  const [parts, setParts] = useState(last.parts);
  const [partsPdf, setPartsPdf] = useState(last.partsPdf);
  const [pdfLayout, setPdfLayout] = useState(last.pdfLayout);
  const [pdfSheet, setPdfSheet] = useState(last.pdfSheet);
  const pageSizeId = useEditor((s) => s.page.pageSize);
  const pageSize = PAGE_SIZES[pageSizeId].label;
  const sheet = pdfSheet ?? sheetFor(pdfLayout);
  const [mp3, setMp3] = useState<boolean | null>(null);
  const opus = !!opusMime();
  const make = possible(wantedMake, heard);
  // WebM records in real time: far too slow for a file per instrument.
  const audio = make.what === 'stems' && wantedAudio === 'webm' ? 'wav' : wantedAudio;

  useEffect(() => {
    let live = true;
    void mp3Available().then((ok) => live && setMp3(ok));
    return () => {
      live = false;
    };
  }, []);

  // Audio: which instruments are heard, and for how long (only worked out when it is wanted).
  useEffect(() => {
    if (format !== 'audio') return;
    let live = true;
    void audioChoices().then((c) => live && setHeard(c));
    return () => {
      live = false;
    };
  }, [format]);

  // Keep the choices for next time.
  Object.assign(last, { target, format, compressed, audio: wantedAudio, make: wantedMake, mp3Kbps, opusKbps, what: what === 'passage' && !range ? last.what : what, image, scale, background, parts, partsPdf, pdfLayout, pdfSheet });

  /** A new "what" keeps the format where it can, else goes to PDF, which every choice makes. */
  function setTarget(t: Target) {
    setTargetState(t);
    if (!makes(t, format)) setFormat('pdf');
  }

  const scope = target === 'part' ? 'view' : 'score';
  const pdf: PdfWhat = target === 'parts' ? partsPdf : target === 'part' || !partName ? 'view' : 'score';
  const kbps = audio === 'mp3' ? mp3Kbps : opusKbps;
  const audioMake = audioMakeOf(make, heard);
  const audioWarns = audioWarning(make, heard, audio, kbps);
  const audioOk = (audio === 'wav' || (audio === 'mp3' ? mp3 === true : opus)) && !!audioMake && !audioWarns?.stop;
  const passageOk = !!range || hasSelection;
  const graphicsOk = what !== 'passage' || passageOk;
  const partsOk = (parts.musicxml || parts.midi || parts.svg) && (instruments > 0 || parts.full);
  const formatOk = makes(target, format);

  function run() {
    onClose();
    switch (format) {
      case 'musicxml':
        return exportMusicXmlAs({ compressed, scope });
      case 'midi':
        return exportMidiAs({ scope });
      case 'audio':
        return void (audioMake && exportAudioAs({ format: audio, kbps, make: audioMake }));
      case 'graphics':
        return void exportGraphics({ what, format: image, scale, background: image === 'jpg' ? 'white' : background });
      case 'pdf':
        return void exportPdf({ what: pdf, imposition: pdfLayout === 'single' ? undefined : { layout: pdfLayout, sheet } });
      case 'zip':
        return void exportPartsZip(parts);
      case 'native':
        return void exportNative();
    }
  }

  // Formats this choice cannot make are left out: say where to find them.
  const elsewhere =
    target !== 'score'
      ? 'For audio (one file per instrument too) and the Cadenza file, choose Full score.'
      : partName
        ? `Images are of the view on screen: choose ${partName} part for them, or show the full score.`
        : null;

  return (
    <Modal title="Export" onClose={onClose}>
      <form
        className="form export-form"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <Choice
          legend="What to export"
          value={target}
          onChange={setTarget}
          options={[
            { id: 'score' as const, label: 'Full score' },
            ...(partName ? [{ id: 'part' as const, label: `${partName} part` }] : []),
            { id: 'parts' as const, label: 'All parts', disabled: instruments === 0 },
          ]}
        />

        <FormatChoice
          value={format}
          onChange={setFormat}
          options={FORMATS.filter((f) => makes(target, f.id))}
        />
        {elsewhere && <p className="setup-note export-elsewhere">{elsewhere}</p>}

        {format === 'musicxml' && (
          <>
            <Choice
              legend="File"
              value={compressed ? 'mxl' : 'musicxml'}
              onChange={(v) => setCompressed(v === 'mxl')}
              options={[
                { id: 'musicxml', label: '.musicxml' },
                { id: 'mxl', label: 'Compressed .mxl' },
              ]}
            />
            <p className="setup-note">For Sibelius, Finale, Dorico, MuseScore and most other notation apps.</p>
          </>
        )}

        {format === 'midi' && <p className="setup-note">For sequencers and DAWs: notes, tempo and pedalling, one track per staff.</p>}

        {format === 'audio' && (
          <>
            <AudioMakeChoice value={make} onChange={setMake} heard={heard} />
            <Choice
              legend="Audio format"
              value={audio}
              onChange={setAudio}
              options={[
                { id: 'wav', label: 'WAV' },
                { id: 'mp3', label: 'MP3', disabled: mp3 === false },
                { id: 'webm', label: 'WebM (Opus)', disabled: !opus || make.what === 'stems' },
              ]}
            />
            {audio !== 'wav' && (
              <label className="labelled export-bitrate">
                <span>Quality</span>
                <select
                  className="field"
                  value={kbps}
                  onChange={(e) => (audio === 'mp3' ? setMp3Kbps : setOpusKbps)(Number(e.target.value))}
                >
                  {(audio === 'mp3' ? MP3_BITRATES : OPUS_BITRATES).map((k) => (
                    <option key={k} value={k}>
                      {k} kbit/s
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="setup-note">
              {audio === 'wav'
                ? 'Uncompressed, best quality, large files. Made with the playback instruments.'
                : audio === 'mp3'
                  ? 'Smaller files that play everywhere.'
                  : 'Small files for browsers and most players. Recording takes as long as the music.'}
              {mp3 === false && ' MP3 is not available in this copy of the app.'}
            </p>
            {audioWarns && <p className="form-error">{audioWarns.text}</p>}
          </>
        )}

        {format === 'graphics' && formatOk && (
          <>
            <Choice
              legend="Pages"
              value={what}
              onChange={setWhat}
              options={[
                { id: 'passage', label: range ? `Selection (${rangeLabel(range).toLowerCase()})` : 'Selected bar', disabled: !passageOk },
                { id: 'page', label: 'Page with the selection' },
                { id: 'all', label: 'All pages' },
              ]}
            />
            <Choice
              legend="Picture"
              value={image}
              onChange={setImage}
              options={[
                { id: 'svg', label: 'SVG' },
                { id: 'png', label: 'PNG' },
                { id: 'jpg', label: 'JPEG' },
              ]}
            />
            <div className="export-row">
              {image !== 'svg' && (
                <Choice
                  legend="Scale"
                  value={scale}
                  onChange={setScale}
                  options={[
                    { id: 1, label: '1×' },
                    { id: 2, label: '2×' },
                    { id: 4, label: '4×' },
                  ]}
                />
              )}
              {/* JPEG has no transparency: always white. */}
              {image !== 'jpg' && (
                <Choice
                  legend="Background"
                  value={background}
                  onChange={setBackground}
                  options={[
                    { id: 'white', label: 'White' },
                    { id: 'transparent', label: 'Transparent' },
                  ]}
                />
              )}
            </div>
            <p className="setup-note">
              {image === 'svg' ? 'Sharp at any size; the music font is inside the file.' : 'At 1× the music is printed size on screen; 4× is for print.'}
              {image === 'jpg' && ' JPEG pictures have a white background.'}
              {what === 'all' && ' Several pages come in a zip file.'} Uses the page layout of {partName ? 'this part' : 'the score'}.
            </p>
          </>
        )}

        {format === 'pdf' && (
          <>
            {target === 'parts' && (
              <Choice
                legend="Files"
                value={partsPdf}
                onChange={setPartsPdf}
                options={[
                  { id: 'parts-one', label: 'All parts in one PDF' },
                  { id: 'parts-zip', label: 'Each part as a PDF (zip)' },
                ]}
              />
            )}
            <p className="setup-note">
              {pdf === 'parts-one'
                ? 'One file with a bookmark for each instrument. '
                : pdf === 'parts-zip'
                  ? 'One PDF per instrument, named “Title - Instrument”, in a zip file. '
                  : ''}
              Sharp at any size, fonts included. {pageSize} pages, laid out as {pdf === 'view' && partName ? 'this part' : pdf === 'view' || pdf === 'score' ? 'the score' : 'each part'} prints.
            </p>
            <Choice
              legend="Page layout"
              value={pdfLayout}
              onChange={setPdfLayout}
              options={[
                { id: 'single', label: 'One page per sheet' },
                { id: 'two-up', label: '2-up' },
                { id: 'booklet', label: 'Booklet' },
              ]}
            />
            {pdfLayout !== 'single' && (
              <>
                <Choice
                  legend="Sheet size"
                  value={sheet}
                  onChange={setPdfSheet}
                  options={[
                    { id: 'double', label: `Twice the page (${DOUBLE_PAPER[pageSizeId]})` },
                    { id: 'fit', label: `Fit to the same paper size (${pageSize})` },
                  ]}
                />
                <p className="setup-note">
                  {pdfLayout === 'booklet' ? 'Print double-sided, flip on the short edge, then fold. ' : 'Two pages side by side on each sheet, in reading order. '}
                  {sheet === 'fit'
                    ? `Landscape ${pageSize} sheets, with the pages at ${Math.round(sheetLayout(PAGE_SIZES[pageSizeId], 'fit').scale * 100)}% of their size.`
                    : `Landscape ${DOUBLE_PAPER[pageSizeId].split(',')[0]} sheets, with the pages at full size.`}
                  {target === 'parts' && ' Each part starts on a new sheet.'}
                </p>
              </>
            )}
          </>
        )}

        {format === 'zip' && (
          <>
            <fieldset className="chips">
              <legend>Files for each part</legend>
              <Check checked={parts.musicxml} onChange={(v) => setParts({ ...parts, musicxml: v })}>
                MusicXML
              </Check>
              <Check checked={parts.midi} onChange={(v) => setParts({ ...parts, midi: v })}>
                MIDI
              </Check>
              <Check checked={parts.svg} onChange={(v) => setParts({ ...parts, svg: v })}>
                SVG pages
              </Check>
              <Check checked={parts.full} onChange={(v) => setParts({ ...parts, full: v })}>
                Full score too
              </Check>
            </fieldset>
            <p className="setup-note">One zip file. Each part uses its own layout; files are named “Title - Instrument”.</p>
          </>
        )}

        {format === 'native' && <p className="setup-note">A copy of the score that Cadenza opens again, with everything kept. Your scores are also kept in this browser as you work.</p>}

        {format === 'zip' && !partsOk && <p className="form-error">Choose at least one kind of file.</p>}
        {/* Kept in view at the foot of the dialog, however many choices the format has. */}
        <div className="dialog-foot">
          {format === 'graphics' && formatOk && what !== 'all' && canCopyImage() && (
            <button
              type="button"
              className="btn"
              disabled={!graphicsOk}
              onClick={() => {
                onClose();
                void copyGraphic({ what: what === 'passage' ? 'passage' : 'page', scale, background });
              }}
            >
              Copy as image
            </button>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!formatOk || (format === 'audio' && !audioOk) || (format === 'graphics' && !graphicsOk) || (format === 'zip' && !partsOk)}
          >
            {format === 'native' ? 'Save a copy' : 'Export'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
