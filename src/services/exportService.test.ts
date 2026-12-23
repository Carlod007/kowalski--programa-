import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("firebase/firestore", () => ({
  collection: (...parts: unknown[]) => parts.filter(Boolean).join("/"),
  documentId: () => "__id__",
  orderBy: vi.fn(),
  where: vi.fn(),
  query: (ref: string) => ref,
  getDocs: async (path: string) => {
    if (path.endsWith("/months")) {
      return { docs: [{ id: "2026-12" }] };
    }
    if (path.endsWith("/loans")) {
      return {
        docs: [
          { id: "loan-active", data: () => ({ importedExisting: false }) },
          { id: "loan-imported", data: () => ({ importedExisting: true }) },
        ],
      };
    }
    return {
      docs: [
        {
          id: "inc-dist",
          data: () => ({
            type: "income",
            transactionDate: "2026-12-31",
            localDate: "2027-01-01T01:00:00.000Z", // 2026-12-31 20:00 America/Lima
            serverDate: null,
            source: "Sueldo",
            amountCents: 100000,
            distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
          }),
        },
        {
          id: "inc-direct",
          data: () => ({
            type: "income",
            isDirectSavings: true,
            transactionDate: "2026-12-20",
            localDate: "2026-12-20T15:30:00.000Z",
            serverDate: null,
            source: "Aporte directo",
            amountCents: 10000,
            distribution: { necesidad: 0, ocio: 0, ahorro: 10000 },
          }),
        },
        {
          id: "loan-new",
          data: () => ({
            type: "loan",
            loanId: "loan-active",
            lender: "Banco",
            destinationCategory: "necesidad",
            transactionDate: "2026-12-10",
            localDate: "2026-12-10T14:00:00.000Z",
            serverDate: null,
            description: "Préstamo recibido",
            amountCents: 50000,
          }),
        },
        {
          id: "loan-old-renamed",
          data: () => ({
            type: "loan",
            loanId: "loan-imported",
            lender: "Caja",
            destinationCategory: "necesidad",
            transactionDate: "2026-12-05",
            localDate: "2026-12-05T13:00:00.000Z",
            serverDate: null,
            // Texto distinto para confirmar que se filtra por loans.importedExisting
            description: "Nota personalizada",
            amountCents: 30000,
          }),
        },
        {
          id: "exp-consumption",
          data: () => ({
            type: "expense",
            transactionDate: "2026-12-15",
            transactionTime: "04:17", // hora legada ignorada
            localDate: "2026-12-15T18:05:00.000Z",
            serverDate: null,
            category: "ocio",
            subcategory: "Salida",
            tags: ["fin-de-semana", "amigos"],
            paymentMethod: "Tarjeta Visa",
            creditCardId: "card-1",
            creditCardName: "Visa Oro",
            description: "=SUM(A1:A2)",
            amountCents: 20000,
          }),
        },
        {
          id: "exp-debt-payment",
          data: () => ({
            type: "expense",
            transactionDate: "2026-12-18",
            localDate: "2026-12-18T19:00:00.000Z",
            serverDate: null,
            category: "necesidad",
            subcategory: "Préstamo Banco",
            paymentMethod: "Transferencia",
            loanId: "loan-active",
            loanPaymentId: "pay-1",
            description: "@cuota-1",
            amountCents: 15000,
          }),
        },
      ],
    };
  },
}));

import { buildHistoryCsv, getHistoryExportRows } from "./exportService";

describe("exportación CSV unificada y robusta", () => {
  it("genera tabla plana con columnas exactas, excluye préstamo importado por importedExisting, protege fórmulas y respeta America/Lima", async () => {
    const csv = await buildHistoryCsv("u", "2026-12", "2026-12", "America/Lima");
    const lines = csv.split("\n");

    // Header exacto sin Hora de operación, separado por punto y coma (;)
    expect(lines[0]).toBe(
      "Mes;Fecha de operación;Fecha de registro;Hora de registro (24 h);Tipo;Naturaleza;Categoría;Subcategoría;Etiquetas;Método de pago;Origen o vínculo;Monto (S/);Nota",
    );
    expect(lines[0]).not.toContain("Hora de operación");

    // 5 filas (el préstamo importado con texto alterado quedó fuera)
    expect(lines).toHaveLength(6);
    expect(csv).not.toContain("Caja");
    expect(csv).not.toContain("Nota personalizada");

    // 31 de diciembre 20:00 en America/Lima (2027-01-01T01:00:00Z) cae en diciembre 2026
    expect(csv).toContain(
      "2026-12;2026-12-31;2026-12-31;20:00;Ingreso repartido;Entrada;;;;;Sueldo;1000.00;",
    );
    expect(csv).toContain("Aporte directo;Entrada;;;;;Aporte directo;100.00;");
    expect(csv).toContain("Préstamo recibido;Financiamiento;;;;;Banco;500.00;Préstamo recibido");

    // Etiquetas, vínculo de tarjeta, hora legada ignorada e inyección de fórmulas neutralizada
    expect(csv).toContain("fin-de-semana | amigos");
    expect(csv).toContain("Tarjeta Visa Oro");
    expect(csv).not.toContain("04:17");
    expect(csv).toContain("13:05");
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'@cuota-1");

    // Orden cronológico por instante de creación
    expect(csv.indexOf("Banco")).toBeLessThan(csv.indexOf("Tarjeta Visa Oro"));
    expect(csv.indexOf("Tarjeta Visa Oro")).toBeLessThan(csv.indexOf("Pago de préstamo"));
    expect(csv.indexOf("Pago de préstamo")).toBeLessThan(csv.indexOf("Aporte directo"));
    expect(csv.indexOf("Aporte directo")).toBeLessThan(csv.indexOf("Sueldo"));

    // En UTC el mismo instante cae en enero 2027
    const rowsUtc = await getHistoryExportRows("u", "2026-12", "2026-12", "UTC");
    const lastUtc = rowsUtc[rowsUtc.length - 1];
    expect(lastUtc.recordedDateStr).toBe("2027-01-01");
    expect(lastUtc.recordedTime).toBe("01:00");
  });
});
