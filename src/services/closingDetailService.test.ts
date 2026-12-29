import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Month } from "@/types/month";
import type { Movement } from "@/types/movement";
import type { Transaction } from "@/types/transaction";

const getDocMock = vi.fn();
const getDocsMock = vi.fn();

vi.mock("@/lib/firebase", () => ({ db: "mock-db" }));
vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, ...segments: string[]) => segments.join("/"),
  collection: (_db: unknown, ...segments: string[]) => segments.join("/"),
  getDoc: (path: string) => getDocMock(path),
  getDocs: (path: string) => getDocsMock(path),
}));

import { getMonthClosingDetail } from "./closingDetailService";

function makeDocs<T>(items: T[]) {
  return {
    docs: items.map((item, idx) => ({
      id: `doc-${idx}`,
      data: () => item,
    })),
  };
}

function setupFirestore(config: {
  month?: Month | null;
  transactions?: Transaction[];
  movements?: Movement[];
}) {
  const { month = null, transactions = [], movements = [] } = config;
  getDocMock.mockImplementation(async () => ({
    exists: () => month !== null,
    data: () => month,
  }));
  getDocsMock.mockImplementation(async (path: string) => {
    if (path.endsWith("/transactions")) return makeDocs(transactions);
    if (path.endsWith("/movements")) return makeDocs(movements);
    throw new Error(`Ruta inesperada: ${path}`);
  });
}

function makeBaseMonth(overrides: Partial<Month> = {}): Month {
  return {
    totalIncomeCents: 100000,
    distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
    capsCents: { necesidad: 50000, ocio: 30000 },
    spentCents: { necesidad: 20000, ocio: 10000 },
    ahorroContributedCents: 20000,
    incomeCount: 1,
    distributedIncomeCount: 1,
    closed: false,
    createdAt: null,
    ...overrides,
  };
}

describe("getMonthClosingDetail", () => {
  beforeEach(() => {
    getDocMock.mockReset();
    getDocsMock.mockReset();
  });

  it("cuadra al centavo el caso real 2026-11 con ingresos, aporte directo, egresos y traslados", async () => {
    const month = makeBaseMonth({
      totalIncomeCents: 29787,
      directSavingsCents: 5000,
      capsCents: { necesidad: 15540, ocio: 13025 },
      spentCents: { necesidad: 15540, ocio: 11106 },
      ahorroContributedCents: 6222,
      incomeCount: 3,
      distributedIncomeCount: 2,
      closed: true,
      remainder: {
        ocioToAhorroCents: 1919,
        ocioToNextMonthCents: 0,
        necesidadToNextMonthCents: 0,
        necesidadSweptToAhorroCents: 0,
        netDeficitCents: 0,
        borrowedNecesidadCents: 0,
        borrowedOcioCents: 0,
        deficitResolution: "none",
      },
    });
    const transactions: Transaction[] = [
      {
        type: "income",
        source: "Sueldo",
        amountCents: 20000,
        distribution: { necesidad: 10000, ocio: 6000, ahorro: 4000 },
        transactionDate: "2026-11-01",
        localDate: "2026-11-01T10:00:00.000Z",
        serverDate: null,
      },
      {
        type: "income",
        source: "Extra",
        amountCents: 9787,
        distribution: { necesidad: 4893, ocio: 2935, ahorro: 1959 },
        transactionDate: "2026-11-10",
        localDate: "2026-11-10T10:00:00.000Z",
        serverDate: null,
      },
      {
        type: "income",
        source: "Aporte directo",
        isDirectSavings: true,
        amountCents: 5000,
        distribution: { necesidad: 0, ocio: 0, ahorro: 5000 },
        transactionDate: "2026-11-12",
        localDate: "2026-11-12T10:00:00.000Z",
        serverDate: null,
      },
      {
        type: "expense",
        category: "necesidad",
        subcategory: "Mercado",
        paymentMethod: "Efectivo",
        amountCents: 15540,
        transactionDate: "2026-11-14",
        localDate: "2026-11-14T10:00:00.000Z",
        serverDate: null,
      },
      {
        type: "expense",
        category: "ocio",
        subcategory: "Salida",
        paymentMethod: "Efectivo",
        amountCents: 11106,
        transactionDate: "2026-11-16",
        localDate: "2026-11-16T10:00:00.000Z",
        serverDate: null,
      },
    ];
    const movements: Movement[] = [
      {
        userId: "u1",
        monthId: "2026-11",
        origin: "ahorro",
        destination: "necesidad",
        amountCents: 647,
        transactionDate: "2026-11-15",
        serverDate: null,
      },
      {
        userId: "u1",
        monthId: "2026-11",
        origin: "ahorro",
        destination: "ocio",
        amountCents: 4090,
        transactionDate: "2026-11-16",
        serverDate: null,
      },
    ];
    setupFirestore({ month, transactions, movements });

    const detail = await getMonthClosingDetail("u1", "2026-11");
    expect(detail).not.toBeNull();
    expect(detail!.initialSplit).toEqual({
      necesidad: 14893,
      ocio: 8935,
      ahorro: 5959,
    });
    expect(detail!.expenses).toHaveLength(2);
    expect(detail!.movements).toHaveLength(2);
    expect(detail!.reconciliation.isBalanced).toBe(true);
    expect(detail!.reconciliation.differenceCents).toBe(0);
    expect(detail!.reconciliation.availableOwn.totalCents).toBe(34787);
    expect(detail!.reconciliation.allocatedOwn.netSavingsCents).toBe(8141);
    expect(Object.is(detail!.reconciliation.differenceCents, -0)).toBe(false);
    expect(Object.is(detail!.initialSplit!.necesidad, -0)).toBe(false);
  });

  it("devuelve null cuando el documento del mes no existe", async () => {
    setupFirestore({ month: null });
    const detail = await getMonthClosingDetail("u1", "2026-11");
    expect(detail).toBeNull();
  });

  it("aplica closingPolicy en la proyección de un mes abierto", async () => {
    const month = makeBaseMonth({
      closed: false,
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 20000, ocio: 10000 },
    });
    const transactions: Transaction[] = [
      {
        type: "income",
        source: "Sueldo",
        amountCents: 100000,
        distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        transactionDate: "2026-12-01",
        localDate: "2026-12-01T10:00:00.000Z",
        serverDate: null,
      },
    ];
    setupFirestore({ month, transactions, movements: [] });

    const detail = await getMonthClosingDetail("u1", "2026-12", {
      necesidadSurplus: "rollover_capped",
      necesidadRolloverCapCents: 12000,
      ocioSurplus: "rollover_all",
    });

    expect(detail).not.toBeNull();
    expect(detail!.reconciliation.isProjection).toBe(true);
    expect(detail!.reconciliation.allocatedOwn.necesidadToNextMonthCents).toBe(12000);
    expect(detail!.reconciliation.savingsBreakdown.necesidadSweptToAhorroCents).toBe(18000);
    expect(detail!.reconciliation.allocatedOwn.ocioToNextMonthCents).toBe(20000);
    expect(detail!.reconciliation.savingsBreakdown.ocioToAhorroCents).toBe(0);
    expect(detail!.reconciliation.isBalanced).toBe(true);
  });

  it("ignora transacciones type='loan' en initialSplit y expenses", async () => {
    const month = makeBaseMonth({
      totalIncomeCents: 0,
      ahorroContributedCents: 0,
      incomeCount: 0,
      distributedIncomeCount: 0,
      capsCents: { necesidad: 20000, ocio: 0 },
      borrowedCapsCents: { necesidad: 20000, ocio: 0 },
      spentCents: { necesidad: 0, ocio: 0 },
      loanFundedSpentCents: { necesidad: 0, ocio: 0 },
      closed: false,
    });
    const transactions: Transaction[] = [
      {
        type: "loan",
        loanId: "loan-1",
        lender: "Banco",
        destinationCategory: "necesidad",
        amountCents: 20000,
        transactionDate: "2026-12-02",
        localDate: "2026-12-02T10:00:00.000Z",
        serverDate: null,
      },
    ];
    setupFirestore({ month, transactions, movements: [] });

    const detail = await getMonthClosingDetail("u1", "2026-12");
    expect(detail!.initialSplit).toEqual({ necesidad: 0, ocio: 0, ahorro: 0 });
    expect(detail!.expenses).toEqual([]);
    expect(detail!.reconciliation.borrowed.totalAvailableCents).toBe(20000);
    expect(detail!.reconciliation.isBalanced).toBe(true);
  });

  it("excluye aportes directos de initialSplit incluso si traen distribution", async () => {
    const month = makeBaseMonth({
      totalIncomeCents: 0,
      directSavingsCents: 15000,
      ahorroContributedCents: 15000,
      capsCents: { necesidad: 0, ocio: 0 },
      spentCents: { necesidad: 0, ocio: 0 },
      incomeCount: 1,
      distributedIncomeCount: 0,
      closed: false,
    });
    const transactions: Transaction[] = [
      {
        type: "income",
        source: "Aporte directo",
        isDirectSavings: true,
        amountCents: 15000,
        distribution: { necesidad: 5000, ocio: 5000, ahorro: 5000 },
        transactionDate: "2026-12-03",
        localDate: "2026-12-03T10:00:00.000Z",
        serverDate: null,
      },
    ];
    setupFirestore({ month, transactions, movements: [] });

    const detail = await getMonthClosingDetail("u1", "2026-12");
    expect(detail!.initialSplit).toEqual({ necesidad: 0, ocio: 0, ahorro: 0 });
    expect(detail!.reconciliation.isBalanced).toBe(true);
  });

  it("devuelve initialSplit=null e invalid_initial_split si un ingreso repartido es inválido o corrupto", async () => {
    const badIncomes: unknown[] = [
      { type: "income", amountCents: 1000, distribution: undefined },
      { type: "income", amountCents: 1000, distribution: { necesidad: 500.5, ocio: 299.5, ahorro: 200 } },
      { type: "income", amountCents: 1000, distribution: { necesidad: -100, ocio: 600, ahorro: 500 } },
      { type: "income", amountCents: 1000, distribution: { necesidad: 500, ocio: 300, ahorro: 199 } },
      { type: "income", amountCents: 1000.5, distribution: { necesidad: 500, ocio: 300, ahorro: 200.5 } },
    ];

    for (const badTx of badIncomes) {
      setupFirestore({
        month: makeBaseMonth({ closed: false }),
        transactions: [badTx as Transaction],
        movements: [],
      });

      const detail = await getMonthClosingDetail("u1", "2026-12");
      expect(detail!.initialSplit).toBeNull();
      expect(detail!.reconciliation.isBalanced).toBe(false);
      expect(detail!.reconciliation.missingDataReasons).toContain(
        "invalid_initial_split",
      );
    }
  });

  it("propaga errores de lectura en month, transactions o movements sin inventar [] ni 0", async () => {
    // 1) Falla getDoc de month
    getDocMock.mockRejectedValueOnce(new Error("month-read-error"));
    getDocsMock.mockResolvedValue(makeDocs([]));
    await expect(getMonthClosingDetail("u1", "2026-12")).rejects.toThrow(
      "month-read-error",
    );

    // 2) Falla getDocs de transactions
    getDocMock.mockResolvedValueOnce({
      exists: () => true,
      data: () => makeBaseMonth({ closed: false }),
    });
    getDocsMock.mockImplementationOnce(async () => {
      throw new Error("tx-read-error");
    });
    getDocsMock.mockResolvedValueOnce(makeDocs([]));
    await expect(getMonthClosingDetail("u1", "2026-12")).rejects.toThrow(
      "tx-read-error",
    );

    // 3) Falla getDocs de movements
    getDocMock.mockResolvedValueOnce({
      exists: () => true,
      data: () => makeBaseMonth({ closed: false }),
    });
    getDocsMock.mockResolvedValueOnce(makeDocs([]));
    getDocsMock.mockImplementationOnce(async () => {
      throw new Error("movements-read-error");
    });
    await expect(getMonthClosingDetail("u1", "2026-12")).rejects.toThrow(
      "movements-read-error",
    );
  });

  it("no usa caché: dos llamadas seguidas para un mismo mes cerrado leen Firestore ambas veces", async () => {
    const closedMonth = makeBaseMonth({
      closed: true,
      remainder: {
        ocioToAhorroCents: 20000,
        necesidadToNextMonthCents: 30000,
        netDeficitCents: 0,
      },
    });
    setupFirestore({
      month: closedMonth,
      transactions: [
        {
          type: "income",
          source: "Sueldo",
          amountCents: 100000,
          distribution: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
          transactionDate: "2026-11-01",
          localDate: "2026-11-01T10:00:00.000Z",
          serverDate: null,
        },
      ],
      movements: [],
    });

    await getMonthClosingDetail("u1", "2026-11");
    await getMonthClosingDetail("u1", "2026-11");

    expect(getDocMock).toHaveBeenCalledTimes(2);
    expect(getDocsMock).toHaveBeenCalledTimes(4); // 2 x (transactions + movements)
  });

  it("rechaza userId vacío o monthId inválido sin consultar Firestore", async () => {
    await expect(getMonthClosingDetail("", "2026-11")).rejects.toThrow();
    await expect(getMonthClosingDetail("   ", "2026-11")).rejects.toThrow();
    await expect(getMonthClosingDetail("u1", "2026-13")).rejects.toThrow();
    await expect(getMonthClosingDetail("u1", "2026-00")).rejects.toThrow();
    await expect(getMonthClosingDetail("u1", "2026-1")).rejects.toThrow();
    await expect(getMonthClosingDetail("u1", "nov-2026")).rejects.toThrow();

    expect(getDocMock).not.toHaveBeenCalled();
    expect(getDocsMock).not.toHaveBeenCalled();
  });
});
