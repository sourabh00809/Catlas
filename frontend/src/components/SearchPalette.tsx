import { useEffect, useRef, useState } from "react";
import { Crosshair, Loader2, Search, X } from "lucide-react";

import { lineLabel, titleCase } from "../lib/format";
import { cn } from "../lib/utils";
import { nodeVisual } from "../lib/visuals";
import { useAtlasStore } from "../store/useAtlasStore";
import { Badge, Kbd } from "./ui";

export function SearchPalette() {
  const open = useAtlasStore((state) => state.searchOpen);
  const query = useAtlasStore((state) => state.searchQuery);
  const results = useAtlasStore((state) => state.searchResults);
  const loading = useAtlasStore((state) => state.searchLoading);
  const setSearchQuery = useAtlasStore((state) => state.setSearchQuery);
  const closeSearch = useAtlasStore((state) => state.closeSearch);
  const selectNode = useAtlasStore((state) => state.selectNode);
  const focusOn = useAtlasStore((state) => state.focusOn);

  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (open) {
      setActive(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  if (!open) return null;

  const choose = (index: number, focus = false) => {
    const result = results[index];
    if (!result) return;
    void selectNode(result.id);
    if (focus) void focusOn(result.id);
    closeSearch();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-background/70 p-4 pt-[12vh] backdrop-blur-sm"
      onClick={closeSearch}
    >
      <div
        className="panel w-full max-w-xl overflow-hidden shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search size={15} className="shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeSearch();
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((current) => Math.min(results.length - 1, current + 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((current) => Math.max(0, current - 1));
              }
              if (event.key === "Enter") {
                event.preventDefault();
                choose(active, event.shiftKey);
              }
            }}
            placeholder="Search functions, classes, files, routes, tables…"
            className="h-11 flex-1 bg-transparent text-[0.8125rem] outline-none placeholder:text-muted-foreground/70"
            spellCheck={false}
          />
          {loading ? <Loader2 size={14} className="animate-spin text-primary" /> : null}
          <Kbd>Esc</Kbd>
          <button
            type="button"
            onClick={closeSearch}
            className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close search"
          >
            <X size={14} />
          </button>
        </div>

        <div className="subtle-scroll max-h-[52vh] overflow-y-auto p-1.5">
          {!query.trim() ? (
            <div className="px-3 py-6 text-center text-[0.7188rem] text-muted-foreground">
              Type to search every symbol, file, route and data store in the graph.
              <div className="mt-2 text-[0.625rem]">
                <Kbd>↑</Kbd> <Kbd>↓</Kbd> to move · <Kbd>Enter</Kbd> to inspect ·{" "}
                <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> to focus
              </div>
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="px-3 py-6 text-center text-[0.7188rem] text-muted-foreground">
              No symbols match “{query}”.
            </div>
          ) : (
            results.map((result, index) => {
              const visual = nodeVisual(result.type);
              const Icon = visual.icon;
              return (
                <div
                  key={result.id}
                  role="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(index)}
                  className={cn(
                    "group flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2",
                    index === active ? "bg-accent/10 ring-1 ring-inset ring-accent/20" : "hover:bg-muted/60",
                  )}
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm"
                    style={{ backgroundColor: `${visual.color}1f`, color: visual.color }}
                  >
                    <Icon size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[0.75rem] font-medium">{result.name}</span>
                      <Badge tone="default">{result.type}</Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[0.625rem] text-muted-foreground">
                      {result.file_path ? (
                        <span className="truncate font-mono">{lineLabel(result.file_path, result.line)}</span>
                      ) : (
                        <span className="truncate">{titleCase(result.type)}</span>
                      )}
                      {result.description ? (
                        <>
                          <span className="text-border">·</span>
                          <span className="truncate">{result.description}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      choose(index, true);
                    }}
                    className="hidden shrink-0 rounded-sm p-1 text-muted-foreground hover:bg-primary/10 hover:text-primary group-hover:block"
                    title="Focus this node in the graph"
                  >
                    <Crosshair size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
