import { CheckCircle2, Info, Loader2, TriangleAlert, X } from "lucide-react";

import { cn } from "../lib/utils";
import { useAtlasStore } from "../store/useAtlasStore";

const VARIANT_STYLES = {
  info: "border-accent/30 bg-card",
  success: "border-success/30 bg-card",
  error: "border-destructive/40 bg-card",
} as const;

const VARIANT_ICON = {
  info: <Info size={14} className="text-accent" />,
  success: <CheckCircle2 size={14} className="text-success" />,
  error: <TriangleAlert size={14} className="text-destructive" />,
} as const;

export function Toasts() {
  const toasts = useAtlasStore((state) => state.toasts);
  const dismiss = useAtlasStore((state) => state.dismissToast);

  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-[60] flex w-[320px] max-w-[calc(100vw-1.5rem)] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            "pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 shadow-lg animate-fade-in",
            VARIANT_STYLES[toast.variant],
          )}
          role="status"
        >
          <span className="mt-0.5 shrink-0">{VARIANT_ICON[toast.variant]}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[0.7188rem] font-medium">{toast.title}</div>
            {toast.description ? (
              <div className="mt-0.5 text-[0.6563rem] leading-snug text-muted-foreground">
                {toast.description}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Dismiss"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function JobStrip() {
  const analyzing = useAtlasStore((state) => state.analyzing);
  const job = useAtlasStore((state) => state.job);

  if (!analyzing) return null;

  const progress = Math.max(0, Math.min(1, job?.progress ?? 0));
  const percent = Math.round(progress * 100);

  return (
    <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border bg-accent/5 px-3 text-[0.6563rem] text-muted-foreground">
      <Loader2 size={12} className="animate-spin text-accent" />
      <span className="font-medium text-foreground">
        {job?.stage ? job.stage.replace(/_/g, " ") : "Starting analysis"}
      </span>
      {job?.message ? <span className="truncate">{job.message}</span> : null}
      <div className="ml-auto flex w-40 items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
        <span className="w-8 text-right font-mono">{percent}%</span>
      </div>
    </div>
  );
}
