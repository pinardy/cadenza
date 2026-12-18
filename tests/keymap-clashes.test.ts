import { describe, expect, it } from 'vitest';
import { COMMANDS, type Binding } from '../src/ui/keymap';

// Many branches add shortcuts on their own; this catches two commands landing on the same keys.

/** The physical key a binding names, whether it was written as `key` or as `code`. */
function physical(b: Binding): string {
  if (b.code) return b.code;
  const k = b.key ?? '';
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  return k;
}

function combo(b: Binding): string {
  const mods = [b.ctrl && 'Ctrl', b.alt && 'Alt', b.shift && 'Shift'].filter(Boolean).join('+');
  const first = `${mods}${mods ? '+' : ''}${physical(b)}`;
  return b.then ? `${first} ${combo(b.then)}` : first;
}

describe('default shortcuts', () => {
  it('give every combination to one command only', () => {
    const owners = new Map<string, string[]>();
    for (const cmd of COMMANDS) {
      for (const b of cmd.keys) {
        const id = combo(b);
        owners.set(id, [...(owners.get(id) ?? []), cmd.id]);
      }
    }
    const clashes = [...owners].filter(([, ids]) => new Set(ids).size > 1).map(([k, ids]) => `${k}: ${ids.join(', ')}`);
    expect(clashes).toEqual([]);
  });
});
