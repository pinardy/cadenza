import { deflateSync, strToU8 } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleScore } from '../src/model/example';
import { newScore } from '../src/model/score';
import {
  hasScoreLink,
  linkSize,
  readScoreLink,
  scoreFragment,
  scoreLink,
  SHARE_LINK_MAX_LENGTH,
  SHARE_LINK_MAX_SCORE_BYTES,
  SHARE_LINK_VERSION,
  SHARE_LINK_WARN_LENGTH,
  ShareLinkError,
} from '../src/io/shareLink';
import { openLinked, watchLaunches } from '../src/state/launch';
import { store } from '../src/state/store';

const PAGE = 'https://pinardy.github.io/cadenza/';

/** A fragment holding any text, packed as the app packs a score. */
function packBytes(bytes: Uint8Array): string {
  const packed = deflateSync(bytes, { level: 9 });
  let binary = '';
  for (let i = 0; i < packed.length; i += 0x8000) binary += String.fromCharCode(...packed.subarray(i, i + 0x8000));
  return `#score=${SHARE_LINK_VERSION}.${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}
const pack = (text: string) => packBytes(strToU8(text));

function reason(link: string): string {
  try {
    readScoreLink(link);
  } catch (err) {
    expect(err).toBeInstanceOf(ShareLinkError);
    expect((err as Error).message).not.toMatch(/undefined|\[object/);
    return (err as ShareLinkError).reason;
  }
  return 'opened';
}

describe('a score in a link', () => {
  it('round-trips the whole score, from the fragment or the whole link', () => {
    const score = exampleScore();
    const link = scoreLink(score, PAGE);
    expect(link.url.startsWith(`${PAGE}#score=${SHARE_LINK_VERSION}.`)).toBe(true);
    expect(link.url.slice(PAGE.length)).toMatch(/^#score=1\.[A-Za-z0-9_-]+$/);
    expect(link.length).toBe(link.url.length);
    expect(readScoreLink(link.url)).toEqual(score);
    expect(readScoreLink(new URL(link.url).hash)).toEqual(score);
    expect(readScoreLink(scoreFragment(score))).toEqual(score);
    // Beside other things in the fragment.
    expect(readScoreLink(`#bar=3&${scoreFragment(score)}`)).toEqual(score);
  });

  it('keeps text outside ASCII', () => {
    const score = { ...newScore({ title: 'Früh — 春 🎻' }), composer: 'Dvořák' };
    expect(readScoreLink(scoreLink(score, PAGE).url)).toEqual(score);
  });

  it('is much shorter than the score file', () => {
    const score = exampleScore();
    expect(scoreLink(score, PAGE).length).toBeLessThan(JSON.stringify(score).length / 3);
  });

  it('keeps the app’s path and drops its query and old fragment', () => {
    const score = newScore({});
    const fragment = scoreFragment(score);
    expect(scoreLink(score, 'https://example.org/apps/cadenza/?shared=1#score=1.old').url).toBe(`https://example.org/apps/cadenza/#${fragment}`);
    expect(scoreLink(score, 'http://localhost:4173/index.html').url).toBe(`http://localhost:4173/index.html#${fragment}`);
  });

  it('knows a score link from other fragments', () => {
    expect(hasScoreLink('#score=1.abc')).toBe(true);
    expect(hasScoreLink(`${PAGE}#x=1&score=1.abc`)).toBe(true);
    expect(hasScoreLink('')).toBe(false);
    expect(hasScoreLink('#scores=1')).toBe(false);
    expect(hasScoreLink('#highscore=1.abc')).toBe(false);
  });

  it('grades a link by its length', () => {
    expect(linkSize(SHARE_LINK_WARN_LENGTH)).toBe('ok');
    expect(linkSize(SHARE_LINK_WARN_LENGTH + 1)).toBe('long');
    expect(linkSize(SHARE_LINK_MAX_LENGTH)).toBe('long');
    expect(linkSize(SHARE_LINK_MAX_LENGTH + 1)).toBe('tooLong');
    expect(scoreLink(newScore({}), PAGE).size).toBe('ok');
    // A long title that does not pack well: the link is marked, never cut.
    let seed = 1;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
    const noise = (n: number) => Array.from({ length: n }, () => String.fromCharCode(48 + (next() % 64))).join('');
    const long = scoreLink({ ...newScore({}), title: noise(40_000) }, PAGE);
    expect(long.size).toBe('long');
    expect(readScoreLink(long.url).title).toHaveLength(40_000);
    expect(scoreLink({ ...newScore({}), title: noise(400_000) }, PAGE).size).toBe('tooLong');
  });

  it('turns down a link in a format it does not know', () => {
    const data = scoreFragment(newScore({})).slice('score=1.'.length);
    expect(reason(`#score=2.${data}`)).toBe('version');
    expect(() => readScoreLink(`#score=2.${data}`)).toThrow(/newer version/);
    expect(reason(`#score=${data}`)).toBe('damaged');
    expect(reason(`#score=v1.${data}`)).toBe('damaged');
    expect(reason(`#score=.${data}`)).toBe('damaged');
  });

  it('says a damaged or cut link is damaged, and never throws anything else', () => {
    const url = scoreLink(exampleScore(), PAGE).url;
    const data = url.slice(url.indexOf('.', url.indexOf('#')) + 1);
    expect(reason('#score=')).toBe('damaged');
    expect(reason('#other=1')).toBe('damaged');
    expect(reason('#score=1.')).toBe('damaged');
    expect(reason('#score=1.!!!not base64!!!')).toBe('damaged');
    expect(reason('#score=1.AAAA')).toBe('damaged');
    expect(reason(`#score=1.${data.slice(0, data.length / 2)}`)).toBe('damaged');
    // Cut anywhere, or with a character changed: a message, or (rarely) a score that still checks out.
    for (let cut = 1; cut < data.length; cut += 37) expect(reason(`#score=1.${data.slice(0, cut)}`)).toBe('damaged');
    for (let at = 0; at < data.length; at += 53) {
      const changed = `${data.slice(0, at)}${data[at] === 'A' ? 'B' : 'A'}${data.slice(at + 1)}`;
      expect(['damaged', 'notAScore', 'opened']).toContain(reason(`#score=1.${changed}`));
    }
    // Packed well, but not text.
    expect(reason(packBytes(new Uint8Array([0xff, 0xfe, 0xfd])))).toBe('damaged');
  });

  it('checks the score like an opened file: untrusted input', () => {
    expect(reason(pack('not json'))).toBe('damaged');
    expect(reason(pack('{"version":1}'))).toBe('notAScore');
    expect(reason(pack('null'))).toBe('notAScore');
    expect(reason(pack('[]'))).toBe('notAScore');
    expect(reason(pack('{"__proto__":{"x":1},"version":1,"parts":[],"bars":[]}'))).toBe('notAScore');
    const broken = { ...newScore({}), bars: [] };
    expect(reason(pack(JSON.stringify(broken)))).toBe('notAScore');
    expect(() => readScoreLink(pack('{"version":1}'))).toThrow(/does not hold a score Cadenza can open\. It is not a Cadenza score\./);
  });

  it('stops unpacking a link made to exhaust memory', () => {
    // Zeros pack about a thousand to one: a short link, far more than a score could be.
    const link = packBytes(new Uint8Array(SHARE_LINK_MAX_SCORE_BYTES + 1024));
    expect(link.length).toBeLessThan(SHARE_LINK_MAX_LENGTH);
    expect(reason(link)).toBe('tooBig');
    expect(reason(`#score=1.${'A'.repeat(SHARE_LINK_MAX_LENGTH + 4)}`)).toBe('tooBig');
  });
});

describe('opening the app with a score link', () => {
  function fakeWindow(href: string) {
    const listeners: Record<string, () => void> = {};
    const win = {
      location: { href, hash: new URL(href).hash },
      history: {
        state: null,
        replaceState: vi.fn((_state: unknown, _title: string, path: string) => {
          win.location.href = new URL(path, win.location.href).href;
          win.location.hash = new URL(win.location.href).hash;
        }),
      },
      addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
    };
    const go = (hash: string) => {
      win.location.href = `${win.location.href.replace(/#.*$/, '')}${hash}`;
      win.location.hash = hash;
      listeners.hashchange?.();
    };
    return { win: win as unknown as Window, go, replaced: win.history.replaceState };
  }

  beforeEach(() => store.set({ score: newScore({ title: 'Mine' }), notice: null, past: [], future: [] }));

  it('opens the score, keeps the one that was open, and takes the fragment off the address', async () => {
    const link = scoreLink(exampleScore(), `${PAGE}?x=1`);
    const { win, replaced } = fakeWindow(`${PAGE}?x=1#${link.url.split('#')[1]}`);
    await openLinked(Promise.resolve(), win);
    expect(store.get().score.title).toBe('Ode to Joy');
    expect(store.get().notice).toMatchObject({ kind: 'info', text: expect.stringContaining('“Ode to Joy” from a link') });
    // With no library (as here) the score that was open is one undo away; with one, it stays in the library.
    expect(store.get().past.at(-1)?.score.title).toBe('Mine');
    expect(replaced).toHaveBeenCalledWith(null, '', '/cadenza/?x=1');
    expect(win.location.hash).toBe('');
  });

  it('a damaged link says so, changes nothing, and is still taken off the address', async () => {
    const { win, replaced } = fakeWindow(`${PAGE}#score=1.AAAA`);
    await openLinked(Promise.reject(new Error('no library')), win);
    expect(store.get().score.title).toBe('Mine');
    expect(store.get().notice).toMatchObject({ kind: 'error', text: expect.stringMatching(/damaged or was cut short/) });
    expect(replaced).toHaveBeenCalledWith(null, '', '/cadenza/');
  });

  it('leaves other fragments alone', async () => {
    const { win, replaced } = fakeWindow(`${PAGE}#top`);
    await openLinked(Promise.resolve(), win);
    expect(replaced).not.toHaveBeenCalled();
    expect(store.get().score.title).toBe('Mine');
  });

  it('opens a link followed while the app is open', async () => {
    const { win, go } = fakeWindow(PAGE);
    watchLaunches(Promise.resolve(), win);
    await Promise.resolve();
    expect(store.get().score.title).toBe('Mine');
    go(`#${scoreFragment(exampleScore())}`);
    await vi.waitFor(() => expect(store.get().score.title).toBe('Ode to Joy'));
    expect(win.location.hash).toBe('');
  });
});
