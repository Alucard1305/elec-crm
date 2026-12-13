import { describe, it, expect, vi, beforeEach } from "vitest";
import { loadChunk } from "../../src/client/lib/chunk";

describe("loadChunk (Dad #1023: PDF after a deploy)", () => {
  const store = new Map<string, string>();
  const reload = vi.fn();
  beforeEach(() => {
    store.clear();
    reload.mockClear();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    vi.stubGlobal("window", { location: { reload } });
  });

  it("returns the module when it loads", async () => {
    expect(await loadChunk(() => Promise.resolve(42))).toBe(42);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once on a missing file, then lets the error through", async () => {
    const fail = () => Promise.reject(new TypeError("Importing a module script failed."));
    void loadChunk(fail); // pending forever: the page is reloading
    await Promise.resolve();
    await Promise.resolve();
    expect(reload).toHaveBeenCalledTimes(1);
    await expect(loadChunk(fail)).rejects.toThrow("Importing a module script failed.");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
