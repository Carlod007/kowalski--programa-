import ExcelJS from "exceljs";
import type { Cell, Worksheet } from "exceljs";
import { getHistoryExportRows } from "@/services/exportService";
import {
  HISTORY_EXPORT_HEADERS,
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

function addSummarySheet(
  workbook: ExcelJS.Workbook,
  rows: readonly HistoryExportRow[],
): void {
  const summary = summarizeHistoryRows(rows);
  const lastRow = Math.max(2, rows.length + 1);
  const sheet = workbook.addWorksheet("Resumen", {
    views: [{ state: "frozen", ySplit: 1, topLeftCell: "A2" }],
  });

  sheet.columns = [
    { header: "Concepto", width: 42 },
    { header: "Total (S/)", width: 20 },
    { header: "Notas", width: 54 },
  ];
  styleHeader(sheet, 1, 3);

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
    setText(row.getCell(1), label);
    setFormulaMoney(row.getCell(2), formula, cents);
    setText(row.getCell(3), note);
  }

  sheet.autoFilter = `A1:C${summaryRows.length + 1}`;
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
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  addSummarySheet(workbook, rows);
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
  return buildHistoryXlsx(rows);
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
