import { describe, expect, it } from "vitest";
import {
  MAX_ANNUAL_RATE_BPS,
  MAX_REVOLVING_INSTALLMENTS,
  buildRevolvingInstallmentPlan,
  estimateNextCycleInterest,
  formatAnnualRateBps,
  isValidAnnualRateBps,
  isValidIsoCalendarDate,
  percentToAnnualRateBps,
  teaBpsToMonthlyRate,
  type RevolvingInstallmentPlan,
} from "./creditCardRevolving";

function assertNoNegativeZero(value: number): void {
  expect(Object.is(value, -0)).toBe(false);
}

function assertValidInstallmentInvariants(
  plan: RevolvingInstallmentPlan,
  expectedPrincipalCents: number,
): void {
  expect(plan.installments.length).toBe(plan.installmentCount);
  expect(plan.installmentCount).toBeGreaterThanOrEqual(1);
  expect(plan.installmentCount).toBeLessThanOrEqual(MAX_REVOLVING_INSTALLMENTS);

  assertNoNegativeZero(plan.principalCents);
  assertNoNegativeZero(plan.totalInterestCents);
  assertNoNegativeZero(plan.totalPaymentCents);
  assertNoNegativeZero(plan.estimatedMonthlyPaymentCents);
  assertNoNegativeZero(plan.annualRateBps);
  assertNoNegativeZero(plan.monthlyRate);

  let independentPrincipalSum = 0;
  let independentInterestSum = 0;
  let independentTotalSum = 0;

  plan.installments.forEach((item, index) => {
    expect(item.number).toBe(index + 1);
    expect(Number.isInteger(item.startingBalanceCents)).toBe(true);
    expect(Number.isInteger(item.principalCents)).toBe(true);
    expect(Number.isInteger(item.interestCents)).toBe(true);
    expect(Number.isInteger(item.totalCents)).toBe(true);
    expect(Number.isInteger(item.endingBalanceCents)).toBe(true);

    assertNoNegativeZero(item.startingBalanceCents);
    assertNoNegativeZero(item.principalCents);
    assertNoNegativeZero(item.interestCents);
    assertNoNegativeZero(item.totalCents);
    assertNoNegativeZero(item.endingBalanceCents);

    expect(item.startingBalanceCents).toBeGreaterThan(0);
    expect(item.principalCents).toBeGreaterThan(0);
    expect(item.interestCents).toBeGreaterThanOrEqual(0);
    expect(item.totalCents).toBeGreaterThan(0);
    expect(item.endingBalanceCents).toBeGreaterThanOrEqual(0);

    // Cada fila cuadra individualmente sin amortización negativa
    expect(item.principalCents + item.interestCents).toBe(item.totalCents);
    expect(item.endingBalanceCents).toBe(
      item.startingBalanceCents - item.principalCents,
    );

    if (index === 0) {
      expect(item.startingBalanceCents).toBe(expectedPrincipalCents);
    } else {
      expect(item.startingBalanceCents).toBe(
        plan.installments[index - 1].endingBalanceCents,
      );
    }

    independentPrincipalSum += item.principalCents;
    independentInterestSum += item.interestCents;
    independentTotalSum += item.totalCents;
  });

  // Sumas calculadas de forma independiente
  expect(independentPrincipalSum).toBe(expectedPrincipalCents);
  expect(plan.principalCents).toBe(expectedPrincipalCents);
  expect(plan.totalInterestCents).toBe(independentInterestSum);
  expect(plan.totalPaymentCents).toBe(independentTotalSum);
  expect(independentTotalSum).toBe(
    expectedPrincipalCents + independentInterestSum,
  );
  expect(plan.estimatedMonthlyPaymentCents).toBe(
    plan.installments[0].totalCents,
  );
  expect(plan.installments[plan.installments.length - 1].endingBalanceCents).toBe(
    0,
  );
}

describe("creditCardRevolving — TEA, TEM y formato", () => {
  it("valida puntos básicos enteros dentro de 0..50000 y rechaza decimales, NaN, fuera de rango y -0", () => {
    expect(isValidAnnualRateBps(0)).toBe(true);
    expect(isValidAnnualRateBps(5550)).toBe(true);
    expect(isValidAnnualRateBps(MAX_ANNUAL_RATE_BPS)).toBe(true);

    expect(isValidAnnualRateBps(-0)).toBe(false);
    expect(isValidAnnualRateBps(-1)).toBe(false);
    expect(isValidAnnualRateBps(MAX_ANNUAL_RATE_BPS + 1)).toBe(false);
    expect(isValidAnnualRateBps(55.5)).toBe(false);
    expect(isValidAnnualRateBps(Number.NaN)).toBe(false);
    expect(isValidAnnualRateBps(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidAnnualRateBps("6000")).toBe(false);
    expect(isValidAnnualRateBps(null)).toBe(false);
    expect(isValidAnnualRateBps(undefined)).toBe(false);
  });

  it("convierte porcentaje anual a bps enteros sin -0 y formatea limpio", () => {
    expect(percentToAnnualRateBps(0)).toBe(0);
    assertNoNegativeZero(percentToAnnualRateBps(0)!);
    expect(percentToAnnualRateBps(55.5)).toBe(5550);
    expect(percentToAnnualRateBps(55.25)).toBe(5525);
    expect(percentToAnnualRateBps(19.99)).toBe(1999);
    expect(percentToAnnualRateBps(500)).toBe(50000);

    expect(percentToAnnualRateBps(-0)).toBeNull();
    expect(percentToAnnualRateBps(-0.01)).toBeNull();
    expect(percentToAnnualRateBps(500.01)).toBeNull();
    expect(percentToAnnualRateBps(Number.NaN)).toBeNull();
    expect(percentToAnnualRateBps(Number.POSITIVE_INFINITY)).toBeNull();

    expect(formatAnnualRateBps(6000)).toBe("60%");
    expect(formatAnnualRateBps(5550)).toBe("55.5%");
    expect(formatAnnualRateBps(5525)).toBe("55.25%");
    expect(formatAnnualRateBps(505)).toBe("5.05%");
    expect(formatAnnualRateBps(0)).toBe("0%");
    expect(formatAnnualRateBps(null)).toBe("No disponible");
    expect(formatAnnualRateBps(undefined)).toBe("No disponible");
    expect(formatAnnualRateBps(-100)).toBe("No disponible");
    expect(formatAnnualRateBps(-0)).toBe("No disponible");
    expect(formatAnnualRateBps(50001)).toBe("No disponible");
  });

  it("convierte TEA a TEM con fórmula efectiva SBS ((1 + TEA)^(1/12) - 1), nunca TEA / 12", () => {
    expect(teaBpsToMonthlyRate(0)).toBe(0);
    assertNoNegativeZero(teaBpsToMonthlyRate(0)!);

    // TEA 60% -> (1.60)^(1/12) - 1 ≈ 0.03994440814975736 (distinto de 0.60/12 = 0.05)
    const tem60 = teaBpsToMonthlyRate(6000)!;
    expect(tem60).toBeCloseTo(Math.pow(1.6, 1 / 12) - 1, 12);
    expect(Math.pow(1 + tem60, 12) - 1).toBeCloseTo(0.6, 12);
    expect(tem60).not.toBeCloseTo(0.6 / 12, 3);

    // TEA 100% -> (2.00)^(1/12) - 1 ≈ 0.05946309435929531 (distinto de 1.00/12 ≈ 0.08333)
    const tem100 = teaBpsToMonthlyRate(10000)!;
    expect(tem100).toBeCloseTo(Math.pow(2, 1 / 12) - 1, 12);
    expect(Math.pow(1 + tem100, 12) - 1).toBeCloseTo(1.0, 12);
    expect(tem100).not.toBeCloseTo(1.0 / 12, 2);

    // Rechazos
    expect(teaBpsToMonthlyRate(-0)).toBeNull();
    expect(teaBpsToMonthlyRate(-1)).toBeNull();
    expect(teaBpsToMonthlyRate(50001)).toBeNull();
    expect(teaBpsToMonthlyRate(55.5)).toBeNull();
    expect(teaBpsToMonthlyRate(Number.NaN)).toBeNull();
  });
});

describe("estimateNextCycleInterest", () => {
  it("devuelve null cuando falta TEA o es inválida (nunca inventa 0)", () => {
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 100000,
        annualRateBps: null,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 100000,
        annualRateBps: undefined,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 100000,
        annualRateBps: -100,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 100000,
        annualRateBps: 60000,
      }),
    ).toBeNull();
  });

  it("con activeStatement pagado totalmente reporta basis 'paid_in_full' e interés 0", () => {
    const exactPaid = estimateNextCycleInterest({
      currentDebtCents: 45000, // compras nuevas del ciclo aún no facturadas
      annualRateBps: 6000,
      activeStatement: {
        totalPaymentCents: 100000,
        paidCents: 100000,
      },
    });
    expect(exactPaid).not.toBeNull();
    expect(exactPaid?.basis).toBe("paid_in_full");
    expect(exactPaid?.revolvingBaseCents).toBe(0);
    expect(exactPaid?.estimatedInterestCents).toBe(0);
    expect(exactPaid?.projectedBalanceCents).toBe(0);
    assertNoNegativeZero(exactPaid!.estimatedInterestCents);

    const overPaid = estimateNextCycleInterest({
      currentDebtCents: 0,
      annualRateBps: 6000,
      activeStatement: {
        totalPaymentCents: 100000,
        paidCents: 120000,
      },
    });
    expect(overPaid?.basis).toBe("paid_in_full");
    expect(overPaid?.estimatedInterestCents).toBe(0);
  });

  it("con activeStatement pagado parcialmente calcula sobre el saldo impago con TEM efectiva", () => {
    // Total S/ 1,000.00 (100000), pagado S/ 300.00 (30000), deuda actual S/ 900.00 (90000), TEA 60%
    // Base revolvente = S/ 700.00 (70000); TEM 60% ≈ 0.039944408 -> round(70000 * TEM) = 2796 (S/ 27.96)
    // Con TEA/12 daría 70000 * 0.05 = 3500 (S/ 35.00), lo cual sería incorrecto.
    const res = estimateNextCycleInterest({
      currentDebtCents: 90000,
      annualRateBps: 6000,
      activeStatement: {
        totalPaymentCents: 100000,
        paidCents: 30000,
      },
    });
    expect(res).not.toBeNull();
    expect(res?.basis).toBe("unpaid_statement");
    expect(res?.revolvingBaseCents).toBe(70000);
    expect(res?.estimatedInterestCents).toBe(2796);
    expect(res?.projectedBalanceCents).toBe(72796);
  });

  it("acota la base revolvente a currentDebtCents si currentDebtCents < unpaidStatement", () => {
    // Estado impago figura en S/ 700.00 pero un pago directo ya redujo currentDebtCents a S/ 400.00
    const res = estimateNextCycleInterest({
      currentDebtCents: 40000,
      annualRateBps: 6000,
      activeStatement: {
        totalPaymentCents: 100000,
        paidCents: 30000,
      },
    });
    expect(res).not.toBeNull();
    expect(res?.basis).toBe("unpaid_statement");
    expect(res?.revolvingBaseCents).toBe(40000);
    expect(res?.estimatedInterestCents).toBe(1598); // round(40000 * 0.039944408) = 1598
    expect(res?.projectedBalanceCents).toBe(41598);
  });

  it("sin activeStatement usa currentDebtCents como basis 'current_debt'", () => {
    const res = estimateNextCycleInterest({
      currentDebtCents: 100000,
      annualRateBps: 6000,
    });
    expect(res).not.toBeNull();
    expect(res?.basis).toBe("current_debt");
    expect(res?.revolvingBaseCents).toBe(100000);
    expect(res?.estimatedInterestCents).toBe(3994);
    expect(res?.projectedBalanceCents).toBe(103994);
  });

  it("rechaza entradas corruptas (negativas, decimales, NaN y -0)", () => {
    expect(
      estimateNextCycleInterest({
        currentDebtCents: -1,
        annualRateBps: 6000,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 100.5,
        annualRateBps: 6000,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: -0,
        annualRateBps: 6000,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 10000,
        annualRateBps: -0,
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 10000,
        annualRateBps: 6000,
        activeStatement: {
          totalPaymentCents: 10000,
          paidCents: -50,
        },
      }),
    ).toBeNull();
    expect(
      estimateNextCycleInterest({
        currentDebtCents: 10000,
        annualRateBps: 6000,
        activeStatement: {
          totalPaymentCents: 10000.25,
          paidCents: 0,
        },
      }),
    ).toBeNull();
  });
});

describe("buildRevolvingInstallmentPlan", () => {
  it("con TEA 0% reparte exactamente el capital y asigna el residuo a la última cuota", () => {
    const plan = buildRevolvingInstallmentPlan({
      principalCents: 10000, // S/ 100.00
      annualRateBps: 0,
      installmentCount: 3,
      firstDueDate: "2027-03-15",
    });

    expect(plan).not.toBeNull();
    assertValidInstallmentInvariants(plan!, 10000);
    expect(plan!.totalInterestCents).toBe(0);
    expect(plan!.totalPaymentCents).toBe(10000);
    expect(plan!.installments.map((item) => item.totalCents)).toEqual([
      3333, 3333, 3334,
    ]);
    expect(plan!.installments.map((item) => item.dueDate)).toEqual([
      "2027-03-15",
      "2027-04-15",
      "2027-05-15",
    ]);
  });

  it("genera planes consistentes para TEA típicas de Perú (60% y 100%) en 6 y 12 cuotas sobre S/ 1,500.00", () => {
    for (const annualRateBps of [6000, 10000]) {
      for (const installmentCount of [6, 12]) {
        const plan = buildRevolvingInstallmentPlan({
          principalCents: 150000,
          annualRateBps,
          installmentCount,
          firstDueDate: "2027-01-10",
        });

        expect(plan).not.toBeNull();
        assertValidInstallmentInvariants(plan!, 150000);
        expect(plan!.installmentCount).toBe(installmentCount);
        expect(plan!.totalInterestCents).toBeGreaterThan(0);

        // En sistema francés todas las cuotas previas a la última son iguales
        const regularTotals = plan!.installments
          .slice(0, -1)
          .map((item) => item.totalCents);
        expect(new Set(regularTotals).size).toBe(1);
      }
    }
  });

  it("en 1 sola cuota con TEA > 0 cobra capital más exactamente 1 mes de interés efectivo", () => {
    const plan = buildRevolvingInstallmentPlan({
      principalCents: 100000, // S/ 1,000.00
      annualRateBps: 6000, // TEA 60% -> interés 1 mes = 3994 centavos
      installmentCount: 1,
      firstDueDate: "2027-02-05",
    });

    expect(plan).not.toBeNull();
    assertValidInstallmentInvariants(plan!, 100000);
    expect(plan!.installmentCount).toBe(1);
    expect(plan!.totalInterestCents).toBe(3994);
    expect(plan!.totalPaymentCents).toBe(103994);
    expect(plan!.estimatedMonthlyPaymentCents).toBe(103994);
  });

  it("maneja correctamente fechas de fin de mes sin desbordar y rechaza fechas calendario inválidas", () => {
    expect(isValidIsoCalendarDate("2027-01-31")).toBe(true);
    expect(isValidIsoCalendarDate("2028-02-29")).toBe(true);
    expect(isValidIsoCalendarDate("2027-02-29")).toBe(false);
    expect(isValidIsoCalendarDate("2027-02-30")).toBe(false);
    expect(isValidIsoCalendarDate("2027-04-31")).toBe(false);
    expect(isValidIsoCalendarDate("2027-13-01")).toBe(false);

    const plan = buildRevolvingInstallmentPlan({
      principalCents: 60000,
      annualRateBps: 5550,
      installmentCount: 4,
      firstDueDate: "2027-01-31",
    });

    expect(plan).not.toBeNull();
    assertValidInstallmentInvariants(plan!, 60000);
    expect(plan!.installments.map((item) => item.dueDate)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);

    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 60000,
        annualRateBps: 5550,
        installmentCount: 4,
        firstDueDate: "2027-02-30",
      }),
    ).toBeNull();
  });

  it("resuelve montos pequeños con TEA alta sin amortización negativa, cuotas en cero ni saldo distinto de 0", () => {
    // S/ 1.00 (100 centavos) en 12 cuotas al 120% TEA
    const oneSolPlan = buildRevolvingInstallmentPlan({
      principalCents: 100,
      annualRateBps: 12000,
      installmentCount: 12,
      firstDueDate: "2027-01-15",
    });
    expect(oneSolPlan).not.toBeNull();
    assertValidInstallmentInvariants(oneSolPlan!, 100);
    expect(oneSolPlan!.installmentCount).toBe(12);

    // Caso extremo donde rawPayment redondeado iguala a firstInterest (S/ 1.00 en 60 cuotas al 500% TEA)
    const extremePlan = buildRevolvingInstallmentPlan({
      principalCents: 100,
      annualRateBps: 50000,
      installmentCount: 60,
      firstDueDate: "2027-01-15",
    });
    expect(extremePlan).not.toBeNull();
    assertValidInstallmentInvariants(extremePlan!, 100);
  });

  it("devuelve null ante entradas fuera de rango o cuotas de 0 centavos con TEA 0%", () => {
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 0,
        annualRateBps: 6000,
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: -5000,
        annualRateBps: 6000,
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 50000,
        annualRateBps: 6000,
        installmentCount: 0,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 50000,
        annualRateBps: 6000,
        installmentCount: 61,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 50000,
        annualRateBps: -1,
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 50000,
        annualRateBps: 50001,
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
    expect(
      buildRevolvingInstallmentPlan({
        principalCents: 5,
        annualRateBps: 0,
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      }),
    ).toBeNull();
  });
});
