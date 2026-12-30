import { useEffect, useMemo, useState } from "react";
import { ChevronDown, CreditCard as CreditCardIcon, Plus } from "lucide-react";
import BackButton from "@/components/BackButton";
import { useAuthStore } from "@/store/authStore";
import { checkAndRememberMonthClosing } from "@/services/monthClosingNoticeService";
import {
  cancelLatestCreditCardStatement,
  clearCreditCardRevolvingPlan,
  confirmCreditCardStatement,
  createCreditCard,
  deleteCreditCardPayment,
  deleteUnusedCreditCard,
  recordCreditCardPayment,
  saveCreditCardRevolvingPlan,
  updateCreditCardAnnualRate,
  watchCreditCardPayments,
  watchCreditCardStatements,
  watchCreditCards,
} from "@/services/creditCardService";
import type {
  CreditCardPaymentMode,
  CreditCardPaymentWithId,
  CreditCardStatementWithId,
  CreditCardWithId,
} from "@/types/creditCard";
import {
  MAX_REVOLVING_INSTALLMENTS,
  buildRevolvingInstallmentPlan,
  estimateNextCycleInterest,
  formatAnnualRateBps,
  isValidAnnualRateBps,
  isValidIsoCalendarDate,
  percentToAnnualRateBps,
} from "@/utils/creditCardRevolving";
import {
  getAvailableCreditCents,
  getCreditCardDisplayName,
  getCreditCardStatementStatus,
  getDueDateForClosing,
  getMostRecentClosingDate,
} from "@/utils/creditCards";
import { formatCents, toIntCents } from "@/utils/currency";
import { formatDateLabel, getMonthId, toDateInputValue } from "@/utils/date";
import { addMonthsToDate } from "@/utils/loans";

const DECIMAL_TWO_PLACES_RE = /^\d+(?:[.,]\d{1,2})?$/;
const INTEGER_ONLY_RE = /^\d+$/;

export type AnnualRateParseResult =
  | { ok: true; bps: number | null }
  | { ok: false; error: string };

/**
 * Valida una entrada de TEA anual (%) opcional:
 * - Vacío -> `{ ok: true, bps: null }` (nunca convierte vacío en 0).
 * - Número no negativo con máximo 2 decimales dentro de 0..500%.
 */
// Exportado para pruebas unitarias sin crear un archivo extra en este paso.
// eslint-disable-next-line react-refresh/only-export-components
export function parseAnnualRateInput(raw: string): AnnualRateParseResult {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, bps: null };
  }
  if (!DECIMAL_TWO_PLACES_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Ingresa una TEA válida (0 a 500%) con máximo 2 decimales.",
    };
  }
  const normalized = trimmed.replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
    return {
      ok: false,
      error: "La TEA debe estar entre 0% y 500%.",
    };
  }
  const bps = percentToAnnualRateBps(parsed);
  if (bps === null) {
    return {
      ok: false,
      error: "La TEA debe estar entre 0% y 500%.",
    };
  }
  return { ok: true, bps };
}

function parsePlanPrincipalInput(
  raw: string,
  maxDebtCents: number,
): { ok: true; cents: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!DECIMAL_TWO_PLACES_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Ingresa un monto válido en soles con máximo 2 decimales.",
    };
  }
  const parsed = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      ok: false,
      error: "El monto a financiar debe ser mayor a S/ 0.00.",
    };
  }
  const cents = toIntCents(parsed * 100);
  if (cents <= 0) {
    return {
      ok: false,
      error: "El monto a financiar debe ser mayor a S/ 0.00.",
    };
  }
  if (cents > maxDebtCents) {
    return {
      ok: false,
      error: `El monto no puede superar la deuda actual (${formatCents(maxDebtCents)}).`,
    };
  }
  return { ok: true, cents };
}

function parseInstallmentCountInput(
  raw: string,
): { ok: true; count: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!INTEGER_ONLY_RE.test(trimmed)) {
    return {
      ok: false,
      error: `Ingresa un número entero de cuotas entre 1 y ${MAX_REVOLVING_INSTALLMENTS}.`,
    };
  }
  const count = Number(trimmed);
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > MAX_REVOLVING_INSTALLMENTS
  ) {
    return {
      ok: false,
      error: `Las cuotas deben estar entre 1 y ${MAX_REVOLVING_INSTALLMENTS}.`,
    };
  }
  return { ok: true, count };
}

function formatMonthlyRatePercent(monthlyRate: number): string {
  return `${(monthlyRate * 100).toFixed(2)}%`;
}

function getDefaultFirstDueDate(
  card: Pick<CreditCardWithId, "closingDay" | "dueDay" | "activeStatement">,
  today: string,
): string {
  if (card.activeStatement && card.activeStatement.dueDate >= today) {
    return card.activeStatement.dueDate;
  }
  let candidate = getDueDateForClosing(
    getMostRecentClosingDate(card.closingDay),
    card.dueDay,
  );
  while (candidate < today) {
    candidate = addMonthsToDate(candidate, 1);
  }
  return candidate;
}

export default function CreditCards() {
  const user = useAuthStore((state) => state.user);
  const [cards, setCards] = useState<CreditCardWithId[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    if (!user) return;
    checkAndRememberMonthClosing(user.uid).catch((error) => {
      console.error("checkAndCloseMonth falló:", error);
    });
    return watchCreditCards(
      user.uid,
      (nextCards) => {
        setCards(nextCards);
        setLoading(false);
      },
      (error) => {
        console.error("watchCreditCards falló:", error);
        setLoadError("No se pudieron cargar las tarjetas.");
        setLoading(false);
      },
    );
  }, [user]);

  if (!user) return null;

  const totalDebtCents = cards.reduce(
    (sum, card) => sum + card.currentDebtCents,
    0,
  );
  const totalAvailableCents = cards.reduce(
    (sum, card) => sum + Math.max(0, getAvailableCreditCents(card)),
    0,
  );

  return (
    <div className="min-h-dvh bg-stone-50 px-5 pb-10 pt-8">
      <header>
        <BackButton to="/dashboard" fixed />
        <div className="mt-4 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-stone-900">
              Tarjetas de crédito
            </h1>
            <p className="text-xs text-stone-400">
              Deuda revolvente, separada de tu presupuesto
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((value) => !value)}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-sky-600 px-3 py-2 text-sm font-medium text-white"
          >
            <Plus size={15} /> {showCreate ? "Cerrar" : "Nueva"}
          </button>
        </div>
      </header>

      <section className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border border-sky-200 bg-white p-4">
        <div>
          <p className="text-xs text-stone-400">Deuda actual</p>
          <p className="mt-1 text-xl font-semibold text-sky-700">
            {formatCents(totalDebtCents)}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-400">Línea disponible total</p>
          <p className="mt-1 text-xl font-semibold text-stone-800">
            {formatCents(totalAvailableCents)}
          </p>
        </div>
      </section>

      {showCreate && (
        <CreateCreditCardForm
          userId={user.uid}
          onDone={() => setShowCreate(false)}
        />
      )}

      {loadError && <p className="mt-4 text-sm text-red-600">{loadError}</p>}

      <main className="mt-5 flex flex-col gap-4">
        {loading ? (
          <p className="py-8 text-center text-stone-400">Cargando...</p>
        ) : cards.length === 0 ? (
          <p className="py-8 text-center text-stone-400">
            Todavía no registraste tarjetas de crédito.
          </p>
        ) : (
          cards.map((card) => (
            <CreditCardCard key={card.id} card={card} userId={user.uid} />
          ))
        )}
      </main>
    </div>
  );
}

function CreateCreditCardForm({
  userId,
  onDone,
}: {
  userId: string;
  onDone: () => void;
}) {
  const [issuer, setIssuer] = useState("");
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("");
  const [closingDay, setClosingDay] = useState("");
  const [dueDay, setDueDay] = useState("");
  const [annualRate, setAnnualRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const parsedRate = parseAnnualRateInput(annualRate);
    if (!parsedRate.ok) {
      setError(parsedRate.error);
      setSaving(false);
      return;
    }
    try {
      await createCreditCard(userId, {
        issuer,
        name,
        creditLimitCents: Math.round(parseFloat(limit) * 100),
        closingDay: Number(closingDay),
        dueDay: Number(dueDay),
        ...(parsedRate.bps !== null ? { annualRateBps: parsedRate.bps } : {}),
      });
      onDone();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo registrar la tarjeta",
      );
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-4 flex flex-col gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4"
    >
      <p className="font-medium text-sky-900">Nueva tarjeta</p>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Entidad
        <input
          value={issuer}
          onChange={(event) => setIssuer(event.target.value)}
          placeholder="BCP, Interbank, banco..."
          className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Nombre de la tarjeta
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Visa Oro, Clásica..."
          className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Línea de crédito (S/)
        <input
          type="number"
          inputMode="decimal"
          min="0.01"
          step="0.01"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
          className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-sm text-stone-600">
          Día de corte
          <input
            type="number"
            min="1"
            max="31"
            value={closingDay}
            onChange={(event) => setClosingDay(event.target.value)}
            className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-stone-600">
          Día de vencimiento
          <input
            type="number"
            min="1"
            max="31"
            value={dueDay}
            onChange={(event) => setDueDay(event.target.value)}
            className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
          />
        </label>
      </div>
      <p className="text-xs text-sky-700">
        Si un mes no tiene ese día, se usará su último día.
      </p>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        TEA anual (%)
        <input
          type="number"
          inputMode="decimal"
          min="0"
          max="500"
          step="0.01"
          placeholder="Ej. 55.50"
          value={annualRate}
          onChange={(event) => setAnnualRate(event.target.value)}
          className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-stone-900"
        />
      </label>
      <p className="text-xs text-sky-700">
        Opcional. La encuentras en tu estado de cuenta; sirve para estimar intereses y armar planes de cuotas.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="rounded-xl bg-sky-600 py-2.5 text-sm font-medium text-white disabled:opacity-50"
      >
        {saving ? "Guardando..." : "Registrar tarjeta"}
      </button>
    </form>
  );
}

type CreditCardPanel = "statement" | "payment" | "tea" | "plan" | "history";

export function ShortenedTermNotice({
  requestedCount,
  effectiveCount,
}: {
  requestedCount: number;
  effectiveCount: number;
}) {
  if (effectiveCount >= requestedCount) return null;
  return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
      El plazo efectivo se ajustó a {effectiveCount}{" "}
      {effectiveCount === 1 ? "cuota" : "cuotas"} por redondeo al centavo.
    </p>
  );
}

export function CreditCardRevolvingEstimate({
  card,
}: {
  card: Pick<
    CreditCardWithId,
    "currentDebtCents" | "annualRateBps" | "activeStatement"
  >;
}) {
  const hasValidTea = isValidAnnualRateBps(card.annualRateBps);

  if (!hasValidTea) {
    if (card.currentDebtCents <= 0) return null;
    return (
      <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
        Configura la TEA para ver el interés estimado del próximo ciclo.
      </div>
    );
  }

  const estimate = estimateNextCycleInterest({
    currentDebtCents: card.currentDebtCents,
    annualRateBps: card.annualRateBps,
    activeStatement: card.activeStatement,
  });

  if (!estimate) return null;

  if (estimate.basis === "paid_in_full") {
    return (
      <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
        Estado cubierto al total: S/ 0.00 de interés estimado en el próximo ciclo.
      </div>
    );
  }

  if (estimate.estimatedInterestCents > 0) {
    return (
      <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        <div className="flex items-center justify-between gap-2">
          <span>Interés estimado próximo ciclo</span>
          <span className="font-semibold whitespace-nowrap">
            {formatCents(estimate.estimatedInterestCents)}
          </span>
        </div>
        <p className="mt-1 text-amber-700">
          TEA {formatAnnualRateBps(estimate.annualRateBps)} · TEM aprox.{" "}
          {formatMonthlyRatePercent(estimate.monthlyRate)}
        </p>
        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-amber-200 pt-1.5">
          <span className="font-medium">Saldo revolvente proyectado:</span>
          <span className="font-semibold whitespace-nowrap">
            {formatCents(estimate.projectedBalanceCents)}
          </span>
        </div>
        <p className="mt-1.5 text-amber-700">
          Estimación referencial (sin desgravamen ni cargos diarios). No modifica tus saldos ni registra cargos automáticos.
        </p>
      </div>
    );
  }

  if (estimate.revolvingBaseCents > 0 && estimate.estimatedInterestCents === 0) {
    return (
      <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
        TEA 0%: S/ 0.00 de interés estimado en el próximo ciclo.
      </div>
    );
  }

  return null;
}

export function CreditCardSavedPlanView({
  card,
  onClearPlan,
  clearingPlan = false,
}: {
  card: Pick<CreditCardWithId, "currentDebtCents" | "revolvingPlan">;
  onClearPlan?: () => void;
  clearingPlan?: boolean;
}) {
  const savedPlan = card.revolvingPlan;
  if (!savedPlan) return null;

  const schedule = buildRevolvingInstallmentPlan({
    principalCents: savedPlan.principalCents,
    annualRateBps: savedPlan.annualRateBps,
    installmentCount: savedPlan.installmentCount,
    firstDueDate: savedPlan.firstDueDate,
  });

  const debtPaidOff = card.currentDebtCents === 0;
  const debtChanged =
    card.currentDebtCents > 0 &&
    card.currentDebtCents !== savedPlan.principalCents;

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-stone-900">Plan de cuotas guardado</p>
          <p className="mt-0.5 text-stone-500">
            TEA del plan: {formatAnnualRateBps(savedPlan.annualRateBps)} · Primera cuota:{" "}
            {formatDateLabel(savedPlan.firstDueDate)}
          </p>
        </div>
        {onClearPlan && (
          <button
            type="button"
            disabled={clearingPlan}
            onClick={onClearPlan}
            className="shrink-0 font-medium text-red-600 disabled:opacity-50"
          >
            {clearingPlan ? "Quitando..." : "Quitar plan"}
          </button>
        )}
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-stone-600">
        <p>
          Cuota mensual estimada:{" "}
          <span className="font-semibold text-stone-900">
            {formatCents(savedPlan.estimatedMonthlyPaymentCents)}
          </span>
        </p>
        <p>
          Plazo efectivo:{" "}
          <span className="font-medium text-stone-900">
            {savedPlan.installmentCount}{" "}
            {savedPlan.installmentCount === 1 ? "cuota" : "cuotas"}
          </span>
        </p>
        <p>
          Capital del plan:{" "}
          <span className="font-medium text-stone-900">
            {formatCents(savedPlan.principalCents)}
          </span>
        </p>
        <p>
          Interés total estimado:{" "}
          <span className="font-medium text-stone-900">
            {formatCents(savedPlan.totalInterestCents)}
          </span>
        </p>
        <p className="col-span-2 border-t border-stone-100 pt-1.5">
          Total a pagar:{" "}
          <span className="font-semibold text-stone-900">
            {formatCents(savedPlan.totalPaymentCents)}
          </span>
        </p>
      </div>

      <p className="mt-2 text-stone-500">
        Guía informativa de pago: no modifica tus sobres, deuda ni registra pagos automáticos.
      </p>

      {debtPaidOff && (
        <p className="mt-2 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-teal-800">
          Tu deuda actual ya está en S/ 0.00. Puedes quitar este plan guardado.
        </p>
      )}
      {debtChanged && (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800">
          Tu deuda actual ({formatCents(card.currentDebtCents)}) cambió respecto al capital del plan guardado. Puedes actualizarlo o quitarlo.
        </p>
      )}

      {schedule && (
        <details className="mt-2.5 rounded-lg border border-stone-200 bg-stone-50">
          <summary className="cursor-pointer select-none px-3 py-2 font-medium text-sky-700">
            Ver cronograma de cuotas
          </summary>
          <div className="flex flex-col gap-1.5 border-t border-stone-200 px-3 py-2">
            {schedule.installments.map((item) => (
              <div
                key={item.number}
                className="flex items-center justify-between gap-2 text-stone-600"
              >
                <span>
                  #{item.number} · {formatDateLabel(item.dueDate)}
                </span>
                <span className="whitespace-nowrap">
                  <span className="font-medium text-stone-900">
                    {formatCents(item.totalCents)}
                  </span>{" "}
                  (cap. {formatCents(item.principalCents)} + int.{" "}
                  {formatCents(item.interestCents)})
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function CreditCardCard({
  card,
  userId,
}: {
  card: CreditCardWithId;
  userId: string;
}) {
  const [openPanel, setOpenPanel] = useState<CreditCardPanel | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const today = toDateInputValue();
  const availableCents = getAvailableCreditCents(card);
  const active = card.activeStatement;
  const status = active
    ? getCreditCardStatementStatus(active, today)
    : null;
  const hasValidTea = isValidAnnualRateBps(card.annualRateBps);

  function togglePanel(panel: CreditCardPanel) {
    setConfirmDelete(false);
    setActionError(null);
    setOpenPanel((current) => (current === panel ? null : panel));
  }

  async function handleDelete() {
    setActionError(null);
    try {
      await deleteUnusedCreditCard(userId, card.id);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "No se pudo borrar la tarjeta",
      );
      setConfirmDelete(false);
    }
  }

  return (
    <article className="rounded-2xl border border-stone-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <span className="rounded-xl bg-sky-50 p-2 text-sky-600">
            <CreditCardIcon size={18} />
          </span>
          <div>
            <p className="font-semibold text-stone-900">
              {getCreditCardDisplayName(card)}
            </p>
            <p className="text-xs text-stone-400">
              Corte: día {card.closingDay} · vence: día {card.dueDay}
            </p>
          </div>
        </div>
        <span className="rounded-full bg-sky-50 px-2 py-1 text-xs font-medium text-sky-700">
          {formatCents(card.currentDebtCents)} deuda
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <p className="text-stone-500">
          Línea: <span className="font-medium text-stone-800">{formatCents(card.creditLimitCents)}</span>
        </p>
        <p className="text-stone-500">
          Disponible: <span className="font-medium text-stone-800">{formatCents(Math.max(0, availableCents))}</span>
        </p>
        <p className="text-stone-500">
          TEA:{" "}
          <span className="font-medium text-stone-800">
            {hasValidTea ? formatAnnualRateBps(card.annualRateBps) : "Sin configurar"}
          </span>
        </p>
        {availableCents < 0 && (
          <p className="text-stone-500">
            Exceso: <span className="font-medium text-stone-800">{formatCents(-availableCents)}</span>
          </p>
        )}
      </div>

      {active ? (
        <div className="mt-3 rounded-xl bg-stone-50 p-3 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-stone-500">
              Vence {formatDateLabel(active.dueDate)}
            </span>
            <StatementStatusLabel status={status!} />
          </div>
          <div className="mt-2 flex justify-between text-stone-600">
            <span>Mínimo: {formatCents(active.minimumPaymentCents)}</span>
            <span>Total: {formatCents(active.totalPaymentCents)}</span>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-xs text-stone-400">
          Sin estado de cuenta confirmado.
        </p>
      )}

      <CreditCardRevolvingEstimate card={card} />

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => togglePanel("statement")}
          className="rounded-lg border border-sky-300 py-2 text-xs font-medium text-sky-700"
        >
          Confirmar estado
        </button>
        <button
          type="button"
          disabled={card.currentDebtCents <= 0}
          onClick={() => togglePanel("payment")}
          className="rounded-lg bg-sky-600 py-2 text-xs font-medium text-white disabled:opacity-40"
        >
          Registrar pago
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => togglePanel("tea")}
          className="rounded-lg border border-stone-300 py-2 text-xs text-stone-600"
        >
          {hasValidTea ? "Editar TEA" : "Configurar TEA"}
        </button>
        <button
          type="button"
          disabled={card.currentDebtCents <= 0 && !card.revolvingPlan}
          onClick={() => togglePanel("plan")}
          className="rounded-lg border border-stone-300 py-2 text-xs text-stone-600 disabled:opacity-40"
        >
          {card.revolvingPlan ? "Ver plan de cuotas" : "Plan de cuotas"}
        </button>
      </div>
      <button
        type="button"
        onClick={() => togglePanel("history")}
        className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-stone-300 py-2 text-xs text-stone-600"
      >
        Historial <ChevronDown size={13} className={openPanel === "history" ? "rotate-180" : ""} />
      </button>

      {openPanel === "statement" && (
        <StatementForm
          card={card}
          userId={userId}
          onDone={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "payment" && (
        <CardPaymentForm
          card={card}
          userId={userId}
          onDone={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "tea" && (
        <AnnualRateForm
          card={card}
          userId={userId}
          onDone={() => setOpenPanel(null)}
        />
      )}
      {openPanel === "plan" && (
        <RevolvingPlanPanel
          card={card}
          userId={userId}
          onOpenTea={() => setOpenPanel("tea")}
        />
      )}
      {openPanel === "history" && (
        <CardHistory card={card} userId={userId} />
      )}

      {card.currentDebtCents === 0 && !card.activeStatement && !confirmDelete && (
        <button
          type="button"
          onClick={() => {
            setOpenPanel(null);
            setConfirmDelete(true);
          }}
          className="mt-3 text-xs text-red-600"
        >
          Eliminar tarjeta sin actividad
        </button>
      )}
      {confirmDelete && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-xs text-amber-800">
            Solo se eliminará si no tiene compras, estados ni pagos.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="flex-1 rounded-lg border border-amber-300 py-1.5 text-xs text-amber-800"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="flex-1 rounded-lg bg-red-600 py-1.5 text-xs font-medium text-white"
            >
              Confirmar
            </button>
          </div>
        </div>
      )}
      {actionError && <p className="mt-2 text-xs text-red-600">{actionError}</p>}
    </article>
  );
}

function AnnualRateForm({
  card,
  userId,
  onDone,
}: {
  card: CreditCardWithId;
  userId: string;
  onDone: () => void;
}) {
  const initialValue = isValidAnnualRateBps(card.annualRateBps)
    ? formatAnnualRateBps(card.annualRateBps).replace("%", "")
    : "";
  const [annualRate, setAnnualRate] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasCurrentTea = card.annualRateBps !== undefined;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const parsed = parseAnnualRateInput(annualRate);
    if (!parsed.ok) {
      setError(parsed.error);
      setSaving(false);
      return;
    }
    try {
      await updateCreditCardAnnualRate(userId, card.id, parsed.bps);
      onDone();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo actualizar la TEA",
      );
      setSaving(false);
    }
  }

  async function handleClear() {
    setSaving(true);
    setError(null);
    try {
      await updateCreditCardAnnualRate(userId, card.id, null);
      onDone();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo quitar la TEA",
      );
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3"
    >
      <p className="text-sm font-medium text-sky-900">
        {hasCurrentTea ? "Editar TEA anual" : "Configurar TEA anual"}
      </p>
      <label className="flex flex-col gap-1 text-xs text-stone-600">
        TEA anual (%)
        <input
          type="number"
          inputMode="decimal"
          min="0"
          max="500"
          step="0.01"
          placeholder="Ej. 55.50"
          value={annualRate}
          onChange={(event) => setAnnualRate(event.target.value)}
          className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
        />
      </label>
      <p className="text-xs text-sky-700">
        La encuentras en tu estado de cuenta. Se usa solo para estimaciones informativas y planes de cuotas.
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        {hasCurrentTea && (
          <button
            type="button"
            disabled={saving}
            onClick={handleClear}
            className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-600 disabled:opacity-50"
          >
            Quitar TEA
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="flex-1 rounded-lg bg-sky-600 py-2 text-xs font-medium text-white disabled:opacity-50"
        >
          {saving ? "Guardando..." : "Guardar TEA"}
        </button>
      </div>
    </form>
  );
}

function RevolvingPlanPanel({
  card,
  userId,
  onOpenTea,
}: {
  card: CreditCardWithId;
  userId: string;
  onOpenTea: () => void;
}) {
  const today = toDateInputValue();
  const [principalInput, setPrincipalInput] = useState(
    card.currentDebtCents > 0 ? (card.currentDebtCents / 100).toFixed(2) : "",
  );
  const [installmentsInput, setInstallmentsInput] = useState("6");
  const [firstDueDate, setFirstDueDate] = useState(() =>
    getDefaultFirstDueDate(card, today),
  );
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasValidTea = isValidAnnualRateBps(card.annualRateBps);

  const parsedPrincipal =
    card.currentDebtCents > 0
      ? parsePlanPrincipalInput(principalInput, card.currentDebtCents)
      : null;
  const parsedCount = parseInstallmentCountInput(installmentsInput);
  const hasValidFirstDueDate = isValidIsoCalendarDate(firstDueDate);

  const preview = useMemo(() => {
    if (
      !hasValidTea ||
      !parsedPrincipal?.ok ||
      !parsedCount.ok ||
      !hasValidFirstDueDate
    ) {
      return null;
    }
    return buildRevolvingInstallmentPlan({
      principalCents: parsedPrincipal.cents,
      annualRateBps: card.annualRateBps!,
      installmentCount: parsedCount.count,
      firstDueDate,
    });
  }, [hasValidTea, parsedPrincipal, parsedCount, hasValidFirstDueDate, card.annualRateBps, firstDueDate]);

  async function handleClearPlan() {
    setClearing(true);
    setError(null);
    try {
      await clearCreditCardRevolvingPlan(userId, card.id);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "No se pudo quitar el plan guardado",
      );
    } finally {
      setClearing(false);
    }
  }

  async function handleSavePlan(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!hasValidTea) {
      setError("Configura la TEA de la tarjeta antes de guardar un plan.");
      return;
    }
    if (!parsedPrincipal || !parsedPrincipal.ok) {
      setError(parsedPrincipal?.error ?? "Revisa el monto a financiar.");
      return;
    }
    if (!parsedCount.ok) {
      setError(parsedCount.error);
      return;
    }
    if (!hasValidFirstDueDate) {
      setError("Revisa la primera fecha de pago.");
      return;
    }
    setSaving(true);
    try {
      await saveCreditCardRevolvingPlan(userId, card.id, {
        principalCents: parsedPrincipal.cents,
        installmentCount: parsedCount.count,
        firstDueDate,
      });
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo guardar el plan de cuotas",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
      {card.revolvingPlan && (
        <CreditCardSavedPlanView
          card={card}
          onClearPlan={handleClearPlan}
          clearingPlan={clearing}
        />
      )}

      {card.currentDebtCents > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
          <p className="text-sm font-medium text-sky-900">
            {card.revolvingPlan ? "Actualizar plan de cuotas" : "Simular plan de cuotas"}
          </p>

          {!hasValidTea ? (
            <div className="mt-2 flex flex-col gap-2 text-xs text-stone-600">
              <p>
                Configura primero la TEA anual de la tarjeta para simular y guardar un plan de cuotas.
              </p>
              <button
                type="button"
                onClick={onOpenTea}
                className="self-start rounded-lg bg-sky-600 px-3 py-1.5 font-medium text-white"
              >
                Configurar TEA
              </button>
            </div>
          ) : (
            <form onSubmit={handleSavePlan} className="mt-2 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <MoneyInput
                  label="Monto a financiar (S/)"
                  value={principalInput}
                  onChange={setPrincipalInput}
                />
                <label className="flex flex-col gap-1 text-xs text-stone-600">
                  Número de cuotas
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={MAX_REVOLVING_INSTALLMENTS}
                    step="1"
                    value={installmentsInput}
                    onChange={(event) => setInstallmentsInput(event.target.value)}
                    className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-xs text-stone-600">
                Primera fecha de pago
                <input
                  type="date"
                  value={firstDueDate}
                  onChange={(event) => setFirstDueDate(event.target.value)}
                  className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
                />
              </label>

              {parsedPrincipal && !parsedPrincipal.ok && principalInput.trim() !== "" && (
                <p className="text-xs text-red-600">{parsedPrincipal.error}</p>
              )}
              {!parsedCount.ok && installmentsInput.trim() !== "" && (
                <p className="text-xs text-red-600">{parsedCount.error}</p>
              )}

              {preview && parsedCount.ok && (
                <div className="flex flex-col gap-1.5 rounded-lg border border-sky-200 bg-white p-2.5 text-xs text-stone-600">
                  <div className="flex justify-between gap-2">
                    <span>Cuota mensual estimada</span>
                    <span className="font-semibold text-stone-900">
                      {formatCents(preview.estimatedMonthlyPaymentCents)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Plazo efectivo</span>
                    <span className="font-medium text-stone-900">
                      {preview.installmentCount}{" "}
                      {preview.installmentCount === 1 ? "cuota" : "cuotas"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Interés total</span>
                    <span className="font-medium text-stone-900">
                      {formatCents(preview.totalInterestCents)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-stone-100 pt-1">
                    <span>Total a pagar</span>
                    <span className="font-semibold text-stone-900">
                      {formatCents(preview.totalPaymentCents)}
                    </span>
                  </div>
                  <ShortenedTermNotice
                    requestedCount={parsedCount.count}
                    effectiveCount={preview.installmentCount}
                  />
                </div>
              )}

              <p className="text-xs text-sky-700">
                Guía informativa de pago: no modifica tus sobres, deuda ni registra pagos automáticos.
              </p>

              <button
                type="submit"
                disabled={saving || !preview}
                className="rounded-lg bg-sky-600 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {saving ? "Guardando..." : "Guardar plan"}
              </button>
            </form>
          )}
        </div>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

function StatementStatusLabel({
  status,
}: {
  status: ReturnType<typeof getCreditCardStatementStatus>;
}) {
  const labels = {
    pending: "Pendiente",
    overdue: "Pago mínimo vencido",
    "minimum-covered": "Mínimo cubierto · saldo pendiente",
    paid: "Pagado",
  } as const;
  return (
    <span className={status === "overdue" ? "font-medium text-red-600" : "font-medium text-sky-700"}>
      {labels[status]}
    </span>
  );
}

function StatementForm({
  card,
  userId,
  onDone,
}: {
  card: CreditCardWithId;
  userId: string;
  onDone: () => void;
}) {
  const initialClosingDate = useMemo(
    () => getMostRecentClosingDate(card.closingDay),
    [card.closingDay],
  );
  const [closingDate, setClosingDate] = useState(initialClosingDate);
  const [dueDate, setDueDate] = useState(
    getDueDateForClosing(initialClosingDate, card.dueDay),
  );
  const [statementBalance, setStatementBalance] = useState("");
  const [minimumPayment, setMinimumPayment] = useState("");
  const [totalPayment, setTotalPayment] = useState("");
  const [interestCharges, setInterestCharges] = useState("0");
  const [totalEdited, setTotalEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleClosingDateChange(value: string) {
    setClosingDate(value);
    if (value) setDueDate(getDueDateForClosing(value, card.dueDay));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await checkAndRememberMonthClosing(userId);
      await confirmCreditCardStatement(userId, card.id, {
        closingDate,
        dueDate,
        statementBalanceCents: Math.round(parseFloat(statementBalance) * 100),
        minimumPaymentCents: Math.round(parseFloat(minimumPayment) * 100),
        totalPaymentCents: Math.round(parseFloat(totalPayment) * 100),
        interestChargesCents: Math.round(
          (parseFloat(interestCharges) || 0) * 100,
        ),
        recordedMonthId: getMonthId(),
        recordedDate: toDateInputValue(),
      });
      onDone();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo confirmar el estado de cuenta",
      );
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3"
    >
      <p className="text-sm font-medium text-sky-900">
        Confirmar estado de cuenta
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-stone-600">
          Fecha de corte
          <input
            type="date"
            value={closingDate}
            onChange={(event) => handleClosingDateChange(event.target.value)}
            className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-stone-600">
          Vencimiento
          <input
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
          />
        </label>
      </div>
      <MoneyInput
        label="Saldo facturado (S/)"
        value={statementBalance}
        onChange={(value) => {
          setStatementBalance(value);
          if (!totalEdited) setTotalPayment(value);
        }}
      />
      <div className="grid grid-cols-2 gap-2">
        <MoneyInput
          label="Pago mínimo (S/)"
          value={minimumPayment}
          onChange={setMinimumPayment}
        />
        <MoneyInput
          label="Pago total (S/)"
          value={totalPayment}
          onChange={(value) => {
            setTotalEdited(true);
            setTotalPayment(value);
          }}
        />
      </div>
      <MoneyInput
        label="Intereses y cargos incluidos (S/)"
        value={interestCharges}
        onChange={setInterestCharges}
      />
      <p className="text-xs text-sky-700">
        Los intereses y cargos se registrarán como gasto de Necesidad hoy.
        El pago posterior no consumirá presupuesto nuevamente.
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="rounded-lg bg-sky-600 py-2 text-xs font-medium text-white disabled:opacity-50"
      >
        {saving ? "Guardando..." : "Confirmar estado"}
      </button>
    </form>
  );
}

function MoneyInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-stone-600">
      {label}
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.01"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
      />
    </label>
  );
}

function CardPaymentForm({
  card,
  userId,
  onDone,
}: {
  card: CreditCardWithId;
  userId: string;
  onDone: () => void;
}) {
  const active = card.activeStatement;
  const remainingTotal = active
    ? Math.max(0, active.totalPaymentCents - active.paidCents)
    : card.currentDebtCents;
  const remainingMinimum = active
    ? Math.max(0, active.minimumPaymentCents - active.paidCents)
    : 0;
  const [mode, setMode] = useState<CreditCardPaymentMode>(
    active ? "total" : "other",
  );
  const [amount, setAmount] = useState(
    active ? (Math.min(card.currentDebtCents, remainingTotal) / 100).toFixed(2) : "",
  );
  const [paymentDate, setPaymentDate] = useState(toDateInputValue());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function selectMode(nextMode: CreditCardPaymentMode) {
    setMode(nextMode);
    if (nextMode === "total") {
      setAmount(
        (Math.min(card.currentDebtCents, remainingTotal) / 100).toFixed(2),
      );
    } else if (nextMode === "minimum") {
      setAmount(
        (Math.min(card.currentDebtCents, remainingMinimum) / 100).toFixed(2),
      );
    } else {
      setAmount("");
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await recordCreditCardPayment(userId, card.id, {
        amountCents: Math.round(parseFloat(amount) * 100),
        paymentDate,
        mode,
      });
      onDone();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "No se pudo registrar el pago",
      );
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3"
    >
      <p className="text-sm font-medium text-sky-900">Registrar pago</p>
      <div className="grid grid-cols-3 gap-2">
        {active && (
          <>
            <PaymentModeButton
              label="Total"
              active={mode === "total"}
              onClick={() => selectMode("total")}
            />
            <PaymentModeButton
              label="Mínimo"
              active={mode === "minimum"}
              disabled={remainingMinimum === 0}
              onClick={() => selectMode("minimum")}
            />
          </>
        )}
        <PaymentModeButton
          label="Otro"
          active={mode === "other"}
          onClick={() => selectMode("other")}
        />
      </div>
      <MoneyInput label="Monto (S/)" value={amount} onChange={setAmount} />
      <label className="flex flex-col gap-1 text-xs text-stone-600">
        Fecha del pago
        <input
          type="date"
          value={paymentDate}
          onChange={(event) => setPaymentDate(event.target.value)}
          className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-stone-900"
        />
      </label>
      <p className="text-xs text-sky-700">
        Este pago solo reducirá la deuda. No se descontará nuevamente de
        Necesidad, Ocio ni Ahorro.
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="rounded-lg bg-sky-600 py-2 text-xs font-medium text-white disabled:opacity-50"
      >
        {saving ? "Guardando..." : "Confirmar pago"}
      </button>
    </form>
  );
}

function PaymentModeButton({
  label,
  active,
  disabled,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg border py-2 text-xs disabled:opacity-40 ${
        active
          ? "border-sky-600 bg-sky-600 text-white"
          : "border-sky-200 bg-white text-sky-700"
      }`}
    >
      {label}
    </button>
  );
}

function CardHistory({
  card,
  userId,
}: {
  card: CreditCardWithId;
  userId: string;
}) {
  const [statements, setStatements] = useState<CreditCardStatementWithId[]>([]);
  const [payments, setPayments] = useState<CreditCardPaymentWithId[]>([]);
  const [confirmStatementId, setConfirmStatementId] = useState<string | null>(
    null,
  );
  const [confirmPaymentId, setConfirmPaymentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stopStatements = watchCreditCardStatements(
      userId,
      card.id,
      setStatements,
      (watchError) => {
        console.error("watchCreditCardStatements falló:", watchError);
        setError("No se pudieron cargar los estados de cuenta");
      },
    );
    const stopPayments = watchCreditCardPayments(
      userId,
      card.id,
      setPayments,
      (watchError) => {
        console.error("watchCreditCardPayments falló:", watchError);
        setError("No se pudieron cargar los pagos");
      },
    );
    return () => {
      stopStatements();
      stopPayments();
    };
  }, [card.id, userId]);

  async function cancelStatement(statementId: string) {
    setError(null);
    try {
      await cancelLatestCreditCardStatement(userId, card.id, statementId);
      setConfirmStatementId(null);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "No se pudo corregir el estado",
      );
      setConfirmStatementId(null);
    }
  }

  async function deletePayment(paymentId: string) {
    setError(null);
    try {
      await deleteCreditCardPayment(userId, card.id, paymentId);
      setConfirmPaymentId(null);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "No se pudo borrar el pago",
      );
      setConfirmPaymentId(null);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
        Estados de cuenta
      </p>
      {statements.length === 0 ? (
        <p className="mt-2 text-xs text-stone-400">Sin estados confirmados.</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {statements.slice(0, 6).map((statement) => (
            <div key={statement.id} className="rounded-lg bg-white p-2 text-xs">
              {confirmStatementId === statement.id ? (
                <div>
                  <p className="text-amber-700">
                    Se revertirán los intereses y cargos de este estado.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmStatementId(null)}
                      className="flex-1 rounded border border-stone-300 py-1.5 text-stone-600"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      onClick={() => cancelStatement(statement.id)}
                      className="flex-1 rounded bg-red-600 py-1.5 font-medium text-white"
                    >
                      Confirmar
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex justify-between gap-3">
                    <span className="text-stone-500">
                      Corte {formatDateLabel(statement.closingDate)}
                    </span>
                    <span className="font-medium text-stone-800">
                      {formatCents(statement.totalPaymentCents)}
                    </span>
                  </div>
                  <p className="mt-1 text-stone-400">
                    Pagado {formatCents(statement.paidCents)} · intereses{" "}
                    {formatCents(statement.interestChargesCents)}
                  </p>
                  {card.activeStatement?.id === statement.id &&
                    statement.paidCents === 0 && (
                      <button
                        type="button"
                        onClick={() => setConfirmStatementId(statement.id)}
                        className="mt-1 text-red-600"
                      >
                        Corregir este estado
                      </button>
                    )}
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="mt-4 text-xs font-medium uppercase tracking-wide text-stone-400">
        Pagos
      </p>
      {payments.length === 0 ? (
        <p className="mt-2 text-xs text-stone-400">Sin pagos registrados.</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {payments.slice(0, 8).map((payment) => (
            <div key={payment.id} className="rounded-lg bg-white p-2 text-xs">
              {confirmPaymentId === payment.id ? (
                <div>
                  <p className="text-amber-700">
                    La deuda aumentará nuevamente en {formatCents(payment.amountCents)}.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmPaymentId(null)}
                      className="flex-1 rounded border border-stone-300 py-1.5 text-stone-600"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePayment(payment.id)}
                      className="flex-1 rounded bg-red-600 py-1.5 font-medium text-white"
                    >
                      Confirmar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-stone-500">
                      {formatDateLabel(payment.paymentDate)}
                    </p>
                    <p className="text-stone-400">
                      {payment.mode === "total"
                        ? "Pago total"
                        : payment.mode === "minimum"
                          ? "Pago mínimo"
                          : "Otro monto"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-medium text-emerald-700">
                      - {formatCents(payment.amountCents)}
                    </p>
                    {(!payment.statementId ||
                      payment.statementId === card.activeStatement?.id) && (
                      <button
                        type="button"
                        onClick={() => setConfirmPaymentId(payment.id)}
                        className="mt-1 text-red-600"
                      >
                        Borrar
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
