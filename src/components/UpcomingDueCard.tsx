import { Link } from "react-router-dom";
import type { UpcomingDueItem, UpcomingDueSummary } from "@/utils/upcomingDueDates";
import { formatCents } from "@/utils/currency";
import { formatDateLabel } from "@/utils/date";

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

export default function UpcomingDueCard({
  summary,
}: {
  summary: UpcomingDueSummary;
}) {
  const hasPreview = summary.dashboardPreview.length > 0;

  return (
    <section className="mt-4 px-5" aria-labelledby="upcoming-due-title">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2
          id="upcoming-due-title"
          className="text-xs font-semibold uppercase tracking-wide text-stone-500"
        >
          Próximos vencimientos
        </h2>
        <Link to="/upcoming" className="text-xs font-medium text-sky-600">
          Ver todos →
        </Link>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        {!hasPreview ? (
          <p className="text-xs text-stone-400">
            Sin vencimientos en los próximos 30 días
          </p>
        ) : (
          <>
            {summary.confirmedUrgentTotalCents > 0 && (
              <p className="mb-3 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-600">
                Confirmado (vencido + 30 días):{" "}
                <span className="font-semibold text-stone-900">
                  {formatCents(summary.confirmedUrgentTotalCents)}
                </span>
              </p>
            )}
            <div className="flex flex-col divide-y divide-stone-100">
              {summary.dashboardPreview.map((item) => (
                <Link
                  key={item.id}
                  to={item.linkTo}
                  className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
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
                    <span
                      className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${getBadgeClassName(item)}`}
                    >
                      {formatRelativeDueLabel(item.daysUntil)}
                    </span>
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
          </>
        )}
      </div>
    </section>
  );
}
