import { useEffect } from "react";
import { X } from "lucide-react";

import { cn } from "../lib/utils";
import { edgeTypeLabel } from "../lib/format";
import { EDGE_TYPE_SHORTCUTS } from "../lib/visuals";

interface ShortcutSection {
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}

const mod = typeof navigator !== "undefined" && /mac/i.test(navigator.platform) ? "⌘" : "Ctrl";

const SECTIONS: ShortcutSection[] = [
  {
    title: "Application",
    items: [
      { keys: [`${mod}+K`], label: "Search project" },
      { keys: [`${mod}+O`], label: "Open project folder" },
      { keys: [`${mod}+Shift+N`], label: "New in-app session" },
      { keys: [`${mod}+Shift+F`, "F"], label: "Full-window graph" },
      { keys: ["Esc"], label: "Close overlay / clear selection / restore panels" },
      { keys: ["Shift+?", `${mod}+/`, "F1"], label: "This keyboard shortcuts sheet" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { keys: [`${mod}+B`], label: "Collapse / expand sidebar" },
      { keys: [`${mod}+Shift+B`], label: "Collapse / expand inspector" },
      { keys: [`${mod}+0`], label: "Reset zoom" },
      { keys: [`${mod}++`], label: "Zoom in" },
      { keys: [`${mod}+-`], label: "Zoom out" },
      { keys: ["F11"], label: "Toggle full screen" },
      { keys: ["F5", `${mod}+R`], label: "Reload app" },
    ],
  },
  {
    title: "Graph canvas",
    items: [
      { keys: ["V"], label: "Pan cursor" },
      { keys: ["B"], label: "Box-select" },
      { keys: ["G"], label: "Group selected / rendered contents" },
      { keys: ["Shift+G"], label: "Ungroup" },
      { keys: ["Z"], label: "Frame selection" },
      { keys: ["F"], label: "Full-window graph" },
      { keys: ["i"], label: "Provenance on a card (where shown)" },
      { keys: ["Shift+click"], label: "Add to selection" },
      { keys: ["Middle-drag", "Right-drag"], label: "Pan in box mode" },
      { keys: ["Wheel"], label: "Zoom / scroll pan (viewport-dependent)" },
    ],
  },
  {
    title: "Inspector",
    items: [
      { keys: ["Alt+Left", "Alt+←"], label: "Back to previous inspected item" },
      { keys: ["Pin"], label: "Pin current item" },
      { keys: ["Enter"], label: "Find in current view: open first match" },
    ],
  },
  {
    title: "Relation arrows (top-right legend)",
    items: Object.entries(EDGE_TYPE_SHORTCUTS)
      .sort((a, b) => edgeTypeLabel(a[0]).localeCompare(edgeTypeLabel(b[0])))
      .map(([type, letter]) => ({
        keys: [`Alt+${letter}`],
        label: `Toggle ${edgeTypeLabel(type)} arrows`,
      })),
  },
];

export function KeyboardShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-shortcuts-title"
        className="panel max-h-[86vh] w-full max-w-3xl overflow-hidden p-0 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 id="keyboard-shortcuts-title" className="text-sm font-semibold">Keyboard shortcuts</h2>
            <p className="mt-0.5 text-[0.6875rem] text-muted-foreground">Single-key shortcuts are ignored while typing.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close keyboard shortcuts" className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted"><X size={15} /></button>
        </div>
        <div className="subtle-scroll grid max-h-[calc(86vh-4rem)] gap-4 overflow-auto p-4 sm:grid-cols-2">
          {SECTIONS.map((section) => (
            <section key={section.title} className="rounded-md border border-border/70 bg-muted/30 p-3">
              <h3 className="mb-2 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{section.title}</h3>
              <ul className="space-y-1.5">
                {section.items.map((item) => (
                  <li key={item.label} className="flex items-start justify-between gap-3 text-[0.6875rem]">
                    <span className="min-w-0 text-foreground">{item.label}</span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                      {item.keys.map((keys, index) => (
                        <span key={keys}>
                          {index > 0 ? <span className="mr-1 text-muted-foreground">or</span> : null}
                          {keys.split("+").map((part, partIndex, parts) => (
                            <span key={`${keys}-${part}`}>
                              <kbd className={cn("kbd", part === "Shift" || part === mod ? "text-foreground" : "")}>{part}</kbd>
                              {partIndex < parts.length - 1 ? <span className="mx-px text-muted-foreground">+</span> : null}
                            </span>
                          ))}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
