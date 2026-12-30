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

  it("H1: tras estado pagado al total no re-emite card_cycle_due en active.dueDate (20/5, 10/25 y 31/31)", () => {
    // Caso 1: dueDay <= closingDay (20 / 5), con compras nuevas (currentDebtCents = 30000)
    const card20_5 = makeCard({
      id: "c-20-5",
      closingDay: 20,
      dueDay: 5,
      currentDebtCents: 30000,
      activeStatement: {
        id: "st-20-5",
        closingDate: "2026-12-20",
        dueDate: "2027-01-05",
        statementBalanceCents: 40000,
        minimumPaymentCents: 10000,
        totalPaymentCents: 40000,
        paidCents: 40000,
      },
    });
    const res1 = buildUpcomingDueDates({
      loans: [],
      cards: [card20_5],
      today: "2026-12-30",
    });
    expect(res1.items.find((i) => i.kind === "card_statement")).toBeUndefined();
    const due1 = res1.items.find((i) => i.kind === "card_cycle_due")!;
    expect(due1.dueDate).toBe("2027-02-05");
    expect(due1.status).toBe("later");
    expect(due1.referenceDebtCents).toBe(30000);
    expect(res1.next30Days.some((i) => i.kind === "card_cycle_due")).toBe(false);

    // Sin compras nuevas (currentDebtCents = 0) también avanza a 2027-02-05
    const res1NoDebt = buildUpcomingDueDates({
      loans: [],
      cards: [{ ...card20_5, currentDebtCents: 0 }],
      today: "2026-12-30",
    });
    const due1NoDebt = res1NoDebt.items.find((i) => i.kind === "card_cycle_due")!;
    expect(due1NoDebt.dueDate).toBe("2027-02-05");
    expect(due1NoDebt.referenceDebtCents).toBeNull();

    // Caso 2: dueDay > closingDay (10 / 25)
    const card10_25 = makeCard({
      id: "c-10-25",
      closingDay: 10,
      dueDay: 25,
      currentDebtCents: 15000,
      activeStatement: {
        id: "st-10-25",
        closingDate: "2026-12-10",
        dueDate: "2026-12-25",
        statementBalanceCents: 20000,
        minimumPaymentCents: 5000,
        totalPaymentCents: 20000,
        paidCents: 20000,
      },
    });
    const res2 = buildUpcomingDueDates({
      loans: [],
      cards: [card10_25],
      today: "2026-12-15",
    });
    expect(res2.items.find((i) => i.kind === "card_cycle_due")?.dueDate).toBe("2027-01-25");

    // Caso 3: closingDay = 31, dueDay = 31, febrero -> marzo
    const card31_31 = makeCard({
      id: "c-31-31",
      closingDay: 31,
      dueDay: 31,
      currentDebtCents: 0,
      activeStatement: {
        id: "st-31-31",
        closingDate: "2027-01-31",
        dueDate: "2027-02-28",
        statementBalanceCents: 20000,
        minimumPaymentCents: 5000,
        totalPaymentCents: 20000,
        paidCents: 20000,
      },
    });
    const res3 = buildUpcomingDueDates({
      loans: [],
      cards: [card31_31],
      today: "2027-02-01",
    });
    expect(res3.items.find((i) => i.kind === "card_cycle_closing")?.dueDate).toBe("2027-02-28");
    expect(res3.items.find((i) => i.kind === "card_cycle_due")?.dueDate).toBe("2027-03-31");

    // Ajuste manual por feriado: active.dueDate = 2027-02-06 superaría 2027-02-05 -> avanza a 2027-03-05
    const resHoliday = buildUpcomingDueDates({
      loans: [],
      cards: [
        {
          ...card20_5,
          activeStatement: {
            ...card20_5.activeStatement!,
            dueDate: "2027-02-06",
          },
        },
      ],
      today: "2026-12-30",
    });
    expect(resHoliday.items.find((i) => i.kind === "card_cycle_due")?.dueDate).toBe("2027-03-05");
  });

  it("H2: el día exacto del corte ya confirmado avanza card_cycle_closing al siguiente mes", () => {
    const cardSameDay = makeCard({
      id: "c-same-day",
      closingDay: 20,
      dueDay: 5,
      lastStatementClosingDate: "2027-02-20",
      activeStatement: {
        id: "st-feb",
        closingDate: "2027-02-20",
        dueDate: "2027-03-05",
        statementBalanceCents: 50000,
        minimumPaymentCents: 10000,
        totalPaymentCents: 50000,
        paidCents: 0,
      },
    });

    const summary = buildUpcomingDueDates({
      loans: [],
      cards: [cardSameDay],
      today: "2027-02-20",
    });
    const closing = summary.items.find((i) => i.kind === "card_cycle_closing");
    expect(closing).toBeDefined();
    expect(closing?.dueDate).toBe("2027-03-20");
    expect(closing?.daysUntil).toBe(28);
    expect(closing?.status).toBe("soon");
    expect(summary.next30Days.some((i) => i.kind === "card_cycle_closing")).toBe(true);
  });

  it("H3: respeta fronteras 30 vs 31 días, cruce de año, cuota de plan hoy y ausencia de -0/NaN", () => {
    const computedPlan = buildRevolvingInstallmentPlan({
      principalCents: 60000,
      annualRateBps: 0,
      installmentCount: 3,
      firstDueDate: "2026-12-31", // cuota 1 vence hoy
    })!;
    const card = makeCard({
      id: "c-plan-today",
      closingDay: 15,
      dueDay: 28,
      currentDebtCents: 60000,
      revolvingPlan: {
        principalCents: computedPlan.principalCents,
        annualRateBps: computedPlan.annualRateBps,
        installmentCount: computedPlan.installmentCount,
        firstDueDate: "2026-12-31",
        estimatedMonthlyPaymentCents: computedPlan.estimatedMonthlyPaymentCents,
        totalInterestCents: computedPlan.totalInterestCents,
        totalPaymentCents: computedPlan.totalPaymentCents,
        createdAt: null,
      },
    });
    const loan = makeLoan({
      id: "l-boundary",
      installments: [
        { id: "d30", number: 1, dueDate: "2027-01-30", amountCents: 10000, paidCents: 0 }, // +30 días -> soon
        { id: "d31", number: 2, dueDate: "2027-01-31", amountCents: 20000, paidCents: 0 }, // +31 días -> later
      ],
    });

    const summary = buildUpcomingDueDates({
      loans: [loan],
      cards: [card],
      today: "2026-12-31",
    });

    const d30 = summary.next30Days.find((i) => i.id.endsWith("d30"));
    const d31 = summary.later.find((i) => i.id.endsWith("d31"));
    expect(d30?.status).toBe("soon");
    expect(d30?.daysUntil).toBe(30);
    expect(d31?.status).toBe("later");
    expect(d31?.daysUntil).toBe(31);

    const planToday = summary.next30Days.find(
      (i) => i.kind === "card_revolving_plan" && i.dueDate === "2026-12-31",
    )!;
    expect(planToday.status).toBe("today");
    expect(planToday.daysUntil).toBe(0);
    expect(summary.guidePlanNext30DaysCents).toBe(20000);
    expect(summary.confirmedNext30DaysCents).toBe(10000);

    for (const item of summary.items) {
      expect(Number.isNaN(item.daysUntil)).toBe(false);
      assertNoNegativeZero(item.daysUntil);
      if (item.amountCents !== null) {
        expect(Number.isNaN(item.amountCents)).toBe(false);
        assertNoNegativeZero(item.amountCents);
      }
    }
  });

  it("H3: descarta datos inválidos de cuotas/estados y normaliza previewLimit inválido", () => {
    const loan = makeLoan({
      installments: [
        { id: "bad-date", number: 1, dueDate: "2027-02-30", amountCents: 10000, paidCents: 0 },
        { id: "valid", number: 2, dueDate: "2027-01-05", amountCents: 10000, paidCents: 0 },
      ],
    });
    const badCards: CreditCardWithId[] = [
      makeCard({
        id: "c-overpaid",
        closingDay: 20,
        dueDay: 5,
        activeStatement: {
          id: "st-overpaid",
          closingDate: "2026-12-20",
          dueDate: "2027-01-05",
          statementBalanceCents: 10000,
          minimumPaymentCents: 2000,
          totalPaymentCents: 10000,
          paidCents: 12000,
        },
      }),
      makeCard({
        id: "c-zero-total",
        closingDay: 20,
        dueDay: 5,
        activeStatement: {
          id: "st-zero",
          closingDate: "2026-12-20",
          dueDate: "2027-01-05",
          statementBalanceCents: 10000,
          minimumPaymentCents: 0,
          totalPaymentCents: 0,
          paidCents: 0,
        },
      }),
      makeCard({
        id: "c-bad-due",
        closingDay: 20,
        dueDay: 5,
        activeStatement: {
          id: "st-bad",
          closingDate: "2026-12-20",
          dueDate: "2027-02-30",
          statementBalanceCents: 10000,
          minimumPaymentCents: 2000,
          totalPaymentCents: 10000,
          paidCents: 0,
        },
      }),
    ];

    const summaryDefaultFallback = buildUpcomingDueDates({
      loans: [loan],
      cards: badCards,
      today: "2026-12-30",
      previewLimit: -1,
    });
    expect(summaryDefaultFallback.items.some((i) => i.id.endsWith("bad-date"))).toBe(false);
    expect(summaryDefaultFallback.items.some((i) => i.kind === "card_statement")).toBe(false);
    expect(summaryDefaultFallback.dashboardPreview).toHaveLength(3);

    expect(
      buildUpcomingDueDates({ loans: [loan], cards: badCards, today: "2026-12-30", previewLimit: 1.5 })
        .dashboardPreview,
    ).toHaveLength(3);
    expect(
      buildUpcomingDueDates({ loans: [loan], cards: badCards, today: "2026-12-30", previewLimit: 0 })
        .dashboardPreview,
    ).toHaveLength(0);
    expect(
      buildUpcomingDueDates({ loans: [loan], cards: badCards, today: "2026-12-30", previewLimit: -0 })
        .dashboardPreview,
    ).toHaveLength(0);
  });

  it("H3: desempata en la misma fecha los 5 tipos en orden determinista", () => {
    const sameDate = "2027-01-15";
    const plan = buildRevolvingInstallmentPlan({
      principalCents: 30000,
      annualRateBps: 0,
      installmentCount: 1,
      firstDueDate: sameDate,
    })!;
    const cardWithStatementAndPlan = makeCard({
      id: "c-stmt",
      closingDay: 15,
      dueDay: 15,
      currentDebtCents: 30000,
      activeStatement: {
        id: "st-same",
        closingDate: "2026-12-15",
        dueDate: sameDate,
        statementBalanceCents: 30000,
        minimumPaymentCents: 5000,
        totalPaymentCents: 30000,
        paidCents: 0,
      },
      revolvingPlan: {
        principalCents: plan.principalCents,
        annualRateBps: plan.annualRateBps,
        installmentCount: plan.installmentCount,
        firstDueDate: sameDate,
        estimatedMonthlyPaymentCents: plan.estimatedMonthlyPaymentCents,
        totalInterestCents: plan.totalInterestCents,
        totalPaymentCents: plan.totalPaymentCents,
        createdAt: null,
      },
    });
    const cardCycleOnly = makeCard({
      id: "c-cycle",
      closingDay: 15,
      dueDay: 15,
      currentDebtCents: 0,
    });
    const loan = makeLoan({
      id: "l-same",
      installments: [
        { id: "i-same", number: 1, dueDate: sameDate, amountCents: 10000, paidCents: 0 },
      ],
    });

    const summary = buildUpcomingDueDates({
      loans: [loan],
      cards: [cardCycleOnly, cardWithStatementAndPlan],
      today: "2027-01-01",
    });

    const kindsOnSameDate = summary.items
      .filter((item) => item.dueDate === sameDate)
      .map((item) => item.kind);

    expect(kindsOnSameDate).toEqual([
      "card_statement",
      "loan_installment",
      "card_revolving_plan",
      "card_cycle_due",
      "card_cycle_closing",
      "card_cycle_closing",
    ]);
  });
});
