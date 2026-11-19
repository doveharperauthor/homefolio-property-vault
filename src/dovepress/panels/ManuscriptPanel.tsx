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
    <div className="flex flex-col h-full p-4 gap-4 max-w-4xl mx-auto w-full">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-800">Manuscript</h2>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-500">{formatWordCount(count)}</span>
          <button
            onClick={handleLoadSample}
            className="text-sm px-3 py-1.5 border border-gray-300 rounded bg-white hover:bg-gray-50 text-gray-700 transition-colors"
          >
            Load sample book
          </button>
        </div>
      </div>

      <div className="flex items-center gap-3">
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
          className="cursor-pointer text-sm px-3 py-1.5 border border-gray-300 rounded bg-white hover:bg-gray-50 text-gray-700 transition-colors"
        >
          Upload file
        </label>
        <span className="text-xs text-gray-400">.docx, .txt, .md</span>
      </div>

      <textarea
        className="flex-1 w-full min-h-[400px] p-4 border border-gray-200 rounded-md resize-none text-gray-800 text-sm leading-relaxed font-mono focus:outline-none focus:ring-2 focus:ring-gray-300 bg-white"
        placeholder="Paste your manuscript here..."
        value={rawText}
        onChange={handleTextChange}
        spellCheck={false}
      />

      <p className="text-xs text-gray-400">
        Your manuscript is auto-saved in this browser. No account needed.
      </p>
    </div>
  );
};

export default ManuscriptPanel;
