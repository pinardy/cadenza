import { KEYPAD_SIZE_LABELS, THEME_LABELS, setAppearance, useAppearance, type KeypadSize, type ThemeChoice } from '../state/appearance';

/** Setup → View: the theme and the keypad size (kept in this browser, not in the score). */
export function AppearanceControls() {
  const { theme, keypad } = useAppearance();
  return (
    <div className="form-grid">
      <label className="labelled">
        <span>Theme</span>
        <select className="field" value={theme} onChange={(e) => setAppearance({ theme: e.target.value as ThemeChoice })}>
          {(Object.keys(THEME_LABELS) as ThemeChoice[]).map((t) => (
            <option key={t} value={t}>
              {THEME_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="labelled">
        <span>Keypad size</span>
        <select className="field" value={keypad} onChange={(e) => setAppearance({ keypad: e.target.value as KeypadSize })}>
          {(Object.keys(KEYPAD_SIZE_LABELS) as KeypadSize[]).map((k) => (
            <option key={k} value={k}>
              {KEYPAD_SIZE_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
