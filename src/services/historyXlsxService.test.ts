import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/types/transaction";
import {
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
