// A tab opened before a deploy asks for code files that no longer exist (the PDF maker, the Excel reader):
// reload once to get the new ones. The timestamp stops a reload loop if the file is really missing.
export function reloadForNewVersion(): boolean {
  const last = Number(sessionStorage.getItem("chunkReload") ?? 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem("chunkReload", String(Date.now()));
  window.location.reload();
  return true;
}

// Plain import() of a code file that has no CSS is not wrapped by Vite, so "vite:preloadError" never fires
// for it (Dad #1023: "Importing a module script failed" on PDF). Every lazy import goes through here.
export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (e) {
    if (reloadForNewVersion()) return new Promise<T>(() => {}); // the page is reloading
    throw e;
  }
}
