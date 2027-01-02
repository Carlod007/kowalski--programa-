import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthStore } from "@/store/authStore";
import { useAhorroBreakdown } from "@/hooks/useAhorroBreakdown";
import { useCurrentMonthId } from "@/hooks/useCurrentMonthId";
import { shiftMonthId, formatMonthLabel, formatDateLabel } from "@/utils/date";
import { formatCents, toIntCents } from "@/utils/currency";
import { CATEGORY_META } from "@/utils/category";
import { getMonthRemainders } from "@/utils/monthRemainders";
import { formatAhorroActualLabel } from "@/utils/savingsMetrics";
import type { Month } from "@/types/month";
import type { MovementWithId } from "@/services/movementService";
import BackButton from "@/components/BackButton";

// Exportado para pruebas unitarias de visibilidad del aviso legacy.
// eslint-disable-next-line react-refresh/only-export-components
export function shouldShowLegacyMovementsNotice(
  untrackedCents: number,
  isUntrackedDeterminable: boolean,
): boolean {
  return untrackedCents !== 0 || !isUntrackedDeterminable;
}

function formatAdjustmentDelta(deltaCents: number | undefined): {
  text: string;
  className: string;
} {
  if (typeof deltaCents !== "number" || !Number.isInteger(deltaCents)) {
    return { text: "No disponible", className: "text-stone-500" };
  }
  const normalized = toIntCents(deltaCents);
  if (normalized > 0) {
    return { text: `+${formatCents(normalized)}`, className: "text-emerald-700" };
  }
  if (normalized < 0) {
    return {
      text: `−${formatCents(Math.abs(normalized))}`,
      className: "text-red-600",
    };
  }
  return { text: formatCents(0), className: "text-stone-900" };
}

function formatTransferAmount(movement: MovementWithId): {
  text: string;
  className: string;
} {
  if (
    typeof movement.amountCents !== "number" ||
    !Number.isInteger(movement.amountCents)
  ) {
    return { text: "No disponible", className: "text-stone-500" };
  }
  const normalized = toIntCents(movement.amountCents);
  if (normalized === 0) {
    return { text: formatCents(0), className: "text-stone-900" };
  }
  if (movement.destination === "ahorro") {
    return { text: `+${formatCents(normalized)}`, className: "text-emerald-700" };
  }
  if (movement.origin === "ahorro") {
    return {
      text: `−${formatCents(Math.abs(normalized))}`,
      className: "text-red-600",
    };
  }
  return { text: formatCents(normalized), className: "text-stone-900" };
}

export function MovementsListSection({
  movements,
  movementsReady,
}: {
  movements: MovementWithId[];
  movementsReady: boolean;
}) {
  return (
    <section
      className="mt-4 rounded-2xl border border-stone-200 bg-white p-4"
      aria-labelledby="movements-history-title"
    >
      <p
        id="movements-history-title"
        className="text-xs font-medium uppercase tracking-wide text-stone-400"
      >
        Historial de movimientos
      </p>

      {!movementsReady ? (
        <p className="mt-3 text-sm text-stone-400" role="status">
          Cargando movimientos...
        </p>
      ) : movements.length === 0 ? (
        <p className="mt-3 text-sm text-stone-400">
          No registraste traslados ni ajustes este mes.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-stone-100">
          {movements.map((movement) => {
            const isAdjustment = movement.kind === "closed_month_adjustment";
            const title = isAdjustment
              ? `Ajuste de ${movement.referenceMonthId ? formatMonthLabel(movement.referenceMonthId) : "mes cerrado"}`
              : `${CATEGORY_META[movement.origin].label} → ${CATEGORY_META[movement.destination].label}`;
            const subtitle = isAdjustment
              ? CATEGORY_META[movement.category ?? movement.origin].label
              : null;
            const amount = isAdjustment
              ? formatAdjustmentDelta(movement.deltaCents)
              : formatTransferAmount(movement);
            const dateLabel = movement.transactionDate
              ? formatDateLabel(movement.transactionDate)
              : "Sin fecha";
            const reason = movement.reason?.trim();

            return (
              <li
                key={movement._id}
                className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-stone-900">{title}</p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {subtitle ? `${subtitle} · ${dateLabel}` : dateLabel}
                  </p>
                  {reason && (
                    <p className="mt-0.5 text-xs text-stone-400">{reason}</p>
                  )}
                </div>
                <span
                  className={`shrink-0 text-sm font-medium whitespace-nowrap ${amount.className}`}
                >
                  {amount.text}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function Movements() {
  const user = useAuthStore((s) => s.user);
  const userProfile = useAuthStore((s) => s.userProfile);
  const savingsTotalCents = userProfile?.savingsTotalCents ?? 0;
  const currentMonthId = useCurrentMonthId({
    userId: user?.uid,
    timeZone: userProfile?.timeZone,
    onMonthChange: (nextMonthId, prevMonthId) => {
      setViewedMonthId((current) =>
        current === prevMonthId ? nextMonthId : current,
      );
    },
  });
  const [viewedMonthId, setViewedMonthId] = useState(currentMonthId);

  if (!user) return null;

  return (
    <div className="min-h-dvh bg-stone-50 px-5 pt-8 pb-10">
      <div>
        <BackButton to="/dashboard" />
        <h1 className="mt-4 text-xl font-semibold text-stone-900">
          Movimientos
        </h1>
      </div>

      <div className="mt-5 flex items-center justify-center">
        <div className="flex items-center gap-2 rounded-full bg-stone-100 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setViewedMonthId((id) => shiftMonthId(id, -1))}
            className="flex h-6 w-6 items-center justify-center rounded-full text-stone-500"
          >
            ‹
          </button>
          <span className="text-sm font-semibold text-stone-900">
            {formatMonthLabel(viewedMonthId)}
          </span>
          <button
            type="button"
            onClick={() => setViewedMonthId((id) => shiftMonthId(id, 1))}
            disabled={viewedMonthId >= currentMonthId}
            className="flex h-6 w-6 items-center justify-center rounded-full text-stone-500 disabled:opacity-30"
          >
            ›
          </button>
        </div>
      </div>

      <MovementsContent
        key={viewedMonthId}
        userId={user.uid}
        monthId={viewedMonthId}
        savingsTotalCents={savingsTotalCents}
      />
    </div>
  );
}

function MovementsContent({
  userId,
  monthId,
  savingsTotalCents,
}: {
  userId: string;
  monthId: string;
  savingsTotalCents: number;
}) {
  const [month, setMonth] = useState<Month | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const monthRef = doc(db, "users", userId, "months", monthId);
    const unsubMonth = onSnapshot(
      monthRef,
      (snap) => {
        setMonth(snap.exists() ? (snap.data() as Month) : null);
        setLoading(false);
      },
      (err) => {
        console.error("onSnapshot mes falló:", err);
        setLoading(false);
      },
    );
    return () => unsubMonth();
  }, [userId, monthId]);

  const {
    movements,
    movementsReady,
    initialSplitAhorroCents,
    isInitialSplitDeterminable,
    isMixedSplit,
    movedToAhorroCents,
    movedOutOfAhorroCents,
    ahorroExpensesCents,
    closingOcioToAhorroCents,
    closingNecesidadToAhorroCents,
    closingDeficitCoveredCents,
    untrackedCents,
    isUntrackedDeterminable,
    inflowsCents,
    netFlowCents,
    netContributionCents,
    ahorroActualPct,
    isAhorroActualDeterminable,
    envelopeDeficitWarning,
  } = useAhorroBreakdown(
    userId,
    monthId,
    month?.ahorroContributedCents ?? 0,
    month?.totalIncomeCents ?? 0,
    month?.directSavingsCents ?? 0,
    month?.distribution,
    month,
  );

  const directSavingsCents = month?.directSavingsCents ?? 0;
  const displayedInflowsCents =
    inflowsCents ?? month?.ahorroContributedCents ?? 0;
  const closedNetDeficitCents =
    month?.closed
      ? (month.remainder?.netDeficitCents ?? getMonthRemainders(month).netDeficitCents)
      : 0;

  return (
    <>
      {loading ? (
        <p className="mt-8 text-center text-stone-400">Cargando...</p>
      ) : !month ? (
        <p className="mt-8 text-center text-stone-400">
          Sin datos para este mes
        </p>
      ) : (
        <>
          {movementsReady &&
            shouldShowLegacyMovementsNotice(
              untrackedCents,
              isUntrackedDeterminable,
            ) && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                <p className="text-xs text-amber-800">
                  Solo se registran los movimientos hechos desde que existe esta
                  pantalla. Ajustes de excedente anteriores no quedaron
                  guardados aquí.
                </p>
              </div>
            )}

          <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
              Ahorro aportado este mes
            </p>
            <p className="mt-2 text-2xl font-semibold text-teal-700">
              {formatCents(displayedInflowsCents)}
            </p>
            <div className="mt-3 flex flex-col gap-1 border-t border-stone-100 pt-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-stone-600">
                  {isMixedSplit
                    ? "Reparto inicial (mixto)"
                    : "Del reparto inicial"}
                </span>
                <span className="font-medium text-stone-900">
                  {isInitialSplitDeterminable
                    ? formatCents(initialSplitAhorroCents)
                    : "No determinable"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-stone-600">De movimientos</span>
                <span className="font-medium text-stone-900">
                  {formatCents(movedToAhorroCents)}
                </span>
              </div>
              {directSavingsCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">De aportes directos</span>
                  <span className="font-medium text-stone-900">
                    {formatCents(directSavingsCents)}
                  </span>
                </div>
              )}
              {month.closed && closingOcioToAhorroCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">Del cierre de Ocio</span>
                  <span className="font-medium text-stone-900">
                    {formatCents(closingOcioToAhorroCents)}
                  </span>
                </div>
              )}
              {month.closed && closingNecesidadToAhorroCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">Del cierre de Necesidad</span>
                  <span className="font-medium text-stone-900">
                    {formatCents(closingNecesidadToAhorroCents)}
                  </span>
                </div>
              )}
              {month.closed && closedNetDeficitCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-amber-800">Déficit neto al cierre</span>
                  <span className="font-medium text-amber-700">
                    {formatCents(closedNetDeficitCents)}
                  </span>
                </div>
              )}
              {(untrackedCents !== 0 || !isInitialSplitDeterminable) && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">
                    {isUntrackedDeterminable
                      ? "Ajuste anterior no registrado"
                      : "No determinable"}
                  </span>
                  <span className="font-medium text-stone-900">
                    {isUntrackedDeterminable
                      ? formatCents(untrackedCents)
                      : "—"}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
              Balance de Ahorro este mes
            </p>
            <div className="mt-3 flex flex-col gap-1 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-stone-600">
                  {isMixedSplit ? "Reparto inicial (mixto)" : "Reparto inicial"}
                </span>
                <span className="font-medium text-stone-900">
                  {!isInitialSplitDeterminable
                    ? "No determinable"
                    : isMixedSplit
                      ? formatCents(initialSplitAhorroCents)
                      : `${month.distribution.ahorro}% · ${formatCents(initialSplitAhorroCents)}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-stone-600">Sobre ingresos</span>
                <span className="font-medium text-stone-900">
                  {formatAhorroActualLabel({
                    isAhorroActualDeterminable,
                    netContributionCents,
                    netFlowCents,
                    directSavingsCents,
                    ahorroActualPct,
                  })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-stone-600">Movido hacia Ahorro</span>
                <span className="font-medium text-emerald-700">
                  +{formatCents(movedToAhorroCents)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-stone-600">Movido fuera de Ahorro</span>
                <span className="font-medium text-red-600">
                  -{formatCents(movedOutOfAhorroCents)}
                </span>
              </div>
              {ahorroExpensesCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">
                    Compras, retiros y pagos desde Ahorro
                  </span>
                  <span className="font-medium text-red-600">
                    -{formatCents(ahorroExpensesCents)}
                  </span>
                </div>
              )}
              {month.closed && closingDeficitCoveredCents > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-600">
                    Déficit cubierto con ahorro al cierre
                  </span>
                  <span className="font-medium text-red-600">
                    -{formatCents(closingDeficitCoveredCents)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-stone-100 pt-2">
                <span className="text-stone-600">Ahorro neto del mes</span>
                <span className="font-medium text-stone-900">
                  {netFlowCents === null
                    ? "No determinable"
                    : formatCents(netFlowCents)}
                </span>
              </div>
            </div>
            {envelopeDeficitWarning && (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                {envelopeDeficitWarning}
              </div>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-3">
              <span className="text-sm text-stone-600">
                Saldo acumulado global
              </span>
              <span className="text-lg font-semibold text-teal-700">
                {formatCents(savingsTotalCents)}
              </span>
            </div>
            {/* Contraparte de la aclaración en Metas: esta pantalla mide el
                flujo del mes, no cómo está repartido el acumulado. */}
            <p className="mt-2 text-xs text-stone-400">
              Esto es lo que se movió este mes. Cómo está repartido tu
              acumulado entre metas se ve en{" "}
              <Link to="/goals" className="font-medium text-teal-600">
                Metas de ahorro →
              </Link>
            </p>
          </div>

          <MovementsListSection
            movements={movements}
            movementsReady={movementsReady}
          />
        </>
      )}
    </>
  );
}
