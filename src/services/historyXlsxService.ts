import ExcelJS from "exceljs";
import type { Cell, Worksheet } from "exceljs";
import { getHistoryExportRows } from "@/services/exportService";
import {
  HISTORY_EXPORT_HEADERS,
  listMonthIdsInRange,
  summarizeHistoryRows,
  type HistoryExportRow,
} from "@/utils/historyExport";

const DATE_FORMAT = "dd/mm/yyyy";
const MONEY_FORMAT = '"S/ "#,##0.00';
const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF065F46" },
};
const TOTAL_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFECFDF5" },
};

const MONTHLY_HEADERS = [
  "Mes",
  "Ingresos repartidos",
  "Aportes directos",
  "Préstamos recibidos (aparte)",
  "Consumo Necesidad",
  "Consumo Ocio",
  "Pagos de deuda",
  "Uso de ahorro",
  "Entradas propias menos egresos registrados",
] as const;

const SUMMARY_NOTE_TEXT =
  "Los totales se calculan con fórmulas sobre la hoja Movimientos";

function styleHeader(
  sheet: Worksheet,
  rowNumber: number,
  lastColumn: number,
): void {
  const row = sheet.getRow(rowNumber);
  row.height = 31;
  for (let column = 1; column <= lastColumn; column += 1) {
    const cell = row.getCell(column);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: "middle", wrapText: true };
  }
}

function setText(cell: Cell, value: string): void {
  // Una cadena simple se guarda como texto de Excel, incluso si empieza por =, +, - o @.
  cell.value = value;
  cell.numFmt = "@";
}

function setFormulaMoney(cell: Cell, formula: string, cents: number): void {
  cell.value = { formula, result: cents / 100 };
  cell.numFmt = MONEY_FORMAT;
}

function resolveMonthIds(
  rows: readonly HistoryExportRow[],
  monthIds?: readonly string[],
): string[] {
  if (monthIds && monthIds.length > 0) {
    return [...monthIds];
  }
  const unique = Array.from(new Set(rows.map((r) => r.monthId))).sort();
  if (unique.length === 0) return [];
  return listMonthIdsInRange(unique[0], unique[unique.length - 1]);
}

function addSummarySheet(
  workbook: ExcelJS.Workbook,
  rows: readonly HistoryExportRow[],
  monthIds?: readonly string[],
): void {
  const summary = summarizeHistoryRows(rows);
  const lastRow = Math.max(2, rows.length + 1);
  const sheet = workbook.addWorksheet("Resumen", {
    views: [{ state: "frozen", ySplit: 1, topLeftCell: "A2" }],
  });

  const columnWidths = [42, 20, 48, 24, 20, 18, 18, 18, 28];
  sheet.columns = columnWidths.map((width, index) => ({
    width,
    header:
      index === 0
        ? "Concepto"
        : index === 1
          ? "Total (S/)"
          : index === 2
            ? "Notas"
            : undefined,
  }));
  styleHeader(sheet, 1, 3);

  const monthRange = `Movimientos!$A$2:$A$${lastRow}`;
  const typeRange = `Movimientos!$E$2:$E$${lastRow}`;
  const natureRange = `Movimientos!$F$2:$F$${lastRow}`;
  const categoryRange = `Movimientos!$G$2:$G$${lastRow}`;
  const amountRange = `Movimientos!$L$2:$L$${lastRow}`;

  const summaryRows: [string, string, number, string][] = [
    [
      "Ingresos repartidos",
      `SUMIFS(${amountRange},${typeRange},"Ingreso repartido")`,
      summary.distributedIncomeCents,
      "Base de los porcentajes 50/30/20",
    ],
    [
      "Aportes directos a Ahorro",
      `SUMIFS(${amountRange},${typeRange},"Aporte directo")`,
      summary.directSavingsCents,
      "Van enteros a Ahorro, sin repartirse",
    ],
    [
      "Total entradas propias",
      "SUM(B2:B3)",
      summary.ownInflowsCents,
      "Ingresos repartidos + aportes directos",
    ],
    [
      "Préstamos recibidos (no es ingreso)",
      `SUMIFS(${amountRange},${typeRange},"Préstamo recibido")`,
      summary.loanReceiptCents,
      "Financiamiento separado; excluye préstamos anteriores importados",
    ],
    [
      "Consumo",
      `SUMIFS(${amountRange},${natureRange},"Consumo")`,
      summary.consumptionCents,
      "Propio, con préstamo, con tarjeta e intereses",
    ],
    [
      "Uso de ahorro",
      `SUMIFS(${amountRange},${natureRange},"Uso de ahorro")`,
      summary.savingsUsageCents,
      "Compras de metas y retiros de fondos",
    ],
    [
      "Pagos de deuda",
      `SUMIFS(${amountRange},${natureRange},"Pago de deuda")`,
      summary.debtPaymentCents,
      "Reduce deuda; no vuelve a sumarse como consumo",
    ],
    [
      "Total egresos registrados",
      "SUM(B6:B8)",
      summary.totalExpensesCents,
      "Consumo + uso de ahorro + pagos de deuda",
    ],
    [
      "Consumo — Necesidad",
      `SUMIFS(${amountRange},${natureRange},"Consumo",${categoryRange},"Necesidad")`,
      summary.consumptionByCategoryCents.necesidad,
      "Incluye intereses y cargos de tarjeta",
    ],
    [
      "Consumo — Ocio",
      `SUMIFS(${amountRange},${natureRange},"Consumo",${categoryRange},"Ocio")`,
      summary.consumptionByCategoryCents.ocio,
      "Consumo propio, con préstamo y con tarjeta",
    ],
    [
      "Uso de ahorro — Ahorro",
      `SUMIFS(${amountRange},${natureRange},"Uso de ahorro",${categoryRange},"Ahorro")`,
      summary.consumptionByCategoryCents.ahorro,
      "Metas de compra y fondos de emergencia",
    ],
  ];

  for (const [label, formula, cents, note] of summaryRows) {
    const row = sheet.addRow([]);
    const labelCell = row.getCell(1);
    const valueCell = row.getCell(2);
    const noteCell = row.getCell(3);
    setText(labelCell, label);
    labelCell.alignment = { vertical: "middle", wrapText: true };
    setFormulaMoney(valueCell, formula, cents);
    valueCell.alignment = { vertical: "middle" };
    setText(noteCell, note);
    noteCell.alignment = { vertical: "middle", wrapText: true };
    if (note.length > 42) {
      row.height = 30;
    }
  }

  // Dos filas de separación debajo del bloque de totales (filas 13 y 14)
  sheet.addRow([]);
  sheet.addRow([]);

  const resolvedMonths = resolveMonthIds(rows, monthIds);
  const monthlyHeaderRow = sheet.addRow([...MONTHLY_HEADERS]);
  styleHeader(sheet, monthlyHeaderRow.number, MONTHLY_HEADERS.length);
  monthlyHeaderRow.height = 36;

  const firstMonthRow = monthlyHeaderRow.number + 1;

  for (const monthId of resolvedMonths) {
    const monthSummary = summarizeHistoryRows(
      rows.filter((item) => item.monthId === monthId),
    );
    const netOwnMinusExpensesCents =
      monthSummary.ownInflowsCents - monthSummary.totalExpensesCents;
    const row = sheet.addRow([]);
    const r = row.number;
    setText(row.getCell(1), monthId);
    setFormulaMoney(
      row.getCell(2),
      `SUMIFS(${amountRange},${monthRange},$A${r},${typeRange},"Ingreso repartido")`,
      monthSummary.distributedIncomeCents,
    );
    setFormulaMoney(
      row.getCell(3),
      `SUMIFS(${amountRange},${monthRange},$A${r},${typeRange},"Aporte directo")`,
      monthSummary.directSavingsCents,
    );
    setFormulaMoney(
      row.getCell(4),
      `SUMIFS(${amountRange},${monthRange},$A${r},${typeRange},"Préstamo recibido")`,
      monthSummary.loanReceiptCents,
    );
    setFormulaMoney(
      row.getCell(5),
      `SUMIFS(${amountRange},${monthRange},$A${r},${natureRange},"Consumo",${categoryRange},"Necesidad")`,
      monthSummary.consumptionByCategoryCents.necesidad,
    );
    setFormulaMoney(
      row.getCell(6),
      `SUMIFS(${amountRange},${monthRange},$A${r},${natureRange},"Consumo",${categoryRange},"Ocio")`,
      monthSummary.consumptionByCategoryCents.ocio,
    );
    setFormulaMoney(
      row.getCell(7),
      `SUMIFS(${amountRange},${monthRange},$A${r},${natureRange},"Pago de deuda")`,
      monthSummary.debtPaymentCents,
    );
    setFormulaMoney(
      row.getCell(8),
      `SUMIFS(${amountRange},${monthRange},$A${r},${natureRange},"Uso de ahorro")`,
      monthSummary.savingsUsageCents,
    );
    setFormulaMoney(
      row.getCell(9),
      `(B${r}+C${r})-(E${r}+F${r}+G${r}+H${r})`,
      netOwnMinusExpensesCents,
    );
  }

  const lastMonthRow = firstMonthRow + resolvedMonths.length - 1;
  const totalRow = sheet.addRow([]);
  const totalLabelCell = totalRow.getCell(1);
  setText(totalLabelCell, "Total");
  totalLabelCell.font = { bold: true };
  totalLabelCell.fill = TOTAL_FILL;

  const totalColumns: [number, string, number][] = [
    [2, "B", summary.distributedIncomeCents],
    [3, "C", summary.directSavingsCents],
    [4, "D", summary.loanReceiptCents],
    [5, "E", summary.consumptionByCategoryCents.necesidad],
    [6, "F", summary.consumptionByCategoryCents.ocio],
    [7, "G", summary.debtPaymentCents],
    [8, "H", summary.savingsUsageCents],
    [9, "I", summary.ownInflowsCents - summary.totalExpensesCents],
  ];

  for (const [colIdx, colLetter, cents] of totalColumns) {
    const cell = totalRow.getCell(colIdx);
    const formula =
      resolvedMonths.length > 0
        ? `SUM(${colLetter}${firstMonthRow}:${colLetter}${lastMonthRow})`
        : "0";
    setFormulaMoney(cell, formula, cents);
    cell.font = { bold: true };
    cell.fill = TOTAL_FILL;
  }

  sheet.addRow([]);
  const noteRow = sheet.addRow([]);
  const footerNoteCell = noteRow.getCell(1);
  setText(footerNoteCell, SUMMARY_NOTE_TEXT);
  footerNoteCell.font = { italic: true, color: { argb: "FF57534E" } };
  footerNoteCell.alignment = { vertical: "middle", wrapText: true };
}

function addMovementsSheet(
  workbook: ExcelJS.Workbook,
  rows: readonly HistoryExportRow[],
): void {
  const sheet = workbook.addWorksheet("Movimientos", {
    views: [{ state: "frozen", ySplit: 1, topLeftCell: "A2" }],
  });

  const widths = [12, 20, 18, 23, 20, 18, 16, 22, 24, 20, 34, 16, 40];
  sheet.columns = HISTORY_EXPORT_HEADERS.map((header, index) => ({
    header,
    width: widths[index] ?? 20,
  }));
  styleHeader(sheet, 1, HISTORY_EXPORT_HEADERS.length);

  for (const item of rows) {
    const row = sheet.addRow([]);
    setText(row.getCell(1), item.monthId);
    row.getCell(2).value = item.operationDate;
    row.getCell(2).numFmt = DATE_FORMAT;
    row.getCell(3).value = item.recordedDate;
    row.getCell(3).numFmt = DATE_FORMAT;
    setText(row.getCell(4), item.recordedTime);
    setText(row.getCell(5), item.type);
    setText(row.getCell(6), item.nature);
    setText(row.getCell(7), item.category);
    setText(row.getCell(8), item.subcategory);
    setText(row.getCell(9), item.tags);
    setText(row.getCell(10), item.paymentMethod);
    setText(row.getCell(11), item.originOrLink);
    row.getCell(12).value = item.amountSoles;
    row.getCell(12).numFmt = MONEY_FORMAT;
    setText(row.getCell(13), item.note);
  }

  sheet.autoFilter = `A1:M${Math.max(2, rows.length + 1)}`;
}

export async function buildHistoryXlsx(
  rows: readonly HistoryExportRow[],
  monthIds?: readonly string[],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  addSummarySheet(workbook, rows, monthIds);
  addMovementsSheet(workbook, rows);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function exportHistoryXlsx(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
  timeZone?: string | null,
): Promise<Uint8Array> {
  const rows = await getHistoryExportRows(
    userId,
    fromMonthId,
    toMonthId,
    timeZone,
  );
  return buildHistoryXlsx(rows, listMonthIdsInRange(fromMonthId, toMonthId));
}

export function downloadXlsx(content: Uint8Array, filename: string): void {
  const blob = new Blob([content as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
