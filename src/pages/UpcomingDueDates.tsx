import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BackButton from "@/components/BackButton";
import { useAuthStore } from "@/store/authStore";
import { watchLoans } from "@/services/loanService";
import { watchCreditCards } from "@/services/creditCardService";
import type { LoanWithId } from "@/types/loan";
import type { CreditCardWithId } from "@/types/creditCard";
import {
  buildUpcomingDueDates,
  type UpcomingDueItem,
  type UpcomingDueSummary,
} from "@/utils/upcomingDueDates";
import { formatCents, toIntCents } from "@/utils/currency";
import { formatDateLabel, now, toDateInputValue } from "@/utils/date";

export type UpcomingDueFilter = "all" | "loan" | "credit_card";

function formatRelativeDueLabel(daysUntil: number): string {
  if (daysUntil < 0) {
    const days = Math.abs(daysUntil);
    return days === 1 ? "Vencido hace 1 día" : `Vencido hace ${days} días`;
  }
  if (daysUntil === 0) return "Vence hoy";
  return daysUntil === 1 ? "En 1 día" : `En ${daysUntil} días`;
}

function getBadgeClassName(item: UpcomingDueItem): string {
  const isCoveredOverdueCard =
    item.status === "overdue" &&
    item.kind === "card_statement" &&
    item.minimumCovered === true;

  if (item.status === "overdue" && !isCoveredOverdueCard) {
    return "border border-red-200 bg-red-50 text-red-700";
  }
  if (isCoveredOverdueCard || item.status === "today") {
    return "border border-amber-200 bg-amber-50 text-amber-800";
  }
  return "border border-stone-200 bg-stone-100 text-stone-600";
}

function getSourceAccentClassName(item: UpcomingDueItem): string {
  return item.source === "loan"
    ? "border-l-violet-400"
    : "border-l-sky-400";
}

export default function UpcomingDueDates() {
  const user = useAuthStore((state) => state.user);
  const userProfile = useAuthStore((state) => state.userProfile);
  const [loans, setLoans] = useState<LoanWithId[]>([]);
  const [cards, setCards] = useState<CreditCardWithId[]>([]);
  const [loansLoaded, setLoansLoaded] = useState(false);
  const [cardsLoaded, setCardsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<UpcomingDueFilter>("all");

  useEffect(() => {
    if (!user) return;
    const stopLoans = watchLoans(
      user.uid,
      (nextLoans) => {
        setLoans(nextLoans);
        setLoansLoaded(true);
      },
      (error) => {
        console.error("watchLoans falló en UpcomingDueDates:", error);
        setLoadError("No se pudieron cargar los préstamos.");
        setLoansLoaded(true);
      },
    );
    const stopCards = watchCreditCards(
      user.uid,
      (nextCards) => {
        setCards(nextCards);
        setCardsLoaded(true);
      },
      (error) => {
        console.error("watchCreditCards falló en UpcomingDueDates:", error);
        setLoadError("No se pudieron cargar las tarjetas.");
        setCardsLoaded(true);
      },
    );
    return () => {
      stopLoans();
      stopCards();
    };
  }, [user]);

  const today = toDateInputValue(now(), userProfile?.timeZone);
  const summary = useMemo(
    () => buildUpcomingDueDates({ loans, cards, today }),
    [loans, cards, today],
  );

  if (!user) return null;

  const loading = !loansLoaded || !cardsLoaded;

  return (
    <div className="min-h-dvh bg-stone-50 px-5 pb-10 pt-8">
      <header>
        <BackButton to="/dashboard" fixed />
        <div className="mt-4">
          <h1 className="text-2xl font-semibold text-stone-900">
            Próximos vencimientos
          </h1>
          <p className="text-xs text-stone-400">
            Cuotas de préstamos, estados de cuenta y fechas clave de tarjetas
          </p>
        </div>
      </header>

      {loadError && <p className="mt-4 text-sm text-red-600">{loadError}</p>}

      {loading ? (
        <p className="py-10 text-center text-stone-400">Cargando...</p>
      ) : (
        <UpcomingDueDatesContent
          summary={summary}
          filter={filter}
          onFilterChange={setFilter}
        />
      )}
    </div>
  );
}

export function UpcomingDueDatesContent({
  summary,
  filter,
  onFilterChange,
}: {
  summary: UpcomingDueSummary;
  filter: UpcomingDueFilter;
  onFilterChange: (nextFilter: UpcomingDueFilter) => void;
}) {
  const matchesFilter = (item: UpcomingDueItem) =>
    filter === "all" || item.source === filter;

  const overdueItems = summary.overdue.filter(matchesFilter);
  const next30Items = summary.next30Days.filter(matchesFilter);
  const laterItems = summary.later.filter(matchesFilter);
  const hasAnyItem =
    overdueItems.length > 0 || next30Items.length > 0 || laterItems.length > 0;

  const filterButtons: { id: UpcomingDueFilter; label: string }[] = [
    { id: "all", label: "Todos" },
    { id: "loan", label: "Préstamos" },
    { id: "credit_card", label: "Tarjetas" },
  ];

  const sumConfirmed = (items: readonly UpcomingDueItem[]): number => {
    let total = 0;
    for (const item of items) {
      if (!item.isReferenceGuide && item.amountCents !== null) {
        total = toIntCents(total + item.amountCents);
      }
    }
    return total;
  };

  const filteredConfirmedOverdueCents = sumConfirmed(overdueItems);
  const filteredConfirmedUrgentTotalCents = sumConfirmed([
    ...overdueItems,
    ...next30Items,
  ]);

  let filteredGuidePlanNext30DaysCents = 0;
  let filteredUnconfirmedCount = 0;
  for (const item of next30Items) {
    if (item.kind === "card_revolving_plan" && item.amountCents !== null) {
      filteredGuidePlanNext30DaysCents = toIntCents(
        filteredGuidePlanNext30DaysCents + item.amountCents,
      );
    }
    if (item.amountCents === null) {
      filteredUnconfirmedCount = toIntCents(filteredUnconfirmedCount + 1);
    }
  }

  const emptyState =
    filter === "loan"
      ? {
          title: "No tienes cuotas de préstamos pendientes.",
          subtitle:
            "Cuando registres un préstamo con cuotas, aparecerán aquí.",
        }
      : filter === "credit_card"
        ? {
            title: "No tienes vencimientos de tarjetas pendientes.",
            subtitle:
              "Cuando registres una tarjeta o confirmes su estado de cuenta, aparecerán aquí.",
          }
        : {
            title: "No hay vencimientos para mostrar.",
            subtitle:
              "Registra un préstamo o una tarjeta de crédito para hacer seguimiento a sus fechas.",
          };

  return (
    <>
      <div
        className="mt-5 grid grid-cols-3 gap-2"
        role="group"
        aria-label="Filtrar vencimientos"
      >
        {filterButtons.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onFilterChange(option.id)}
            aria-pressed={filter === option.id}
            className={`rounded-xl border py-2 text-xs font-medium ${
              filter === option.id
                ? "border-sky-600 bg-sky-600 text-white"
                : "border-stone-200 bg-white text-stone-600"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <section className="mt-4 flex flex-col gap-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <p className="text-xs text-stone-500">
            Confirmado (vencido + 30 días)
          </p>
          <p className="mt-1 text-2xl font-semibold text-stone-900">
            {formatCents(filteredConfirmedUrgentTotalCents)}
          </p>
          {filteredConfirmedOverdueCents > 0 && (
            <p className="mt-1 text-xs font-medium text-red-600">
              Vencido: {formatCents(filteredConfirmedOverdueCents)}
            </p>
          )}
        </div>

        {filteredGuidePlanNext30DaysCents > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800">
            <div className="flex items-center justify-between gap-2">
              <span>Guías de plan (30 días)</span>
              <span className="font-semibold whitespace-nowrap">
                {formatCents(filteredGuidePlanNext30DaysCents)}
              </span>
            </div>
            <p className="mt-1 text-amber-700">
              Referencial · no se suma al total confirmado
            </p>
          </div>
        )}

        {filteredUnconfirmedCount > 0 && (
          <p className="rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs text-stone-600">
            Además tienes {filteredUnconfirmedCount}{" "}
            {filteredUnconfirmedCount === 1
              ? "corte o vencimiento"
              : "cortes o vencimientos"}{" "}
            sin estado de cuenta confirmado.
          </p>
        )}
      </section>

      {!hasAnyItem ? (
        <div className="mt-6 rounded-2xl border border-stone-200 bg-white p-6 text-center">
          <p className="text-sm font-medium text-stone-700">
            {emptyState.title}
          </p>
          <p className="mt-1 text-xs text-stone-400">{emptyState.subtitle}</p>
          <div className="mt-4 flex items-center justify-center gap-3">
            {filter !== "credit_card" && (
              <Link
                to="/loans"
                className="rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-medium text-violet-700"
              >
                Ver préstamos
              </Link>
            )}
            {filter !== "loan" && (
              <Link
                to="/credit-cards"
                className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-700"
              >
                Ver tarjetas
              </Link>
            )}
          </div>
        </div>
      ) : (
        <main className="mt-5 flex flex-col gap-5">
          <DueSection title="Vencidos" items={overdueItems} />
          <DueSection title="Próximos 30 días" items={next30Items} />
          <DueSection title="Más adelante" items={laterItems} />
        </main>
      )}
    </>
  );
}

function DueSection({
  title,
  items,
}: {
  title: string;
  items: UpcomingDueItem[];
}) {
  if (items.length === 0) return null;

  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">
        {title}
      </h2>
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <Link
            key={item.id}
            to={item.linkTo}
            className={`flex items-start justify-between gap-3 rounded-2xl border border-l-4 border-stone-200 bg-white p-3.5 ${getSourceAccentClassName(item)}`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="truncate text-sm font-medium text-stone-900">
                  {item.title}
                </p>
                {item.isReferenceGuide && (
                  <span className="rounded-full border border-stone-200 bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                    Guía
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-stone-500">
                {item.subtitle} · {formatDateLabel(item.dueDate)}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${getBadgeClassName(item)}`}
                >
                  {formatRelativeDueLabel(item.daysUntil)}
                </span>
                {item.referenceDebtCents !== undefined &&
                  item.referenceDebtCents !== null &&
                  item.referenceDebtCents > 0 && (
                    <span className="text-[11px] text-stone-500">
                      Deuda ref.: {formatCents(item.referenceDebtCents)}
                    </span>
                  )}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <p
                className={`text-sm font-medium whitespace-nowrap ${
                  item.amountCents === null
                    ? "text-xs text-stone-500"
                    : item.isReferenceGuide
                      ? "text-stone-600"
                      : "text-stone-900"
                }`}
              >
                {item.amountCents !== null
                  ? formatCents(item.amountCents)
                  : "Monto por confirmar"}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
