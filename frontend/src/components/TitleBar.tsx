import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccountDialog } from "./AccountDialog";
import { CircleUserRound, Download, Menu, Plus, X } from "lucide-react";

import { KeyboardShortcutsDialog } from "./KeyboardShortcutsDialog";
import { cn, safeStorageGet, safeStorageSet } from "../lib/utils";
import type { AccountState, SnapLayout, UpdateState } from "../desktop";
import { selectSelectedProject, useAtlasStore, type WorkspaceTab } from "../store/useAtlasStore";

/**
 * Window-caption glyphs drawn at the standard Windows 10/11 metric (10×10 px).
 * Using our own paths instead of the generic 24×24 icon set keeps the
 * minimize/maximize/restore/close marks the same visual weight and centering as
 * the operating system, so the buttons feel native in a custom title bar.
 */
function SnapLayoutsPopup({ onPick }: { onPick: (layout: SnapLayout) => void }) {
  const half = (
    <>
      <span className="bg-accent/35" />
      <span className="bg-muted" />
    </>
  );
  const quadrant = (filled: number) => (
    <>
      <span className={filled === 0 ? "bg-accent/35" : "bg-muted"} />
      <span className={filled === 1 ? "bg-accent/35" : "bg-muted"} />
      <span className={filled === 2 ? "bg-accent/35" : "bg-muted"} />
      <span className={filled === 3 ? "bg-accent/35" : "bg-muted"} />
    </>
  );
  const layouts: Array<{ id: SnapLayout; label: string; className: string; content: ReactNode }> = [
    { id: "left-half", label: "Left half", className: "flex", content: half },
    { id: "right-half", label: "Right half", className: "flex flex-row-reverse", content: half },
    { id: "maximize", label: "Maximize", className: "", content: <span className="bg-accent/35 col-span-2 row-span-2" /> },
    { id: "top-left", label: "Top left", className: "grid grid-cols-2 grid-rows-2", content: quadrant(0) },
    { id: "top-right", label: "Top right", className: "grid grid-cols-2 grid-rows-2", content: quadrant(1) },
    { id: "bottom-left", label: "Bottom left", className: "grid grid-cols-2 grid-rows-2", content: quadrant(2) },
    { id: "bottom-right", label: "Bottom right", className: "grid grid-cols-2 grid-rows-2", content: quadrant(3) },
  ];
  return (
    <div
      role="menu"
      aria-label="Snap layouts"
      className="titlebar-no-drag absolute right-[46px] top-full z-[80] mt-1 w-[14rem] rounded-lg border border-border bg-card p-2 shadow-2xl"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="mb-1 px-1 text-[0.6875rem] font-medium text-muted-foreground">Snap layouts</div>
      <div className="grid grid-cols-3 gap-1.5">
        {layouts.map((layout) => (
          <button
            key={layout.id}
            type="button"
            role="menuitem"
            aria-label={layout.label}
            title={layout.label}
            onClick={() => onPick(layout.id)}
            className="flex h-10 items-center justify-center rounded-md border border-border bg-background p-1 hover:border-accent/50 hover:bg-muted"
          >
            <span className={cn("grid h-6 w-8 gap-0.5 overflow-hidden rounded-sm border border-border", layout.className)}>
              {layout.content}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function CaptionGlyph({ kind }: { kind: "minimize" | "maximize" | "restore" | "close" }) {
  if (kind === "minimize") {
    return (
      <svg width={10} height={10} viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">
        <path d="M0 5h10" stroke="currentColor" strokeWidth={1} />
      </svg>
    );
  }
  if (kind === "maximize") {
    return (
      <svg width={10} height={10} viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">
        <rect x={0.5} y={0.5} width={9} height={9} stroke="currentColor" strokeWidth={1} />
      </svg>
    );
  }
  if (kind === "restore") {
    return (
      <svg width={10} height={10} viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">
        <rect x={0.5} y={2.5} width={7} height={7} stroke="currentColor" strokeWidth={1} />
        <path d="M2.5 2.5V0.5h7v7h-2" stroke="currentColor" strokeWidth={1} />
      </svg>
    );
  }
  return (
    <svg width={10} height={10} viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">
      <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeWidth={1} />
    </svg>
  );
}

interface MenuItem {
  type?: "separator";
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect?: () => void;
}

interface MenuDefinition {
  id: string;
  label: string;
  items: MenuItem[];
}

/** Deterministic, distinct avatar color per first letter (no green dot). */
const AVATAR_COLORS = [
  "#6B8FFF",
  "#3FBF74",
  "#D9A514",
  "#22B8A6",
  "#E8792E",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
  "#F59E0B",
  "#3B82F6",
  "#EF4444",
  "#84CC16",
  "#A78BFA",
  "#F472B6",
];

function avatarFor(label: string): { letter: string; color: string } {
  const letter = (label.trim().charAt(0) || "?").toUpperCase();
  const color = AVATAR_COLORS[letter.charCodeAt(0) % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
  return { letter, color };
}

export function TitleBar() {
  const bridge = typeof window !== "undefined" ? window.codeAtlasDesktop : undefined;
  const isDesktop = Boolean(bridge?.isDesktop);
  const isMac = bridge?.platform === "darwin";
  const nativeCaption = Boolean(bridge?.nativeCaption);

  const project = useAtlasStore(selectSelectedProject);
  const analyzing = useAtlasStore((state) => state.analyzing);
  const openPicker = useAtlasStore((state) => state.openPicker);
  const analyze = useAtlasStore((state) => state.analyze);
  const openSearch = useAtlasStore((state) => state.openSearch);
  const toggleTheme = useAtlasStore((state) => state.toggleTheme);
  const graphFullscreen = useAtlasStore((state) => state.graphFullscreen);
  const toggleGraphFullscreen = useAtlasStore((state) => state.toggleGraphFullscreen);

  // Multiple in-app sessions inside one app window.
  const projects = useAtlasStore((state) => state.projects);
  const tabs = useAtlasStore((state) => state.tabs);
  const activeTabId = useAtlasStore((state) => state.activeTabId);
  const selectedProjectId = useAtlasStore((state) => state.selectedProjectId);
  const newTab = useAtlasStore((state) => state.newTab);
  const switchTab = useAtlasStore((state) => state.switchTab);
  const closeTab = useAtlasStore((state) => state.closeTab);
  const renameTab = useAtlasStore((state) => state.renameTab);

  const [menuOpen, setMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountState, setAccountState] = useState<AccountState>({ supported: false, status: "disabled" });
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameCancelledRef = useRef(false);
  const [snapLayoutsOpen, setSnapLayoutsOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateState>({
    status: "disabled",
    supported: false,
    version: null,
    progress: null,
    error: null,
    releaseNotes: null,
    currentVersion: "",
  });
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    typeof window === "undefined" ? null : safeStorageGet("code-atlas-dismissed-update-version"),
  );
  const rootRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let unsubscribe: (() => void) | undefined;
    // Guard the newer bridge surface so reloading a window created by an older
    // preload cannot throw before the app is restarted.
    if (bridge.window) {
      void bridge.window.isMaximized().then(setMaximized).catch(() => undefined);
      unsubscribe = bridge.window.onState((state) => setMaximized(state.maximized));
    }
    return unsubscribe;
  }, [bridge]);

  // Optional real account provider; no local/fake identity is invented.
  const accountBridge = bridge?.account;
  useEffect(() => {
    if (!accountBridge) return;
    void accountBridge.current().then(setAccountState).catch((error) => {
      setAccountState({ supported: true, status: "error", error: error instanceof Error ? error.message : String(error) });
    });
    return accountBridge.onState?.(setAccountState);
  }, [accountBridge]);

  // Optional app updater (renderer mirrors main-process state; unsupported
  // builds keep an honest disabled control instead of faking an update).
  const updateBridge = bridge?.update;
  useEffect(() => {
    if (!updateBridge) return;
    void updateBridge.current().then(setUpdateState).catch(() => undefined);
    return updateBridge.onState(setUpdateState);
  }, [updateBridge]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!isDesktop) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void openPicker();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDesktop, openPicker]);

  // Shared application accelerators for frameless Windows/Linux and macOS.
  useEffect(() => {
    if (!isDesktop) return;
    const run = (action: string) => void bridge?.menuAction?.(action);
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";
      const key = event.key.toLowerCase();
      const mod = event.metaKey || event.ctrlKey;
      if (event.key === "F1") {
        event.preventDefault();
        setShortcutsOpen((current) => !current);
        return;
      }
      if (!mod && event.key === "?" && event.shiftKey && !typing) {
        event.preventDefault();
        setShortcutsOpen((current) => !current);
        return;
      }
      if (mod && key === "/" && !typing) {
        event.preventDefault();
        setShortcutsOpen((current) => !current);
        return;
      }
      if (typing) return;
      if (mod && event.key === "0") { event.preventDefault(); run("zoom-reset"); }
      else if (mod && (event.key === "+" || event.key === "=" || event.key === "Add")) { event.preventDefault(); run("zoom-in"); }
      else if (mod && (event.key === "-" || event.key === "_" || event.key === "Subtract")) { event.preventDefault(); run("zoom-out"); }
      else if (event.key === "F11") { event.preventDefault(); run("fullscreen"); }
      else if (event.key === "F5") { event.preventDefault(); run("reload"); }
      else if (mod && key === "r") { event.preventDefault(); run("reload"); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bridge, isDesktop]);

  // New in-app session shortcut.
  useEffect(() => {
    if (!isDesktop) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        newTab();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDesktop, newTab]);

  const menus = useMemo<MenuDefinition[]>(() => {
    const mod = isMac ? "⌘" : "Ctrl";
    const run = (action: string) => {
      void bridge?.menuAction?.(action);
    };
    const windowAction = (action: "minimize" | "toggleMaximize" | "close") => {
      if (!bridge?.window) return;
      if (action === "minimize") void bridge.window.minimize();
      else if (action === "toggleMaximize") void bridge.window.toggleMaximize();
      else void bridge.window.close();
    };
    return [
      {
        id: "file",
        label: "File",
        items: [
          { label: "Open Project Folder…", shortcut: `${mod}+O`, onSelect: () => void openPicker() },
          {
            label: "Re-analyze Project",
            disabled: !project || analyzing,
            onSelect: () => void analyze(false),
          },
          {
            label: "Full Re-analysis",
            disabled: !project || analyzing,
            onSelect: () => void analyze(true),
          },
          { type: "separator" },
          { label: "Close Window", shortcut: "Alt+F4", onSelect: () => windowAction("close") },
        ],
      },
      {
        id: "edit",
        label: "Edit",
        items: [
          { label: "Undo", shortcut: `${mod}+Z`, onSelect: () => run("undo") },
          { label: "Redo", shortcut: `${mod}+Shift+Z`, onSelect: () => run("redo") },
          { type: "separator" },
          { label: "Cut", shortcut: `${mod}+X`, onSelect: () => run("cut") },
          { label: "Copy", shortcut: `${mod}+C`, onSelect: () => run("copy") },
          { label: "Paste", shortcut: `${mod}+V`, onSelect: () => run("paste") },
          { label: "Select All", shortcut: `${mod}+A`, onSelect: () => run("select-all") },
        ],
      },
      {
        id: "view",
        label: "View",
        items: [
          { label: "Search Project…", shortcut: `${mod}+K`, disabled: !project, onSelect: openSearch },
          { label: "Toggle Light / Dark Theme", onSelect: toggleTheme },
          {
            label: graphFullscreen ? "Exit Full-Window Graph" : "Full-Window Graph",
            shortcut: `${mod}+Shift+F`,
            disabled: !project,
            onSelect: toggleGraphFullscreen,
          },
          { type: "separator" },
          { label: "Zoom In", shortcut: `${mod}++`, onSelect: () => run("zoom-in") },
          { label: "Zoom Out", shortcut: `${mod}+-`, onSelect: () => run("zoom-out") },
          { label: "Reset Zoom", shortcut: `${mod}+0`, onSelect: () => run("zoom-reset") },
          { label: "Toggle Full Screen", shortcut: "F11", onSelect: () => run("fullscreen") },
          { type: "separator" },
          { label: "Reload", shortcut: "F5", onSelect: () => run("reload") },
          { label: "Developer Tools", shortcut: `${mod}+Shift+I`, onSelect: () => run("devtools") },
        ],
      },
      {
        id: "window",
        label: "Window",
        items: [
          {
            label: "New Session",
            shortcut: `${mod}+Shift+N`,
            onSelect: newTab,
          },
          { type: "separator" },
          { label: "Minimize", onSelect: () => windowAction("minimize") },
          {
            label: maximized ? "Restore" : "Maximize",
            onSelect: () => windowAction("toggleMaximize"),
          },
          { type: "separator" },
          { label: "Close", shortcut: "Alt+F4", onSelect: () => windowAction("close") },
        ],
      },
      {
        id: "help",
        label: "Help",
        items: [
          { label: "Keyboard shortcuts", shortcut: "Shift+?", onSelect: () => setShortcutsOpen(true) },
          { type: "separator" },
          {
            label: "Check for updates",
            disabled: !updateState.supported,
            onSelect: () => void bridge?.update?.check(),
          },
          {
            label: updateState.channel === "beta" ? "Switch to stable updates" : "Switch to beta updates",
            disabled: !updateState.supported || !bridge?.update?.setChannel,
            onSelect: () =>
              void bridge?.update?.setChannel?.(updateState.channel === "beta" ? "stable" : "beta"),
          },
          { type: "separator" },
          { label: "About Catlas", onSelect: () => run("about") },
        ],
      },
    ];
  }, [
    analyzing,
    bridge,
    graphFullscreen,
    isMac,
    maximized,
    newTab,
    openPicker,
    openSearch,
    project,
    toggleTheme,
    toggleGraphFullscreen,
    analyze,
    updateState,
  ]);

  if (!isDesktop || !bridge) return null;

  const tabLabel = (tab: WorkspaceTab): string => {
    if (tab.title) return tab.title;
    const pid =
      tab.id === activeTabId ? selectedProjectId : tab.snapshot.selectedProjectId;
    return projects.find((project) => project.id === pid)?.name ?? "New session";
  };

  const updateStatus = updateState.status;
  const updateChecking = updateStatus === "checking";
  const updateDownloading = updateStatus === "downloading";
  const updateAvailable = updateStatus === "available";
  const updateDownloaded = updateStatus === "downloaded";
  const updateReady = updateAvailable || updateDownloaded;
  const updateSuppressed =
    updateReady && dismissedUpdateVersion !== null && dismissedUpdateVersion === updateState.version;
  const updateLabel = updateChecking
    ? "Checking…"
    : updateDownloading
      ? `Downloading${updateState.progress === null ? "…" : ` ${updateState.progress}%`}`
      : updateDownloaded
        ? "Restart to update"
        : updateAvailable
          ? "Update available"
          : "Update";
  const updateTitle = updateDownloaded
    ? `Restart to install ${updateState.version ?? "the downloaded update"}`
    : updateAvailable
      ? `Update ${updateState.version ?? "available"} is ready${updateState.releaseNotes ? `\n\n${updateState.releaseNotes}` : ""}`
      : updateState.supported
        ? updateChecking || updateDownloading
          ? updateLabel
          : "Check for updates"
        : updateState.error ?? "Check for updates (not configured in this build)";

  return (
    <>
      <header
        ref={rootRef}
        className={cn(
          "titlebar-drag relative z-50 flex h-[40px] shrink-0 select-none items-center border-b border-border bg-card/95",
          isMac ? "pl-[76px]" : "pl-3",
        )}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest(".titlebar-no-drag")) return;
        void bridge.window?.toggleMaximize();
      }}
      onContextMenu={(event) => {
        if (nativeCaption) return;
        if (!bridge.window?.systemMenu) return;
        event.preventDefault();
        event.stopPropagation();
        void bridge.window.systemMenu();
      }}
    >
      <div className="flex shrink-0 items-center pr-1">
        {/* Real provider-optional account slot; no placeholder identity. */}
        <button
          type="button"
          aria-label="Account"
          title={
            accountState.status === "signed-in"
              ? accountState.name?.trim() || accountState.email?.trim() || "Account"
              : accountState.supported
                ? "Account"
                : "Account provider not configured"
          }
          onClick={() => setAccountOpen(true)}
          className="titlebar-no-drag flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
        >
          {accountState.avatarUrl ? (
            <img src={accountState.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : accountState.status === "signed-in" ? (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/15 text-[0.625rem] font-semibold leading-none text-accent">
              {((accountState.name?.trim() || accountState.email?.trim() || "?").charAt(0) || "?").toUpperCase()}
            </span>
          ) : (
            <CircleUserRound size={17} strokeWidth={1.75} />
          )}
        </button>
      </div>

      {!isMac ? (
        <div className="titlebar-no-drag relative shrink-0">
          <button
            type="button"
            aria-label="Application menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Menu"
            onClick={() => setMenuOpen((current) => !current)}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground",
              menuOpen && "bg-muted/70 text-foreground",
            )}
          >
            <Menu size={16} strokeWidth={1.9} />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="Application menu"
              className="subtle-scroll absolute left-0 top-full z-50 mt-1 max-h-[calc(100vh-3.5rem)] w-[18rem] overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-xl"
            >
              {menus.map((menu, menuIndex) => (
                <div key={menu.id} className={menuIndex > 0 ? "mt-1" : undefined}>
                  <div className="px-2.5 pb-1 pt-2 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70">
                    {menu.label}
                  </div>
                  {/* Grouped boundary: all items in a section share one box. */}
                  <div className="rounded-md border border-border/60 bg-muted/30 p-1">
                  {menu.items.map((item, index) =>
                    item.type === "separator" ? (
                      <div key={`separator-${index}`} role="separator" className="my-1 h-px bg-border" />
                    ) : (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        onClick={() => {
                          setMenuOpen(false);
                          item.onSelect?.();
                        }}
                        className="flex w-full items-center gap-6 rounded-sm px-2.5 py-1.5 text-left text-[0.75rem] text-foreground transition-colors hover:bg-muted/70 disabled:cursor-default disabled:opacity-40"
                      >
                        <span className="truncate">{item.label}</span>
                        {item.shortcut ? (
                          <span className="ml-auto shrink-0 text-[0.6563rem] text-muted-foreground">
                            {item.shortcut}
                          </span>
                        ) : null}
                      </button>
                    ),
                  )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Multiple project sessions inside one app window */}
      <nav
        className="titlebar-no-drag flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1"
        aria-label="Project sessions"
      >
        {tabs.map((tab) => {
          const current = tab.id === activeTabId;
          const label = tabLabel(tab);
          const avatar = avatarFor(label);
          return (
            <div
              key={tab.id}
              className={cn(
                "group flex h-7 max-w-[200px] shrink-0 items-center gap-1.5 rounded-md border px-2 text-[0.7188rem] transition-colors",
                current
                  ? "border-accent/40 bg-accent/10 text-foreground"
                  : "border-border/70 bg-background/40 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
              title={label}
            >
              <span
                aria-hidden="true"
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-[0.625rem] font-semibold leading-none text-white"
                style={{ backgroundColor: avatar.color }}
              >
                {avatar.letter}
              </span>
              {renamingTabId === tab.id ? (
                <input
                  autoFocus
                  value={renameDraft}
                  maxLength={80}
                  aria-label={`Rename ${label}`}
                  title="Enter to save · Escape to cancel"
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      renameCancelledRef.current = true;
                      setRenamingTabId(null);
                      event.currentTarget.blur();
                    }
                  }}
                  onBlur={() => {
                    if (renameCancelledRef.current) {
                      renameCancelledRef.current = false;
                      return;
                    }
                    renameTab(tab.id, renameDraft);
                    setRenamingTabId(null);
                  }}
                  className="h-5 w-[8rem] min-w-0 rounded-sm border border-accent/50 bg-background px-1 text-[0.7188rem] font-medium text-foreground outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!current) switchTab(tab.id);
                    else void openPicker();
                  }}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    renameCancelledRef.current = false;
                    setRenamingTabId(tab.id);
                    setRenameDraft(label);
                  }}
                  title={`${label} — double-click to rename`}
                  className="flex min-w-0 items-center"
                >
                  <span className="truncate font-medium">{label}</span>
                </button>
              )}
              {tabs.length > 1 ? (
                <button
                  type="button"
                  aria-label={`Close ${label}`}
                  title={`Close ${label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground/60 opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
                >
                  <X size={12} strokeWidth={2} />
                </button>
              ) : null}
            </div>
          );
        })}
        <button
          type="button"
          aria-label="New session"
          title={`New project session in this window (${isMac ? "⌘" : "Ctrl"}+Shift+N)`}
          onClick={() => newTab()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <Plus size={13} strokeWidth={2} />
        </button>
      </nav>

      <div
        className="ml-auto relative flex h-full items-center"
        style={{ paddingRight: !isMac && nativeCaption ? 138 : undefined }}
        onMouseLeave={() => setSnapLayoutsOpen(false)}
      >
        {/* Update pipeline beside the caption buttons. Disabled honestly when
            no signed release feed is configured; real states stream from main. */}
        <div className="mr-1.5 flex h-full shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={updateDownloaded ? "Restart to install update" : "Check for updates"}
            title={updateTitle}
            disabled={!updateState.supported || updateChecking || updateDownloading || updateAvailable || updateSuppressed}
            onClick={() => {
              if (updateDownloaded) void bridge.update?.install();
              else void bridge.update?.check();
            }}
            className="titlebar-no-drag flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-2.5 text-[0.6875rem] font-medium text-accent transition-all hover:border-accent/70 hover:bg-accent/20 hover:shadow-sm disabled:cursor-default disabled:opacity-60"
          >
            <Download size={12} strokeWidth={2} />
            <span>{updateLabel}</span>
          </button>
          {updateReady && !updateSuppressed ? (
            <button
              type="button"
              aria-label={`Dismiss update ${updateState.version ?? "notice"}`}
              title="Dismiss this version"
              onClick={() => {
                const version = updateState.version;
                if (!version) return;
                safeStorageSet("code-atlas-dismissed-update-version", version);
                setDismissedUpdateVersion(version);
              }}
              className="titlebar-no-drag flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X size={11} />
            </button>
          ) : null}
        </div>
        {!isMac && bridge.window && !nativeCaption ? (
          <>
            <div className="titlebar-no-drag flex h-full items-stretch">
            {/* Standard Windows caption metrics: 46px-wide strips flush to the
                top-right, so minimize/maximize/close land where the pointer
                expects them in any other app. */}
            <button
              type="button"
              aria-label="Minimize window"
              title="Minimize"
              onClick={() => void bridge.window?.minimize()}
              className="flex h-full w-[46px] items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground active:bg-muted active:text-foreground"
            >
              <CaptionGlyph kind="minimize" />
            </button>
            <button
              type="button"
              aria-label={maximized ? "Restore window" : "Maximize window"}
              title={maximized ? "Restore" : "Maximize"}
              onClick={() => void bridge.window?.toggleMaximize()}
              onMouseEnter={() => {
                if (!nativeCaption && bridge.platform === "win32" && bridge.window?.snap) setSnapLayoutsOpen(true);
              }}
              className="relative flex h-full w-[46px] items-center justify-center text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground active:bg-muted active:text-foreground"
            >
              <CaptionGlyph kind={maximized ? "restore" : "maximize"} />
            </button>
            <button
              type="button"
              aria-label="Close window"
              title="Close"
              onClick={() => void bridge.window?.close()}
              className="flex h-full w-[46px] items-center justify-center text-muted-foreground transition-colors hover:bg-[#e81123] hover:text-white active:bg-[#c50f1f] active:text-white"
            >
              <CaptionGlyph kind="close" />
            </button>
          </div>
            {snapLayoutsOpen && bridge.platform === "win32" && bridge.window?.snap ? (
            <SnapLayoutsPopup
              onPick={(layout) => {
                setSnapLayoutsOpen(false);
                void bridge.window?.snap?.(layout);
              }}
            />
          ) : null}
          </>
        ) : null}
      </div>
    </header>
      <KeyboardShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <AccountDialog
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        accountState={accountState}
        supported={accountState.supported}
      />
    </>
  );
}
