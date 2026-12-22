import { Modal } from './Modal';
import { useMenuCtx } from './MenuBar';
import { ACTIONS, runAction, type AppActions } from './menuModel';
import { NEWS } from './news';

/** Help → What's new: recent features, each with a button that opens it. */
export function NewsDialog({ app, onClose }: { app: AppActions; onClose: () => void }) {
  const ctx = useMenuCtx(app);
  return (
    <Modal title="What’s new" onClose={onClose}>
      <ul className="news-list">
        {NEWS.map((n) => {
          const action = n.action ? ACTIONS.get(n.action) : undefined;
          const why = action?.disabled?.(ctx) ?? null;
          const shown = action && !action.hidden?.(ctx) && !action.checked?.(ctx);
          return (
            <li key={n.title} className="news-item">
              <h3>{n.title}</h3>
              <p>{n.text}</p>
              {shown && (
                <button
                  type="button"
                  className="btn"
                  disabled={!!why}
                  title={why ?? undefined}
                  onClick={() => {
                    onClose();
                    runAction(action, ctx);
                  }}
                >
                  {n.button}
                </button>
              )}
              {shown && why && <p className="setup-note">{why}</p>}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
