import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload, ShieldCheck } from "lucide-react";
import { IMPORT_CHUNK, IMPORT_TARGETS, autoMatch, buildRow, normalizeHeader, type ImportTarget } from "@shared/import";
import { formatAppDateTime, formatNumber } from "@shared/format";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { EmptyState } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";
import { loadChunk } from "@/lib/chunk";

type Cell = string | number | boolean | Date | null;
interface Sheet {
  fileName: string;
  rows: Cell[][];
}
type RowResult = { line: number; status: "new" | "updated" | "unchanged" | "skipped" | "error"; message?: string; warning?: string };

const LIST_PATH: Record<ImportTarget, string> = { clients: "/clients", contacts: "/clients", suppliers: "/suppliers", products: "/products", projects: "/projects", invoices: "/invoices", payments: "/payments", employees: "/employees", attendance: "/employees/attendance" };

/** Reads .xlsx with read-excel-file and .csv/.tab/.txt with Papa Parse (both loaded only when needed). */
async function readFile(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const { readSheet } = await loadChunk(() => import("read-excel-file/browser"));
    return (await readSheet(file)) as Cell[][];
  }
  if (name.endsWith(".xls") || name.endsWith(".fmp12")) {
    throw new Error("This is an old Excel (.xls) or FileMaker file. In FileMaker choose File › Export Records › Excel Workbooks (.xlsx).");
  }
  const buf = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    // FileMaker on Mac exports "Macintosh" text by default.
    text = new TextDecoder("macintosh").decode(buf);
  }
  const Papa = (await loadChunk(() => import("papaparse"))).default;
  const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimiter: name.endsWith(".tab") ? "\t" : "" });
  return res.data;
}

function Steps({ step }: { step: number }) {
  const labels = ["Choose file", "Match columns", "Check", "Import"];
  return (
    <ol className="flex flex-wrap gap-2 text-sm">
      {labels.map((l, i) => (
        <li key={l} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1", i === step ? "bg-[var(--div-primary)] font-semibold text-[var(--div-on-primary)]" : i < step ? "bg-[#dcf2e3] text-success" : "bg-[#ecebea] text-ink-2")}>
          <span className="num">{i + 1}</span> {l}
        </li>
      ))}
    </ol>
  );
}

function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <p className="text-sm text-ink-2">
        {label} {formatNumber(done)} of {formatNumber(total)} rows ({pct}%)
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-[#ecebea]">
        <div className="h-full bg-[var(--div-primary)] transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Counts({ results }: { results: RowResult[] }) {
  const n = (s: RowResult["status"]) => results.filter((r) => r.status === s).length;
  const items: [string, number, string][] = [
    ["New", n("new"), "text-success"],
    ["Update", n("updated"), "text-info"],
    ["No change", n("unchanged"), "text-muted"],
    ["Skipped (already there)", n("skipped"), "text-muted"],
    ["Errors", n("error"), "text-danger"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {items.map(([l, v, cls]) => (
        <div key={l} className="rounded border border-line-soft p-3">
          <dt className="text-xs text-muted">{l}</dt>
          <dd className={cn("text-xl font-semibold", cls)}>{formatNumber(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function downloadReport(fileName: string, results: RowResult[]) {
  const lines = [["Row", "Result", "Message"], ...results.filter((r) => r.message || r.warning).map((r) => [String(r.line), r.status, r.message ?? r.warning ?? ""])];
  const csv = lines.map((l) => l.map((x) => `"${x.replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
  a.download = `import-report-${fileName.replace(/\.[^.]+$/, "")}.csv`;
  a.click();
}

export function ImportPage() {
  const { user } = useSession();
  const qc = useQueryClient();
  const [target, setTarget] = useState<ImportTarget>(() => {
    const t = new URLSearchParams(window.location.search).get("target");
    return t && t in IMPORT_TARGETS ? (t as ImportTarget) : "clients";
  });
  /** Attendance sheets are usually one month per file without a month column. */
  const [sheetMonth, setSheetMonth] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<"skip" | "update">("update");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<{ done: number; total: number; results: RowResult[]; finished: boolean } | null>(null);
  const [importing, setImporting] = useState<{ done: number; total: number; results: RowResult[]; finished: boolean } | null>(null);
  const [mappingName, setMappingName] = useState("");
  const stopRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const def = IMPORT_TARGETS[target];

  const batches = useQuery({ queryKey: ["import-batches"], queryFn: () => api<{ id: number; target: string; fileName: string; rowsTotal: number; rowsImported: number; rowsSkipped: number; rowsFailed: number; status: string; createdAt: number; userName: string | null }[]>("/admin/import/batches"), enabled: user.isSuperAdmin });
  const saved = useQuery({ queryKey: ["import-mappings", target], queryFn: () => api<{ id: number; name: string; mapping: Record<string, string> }[]>(`/admin/import/mappings?target=${target}`), enabled: user.isSuperAdmin });

  const headers = useMemo(() => {
    if (!sheet) return [];
    const width = Math.max(...sheet.rows.slice(0, 50).map((r) => r.length), 0);
    return Array.from({ length: width }, (_, i) => (hasHeader ? String(sheet.rows[0]?.[i] ?? "").trim() || `Column ${i + 1}` : `Column ${i + 1}`));
  }, [sheet, hasHeader]);
  const dataRows = useMemo(() => (sheet ? (hasHeader ? sheet.rows.slice(1) : sheet.rows) : []), [sheet, hasHeader]);
  const firstLine = hasHeader ? 2 : 1;

  if (!user.isSuperAdmin) return <EmptyState icon={<ShieldCheck />} title="Only the Group Super Admin can import data." />;

  const applyMapping = (hdrs: string[], t: ImportTarget) => {
    const savedMap = saved.data?.[0]?.mapping;
    const auto = autoMatch(hdrs, IMPORT_TARGETS[t].fields);
    if (savedMap && hdrs.some((h) => savedMap[h])) {
      const m: Record<number, string> = {};
      hdrs.forEach((h, i) => {
        if (savedMap[h]) m[i] = savedMap[h]!;
      });
      setMapping(m);
    } else setMapping(auto);
  };

  const onFile = async (file: File) => {
    setError(null);
    try {
      const rows = await readFile(file);
      if (rows.length < 1) throw new Error("The file is empty.");
      const s = { fileName: file.name, rows };
      // FileMaker CSV has no header row: if no cell of the first row matches a field name, assume data.
      const first = rows[0]!.map((c) => String(c ?? ""));
      const looksLikeHeader = Object.keys(autoMatch(first, def.fields)).length > 0 || first.every((c) => c === "" || !/^[\d.,-]+$/.test(c));
      setHasHeader(looksLikeHeader);
      setSheet(s);
      const hdrs = first.map((h, i) => (looksLikeHeader ? h.trim() || `Column ${i + 1}` : `Column ${i + 1}`));
      applyMapping(hdrs, target);
      setStep(1);
    } catch (e) {
      setError((e as Error).message || "This file could not be read.");
    }
  };

  const built = () =>
    dataRows
      .map((cells, i) => {
        const r = { line: i + firstLine, ...buildRow(cells, mapping, def.fields) };
        if (target === "attendance" && sheetMonth && Object.keys(r.data).length && !r.data.month) r.data.month = sheetMonth;
        return r;
      })
      .filter((r) => Object.keys(r.data).length > 0 || r.errors.length > 0);

  // Required fields with a default (country = Qatar…) and auto-numbered codes can be left out.
  const missingRequired = def.fields.filter((f) => f.required && f.default === undefined && !Object.values(mapping).includes(f.key) && !(f.key === "code" && (target === "clients" || target === "suppliers")) && !(f.key === "month" && target === "attendance" && sheetMonth) &&
    // Projects matched by code can update only some columns, e.g. amounts (#696); a new project without a description still fails on the server.
    !(f.key === "description" && target === "projects" && Object.values(mapping).includes("projectCode")));

  /** Runs every row through the API in chunks. Dry run = check only. */
  // modeNow: the radio handler passes the new mode, since its closure still holds the old state.
  const run = async (dryRun: boolean, modeNow = mode) => {
    const rows = built();
    const local: RowResult[] = [];
    const send: { line: number; data: Record<string, string | number | boolean | null> }[] = [];
    const keyField = target === "contacts" ? null : target === "projects" ? "projectCode" : target === "invoices" || target === "payments" ? "number" : target === "employees" || target === "attendance" ? "employeeNumber" : "code";
    const seen = new Map<string, number>();
    for (const r of rows) {
      if (r.errors.length) {
        local.push({ line: r.line, status: "error", message: r.errors.join("; ") });
        continue;
      }
      const rawKey = keyField ? r.data[keyField] : null;
      // Invoice and receipt numbers repeat across divisions.
      const key =
        rawKey !== null && rawKey !== undefined && (target === "invoices" || target === "payments")
          ? `${String(r.data.division ?? "").toLowerCase()}|${rawKey}`
          : rawKey !== null && rawKey !== undefined && target === "attendance"
            ? `${rawKey}|${String(r.data.month ?? "")}`
            : rawKey;
      if (key !== null && key !== undefined) {
        const k = String(key).toLowerCase();
        if (seen.has(k)) {
          local.push({ line: r.line, status: "error", message: `Same ${def.keyLabel} as row ${seen.get(k)}` });
          continue;
        }
        seen.set(k, r.line);
      }
      send.push({ line: r.line, data: r.data });
    }
    const all: RowResult[] = [...local];
    stopRef.current = false;
    let batchId: number | undefined;
    if (!dryRun) {
      batchId = (await api<{ id: number }>("/admin/import/batches", { method: "POST", json: { target, fileName: sheet!.fileName, rowsTotal: rows.length } })).id;
      setImporting({ done: local.length, total: rows.length, results: [...all], finished: false });
    } else setChecking({ done: local.length, total: rows.length, results: [...all], finished: false });
    for (let i = 0; i < send.length; i += IMPORT_CHUNK) {
      if (stopRef.current) break;
      const chunk = send.slice(i, i + IMPORT_CHUNK);
      let res: RowResult[];
      try {
        res = (await api<{ results: RowResult[] }>(`/admin/import/${target}`, { method: "POST", json: { rows: chunk, mode: modeNow, dryRun, batchId, fileName: sheet!.fileName } })).results;
      } catch (e) {
        res = chunk.map((r) => ({ line: r.line, status: "error" as const, message: (e as Error).message }));
      }
      all.push(...res);
      const done = Math.min(local.length + i + chunk.length, rows.length);
      if (dryRun) setChecking({ done, total: rows.length, results: [...all], finished: false });
      else setImporting({ done, total: rows.length, results: [...all], finished: false });
    }
    all.sort((a, b) => a.line - b.line);
    if (dryRun) setChecking({ done: rows.length, total: rows.length, results: all, finished: true });
    else {
      const summary = { new: all.filter((r) => r.status === "new").length, updated: all.filter((r) => r.status === "updated").length, errors: all.filter((r) => r.status === "error").slice(0, 500) };
      await api(`/admin/import/batches/${batchId}/finish`, { method: "POST", json: { status: stopRef.current ? "stopped" : "done", report: summary } }).catch(() => undefined);
      setImporting({ done: rows.length, total: rows.length, results: all, finished: true });
      await qc.invalidateQueries();
    }
  };

  const reset = () => {
    setSheet(null);
    setStep(0);
    setChecking(null);
    setImporting(null);
    setMapping({});
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const saveMapping = async () => {
    if (!mappingName.trim()) return;
    const m: Record<string, string> = {};
    Object.entries(mapping).forEach(([i, key]) => {
      const h = headers[Number(i)];
      if (h) m[h] = key;
    });
    await api("/admin/import/mappings", { method: "POST", json: { target, name: mappingName.trim(), mapping: m } });
    await saved.refetch();
    setMappingName("");
  };

  const problems = (checking ?? importing)?.results.filter((r) => r.status === "error" || r.warning) ?? [];

  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <div>
          <p className="text-xs text-muted">
            <Link to="/admin" className="hover:underline">Admin</Link> › Import
          </p>
          <h1 className="text-xl font-semibold">Import from FileMaker or Excel</h1>
          <p className="mt-1 max-w-3xl text-muted">
            In FileMaker choose <b>File › Export Records</b>, type <b>Excel Workbooks (.xlsx)</b>, and tick <b>Use field names as column names</b>. CSV works too. Import in this order: clients, contacts, suppliers, products, projects, past invoices, past payments; employees before attendance.
          </p>
        </div>
        <Steps step={step} />
      </Card>

      {step === 0 && (
        <Card className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
            {(Object.keys(IMPORT_TARGETS) as ImportTarget[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTarget(k)}
                className={cn("rounded border p-3 text-start", target === k ? "border-[var(--div-primary)] bg-hover ring-1 ring-[var(--div-primary)]" : "border-line hover:bg-hover")}
                data-testid={`target-${k}`}
              >
                <span className="font-semibold">{IMPORT_TARGETS[k].label}</span>
              </button>
            ))}
          </div>
          <p className="text-muted">{def.help}</p>
          {target === "attendance" && (
            <label className="flex max-w-xs flex-col gap-1">
              <span className="font-medium">Month of this sheet</span>
              <Input type="month" value={sheetMonth} onChange={(e) => setSheetMonth(e.target.value)} data-testid="import-month" />
              <span className="text-xs text-muted">Used for rows without a month column.</span>
            </label>
          )}
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded border-2 border-dashed border-line p-8 text-center hover:bg-hover">
            <Upload className="size-6 text-muted" />
            <span className="font-medium">Choose the {def.label.toLowerCase()} file</span>
            <span className="text-xs text-muted">.xlsx, .csv or .tab</span>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,.tab,.txt,.xls"
              className="sr-only"
              data-testid="import-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
              }}
            />
          </label>
          <ErrorBox message={error} />
        </Card>
      )}

      {step === 1 && sheet && (
        <Card>
          <CardHeader icon={<FileSpreadsheet />} title={`${sheet.fileName} → ${def.label}`} count={dataRows.length} />
          <div className="flex flex-wrap items-center gap-4 px-4 pb-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => {
                  setHasHeader(e.target.checked);
                  const hdrs = headers.map((_, i) => (e.target.checked ? String(sheet.rows[0]?.[i] ?? "").trim() || `Column ${i + 1}` : `Column ${i + 1}`));
                  applyMapping(hdrs, target);
                }}
                className="size-4"
              />
              The first row has the column names
            </label>
            {saved.data && saved.data.length > 0 && (
              <label className="flex items-center gap-2">
                Saved matching
                <Select
                  className="w-56"
                  value=""
                  onChange={(e) => {
                    const m = saved.data.find((x) => String(x.id) === e.target.value)?.mapping;
                    if (!m) return;
                    const next: Record<number, string> = {};
                    headers.forEach((h, i) => {
                      if (m[h]) next[i] = m[h]!;
                    });
                    setMapping(next);
                  }}
                >
                  <option value="">Apply…</option>
                  {saved.data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">Column in your file</th>
                  <th className="px-3 text-start font-semibold">Examples</th>
                  <th className="w-72 px-3 text-start font-semibold">Goes into</th>
                </tr>
              </thead>
              <tbody>
                {headers.map((h, i) => {
                  const samples = dataRows
                    .slice(0, 3)
                    .map((r) => r[i])
                    .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
                    .map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v)));
                  return (
                    <tr key={i} className="border-b border-line-soft">
                      <td className="h-10 px-4 font-medium">{h}</td>
                      <td className="max-w-80 truncate px-3 text-muted">{samples.join(" · ") || "—"}</td>
                      <td className="px-3 py-1">
                        <Select
                          aria-label={`Field for ${h}`}
                          data-testid={`map-${normalizeHeader(h).replace(/ /g, "-")}`}
                          value={mapping[i] ?? ""}
                          onChange={(e) =>
                            setMapping((m) => {
                              const next = { ...m };
                              // One column per field.
                              for (const [k, v] of Object.entries(next)) if (v === e.target.value) delete next[Number(k)];
                              if (e.target.value) next[i] = e.target.value;
                              else delete next[i];
                              return next;
                            })
                          }
                        >
                          <option value="">— Don’t import —</option>
                          {def.fields
                            .filter((f) => f.kind !== "ref")
                            .map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label}
                                {f.required ? " *" : ""}
                              </option>
                            ))}
                        </Select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 p-4">
            {missingRequired.length > 0 && (
              <p className="flex items-center gap-2 text-warning">
                <AlertTriangle className="size-4" /> Still to match: {missingRequired.map((f) => f.label).join(", ")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Input className="w-56" placeholder="Name this matching (optional)" value={mappingName} onChange={(e) => setMappingName(e.target.value)} />
              <Button onClick={saveMapping} disabled={!mappingName.trim()}>
                Save matching
              </Button>
              <span className="flex-1" />
              <Button onClick={reset}>Start again</Button>
              <Button
                variant="brand"
                disabled={missingRequired.length > 0}
                data-testid="import-check"
                onClick={() => {
                  setStep(2);
                  void run(true);
                }}
              >
                Check the rows
              </Button>
            </div>
          </div>
        </Card>
      )}

      {step >= 2 && sheet && (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-4">
            <p className="font-semibold">Records that already exist ({def.keyLabel}):</p>
            {(["update", "skip"] as const).map((m) => (
              <label key={m} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  checked={mode === m}
                  disabled={step === 3}
                  onChange={() => {
                    setMode(m);
                    if (step === 2) void run(true, m);
                  }}
                />
                {m === "update" ? "Update them with the file’s values" : "Leave them as they are"}
              </label>
            ))}
          </div>
          {step === 2 && checking && (
            <>
              {!checking.finished ? (
                <Progress done={checking.done} total={checking.total} label="Checking" />
              ) : (
                <Counts results={checking.results} />
              )}
            </>
          )}
          {step === 3 && importing && (importing.finished ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-lg font-semibold text-success">
                <CheckCircle2 className="size-5" /> Import finished
              </p>
              <Counts results={importing.results} />
            </div>
          ) : (
            <Progress done={importing.done} total={importing.total} label="Importing" />
          ))}
          {problems.length > 0 && (
            <div className="max-h-80 overflow-y-auto rounded border border-line-soft">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-[#fafaf9]">
                  <tr className="text-xs text-ink-2">
                    <th className="h-8 w-20 px-3 text-start font-semibold">Row</th>
                    <th className="px-3 text-start font-semibold">Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.slice(0, 300).map((r) => (
                    <tr key={`${r.line}-${r.status}`} className="border-t border-line-soft">
                      <td className="num px-3 py-1.5">{r.line}</td>
                      <td className={cn("px-3 py-1.5", r.status === "error" ? "text-danger" : "text-warning")}>{r.message ?? r.warning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {problems.length > 0 && <Button onClick={() => downloadReport(sheet.fileName, (importing ?? checking)!.results)}>Download problem list</Button>}
            {step === 2 && (
              <>
                <Button onClick={() => setStep(1)}>Back to matching</Button>
                <Button
                  variant="brand"
                  data-testid="import-run"
                  disabled={!checking?.finished || checking.results.every((r) => r.status === "error" || r.status === "skipped" || r.status === "unchanged")}
                  onClick={() => {
                    setStep(3);
                    void run(false);
                  }}
                >
                  Import {formatNumber(checking?.results.filter((r) => r.status === "new" || r.status === "updated").length ?? 0)} rows
                </Button>
              </>
            )}
            {step === 3 && importing && !importing.finished && (
              <Button variant="danger" onClick={() => (stopRef.current = true)}>
                Stop
              </Button>
            )}
            {step === 3 && importing?.finished && (
              <>
                <Button onClick={reset}>Import another file</Button>
                <Button variant="brand" asChild>
                  <Link to={LIST_PATH[target]}>Open {def.label.toLowerCase()}</Link>
                </Button>
              </>
            )}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader icon={<FileSpreadsheet />} title="Recent imports" count={batches.data?.length} />
        {!batches.data?.length ? (
          <p className="px-4 pb-4 text-muted">No imports yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">When</th>
                  <th className="px-3 text-start font-semibold">File</th>
                  <th className="px-3 text-start font-semibold">Type</th>
                  <th className="px-3 text-end font-semibold">Imported</th>
                  <th className="px-3 text-end font-semibold">Skipped</th>
                  <th className="px-3 text-end font-semibold">Errors</th>
                  <th className="px-3 text-start font-semibold">By</th>
                </tr>
              </thead>
              <tbody>
                {batches.data.map((b) => (
                  <tr key={b.id} className="border-b border-line-soft">
                    <td className="h-9 px-4">{formatAppDateTime(b.createdAt)}</td>
                    <td className="px-3">{b.fileName}</td>
                    <td className="px-3">{IMPORT_TARGETS[b.target as ImportTarget]?.label ?? b.target}</td>
                    <td className="num px-3">{formatNumber(b.rowsImported)}</td>
                    <td className="num px-3">{formatNumber(b.rowsSkipped)}</td>
                    <td className={cn("num px-3", b.rowsFailed ? "text-danger" : "")}>{formatNumber(b.rowsFailed)}</td>
                    <td className="px-3">{b.userName ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
