/** Builds the PDF of one document in the browser. Loaded on demand (the PDF library is large). */
import { pdf } from "@react-pdf/renderer";
import type { Division } from "@shared/types";
import { APPROVED_STATUSES, INVOICE_TYPES, SALES_DOCS, type SalesDocType } from "@shared/documents";
import { formatDocDate, formatPercent } from "@shared/format";
import { api } from "@/lib/api";
import { DocumentPdf, pdfLogoKey, type PdfData, type PdfLine } from "./document";

/** The document payload as returned by GET /docs/:type/:id or the public link API. */
export interface DocPayload {
  doc: Record<string, unknown>;
  lines: PdfLine[];
  related: Record<string, Record<string, unknown>[]>;
  division?: Division;
  vatZeroNote?: string;
}

const abs = (u: string | null | undefined) => (u ? (u.startsWith("data:") || u.startsWith("http") ? u : `${window.location.origin}${u}`) : null);
const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

export function buildPdfData(type: SalesDocType, p: DocPayload, division: Division): PdfData {
  const cfg = SALES_DOCS[type];
  const d = p.doc;
  const object = str(d.subject) ?? (d.project_code ? `${d.project_code} - ${d.project_name}` : "");
  const info: [string, string][] = [["Object", object]];
  if (type === "estimate") {
    if (d.valid_until) info.push(["Validity", formatDocDate(String(d.valid_until))]);
    info.push(["Delivery", str(d.delivery_terms) ?? ""]); // always shown, even empty (#613, #647)
    info.push(["Project", str(d.project_code) ?? ""]); // Dad #1356: here instead of the recipient box, the code only as on RFQs and POs
    info.push(["Payment", str(d.payment_terms) ?? ""]); // Dad #1362: always shown, even empty
  }
  if (type === "client_po") {
    info.push(["Client PO", `${d.client_po_number}${d.client_po_date ? ` of ${formatDocDate(String(d.client_po_date))}` : ""}`]);
  }
  if (type === "invoice") {
    const t = INVOICE_TYPES.find((x) => x.value === d.type)?.label ?? "";
    info.push(["Type", `${t} invoice`]);
    const po = p.related.clientPo?.[0];
    if (po) info.push(["Your PO", String(po.clientPoNumber)]);
    if (d.due_date) info.push(["Due date", formatDocDate(String(d.due_date))]);
  }
  if (type === "delivery_note") {
    if (d.delivery_address) info.push(["Delivery", String(d.delivery_address)]);
    const po = p.related.clientPo?.[0];
    if (po) info.push(["Your PO", String(po.clientPoNumber)]);
    const inv = p.related.invoice?.[0];
    if (inv?.number) info.push(["Invoice", String(inv.number)]);
  }
  if (type === "rfq" && d.reply_due_date)
    info.push(["Reply by", formatDocDate(String(d.reply_due_date))]);
  if (type === "rfq" && d.project_code) info.push(["Project", String(d.project_code)]); // Dad #1283: the code only, as on the PO (#1250)
  if (type === "supplier_po") {
    // As on the existing PO: Object, Delivery, Goods, Payment.
    info.push(
      ["Delivery", str(d.delivery_text) ?? ""],
      ["Goods", str(d.goods_text) ?? ""],
      ["Payment", str(d.payment_text) ?? ""],
    );
    if (d.project_code) info.push(["Project", String(d.project_code)]); // Dad #1250: the code only, e.g. 129-25

  } else if (cfg.prices && d.payment_terms && type !== "estimate")
    info.push(["Payment", String(d.payment_terms)]);

  const totals: PdfData["totals"] = [];
  const cur = String(d.currency);
  const subtotal = Number(d.subtotal);
  const discount = Number(d.discount_amount ?? 0);
  const retention = Number(d.retention_amount ?? 0);
  const vatBp = Number(d.vat_bp ?? 0);
  if (type !== "client_po" && (discount || retention || vatBp)) {
    totals.push({ label: "Subtotal", value: subtotal });
    if (discount) totals.push({ label: "Discount", value: -discount });
    if (retention) totals.push({ label: `Retention ${formatPercent(Number(d.retention_bp))}`, value: -retention });
    if (vatBp) totals.push({ label: `VAT ${formatPercent(vatBp)}`, value: Number(d.vat_amount) });
  }
  totals.push({ label: `TOTAL ${cur}`, value: Number(d.total), strong: true });

  const notes: string[] = [];
  if ((type === "invoice" || type === "estimate") && !vatBp)
    notes.push(
      p.vatZeroNote ??
        (type === "invoice"
          ? "VAT IS NOT CONSIDERED IN THIS INVOICE."
          : "VAT IS NOT CONSIDERED IN THIS ESTIMATE."),
    );
  if (type === "rfq")
    notes.push(
      "Please send us your best price and delivery time for the items above.",
    );

  const lines: PdfLine[] =
    type === "client_po"
      ? [{ code: null, description: `As per client's purchase order no. ${d.client_po_number}`, unit: "LS", qtyMilli: 1000, unitPrice: Number(d.total), discountBp: 0, lineTotal: Number(d.total) }]
      : p.lines;

  return {
    kind: type,
    title: cfg.pdfTitle,
    number: str(d.number),
    revision: Number(d.revision ?? 0),
    approved: APPROVED_STATUSES.includes(String(d.status)),
    docDate: String(d.doc_date),
    infoRows: info,
    client: { code: String(d.client_code), name: String(d.client_name), address: str(d.client_address), poBox: str(d.client_po_box), city: str(d.client_city), country: str(d.client_country) },
    attention: d.contact_name ? `${d.contact_title ? `${d.contact_title} ` : ""}${d.contact_name}`.toUpperCase() : null,
    project: d.project_code ? `${d.project_code}${d.project_name ? ` - ${d.project_name}` : ""}` : null,
    currency: cur,
    prices: cfg.prices,
    lines,
    totals: cfg.prices ? totals : [],
    notes,
    remarks: str(d.notes),
    bottomNote:
      type === "delivery_note" || type === "supplier_po" // not on estimates (Dad #1453)
        ? "RETURN SIGNED AND STAMPED COPY, FOR ACCEPTANCE"
        : null,
    banks:
      type === "invoice" || type === "estimate"
        ? ((p.related.banks ?? []) as unknown as PdfData["banks"])
        : [],
    signatureBoxes: type === "delivery_note",
    division: {
      slug: division.slug,
      name: division.name,
      legalName: division.legalName,
      tagline: division.tagline,
      activityLine: division.activityLine,
      address: division.address,
      poBox: division.poBox,
      city: division.city,
      phone: division.phone,
      email: division.email,
      website: division.website,
      crNumber: division.crNumber,
      logoUrl: abs(pdfLogoKey(division.logoKey)),
      stampUrl: abs(division.stampKey),
      certUrl: abs("/brand/cert-iso.png"),
      primaryColor: division.primaryColor,
      accentColor: division.accentColor,
    },
  };
}

export function pdfFileName(type: SalesDocType, d: Record<string, unknown>): string {
  const n = d.number ? `${d.number}${Number(d.revision) ? `-REV${d.revision}` : ""}` : `DRAFT-${d.id}`;
  return `${SALES_DOCS[type].pdfTitle.replace(/\s+/g, "-")}-${n}.pdf`;
}

export async function renderPdf(type: SalesDocType, payload: DocPayload, division: Division): Promise<Blob> {
  return pdf(<DocumentPdf d={buildPdfData(type, payload, division)} />).toBlob();
}

/** Fetches a document and returns a blob URL of its PDF plus a file name. */
export async function openDocumentPdf(type: SalesDocType, id: number): Promise<{ url: string; fileName: string }> {
  const [payload, divisions] = await Promise.all([api<DocPayload>(`/docs/${type}/${id}`), api<Division[]>("/divisions")]);
  const division = divisions.find((x) => x.id === Number(payload.doc.division_id));
  if (!division) throw new Error("Division not found.");
  const blob = await renderPdf(type, payload, division);
  return { url: URL.createObjectURL(blob), fileName: pdfFileName(type, payload.doc) };
}
