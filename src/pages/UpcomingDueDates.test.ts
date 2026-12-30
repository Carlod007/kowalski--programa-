import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { CreditCardWithId } from "@/types/creditCard";
import type { LoanWithId } from "@/types/loan";
import { buildRevolvingInstallmentPlan } from "@/utils/creditCardRevolving";
import { formatCents } from "@/utils/currency";
import { buildUpcomingDueDates } from "@/utils/upcomingDueDates";

vi.mock("@/lib/firebase", () => ({ db: "db" }));

import UpcomingDueCard from "@/components/UpcomingDueCard";
import { UpcomingDueDatesContent } from "./UpcomingDueDates";
import { getCreditCardSummaryStatus } from "./Dashboard";

function renderInRouter(element: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

function makeLoan(overrides: Partial<LoanWithId> = {}): LoanWithId {
  return {
    id: "loan-1",
    userId: "u1",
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
    userId: "u1",
    issuer: "Interbank",
    name: "Visa Oro",
    creditLimitCents: 300000,
    currentDebtCents: 0,
    closingDay: 20,
    dueDay: 10,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("UpcomingDueCard", () => {
  it("muestra estado vacío limpio y enlace a /upcoming cuando no hay vencimientos en 30 días", () => {
    const summary = buildUpcomingDueDates({
      loans: [],
      cards: [],
      today: "2026-12-30",
    });

    const html = renderInRouter(createElement(UpcomingDueCard, { summary }));
    expect(html).toContain("Próximos vencimientos");
    expect(html).toContain("Sin vencimientos en los próximos 30 días");
    expect(html).toContain('href="/upcoming"');
    expect(html).toContain("Ver todos");
  });

  it("muestra solo dashboardPreview, total confirmado, Monto por confirmar, badge Guía y enlaces", () => {
    const loan = makeLoan({
      installments: [
        { id: "i1", number: 1, dueDate: "2026-12-28", amountCents: 15000, paidCents: 0 }, // overdue
        { id: "i2", number: 2, dueDate: "2027-01-12", amountCents: 20000, paidCents: 0 }, // soon
      ],
    });
    const card = makeCard({
      currentDebtCents: 30000,
      closingDay: 15,
      dueDay: 20,
    });
    const summary = buildUpcomingDueDates({
      loans: [loan],
      cards: [card],
      today: "2026-12-30",
    });

    const html = renderInRouter(createElement(UpcomingDueCard, { summary }));
    expect(html).toContain("Confirmado (vencido + 30 días):");
    expect(html).toContain(formatCents(35000));
    expect(html).toContain("Vencido hace 2 días");
    expect(html).toContain("Monto por confirmar");
    expect(html).toContain("Guía");
    expect(html).toContain('href="/loans"');
    expect(html).toContain('href="/credit-cards"');
    expect(html).toContain('href="/upcoming"');
    expect(summary.dashboardPreview).toHaveLength(3);
  });
});

describe("UpcomingDueDatesContent", () => {
  const computedPlan = buildRevolvingInstallmentPlan({
    principalCents: 60000,
    annualRateBps: 0,
    installmentCount: 3,
    firstDueDate: "2027-01-10",
  })!;

  const sampleSummary = buildUpcomingDueDates({
    loans: [
      makeLoan({
        installments: [
          { id: "i1", number: 1, dueDate: "2026-12-26", amountCents: 10000, paidCents: 0 }, // overdue
          { id: "i2", number: 2, dueDate: "2027-01-12", amountCents: 20000, paidCents: 0 }, // soon
          { id: "i3", number: 3, dueDate: "2027-02-20", amountCents: 25000, paidCents: 0 }, // later
        ],
      }),
    ],
    cards: [
      makeCard({
        id: "c-plan",
        currentDebtCents: 60000,
        closingDay: 15,
        dueDay: 22,
        revolvingPlan: {
          principalCents: computedPlan.principalCents,
          annualRateBps: computedPlan.annualRateBps,
          installmentCount: computedPlan.installmentCount,
          firstDueDate: "2027-01-10",
          estimatedMonthlyPaymentCents: computedPlan.estimatedMonthlyPaymentCents,
          totalInterestCents: computedPlan.totalInterestCents,
          totalPaymentCents: computedPlan.totalPaymentCents,
          createdAt: null,
        },
      }),
    ],
    today: "2026-12-30",
  });

  it("renderiza las 3 secciones y separa total confirmado, guías de plan y ciclos sin confirmar", () => {
    const html = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: sampleSummary,
        filter: "all",
        onFilterChange: () => {},
      }),
    );

    expect(html).toContain("Vencidos");
    expect(html).toContain("Próximos 30 días");
    expect(html).toContain("Más adelante");
    expect(html).toContain("Confirmado (vencido + 30 días)");
    expect(html).toContain(formatCents(30000)); // 10000 vencido + 20000 préstamo soon; NO suma 20000 del plan
    expect(html).toContain("Vencido:");
    expect(html).toContain(formatCents(10000));
    expect(html).toContain("Guías de plan (30 días)");
    expect(html).toContain(formatCents(20000));
    expect(html).toContain("Referencial · no se suma al total confirmado");
    expect(html).toContain("sin estado de cuenta confirmado");
    expect(html).toContain("Monto por confirmar");
    expect(html).toContain("Deuda ref.:");
    expect(html).toContain(formatCents(60000));
  });

  it("aplica los filtros de préstamos y tarjetas tanto al resumen como a las secciones", () => {
    const loansOnly = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: sampleSummary,
        filter: "loan",
        onFilterChange: () => {},
      }),
    );
    expect(loansOnly.indexOf('aria-label="Filtrar vencimientos"')).toBeLessThan(
      loansOnly.indexOf("Confirmado (vencido + 30 días)"),
    );
    expect(loansOnly).toContain("BCP Personal");
    expect(loansOnly).not.toContain("Visa Oro");
    expect(loansOnly).toContain("Vencidos");
    expect(loansOnly).toContain(formatCents(30000)); // 10000 vencido + 20000 soon de préstamos
    expect(loansOnly).toContain("Vencido:");
    expect(loansOnly).toContain(formatCents(10000));
    expect(loansOnly).not.toContain("Guías de plan (30 días)");
    expect(loansOnly).not.toContain("sin estado de cuenta confirmado");

    const cardsOnly = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: sampleSummary,
        filter: "credit_card",
        onFilterChange: () => {},
      }),
    );
    expect(cardsOnly).toContain("Visa Oro");
    expect(cardsOnly).not.toContain("BCP Personal");
    expect(cardsOnly).not.toContain("Vencidos");
    expect(cardsOnly).not.toContain("Vencido:");
    expect(cardsOnly).toContain(formatCents(0)); // sin pagos confirmados de tarjetas
    expect(cardsOnly).toContain("Guías de plan (30 días)");
    expect(cardsOnly).toContain(formatCents(20000));
    expect(cardsOnly).toContain("sin estado de cuenta confirmado");
  });

  it("muestra estado vacío específico según el filtro activo", () => {
    const emptySummary = buildUpcomingDueDates({
      loans: [],
      cards: [],
      today: "2026-12-30",
    });

    const allEmpty = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: emptySummary,
        filter: "all",
        onFilterChange: () => {},
      }),
    );
    expect(allEmpty).toContain("No hay vencimientos para mostrar.");
    expect(allEmpty).toContain('href="/loans"');
    expect(allEmpty).toContain('href="/credit-cards"');

    const loansEmpty = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: emptySummary,
        filter: "loan",
        onFilterChange: () => {},
      }),
    );
    expect(loansEmpty).toContain("No tienes cuotas de préstamos pendientes.");
    expect(loansEmpty).toContain('href="/loans"');
    expect(loansEmpty).not.toContain('href="/credit-cards"');

    const cardsEmpty = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: emptySummary,
        filter: "credit_card",
        onFilterChange: () => {},
      }),
    );
    expect(cardsEmpty).toContain("No tienes vencimientos de tarjetas pendientes.");
    expect(cardsEmpty).toContain('href="/credit-cards"');
    expect(cardsEmpty).not.toContain('href="/loans"');
  });

  it("usa badge ámbar (no rojo) para card_statement vencido con mínimo cubierto en tarjeta y pantalla completa", () => {
    const coveredOverdueSummary = buildUpcomingDueDates({
      loans: [],
      cards: [
        makeCard({
          id: "c-covered",
          name: "Black",
          currentDebtCents: 60000,
          closingDay: 10,
          dueDay: 28,
          activeStatement: {
            id: "st-covered",
            closingDate: "2026-12-10",
            dueDate: "2026-12-28",
            statementBalanceCents: 60000,
            minimumPaymentCents: 15000,
            totalPaymentCents: 60000,
            paidCents: 15000,
          },
        }),
      ],
      today: "2026-12-30",
    });

    const cardHtml = renderInRouter(
      createElement(UpcomingDueCard, { summary: coveredOverdueSummary }),
    );
    expect(cardHtml).toContain("Estado vencido · mínimo cubierto");
    expect(cardHtml).toContain("bg-amber-50 text-amber-800");
    expect(cardHtml).not.toContain("bg-red-50 text-red-700");

    const pageHtml = renderInRouter(
      createElement(UpcomingDueDatesContent, {
        summary: coveredOverdueSummary,
        filter: "all",
        onFilterChange: () => {},
      }),
    );
    expect(pageHtml).toContain("Estado vencido · mínimo cubierto");
    expect(pageHtml).toContain("bg-amber-50 text-amber-800");
    expect(pageHtml).not.toContain("bg-red-50 text-red-700");
  });
});

describe("getCreditCardSummaryStatus (Dashboard UX fix)", () => {
  it("muestra Estado vencido (mínimo cubierto) en ámbar cuando dueDate < today y nunca Próximo vencimiento", () => {
    const result = getCreditCardSummaryStatus(0, "2026-12-25", "2026-12-30");
    expect(result.text).toContain("Estado vencido (mínimo cubierto):");
    expect(result.text).not.toContain("Próximo vencimiento");
    expect(result.className).toBe("text-amber-700");
  });

  it("mantiene Próximo vencimiento cuando dueDate >= today (incluyendo el límite exacto === today) y prioridad de pagos mínimos vencidos", () => {
    const dueToday = getCreditCardSummaryStatus(0, "2026-12-30", "2026-12-30");
    expect(dueToday.text).toContain("Próximo vencimiento:");
    expect(dueToday.text).not.toContain("Estado vencido");
    expect(dueToday.className).toBe("text-stone-400");

    const upcoming = getCreditCardSummaryStatus(0, "2027-01-05", "2026-12-30");
    expect(upcoming.text).toContain("Próximo vencimiento:");
    expect(upcoming.className).toBe("text-stone-400");

    const overdue = getCreditCardSummaryStatus(2, "2026-12-25", "2026-12-30");
    expect(overdue.text).toBe("2 pagos mínimos vencidos");
    expect(overdue.className).toBe("text-red-600");

    const none = getCreditCardSummaryStatus(0, null, "2026-12-30");
    expect(none.text).toBe("Sin estados de cuenta pendientes");
  });
});
