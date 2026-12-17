/**
 * Vitest jsdom setup for Code Atlas frontend.
 *
 * Global setup that runs before each test file. Provides DOM APIs
 * (document, window) and unmounts rendered trees between tests.
 */

import "@testing-library/jest-dom";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Unmount every rendered tree after each test. Without this the shared jsdom
// document accumulates copies of the UI, so queries match stale duplicates.
afterEach(() => {
  cleanup();
});

// Mock ResizeObserver for React Flow.
global.ResizeObserver =
  global.ResizeObserver ||
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

// matchMedia for CSS media queries.
global.matchMedia =
  global.matchMedia ||
  function (query: string) {
    return {
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  };

// localStorage/shim: jsdom provides these, but Node >= 25 exposes an
// experimental web-storage global that is `undefined` without
// --localstorage-file and shadows jsdom's implementation, which breaks
// bare `localStorage` references in tests. Install an in-memory store
// whenever the ambient globals are missing.
class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>();
  get length(): number {
    return this.data.size;
  }
  clear(): void {
    this.data.clear();
  }
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
}

for (const name of ["localStorage", "sessionStorage"] as const) {
  if (!globalThis[name]) {
    Object.defineProperty(globalThis, name, {
      value: new MemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}

export {};
