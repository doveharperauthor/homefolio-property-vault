import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  formatIsbn,
  generateCopyrightMarkdown,
  validateIsbn,
  type CopyrightConfig,
} from '../copyrightGenerator';
import { effectiveFrontMatter, matterPages, resolveOrder } from '../frontMatter';
import { useAppDispatch, useAppState } from '../store';

interface Form {
  title: string;
  author: string;
  year: string;
  edition: string;
  imprint: string;
  location: string;
  website: string;
  isbnEbook: string;
  isbnPaperback: string;
  isbnHardcover: string;
  isbnAudiobook: string;
  fiction: boolean;
  moralRights: boolean;
  aiTrainingProhibited: boolean;
  allRightsReserved: boolean;
  coverDesigner: string;
  editor: string;
  interiorFormatting: string;
}

type IsbnKey = 'isbnEbook' | 'isbnPaperback' | 'isbnHardcover' | 'isbnAudiobook';

const ISBN_FIELDS: { key: IsbnKey; label: string }[] = [
  { key: 'isbnEbook', label: 'eBook ISBN' },
  { key: 'isbnPaperback', label: 'Paperback ISBN' },
  { key: 'isbnHardcover', label: 'Hardcover ISBN' },
  { key: 'isbnAudiobook', label: 'Audiobook ISBN' },
];

const DISCLAIMER_FIELDS: { key: 'fiction' | 'moralRights' | 'aiTrainingProhibited' | 'allRightsReserved'; label: string }[] = [
  { key: 'fiction', label: 'Fiction disclaimer' },
  { key: 'moralRights', label: 'Moral rights notice' },
  { key: 'aiTrainingProhibited', label: 'AI training prohibited notice' },
  { key: 'allRightsReserved', label: 'All rights reserved' },
];

const ISBN_ERROR = 'Enter a valid ISBN-10 or ISBN-13, or leave this field blank.';

const INPUT_CLASS =
  'w-full border border-black dark:border-white rounded-none bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white dark:placeholder:text-[rgba(255,255,255,0.6)]';
const BTN_CLASS = 'min-h-[44px] min-w-[44px] border border-black dark:border-white rounded-none px-4 py-2 text-[15px]';

function toConfig(form: Form): CopyrightConfig {
  return {
    year: Number(form.year) || new Date().getFullYear(),
    authorName: form.author,
    edition: form.edition,
    imprintName: form.imprint,
    publisherLocation: form.location,
    websiteUrl: form.website,
    isbns: {
      ebook: form.isbnEbook,
      paperback: form.isbnPaperback,
      hardcover: form.isbnHardcover,
      audiobook: form.isbnAudiobook,
    },
    disclaimers: {
      fiction: form.fiction,
      moralRights: form.moralRights,
      aiTrainingProhibited: form.aiTrainingProhibited,
      allRightsReserved: form.allRightsReserved,
    },
    credits: {
      coverDesigner: form.coverDesigner,
      editor: form.editor,
      interiorFormatting: form.interiorFormatting,
    },
  };
}

function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  type?: 'text' | 'number';
}) {
  return (
    <label className="mb-4 block">
      <span className="mb-1 block text-[15px] text-black dark:text-white">{props.label}</span>
      <input
        type={props.type ?? 'text'}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={props.onBlur}
        className={INPUT_CLASS}
      />
    </label>
  );
}

export default function CopyrightWizardModal({ onClose }: { onClose: () => void }) {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const [form, setForm] = useState<Form>(() => {
    const fm = effectiveFrontMatter(state);
    const bookTitle = state.books.find((b) => b.id === state.activeBookId)?.title;
    return {
      title: bookTitle || state.frontMatter.title || '',
      author: fm.penName.trim() ? fm.penName : fm.author,
      year: String(new Date().getFullYear()),
      edition: 'First',
      imprint: '',
      location: '',
      website: '',
      isbnEbook: '',
      isbnPaperback: '',
      isbnHardcover: '',
      isbnAudiobook: '',
      fiction: true,
      moralRights: true,
      aiTrainingProhibited: true,
      allRightsReserved: true,
      coverDesigner: '',
      editor: '',
      interiorFormatting: '',
    };
  });
  const [confirming, setConfirming] = useState(false);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const hasExisting = effectiveFrontMatter(state).copyrightText.trim() !== '';
  const anyInvalid = ISBN_FIELDS.some(
    (f) => form[f.key].trim() !== '' && !validateIsbn(form[f.key]),
  );

  const preview = useMemo(() => generateCopyrightMarkdown(form.title, toConfig(form)), [form]);

  const insert = () => {
    const md = generateCopyrightMarkdown(form.title, toConfig(form));
    const nextFm = { ...effectiveFrontMatter(state), copyrightText: md };
    const pageOrder = resolveOrder(matterPages(nextFm), state.frontMatter.pageOrder);
    dispatch({ type: 'SET_FRONT_MATTER', payload: { copyrightText: md, pageOrder } });
    onClose();
    toast.success('Copyright page created and added to front matter.');
  };

  const isbnError = (key: IsbnKey) =>
    form[key].trim() !== '' && !validateIsbn(form[key]);

  const normalizeIsbn = (key: IsbnKey) => {
    const raw = form[key];
    if (raw.trim() !== '' && validateIsbn(raw)) set(key, formatIsbn(raw));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
      <div className="w-full max-w-[480px] max-h-[80dvh] flex flex-col overscroll-contain pb-[env(safe-area-inset-bottom)] bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white rounded-none font-sans text-[15px]">
        <div className="flex items-center justify-between border-b border-black dark:border-white p-4">
          <h2 className="text-[15px] font-bold text-black dark:text-white">Copyright page</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={`${BTN_CLASS} bg-white dark:bg-black text-black dark:text-white`}
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <Field label="Title" value={form.title} onChange={(v) => set('title', v)} />
          <Field label="Author name" value={form.author} onChange={(v) => set('author', v)} />
          <Field
            label="Year"
            type="number"
            value={form.year}
            onChange={(v) => set('year', v)}
          />
          <Field label="Edition" value={form.edition} onChange={(v) => set('edition', v)} />
          <Field label="Imprint name" value={form.imprint} onChange={(v) => set('imprint', v)} />
          <Field
            label="Publisher location"
            value={form.location}
            onChange={(v) => set('location', v)}
          />
          <Field label="Website URL" value={form.website} onChange={(v) => set('website', v)} />

          {ISBN_FIELDS.map((f) => (
            <div key={f.key}>
              <Field
                label={f.label}
                value={form[f.key]}
                onChange={(v) => set(f.key, v)}
                onBlur={() => normalizeIsbn(f.key)}
              />
              {isbnError(f.key) && (
                <p className="mb-4 -mt-2 text-[15px] text-black dark:text-white">{ISBN_ERROR}</p>
              )}
            </div>
          ))}

          <div className="mb-4">
            {DISCLAIMER_FIELDS.map((f) => (
              <label
                key={f.key}
                className="mb-2 flex items-center gap-2 text-[15px] text-black dark:text-white"
              >
                <input
                  type="checkbox"
                  checked={form[f.key]}
                  onChange={(e) => set(f.key, e.target.checked)}
                  className="h-4 w-4 rounded-none border border-black dark:border-white bg-white dark:bg-black dark:accent-white"
                />
                <span>{f.label}</span>
              </label>
            ))}
          </div>

          <Field
            label="Cover designer"
            value={form.coverDesigner}
            onChange={(v) => set('coverDesigner', v)}
          />
          <Field label="Editor" value={form.editor} onChange={(v) => set('editor', v)} />
          <Field
            label="Interior formatting"
            value={form.interiorFormatting}
            placeholder="DovePress"
            onChange={(v) => set('interiorFormatting', v)}
          />

          <label className="mb-4 block">
            <span className="mb-1 block text-[15px] text-black dark:text-white">Preview</span>
            <textarea
              readOnly
              value={preview}
              rows={10}
              className={`${INPUT_CLASS} font-mono`}
            />
          </label>
        </div>

        <div className="border-t border-black dark:border-white p-4">
          {confirming ? (
            <div>
              <p className="mb-4 text-[15px] text-black dark:text-white">
                This replaces the current copyright-page text. Other front and back matter remains
                unchanged.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className={`${BTN_CLASS} bg-white dark:bg-black text-black dark:text-white`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={anyInvalid}
                  onClick={insert}
                  className={`${BTN_CLASS} bg-black dark:bg-white text-white dark:text-black disabled:opacity-50`}
                >
                  Confirm replace
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className={`${BTN_CLASS} bg-white dark:bg-black text-black dark:text-white`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={anyInvalid}
                onClick={() => (hasExisting ? setConfirming(true) : insert())}
                className={`${BTN_CLASS} bg-black dark:bg-white text-white dark:text-black disabled:opacity-50`}
              >
                {hasExisting ? 'Replace Existing Copyright Page' : 'Insert Copyright Page'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
