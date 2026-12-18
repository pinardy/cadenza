import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './icons';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 'sheet' slides in from the side (bottom on phones); 'dialog' is centred. */
  kind?: 'dialog' | 'sheet';
}

export function Modal({ title, onClose, children, kind = 'dialog' }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    // Where focus was before opening (often a menu item that has gone since): it goes back on closing.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (el && !el.open) el.showModal();
    return () => restoreFocus(opener);
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal modal-${kind}`}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-body">
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="tool" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/**
 * After a dialog closes (by Esc, the close button or a click outside), put focus back where it
 * was, or on the score when that element is gone: never leave keyboard and screen-reader users on
 * the page's body.
 */
export function restoreFocus(opener: HTMLElement | null): void {
  // Wait for React to remove the dialog, and for any other dialog opened instead of it.
  queueMicrotask(() => {
    if (document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const target = opener?.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>('.sheet-inner');
    target?.focus({ preventScroll: true });
  });
}
