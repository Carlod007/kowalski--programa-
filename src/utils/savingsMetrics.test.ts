import { describe, it, expect } from "vitest";
import { Timestamp } from "firebase/firestore";
import {
  computeMonthSavingsMetrics,
  formatAhorroActualLabel,
  formatEnvelopeCapVsIncome,
  SAVINGS_DEFICIT_WARNING_COPY,
  SAVINGS_PARTIAL_DEFICIT_WARNING_COPY,
} from "./savingsMetrics";
import { getMonthlySavingsNet } from "./monthlySavings";
import type { Month } from "../types/month";
import type { Movement } from "../types/movement";
import type { ExpenseTransaction } from "../types/transaction";

function makeBaseMonth(overrides: Partial<Month> = {}): Month {
  return {
    totalIncomeCents: 100000,
    incomeCount: 1,
    distributedIncomeCount: 1,
    distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
    capsCents: { necesidad: 50000, ocio: 30000 },
    spentCents: { necesidad: 20000, ocio: 10000 },
    ahorroContributedCents: 20000,
    closed: false,
    createdAt: Timestamp.now(),
    ...overrides,
  };
}

function makeMovement(
  origin: "necesidad" | "ocio" | "ahorro",
  destination: "necesidad" | "ocio" | "ahorro",
  amountCents: number,
): Movement {
  return {
    userId: "u1",
    monthId: "2026-04",
    origin,
    destination,
    amountCents,
    transactionDate: "2026-04-10",
    serverDate: Timestamp.now(),
  };
}

function makeAhorroExpense(
  amountCents: number,
  subcategory: string,
  extra: Partial<ExpenseTransaction> = {},
): ExpenseTransaction {
  return {
    type: "expense",
    amountCents,
    category: "ahorro",
    subcategory,
    paymentMethod: "transferencia",
    description: subcategory,
    transactionDate: "2026-04-12",
    localDate: "2026-04-12T10:00:00.000Z",
    serverDate: Timestamp.now(),
    ...extra,
  };
}

describe("computeMonthSavingsMetrics", () => {
  it("mantiene exactamente los mismos numeros en Dashboard y Movements tras ida y vuelta Ahorro -> Necesidad -> Ahorro", () => {
    const movements: Movement[] = [
      makeMovement("ahorro", "necesidad", 5000),
      makeMovement("necesidad", "ahorro", 5000),
    ];

    // Con F3 moveSurplus: salir de ahorro decrementa ahorroContributedCents (-5000) y volver lo incrementa (+5000) => 20000
    const monthF3 = makeBaseMonth({
      ahorroContributedCents: 20000,
    });
    const metricsF3 = computeMonthSavingsMetrics({
      month: monthF3,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements,
      expenses: [],
    });

    expect(metricsF3.inflowsCents).toBe(25000); // 20000 reparto + 5000 transferencia hacia ahorro
    expect(metricsF3.outflowsCents).toBe(5000); // 5000 transferencia desde ahorro
    expect(metricsF3.netFlowCents).toBe(20000); // Neto intacto en S/ 200.00
    expect(metricsF3.untrackedCents).toBe(0);
    expect(metricsF3.effectiveSavingsRatePct).toBe("20.0");
    expect(getMonthlySavingsNet(monthF3, [], movements, 20000, true)).toBe(
      metricsF3.netFlowCents,
    );

    // Tambien en datos legacy donde moveSurplus no decrementaba ahorroContributedCents al salir de ahorro (quedaba en 25000)
    const monthLegacy = makeBaseMonth({
      ahorroContributedCents: 25000,
    });
    const metricsLegacy = computeMonthSavingsMetrics({
      month: monthLegacy,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements,
      expenses: [],
    });
    expect(metricsLegacy.netFlowCents).toBe(20000);
    expect(metricsLegacy.untrackedCents).toBe(0);
    expect(getMonthlySavingsNet(monthLegacy, [], movements, 20000, true)).toBe(
      metricsLegacy.netFlowCents,
    );
  });

  it("incluye ocioToAhorroCents en las entradas y flujo neto cuando el mes esta cerrado", () => {
    const closedMonth = makeBaseMonth({
      closed: true,
      remainder: {
        ocioToAhorroCents: 8000,
        necesidadToNextMonthCents: 30000,
        netDeficitCents: 0,
        closedAt: Timestamp.now(),
      },
    });

    const metrics = computeMonthSavingsMetrics({
      month: closedMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });

    expect(metrics.closingOcioToAhorroCents).toBe(8000);
    expect(metrics.inflowsCents).toBe(28000);
    expect(metrics.outflowsCents).toBe(0);
    expect(metrics.netFlowCents).toBe(28000);
    expect(metrics.effectiveSavingsRatePct).toBe("28.0");
  });

  it("calcula correctamente un mes con porcentajes mixtos y egresos de Ahorro (metas, fondos, deudas)", () => {
    // Ingreso 1: S/ 1,000 al 50/30/20 -> Ahorro S/ 200 (20000)
    // Ingreso 2: S/ 1,000 al 60/25/15 -> Ahorro S/ 150 (15000)
    // Aporte directo: S/ 100 (10000)
    const mixedMonth = makeBaseMonth({
      totalIncomeCents: 200000,
      directSavingsCents: 10000,
      incomeCount: 3,
      distributedIncomeCount: 2,
      distribution: { necesidad: 60, ocio: 25, ahorro: 15 },
      capsCents: { necesidad: 110000, ocio: 55000 },
      spentCents: { necesidad: 50000, ocio: 20000 },
      ahorroContributedCents: 45000,
    });

    const expenses: ExpenseTransaction[] = [
      makeAhorroExpense(5000, "Meta: Laptop", { goalId: "g1" }),
      makeAhorroExpense(3000, "Retiro de emergencia", { goalId: "g2" }),
      makeAhorroExpense(4000, "Pago préstamo", { loanPaymentId: "l1" }),
    ];

    const metrics = computeMonthSavingsMetrics({
      month: mixedMonth,
      initialSplitAhorroCents: 35000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses,
    });

    expect(metrics.inflowsCents).toBe(45000); // 35000 reparto real + 10000 directo
    expect(metrics.ahorroExpensesCents).toBe(12000);
    expect(metrics.outflowsCents).toBe(12000);
    expect(metrics.netFlowCents).toBe(33000);
    // Tasa efectiva excluye aporte directo: (33000 - 10000) / 200000 = 23000 / 200000 = 11.5%
    expect(metrics.effectiveSavingsRatePct).toBe("11.5");
  });

  it("activa el aviso ambar cuando hay ahorro neto positivo pero un sobre tiene deficit pendiente", () => {
    const deficitMonth = makeBaseMonth({
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 65000, ocio: 10000 }, // Necesidad en -15000
    });

    const metrics = computeMonthSavingsMetrics({
      month: deficitMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });

    expect(metrics.netFlowCents).toBe(20000);
    expect(metrics.hasEnvelopeDeficit).toBe(true);
    expect(metrics.envelopeDeficitWarning).toBe(SAVINGS_DEFICIT_WARNING_COPY);
  });

  it("descuenta remainder.coveredBySavingsCents en salidas y flujo neto del mes cerrado sin producir -0", () => {
    const closedDeficitMonth = makeBaseMonth({
      closed: true,
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 70000, ocio: 25000 }, // déficit neto = 15000
      remainder: {
        ocioToAhorroCents: 0,
        necesidadToNextMonthCents: 0,
        necesidadSweptToAhorroCents: 0,
        netDeficitCents: 15000,
        deficitResolution: "covered_by_savings",
        coveredBySavingsCents: 12000,
        uncoveredDeficitCents: 3000,
        closedAt: Timestamp.now(),
      },
    });

    const metrics = computeMonthSavingsMetrics({
      month: closedDeficitMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });

    expect(metrics.inflowsCents).toBe(20000);
    expect(metrics.outflowsCents).toBe(12000);
    expect(metrics.closingDeficitCoveredCents).toBe(12000);
    expect(metrics.netFlowCents).toBe(8000);
    expect(metrics.netWithoutDirectCents).toBe(8000);
    expect(metrics.effectiveSavingsRatePct).toBe("8.0");
    // Cobertura parcial: el aviso debe indicar que solo parte quedó sin cubrir
    expect(metrics.hasEnvelopeDeficit).toBe(true);
    expect(metrics.envelopeDeficitWarning).toBe(
      SAVINGS_PARTIAL_DEFICIT_WARNING_COPY,
    );
    expect(metrics.envelopeDeficitWarning).not.toBe(SAVINGS_DEFICIT_WARNING_COPY);
    expect(
      getMonthlySavingsNet(closedDeficitMonth, [], [], 20000, true),
    ).toBe(8000);

    // Cobertura total igual al aporte del mes: neto = 0 (nunca -0) y sin aviso contradictorio
    const zeroNetMonth = makeBaseMonth({
      closed: true,
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 80000, ocio: 20000 }, // déficit neto = 20000
      remainder: {
        ocioToAhorroCents: 0,
        necesidadToNextMonthCents: 0,
        netDeficitCents: 20000,
        deficitResolution: "covered_by_savings",
        coveredBySavingsCents: 20000,
        uncoveredDeficitCents: 0,
        closedAt: Timestamp.now(),
      },
    });
    const zeroMetrics = computeMonthSavingsMetrics({
      month: zeroNetMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });
    expect(Object.is(zeroMetrics.outflowsCents, -0)).toBe(false);
    expect(Object.is(zeroMetrics.netFlowCents, -0)).toBe(false);
    expect(zeroMetrics.closingDeficitCoveredCents).toBe(20000);
    expect(zeroMetrics.netFlowCents).toBe(0);
    expect(zeroMetrics.effectiveSavingsRatePct).toBe("0.0");
    expect(zeroMetrics.hasEnvelopeDeficit).toBe(false);
    expect(zeroMetrics.envelopeDeficitWarning).toBeNull();

    // Mes cerrado sin coveredBySavingsCents mantiene exactamente el mismo resultado
    const withoutCovered = makeBaseMonth({
      closed: true,
      remainder: {
        ocioToAhorroCents: 5000,
        necesidadToNextMonthCents: 10000,
        netDeficitCents: 0,
        closedAt: Timestamp.now(),
      },
    });
    const withoutCoveredMetrics = computeMonthSavingsMetrics({
      month: withoutCovered,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });
    expect(withoutCoveredMetrics.outflowsCents).toBe(0);
    expect(withoutCoveredMetrics.netFlowCents).toBe(25000);
    expect(withoutCoveredMetrics.effectiveSavingsRatePct).toBe("25.0");
  });

  it("evita -0 cuando coveredBySavingsCents llega como -0 y devuelve null si es invalido", () => {
    const negZeroMonth = makeBaseMonth({
      closed: true,
      ahorroContributedCents: 0,
      remainder: {
        ocioToAhorroCents: 0,
        netDeficitCents: 0,
        deficitResolution: "covered_by_savings",
        coveredBySavingsCents: -0,
        uncoveredDeficitCents: 0,
        closedAt: Timestamp.now(),
      },
    });
    const negZeroMetrics = computeMonthSavingsMetrics({
      month: negZeroMonth,
      initialSplitAhorroCents: 0,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });
    expect(Object.is(negZeroMetrics.outflowsCents, -0)).toBe(false);
    expect(Object.is(negZeroMetrics.netFlowCents, -0)).toBe(false);
    expect(Object.is(negZeroMetrics.netWithoutDirectCents, -0)).toBe(false);
    expect(negZeroMetrics.outflowsCents).toBe(0);
    expect(negZeroMetrics.netFlowCents).toBe(0);

    // Un valor no entero o negativo no se sustituye por 0
    const invalidMonth = makeBaseMonth({
      closed: true,
      ahorroContributedCents: 20000,
      remainder: {
        ocioToAhorroCents: 0,
        netDeficitCents: 1000,
        deficitResolution: "covered_by_savings",
        coveredBySavingsCents: 12.5,
        uncoveredDeficitCents: 987.5,
        closedAt: Timestamp.now(),
      },
    });
    const invalidMetrics = computeMonthSavingsMetrics({
      month: invalidMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });
    expect(invalidMetrics.outflowsCents).toBeNull();
    expect(invalidMetrics.netFlowCents).toBeNull();

    // Si el mes sigue abierto no descuenta coveredBySavingsCents
    const openMonth = makeBaseMonth({
      closed: false,
      remainder: {
        ocioToAhorroCents: 0,
        netDeficitCents: 5000,
        deficitResolution: "covered_by_savings",
        coveredBySavingsCents: 5000,
        uncoveredDeficitCents: 0,
        closedAt: Timestamp.now(),
      },
    });
    const openMetrics = computeMonthSavingsMetrics({
      month: openMonth,
      initialSplitAhorroCents: 20000,
      isInitialSplitDeterminable: true,
      movements: [],
      expenses: [],
    });
    expect(openMetrics.outflowsCents).toBe(0);
    expect(openMetrics.netFlowCents).toBe(20000);
  });
});

describe("formatAhorroActualLabel", () => {
  it("aclara cuando el aporte neto es negativo solo al excluir aportes directos", () => {
    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: true,
        netContributionCents: -6596,
        netFlowCents: 8404,
        directSavingsCents: 15000,
        ahorroActualPct: "-43.4",
      }),
    ).toBe("Negativo sin aportes directos");
  });

  it("mantiene Aporte neto negativo cuando el flujo total realmente es negativo o sin aporte directo", () => {
    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: true,
        netContributionCents: -15500,
        netFlowCents: -500,
        directSavingsCents: 15000,
        ahorroActualPct: "-10.0",
      }),
    ).toBe("Aporte neto negativo");

    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: true,
        netContributionCents: -3000,
        netFlowCents: -3000,
        directSavingsCents: 0,
        ahorroActualPct: "-5.0",
      }),
    ).toBe("Aporte neto negativo");
  });

  it("maneja estado no determinable, porcentaje positivo y null", () => {
    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: false,
        netContributionCents: 0,
        netFlowCents: null,
        directSavingsCents: 0,
        ahorroActualPct: null,
      }),
    ).toBe("No determinable");

    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: true,
        netContributionCents: 20000,
        netFlowCents: 20000,
        directSavingsCents: 0,
        ahorroActualPct: "20.0",
      }),
    ).toBe("20.0%");

    expect(
      formatAhorroActualLabel({
        isAhorroActualDeterminable: true,
        netContributionCents: 0,
        netFlowCents: 0,
        directSavingsCents: 0,
        ahorroActualPct: null,
      }),
    ).toBe("—");
  });
});

describe("formatEnvelopeCapVsIncome", () => {
  it("muestra nota explicativa cuando el tope propio supera los ingresos repartidos", () => {
    expect(formatEnvelopeCapVsIncome(17238, 15201)).toEqual({
      value: "113.4%",
      note: "Incluye traslados o heredado",
    });
  });

  it("omite la nota cuando el tope propio no supera los ingresos repartidos", () => {
    expect(formatEnvelopeCapVsIncome(10000, 10000)).toEqual({
      value: "100.0%",
      note: null,
    });
    expect(formatEnvelopeCapVsIncome(5000, 10000)).toEqual({
      value: "50.0%",
      note: null,
    });
  });

  it("no muestra 0.0% cuando no hay ingresos repartidos pero sí existe tope propio", () => {
    expect(formatEnvelopeCapVsIncome(12000, 0)).toEqual({
      value: "Sin ingresos repartidos",
      note: "Incluye traslados o heredado",
    });
    expect(formatEnvelopeCapVsIncome(0, 0)).toEqual({
      value: "0.0%",
      note: null,
    });
  });
});
