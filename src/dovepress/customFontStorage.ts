/**
 * IndexedDB storage engine for user-supplied font binaries.
 *
 * Font binaries live here ONLY — never in localStorage (which is reserved for
 * the manuscript state in store.tsx). Every IndexedDB failure is normalised
 * into an AppError so the UI can show a cause + a concrete next step.
 */
import { AppError, ERR_FONT_STORAGE_LIMIT, toAppError } from './errors';
import type { FontFormat, FontStyleVariant } from './parsers/fontParser';

export interface StoredFontRecord {
  id: string; // `${family}__${style}` e.g. "Cinzel__bold"
  family: string;
  style: FontStyleVariant;
  format: FontFormat;
  fileName: string;
  data: ArrayBuffer;
  byteLength: number;
  addedAt: number;
}

const DB_NAME = 'dovepress_custom_fonts';
const DB_VERSION = 1;
const STORE_NAME = 'fonts';
const FAMILY_INDEX = 'by_family';
const FORMAT_INDEX = 'by_format';

const ABORT_MESSAGE =
  'The IndexedDB transaction for custom fonts was aborted before it finished, so the font data was not written or read completely.';

/** One cached open connection; dropped on close/versionchange or open failure. */
let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * Maps any IndexedDB failure to an AppError. Quota failures get the dedicated
 * IndexedDB font-storage error (distinct from the localStorage manuscript one).
 */
export function toFontStorageError(err: unknown): AppError {
  // Name-based check covers DOMException across realms (jsdom, workers) as well
  // as plain objects that carry `name: 'QuotaExceededError'`.
  if (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'QuotaExceededError'
  ) {
    return ERR_FONT_STORAGE_LIMIT();
  }
  if (err instanceof AppError) return err;
  // IndexedDB throws DOMException, which is NOT an instanceof Error in Node /
  // jsdom — toAppError would discard its message as "unexpected". Wrap it in
  // a real Error first so the exact root cause survives normalisation.
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string' &&
    (err as { message: string }).message.trim() !== ''
  ) {
    return toAppError(new Error((err as { message: string }).message), 'STORAGE');
  }
  return toAppError(err, 'STORAGE');
}

/** Idempotent: repeated calls resolve to the same open connection. */
export function initFontDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(
        toFontStorageError(
          new Error(
            'This browser does not expose IndexedDB, so custom font files cannot be stored on this device.',
          ),
        ),
      );
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(toFontStorageError(err));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      const upgradeTx = request.transaction;
      const store = db.objectStoreNames.contains(STORE_NAME)
        ? upgradeTx!.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      if (!store.indexNames.contains(FAMILY_INDEX)) {
        store.createIndex(FAMILY_INDEX, 'family', { unique: false });
      }
      if (!store.indexNames.contains(FORMAT_INDEX)) {
        store.createIndex(FORMAT_INDEX, 'format', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      reject(toFontStorageError(request.error));
    };
  });

  dbPromise = opening.catch((err: unknown) => {
    dbPromise = null;
    throw toFontStorageError(err);
  });
  return dbPromise;
}

/** Runs a single request inside a transaction and resolves with its result. */
function requestInTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return initFontDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        let req: IDBRequest<T>;
        try {
          tx = db.transaction(STORE_NAME, mode);
          req = run(tx.objectStore(STORE_NAME));
        } catch (err) {
          reject(toFontStorageError(err));
          return;
        }

        let result: T | undefined;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => {
          reject(toFontStorageError(req.error));
        };
        tx.oncomplete = () => {
          // delete()/clear() legitimately produce `undefined` results.
          resolve(result as T);
        };
        tx.onerror = () => {
          reject(toFontStorageError(tx.error));
        };
        tx.onabort = () => {
          reject(toFontStorageError(tx.error ?? new Error(ABORT_MESSAGE)));
        };
      }),
  );
}

/** Saves (or overwrites) one family+style variant. */
export async function saveCustomFont(
  record: Omit<StoredFontRecord, 'id' | 'addedAt'>,
): Promise<StoredFontRecord> {
  const stored: StoredFontRecord = {
    ...record,
    id: `${record.family}__${record.style}`,
    addedAt: Date.now(),
  };
  await requestInTransaction('readwrite', (store) => store.put(stored));
  return stored;
}

export async function loadAllCustomFonts(): Promise<StoredFontRecord[]> {
  const records = await requestInTransaction(
    'readonly',
    (store) => store.getAll() as IDBRequest<StoredFontRecord[]>,
  );
  return records ?? [];
}

/** All stored variants of one family, via the by_family index (empty when absent). */
export async function loadCustomFontsByFamily(family: string): Promise<StoredFontRecord[]> {
  const records = await requestInTransaction(
    'readonly',
    (store) => store.index(FAMILY_INDEX).getAll(family) as IDBRequest<StoredFontRecord[]>,
  );
  return records ?? [];
}

/** Returns null when the id is absent (absence is not an error). */
export async function loadCustomFontData(id: string): Promise<ArrayBuffer | null> {
  const record = await requestInTransaction(
    'readonly',
    (store) => store.get(id) as IDBRequest<StoredFontRecord | undefined>,
  );
  return record ? record.data : null;
}

export async function deleteCustomFont(id: string): Promise<void> {
  await requestInTransaction('readwrite', (store) => store.delete(id));
}

/** Deletes every stored variant of a family via the by_family index. */
export async function deleteCustomFontFamily(family: string): Promise<void> {
  const db = await initFontDatabase();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    let keysRequest: IDBRequest<IDBValidKey[]>;
    try {
      tx = db.transaction(STORE_NAME, 'readwrite');
      keysRequest = tx.objectStore(STORE_NAME).index(FAMILY_INDEX).getAllKeys(family);
    } catch (err) {
      reject(toFontStorageError(err));
      return;
    }

    keysRequest.onsuccess = () => {
      try {
        const store = tx.objectStore(STORE_NAME);
        for (const key of keysRequest.result) {
          const del = store.delete(key);
          del.onerror = () => {
            reject(toFontStorageError(del.error));
          };
        }
      } catch (err) {
        reject(toFontStorageError(err));
      }
    };
    keysRequest.onerror = () => {
      reject(toFontStorageError(keysRequest.error));
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(toFontStorageError(tx.error));
    tx.onabort = () => reject(toFontStorageError(tx.error ?? new Error(ABORT_MESSAGE)));
  });
}

export async function clearAllCustomFonts(): Promise<void> {
  await requestInTransaction('readwrite', (store) => store.clear());
}