import { useEffect, useState, type ReactNode } from 'react';
import { MP3_BITRATES, OPUS_BITRATES, opusMime } from '../audio/encodeAudio';
import { isGroupEnd } from '../model/score';
import { rangeLabel } from '../model/range';
import {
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
  type ExportScope,
} from '../state/exportCommands';
import { useEditor } from '../state/store';
import type { GraphicsWhat } from '../render/exportGraphics';
import type { Background } from '../render/exportSvg';
import type { PdfWhat } from '../io/exportPdfPlan';
import { PAGE_SIZES } from '../model/pages';
import { Modal } from './Modal';

/** Export: every format in one dialog (replacing the list of export items in the File menu). */
type Format = 'musicxml' | 'midi' | 'audio' | 'graphics' | 'pdf' | 'parts' | 'native';

const FORMATS: { id: Format; label: string }[] = [
  { id: 'musicxml', label: 'MusicXML' },
  { id: 'midi', label: 'MIDI' },
  { id: 'audio', label: 'Audio' },
  { id: 'graphics', label: 'Graphics' },
  { id: 'pdf', label: 'PDF' },
  { id: 'parts', label: 'All parts' },
  { id: 'native', label: 'Cadenza file' },
];

/** The last choices, kept while the app is open. */
const last = {
  format: 'musicxml' as Format,
  compressed: false,
  scope: 'score' as ExportScope,
  audio: 'wav' as AudioFormat,
  mp3Kbps: 192,
  opusKbps: 128,
  what: 'page' as GraphicsWhat,
  image: 'svg' as 'svg' | 'png' | 'jpg',
  scale: 2 as 1 | 2 | 4,
  background: 'white' as Background,
  parts: { musicxml: true, midi: true, svg: true, full: true },
  pdf: 'view' as PdfWhat,
};

export function Choice<T extends string | number>({ legend, value, options, onChange }: { legend: string; value: T; options: { id: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="chips">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={String(o.id)} className={`chip${value === o.id ? ' is-on' : ''}${o.disabled ? ' is-disabled' : ''}`}>
          <input type="radio" checked={value === o.id} disabled={o.disabled} onChange={() => onChange(o.id)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className={`chip${checked ? ' is-on' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export default function ExportPanel({ onClose }: { onClose: () => void }) {
  const view = useEditor((s) => s.view);
  const range = useEditor((s) => s.range);
  const hasSelection = useEditor((s) => !!s.selection);
  const partName = useEditor((s) => (s.view === 'all' ? null : (s.score.parts.find((p) => p.id === s.view)?.name ?? null)));
  const instruments = useEditor((s) => s.score.parts.filter((_, i) => !isGroupEnd(s.score.parts, i)).length);

  const [format, setFormat] = useState<Format>(last.format);
  const [compressed, setCompressed] = useState(last.compressed);
  const [scope, setScope] = useState<ExportScope>(view === 'all' ? 'score' : last.scope);
  const [audio, setAudio] = useState<AudioFormat>(last.audio);
  const [mp3Kbps, setMp3Kbps] = useState(last.mp3Kbps);
  const [opusKbps, setOpusKbps] = useState(last.opusKbps);
  const [what, setWhat] = useState<GraphicsWhat>(range ? 'passage' : last.what);
  const [image, setImage] = useState(last.image);
  const [scale, setScale] = useState(last.scale);
  const [background, setBackground] = useState<Background>(last.background);
  const [parts, setParts] = useState(last.parts);
  // PDF: "score" is only a choice of its own while a part is shown.
  const [pdf, setPdf] = useState<PdfWhat>(last.pdf === 'score' && view === 'all' ? 'view' : last.pdf);
  const pageSize = useEditor((s) => PAGE_SIZES[s.page.pageSize].label);
  const [mp3, setMp3] = useState<boolean | null>(null);
  const opus = !!opusMime();

  useEffect(() => {
    let live = true;
    void mp3Available().then((ok) => live && setMp3(ok));
    return () => {
      live = false;
    };
  }, []);

  // Keep the choices for next time.
  Object.assign(last, { format, compressed, scope, audio, mp3Kbps, opusKbps, what: what === 'passage' && !range ? last.what : what, image, scale, background, parts, pdf });

  const audioOk = audio === 'wav' || (audio === 'mp3' ? mp3 === true : opus);
  const passageOk = !!range || hasSelection;
  const graphicsOk = what !== 'passage' || passageOk;
  const pdfOk = (pdf !== 'parts-zip' && pdf !== 'parts-one') || instruments > 0;
  const partsOk = (parts.musicxml || parts.midi || parts.svg) && (instruments > 0 || parts.full);

  function run() {
    onClose();
    switch (format) {
      case 'musicxml':
        return exportMusicXmlAs({ compressed, scope });
      case 'midi':
        return exportMidiAs({ scope });
      case 'audio':
        return void exportAudioAs({ format: audio, kbps: audio === 'mp3' ? mp3Kbps : opusKbps });
      case 'graphics':
        return void exportGraphics({ what, format: image, scale, background: image === 'jpg' ? 'white' : background });
      case 'pdf':
        return void exportPdf({ what: pdf });
      case 'parts':
        return void exportPartsZip(parts);
      case 'native':
        return void exportNative();
    }
  }

  const scopeChoice = partName && (
    <Choice
      legend="What to export"
      value={scope}
      onChange={setScope}
      options={[
        { id: 'score', label: 'Full score' },
        { id: 'view', label: `${partName} part` },
      ]}
    />
  );

  return (
    <Modal title="Export" onClose={onClose}>
      <form
        className="form export-form"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <Choice legend="Format" value={format} onChange={setFormat} options={FORMATS} />

        {format === 'musicxml' && (
          <>
            {scopeChoice}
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

        {format === 'midi' && (
          <>
            {scopeChoice}
            <p className="setup-note">For sequencers and DAWs: notes, tempo and pedalling, one track per staff.</p>
          </>
        )}

        {format === 'audio' && (
          <>
            <Choice
              legend="Audio format"
              value={audio}
              onChange={setAudio}
              options={[
                { id: 'wav', label: 'WAV' },
                { id: 'mp3', label: 'MP3', disabled: mp3 === false },
                { id: 'webm', label: 'WebM (Opus)', disabled: !opus },
              ]}
            />
            {audio !== 'wav' && (
              <label className="labelled export-bitrate">
                <span>Quality</span>
                <select
                  className="field"
                  value={audio === 'mp3' ? mp3Kbps : opusKbps}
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
                ? 'Uncompressed, best quality, large files. The whole score, with the playback instruments.'
                : audio === 'mp3'
                  ? 'Smaller files that play everywhere.'
                  : 'Small files for browsers and most players. Recording takes as long as the music.'}
              {mp3 === false && ' MP3 is not available in this copy of the app.'}
            </p>
          </>
        )}

        {format === 'graphics' && (
          <>
            <Choice
              legend="What to export"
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
            <Choice
              legend="What to export"
              value={pdf}
              onChange={setPdf}
              options={[
                { id: 'view', label: partName ? `${partName} part` : 'Full score' },
                ...(partName ? [{ id: 'score' as const, label: 'Full score' }] : []),
                { id: 'parts-one', label: 'All parts in one PDF', disabled: instruments === 0 },
                { id: 'parts-zip', label: 'Each part as a PDF (zip)', disabled: instruments === 0 },
              ]}
            />
            <p className="setup-note">
              {pdf === 'parts-one'
                ? 'One file with a bookmark for each instrument. '
                : pdf === 'parts-zip'
                  ? 'One PDF per instrument, named “Title - Instrument”, in a zip file. '
                  : ''}
              Sharp at any size, fonts included. {pageSize} pages, laid out as {pdf === 'view' && partName ? 'this part' : pdf === 'view' || pdf === 'score' ? 'the score' : 'each part'} prints.
            </p>
          </>
        )}

        {format === 'parts' && (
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
            <p className="setup-note">
              One zip file. Each part uses its own layout; files are named “Title - Instrument”. For PDFs of the parts, choose PDF above.
            </p>
          </>
        )}

        {format === 'native' && <p className="setup-note">A copy of the score that Cadenza opens again, with everything kept. Your scores are also kept in this browser as you work.</p>}

        {format === 'parts' && !partsOk && <p className="form-error">Choose at least one kind of file.</p>}
        <div className="row end">
          {format === 'graphics' && what !== 'all' && canCopyImage() && (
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
          <button type="submit" className="btn btn-primary" disabled={(format === 'audio' && !audioOk) || (format === 'graphics' && !graphicsOk) || (format === 'parts' && !partsOk) || (format === 'pdf' && !pdfOk)}>
            {format === 'native' ? 'Save a copy' : 'Export'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
