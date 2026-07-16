"use client";

import { useEffect } from "react";

export interface ToastState {
  msg: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** Transient bottom toast with an optional action ("3 pages deleted — undo"). */
export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [toast, onClose]);

  if (!toast) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 flex items-center gap-4 border border-border bg-card px-4 py-2 text-xs shadow-lg">
      <span>{toast.msg}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          onClick={() => {
            toast.onAction!();
            onClose();
          }}
          className="text-accent hover:underline"
        >
          {toast.actionLabel}
        </button>
      )}
      <button onClick={onClose} className="text-muted-foreground hover:text-accent">
        ✕
      </button>
    </div>
  );
}
