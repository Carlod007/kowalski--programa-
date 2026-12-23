import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Step3Subcategories from "@/pages/onboarding/Step3Subcategories";
import Step4PaymentMethods from "@/pages/onboarding/Step4PaymentMethods";
import {
  addQuickCashPaymentMethod,
  addSubcategorySuggestion,
  canAddQuickCashPaymentMethod,
  canAdvanceOnboardingStep,
  getAvailableSubcategorySuggestions,
  getOnboardingStepValidationMessage,
  hasRequiredSubcategories,
  SUBCATEGORY_SUGGESTIONS,
} from "@/utils/onboarding";

const validDistribution = { necesidad: 50, ocio: 30, ahorro: 20 };
const oneSource = [{ id: "src-1", name: "Sueldo" }];
const oneCashMethod = [{ id: "pm-1", name: "Efectivo", type: "cash" as const }];

describe("validación de avance por paso en Onboarding", () => {
  it("paso 1 exige al menos una fuente; los ingresos fijos no bloquean", () => {
    expect(
      canAdvanceOnboardingStep({
        step: 1,
        sources: [],
        subcategories: { necesidad: [], ocio: [] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      getOnboardingStepValidationMessage({
        step: 1,
        sources: [],
        subcategories: { necesidad: [], ocio: [] },
        paymentMethods: [],
      }),
    ).toBe("Agrega al menos una fuente para continuar.");

    expect(
      canAdvanceOnboardingStep({
        step: 1,
        sources: oneSource,
        subcategories: { necesidad: [], ocio: [] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(true);
  });

  it("paso 2 exige al menos una subcategoría en Necesidad y una en Ocio; necesidades esenciales son opcionales", () => {
    expect(hasRequiredSubcategories({ necesidad: [], ocio: [] })).toBe(false);
    expect(hasRequiredSubcategories({ necesidad: ["Alimentación"], ocio: [] })).toBe(false);
    expect(hasRequiredSubcategories({ necesidad: [], ocio: ["Salidas"] })).toBe(false);
    expect(hasRequiredSubcategories({ necesidad: ["   "], ocio: ["Salidas"] })).toBe(false);
    expect(
      hasRequiredSubcategories({ necesidad: ["Alimentación"], ocio: ["Salidas"] }),
    ).toBe(true);

    expect(
      canAdvanceOnboardingStep({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: [], ocio: [] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      getOnboardingStepValidationMessage({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: [], ocio: [] },
        paymentMethods: [],
      }),
    ).toContain("Necesidad y una en Ocio");

    expect(
      canAdvanceOnboardingStep({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: [] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      getOnboardingStepValidationMessage({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: [] },
        paymentMethods: [],
      }),
    ).toContain("Ocio");

    expect(
      canAdvanceOnboardingStep({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: [], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      getOnboardingStepValidationMessage({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: [], ocio: ["Salidas"] },
        paymentMethods: [],
      }),
    ).toContain("Necesidad");

    expect(
      canAdvanceOnboardingStep({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(true);
    expect(
      getOnboardingStepValidationMessage({
        step: 2,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        paymentMethods: [],
      }),
    ).toBeNull();
  });

  it("paso 3 valida reparto, referencia opcional y déficit reconocido", () => {
    expect(
      canAdvanceOnboardingStep({
        step: 3,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: { necesidad: 50, ocio: 30, ahorro: 10 },
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      canAdvanceOnboardingStep({
        step: 3,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
        referenceApplies: true,
        referenceIncomeInvalid: true,
      }),
    ).toBe(false);
    expect(
      canAdvanceOnboardingStep({
        step: 3,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
        hasDeficit: true,
        deficitAcknowledged: false,
      }),
    ).toBe(false);
    expect(
      canAdvanceOnboardingStep({
        step: 3,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
        hasDeficit: true,
        deficitAcknowledged: true,
      }),
    ).toBe(true);
  });

  it("paso 4 exige al menos un método de pago para terminar", () => {
    expect(
      canAdvanceOnboardingStep({
        step: 4,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: [],
      }),
    ).toBe(false);
    expect(
      getOnboardingStepValidationMessage({
        step: 4,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        paymentMethods: [],
      }),
    ).toBe("Agrega al menos un método de pago para continuar.");

    expect(
      canAdvanceOnboardingStep({
        step: 4,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        distribution: validDistribution,
        paymentMethods: oneCashMethod,
      }),
    ).toBe(true);
    expect(
      getOnboardingStepValidationMessage({
        step: 4,
        sources: oneSource,
        subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        paymentMethods: oneCashMethod,
      }),
    ).toBeNull();
  });
});

describe("sugerencias de subcategorías y opción rápida Efectivo", () => {
  it("expone las sugerencias esperadas y filtra duplicados sin distinguir mayúsculas", () => {
    expect(SUBCATEGORY_SUGGESTIONS.necesidad).toEqual([
      "Alimentación",
      "Transporte",
      "Servicios",
    ]);
    expect(SUBCATEGORY_SUGGESTIONS.ocio).toEqual(["Salidas", "Suscripciones"]);

    expect(
      getAvailableSubcategorySuggestions("necesidad", ["alimentación"]),
    ).toEqual(["Transporte", "Servicios"]);
    expect(
      addSubcategorySuggestion(["Transporte"], "transporte"),
    ).toEqual(["Transporte"]);
    expect(
      addSubcategorySuggestion(["Transporte"], "Alimentación"),
    ).toEqual(["Transporte", "Alimentación"]);
  });

  it("permite agregar Efectivo en un toque sin duplicarlo", () => {
    expect(canAddQuickCashPaymentMethod([])).toBe(true);
    const added = addQuickCashPaymentMethod([], "pm-cash-1");
    expect(added).toEqual([{ id: "pm-cash-1", name: "Efectivo", type: "cash" }]);
    expect(canAddQuickCashPaymentMethod(added)).toBe(false);
    expect(
      canAddQuickCashPaymentMethod([
        { id: "pm-other", name: "efectivo", type: "cash" },
      ]),
    ).toBe(false);
    expect(addQuickCashPaymentMethod(added, "pm-cash-2")).toEqual(added);
  });

  it("renderiza sugerencias en Step3Subcategories y opción rápida + Efectivo en Step4PaymentMethods", () => {
    const subHtmlEmpty = renderToStaticMarkup(
      createElement(Step3Subcategories, {
        data: { necesidad: [], ocio: [] },
        essentialNeeds: [],
        onChange: () => {},
      }),
    );
    expect(subHtmlEmpty).toContain("+ Alimentación");
    expect(subHtmlEmpty).toContain("+ Transporte");
    expect(subHtmlEmpty).toContain("+ Servicios");
    expect(subHtmlEmpty).toContain("+ Salidas");
    expect(subHtmlEmpty).toContain("+ Suscripciones");

    const subHtmlPartial = renderToStaticMarkup(
      createElement(Step3Subcategories, {
        data: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
        essentialNeeds: [],
        onChange: () => {},
      }),
    );
    expect(subHtmlPartial).not.toContain("+ Alimentación");
    expect(subHtmlPartial).toContain("+ Transporte");
    expect(subHtmlPartial).not.toContain("+ Salidas");
    expect(subHtmlPartial).toContain("+ Suscripciones");

    const pmHtmlEmpty = renderToStaticMarkup(
      createElement(Step4PaymentMethods, {
        data: [],
        onChange: () => {},
      }),
    );
    expect(pmHtmlEmpty).toContain("+ Efectivo");

    const pmHtmlWithCash = renderToStaticMarkup(
      createElement(Step4PaymentMethods, {
        data: oneCashMethod,
        onChange: () => {},
      }),
    );
    expect(pmHtmlWithCash).not.toContain("+ Efectivo");
  });
});
