import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { User } from "@/types/user";

vi.mock("@/lib/firebase", () => ({
  db: {},
}));

import { ExpenseDetailStep } from "./RegisterExpense";
import SavingsGoals from "./SavingsGoals";

const mockUser = { uid: "test-user-456" } as unknown as import("firebase/auth").User;

const baseProfile: User = {
  name: "Usuario Legacy",
  email: "legacy@example.com",
  sources: [{ id: "src-1", name: "Sueldo" }],
  distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
  subcategories: { necesidad: [], ocio: [] },
  paymentMethods: [],
  onboardingCompleted: true,
  lastClosedMonth: null,
  savingsTotalCents: 0,
  savingsGoals: [],
};

describe("RegisterExpense - avisos cuando faltan catálogos en usuarios ya onboardeados", () => {
  it("muestra aviso con enlace a Ajustes para subcategorías y métodos de pago y deshabilita guardar cuando ambos faltan", () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ExpenseDetailStep, {
          category: "necesidad",
          capCents: 50000,
          spentCents: 0,
          initialTemplate: null,
          initialSuggestion: null,
          suggestionDescription: "",
          onBack: () => {},
          user: mockUser,
          userProfile: baseProfile,
        }),
      ),
    );

    expect(html).toContain("No tienes subcategorías configuradas para Necesidad");
    expect(html).toContain("No tienes métodos de pago configurados");
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Ajustes");
    expect(html).toContain('disabled=""');
  });

  it("muestra aviso solo de métodos de pago cuando sí hay subcategorías", () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ExpenseDetailStep, {
          category: "ocio",
          capCents: 30000,
          spentCents: 0,
          initialTemplate: null,
          initialSuggestion: null,
          suggestionDescription: "",
          onBack: () => {},
          user: mockUser,
          userProfile: {
            ...baseProfile,
            subcategories: { necesidad: ["Comida"], ocio: ["Salidas"] },
            paymentMethods: [],
          },
        }),
      ),
    );

    expect(html).not.toContain("No tienes subcategorías configuradas");
    expect(html).toContain("No tienes métodos de pago configurados");
    expect(html).toContain('href="/settings"');
    expect(html).toContain('disabled=""');
  });

  it("no muestra avisos de catálogos faltantes y habilita el botón cuando ambos están configurados", () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ExpenseDetailStep, {
          category: "necesidad",
          capCents: 50000,
          spentCents: 0,
          initialTemplate: null,
          initialSuggestion: null,
          suggestionDescription: "",
          onBack: () => {},
          user: mockUser,
          userProfile: {
            ...baseProfile,
            subcategories: { necesidad: ["Alimentación"], ocio: ["Salidas"] },
            paymentMethods: [{ id: "pm-1", name: "Efectivo", type: "cash" }],
          },
        }),
      ),
    );

    expect(html).not.toContain("No tienes subcategorías configuradas");
    expect(html).not.toContain("No tienes métodos de pago configurados");
    expect(html).toContain("Alimentación");
    expect(html).toContain("Efectivo");
    expect(html).toMatch(/<button[^>]*type="submit"(?![^>]*\sdisabled(?:=|\s|>))[^>]*>/);
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*\sdisabled(?:=|\s|>)/);
  });
});

describe("SavingsGoals - estado vacío", () => {
  it("muestra el botón Crear meta enlazando a Ajustes cuando no hay metas", () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(SavingsGoals, {
          user: mockUser,
          userProfile: baseProfile,
        }),
      ),
    );

    expect(html).toContain("Todavía no tienes metas de ahorro.");
    expect(html).toContain("Crear meta");
    expect(html).toContain('href="/settings"');
  });
});
