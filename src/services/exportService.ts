import {
  collection,
  documentId,
  getDocs,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { compareRecordedTiming } from "@/utils/transactionTiming";
import {
  buildHistoryRows,
  formatHistoryRowsAsCsv,
  listMonthIdsInRange,
  type HistoryExportItem,
  type HistoryExportRow,
} from "@/utils/historyExport";
import type { Loan } from "@/types/loan";
import type { Month } from "@/types/month";
import type { Transaction } from "@/types/transaction";

export type HistoryExportBundle = {
  monthIds: string[];
  monthsById: Record<string, Partial<Month>>;
  items: HistoryExportItem[];
  rows: HistoryExportRow[];
};

export async function getAvailableMonths(userId: string): Promise<string[]> {
  const monthsRef = collection(db, "users", userId, "months");
  const q = query(monthsRef, orderBy(documentId()));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.id);
}

/**
 * Obtiene los IDs de préstamos incorporados como preexistentes usando el campo
 * explícito `loans/{loanId}.importedExisting`, sin depender del texto libre
 * de la descripción del recibo.
 */
export async function getImportedLoanIds(userId: string): Promise<Set<string>> {
  const loansSnap = await getDocs(collection(db, "users", userId, "loans"));
  const ids = new Set<string>();
  for (const loanDoc of loansSnap.docs) {
    const loan = loanDoc.data() as Partial<Loan>;
    if (loan.importedExisting === true) {
      ids.add(loanDoc.id);
    }
  }
  return ids;
}

export async function getHistoryTransactions(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
): Promise<HistoryExportItem[]> {
  const monthsRef = collection(db, "users", userId, "months");
  const q = query(
    monthsRef,
    where(documentId(), ">=", fromMonthId),
    where(documentId(), "<=", toMonthId),
    orderBy(documentId()),
  );
  const monthDocs = await getDocs(q);

  const history: HistoryExportItem[] = [];

  for (const monthDoc of monthDocs.docs) {
    const monthId = monthDoc.id;
    const txRef = collection(
      db,
      "users",
      userId,
      "months",
      monthId,
      "transactions",
    );
    const txSnap = await getDocs(txRef);

    const ordered = txSnap.docs
      .map((item) => ({ id: item.id, tx: item.data() as Transaction }))
      .sort(
        (a, b) => compareRecordedTiming(a.tx, b.tx) || a.id.localeCompare(b.id),
      );
    history.push(...ordered.map(({ tx }) => ({ monthId, tx })));
  }
  return history;
}

export async function getHistoryExportBundle(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
  timeZone?: string | null,
): Promise<HistoryExportBundle> {
  const monthsRef = collection(db, "users", userId, "months");
  const q = query(
    monthsRef,
    where(documentId(), ">=", fromMonthId),
    where(documentId(), "<=", toMonthId),
    orderBy(documentId()),
  );
  const [monthDocs, importedLoanIds] = await Promise.all([
    getDocs(q),
    getImportedLoanIds(userId),
  ]);

  const monthsById: Record<string, Partial<Month>> = {};
  const items: HistoryExportItem[] = [];

  for (const monthDoc of monthDocs.docs) {
    const monthId = monthDoc.id;
    if (typeof monthDoc.data === "function") {
      const data = monthDoc.data() as Partial<Month> | undefined;
      if (data) {
        monthsById[monthId] = data;
      }
    }
    const txRef = collection(
      db,
      "users",
      userId,
      "months",
      monthId,
      "transactions",
    );
    const txSnap = await getDocs(txRef);

    const ordered = txSnap.docs
      .map((item) => ({ id: item.id, tx: item.data() as Transaction }))
      .sort(
        (a, b) => compareRecordedTiming(a.tx, b.tx) || a.id.localeCompare(b.id),
      );
    items.push(...ordered.map(({ tx }) => ({ monthId, tx })));
  }

  const rows = buildHistoryRows(items, { timeZone, importedLoanIds });
  return {
    monthIds: listMonthIdsInRange(fromMonthId, toMonthId),
    monthsById,
    items,
    rows,
  };
}

export async function getHistoryExportRows(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
  timeZone?: string | null,
): Promise<HistoryExportRow[]> {
  const bundle = await getHistoryExportBundle(
    userId,
    fromMonthId,
    toMonthId,
    timeZone,
  );
  return bundle.rows;
}

export async function buildHistoryCsv(
  userId: string,
  fromMonthId: string,
  toMonthId: string,
  timeZone?: string | null,
): Promise<string> {
  const rows = await getHistoryExportRows(
    userId,
    fromMonthId,
    toMonthId,
    timeZone,
  );
  return formatHistoryRowsAsCsv(rows);
}

export function downloadCsv(csvContent: string, filename: string): void {
  const blob = new Blob(["\uFEFF" + csvContent], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
