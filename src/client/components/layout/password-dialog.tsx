import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input } from "@/components/ui/form";

/** Change own password. Also shown (and not closable) when a temporary password must be replaced. */
export function PasswordDialog({ open, onOpenChange, forced }: { open: boolean; onOpenChange: (v: boolean) => void; forced?: boolean }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const needCurrent = user.hasPassword && !user.mustChangePassword;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    if (next !== repeat) return setError(t("password.mismatch"));
    setBusy(true);
    try {
      await api("/account/password", { method: "POST", json: { currentPassword: current || undefined, newPassword: next } });
      await qc.invalidateQueries({ queryKey: ["me"] });
      setCurrent("");
      setNext("");
      setRepeat("");
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("login.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(v) => !forced && onOpenChange(v)}
      hideClose={forced}
      title={user.hasPassword ? t("password.change") : t("password.set")}
      footer={
        <>
          {!forced && <Button onClick={() => onOpenChange(false)}>{t("form.cancel")}</Button>}
          <Button variant="brand" onClick={save} disabled={busy || !next} data-testid="password-save">
            {busy ? t("form.saving") : t("password.save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-4"
      >
        {forced && <p className="text-muted">{t("password.forced")}</p>}
        <input type="email" autoComplete="username" value={user.email} readOnly hidden />
        <FormGrid>
          {needCurrent && (
            <Field label={t("password.current")} htmlFor="pw-current" required wide>
              <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
          )}
          <Field label={t("password.new")} htmlFor="pw-new" required hint={t("password.rules")}>
            <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} data-testid="password-new" />
          </Field>
          <Field label={t("password.repeat")} htmlFor="pw-repeat" required>
            <Input id="pw-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} data-testid="password-repeat" />
          </Field>
        </FormGrid>
        {error && (
          <p role="alert" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2 text-danger">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
