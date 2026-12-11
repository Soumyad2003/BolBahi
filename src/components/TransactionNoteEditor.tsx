import { useState } from 'react';
import { Check, Pencil, StickyNote, X } from 'lucide-react';
import { MAX_TRANSACTION_NOTE_LENGTH } from '../../shared/shopUtils';

interface TransactionNoteEditorProps {
  transactionId: string;
  note?: string;
  onSaveNote: (transactionId: string, note: string) => Promise<void>;
}

export function TransactionNoteEditor({
  transactionId,
  note = '',
  onSaveNote,
}: TransactionNoteEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draftNote, setDraftNote] = useState(note);
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setDraftNote(note);
    setEditing(true);
  };

  const handleSave = async (nextValue = draftNote) => {
    setSaving(true);
    try {
      await onSaveNote(transactionId, nextValue);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div
        data-testid={`tx-note-editor-${transactionId}`}
        className="pt-1.5 space-y-1.5"
      >
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            maxLength={MAX_TRANSACTION_NOTE_LENGTH}
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSave();
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            placeholder="Short private note for yourself..."
            aria-label="Personal note for this bill"
            className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-amber-300 bg-amber-50/40 focus:bg-white focus:border-emerald-600 focus:outline-none text-xs text-stone-900"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            aria-label="Save note"
            className="h-9 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{saving ? '...' : 'Save'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => setEditing(false)}
            aria-label="Cancel note edit"
            className="h-9 w-9 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-600 inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex items-center justify-between text-[11px] text-stone-400">
          <span>Private note · never sent on WhatsApp</span>
          <div className="flex items-center gap-2">
            {note && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('')}
                className="text-red-600 hover:text-red-700 font-medium cursor-pointer"
              >
                Remove note
              </button>
            )}
            <span className="font-mono tabular-nums">
              {draftNote.length}/{MAX_TRANSACTION_NOTE_LENGTH}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (note) {
    return (
      <div
        data-testid={`tx-note-display-${transactionId}`}
        className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50/80 border border-amber-200/80 text-xs text-amber-950"
      >
        <div className="flex items-start gap-1.5 min-w-0">
          <StickyNote className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <p className="min-w-0 break-words leading-snug">
            <span className="font-semibold text-amber-900">Note:</span> {note}
          </p>
        </div>
        <button
          type="button"
          onClick={openEditor}
          aria-label="Edit note"
          className="text-amber-800 hover:text-amber-950 font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
          <span>Edit</span>
        </button>
      </div>
    );
  }

  return (
    <div className="pt-0.5">
      <button
        type="button"
        onClick={openEditor}
        data-testid={`tx-add-note-${transactionId}`}
        className="text-xs font-medium text-stone-500 hover:text-stone-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
      >
        <StickyNote className="w-3.5 h-3.5" />
        <span>+ Add note</span>
      </button>
    </div>
  );
}
