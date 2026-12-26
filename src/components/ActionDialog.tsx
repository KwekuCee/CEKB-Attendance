import React, { useEffect, useState } from 'react';
import { Button } from './Button';

export interface ActionDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'destructive';
  mode?: 'confirm' | 'prompt';
  inputLabel?: string;
  inputPlaceholder?: string;
  initialValue?: string;
  inputRequired?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (value?: string) => void;
}

/**
 * Accessible in-app replacement for browser-native confirm() / prompt() dialogs.
 * Safe inside iframes and consistent with the shared CEKB Button & card design tokens.
 */
export const ActionDialog: React.FC<ActionDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  mode = 'confirm',
  inputLabel,
  inputPlaceholder,
  initialValue = '',
  inputRequired = true,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const canConfirm = !busy && (mode !== 'prompt' || !inputRequired || value.trim().length > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    onConfirm(mode === 'prompt' ? value.trim() : undefined);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="action-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className={`w-full max-w-md rounded-3xl border bg-card p-6 shadow-2xl space-y-4 ${
          tone === 'destructive' ? 'border-destructive/40' : 'border-border'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`material-symbols-outlined text-2xl ${
                tone === 'destructive' ? 'text-destructive' : 'text-primary'
              }`}
            >
              {tone === 'destructive' ? 'warning' : mode === 'prompt' ? 'edit_note' : 'help'}
            </span>
            <h3 id="action-dialog-title" className="text-lg font-headline font-bold text-foreground">
              {title}
            </h3>
          </div>
          <Button variant="ghost" onClick={onCancel} disabled={busy} aria-label="Close dialog">
            ✕
          </Button>
        </div>

        <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">{message}</p>

        {mode === 'prompt' && (
          <label className="block space-y-1.5">
            {inputLabel && <span className="text-xs font-semibold text-foreground">{inputLabel}</span>}
            <textarea
              autoFocus
              rows={3}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={inputPlaceholder}
              required={inputRequired}
              className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </label>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!canConfirm}
            className={tone === 'destructive' ? 'bg-destructive! hover:bg-destructive/90! text-white!' : ''}
          >
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </div>
      </form>
    </div>
  );
};
