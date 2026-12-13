import { useEffect, useState } from "react";
import type { Division } from "@shared/types";
import type { SalesDocType } from "@shared/documents";
import type { DocPayload } from "@/pdf/open";
import { loadChunk } from "@/lib/chunk";

/** What a client sees when opening a secure document link (no login). */
export function PublicDocPage({ token }: { token: string }) {
  const [state, setState] = useState<{ url?: string; fileName?: string; error?: string; division?: Division }>({});
  useEffect(() => {
    let url: string | undefined;
    (async () => {
      try {
        const res = await fetch(`/api/public/doc/${encodeURIComponent(token)}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error ?? "This link is not valid.");
        const payload = body as DocPayload & { type: SalesDocType | "letter"; division: Division };
        if (payload.type === "letter") {
          const { renderLetter, letterFileName } = await loadChunk(() => import("@/pdf/letter"));
          url = URL.createObjectURL(await renderLetter(payload.doc, payload.division));
          setState({ url, fileName: letterFileName(payload.doc), division: payload.division });
          return;
        }
        const { renderPdf, pdfFileName } = await loadChunk(() => import("@/pdf/open"));
        const blob = await renderPdf(payload.type, payload, payload.division);
        url = URL.createObjectURL(blob);
        setState({ url, fileName: pdfFileName(payload.type, payload.doc), division: payload.division });
      } catch (e) {
        setState({ error: (e as Error).message });
      }
    })();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [token]);
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex items-center gap-3 border-b border-line bg-card px-4 py-3">
        {state.division?.logoKey && <img src={state.division.logoKey} alt={state.division.name} className="h-10 w-auto" />}
        <p className="flex-1 truncate font-semibold">{state.fileName ?? "Document"}</p>
        {state.url && (
          <a href={state.url} download={state.fileName} className="rounded bg-[var(--div-primary,#1a1a1a)] px-3 py-2 text-sm font-medium text-white">
            Download PDF
          </a>
        )}
      </header>
      <main className="flex flex-1 p-2 sm:p-4">
        {state.error ? (
          <p className="m-auto max-w-md rounded border border-line bg-card p-4 text-center">{state.error}</p>
        ) : state.url ? (
          <iframe src={state.url} title={state.fileName} className="min-h-[80vh] w-full flex-1 rounded border border-line bg-white" />
        ) : (
          <p className="m-auto text-muted">Preparing the document…</p>
        )}
      </main>
    </div>
  );
}
