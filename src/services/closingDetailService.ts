import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { Month } from "@/types/month";
import type { Movement } from "@/types/movement";
import type {
  Distribution,
  ExpenseTransaction,
  Transaction,
} from "@/types/transaction";
import type { ClosingPolicy } from "@/types/user";
import { toIntCents } from "@/utils/currency";
import {
  computeClosingReconciliation,
  type ClosingReconciliation,
} from "@/utils/closingReconciliation";

const VALID_MONTH_ID_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export type MonthClosingDetail = {
  month: Month;
  initialSplit: Distribution | null;
  movements: Movement[];
  expenses: ExpenseTransaction[];
  reconciliation: ClosingReconciliation;
};

/**
 * Mismo criterio estricto que `movementService.ts`: monto y reparto deben ser
 * enteros no negativos cuya suma coincida exactamente con `amountCents`.
 */
function isValidIncomeSplit(
  value: unknown,
  amountCents: unknown,
): value is Distribution {
  if (
    typeof amountCents !== "number" ||
    !Number.isInteger(amountCents) ||
    amountCents < 0
  ) {
    return false;
  }
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  const parts = [d.necesidad, d.ocio, d.ahorro];
  if (
    !parts.every(
      (n) => typeof n === "number" && Number.isInteger(n) && n >= 0,
    )
  ) {
    return false;
  }
  const sum =
    (d.necesidad as number) + (d.ocio as number) + (d.ahorro as number);
  return sum === amountCents;
}

/**
 * Lectura puntual (sin caché y sin `onSnapshot`) de un mes, sus transacciones y
 * sus movimientos para alimentar `computeClosingReconciliation`.
 *
 * - Devuelve `null` si el documento del mes no existe.
 * - Propaga cualquier error de lectura de Firestore sin sustituir por `[]` o `0`.
 */
export async function getMonthClosingDetail(
  userId: string,
  monthId: string,
  closingPolicy?: Partial<ClosingPolicy> | null,
): Promise<MonthClosingDetail | null> {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new Error("userId inválido para consultar el cierre de mes.");
  }
  if (typeof monthId !== "string" || !VALID_MONTH_ID_RE.test(monthId)) {
    throw new Error("monthId inválido: se esperaba formato YYYY-MM.");
  }

  const monthRef = doc(db, "users", userId, "months", monthId);
  const txRef = collection(
    db,
    "users",
    userId,
    "months",
    monthId,
    "transactions",
  );
  const movementsRef = collection(
    db,
    "users",
    userId,
    "months",
    monthId,
    "movements",
  );

  const [monthSnap, txSnap, movementsSnap] = await Promise.all([
    getDoc(monthRef),
    getDocs(txRef),
    getDocs(movementsRef),
  ]);

  if (!monthSnap.exists()) {
    return null;
  }

  const month = monthSnap.data() as Month;
  const splitTotal = { necesidad: 0, ocio: 0, ahorro: 0 };
  let isInitialSplitValid = true;
  const expenses: ExpenseTransaction[] = [];

  for (const txDoc of txSnap.docs) {
    const tx = txDoc.data() as Transaction;
    if (tx.type === "income") {
      if (tx.isDirectSavings === true) continue;
      if (!isValidIncomeSplit(tx.distribution, tx.amountCents)) {
        isInitialSplitValid = false;
        continue;
      }
      if (isInitialSplitValid) {
        splitTotal.necesidad = toIntCents(
          splitTotal.necesidad + tx.distribution.necesidad,
        );
        splitTotal.ocio = toIntCents(splitTotal.ocio + tx.distribution.ocio);
        splitTotal.ahorro = toIntCents(
          splitTotal.ahorro + tx.distribution.ahorro,
        );
      }
    } else if (tx.type === "expense") {
      expenses.push(tx);
    }
    // type === "loan" se ignora en initialSplit y expenses (no es ingreso ni gasto).
  }

  const initialSplit: Distribution | null = isInitialSplitValid
    ? {
        necesidad: toIntCents(splitTotal.necesidad),
        ocio: toIntCents(splitTotal.ocio),
        ahorro: toIntCents(splitTotal.ahorro),
      }
    : null;

  const movements = movementsSnap.docs.map((d) => d.data() as Movement);

  const reconciliation = computeClosingReconciliation({
    month,
    initialSplit,
    movements,
    expenses,
    closingPolicy,
  });

  return {
    month,
    initialSplit,
    movements,
    expenses,
    reconciliation,
  };
}
