import type { Month, DeficitResolution } from "@/types/month";
import type { Movement } from "@/types/movement";
import type { Distribution, ExpenseTransaction } from "@/types/transaction";
import type { ClosingPolicy } from "@/types/user";
import { toIntCents } from "@/utils/currency";
import { getMonthRemainders } from "@/utils/monthRemainders";
import { applyClosingPolicy, getClosingPolicy } from "@/utils/closingPolicy";
import { computeMonthSavingsMetrics } from "@/utils/savingsMetrics";

export type ClosingMissingDataReason =
  | "closed_without_remainder"
  | "incomplete_remainder"
  | "invalid_initial_split"
  | "missing_movements"
  | "invalid_movements"
  | "missing_expenses"
  | "invalid_expenses"
  | "invalid_month_amounts";

export type ClosingReconciliationInput = {
  month: Pick<
    Month,
    | "totalIncomeCents"
    | "directSavingsCents"
    | "capsCents"
    | "spentCents"
    | "ahorroContributedCents"
    | "closed"
    | "remainder"
    | "inheritedNecesidadCents"
    | "inheritedOcioCents"
    | "carriedDeficitCents"
    | "borrowedCapsCents"
    | "loanFundedSpentCents"
  >;
  /** Reparto inicial real en centavos (ingresos no directos), o null si no es determinable. */
  initialSplit: Distribution | null;
  /** Movimientos del mes (traslados y ajustes de mes cerrado), o null si no se pudieron leer. */
  movements: Movement[] | null;
  /** Egresos del mes, o null si no se pudieron leer. */
  expenses: ExpenseTransaction[] | null;
  /** Política de cierre del perfil (aplicada solo cuando month.closed === false). */
  closingPolicy?: Partial<ClosingPolicy> | null;
};

export type ClosingSavingsTransfers = {
  toAhorroFromNecesidadCents: number;
  toAhorroFromOcioCents: number;
  toAhorroTotalCents: number;
  fromAhorroToNecesidadCents: number;
  fromAhorroToOcioCents: number;
  fromAhorroTotalCents: number;
  necesidadToOcioCents: number;
  ocioToNecesidadCents: number;
};

export type ClosingAdjustmentsBreakdown = {
  necesidadCents: number;
  ocioCents: number;
  ahorroCents: number;
  totalCents: number;
};

export type ClosingOwnAvailable = {
  totalIncomeCents: number | null;
  directSavingsCents: number | null;
  inheritedNecesidadCents: number | null;
  inheritedOcioCents: number | null;
  inheritedTotalCents: number | null;
  carriedDeficitFromPreviousCents: number | null;
  closedAdjustmentsTotalCents: number | null;
  /** Lado izquierdo del cuadre propio: calculado independientemente del lado derecho. */
  totalCents: number | null;
};

export type ClosingOwnAllocated = {
  ownedSpentNecesidadCents: number | null;
  ownedSpentOcioCents: number | null;
  ahorroExpensesCents: number | null;
  necesidadToNextMonthCents: number | null;
  ocioToNextMonthCents: number | null;
  /** Déficit arrastrado al mes siguiente (mutuamente excluyente con uncoveredDeficitCents). */
  carriedForwardDeficitCents: number | null;
  /** Déficit pendiente sin cubrir o proyectado (mutuamente excluyente con carriedForwardDeficitCents). */
  uncoveredDeficitCents: number | null;
  /** Ahorro neto del mes (cerrado o proyectado con closingPolicy). */
  netSavingsCents: number | null;
  /** Lado derecho del cuadre propio: calculado independientemente del lado izquierdo. */
  totalCents: number | null;
};

export type ClosingSavingsBreakdown = {
  initialSplitAhorroCents: number | null;
  directSavingsCents: number | null;
  movedToAhorroCents: number | null;
  movedOutOfAhorroCents: number | null;
  ocioToAhorroCents: number | null;
  necesidadSweptToAhorroCents: number | null;
  ahorroExpensesCents: number | null;
  /** Déficit cubierto con ahorro sin asignar en el cierre (0 fuera de covered_by_savings). */
  coveredBySavingsCents: number | null;
  closedAdjustmentsAhorroCents: number | null;
  untrackedSavingsCents: number | null;
  netSavingsCents: number | null;
};

export type ClosingBorrowedReconciliation = {
  hasActivity: boolean;
  capsNecesidadCents: number | null;
  capsOcioCents: number | null;
  totalAvailableCents: number | null;
  spentNecesidadCents: number | null;
  spentOcioCents: number | null;
  remainingNecesidadCents: number | null;
  remainingOcioCents: number | null;
  totalRemainingCents: number | null;
  totalAllocatedCents: number | null;
  /** Diferencia independiente (totalAvailableCents - totalAllocatedCents), null si falta algún dato. */
  differenceCents: number | null;
  isBalanced: boolean;
};

export type ClosingReconciliation = {
  isProjection: boolean;
  initialSplit: Distribution | null;
  deficitResolution: DeficitResolution | null;
  netDeficitCents: number | null;
  /** Lado izquierdo: dinero propio disponible en el mes. */
  availableOwn: ClosingOwnAvailable;
  /** Lado derecho: destino del dinero propio del mes. */
  allocatedOwn: ClosingOwnAllocated;
  /** Detalle interno de cómo se armó el ahorro neto del mes. */
  savingsBreakdown: ClosingSavingsBreakdown;
  /** Desglose de traslados internos (no alteran el total global). */
  transfers: ClosingSavingsTransfers | null;
  /** Desglose de asientos de ajuste de meses cerrados registrados en este mes. */
  closedAdjustments: ClosingAdjustmentsBreakdown | null;
  /** Brechas por sobre (ownedCap - (init + heredado + trasladosNetos + ajustes)), sin forzar. */
  envelopeGaps: {
    necesidadCents: number | null;
    ocioCents: number | null;
  };
  /** Bloque separado de dinero prestado (nunca mezclado con ingresos ni ahorro). */
  borrowed: ClosingBorrowedReconciliation;
  /** Diferencia del cuadre propio (availableOwn.totalCents - allocatedOwn.totalCents). */
  differenceCents: number | null;
  /** true únicamente cuando differenceCents, ambas envelopeGaps y untrackedSavingsCents son 0 (null nunca cuenta como 0). */
  isBalanced: boolean;
  /** Motivos por los que algún dato no pudo determinarse. */
  missingDataReasons: ClosingMissingDataReason[];
};

const isInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

const isNonNegInt = (value: unknown): value is number =>
  isInt(value) && value >= 0;

function readOptionalNonNegInt(
  value: unknown,
): { valid: true; value: number } | { valid: false; value: null } {
  if (value === undefined) return { valid: true, value: 0 };
  if (isNonNegInt(value)) return { valid: true, value: toIntCents(value) };
  return { valid: false, value: null };
}

function readRequiredNonNegInt(
  value: unknown,
): { valid: true; value: number } | { valid: false; value: null } {
  if (isNonNegInt(value)) return { valid: true, value: toIntCents(value) };
  return { valid: false, value: null };
}

function parseInitialSplit(
  split: Distribution | null,
): { valid: true; value: Distribution } | { valid: false; value: null } {
  if (!split) return { valid: false, value: null };
  if (
    !isNonNegInt(split.necesidad) ||
    !isNonNegInt(split.ocio) ||
    !isNonNegInt(split.ahorro)
  ) {
    return { valid: false, value: null };
  }
  return {
    valid: true,
    value: {
      necesidad: toIntCents(split.necesidad),
      ocio: toIntCents(split.ocio),
      ahorro: toIntCents(split.ahorro),
    },
  };
}

function parseMovements(movements: Movement[] | null):
  | {
      status: "ok";
      transfers: ClosingSavingsTransfers;
      closedAdjustments: ClosingAdjustmentsBreakdown;
    }
  | { status: "missing" | "invalid" } {
  if (movements === null) return { status: "missing" };

  const transfers: ClosingSavingsTransfers = {
    toAhorroFromNecesidadCents: 0,
    toAhorroFromOcioCents: 0,
    toAhorroTotalCents: 0,
    fromAhorroToNecesidadCents: 0,
    fromAhorroToOcioCents: 0,
    fromAhorroTotalCents: 0,
    necesidadToOcioCents: 0,
    ocioToNecesidadCents: 0,
  };
  const closedAdjustments: ClosingAdjustmentsBreakdown = {
    necesidadCents: 0,
    ocioCents: 0,
    ahorroCents: 0,
    totalCents: 0,
  };

  for (const m of movements) {
    if (m.kind === "closed_month_adjustment") {
      if (
        !isInt(m.deltaCents) ||
        (m.category !== "necesidad" &&
          m.category !== "ocio" &&
          m.category !== "ahorro")
      ) {
        return { status: "invalid" };
      }
      const delta = toIntCents(m.deltaCents);
      if (m.category === "necesidad") closedAdjustments.necesidadCents += delta;
      else if (m.category === "ocio") closedAdjustments.ocioCents += delta;
      else closedAdjustments.ahorroCents += delta;
      continue;
    }

    if (!isNonNegInt(m.amountCents)) {
      return { status: "invalid" };
    }
    const amt = toIntCents(m.amountCents);
    if (m.origin === "necesidad" && m.destination === "ahorro") {
      transfers.toAhorroFromNecesidadCents += amt;
    } else if (m.origin === "ocio" && m.destination === "ahorro") {
      transfers.toAhorroFromOcioCents += amt;
    } else if (m.origin === "ahorro" && m.destination === "necesidad") {
      transfers.fromAhorroToNecesidadCents += amt;
    } else if (m.origin === "ahorro" && m.destination === "ocio") {
      transfers.fromAhorroToOcioCents += amt;
    } else if (m.origin === "necesidad" && m.destination === "ocio") {
      transfers.necesidadToOcioCents += amt;
    } else if (m.origin === "ocio" && m.destination === "necesidad") {
      transfers.ocioToNecesidadCents += amt;
    } else {
      return { status: "invalid" };
    }
  }

  transfers.toAhorroFromNecesidadCents = toIntCents(
    transfers.toAhorroFromNecesidadCents,
  );
  transfers.toAhorroFromOcioCents = toIntCents(transfers.toAhorroFromOcioCents);
  transfers.toAhorroTotalCents = toIntCents(
    transfers.toAhorroFromNecesidadCents + transfers.toAhorroFromOcioCents,
  );
  transfers.fromAhorroToNecesidadCents = toIntCents(
    transfers.fromAhorroToNecesidadCents,
  );
  transfers.fromAhorroToOcioCents = toIntCents(transfers.fromAhorroToOcioCents);
  transfers.fromAhorroTotalCents = toIntCents(
    transfers.fromAhorroToNecesidadCents + transfers.fromAhorroToOcioCents,
  );
  transfers.necesidadToOcioCents = toIntCents(transfers.necesidadToOcioCents);
  transfers.ocioToNecesidadCents = toIntCents(transfers.ocioToNecesidadCents);

  closedAdjustments.necesidadCents = toIntCents(
    closedAdjustments.necesidadCents,
  );
  closedAdjustments.ocioCents = toIntCents(closedAdjustments.ocioCents);
  closedAdjustments.ahorroCents = toIntCents(closedAdjustments.ahorroCents);
  closedAdjustments.totalCents = toIntCents(
    closedAdjustments.necesidadCents +
      closedAdjustments.ocioCents +
      closedAdjustments.ahorroCents,
  );

  return { status: "ok", transfers, closedAdjustments };
}

function parseAhorroExpenses(
  expenses: ExpenseTransaction[] | null,
): { status: "ok"; totalCents: number } | { status: "missing" | "invalid" } {
  if (expenses === null) return { status: "missing" };
  let total = 0;
  for (const tx of expenses) {
    if (tx.category !== "ahorro") continue;
    if (!isNonNegInt(tx.amountCents)) return { status: "invalid" };
    total += toIntCents(tx.amountCents);
  }
  return { status: "ok", totalCents: toIntCents(total) };
}

/**
 * Motor puro de cuadre contable de «Cierre de mes».
 *
 * - Reutiliza `getMonthRemainders`, `getClosingPolicy`, `applyClosingPolicy`
 *   y `computeMonthSavingsMetrics` sin duplicar reglas financieras.
 * - Calcula ambos lados de forma independiente y expone `differenceCents`
 *   (nunca fuerza el cuadre ni deduce datos faltantes por resta).
 * - Si falta un dato requerido, devuelve `null` (nunca `0`).
 * - Mantiene `carriedForwardDeficitCents` y `uncoveredDeficitCents` como
 *   mutuamente excluyentes: un mismo déficit nunca se resta dos veces.
 * - Mantiene todos los montos en centavos enteros normalizados sin `-0`.
 */
export function computeClosingReconciliation(
  input: ClosingReconciliationInput,
): ClosingReconciliation {
  const { month, movements, expenses, closingPolicy } = input;
  const isProjection = month.closed === false;
  const missingDataReasons: ClosingMissingDataReason[] = [];

  const splitParsed = parseInitialSplit(input.initialSplit);
  if (!splitParsed.valid) missingDataReasons.push("invalid_initial_split");

  const movementsParsed = parseMovements(movements);
  if (movementsParsed.status === "missing") {
    missingDataReasons.push("missing_movements");
  } else if (movementsParsed.status === "invalid") {
    missingDataReasons.push("invalid_movements");
  }

  const ahorroExpParsed = parseAhorroExpenses(expenses);
  if (ahorroExpParsed.status === "missing") {
    missingDataReasons.push("missing_expenses");
  } else if (ahorroExpParsed.status === "invalid") {
    missingDataReasons.push("invalid_expenses");
  }

  // Validación estricta de montos base del documento Month
  const totalIncomeRes = readRequiredNonNegInt(month.totalIncomeCents);
  const directSavingsRes = readOptionalNonNegInt(month.directSavingsCents);
  const inheritedNecRes = readOptionalNonNegInt(month.inheritedNecesidadCents);
  const inheritedOcioRes = readOptionalNonNegInt(month.inheritedOcioCents);
  const carriedFromPrevRes = readOptionalNonNegInt(month.carriedDeficitCents);
  const capNecRes = readRequiredNonNegInt(month.capsCents?.necesidad);
  const capOcioRes = readRequiredNonNegInt(month.capsCents?.ocio);
  const spentNecRes = readRequiredNonNegInt(month.spentCents?.necesidad);
  const spentOcioRes = readRequiredNonNegInt(month.spentCents?.ocio);
  const borrowedCapNecRes = readOptionalNonNegInt(
    month.borrowedCapsCents?.necesidad,
  );
  const borrowedCapOcioRes = readOptionalNonNegInt(
    month.borrowedCapsCents?.ocio,
  );
  const loanSpentNecRes = readOptionalNonNegInt(
    month.loanFundedSpentCents?.necesidad,
  );
  const loanSpentOcioRes = readOptionalNonNegInt(
    month.loanFundedSpentCents?.ocio,
  );

  const monthAmountsValid =
    totalIncomeRes.valid &&
    directSavingsRes.valid &&
    inheritedNecRes.valid &&
    inheritedOcioRes.valid &&
    carriedFromPrevRes.valid &&
    capNecRes.valid &&
    capOcioRes.valid &&
    spentNecRes.valid &&
    spentOcioRes.valid &&
    borrowedCapNecRes.valid &&
    borrowedCapOcioRes.valid &&
    loanSpentNecRes.valid &&
    loanSpentOcioRes.valid;
  if (!monthAmountsValid) {
    missingDataReasons.push("invalid_month_amounts");
  }

  const ownedCapNec =
    capNecRes.valid && borrowedCapNecRes.valid
      ? toIntCents(capNecRes.value - borrowedCapNecRes.value)
      : null;
  const ownedCapOcio =
    capOcioRes.valid && borrowedCapOcioRes.valid
      ? toIntCents(capOcioRes.value - borrowedCapOcioRes.value)
      : null;
  const ownedSpentNec =
    spentNecRes.valid && loanSpentNecRes.valid
      ? toIntCents(spentNecRes.value - loanSpentNecRes.value)
      : null;
  const ownedSpentOcio =
    spentOcioRes.valid && loanSpentOcioRes.valid
      ? toIntCents(spentOcioRes.value - loanSpentOcioRes.value)
      : null;

  const inheritedTotalCents =
    inheritedNecRes.valid && inheritedOcioRes.valid
      ? toIntCents(inheritedNecRes.value + inheritedOcioRes.value)
      : null;

  const closedAdjTotalCents =
    movementsParsed.status === "ok"
      ? movementsParsed.closedAdjustments.totalCents
      : null;
  const closedAdjAhorroCents =
    movementsParsed.status === "ok"
      ? movementsParsed.closedAdjustments.ahorroCents
      : null;

  // Lado izquierdo: dinero propio disponible en el mes
  const availableOwnTotalCents =
    totalIncomeRes.valid &&
    directSavingsRes.valid &&
    inheritedTotalCents !== null &&
    carriedFromPrevRes.valid &&
    closedAdjTotalCents !== null
      ? toIntCents(
          totalIncomeRes.value +
            directSavingsRes.value +
            inheritedTotalCents -
            carriedFromPrevRes.value +
            closedAdjTotalCents,
        )
      : null;

  // Resultados de cierre (proyección con política o datos persistidos en remainder)
  let necesidadToNextMonthCents: number | null = null;
  let necesidadSweptToAhorroCents: number | null = null;
  let ocioToNextMonthCents: number | null = null;
  let ocioToAhorroCents: number | null = null;
  let netDeficitCents: number | null = null;
  let deficitResolution: DeficitResolution | null = null;
  let coveredBySavingsCents: number | null = null;
  let carriedForwardDeficitCents: number | null = null;
  let uncoveredDeficitCents: number | null = null;
  let borrowedRemNec: number | null = null;
  let borrowedRemOcio: number | null = null;

  const hasBorrowedActivity =
    (borrowedCapNecRes.valid && borrowedCapNecRes.value > 0) ||
    (borrowedCapOcioRes.valid && borrowedCapOcioRes.value > 0) ||
    (loanSpentNecRes.valid && loanSpentNecRes.value > 0) ||
    (loanSpentOcioRes.valid && loanSpentOcioRes.value > 0);

  if (isProjection) {
    if (monthAmountsValid) {
      const remainders = getMonthRemainders(month);
      const projected = applyClosingPolicy(
        remainders,
        getClosingPolicy(closingPolicy),
      );
      necesidadToNextMonthCents = projected.necesidadToNextMonthCents;
      necesidadSweptToAhorroCents = projected.necesidadSweptToAhorroCents;
      ocioToNextMonthCents = projected.ocioToNextMonthCents;
      ocioToAhorroCents = projected.ocioToAhorroCents;
      netDeficitCents = remainders.netDeficitCents;
      deficitResolution = null;
      coveredBySavingsCents = 0;
      carriedForwardDeficitCents = 0;
      uncoveredDeficitCents = remainders.netDeficitCents;
      borrowedRemNec = remainders.borrowed.necesidad;
      borrowedRemOcio = remainders.borrowed.ocio;
    }
  } else if (!month.remainder) {
    // Mes cerrado legacy sin remainder: nunca recalcular ni inventar datos de cierre.
    missingDataReasons.push("closed_without_remainder");
  } else {
    const rem = month.remainder;
    const remOcioToAhorro = readRequiredNonNegInt(rem.ocioToAhorroCents);
    const remNecToNext = readRequiredNonNegInt(rem.necesidadToNextMonthCents);
    const remNetDeficit = readRequiredNonNegInt(rem.netDeficitCents);
    // Campos añadidos en closingPolicy (antes de 9c747d5 no existían y valían 0).
    const remOcioToNext = readOptionalNonNegInt(rem.ocioToNextMonthCents);
    const remNecSwept = readOptionalNonNegInt(rem.necesidadSweptToAhorroCents);

    ocioToAhorroCents = remOcioToAhorro.value;
    necesidadToNextMonthCents = remNecToNext.value;
    netDeficitCents = remNetDeficit.value;
    ocioToNextMonthCents = remOcioToNext.value;
    necesidadSweptToAhorroCents = remNecSwept.value;
    deficitResolution = rem.deficitResolution ?? "none";

    if (
      !remOcioToAhorro.valid ||
      !remNecToNext.valid ||
      !remNetDeficit.valid ||
      !remOcioToNext.valid ||
      !remNecSwept.valid
    ) {
      missingDataReasons.push("incomplete_remainder");
    }

    // Saldo prestado al cierre: leer persistido; si no existe y no hubo préstamos, vale 0.
    const remBorrowedNec = rem.borrowedNecesidadCents;
    const remBorrowedOcio = rem.borrowedOcioCents;
    if (remBorrowedNec !== undefined) {
      borrowedRemNec = isNonNegInt(remBorrowedNec)
        ? toIntCents(remBorrowedNec)
        : null;
    } else if (monthAmountsValid && !hasBorrowedActivity) {
      borrowedRemNec = 0;
    }
    if (remBorrowedOcio !== undefined) {
      borrowedRemOcio = isNonNegInt(remBorrowedOcio)
        ? toIntCents(remBorrowedOcio)
        : null;
    } else if (monthAmountsValid && !hasBorrowedActivity) {
      borrowedRemOcio = 0;
    }
    if (
      (borrowedRemNec === null || borrowedRemOcio === null) &&
      !missingDataReasons.includes("incomplete_remainder")
    ) {
      missingDataReasons.push("incomplete_remainder");
    }

    // Resolución de déficit: "carried_forward" y "uncoveredDeficitCents" son mutuamente excluyentes.
    if (netDeficitCents !== null) {
      if (netDeficitCents === 0) {
        coveredBySavingsCents = 0;
        carriedForwardDeficitCents = 0;
        uncoveredDeficitCents = 0;
      } else if (deficitResolution === "covered_by_savings") {
        const remCovered = readRequiredNonNegInt(rem.coveredBySavingsCents);
        const remUncovered = readRequiredNonNegInt(rem.uncoveredDeficitCents);
        coveredBySavingsCents = remCovered.value;
        uncoveredDeficitCents = remUncovered.value;
        carriedForwardDeficitCents = 0;
        if (
          (!remCovered.valid || !remUncovered.valid) &&
          !missingDataReasons.includes("incomplete_remainder")
        ) {
          missingDataReasons.push("incomplete_remainder");
        }
      } else if (deficitResolution === "carried_forward") {
        coveredBySavingsCents = 0;
        carriedForwardDeficitCents = netDeficitCents;
        uncoveredDeficitCents = 0;
      } else {
        // "none" u omitido: el déficit queda sin cubrir (no se arrastra).
        coveredBySavingsCents = 0;
        carriedForwardDeficitCents = 0;
        uncoveredDeficitCents = netDeficitCents;
      }
    }
  }

  // Reutiliza computeMonthSavingsMetrics para el flujo real de Ahorro del mes.
  const metrics = computeMonthSavingsMetrics({
    month,
    initialSplitAhorroCents: splitParsed.valid ? splitParsed.value.ahorro : 0,
    isInitialSplitDeterminable: splitParsed.valid,
    movements: movementsParsed.status === "ok" ? movements : null,
    expenses: ahorroExpParsed.status === "ok" ? expenses : null,
  });

  // Para mes cerrado exigimos además que remainder esté completo (incluyendo
  // coveredBySavingsCents cuando deficitResolution === "covered_by_savings").
  const canUseSavingsMetrics =
    splitParsed.valid &&
    movementsParsed.status === "ok" &&
    ahorroExpParsed.status === "ok" &&
    monthAmountsValid &&
    metrics.netFlowCents !== null &&
    (isProjection
      ? ocioToAhorroCents !== null && necesidadSweptToAhorroCents !== null
      : Boolean(month.remainder) &&
        ocioToAhorroCents !== null &&
        necesidadSweptToAhorroCents !== null &&
        coveredBySavingsCents !== null);

  // Se descuenta metrics.untrackedCents porque computeMonthSavingsMetrics lo
  // añade a inflowsCents como ajuste legacy implícito; aquí ambos lados se
  // calculan desde los datos reales sin forzar el cuadre.
  const netSavingsCents = canUseSavingsMetrics
    ? toIntCents(
        metrics.netFlowCents! -
          metrics.untrackedCents +
          (isProjection
            ? (ocioToAhorroCents ?? 0) + (necesidadSweptToAhorroCents ?? 0)
            : 0),
      )
    : null;

  // Lado derecho: calculado independientemente del lado izquierdo.
  const ahorroExpensesCents =
    ahorroExpParsed.status === "ok" ? ahorroExpParsed.totalCents : null;

  const allocatedOwnTotalCents =
    ownedSpentNec !== null &&
    ownedSpentOcio !== null &&
    ahorroExpensesCents !== null &&
    necesidadToNextMonthCents !== null &&
    ocioToNextMonthCents !== null &&
    carriedForwardDeficitCents !== null &&
    uncoveredDeficitCents !== null &&
    netSavingsCents !== null
      ? toIntCents(
          ownedSpentNec +
            ownedSpentOcio +
            ahorroExpensesCents +
            necesidadToNextMonthCents +
            ocioToNextMonthCents -
            carriedForwardDeficitCents -
            uncoveredDeficitCents +
            netSavingsCents,
        )
      : null;

  const differenceCents =
    availableOwnTotalCents !== null && allocatedOwnTotalCents !== null
      ? toIntCents(availableOwnTotalCents - allocatedOwnTotalCents)
      : null;

  // Brechas internas por sobre (sin forzar ni ocultar diferencias).
  const envelopeGaps =
    splitParsed.valid &&
    movementsParsed.status === "ok" &&
    ownedCapNec !== null &&
    ownedCapOcio !== null &&
    inheritedNecRes.valid &&
    inheritedOcioRes.valid
      ? {
          necesidadCents: toIntCents(
            ownedCapNec -
              (splitParsed.value.necesidad +
                inheritedNecRes.value +
                movementsParsed.transfers.fromAhorroToNecesidadCents +
                movementsParsed.transfers.ocioToNecesidadCents -
                movementsParsed.transfers.toAhorroFromNecesidadCents -
                movementsParsed.transfers.necesidadToOcioCents +
                movementsParsed.closedAdjustments.necesidadCents),
          ),
          ocioCents: toIntCents(
            ownedCapOcio -
              (splitParsed.value.ocio +
                inheritedOcioRes.value +
                movementsParsed.transfers.fromAhorroToOcioCents +
                movementsParsed.transfers.necesidadToOcioCents -
                movementsParsed.transfers.toAhorroFromOcioCents -
                movementsParsed.transfers.ocioToNecesidadCents +
                movementsParsed.closedAdjustments.ocioCents),
          ),
        }
      : { necesidadCents: null, ocioCents: null };

  // Bloque separado de dinero prestado.
  const borrowedTotalAvailableCents =
    borrowedCapNecRes.valid && borrowedCapOcioRes.valid
      ? toIntCents(borrowedCapNecRes.value + borrowedCapOcioRes.value)
      : null;
  const borrowedTotalRemainingCents =
    borrowedRemNec !== null && borrowedRemOcio !== null
      ? toIntCents(borrowedRemNec + borrowedRemOcio)
      : null;
  const borrowedTotalAllocatedCents =
    loanSpentNecRes.valid &&
    loanSpentOcioRes.valid &&
    borrowedTotalRemainingCents !== null
      ? toIntCents(
          loanSpentNecRes.value +
            loanSpentOcioRes.value +
            borrowedTotalRemainingCents,
        )
      : null;
  const borrowedDifferenceCents =
    borrowedTotalAvailableCents !== null && borrowedTotalAllocatedCents !== null
      ? toIntCents(borrowedTotalAvailableCents - borrowedTotalAllocatedCents)
      : null;

  const untrackedSavingsCents = canUseSavingsMetrics
    ? metrics.untrackedCents
    : null;

  const isBalanced =
    differenceCents === 0 &&
    envelopeGaps.necesidadCents === 0 &&
    envelopeGaps.ocioCents === 0 &&
    untrackedSavingsCents === 0;

  return {
    isProjection,
    initialSplit: splitParsed.value,
    deficitResolution,
    netDeficitCents,
    availableOwn: {
      totalIncomeCents: totalIncomeRes.value,
      directSavingsCents: directSavingsRes.value,
      inheritedNecesidadCents: inheritedNecRes.value,
      inheritedOcioCents: inheritedOcioRes.value,
      inheritedTotalCents,
      carriedDeficitFromPreviousCents: carriedFromPrevRes.value,
      closedAdjustmentsTotalCents: closedAdjTotalCents,
      totalCents: availableOwnTotalCents,
    },
    allocatedOwn: {
      ownedSpentNecesidadCents: ownedSpentNec,
      ownedSpentOcioCents: ownedSpentOcio,
      ahorroExpensesCents,
      necesidadToNextMonthCents,
      ocioToNextMonthCents,
      carriedForwardDeficitCents,
      uncoveredDeficitCents,
      netSavingsCents,
      totalCents: allocatedOwnTotalCents,
    },
    savingsBreakdown: {
      initialSplitAhorroCents: splitParsed.valid
        ? splitParsed.value.ahorro
        : null,
      directSavingsCents: directSavingsRes.value,
      movedToAhorroCents:
        movementsParsed.status === "ok"
          ? movementsParsed.transfers.toAhorroTotalCents
          : null,
      movedOutOfAhorroCents:
        movementsParsed.status === "ok"
          ? movementsParsed.transfers.fromAhorroTotalCents
          : null,
      ocioToAhorroCents,
      necesidadSweptToAhorroCents,
      ahorroExpensesCents,
      coveredBySavingsCents,
      closedAdjustmentsAhorroCents: closedAdjAhorroCents,
      untrackedSavingsCents,
      netSavingsCents,
    },
    transfers: movementsParsed.status === "ok" ? movementsParsed.transfers : null,
    closedAdjustments:
      movementsParsed.status === "ok"
        ? movementsParsed.closedAdjustments
        : null,
    envelopeGaps,
    borrowed: {
      hasActivity: hasBorrowedActivity,
      capsNecesidadCents: borrowedCapNecRes.value,
      capsOcioCents: borrowedCapOcioRes.value,
      totalAvailableCents: borrowedTotalAvailableCents,
      spentNecesidadCents: loanSpentNecRes.value,
      spentOcioCents: loanSpentOcioRes.value,
      remainingNecesidadCents: borrowedRemNec,
      remainingOcioCents: borrowedRemOcio,
      totalRemainingCents: borrowedTotalRemainingCents,
      totalAllocatedCents: borrowedTotalAllocatedCents,
      differenceCents: borrowedDifferenceCents,
      isBalanced: borrowedDifferenceCents === 0,
    },
    differenceCents,
    isBalanced,
    missingDataReasons,
  };
}
