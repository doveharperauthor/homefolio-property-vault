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
    <div className="flex flex-col w-full max-w-[480px] mx-auto p-4 gap-4 bg-white text-black">
      <h2 className="text-[18px] font-bold text-black">Cover Image</h2>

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
        <div className="flex flex-col gap-4 border border-black rounded-none bg-white p-4">
          <h3 className="text-[16px] font-bold text-black">Current cover</h3>

          <div className="flex justify-center border border-black rounded-none bg-white p-4">
            <img
              src={cover.dataUrl}
              alt={cover.fileName}
              className="rounded-none object-contain"
              style={{ maxWidth: '300px', maxHeight: '450px' }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-[15px] text-black break-words">File: {cover.fileName}</p>
            <p className="text-[15px] text-black">Width: {cover.width} px</p>
            <p className="text-[15px] text-black">Height: {cover.height} px</p>
          </div>

          <div className="flex flex-col gap-3">
            <button
              onClick={openFilePicker}
              className="w-full border border-black rounded-none bg-white text-black px-4 py-3 text-[15px] font-bold hover:opacity-60 focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
            >
              Replace
            </button>
            <button
              onClick={handleRemove}
              className="w-full border border-black rounded-none bg-black text-white px-4 py-3 text-[15px] font-bold hover:opacity-60 focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        /* ── No cover state ── */
        <div
          className="flex flex-col items-center gap-4 border border-black rounded-none bg-white p-4 cursor-pointer hover:opacity-60"
          onClick={openFilePicker}
        >
          <h3 className="text-[16px] font-bold text-black w-full">No cover uploaded</h3>

          <svg
            className="w-12 h-12 text-black"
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

          <p className="text-[15px] text-[rgba(0,0,0,0.6)]">
            Upload a JPG or PNG cover image. Used for the EPUB cover and the PDF cover page.{' '}
            <span className="font-bold text-black">No cover will be auto-generated.</span>
          </p>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openFilePicker();
            }}
            className="w-full border border-black rounded-none bg-black text-white px-4 py-3 text-[15px] font-bold hover:opacity-60 focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
          >
            Choose cover image
          </button>
        </div>
      )}

      {/* Sizing note — always visible */}
      <div className="flex flex-col gap-2 border border-black rounded-none bg-white p-4">
        <h3 className="text-[16px] font-bold text-black">Cover sizing</h3>
        <p className="text-[15px] text-black">
          For best results, use an image at least 1600 px wide and 2400 px tall. Portrait
          orientation only. Your cover will be sized to fill the EPUB cover slot and the first page
          of the PDF.
        </p>
      </div>
    </div>
  );
}