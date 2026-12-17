/**
 * Host seam: how the Catlas UI talks to its surrounding shell.
 *
 * Two hosts share one UI:
 * - browser: plain fetch to the loopback backend (dev / served frontend).
 * - desktop: Electron preload bridge (`window.codeAtlasDesktop`), which can
 *   open source files in the user's editor via protocol URI.
 */

export function isDesktopHost(): boolean {
  return Boolean(typeof window !== "undefined" && window.codeAtlasDesktop?.isDesktop);
}

/** Open a source location in the user's editor (desktop shell only). */
export async function openSourceInEditor(absolutePath: string, line = 1): Promise<boolean> {
  if (typeof window === "undefined" || !window.codeAtlasDesktop?.openInEditor) {
    return false;
  }
  return window.codeAtlasDesktop.openInEditor(absolutePath, line);
}

export function canOpenInEditor(): boolean {
  return Boolean(typeof window !== "undefined" && window.codeAtlasDesktop?.openInEditor);
}
