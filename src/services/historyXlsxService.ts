import ExcelJS from "exceljs";
import type { Cell, Worksheet } from "exceljs";
import { getHistoryExportBundle } from "@/services/exportService";
import type { Month } from "@/types/month";
import {
  BUDGET_VS_ACTUAL_HEADERS,
  buildAnnualMatrix,
  buildBudgetVsActualRows,
  HISTORY_EXPORT_HEADERS,
  listMonthIdsInRange,
  summarizeHistoryRows,
  type HistoryExportItem,
  type HistoryExportRow,
} from "@/utils/historyExport";

const DATE_FORMAT = "dd/mm/yyyy";
const MONEY_FORMAT = '"S/ "#,##0.00';
const PERCENT_FORMAT = "0.0%";
const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF065F46" },
};
const SUBTOTAL_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF5F5F4" },
};
const TOTAL_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFECFDF5" },
};

export type BuildHistoryXlsxOptions = {
  monthIds?: readonly string[];
  monthsById?: Readonly<Record<string, Partial<Month> | undefined>>;
  items?: readonly HistoryExportItem[];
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
const BUDGET_RECONCILIATION_NOTE =
  "Conciliación con Movimientos: el gasto total de cada sobre (lo pagado con tu dinero más lo pagado con préstamos) equivale a Consumo + Pagos de deuda hechos desde Necesidad y Ocio. Lo gastado desde Ahorro y los pagos de tarjeta no vuelven a contarse en estos sobres.";
const BUDGET_DERIVED_NOTE =
  "La columna 'Traslados y ajustes netos' se calcula como Tope propio − Reparto de ingresos − Heredado. Resume movimientos entre sobres, ajustes de meses cerrados o saldos heredados de meses antiguos que no tenían un campo propio.";
const MATRIX_NOTE_TEXT =
  "Incluye únicamente Consumo (propio, con préstamo, compras con tarjeta e intereses). Excluye pagos de deuda y uso de ahorro.";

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

function setFormulaPercent(cell: Cell, formula: string, ratio: number): void {
  cell.value = { formula, result: ratio };
  cell.numFmt = PERCENT_FORMAT;
}

function setFormulaText(cell: Cell, formula: string, result: string): void {
  cell.value = { formula, result };
}

function centsToFormulaLiteral(cents: number): string {
  const soles = cents / 100;
  return Number(soles.toFixed(2)).toString();
}

function excelColLetter(columnNumber: number): string {
  let n = columnNumber;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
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
      "Se reparte en tus sobres según tus porcentajes",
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
      "No es ingreso: se devuelve. No incluye préstamos que ya tenías antes",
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

function addBudgetVsActualSheet(
  workbook: ExcelJS.Workbook,
  rows: readonly HistoryExportRow[],
  monthIds: readonly string[],
  monthsById: Readonly<Record<string, Partial<Month> | undefined>>,
  items?: readonly HistoryExportItem[],
): void {
  const sheet = workbook.addWorksheet("Presupuesto vs Real", {
    views: [{ state: "frozen", ySplit: 1, topLeftCell: "A2" }],
  });

  const widths = [
    12, 12, 14, 14, 20, 16, 18, 30, 16, 16, 18, 12, 16, 16, 18, 48,
  ];
  sheet.columns = BUDGET_VS_ACTUAL_HEADERS.map((header, index) => ({
    header,
    width: widths[index] ?? 18,
  }));
  styleHeader(sheet, 1, BUDGET_VS_ACTUAL_HEADERS.length);
  sheet.getRow(1).height = 36;

  const budgetRows = buildBudgetVsActualRows(monthIds, monthsById, items, rows);

  for (const item of budgetRows) {
    const row = sheet.addRow([]);
    const r = row.number;

    setText(row.getCell(1), item.monthId);
    setText(row.getCell(2), item.status);
    setText(row.getCell(3), item.envelope);

    row.getCell(4).value = item.distributionRatio;
    row.getCell(4).numFmt = PERCENT_FORMAT;

    row.getCell(5).value = item.incomeSplitCents / 100;
    row.getCell(5).numFmt = MONEY_FORMAT;

    row.getCell(6).value = item.inheritedCents / 100;
    row.getCell(6).numFmt = MONEY_FORMAT;

    row.getCell(7).value = item.carriedDeficitCents / 100;
    row.getCell(7).numFmt = MONEY_FORMAT;

    // Col H: Traslados y ajustes netos (derivada) = Tope propio - Reparto - Heredado
    setFormulaMoney(
      row.getCell(8),
      `I${r}-E${r}-F${r}`,
      item.derivedNetAdjustmentsCents,
    );

    // Col I: Tope propio = capsCents - Tope prestado (M)
    setFormulaMoney(
      row.getCell(9),
      `${centsToFormulaLiteral(item.totalCapCents)}-M${r}`,
      item.ownCapCents,
    );

    // Col J: Gastado propio = spentCents - Gastado prestado (N)
    setFormulaMoney(
      row.getCell(10),
      `${centsToFormulaLiteral(item.totalSpentCents)}-N${r}`,
      item.ownSpentCents,
    );

    // Col K: Disponible propio = Tope propio - Gastado propio - Déficit arrastrado
    setFormulaMoney(
      row.getCell(11),
      `I${r}-J${r}-G${r}`,
      item.ownAvailableCents,
    );

    // Col L: % usado = IF(Tope propio > 0, Gastado propio / Tope propio, 0)
    setFormulaPercent(row.getCell(12), `IF(I${r}>0,J${r}/I${r},0)`, item.usedRatio);

    // Col M: Tope prestado
    row.getCell(13).value = item.borrowedCapCents / 100;
    row.getCell(13).numFmt = MONEY_FORMAT;

    // Col N: Gastado prestado
    row.getCell(14).value = item.loanFundedSpentCents / 100;
    row.getCell(14).numFmt = MONEY_FORMAT;

    // Col O: Disponible prestado = Tope prestado - Gastado prestado
    setFormulaMoney(row.getCell(15), `M${r}-N${r}`, item.borrowedAvailableCents);

    // Col P: Nota
    const noteCell = row.getCell(16);
    setText(noteCell, item.note);
    noteCell.alignment = { vertical: "middle", wrapText: true };
    if (item.note.length > 44) {
      row.height = 30;
    }
  }

  sheet.autoFilter = `A1:P${Math.max(2, budgetRows.length + 1)}`;

  // Notas de conciliación fuera del autofiltro, sin celdas combinadas
  sheet.addRow([]);
  const reconRow = sheet.addRow([]);
  setText(reconRow.getCell(1), BUDGET_RECONCILIATION_NOTE);
  reconRow.getCell(1).font = { italic: true, color: { argb: "FF57534E" } };
  const derivedRow = sheet.addRow([]);
  setText(derivedRow.getCell(1), BUDGET_DERIVED_NOTE);
  derivedRow.getCell(1).font = { italic: true, color: { argb: "FF57534E" } };
}

function addAnnualMatrixSheet(
  workbook: ExcelJS.Workbook,
  rows: readonly HistoryExportRow[],
  monthIds: readonly string[],
): void {
  const sheet = workbook.addWorksheet("Matriz Anual", {
    views: [{ state: "frozen", ySplit: 1, topLeftCell: "A2" }],
  });

  const matrix = buildAnnualMatrix(monthIds, rows);
  const summary = summarizeHistoryRows(rows);
  const movLastRow = Math.max(2, rows.length + 1);

  const monthRange = `Movimientos!$A$2:$A$${movLastRow}`;
  const natureRange = `Movimientos!$F$2:$F$${movLastRow}`;
  const categoryRange = `Movimientos!$G$2:$G$${movLastRow}`;
  const subcategoryRange = `Movimientos!$H$2:$H$${movLastRow}`;
  const amountRange = `Movimientos!$L$2:$L$${movLastRow}`;

  const monthCount = matrix.monthIds.length;
  const totalColIndex = 3 + monthCount;
  const pctColIndex = 4 + monthCount;
  const firstMonthCol = monthCount > 0 ? excelColLetter(3) : "";
  const lastMonthCol = monthCount > 0 ? excelColLetter(2 + monthCount) : "";
  const totalCol = excelColLetter(totalColIndex);
  const pctCol = excelColLetter(pctColIndex);

  const headers = [
    "Sobre",
    "Subcategoría",
    ...matrix.monthIds,
    "Total del rango (S/)",
    "% del total",
  ];
  sheet.columns = headers.map((header, idx) => ({
    header,
    width:
      idx === 0
        ? 18
        : idx === 1
          ? 28
          : idx === totalColIndex - 1
            ? 20
            : idx === pctColIndex - 1
              ? 14
              : 15,
  }));
  styleHeader(sheet, 1, headers.length);

  // Calcular índices de fila por adelantado para referenciar grandTotalRow en % del total
  const necFirstRow = 2;
  const necLastRow = necFirstRow + matrix.necesidadRows.length - 1;
  const necSubtotalRow = necLastRow + 1;
  const ocioFirstRow = necSubtotalRow + 1;
  const ocioLastRow = ocioFirstRow + matrix.ocioRows.length - 1;
  const ocioSubtotalRow = ocioLastRow + 1;
  const grandTotalRow = ocioSubtotalRow + 1;

  const writeDetailRows = (
    sectionRows: readonly (typeof matrix.necesidadRows)[number][],
  ) => {
    for (const item of sectionRows) {
      const row = sheet.addRow([]);
      const r = row.number;
      setText(row.getCell(1), item.envelope);
      setText(row.getCell(2), item.subcategory);

      matrix.monthIds.forEach((monthId, idx) => {
        const colIdx = 3 + idx;
        const colL = excelColLetter(colIdx);
        const formula = `SUMIFS(${amountRange},${monthRange},${colL}$1,${natureRange},"Consumo",${categoryRange},$A${r},${subcategoryRange},"="&$B${r})`;
        setFormulaMoney(
          row.getCell(colIdx),
          formula,
          item.byMonthCents[monthId] ?? 0,
        );
      });

      const totalFormula =
        monthCount > 0 ? `SUM(${firstMonthCol}${r}:${lastMonthCol}${r})` : "0";
      setFormulaMoney(row.getCell(totalColIndex), totalFormula, item.totalCents);
      setFormulaPercent(
        row.getCell(pctColIndex),
        `IF($${totalCol}$${grandTotalRow}>0,${totalCol}${r}/$${totalCol}$${grandTotalRow},0)`,
        item.shareOfTotal,
      );
    }
  };

  const writeSubtotalRow = (
    envelopeLabel: "Necesidad" | "Ocio",
    subtotalLabel: string,
    firstRow: number,
    lastRow: number,
    subtotal: typeof matrix.necesidadSubtotal,
  ) => {
    const row = sheet.addRow([]);
    const r = row.number;
    const hasRows = lastRow >= firstRow;

    setText(row.getCell(1), envelopeLabel);
    setText(row.getCell(2), subtotalLabel);
    row.getCell(1).font = { bold: true };
    row.getCell(2).font = { bold: true };
    row.getCell(1).fill = SUBTOTAL_FILL;
    row.getCell(2).fill = SUBTOTAL_FILL;

    matrix.monthIds.forEach((monthId, idx) => {
      const colIdx = 3 + idx;
      const colL = excelColLetter(colIdx);
      const formula = hasRows ? `SUM(${colL}${firstRow}:${colL}${lastRow})` : "0";
      const cell = row.getCell(colIdx);
      setFormulaMoney(cell, formula, subtotal.byMonthCents[monthId] ?? 0);
      cell.font = { bold: true };
      cell.fill = SUBTOTAL_FILL;
    });

    const totalCell = row.getCell(totalColIndex);
    const totalFormula =
      monthCount > 0 ? `SUM(${firstMonthCol}${r}:${lastMonthCol}${r})` : "0";
    setFormulaMoney(totalCell, totalFormula, subtotal.totalCents);
    totalCell.font = { bold: true };
    totalCell.fill = SUBTOTAL_FILL;

    const pctCell = row.getCell(pctColIndex);
    setFormulaPercent(
      pctCell,
      `IF($${totalCol}$${grandTotalRow}>0,${totalCol}${r}/$${totalCol}$${grandTotalRow},0)`,
      subtotal.shareOfTotal,
    );
    pctCell.font = { bold: true };
    pctCell.fill = SUBTOTAL_FILL;
  };

  writeDetailRows(matrix.necesidadRows);
  writeSubtotalRow(
    "Necesidad",
    "Subtotal Necesidad",
    necFirstRow,
    necLastRow,
    matrix.necesidadSubtotal,
  );
  writeDetailRows(matrix.ocioRows);
  writeSubtotalRow(
    "Ocio",
    "Subtotal Ocio",
    ocioFirstRow,
    ocioLastRow,
    matrix.ocioSubtotal,
  );

  // Total general de consumo
  const totalRow = sheet.addRow([]);
  const tr = totalRow.number;
  setText(totalRow.getCell(1), "Total");
  setText(totalRow.getCell(2), "Total consumo");
  totalRow.getCell(1).font = { bold: true };
  totalRow.getCell(2).font = { bold: true };
  totalRow.getCell(1).fill = TOTAL_FILL;
  totalRow.getCell(2).fill = TOTAL_FILL;

  matrix.monthIds.forEach((monthId, idx) => {
    const colIdx = 3 + idx;
    const colL = excelColLetter(colIdx);
    const cell = totalRow.getCell(colIdx);
    setFormulaMoney(
      cell,
      `${colL}${necSubtotalRow}+${colL}${ocioSubtotalRow}`,
      matrix.grandTotal.byMonthCents[monthId] ?? 0,
    );
    cell.font = { bold: true };
    cell.fill = TOTAL_FILL;
  });

  const grandTotalCell = totalRow.getCell(totalColIndex);
  const grandTotalFormula =
    monthCount > 0 ? `SUM(${firstMonthCol}${tr}:${lastMonthCol}${tr})` : "0";
  setFormulaMoney(grandTotalCell, grandTotalFormula, matrix.grandTotal.totalCents);
  grandTotalCell.font = { bold: true };
  grandTotalCell.fill = TOTAL_FILL;

  const grandPctCell = totalRow.getCell(pctColIndex);
  setFormulaPercent(
    grandPctCell,
    `IF($${totalCol}$${tr}>0,${totalCol}${tr}/$${totalCol}$${tr},0)`,
    matrix.grandTotal.shareOfTotal,
  );
  grandPctCell.font = { bold: true };
  grandPctCell.fill = TOTAL_FILL;

  sheet.autoFilter = `A1:${pctCol}${grandTotalRow}`;

  // Fila de verificación contra Consumo del Resumen (Resumen!$B$6)
  sheet.addRow([]);
  const verifyRow = sheet.addRow([]);
  setText(verifyRow.getCell(1), "Verificación");
  setText(verifyRow.getCell(2), "Comparación vs Consumo en Resumen");
  verifyRow.getCell(1).font = { bold: true };
  verifyRow.getCell(2).font = { bold: true };

  const statusCell = verifyRow.getCell(totalColIndex);
  const matchesSummary =
    matrix.grandTotal.totalCents === summary.consumptionCents;
  setFormulaText(
    statusCell,
    `IF(ROUND(ABS(${totalCol}${grandTotalRow}-Resumen!$B$6),2)=0,"OK","Revisar diferencia")`,
    matchesSummary ? "OK" : "Revisar diferencia",
  );
  statusCell.font = { bold: true };

  const diffCell = verifyRow.getCell(pctColIndex);
  setFormulaMoney(
    diffCell,
    `${totalCol}${grandTotalRow}-Resumen!$B$6`,
    matrix.grandTotal.totalCents - summary.consumptionCents,
  );

  const noteRow = sheet.addRow([]);
  setText(noteRow.getCell(1), MATRIX_NOTE_TEXT);
  noteRow.getCell(1).font = { italic: true, color: { argb: "FF57534E" } };
}

export async function buildHistoryXlsx(
  rows: readonly HistoryExportRow[],
  monthIdsOrOptions?: readonly string[] | BuildHistoryXlsxOptions,
): Promise<Uint8Array> {
  const options: BuildHistoryXlsxOptions = Array.isArray(monthIdsOrOptions)
    ? { monthIds: monthIdsOrOptions as readonly string[] }
    : ((monthIdsOrOptions as BuildHistoryXlsxOptions | undefined) ?? {});
  const resolvedMonths = resolveMonthIds(rows, options.monthIds);
  const workbook = new ExcelJS.Workbook();
  addSummarySheet(workbook, rows, resolvedMonths);
  addMovementsSheet(workbook, rows);
  addBudgetVsActualSheet(
    workbook,
    rows,
    resolvedMonths,
    options.monthsById ?? {},
    options.items,
  );
  addAnnualMatrixSheet(workbook, rows, resolvedMonths);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function exportHistoryXlsx(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
  timeZone?: string | null,
): Promise<Uint8Array> {
  const bundle = await getHistoryExportBundle(
    userId,
    fromMonthId,
    toMonthId,
    timeZone,
  );
  return buildHistoryXlsx(bundle.rows, {
    monthIds: bundle.monthIds,
    monthsById: bundle.monthsById,
    items: bundle.items,
  });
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
