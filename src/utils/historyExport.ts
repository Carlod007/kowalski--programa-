import type { Category, Transaction } from "@/types/transaction";
import { CATEGORY_META } from "@/utils/category";
import {
  DEFAULT_TIME_ZONE,
  formatTime24,
  getMonthId,
  resolveTimeZone,
  shiftMonthId,
  toDateInputValue,
} from "@/utils/date";
import { classifyOutflow } from "@/utils/expenseClassification";
import { getRecordedDate } from "@/utils/transactionTiming";

export const HISTORY_EXPORT_HEADERS = [
  "Mes",
  "Fecha de operación",
  "Fecha de registro",
  "Hora de registro (24 h)",
  "Tipo",
  "Naturaleza",
  "Categoría",
  "Subcategoría",
  "Etiquetas",
  "Método de pago",
  "Origen o vínculo",
  "Monto (S/)",
  "Nota",
] as const;

export type HistoryExportType =
  | "Ingreso repartido"
  | "Aporte directo"
  | "Egreso"
  | "Préstamo recibido";

export type HistoryExportNature =
  | "Consumo"
  | "Pago de deuda"
  | "Uso de ahorro"
  | "Entrada"
  | "Financiamiento";

export type HistoryExportItem = {
  monthId: string;
  tx: Transaction;
};

export type HistoryExportRow = {
  monthId: string;
  operationDateStr: string;
  operationDate: Date | null;
  recordedDateStr: string;
  recordedDate: Date | null;
  recordedTime: string;
  type: HistoryExportType;
  nature: HistoryExportNature;
  category: string;
  categoryKey: Category | null;
  subcategory: string;
  tags: string;
  paymentMethod: string;
  originOrLink: string;
  amountCents: number;
  amountSoles: number;
  note: string;
};

export type HistoryExportSummary = {
  distributedIncomeCents: number;
  directSavingsCents: number;
  ownInflowsCents: number;
  loanReceiptCents: number;
  consumptionCents: number;
  savingsUsageCents: number;
  debtPaymentCents: number;
  totalExpensesCents: number;
  consumptionByCategoryCents: Record<Category, number>;
};

export type BuildHistoryRowsOptions = {
  timeZone?: string | null;
  importedLoanIds?: ReadonlySet<string>;
};

// Excel representa los días con una fecha UTC sin hora: no desplaza el día
// declarado al abrir el archivo en otra zona horaria.
function calendarDate(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.toISOString().slice(0, 10) === day ? parsed : null;
}

/**
 * Neutraliza cadenas que Excel o Google Sheets interpretarían como fórmula
 * al abrir un CSV. Solo se usa en exportación CSV; en XLSX las celdas se
 * escriben como tipo texto explícito con formato "@".
 */
export function sanitizeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (
    safe.includes(";") ||
    safe.includes('"') ||
    safe.includes("\n") ||
    safe.includes("\r")
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function getExpenseOriginOrLink(tx: Extract<Transaction, { type: "expense" }>): string {
  if (tx.creditCardStatementId || tx.creditCardChargeKind === "interest-fees") {
    return tx.creditCardName
      ? `Intereses y cargos tarjeta ${tx.creditCardName}`
      : "Intereses y cargos tarjeta";
  }
  if (tx.creditCardId) {
    return tx.creditCardName
      ? `Tarjeta ${tx.creditCardName}`
      : "Tarjeta de crédito";
  }
  if (tx.fundedByLoanId) {
    return `Financiado con ${tx.fundedByLoanName ?? "préstamo"}`;
  }
  if (tx.loanPaymentId) {
    return "Pago de préstamo";
  }
  return "";
}

function isImportedLoanReceipt(
  tx: Transaction,
  importedLoanIds: ReadonlySet<string>,
): boolean {
  return tx.type === "loan" && importedLoanIds.has(tx.loanId);
}

export function buildHistoryRows(
  items: readonly HistoryExportItem[],
  options: BuildHistoryRowsOptions = {},
): HistoryExportRow[] {
  const timeZone = resolveTimeZone(options.timeZone ?? DEFAULT_TIME_ZONE);
  const importedLoanIds = options.importedLoanIds ?? new Set<string>();

  return items
    .filter(({ tx }) => !isImportedLoanReceipt(tx, importedLoanIds))
    .map(({ monthId, tx }) => {
      const recorded = getRecordedDate(tx);
      const recordedDateStr = recorded ? toDateInputValue(recorded, timeZone) : "";
      const recordedTime = recorded ? formatTime24(recorded, timeZone) : "";
      const resolvedMonthId =
        monthId ||
        (recorded ? getMonthId(recorded, timeZone) : tx.transactionDate.slice(0, 7));

      const base = {
        monthId: resolvedMonthId,
        operationDateStr: tx.transactionDate,
        operationDate: calendarDate(tx.transactionDate),
        recordedDateStr,
        recordedDate: calendarDate(recordedDateStr),
        recordedTime,
        amountCents: tx.amountCents,
        amountSoles: tx.amountCents / 100,
        note: tx.description ?? "",
      };

      if (tx.type === "income") {
        const isDirect = Boolean(tx.isDirectSavings);
        return {
          ...base,
          type: isDirect ? ("Aporte directo" as const) : ("Ingreso repartido" as const),
          nature: "Entrada" as const,
          category: "",
          categoryKey: null,
          subcategory: "",
          tags: "",
          paymentMethod: "",
          originOrLink: tx.source,
        };
      }

      if (tx.type === "loan") {
        return {
          ...base,
          type: "Préstamo recibido" as const,
          nature: "Financiamiento" as const,
          category: "",
          categoryKey: null,
          subcategory: "",
          tags: "",
          paymentMethod: "",
          originOrLink: tx.lender ?? "",
        };
      }

      const outflowKind = classifyOutflow(tx);
      const nature: HistoryExportNature =
        outflowKind === "debt-payment"
          ? "Pago de deuda"
          : tx.category === "ahorro"
            ? "Uso de ahorro"
            : "Consumo";

      return {
        ...base,
        type: "Egreso" as const,
        nature,
        category: CATEGORY_META[tx.category].label,
        categoryKey: tx.category,
        subcategory: tx.subcategory,
        tags: (tx.tags ?? []).join(" | "),
        paymentMethod: tx.paymentMethod,
        originOrLink: getExpenseOriginOrLink(tx),
      };
    });
}

export function summarizeHistoryRows(
  rows: readonly HistoryExportRow[],
): HistoryExportSummary {
  const consumptionByCategoryCents: Record<Category, number> = {
    necesidad: 0,
    ocio: 0,
    ahorro: 0,
  };
  let distributedIncomeCents = 0;
  let directSavingsCents = 0;
  let loanReceiptCents = 0;
  let consumptionCents = 0;
  let savingsUsageCents = 0;
  let debtPaymentCents = 0;

  for (const row of rows) {
    if (row.type === "Ingreso repartido") {
      distributedIncomeCents += row.amountCents;
    } else if (row.type === "Aporte directo") {
      directSavingsCents += row.amountCents;
    } else if (row.type === "Préstamo recibido") {
      loanReceiptCents += row.amountCents;
    } else if (row.nature === "Pago de deuda") {
      debtPaymentCents += row.amountCents;
    } else if (row.nature === "Uso de ahorro") {
      savingsUsageCents += row.amountCents;
      if (row.categoryKey) {
        consumptionByCategoryCents[row.categoryKey] += row.amountCents;
      }
    } else {
      consumptionCents += row.amountCents;
      if (row.categoryKey) {
        consumptionByCategoryCents[row.categoryKey] += row.amountCents;
      }
    }
  }

  return {
    distributedIncomeCents,
    directSavingsCents,
    ownInflowsCents: distributedIncomeCents + directSavingsCents,
    loanReceiptCents,
    consumptionCents,
    savingsUsageCents,
    debtPaymentCents,
    totalExpensesCents: consumptionCents + savingsUsageCents + debtPaymentCents,
    consumptionByCategoryCents,
  };
}

/**
 * Devuelve todos los `YYYY-MM` inclusivos en `[fromMonthId, toMonthId]`.
 */
export function listMonthIdsInRange(
  fromMonthId: string,
  toMonthId: string,
): string[] {
  if (!fromMonthId || !toMonthId || fromMonthId > toMonthId) return [];
  const result: string[] = [];
  let cursor = fromMonthId;
  while (cursor <= toMonthId) {
    result.push(cursor);
    cursor = shiftMonthId(cursor, 1);
  }
  return result;
}

export function formatHistoryRowsAsCsv(rows: readonly HistoryExportRow[]): string {
  const lines = [
    HISTORY_EXPORT_HEADERS.join(";"),
    ...rows.map((row) =>
      [
        sanitizeCsvCell(row.monthId),
        row.operationDateStr,
        row.recordedDateStr,
        row.recordedTime,
        sanitizeCsvCell(row.type),
        sanitizeCsvCell(row.nature),
        sanitizeCsvCell(row.category),
        sanitizeCsvCell(row.subcategory),
        sanitizeCsvCell(row.tags),
        sanitizeCsvCell(row.paymentMethod),
        sanitizeCsvCell(row.originOrLink),
        (row.amountCents / 100).toFixed(2),
        sanitizeCsvCell(row.note),
      ].join(";"),
    ),
  ];
  return lines.join("\n");
}
