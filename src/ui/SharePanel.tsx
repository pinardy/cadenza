import { useEffect, useMemo, useState } from 'react';
import { canShareFile, canShareLinks, copyText, shareLinkUrl, shareOrDownload } from '../io/share';
import { SHARE_LINK_MAX_LENGTH, scoreLink, type ShareLink } from '../io/shareLink';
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
 *
 * Link is the odd one out: no file, but a link that carries the whole score (src/io/shareLink.ts),
 * to copy or to hand to the share sheet. It shows how long the link is, warns when apps may cut it,
 * and past the limit offers no link at all.
 */
type Kind = ShareKind | 'link';

const KINDS: { id: ShareKind; label: string; probe: [name: string, mime: string] }[] = [
  { id: 'pdf', label: 'PDF', probe: ['score.pdf', 'application/pdf'] },
  { id: 'musicxml', label: 'MusicXML', probe: ['score.musicxml', 'application/vnd.recordare.musicxml+xml'] },
  { id: 'midi', label: 'MIDI', probe: ['score.mid', 'audio/midi'] },
  { id: 'mp3', label: 'MP3 audio', probe: ['score.mp3', 'audio/mpeg'] },
];

/** The last choice, kept while the app is open. */
let lastKind: Kind = 'pdf';

const count = (n: number) => n.toLocaleString('en');

interface Made {
  kind: ShareKind;
  progress: number;
  file?: ExportFile;
  error?: string;
}

export default function SharePanel({ onClose, first }: { onClose: () => void; first?: 'link' }) {
  const title = useEditor((s) => s.score.title);
  const partName = useEditor((s) => (s.view === 'all' ? null : (s.score.parts.find((p) => p.id === s.view)?.name ?? null)));
  const [chosen, setKind] = useState<Kind>(first ?? lastKind);
  const linking = chosen === 'link';
  // The file kind behind the form: while Link is chosen there is none (nothing is made).
  const kind: ShareKind = linking ? 'pdf' : chosen;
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
    lastKind = chosen;
    if (linking) return;
    const abort = new AbortController();
    const live = () => !abort.signal.aborted;
    shareFile(kind, { signal: abort.signal, onProgress: (progress) => live() && setMade({ kind, progress }) })
      .then((file) => live() && setMade({ kind, progress: 1, file }))
      .catch((err: unknown) => live() && setMade({ kind, progress: 0, error: err instanceof Error ? err.message : 'The file could not be made.' }));
    return () => abort.abort();
  }, [chosen, linking, kind]);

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

  const options: { id: Kind; label: string; disabled?: boolean }[] = [...KINDS.map((k) => ({ id: k.id, label: k.label, disabled: k.id === 'mp3' && mp3 === false })), { id: 'link', label: 'Link' }];
  const choice = <Choice legend="What to share" value={chosen} onChange={setKind} options={options} />;

  if (linking) {
    return (
      <Modal title="Share" onClose={onClose}>
        <LinkForm choice={choice} onClose={onClose} />
      </Modal>
    );
  }

  return (
    <Modal title="Share" onClose={onClose}>
      <form
        className="form export-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (current.file) share(current.file);
        }}
      >
        {choice}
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

/**
 * Link: the whole score in a link, to copy or share. The link is made as the form opens (it is quick),
 * so Copy and Share act straight from the click, as the clipboard and the share sheet need.
 */
function LinkForm({ choice, onClose }: { choice: React.ReactNode; onClose: () => void }) {
  const score = useEditor((s) => s.score);
  const link = useMemo<ShareLink | null>(() => {
    try {
      return scoreLink(score, window.location.href);
    } catch {
      return null;
    }
  }, [score]);
  const [failed, setFailed] = useState('');
  const usable = !!link && link.size !== 'tooLong';

  function copy() {
    if (!link || !usable) return;
    void copyText(link.url).then((ok) => {
      if (!ok) return setFailed('The link could not be copied. Select it in the box above and copy it yourself.');
      onClose();
      notify(`Link copied (${count(link.length)} characters). Whoever opens it gets a copy of the score.`);
    });
  }

  function send() {
    if (!link || !usable) return;
    void shareLinkUrl(link.url, score.title || undefined).then((result) => {
      if (result === 'shared') onClose();
      else if (result === 'failed') setFailed('The link could not be shared from here. Copy it instead.');
    });
  }

  return (
    <form
      className="form export-form"
      onSubmit={(e) => {
        e.preventDefault();
        copy();
      }}
    >
      {choice}
      <p className="setup-note">The whole score, packed into a link. Nothing is uploaded: the link itself holds the music, and whoever opens it gets a copy of their own in Cadenza.</p>
      {!link && <p className="form-error">The link could not be made. Save the score as a file and send that instead.</p>}
      {link && usable && (
        <>
          <input className="share-link-field" type="text" readOnly aria-label="Link to the score" value={link.url} onFocus={(e) => e.currentTarget.select()} />
          <p className="setup-note" role="status">
            The link is {count(link.length)} characters long.
          </p>
          {link.size === 'long' && (
            <p className="share-link-warning" role="note">
              <strong>This is a long link.</strong> Some apps cut long links short, and then it will not open. If that happens, save the score as a file (File → Save) and send the file.
            </p>
          )}
        </>
      )}
      {link && !usable && (
        <p className="form-error" role="alert">
          This score is too big for a link: it would be {count(link.length)} characters long, and the most is {count(SHARE_LINK_MAX_LENGTH)}. Save it as a file (File → Save) and send the file instead.
        </p>
      )}
      {failed && (
        <p className="form-error" role="alert">
          {failed}
        </p>
      )}
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        {canShareLinks() && (
          <button type="button" className="btn" disabled={!usable} onClick={send}>
            Share link
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={!usable}>
          Copy link
        </button>
      </div>
    </form>
  );
}
