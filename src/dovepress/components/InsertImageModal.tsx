import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageAlignment } from '../types';
import { optimizeImage, formatBytes, type OptimizedImage } from '../imageOptimizer';
import { saveImageRecord } from '../imageStorage';
import { formatInlineImageToken } from '../markdownInline';
import { toAppError } from '../errors';

const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface InsertImageModalProps {
  chapterTitle: string;
  onClose: () => void;
  onInsert: (token: string) => void;
}

function generateImageId(): string {
  return 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

const alignmentOptions: { value: ImageAlignment; label: string }[] = [
  { value: 'left', label: 'LEFT' },
  { value: 'center', label: 'CENTER' },
  { value: 'right', label: 'RIGHT' },
  { value: 'full', label: 'FULL WIDTH' },
];

const InsertImageModal: React.FC<InsertImageModalProps> = ({ chapterTitle, onClose, onInsert }) => {
  const [altText, setAltText] = useState('');
  const [caption, setCaption] = useState('');
  const [alignment, setAlignment] = useState<ImageAlignment>('center');
  const [optimized, setOptimized] = useState<OptimizedImage | null>(null);
  const [fileName, setFileName] = useState('');
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSaving]);

  const processFile = useCallback(async (file: File) => {
    if (!ACCEPTED_MIME.has(file.type)) {
      setError('Please choose a JPEG, PNG, or WEBP image file.');
      return;
    }
    setError(null);
    setOptimized(null);
    setFileName(file.name);
    setIsOptimizing(true);
    try {
      const result = await optimizeImage(file, file.name);
      setOptimized(result);
    } catch (err) {
      setError(toAppError(err, 'MEDIA').message);
    } finally {
      setIsOptimizing(false);
    }
  }, []);

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void processFile(file);
      e.target.value = '';
    },
    [processFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void processFile(file);
    },
    [processFile]
  );

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const canConfirm = optimized !== null && altText.trim().length > 0 && !isOptimizing && !isSaving;

  const handleConfirm = useCallback(async () => {
    if (!optimized || altText.trim().length === 0) return;
    setIsSaving(true);
    setError(null);
    try {
      const imageId = generateImageId();
      await saveImageRecord({
        id: imageId,
        fileName,
        mimeType: optimized.mimeType,
        width: optimized.width,
        height: optimized.height,
        byteLength: optimized.byteLength,
        aspectRatio: optimized.width / Math.max(optimized.height, 1),
        addedAt: Date.now(),
        data: optimized.data,
      });
      const trimmedCaption = caption.trim();
      const token = formatInlineImageToken({
        imageId,
        altText: altText.trim(),
        ...(trimmedCaption ? { caption: trimmedCaption } : {}),
        alignment,
      });
      onInsert(token);
    } catch (err) {
      setError(toAppError(err, 'MEDIA').message);
      setIsSaving(false);
    }
  }, [optimized, fileName, altText, caption, alignment, onInsert]);

  const buttonBase =
    'h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';
  const buttonSelected = 'bg-black dark:bg-white text-white dark:text-black';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
      <div className="w-full max-w-[480px] max-h-[80vh] flex flex-col bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white">
        <div className="p-4 border-b border-black dark:border-white flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[16px] font-bold text-black dark:text-white uppercase">Insert image</h3>
            <button
              onClick={() => {
                if (!isSaving) onClose();
              }}
              className="shrink-0 w-10 h-10 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[18px] font-bold leading-none hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              aria-label="Close"
            >
              &times;
            </button>
          </div>
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Chapter: {chapterTitle}</p>
        </div>

        <div className="p-4 flex flex-col gap-3 overflow-y-auto flex-1">
          <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            The image is added at the end of the chapter — move it in the Manuscript tab if you need it
            elsewhere.
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp"
            onChange={handleFileInputChange}
            className="hidden"
            data-testid="insert-image-file-input"
          />

          <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            className={`border-2 border-dashed p-4 flex flex-col items-center gap-2 text-center ${
              isDragOver ? 'border-black dark:border-white bg-[rgba(0,0,0,0.05)] dark:bg-[rgba(255,255,255,0.05)]' : 'border-black dark:border-white'
            }`}
          >
            <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              Drag and drop an image here, or
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={buttonBase}
            >
              Choose File
            </button>
          </div>

          {isOptimizing && (
            <p className="text-[13px] text-black dark:text-white">Optimizing…</p>
          )}

          {optimized && !isOptimizing && (
            <p className="text-[13px] text-black dark:text-white" data-testid="optimize-readout">
              Original: {formatBytes(optimized.originalByteLength)} ({optimized.originalWidth}x
              {optimized.originalHeight}) → Optimized: {formatBytes(optimized.byteLength)} (
              {optimized.width}x{optimized.height})
            </p>
          )}

          {error && (
            <p className="text-[13px] text-black dark:text-white" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <label className="text-[15px] font-bold text-black dark:text-white" htmlFor="insert-image-alt">
              Alt Text
            </label>
            <input
              id="insert-image-alt"
              type="text"
              className="w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[15px] focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              placeholder="Describe the image"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-[15px] font-bold text-black dark:text-white" htmlFor="insert-image-caption">
              Caption
            </label>
            <input
              id="insert-image-caption"
              type="text"
              className="w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[15px] focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              placeholder="Optional caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[15px] font-bold text-black dark:text-white">Alignment</span>
            <div className="flex flex-wrap items-center gap-1">
              {alignmentOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setAlignment(opt.value)}
                  className={`${buttonBase} ${alignment === opt.value ? buttonSelected : ''}`}
                  aria-pressed={alignment === opt.value}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-black dark:border-white flex flex-col gap-2">
          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="w-full border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 disabled:opacity-30 disabled:hover:opacity-30 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            {isSaving ? 'Saving…' : 'Confirm'}
          </button>
          <button
            onClick={() => {
              if (!isSaving) onClose();
            }}
            disabled={isSaving}
            className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 disabled:opacity-30 disabled:hover:opacity-30 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default InsertImageModal;