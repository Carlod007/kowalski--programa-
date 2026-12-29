import type { CreditCardStatementSummary } from "@/types/creditCard";
import { toIntCents } from "@/utils/currency";
import { addMonthsToDate } from "@/utils/loans";

/** Máximo permitido para TEA: 50,000 bps = 500.00%. */
export const MAX_ANNUAL_RATE_BPS = 50000;

/** Máximo de cuotas para simular o convertir deuda revolvente. */
export const MAX_REVOLVING_INSTALLMENTS = 60;

const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export type NextCycleInterestBasis =
  | "paid_in_full"
  | "unpaid_statement"
  | "current_debt";

export type EstimateNextCycleInterestInput = {
  currentDebtCents: number;
  annualRateBps?: number | null;
  activeStatement?: Pick<
    CreditCardStatementSummary,
    "totalPaymentCents" | "paidCents"
  > | null;
};

export type NextCycleInterestEstimate = {
  basis: NextCycleInterestBasis;
  revolvingBaseCents: number;
  annualRateBps: number;
  monthlyRate: number;
  estimatedInterestCents: number;
  projectedBalanceCents: number;
};

export type BuildRevolvingInstallmentPlanInput = {
  principalCents: number;
  annualRateBps: number;
  installmentCount: number;
  firstDueDate: string;
};

export type RevolvingInstallmentItem = {
  number: number;
  dueDate: string;
  startingBalanceCents: number;
  principalCents: number;
  interestCents: number;
  totalCents: number;
  endingBalanceCents: number;
};

export type RevolvingInstallmentPlan = {
  principalCents: number;
  totalInterestCents: number;
  totalPaymentCents: number;
  estimatedMonthlyPaymentCents: number;
  annualRateBps: number;
  monthlyRate: number;
  installmentCount: number;
  installments: RevolvingInstallmentItem[];
};

function isStrictNonNegInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    !Object.is(value, -0) &&
    value >= 0
  );
}

function isStrictPositiveInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0
  );
}

/**
 * Valida que `value` sea una TEA entera en puntos básicos (`0..50000`, sin `-0`).
 */
export function isValidAnnualRateBps(value: unknown): value is number {
  return isStrictNonNegInt(value) && value <= MAX_ANNUAL_RATE_BPS;
}

/**
 * Convierte un porcentaje anual (ej. `55.5` -> `5550` bps) a entero sin `-0`.
 * Devuelve `null` si no es finito, es `-0` o queda fuera de `0..500.00%`.
 */
export function percentToAnnualRateBps(percent: number): number | null {
  if (
    typeof percent !== "number" ||
    !Number.isFinite(percent) ||
    Object.is(percent, -0)
  ) {
    return null;
  }
  const maxPercent = MAX_ANNUAL_RATE_BPS / 100;
  if (percent < 0 || percent > maxPercent) {
    return null;
  }
  const bps = toIntCents(percent * 100);
  if (!isValidAnnualRateBps(bps)) {
    return null;
  }
  return bps;
}

/**
 * Formatea una TEA en puntos básicos con hasta 2 decimales limpios
 * (ej. `5550` -> `"55.5%"`, `6000` -> `"60%"`, `5525` -> `"55.25%"`),
 * o `"No disponible"` si el valor no es válido.
 */
export function formatAnnualRateBps(bps: number | null | undefined): string {
  if (!isValidAnnualRateBps(bps)) {
    return "No disponible";
  }
  const normalized = toIntCents(bps);
  const whole = Math.floor(normalized / 100);
  const fraction = normalized % 100;
  if (fraction === 0) {
    return `${whole}%`;
  }
  if (fraction % 10 === 0) {
    return `${whole}.${fraction / 10}%`;
  }
  return `${whole}.${String(fraction).padStart(2, "0")}%`;
}

/**
 * Convierte TEA (en puntos básicos) a Tasa Efectiva Mensual (TEM) según
 * fórmula efectiva SBS Perú: `TEM = (1 + TEA)^(1/12) - 1` (nunca `TEA / 12`).
 */
export function teaBpsToMonthlyRate(annualRateBps: number): number | null {
  if (!isValidAnnualRateBps(annualRateBps)) {
    return null;
  }
  if (annualRateBps === 0) {
    return 0;
  }
  return Math.pow(1 + annualRateBps / 10000, 1 / 12) - 1;
}

/**
 * Valida una fecha calendario real en formato `YYYY-MM-DD` (rechaza fechas
 * inexistentes como `2027-02-30` o `2027-13-01`).
 */
export function isValidIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/**
 * Estima el interés revolvente del siguiente ciclo a partir de la deuda actual,
 * el estado de cuenta activo (si existe) y la TEA configurada.
 *
 * Nunca inventa una TEA ni sustituye entradas inválidas por `0`.
 */
export function estimateNextCycleInterest(
  input: EstimateNextCycleInterestInput,
): NextCycleInterestEstimate | null {
  const { currentDebtCents, annualRateBps, activeStatement } = input;

  if (!isValidAnnualRateBps(annualRateBps)) {
    return null;
  }
  if (!isStrictNonNegInt(currentDebtCents)) {
    return null;
  }
  if (activeStatement !== undefined && activeStatement !== null) {
    if (
      !isStrictNonNegInt(activeStatement.totalPaymentCents) ||
      !isStrictNonNegInt(activeStatement.paidCents)
    ) {
      return null;
    }
  }

  const monthlyRate = teaBpsToMonthlyRate(annualRateBps);
  if (monthlyRate === null) {
    return null;
  }

  let basis: NextCycleInterestBasis;
  let revolvingBaseCents: number;

  if (activeStatement !== undefined && activeStatement !== null) {
    const unpaidStatement = toIntCents(
      Math.max(0, activeStatement.totalPaymentCents - activeStatement.paidCents),
    );
    if (unpaidStatement === 0) {
      basis = "paid_in_full";
      revolvingBaseCents = 0;
    } else {
      basis = "unpaid_statement";
      revolvingBaseCents = toIntCents(
        Math.min(currentDebtCents, unpaidStatement),
      );
    }
  } else {
    basis = "current_debt";
    revolvingBaseCents = toIntCents(currentDebtCents);
  }

  const estimatedInterestCents =
    basis === "paid_in_full"
      ? 0
      : toIntCents(Math.round(revolvingBaseCents * monthlyRate));
  const projectedBalanceCents = toIntCents(
    revolvingBaseCents + estimatedInterestCents,
  );

  return {
    basis,
    revolvingBaseCents,
    annualRateBps: toIntCents(annualRateBps),
    monthlyRate,
    estimatedInterestCents,
    projectedBalanceCents,
  };
}

/**
 * Construye un cronograma de cuotas fijas mensuales (sistema francés) en
 * centavos enteros a partir de una deuda revolvente.
 *
 * Los totales devueltos se obtienen sumando las cuotas emitidas sin forzar
 * cuadres, absorbiendo el residuo de redondeo en la última cuota para que
 * `endingBalanceCents === 0`.
 */
export function buildRevolvingInstallmentPlan(
  input: BuildRevolvingInstallmentPlanInput,
): RevolvingInstallmentPlan | null {
  const { principalCents, annualRateBps, installmentCount, firstDueDate } =
    input;

  if (!isStrictPositiveInt(principalCents)) {
    return null;
  }
  if (!isValidAnnualRateBps(annualRateBps)) {
    return null;
  }
  if (
    !isStrictPositiveInt(installmentCount) ||
    installmentCount > MAX_REVOLVING_INSTALLMENTS
  ) {
    return null;
  }
  if (!isValidIsoCalendarDate(firstDueDate)) {
    return null;
  }

  const monthlyRate = teaBpsToMonthlyRate(annualRateBps);
  if (monthlyRate === null) {
    return null;
  }

  const normalizedPrincipal = toIntCents(principalCents);
  const installments: RevolvingInstallmentItem[] = [];

  if (annualRateBps === 0) {
    if (installmentCount > normalizedPrincipal) {
      return null;
    }
    const basePrincipal = Math.floor(normalizedPrincipal / installmentCount);
    const remainder = normalizedPrincipal - basePrincipal * installmentCount;
    let remainingBalance = normalizedPrincipal;

    for (let index = 0; index < installmentCount; index++) {
      const startingBalanceCents = remainingBalance;
      const itemPrincipal = toIntCents(
        basePrincipal + (index === installmentCount - 1 ? remainder : 0),
      );
      const endingBalanceCents = toIntCents(
        startingBalanceCents - itemPrincipal,
      );
      installments.push({
        number: index + 1,
        dueDate: addMonthsToDate(firstDueDate, index),
        startingBalanceCents,
        principalCents: itemPrincipal,
        interestCents: 0,
        totalCents: itemPrincipal,
        endingBalanceCents,
      });
      remainingBalance = endingBalanceCents;
    }
  } else {
    const factor = Math.pow(1 + monthlyRate, installmentCount);
    const rawPayment =
      (normalizedPrincipal * monthlyRate * factor) / (factor - 1);
    const firstInterest = toIntCents(
      Math.round(normalizedPrincipal * monthlyRate),
    );
    const roundedPayment = toIntCents(Math.round(rawPayment));
    const scheduledPayment =
      roundedPayment <= firstInterest
        ? toIntCents(Math.max(Math.ceil(rawPayment), firstInterest + 1))
        : roundedPayment;

    let remainingBalance = normalizedPrincipal;

    for (let index = 0; index < installmentCount; index++) {
      if (remainingBalance <= 0) {
        break;
      }
      const startingBalanceCents = remainingBalance;
      const interestCents = toIntCents(
        Math.round(startingBalanceCents * monthlyRate),
      );

      let itemPrincipal: number;
      if (index === installmentCount - 1) {
        itemPrincipal = startingBalanceCents;
      } else {
        const targetTotal = Math.max(scheduledPayment, interestCents + 1);
        const rawPrincipal = targetTotal - interestCents;
        itemPrincipal = toIntCents(
          Math.min(startingBalanceCents, rawPrincipal),
        );
      }

      const totalCents = toIntCents(itemPrincipal + interestCents);
      const endingBalanceCents = toIntCents(
        startingBalanceCents - itemPrincipal,
      );

      installments.push({
        number: index + 1,
        dueDate: addMonthsToDate(firstDueDate, index),
        startingBalanceCents,
        principalCents: itemPrincipal,
        interestCents,
        totalCents,
        endingBalanceCents,
      });

      remainingBalance = endingBalanceCents;
    }
  }

  if (installments.length === 0) {
    return null;
  }

  let sumPrincipalCents = 0;
  let sumInterestCents = 0;
  let sumTotalCents = 0;
  for (const item of installments) {
    sumPrincipalCents = toIntCents(sumPrincipalCents + item.principalCents);
    sumInterestCents = toIntCents(sumInterestCents + item.interestCents);
    sumTotalCents = toIntCents(sumTotalCents + item.totalCents);
  }

  return {
    principalCents: sumPrincipalCents,
    totalInterestCents: sumInterestCents,
    totalPaymentCents: sumTotalCents,
    estimatedMonthlyPaymentCents: installments[0].totalCents,
    annualRateBps: toIntCents(annualRateBps),
    monthlyRate,
    installmentCount: toIntCents(installments.length),
    installments,
  };
}
