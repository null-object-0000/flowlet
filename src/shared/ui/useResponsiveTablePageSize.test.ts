import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { calculateTablePageSize, useResponsiveTablePageSize } from "./useResponsiveTablePageSize";

describe("calculateTablePageSize", () => {
  it("fills the available table body with whole rows", () => {
    expect(calculateTablePageSize(449, 54)).toBe(8);
    expect(calculateTablePageSize(450, 45)).toBe(10);
  });

  it("keeps the result within the supported range", () => {
    expect(calculateTablePageSize(10, 54, 2, 20)).toBe(2);
    expect(calculateTablePageSize(10_000, 54, 1, 20)).toBe(20);
  });
});


it("keeps mobile card pagination stable and resumes row measurement on desktop", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", () => media);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  try {
    const body = document.createElement("div");
    Object.defineProperty(body, "clientHeight", { value: 1800 });
    const { result, unmount } = renderHook(() => useResponsiveTablePageSize({ rowHeight: 45, initialPageSize: 10 }));
    act(() => result.current.bodyRef(body));
    expect(result.current.pageSize).toBe(10);
    media.matches = false;
    act(() => { media.dispatchEvent(new Event("change")); });
    expect(result.current.pageSize).toBe(40);
    unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});
