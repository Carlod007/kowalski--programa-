import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/types/user";

const authState: {
  user: { uid: string } | null;
  userProfile: Partial<User> | null;
} = {
  user: { uid: "u1" },
  userProfile: null,
};

let capturedMonthId: string | null = null;

vi.mock("@/lib/firebase", () => ({ db: {} }));
vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector: (s: typeof authState) => unknown) =>
    selector(authState),
}));
vi.mock("@/components/MonthClosingSummary", () => ({
  default: ({ monthId, children }: { monthId: string; children?: ReactNode }) => {
    capturedMonthId = monthId;
    return createElement("div", { "data-month-id": monthId }, children);
  },
}));

import CloseMonth from "./CloseMonth";

function renderCloseMonth(initialEntry: string) {
  capturedMonthId = null;
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      createElement(
        Routes,
        null,
        createElement(Route, {
          path: "/close-month",
          element: createElement(CloseMonth),
        }),
        createElement(Route, {
          path: "/close-month/:monthId",
          element: createElement(CloseMonth),
        }),
      ),
    ),
  );
}

describe("CloseMonth - zona horaria del perfil", () => {
  beforeEach(() => {
    // 2026-12-01 01:30 UTC:
    // - America/Lima (UTC-5, default) => 2026-11-30 20:30 => 2026-11
    // - Europe/Madrid (UTC+1)         => 2026-12-01 02:30 => 2026-12
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T01:30:00.000Z"));
    authState.user = { uid: "u1" };
    authState.userProfile = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("usa userProfile.timeZone cuando la fecha cae en distinto mes que America/Lima", () => {
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const html = renderCloseMonth("/close-month");

    expect(capturedMonthId).toBe("2026-12");
    expect(html).toContain('data-month-id="2026-12"');
  });

  it("actualiza el mes actual si el perfil carga después del primer render", () => {
    // Primer render sin perfil todavía: cae al default America/Lima (2026-11)
    authState.userProfile = null;
    renderCloseMonth("/close-month");
    expect(capturedMonthId).toBe("2026-11");

    // Segundo render cuando llega userProfile con Europe/Madrid (2026-12)
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    renderCloseMonth("/close-month");
    expect(capturedMonthId).toBe("2026-12");
  });

  it("habilita el botón 'Mes siguiente' al ver el mes previo según userProfile.timeZone", () => {
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const html = renderCloseMonth("/close-month/2026-11");

    const nextButton = html.match(/<button[^>]*aria-label="Mes siguiente"[^>]*>/)?.[0];
    expect(nextButton).toBeDefined();
    expect(nextButton).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });

  it("mantiene America/Lima cuando el perfil no define timeZone o no ha cargado", () => {
    authState.userProfile = { savingsTotalCents: 0 };
    const html = renderCloseMonth("/close-month/2026-11");

    expect(capturedMonthId).toBe("2026-11");
    const nextButton = html.match(/<button[^>]*aria-label="Mes siguiente"[^>]*>/)?.[0];
    expect(nextButton).toMatch(/\sdisabled(?:=|\s|>)/);
  });
});
