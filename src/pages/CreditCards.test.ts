import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CreditCardRevolvingPlan, CreditCardWithId } from "@/types/creditCard";
import { buildRevolvingInstallmentPlan } from "@/utils/creditCardRevolving";
import { formatCents } from "@/utils/currency";

vi.mock("@/lib/firebase", () => ({ db: "db" }));

import {
  CreditCardRevolvingEstimate,
  CreditCardSavedPlanView,
  ShortenedTermNotice,
  parseAnnualRateInput,
} from "./CreditCards";

function makeCard(overrides: Partial<CreditCardWithId> = {}): CreditCardWithId {
  return {
    id: "card-1",
    userId: "user-1",
    issuer: "BCP",
    name: "Visa Oro",
    creditLimitCents: 300000,
    currentDebtCents: 100000,
    closingDay: 20,
    dueDay: 5,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeSavedPlan(
  overrides: Partial<CreditCardRevolvingPlan> = {},
): CreditCardRevolvingPlan {
  const computed = buildRevolvingInstallmentPlan({
    principalCents: 100000,
    annualRateBps: 4550,
    installmentCount: 6,
    firstDueDate: "2027-01-15",
  })!;
  return {
    principalCents: computed.principalCents,
    annualRateBps: computed.annualRateBps,
    installmentCount: computed.installmentCount,
    firstDueDate: "2027-01-15",
    estimatedMonthlyPaymentCents: computed.estimatedMonthlyPaymentCents,
    totalInterestCents: computed.totalInterestCents,
    totalPaymentCents: computed.totalPaymentCents,
    createdAt: null,
    ...overrides,
  };
}

describe("parseAnnualRateInput", () => {
  it("acepta campo vacío como null opcional y nunca lo convierte en 0", () => {
    expect(parseAnnualRateInput("")).toEqual({ ok: true, bps: null });
    expect(parseAnnualRateInput("   ")).toEqual({ ok: true, bps: null });
  });

  it.each([
    ["0", 0],
    ["55.5", 5550],
    ["55.50", 5550],
    ["55,25", 5525],
    ["500", 50000],
  ])("acepta %j y devuelve %i bps", (raw, expectedBps) => {
    const result = parseAnnualRateInput(raw);
    expect(result).toEqual({ ok: true, bps: expectedBps });
    if (result.ok && result.bps !== null) {
      expect(Object.is(result.bps, -0)).toBe(false);
    }
  });

  it.each(["55.555", "-1", "500.01", "abc", "12.3.4"])(
    "rechaza entrada inválida %j",
    (raw) => {
      const result = parseAnnualRateInput(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.length).toBeGreaterThan(0);
      }
    },
  );
});

describe("CreditCardRevolvingEstimate", () => {
  it("sin TEA y con deuda > 0 pide configurar la TEA sin mostrar 0.00 ni 0%", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardRevolvingEstimate, {
        card: makeCard({ currentDebtCents: 100000, annualRateBps: undefined }),
      }),
    );
    expect(html).toContain("Configura la TEA");
    expect(html).not.toContain("0.00");
    expect(html).not.toContain("0%");
  });

  it("con estado pagado al total muestra mensaje positivo y S/ 0.00 de interés", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardRevolvingEstimate, {
        card: makeCard({
          currentDebtCents: 35000,
          annualRateBps: 6000,
          activeStatement: {
            id: "st-1",
            closingDate: "2026-12-20",
            dueDate: "2027-01-05",
            statementBalanceCents: 100000,
            minimumPaymentCents: 10000,
            totalPaymentCents: 100000,
            paidCents: 100000,
          },
        }),
      }),
    );
    expect(html).toContain("Estado cubierto al total");
    expect(html).toContain("S/ 0.00");
    expect(html).toContain("teal");
  });

  it("con saldo impago y TEA 60% muestra interés, Saldo revolvente proyectado y nota referencial", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardRevolvingEstimate, {
        card: makeCard({
          currentDebtCents: 90000,
          annualRateBps: 6000,
          activeStatement: {
            id: "st-1",
            closingDate: "2026-12-20",
            dueDate: "2027-01-05",
            statementBalanceCents: 100000,
            minimumPaymentCents: 10000,
            totalPaymentCents: 100000,
            paidCents: 30000,
          },
        }),
      }),
    );
    expect(html).toContain("Interés estimado próximo ciclo");
    expect(html).toContain("27.96");
    expect(html).toContain("60%");
    expect(html).toContain("3.99%");
    expect(html).toContain("Saldo revolvente proyectado:");
    expect(html).toContain("727.96");
    expect(html).not.toContain("Deuda total proyectada");
    expect(html).toContain(
      "No modifica tus saldos ni registra cargos automáticos.",
    );
    expect(html).toContain("amber");
  });

  it("con TEA 0% y deuda > 0 muestra S/ 0.00 de interés estimado en aviso neutro", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardRevolvingEstimate, {
        card: makeCard({ currentDebtCents: 50000, annualRateBps: 0 }),
      }),
    );
    expect(html).toContain("TEA 0%");
    expect(html).toContain("S/ 0.00");
    expect(html).not.toContain("amber");
  });
});

describe("CreditCardSavedPlanView", () => {
  it("muestra la TEA propia del plan, montos, nota informativa y <details> cerrado por defecto", () => {
    const plan = makeSavedPlan();
    const html = renderToStaticMarkup(
      createElement(CreditCardSavedPlanView, {
        card: makeCard({
          currentDebtCents: 100000,
          annualRateBps: 6500, // distinta a la TEA del plan (45.5%)
          revolvingPlan: plan,
        }),
      }),
    );

    expect(html).toContain("TEA del plan: 45.5%");
    expect(html).not.toContain("65%");
    expect(html).toContain(formatCents(plan.estimatedMonthlyPaymentCents));
    expect(html).toContain(formatCents(plan.totalInterestCents));
    expect(html).toContain(formatCents(plan.totalPaymentCents));
    expect(html).toContain(
      "Guía informativa de pago: no modifica tus sobres, deuda ni registra pagos automáticos.",
    );
    expect(html).toContain("Ver cronograma de cuotas");
    // <details> debe renderizarse sin atributo open
    expect(html).toMatch(/<details\b(?![^>]*\bopen\b)/);
  });

  it("avisa cuando la deuda actual ya llegó a S/ 0.00 para poder quitar el plan", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardSavedPlanView, {
        card: makeCard({
          currentDebtCents: 0,
          revolvingPlan: makeSavedPlan(),
        }),
        onClearPlan: () => {},
      }),
    );

    expect(html).toContain(
      "Tu deuda actual ya está en S/ 0.00. Puedes quitar este plan guardado.",
    );
    expect(html).toContain("Quitar plan");
  });

  it("muestra aviso ámbar cuando la deuda actual cambió respecto al capital del plan", () => {
    const html = renderToStaticMarkup(
      createElement(CreditCardSavedPlanView, {
        card: makeCard({
          currentDebtCents: 80000,
          revolvingPlan: makeSavedPlan({ principalCents: 100000 }),
        }),
      }),
    );

    expect(html).toContain("amber");
    expect(html).toContain("800.00");
    expect(html).toContain("cambió respecto al capital del plan guardado");
  });
});

describe("ShortenedTermNotice", () => {
  it("muestra el aviso ámbar con el plazo efectivo solo cuando se acortó", () => {
    const shortenedHtml = renderToStaticMarkup(
      createElement(ShortenedTermNotice, {
        requestedCount: 60,
        effectiveCount: 42,
      }),
    );
    expect(shortenedHtml).toContain("amber");
    expect(shortenedHtml).toContain("El plazo efectivo se ajustó a 42 cuotas");

    const unchangedHtml = renderToStaticMarkup(
      createElement(ShortenedTermNotice, {
        requestedCount: 12,
        effectiveCount: 12,
      }),
    );
    expect(unchangedHtml).toBe("");
  });
});
