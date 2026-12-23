import type { Month, MonthCaps } from "@/types/month";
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
import { calculateDistribution } from "@/utils/distribution";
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

export const BUDGET_VS_ACTUAL_HEADERS = [
  "Mes",
  "Estado",
  "Sobre",
  "% de reparto",
  "Reparto de ingresos",
  "Heredado",
  "Déficit arrastrado",
  "Traslados y ajustes netos (derivada)",
  "Tope propio",
  "Gastado propio",
  "Disponible propio",
  "% usado",
  "Tope prestado",
  "Gastado prestado",
  "Disponible prestado",
  "Nota",
] as const;

export type BudgetVsActualStatus = "Abierto" | "Cerrado" | "Sin datos";

export type BudgetVsActualRow = {
  monthId: string;
  status: BudgetVsActualStatus;
  envelope: "Necesidad" | "Ocio";
  categoryKey: keyof MonthCaps;
  distributionRatio: number;
  incomeSplitCents: number;
  inheritedCents: number;
  carriedDeficitCents: number;
  derivedNetAdjustmentsCents: number;
  totalCapCents: number;
  ownCapCents: number;
  totalSpentCents: number;
  ownSpentCents: number;
  ownAvailableCents: number;
  usedRatio: number;
  borrowedCapCents: number;
  loanFundedSpentCents: number;
  borrowedAvailableCents: number;
  note: string;
};

export type AnnualMatrixRow = {
  envelope: "Necesidad" | "Ocio";
  categoryKey: keyof MonthCaps;
  subcategory: string;
  byMonthCents: Record<string, number>;
  totalCents: number;
  shareOfTotal: number;
};

export type AnnualMatrixSubtotal = {
  byMonthCents: Record<string, number>;
  totalCents: number;
  shareOfTotal: number;
};

export type AnnualMatrixData = {
  monthIds: string[];
  necesidadRows: AnnualMatrixRow[];
  ocioRows: AnnualMatrixRow[];
  necesidadSubtotal: AnnualMatrixSubtotal;
  ocioSubtotal: AnnualMatrixSubtotal;
  grandTotal: AnnualMatrixSubtotal;
};

const ENVELOPE_CATEGORIES: readonly (keyof MonthCaps)[] = [
  "necesidad",
  "ocio",
];

function resolveMonthIncomeSplitCents(
  monthId: string,
  categoryKey: keyof MonthCaps,
  month: Partial<Month>,
  items?: readonly HistoryExportItem[],
): { cents: number; estimated: boolean } {
  const distributedIncomes = (items ?? []).filter(
    (item) =>
      item.monthId === monthId &&
      item.tx.type === "income" &&
      !item.tx.isDirectSavings,
  );

  if (distributedIncomes.length > 0) {
    let valid = true;
    let sum = 0;
    for (const item of distributedIncomes) {
      if (item.tx.type !== "income") continue;
      const part = item.tx.distribution?.[categoryKey];
      if (typeof part !== "number" || !Number.isInteger(part) || part < 0) {
        valid = false;
        break;
      }
      sum += part;
    }
    if (valid) {
      return { cents: sum, estimated: false };
    }
  }

  const totalIncomeCents = month.totalIncomeCents ?? 0;
  if (totalIncomeCents > 0 && month.distribution) {
    const calculated = calculateDistribution(
      totalIncomeCents,
      month.distribution,
    );
    return { cents: calculated[categoryKey], estimated: true };
  }

  return { cents: 0, estimated: false };
}

export function buildBudgetVsActualRows(
  monthIds: readonly string[],
  monthsById: Readonly<Record<string, Partial<Month> | undefined>>,
  items: readonly HistoryExportItem[] | undefined,
  rows: readonly HistoryExportRow[],
): BudgetVsActualRow[] {
  const result: BudgetVsActualRow[] = [];

  for (const monthId of monthIds) {
    const month = monthsById[monthId];
    for (const categoryKey of ENVELOPE_CATEGORIES) {
      const envelope = CATEGORY_META[categoryKey].label as "Necesidad" | "Ocio";

      if (!month) {
        result.push({
          monthId,
          status: "Sin datos",
          envelope,
          categoryKey,
          distributionRatio: 0,
          incomeSplitCents: 0,
          inheritedCents: 0,
          carriedDeficitCents: 0,
          derivedNetAdjustmentsCents: 0,
          totalCapCents: 0,
          ownCapCents: 0,
          totalSpentCents: 0,
          ownSpentCents: 0,
          ownAvailableCents: 0,
          usedRatio: 0,
          borrowedCapCents: 0,
          loanFundedSpentCents: 0,
          borrowedAvailableCents: 0,
          note: "Sin documento de mes en el rango",
        });
        continue;
      }

      const status: BudgetVsActualStatus = month.closed ? "Cerrado" : "Abierto";
      const notes: string[] = [];
      const missingLegacyFields: string[] = [];
      const isLegacyMonth =
        typeof month.borrowedCapsCents?.[categoryKey] !== "number" ||
        typeof month.loanFundedSpentCents?.[categoryKey] !== "number" ||
        (Boolean(month.closed) &&
          month.remainder !== undefined &&
          month.remainder.necesidadToNextMonthCents === undefined);

      const distPct =
        typeof month.distribution?.[categoryKey] === "number"
          ? month.distribution[categoryKey]
          : 0;
      const distributionRatio = distPct / 100;

      const { cents: incomeSplitCents, estimated } =
        resolveMonthIncomeSplitCents(monthId, categoryKey, month, items);
      if (estimated) {
        notes.push("Reparto estimado desde totalIncomeCents");
      }

      let inheritedCents = 0;
      if (categoryKey === "necesidad") {
        if (typeof month.inheritedNecesidadCents === "number") {
          inheritedCents = month.inheritedNecesidadCents;
        } else if (isLegacyMonth) {
          missingLegacyFields.push("inheritedNecesidadCents");
        }
      } else if (typeof month.inheritedOcioCents === "number") {
        inheritedCents = month.inheritedOcioCents;
      } else if (isLegacyMonth) {
        missingLegacyFields.push("inheritedOcioCents");
      }

      let carriedDeficitCents = 0;
      if (categoryKey === "necesidad") {
        if (typeof month.carriedDeficitCents === "number") {
          carriedDeficitCents = month.carriedDeficitCents;
        } else if (isLegacyMonth) {
          missingLegacyFields.push("carriedDeficitCents");
        }
      }

      const totalCapCents = month.capsCents?.[categoryKey] ?? 0;
      let borrowedCapCents = 0;
      if (typeof month.borrowedCapsCents?.[categoryKey] === "number") {
        borrowedCapCents = month.borrowedCapsCents[categoryKey];
      } else {
        missingLegacyFields.push("borrowedCapsCents");
      }
      const ownCapCents = totalCapCents - borrowedCapCents;
      const derivedNetAdjustmentsCents =
        ownCapCents - incomeSplitCents - inheritedCents;

      const totalSpentCents = month.spentCents?.[categoryKey] ?? 0;
      let loanFundedSpentCents = 0;
      if (typeof month.loanFundedSpentCents?.[categoryKey] === "number") {
        loanFundedSpentCents = month.loanFundedSpentCents[categoryKey];
      } else {
        missingLegacyFields.push("loanFundedSpentCents");
      }
      const ownSpentCents = totalSpentCents - loanFundedSpentCents;
      const ownAvailableCents =
        ownCapCents - ownSpentCents - carriedDeficitCents;
      const usedRatio = ownCapCents > 0 ? ownSpentCents / ownCapCents : 0;
      const borrowedAvailableCents = borrowedCapCents - loanFundedSpentCents;

      if (missingLegacyFields.length > 0) {
        notes.push(
          `Mes legacy: campos ausentes tratados como 0 (${missingLegacyFields.join(", ")})`,
        );
      }

      let movementsEnvelopeSpentCents = 0;
      for (const row of rows) {
        if (
          row.monthId === monthId &&
          row.categoryKey === categoryKey &&
          (row.nature === "Consumo" || row.nature === "Pago de deuda")
        ) {
          movementsEnvelopeSpentCents += row.amountCents;
        }
      }
      if (totalSpentCents !== movementsEnvelopeSpentCents) {
        const diffCents = totalSpentCents - movementsEnvelopeSpentCents;
        const sign = diffCents > 0 ? "+" : "";
        notes.push(
          `Diferencia vs Movimientos: ${sign}S/ ${(diffCents / 100).toFixed(2)}`,
        );
      }

      result.push({
        monthId,
        status,
        envelope,
        categoryKey,
        distributionRatio,
        incomeSplitCents,
        inheritedCents,
        carriedDeficitCents,
        derivedNetAdjustmentsCents,
        totalCapCents,
        ownCapCents,
        totalSpentCents,
        ownSpentCents,
        ownAvailableCents,
        usedRatio,
        borrowedCapCents,
        loanFundedSpentCents,
        borrowedAvailableCents,
        note: notes.join(" | "),
      });
    }
  }

  return result;
}

function emptyMonthRecord(monthIds: readonly string[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const monthId of monthIds) {
    map[monthId] = 0;
  }
  return map;
}

export function buildAnnualMatrix(
  monthIds: readonly string[],
  rows: readonly HistoryExportRow[],
): AnnualMatrixData {
  const monthSet = new Set(monthIds);
  const buckets: Record<keyof MonthCaps, Map<string, Record<string, number>>> =
    {
      necesidad: new Map(),
      ocio: new Map(),
    };

  for (const row of rows) {
    if (row.nature !== "Consumo") continue;
    if (row.categoryKey !== "necesidad" && row.categoryKey !== "ocio") continue;
    if (!monthSet.has(row.monthId)) continue;

    const categoryMap = buckets[row.categoryKey];
    let perMonth = categoryMap.get(row.subcategory);
    if (!perMonth) {
      perMonth = emptyMonthRecord(monthIds);
      categoryMap.set(row.subcategory, perMonth);
    }
    perMonth[row.monthId] = (perMonth[row.monthId] ?? 0) + row.amountCents;
  }

  const buildEnvelopeSection = (
    categoryKey: keyof MonthCaps,
  ): { rows: AnnualMatrixRow[]; subtotal: AnnualMatrixSubtotal } => {
    const envelope = CATEGORY_META[categoryKey].label as "Necesidad" | "Ocio";
    const entries = Array.from(buckets[categoryKey].entries()).sort(([a], [b]) =>
      a.localeCompare(b, "es"),
    );

    const subtotalByMonth = emptyMonthRecord(monthIds);
    let subtotalCents = 0;

    const sectionRows: AnnualMatrixRow[] = entries.map(
      ([subcategory, byMonthCents]) => {
        let rowTotal = 0;
        for (const monthId of monthIds) {
          const val = byMonthCents[monthId] ?? 0;
          rowTotal += val;
          subtotalByMonth[monthId] += val;
        }
        subtotalCents += rowTotal;
        return {
          envelope,
          categoryKey,
          subcategory,
          byMonthCents,
          totalCents: rowTotal,
          shareOfTotal: 0,
        };
      },
    );

    return {
      rows: sectionRows,
      subtotal: {
        byMonthCents: subtotalByMonth,
        totalCents: subtotalCents,
        shareOfTotal: 0,
      },
    };
  };

  const nec = buildEnvelopeSection("necesidad");
  const ocio = buildEnvelopeSection("ocio");

  const grandByMonth = emptyMonthRecord(monthIds);
  for (const monthId of monthIds) {
    grandByMonth[monthId] =
      (nec.subtotal.byMonthCents[monthId] ?? 0) +
      (ocio.subtotal.byMonthCents[monthId] ?? 0);
  }
  const grandTotalCents = nec.subtotal.totalCents + ocio.subtotal.totalCents;

  const computeShare = (cents: number): number =>
    grandTotalCents > 0 ? cents / grandTotalCents : 0;

  for (const r of nec.rows) r.shareOfTotal = computeShare(r.totalCents);
  for (const r of ocio.rows) r.shareOfTotal = computeShare(r.totalCents);
  nec.subtotal.shareOfTotal = computeShare(nec.subtotal.totalCents);
  ocio.subtotal.shareOfTotal = computeShare(ocio.subtotal.totalCents);

  return {
    monthIds: [...monthIds],
    necesidadRows: nec.rows,
    ocioRows: ocio.rows,
    necesidadSubtotal: nec.subtotal,
    ocioSubtotal: ocio.subtotal,
    grandTotal: {
      byMonthCents: grandByMonth,
      totalCents: grandTotalCents,
      shareOfTotal: grandTotalCents > 0 ? 1 : 0,
    },
  };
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
