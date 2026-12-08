import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  availableScrivenerOptions,
  buildScrivenerProjection,
  defaultScrivenerOption,
} from '../parsers/scrivenerParser';
import type {
  ScrivenerProject,
  ScrivenerProjection,
  ScrivenerStructureOption,
} from '../parsers/scrivenerParser';

interface ScrivenerImportModalProps {
  project: ScrivenerProject;
  onImport: (projection: ScrivenerProjection) => void;
  onCancel: () => void;
}

const OPTION_LABELS: Record<ScrivenerStructureOption, string> = {
  C: 'Keep structure',
  A: 'Folders as chapters',
  B: 'Every document a chapter',
};

const OPTION_DESCRIPTIONS: Record<ScrivenerStructureOption, string> = {
  C: 'Parts, chapters and scenes stay as they are in Scrivener.',
  A: 'Each folder becomes a chapter; scenes inside join with scene breaks.',
  B: 'Every document becomes its own chapter.',
};

const BUTTON_BASE =
  'border border-black dark:border-white text-[15px] font-bold px-4 py-3 flex-1';
const FILLED = 'bg-black text-white dark:bg-white dark:text-black';
const OUTLINED = 'bg-white text-black dark:bg-black dark:text-white';

function plural(count: number): string {
  return count === 1 ? '' : 's';
}

export function ScrivenerImportModal({ project, onImport, onCancel }: ScrivenerImportModalProps) {
  const [option, setOption] = useState<ScrivenerStructureOption>(() => defaultScrivenerOption(project, false));
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [includeMatter, setIncludeMatter] = useState(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const options = useMemo(
    () => availableScrivenerOptions(project, includeExcluded),
    [project, includeExcluded],
  );
  // Adjust state during render when the option set changes, so no frame renders a vanished option.
  // Converges in one pass: the default is always a member of the current options.
  if (!options.includes(option)) {
    setOption(defaultScrivenerOption(project, includeExcluded));
  }
  const projection = useMemo(
    () => buildScrivenerProjection(project, option, { includeExcluded, includeMatter }),
    [project, option, includeExcluded, includeMatter]
  );

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  const isEmpty = projection.chapterCount === 0;

  const handleImport = () => {
    if (isEmpty) return;
    onImport(projection);
  };

  const summary =
    `${projection.chapterCount} chapter${plural(projection.chapterCount)}` +
    (projection.partCount > 0 ? ` · ${projection.partCount} part${plural(projection.partCount)}` : '') +
    ` · ${projection.totalWords.toLocaleString()} words`;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scrivener-import-title"
      onClick={(e) => {
        if (cardRef.current && !cardRef.current.contains(e.target as Node)) onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const panel = cardRef.current;
        if (!panel) return;
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        const outside = !panel.contains(active);
        if (e.shiftKey && (active === first || outside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || outside)) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[480px] max-h-[90vh] flex flex-col bg-white dark:bg-black border border-black dark:border-white rounded-none text-black dark:text-white"
      >
        <div className="p-4 border-b border-black dark:border-white shrink-0">
          <h2 id="scrivener-import-title" className="text-[16px] font-bold text-black dark:text-white">
            Import Scrivener Project
          </h2>
          <p className="text-[13px] mt-1 break-words">{project.fileName}</p>
          <p className="text-[13px]">{summary}</p>
        </div>

        <div className="p-4 shrink-0">
          <div role="radiogroup" aria-label="Chapter structure" className="flex">
            {options.map((value, index) => {
              const selected = value === option;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setOption(value)}
                  className={`flex-1 border border-black dark:border-white text-[13px] font-bold py-2 px-1 ${
                    index > 0 ? '-ml-px' : ''
                  } ${selected ? FILLED : OUTLINED}`}
                >
                  {OPTION_LABELS[value]}
                </button>
              );
            })}
          </div>
          <p className="text-[13px] mt-2">{OPTION_DESCRIPTIONS[option]}</p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto border-t border-b border-black dark:border-white">
          {isEmpty ? (
            <p className="p-4 text-[14px]">
              {projection.skippedEmpty > 0
                ? 'All chapters with these settings are empty.'
                : 'No chapters with these settings.'}
            </p>
          ) : (
            projection.outline.map((entry, index) => {
              const previousPart = index > 0 ? (projection.outline[index - 1]?.partTitle ?? null) : null;
              const showPart = entry.partTitle !== null && entry.partTitle !== previousPart;
              return (
                <Fragment key={`${index}-${entry.title}`}>
                  {showPart && (
                    <div
                      className={`px-4 py-2 text-[14px] font-bold ${
                        index > 0 ? 'border-t border-black dark:border-white' : ''
                      }`}
                    >
                      {entry.partTitle}
                    </div>
                  )}
                  <div className="px-4 py-3">
                    <div className="text-[14px] font-bold break-words">
                      {`${index + 1}. ${entry.title}`}
                    </div>
                    <div className="text-[12px]">
                      {`${entry.sceneCount} scene${plural(entry.sceneCount)} · ${entry.wordCount.toLocaleString()} words`}
                    </div>
                    {entry.excerpt && (
                      <div
                        className="text-[13px] mt-1"
                        style={{
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {entry.excerpt}
                      </div>
                    )}
                  </div>
                </Fragment>
              );
            })
          )}
        </div>

        {(project.excludedCount > 0 || project.matterCount > 0) && (
          <div className="p-4 flex flex-col gap-2 shrink-0">
            {project.excludedCount > 0 && (
              <label className="flex items-start gap-2 text-[14px] cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-[3px] accent-black dark:accent-white"
                  checked={includeExcluded}
                  onChange={(e) => setIncludeExcluded(e.target.checked)}
                />
                <span>{`Include documents excluded from compile (${project.excludedCount})`}</span>
              </label>
            )}
            {project.matterCount > 0 && (
              <label className="flex items-start gap-2 text-[14px] cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-[3px] accent-black dark:accent-white"
                  checked={includeMatter}
                  onChange={(e) => setIncludeMatter(e.target.checked)}
                />
                <span>{`Include front and back matter (${project.matterCount} document${plural(project.matterCount)})`}</span>
              </label>
            )}
          </div>
        )}

        {project.warnings.length + projection.warnings.length > 0 && (
          <div className="px-4 pb-4 shrink-0 max-h-[20vh] overflow-y-auto">
            <p className="text-[13px] font-bold">Please note:</p>
            {[...project.warnings, ...projection.warnings].map((warning, index) => (
              <p key={index} className="text-[13px]">
                {warning}
              </p>
            ))}
          </div>
        )}

        <div className="p-4 border-t border-black dark:border-white flex gap-2 shrink-0">
          <button ref={cancelRef} type="button" onClick={onCancel} className={`${BUTTON_BASE} ${OUTLINED}`}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={isEmpty}
            className={`${BUTTON_BASE} ${FILLED} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            Import with this structure
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
