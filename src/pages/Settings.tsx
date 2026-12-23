import { useEffect, useState } from "react";
import { signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useAuthStore } from "@/store/authStore";
import {
  saveIncomeSourcesCatalog,
  savePaymentMethodsCatalog,
  saveSubcategoriesCatalog,
  updateClosingPolicy,
  updateUserProfile,
  updateUserTimeZone,
  type SubcategoryRename,
} from "@/services/userService";
import StepIncomeSources from "@/pages/onboarding/StepIncomeSources";
import Step2Distribution from "@/pages/onboarding/Step2Distribution";
import Step3Subcategories from "@/pages/onboarding/Step3Subcategories";
import Step4PaymentMethods from "@/pages/onboarding/Step4PaymentMethods";
import {
  ensureCurrentMonth,
  hasDistributedIncomes,
  updateDistributionNow,
  type DistributionUpdateScope,
} from "@/services/monthService";
import {
  formatDistributionShort,
  getMinimumNecesidadRecommendation,
  isValidDistributionPercentage,
} from "@/utils/distribution";
import type { Month } from "@/types/month";
import type {
  Source,
  PaymentMethod,
  SavingsGoal,
  GoalKind,
  FixedIncome,
  EssentialNeed,
  ClosingPolicy,
  NecesidadSurplusPolicy,
  OcioSurplusPolicy,
} from "@/types/user";
import type { Distribution } from "@/types/transaction";
import { formatCents } from "@/utils/currency";
import { getGoalAllocated, getGoalKind, wasPurchased } from "@/utils/savings";
import {
  COMMON_TIMEZONES,
  DEFAULT_TIME_ZONE,
  formatDateLabel,
  getMonthId,
} from "@/utils/date";
import {
  getClosingPolicy,
  type ResolvedClosingPolicy,
} from "@/utils/closingPolicy";
import { saveGoalDefinitions } from "@/services/savingsGoalService";
import BackButton from "@/components/BackButton";
import DataDangerZone from "@/components/DataDangerZone";
import DistributionMismatchBanner from "@/components/DistributionMismatchBanner";
import { Link, useLocation } from "react-router-dom";
import {
  getResolvedTheme,
  saveTheme,
  type AppTheme,
} from "@/utils/theme";
import { formatAppBuildLabel } from "@/utils/diagnostics";

const THEME_OPTIONS: {
  value: AppTheme;
  label: string;
}[] = [
  {
    value: "light",
    label: "Claro",
  },
  {
    value: "dark-neutral",
    label: "Oscuro neutro",
  },
  {
    value: "dark-blue",
    label: "Oscuro azulado",
  },
];

function AppearanceSection() {
  const [theme, setTheme] = useState<AppTheme>(() => getResolvedTheme());

  return (
    <section className="mx-5 mt-6">
      <h2 className="text-xs font-medium uppercase tracking-wide text-stone-400">
        Apariencia
      </h2>
      <div
        role="radiogroup"
        aria-label="Tema de la aplicación"
        className="mt-2 overflow-hidden rounded-2xl border border-stone-200 bg-white"
      >
        {THEME_OPTIONS.map((option) => {
          const selected = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                saveTheme(option.value);
                setTheme(option.value);
              }}
              className="flex w-full items-center justify-between gap-3 border-b border-stone-200 px-4 py-3 text-left last:border-b-0"
            >
              <span className="text-sm font-medium text-stone-900">
                {option.label}
              </span>
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-xs ${
                  selected
                    ? "border-teal-500 bg-teal-500 text-white"
                    : "border-stone-300 text-transparent"
                }`}
              >
                ✓
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ProfileSection() {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(userProfile?.name ?? "");
  const [saving, setSaving] = useState(false);

  if (!user || !userProfile) return null;

  const currentUser = user;
  const currentProfile = userProfile;

  async function handleSaveName() {
    const trimmed = nameInput.trim();
    if (trimmed === "" || trimmed === currentProfile.name) {
      setEditingName(false);
      return;
    }
    setSaving(true);
    try {
      await updateUserProfile(currentUser.uid, { name: trimmed });
      setUserProfile({ ...currentProfile, name: trimmed });
      setEditingName(false);
    } catch (err) {
      console.error("Error al actualizar nombre:", err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-5 mt-6">
      <h2 className="text-xs font-medium uppercase tracking-wide text-stone-400">
        Perfil
      </h2>
      <div className="mt-2 divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm text-stone-900">Nombre</span>
          {editingName ? (
            <div className="flex items-center gap-2">
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSaveName()}
                disabled={saving}
                autoFocus
                className="w-32 rounded-lg border border-stone-300 px-2 py-1 text-sm outline-none"
              />
              <button
                type="button"
                onClick={handleSaveName}
                disabled={saving}
                className="text-xs font-medium text-teal-600"
              >
                Guardar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameInput(userProfile.name);
                setEditingName(true);
              }}
              className="text-sm text-stone-500"
            >
              {userProfile.name}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm text-stone-900">Correo</span>
          <span className="text-sm text-stone-400">{userProfile.email}</span>
        </div>

        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm text-stone-900">Contraseña</span>
          <span className="text-sm tracking-widest text-stone-400">
            ••••••••
          </span>
        </div>

        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm text-stone-900">Zona horaria</span>
          <select
            value={userProfile.timeZone ?? DEFAULT_TIME_ZONE}
            onChange={async (e) => {
              const newZone = e.target.value;
              try {
                await updateUserTimeZone(user.uid, newZone);
                setUserProfile({ ...userProfile, timeZone: newZone });
              } catch (err) {
                console.error("Error al actualizar zona horaria:", err);
              }
            }}
            className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs text-stone-700 outline-none"
          >
            {COMMON_TIMEZONES.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </section>
  );
}

function DistributionSection() {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<Distribution | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acknowledgedDeficitKey, setAcknowledgedDeficitKey] = useState<
    string | null
  >(null);
  const [currentMonth, setCurrentMonth] = useState<Month | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [selectedScope, setSelectedScope] =
    useState<DistributionUpdateScope>("next_income");

  const currentUserId = user?.uid ?? null;
  const currentMonthId = getMonthId();

  useEffect(() => {
    if (!currentUserId) return;
    void ensureCurrentMonth(currentUserId).catch((err) => {
      console.error("Error al asegurar mes actual:", err);
    });
    const monthRef = doc(db, "users", currentUserId, "months", currentMonthId);
    const unsub = onSnapshot(monthRef, (snap) => {
      if (snap.exists()) {
        setCurrentMonth(snap.data() as Month);
      }
    });
    return unsub;
  }, [currentUserId, currentMonthId]);

  if (!user || !userProfile) return null;

  const currentUser = user;
  const currentProfile = userProfile;
  const monthHasDistributed = currentMonth
    ? hasDistributedIncomes(currentMonth)
    : false;

  const fixedIncomesTotalCents = (currentProfile.fixedIncomes ?? []).reduce(
    (sum, i) => sum + i.monthlyAmountCents,
    0,
  );
  const essentialNeedsTotalCents = (currentProfile.essentialNeeds ?? []).reduce(
    (sum, n) => sum + n.monthlyAmountCents,
    0,
  );
  const minimumRecommendation = getMinimumNecesidadRecommendation(
    fixedIncomesTotalCents,
    essentialNeedsTotalCents,
  );
  const minNecesidad = minimumRecommendation.percentage;
  const hasDeficit = minNecesidad !== null && minNecesidad > 100;
  const deficitKey = `${fixedIncomesTotalCents}:${essentialNeedsTotalCents}`;
  const deficitAcknowledged = acknowledgedDeficitKey === deficitKey;

  function handleExpand() {
    setDraft(currentProfile.distribution);
    setError(null);
    setAcknowledgedDeficitKey(null);
    setExpanded(true);
  }

  function handleCancel() {
    setDraft(null);
    setError(null);
    setAcknowledgedDeficitKey(null);
    setExpanded(false);
  }

  function handleSave() {
    if (!draft) return;
    if (!isValidDistributionPercentage(draft)) {
      setError("Los porcentajes deben ser enteros entre 0 y 100 y sumar 100%");
      return;
    }
    if (hasDeficit && !deficitAcknowledged) {
      setError('Marca "Continuar con déficit" para guardar de todas formas');
      return;
    }
    if (
      !hasDeficit &&
      minNecesidad !== null &&
      draft.necesidad < minNecesidad
    ) {
      setError(
        `Según tus ingresos y necesidades declaradas, Necesidad debería ser al menos ${minNecesidad}%`,
      );
      return;
    }
    setError(null);
    if (!monthHasDistributed) {
      void confirmSave("next_income");
      return;
    }
    setSelectedScope("next_income");
    setShowConfirm(true);
  }

  async function confirmSave(scope: DistributionUpdateScope = selectedScope) {
    if (!draft) return;
    setShowConfirm(false);
    setSaving(true);
    try {
      await updateDistributionNow(currentUser.uid, draft, scope);
      setUserProfile({ ...currentProfile, distribution: draft });
      setDraft(null);
      setExpanded(false);
    } catch (err) {
      console.error("Error al actualizar distribución:", err);
      setError("No se pudo guardar. Intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  const { necesidad, ocio, ahorro } = currentProfile.distribution;

  return (
    <div>
      {!expanded ? (
        <div>
          <button
            type="button"
            onClick={handleExpand}
            className="flex w-full items-center justify-between px-4 py-3"
          >
            <span className="text-sm text-stone-900">Distribución</span>
            <span className="text-sm text-stone-400">
              {necesidad}/{ocio}/{ahorro}
            </span>
          </button>
          <DistributionMismatchBanner
            monthDistribution={currentMonth?.distribution}
            profileDistribution={currentProfile.distribution}
            className="mx-4 mb-3"
          />
        </div>
      ) : (
        <div className="p-4">
          <DistributionMismatchBanner
            monthDistribution={currentMonth?.distribution}
            profileDistribution={currentProfile.distribution}
            className="mb-3"
          />
          <Step2Distribution
            data={draft!}
            onChange={setDraft}
            minNecesidad={
              minNecesidad !== null && !hasDeficit
                ? minNecesidad
                : undefined
            }
            minimumUnavailableMessage={
              minimumRecommendation.basis === null
                ? essentialNeedsTotalCents > 0
                  ? `Mínimo no calculable: tienes ${formatCents(essentialNeedsTotalCents)} de gastos fijos y no has configurado ingresos fijos. La referencia del onboarding no se guarda. Puedes ajustar el reparto manualmente.`
                  : "Mínimo no calculable: no has configurado ingresos fijos. La referencia del onboarding no se guarda."
                : undefined
            }
          />
          {hasDeficit && (
            <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm text-amber-800">
                Tus necesidades ({formatCents(essentialNeedsTotalCents)})
                superan tus ingresos fijos (
                {formatCents(fixedIncomesTotalCents)}) en{" "}
                {formatCents(essentialNeedsTotalCents - fixedIncomesTotalCents)}
                . Ningún reparto puede cubrir esto sin corregir esos datos.
              </p>
              <label className="mt-2 flex items-center gap-2 text-sm text-amber-800">
                <input
                  type="checkbox"
                  checked={deficitAcknowledged}
                  onChange={(e) =>
                    setAcknowledgedDeficitKey(
                      e.target.checked ? deficitKey : null,
                    )
                  }
                />
                Continuar con déficit
              </label>
            </div>
          )}
          {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      )}

      {showConfirm && draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5">
            <p className="text-sm font-semibold text-stone-900">
              ¿Cuándo aplicar el nuevo reparto (
              {formatDistributionShort(draft)})?
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Ya tienes ingresos repartidos este mes. Los ingresos anteriores
              conservan su reparto original.
            </p>
            <div className="mt-3 space-y-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-200 p-3 text-sm text-stone-800">
                <input
                  type="radio"
                  name="distribution-scope"
                  value="next_income"
                  checked={selectedScope === "next_income"}
                  onChange={() => setSelectedScope("next_income")}
                  className="mt-0.5 text-teal-600"
                />
                <div>
                  <p className="font-medium text-stone-900">
                    Desde el próximo ingreso de este mes (recomendado)
                  </p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Los próximos ingresos de este mes usarán{" "}
                    {formatDistributionShort(draft)}.
                  </p>
                </div>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-200 p-3 text-sm text-stone-800">
                <input
                  type="radio"
                  name="distribution-scope"
                  value="next_month"
                  checked={selectedScope === "next_month"}
                  onChange={() => setSelectedScope("next_month")}
                  className="mt-0.5 text-teal-600"
                />
                <div>
                  <p className="font-medium text-stone-900">
                    Desde el próximo mes
                  </p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Este mes sigue con{" "}
                    {currentMonth
                      ? formatDistributionShort(currentMonth.distribution)
                      : formatDistributionShort(currentProfile.distribution)}{" "}
                    y el próximo mes iniciará con{" "}
                    {formatDistributionShort(draft)}.
                  </p>
                </div>
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void confirmSave(selectedScope)}
                className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function IncomeSourcesSection() {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(false);
  const [sourcesDraft, setSourcesDraft] = useState<Source[] | null>(null);
  const [fixedIncomesDraft, setFixedIncomesDraft] = useState<
    FixedIncome[] | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || !userProfile) return null;
  const currentUser = user;
  const currentProfile = userProfile;

  function handleExpand() {
    setSourcesDraft(currentProfile.sources);
    setFixedIncomesDraft(currentProfile.fixedIncomes ?? []);
    setError(null);
    setExpanded(true);
  }
  function handleCancel() {
    setSourcesDraft(null);
    setFixedIncomesDraft(null);
    setError(null);
    setExpanded(false);
  }
  async function handleSave() {
    if (!sourcesDraft || !fixedIncomesDraft) return;
    setSaving(true);
    setError(null);
    try {
      await saveIncomeSourcesCatalog(currentUser.uid, {
        sources: sourcesDraft,
        fixedIncomes: fixedIncomesDraft,
      });
      setUserProfile({
        ...currentProfile,
        sources: sourcesDraft,
        fixedIncomes: fixedIncomesDraft,
      });
      setSourcesDraft(null);
      setFixedIncomesDraft(null);
      setExpanded(false);
    } catch (err) {
      console.error("Error al actualizar ingresos:", err);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo guardar. Intenta de nuevo.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {!expanded ? (
        <button
          type="button"
          onClick={handleExpand}
          className="flex w-full items-center justify-between px-4 py-3"
        >
          <span className="text-sm text-stone-900">Ingresos</span>
          <span className="text-sm text-stone-400">
            {currentProfile.sources.length}
          </span>
        </button>
      ) : (
        <div className="p-4">
          <StepIncomeSources
            sources={sourcesDraft!}
            fixedIncomes={fixedIncomesDraft!}
            onChange={(sources, fixedIncomes) => {
              setSourcesDraft(sources);
              setFixedIncomesDraft(fixedIncomes);
            }}
          />
          <p className="mt-2 text-xs text-stone-400">
            El monto fijo solo actualiza el % mínimo de Necesidad sugerido. No
            cambia el mes en curso.
          </p>
          {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SubcategoriesSection({
  defaultExpanded = false,
}: {
  defaultExpanded?: boolean;
}) {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [subcategoriesDraft, setSubcategoriesDraft] = useState<Record<
    "necesidad" | "ocio",
    string[]
  > | null>(() =>
    defaultExpanded && userProfile ? userProfile.subcategories : null,
  );
  const [essentialNeedsDraft, setEssentialNeedsDraft] = useState<
    EssentialNeed[] | null
  >(() =>
    defaultExpanded && userProfile ? (userProfile.essentialNeeds ?? []) : null,
  );
  const [renamesDraft, setRenamesDraft] = useState<SubcategoryRename[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || !userProfile) return null;
  const currentUser = user;
  const currentProfile = userProfile;

  const totalCount =
    currentProfile.subcategories.necesidad.length +
    currentProfile.subcategories.ocio.length;

  function handleExpand() {
    setSubcategoriesDraft(currentProfile.subcategories);
    setEssentialNeedsDraft(currentProfile.essentialNeeds ?? []);
    setRenamesDraft([]);
    setError(null);
    setExpanded(true);
  }
  function handleCancel() {
    setSubcategoriesDraft(null);
    setEssentialNeedsDraft(null);
    setRenamesDraft([]);
    setError(null);
    setExpanded(false);
  }
  async function handleSave() {
    if (!subcategoriesDraft || !essentialNeedsDraft) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveSubcategoriesCatalog(currentUser.uid, {
        subcategories: subcategoriesDraft,
        essentialNeeds: essentialNeedsDraft,
        renames: renamesDraft,
      });
      setUserProfile({
        ...currentProfile,
        subcategories: result.subcategories,
        essentialNeeds: result.essentialNeeds,
        subcategoryBudgets: result.subcategoryBudgets,
        expenseTemplates: result.expenseTemplates,
      });
      setSubcategoriesDraft(null);
      setEssentialNeedsDraft(null);
      setRenamesDraft([]);
      setExpanded(false);
    } catch (err) {
      console.error("Error al actualizar subcategorías:", err);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo guardar. Intenta de nuevo.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {!expanded ? (
        <button
          type="button"
          onClick={handleExpand}
          className="flex w-full items-center justify-between px-4 py-3"
        >
          <span className="text-sm text-stone-900">Subcategorías</span>
          <span className="text-sm text-stone-400">{totalCount}</span>
        </button>
      ) : (
        <div className="p-4">
          <Step3Subcategories
            data={subcategoriesDraft!}
            essentialNeeds={essentialNeedsDraft!}
            onChange={(subcategories, essentialNeeds, renames) => {
              setSubcategoriesDraft(subcategories);
              setEssentialNeedsDraft(essentialNeeds);
              if (renames && renames.length > 0) {
                setRenamesDraft((prev) => [...prev, ...renames]);
              }
            }}
          />
          <p className="mt-2 text-xs text-stone-400">
            El monto en Necesidad solo actualiza el % mínimo sugerido. No cambia
            el mes en curso.
          </p>
          {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PaymentMethodsSection({
  defaultExpanded = false,
}: {
  defaultExpanded?: boolean;
}) {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draft, setDraft] = useState<PaymentMethod[] | null>(() =>
    defaultExpanded && userProfile ? userProfile.paymentMethods : null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || !userProfile) return null;
  const currentUser = user;
  const currentProfile = userProfile;

  function handleExpand() {
    setDraft(currentProfile.paymentMethods);
    setError(null);
    setExpanded(true);
  }
  function handleCancel() {
    setDraft(null);
    setError(null);
    setExpanded(false);
  }
  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const result = await savePaymentMethodsCatalog(currentUser.uid, {
        paymentMethods: draft,
      });
      setUserProfile({
        ...currentProfile,
        paymentMethods: result.paymentMethods,
        expenseTemplates: result.expenseTemplates,
      });
      setDraft(null);
      setExpanded(false);
    } catch (err) {
      console.error("Error al actualizar métodos de pago:", err);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo guardar. Intenta de nuevo.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {!expanded ? (
        <button
          type="button"
          onClick={handleExpand}
          className="flex w-full items-center justify-between px-4 py-3"
        >
          <span className="text-sm text-stone-900">Métodos de pago</span>
          <span className="text-sm text-stone-400">
            {currentProfile.paymentMethods.length}
          </span>
        </button>
      ) : (
        <div className="p-4">
          <Step4PaymentMethods data={draft!} onChange={setDraft} />
          {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SavingsGoalsSection({
  defaultExpanded = false,
}: {
  defaultExpanded?: boolean;
}) {
  const { user, userProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draft, setDraft] = useState<SavingsGoal[] | null>(() =>
    defaultExpanded && userProfile ? (userProfile.savingsGoals ?? []) : null,
  );
  const [nameInput, setNameInput] = useState("");
  const [costInput, setCostInput] = useState("");
  const [kindInput, setKindInput] = useState<GoalKind>("compra");
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCost, setEditCost] = useState("");
  const [saving, setSaving] = useState(false);
  const [goalError, setGoalError] = useState<string | null>(null);

  if (!user || !userProfile) return null;
  const currentUser = user;
  const currentProfile = userProfile;

  function handleExpand() {
    setDraft(currentProfile.savingsGoals ?? []);
    setExpanded(true);
  }
  function handleCancel() {
    setDraft(null);
    setNameInput("");
    setCostInput("");
    setKindInput("compra");
    setEditingId(null);
    setGoalError(null);
    setExpanded(false);
  }
  function handleAddGoal() {
    const name = nameInput.trim();
    const cost = parseFloat(costInput);
    if (!draft) return;
    if (!name && (!costInput || !Number.isFinite(cost) || cost <= 0)) {
      setGoalError("Falta el nombre y el costo de la meta");
      return;
    }
    if (!name) {
      setGoalError("Falta el nombre de la meta");
      return;
    }
    if (!costInput || !Number.isFinite(cost) || cost <= 0) {
      setGoalError("El costo debe ser mayor a 0");
      return;
    }
    setGoalError(null);
    const goal: SavingsGoal = {
      id: crypto.randomUUID(),
      name,
      targetCents: Math.round(cost * 100),
      createdAt: null,
      kind: kindInput,
      allocatedCents: 0,
    };
    setDraft([...draft, goal]);
    setNameInput("");
    setCostInput("");
    setKindInput("compra");
  }
  function startEditGoal(goal: SavingsGoal) {
    setEditingId(goal.id);
    setEditName(goal.name);
    setEditCost((goal.targetCents / 100).toString());
    setGoalError(null);
  }
  function saveEditGoal() {
    if (!draft || !editingId) return;
    const name = editName.trim();
    const cost = parseFloat(editCost);
    if (!name) {
      setGoalError("Falta el nombre de la meta");
      return;
    }
    if (!editCost || !Number.isFinite(cost) || cost <= 0) {
      setGoalError("El costo debe ser mayor a 0");
      return;
    }
    setGoalError(null);
    // Solo se cambian nombre y objetivo. Lo asignado no se toca acá: el
    // servidor lo conserva al guardar (ver saveGoalDefinitions).
    setDraft(
      draft.map((g) =>
        g.id === editingId
          ? { ...g, name, targetCents: Math.round(cost * 100) }
          : g,
      ),
    );
    setEditingId(null);
  }
  function handleRemoveGoal(id: string) {
    if (!draft) return;
    // Quitar una meta con plata asignada no borra plata: al dejar de estar
    // reservada, vuelve sola a "sin asignar" (que se calcula por resta).
    // Igual se pide confirmar, porque el usuario pierde ese apartado.
    const goal = draft.find((g) => g.id === id);
    if (goal && getGoalAllocated(goal) > 0 && confirmRemoveId !== id) {
      setConfirmRemoveId(id);
      return;
    }
    setConfirmRemoveId(null);
    setDraft(draft.filter((g) => g.id !== id));
  }
  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    try {
      // No se usa updateUserProfile: guardar el borrador tal cual pisaría lo
      // que cada meta tenga asignado. saveGoalDefinitions conserva ese dato
      // releyéndolo del servidor. El perfil se refresca solo por onSnapshot.
      await saveGoalDefinitions(currentUser.uid, draft);
      setDraft(null);
      setExpanded(false);
    } catch (err) {
      console.error("Error al actualizar metas:", err);
      setGoalError("No se pudieron guardar las metas. Intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {!expanded ? (
        <button
          type="button"
          onClick={handleExpand}
          className="flex w-full items-center justify-between px-4 py-3"
        >
          <span className="text-sm text-stone-900">Metas de ahorro</span>
          <span className="text-sm text-stone-400">
            {(currentProfile.savingsGoals ?? []).length}
          </span>
        </button>
      ) : (
        <div className="p-4">
          <p className="text-xs text-stone-500">
            Ahorro acumulado:{" "}
            {formatCents(currentProfile.savingsTotalCents ?? 0)}
          </p>

          <div className="mt-3 flex flex-col gap-2">
            {draft!.map((goal) => {
              const allocated = getGoalAllocated(goal);
              const kind = getGoalKind(goal);
              return (
                <div
                  key={goal.id}
                  className="rounded-lg border border-stone-200 px-3 py-2"
                >
                  {editingId === goal.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        autoFocus
                        className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2 py-1 text-sm outline-none"
                      />
                      <input
                        value={editCost}
                        onChange={(e) => setEditCost(e.target.value)}
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        placeholder="Costo S/"
                        className="w-24 rounded-lg border border-stone-300 px-2 py-1 text-sm outline-none"
                      />
                      <button
                        type="button"
                        onClick={saveEditGoal}
                        className="text-xs font-medium text-teal-600"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="text-xs text-stone-400"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm text-stone-900">{goal.name}</p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              kind === "fondo"
                                ? "bg-teal-50 text-teal-700"
                                : "bg-stone-100 text-stone-500"
                            }`}
                          >
                            {kind === "fondo" ? "Fondo" : "Compra"}
                          </span>
                        </div>
                        <p className="text-xs text-stone-400">
                          {formatCents(goal.targetCents)}
                          {allocated > 0 &&
                            ` · ${formatCents(allocated)} asignado`}
                        </p>
                        {wasPurchased(goal) && (
                          <p className="text-xs text-emerald-700">
                            Ya adquirida
                            {goal.lastPurchasedAt
                              ? ` el ${formatDateLabel(goal.lastPurchasedAt)}`
                              : ""}
                          </p>
                        )}
                      </div>
                      <div className="flex gap-3">
                        <button
                          type="button"
                          onClick={() => startEditGoal(goal)}
                          className="text-xs font-medium text-teal-600"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveGoal(goal.id)}
                          className="text-xs font-medium text-red-600"
                        >
                          {confirmRemoveId === goal.id ? "Confirmar" : "Quitar"}
                        </button>
                      </div>
                    </div>
                  )}
                  {confirmRemoveId === goal.id && (
                    <p className="mt-1 text-xs text-amber-700">
                      Los {formatCents(allocated)} asignados vuelven a quedar
                      sin asignar. No se pierde nada.
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {goalError && (
            <p className="mt-3 text-xs text-red-500">{goalError}</p>
          )}
          <div className="mt-3 flex gap-2">
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Nombre (ej. Guitarra)"
              className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2 py-1.5 text-sm outline-none"
            />
            <input
              value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              type="number"
              inputMode="decimal"
              step="0.01"
              placeholder="Costo S/"
              className="w-24 rounded-lg border border-stone-300 px-2 py-1.5 text-sm outline-none"
            />
            <button
              type="button"
              onClick={handleAddGoal}
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-sm font-medium text-white"
            >
              +
            </button>
          </div>

          <div className="mt-2 flex gap-2">
            {(["compra", "fondo"] as GoalKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindInput(k)}
                aria-pressed={kindInput === k}
                className={`flex-1 rounded-lg border-2 px-2 py-1.5 text-xs ${
                  kindInput === k
                    ? "border-teal-500 bg-teal-50 text-teal-700"
                    : "border-stone-300 text-stone-600"
                }`}
              >
                {k === "compra" ? "Compra" : "Fondo"}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-stone-400 italic">
            {kindInput === "fondo"
              ? "Fondo: de libre disposición. Puedes retirar de a partes, incluso antes de llegar al objetivo (ej. colchón de emergencia)."
              : "Compra: se usa completa y solo cuando junta su objetivo (ej. una compu, un juego)."}
          </p>

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const ADMIN_UID = import.meta.env.VITE_ADMIN_UID;

function ClosingPolicySection() {
  const { user, userProfile, setUserProfile } = useAuthStore();
  const [expanded, setExpanded] = useState(false);
  const currentPolicy = getClosingPolicy(userProfile?.closingPolicy);
  const [draft, setDraft] = useState<ResolvedClosingPolicy>(currentPolicy);
  const [capSoles, setCapSoles] = useState<string>(() =>
    currentPolicy.necesidadRolloverCapCents > 0
      ? (currentPolicy.necesidadRolloverCapCents / 100).toString()
      : "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || !userProfile) return null;

  const currentUser = user;
  const currentProfile = userProfile;

  function handleStartEdit() {
    const policy = getClosingPolicy(currentProfile.closingPolicy);
    setDraft(policy);
    setCapSoles(
      policy.necesidadRolloverCapCents > 0
        ? (policy.necesidadRolloverCapCents / 100).toString()
        : "",
    );
    setError(null);
    setExpanded(true);
  }

  async function handleSave() {
    setError(null);
    let capCents = 0;
    if (draft.necesidadSurplus === "rollover_capped") {
      const parsed = parseFloat(capSoles);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError("Ingresa un monto válido para el tope de Necesidad.");
        return;
      }
      capCents = Math.round(parsed * 100);
    }

    const payload: ClosingPolicy = {
      necesidadSurplus: draft.necesidadSurplus,
      ...(draft.necesidadSurplus === "rollover_capped"
        ? { necesidadRolloverCapCents: capCents }
        : {}),
      ocioSurplus: draft.ocioSurplus,
    };

    setSaving(true);
    try {
      await updateClosingPolicy(currentUser.uid, payload);
      setUserProfile({ ...currentProfile, closingPolicy: payload });
      setExpanded(false);
    } catch (err) {
      console.error("Error al guardar políticas de cierre:", err);
      setError("No se pudieron guardar las políticas. Intenta nuevamente.");
    } finally {
      setSaving(false);
    }
  }

  const necesidadSummary =
    currentPolicy.necesidadSurplus === "rollover_all"
      ? "Necesidad pasa al mes nuevo"
      : currentPolicy.necesidadSurplus === "sweep_to_savings"
        ? "Necesidad va a Ahorro"
        : `Necesidad pasa hasta S/ ${(currentPolicy.necesidadRolloverCapCents / 100).toFixed(2)}`;

  const ocioSummary =
    currentPolicy.ocioSurplus === "sweep_to_savings"
      ? "Ocio va a Ahorro"
      : "Ocio pasa al mes nuevo";

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (!expanded) handleStartEdit();
          else setExpanded(false);
        }}
        className="flex w-full items-center justify-between px-4 py-3"
      >
        <div className="text-left">
          <p className="text-sm text-stone-900">Políticas de cierre de mes</p>
          <p className="text-xs text-stone-400">
            {necesidadSummary} · {ocioSummary}
          </p>
        </div>
        <span className="text-sm text-stone-400">{expanded ? "▲" : "›"}</span>
      </button>

      {expanded && (
        <div className="border-t border-stone-200 p-4">
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium text-stone-900">
                Sobrante propio de Necesidad
              </p>
              <p className="mt-0.5 text-xs text-stone-500">
                ¿Qué hacer con el dinero propio no gastado de Necesidad al cerrar el mes?
              </p>
              <div className="mt-2 space-y-1.5">
                {[
                  {
                    value: "rollover_all",
                    label: "Pasar todo al mes siguiente (por defecto)",
                    desc: "Tu disponible de Necesidad arranca con este sobrante.",
                  },
                  {
                    value: "sweep_to_savings",
                    label: "Barrer todo a Ahorro",
                    desc: "Pasa a tu ahorro acumulado y no aumenta el mes nuevo.",
                  },
                  {
                    value: "rollover_capped",
                    label: "Pasar con tope y barrer el resto",
                    desc: "Pasa hasta un tope al mes nuevo; el excedente va a Ahorro.",
                  },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-200 bg-white p-2.5 text-xs text-stone-800"
                  >
                    <input
                      type="radio"
                      name="necesidadSurplus"
                      checked={draft.necesidadSurplus === opt.value}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          necesidadSurplus: opt.value as NecesidadSurplusPolicy,
                        })
                      }
                      className="mt-0.5 accent-teal-600"
                    />
                    <div>
                      <p className="font-medium text-stone-900">{opt.label}</p>
                      <p className="text-stone-500">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>

              {draft.necesidadSurplus === "rollover_capped" && (
                <div className="mt-2.5 rounded-xl border border-stone-200 bg-white p-3">
                  <label className="block text-xs font-medium text-stone-700">
                    Tope que pasará al mes nuevo (S/)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={capSoles}
                    onChange={(e) => setCapSoles(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-1.5 text-sm outline-none focus:border-stone-400"
                  />
                </div>
              )}
            </div>

            <div>
              <p className="text-sm font-medium text-stone-900">
                Sobrante propio de Ocio
              </p>
              <p className="mt-0.5 text-xs text-stone-500">
                ¿Qué hacer con el dinero propio no gastado de Ocio al cerrar el mes?
              </p>
              <div className="mt-2 space-y-1.5">
                {[
                  {
                    value: "sweep_to_savings",
                    label: "Barrer todo a Ahorro (por defecto)",
                    desc: "Pasa a tu ahorro acumulado como premio por ahorrar en ocio.",
                  },
                  {
                    value: "rollover_all",
                    label: "Pasar todo al mes siguiente",
                    desc: "Tu disponible de Ocio arranca con este sobrante.",
                  },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-200 bg-white p-2.5 text-xs text-stone-800"
                  >
                    <input
                      type="radio"
                      name="ocioSurplus"
                      checked={draft.ocioSurplus === opt.value}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          ocioSurplus: opt.value as OcioSurplusPolicy,
                        })
                      }
                      className="mt-0.5 accent-teal-600"
                    />
                    <div>
                      <p className="font-medium text-stone-900">{opt.label}</p>
                      <p className="text-stone-500">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <p className="text-xs text-stone-500">
              * El neteo de déficits y la resolución elegida se aplican antes que estas políticas. Ningún dinero prestado pasa a Ahorro.
            </p>

            {error && <p className="text-xs text-red-500">{error}</p>}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setExpanded(false)}
                disabled={saving}
                className="flex-1 rounded-lg border border-stone-300 py-2 text-sm text-stone-600 hover:bg-stone-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? "Guardando..." : "Guardar políticas"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Settings() {
  const { user } = useAuthStore();
  const location = useLocation();
  const openSection = (
    location.state as {
      openSection?: "subcategories" | "payment-methods" | "goals";
    } | null
  )?.openSection;
  const [loggingOut, setLoggingOut] = useState(false);
  const isAdmin = !!ADMIN_UID && user?.uid === ADMIN_UID;

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Error al cerrar sesión:", err);
      setLoggingOut(false);
    }
  }

  return (
    <div className="min-h-dvh bg-stone-50 pb-8">
      <header className="px-5 pt-8">
        <BackButton to="/dashboard" />
        <h1 className="mt-4 text-xl font-semibold text-stone-900">Configuración</h1>
      </header>

      <ProfileSection />

      <AppearanceSection />

      <section className="mx-5 mt-6">
        <h2 className="text-xs font-medium uppercase tracking-wide text-stone-400">
          Finanzas
        </h2>
        <div className="mt-2 divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <DistributionSection />
          <IncomeSourcesSection />
          <SubcategoriesSection
            defaultExpanded={openSection === "subcategories"}
          />
          <PaymentMethodsSection
            defaultExpanded={openSection === "payment-methods"}
          />
          <Link
            to="/expense-templates"
            className="flex w-full items-center justify-between px-4 py-3"
          >
            <span className="text-sm text-stone-900">Gastos frecuentes</span>
            <span className="text-sm text-stone-400">›</span>
          </Link>
          <Link
            to="/subcategory-budgets"
            className="flex w-full items-center justify-between px-4 py-3"
          >
            <span className="text-sm text-stone-900">
              Objetivos mensuales por subcategoría
            </span>
            <span className="text-sm text-stone-400">›</span>
          </Link>
          <SavingsGoalsSection defaultExpanded={openSection === "goals"} />
          {isAdmin && (
            <Link
              to="/admin"
              className="flex w-full items-center justify-between px-4 py-3"
            >
              <span className="text-sm text-stone-900">
                Panel de administrador
              </span>
              <span className="text-sm text-stone-400">›</span>
            </Link>
          )}
          <ClosingPolicySection />
          <Link
            to="/close-month"
            className="flex w-full items-center justify-between px-4 py-3"
          >
            <span className="text-sm text-stone-900">
              Resumen de cierre de mes
            </span>
            <span className="text-sm text-stone-400">›</span>
          </Link>
        </div>
      </section>

      <DataDangerZone />

      <div className="mt-8 px-5">
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full rounded-2xl border border-red-200 bg-red-50 py-3 text-sm font-medium text-red-600 disabled:opacity-40"
        >
          {loggingOut ? "Cerrando sesión..." : "Cerrar sesión"}
        </button>
        <p className="mt-4 text-center text-xs text-stone-400">
          {formatAppBuildLabel()}
        </p>
      </div>
    </div>
  );
}
