import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, Plus, Users } from "lucide-react";
import type { UserAdminRow } from "@shared/types";
import { formatAppDateTime } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { StatusPill } from "@/components/ui/status-pill";
import { Spinner } from "@/components/ui/states";
import { t } from "@/lib/i18n";

/** Suggests a readable temporary password, e.g. "Doha-4821-Kite". */
function suggestPassword(): string {
  const words = ["Doha", "Pearl", "Falcon", "Dune", "Marina", "Coral", "Lusail", "Palm", "Kite", "Oasis"];
  const r = crypto.getRandomValues(new Uint32Array(3));
  return `${words[r[0]! % words.length]}-${1000 + (r[1]! % 9000)}-${words[r[2]! % words.length]}`;
}

function ErrorBox({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2 text-danger">
      {message}
    </p>
  ) : null;
}

function AddUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", email: "", employeeCode: "", jobTitle: "", password: suggestPassword(), isSuperAdmin: false });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api("/admin/users", { method: "POST", json: form }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      onOpenChange(false);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Add user"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={() => save.mutate()} disabled={save.isPending} data-testid="user-save">
            {save.isPending ? t("form.saving") : "Add user"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Full name" htmlFor="u-name" required>
            <Input id="u-name" value={form.name} onChange={set("name")} data-testid="user-name" />
          </Field>
          <Field label="Email (used to log in)" htmlFor="u-email" required>
            <Input id="u-email" type="email" value={form.email} onChange={set("email")} data-testid="user-email" />
          </Field>
          <Field label="Employee code" htmlFor="u-code" hint="Optional. They can log in with this or their email.">
            <Input id="u-code" value={form.employeeCode} onChange={set("employeeCode")} data-testid="user-code" />
          </Field>
          <Field label="Job title" htmlFor="u-title">
            <Input id="u-title" value={form.jobTitle} onChange={set("jobTitle")} />
          </Field>
          <Field label="Temporary password" htmlFor="u-pw" required hint="Give this to the person. They choose their own at the first login.">
            <Input id="u-pw" value={form.password} onChange={set("password")} className="font-medium" data-testid="user-password" />
          </Field>
          <label className="flex items-start gap-2 sm:col-span-2">
            <input type="checkbox" checked={form.isSuperAdmin} onChange={set("isSuperAdmin")} className="mt-0.5 size-4" />
            <span>
              <span className="font-medium">Group Super Admin</span>
              <span className="block text-xs text-muted">Can manage users and all settings, and approve everything.</span>
            </span>
          </label>
        </FormGrid>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserAdminRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState(suggestPassword());
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/admin/users/${user.id}/password`, { method: "POST", json: { password } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Set a temporary password for ${user.name ?? user.email}`}
      footer={
        <>
          <Button onClick={onClose}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? t("form.saving") : "Set password"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-muted">They will be logged out everywhere and must choose their own password at the next login.</p>
        <Field label="Temporary password" htmlFor="r-pw" required>
          <Input id="r-pw" value={password} onChange={(e) => setPassword(e.target.value)} className="font-medium" />
        </Field>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

function EmployeeCodeDialog({ user, onClose }: { user: UserAdminRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState(user.employeeCode ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/admin/users/${user.id}`, { method: "PUT", json: { employeeCode: code.trim() || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Employee code for ${user.name ?? user.email}`}
      footer={
        <>
          <Button onClick={onClose}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? t("form.saving") : t("form.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Employee code" htmlFor="e-code" hint="They can log in with this code or their email. Leave empty to remove it.">
          <Input id="e-code" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

export function UsersCard() {
  const { user: me } = useSession();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UserAdminRow | null>(null);
  const [editingCode, setEditingCode] = useState<UserAdminRow | null>(null);
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => api<UserAdminRow[]>("/admin/users") });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api(`/admin/users/${id}`, { method: "PUT", json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-users"] }),
  });

  return (
    <Card>
      <CardHeader
        icon={<Users />}
        title="Users"
        count={users.data?.length}
        actions={
          <Button onClick={() => setAdding(true)} data-testid="add-user">
            <Plus /> Add user
          </Button>
        }
      />
      <p className="px-4 pb-2 text-muted">People log in with their email and password. The office sets a temporary password; each person then chooses their own.</p>
      {users.isLoading ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {users.data?.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {u.name ?? u.email}
                  {u.isSuperAdmin && <span className="ms-2 text-xs font-normal text-success">Super Admin</span>}
                </p>
                <p className="truncate text-xs text-muted">
                  {u.employeeCode ? `${u.employeeCode} · ` : ""}
                  {u.email}
                  {u.jobTitle ? ` · ${u.jobTitle}` : ""}
                </p>
              </div>
              <p className="text-xs text-muted sm:w-48">
                {!u.hasPassword ? "No password yet" : u.mustChangePassword ? "Temporary password" : "Password set"}
                <br />
                {u.lastLoginAt ? `Last seen ${formatAppDateTime(u.lastLoginAt)}` : "Never logged in"}
              </p>
              <StatusPill status={u.status === "active" ? "active" : "inactive"} />
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button size="icon" variant="ghost" aria-label={`Actions for ${u.email}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" className="z-50 min-w-48 rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
                    <DropdownMenu.Item onSelect={() => setResetting(u)} className="cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover">
                      Set temporary password
                    </DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => setEditingCode(u)} className="cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover">
                      {u.employeeCode ? "Change employee code" : "Add employee code"}
                    </DropdownMenu.Item>
                    {u.id !== me.id && (
                      <>
                        <DropdownMenu.Item
                          onSelect={() => update.mutate({ id: u.id, body: { isSuperAdmin: !u.isSuperAdmin } })}
                          className="cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover"
                        >
                          {u.isSuperAdmin ? "Remove Super Admin" : "Make Super Admin"}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          onSelect={() => update.mutate({ id: u.id, body: { status: u.status === "active" ? "disabled" : "active" } })}
                          className="cursor-pointer px-3 py-1.5 text-danger outline-none data-[highlighted]:bg-hover"
                        >
                          {u.status === "active" ? "Disable account" : "Enable account"}
                        </DropdownMenu.Item>
                      </>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddUserDialog open={adding} onOpenChange={setAdding} />}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
      {editingCode && <EmployeeCodeDialog user={editingCode} onClose={() => setEditingCode(null)} />}
    </Card>
  );
}
