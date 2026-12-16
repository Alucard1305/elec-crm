import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Paperclip, Upload, X } from "lucide-react";
import { formatAppDate } from "@shared/format";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { RelatedList } from "./related-list";

interface AttachmentRow {
  id: number;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  createdAt: number;
  userName: string | null;
}

const MAX = 10 * 1024 * 1024;
const size = (b: number | null) => (!b ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/** Files of one record: list, upload (each up to 10 MB), remove. Shared by the Files card and the photo box. */
function useAttachmentFiles(entityType: string, entityId: number) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = ["attachments", entityType, entityId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ rows: AttachmentRow[]; storage: boolean }>(`/attachments?entityType=${entityType}&entityId=${entityId}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: key });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files)) {
        if (f.size > MAX) throw new Error(`${f.name} is bigger than 10 MB.`);
        const res = await fetch(`/api/attachments?entityType=${entityType}&entityId=${entityId}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": f.type || "application/octet-stream", "X-File-Name": encodeURIComponent(f.name) },
          body: f,
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `${f.name} could not be uploaded.`);
      }
      refresh();
      void qc.invalidateQueries({ queryKey: ["doc"] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (row: AttachmentRow) => {
    try {
      await api(`/attachments/${row.id}/remove`, { method: "POST", json: {} });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { q, rows: q.data?.rows ?? [], storageOff: !!q.data && !q.data.storage, busy, error, upload, remove };
}

/** Confirm box before a file leaves a record. */
function RemoveFileModal({ row, onBack, onRemove }: { row: AttachmentRow; onBack: () => void; onRemove: () => void }) {
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onBack()}
      title={`Remove ${row.fileName}?`}
      footer={
        <>
          <Button onClick={onBack}>Back</Button>
          <Button variant="danger" onClick={onRemove}>
            Remove
          </Button>
        </>
      }
    >
      <p>The file disappears from this record. It is kept in storage and the removal is noted in the history.</p>
    </Modal>
  );
}

/** Dad #1320: one photo inside a form (the employee's, under Joining date): the latest image, Add / Change and remove. */
export function PhotoBox({ id, entityType, entityId, label }: { id?: string; entityType: string; entityId: number; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<AttachmentRow | null>(null);
  const files = useAttachmentFiles(entityType, entityId);
  const photo = files.rows.find((r) => r.contentType?.startsWith("image/"));
  return (
    <div id={id} className="flex items-end gap-2" data-testid={`photo-box-${entityType}`}>
      {photo ? (
        <a href={`/api/attachments/${photo.id}/file`} target="_blank" rel="noreferrer" className="shrink-0">
          <img src={`/api/attachments/${photo.id}/file`} alt={label} className="size-32 rounded border border-line object-cover" />
        </a>
      ) : (
        <span className="grid size-32 shrink-0 place-items-center rounded border border-dashed border-line text-xs text-muted">
          {files.q.isLoading ? "Loading…" : files.storageOff ? "Storage off" : "No photo yet"}
        </span>
      )}
      {!files.storageOff && (
        <span className="flex flex-col gap-1">
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void files.upload(e.target.files).then(() => input.current && (input.current.value = ""))}
            data-testid={`attach-input-${entityType}`}
          />
          <Button type="button" size="sm" onClick={() => input.current?.click()} disabled={files.busy} data-testid={`attach-add-${entityType}`}>
            <Upload /> {files.busy ? "Uploading…" : photo ? "Change" : "Add"}
          </Button>
          {photo && (
            <Button type="button" size="sm" onClick={() => setRemoving(photo)} aria-label={`Remove ${photo.fileName}`}>
              <X /> Remove
            </Button>
          )}
        </span>
      )}
      {files.error && <p className="text-sm text-danger" role="alert">{files.error}</p>}
      {removing && <RemoveFileModal row={removing} onBack={() => setRemoving(null)} onRemove={() => { void files.remove(removing); setRemoving(null); }} />}
    </div>
  );
}

/** "Files" list on a record page: upload scans/photos (camera on phones), open, remove. `photos`: images only, shown big (Dad #1287, #1291). */
export function AttachmentsCard({ entityType, entityId, title = "Files", photos }: { entityType: string; entityId: number; title?: string; photos?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<AttachmentRow | null>(null);
  const { q, rows, storageOff, busy, error, upload, remove } = useAttachmentFiles(entityType, entityId);
  return (
    <>
      <RelatedList
        icon={<Paperclip />}
        title={title}
        items={rows}
        getKey={(r) => r.id}
        showAll
        emptyText={q.isLoading ? "Loading…" : storageOff ? "File storage is not switched on yet." : photos ? "No photo yet." : "No files yet. Add a scan, photo or PDF."}
        actions={
          !storageOff && (
            <>
              <input
                ref={input}
                type="file"
                multiple
                accept={photos ? "image/*" : "application/pdf,image/*,.doc,.docx,.xls,.xlsx,.txt,.csv"}
                className="hidden"
                onChange={(e) => void upload(e.target.files).then(() => input.current && (input.current.value = ""))}
                data-testid={`attach-input-${entityType}`}
              />
              <Button size="sm" onClick={() => input.current?.click()} disabled={busy} aria-label="Add file" data-testid={`attach-add-${entityType}`}>
                <Upload /> {busy ? "Uploading…" : "Add"}
              </Button>
            </>
          )
        }
        renderItem={(r) => (
          <span className="flex items-center gap-2">
            {/* Photos show as a thumbnail, not only a file name (Dad #1079). */}
            {r.contentType?.startsWith("image/") ? (
              <a href={`/api/attachments/${r.id}/file`} target="_blank" rel="noreferrer" className="shrink-0">
                <img src={`/api/attachments/${r.id}/file`} alt={r.fileName} loading="lazy" className={`${photos ? "size-32" : "size-16"} rounded border border-line object-cover`} />
              </a>
            ) : (
              <span className="text-muted [&_svg]:size-4"><FileText /></span>
            )}
            <a href={`/api/attachments/${r.id}/file`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 hover:underline">
              <span className="block truncate text-info">{r.fileName}</span>
              <span className="block truncate text-xs text-muted">
                {formatAppDate(r.createdAt)} · {r.userName ?? "—"} · {size(r.sizeBytes)}
              </span>
            </a>
            {/* Dad #1242: save the file to the computer, not only open it. */}
            <a href={`/api/attachments/${r.id}/file?download=1`} className="rounded p-1 text-muted hover:bg-hover hover:text-info" aria-label={`Download ${r.fileName}`} title="Download" data-testid="attachment-download">
              <Download className="size-4" />
            </a>
            <button type="button" className="rounded p-1 text-muted hover:bg-hover hover:text-danger" aria-label={`Remove ${r.fileName}`} onClick={() => setRemoving(r)}>
              <X className="size-4" />
            </button>
          </span>
        )}
        footer={error ? <p className="px-4 pb-2 text-sm text-danger" role="alert">{error}</p> : undefined}
      />
      {removing && <RemoveFileModal row={removing} onBack={() => setRemoving(null)} onRemove={() => { void remove(removing); setRemoving(null); }} />}
    </>
  );
}
