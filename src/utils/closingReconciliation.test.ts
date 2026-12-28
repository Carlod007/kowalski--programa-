import { describe, expect, it } from "vitest";
import { computeClosingReconciliation } from "./closingReconciliation";
import type { Month } from "@/types/month";
import type { Movement } from "@/types/movement";
import type { ExpenseTransaction } from "@/types/transaction";

function makeMonth(overrides: Partial<Month> = {}): Month {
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

function makeTransfer(
  origin: "necesidad" | "ocio" | "ahorro",
  destination: "necesidad" | "ocio" | "ahorro",
  amountCents: number,
): Movement {
  return {
    userId: "u1",
    monthId: "2026-11",
    origin,
    destination,
    amountCents,
    transactionDate: "2026-11-15",
    serverDate: null,
  };
}

function makeAdjustment(
  category: "necesidad" | "ocio" | "ahorro",
  deltaCents: number,
  referenceMonthId = "2026-10",
): Movement {
  return {
    userId: "u1",
    monthId: "2026-11",
    kind: "closed_month_adjustment",
    referenceMonthId,
    category,
    deltaCents,
    origin: category,
    destination: category,
    amountCents: Math.abs(deltaCents),
    transactionDate: "2026-11-05",
    serverDate: null,
  };
}

function makeAhorroExpense(amountCents: number): ExpenseTransaction {
  return {
    type: "expense",
    category: "ahorro",
    subcategory: "Meta",
    paymentMethod: "Efectivo",
    amountCents,
    transactionDate: "2026-11-20",
    localDate: "2026-11-20T12:00:00.000Z",
    serverDate: null,
  };
}

describe("computeClosingReconciliation", () => {
  it("cuadra al centavo el caso real 2026-11 (reparto 148.93 / 89.35 / 59.59)", () => {
    const month = makeMonth({
      totalIncomeCents: 29787,
      directSavingsCents: 5000,
      capsCents: { necesidad: 15540, ocio: 13025 }, // 14893+647 y 8935+4090
      spentCents: { necesidad: 15540, ocio: 11106 },
      ahorroContributedCents: 6222, // F3: 5959 + 5000 - 4737 = 6222
      incomeCount: 2,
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
    const movements: Movement[] = [
      makeTransfer("ahorro", "necesidad", 647),
      makeTransfer("ahorro", "ocio", 4090),
    ];

    const result = computeClosingReconciliation({
      month,
      initialSplit: { necesidad: 14893, ocio: 8935, ahorro: 5959 },
      movements,
      expenses: [],
    });

    expect(result.isProjection).toBe(false);
    expect(result.availableOwn.totalCents).toBe(34787); // 29787 + 5000
    expect(result.allocatedOwn.ownedSpentNecesidadCents).toBe(15540);
    expect(result.allocatedOwn.ownedSpentOcioCents).toBe(11106);
    expect(result.allocatedOwn.ahorroExpensesCents).toBe(0);
    expect(result.allocatedOwn.necesidadToNextMonthCents).toBe(0);
    expect(result.allocatedOwn.ocioToNextMonthCents).toBe(0);
    expect(result.allocatedOwn.carriedForwardDeficitCents).toBe(0);
    expect(result.allocatedOwn.uncoveredDeficitCents).toBe(0);
    expect(result.allocatedOwn.netSavingsCents).toBe(8141); // 5959 + 5000 - 4737 + 1919
    expect(result.allocatedOwn.totalCents).toBe(34787);
    expect(result.differenceCents).toBe(0);
    expect(result.isBalanced).toBe(true);
    expect(result.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(result.savingsBreakdown).toMatchObject({
      initialSplitAhorroCents: 5959,
      directSavingsCents: 5000,
      movedToAhorroCents: 0,
      movedOutOfAhorroCents: 4737,
      ocioToAhorroCents: 1919,
      necesidadSweptToAhorroCents: 0,
      coveredBySavingsCents: 0,
      untrackedSavingsCents: 0,
      netSavingsCents: 8141,
    });
    expect(result.transfers).toMatchObject({
      fromAhorroToNecesidadCents: 647,
      fromAhorroToOcioCents: 4090,
      fromAhorroTotalCents: 4737,
    });
    expect(Object.is(result.differenceCents, -0)).toBe(false);
    expect(result.missingDataReasons).toEqual([]);
  });

  it("proyecta meses abiertos respetando todas las combinaciones de closingPolicy y cuadra a 0", () => {
    const openMonth = makeMonth({
      closed: false,
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 20000, ocio: 10000 }, // sobrantes: Nec 30000, Ocio 20000
    });
    const split = { necesidad: 50000, ocio: 30000, ahorro: 20000 };

    const cases = [
      {
        policy: undefined,
        expected: { necNext: 30000, necSweep: 0, ocioNext: 0, ocioSweep: 20000, netSavings: 40000 },
      },
      {
        policy: { necesidadSurplus: "sweep_to_savings" as const, ocioSurplus: "sweep_to_savings" as const },
        expected: { necNext: 0, necSweep: 30000, ocioNext: 0, ocioSweep: 20000, netSavings: 70000 },
      },
      {
        policy: {
          necesidadSurplus: "rollover_capped" as const,
          necesidadRolloverCapCents: 12000,
          ocioSurplus: "sweep_to_savings" as const,
        },
        expected: { necNext: 12000, necSweep: 18000, ocioNext: 0, ocioSweep: 20000, netSavings: 58000 },
      },
      {
        policy: { necesidadSurplus: "rollover_all" as const, ocioSurplus: "rollover_all" as const },
        expected: { necNext: 30000, necSweep: 0, ocioNext: 20000, ocioSweep: 0, netSavings: 20000 },
      },
      {
        policy: {
          necesidadSurplus: "rollover_capped" as const,
          necesidadRolloverCapCents: 10000,
          ocioSurplus: "rollover_all" as const,
        },
        expected: { necNext: 10000, necSweep: 20000, ocioNext: 20000, ocioSweep: 0, netSavings: 40000 },
      },
    ];

    for (const c of cases) {
      const res = computeClosingReconciliation({
        month: openMonth,
        initialSplit: split,
        movements: [],
        expenses: [],
        closingPolicy: c.policy,
      });
      expect(res.isProjection).toBe(true);
      expect(res.allocatedOwn.necesidadToNextMonthCents).toBe(c.expected.necNext);
      expect(res.savingsBreakdown.necesidadSweptToAhorroCents).toBe(c.expected.necSweep);
      expect(res.allocatedOwn.ocioToNextMonthCents).toBe(c.expected.ocioNext);
      expect(res.savingsBreakdown.ocioToAhorroCents).toBe(c.expected.ocioSweep);
      expect(res.allocatedOwn.netSavingsCents).toBe(c.expected.netSavings);
      expect(res.availableOwn.totalCents).toBe(100000);
      expect(res.allocatedOwn.totalCents).toBe(100000);
      expect(res.differenceCents).toBe(0);
      expect(res.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
      expect(res.savingsBreakdown.untrackedSavingsCents).toBe(0);
      expect(res.isBalanced).toBe(true);
    }
  });

  it("mantiene déficit arrastrado y déficit sin cubrir mutuamente excluyentes (nunca resta dos veces)", () => {
    const baseDeficit = {
      totalIncomeCents: 10000,
      distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
      capsCents: { necesidad: 5000, ocio: 3000 },
      spentCents: { necesidad: 15000, ocio: 3000 }, // déficit neto = 10000
      ahorroContributedCents: 2000,
    };
    const split = { necesidad: 5000, ocio: 3000, ahorro: 2000 };

    // 1) carried_forward (incluso si llegara un uncoveredDeficitCents espurio en remainder)
    const carried = computeClosingReconciliation({
      month: makeMonth({
        ...baseDeficit,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "carried_forward",
          uncoveredDeficitCents: 10000, // espurio: debe ignorarse
        },
      }),
      initialSplit: split,
      movements: [],
      expenses: [],
    });
    expect(carried.allocatedOwn.carriedForwardDeficitCents).toBe(10000);
    expect(carried.allocatedOwn.uncoveredDeficitCents).toBe(0);
    expect(carried.savingsBreakdown.coveredBySavingsCents).toBe(0);
    expect(carried.allocatedOwn.netSavingsCents).toBe(2000);
    expect(carried.allocatedOwn.totalCents).toBe(10000);
    expect(carried.differenceCents).toBe(0);
    expect(carried.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(carried.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(carried.isBalanced).toBe(true);

    // 2) covered_by_savings total
    const coveredFull = computeClosingReconciliation({
      month: makeMonth({
        ...baseDeficit,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "covered_by_savings",
          coveredBySavingsCents: 10000,
          uncoveredDeficitCents: 0,
        },
      }),
      initialSplit: split,
      movements: [],
      expenses: [],
    });
    expect(coveredFull.allocatedOwn.carriedForwardDeficitCents).toBe(0);
    expect(coveredFull.allocatedOwn.uncoveredDeficitCents).toBe(0);
    expect(coveredFull.savingsBreakdown.coveredBySavingsCents).toBe(10000);
    expect(coveredFull.allocatedOwn.netSavingsCents).toBe(-8000); // 2000 - 10000
    expect(coveredFull.allocatedOwn.totalCents).toBe(10000);
    expect(coveredFull.differenceCents).toBe(0);
    expect(coveredFull.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(coveredFull.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(coveredFull.isBalanced).toBe(true);

    // 3) covered_by_savings parcial (6000 cubierto, 4000 sin cubrir)
    const coveredPartial = computeClosingReconciliation({
      month: makeMonth({
        ...baseDeficit,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "covered_by_savings",
          coveredBySavingsCents: 6000,
          uncoveredDeficitCents: 4000,
        },
      }),
      initialSplit: split,
      movements: [],
      expenses: [],
    });
    expect(coveredPartial.allocatedOwn.carriedForwardDeficitCents).toBe(0);
    expect(coveredPartial.allocatedOwn.uncoveredDeficitCents).toBe(4000);
    expect(coveredPartial.savingsBreakdown.coveredBySavingsCents).toBe(6000);
    expect(coveredPartial.allocatedOwn.netSavingsCents).toBe(-4000); // 2000 - 6000
    expect(coveredPartial.allocatedOwn.totalCents).toBe(10000);
    expect(coveredPartial.differenceCents).toBe(0);
    expect(coveredPartial.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(coveredPartial.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(coveredPartial.isBalanced).toBe(true);

    // 4) none (cierre automático tras vencer la gracia)
    const autoNone = computeClosingReconciliation({
      month: makeMonth({
        ...baseDeficit,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "none",
        },
      }),
      initialSplit: split,
      movements: [],
      expenses: [],
    });
    expect(autoNone.allocatedOwn.carriedForwardDeficitCents).toBe(0);
    expect(autoNone.allocatedOwn.uncoveredDeficitCents).toBe(10000);
    expect(autoNone.savingsBreakdown.coveredBySavingsCents).toBe(0);
    expect(autoNone.allocatedOwn.netSavingsCents).toBe(2000);
    expect(autoNone.allocatedOwn.totalCents).toBe(10000);
    expect(autoNone.differenceCents).toBe(0);
    expect(autoNone.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(autoNone.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(autoNone.isBalanced).toBe(true);
  });

  it("no fuerza el cuadre: expone differenceCents cuando los datos no coinciden", () => {
    // Caso 1: initialSplit no suma totalIncomeCents
    const badSplit = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        capsCents: { necesidad: 50000, ocio: 30000 },
        spentCents: { necesidad: 20000, ocio: 10000 },
        remainder: {
          ocioToAhorroCents: 20000,
          necesidadToNextMonthCents: 30000,
          netDeficitCents: 0,
        },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 19000 }, // falta 1000
      movements: [],
      expenses: [],
    });
    expect(badSplit.availableOwn.totalCents).toBe(100000);
    expect(badSplit.allocatedOwn.totalCents).toBe(99000);
    expect(badSplit.savingsBreakdown.untrackedSavingsCents).toBe(1000);
    expect(badSplit.differenceCents).toBe(1000);
    expect(badSplit.isBalanced).toBe(false);

    // Caso 2: inheritedNecesidadCents ausente cuando capsCents sí incluye dinero heredado
    const missingInherited = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        capsCents: { necesidad: 55000, ocio: 30000 }, // +5000 heredados sin campo
        spentCents: { necesidad: 20000, ocio: 10000 },
        remainder: {
          ocioToAhorroCents: 20000,
          necesidadToNextMonthCents: 35000,
          netDeficitCents: 0,
        },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [],
      expenses: [],
    });
    expect(missingInherited.availableOwn.inheritedNecesidadCents).toBe(0);
    expect(missingInherited.envelopeGaps.necesidadCents).toBe(5000);
    expect(missingInherited.differenceCents).toBe(-5000);
    expect(missingInherited.isBalanced).toBe(false);

    // Caso 3: coveredBySavingsCents + uncoveredDeficitCents !== netDeficitCents
    const mismatchDeficit = computeClosingReconciliation({
      month: makeMonth({
        totalIncomeCents: 10000,
        capsCents: { necesidad: 5000, ocio: 3000 },
        spentCents: { necesidad: 15000, ocio: 3000 },
        ahorroContributedCents: 2000,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "covered_by_savings",
          coveredBySavingsCents: 4000,
          uncoveredDeficitCents: 5000, // falta 1000
        },
      }),
      initialSplit: { necesidad: 5000, ocio: 3000, ahorro: 2000 },
      movements: [],
      expenses: [],
    });
    expect(mismatchDeficit.differenceCents).toBe(-1000);
    expect(mismatchDeficit.isBalanced).toBe(false);
  });

  it("reconcilia por separado heredado, carriedDeficit, préstamos, egresos de ahorro y closed_month_adjustment", () => {
    const month = makeMonth({
      totalIncomeCents: 100000,
      inheritedNecesidadCents: 10000,
      inheritedOcioCents: 5000,
      carriedDeficitCents: 3000,
      capsCents: { necesidad: 85000, ocio: 45000 }, // nec: 50000+10000+5000(adj)+20000(loan)=85000; ocio: 30000+5000+10000(loan)=45000
      spentCents: { necesidad: 40000, ocio: 20000 }, // nec propio: 30000, loan: 10000; ocio propio: 16000, loan: 4000
      borrowedCapsCents: { necesidad: 20000, ocio: 10000 },
      loanFundedSpentCents: { necesidad: 10000, ocio: 4000 },
      ahorroContributedCents: 18000, // F3: 20000 - 2000 (closed_month_adjustment en Ahorro)
      closed: true,
      remainder: {
        ocioToAhorroCents: 19000, // ocio propio: 35000 - 16000 = 19000
        ocioToNextMonthCents: 0,
        necesidadToNextMonthCents: 32000, // nec propio: 65000 - 30000 - 3000(carried) = 32000
        necesidadSweptToAhorroCents: 0,
        netDeficitCents: 0,
        borrowedNecesidadCents: 10000,
        borrowedOcioCents: 6000,
        deficitResolution: "none",
      },
    });

    const movements: Movement[] = [
      makeAdjustment("necesidad", 5000),
      makeAdjustment("ahorro", -2000),
      makeTransfer("necesidad", "ocio", 1000),
      makeTransfer("ocio", "necesidad", 1000),
    ];

    const res = computeClosingReconciliation({
      month,
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements,
      expenses: [makeAhorroExpense(7000)],
    });

    // Propio: 100000 + 15000 - 3000 + 3000(adj: +5000-2000) = 115000
    expect(res.availableOwn.totalCents).toBe(115000);
    // Salidas: 30000 + 16000 + 7000 + 32000 + (20000 - 2000 + 19000 - 7000 = 30000) = 115000
    expect(res.allocatedOwn.netSavingsCents).toBe(30000);
    expect(res.allocatedOwn.totalCents).toBe(115000);
    expect(res.differenceCents).toBe(0);
    expect(res.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(res.isBalanced).toBe(true);
    expect(res.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(res.transfers).toMatchObject({
      necesidadToOcioCents: 1000,
      ocioToNecesidadCents: 1000,
    });
    expect(res.closedAdjustments).toEqual({
      necesidadCents: 5000,
      ocioCents: 0,
      ahorroCents: -2000,
      totalCents: 3000,
    });

    // Prestado (bloque separado): 30000 = 14000 + 16000
    expect(res.borrowed).toEqual({
      hasActivity: true,
      capsNecesidadCents: 20000,
      capsOcioCents: 10000,
      totalAvailableCents: 30000,
      spentNecesidadCents: 10000,
      spentOcioCents: 4000,
      remainingNecesidadCents: 10000,
      remainingOcioCents: 6000,
      totalRemainingCents: 16000,
      totalAllocatedCents: 30000,
      differenceCents: 0,
      isBalanced: true,
    });
  });

  it("devuelve null (nunca 0 ni valores deducidos) cuando faltan datos o en meses legacy", () => {
    // 1) Mes cerrado sin remainder
    const noRemainder = computeClosingReconciliation({
      month: makeMonth({ closed: true, remainder: undefined }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [],
      expenses: [],
    });
    expect(noRemainder.missingDataReasons).toContain("closed_without_remainder");
    expect(noRemainder.allocatedOwn.necesidadToNextMonthCents).toBeNull();
    expect(noRemainder.allocatedOwn.netSavingsCents).toBeNull();
    expect(noRemainder.allocatedOwn.totalCents).toBeNull();
    expect(noRemainder.differenceCents).toBeNull();
    expect(noRemainder.isBalanced).toBe(false);

    // 2) Mes cerrado con remainder mínimo legacy ({ ocioToAhorroCents })
    const minimalLegacy = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        remainder: { ocioToAhorroCents: 20000 },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [],
      expenses: [],
    });
    expect(minimalLegacy.missingDataReasons).toContain("incomplete_remainder");
    expect(minimalLegacy.savingsBreakdown.ocioToAhorroCents).toBe(20000);
    expect(minimalLegacy.allocatedOwn.necesidadToNextMonthCents).toBeNull();
    expect(minimalLegacy.netDeficitCents).toBeNull();
    expect(minimalLegacy.differenceCents).toBeNull();
    expect(minimalLegacy.isBalanced).toBe(false);

    // 3) covered_by_savings sin uncoveredDeficitCents: NO se deduce por resta
    const missingUncovered = computeClosingReconciliation({
      month: makeMonth({
        totalIncomeCents: 10000,
        capsCents: { necesidad: 5000, ocio: 3000 },
        spentCents: { necesidad: 15000, ocio: 3000 },
        ahorroContributedCents: 2000,
        closed: true,
        remainder: {
          ocioToAhorroCents: 0,
          necesidadToNextMonthCents: 0,
          netDeficitCents: 10000,
          deficitResolution: "covered_by_savings",
          coveredBySavingsCents: 6000,
        },
      }),
      initialSplit: { necesidad: 5000, ocio: 3000, ahorro: 2000 },
      movements: [],
      expenses: [],
    });
    expect(missingUncovered.allocatedOwn.uncoveredDeficitCents).toBeNull();
    expect(missingUncovered.allocatedOwn.totalCents).toBeNull();
    expect(missingUncovered.differenceCents).toBeNull();
    expect(missingUncovered.isBalanced).toBe(false);

    // 4) initialSplit, movements o expenses null
    const missingInputs = computeClosingReconciliation({
      month: makeMonth({ closed: false }),
      initialSplit: null,
      movements: null,
      expenses: null,
    });
    expect(missingInputs.missingDataReasons).toEqual(
      expect.arrayContaining([
        "invalid_initial_split",
        "missing_movements",
        "missing_expenses",
      ]),
    );
    expect(missingInputs.availableOwn.totalCents).toBeNull();
    expect(missingInputs.allocatedOwn.totalCents).toBeNull();
    expect(missingInputs.differenceCents).toBeNull();
    expect(missingInputs.isBalanced).toBe(false);

    // 5) Monto inválido (-0 normalizado, decimal rechazado)
    const badDecimal = computeClosingReconciliation({
      month: makeMonth({
        closed: false,
        totalIncomeCents: 100.5,
      }),
      initialSplit: { necesidad: -0, ocio: 0, ahorro: 0 },
      movements: [],
      expenses: [],
    });
    expect(badDecimal.missingDataReasons).toContain("invalid_month_amounts");
    expect(Object.is(badDecimal.initialSplit?.necesidad, -0)).toBe(false);
    expect(badDecimal.differenceCents).toBeNull();
  });

  it("exige envelopeGaps en 0 incluso si dos brechas se compensan y dejan differenceCents en 0", () => {
    const res = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        capsCents: { necesidad: 55000, ocio: 25000 }, // +5000 en Nec, -5000 en Ocio => suma igual a 80000
        spentCents: { necesidad: 20000, ocio: 10000 },
        ahorroContributedCents: 20000,
        remainder: {
          ocioToAhorroCents: 15000,
          necesidadToNextMonthCents: 35000,
          netDeficitCents: 0,
        },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [],
      expenses: [],
    });

    expect(res.differenceCents).toBe(0);
    expect(res.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(res.envelopeGaps).toEqual({ necesidadCents: 5000, ocioCents: -5000 });
    expect(res.isBalanced).toBe(false);
  });

  it("devuelve invalid_movements ante combinaciones origen/destino no reconocidas", () => {
    const invalidMovements: Movement[] = [
      makeTransfer("ahorro", "ahorro", 1000),
      makeTransfer("necesidad", "necesidad", 500),
      {
        ...makeTransfer("necesidad", "ahorro", 1000),
        origin: "otro" as Movement["origin"],
      },
    ];

    for (const movement of invalidMovements) {
      const res = computeClosingReconciliation({
        month: makeMonth({ closed: false }),
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [movement],
        expenses: [],
      });
      expect(res.missingDataReasons).toContain("invalid_movements");
      expect(res.transfers).toBeNull();
      expect(res.closedAdjustments).toBeNull();
      expect(res.isBalanced).toBe(false);
    }
  });

  it("cuadra traslados Necesidad↔Ocio de montos distintos sin brechas ni impacto en Ahorro", () => {
    // Net: Nec -2000 (50000 - 3000 + 1000 = 48000), Ocio +2000 (30000 + 3000 - 1000 = 32000)
    const res = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        capsCents: { necesidad: 48000, ocio: 32000 },
        spentCents: { necesidad: 20000, ocio: 10000 },
        ahorroContributedCents: 20000,
        remainder: {
          ocioToAhorroCents: 22000,
          necesidadToNextMonthCents: 28000,
          netDeficitCents: 0,
        },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [
        makeTransfer("necesidad", "ocio", 3000),
        makeTransfer("ocio", "necesidad", 1000),
      ],
      expenses: [],
    });

    expect(res.transfers).toMatchObject({
      necesidadToOcioCents: 3000,
      ocioToNecesidadCents: 1000,
      toAhorroTotalCents: 0,
      fromAhorroTotalCents: 0,
    });
    expect(res.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(res.savingsBreakdown.untrackedSavingsCents).toBe(0);
    expect(res.allocatedOwn.netSavingsCents).toBe(42000); // 20000 + 22000
    expect(res.differenceCents).toBe(0);
    expect(res.isBalanced).toBe(true);
  });

  it("cuadra traslados Necesidad→Ahorro y Ocio→Ahorro con envelopeGaps y untracked en 0", () => {
    // Nec: 50000 - 4000 = 46000; Ocio: 30000 - 2500 = 27500; Ahorro contribuido: 20000 + 4000 + 2500 = 26500
    const res = computeClosingReconciliation({
      month: makeMonth({
        closed: true,
        capsCents: { necesidad: 46000, ocio: 27500 },
        spentCents: { necesidad: 20000, ocio: 10000 },
        ahorroContributedCents: 26500,
        remainder: {
          ocioToAhorroCents: 17500,
          necesidadToNextMonthCents: 26000,
          netDeficitCents: 0,
        },
      }),
      initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
      movements: [
        makeTransfer("necesidad", "ahorro", 4000),
        makeTransfer("ocio", "ahorro", 2500),
      ],
      expenses: [],
    });

    expect(res.transfers).toMatchObject({
      toAhorroFromNecesidadCents: 4000,
      toAhorroFromOcioCents: 2500,
      toAhorroTotalCents: 6500,
      fromAhorroTotalCents: 0,
    });
    expect(res.savingsBreakdown).toMatchObject({
      movedToAhorroCents: 6500,
      movedOutOfAhorroCents: 0,
      untrackedSavingsCents: 0,
      netSavingsCents: 44000, // 20000 + 6500 + 17500
    });
    expect(res.envelopeGaps).toEqual({ necesidadCents: 0, ocioCents: 0 });
    expect(res.availableOwn.totalCents).toBe(100000);
    expect(res.allocatedOwn.totalCents).toBe(100000);
    expect(res.differenceCents).toBe(0);
    expect(res.isBalanced).toBe(true);
  });
});
