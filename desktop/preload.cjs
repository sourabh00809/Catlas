const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("codeAtlasDesktop", {
  isDesktop: true,
  platform: process.platform,
  nativeCaption:
    process.platform === "win32" && process.env.CATLAS_NATIVE_TITLEBAR_OVERLAY === "1",
  pickFolder: () => ipcRenderer.invoke("code-atlas:pick-folder"),
  version: () => ipcRenderer.invoke("code-atlas:app-version"),
  menuAction: (action) => ipcRenderer.invoke("code-atlas:menu-action", action),
  applyTheme: (theme) => ipcRenderer.invoke("code-atlas:apply-theme", theme),
  openInEditor: (sourcePath, line = 1) => ipcRenderer.invoke("code-atlas:open-in-editor", { sourcePath, line }),
  takePendingDeepLink: () => ipcRenderer.invoke("code-atlas:take-deep-link"),
  onDeepLink: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on("code-atlas:deep-link", listener);
    return () => ipcRenderer.removeListener("code-atlas:deep-link", listener);
  },
  update: {
    check: () => ipcRenderer.invoke("code-atlas:update-check"),
    install: () => ipcRenderer.invoke("code-atlas:update-install"),
    current: () => ipcRenderer.invoke("code-atlas:update-state"),
    setChannel: (channel) => ipcRenderer.invoke("code-atlas:update-set-channel", channel),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("code-atlas:update-state", listener);
      return () => ipcRenderer.removeListener("code-atlas:update-state", listener);
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke("code-atlas:window-minimize"),
    toggleMaximize: () => ipcRenderer.invoke("code-atlas:window-toggle-maximize"),
    close: () => ipcRenderer.invoke("code-atlas:window-close"),
    isMaximized: () => ipcRenderer.invoke("code-atlas:window-is-maximized"),
    systemMenu: () => ipcRenderer.invoke("code-atlas:window-system-menu"),
    snap: (layout) => ipcRenderer.invoke("code-atlas:window-snap", layout),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("code-atlas:window-state", listener);
      return () => ipcRenderer.removeListener("code-atlas:window-state", listener);
    },
  },
});
