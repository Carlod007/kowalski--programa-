import { describe, expect, it } from "vitest";
import type { CreditCardWithId } from "@/types/creditCard";
import type { LoanWithId } from "@/types/loan";
import { buildRevolvingInstallmentPlan } from "@/utils/creditCardRevolving";
import { buildUpcomingDueDates } from "./upcomingDueDates";

function assertNoNegativeZero(value: number): void {
  expect(Object.is(value, -0)).toBe(false);
}

function makeLoan(overrides: Partial<LoanWithId> = {}): LoanWithId {
  return {
    id: "loan-1",
    userId: "user-1",
    lender: "BCP Personal",
    amountReceivedCents: 100000,
    totalToRepayCents: 120000,
    receivedDate: "2026-10-01",
    receivedMonthId: "2026-10",
    destinationCategory: "necesidad",
    borrowedAvailableCents: 0,
    paidCents: 0,
    installments: [],
    receiptTransactionId: "tx-1",
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeCard(overrides: Partial<CreditCardWithId> = {}): CreditCardWithId {
  return {
    id: "card-1",
    userId: "user-1",
    issuer: "Interbank",
    name: "Visa Clásica",
    creditLimitCents: 300000,
    currentDebtCents: 0,
    closingDay: 20,
    dueDay: 5,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("buildUpcomingDueDates", () => {
  it("devuelve listas vacías y totales en 0 (sin -0) cuando no hay préstamos ni tarjetas", () => {
    const summary = buildUpcomingDueDates({
      loans: [],
      cards: [],
      today: "2026-12-30",
    });

    expect(summary.items).toEqual([]);
    expect(summary.overdue).toEqual([]);
    expect(summary.next30Days).toEqual([]);
    expect(summary.later).toEqual([]);
    expect(summary.dashboardPreview).toEqual([]);
    expect(summary.confirmedOverdueCents).toBe(0);
    expect(summary.confirmedNext30DaysCents).toBe(0);
    expect(summary.confirmedUrgentTotalCents).toBe(0);
    expect(summary.guidePlanNext30DaysCents).toBe(0);
    expect(summary.unconfirmedCycleCountNext30Days).toBe(0);
    assertNoNegativeZero(summary.confirmedOverdueCents);
    assertNoNegativeZero(summary.confirmedNext30DaysCents);
    assertNoNegativeZero(summary.confirmedUrgentTotalCents);
    assertNoNegativeZero(summary.guidePlanNext30DaysCents);
    assertNoNegativeZero(summary.unconfirmedCycleCountNext30Days);
  });

  it("rechaza una fecha today inválida", () => {
    expect(() =>
      buildUpcomingDueDates({ loans: [], cards: [], today: "2027-02-30" }),
    ).toThrow("Fecha de referencia inválida");
  });

  it("clasifica cuotas de préstamos (vencida, hoy, pronto, más adelante, parcial y pagada)", () => {
    const loan = makeLoan({
      installments: [
        {
          id: "i1",
          number: 1,
          dueDate: "2026-12-01",
          amountCents: 20000,
          paidCents: 20000, // pagada -> excluida
        },
        {
          id: "i2",
          number: 2,
          dueDate: "2026-12-25",
          amountCents: 20000,
          paidCents: 5000, // vencida parcial -> 15000
        },
        {
          id: "i3",
          number: 3,
          dueDate: "2026-12-30",
          amountCents: 20000,
          paidCents: 0, // vence hoy -> daysUntil === 0 sin -0
        },
        {
          id: "i4",
          number: 4,
          dueDate: "2027-01-14",
          amountCents: 20000,
          paidCents: 0, // +15 días -> soon
        },
        {
          id: "i5",
          number: 5,
          dueDate: "2027-02-13",
          amountCents: 20000,
          paidCents: 0, // +45 días -> later
        },
      ],
    });

    const summary = buildUpcomingDueDates({
      loans: [loan],
      cards: [],
      today: "2026-12-30",
    });

    expect(summary.items).toHaveLength(4);
    expect(summary.overdue.map((item) => [item.subtitle, item.amountCents, item.daysUntil])).toEqual([
      ["Cuota 2 de 5", 15000, -5],
    ]);
    expect(summary.next30Days.map((item) => [item.subtitle, item.status, item.daysUntil, item.amountCents])).toEqual([
      ["Cuota 3 de 5", "today", 0, 20000],
      ["Cuota 4 de 5", "soon", 15, 20000],
    ]);
    assertNoNegativeZero(summary.next30Days[0].daysUntil);
    expect(summary.later.map((item) => [item.subtitle, item.status, item.daysUntil])).toEqual([
      ["Cuota 5 de 5", "later", 45],
    ]);
    expect(summary.confirmedOverdueCents).toBe(15000);
    expect(summary.confirmedNext30DaysCents).toBe(40000);
    expect(summary.confirmedUrgentTotalCents).toBe(55000);
  });

  it("maneja estados de cuenta de tarjetas: próximo, vencido sin mínimo y vencido con mínimo cubierto", () => {
    const soonCard = makeCard({
      id: "c-soon",
      name: "Oro",
      currentDebtCents: 50000,
      closingDay: 20,
      dueDay: 10,
      activeStatement: {
        id: "st-soon",
        closingDate: "2026-12-20",
        dueDate: "2027-01-10",
        statementBalanceCents: 50000,
        minimumPaymentCents: 10000,
        totalPaymentCents: 50000,
        paidCents: 0,
      },
    });

    const overdueUnpaidMinCard = makeCard({
      id: "c-overdue-min",
      name: "Plata",
      currentDebtCents: 80000,
      closingDay: 10,
      dueDay: 25,
      activeStatement: {
        id: "st-overdue-min",
        closingDate: "2026-12-10",
        dueDate: "2026-12-25",
        statementBalanceCents: 80000,
        minimumPaymentCents: 20000,
        totalPaymentCents: 80000,
        paidCents: 5000,
      },
    });

    // Caso trampa UX: fecha ya venció pero pagó el mínimo; DEBE ir a overdue, no a next30Days.
    const overdueCoveredMinCard = makeCard({
      id: "c-overdue-covered",
      name: "Black",
      currentDebtCents: 60000,
      closingDay: 10,
      dueDay: 28,
      activeStatement: {
        id: "st-overdue-covered",
        closingDate: "2026-12-10",
        dueDate: "2026-12-28",
        statementBalanceCents: 60000,
        minimumPaymentCents: 15000,
        totalPaymentCents: 60000,
        paidCents: 15000,
      },
    });

    // Estado pagado al total: no emite card_statement pendiente, pero sí ciclos futuros.
    const paidCard = makeCard({
      id: "c-paid",
      name: "Signature",
      currentDebtCents: 0,
      closingDay: 20,
      dueDay: 5,
      activeStatement: {
        id: "st-paid",
        closingDate: "2026-12-20",
        dueDate: "2027-01-05",
        statementBalanceCents: 40000,
        minimumPaymentCents: 10000,
        totalPaymentCents: 40000,
        paidCents: 40000,
      },
    });

    const summary = buildUpcomingDueDates({
      loans: [],
      cards: [soonCard, overdueUnpaidMinCard, overdueCoveredMinCard, paidCard],
      today: "2026-12-30",
    });

    const overdueStatements = summary.overdue.filter(
      (item) => item.kind === "card_statement",
    );
    expect(overdueStatements).toHaveLength(2);

    const unpaidMinItem = overdueStatements.find((i) => i.id.includes("c-overdue-min"))!;
    expect(unpaidMinItem.amountCents).toBe(75000);
    expect(unpaidMinItem.minimumCovered).toBe(false);
    expect(unpaidMinItem.minimumRemainingCents).toBe(15000);

    const coveredMinItem = overdueStatements.find((i) => i.id.includes("c-overdue-covered"))!;
    expect(coveredMinItem.amountCents).toBe(45000);
    expect(coveredMinItem.minimumCovered).toBe(true);
    expect(coveredMinItem.minimumRemainingCents).toBe(0);
    expect(coveredMinItem.subtitle).toBe("Estado vencido · mínimo cubierto");
    expect(summary.next30Days.some((i) => i.id.includes("c-overdue-covered") && i.kind === "card_statement")).toBe(false);

    const paidCardStatements = summary.items.filter(
      (item) => item.id.includes("c-paid") && item.kind === "card_statement",
    );
    expect(paidCardStatements).toEqual([]);

    expect(summary.confirmedOverdueCents).toBe(75000 + 45000);
    expect(summary.confirmedNext30DaysCents).toBe(50000);
    expect(summary.confirmedUrgentTotalCents).toBe(170000);
  });

  it("emite cortes y vencimientos estimados con amountCents null anclados al día 31 (febrero y bisiesto)", () => {
    const card31 = makeCard({
      id: "c31",
      closingDay: 31,
      dueDay: 31,
      currentDebtCents: 25000,
    });

    const feb2027 = buildUpcomingDueDates({
      loans: [],
      cards: [card31],
      today: "2027-02-01",
    });
    expect(feb2027.items.map((item) => [item.kind, item.dueDate, item.amountCents, item.referenceDebtCents])).toEqual([
      ["card_cycle_due", "2027-02-28", null, 25000],
      ["card_cycle_closing", "2027-02-28", null, undefined],
    ]);
    expect(feb2027.unconfirmedCycleCountNext30Days).toBe(2);

    const mar2027 = buildUpcomingDueDates({
      loans: [],
      cards: [card31],
      today: "2027-03-01",
    });
    expect(mar2027.items.map((item) => item.dueDate)).toEqual([
      "2027-03-31",
      "2027-03-31",
    ]);

    const feb2028Leap = buildUpcomingDueDates({
      loans: [],
      cards: [card31],
      today: "2028-02-01",
    });
    expect(feb2028Leap.items.map((item) => item.dueDate)).toEqual([
      "2028-02-29",
      "2028-02-29",
    ]);
  });

  it("separa el plan guardado como guía sin doble conteo, omite cuotas pasadas y lo oculta si la deuda es 0", () => {
    const computedPlan = buildRevolvingInstallmentPlan({
      principalCents: 120000,
      annualRateBps: 6000,
      installmentCount: 4,
      firstDueDate: "2026-12-15", // 1.ª cuota ya pasó respecto a 2026-12-30
    })!;
    const revolvingPlan = {
      principalCents: computedPlan.principalCents,
      annualRateBps: computedPlan.annualRateBps,
      installmentCount: computedPlan.installmentCount,
      firstDueDate: "2026-12-15",
      estimatedMonthlyPaymentCents: computedPlan.estimatedMonthlyPaymentCents,
      totalInterestCents: computedPlan.totalInterestCents,
      totalPaymentCents: computedPlan.totalPaymentCents,
      createdAt: null,
    };

    const cardWithStatementAndPlan = makeCard({
      id: "c-plan",
      currentDebtCents: 120000,
      closingDay: 20,
      dueDay: 10,
      activeStatement: {
        id: "st-1",
        closingDate: "2026-12-20",
        dueDate: "2027-01-10",
        statementBalanceCents: 120000,
        minimumPaymentCents: 15000,
        totalPaymentCents: 120000,
        paidCents: 0,
      },
      revolvingPlan,
    });

    const summary = buildUpcomingDueDates({
      loans: [],
      cards: [cardWithStatementAndPlan],
      today: "2026-12-30",
    });

    // Cuota 1 (2026-12-15) no aparece ni como overdue
    const planItems = summary.items.filter(
      (item) => item.kind === "card_revolving_plan",
    );
    expect(planItems).toHaveLength(3);
    expect(planItems.every((item) => item.isReferenceGuide === true)).toBe(true);
    expect(summary.overdue).toEqual([]);
    expect(planItems[0].dueDate).toBe("2027-01-15");

    // Sin doble conteo: confirmedNext30DaysCents solo incluye el estado de cuenta (120000)
    expect(summary.confirmedNext30DaysCents).toBe(120000);
    expect(summary.confirmedUrgentTotalCents).toBe(120000);
    expect(summary.guidePlanNext30DaysCents).toBe(
      computedPlan.installments[1].totalCents,
    );

    // Con currentDebtCents === 0 el plan ya no se emite
    const paidOffSummary = buildUpcomingDueDates({
      loans: [],
      cards: [{ ...cardWithStatementAndPlan, currentDebtCents: 0, activeStatement: undefined }],
      today: "2026-12-30",
    });
    expect(
      paidOffSummary.items.some((item) => item.kind === "card_revolving_plan"),
    ).toBe(false);
    expect(paidOffSummary.guidePlanNext30DaysCents).toBe(0);
  });

  it("prioriza pagos vencidos y confirmados sobre cortes informativos en dashboardPreview (límite 3)", () => {
    const cardOnlyClosingSoon = makeCard({
      id: "c-early-close",
      name: "Temprana",
      closingDay: 1,
      dueDay: 25,
      currentDebtCents: 0,
    });
    const loanOverdue = makeLoan({
      id: "l-overdue",
      lender: "Préstamo A",
      installments: [
        { id: "i1", number: 1, dueDate: "2026-12-28", amountCents: 10000, paidCents: 0 },
      ],
    });
    const loanSoon1 = makeLoan({
      id: "l-soon-1",
      lender: "Préstamo B",
      installments: [
        { id: "i1", number: 1, dueDate: "2027-01-05", amountCents: 20000, paidCents: 0 },
      ],
    });
    const loanSoon2 = makeLoan({
      id: "l-soon-2",
      lender: "Préstamo C",
      installments: [
        { id: "i1", number: 1, dueDate: "2027-01-12", amountCents: 30000, paidCents: 0 },
      ],
    });

    const summary = buildUpcomingDueDates({
      loans: [loanSoon2, loanOverdue, loanSoon1],
      cards: [cardOnlyClosingSoon],
      today: "2026-12-30",
    });

    // Aunque el corte de tarjeta (2027-01-01) es anterior a los préstamos B y C,
    // dashboardPreview prioriza los 3 pagos confirmados.
    expect(summary.dashboardPreview).toHaveLength(3);
    expect(summary.dashboardPreview.map((item) => item.title)).toEqual([
      "Préstamo A",
      "Préstamo B",
      "Préstamo C",
    ]);
    expect(summary.confirmedOverdueCents).toBe(10000);
    expect(summary.confirmedNext30DaysCents).toBe(50000);
    expect(summary.confirmedUrgentTotalCents).toBe(60000);
    expect(summary.unconfirmedCycleCountNext30Days).toBe(2);
  });
});
