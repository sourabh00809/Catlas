const { app, BrowserWindow, Menu, dialog, ipcMain, shell, screen, nativeTheme } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const isMac = process.platform === "darwin";
const NATIVE_TITLE_BAR_OVERLAY =
  process.platform === "win32" && process.env.CATLAS_NATIVE_TITLEBAR_OVERLAY === "1";

function titleBarOverlayTheme() {
  const light = !nativeTheme.shouldUseDarkColors;
  return {
    color: light ? "#fbfbfb" : "#0c0c0c",
    symbolColor: light ? "#3a3a3a" : "#dbdbdb",
    height: 40,
  };
}

function applyTitleBarOverlayTheme() {
  if (!NATIVE_TITLE_BAR_OVERLAY || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setTitleBarOverlay(titleBarOverlayTheme());
}

nativeTheme.on("updated", applyTitleBarOverlayTheme);
const isWin = process.platform === "win32";

let mainWindow = null;
let backendProcess = null;
let backendLogs = [];
let isQuitting = false;
let activeUrl = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// Deep links: catlas://open?... / catlas://analyze?... delivered by the OS.
// The renderer validates and applies them (never auto-analyzes). Links that
// arrive before the renderer is listening are queued for take-deep-link.
let pendingDeepLink = null;

function extractDeepLink(argv) {
  if (!Array.isArray(argv)) return null;
  return argv.find((arg) => typeof arg === "string" && arg.startsWith("catlas://")) || null;
}

function deliverDeepLink(url) {
  if (!url || typeof url !== "string" || url.length > 8192) return;
  pendingDeepLink = url;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("code-atlas:deep-link", url);
  }
}

app.on("second-instance", (_event, argv) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  deliverDeepLink(extractDeepLink(argv));
});

// macOS delivers protocol URLs here instead of argv.
app.on("open-url", (event, url) => {
  event.preventDefault();
  deliverDeepLink(url);
});

ipcMain.handle("code-atlas:take-deep-link", () => {
  const link = pendingDeepLink;
  pendingDeepLink = null;
  return link;
});

function appendLog(chunk) {
  const text = chunk.toString("utf8");
  for (const line of text.split(/\r?\n/)) {
    if (line.trim()) {
      backendLogs.push(line);
      if (backendLogs.length > 80) backendLogs.shift();
    }
  }
}

function probePort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const selectedPort = typeof address === "object" && address ? address.port : port;
      server.close(() => resolve(selectedPort || 8756));
    });
  });
}

async function findFreePort(preferredPort = 8756) {
  if (preferredPort > 0) {
    try {
      return await probePort(preferredPort);
    } catch {
      // Another app/session has the preferred port; use a free loopback port.
      // Renderer-origin recovery remains available on stable-port launches.
    }
  }
  return probePort(0);
}

function findDevPython(backendDir) {
  if (process.env.CODE_ATLAS_PYTHON) {
    return process.env.CODE_ATLAS_PYTHON;
  }
  const venvCandidates = isWin
    ? [path.join(backendDir, ".venv", "Scripts", "python.exe")]
    : [path.join(backendDir, ".venv", "bin", "python"), path.join(backendDir, ".venv", "bin", "python3")];
  for (const candidate of venvCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return isWin ? "python" : "python3";
}

function startBackend(port) {
  const dataDir = path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const commonEnv = {
    ...process.env,
    CODE_ATLAS_HOST: "127.0.0.1",
    CODE_ATLAS_PORT: String(port),
    CODE_ATLAS_DATA_DIR: dataDir,
  };

  if (app.isPackaged) {
    const binaryName = isWin ? "code-atlas-backend.exe" : "code-atlas-backend";
    const binaryPath = path.join(process.resourcesPath, "backend", binaryName);
    if (!fs.existsSync(binaryPath)) {
      throw new Error(`Bundled backend executable not found at ${binaryPath}`);
    }
    const env = {
      ...commonEnv,
      CODE_ATLAS_FRONTEND_DIST: path.join(process.resourcesPath, "frontend", "dist"),
    };
    backendProcess = spawn(binaryPath, [], {
      cwd: path.dirname(binaryPath),
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } else {
    const repoRoot = path.resolve(__dirname, "..");
    const backendDir = path.join(repoRoot, "backend");
    const pythonCmd = findDevPython(backendDir);
    backendProcess = spawn(pythonCmd, ["-m", "app.main"], {
      cwd: backendDir,
      env: commonEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  }

  backendProcess.stdout?.on("data", appendLog);
  backendProcess.stderr?.on("data", appendLog);
  backendProcess.on("exit", (code, signal) => {
    if (!isQuitting && code !== 0) {
      appendLog(`Backend exited unexpectedly (code=${code}, signal=${signal})`);
    }
    backendProcess = null;
  });
}

function waitForBackend(baseUrl, timeoutMs = 30000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!backendProcess && !process.env.CODE_ATLAS_DEV_URL) {
        reject(new Error("Backend process terminated before becoming ready."));
        return;
      }
      const req = http.get(`${baseUrl}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Backend health check returned HTTP ${res.statusCode}`));
        } else {
          setTimeout(check, 200);
        }
      });
      req.on("error", () => {
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error("Timed out waiting for Code Atlas backend to start."));
        } else {
          setTimeout(check, 200);
        }
      });
      req.setTimeout(1500, () => req.destroy());
    };
    check();
  });
}

function stopBackend() {
  if (!backendProcess) return;
  const proc = backendProcess;
  backendProcess = null;
  try {
    if (isWin && proc.pid) {
      execFileSync("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    try {
      proc.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  }
}

function buildMenu() {
  if (!isMac) {
    // Windows/Linux use the in-app title bar menu so the native frame can be hidden.
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [{ role: "close" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "front" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = path.join(__dirname, "build", "icon.png");
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#0c0c0c",
    title: "Catlas",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    // The app draws its own title bar on Windows/Linux. macOS keeps the native
    // traffic lights but lets the web content extend into the title bar.
    frame: isMac,
    titleBarStyle: isMac ? "hiddenInset" : undefined,
    trafficLightPosition: isMac ? { x: 16, y: 12 } : undefined,
    ...(NATIVE_TITLE_BAR_OVERLAY ? { titleBarOverlay: titleBarOverlayTheme() } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  if (!isMac) {
    mainWindow.setMenuBarVisibility(false);
  }

  const emitWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("code-atlas:window-state", {
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
    });
  };
  mainWindow.on("maximize", emitWindowState);
  mainWindow.on("unmaximize", emitWindowState);
  mainWindow.on("enter-full-screen", emitWindowState);
  mainWindow.on("leave-full-screen", emitWindowState);
  mainWindow.webContents.on("did-finish-load", emitWindowState);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  void mainWindow.loadFile(path.join(__dirname, "loading.html"));
}

ipcMain.handle("code-atlas:pick-folder", async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select Project Folder",
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

// ---------------------------------------------------------------------------
// Optional updater. No feed is invented: updates are checked only in packaged
// builds with an explicitly configured generic update URL (CATLAS_UPDATE_URL).
// Signed production feeds still need code signing + publishing configuration.
// ---------------------------------------------------------------------------

const UPDATE_URL = process.env.CATLAS_UPDATE_URL?.trim() || "";
const UPDATE_DISABLED_REASON = app.isPackaged
  ? UPDATE_URL
    ? ""
    : "CATLAS_UPDATE_URL is not configured."
  : "Updates are checked only in packaged builds.";

let autoUpdater = null;
let updateCheckTimer = null;
let updateChannel = process.env.CATLAS_UPDATE_CHANNEL === "beta" ? "beta" : "stable";
let updateState = {
  status: UPDATE_URL && app.isPackaged ? "idle" : "disabled",
  supported: Boolean(UPDATE_URL && app.isPackaged),
  version: null,
  progress: null,
  error: UPDATE_DISABLED_REASON || null,
  releaseNotes: null,
  currentVersion: app.getVersion(),
  channel: updateChannel,
};

function emitUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("code-atlas:update-state", updateState);
  }
  return updateState;
}

function releaseNotesText(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((note) => (note && typeof note.note === "string" ? `${note.version ?? ""}${note.version ? ": " : ""}${note.note}` : ""))
      .filter(Boolean)
      .join("\n");
  }
  return null;
}

function configureUpdateChannel() {
  if (!autoUpdater) return;
  autoUpdater.channel = updateChannel === "beta" ? "beta" : null;
  autoUpdater.allowPrerelease = updateChannel === "beta";
}

function scheduleUpdateChecks() {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  updateCheckTimer = null;
  if (!autoUpdater) return;
  const raw = process.env.CATLAS_UPDATE_CHECK_INTERVAL_HOURS;
  const hours = raw === undefined || raw === "" ? 4 : Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) return; // disable scheduling; manual checks remain
  const safeHours = Math.max(0.25, hours);
  updateCheckTimer = setInterval(() => {
    autoUpdater.checkForUpdates().catch((err) => {
      emitUpdateState({ status: "error", error: err instanceof Error ? err.message : String(err) });
    });
  }, safeHours * 60 * 60 * 1000);
}

async function initUpdate() {
  if (!updateState.supported) {
    emitUpdateState({ status: "disabled", error: UPDATE_DISABLED_REASON || null });
    return;
  }
  try {
    const { autoUpdater: updater } = require("electron-updater");
    autoUpdater = updater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false;
    configureUpdateChannel();
    autoUpdater.setFeedURL({ provider: "generic", url: UPDATE_URL });

    autoUpdater.on("checking-for-update", () => emitUpdateState({ status: "checking", error: null, progress: null }));
    autoUpdater.on("update-available", (info) =>
      emitUpdateState({
        status: "available",
        version: info?.version ?? null,
        releaseNotes: releaseNotesText(info?.releaseNotes),
        error: null,
      }),
    );
    autoUpdater.on("update-not-available", (info) =>
      emitUpdateState({ status: "idle", version: info?.version ?? null, progress: null, error: null }),
    );
    autoUpdater.on("download-progress", (progress) =>
      emitUpdateState({
        status: "downloading",
        progress: typeof progress?.percent === "number" ? Math.round(progress.percent) : null,
        error: null,
      }),
    );
    autoUpdater.on("update-downloaded", (info) =>
      emitUpdateState({
        status: "downloaded",
        version: info?.version ?? null,
        releaseNotes: releaseNotesText(info?.releaseNotes),
        progress: 100,
        error: null,
      }),
    );
    autoUpdater.on("error", (err) =>
      emitUpdateState({ status: "error", error: err instanceof Error ? err.message : String(err), progress: null }),
    );

    emitUpdateState({ status: "idle", error: null, channel: updateChannel });
    await autoUpdater.checkForUpdates();
    scheduleUpdateChecks();
  } catch (err) {
    emitUpdateState({ status: "error", error: err instanceof Error ? err.message : String(err) });
  }
}

function senderWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || mainWindow;
}

ipcMain.handle("code-atlas:apply-theme", (event, theme) => {
  if (theme !== "light" && theme !== "dark") return false;
  nativeTheme.themeSource = theme;
  applyTitleBarOverlayTheme();
  return true;
});

const EDITOR_PROTOCOLS = new Set(["vscode", "vscode-insiders", "cursor", "zed", "sublime", "atom"]);
const editorProtocol = EDITOR_PROTOCOLS.has(process.env.CATLAS_EDITOR_PROTOCOL || "")
  ? process.env.CATLAS_EDITOR_PROTOCOL
  : "vscode";

function editorOpenUri(sourcePath, line) {
  const normalized = sourcePath.replace(/\\/g, "/");
  const encoded = encodeURI(normalized).replace(/#/g, "%23").replace(/\?/g, "%3F");
  const safeLine = Math.max(1, Math.floor(Number(line) || 1));
  return `${editorProtocol}://file/${encoded}:${safeLine}`;
}

ipcMain.handle("code-atlas:open-in-editor", async (event, payload) => {
  const sourcePath = payload && typeof payload.sourcePath === "string" ? payload.sourcePath : "";
  if (!sourcePath || sourcePath.includes("\0") || !path.isAbsolute(sourcePath)) return false;
  try {
    await shell.openExternal(editorOpenUri(sourcePath, payload?.line));
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle("code-atlas:update-state", () => updateState);
ipcMain.handle("code-atlas:update-check", async () => {
  if (!autoUpdater) {
    emitUpdateState({ status: "disabled", error: UPDATE_DISABLED_REASON || "Updater is not available." });
    return updateState;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    emitUpdateState({ status: "error", error: err instanceof Error ? err.message : String(err) });
  }
  return updateState;
});
ipcMain.handle("code-atlas:update-install", () => {
  if (updateState.status === "downloaded" && autoUpdater) autoUpdater.quitAndInstall();
  return updateState;
});

ipcMain.handle("code-atlas:update-set-channel", async (event, channel) => {
  if (channel !== "stable" && channel !== "beta") return updateState;
  updateChannel = channel;
  emitUpdateState({ channel: updateChannel });
  if (autoUpdater) {
    configureUpdateChannel();
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      emitUpdateState({ status: "error", error: err instanceof Error ? err.message : String(err) });
    }
  }
  return updateState;
});

ipcMain.handle("code-atlas:window-minimize", (event) => {
  senderWindow(event)?.minimize();
});

ipcMain.handle("code-atlas:window-toggle-maximize", (event) => {
  const win = senderWindow(event);
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return win.isMaximized();
});

ipcMain.handle("code-atlas:window-close", (event) => {
  senderWindow(event)?.close();
});

ipcMain.handle("code-atlas:window-is-maximized", (event) => {
  return senderWindow(event)?.isMaximized() ?? false;
});

ipcMain.handle("code-atlas:window-system-menu", (event) => {
  const win = senderWindow(event);
  if (!win) return;
  const maximized = win.isMaximized();
  const menu = Menu.buildFromTemplate([
    { label: "Restore", enabled: maximized, click: () => win.restore() },
    { label: "Move", enabled: false },
    { label: "Size", enabled: false },
    { type: "separator" },
    { label: "Minimize", click: () => win.minimize() },
    { label: "Maximize", enabled: !maximized, click: () => win.maximize() },
    { type: "separator" },
    { label: "Close", accelerator: "Alt+F4", click: () => win.close() },
  ]);
  menu.popup({ window: win });
});

function snapBounds(win, layout) {
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const leftWidth = Math.floor(area.width / 2);
  const rightWidth = area.width - leftWidth;
  const topHeight = Math.floor(area.height / 2);
  const bottomHeight = area.height - topHeight;
  const left = area.x;
  const top = area.y;
  const right = area.x + leftWidth;
  const bottom = area.y + topHeight;
  const rects = {
    "left-half": { x: left, y: top, width: leftWidth, height: area.height },
    "right-half": { x: right, y: top, width: rightWidth, height: area.height },
    "top-left": { x: left, y: top, width: leftWidth, height: topHeight },
    "top-right": { x: right, y: top, width: rightWidth, height: topHeight },
    "bottom-left": { x: left, y: bottom, width: leftWidth, height: bottomHeight },
    "bottom-right": { x: right, y: bottom, width: rightWidth, height: bottomHeight },
  };
  return rects[layout] ?? null;
}

ipcMain.handle("code-atlas:window-snap", (event, layout) => {
  const win = senderWindow(event);
  if (!win) return false;
  if (win.isFullScreen()) win.setFullScreen(false);
  if (win.isMaximized()) win.unmaximize();
  if (layout === "maximize") {
    win.maximize();
    return true;
  }
  if (layout === "restore") {
    win.restore();
    return true;
  }
  const bounds = snapBounds(win, layout);
  if (!bounds) return false;
  win.setBounds(bounds);
  return true;
});

ipcMain.handle("code-atlas:app-version", () => app.getVersion());

ipcMain.handle("code-atlas:menu-action", async (event, action) => {
  const win = senderWindow(event);
  if (!win) return null;
  const contents = win.webContents;
  switch (action) {
    case "undo":
      contents.undo();
      break;
    case "redo":
      contents.redo();
      break;
    case "cut":
      contents.cut();
      break;
    case "copy":
      contents.copy();
      break;
    case "paste":
      contents.paste();
      break;
    case "select-all":
      contents.selectAll();
      break;
    case "reload":
      contents.reload();
      break;
    case "force-reload":
      contents.reloadIgnoringCache();
      break;
    case "devtools":
      contents.toggleDevTools();
      break;
    case "zoom-in":
      contents.setZoomLevel(Math.min(5, contents.getZoomLevel() + 0.5));
      break;
    case "zoom-out":
      contents.setZoomLevel(Math.max(-5, contents.getZoomLevel() - 0.5));
      break;
    case "zoom-reset":
      contents.setZoomLevel(0);
      break;
    case "fullscreen":
      win.setFullScreen(!win.isFullScreen());
      break;
    case "about":
      await dialog.showMessageBox(win, {
        type: "info",
        title: "About Catlas",
        message: `Catlas ${app.getVersion()}`,
        detail:
          "Local-first visual code understanding.\n\n" +
          "Static analysis only. Project code is never uploaded or executed.",
        buttons: ["Close"],
      });
      break;
    default:
      break;
  }
  return null;
});

app.whenReady().then(async () => {
  buildMenu();
  void initUpdate();
  // Register catlas:// with the OS (packaged builds only; in dev that would
  // hijack the scheme for the bare Electron binary). Cold-start links arrive
  // in process.argv on Windows/Linux and via open-url on macOS.
  if (app.isPackaged) {
    try {
      app.setAsDefaultProtocolClient("catlas");
    } catch {
      // Registration is best-effort; in-app links still work without it.
    }
  }
  deliverDeepLink(extractDeepLink(process.argv));

  try {
    let targetUrl = process.env.CODE_ATLAS_DEV_URL;
    if (!targetUrl) {
      const requestedPort = Number(process.env.CODE_ATLAS_PORT ?? 8756);
      const preferredPort =
        Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort < 65536 ? requestedPort : 8756;
      const port = await findFreePort(preferredPort);
      startBackend(port);
      targetUrl = `http://127.0.0.1:${port}`;
      createWindow();
      await waitForBackend(targetUrl);
    }
    if (!mainWindow) createWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      activeUrl = targetUrl;
      await mainWindow.loadURL(targetUrl);
    }
  } catch (err) {
    const details = backendLogs.slice(-15).join("\n");
    dialog.showErrorBox(
      "Catlas failed to start",
      `${err instanceof Error ? err.message : String(err)}${details ? `\n\nLogs:\n${details}` : ""}`,
    );
    isQuitting = true;
    stopBackend();
    app.quit();
  }
});

app.on("before-quit", () => {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  updateCheckTimer = null;
  isQuitting = true;
  stopBackend();
});

app.on("window-all-closed", () => {
  if (!isMac) {
    isQuitting = true;
    stopBackend();
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
    if (activeUrl && mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadURL(activeUrl);
    }
  }
});
