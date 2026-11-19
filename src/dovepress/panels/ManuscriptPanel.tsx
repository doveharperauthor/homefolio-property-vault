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
    <div className="flex flex-col h-full w-full max-w-[480px] mx-auto p-4 gap-4 bg-white text-black">
      <div className="flex flex-col gap-2">
        <h2 className="text-[18px] font-bold text-black">Manuscript</h2>
        <p className="text-[15px] text-[rgba(0,0,0,0.6)]">Length: {formatWordCount(count)}</p>
      </div>

      <div className="flex flex-col gap-3 border border-black bg-white p-4">
        <h3 className="text-[16px] font-bold text-black">Bring in your text</h3>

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
          className="w-full cursor-pointer border border-black bg-black text-white text-[15px] font-bold px-4 py-3 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black"
        >
          Upload file
        </label>

        <p className="text-[15px] text-[rgba(0,0,0,0.6)]">Formats: .docx, .txt, .md</p>

        <button
          onClick={handleLoadSample}
          className="w-full border border-black bg-white text-black text-[15px] font-bold px-4 py-3 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black"
        >
          Load sample book
        </button>
      </div>

      <div className="flex flex-col gap-3 flex-1 border border-black bg-white p-4">
        <h3 className="text-[16px] font-bold text-black">Manuscript text</h3>
        <textarea
          className="flex-1 w-full min-h-[400px] p-4 border border-black rounded-none resize-none bg-white text-black text-[15px] leading-relaxed font-mono focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black"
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