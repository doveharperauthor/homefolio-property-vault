import React, { useEffect, useRef, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { optimizeImage } from '../imageOptimizer';
import { saveImageRecord, deleteImageRecord, getImageUrl } from '../imageStorage';
import { toAppError } from '../errors';
import { logger } from '../logger';
import type { StoredImageRecord } from '../types';

export default function CoverPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const cover = state.cover;
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!cover) {
      setResolvedSrc(null);
      return;
    }
    if (cover.imageId) {
      setResolvedSrc(null);
      void getImageUrl(cover.imageId)
        .then((url) => {
          if (cancelled) return;
          setResolvedSrc(url ?? cover.dataUrl ?? null);
        })
        .catch((err) => {
          logger.warn('MEDIA', 'Cover image could not be resolved from storage; showing inline fallback', {
            error: err instanceof Error ? err.message : String(err),
          });
          if (!cancelled) setResolvedSrc(cover.dataUrl ?? null);
        });
    } else {
      setResolvedSrc(cover.dataUrl ?? null);
    }
    return () => {
      cancelled = true;
    };
  }, [cover?.imageId, cover?.dataUrl]);

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const optimized = await optimizeImage(file, file.name);
      const imageId = 'img_cover_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const record: StoredImageRecord = {
        id: imageId,
        fileName: file.name,
        mimeType: optimized.mimeType,
        width: optimized.width,
        height: optimized.height,
        byteLength: optimized.byteLength,
        aspectRatio: optimized.width / Math.max(optimized.height, 1),
        addedAt: Date.now(),
        data: optimized.data,
      };
      await saveImageRecord(record);
      dispatch({
        type: 'SET_COVER',
        payload: {
          imageId,
          fileName: file.name,
          width: optimized.width,
          height: optimized.height,
        },
      });
    } catch (err) {
      logger.error('MEDIA', 'Cover image upload failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      dispatch({ type: 'SET_STORAGE_ERROR', payload: toAppError(err, 'MEDIA') });
    }
  }

  async function handleRemove() {
    const imageId = cover?.imageId;
    dispatch({ type: 'REMOVE_COVER' });
    if (imageId) {
      try {
        await deleteImageRecord(imageId);
      } catch (err) {
        logger.error('MEDIA', 'Cover binary could not be deleted; cover removed from project anyway', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return (
    <div className="w-full max-w-[480px] min-h-full mx-auto p-4 pb-24 flex flex-col gap-4 bg-white dark:bg-black text-black dark:text-white">
      <h2 className="text-[18px] font-bold text-black dark:text-white">Cover Image</h2>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />

      {cover ? (
        /* ── Cover uploaded state ── */
        <div className="border border-black dark:border-white bg-white dark:bg-black p-4 flex flex-col gap-4 text-black dark:text-white">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Current cover</h3>

          <div className="flex justify-center">
            {resolvedSrc ? (
              <img
                src={resolvedSrc}
                alt={cover.fileName}
                className="border border-black dark:border-white object-contain"
                style={{ maxWidth: '300px', maxHeight: '450px' }}
              />
            ) : (
              <div
                className="border border-black dark:border-white flex items-center justify-center text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] p-4 text-center break-all"
                style={{ width: '300px', height: '450px' }}
              >
                {cover.fileName}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-[15px] text-black dark:text-white break-all">File: {cover.fileName}</p>
            <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Width: {cover.width} px</p>
            <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Height: {cover.height} px</p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              onClick={openFilePicker}
              className="w-full border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Replace
            </button>
            <button
              onClick={handleRemove}
              className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        /* ── No cover state ── */
        <div
          className="border border-black dark:border-white bg-white dark:bg-black p-4 flex flex-col items-center gap-4 cursor-pointer hover:opacity-60 text-black dark:text-white"
          onClick={openFilePicker}
        >
          <svg
            className="w-12 h-12 text-black dark:text-white"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] text-center">
            Upload a JPG or PNG cover image. Used for the EPUB cover and the PDF cover page.{' '}
            <span className="font-bold text-black dark:text-white">No cover will be auto-generated.</span>
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openFilePicker();
            }}
            className="w-full border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Choose cover image
          </button>
        </div>
      )}

      {/* Sizing note — always visible */}
      <div className="border border-black dark:border-white bg-white dark:bg-black p-4 flex flex-col gap-2 text-black dark:text-white">
        <h3 className="text-[16px] font-bold text-black dark:text-white">Cover sizing</h3>
        <p className="text-[15px] text-black dark:text-white">
          For best results, use an image at least 1600 px wide and 2400 px tall. Portrait orientation
          only. Your cover will be sized to fill the EPUB cover slot and the first page of the PDF.
        </p>
      </div>
    </div>
  );
}