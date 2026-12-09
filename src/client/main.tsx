import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import "./styles.css";

// A tab opened before a deploy asks for code files that no longer exist (the PDF maker, the Excel reader):
// reload once to get the new ones. The timestamp stops a reload loop if the file is really missing.
window.addEventListener("vite:preloadError", (e) => {
  const last = Number(sessionStorage.getItem("chunkReload") ?? 0);
  if (Date.now() - last < 60_000) return;
  e.preventDefault();
  sessionStorage.setItem("chunkReload", String(Date.now()));
  window.location.reload();
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
