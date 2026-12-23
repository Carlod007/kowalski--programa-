import type { PaymentMethod, Source } from "@/types/user";
import type { Distribution } from "@/types/transaction";
import { hasDuplicateCatalogName } from "@/utils/masterTables";

export const ONBOARDING_TOTAL_STEPS = 4;

export const SUBCATEGORY_SUGGESTIONS: Record<
  "necesidad" | "ocio",
  readonly string[]
> = {
  necesidad: ["Alimentación", "Transporte", "Servicios"],
  ocio: ["Salidas", "Suscripciones"],
};

export const QUICK_CASH_PAYMENT_METHOD_NAME = "Efectivo";

export type OnboardingValidationInput = {
  step: number;
  sources: readonly Source[];
  subcategories: Record<"necesidad" | "ocio", readonly string[]>;
  distribution: Distribution;
  paymentMethods: readonly PaymentMethod[];
  referenceApplies?: boolean;
  referenceIncomeInvalid?: boolean;
  hasDeficit?: boolean;
  deficitAcknowledged?: boolean;
  necesidadMeetsMinimum?: boolean;
};

export function hasRequiredSubcategories(
  subcategories: Record<"necesidad" | "ocio", readonly string[]>,
): boolean {
  const hasNecesidad = subcategories.necesidad.some(
    (name) => name.trim().length > 0,
  );
  const hasOcio = subcategories.ocio.some((name) => name.trim().length > 0);
  return hasNecesidad && hasOcio;
}

export function getOnboardingStepValidationMessage(
  input: Pick<
    OnboardingValidationInput,
    "step" | "sources" | "subcategories" | "paymentMethods"
  >,
): string | null {
  if (input.step === 1 && input.sources.length === 0) {
    return "Agrega al menos una fuente para continuar.";
  }
  if (input.step === 2 && !hasRequiredSubcategories(input.subcategories)) {
    const missingNecesidad = !input.subcategories.necesidad.some(
      (name) => name.trim().length > 0,
    );
    const missingOcio = !input.subcategories.ocio.some(
      (name) => name.trim().length > 0,
    );
    if (missingNecesidad && missingOcio) {
      return "Agrega al menos una subcategoría en Necesidad y una en Ocio para continuar.";
    }
    if (missingNecesidad) {
      return "Agrega al menos una subcategoría en Necesidad para continuar.";
    }
    return "Agrega al menos una subcategoría en Ocio para continuar.";
  }
  if (input.step === 4 && input.paymentMethods.length === 0) {
    return "Agrega al menos un método de pago para continuar.";
  }
  return null;
}

export function canAdvanceOnboardingStep(
  input: OnboardingValidationInput,
): boolean {
  if (input.step === 1) {
    return input.sources.length > 0;
  }
  if (input.step === 2) {
    return hasRequiredSubcategories(input.subcategories);
  }
  if (input.step === 3) {
    const distributionValid =
      input.distribution.necesidad +
        input.distribution.ocio +
        input.distribution.ahorro ===
      100;
    const referenceOk =
      !input.referenceApplies || !input.referenceIncomeInvalid;
    const minOk = input.hasDeficit
      ? Boolean(input.deficitAcknowledged)
      : input.necesidadMeetsMinimum !== false;
    return referenceOk && distributionValid && minOk;
  }
  if (input.step === 4) {
    return input.paymentMethods.length > 0;
  }
  return false;
}

export function getAvailableSubcategorySuggestions(
  category: "necesidad" | "ocio",
  existingNames: readonly string[],
): string[] {
  return SUBCATEGORY_SUGGESTIONS[category].filter(
    (suggestion) => !hasDuplicateCatalogName([...existingNames], suggestion),
  );
}

export function addSubcategorySuggestion(
  existingNames: readonly string[],
  suggestion: string,
): string[] {
  const trimmed = suggestion.trim();
  if (!trimmed) return [...existingNames];
  if (hasDuplicateCatalogName([...existingNames], trimmed)) {
    return [...existingNames];
  }
  return [...existingNames, trimmed];
}

export function canAddQuickCashPaymentMethod(
  existingMethods: readonly PaymentMethod[],
): boolean {
  return !hasDuplicateCatalogName(
    existingMethods.map((method) => method.name),
    QUICK_CASH_PAYMENT_METHOD_NAME,
  );
}

export function addQuickCashPaymentMethod(
  existingMethods: readonly PaymentMethod[],
  id: string = crypto.randomUUID(),
): PaymentMethod[] {
  if (!canAddQuickCashPaymentMethod(existingMethods)) {
    return [...existingMethods];
  }
  return [
    ...existingMethods,
    {
      id,
      name: QUICK_CASH_PAYMENT_METHOD_NAME,
      type: "cash",
    },
  ];
}
