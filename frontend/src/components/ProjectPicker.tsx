import { useEffect, useState } from "react";
import {
  ArrowUp,
  Check,
  Folder,
  FolderGit2,
  FolderOpen,
  HardDrive,
  Home,
  Loader2,
  TriangleAlert,
  X,
} from "lucide-react";

import { shortPath } from "../lib/format";
import { cn } from "../lib/utils";
import { useAtlasStore } from "../store/useAtlasStore";
import { Badge, Button, Spinner } from "./ui";

export function ProjectPicker() {
  const open = useAtlasStore((state) => state.pickerOpen);
  const closePicker = useAtlasStore((state) => state.closePicker);
  const listing = useAtlasStore((state) => state.fsListing);
  const loading = useAtlasStore((state) => state.fsLoading);
  const error = useAtlasStore((state) => state.fsError);
  const browseFs = useAtlasStore((state) => state.browseFs);
  const createProjectFromPath = useAtlasStore((state) => state.createProjectFromPath);
  const creating = useAtlasStore((state) => state.creatingProject);
  const projects = useAtlasStore((state) => state.projects);
  const selectedProjectId = useAtlasStore((state) => state.selectedProjectId);
  const selectProject = useAtlasStore((state) => state.selectProject);

  const [pathInput, setPathInput] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    if (listing) setPathInput(listing.path);
  }, [listing]);

  useEffect(() => {
    if (!open) {
      setName("");
    }
  }, [open]);

  if (!open) return null;

  const currentPath = listing?.path ?? "";

  const submit = () => {
    if (!currentPath) return;
    void createProjectFromPath(currentPath, name);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-sm"
      onClick={closePicker}
    >
      <div
        className="panel flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/15 text-primary">
            <FolderGit2 size={15} />
          </span>
          <div>
            <div className="text-[0.8125rem] font-semibold">Choose a project</div>
            <div className="text-[0.625rem] text-muted-foreground">
              Pick a folder to analyze in place.
            </div>
          </div>
          <Button variant="ghost" size="icon" className="ml-auto" onClick={closePicker}>
            <X size={16} />
          </Button>
        </div>

        {projects.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
            <span className="mr-1 text-[0.625rem] uppercase tracking-wide text-muted-foreground">
              Existing
            </span>
            {projects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => {
                  void selectProject(project.id);
                  closePicker();
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6563rem] transition-colors",
                  project.id === selectedProjectId
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-border bg-background/40 text-muted-foreground hover:border-accent/30 hover:text-foreground",
                )}
                title={project.root_path}
              >
                {project.id === selectedProjectId ? <Check size={10} /> : <Folder size={10} />}
                {project.name}
              </button>
            ))}
          </div>
        ) : null}

        {/* Path bar */}
        <div className="flex items-center gap-1.5 border-b border-border px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            title="Parent folder"
            disabled={!listing?.parent}
            onClick={() => listing?.parent && void browseFs(listing.parent)}
          >
            <ArrowUp size={14} />
          </Button>
          <Button variant="ghost" size="icon" title="Home folder" onClick={() => void browseFs("")}>
            <Home size={14} />
          </Button>
          <div className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border bg-background/50 px-2">
            <HardDrive size={12} className="shrink-0 text-muted-foreground" />
            <input
              value={pathInput}
              onChange={(event) => setPathInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void browseFs(pathInput);
              }}
              spellCheck={false}
              className="h-8 w-full bg-transparent font-mono text-[0.6875rem] outline-none"
              placeholder="C:\path\to\project"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => void browseFs(pathInput)}>
            Go
          </Button>
          {window.codeAtlasDesktop ? (
            <Button
              variant="outline"
              size="sm"
              title="Browse folders on this machine"
              onClick={() => {
                void window.codeAtlasDesktop?.pickFolder().then((picked) => {
                  if (picked) {
                    setPathInput(picked);
                    void browseFs(picked);
                  }
                });
              }}
            >
              Browse
            </Button>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Roots */}
          <div className="hidden w-44 shrink-0 flex-col gap-0.5 border-r border-border p-2 md:flex">
            <div className="px-1 pb-1 text-[0.5938rem] uppercase tracking-wide text-muted-foreground">
              Drives
            </div>
            {(listing?.roots ?? []).map((root) => (
              <button
                key={root}
                type="button"
                onClick={() => void browseFs(root)}
                className={cn(
                  "flex items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[0.6875rem] transition-colors",
                  currentPath === root
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
                title={root}
              >
                <HardDrive size={12} className="shrink-0" />
                <span className="truncate font-mono">{root}</span>
              </button>
            ))}
            {!listing && loading ? (
              <div className="flex items-center gap-1.5 px-2 py-1 text-[0.6563rem] text-muted-foreground">
                <Spinner /> Loading…
              </div>
            ) : null}
          </div>

          {/* Folders */}
          <div className="subtle-scroll min-h-[220px] flex-1 overflow-y-auto p-2">
            {loading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 size={14} className="animate-spin text-primary" /> Reading folder…
              </div>
            ) : error ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-destructive">
                <TriangleAlert size={18} />
                {error}
              </div>
            ) : listing && listing.entries.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                No subfolders here. You can still analyze this folder.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                {listing?.entries.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => void browseFs(entry.path)}
                    className={cn(
                      "flex items-center gap-2 rounded-sm border border-transparent px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-muted/60",
                      entry.is_project_hint && "border-border/70 bg-background/30",
                    )}
                    title={entry.path}
                  >
                    <Folder
                      size={14}
                      className={cn("shrink-0", entry.is_project_hint ? "text-primary" : "text-muted-foreground")}
                    />
                    <span className="min-w-0 flex-1 truncate text-[0.7188rem]">{entry.name}</span>
                    {entry.is_project_hint ? <Badge tone="primary">project</Badge> : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[0.625rem] text-muted-foreground">
              <FolderOpen size={11} />
              Selected folder
            </div>
            <div className="truncate font-mono text-[0.6875rem]" title={currentPath}>
              {currentPath ? shortPath(currentPath, 5) : "—"}
            </div>
          </div>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Project name (optional)"
            className="h-8 rounded-md border border-border bg-background/50 px-2 text-[0.6875rem] outline-none sm:w-44"
          />
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={closePicker}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!currentPath || creating}
              onClick={submit}
            >
              {creating ? <Spinner /> : <FolderGit2 size={13} />}
              {creating ? "Analyzing…" : "Analyze this folder"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
