/**
 * Binary storage engine for image records (cover images and inline images).
 *
 * Image binaries live here ONLY — never in localStorage (which is reserved
 * for the manuscript text state in store.tsx, key 'dovepress-state'). Every
 * storage failure is normalised into an AppError so the UI can show a cause
 * and a concrete next step.
 *
 * Two backends behind one API:
 *  - Web: binaries + metadata both in IndexedDB (database `dovepress_media`,
 *    store `images`).
 *  - Native (Capacitor iOS/Android, detected via a DYNAMIC import of
 *    @capacitor/core — never a static one): binaries are written to
 *    Directory.Documents/dovepress_media/${id}.bin via @capacitor/filesystem.
 *    IndexedDB is not reliably usable as a metadata index on the native
 *    WebView for this design, so metadata is NOT kept in IndexedDB on the
 *    native path — each binary has a sidecar `${id}.json` metadata file
 *    written next to it, and `listAllImageMetadata()` lists the directory
 *    and reads the sidecars. Base64 conversion for multi-MB files is done in
 *    chunks — never one giant atob/btoa call — to avoid call-stack /
 *    argument-length failures on large images.
 */
import { AppError, ERR_IMAGE_STORAGE_QUOTA, toAppError } from './errors';
import type { AppState, ImageMetadata, StoredImageRecord } from './types';
import { collectReferencedImageIds } from './imageReferences';
import { logger } from './logger';

const DB_NAME = 'dovepress_media';
const DB_VERSION = 1;
const STORE_NAME = 'images';
const ADDED_AT_INDEX = 'by_addedAt';
const MIME_TYPE_INDEX = 'by_mimeType';
const NATIVE_DIR = 'dovepress_media';
const CHUNK_SIZE = 32 * 1024; // chars per chunk for base64 <-> binary conversion

const ABORT_MESSAGE =
  'The IndexedDB transaction for images was aborted before it finished, so the image data was not written or read completely.';

/** One cached open connection; dropped on close/versionchange or open failure. */
let dbPromise: Promise<IDBDatabase> | null = null;

/** In-memory registry of blob: URLs already created for an image id. Never persisted. */
const objectUrlRegistry = new Map<string, string>();

/**
 * Maps any storage failure (web IndexedDB or native filesystem) to an
 * AppError. Quota-class failures get the dedicated image storage error,
 * named with the file where known.
 */
function toImageStorageError(err: unknown, fileName?: string): AppError {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? (err as { name?: unknown }).name
      : undefined;
  const message =
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : '';

  if (name === 'QuotaExceededError' || /quota|disk.*full|no space/i.test(message)) {
    return ERR_IMAGE_STORAGE_QUOTA(fileName ?? 'this image');
  }
  if (err instanceof AppError) return err;
  // IndexedDB throws DOMException, which is NOT an instanceof Error in Node /
  // jsdom — toAppError would discard its message as "unexpected". Wrap it in
  // a real Error first so the exact root cause survives normalisation.
  if (message.trim() !== '') {
    return toAppError(new Error(message), 'MEDIA');
  }
  return toAppError(err, 'MEDIA');
}

/* ---------------------------------------------------------------------- */
/* Native platform detection (dynamic import ONLY, mirrors nativeStorage) */
/* ---------------------------------------------------------------------- */

let capacitorCorePromise: Promise<typeof import('@capacitor/core')> | null = null;
function loadCapacitorCore(): Promise<typeof import('@capacitor/core')> {
  if (capacitorCorePromise === null) {
    const pending = import('@capacitor/core');
    pending.catch(() => {
      if (capacitorCorePromise === pending) capacitorCorePromise = null;
    });
    capacitorCorePromise = pending;
  }
  return capacitorCorePromise;
}

let filesystemPromise: Promise<typeof import('@capacitor/filesystem')> | null = null;
function loadCapacitorFilesystem(): Promise<typeof import('@capacitor/filesystem')> {
  if (filesystemPromise === null) {
    const pending = import('@capacitor/filesystem');
    pending.catch(() => {
      if (filesystemPromise === pending) filesystemPromise = null;
    });
    filesystemPromise = pending;
  }
  return filesystemPromise;
}

async function isNative(): Promise<boolean> {
  try {
    const { Capacitor } = await loadCapacitorCore();
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------- */
/* Base64 <-> ArrayBuffer, chunked (never a single giant atob/btoa call)  */
/* ---------------------------------------------------------------------- */

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.subarray(offset, offset + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let offset = 0; offset < binary.length; offset += CHUNK_SIZE) {
    const end = Math.min(offset + CHUNK_SIZE, binary.length);
    for (let i = offset; i < end; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  }
  return bytes.buffer;
}

/* ---------------------------------------------------------------------- */
/* Web backend: IndexedDB                                                 */
/* ---------------------------------------------------------------------- */

function initMediaDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(
        toImageStorageError(
          new Error('This browser does not expose IndexedDB, so images cannot be stored on this device.'),
        ),
      );
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(toImageStorageError(err));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      const upgradeTx = request.transaction;
      const store = db.objectStoreNames.contains(STORE_NAME)
        ? upgradeTx!.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      if (!store.indexNames.contains(ADDED_AT_INDEX)) {
        store.createIndex(ADDED_AT_INDEX, 'addedAt', { unique: false });
      }
      if (!store.indexNames.contains(MIME_TYPE_INDEX)) {
        store.createIndex(MIME_TYPE_INDEX, 'mimeType', { unique: false });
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
      reject(toImageStorageError(request.error));
    };
  });

  dbPromise = opening.catch((err: unknown) => {
    dbPromise = null;
    throw toImageStorageError(err);
  });
  return dbPromise;
}

function requestInTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
  fileName?: string,
): Promise<T> {
  return initMediaDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        let req: IDBRequest<T>;
        try {
          tx = db.transaction(STORE_NAME, mode);
          req = run(tx.objectStore(STORE_NAME));
        } catch (err) {
          reject(toImageStorageError(err, fileName));
          return;
        }

        let result: T | undefined;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => {
          reject(toImageStorageError(req.error, fileName));
        };
        tx.oncomplete = () => {
          // delete()/clear() legitimately produce `undefined` results.
          resolve(result as T);
        };
        tx.onerror = () => {
          reject(toImageStorageError(tx.error, fileName));
        };
        tx.onabort = () => {
          reject(toImageStorageError(tx.error ?? new Error(ABORT_MESSAGE), fileName));
        };
      }),
  );
}

async function webSaveImageRecord(record: StoredImageRecord): Promise<void> {
  await requestInTransaction('readwrite', (store) => store.put(record), record.fileName);
}

async function webGetImageRecord(id: string): Promise<StoredImageRecord | null> {
  const record = await requestInTransaction(
    'readonly',
    (store) => store.get(id) as IDBRequest<StoredImageRecord | undefined>,
  );
  return record ?? null;
}

async function webDeleteImageRecord(id: string): Promise<void> {
  await requestInTransaction('readwrite', (store) => store.delete(id));
}

async function webListAllImageMetadata(): Promise<ImageMetadata[]> {
  const records = await requestInTransaction(
    'readonly',
    (store) => store.getAll() as IDBRequest<StoredImageRecord[]>,
  );
  return (records ?? [])
    .map(({ data, ...metadata }) => metadata)
    .sort((a, b) => a.addedAt - b.addedAt);
}

/* ---------------------------------------------------------------------- */
/* Native backend: Filesystem (binary .bin + metadata .json sidecar)      */
/* ---------------------------------------------------------------------- */

function nativeBinPath(id: string): string {
  return `${NATIVE_DIR}/${id}.bin`;
}

function nativeMetaPath(id: string): string {
  return `${NATIVE_DIR}/${id}.json`;
}

async function ensureNativeDir(): Promise<void> {
  const { Filesystem, Directory } = await loadCapacitorFilesystem();
  try {
    await Filesystem.mkdir({ path: NATIVE_DIR, directory: Directory.Documents, recursive: true });
  } catch {
    // Directory already exists — not an error.
  }
}

async function nativeSaveImageRecord(record: StoredImageRecord): Promise<void> {
  const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();
  await ensureNativeDir();
  try {
    const { data, ...metadata } = record;
    await Filesystem.writeFile({
      path: nativeBinPath(record.id),
      directory: Directory.Documents,
      data: arrayBufferToBase64(data),
    });
    await Filesystem.writeFile({
      path: nativeMetaPath(record.id),
      directory: Directory.Documents,
      data: JSON.stringify(metadata),
      encoding: Encoding.UTF8,
    });
  } catch (err) {
    throw toImageStorageError(err, record.fileName);
  }
}

async function nativeGetImageRecord(id: string): Promise<StoredImageRecord | null> {
  const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();
  try {
    const metaResult = await Filesystem.readFile({
      path: nativeMetaPath(id),
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    const metadata: ImageMetadata = JSON.parse(metaResult.data as string);
    const binResult = await Filesystem.readFile({
      path: nativeBinPath(id),
      directory: Directory.Documents,
    });
    const data = base64ToArrayBuffer(binResult.data as string);
    return { ...metadata, data };
  } catch (err) {
    if (isNativeNotFound(err)) return null;
    throw toImageStorageError(err);
  }
}

async function nativeDeleteImageRecord(id: string): Promise<void> {
  const { Filesystem, Directory } = await loadCapacitorFilesystem();
  try {
    await Filesystem.deleteFile({ path: nativeBinPath(id), directory: Directory.Documents });
  } catch (err) {
    if (!isNativeNotFound(err)) throw toImageStorageError(err);
  }
  try {
    await Filesystem.deleteFile({ path: nativeMetaPath(id), directory: Directory.Documents });
  } catch (err) {
    if (!isNativeNotFound(err)) throw toImageStorageError(err);
  }
}

async function nativeListAllImageMetadata(): Promise<ImageMetadata[]> {
  const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();
  try {
    await ensureNativeDir();
    const { files } = await Filesystem.readdir({ path: NATIVE_DIR, directory: Directory.Documents });
    const jsonNames = files
      .map((f) => (typeof f === 'string' ? f : f.name))
      .filter((name) => name.endsWith('.json'));

    const metadataList: ImageMetadata[] = [];
    for (const name of jsonNames) {
      try {
        const result = await Filesystem.readFile({
          path: `${NATIVE_DIR}/${name}`,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
        });
        metadataList.push(JSON.parse(result.data as string));
      } catch {
        // A missing/corrupt sidecar is skipped rather than failing the whole listing.
      }
    }
    return metadataList.sort((a, b) => a.addedAt - b.addedAt);
  } catch (err) {
    throw toImageStorageError(err);
  }
}

function isNativeNotFound(err: unknown): boolean {
  const message =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message ?? '')
      : '';
  return /does not exist|not found|ENOENT/i.test(message);
}

/* ---------------------------------------------------------------------- */
/* Public API                                                             */
/* ---------------------------------------------------------------------- */

export async function saveImageRecord(record: StoredImageRecord): Promise<void> {
  const native = await isNative();
  const storage = native ? 'native' : 'web';
  try {
    if (native) {
      await nativeSaveImageRecord(record);
    } else {
      await webSaveImageRecord(record);
    }
  } catch (err) {
    logger.error(
      'MEDIA',
      'Image save failed',
      err instanceof Error ? err : new Error(String(err)),
      { mimeType: record.mimeType, bytes: record.byteLength, storage },
    );
    throw err;
  }
  logger.info('MEDIA', 'Image saved', {
    imageId: record.id,
    mimeType: record.mimeType,
    bytes: record.byteLength,
    storage,
  });
}

export async function getImageRecord(id: string): Promise<StoredImageRecord | null> {
  if (await isNative()) {
    return nativeGetImageRecord(id);
  }
  return webGetImageRecord(id);
}

export async function getImageBlob(id: string): Promise<Blob | null> {
  const record = await getImageRecord(id);
  if (!record) return null;
  return new Blob([record.data], { type: record.mimeType });
}

export async function getImageDataUrl(id: string): Promise<string | null> {
  const record = await getImageRecord(id);
  if (!record) return null;
  const base64 = arrayBufferToBase64(record.data);
  return `data:${record.mimeType};base64,${base64}`;
}

const warnedMissingImageIds = new Set<string>();

// In-flight getImageUrl resolutions, one per id: two callers racing on the
// same uncached id must share one createObjectURL, or the second overwrites
// the first in the registry and the first URL leaks (never revoked).
const pendingImageUrls = new Map<string, Promise<string | null>>();

export async function getImageUrl(id: string): Promise<string | null> {
  const cached = objectUrlRegistry.get(id);
  if (cached) {
    warnedMissingImageIds.delete(id);
    logger.debug('MEDIA', 'Image resolved', { imageId: id, fromCache: true });
    return cached;
  }

  const pending = pendingImageUrls.get(id);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const blob = await getImageBlob(id);
    if (!blob) {
      if (!warnedMissingImageIds.has(id)) {
        warnedMissingImageIds.add(id);
        logger.warn('MEDIA', 'Image record not found', { imageId: id });
      }
      return null;
    }

    const url = URL.createObjectURL(blob);
    objectUrlRegistry.set(id, url);
    warnedMissingImageIds.delete(id);
    logger.debug('MEDIA', 'Image resolved', { imageId: id, fromCache: false });
    return url;
  })();
  pendingImageUrls.set(id, task);
  try {
    return await task;
  } finally {
    pendingImageUrls.delete(id);
  }
}

export async function deleteImageRecord(id: string): Promise<void> {
  if (await isNative()) {
    await nativeDeleteImageRecord(id);
  } else {
    await webDeleteImageRecord(id);
  }

  const cachedUrl = objectUrlRegistry.get(id);
  if (cachedUrl) {
    URL.revokeObjectURL(cachedUrl);
    objectUrlRegistry.delete(id);
  }
  // A later miss must warn again: the record may have been re-saved since.
  warnedMissingImageIds.delete(id);
  logger.info('STORAGE', 'Image record deleted', { imageId: id });
}

/**
 * List images that WOULD be deleted by prune, without deleting anything.
 * Returns the unreferenced records and their total bytes, so the UI can
 * ask "are you sure?" with a real count first. Throws if the image
 * metadata list fails to load — the caller must show that error, never
 * silently treat "could not list" as "nothing to delete".
 */
export async function listUnreferencedImages(
  state: AppState,
  historyStates: AppState[],
): Promise<{ metadata: ImageMetadata[]; bytes: number }> {
  const keep = collectReferencedImageIds(state);
  for (const snapshot of historyStates) {
    for (const id of collectReferencedImageIds(snapshot)) keep.add(id);
  }
  const all = await listAllImageMetadata();
  for (const meta of all) {
    logger.info('STORAGE', 'Prune candidate', {
      id: meta.id,
      referenced: keep.has(meta.id),
    });
  }
  const unreferenced = all.filter((meta) => !keep.has(meta.id));
  logger.debug('STORAGE', 'Listed unreferenced images', { count: unreferenced.length });
  return {
    metadata: unreferenced,
    bytes: unreferenced.reduce((sum, meta) => sum + meta.byteLength, 0),
  };
}

export async function pruneUnreferencedImages(
  state: AppState,
  historyStates: AppState[],
  onlyIds?: string[],
): Promise<{ deleted: number; bytesFreed: number }> {
  const preview = await listUnreferencedImages(state, historyStates);
  const targets =
    onlyIds === undefined
      ? preview.metadata
      : preview.metadata.filter((meta) => onlyIds.includes(meta.id));
  let deleted = 0;
  let failed = 0;
  let bytesFreed = 0;
  for (const meta of targets) {
    try {
      await deleteImageRecord(meta.id);
      deleted += 1;
      bytesFreed += meta.byteLength;
      logger.info('STORAGE', 'Deleted unreferenced image', {
        id: meta.id,
        fileName: meta.fileName,
        byteLength: meta.byteLength,
      });
    } catch (err) {
      failed += 1;
      logger.warn('STORAGE', 'Failed to delete unreferenced image', {
        id: meta.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  logger.info('STORAGE', 'Pruned unreferenced images', {
    requested: targets.length,
    deleted,
    failed,
    bytesFreed,
  });
  return { deleted, bytesFreed };
}

export async function listAllImageMetadata(): Promise<ImageMetadata[]> {
  if (await isNative()) {
    return nativeListAllImageMetadata();
  }
  return webListAllImageMetadata();
}