import { useEffect, useState, useSyncExternalStore } from 'react';
import { instrumentById } from '../model/instruments';
import { isGroupEnd } from '../model/score';
import { realParts } from '../model/staves';
import type { Score } from '../model/types';
import { packFor, type PackStatus } from '../audio/samples';
import { bank, manifest, packsForScore, refreshCached, setSoundMode, soundMode, subscribeSoundMode } from '../audio/sounds';

/** Re-render on any change to the bank or the setting. */
let version = 0;
const bump = () => version++;
function subscribe(fn: () => void): () => void {
  const a = bank.subscribe(() => {
    bump();
    fn();
  });
  const b = subscribeSoundMode(() => {
    bump();
    fn();
  });
  return () => {
    a();
    b();
  };
}

function mb(bytes: number): string {
  return `${(bytes / 1e6).toFixed(bytes < 1e6 ? 2 : 1)} MB`;
}

/** What to say about a pack, e.g. "ready" or "1.2 MB, downloads when you play". */
export function packText(st: PackStatus): string {
  switch (st.state) {
    case 'ready':
      return 'ready';
    case 'downloading':
      return `downloading ${st.total ? Math.round((100 * st.loaded) / st.total) : 0}%`;
    case 'failed':
      return 'could not download, using the built-in synth';
    default:
      return st.cached ? 'ready' : `${mb(st.total)}, downloads when you play`;
  }
}

/** Practice sheet: sampled sounds or the built-in synth, what this score needs, and offline download. */
export function SoundsSection({ score }: { score: Score }) {
  useSyncExternalStore(subscribe, () => version);
  const [all, setAll] = useState<{ loaded: number; total: number; running: boolean } | null>(null);
  useEffect(() => {
    void refreshCached();
  }, []);
  if (!manifest.packs.length) return null;

  const mode = soundMode();
  // Staves: ossias are not instruments.
  const parts = realParts(score.parts).filter((_, i, all) => !isGroupEnd(all, i));
  // One line per instrument; strings also list their pizzicato sounds.
  const rows: { key: string; label: string; status: PackStatus | null }[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const inst = instrumentById(part.instrument);
    const id = packFor(part.instrument);
    const key = id ?? `synth:${inst.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ key, label: id ? (bank.pack(id)?.label ?? inst.name) : inst.name, status: id && bank.has(id) ? bank.statusOf(id) : null });
  }
  const pizz = packsForScore(score).filter((id) => !rows.some((r) => r.key === id));
  for (const id of pizz) rows.push({ key: id, label: bank.pack(id)?.label ?? id, status: bank.statusOf(id) });

  const ids = manifest.packs.map((p) => p.id);
  const totalBytes = ids.reduce((sum, id) => sum + bank.size(id), 0);
  const allDone = ids.every((id) => bank.statusOf(id).cached || bank.isReady(id));

  const downloadAll = async () => {
    setAll({ loaded: 0, total: totalBytes, running: true });
    await bank.downloadAll(ids, (loaded, total) => setAll({ loaded, total, running: true }));
    setAll((a) => (a ? { ...a, running: false } : a));
  };
  const pct = all && all.total ? Math.round((100 * all.loaded) / all.total) : 0;
  const failed = ids.some((id) => bank.statusOf(id).state === 'failed');

  return (
    <section className="setup-section sounds-section">
      <h3>Sounds</h3>
      <div className="chips" role="radiogroup" aria-label="Sound">
        <label className={`chip${mode === 'sampled' ? ' is-on' : ''}`}>
          <input type="radio" name="sound-mode" checked={mode === 'sampled'} onChange={() => setSoundMode('sampled')} />
          Sampled
        </label>
        <label className={`chip${mode === 'synth' ? ' is-on' : ''}`}>
          <input type="radio" name="sound-mode" checked={mode === 'synth'} onChange={() => setSoundMode('synth')} />
          Built-in synth
        </label>
      </div>
      <p className="setup-note">
        {mode === 'sampled'
          ? 'Recorded instruments. Each one downloads once, then works offline. Until it arrives, the built-in synth plays.'
          : 'Small and instant, with nothing to download.'}
      </p>
      {mode === 'sampled' && (
        <>
          <ul className="sound-list" aria-label="Sounds for this score">
            {rows.map((r) => (
              <li key={r.key} className={`sound-row is-${r.status?.state ?? 'synth'}${r.status?.cached ? ' is-cached' : ''}`}>
                <span className="sound-name">{r.label}</span>
                <span className="sound-state">{r.status ? packText(r.status) : 'built-in synth'}</span>
              </li>
            ))}
          </ul>
          {allDone && !all?.running ? (
            <p className="setup-note">All sounds are downloaded and work offline.</p>
          ) : (
            <div className="sound-all">
              <button type="button" className="btn" disabled={!!all?.running} onClick={() => void downloadAll()}>
                {all?.running ? `Downloading ${pct}%` : `Download all sounds for offline use (${mb(totalBytes)})`}
              </button>
              {all?.running && <progress max={100} value={pct} aria-label="Download progress" />}
              {failed && !all?.running && <p className="setup-note">Some sounds could not be downloaded. Check the connection and try again.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
