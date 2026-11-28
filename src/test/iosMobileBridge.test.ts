/**
 * Round 13 — Capacitor iOS port bridge tests.
 *
 * ONLY the external native bridge is mocked (@capacitor/core, @capacitor/filesystem,
 * @capacitor/share, @capacitor/device). Everything else is the real application:
 * real downloadBlob, real logger singleton, real mobileLogger, real DoveErrorBoundary,
 * real AppState provider/store, real diagnostic export, real AppError codes.
 *
 * The filesystem mock keeps a tiny in-memory "disk" so the real read-then-write
 * append implementation is genuinely exercised (Capacitor 8 has no append API).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import type { AppError } from '../dovepress/errors'

/* -------------------------------------------------------------------------- */
/* Mocked external boundary: Capacitor                                         */
/* -------------------------------------------------------------------------- */

const bridge = vi.hoisted(() => {
  const flags = { native: false }
  const disk = new Map<string, string>()
  const keyOf = (args: any) => `${args?.directory ?? 'DEFAULT'}/${args?.path ?? ''}`

  return {
    flags,
    disk,
    keyOf,
    isNativePlatform: vi.fn(() => flags.native),
    getPlatform: vi.fn(() => (flags.native ? 'ios' : 'web')),
    writeFile: vi.fn((args: any) => {
      disk.set(keyOf(args), typeof args?.data === 'string' ? args.data : '')
      return Promise.resolve({ uri: `file:///mock/${keyOf(args)}` })
    }),
    readFile: vi.fn((args: any) => {
      const key = keyOf(args)
      if (!disk.has(key)) return Promise.reject(new Error('File does not exist.'))
      return Promise.resolve({ data: disk.get(key) as string, uri: `file:///mock/${key}` })
    }),
    getUri: vi.fn((args: any) => Promise.resolve({ uri: `file:///mock/${keyOf(args)}` })),
    mkdir: vi.fn(() => Promise.resolve()),
    deleteFile: vi.fn((args: any) => {
      disk.delete(keyOf(args))
      return Promise.resolve()
    }),
    readdir: vi.fn(() => Promise.resolve({ files: [] })),
    stat: vi.fn((args: any) =>
      Promise.resolve({
        type: 'file',
        size: (disk.get(keyOf(args)) ?? '').length,
        ctime: 0,
        mtime: 0,
        uri: `file:///mock/${keyOf(args)}`,
      }),
    ),
    share: vi.fn(() => Promise.resolve({ activityType: null })),
    canShare: vi.fn(() => Promise.resolve({ value: true })),
    getInfo: vi.fn(() => Promise.resolve({})),
  }
})

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: bridge.isNativePlatform,
    getPlatform: bridge.getPlatform,
    convertFileSrc: (path: string) => path,
    isPluginAvailable: () => true,
  },
}))

vi.mock('@capacitor/filesystem', () => ({
  Directory: {
    Documents: 'DOCUMENTS',
    Data: 'DATA',
    Library: 'LIBRARY',
    LibraryNoCloud: 'LIBRARY_NO_CLOUD',
    Cache: 'CACHE',
    Temporary: 'TEMPORARY',
    External: 'EXTERNAL',
    ExternalStorage: 'EXTERNAL_STORAGE',
  },
  Encoding: { UTF8: 'utf8', ASCII: 'ascii', UTF16: 'utf16' },
  Filesystem: {
    writeFile: bridge.writeFile,
    readFile: bridge.readFile,
    getUri: bridge.getUri,
    mkdir: bridge.mkdir,
    deleteFile: bridge.deleteFile,
    readdir: bridge.readdir,
    stat: bridge.stat,
    checkPermissions: vi.fn(() => Promise.resolve({ publicStorage: 'granted' })),
    requestPermissions: vi.fn(() => Promise.resolve({ publicStorage: 'granted' })),
  },
}))

vi.mock('@capacitor/share', () => ({
  Share: { share: bridge.share, canShare: bridge.canShare },
}))

vi.mock('@capacitor/device', () => ({
  Device: {
    getInfo: bridge.getInfo,
    getId: vi.fn(() => Promise.resolve({ identifier: 'test-device' })),
    getLanguageCode: vi.fn(() => Promise.resolve({ value: 'en' })),
  },
}))

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const IOS_DEVICE_INFO = {
  name: 'DovePress Test iPhone',
  platform: 'ios',
  operatingSystem: 'ios',
  osVersion: '18.1',
  manufacturer: 'Apple',
  model: 'iPhone15,3',
  isVirtual: false,
  webViewVersion: '18.1',
  diskFree: 512 * 1024 * 1024,
  diskTotal: 64 * 1024 * 1024 * 1024,
}

const NATIVE_FILE = 'native-bridge-book.txt'
const NATIVE_TEXT = 'DovePress native payload - round 13\n'
const WEB_FILE = 'web-bridge-book.epub'
const WEB_TEXT = 'DovePress web payload - round 13\n'
const LOG_MESSAGE = 'hello from test'

function setNative(native: boolean) {
  bridge.flags.native = native
}

function resetBridge() {
  bridge.flags.native = false
  bridge.disk.clear()

  bridge.isNativePlatform.mockReset().mockImplementation(() => bridge.flags.native)
  bridge.getPlatform.mockReset().mockImplementation(() => (bridge.flags.native ? 'ios' : 'web'))
  bridge.writeFile.mockReset().mockImplementation((args: any) => {
    bridge.disk.set(bridge.keyOf(args), typeof args?.data === 'string' ? args.data : '')
    return Promise.resolve({ uri: `file:///mock/${bridge.keyOf(args)}` })
  })
  bridge.readFile.mockReset().mockImplementation((args: any) => {
    const key = bridge.keyOf(args)
    if (!bridge.disk.has(key)) return Promise.reject(new Error('File does not exist.'))
    return Promise.resolve({ data: bridge.disk.get(key) as string, uri: `file:///mock/${key}` })
  })
  bridge.getUri.mockReset().mockImplementation((args: any) =>
    Promise.resolve({ uri: `file:///mock/${bridge.keyOf(args)}` }),
  )
  bridge.mkdir.mockReset().mockImplementation(() => Promise.resolve())
  bridge.deleteFile.mockReset().mockImplementation((args: any) => {
    bridge.disk.delete(bridge.keyOf(args))
    return Promise.resolve()
  })
  bridge.readdir.mockReset().mockImplementation(() => Promise.resolve({ files: [] }))
  bridge.stat.mockReset().mockImplementation((args: any) =>
    Promise.resolve({
      type: 'file',
      size: (bridge.disk.get(bridge.keyOf(args)) ?? '').length,
      ctime: 0,
      mtime: 0,
      uri: `file:///mock/${bridge.keyOf(args)}`,
    }),
  )
  bridge.share.mockReset().mockImplementation(() => Promise.resolve({ activityType: null }))
  bridge.canShare.mockReset().mockImplementation(() => Promise.resolve({ value: true }))
  bridge.getInfo.mockReset().mockImplementation(() => Promise.resolve({ ...IOS_DEVICE_INFO }))
}

/** blob.text() with a FileReader fallback (same convention as logger.test.ts). */
async function blobText(blob: Blob): Promise<string> {
  if (typeof (blob as any).text === 'function') return await blob.text()
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.readAsText(blob)
  })
}

/** Written payloads may be plain UTF-8 or base64 — expose both readings. */
function payloadReadings(data: unknown): string[] {
  if (typeof data !== 'string') return [String(data ?? '')]
  const raw = data
  const readings = [raw]
  try {
    const body = raw.includes('base64,') ? raw.slice(raw.indexOf('base64,') + 'base64,'.length) : raw
    const binary = atob(body.replace(/\s+/g, ''))
    readings.push(binary)
    if (typeof TextDecoder !== 'undefined') {
      readings.push(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))))
    }
  } catch {
    /* not base64 — the raw reading is the only one */
  }
  return readings
}

function writeArgs(): any[] {
  return bridge.writeFile.mock.calls.map((call) => call[0])
}

async function settle(ms = 120) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

/** Wait for real async/debounced work (no fake timers, no internal mocks). */
async function until(predicate: () => boolean, timeout = 8000) {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(String(key)) ? (map.get(String(key)) as string) : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(String(key))
    },
    setItem: (key: string, value: string) => {
      map.set(String(key), String(value))
    },
  } as Storage
}

function ThrowingChild(): React.ReactElement {
  throw new Error('DovePress test child exploded inside the real error boundary')
}

/* -------------------------------------------------------------------------- */
/* Browser-boundary stubs (restored after every test)                          */
/* -------------------------------------------------------------------------- */

const realLocalStorage = globalThis.localStorage
const realCreateObjectURL = (URL as any).createObjectURL
const realRevokeObjectURL = (URL as any).revokeObjectURL

let createObjectURLSpy: ReturnType<typeof vi.fn>
let revokeObjectURLSpy: ReturnType<typeof vi.fn>
let createElementSpy: ReturnType<typeof vi.spyOn>
let anchorClicks: HTMLAnchorElement[]

beforeEach(() => {
  vi.resetModules()
  resetBridge()

  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  })

  createObjectURLSpy = vi.fn(() => 'blob:dovepress-test-url')
  revokeObjectURLSpy = vi.fn()
  ;(URL as any).createObjectURL = createObjectURLSpy
  ;(URL as any).revokeObjectURL = revokeObjectURLSpy

  anchorClicks = []
  createElementSpy = vi.spyOn(document, 'createElement')
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    anchorClicks.push(this)
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()

  Object.defineProperty(globalThis, 'localStorage', {
    value: realLocalStorage,
    configurable: true,
    writable: true,
  })

  if (realCreateObjectURL) (URL as any).createObjectURL = realCreateObjectURL
  else delete (URL as any).createObjectURL
  if (realRevokeObjectURL) (URL as any).revokeObjectURL = realRevokeObjectURL
  else delete (URL as any).revokeObjectURL
})

/* -------------------------------------------------------------------------- */
/* Tests                                                                       */
/* -------------------------------------------------------------------------- */

describe('DovePress iOS bridge — dual environment behaviour', () => {
  it('native: downloadBlob writes to Directory.Cache and hands the file to Share.share (no DOM anchor)', async () => {
    setNative(true)
    const { Directory } = await import('@capacitor/filesystem')
    const { downloadBlob } = await import('../dovepress/export')

    const blob = new Blob([NATIVE_TEXT], { type: 'text/plain' })
    expect(await blobText(blob)).toBe(NATIVE_TEXT)

    await downloadBlob(blob, NATIVE_FILE)
    await until(() => bridge.share.mock.calls.length > 0)

    const cacheWrite = writeArgs().find((args) => String(args?.path ?? '').includes(NATIVE_FILE))
    expect(cacheWrite).toBeTruthy()
    expect(cacheWrite.directory).toBe(Directory.Cache)
    // base64 payload must decode back to the exact blob bytes/text
    expect(payloadReadings(cacheWrite.data)).toContain(NATIVE_TEXT)

    expect(bridge.share).toHaveBeenCalledTimes(1)
    const shareCall = bridge.share.mock.calls[0] as unknown as unknown[]
    expect(shareCall).toBeTruthy()
    const shareOptions = shareCall?.[0] as any
    expect(String(shareOptions?.url ?? '')).toContain(NATIVE_FILE)

    // the web download path must not run at all on native
    expect(createObjectURLSpy).not.toHaveBeenCalled()
    const anchorCreations = createElementSpy.mock.calls.filter(
      (call: any[]) => String(call[0]).toLowerCase() === 'a',
    )
    expect(anchorCreations).toHaveLength(0)
    expect(anchorClicks).toHaveLength(0)
  }, 15000)

  it('web: downloadBlob falls back to a DOM anchor download and never calls Share.share', async () => {
    setNative(false)
    const { downloadBlob } = await import('../dovepress/export')

    await downloadBlob(new Blob([WEB_TEXT], { type: 'application/epub+zip' }), WEB_FILE)
    await until(() => anchorClicks.length > 0)

    expect(anchorClicks.length).toBeGreaterThan(0)
    const anchor = anchorClicks[0]
    expect(anchor).toBeTruthy()
    expect(anchor?.download).toBe(WEB_FILE)
    expect(anchor?.href).toContain('blob:')
    expect(createObjectURLSpy).toHaveBeenCalled()
    expect(bridge.share).not.toHaveBeenCalled()
  }, 15000)

  it('logger: disk buffer is written in Directory.Documents on native, and never on web', async () => {
    const { Directory } = await import('@capacitor/filesystem')

    // --- web first: init must be a no-op, logger stays in-memory/localStorage ---
    setNative(false)
    vi.resetModules()
    {
      const { initMobileLogger } = await import('../dovepress/mobileLogger')
      const { logger } = await import('../dovepress/logger')
      await initMobileLogger()
      bridge.writeFile.mockClear()

      logger.info('APP', 'web only message')
      await settle(200)

      expect(bridge.writeFile).not.toHaveBeenCalled()
    }

    // --- native: fresh module registry so the real init guard runs again ---
    setNative(true)
    vi.resetModules()
    {
      const { initMobileLogger } = await import('../dovepress/mobileLogger')
      const { logger } = await import('../dovepress/logger')
      await initMobileLogger()
      bridge.writeFile.mockClear()

      logger.info('APP', LOG_MESSAGE)
      await until(() =>
        writeArgs().some(
          (args) =>
            args?.directory === Directory.Documents &&
            payloadReadings(args.data).some((reading) => reading.includes(LOG_MESSAGE)),
        ),
      )

      const documentsWrite = writeArgs().find(
        (args) =>
          args?.directory === Directory.Documents &&
          payloadReadings(args.data).some((reading) => reading.includes(LOG_MESSAGE)),
      )
      expect(documentsWrite).toBeTruthy()
      expect(documentsWrite.directory).toBe(Directory.Documents)
      expect(payloadReadings(documentsWrite.data).join('\n')).toContain(LOG_MESSAGE)
    }
  }, 20000)

  it('mirror: mirrors every entry emitted within one wrapped call, in order', async () => {
    setNative(true);
    vi.resetModules();
    const { initMobileLogger } = await import('../dovepress/mobileLogger');
    const { logger } = await import('../dovepress/logger');
    await initMobileLogger();
    bridge.writeFile.mockClear();

    logger.info('APP', 'mirror first entry');
    logger.warn('APP', 'mirror second entry');

    const containsBothInOrder = (data: unknown): boolean => {
      const text = payloadReadings(data as never).join('\n');
      return (
        text.includes('mirror first entry') &&
        text.includes('mirror second entry') &&
        text.indexOf('mirror first entry') < text.indexOf('mirror second entry')
      );
    };
    await until(() => writeArgs().some((args) => containsBothInOrder(args.data)), 20000);

    const write = writeArgs().find((args) => containsBothInOrder(args.data));
    expect(write).toBeTruthy();
    const text = payloadReadings(write!.data as never).join('\n');
    expect(text.indexOf('mirror first entry')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('mirror first entry')).toBeLessThan(text.indexOf('mirror second entry'));
  }, 20000);

  it('mirror: mirrors rapid consecutive calls', async () => {
    setNative(true);
    vi.resetModules();
    const { initMobileLogger } = await import('../dovepress/mobileLogger');
    const { logger } = await import('../dovepress/logger');
    await initMobileLogger();
    bridge.writeFile.mockClear();

    for (let n = 0; n < 5; n++) logger.info('APP', `mirror rapid ${n}`);

    const containsAll = (data: unknown): boolean => {
      const text = payloadReadings(data as never).join('\n');
      return [0, 1, 2, 3, 4].every((n) => text.includes(`mirror rapid ${n}`));
    };
    await until(() => writeArgs().some((args) => containsAll(args.data)), 20000);

    const write = writeArgs().find((args) => containsAll(args.data));
    expect(write).toBeTruthy();
    const text = payloadReadings(write!.data as never).join('\n');
    const indices = [0, 1, 2, 3, 4].map((n) => text.indexOf(`mirror rapid ${n}`));
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i]).toBeGreaterThan(indices[i - 1]!);
    }
  }, 20000);

  it('error boundary: [EXPORT DIAGNOSTIC LOGS] is rendered and really downloads on web', async () => {
    setNative(false)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const { default: DoveErrorBoundary } = await import(
      '../dovepress/components/DoveErrorBoundary'
    )
    const state = {
      frontMatter: {
        title: 'The Dove Library',
        author: 'A. Writer',
        customFields: [{ id: 'cf-1', label: 'ISBN', value: '978-0-000000-00-0' }],
      },
      chapters: [
        { id: 'ch-1', title: 'Chapter One', content: 'First chapter words here' },
        { id: 'ch-2', title: 'Chapter Two', content: 'Second chapter has five words' },
      ],
      themes: [{ id: 'clean', name: 'Clean' }],
      activeThemeId: 'modern-minimal',
    } as unknown as React.ComponentProps<typeof DoveErrorBoundary>['state']

    render(
      React.createElement(DoveErrorBoundary, {
        state,
        children: React.createElement(ThrowingChild),
      }),
    )

    const button = await screen.findByText('[EXPORT DIAGNOSTIC LOGS]', undefined, {
      timeout: 5000,
    })
    expect(button).toBeTruthy()

    fireEvent.click(button)
    await until(() => anchorClicks.length > 0)

    // The button must be alive on web: a real download, not a dead button / throw.
    expect(anchorClicks.length).toBeGreaterThan(0)
    const firstAnchor = anchorClicks[0]
    expect(firstAnchor).toBeTruthy()
    expect(firstAnchor?.getAttribute('download')).toBeTruthy()
    expect(createObjectURLSpy).toHaveBeenCalled()
    expect(bridge.share).not.toHaveBeenCalled()
  }, 20000)

  it('native: a failing Share.share surfaces the real ERR_IOS_SHARE_FAILED AppError', async () => {
    setNative(true)
    bridge.share.mockImplementation(() =>
      Promise.reject(new Error('UIActivityViewController unavailable')),
    )
    const { downloadBlob } = await import('../dovepress/export')
    const blob = new Blob(['epub bytes'], { type: 'application/epub+zip' })

    await expect(downloadBlob(blob, 'book.epub')).rejects.toThrow()

    const caught = (await downloadBlob(blob, 'book.epub').catch((error: unknown) => error)) as AppError
    expect(caught).toBeTruthy()
    expect(caught.code).toBe('ERR_IOS_SHARE_FAILED')
  }, 15000)
})