import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Month } from '@/types/month';
import type { ClosingPolicy } from '@/types/user';
import {
  getMonthClosingDetail,
  type MonthClosingDetail,
} from '@/services/closingDetailService';
import {
  computeClosingReconciliation,
  type ClosingReconciliation,
} from '@/utils/closingReconciliation';
import { formatMonthLabel } from '@/utils/date';
import { formatCents, toIntCents } from '@/utils/currency';
import { getMonthRemainders } from '@/utils/monthRemainders';
import { applyClosingPolicy, getClosingPolicy } from '@/utils/closingPolicy';

export type MonthClosingSummaryMode = 'compact' | 'detailed';

const LEGACY_CLOSED_NOTICE =
  'Mes cerrado con una versión anterior sin detalle completo de cierre.';

type LoadResult =
  | { mode: 'compact'; month: Month | null; error: boolean }
  | { mode: 'detailed'; detail: MonthClosingDetail | null; error: boolean };

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

const isNonNegInt = (value: unknown): value is number =>
  isInt(value) && value >= 0;

function readStrictNonNegInt(value: unknown): number | null {
  return isNonNegInt(value) ? toIntCents(value) : null;
}

function readOptionalNonNegInt(value: unknown): number | null {
  if (value === undefined) return 0;
  return isNonNegInt(value) ? toIntCents(value) : null;
}

function formatDisplayCents(value: number | null | undefined): string {
  if (!isInt(value)) return 'No disponible';
  const normalized = toIntCents(value);
  if (normalized < 0) return `−${formatCents(Math.abs(normalized))}`;
  return formatCents(normalized);
}

function formatNegativeCents(value: number | null | undefined): string {
  if (!isInt(value)) return 'No disponible';
  const normalized = toIntCents(value);
  if (normalized === 0) return formatCents(0);
  return `−${formatCents(Math.abs(normalized))}`;
}

function formatSignedCents(value: number | null | undefined): string {
  if (!isInt(value)) return 'No disponible';
  const normalized = toIntCents(value);
  if (normalized > 0) return `+${formatCents(normalized)}`;
  if (normalized < 0) return `−${formatCents(Math.abs(normalized))}`;
  return formatCents(0);
}

function hasMonthBorrowedActivity(month: Month): boolean {
  const bCapNec = month.borrowedCapsCents?.necesidad ?? 0;
  const bCapOcio = month.borrowedCapsCents?.ocio ?? 0;
  const bSpentNec = month.loanFundedSpentCents?.necesidad ?? 0;
  const bSpentOcio = month.loanFundedSpentCents?.ocio ?? 0;
  return bCapNec > 0 || bCapOcio > 0 || bSpentNec > 0 || bSpentOcio > 0;
}

/** Mount with a user/month key so a previous response is never shown for another month. */
export default function MonthClosingSummary({
  userId,
  monthId,
  closingPolicy,
  closedOnly = false,
  mode = 'compact',
  onPresented,
  children,
}: {
  userId: string;
  monthId: string;
  closingPolicy?: Partial<ClosingPolicy> | null;
  closedOnly?: boolean;
  mode?: MonthClosingSummaryMode;
  onPresented?: () => void;
  children?: ReactNode;
}) {
  const [result, setResult] = useState<LoadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const closingPolicyRef = useRef(closingPolicy);

  useEffect(() => {
    closingPolicyRef.current = closingPolicy;
  }, [closingPolicy]);

  useEffect(() => {
    let cancelled = false;
    if (mode === 'detailed') {
      getMonthClosingDetail(userId, monthId, closingPolicyRef.current).then(
        (detail) => {
          if (!cancelled) setResult({ mode: 'detailed', detail, error: false });
        },
        (error) => {
          console.error('MonthClosingSummary load error:', error);
          if (!cancelled) setResult({ mode: 'detailed', detail: null, error: true });
        },
      );
    } else {
      getDoc(doc(db, 'users', userId, 'months', monthId)).then(
        (snap) => {
          if (!cancelled) {
            setResult({
              mode: 'compact',
              month: snap.exists() ? (snap.data() as Month) : null,
              error: false,
            });
          }
        },
        (error) => {
          console.error('MonthClosingSummary load error:', error);
          if (!cancelled) setResult({ mode: 'compact', month: null, error: true });
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [userId, monthId, mode, attempt]);

  const detailedReconciliation = useMemo(() => {
    if (!result || result.mode !== 'detailed' || !result.detail) return null;
    if (result.detail.month.closed === true) return result.detail.reconciliation;
    return computeClosingReconciliation({
      month: result.detail.month,
      initialSplit: result.detail.initialSplit,
      movements: result.detail.movements,
      expenses: result.detail.expenses,
      closingPolicy,
    });
  }, [result, closingPolicy]);

  if (!result || result.mode !== mode) {
    return <p className="mt-4 text-sm text-stone-500" role="status">Cargando resumen...</p>;
  }

  const loadedMonth = result.mode === 'detailed' ? result.detail?.month ?? null : result.month;
  if (result.error || !loadedMonth || (closedOnly && !loadedMonth.closed)) {
    return (
      <div className="mt-4 text-sm">
        <p className={result.error ? 'text-red-600' : 'text-stone-500'}>
          {result.error ? 'Error al cargar el resumen. Intenta de nuevo.' : 'Sin datos de cierre para este mes.'}
        </p>
        <button type="button" className="mt-2 font-medium text-teal-700" onClick={() => {
          setResult(null);
          setAttempt((value) => value + 1);
        }}>Reintentar</button>
      </div>
    );
  }

  return (
    <>
      <PresentedSummary
        monthId={monthId}
        month={loadedMonth}
        closingPolicy={closingPolicy}
        mode={mode}
        reconciliation={detailedReconciliation}
        onPresented={onPresented}
      />
      {children}
    </>
  );
}

function PresentedSummary({
  monthId,
  month,
  closingPolicy,
  mode,
  reconciliation,
  onPresented,
}: {
  monthId: string;
  month: Month;
  closingPolicy?: Partial<ClosingPolicy> | null;
  mode: MonthClosingSummaryMode;
  reconciliation: ClosingReconciliation | null;
  onPresented?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (month.closed !== true || !container.current) return;
    const element = container.current;
    let intersecting = false;
    let presented = false;
    let frame: number | null = null;
    function present() {
      if (!intersecting || document.visibilityState !== 'visible' || presented || frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!intersecting || document.visibilityState !== 'visible' || presented) return;
        presented = true;
        onPresented?.();
      });
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      present();
    });
    observer.observe(element);
    document.addEventListener('visibilitychange', present);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', present);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [monthId, month.closed, onPresented]);

  return (
    <div ref={container}>
      {mode === 'detailed' && reconciliation ? (
        <MonthClosingSummaryDetailedContent
          monthId={monthId}
          month={month}
          reconciliation={reconciliation}
        />
      ) : (
        <MonthClosingSummaryContent
          monthId={monthId}
          month={month}
          closingPolicy={closingPolicy}
        />
      )}
    </div>
  );
}

export function MonthClosingSummaryContent({ monthId, month, closingPolicy }: {
  monthId: string;
  month: Month;
  closingPolicy?: Partial<ClosingPolicy> | null;
}) {
  const isProjection = month.closed === false;
  const hasRemainder = Boolean(month.remainder);
  const isLegacyWithoutRemainder = !isProjection && !hasRemainder;

  const remainders = isProjection ? getMonthRemainders(month) : null;
  const projected = isProjection
    ? applyClosingPolicy(remainders!, getClosingPolicy(closingPolicy))
    : null;
  const hasBorrowed = hasMonthBorrowedActivity(month);

  let necesidadToNext: number | null = null;
  let necesidadSweptToAhorro: number | null = null;
  let ocioToSavings: number | null = null;
  let ocioToNext: number | null = null;
  let netDeficit: number | null = null;
  let borrowedNecesidad: number | null = null;
  let borrowedOcio: number | null = null;
  let deficitResolution = month.remainder?.deficitResolution;
  let coveredBySavings: number | null = null;
  let uncoveredDeficit: number | null = null;

  if (isProjection) {
    necesidadToNext = projected!.necesidadToNextMonthCents;
    necesidadSweptToAhorro = projected!.necesidadSweptToAhorroCents;
    ocioToSavings = projected!.ocioToAhorroCents;
    ocioToNext = projected!.ocioToNextMonthCents;
    netDeficit = remainders!.netDeficitCents;
    borrowedNecesidad = remainders!.borrowed.necesidad;
    borrowedOcio = remainders!.borrowed.ocio;
    deficitResolution = undefined;
    coveredBySavings = 0;
    uncoveredDeficit = remainders!.netDeficitCents;
  } else if (hasRemainder && month.remainder) {
    const rem = month.remainder;
    necesidadToNext = readStrictNonNegInt(rem.necesidadToNextMonthCents);
    necesidadSweptToAhorro = readOptionalNonNegInt(rem.necesidadSweptToAhorroCents);
    ocioToSavings = readStrictNonNegInt(rem.ocioToAhorroCents);
    ocioToNext = readOptionalNonNegInt(rem.ocioToNextMonthCents);
    netDeficit = readStrictNonNegInt(rem.netDeficitCents);
    borrowedNecesidad =
      rem.borrowedNecesidadCents !== undefined
        ? readStrictNonNegInt(rem.borrowedNecesidadCents)
        : hasBorrowed
          ? null
          : 0;
    borrowedOcio =
      rem.borrowedOcioCents !== undefined
        ? readStrictNonNegInt(rem.borrowedOcioCents)
        : hasBorrowed
          ? null
          : 0;
    if (rem.deficitResolution === 'covered_by_savings') {
      coveredBySavings = readStrictNonNegInt(rem.coveredBySavingsCents);
      uncoveredDeficit = readStrictNonNegInt(rem.uncoveredDeficitCents);
    } else if (rem.deficitResolution === 'carried_forward') {
      coveredBySavings = 0;
      uncoveredDeficit = 0;
    } else {
      coveredBySavings = 0;
      uncoveredDeficit = netDeficit;
    }
  }

  return (
    <>
      <p className="mt-1 text-sm text-stone-500">
        {isProjection ? `Así va ${formatMonthLabel(monthId)}` : `Así quedó ${formatMonthLabel(monthId)}`}
      </p>
      {isProjection && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs font-medium text-amber-700">Proyección - el mes sigue abierto, esto no es definitivo todavía.</p>
        </div>
      )}
      {isLegacyWithoutRemainder && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs font-medium text-amber-700">{LEGACY_CLOSED_NOTICE}</p>
        </div>
      )}
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Resumen {formatMonthLabel(monthId)}</p>
        <div className="mt-3 flex flex-col gap-2">
          <Row label="Ingreso total" value={month.totalIncomeCents} />
          <Row label="Necesidad gastado" value={month.spentCents.necesidad} />
          <Row label="Ocio gastado" value={month.spentCents.ocio} />
        </div>
      </div>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
          {isProjection ? 'Qué pasaría con el saldo sobrante si cerrara ahora' : 'Qué pasó con el saldo sobrante'}
        </p>
        <div className="mt-3 flex flex-col gap-2">
          {(necesidadToNext === null || necesidadToNext > 0 || necesidadSweptToAhorro === 0) && (
            <Row
              label={`Necesidad propia no usada → ${isProjection ? 'se sumaría' : 'se sumó'} al mes nuevo`}
              value={necesidadToNext}
            />
          )}
          {necesidadSweptToAhorro !== null && necesidadSweptToAhorro > 0 && (
            <Row
              label={`Necesidad propia no usada → ${isProjection ? 'se sumaría' : 'se sumó'} a tu Ahorro`}
              value={necesidadSweptToAhorro}
              valueClassName="text-teal-700"
            />
          )}
          <Row
            label={`Necesidad prestada no usada → ${isProjection ? 'continuaría' : 'continuó'} al mes nuevo`}
            value={borrowedNecesidad}
            valueClassName="text-violet-700"
          />
          {ocioToNext !== null && ocioToNext > 0 && (
            <Row
              label={`Ocio propio sobrante → ${isProjection ? 'se sumaría' : 'se sumó'} al mes nuevo`}
              value={ocioToNext}
            />
          )}
          {(ocioToNext === null || ocioToNext === 0) && (
            <Row
              label={`Ocio propio sobrante → ${isProjection ? 'se sumaría' : 'se sumó'} a tu Ahorro`}
              value={ocioToSavings}
              valueClassName="text-teal-700"
            />
          )}
          {(borrowedOcio === null || borrowedOcio > 0) && (
            <Row
              label={`Ocio prestado no usado → ${isProjection ? 'continuaría' : 'continuó'} al mes nuevo`}
              value={borrowedOcio}
              valueClassName="text-violet-700"
            />
          )}
          <Row
            label="Déficit neto del mes"
            value={netDeficit}
            valueClassName={netDeficit !== null && netDeficit > 0 ? 'text-amber-700' : 'text-stone-900'}
          />
          {!isProjection && netDeficit !== null && netDeficit > 0 && deficitResolution === 'covered_by_savings' && (
            <>
              <Row label="Cubierto con ahorro sin asignar" value={coveredBySavings} valueClassName="text-teal-700" />
              {(uncoveredDeficit === null || uncoveredDeficit > 0) && (
                <Row label="Déficit pendiente sin cubrir" value={uncoveredDeficit} valueClassName="text-amber-700" />
              )}
            </>
          )}
          {!isProjection && netDeficit !== null && netDeficit > 0 && deficitResolution === 'carried_forward' && (
            <Row label="Déficit arrastrado al mes siguiente" value={netDeficit} valueClassName="text-amber-700" />
          )}
          {!isProjection && netDeficit !== null && netDeficit > 0 && (!deficitResolution || deficitResolution === 'none') && (
            <p className="mt-1 text-xs text-amber-700">
              Este déficit quedó registrado sin cubrir. Puedes compensarlo desde Historial con un asiento de ajuste.
            </p>
          )}
        </div>
      </div>
    </>
  );
}

export function MonthClosingSummaryDetailedContent({
  monthId,
  reconciliation,
}: {
  monthId: string;
  month?: Month;
  reconciliation: ClosingReconciliation;
}) {
  const monthLabel = formatMonthLabel(monthId);
  const {
    isProjection,
    initialSplit,
    availableOwn,
    allocatedOwn,
    savingsBreakdown,
    transfers,
    envelopeGaps,
    borrowed,
    differenceCents,
    isBalanced,
    missingDataReasons,
    netDeficitCents,
  } = reconciliation;

  const isLegacyClosed =
    !isProjection && missingDataReasons.includes('closed_without_remainder');
  const hasOtherMissingData = missingDataReasons.some(
    (reason) => reason !== 'closed_without_remainder',
  );

  const hasInternalEnvelopeTransfers =
    transfers !== null &&
    (transfers.necesidadToOcioCents > 0 || transfers.ocioToNecesidadCents > 0);
  const hasEnvelopeGap =
    (envelopeGaps.necesidadCents !== null && envelopeGaps.necesidadCents !== 0) ||
    (envelopeGaps.ocioCents !== null && envelopeGaps.ocioCents !== 0);
  const hasNullEnvelopeGap =
    envelopeGaps.necesidadCents === null || envelopeGaps.ocioCents === null;
  const hasUntrackedSavings =
    savingsBreakdown.untrackedSavingsCents !== null &&
    savingsBreakdown.untrackedSavingsCents !== 0;

  const toAhorroSubdetailParts: string[] = [];
  if (transfers) {
    if (transfers.toAhorroFromNecesidadCents > 0) {
      toAhorroSubdetailParts.push(`Necesidad ${formatCents(transfers.toAhorroFromNecesidadCents)}`);
    }
    if (transfers.toAhorroFromOcioCents > 0) {
      toAhorroSubdetailParts.push(`Ocio ${formatCents(transfers.toAhorroFromOcioCents)}`);
    }
  }

  const fromAhorroSubdetailParts: string[] = [];
  if (transfers) {
    if (transfers.fromAhorroToNecesidadCents > 0) {
      fromAhorroSubdetailParts.push(`a Necesidad ${formatCents(transfers.fromAhorroToNecesidadCents)}`);
    }
    if (transfers.fromAhorroToOcioCents > 0) {
      fromAhorroSubdetailParts.push(`a Ocio ${formatCents(transfers.fromAhorroToOcioCents)}`);
    }
  }

  const internalTransferParts: string[] = [];
  if (transfers) {
    if (transfers.necesidadToOcioCents > 0) {
      internalTransferParts.push(`Necesidad → Ocio: ${formatCents(transfers.necesidadToOcioCents)}`);
    }
    if (transfers.ocioToNecesidadCents > 0) {
      internalTransferParts.push(`Ocio → Necesidad: ${formatCents(transfers.ocioToNecesidadCents)}`);
    }
  }

  const summaryLabel = borrowed.hasActivity
    ? 'Ver detalle de Ahorro, traslados y préstamos'
    : 'Ver detalle de Ahorro y traslados';

  return (
    <>
      <p className="mt-1 text-sm text-stone-500">
        {isProjection ? `Así va ${monthLabel}` : `Así quedó ${monthLabel}`}
      </p>

      {isProjection && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs font-medium text-amber-700">
            Proyección - el mes sigue abierto, esto no es definitivo todavía.
          </p>
        </div>
      )}

      {isLegacyClosed && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs font-medium text-amber-700">{LEGACY_CLOSED_NOTICE}</p>
        </div>
      )}

      {hasOtherMissingData && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-xs font-medium text-amber-700">
            Faltan datos históricos para completar el cuadre de este mes.
          </p>
        </div>
      )}

      {/* Tarjeta 1: Dinero propio disponible */}
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
          Dinero propio disponible en {monthLabel}
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <div>
            <Row label="Ingresos del mes" value={availableOwn.totalIncomeCents} />
            {(availableOwn.totalIncomeCents ?? 0) > 0 && initialSplit && (
              <p className="mt-0.5 text-xs text-stone-500">
                Reparto: Necesidad {formatCents(initialSplit.necesidad)} · Ocio {formatCents(initialSplit.ocio)} · Ahorro {formatCents(initialSplit.ahorro)}
              </p>
            )}
          </div>
          {availableOwn.directSavingsCents !== null && availableOwn.directSavingsCents > 0 && (
            <Row label="Aportes directos a Ahorro" value={availableOwn.directSavingsCents} />
          )}
          {(availableOwn.inheritedTotalCents === null || availableOwn.inheritedTotalCents > 0) && (
            <Row label="Heredado del mes anterior" value={availableOwn.inheritedTotalCents} />
          )}
          {(availableOwn.carriedDeficitFromPreviousCents === null ||
            availableOwn.carriedDeficitFromPreviousCents > 0) && (
            <Row
              label="Déficit arrastrado del mes anterior"
              formattedValue={formatNegativeCents(availableOwn.carriedDeficitFromPreviousCents)}
              valueClassName="text-amber-700"
            />
          )}
          {availableOwn.closedAdjustmentsTotalCents !== null &&
            availableOwn.closedAdjustmentsTotalCents !== 0 && (
              <Row
                label="Ajustes a meses anteriores"
                formattedValue={formatSignedCents(availableOwn.closedAdjustmentsTotalCents)}
              />
            )}
          <div className="mt-1 border-t border-stone-100 pt-2">
            <Row
              label="Total disponible propio"
              value={availableOwn.totalCents}
              labelClassName="font-semibold text-stone-900"
              valueClassName="font-semibold text-stone-900"
            />
          </div>
        </div>
      </div>

      {/* Tarjeta 2: A dónde fue tu dinero propio */}
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
          A dónde fue tu dinero propio
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <Row label="Gastado en Necesidad (propio)" value={allocatedOwn.ownedSpentNecesidadCents} />
          <Row label="Gastado en Ocio (propio)" value={allocatedOwn.ownedSpentOcioCents} />
          {(allocatedOwn.ahorroExpensesCents === null || allocatedOwn.ahorroExpensesCents > 0) && (
            <Row label="Gastado desde Ahorro" value={allocatedOwn.ahorroExpensesCents} />
          )}
          {(allocatedOwn.necesidadToNextMonthCents === null ||
            allocatedOwn.necesidadToNextMonthCents > 0 ||
            (savingsBreakdown.necesidadSweptToAhorroCents === 0 && netDeficitCents === 0)) && (
            <Row
              label={`Necesidad propia → ${isProjection ? 'pasaría' : 'pasa'} al mes siguiente`}
              value={allocatedOwn.necesidadToNextMonthCents}
            />
          )}
          {allocatedOwn.ocioToNextMonthCents !== null && allocatedOwn.ocioToNextMonthCents > 0 && (
            <Row
              label={`Ocio propio → ${isProjection ? 'pasaría' : 'pasa'} al mes siguiente`}
              value={allocatedOwn.ocioToNextMonthCents}
            />
          )}
          {allocatedOwn.carriedForwardDeficitCents !== null &&
            allocatedOwn.carriedForwardDeficitCents > 0 && (
              <Row
                label="Déficit arrastrado al mes siguiente"
                formattedValue={formatNegativeCents(allocatedOwn.carriedForwardDeficitCents)}
                valueClassName="text-amber-700"
              />
            )}
          {allocatedOwn.uncoveredDeficitCents !== null && allocatedOwn.uncoveredDeficitCents > 0 && (
            <Row
              label={isProjection ? 'Déficit proyectado' : 'Déficit pendiente sin cubrir'}
              formattedValue={formatNegativeCents(allocatedOwn.uncoveredDeficitCents)}
              valueClassName="text-amber-700"
            />
          )}
          <div>
            <Row
              label={isProjection ? `Ahorro neto proyectado de ${monthLabel}` : `Ahorro neto de ${monthLabel}`}
              value={allocatedOwn.netSavingsCents}
              valueClassName={
                allocatedOwn.netSavingsCents === null
                  ? 'text-stone-900'
                  : allocatedOwn.netSavingsCents < 0
                    ? 'text-red-600'
                    : 'text-teal-700'
              }
            />
            {allocatedOwn.netSavingsCents !== null && allocatedOwn.netSavingsCents < 0 && (
              <p className="mt-0.5 text-xs text-red-600">
                Usaste {formatCents(Math.abs(toIntCents(allocatedOwn.netSavingsCents)))} de tu ahorro de meses anteriores.
              </p>
            )}
          </div>
          <div className="mt-1 border-t border-stone-100 pt-2">
            <Row
              label="Total distribuido"
              value={allocatedOwn.totalCents}
              labelClassName="font-semibold text-stone-900"
              valueClassName="font-semibold text-stone-900"
            />
          </div>

          {/* Estado del cuadre */}
          <div className="mt-2">
            {isBalanced ? (
              <span className="inline-flex items-center rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-700">
                Cuadra al centavo
              </span>
            ) : differenceCents === null ? (
              <p className="text-xs font-medium text-stone-500">Cuadre: No disponible</p>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                {differenceCents !== 0 && (
                  <p className="font-medium">
                    Diferencia en el cuadre: {formatSignedCents(differenceCents)}
                  </p>
                )}
                {envelopeGaps.necesidadCents !== null && envelopeGaps.necesidadCents !== 0 && (
                  <p>Brecha en Necesidad: {formatSignedCents(envelopeGaps.necesidadCents)}</p>
                )}
                {envelopeGaps.ocioCents !== null && envelopeGaps.ocioCents !== 0 && (
                  <p>Brecha en Ocio: {formatSignedCents(envelopeGaps.ocioCents)}</p>
                )}
                {hasUntrackedSavings && (
                  <p>
                    Ahorro sin registrar: {formatSignedCents(savingsBreakdown.untrackedSavingsCents)}
                  </p>
                )}
                {differenceCents === 0 &&
                  !hasEnvelopeGap &&
                  !hasUntrackedSavings &&
                  (hasNullEnvelopeGap || savingsBreakdown.untrackedSavingsCents === null) && (
                    <p className="font-medium">Cuadre: No disponible</p>
                  )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Detalle plegado: Ahorro, traslados y préstamos */}
      <details className="mt-4 rounded-2xl border border-stone-200 bg-white">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-teal-700">
          {summaryLabel}
        </summary>
        <div className="border-t border-stone-100 px-4 pb-4 pt-3">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
            Cómo se armó el Ahorro de {monthLabel} y traslados
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <Row label="Del reparto de ingresos" value={savingsBreakdown.initialSplitAhorroCents} />
            {savingsBreakdown.directSavingsCents !== null && savingsBreakdown.directSavingsCents > 0 && (
              <Row label="Aportes directos a Ahorro" value={savingsBreakdown.directSavingsCents} />
            )}
            {savingsBreakdown.movedToAhorroCents !== null && savingsBreakdown.movedToAhorroCents > 0 && (
              <div>
                <Row label="Traslados hacia Ahorro" value={savingsBreakdown.movedToAhorroCents} />
                {toAhorroSubdetailParts.length > 0 && (
                  <p className="mt-0.5 text-xs text-stone-500">{toAhorroSubdetailParts.join(' · ')}</p>
                )}
              </div>
            )}
            {savingsBreakdown.movedOutOfAhorroCents !== null &&
              savingsBreakdown.movedOutOfAhorroCents > 0 && (
                <div>
                  <Row
                    label="Traslados desde Ahorro"
                    formattedValue={formatNegativeCents(savingsBreakdown.movedOutOfAhorroCents)}
                  />
                  {fromAhorroSubdetailParts.length > 0 && (
                    <p className="mt-0.5 text-xs text-stone-500">
                      {fromAhorroSubdetailParts.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            {(savingsBreakdown.ocioToAhorroCents === null ||
              savingsBreakdown.ocioToAhorroCents > 0 ||
              allocatedOwn.ocioToNextMonthCents === 0) && (
              <Row
                label={`Sobrante de Ocio → ${isProjection ? 'se sumaría a tu Ahorro' : 'a tu Ahorro'}`}
                value={savingsBreakdown.ocioToAhorroCents}
                valueClassName="text-teal-700"
              />
            )}
            {savingsBreakdown.necesidadSweptToAhorroCents !== null &&
              savingsBreakdown.necesidadSweptToAhorroCents > 0 && (
                <Row
                  label={`Sobrante de Necesidad → ${isProjection ? 'se sumaría a tu Ahorro' : 'a tu Ahorro'}`}
                  value={savingsBreakdown.necesidadSweptToAhorroCents}
                  valueClassName="text-teal-700"
                />
              )}
            {savingsBreakdown.ahorroExpensesCents !== null &&
              savingsBreakdown.ahorroExpensesCents > 0 && (
                <Row
                  label="Gastado desde Ahorro"
                  formattedValue={formatNegativeCents(savingsBreakdown.ahorroExpensesCents)}
                />
              )}
            {savingsBreakdown.coveredBySavingsCents !== null &&
              savingsBreakdown.coveredBySavingsCents > 0 && (
                <Row
                  label="Déficit cubierto con ahorro sin asignar"
                  formattedValue={formatNegativeCents(savingsBreakdown.coveredBySavingsCents)}
                />
              )}
            {savingsBreakdown.closedAdjustmentsAhorroCents !== null &&
              savingsBreakdown.closedAdjustmentsAhorroCents !== 0 && (
                <Row
                  label="Ajustes a meses anteriores (Ahorro)"
                  formattedValue={formatSignedCents(savingsBreakdown.closedAdjustmentsAhorroCents)}
                />
              )}
            {hasUntrackedSavings && (
              <Row
                label="Ahorro sin registrar"
                formattedValue={formatSignedCents(savingsBreakdown.untrackedSavingsCents)}
                valueClassName="text-amber-700"
              />
            )}
            <div className="mt-1 border-t border-stone-100 pt-2">
              <Row
                label={`= ${isProjection ? `Ahorro neto proyectado de ${monthLabel}` : `Ahorro neto de ${monthLabel}`}`}
                value={savingsBreakdown.netSavingsCents}
                labelClassName="font-semibold text-stone-900"
                valueClassName={
                  savingsBreakdown.netSavingsCents === null
                    ? 'font-semibold text-stone-900'
                    : savingsBreakdown.netSavingsCents < 0
                      ? 'font-semibold text-red-600'
                      : 'font-semibold text-teal-700'
                }
              />
            </div>
          </div>

          {hasInternalEnvelopeTransfers && (
            <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
              <p className="text-xs font-medium text-stone-700">Traslados entre Necesidad y Ocio</p>
              <p className="mt-0.5 text-xs text-stone-500">
                {internalTransferParts.join(' · ')}. No cambian el Ahorro.
              </p>
            </div>
          )}

          {hasEnvelopeGap && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              <p className="font-medium">Brecha detectada en sobres propios:</p>
              {envelopeGaps.necesidadCents !== null && envelopeGaps.necesidadCents !== 0 && (
                <p>Necesidad: {formatSignedCents(envelopeGaps.necesidadCents)}</p>
              )}
              {envelopeGaps.ocioCents !== null && envelopeGaps.ocioCents !== 0 && (
                <p>Ocio: {formatSignedCents(envelopeGaps.ocioCents)}</p>
              )}
            </div>
          )}

          {borrowed.hasActivity && (
            <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-violet-700">
                Dinero de préstamos en {monthLabel}
              </p>
              <p className="mt-0.5 text-xs text-violet-700">
                El dinero prestado no es ingreso ni se convierte en ahorro.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                <Row
                  label="Disponible prestado en el mes"
                  value={borrowed.totalAvailableCents}
                  valueClassName="text-violet-700"
                />
                {borrowed.spentNecesidadCents !== null && borrowed.spentNecesidadCents > 0 && (
                  <Row
                    label="Gastado con préstamo en Necesidad"
                    value={borrowed.spentNecesidadCents}
                    valueClassName="text-violet-700"
                  />
                )}
                {borrowed.spentOcioCents !== null && borrowed.spentOcioCents > 0 && (
                  <Row
                    label="Gastado con préstamo en Ocio"
                    value={borrowed.spentOcioCents}
                    valueClassName="text-violet-700"
                  />
                )}
                <Row
                  label={`Prestado no usado → ${isProjection ? 'continuaría' : 'pasa'} al mes siguiente`}
                  value={borrowed.totalRemainingCents}
                  valueClassName="text-violet-700"
                />
                {!borrowed.isBalanced && borrowed.differenceCents !== null && (
                  <p className="mt-1 text-xs font-medium text-amber-700">
                    Diferencia en dinero prestado: {formatSignedCents(borrowed.differenceCents)}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </details>
    </>
  );
}

function Row({
  label,
  value,
  formattedValue,
  labelClassName = 'text-stone-600',
  valueClassName = 'text-stone-900',
}: {
  label: string;
  value?: number | null | undefined;
  formattedValue?: string;
  labelClassName?: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={`text-sm ${labelClassName}`}>{label}</span>
      <span className={`text-sm font-medium whitespace-nowrap ${valueClassName}`}>
        {formattedValue !== undefined ? formattedValue : formatDisplayCents(value)}
      </span>
    </div>
  );
}
