import React, { useRef, useCallback } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { detectChapters, parseDocx, parseTextFile } from '../chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../sample';

function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

function formatWordCount(n: number): string {
  return n.toLocaleString() + ' words';
}

const ManuscriptPanel: React.FC = () => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const rawText: string = state.rawText ?? '';

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      dispatch({ type: 'SET_RAW_TEXT', payload: text });
      const chapters = detectChapters(text);
      dispatch({ type: 'SET_CHAPTERS', payload: chapters });
    },
    [dispatch]
  );

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      let text = '';
      const name = file.name.toLowerCase();

      if (name.endsWith('.docx')) {
        text = await parseDocx(file);
      } else if (name.endsWith('.txt') || name.endsWith('.md')) {
        text = await parseTextFile(file);
      } else {
        alert('Unsupported file type. Please upload a .docx, .txt, or .md file.');
        return;
      }

      dispatch({ type: 'SET_RAW_TEXT', payload: text });
      const chapters = detectChapters(text);
      dispatch({ type: 'SET_CHAPTERS', payload: chapters });

      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [dispatch]
  );

  const handleLoadSample = useCallback(() => {
    const chapters = detectChapters(SAMPLE_MANUSCRIPT);
    dispatch({
      type: 'LOAD_SAMPLE',
      payload: {
        rawText: SAMPLE_MANUSCRIPT,
        chapters,
        frontMatter: SAMPLE_FRONT_MATTER,
      },
    });
  }, [dispatch]);

  const count = wordCount(rawText);

  return (
    <div className="flex flex-col w-full max-w-[480px] mx-auto p-4 gap-4 bg-white text-black">
      <h2 className="text-[18px] font-bold text-black">Manuscript</h2>

      <div className="flex flex-col gap-1 border border-black rounded-none bg-white p-4">
        <p className="text-[15px] text-black">Length: {formatWordCount(count)}</p>
        <p className="text-[15px] text-black">
          Chapters detected: {state.chapters?.length ?? 0}
        </p>
        <p className="text-[15px] text-black">Formats: .docx, .txt, .md</p>
      </div>

      <div className="flex flex-col gap-3 border border-black rounded-none bg-white p-4">
        <h3 className="text-[16px] font-bold text-black">Start a book</h3>

        <input
          ref={fileInputRef}
          type="file"
          accept=".docx,.txt,.md"
          onChange={handleFileUpload}
          className="hidden"
          id="manuscript-file-upload"
        />
        <label
          htmlFor="manuscript-file-upload"
          className="cursor-pointer w-full text-center border border-black rounded-none bg-white text-black px-4 py-3 text-[15px] font-bold hover:opacity-60 focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
        >
          Upload file
        </label>

        <button
          onClick={handleLoadSample}
          className="w-full border border-black rounded-none bg-black text-white px-4 py-3 text-[15px] font-bold hover:opacity-60 focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
        >
          Load sample book
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <label
          htmlFor="manuscript-text"
          className="text-[16px] font-bold text-black"
        >
          Manuscript text
        </label>
        <textarea
          id="manuscript-text"
          className="w-full min-h-[400px] p-4 border border-black rounded-none resize-none bg-white text-black text-[15px] leading-relaxed focus:[outline:2px_solid_#000000] focus:[outline-offset:2px]"
          placeholder="Paste your manuscript here..."
          value={rawText}
          onChange={handleTextChange}
          spellCheck={false}
        />
      </div>

      <p className="text-[15px] text-[rgba(0,0,0,0.6)]">
        Your manuscript is auto-saved in this browser. No account needed.
      </p>
    </div>
  );
};

export default ManuscriptPanel;