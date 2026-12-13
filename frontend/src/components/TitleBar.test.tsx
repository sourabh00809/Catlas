import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_SESSION_SNAPSHOT, useAtlasStore } from "../store/useAtlasStore";
import { TitleBar } from "./TitleBar";

function installBridge(platform = "win32", overrides: Record<string, unknown> = {}) {
  const bridge = {
    isDesktop: true as const,
    platform,
    pickFolder: vi.fn(async () => null),
    version: vi.fn(async () => "0.1.0"),
    menuAction: vi.fn(async () => null),
    window: {
      minimize: vi.fn(async () => undefined),
      toggleMaximize: vi.fn(async () => false),
      close: vi.fn(async () => undefined),
      isMaximized: vi.fn(async () => false),
      onState: vi.fn(() => () => undefined),
    },
    ...overrides,
  };
  Object.defineProperty(window, "codeAtlasDesktop", {
    value: bridge,
    configurable: true,
  });
  return bridge;
}

const taskflowProject = {
  id: "p1",
  name: "taskflow",
  root_path: "D:\\projects\\taskflow",
  status: "ready",
  created_at: null,
  updated_at: null,
  last_analyzed_at: null,
  error: null,
  stats: {},
  capabilities: {},
  watcher_enabled: false,
  analysis_version: 8,
} as const;

beforeEach(() => {
  useAtlasStore.setState({
    analyzing: false,
    selectedProjectId: "p1",
    projects: [{ ...taskflowProject }],
    tabs: [{ id: "tab-1", snapshot: { ...EMPTY_SESSION_SNAPSHOT } }],
    activeTabId: "tab-1",
  });
});

afterEach(() => {
  delete (window as { codeAtlasDesktop?: unknown }).codeAtlasDesktop;
});

describe("TitleBar", () => {
  it("renders a single hamburger application menu and window controls", () => {
    installBridge();
    render(<TitleBar />);

    // Brand mark + app name + version were replaced by an account placeholder.
    expect(screen.queryByText("Catlas")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Application menu" })).toBeInTheDocument();
    // No separate File/Edit/View/Window/Help buttons anymore.
    for (const label of ["File", "Edit", "View", "Window", "Help"]) {
      expect(screen.queryByRole("button", { name: label })).not.toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Minimize window" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Maximize window" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close window" })).toBeInTheDocument();
  });

  it("opens the grouped menu and starts the project picker from File", () => {
    installBridge();
    const openPicker = vi.fn(async () => undefined);
    useAtlasStore.setState({ openPicker });
    render(<TitleBar />);

    fireEvent.click(screen.getByRole("button", { name: "Application menu" }));
    for (const label of ["File", "Edit", "View", "Window", "Help"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("menuitem", { name: /Open Project Folder/i }));

    expect(openPicker).toHaveBeenCalledTimes(1);
  });

  it("routes window control clicks to the desktop bridge", () => {
    const bridge = installBridge();
    render(<TitleBar />);

    fireEvent.click(screen.getByRole("button", { name: "Minimize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize window" }));
    fireEvent.click(screen.getByRole("button", { name: "Close window" }));

    expect(bridge.window.minimize).toHaveBeenCalledTimes(1);
    expect(bridge.window.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(bridge.window.close).toHaveBeenCalledTimes(1);
  });

  it("uses standard Windows caption strips so click targets match other apps", () => {
    installBridge();
    render(<TitleBar />);

    // 46px strips flush to the top-right keep minimize/maximize/close under the
    // same pointer position users expect from every other Windows window.
    for (const name of ["Minimize window", "Maximize window", "Close window"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("w-[46px]");
    }
  });

  it("sends Help > About through the menu action bridge", () => {
    const bridge = installBridge();
    render(<TitleBar />);

    fireEvent.click(screen.getByRole("button", { name: "Application menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /About Catlas/i }));

    expect(bridge.menuAction).toHaveBeenCalledWith("about");
  });

  it("renders a real account avatar when a provider returns signed-in state", async () => {
    installBridge("win32", {
      account: {
        current: vi.fn(async () => ({
          supported: true,
          status: "signed-in",
          name: "Ada Lovelace",
          email: "ada@example.test",
          avatarUrl: "https://example.test/avatar.png",
          organization: "Analytical Engines",
        })),
      },
    });
    render(<TitleBar />);

    const button = screen.getByRole("button", { name: "Account" });
    await waitFor(() => expect(button.querySelector("img")).toBeInTheDocument());
    expect(button.querySelector("img")).toHaveAttribute("src", "https://example.test/avatar.png");

    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.test")).toBeInTheDocument();
    expect(screen.getByText("Analytical Engines")).toBeInTheDocument();
  });

  it("keeps account honestly disabled without a provider", () => {
    installBridge();
    render(<TitleBar />);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByText(/Account provider not configured/i)).toBeInTheDocument();
  });

  it("renames a session inline on double-click", () => {
    installBridge();
    const renameTab = vi.fn();
    useAtlasStore.setState({ renameTab });
    render(<TitleBar />);

    fireEvent.doubleClick(screen.getByRole("button", { name: "taskflow" }));
    const input = screen.getByRole("textbox", { name: "Rename taskflow" });
    fireEvent.change(input, { target: { value: "Research" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(renameTab).toHaveBeenCalledWith("tab-1", "Research");
  });

  it("can cancel inline session rename with Escape", () => {
    installBridge();
    const renameTab = vi.fn();
    useAtlasStore.setState({ renameTab });
    render(<TitleBar />);

    fireEvent.doubleClick(screen.getByRole("button", { name: "taskflow" }));
    const input = screen.getByRole("textbox", { name: "Rename taskflow" });
    fireEvent.change(input, { target: { value: "Research" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(renameTab).not.toHaveBeenCalled();
  });

  it("opens grouped keyboard shortcuts from Help", () => {
    installBridge();
    render(<TitleBar />);

    fireEvent.click(screen.getByRole("button", { name: "Application menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Keyboard shortcuts/i }));
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("toggles the full-window graph from the View menu", () => {
    installBridge();
    const toggleGraphFullscreen = vi.fn();
    useAtlasStore.setState({ graphFullscreen: false, toggleGraphFullscreen });
    render(<TitleBar />);

    fireEvent.click(screen.getByRole("button", { name: "Application menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Full-Window Graph/i }));

    expect(toggleGraphFullscreen).toHaveBeenCalledTimes(1);
  });

  it("keeps multiple project sessions inside one app window with a + button", () => {
    installBridge();
    useAtlasStore.setState({
      projects: [
        { ...taskflowProject },
        { ...taskflowProject, id: "p2", name: "calcengine" },
      ],
      tabs: [
        { id: "tab-1", snapshot: { ...EMPTY_SESSION_SNAPSHOT, selectedProjectId: "p1" } },
        { id: "tab-2", snapshot: { ...EMPTY_SESSION_SNAPSHOT, selectedProjectId: "p2" } },
      ],
      activeTabId: "tab-1",
      selectedProjectId: "p1",
      newTab: vi.fn(),
      switchTab: vi.fn(),
      closeTab: vi.fn(),
    });
    render(<TitleBar />);

    // Letter avatars (not a green dot), one per session.
    expect(screen.getByText("T")).toBeInTheDocument(); // taskflow
    expect(screen.getByText("C")).toBeInTheDocument(); // calcengine

    const newSession = vi.mocked(useAtlasStore.getState().newTab);
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(newSession).toHaveBeenCalledTimes(1);

    const switchTab = vi.mocked(useAtlasStore.getState().switchTab);
    fireEvent.click(screen.getByRole("button", { name: "calcengine" }));
    expect(switchTab).toHaveBeenCalledWith("tab-2");

    const closeTab = vi.mocked(useAtlasStore.getState().closeTab);
    fireEvent.click(screen.getByRole("button", { name: "Close calcengine" }));
    expect(closeTab).toHaveBeenCalledWith("tab-2");
  });

  it("defers to the native menu bar and traffic lights on macOS", () => {
    installBridge("darwin");
    render(<TitleBar />);

    expect(screen.queryByRole("button", { name: "Minimize window" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Application menu" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "File" })).not.toBeInTheDocument();
    expect(screen.queryByText("Catlas")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    // In-app session tab + plus still available.
    expect(screen.getByRole("button", { name: "New session" })).toBeInTheDocument();
  });
});
