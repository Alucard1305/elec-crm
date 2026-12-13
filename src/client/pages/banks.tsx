import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Ban, Banknote, Landmark, Minus, Pencil, Plus, Wallet } from "lucide-react";
import { CURRENCIES } from "@shared/entities";
import { formatAppDate, formatMoney, parseMoney, todayInQatar } from "@shared/format";
import { api } from "@/lib/api";
import { permissionFor, useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid, Input, Select } from "@/components/ui/form";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";
import { Modal } from "@/components/ui/modal";
import { ErrorBox } from "@/components/record/entity-form";

interface BankAccount {
  id: number;
  divisionId: number;
  divisionName: string;
  kind: "bank" | "cash";
  bankName: string;
  shortName: string | null;
  accountName: string;
  accountNumber: string | null;
  iban: string | null;
  swift: string | null;
  currency: string;
  openingBalance: number;
  openingDate: string | null;
  showOnDocuments: number | boolean;
  status: string;
  balance: number;
  balanceQar?: number;
  pendingCheques?: number;
  pendingChequesAmount?: number;
}

interface Txn {
  id: number;
  txnDate: string;
  amount: number;
  sourceType: string;
  sourceId: number | null;
  description: string | null;
  reference: string | null;
  status: string;
  transferGroupId: number | null;
  projectCode: string | null;
  userName: string | null;
  balanceAfter: number | null;
}

interface PendingCheque {
  id: number;
  number: string | null;
  chequeNumber: string | null;
  chequeDate: string | null;
  chequeBank: string | null;
  amount: number;
  clientName: string;
}

const money = (cur: string, v: number) => `${cur} ${formatMoney(v)}`;

function useCanEditBanks() {
  const { user, division } = useSession();
  return user.isSuperAdmin || permissionFor(user, division, "banks") === "edit";
}

export function BanksPage() {
  const { division } = useSession();
  const canEdit = useCanEditBanks();
  const [editing, setEditing] = useState<BankAccount | "new" | null>(null);
  const [transfer, setTransfer] = useState(false);
  const q = useQuery({
    queryKey: ["banks", division?.id ?? "all"],
    queryFn: () => api<{ rows: BankAccount[]; totalQar: number }>(`/banks${division ? `?divisionId=${division.id}` : ""}`),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="The accounts could not be loaded." onRetry={() => q.refetch()} />;
  const rows = q.data.rows;
  const active = rows.filter((r) => r.status === "active");
  const inactive = rows.filter((r) => r.status !== "active");
  const pendingTotal = active.reduce((s, r) => s + (r.currency === "QAR" ? (r.pendingChequesAmount ?? 0) : 0), 0);
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-end justify-between gap-3 p-4">
        <div>
          <p className="text-xs text-muted">Money</p>
          <h1 className="text-xl font-semibold">Banks and cash</h1>
          <p className="mt-1 text-muted">
            Total available: <span className="font-semibold text-ink" data-testid="banks-total">QAR {formatMoney(q.data.totalQar)}</span>
            {pendingTotal > 0 && <> · cheques waiting to clear: QAR {formatMoney(pendingTotal)}</>}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setTransfer(true)} disabled={active.length < 2} data-testid="bank-transfer">
              <ArrowLeftRight /> Transfer
            </Button>
            <Button variant="neutral" onClick={() => setEditing("new")} data-testid="bank-new">
              <Plus /> New account
            </Button>
          </div>
        )}
      </Card>
      {rows.length === 0 ? (
        <EmptyState icon={<Landmark />} title="No accounts yet" body="Add each bank account and the petty cash box so payments can be recorded." />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[...active, ...inactive].map((b) => (
            <Link key={b.id} to={`/banks/${b.id}`} className="block" data-testid={`bank-card-${b.id}`}>
              <Card className={`h-full p-4 hover:bg-hover ${b.status !== "active" ? "opacity-60" : ""}`}>
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-4">{b.kind === "cash" ? <Banknote /> : <Landmark />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{b.shortName ? `${b.shortName} · ${b.bankName}` : b.bankName}</p>
                    <p className="truncate text-xs text-muted">
                      {b.accountName}
                      {b.accountNumber ? ` · ${b.accountNumber}` : ""} · {b.divisionName}
                    </p>
                  </div>
                  {b.status !== "active" && <StatusPill status={b.status} />}
                </div>
                <p className={`num mt-3 text-2xl font-semibold ${b.balance < 0 ? "text-danger" : ""}`}>{money(b.currency, b.balance)}</p>
                {b.currency !== "QAR" && b.balanceQar !== undefined && <p className="text-xs text-muted">≈ QAR {formatMoney(b.balanceQar)}</p>}
                {!!b.pendingCheques && (
                  <p className="mt-1 text-xs text-[#6b3e00]">
                    {b.pendingCheques} cheque{b.pendingCheques > 1 ? "s" : ""} waiting · {money(b.currency, b.pendingChequesAmount ?? 0)}
                  </p>
                )}
              </Card>
            </Link>
          ))}
        </div>
      )}
      {editing && <AccountForm account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {transfer && <TransferForm accounts={active} onClose={() => setTransfer(false)} />}
    </div>
  );
}

function AccountForm({ account, onClose }: { account: BankAccount | null; onClose: () => void }) {
  const { divisions, division } = useSession();
  const qc = useQueryClient();
  const [f, setF] = useState({
    divisionId: String(account?.divisionId ?? division?.id ?? divisions[0]?.id ?? ""),
    kind: account?.kind ?? "bank",
    bankName: account?.bankName ?? "",
    shortName: account?.shortName ?? "",
    accountName: account?.accountName ?? "",
    accountNumber: account?.accountNumber ?? "",
    iban: account?.iban ?? "",
    swift: account?.swift ?? "",
    currency: account?.currency ?? "QAR",
    openingBalance: account ? formatMoney(account.openingBalance) : "0.00",
    openingDate: account?.openingDate ?? todayInQatar(),
    showOnDocuments: !!account?.showOnDocuments,
    status: account?.status ?? "active",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const opening = parseMoney(f.openingBalance);
    if (opening === null) return setError("Enter the opening balance as a number, e.g. 1,900.00");
    setBusy(true);
    setError(null);
    try {
      const json = { ...f, divisionId: Number(f.divisionId), openingBalance: opening, accountNumber: f.accountNumber || null, iban: f.iban || null, swift: f.swift || null, shortName: f.shortName || null, openingDate: f.openingDate || null };
      await api(account ? `/banks/${account.id}` : "/banks", { method: account ? "PUT" : "POST", json });
      await qc.invalidateQueries({ queryKey: ["banks"] });
      await qc.invalidateQueries({ queryKey: ["bank"] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={account ? `Edit ${account.bankName}` : "New account"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={busy} data-testid="bank-save">
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormGrid>
          <Field label="Division" htmlFor="b-div" required>
            <Select id="b-div" value={f.divisionId} onChange={set("divisionId")}>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Type" htmlFor="b-kind" required>
            <Select id="b-kind" value={f.kind} onChange={set("kind")}>
              <option value="bank">Bank account</option>
              <option value="cash">Cash box</option>
            </Select>
          </Field>
          <Field label={f.kind === "cash" ? "Name" : "Bank"} htmlFor="b-bank" required>
            <Input id="b-bank" value={f.bankName} onChange={set("bankName")} placeholder={f.kind === "cash" ? "Petty cash" : "QNB"} data-testid="bank-name" />
          </Field>
          {f.kind === "bank" && (
            <Field label="Short name" htmlFor="b-short" hint="Shown in Paid by and on the home page, e.g. CBQ or QNB.">
              <Input id="b-short" value={f.shortName} onChange={set("shortName")} maxLength={12} placeholder="CBQ" data-testid="bank-short-name" />
            </Field>
          )}
          <Field label="Account name" htmlFor="b-accname" required>
            <Input id="b-accname" value={f.accountName} onChange={set("accountName")} data-testid="bank-account-name" />
          </Field>
          {f.kind === "bank" && (
            <>
              <Field label="Account number" htmlFor="b-accno">
                <Input id="b-accno" value={f.accountNumber} onChange={set("accountNumber")} />
              </Field>
              <Field label="IBAN" htmlFor="b-iban">
                <Input id="b-iban" value={f.iban} onChange={set("iban")} />
              </Field>
              <Field label="SWIFT" htmlFor="b-swift">
                <Input id="b-swift" value={f.swift} onChange={set("swift")} />
              </Field>
            </>
          )}
          <Field label="Currency" htmlFor="b-cur" required>
            <Select id="b-cur" value={f.currency} onChange={set("currency")}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Opening balance" htmlFor="b-open" hint="The balance on the opening date, before any entry in the CRM.">
            <Input id="b-open" inputMode="decimal" value={f.openingBalance} onChange={set("openingBalance")} data-testid="bank-opening" />
          </Field>
          <Field label="Opening date" htmlFor="b-odate">
            <Input id="b-odate" type="date" value={f.openingDate} onChange={set("openingDate")} />
          </Field>
          <Field label="Status" htmlFor="b-status">
            <Select id="b-status" value={f.status} onChange={set("status")}>
              <option value="active">Active</option>
              <option value="inactive">Inactive (closed)</option>
            </Select>
          </Field>
        </FormGrid>
        {f.kind === "bank" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.showOnDocuments} onChange={(e) => setF({ ...f, showOnDocuments: e.target.checked })} />
            Print these bank details on invoices
          </label>
        )}
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

function TransferForm({ accounts, onClose }: { accounts: BankAccount[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ fromId: String(accounts[0]?.id ?? ""), toId: String(accounts[1]?.id ?? ""), txnDate: todayInQatar(), amount: "", amountTo: "", description: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const from = accounts.find((a) => String(a.id) === f.fromId);
  const to = accounts.find((a) => String(a.id) === f.toId);
  const differentCurrency = !!from && !!to && from.currency !== to.currency;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const amount = parseMoney(f.amount);
    const amountTo = differentCurrency ? parseMoney(f.amountTo) : null;
    if (!amount || amount <= 0) return setError("Enter the amount.");
    if (differentCurrency && (!amountTo || amountTo <= 0)) return setError(`Enter the amount received in ${to?.currency}.`);
    setBusy(true);
    setError(null);
    try {
      await api("/banks/transfer", { method: "POST", json: { fromId: Number(f.fromId), toId: Number(f.toId), txnDate: f.txnDate, amount, amountTo, description: f.description || null } });
      await qc.invalidateQueries({ queryKey: ["banks"] });
      await qc.invalidateQueries({ queryKey: ["bank"] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const label = (a: BankAccount) => `${a.bankName} · ${a.accountName} (${a.currency})`;
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title="Transfer between accounts"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={busy} data-testid="transfer-save">
            Transfer
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormGrid>
          <Field label="From" htmlFor="t-from" required>
            <Select id="t-from" value={f.fromId} onChange={set("fromId")}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {label(a)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="To" htmlFor="t-to" required>
            <Select id="t-to" value={f.toId} onChange={set("toId")}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {label(a)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date" htmlFor="t-date" required>
            <Input id="t-date" type="date" value={f.txnDate} onChange={set("txnDate")} />
          </Field>
          <Field label={`Amount${from ? ` (${from.currency})` : ""}`} htmlFor="t-amount" required>
            <Input id="t-amount" inputMode="decimal" value={f.amount} onChange={set("amount")} data-testid="transfer-amount" />
          </Field>
          {differentCurrency && (
            <Field label={`Amount received (${to?.currency})`} htmlFor="t-amount-to" required>
              <Input id="t-amount-to" inputMode="decimal" value={f.amountTo} onChange={set("amountTo")} />
            </Field>
          )}
          <Field label="Description" htmlFor="t-desc">
            <Input id="t-desc" value={f.description} onChange={set("description")} />
          </Field>
        </FormGrid>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

function ManualEntryForm({ account, direction, onClose }: { account: BankAccount; direction: "in" | "out"; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ txnDate: todayInQatar(), amount: "", description: "", reference: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const amount = parseMoney(f.amount);
    if (!amount || amount <= 0) return setError("Enter the amount.");
    setBusy(true);
    setError(null);
    try {
      await api(`/banks/${account.id}/transactions`, { method: "POST", json: { direction, txnDate: f.txnDate, amount, description: f.description, reference: f.reference || null } });
      await qc.invalidateQueries({ queryKey: ["banks"] });
      await qc.invalidateQueries({ queryKey: ["bank"] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={direction === "in" ? "Money in" : "Money out"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={busy} data-testid="manual-save">
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-muted">
          {direction === "in" ? "A deposit that is not a client payment, for example a loan or capital." : "Bank charges or any other money out that is not an expense or supplier payment."}
        </p>
        <FormGrid>
          <Field label="Date" htmlFor="m-date" required>
            <Input id="m-date" type="date" value={f.txnDate} onChange={set("txnDate")} />
          </Field>
          <Field label={`Amount (${account.currency})`} htmlFor="m-amount" required>
            <Input id="m-amount" inputMode="decimal" value={f.amount} onChange={set("amount")} data-testid="manual-amount" />
          </Field>
          <Field label="Description" htmlFor="m-desc" required>
            <Input id="m-desc" value={f.description} onChange={set("description")} data-testid="manual-desc" />
          </Field>
          <Field label="Reference" htmlFor="m-ref">
            <Input id="m-ref" value={f.reference} onChange={set("reference")} />
          </Field>
        </FormGrid>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

const SOURCE_LABEL: Record<string, string> = { payment: "Client payment", manual: "Manual", transfer: "Transfer", expense: "Expense", supplier_payment: "Supplier payment", salary: "Salaries" };

export function BankRecordPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const canEdit = useCanEditBanks();
  const [editing, setEditing] = useState(false);
  const [manual, setManual] = useState<"in" | "out" | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["bank", id], queryFn: () => api<{ account: BankAccount; transactions: Txn[]; pendingCheques: PendingCheque[] }>(`/banks/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This account could not be loaded." onRetry={() => q.refetch()} />;
  const { account: a, transactions, pendingCheques } = q.data;
  const cancelTxn = async () => {
    if (!cancelId) return;
    setError(null);
    try {
      await api(`/banks/transactions/${cancelId}/cancel`, { method: "POST", json: {} });
      await qc.invalidateQueries({ queryKey: ["bank"] });
      await qc.invalidateQueries({ queryKey: ["banks"] });
      setCancelId(null);
    } catch (e) {
      setError((e as Error).message);
      setCancelId(null);
    }
  };
  return (
    <div className="space-y-3">
      <Card className="p-4">
        <p className="text-xs text-muted">
          <Link to="/banks" className="text-info hover:underline">
            Banks and cash
          </Link>{" "}
          · {a.divisionName}
        </p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold" data-testid="bank-title">
              {a.bankName} · {a.accountName}
            </h1>
            <p className="text-muted">{[a.accountNumber, a.iban, a.swift].filter(Boolean).join(" · ") || (a.kind === "cash" ? "Cash box" : "")}</p>
          </div>
          <div className="text-end">
            <p className="text-xs text-muted">Balance</p>
            <p className={`num text-2xl font-semibold ${a.balance < 0 ? "text-danger" : ""}`} data-testid="bank-balance">
              {money(a.currency, a.balance)}
            </p>
          </div>
        </div>
        {canEdit && a.status === "active" && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => setManual("in")} data-testid="manual-in">
              <Plus /> Money in
            </Button>
            <Button onClick={() => setManual("out")} data-testid="manual-out">
              <Minus /> Money out
            </Button>
            <Button onClick={() => setEditing(true)}>
              <Pencil /> Edit account
            </Button>
          </div>
        )}
      </Card>
      <ErrorBox message={error} />
      {pendingCheques.length > 0 && (
        <Card>
          <CardHeader icon={<Wallet />} title="Cheques waiting to clear" count={pendingCheques.length} />
          <ul className="divide-y divide-line-soft px-4 pb-2">
            {pendingCheques.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                <Link to={`/payments/${c.id}`} className="text-info hover:underline">
                  {c.chequeNumber ? `Cheque ${c.chequeNumber}` : (c.number ?? `Payment #${c.id}`)} · {c.clientName}
                </Link>
                <span className="text-muted">
                  {formatAppDate(c.chequeDate)} · <span className="num font-medium text-ink">{formatMoney(c.amount)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <CardHeader icon={<Landmark />} title="Transactions" count={transactions.length} />
        {transactions.length === 0 ? (
          <p className="px-4 pb-4 text-muted">No entries yet. Opening balance {money(a.currency, a.openingBalance)}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">Date</th>
                  <th className="px-3 text-start font-semibold">Description</th>
                  <th className="px-3 text-start font-semibold">Type</th>
                  <th className="px-3 text-end font-semibold">In</th>
                  <th className="px-3 text-end font-semibold">Out</th>
                  <th className="px-3 text-end font-semibold">Balance</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id} className={`border-b border-line-soft ${t.status !== "posted" ? "text-muted line-through" : ""}`}>
                    <td className="h-9 px-4 whitespace-nowrap">{formatAppDate(t.txnDate)}</td>
                    <td className="px-3">
                      {t.sourceType === "payment" && t.sourceId ? (
                        <Link to={`/payments/${t.sourceId}`} className="text-info hover:underline">
                          {t.description}
                        </Link>
                      ) : (
                        t.description
                      )}
                      {t.reference && <span className="text-muted"> · {t.reference}</span>}
                    </td>
                    <td className="px-3 text-muted">{SOURCE_LABEL[t.sourceType] ?? t.sourceType}</td>
                    <td className="num px-3 text-end text-success">{t.amount > 0 ? formatMoney(t.amount) : ""}</td>
                    <td className="num px-3 text-end">{t.amount < 0 ? formatMoney(-t.amount) : ""}</td>
                    <td className="num px-3 text-end font-medium">{t.balanceAfter !== null ? formatMoney(t.balanceAfter) : ""}</td>
                    <td className="px-2">
                      {canEdit && t.status === "posted" && (t.sourceType === "manual" || t.sourceType === "transfer") && (
                        <button type="button" className="rounded p-1 text-muted hover:bg-hover hover:text-danger" aria-label="Cancel entry" title="Cancel entry" onClick={() => setCancelId(t.id)}>
                          <Ban className="size-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="text-muted">
                  <td className="h-9 px-4">{a.openingDate ? formatAppDate(a.openingDate) : ""}</td>
                  <td className="px-3" colSpan={4}>
                    Opening balance
                  </td>
                  <td className="num px-3 text-end">{formatMoney(a.openingBalance)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <AccountForm account={a} onClose={() => setEditing(false)} />}
      {manual && <ManualEntryForm account={a} direction={manual} onClose={() => setManual(null)} />}
      {cancelId && (
        <Modal
          open
          onOpenChange={(v) => !v && setCancelId(null)}
          title="Cancel this entry?"
          footer={
            <>
              <Button onClick={() => setCancelId(null)}>Back</Button>
              <Button variant="danger" onClick={() => void cancelTxn()}>
                Cancel entry
              </Button>
            </>
          }
        >
          <p>The entry stays in the list, crossed out, and no longer counts in the balance. For a transfer, both sides are cancelled.</p>
        </Modal>
      )}
    </div>
  );
}
