import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { formatMoney, formatQty, parseMoney, parseQty } from "@shared/format";
import { api, ApiError, qs } from "@/lib/api";
import { loadChunk } from "@/lib/chunk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

/** As stored: quantity × 1000, unit cost in QAR minor units. */
interface SavedLine {
  ref: string;
  productId: number | null;
  description: string;
  unit: string;
  qtyMilli: number;
  unitCost: number;
}
/** While typing: quantity and cost stay text until Save. */
type Row = Omit<SavedLine, "qtyMilli" | "unitCost"> & { qty: string; cost: string };
interface ProductHit {
  id: number;
  code: string;
  description: string;
  unit: string | null;
  costPrice: number;
  costQar: number | null;
}

const blankRow = (n: number): Row => ({ ref: String(n), productId: null, description: "", unit: "", qty: "", cost: "" });
const lineTotal = (r: Row) => Math.round(((parseQty(r.qty) ?? 0) * (parseMoney(r.cost) ?? 0)) / 1000);

/**
 * Dad #1372, #1465: the estimate's cost sheet (REF, DESCRIPTION, UNIT, QUANTITY, UNIT COST, TOTAL COST). Super Admin only.
 * DESCRIPTION picks from the Products archive by name. It only works out costs: nothing goes into the estimate's prices.
 */
export function CostSheetModal({ estimateId, title, onClose }: { estimateId: number; title: string; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [active, setActive] = useState<{ i: number; q: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sheet = useQuery({ queryKey: ["cost-sheet", estimateId], queryFn: () => api<{ lines: SavedLine[] }>(`/estimates/${estimateId}/cost-sheet`) });
  const hits = useQuery({
    queryKey: ["cost-sheet-products", active?.q],
    queryFn: () => api<{ results: ProductHit[] }>(`/products/search${qs({ q: active!.q })}`),
    enabled: (active?.q.length ?? 0) >= 2,
    placeholderData: (prev) => prev,
  });

  const loaded = rows ?? (sheet.data ? (sheet.data.lines.length ? sheet.data.lines.map((l) => ({ ...l, qty: formatQty(l.qtyMilli), cost: formatMoney(l.unitCost) })) : [blankRow(1)]) : null);
  const set = (i: number, patch: Partial<Row>) => setRows((loaded ?? []).map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const typeDescription = (i: number, text: string) => {
    const p = hits.data?.results.find((h) => `${h.code} - ${h.description}` === text);
    // Picked from the list: the product's description, unit and cost (in QAR at the latest rate) fill the row.
    if (p) set(i, { productId: p.id, description: p.description, unit: p.unit ?? "", cost: formatMoney(p.costQar ?? p.costPrice) });
    else set(i, { description: text, productId: null });
    setActive({ i, q: text.trim() });
  };
  const total = (loaded ?? []).reduce((s, r) => s + lineTotal(r), 0);

  const save = async () => {
    if (!loaded) return;
    setError(null);
    const lines: SavedLine[] = [];
    for (const r of loaded) {
      if (!r.description.trim() && !r.qty.trim() && !r.cost.trim()) continue;
      const qtyMilli = r.qty.trim() ? parseQty(r.qty) : 0;
      const unitCost = r.cost.trim() ? parseMoney(r.cost) : 0;
      if (qtyMilli === null || qtyMilli < 0 || unitCost === null || unitCost < 0) return setError(`Row ${r.ref || lines.length + 1}: check the quantity and the unit cost.`);
      lines.push({ ref: r.ref.trim(), productId: r.productId, description: r.description.trim(), unit: r.unit.trim(), qtyMilli, unitCost });
    }
    setSaving(true);
    try {
      await api(`/estimates/${estimateId}/cost-sheet`, { method: "PUT", json: { lines } });
      await sheet.refetch();
      setRows(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Saving failed.");
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    if (!loaded) return;
    const { default: writeXlsxFile } = await loadChunk(() => import("write-excel-file"));
    const bold = { fontWeight: "bold" as const };
    const money = { type: Number, format: "#,##0.00" };
    const data = [
      ["REF", "DESCRIPTION", "UNIT", "QUANTITY", "UNIT COST", "TOTAL COST"].map((value) => ({ value, ...bold })),
      ...loaded.map((r) => [{ value: r.ref }, { value: r.description }, { value: r.unit }, { value: (parseQty(r.qty) ?? 0) / 1000, type: Number }, { value: (parseMoney(r.cost) ?? 0) / 100, ...money }, { value: lineTotal(r) / 100, ...money }]),
      [null, { value: "TOTAL QAR", ...bold }, null, null, null, { value: total / 100, ...money, ...bold }],
    ];
    await writeXlsxFile(data as never, { fileName: `Cost-sheet-${title.replace(/[^\w-]+/g, "-")}.xlsx`, columns: [{ width: 8 }, { width: 50 }, { width: 8 }, { width: 12 }, { width: 14 }, { width: 16 }] });
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Cost sheet · ${title}`}
      footer={
        <>
          <Button onClick={() => void download()} disabled={!loaded}>
            <FileSpreadsheet /> Excel
          </Button>
          <Button onClick={onClose}>Close</Button>
          <Button variant="brand" onClick={() => void save()} disabled={saving || !rows} data-testid="cost-sheet-save">
            Save
          </Button>
        </>
      }
    >
      {!loaded ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto">
          <p className="mb-2 text-xs text-muted">Only Super Admins see this sheet. It works out the costs; the estimate's prices do not change.</p>
          <datalist id="cost-sheet-products">
            {(hits.data?.results ?? []).map((p) => (
              <option key={p.id} value={`${p.code} - ${p.description}`} />
            ))}
          </datalist>
          <table className="w-full min-w-[760px] text-sm" data-testid="cost-sheet">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                {["REF", "DESCRIPTION", "UNIT", "QUANTITY", "UNIT COST", "TOTAL COST", ""].map((h, i) => (
                  <th key={i} className={`h-8 px-2 font-semibold ${i >= 3 && i <= 5 ? "text-end" : "text-start"}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loaded.map((r, i) => (
                <tr key={i} className="border-b border-line-soft">
                  <td className="w-16 px-2 py-1">
                    <Input aria-label="Ref" value={r.ref} onChange={(e) => set(i, { ref: e.target.value })} />
                  </td>
                  <td className="px-2 py-1">
                    <Input aria-label="Description" list="cost-sheet-products" autoComplete="off" value={r.description} onChange={(e) => typeDescription(i, e.target.value)} placeholder="Type a product name or a free description" data-testid={`cost-desc-${i}`} />
                  </td>
                  <td className="w-20 px-2 py-1">
                    <Input aria-label="Unit" value={r.unit} onChange={(e) => set(i, { unit: e.target.value })} />
                  </td>
                  <td className="w-24 px-2 py-1">
                    <Input aria-label="Quantity" className="text-end" inputMode="decimal" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} data-testid={`cost-qty-${i}`} />
                  </td>
                  <td className="w-32 px-2 py-1">
                    <Input aria-label="Unit cost" className="text-end" inputMode="decimal" value={r.cost} onChange={(e) => set(i, { cost: e.target.value })} data-testid={`cost-cost-${i}`} />
                  </td>
                  <td className="w-32 px-2 py-1 text-end tabular-nums">{formatMoney(lineTotal(r))}</td>
                  <td className="w-8 px-1">
                    <button type="button" aria-label="Remove row" className="text-muted hover:text-danger" onClick={() => setRows(loaded.filter((_, k) => k !== i))}>
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="px-2 pt-2 text-end font-semibold">
                  TOTAL QAR
                </td>
                <td className="px-2 pt-2 text-end font-semibold tabular-nums" data-testid="cost-total">
                  {formatMoney(total)}
                </td>
              </tr>
            </tfoot>
          </table>
          <Button className="mt-2" onClick={() => setRows([...loaded, blankRow(loaded.length + 1)])} data-testid="cost-add-row">
            <Plus /> Add row
          </Button>
        </div>
      )}
      <ErrorBox message={error} />
    </Modal>
  );
}
