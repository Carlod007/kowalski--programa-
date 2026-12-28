import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import type { Month } from "@/types/month";
import type { Transaction } from "@/types/transaction";
import {
  BUDGET_VS_ACTUAL_HEADERS,
  buildHistoryRows,
  formatHistoryRowsAsCsv,
  HISTORY_EXPORT_HEADERS,
  sanitizeCsvCell,
  summarizeHistoryRows,
  type HistoryExportItem,
} from "@/utils/historyExport";

vi.mock("@/lib/firebase", () => ({ db: null }));

import { buildHistoryXlsx } from "./historyXlsxService";

const importedLoanIds = new Set(["loan-imported"]);

const items: HistoryExportItem[] = [
  {
    monthId: "2026-12",
    tx: {
      type: "income",
      source: "Sueldo",
      transactionDate: "2026-12-31",
      localDate: "2027-01-01T01:00:00.000Z", // 2026-12-31 20:00 America/Lima
      serverDate: null,
      amountCents: 100000,
      distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      description: "=SUM(A1:A2)",
    },
  },
  {
    monthId: "2026-12",
    tx: {
      type: "income",
      isDirectSavings: true,
      source: "Aporte directo",
      transactionDate: "2026-12-12",
      localDate: "2026-12-12T16:00:00.000Z",
      serverDate: null,
      amountCents: 10000,
      distribution: { necesidad: 0, ocio: 0, ahorro: 10000 },
      description: "+bonus",
    },
  },
  {
    monthId: "2026-12",
    tx: {
      type: "loan",
      loanId: "loan-new",
      lender: "Banco",
      destinationCategory: "necesidad",
      transactionDate: "2026-12-10",
      localDate: "2026-12-10T15:00:00.000Z",
      serverDate: null,
      amountCents: 50000,
      description: "-nota",
    },
  },
  {
    monthId: "2026-12",
    tx: {
      type: "loan",
      loanId: "loan-imported",
      lender: "Caja",
      destinationCategory: "necesidad",
      transactionDate: "2026-12-09",
      localDate: "2026-12-09T15:00:00.000Z",
      serverDate: null,
      amountCents: 30000,
      description: "Texto modificado que no debe engañar el filtro",
    },
  },
  {
    monthId: "2026-12",
    tx: {
      type: "expense",
      category: "ocio",
      subcategory: "Restaurante",
      tags: ["cena", "familia"],
      paymentMethod: "Tarjeta Visa",
      creditCardId: "card-1",
      creditCardName: "Visa Oro",
      transactionDate: "2026-12-15",
      localDate: "2026-12-15T20:05:00.000Z",
      serverDate: null,
      amountCents: 20000,
      description: "@alerta",
    },
  },
  {
    monthId: "2026-12",
    tx: {
      type: "expense",
      category: "necesidad",
      subcategory: "Préstamo Banco",
      paymentMethod: "Transferencia",
      loanId: "loan-new",
      loanPaymentId: "pay-1",
      transactionDate: "2026-12-18",
      localDate: "2026-12-18T17:30:00.000Z",
      serverDate: null,
      amountCents: 15000,
      description: "Cuota 1",
    },
  },
];

describe("exportación Excel y paridad CSV/XLSX (Etapa 1)", () => {
  it("calcula el resumen con números exactos y excluye préstamos importados por ID", () => {
    const rows = buildHistoryRows(items, {
      timeZone: "America/Lima",
      importedLoanIds,
    });
    expect(rows).toHaveLength(5);

    const summary = summarizeHistoryRows(rows);
    expect(summary).toEqual({
      distributedIncomeCents: 100000, // 1000
      directSavingsCents: 10000, // 100
      ownInflowsCents: 110000, // 1100
      loanReceiptCents: 50000, // 500 (aparte)
      consumptionCents: 20000, // 200
      savingsUsageCents: 0,
      debtPaymentCents: 15000, // 150
      totalExpensesCents: 35000,
      consumptionByCategoryCents: {
        necesidad: 0,
        ocio: 20000,
        ahorro: 0,
      },
    });

    // Zona horaria: 2027-01-01T01:00:00Z = 2026-12-31 20:00 en America/Lima
    expect(rows[0].monthId).toBe("2026-12");
    expect(rows[0].recordedDateStr).toBe("2026-12-31");
    expect(rows[0].recordedTime).toBe("20:00");

    // Inyección y escape de separador ";" en CSV
    expect(sanitizeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell("+bonus")).toBe("'+bonus");
    expect(sanitizeCsvCell("-nota")).toBe("'-nota");
    expect(sanitizeCsvCell("@alerta")).toBe("'@alerta");
    expect(sanitizeCsvCell("pago; factura")).toBe('"pago; factura"');
    expect(sanitizeCsvCell('=1+1; "ok"')).toBe('"\'=1+1; ""ok"""');
  });

  it("genera XLSX de 2 hojas con fórmulas SUM/SUMIFS + resultado precalculado exacto y paridad con CSV", async () => {
    const rows = buildHistoryRows(items, {
      timeZone: "America/Lima",
      importedLoanIds,
    });
    const csv = formatHistoryRowsAsCsv(rows);
    const bytes = await buildHistoryXlsx(rows);

    const readback = new ExcelJS.Workbook();
    await readback.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);

    expect(readback.worksheets.map((s) => s.name)).toEqual([
      "Resumen",
      "Movimientos",
      "Presupuesto vs Real",
      "Matriz Anual",
    ]);

    const summary = readback.getWorksheet("Resumen")!;
    const movements = readback.getWorksheet("Movimientos")!;

    // Sin celdas combinadas, fila 1 congelada, autofiltro SOLO en Movimientos
    expect(summary.hasMerges).toBe(false);
    expect(movements.hasMerges).toBe(false);
    expect(summary.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(movements.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(summary.autoFilter).toBeUndefined();
    expect(movements.autoFilter).toBe("A1:M6");

    // Ajuste de texto en columna Notas y contención de "Préstamos recibidos..."
    expect(summary.getColumn(1).width).toBeGreaterThanOrEqual(42);
    expect(summary.getColumn(3).width).toBeGreaterThanOrEqual(48);
    expect(summary.getCell("C5").alignment?.wrapText).toBe(true);
    expect(summary.getCell("A5").value).toBe("Préstamos recibidos (no es ingreso)");
    expect(summary.getCell("C2").value).toBe(
      "Se reparte en tus sobres según tus porcentajes",
    );
    expect(summary.getCell("C5").value).toBe(
      "No es ingreso: se devuelve. No incluye préstamos que ya tenías antes",
    );

    // Paridad de encabezados y filas entre CSV y XLSX
    const csvLines = csv.split("\n");
    expect(csvLines[0]).toBe(HISTORY_EXPORT_HEADERS.join(";"));
    const xlsxHeaders = Array.from(
      { length: HISTORY_EXPORT_HEADERS.length },
      (_, idx) => movements.getRow(1).getCell(idx + 1).value,
    );
    expect(xlsxHeaders).toEqual([...HISTORY_EXPORT_HEADERS]);
    expect(csvLines.length - 1).toBe(movements.rowCount - 1);

    // Paridad fila por fila de montos y clasificación
    for (let i = 0; i < rows.length; i += 1) {
      const csvCols = csvLines[i + 1].split(";");
      const excelRow = movements.getRow(i + 2);
      expect(csvCols[4]).toBe(excelRow.getCell(5).value); // Tipo
      expect(csvCols[5]).toBe(excelRow.getCell(6).value); // Naturaleza
      expect(Number(csvCols[11])).toBe(excelRow.getCell(12).value); // Monto
    }

    // Etiquetas, vínculo de tarjeta y protección de fórmulas como texto
    expect(movements.getCell("I5").value).toBe("cena | familia");
    expect(movements.getCell("K5").value).toBe("Tarjeta Visa Oro");
    expect(movements.getCell("M2").value).toBe("=SUM(A1:A2)");
    expect(movements.getCell("M2").type).toBe(ExcelJS.ValueType.String);
    expect(movements.getCell("M2").numFmt).toBe("@");
    expect(movements.getCell("M3").value).toBe("+bonus");
    expect(movements.getCell("M4").value).toBe("-nota");
    expect(movements.getCell("M5").value).toBe("@alerta");

    // Fecha de registro en America/Lima: 2026-12-31 20:00
    expect((movements.getCell("C2").value as Date).toISOString()).toBe(
      "2026-12-31T00:00:00.000Z",
    );
    expect(movements.getCell("D2").value).toBe("20:00");

    // Fórmulas vivas + resultados precalculados exactos en Resumen
    const expectedFormulas: [string, string, number][] = [
      [
        "B2",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$E$2:$E$6,"Ingreso repartido")',
        1000,
      ],
      [
        "B3",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$E$2:$E$6,"Aporte directo")',
        100,
      ],
      ["B4", "SUM(B2:B3)", 1100],
      [
        "B5",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$E$2:$E$6,"Préstamo recibido")',
        500,
      ],
      [
        "B6",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Consumo")',
        200,
      ],
      [
        "B7",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Uso de ahorro")',
        0,
      ],
      [
        "B8",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Pago de deuda")',
        150,
      ],
      ["B9", "SUM(B6:B8)", 350],
      [
        "B10",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Consumo",Movimientos!$G$2:$G$6,"Necesidad")',
        0,
      ],
      [
        "B11",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Consumo",Movimientos!$G$2:$G$6,"Ocio")',
        200,
      ],
      [
        "B12",
        'SUMIFS(Movimientos!$L$2:$L$6,Movimientos!$F$2:$F$6,"Uso de ahorro",Movimientos!$G$2:$G$6,"Ahorro")',
        0,
      ],
    ];

    for (const [address, formula, result] of expectedFormulas) {
      const cell = summary.getCell(address);
      expect(cell.formula).toBe(formula);
      expect(cell.result).toBe(result);
      expect(cell.numFmt).toBe('"S/ "#,##0.00');
    }

    // Sin formato condicional ni validaciones de datos
    const summaryAny = summary as unknown as {
      conditionalFormattings?: unknown[];
      dataValidations?: { model?: Record<string, unknown> };
    };
    const movementsAny = movements as unknown as {
      conditionalFormattings?: unknown[];
      dataValidations?: { model?: Record<string, unknown> };
    };
    expect(summaryAny.conditionalFormattings ?? []).toHaveLength(0);
    expect(movementsAny.conditionalFormattings ?? []).toHaveLength(0);
    expect(Object.keys(summaryAny.dataValidations?.model ?? {})).toHaveLength(0);
    expect(Object.keys(movementsAny.dataValidations?.model ?? {})).toHaveLength(0);
  });

  it("maneja intereses de tarjeta como Consumo en Necesidad con vínculo claro", () => {
    const interestItems: HistoryExportItem[] = [
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Intereses",
          paymentMethod: "Tarjeta Visa",
          creditCardId: "card-1",
          creditCardName: "Visa Oro",
          creditCardStatementId: "stmt-1",
          creditCardChargeKind: "interest-fees",
          transactionDate: "2026-12-20",
          localDate: "2026-12-20T15:00:00.000Z",
          serverDate: null,
          amountCents: 4500,
        } as Transaction,
      },
    ];
    const [row] = buildHistoryRows(interestItems, { timeZone: "America/Lima" });
    expect(row.nature).toBe("Consumo");
    expect(row.originOrLink).toBe("Intereses y cargos tarjeta Visa Oro");
  });

  it("construye tabla mensual con dos meses con movimientos y uno vacío, cuadrando con el bloque de totales", async () => {
    const multiMonthItems: HistoryExportItem[] = [
      {
        monthId: "2026-10",
        tx: {
          type: "income",
          source: "Sueldo",
          transactionDate: "2026-10-05",
          localDate: "2026-10-05T15:00:00.000Z",
          serverDate: null,
          amountCents: 100000,
          distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        },
      },
      {
        monthId: "2026-10",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Alquiler",
          paymentMethod: "Transferencia",
          transactionDate: "2026-10-06",
          localDate: "2026-10-06T15:00:00.000Z",
          serverDate: null,
          amountCents: 40000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "income",
          isDirectSavings: true,
          source: "Aporte directo",
          transactionDate: "2026-12-01",
          localDate: "2026-12-01T15:00:00.000Z",
          serverDate: null,
          amountCents: 10000,
          distribution: { necesidad: 0, ocio: 0, ahorro: 10000 },
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "loan",
          loanId: "loan-dec",
          lender: "Banco",
          destinationCategory: "necesidad",
          transactionDate: "2026-12-02",
          localDate: "2026-12-02T15:00:00.000Z",
          serverDate: null,
          amountCents: 50000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "ocio",
          subcategory: "Cena",
          paymentMethod: "Efectivo",
          transactionDate: "2026-12-10",
          localDate: "2026-12-10T15:00:00.000Z",
          serverDate: null,
          amountCents: 12000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Cuota",
          paymentMethod: "Transferencia",
          loanId: "loan-dec",
          loanPaymentId: "pay-1",
          transactionDate: "2026-12-12",
          localDate: "2026-12-12T15:00:00.000Z",
          serverDate: null,
          amountCents: 15000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "ahorro",
          subcategory: "Fondo",
          goalId: "g-1",
          paymentMethod: "Transferencia",
          transactionDate: "2026-12-15",
          localDate: "2026-12-15T15:00:00.000Z",
          serverDate: null,
          amountCents: 5000,
        },
      },
    ];

    const rows = buildHistoryRows(multiMonthItems, { timeZone: "America/Lima" });
    const bytes = await buildHistoryXlsx(rows, ["2026-10", "2026-11", "2026-12"]);

    const readback = new ExcelJS.Workbook();
    await readback.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);

    const summary = readback.getWorksheet("Resumen")!;
    const movements = readback.getWorksheet("Movimientos")!;

    expect(summary.autoFilter).toBeUndefined();
    expect(movements.autoFilter).toBe("A1:M8");

    // Dos filas en blanco (13 y 14) y encabezado mensual en fila 15
    expect(summary.getRow(13).getCell(1).value).toBeNull();
    expect(summary.getRow(14).getCell(1).value).toBeNull();
    expect(summary.getCell("I15").value).toBe(
      "Entradas propias menos egresos registrados",
    );

    // Mes 2026-10 (fila 16), mes vacío 2026-11 (fila 17), mes 2026-12 (fila 18)
    const expectedMonthly: [number, string, number[]][] = [
      [16, "2026-10", [1000, 0, 0, 400, 0, 0, 0, 600]],
      [17, "2026-11", [0, 0, 0, 0, 0, 0, 0, 0]],
      [18, "2026-12", [0, 100, 500, 0, 120, 150, 50, -220]],
    ];
    for (const [r, monthId, results] of expectedMonthly) {
      expect(summary.getCell(`A${r}`).value).toBe(monthId);
      const cols = ["B", "C", "D", "E", "F", "G", "H", "I"];
      cols.forEach((col, i) => {
        const cell = summary.getCell(`${col}${r}`);
        if (col === "I") {
          expect(cell.formula).toBe(`(B${r}+C${r})-(E${r}+F${r}+G${r}+H${r})`);
        } else {
          expect(cell.formula).toContain(`SUMIFS(Movimientos!$L$2:$L$8,Movimientos!$A$2:$A$8,$A${r}`);
        }
        expect(cell.result).toBe(results[i]);
      });
    }

    // Fila Total (19) coincide exactamente con el bloque superior
    expect(summary.getCell("A19").value).toBe("Total");
    expect(summary.getCell("B19").formula).toBe("SUM(B16:B18)");
    expect(summary.getCell("B19").result).toBe(summary.getCell("B2").result); // Ingresos repartidos 1000
    expect(summary.getCell("C19").result).toBe(summary.getCell("B3").result); // Aportes directos 100
    expect(summary.getCell("D19").result).toBe(summary.getCell("B5").result); // Préstamos recibidos 500
    expect(summary.getCell("E19").result).toBe(summary.getCell("B10").result); // Consumo Necesidad 400
    expect(summary.getCell("F19").result).toBe(summary.getCell("B11").result); // Consumo Ocio 120
    expect(summary.getCell("G19").result).toBe(summary.getCell("B8").result); // Pagos de deuda 150
    expect(summary.getCell("H19").result).toBe(summary.getCell("B7").result); // Uso de ahorro 50
    expect(summary.getCell("I19").result).toBe(380); // (1000+100)-(400+120+150+50)

    // Nota bajo la tabla (fila 21)
    expect(summary.getCell("A21").value).toBe(
      "Los totales se calculan con fórmulas sobre la hoja Movimientos",
    );
  });
});

describe("exportación Excel Etapa 2: Presupuesto vs Real y Matriz Anual", () => {
  it("genera Presupuesto vs Real y Matriz Anual con fórmulas vivas, mes legacy, mes vacío, inyección en subcategoría y paridad con Movimientos", async () => {
    const stage2Items: HistoryExportItem[] = [
      // Mes 2026-10: reparto 1000 al 50/30/20, gasto propio 400 Nec, gasto con préstamo 100 Nec
      {
        monthId: "2026-10",
        tx: {
          type: "income",
          source: "Sueldo",
          transactionDate: "2026-10-05",
          localDate: "2026-10-05T15:00:00.000Z",
          serverDate: null,
          amountCents: 100000,
          distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        },
      },
      {
        monthId: "2026-10",
        tx: {
          type: "loan",
          loanId: "loan-oct",
          lender: "Banco",
          destinationCategory: "necesidad",
          transactionDate: "2026-10-06",
          localDate: "2026-10-06T15:00:00.000Z",
          serverDate: null,
          amountCents: 10000,
        },
      },
      {
        monthId: "2026-10",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Alquiler",
          paymentMethod: "Transferencia",
          transactionDate: "2026-10-07",
          localDate: "2026-10-07T15:00:00.000Z",
          serverDate: null,
          amountCents: 40000,
        },
      },
      {
        monthId: "2026-10",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Emergencia",
          paymentMethod: "Efectivo",
          fundedByLoanId: "loan-oct",
          fundedByLoanName: "Banco",
          transactionDate: "2026-10-08",
          localDate: "2026-10-08T15:00:00.000Z",
          serverDate: null,
          amountCents: 10000,
        },
      },
      // Mes 2026-11: sin movimientos
      // Mes 2026-12: mes legacy cerrado + inyección de fórmulas en subcategorías + pago de deuda
      {
        monthId: "2026-12",
        tx: {
          type: "income",
          source: "Honorarios",
          transactionDate: "2026-12-03",
          localDate: "2026-12-03T15:00:00.000Z",
          serverDate: null,
          amountCents: 60000,
          distribution: { necesidad: 30000, ocio: 18000, ahorro: 12000 },
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "=SUM(A1:A2)",
          paymentMethod: "Efectivo",
          transactionDate: "2026-12-10",
          localDate: "2026-12-10T15:00:00.000Z",
          serverDate: null,
          amountCents: 12000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "ocio",
          subcategory: "+cine",
          paymentMethod: "Tarjeta Visa",
          creditCardId: "card-1",
          creditCardName: "Visa Oro",
          transactionDate: "2026-12-12",
          localDate: "2026-12-12T15:00:00.000Z",
          serverDate: null,
          amountCents: 8000,
        },
      },
      {
        monthId: "2026-12",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Cuota préstamo",
          paymentMethod: "Transferencia",
          loanId: "loan-oct",
          loanPaymentId: "pay-1",
          transactionDate: "2026-12-15",
          localDate: "2026-12-15T15:00:00.000Z",
          serverDate: null,
          amountCents: 5000,
        },
      },
    ];

    const monthsById: Record<string, Partial<Month>> = {
      "2026-10": {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        // Necesidad: 500 reparto + 100 heredado + 80 traslado + 100 préstamo = 780
        // Ocio: 300 reparto - 80 traslado = 220
        capsCents: { necesidad: 78000, ocio: 22000 },
        spentCents: { necesidad: 50000, ocio: 0 },
        borrowedCapsCents: { necesidad: 10000, ocio: 0 },
        loanFundedSpentCents: { necesidad: 10000, ocio: 0 },
        inheritedNecesidadCents: 10000,
        carriedDeficitCents: 5000,
        ahorroContributedCents: 20000,
        incomeCount: 1,
        distributedIncomeCount: 1,
        closed: false,
      },
      "2026-11": {
        totalIncomeCents: 0,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 0, ocio: 0 },
        spentCents: { necesidad: 0, ocio: 0 },
        borrowedCapsCents: { necesidad: 0, ocio: 0 },
        loanFundedSpentCents: { necesidad: 0, ocio: 0 },
        ahorroContributedCents: 0,
        incomeCount: 0,
        distributedIncomeCount: 0,
        closed: false,
      },
      // Mes legacy sin campos opcionales (sin borrowedCapsCents, loanFundedSpentCents,
      // inheritedNecesidadCents, inheritedOcioCents, carriedDeficitCents)
      "2026-12": {
        totalIncomeCents: 60000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 30000, ocio: 18000 },
        spentCents: { necesidad: 17000, ocio: 8000 }, // 120 consumo + 50 pago de deuda en Nec; 80 consumo en Ocio
        ahorroContributedCents: 12000,
        incomeCount: 1,
        closed: true,
      },
    };

    const monthIds = ["2026-10", "2026-11", "2026-12"];
    const rows = buildHistoryRows(stage2Items, { timeZone: "America/Lima" });
    const bytes = await buildHistoryXlsx(rows, {
      monthIds,
      monthsById,
      items: stage2Items,
    });

    const readback = new ExcelJS.Workbook();
    await readback.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);

    expect(readback.worksheets.map((s) => s.name)).toEqual([
      "Resumen",
      "Movimientos",
      "Presupuesto vs Real",
      "Matriz Anual",
    ]);

    const summary = readback.getWorksheet("Resumen")!;
    const movements = readback.getWorksheet("Movimientos")!;
    const budget = readback.getWorksheet("Presupuesto vs Real")!;
    const matrix = readback.getWorksheet("Matriz Anual")!;

    // Restricciones estructurales en todas las hojas
    for (const ws of [summary, movements, budget, matrix]) {
      expect(ws.hasMerges).toBe(false);
      expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
      const wsAny = ws as unknown as {
        conditionalFormattings?: unknown[];
        dataValidations?: { model?: Record<string, unknown> };
      };
      expect(wsAny.conditionalFormattings ?? []).toHaveLength(0);
      expect(Object.keys(wsAny.dataValidations?.model ?? {})).toHaveLength(0);
    }
    expect(summary.autoFilter).toBeUndefined();
    expect(movements.autoFilter).toBe("A1:M9");
    expect(budget.autoFilter).toBe("A1:P7");
    expect(matrix.autoFilter).toBe("A1:G8");

    // Encabezados exactos de Presupuesto vs Real
    const budgetHeaders = Array.from(
      { length: BUDGET_VS_ACTUAL_HEADERS.length },
      (_, idx) => budget.getRow(1).getCell(idx + 1).value,
    );
    expect(budgetHeaders).toEqual([...BUDGET_VS_ACTUAL_HEADERS]);

    // Fila 2: 2026-10 Necesidad
    expect(budget.getCell("A2").value).toBe("2026-10");
    expect(budget.getCell("B2").value).toBe("Abierto");
    expect(budget.getCell("C2").value).toBe("Necesidad");
    expect(budget.getCell("D2").value).toBe(0.5);
    expect(budget.getCell("E2").value).toBe(500);
    expect(budget.getCell("F2").value).toBe(100);
    expect(budget.getCell("G2").value).toBe(50);
    expect(budget.getCell("H2").formula).toBe("I2-E2-F2");
    expect(budget.getCell("H2").result).toBe(80);
    expect(budget.getCell("I2").formula).toBe("780-M2");
    expect(budget.getCell("I2").result).toBe(680);
    expect(budget.getCell("J2").formula).toBe("500-N2");
    expect(budget.getCell("J2").result).toBe(400);
    expect(budget.getCell("K2").formula).toBe("I2-J2-G2");
    expect(budget.getCell("K2").result).toBe(230);
    expect(budget.getCell("L2").formula).toBe("IF(I2>0,J2/I2,0)");
    expect(budget.getCell("L2").result).toBeCloseTo(400 / 680, 10);
    expect(budget.getCell("M2").value).toBe(100);
    expect(budget.getCell("N2").value).toBe(100);
    expect(budget.getCell("O2").formula).toBe("M2-N2");
    expect(budget.getCell("O2").result).toBe(0);
    expect(budget.getCell("P2").value).toBe("");

    // Fila 3: 2026-10 Ocio (traslado -80 hacia Necesidad)
    expect(budget.getCell("C3").value).toBe("Ocio");
    expect(budget.getCell("D3").value).toBe(0.3);
    expect(budget.getCell("E3").value).toBe(300);
    expect(budget.getCell("F3").value).toBe(0);
    expect(budget.getCell("G3").value).toBe(0);
    expect(budget.getCell("H3").formula).toBe("I3-E3-F3");
    expect(budget.getCell("H3").result).toBe(-80);
    expect(budget.getCell("I3").formula).toBe("220-M3");
    expect(budget.getCell("I3").result).toBe(220);
    expect(budget.getCell("J3").formula).toBe("0-N3");
    expect(budget.getCell("J3").result).toBe(0);
    expect(budget.getCell("K3").formula).toBe("I3-J3-G3");
    expect(budget.getCell("K3").result).toBe(220);
    expect(budget.getCell("L3").formula).toBe("IF(I3>0,J3/I3,0)");
    expect(budget.getCell("L3").result).toBe(0);
    expect(budget.getCell("O3").formula).toBe("M3-N3");
    expect(budget.getCell("O3").result).toBe(0);
    expect(budget.getCell("P3").value).toBe("");

    // Filas 4-5: 2026-11 (mes vacío sin movimientos)
    expect(budget.getCell("A4").value).toBe("2026-11");
    expect(budget.getCell("I4").result).toBe(0);
    expect(budget.getCell("J4").result).toBe(0);
    expect(budget.getCell("K4").result).toBe(0);
    expect(budget.getCell("L4").result).toBe(0);
    expect(budget.getCell("A5").value).toBe("2026-11");
    expect(budget.getCell("I5").result).toBe(0);

    // Filas 6-7: 2026-12 (mes legacy cerrado, campos ausentes como 0 y marcados en Nota)
    expect(budget.getCell("A6").value).toBe("2026-12");
    expect(budget.getCell("B6").value).toBe("Cerrado");
    expect(budget.getCell("C6").value).toBe("Necesidad");
    expect(budget.getCell("I6").formula).toBe("300-M6");
    expect(budget.getCell("I6").result).toBe(300);
    expect(budget.getCell("J6").formula).toBe("170-N6");
    expect(budget.getCell("J6").result).toBe(170); // 120 consumo + 50 pago de deuda
    expect(budget.getCell("K6").formula).toBe("I6-J6-G6");
    expect(budget.getCell("K6").result).toBe(130);
    expect(budget.getCell("M6").value).toBe(0);
    expect(budget.getCell("N6").value).toBe(0);
    expect(String(budget.getCell("P6").value)).toContain("Mes legacy");
    expect(String(budget.getCell("P6").value)).toContain("borrowedCapsCents");
    expect(String(budget.getCell("P6").value)).toContain("loanFundedSpentCents");
    expect(String(budget.getCell("P6").value)).toContain("inheritedNecesidadCents");
    expect(String(budget.getCell("P6").value)).toContain("carriedDeficitCents");
    expect(String(budget.getCell("P6").value)).not.toContain("Diferencia vs Movimientos");

    expect(budget.getCell("C7").value).toBe("Ocio");
    expect(budget.getCell("J7").result).toBe(80);
    expect(String(budget.getCell("P7").value)).toContain("Mes legacy");
    expect(String(budget.getCell("P7").value)).toContain("inheritedOcioCents");

    // Notas al pie en lenguaje simple dentro de Presupuesto vs Real
    const reconNote = String(budget.getCell("A9").value);
    const derivedNote = String(budget.getCell("A10").value);
    expect(reconNote).toContain("Conciliación con Movimientos");
    expect(reconNote).toContain("Consumo + Pagos de deuda");
    expect(reconNote).not.toMatch(/spentCents|legacy|derivada/i);
    expect(derivedNote).not.toMatch(/spentCents|legacy|derivada/i);

    // --- Matriz Anual ---
    // Columnas: A Sobre, B Subcategoría, C 2026-10, D 2026-11, E 2026-12, F Total del rango (S/), G % del total
    const matrixHeaders = Array.from(
      { length: 7 },
      (_, idx) => matrix.getRow(1).getCell(idx + 1).value,
    );
    expect(matrixHeaders).toEqual([
      "Sobre",
      "Subcategoría",
      "2026-10",
      "2026-11",
      "2026-12",
      "Total del rango (S/)",
      "% del total",
    ]);

    // Subcategorías de Necesidad ordenadas (locale "es"): "=SUM(A1:A2)", "Alquiler", "Emergencia"
    // El pago de deuda "Cuota préstamo" NO debe aparecer en Matriz Anual.
    const matrixSubcats = [2, 3, 4, 6].map((r) => matrix.getCell(`B${r}`).value);
    expect(matrixSubcats).toEqual(["=SUM(A1:A2)", "Alquiler", "Emergencia", "+cine"]);
    expect(matrixSubcats).not.toContain("Cuota préstamo");

    // Protección contra inyección de fórmulas en subcategorías (guardadas como texto explícito)
    expect(matrix.getCell("B2").type).toBe(ExcelJS.ValueType.String);
    expect(matrix.getCell("B2").numFmt).toBe("@");
    expect(matrix.getCell("B6").type).toBe(ExcelJS.ValueType.String);
    expect(matrix.getCell("B6").numFmt).toBe("@");

    // Verificar fórmulas SUMIFS con "="&$B<r> y resultados por mes + totales
    // Fila 2: =SUM(A1:A2) -> 2026-10: 0, 2026-11: 0, 2026-12: 120, Total: 120
    expect(matrix.getCell("E2").formula).toBe(
      'SUMIFS(Movimientos!$L$2:$L$9,Movimientos!$A$2:$A$9,E$1,Movimientos!$F$2:$F$9,"Consumo",Movimientos!$G$2:$G$9,$A2,Movimientos!$H$2:$H$9,"="&$B2)',
    );
    expect(matrix.getCell("C2").result).toBe(0);
    expect(matrix.getCell("D2").result).toBe(0);
    expect(matrix.getCell("E2").result).toBe(120);
    expect(matrix.getCell("F2").formula).toBe("SUM(C2:E2)");
    expect(matrix.getCell("F2").result).toBe(120);
    expect(matrix.getCell("G2").formula).toBe("IF($F$8>0,F2/$F$8,0)");
    expect(matrix.getCell("G2").result).toBeCloseTo(120 / 700, 10);

    // Fila 3: Alquiler (400 en 2026-10)
    expect(matrix.getCell("C3").result).toBe(400);
    expect(matrix.getCell("D3").result).toBe(0);
    expect(matrix.getCell("E3").result).toBe(0);
    expect(matrix.getCell("F3").result).toBe(400);

    // Fila 4: Emergencia (100 financiado con préstamo en 2026-10)
    expect(matrix.getCell("C4").result).toBe(100);
    expect(matrix.getCell("F4").result).toBe(100);

    // Fila 5: Subtotal Necesidad = 620 (500 + 0 + 120)
    expect(matrix.getCell("B5").value).toBe("Subtotal Necesidad");
    expect(matrix.getCell("C5").formula).toBe("SUM(C2:C4)");
    expect(matrix.getCell("C5").result).toBe(500);
    expect(matrix.getCell("D5").formula).toBe("SUM(D2:D4)");
    expect(matrix.getCell("D5").result).toBe(0);
    expect(matrix.getCell("E5").formula).toBe("SUM(E2:E4)");
    expect(matrix.getCell("E5").result).toBe(120);
    expect(matrix.getCell("F5").formula).toBe("SUM(C5:E5)");
    expect(matrix.getCell("F5").result).toBe(620);
    expect(matrix.getCell("G5").result).toBeCloseTo(620 / 700, 10);

    // Fila 6: +cine (80 en 2026-12)
    expect(matrix.getCell("E6").result).toBe(80);
    expect(matrix.getCell("F6").result).toBe(80);

    // Fila 7: Subtotal Ocio = 80
    expect(matrix.getCell("B7").value).toBe("Subtotal Ocio");
    expect(matrix.getCell("E7").formula).toBe("SUM(E6:E6)");
    expect(matrix.getCell("F7").result).toBe(80);
    expect(matrix.getCell("G7").result).toBeCloseTo(80 / 700, 10);

    // Fila 8: Total consumo = 700 (paridad exacta con Movimientos y Resumen!B6)
    expect(matrix.getCell("B8").value).toBe("Total consumo");
    expect(matrix.getCell("C8").formula).toBe("C5+C7");
    expect(matrix.getCell("C8").result).toBe(500);
    expect(matrix.getCell("D8").formula).toBe("D5+D7");
    expect(matrix.getCell("D8").result).toBe(0);
    expect(matrix.getCell("E8").formula).toBe("E5+E7");
    expect(matrix.getCell("E8").result).toBe(200);
    expect(matrix.getCell("F8").formula).toBe("SUM(C8:E8)");
    expect(matrix.getCell("F8").result).toBe(700);
    expect(matrix.getCell("G8").formula).toBe("IF($F$8>0,F8/$F$8,0)");
    expect(matrix.getCell("G8").result).toBe(1);

    // Paridad exacta contra Movimientos y Resumen!B6
    const movementsConsumoSum = rows
      .filter((r) => r.nature === "Consumo")
      .reduce((acc, r) => acc + r.amountCents, 0);
    expect(movementsConsumoSum / 100).toBe(700);
    expect(summary.getCell("B6").result).toBe(700);

    // Fila 10: Verificación vs Resumen = "OK" y diferencia 0
    expect(matrix.getCell("A10").value).toBe("Verificación");
    expect(matrix.getCell("F10").formula).toBe(
      'IF(ROUND(ABS(F8-Resumen!$B$6),2)=0,"OK","Revisar diferencia")',
    );
    expect(matrix.getCell("F10").result).toBe("OK");
    expect(matrix.getCell("G10").formula).toBe("F8-Resumen!$B$6");
    expect(matrix.getCell("G10").result).toBe(0);
  });

  it("reporta diferencia vs Movimientos en Nota sin forzar cifras y maneja meses sin documento", async () => {
    const partialItems: HistoryExportItem[] = [
      {
        monthId: "2026-10",
        tx: {
          type: "expense",
          category: "necesidad",
          subcategory: "Mercado",
          paymentMethod: "Efectivo",
          transactionDate: "2026-10-05",
          localDate: "2026-10-05T15:00:00.000Z",
          serverDate: null,
          amountCents: 10000,
        },
      },
    ];
    const monthsById: Record<string, Partial<Month>> = {
      "2026-10": {
        totalIncomeCents: 0,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 50000, ocio: 30000 },
        spentCents: { necesidad: 12500, ocio: 0 }, // S/ 25.00 por encima de Movimientos
        borrowedCapsCents: { necesidad: 0, ocio: 0 },
        loanFundedSpentCents: { necesidad: 0, ocio: 0 },
        closed: false,
      },
      // 2026-11 omitido a propósito
    };
    const rows = buildHistoryRows(partialItems, { timeZone: "America/Lima" });
    const bytes = await buildHistoryXlsx(rows, {
      monthIds: ["2026-10", "2026-11"],
      monthsById,
      items: partialItems,
    });

    const readback = new ExcelJS.Workbook();
    await readback.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
    const budget = readback.getWorksheet("Presupuesto vs Real")!;

    // No altera el valor real del mes (125), sino que informa la diferencia (+S/ 25.00)
    expect(budget.getCell("J2").result).toBe(125);
    expect(String(budget.getCell("P2").value)).toContain(
      "Diferencia vs Movimientos: +S/ 25.00",
    );

    // Mes sin documento en monthsById
    expect(budget.getCell("A4").value).toBe("2026-11");
    expect(budget.getCell("B4").value).toBe("Sin datos");
    expect(budget.getCell("P4").value).toBe("Sin documento de mes en el rango");
  });
});
