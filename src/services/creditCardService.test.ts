import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreditCard } from "@/types/creditCard";

type Reference = { path: string; id: string };
type TestTransaction = {
  get: (ref: Reference) => Promise<{
    exists: () => boolean;
    data: () => Record<string, unknown> | undefined;
  }>;
  set: (ref: Reference, data: unknown) => void;
  update: (ref: Reference, data: unknown) => void;
};

const mocks = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  set: vi.fn(),
  update: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ db: "db" }));
vi.mock("firebase/firestore", () => {
  const reference = (...parts: (string | Reference)[]): Reference => {
    const path = parts
      .filter((part) => part !== "db")
      .map((part) => typeof part === "string" ? part : part.path)
      .join("/");
    return { path, id: path.split("/").at(-1)! };
  };
  return {
    collection: reference,
    doc: (...parts: (string | Reference)[]) => {
      if (parts.length === 1) {
        const parent = parts[0];
        const autoId =
          typeof parent !== "string" && parent.path.endsWith("/creditCards")
            ? "new-card"
            : "purchase";
        return reference(...parts, autoId);
      }
      return reference(...parts);
    },
    deleteField: () => "delete-field",
    increment: (amount: number) => ({ increment: amount }),
    serverTimestamp: () => "server-timestamp",
    runTransaction: mocks.runTransaction,
  };
});

import {
  clearCreditCardRevolvingPlan,
  createCreditCard,
  registerCreditCardPurchase,
  saveCreditCardRevolvingPlan,
  updateCreditCardAnnualRate,
} from "./creditCardService";

const monthPath = "users/u/months/2026-09";
const cardPath = "users/u/creditCards/c";
const purchaseRef = { path: `${monthPath}/transactions/purchase`, id: "purchase" };
const input = {
  cardId: "c",
  category: "necesidad" as const,
  subcategory: "Compras",
  amountCents: 1234,
  date: "2026-09-25",
  description: "Compra de prueba",
  tags: ["hogar"],
};

function expectPurchaseWrites(category: "necesidad" | "ocio", amountCents: number, date = input.date) {
  expect(mocks.runTransaction).toHaveBeenCalledTimes(1);
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith(purchaseRef, {
    type: "expense",
    category,
    subcategory: input.subcategory,
    paymentMethod: "Banco · Visa",
    amountCents,
    transactionDate: date,
    serverDate: "server-timestamp",
    localDate: new Date().toISOString(),
    creditCardId: "c",
    creditCardName: "Banco · Visa",
    description: input.description,
    tags: input.tags,
  });
  expect(mocks.update.mock.calls).toEqual([
    [{ path: monthPath, id: "2026-09" }, { [`spentCents.${category}`]: { increment: amountCents } }],
    [{ path: cardPath, id: "c" }, {
      currentDebtCents: { increment: amountCents },
      updatedAt: "server-timestamp",
    }],
  ]);
}

function expectNoWrites() {
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
}

describe("registerCreditCardPurchase", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 26, 14, 30));
    vi.clearAllMocks();
    mocks.docs.clear();
    const card: CreditCard = {
      userId: "u",
      issuer: "Banco",
      name: "Visa",
      creditLimitCents: 10000,
      currentDebtCents: 2000,
      closingDay: 20,
      dueDay: 28,
      createdAt: null,
      updatedAt: null,
    };
    mocks.docs.set(cardPath, { ...card });
    mocks.docs.set(monthPath, {
      closed: false,
      spentCents: { necesidad: 3000, ocio: 4000 },
    });
    mocks.runTransaction.mockImplementation(async (_db: unknown, callback: (transaction: TestTransaction) => Promise<void>) => {
      await callback({
        get: async (ref) => ({
          exists: () => mocks.docs.has(ref.path),
          data: () => mocks.docs.get(ref.path),
        }),
        set: mocks.set,
        update: mocks.update,
      });
    });
  });

  afterEach(() => vi.useRealTimers());

  it.each(["necesidad", "ocio"] as const)(
    "registra la compra y aumenta solo la deuda y spentCents de %s en la misma transacción",
    async (category) => {
      await registerCreditCardPurchase("u", "2026-09", { ...input, category });
      expectPurchaseWrites(category, input.amountCents);
    },
  );

  it.each(["2026-09-19", "2026-09-20"])(
    "rechaza la fecha %s anterior o igual al último corte confirmado sin escribir",
    async (date) => {
      mocks.docs.set(cardPath, { ...mocks.docs.get(cardPath), lastStatementClosingDate: "2026-09-20" });
      await expect(registerCreditCardPurchase("u", "2026-09", { ...input, date }))
        .rejects.toThrow("La fecha pertenece a un estado de cuenta ya confirmado.");
      expectNoWrites();
    },
  );

  it("permite una compra el día siguiente al último corte confirmado", async () => {
    mocks.docs.set(cardPath, { ...mocks.docs.get(cardPath), lastStatementClosingDate: "2026-09-20" });
    await registerCreditCardPurchase("u", "2026-09", { ...input, date: "2026-09-21" });
    expectPurchaseWrites(input.category, input.amountCents, "2026-09-21");
  });

  it("rechaza un mes cerrado sin registrar historial ni modificar deuda o gasto", async () => {
    mocks.docs.set(monthPath, { ...mocks.docs.get(monthPath), closed: true });
    await expect(registerCreditCardPurchase("u", "2026-09", input))
      .rejects.toThrow("No se puede registrar una compra en un mes cerrado");
    expectNoWrites();
  });

  it("permite superar la línea y registra el importe completo; el aviso corresponde a la pantalla", async () => {
    mocks.docs.set(cardPath, { ...mocks.docs.get(cardPath), currentDebtCents: 9500 });
    await registerCreditCardPurchase("u", "2026-09", { ...input, amountCents: 1000 });
    expectPurchaseWrites(input.category, 1000);
  });

  it.each([0, -100])("rechaza el importe %s antes de iniciar una transacción", async (amountCents) => {
    await expect(registerCreditCardPurchase("u", "2026-09", { ...input, amountCents }))
      .rejects.toThrow("El monto debe ser mayor a 0");
    expect(mocks.runTransaction).not.toHaveBeenCalled();
    expectNoWrites();
  });
});

describe("TEA y plan de cuotas revolvente en creditCardService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.docs.clear();
    const card: CreditCard = {
      userId: "u",
      issuer: "Banco",
      name: "Visa",
      creditLimitCents: 300000,
      currentDebtCents: 150000,
      closingDay: 20,
      dueDay: 28,
      annualRateBps: 6000,
      createdAt: null,
      updatedAt: null,
    };
    mocks.docs.set(cardPath, { ...card });
    mocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: TestTransaction) => Promise<unknown>,
      ) =>
        callback({
          get: async (ref) => ({
            exists: () => mocks.docs.has(ref.path),
            data: () => mocks.docs.get(ref.path),
          }),
          set: mocks.set,
          update: mocks.update,
        }),
    );
  });

  describe("createCreditCard", () => {
    const baseCardInput = {
      issuer: " BCP ",
      name: " Visa Clásica ",
      creditLimitCents: 200000,
      closingDay: 15,
      dueDay: 5,
    };

    it("omite annualRateBps y revolvingPlan cuando no se informa TEA o es null", async () => {
      const id = await createCreditCard("u", baseCardInput);
      expect(id).toBe("new-card");
      expect(mocks.set).toHaveBeenCalledExactlyOnceWith(
        { path: "users/u/creditCards/new-card", id: "new-card" },
        {
          userId: "u",
          issuer: "BCP",
          name: "Visa Clásica",
          creditLimitCents: 200000,
          currentDebtCents: 0,
          closingDay: 15,
          dueDay: 5,
          createdAt: "server-timestamp",
          updatedAt: "server-timestamp",
        },
      );
      const savedDoc = mocks.set.mock.calls[0][1] as Record<string, unknown>;
      expect("annualRateBps" in savedDoc).toBe(false);
      expect("revolvingPlan" in savedDoc).toBe(false);

      vi.clearAllMocks();
      await createCreditCard("u", { ...baseCardInput, annualRateBps: null });
      const savedNullDoc = mocks.set.mock.calls[0][1] as Record<string, unknown>;
      expect("annualRateBps" in savedNullDoc).toBe(false);
    });

    it("persiste annualRateBps entero válido sin incluir revolvingPlan", async () => {
      await createCreditCard("u", { ...baseCardInput, annualRateBps: 5550 });
      expect(mocks.set).toHaveBeenCalledExactlyOnceWith(
        { path: "users/u/creditCards/new-card", id: "new-card" },
        expect.objectContaining({
          annualRateBps: 5550,
          currentDebtCents: 0,
        }),
      );
      const savedDoc = mocks.set.mock.calls[0][1] as Record<string, unknown>;
      expect("revolvingPlan" in savedDoc).toBe(false);
    });

    it.each([-1, -0, 50001, 55.5, Number.NaN])(
      "rechaza annualRateBps inválido (%s) sin iniciar transacción",
      async (annualRateBps) => {
        await expect(
          createCreditCard("u", { ...baseCardInput, annualRateBps }),
        ).rejects.toThrow("La TEA debe estar entre 0% y 500%");
        expect(mocks.runTransaction).not.toHaveBeenCalled();
        expectNoWrites();
      },
    );
  });

  describe("updateCreditCardAnnualRate", () => {
    it("actualiza únicamente annualRateBps y updatedAt sin tocar deuda ni estados", async () => {
      await updateCreditCardAnnualRate("u", "c", 4525);
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        { path: cardPath, id: "c" },
        {
          annualRateBps: 4525,
          updatedAt: "server-timestamp",
        },
      );
    });

    it("elimina annualRateBps con deleteField() cuando se pasa null", async () => {
      await updateCreditCardAnnualRate("u", "c", null);
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        { path: cardPath, id: "c" },
        {
          annualRateBps: "delete-field",
          updatedAt: "server-timestamp",
        },
      );
    });

    it("rechaza tarjeta inexistente o TEA inválida sin escribir", async () => {
      await expect(
        updateCreditCardAnnualRate("u", "inexistente", 5000),
      ).rejects.toThrow("La tarjeta ya no existe");
      expectNoWrites();

      await expect(
        updateCreditCardAnnualRate("u", "c", 60000),
      ).rejects.toThrow("La TEA debe estar entre 0% y 500%");
      expectNoWrites();

      await expect(
        updateCreditCardAnnualRate("u", "   ", 5000),
      ).rejects.toThrow("Selecciona una tarjeta válida");
      expectNoWrites();
    });
  });

  describe("saveCreditCardRevolvingPlan", () => {
    it("usa currentDebtCents y card.annualRateBps por defecto y no altera currentDebtCents", async () => {
      const plan = await saveCreditCardRevolvingPlan("u", "c", {
        installmentCount: 6,
        firstDueDate: "2027-01-15",
      });

      expect(plan.principalCents).toBe(150000);
      expect(plan.annualRateBps).toBe(6000);
      expect(plan.installmentCount).toBe(6);
      expect(plan.totalPaymentCents).toBe(
        plan.principalCents + plan.totalInterestCents,
      );

      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        { path: cardPath, id: "c" },
        {
          revolvingPlan: {
            principalCents: 150000,
            annualRateBps: 6000,
            installmentCount: 6,
            firstDueDate: "2027-01-15",
            estimatedMonthlyPaymentCents: plan.estimatedMonthlyPaymentCents,
            totalInterestCents: plan.totalInterestCents,
            totalPaymentCents: plan.totalPaymentCents,
            createdAt: "server-timestamp",
          },
          updatedAt: "server-timestamp",
        },
      );
      const updatedFields = mocks.update.mock.calls[0][1] as Record<
        string,
        unknown
      >;
      expect("currentDebtCents" in updatedFields).toBe(false);
    });

    it("permite fraccionar un monto parcial <= currentDebtCents y persiste el installmentCount efectivo", async () => {
      // S/ 1.00 (100 centavos) en 60 cuotas al 500% TEA se amortiza en menos de 60 cuotas efectivas
      mocks.docs.set(cardPath, {
        ...mocks.docs.get(cardPath),
        currentDebtCents: 50000,
      });

      const plan = await saveCreditCardRevolvingPlan("u", "c", {
        principalCents: 100,
        annualRateBps: 50000,
        installmentCount: 60,
        firstDueDate: "2027-02-10",
      });

      expect(plan.installmentCount).toBeLessThan(60);
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        { path: cardPath, id: "c" },
        expect.objectContaining({
          revolvingPlan: expect.objectContaining({
            principalCents: 100,
            annualRateBps: 50000,
            installmentCount: plan.installmentCount,
          }),
        }),
      );
    });

    it("rechaza deuda 0, principal > currentDebtCents, TEA faltante, fecha inválida o tarjeta inexistente", async () => {
      await expect(
        saveCreditCardRevolvingPlan("u", "c", {
          installmentCount: 6,
          firstDueDate: "2027-02-30",
        }),
      ).rejects.toThrow("Revisa la primera fecha de pago");
      expectNoWrites();

      await expect(
        saveCreditCardRevolvingPlan("u", "c", {
          principalCents: 150001,
          installmentCount: 6,
          firstDueDate: "2027-01-15",
        }),
      ).rejects.toThrow("El monto a fraccionar no puede superar la deuda actual");
      expectNoWrites();

      mocks.docs.set(cardPath, {
        ...mocks.docs.get(cardPath),
        currentDebtCents: 0,
      });
      await expect(
        saveCreditCardRevolvingPlan("u", "c", {
          installmentCount: 6,
          firstDueDate: "2027-01-15",
        }),
      ).rejects.toThrow("La tarjeta no tiene deuda revolvente para fraccionar");
      expectNoWrites();

      mocks.docs.set(cardPath, {
        ...mocks.docs.get(cardPath),
        currentDebtCents: 80000,
        annualRateBps: undefined,
      });
      await expect(
        saveCreditCardRevolvingPlan("u", "c", {
          installmentCount: 6,
          firstDueDate: "2027-01-15",
        }),
      ).rejects.toThrow(
        "Configura la TEA de la tarjeta antes de crear un plan de cuotas",
      );
      expectNoWrites();

      await expect(
        saveCreditCardRevolvingPlan("u", "no-existe", {
          installmentCount: 6,
          firstDueDate: "2027-01-15",
        }),
      ).rejects.toThrow("La tarjeta ya no existe");
      expectNoWrites();
    });
  });

  describe("clearCreditCardRevolvingPlan", () => {
    it("elimina revolvingPlan con deleteField() y rechaza si la tarjeta no existe", async () => {
      await clearCreditCardRevolvingPlan("u", "c");
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        { path: cardPath, id: "c" },
        {
          revolvingPlan: "delete-field",
          updatedAt: "server-timestamp",
        },
      );

      vi.clearAllMocks();
      await expect(
        clearCreditCardRevolvingPlan("u", "no-existe"),
      ).rejects.toThrow("La tarjeta ya no existe");
      expectNoWrites();
    });
  });
});
