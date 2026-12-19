import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/io/files', () => ({ download: vi.fn() }));

import { download } from '../src/io/files';
import { canShareFile, canShareFiles, shareOrDownload } from '../src/io/share';
import { JPEG_QUALITY, svgToPng } from '../src/render/exportSvg';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(download).mockClear();
});

describe('JPEG pictures', () => {
  it('draws on white and asks the canvas for a JPEG', async () => {
    const fills: string[] = [];
    const ctx = {
      fillStyle: '',
      fillRect: vi.fn(function (this: { fillStyle: string }) {
        fills.push(this.fillStyle);
      }),
      drawImage: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/jpeg' })));
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: () => Promise.resolve() });
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => fn(0));
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

    // A transparent background is still white in a JPEG.
    const blob = await svgToPng('<svg/>', 10, 20, 'transparent', 'image/jpeg');
    expect(blob.type).toBe('image/jpeg');
    expect(fills).toEqual(['#fff']);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 10, 20);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', JPEG_QUALITY);

    // PNG keeps its transparency.
    fills.length = 0;
    await svgToPng('<svg/>', 10, 20, 'transparent');
    expect(fills).toEqual([]);
    expect(toBlob).toHaveBeenLastCalledWith(expect.any(Function), 'image/png', undefined);
  });
});

describe('Share', () => {
  const file = { name: 'Song.pdf', data: new Uint8Array([1]), mime: 'application/pdf' };

  /** A browser that shares PDFs only (as Chrome turns down MusicXML and MIDI). */
  function sharing(share: () => Promise<void>) {
    const spy = vi.fn(share);
    vi.stubGlobal('navigator', { share: spy, canShare: (d: ShareData) => !!d.files?.every((f) => f.type === 'application/pdf') });
    return spy;
  }

  it('is not offered where the browser cannot share files', async () => {
    vi.stubGlobal('navigator', {});
    expect(canShareFiles()).toBe(false);
    // Asked anyway: the file is downloaded.
    expect(await shareOrDownload(file)).toBe('downloaded');
    expect(download).toHaveBeenCalledWith('Song.pdf', file.data, 'application/pdf');
  });

  it('shares files the browser takes and downloads the others', async () => {
    const share = sharing(() => Promise.resolve());
    expect(canShareFiles()).toBe(true);
    expect(canShareFile('Song.mid', 'audio/midi')).toBe(false);

    expect(await shareOrDownload(file, 'Song')).toBe('shared');
    const sent = share.mock.calls[0] as unknown as [ShareData];
    expect(sent[0].files?.[0].name).toBe('Song.pdf');
    expect(sent[0].title).toBe('Song');
    expect(download).not.toHaveBeenCalled();

    expect(await shareOrDownload({ name: 'Song.mid', data: new Uint8Array([1]), mime: 'audio/midi' })).toBe('downloaded');
    expect(share).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the share sheet is closed, and keeps the file when sharing fails', async () => {
    sharing(() => Promise.reject(new DOMException('Share canceled', 'AbortError')));
    expect(await shareOrDownload(file)).toBe('cancelled');
    expect(download).not.toHaveBeenCalled();

    sharing(() => Promise.reject(new DOMException('No gesture', 'NotAllowedError')));
    expect(await shareOrDownload(file)).toBe('downloaded');
    expect(download).toHaveBeenCalledTimes(1);
  });
});
