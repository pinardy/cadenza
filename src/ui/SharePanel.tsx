import { useEffect, useState } from 'react';
import { canShareFile, shareOrDownload } from '../io/share';
import { notify } from '../state/commands/shared';
import { mp3Available, shareFile, type ExportFile, type ShareKind } from '../state/exportCommands';
import { useEditor } from '../state/store';
import { Choice } from './ExportPanel';
import { Modal } from './Modal';

/**
 * Share: pick a kind of file; it is made straight away, and Share hands it to the system share sheet.
 * The browser opens that sheet only within a click, so the file is ready before the button is: MP3
 * takes a while, with its progress on the button. Where this browser cannot share a kind of file
 * (Chrome: MusicXML and MIDI), the button downloads it instead and says so.
 */
const KINDS: { id: ShareKind; label: string; probe: [name: string, mime: string] }[] = [
  { id: 'pdf', label: 'PDF', probe: ['score.pdf', 'application/pdf'] },
  { id: 'musicxml', label: 'MusicXML', probe: ['score.musicxml', 'application/vnd.recordare.musicxml+xml'] },
  { id: 'midi', label: 'MIDI', probe: ['score.mid', 'audio/midi'] },
  { id: 'mp3', label: 'MP3 audio', probe: ['score.mp3', 'audio/mpeg'] },
];

/** The last choice, kept while the app is open. */
let lastKind: ShareKind = 'pdf';

interface Made {
  kind: ShareKind;
  progress: number;
  file?: ExportFile;
  error?: string;
}

export default function SharePanel({ onClose }: { onClose: () => void }) {
  const title = useEditor((s) => s.score.title);
  const partName = useEditor((s) => (s.view === 'all' ? null : (s.score.parts.find((p) => p.id === s.view)?.name ?? null)));
  const [kind, setKind] = useState<ShareKind>(lastKind);
  const [mp3, setMp3] = useState<boolean | null>(null);
  const [made, setMade] = useState<Made>({ kind, progress: 0 });
  // Until the chosen file is made, it is being made.
  const current: Made = made.kind === kind ? made : { kind, progress: 0 };
  const info = KINDS.find((k) => k.id === kind) ?? KINDS[0];
  const shareable = canShareFile(...info.probe);

  useEffect(() => {
    let live = true;
    void mp3Available().then((ok) => live && setMp3(ok));
    return () => {
      live = false;
    };
  }, []);

  // Make the chosen file now, so Share can open the share sheet straight from the click.
  useEffect(() => {
    lastKind = kind;
    const abort = new AbortController();
    const live = () => !abort.signal.aborted;
    shareFile(kind, { signal: abort.signal, onProgress: (progress) => live() && setMade({ kind, progress }) })
      .then((file) => live() && setMade({ kind, progress: 1, file }))
      .catch((err: unknown) => live() && setMade({ kind, progress: 0, error: err instanceof Error ? err.message : 'The file could not be made.' }));
    return () => abort.abort();
  }, [kind]);

  function share(file: ExportFile) {
    onClose();
    // Nothing is awaited before the share sheet opens (it needs the click).
    void shareOrDownload(file, title || undefined).then((result) => {
      if (result !== 'downloaded') return;
      notify(shareable ? 'The file could not be shared, so it was downloaded instead.' : `This browser cannot share ${info.label} files, so it was downloaded instead.`);
    });
  }

  const what = partName ? `The ${partName} part` : 'The score';
  const note = {
    pdf: `${what} as it prints.`,
    musicxml: `${what}, for Sibelius, Finale, Dorico, MuseScore and most other notation apps.`,
    midi: `${what}, for sequencers and DAWs.`,
    mp3: 'The whole score, played with the playback instruments. It takes a moment to make.',
  }[kind];

  return (
    <Modal title="Share" onClose={onClose}>
      <form
        className="form export-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (current.file) share(current.file);
        }}
      >
        <Choice legend="What to share" value={kind} onChange={setKind} options={KINDS.map((k) => ({ id: k.id, label: k.label, disabled: k.id === 'mp3' && mp3 === false }))} />
        <p className="setup-note">
          {note}
          {!shareable && ` This browser cannot share ${info.label} files: it will be downloaded instead.`}
        </p>
        {current.error && <p className="form-error">{current.error}</p>}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!current.file}>
            {current.file || current.error ? (shareable ? 'Share' : 'Download') : `Preparing…${kind === 'mp3' ? ` ${Math.floor(current.progress * 100)}%` : ''}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
