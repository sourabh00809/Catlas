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

// localStorage is provided by jsdom; no polyfill needed.

export {};
