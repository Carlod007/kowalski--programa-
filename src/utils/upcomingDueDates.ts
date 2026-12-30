import type { CreditCardWithId } from "@/types/creditCard";
import type { LoanWithId } from "@/types/loan";
import { getCreditCardDisplayName } from "@/utils/creditCards";
import {
  buildRevolvingInstallmentPlan,
  isValidIsoCalendarDate,
} from "@/utils/creditCardRevolving";
import { toIntCents } from "@/utils/currency";

const MS_PER_DAY = 86_400_000;

export type UpcomingDueSource = "loan" | "credit_card";

export type UpcomingDueKind =
  | "loan_installment"
  | "card_statement"
  | "card_cycle_closing"
  | "card_cycle_due"
  | "card_revolving_plan";

export type UpcomingDueStatus = "overdue" | "today" | "soon" | "later";

export type UpcomingDueItem = {
  id: string;
  source: UpcomingDueSource;
  kind: UpcomingDueKind;
  status: UpcomingDueStatus;
  dueDate: string;
  daysUntil: number;
  title: string;
  subtitle: string;
  amountCents: number | null;
  minimumRemainingCents?: number;
  minimumCovered?: boolean;
  referenceDebtCents?: number | null;
  isReferenceGuide: boolean;
  linkTo: "/loans" | "/credit-cards";
};

export type UpcomingDueSummary = {
  today: string;
  items: UpcomingDueItem[];
  overdue: UpcomingDueItem[];
  next30Days: UpcomingDueItem[];
  later: UpcomingDueItem[];
  dashboardPreview: UpcomingDueItem[];
  confirmedOverdueCents: number;
  confirmedNext30DaysCents: number;
  confirmedUrgentTotalCents: number;
  guidePlanNext30DaysCents: number;
  unconfirmedCycleCountNext30Days: number;
};

export type BuildUpcomingDueDatesInput = {
  loans: readonly LoanWithId[];
  cards: readonly CreditCardWithId[];
  today: string;
  previewLimit?: number;
};

const KIND_PRIORITY: Record<UpcomingDueKind, number> = {
  card_statement: 0,
  loan_installment: 1,
  card_revolving_plan: 2,
  card_cycle_due: 3,
  card_cycle_closing: 4,
};

function parseUtcDate(value: string): {
  year: number;
  month: number;
  day: number;
  utcMs: number;
} {
  const [year, month, day] = value.split("-").map(Number);
  return {
    year,
    month,
    day,
    utcMs: Date.UTC(year, month - 1, day),
  };
}

function diffCalendarDaysUtc(fromIso: string, toIso: string): number {
  const fromMs = parseUtcDate(fromIso).utcMs;
  const toMs = parseUtcDate(toIso).utcMs;
  return toIntCents((toMs - fromMs) / MS_PER_DAY);
}

function resolveStatus(daysUntil: number): UpcomingDueStatus {
  if (daysUntil < 0) return "overdue";
  if (daysUntil === 0) return "today";
  if (daysUntil <= 30) return "soon";
  return "later";
}

function dateForAnchoredDay(
  year: number,
  monthIndex0: number,
  desiredDay: number,
): string {
  const absoluteMonth = year * 12 + monthIndex0;
  const targetYear = Math.floor(absoluteMonth / 12);
  const targetMonthIndex = ((absoluteMonth % 12) + 12) % 12;
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  const resolvedDay = Math.min(desiredDay, lastDay);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, "0")}-${String(resolvedDay).padStart(2, "0")}`;
}

function getNextAnchoredDate(today: string, desiredDay: number): string | null {
  if (!Number.isInteger(desiredDay) || desiredDay < 1 || desiredDay > 31) {
    return null;
  }
  const { year, month } = parseUtcDate(today);
  const sameMonth = dateForAnchoredDay(year, month - 1, desiredDay);
  if (sameMonth >= today) {
    return sameMonth;
  }
  return dateForAnchoredDay(year, month, desiredDay);
}

/**
 * Calcula la fecha de vencimiento estimada para una fecha de corte dada en UTC
 * puro, comparando `dueDay` contra el `closingDay` original (no contra el día
 * recortado de febrero) para mantener el anclaje correcto de fin de mes.
 */
function getDueDateForClosingUtc(
  closingDate: string,
  closingDay: number,
  dueDay: number,
): string | null {
  if (!isValidIsoCalendarDate(closingDate)) return null;
  if (
    !Number.isInteger(closingDay) ||
    closingDay < 1 ||
    closingDay > 31 ||
    !Number.isInteger(dueDay) ||
    dueDay < 1 ||
    dueDay > 31
  ) {
    return null;
  }
  const { year, month } = parseUtcDate(closingDate);
  const dueMonthOffset = dueDay > closingDay ? 0 : 1;
  return dateForAnchoredDay(year, month - 1 + dueMonthOffset, dueDay);
}

function compareUpcomingDueItems(
  a: UpcomingDueItem,
  b: UpcomingDueItem,
): number {
  const byDate = a.dueDate.localeCompare(b.dueDate);
  if (byDate !== 0) return byDate;

  if (a.isReferenceGuide !== b.isReferenceGuide) {
    return a.isReferenceGuide ? 1 : -1;
  }

  const byKind = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
  if (byKind !== 0) return byKind;

  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;

  return a.id.localeCompare(b.id);
}

function sumConfirmedAmountCents(items: readonly UpcomingDueItem[]): number {
  let total = 0;
  for (const item of items) {
    if (!item.isReferenceGuide && item.amountCents !== null) {
      total = toIntCents(total + item.amountCents);
    }
  }
  return total;
}

/**
 * Reúne, clasifica, ordena y totaliza los próximos vencimientos de préstamos y
 * tarjetas de crédito sin doble conteo y sin inventar montos.
 *
 * - Los pagos confirmados (`loan_installment`, `card_statement`) se suman en
 *   `confirmedOverdueCents` / `confirmedNext30DaysCents` / `confirmedUrgentTotalCents`.
 * - Las guías informativas (`card_revolving_plan`, `card_cycle_closing`,
 *   `card_cycle_due`) se mantienen separadas y nunca inflan los totales confirmados.
 */
export function buildUpcomingDueDates(
  input: BuildUpcomingDueDatesInput,
): UpcomingDueSummary {
  const { loans, cards, today, previewLimit = 3 } = input;

  if (!isValidIsoCalendarDate(today)) {
    throw new Error("Fecha de referencia inválida: se esperaba YYYY-MM-DD.");
  }

  const safePreviewLimit =
    Number.isInteger(previewLimit) && previewLimit >= 0
      ? toIntCents(previewLimit)
      : 3;

  const items: UpcomingDueItem[] = [];

  for (const loan of loans) {
    const title = loan.lender?.trim() || "Préstamo";
    const totalCount = loan.installments.length;

    for (const installment of loan.installments) {
      if (!isValidIsoCalendarDate(installment.dueDate)) continue;
      if (
        !Number.isInteger(installment.amountCents) ||
        !Number.isInteger(installment.paidCents) ||
        installment.amountCents <= 0 ||
        installment.paidCents < 0
      ) {
        continue;
      }

      const remaining = toIntCents(
        installment.amountCents - installment.paidCents,
      );
      if (remaining <= 0) continue;

      const daysUntil = diffCalendarDaysUtc(today, installment.dueDate);
      items.push({
        id: `loan:${loan.id}:installment:${installment.id}`,
        source: "loan",
        kind: "loan_installment",
        status: resolveStatus(daysUntil),
        dueDate: installment.dueDate,
        daysUntil,
        title,
        subtitle: `Cuota ${installment.number} de ${totalCount}`,
        amountCents: remaining,
        isReferenceGuide: false,
        linkTo: "/loans",
      });
    }
  }

  for (const card of cards) {
    const title = getCreditCardDisplayName(card);
    const active = card.activeStatement;
    let hasUnpaidActiveStatement = false;
    let hasPaidActiveStatement = false;

    if (
      active &&
      isValidIsoCalendarDate(active.dueDate) &&
      Number.isInteger(active.totalPaymentCents) &&
      Number.isInteger(active.paidCents) &&
      Number.isInteger(active.minimumPaymentCents) &&
      active.totalPaymentCents > 0 &&
      active.paidCents >= 0 &&
      active.minimumPaymentCents >= 0
    ) {
      const remainingTotal = toIntCents(
        active.totalPaymentCents - active.paidCents,
      );
      if (remainingTotal > 0) {
        hasUnpaidActiveStatement = true;
        const minimumCovered = active.paidCents >= active.minimumPaymentCents;
        const minimumRemainingCents = toIntCents(
          Math.max(0, active.minimumPaymentCents - active.paidCents),
        );
        const daysUntil = diffCalendarDaysUtc(today, active.dueDate);
        const status = resolveStatus(daysUntil);
        const subtitle =
          status === "overdue"
            ? minimumCovered
              ? "Estado vencido · mínimo cubierto"
              : "Estado de cuenta vencido"
            : minimumCovered
              ? "Estado de cuenta · mínimo cubierto"
              : "Estado de cuenta";

        items.push({
          id: `card:${card.id}:statement:${active.id}`,
          source: "credit_card",
          kind: "card_statement",
          status,
          dueDate: active.dueDate,
          daysUntil,
          title,
          subtitle,
          amountCents: remainingTotal,
          minimumRemainingCents,
          minimumCovered,
          isReferenceGuide: false,
          linkTo: "/credit-cards",
        });
      } else {
        hasPaidActiveStatement = true;
      }
    }

    let nextClosingDate = getNextAnchoredDate(today, card.closingDay);
    const confirmedClosingDates = [
      active?.closingDate,
      card.lastStatementClosingDate,
    ].filter(isValidIsoCalendarDate);
    const latestConfirmedClosing =
      confirmedClosingDates.length > 0
        ? confirmedClosingDates.sort().at(-1)!
        : null;
    if (nextClosingDate && latestConfirmedClosing) {
      while (latestConfirmedClosing >= nextClosingDate) {
        const parsed = parseUtcDate(nextClosingDate);
        nextClosingDate = dateForAnchoredDay(
          parsed.year,
          parsed.month,
          card.closingDay,
        );
      }
    }

    if (nextClosingDate) {
      const daysUntil = diffCalendarDaysUtc(today, nextClosingDate);
      items.push({
        id: `card:${card.id}:cycle-closing:${nextClosingDate}`,
        source: "credit_card",
        kind: "card_cycle_closing",
        status: resolveStatus(daysUntil),
        dueDate: nextClosingDate,
        daysUntil,
        title,
        subtitle: "Próximo corte",
        amountCents: null,
        isReferenceGuide: true,
        linkTo: "/credit-cards",
      });
    }

    if (!hasUnpaidActiveStatement) {
      let nextDueDate =
        hasPaidActiveStatement && nextClosingDate
          ? getDueDateForClosingUtc(
              nextClosingDate,
              card.closingDay,
              card.dueDay,
            )
          : getNextAnchoredDate(today, card.dueDay);

      if (hasPaidActiveStatement && active && nextDueDate) {
        while (nextDueDate <= active.dueDate || nextDueDate < today) {
          const parsed = parseUtcDate(nextDueDate);
          nextDueDate = dateForAnchoredDay(
            parsed.year,
            parsed.month,
            card.dueDay,
          );
        }
      }

      if (nextDueDate) {
        const daysUntil = diffCalendarDaysUtc(today, nextDueDate);
        const referenceDebtCents =
          Number.isInteger(card.currentDebtCents) && card.currentDebtCents > 0
            ? toIntCents(card.currentDebtCents)
            : null;
        items.push({
          id: `card:${card.id}:cycle-due:${nextDueDate}`,
          source: "credit_card",
          kind: "card_cycle_due",
          status: resolveStatus(daysUntil),
          dueDate: nextDueDate,
          daysUntil,
          title,
          subtitle: "Vencimiento estimado",
          amountCents: null,
          referenceDebtCents,
          isReferenceGuide: true,
          linkTo: "/credit-cards",
        });
      }
    }

    if (
      card.revolvingPlan &&
      Number.isInteger(card.currentDebtCents) &&
      card.currentDebtCents > 0
    ) {
      const plan = buildRevolvingInstallmentPlan({
        principalCents: card.revolvingPlan.principalCents,
        annualRateBps: card.revolvingPlan.annualRateBps,
        installmentCount: card.revolvingPlan.installmentCount,
        firstDueDate: card.revolvingPlan.firstDueDate,
      });

      if (plan) {
        for (const installment of plan.installments) {
          // El plan guardado es una guía informativa sin tracking por cuota:
          // nunca se marcan cuotas pasadas como vencidas ("overdue").
          if (installment.dueDate < today) continue;
          const daysUntil = diffCalendarDaysUtc(today, installment.dueDate);
          items.push({
            id: `card:${card.id}:plan:${card.revolvingPlan.firstDueDate}:${installment.number}`,
            source: "credit_card",
            kind: "card_revolving_plan",
            status: resolveStatus(daysUntil),
            dueDate: installment.dueDate,
            daysUntil,
            title,
            subtitle: `Guía de plan · Cuota ${installment.number} de ${plan.installmentCount}`,
            amountCents: toIntCents(installment.totalCents),
            isReferenceGuide: true,
            linkTo: "/credit-cards",
          });
        }
      }
    }
  }

  items.sort(compareUpcomingDueItems);

  const overdue = items.filter((item) => item.status === "overdue");
  const next30Days = items.filter(
    (item) => item.status === "today" || item.status === "soon",
  );
  const later = items.filter((item) => item.status === "later");

  const urgentItems = [...overdue, ...next30Days];
  const dashboardPreview =
    urgentItems.length <= safePreviewLimit
      ? urgentItems
      : [
          ...urgentItems.filter((item) => !item.isReferenceGuide),
          ...urgentItems.filter((item) => item.isReferenceGuide),
        ].slice(0, safePreviewLimit);

  const confirmedOverdueCents = sumConfirmedAmountCents(overdue);
  const confirmedNext30DaysCents = sumConfirmedAmountCents(next30Days);
  const confirmedUrgentTotalCents = sumConfirmedAmountCents(urgentItems);

  let guidePlanNext30DaysCents = 0;
  let unconfirmedCycleCountNext30Days = 0;
  for (const item of next30Days) {
    if (item.kind === "card_revolving_plan" && item.amountCents !== null) {
      guidePlanNext30DaysCents = toIntCents(
        guidePlanNext30DaysCents + item.amountCents,
      );
    }
    if (item.amountCents === null) {
      unconfirmedCycleCountNext30Days = toIntCents(
        unconfirmedCycleCountNext30Days + 1,
      );
    }
  }

  return {
    today,
    items,
    overdue,
    next30Days,
    later,
    dashboardPreview,
    confirmedOverdueCents,
    confirmedNext30DaysCents,
    confirmedUrgentTotalCents,
    guidePlanNext30DaysCents,
    unconfirmedCycleCountNext30Days,
  };
}
