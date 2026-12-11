import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { KeyRound, Lock, MoreHorizontal, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { UserAdminRow } from "@shared/types";
import { formatAppDateTime } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { PermissionsDialog } from "./admin-permissions";
import { EmptyState, Spinner } from "@/components/ui/states";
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
      title={`${user.hasPassword ? "Change" : "Set"} password for ${user.name ?? user.email}`}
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
        <p className="text-muted">Give this password to the person. They are logged out everywhere and choose their own password at the next login.</p>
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

const cell = "px-3 py-2 align-middle";
const menuItem = "cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover";

function passwordTag(u: UserAdminRow) {
  if (!u.hasPassword) return <span className="rounded-full bg-[#fff1d6] px-2 py-0.5 text-xs font-medium text-[#8a5a00]">Not set</span>;
  if (u.mustChangePassword) return <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-xs font-medium text-[#1a4fb5]">Temporary</span>;
  return <span className="rounded-full bg-[#dcf2e3] px-2 py-0.5 text-xs font-medium text-success">Set</span>;
}

/** Admin › User access: who can log in to the CRM (same idea as the Workforce Tracker's page). */
export function UserAccessPage() {
  const { user: me } = useSession();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UserAdminRow | null>(null);
  const [editingCode, setEditingCode] = useState<UserAdminRow | null>(null);
  const [perms, setPerms] = useState<UserAdminRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => api<UserAdminRow[]>("/admin/users"), enabled: me.isSuperAdmin });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api(`/admin/users/${id}`, { method: "PUT", json: body }),
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["admin-users"] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });

  if (!me.isSuperAdmin) return <EmptyState icon={<ShieldCheck />} title="Only the Group Super Admin can manage user access." />;

  const active = users.data?.filter((u) => u.status === "active") ?? [];
  const removed = users.data?.filter((u) => u.status !== "active") ?? [];

  const row = (u: UserAdminRow) => (
    <tr key={u.id} className="border-b border-line-soft">
      <td className={cell}>
        <p className="font-semibold">{u.employeeCode ? `Code ${u.employeeCode}` : u.email}</p>
        {u.employeeCode && <p className="text-xs text-muted">or {u.email}</p>}
      </td>
      <td className={cell}>
        <p className="font-medium">{u.name ?? "—"}</p>
        {u.jobTitle && <p className="text-xs text-muted">{u.jobTitle}</p>}
      </td>
      <td className={cell}>
        {u.status === "active" ? (
          <Select
            aria-label={`Role of ${u.email}`}
            value={u.isSuperAdmin ? "super" : u.isAdmin ? "admin" : "user"}
            disabled={u.id === me.id || update.isPending}
            onChange={(e) => update.mutate({ id: u.id, body: { isSuperAdmin: e.target.value === "super", isAdmin: e.target.value === "admin" } })}
            className="w-36"
          >
            <option value="super">Super Admin</option>
            <option value="admin">Admin</option>
            <option value="user">User</option>
          </Select>
        ) : (
          <span className="text-muted">{u.isSuperAdmin ? "Super Admin" : u.isAdmin ? "Admin" : "User"}</span>
        )}
      </td>
      <td className={cell}>
        {/* Its own column so it is easy to find (#638); Super Admins always have everything. */}
        {u.isSuperAdmin || u.isAdmin ? (
          <span className="text-xs text-muted">Everything</span>
        ) : (
          <Button size="sm" onClick={() => setPerms(u)} data-testid={`perms-${u.id}`}>
            <ShieldCheck /> Permissions
          </Button>
        )}
      </td>
      <td className={cell}>{passwordTag(u)}</td>
      <td className={`${cell} text-xs text-muted`}>{u.lastLoginAt ? formatAppDateTime(u.lastLoginAt) : "Never"}</td>
      <td className={`${cell} text-end`}>
        <div className="flex items-center justify-end gap-1">
          {u.status === "active" && (
            <Button size="sm" variant="ghost" onClick={() => setResetting(u)} data-testid={`pw-${u.id}`}>
              <KeyRound /> {u.hasPassword ? "Change password" : "Set password"}
            </Button>
          )}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button size="icon" variant="ghost" aria-label={`More actions for ${u.email}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" className="z-50 min-w-48 rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
                <DropdownMenu.Item onSelect={() => setEditingCode(u)} className={menuItem}>
                  {u.employeeCode ? "Change employee code" : "Add employee code"}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </td>
      {/* Delete at the right of the row (#632): access is removed, the person's history stays. */}
      <td className={`${cell} text-end`}>
        {u.id !== me.id && (
          <Button
            size="sm"
            variant="ghost"
            className={u.status === "active" ? "text-danger" : ""}
            data-testid={`remove-${u.id}`}
            onClick={() => {
              if (u.status === "active" && !window.confirm(`Remove CRM access for ${u.name ?? u.email}? They are logged out at once.`)) return;
              update.mutate({ id: u.id, body: { status: u.status === "active" ? "disabled" : "active" } });
            }}
          >
            {u.status === "active" ? <><Trash2 /> Delete</> : "Give access again"}
          </Button>
        )}
      </td>
    </tr>
  );

  const table = (rows: UserAdminRow[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px] table-fixed text-sm">
        <colgroup><col className="w-[20%]" /><col className="w-[14%]" /><col className="w-[15%]" /><col className="w-[12%]" /><col className="w-[9%]" /><col className="w-[11%]" /><col className="w-[12%]" /><col className="w-[7%]" /></colgroup>
        <thead>
          <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
            <th className="h-8 px-3 text-start font-semibold">Logs in with</th>
            <th className="px-3 text-start font-semibold">Name</th>
            <th className="px-3 text-start font-semibold">Role</th>
            <th className="px-3 text-start font-semibold">Permissions</th>
            <th className="px-3 text-start font-semibold">Password</th>
            <th className="px-3 text-start font-semibold">Last login</th>
            <th className="px-3 text-end font-semibold">Actions</th>
            <th className="px-3 text-end font-semibold">Delete</th>
          </tr>
        </thead>
        <tbody>{rows.map(row)}</tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">
            <Link to="/admin" className="hover:underline">Admin</Link> › User access
          </p>
          <h1 className="text-xl font-semibold">User access</h1>
          <p className="mt-1 max-w-2xl text-muted">
            Only the people listed here can log in. They use their employee code or email, and a password you set here. At the first login they choose their own password.
          </p>
        </div>
        <Button variant="brand" onClick={() => setAdding(true)} data-testid="add-user">
          <Plus /> Add a person
        </Button>
      </Card>
      <ErrorBox message={error} />
      <Card>
        <CardHeader icon={<Lock />} title="Has access" count={active.length} />
        {users.isLoading ? <Spinner /> : table(active)}
      </Card>
      {removed.length > 0 && (
        <Card>
          <CardHeader icon={<Users />} title="No access" count={removed.length} />
          {table(removed)}
        </Card>
      )}
      {adding && <AddUserDialog open={adding} onOpenChange={setAdding} />}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
      {editingCode && <EmployeeCodeDialog user={editingCode} onClose={() => setEditingCode(null)} />}
      {perms && <PermissionsDialog user={perms} onClose={() => setPerms(null)} />}
    </div>
  );
}
