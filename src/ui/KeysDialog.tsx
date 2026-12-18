import { useEffect, useState } from 'react';
import { embedded } from '../env';
import { download, pickFile } from '../io/files';
import {
  COMMAND_BY_ID,
  COMMANDS,
  GROUPS,
  assignBinding,
  bindingFromEvent,
  findConflict,
  formatBinding,
  readShortcutsFile,
  removeBinding,
  reservedReason,
  resetCommand,
  sequence,
  sequenceProblem,
  type Binding,
  type Resolution,
  type ShortcutImport,
} from './keymap';
import { keymap, labelOptions, shortcutsFileText, useBindings, useHasKeyboard } from './keymapStore';
import { Modal } from './Modal';

type Mode = 'change' | 'add';

interface Capture {
  id: string;
  mode: Mode;
  /** Two-key sequences: the first press, waiting for a second (or Done). */
  first?: Binding;
}

interface Pending extends Capture {
  binding: Binding;
  /** The command that has the key now. */
  other: string;
}

const label = (id: string) => COMMAND_BY_ID.get(id)?.label ?? id;
/** A short name for a command in a sentence: the label up to its first ':' or ';'. */
const shortName = (id: string) => label(id).split(/[:;.(]/)[0].trim();

/** Give `id` the key, replacing its keys (change) or adding to them (add). */
function apply({ id, mode, binding }: Capture & { binding: Binding }, resolution: Resolution): void {
  const overrides = keymap.overrides();
  const current = keymap.bindings()[id] ?? [];
  if (mode === 'add') {
    keymap.set(assignBinding(overrides, id, binding, current.length, resolution));
    return;
  }
  // Change: the new key becomes the command's only key; a swap hands its first key to the other command.
  let next = assignBinding(overrides, id, binding, 0, resolution);
  for (let i = current.length - 1; i >= 1; i--) next = removeBinding(next, id, i);
  keymap.set(next);
}

/** Every shortcut, by group, with Change, Add and Reset. Read-only on a touch screen with no keyboard. */
export function KeysDialog({ onClose }: { onClose: () => void }) {
  const bindings = useBindings();
  const overrides = keymap.overrides();
  const hasKeyboard = useHasKeyboard();
  const [capture, setCapture] = useState<Capture | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  /** Take the recorded key (or sequence): ask when another command has it; refuse when it breaks the sequence rule. */
  const finish = (cap: Capture, b: Binding) => {
    const problem = sequenceProblem(keymap.bindings(), b, cap.mode === 'change' ? cap.id : undefined, labelOptions);
    if (problem) {
      setCapture({ id: cap.id, mode: cap.mode });
      setMessage(problem);
      return;
    }
    setCapture(null);
    setMessage(null);
    const other = findConflict(keymap.bindings(), b, cap.id);
    if (other) setPending({ id: cap.id, mode: cap.mode, binding: b, other });
    else apply({ id: cap.id, mode: cap.mode, binding: b }, 'replace');
  };

  useEffect(() => {
    if (!capture) return;
    function onKey(e: KeyboardEvent) {
      // The key being recorded goes nowhere else: not to the score, not to the dialog.
      e.preventDefault();
      e.stopPropagation();
      if (!capture) return;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      if (e.key === 'Escape' && plain) {
        setCapture(null);
        setMessage(null);
        return;
      }
      // Enter after the first key: Done.
      if (capture.first && e.key === 'Enter' && plain) {
        finish(capture, capture.first);
        return;
      }
      const b = bindingFromEvent(e);
      if (!b) return; // a modifier on its own: wait for the key
      const reserved = reservedReason(b, labelOptions);
      if (reserved) {
        setMessage(reserved);
        return;
      }
      setMessage(null);
      // Up to two key combinations: the second one finishes a sequence.
      if (capture.first) finish(capture, sequence(capture.first, b));
      else setCapture({ ...capture, first: b });
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capture]);

  // --- Sharing shortcut sets as a file ---
  const [incoming, setIncoming] = useState<ShortcutImport | null>(null);
  const [shareNote, setShareNote] = useState<{ text: string; error?: boolean } | null>(null);
  const exportKeys = () => {
    download('Cadenza shortcuts.cadenza-keys.json', shortcutsFileText(), 'application/json');
    setShareNote({ text: 'Saved your shortcuts as a file. Import it in Cadenza on another device or browser.' });
  };
  const importKeys = async () => {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    try {
      setIncoming(readShortcutsFile(await file.text(), keymap.overrides(), labelOptions));
      setShareNote(null);
    } catch (err) {
      setIncoming(null);
      setShareNote({ text: err instanceof Error ? err.message : 'This file could not be read.', error: true });
    }
  };

  const start = (id: string, mode: Mode) => {
    setPending(null);
    setMessage(null);
    setCapture({ id, mode });
  };

  const changed = Object.keys(overrides).filter((id) => COMMAND_BY_ID.has(id)).length > 0;
  const swapKey = pending && pending.mode === 'change' ? bindings[pending.id]?.[0] : undefined;

  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <p className="setup-note">
        {hasKeyboard
          ? 'Choose Change, then press the keys you want: one combination, or two in a row for a sequence (Ctrl + J then T), then Done or Enter. Your shortcuts are kept in this browser; export them to use them elsewhere.'
          : 'Connect a keyboard to change these. Press any key on it to start.'}
      </p>
      <div className="row wrap end keys-reset-all">
        {!embedded && (
          <button type="button" className="btn" onClick={exportKeys}>
            Export shortcuts
          </button>
        )}
        <button type="button" className="btn" onClick={() => void importKeys()}>
          Import shortcuts
        </button>
        {hasKeyboard && changed && (
          <button type="button" className="btn" onClick={() => keymap.set({})}>
            Reset all
          </button>
        )}
      </div>
      {shareNote && (
        <p className={shareNote.error ? 'form-error' : 'setup-note'} role={shareNote.error ? 'alert' : 'status'}>
          {shareNote.text}
        </p>
      )}
      {incoming && (
        <div className="keys-import" role="alert">
          <p>
            {incoming.changes.length
              ? `This file (from Cadenza ${incoming.app}) changes ${incoming.changes.length} shortcut${incoming.changes.length === 1 ? '' : 's'}. Your own changes are replaced by the file's.`
              : 'This file has the same shortcuts as yours.'}
          </p>
          {incoming.changes.length > 0 && (
            <ul className="keys-import-list">
              {incoming.changes.map((c) => (
                <li key={c.id}>
                  <span className="keys-label">{shortName(c.id)}</span>
                  <span className="keys-import-diff">
                    <s>{c.before}</s> → <strong>{c.after}</strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {incoming.notes.map((n) => (
            <p key={n} className="setup-note">
              {n}
            </p>
          ))}
          <div className="row wrap">
            {incoming.changes.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  keymap.set(incoming.overrides);
                  setShareNote({ text: `Imported ${incoming.changes.length} shortcut${incoming.changes.length === 1 ? '' : 's'}.` });
                  setIncoming(null);
                }}
              >
                Use these shortcuts
              </button>
            )}
            <button type="button" className="btn" onClick={() => setIncoming(null)}>
              {incoming.changes.length ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      )}
      {GROUPS.map((group) => {
        const cmds = COMMANDS.filter((c) => c.group === group);
        if (!cmds.length) return null;
        return (
          <section key={group} className="keys-group" aria-label={group}>
            <h3 className="help-head">{group}</h3>
            <ul className="keys-list">
              {cmds.map((c) => {
                const list = bindings[c.id] ?? [];
                const listening = capture?.id === c.id;
                const asking = pending?.id === c.id;
                return (
                  <li key={c.id} className={`keys-row${listening ? ' is-listening' : ''}`}>
                    <span className="keys-label">{c.label}</span>
                    <span className="keys-bindings">
                      {listening ? (
                        <span className="keys-listen" role="status">
                          {capture.first
                            ? `${formatBinding(capture.first, labelOptions)} … press a second key for a sequence, or Done`
                            : capture.mode === 'add'
                              ? 'Press up to two key combinations…'
                              : 'Press up to two key combinations, then Done…'}
                        </span>
                      ) : list.length ? (
                        list.map((b, i) => (
                          <kbd key={i} className="keys-kbd">
                            {formatBinding(b, labelOptions)}
                            {hasKeyboard && (
                              <button
                                type="button"
                                className="keys-remove"
                                aria-label={`Remove ${formatBinding(b, labelOptions)} from ${shortName(c.id)}`}
                                onClick={() => keymap.set(removeBinding(keymap.overrides(), c.id, i))}
                              >
                                ×
                              </button>
                            )}
                          </kbd>
                        ))
                      ) : (
                        <span className="keys-none">Not set</span>
                      )}
                    </span>
                    {hasKeyboard && (
                      <span className="keys-actions">
                        {listening ? (
                          <>
                            {capture.first && (
                              <button type="button" className="btn btn-primary keys-done" onClick={() => capture.first && finish(capture, capture.first)}>
                                Done
                              </button>
                            )}
                            <button type="button" className="link" onClick={() => setCapture(null)}>
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button type="button" className="link" onClick={() => start(c.id, 'change')} aria-label={`Change the shortcut for ${shortName(c.id)}`}>
                              Change
                            </button>
                            {list.length > 0 && (
                              <button type="button" className="link" onClick={() => start(c.id, 'add')} aria-label={`Add another shortcut for ${shortName(c.id)}`}>
                                Add
                              </button>
                            )}
                            {c.id in overrides && (
                              <button
                                type="button"
                                className="link"
                                onClick={() => keymap.set(resetCommand(keymap.overrides(), c.id))}
                                aria-label={`Reset ${shortName(c.id)} to its default`}
                              >
                                Reset to default
                              </button>
                            )}
                          </>
                        )}
                      </span>
                    )}
                    {listening && message && (
                      <p className="form-error keys-message" role="alert">
                        {message}
                      </p>
                    )}
                    {asking && pending && (
                      <div className="keys-conflict" role="alert">
                        <p>
                          {formatBinding(pending.binding, labelOptions)} is already used by “{shortName(pending.other)}”.{' '}
                          {swapKey ? `Replace it, or swap so that one gets ${formatBinding(swapKey, labelOptions)}?` : 'Replace it?'}
                        </p>
                        <div className="row wrap">
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => {
                              apply(pending, 'replace');
                              setPending(null);
                            }}
                          >
                            Replace
                          </button>
                          {swapKey && (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                apply(pending, 'swap');
                                setPending(null);
                              }}
                            >
                              Swap
                            </button>
                          )}
                          <button type="button" className="btn" onClick={() => setPending(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </Modal>
  );
}
