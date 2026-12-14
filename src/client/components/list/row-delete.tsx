import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { t } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ErrorBox } from "@/components/record/entity-form";

/** Dad #1184, #1215: DELETE at the end of a list row (Super Admins). The server says when a record cannot be deleted. */
export function RowDeleteCell({ path, queryKey, title, note, testId }: { path: string; queryKey: string; title: string; note: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: () => api(path, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [queryKey] });
      setOpen(false);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Deleting failed. Try again."),
  });
  // The clicks (also inside the dialog) must not open the record.
  return (
    <span onClick={(e) => e.stopPropagation()}>
      {/* Dad #1201: just the word, like the tracker's red "Delete" link. */}
      <Button variant="link" size="sm" className="font-semibold text-danger" onClick={() => { setError(null); setOpen(true); }} data-testid={testId}>
        DELETE
      </Button>
      {open && (
        <Modal
          open
          onOpenChange={setOpen}
          title={title}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t("form.cancel")}</Button>
              <Button variant="danger" onClick={() => del.mutate()} disabled={del.isPending} data-testid={`${testId}-confirm`}>
                {del.isPending ? "Deleting…" : "Yes, delete"}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p>{note}</p>
            <ErrorBox message={error} />
          </div>
        </Modal>
      )}
    </span>
  );
}
