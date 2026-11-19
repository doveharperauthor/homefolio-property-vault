import React, { useRef } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { CoverImage } from '../types';

export default function CoverPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const cover = state.cover;

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      const img = new Image();
      img.onload = () => {
        const coverImage: CoverImage = {
          dataUrl,
          fileName: file.name,
          width: img.naturalWidth,
          height: img.naturalHeight,
        };
        dispatch({ type: 'SET_COVER', payload: coverImage });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);

    // Reset so the same file can be re-selected
    e.target.value = '';
  }

  function handleRemove() {
    dispatch({ type: 'REMOVE_COVER' });
  }

  return (
    <div className="p-6 max-w-xl mx-auto space-y-6">
      <h2 className="text-xl font-semibold text-gray-800">Cover Image</h2>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png"
        className="hidden"
        onChange={handleFileChange}
      />

      {cover ? (
        /* ── Cover uploaded state ── */
        <div className="space-y-4">
          <div className="flex justify-center">
            <img
              src={cover.dataUrl}
              alt={cover.fileName}
              className="rounded shadow-md object-contain"
              style={{ maxWidth: '300px', maxHeight: '450px' }}
            />
          </div>

          <p className="text-sm text-gray-600 text-center">
            {cover.fileName} &mdash; {cover.width} &times; {cover.height} px
          </p>

          <div className="flex gap-3 justify-center">
            <button
              onClick={openFilePicker}
              className="px-4 py-2 text-sm rounded border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 transition-colors"
            >
              Replace
            </button>
            <button
              onClick={handleRemove}
              className="px-4 py-2 text-sm rounded border border-red-300 bg-white hover:bg-red-50 text-red-600 transition-colors"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        /* ── No cover state ── */
        <div className="space-y-4">
          <div
            className="border-2 border-dashed border-gray-300 rounded-lg p-10 flex flex-col items-center justify-center gap-4 bg-gray-50 cursor-pointer hover:bg-gray-100 transition-colors"
            onClick={openFilePicker}
          >
            <svg
              className="w-12 h-12 text-gray-400"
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
            <p className="text-sm text-gray-500 text-center">
              Upload a JPG or PNG cover image. Used for the EPUB cover and the PDF cover page.{' '}
              <span className="font-medium">No cover will be auto-generated.</span>
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openFilePicker();
              }}
              className="px-5 py-2 text-sm rounded bg-indigo-600 hover:bg-indigo-700 text-white font-medium transition-colors"
            >
              Choose cover image
            </button>
          </div>
        </div>
      )}

      {/* Sizing note — always visible */}
      <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800">
        <strong>Cover sizing:</strong> For best results, use an image at least 1600 px wide and
        2400 px tall. Portrait orientation only. Your cover will be sized to fill the EPUB cover
        slot and the first page of the PDF.
      </div>
    </div>
  );
}
