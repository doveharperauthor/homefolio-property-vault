// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { AppError } from '../dovepress/errors';

/* ------------------------------------------------------------------ *
 * IndexedDB boundary.
 *
 * Preferred: the real `fake-indexeddb` implementation (devDependency:
 * `bun add -d fake-indexeddb`). When it is not installed, we install a
 * minimal in-memory IndexedDB *browser API* shim below. Only the browser
 * boundary is substituted — the storage module, IDBDatabase usage and all
 * exported operations always execute their real code paths.
 * ------------------------------------------------------------------ */

type Row = Record<string, unknown>;

interface StoreData {
  keyPath: string;
  rows: Map<string, Row>;
  indices: Map<string, string>;
}

function fakeEvent(target: unknown): Event {
  return { type: 'success', target, currentTarget: target } as unknown as Event;
}

function cloneRow(row: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof ArrayBuffer ? value.slice(0) : value;
  }
  return out;
}

class MemRequest<T> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onupgradeneeded: ((event: unknown) => void) | null = null;
  transaction: MemTransaction | null = null;
  private readonly accounting: MemTransaction | null;

  constructor(accounting: MemTransaction | null) {
    this.accounting = accounting;
    if (accounting) accounting.pending += 1;
  }

  settle(result: T): void {
    this.result = result;
    queueMicrotask(() => {
      this.onsuccess?.(fakeEvent(this));
      if (this.accounting) {
        this.accounting.pending -= 1;
        this.accounting.checkComplete();
      }
    });
  }

  fail(error: DOMException): void {
    this.error = error;
    queueMicrotask(() => {
      this.onerror?.(fakeEvent(this));
      this.accounting?.finish(error);
    });
  }
}

class MemTransaction {
  pending = 0;
  error: DOMException | null = null;
  oncomplete: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onabort: ((event: Event) => void) | null = null;
  private finished = false;

  constructor(
    private readonly db: MemDatabase,
    private readonly versionChange = false,
  ) {
    if (!versionChange) queueMicrotask(() => this.checkComplete());
  }

  objectStore(name: string): MemObjectStore {
    const data = this.db.stores.get(name);
    if (!data) throw new DOMException(`No object store named "${name}".`, 'NotFoundError');
    return new MemObjectStore(this, data);
  }

  checkComplete(): void {
    if (this.versionChange || this.finished || this.pending > 0) return;
    this.finished = true;
    this.oncomplete?.(fakeEvent(this));
  }

  finish(error: DOMException): void {
    if (this.finished) return;
    this.finished = true;
    this.error = error;
    this.onabort?.(fakeEvent(this));
    this.onerror?.(fakeEvent(this));
  }
}

class MemIndex {
  constructor(
    private readonly tx: MemTransaction,
    private readonly data: StoreData,
    private readonly keyPath: string,
  ) {}

  getAllKeys(query: unknown): MemRequest<string[]> {
    const req = new MemRequest<string[]>(this.tx);
    const keys: string[] = [];
    for (const [key, row] of this.data.rows) {
      if (row[this.keyPath] === query) keys.push(key);
    }
    req.settle(keys.sort());
    return req;
  }
}

class MemObjectStore {
  constructor(
    private readonly tx: MemTransaction,
    private readonly data: StoreData,
  ) {}

  get indexNames(): { contains(name: string): boolean } {
    const indices = this.data.indices;
    return { contains: (name: string) => indices.has(name) };
  }

  createIndex(name: string, keyPath: string): void {
    this.data.indices.set(name, keyPath);
  }

  index(name: string): MemIndex {
    const keyPath = this.data.indices.get(name);
    if (!keyPath) throw new DOMException(`No index named "${name}".`, 'NotFoundError');
    return new MemIndex(this.tx, this.data, keyPath);
  }

  put(value: Row): MemRequest<string> {
    const req = new MemRequest<string>(this.tx);
    const key = String(value[this.data.keyPath]);
    this.data.rows.set(key, cloneRow(value));
    req.settle(key);
    return req;
  }

  get(key: string): MemRequest<Row | undefined> {
    const req = new MemRequest<Row | undefined>(this.tx);
    const row = this.data.rows.get(key);
    req.settle(row ? cloneRow(row) : undefined);
    return req;
  }

  getAll(): MemRequest<Row[]> {
    const req = new MemRequest<Row[]>(this.tx);
    req.settle([...this.data.rows.keys()].sort().map((key) => cloneRow(this.data.rows.get(key)!)));
    return req;
  }

  delete(key: string): MemRequest<undefined> {
    const req = new MemRequest<undefined>(this.tx);
    this.data.rows.delete(key);
    req.settle(undefined);
    return req;
  }

  clear(): MemRequest<undefined> {
    const req = new MemRequest<undefined>(this.tx);
    this.data.rows.clear();
    req.settle(undefined);
    return req;
  }
}

class MemDatabase {
  version = 0;
  readonly stores = new Map<string, StoreData>();
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;

  get objectStoreNames(): { contains(name: string): boolean } {
    const stores = this.stores;
    return { contains: (name: string) => stores.has(name) };
  }

  createObjectStore(name: string, options: { keyPath: string }): MemObjectStore {
    const data: StoreData = { keyPath: options.keyPath, rows: new Map(), indices: new Map() };
    this.stores.set(name, data);
    return new MemObjectStore(new MemTransaction(this, true), data);
  }

  transaction(_name: string, _mode?: string): MemTransaction {
    return new MemTransaction(this);
  }

  close(): void {
    this.onclose?.();
  }
}

function installMemoryIndexedDB(): void {
  const registry = new Map<string, MemDatabase>();
  const factory = {
    open(name: string, version = 1): MemRequest<MemDatabase> {
      const req = new MemRequest<MemDatabase>(null);
      queueMicrotask(() => {
        let db = registry.get(name);
        if (!db) {
          db = new MemDatabase();
          registry.set(name, db);
        }
        const oldVersion = db.version;
        if (version > oldVersion) {
          const upgradeTx = new MemTransaction(db, true);
          db.version = version;
          req.result = db;
          req.transaction = upgradeTx;
          req.onupgradeneeded?.({ target: req, oldVersion, newVersion: version });
        }
        req.settle(db);
      });
      return req;
    },
    deleteDatabase(name: string): MemRequest<undefined> {
      const req = new MemRequest<undefined>(null);
      registry.delete(name);
      req.settle(undefined);
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    // Structural in-memory stand-in for the browser IndexedDB factory.
    value: factory as unknown as IDBFactory,
    configurable: true,
    writable: true,
  });
}

try {
  await import('fake-indexeddb/auto');
} catch {
  installMemoryIndexedDB();
}

// Imported AFTER the IndexedDB boundary exists.
const {
  initFontDatabase,
  saveCustomFont,
  loadAllCustomFonts,
  loadCustomFontData,
  deleteCustomFont,
  deleteCustomFontFamily,
  clearAllCustomFonts,
  toFontStorageError,
} = await import('../dovepress/customFontStorage');

function bytes(seed: number, length = 256): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (i * 7 + seed) % 256;
  return out;
}

function bufferOf(view: Uint8Array): ArrayBuffer {
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

async function seedFont(
  family: string,
  style: 'normal' | 'bold' | 'italic' | 'bolditalic',
  seed: number,
): Promise<Uint8Array> {
  const data = bytes(seed);
  await saveCustomFont({
    family,
    style,
    format: 'ttf',
    fileName: `${family}-${style}.ttf`,
    data: bufferOf(data),
    byteLength: data.byteLength,
  });
  return data;
}

describe('customFontStorage (real IndexedDB)', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await clearAllCustomFonts();
  });

  it('opens one idempotent connection', async () => {
    const first = await initFontDatabase();
    const second = await initFontDatabase();
    expect(second).toBe(first);
    expect(first.objectStoreNames.contains('fonts')).toBe(true);
  });

  it('round-trips font bytes byte-for-byte and builds the family__style id', async () => {
    const original = bytes(3, 512);
    const before = Date.now();
    const saved = await saveCustomFont({
      family: 'Cinzel',
      style: 'bold',
      format: 'ttf',
      fileName: 'Cinzel-Bold.ttf',
      data: bufferOf(original),
      byteLength: original.byteLength,
    });

    expect(saved.id).toBe('Cinzel__bold');
    expect(saved.addedAt).toBeGreaterThanOrEqual(before);

    const all = await loadAllCustomFonts();
    expect(all).toHaveLength(1);
    const record = all[0]!;
    expect(record.id).toBe('Cinzel__bold');
    expect(record.family).toBe('Cinzel');
    expect(record.style).toBe('bold');
    expect(record.format).toBe('ttf');
    expect(record.fileName).toBe('Cinzel-Bold.ttf');
    expect(record.byteLength).toBe(original.byteLength);
    expect(Array.from(new Uint8Array(record.data))).toEqual(Array.from(original));

    const loaded = await loadCustomFontData('Cinzel__bold');
    expect(loaded).not.toBeNull();
    expect(Array.from(new Uint8Array(loaded as ArrayBuffer))).toEqual(Array.from(original));

    // Font binaries must never be written to localStorage.
    expect(window.localStorage.length).toBe(0);
  });

  it('overwrites the same family+style instead of duplicating it', async () => {
    await seedFont('Cinzel', 'bold', 1);
    const replacement = bytes(9, 300);
    const saved = await saveCustomFont({
      family: 'Cinzel',
      style: 'bold',
      format: 'woff2',
      fileName: 'Cinzel-Bold.woff2',
      data: bufferOf(replacement),
      byteLength: replacement.byteLength,
    });

    expect(saved.id).toBe('Cinzel__bold');
    const all = await loadAllCustomFonts();
    expect(all).toHaveLength(1);
    expect(all[0]!.format).toBe('woff2');
    expect(all[0]!.fileName).toBe('Cinzel-Bold.woff2');
    expect(Array.from(new Uint8Array(all[0]!.data))).toEqual(Array.from(replacement));
  });

  it('returns null for an unknown id', async () => {
    await seedFont('Cinzel', 'normal', 2);
    expect(await loadCustomFontData('NoSuchFamily__bold')).toBeNull();
  });

  it('deletes a single record and keeps the others', async () => {
    await seedFont('Cinzel', 'normal', 1);
    await seedFont('Cinzel', 'italic', 2);
    await seedFont('EB Garamond', 'normal', 3);

    await deleteCustomFont('Cinzel__normal');

    const ids = (await loadAllCustomFonts()).map((r) => r.id).sort();
    expect(ids).toEqual(['Cinzel__italic', 'EB Garamond__normal']);
    expect(await loadCustomFontData('Cinzel__normal')).toBeNull();
  });

  it('deletes every variant of a family and leaves other families intact', async () => {
    await seedFont('Cinzel', 'normal', 1);
    await seedFont('Cinzel', 'bold', 2);
    await seedFont('Cinzel', 'bolditalic', 3);
    const garamond = await seedFont('EB Garamond', 'italic', 4);

    await deleteCustomFontFamily('Cinzel');

    const all = await loadAllCustomFonts();
    expect(all).toHaveLength(1);
    expect(all[0]!.id).toBe('EB Garamond__italic');
    expect(Array.from(new Uint8Array(all[0]!.data))).toEqual(Array.from(garamond));

    // Deleting an absent family is a no-op, not a failure.
    await deleteCustomFontFamily('Not Stored');
    expect(await loadAllCustomFonts()).toHaveLength(1);
  });

  it('clears the whole store', async () => {
    await seedFont('Cinzel', 'normal', 1);
    await seedFont('EB Garamond', 'bold', 2);
    expect(await loadAllCustomFonts()).toHaveLength(2);

    await clearAllCustomFonts();

    expect(await loadAllCustomFonts()).toEqual([]);
    expect(await loadCustomFontData('Cinzel__normal')).toBeNull();
  });

  it('maps QuotaExceededError to the IndexedDB font storage AppError', () => {
    const fromDomException = toFontStorageError(
      new DOMException('IndexedDB quota exceeded while writing font.', 'QuotaExceededError'),
    );
    expect(fromDomException).toBeInstanceOf(AppError);
    expect(fromDomException.code).toBe('STORAGE_ERROR');
    expect(fromDomException.title).toBe('Browser Storage Limit Reached');
    expect(fromDomException.message).toContain('IndexedDB');
    expect(fromDomException.remediation.length).toBeGreaterThan(20);

    const fromPlainObject = toFontStorageError({ name: 'QuotaExceededError' });
    expect(fromPlainObject.code).toBe('STORAGE_ERROR');
    expect(fromPlainObject.title).toBe('Browser Storage Limit Reached');
  });

  it('normalises non-quota failures to a STORAGE AppError', () => {
    const mapped = toFontStorageError(new DOMException('Database gone.', 'InvalidStateError'));
    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped.code).not.toBe('STORAGE_ERROR');
    expect(mapped.subsystem).toBe('STORAGE');
    expect(mapped.message).toContain('Database gone.');

    const passthrough = toFontStorageError(mapped);
    expect(passthrough).toBe(mapped);
  });
});