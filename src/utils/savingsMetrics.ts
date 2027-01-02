import type { Month, MonthCaps } from "@/types/month";
import type { ExpenseTransaction } from "@/types/transaction";
import type { Movement } from "@/types/movement";
import { getMonthRemainders } from "@/utils/monthRemainders";
import { toIntCents } from "@/utils/currency";

export type MonthSavingsMetrics = {
  /** a) Entradas a Ahorro del mes: reparto inicial + directos + traslados hacia Ahorro + (cerrado ? ocioToAhorroCents : 0) */
  inflowsCents: number | null;
  /** b) Salidas de Ahorro del mes: traslados fuera + compras de metas + retiros de fondos + pagos de deuda desde Ahorro + (cerrado ? coveredBySavingsCents : 0) */
  outflowsCents: number | null;
  /** c) Flujo neto de Ahorro del mes = a - b */
  netFlowCents: number | null;
  /** d) Numerador de la tasa de ahorro efectiva = flujo neto sin aportes directos */
  netWithoutDirectCents: number | null;
  /** d) Tasa de ahorro efectiva del mes en texto con 1 decimal (ej. "18.5") o null si no aplica */
  effectiveSavingsRatePct: string | null;
  isRateDeterminable: boolean;
  /** Desglose de entradas/salidas */
  initialSplitAhorroCents: number;
  directSavingsCents: number;
  movedToAhorroCents: number;
  movedOutOfAhorroCents: number;
  ahorroExpensesCents: number;
  closingOcioToAhorroCents: number;
  closingNecesidadToAhorroCents?: number;
  closingDeficitCoveredCents: number;
  untrackedCents: number;
  isUntrackedDeterminable: boolean;
  /** Déficit pendiente en Necesidad u Ocio (ownedCap - ownedSpent < 0 en alguno o netDeficitCents > 0) */
  hasEnvelopeDeficit: boolean;
  envelopeDeficitWarning: string | null;
};

export const SAVINGS_DEFICIT_WARNING_COPY =
  "Este mes gastaste más de lo que ingresó; el ahorro mostrado no refleja ese déficit";

export const SAVINGS_PARTIAL_DEFICIT_WARNING_COPY =
  "Este mes gastaste más de lo que ingresó; parte del déficit quedó sin cubrir y no se refleja en el ahorro";

export type ComputeMonthSavingsMetricsInput = {
  month: Pick<
    Month,
    | "ahorroContributedCents"
    | "totalIncomeCents"
    | "directSavingsCents"
    | "closed"
    | "remainder"
    | "capsCents"
    | "spentCents"
    | "borrowedCapsCents"
    | "loanFundedSpentCents"
    | "carriedDeficitCents"
  >;
  initialSplitAhorroCents: number;
  isInitialSplitDeterminable: boolean;
  movements: Movement[] | null;
  expenses: ExpenseTransaction[] | null;
};

export function hasMonthEnvelopeDeficit(
  month: Pick<
    Month,
    | "capsCents"
    | "spentCents"
    | "borrowedCapsCents"
    | "loanFundedSpentCents"
    | "carriedDeficitCents"
    | "closed"
    | "remainder"
  >,
): boolean {
  const borrowedCaps: MonthCaps = month.borrowedCapsCents ?? {
    necesidad: 0,
    ocio: 0,
  };
  const loanFundedSpent: MonthCaps = month.loanFundedSpentCents ?? {
    necesidad: 0,
    ocio: 0,
  };
  const carriedDeficit = month.carriedDeficitCents ?? 0;
  const necOwnedCap = Math.max(
    0,
    month.capsCents.necesidad - borrowedCaps.necesidad,
  );
  const necOwnedSpent = Math.max(
    0,
    month.spentCents.necesidad - loanFundedSpent.necesidad,
  );
  const ocioOwnedCap = Math.max(0, month.capsCents.ocio - borrowedCaps.ocio);
  const ocioOwnedSpent = Math.max(
    0,
    month.spentCents.ocio - loanFundedSpent.ocio,
  );

  const rawNec = necOwnedCap - necOwnedSpent - carriedDeficit;
  const rawOcio = ocioOwnedCap - ocioOwnedSpent;

  if (month.closed) {
    const computed = getMonthRemainders(month);
    const netDeficit =
      month.remainder?.netDeficitCents ?? computed.netDeficitCents;
    return netDeficit > 0 || rawNec < 0 || rawOcio < 0;
  }

  return rawNec < 0 || rawOcio < 0;
}

/**
 * Única fuente de verdad para las métricas de Ahorro de un mes:
 * a) Entradas = reparto inicial real + aportes directos + traslados hacia Ahorro + (cerrado ? ocioToAhorroCents : 0) + ajuste legacy positivo si existiera
 * b) Salidas = traslados fuera de Ahorro + compras de metas + retiros de fondos + pagos de deuda desde Ahorro + (cerrado ? coveredBySavingsCents : 0)
 * c) Flujo neto = a - b
 * d) Tasa de ahorro efectiva = (flujo neto sin aportes directos) / totalIncomeCents
 */
export function computeMonthSavingsMetrics(
  input: ComputeMonthSavingsMetricsInput,
): MonthSavingsMetrics {
  const {
    month,
    initialSplitAhorroCents,
    isInitialSplitDeterminable,
    movements,
    expenses,
  } = input;

  const directSavingsCents = month.directSavingsCents ?? 0;

  const movedToAhorroCents = (movements ?? []).reduce((sum, m) => {
    if (m.kind === "closed_month_adjustment") {
      return m.category === "ahorro" && (m.deltaCents ?? 0) > 0
        ? sum + (m.deltaCents ?? m.amountCents)
        : sum;
    }
    return m.destination === "ahorro" ? sum + m.amountCents : sum;
  }, 0);
  const movedOutOfAhorroCents = (movements ?? []).reduce((sum, m) => {
    if (m.kind === "closed_month_adjustment") {
      return m.category === "ahorro" && (m.deltaCents ?? 0) < 0
        ? sum + Math.abs(m.deltaCents ?? -m.amountCents)
        : sum;
    }
    return m.origin === "ahorro" ? sum + m.amountCents : sum;
  }, 0);

  const ahorroExpenses = (expenses ?? []).filter(
    (tx) => tx.category === "ahorro",
  );
  const ahorroExpensesCents = ahorroExpenses.reduce(
    (sum, tx) => sum + tx.amountCents,
    0,
  );

  const closingOcioRaw = month.closed
    ? month.remainder?.ocioToAhorroCents
    : 0;
  const isClosingDeterminable = Number.isInteger(closingOcioRaw);
  const closingOcioToAhorroCents = isClosingDeterminable ? closingOcioRaw! : 0;
  const closingNecesidadToAhorroCents = month.closed
    ? (month.remainder?.necesidadSweptToAhorroCents ?? 0)
    : 0;
  const closingCoveredRaw = month.closed
    ? (month.remainder?.coveredBySavingsCents ?? 0)
    : 0;
  const isClosingCoveredDeterminable =
    Number.isInteger(closingCoveredRaw) && closingCoveredRaw >= 0;
  const closingDeficitCoveredCents = isClosingCoveredDeterminable
    ? toIntCents(closingCoveredRaw)
    : 0;

  const baseHasEnvelopeDeficit = hasMonthEnvelopeDeficit(month);
  let hasEnvelopeDeficit = baseHasEnvelopeDeficit;
  let envelopeDeficitWarning: string | null = baseHasEnvelopeDeficit
    ? SAVINGS_DEFICIT_WARNING_COPY
    : null;

  if (
    month.closed &&
    month.remainder?.deficitResolution === "covered_by_savings" &&
    isClosingCoveredDeterminable
  ) {
    const netDeficit =
      month.remainder.netDeficitCents ??
      getMonthRemainders(month).netDeficitCents;
    const uncoveredDeficit =
      month.remainder.uncoveredDeficitCents ??
      Math.max(0, netDeficit - closingDeficitCoveredCents);
    if (
      netDeficit > 0 &&
      uncoveredDeficit === 0 &&
      closingDeficitCoveredCents >= netDeficit
    ) {
      hasEnvelopeDeficit = false;
      envelopeDeficitWarning = null;
    } else if (netDeficit > 0 && closingDeficitCoveredCents > 0) {
      hasEnvelopeDeficit = true;
      envelopeDeficitWarning = SAVINGS_PARTIAL_DEFICIT_WARNING_COPY;
    }
  }

  // Diferencia entre ahorroContributedCents y las entradas conocidas del mes.
  // - Documentos anteriores a F3 no decrementaban ahorroContributedCents al
  //   sacar dinero de Ahorro (rawInputsWithoutOut).
  // - Documentos desde F3 sí decrementan ahorroContributedCents al trasladar
  //   fuera de Ahorro (hasta 0).
  // Solo existe un ajuste no registrado si ahorroContributedCents no coincide
  // con ninguna de esas dos contabilizaciones válidas.
  const rawInputsWithoutOut =
    initialSplitAhorroCents + movedToAhorroCents + directSavingsCents;
  const expectedContributedWithOut = Math.max(
    0,
    rawInputsWithoutOut - movedOutOfAhorroCents,
  );
  const matchesF3Contributed =
    month.ahorroContributedCents === expectedContributedWithOut;
  const matchesLegacyContributed =
    month.ahorroContributedCents === rawInputsWithoutOut;

  const untrackedCents =
    matchesF3Contributed || matchesLegacyContributed
      ? 0
      : month.ahorroContributedCents - rawInputsWithoutOut;
  const isUntrackedDeterminable =
    isInitialSplitDeterminable && untrackedCents >= 0;

  const validMovementAmounts =
    movements !== null &&
    movements.every(
      (m) => Number.isInteger(m.amountCents) && m.amountCents >= 0,
    );
  const validExpenseAmounts =
    expenses !== null &&
    ahorroExpenses.every(
      (tx) => Number.isInteger(tx.amountCents) && tx.amountCents >= 0,
    );

  const canComputeFullFlow =
    isInitialSplitDeterminable &&
    isUntrackedDeterminable &&
    isClosingDeterminable &&
    isClosingCoveredDeterminable &&
    validMovementAmounts &&
    validExpenseAmounts &&
    Number.isInteger(month.ahorroContributedCents);

  if (!canComputeFullFlow) {
    return {
      inflowsCents: null,
      outflowsCents: null,
      netFlowCents: null,
      netWithoutDirectCents: null,
      effectiveSavingsRatePct: null,
      isRateDeterminable: false,
      initialSplitAhorroCents,
      directSavingsCents,
      movedToAhorroCents,
      movedOutOfAhorroCents,
      ahorroExpensesCents,
      closingOcioToAhorroCents,
      closingNecesidadToAhorroCents,
      closingDeficitCoveredCents,
      untrackedCents,
      isUntrackedDeterminable,
      hasEnvelopeDeficit,
      envelopeDeficitWarning,
    };
  }

  // a) Entradas del mes (incluye untrackedCents legacy si > 0 para conservar el centavo exacto)
  const inflowsCents =
    initialSplitAhorroCents +
    directSavingsCents +
    movedToAhorroCents +
    closingOcioToAhorroCents +
    closingNecesidadToAhorroCents +
    untrackedCents;

  // b) Salidas del mes
  const outflowsCents = toIntCents(
    movedOutOfAhorroCents + ahorroExpensesCents + closingDeficitCoveredCents,
  );

  // c) Flujo neto del mes = a - b
  const netFlowCents = toIntCents(inflowsCents - outflowsCents);

  // d) Tasa de ahorro efectiva del mes = (flujo neto sin aportes directos) / totalIncomeCents
  const netWithoutDirectCents = toIntCents(netFlowCents - directSavingsCents);
  const isRateDeterminable = isInitialSplitDeterminable && untrackedCents === 0;
  const effectiveSavingsRatePct =
    isRateDeterminable && month.totalIncomeCents > 0
      ? ((netWithoutDirectCents / month.totalIncomeCents) * 100).toFixed(1)
      : null;

  return {
    inflowsCents,
    outflowsCents,
    netFlowCents,
    netWithoutDirectCents,
    effectiveSavingsRatePct,
    isRateDeterminable,
    initialSplitAhorroCents,
    directSavingsCents,
    movedToAhorroCents,
    movedOutOfAhorroCents,
    ahorroExpensesCents,
    closingOcioToAhorroCents,
    closingNecesidadToAhorroCents,
    closingDeficitCoveredCents,
    untrackedCents,
    isUntrackedDeterminable,
    hasEnvelopeDeficit,
    envelopeDeficitWarning,
  };
}

/**
 * Etiqueta legible para la tasa de ahorro sobre ingresos repartidos (excluye
 * aportes directos a Ahorro). Aclara cuando el resultado es negativo solo por
 * excluir aportes directos mientras el flujo neto total del mes sigue >= 0.
 */
export function formatAhorroActualLabel(input: {
  isAhorroActualDeterminable: boolean;
  netContributionCents: number;
  netFlowCents: number | null;
  directSavingsCents: number;
  ahorroActualPct: string | null;
}): string {
  if (!input.isAhorroActualDeterminable) {
    return "No determinable";
  }
  if (input.netContributionCents < 0) {
    if (
      input.directSavingsCents > 0 &&
      input.netFlowCents !== null &&
      input.netFlowCents >= 0
    ) {
      return "Negativo sin aportes directos";
    }
    return "Aporte neto negativo";
  }
  if (input.ahorroActualPct !== null) {
    return `${input.ahorroActualPct}%`;
  }
  return "—";
}

/**
 * Relación entre el tope propio de un sobre y los ingresos repartidos del mes.
 * Nunca muestra `0.0%` cuando no hay ingresos repartidos pero sí existe tope
 * propio (por traslados o excedente heredado).
 */
export function formatEnvelopeCapVsIncome(
  ownedCapCents: number,
  totalIncomeCents: number,
): { value: string; note: string | null } {
  if (totalIncomeCents <= 0) {
    if (ownedCapCents > 0) {
      return {
        value: "Sin ingresos repartidos",
        note: "Incluye traslados o heredado",
      };
    }
    return { value: "0.0%", note: null };
  }
  const pct = ((ownedCapCents / totalIncomeCents) * 100).toFixed(1);
  if (ownedCapCents > totalIncomeCents) {
    return {
      value: `${pct}%`,
      note: "Incluye traslados o heredado",
    };
  }
  return { value: `${pct}%`, note: null };
}
