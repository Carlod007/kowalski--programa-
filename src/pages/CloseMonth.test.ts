import { isValidElement, type ReactElement, type ReactNode } from "react";
import { createMemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosingPolicy, User } from "@/types/user";

// Harness mínimo de hooks para detectar regresiones de estado retenido (sin jsdom):
// conserva los slots de useState entre renders del mismo montaje.
const hookState = {
  slots: [] as unknown[],
  cursor: 0,
  resetMount() {
    this.slots = [];
    this.cursor = 0;
  },
  nextRender() {
    this.cursor = 0;
  },
};

const authState: {
  user: { uid: string } | null;
  userProfile: Partial<User> | null;
} = {
  user: { uid: "u1" },
  userProfile: null,
};

let routeMonthIdParam: string | undefined;
const navigateMock = vi.fn();

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookState.cursor++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      const setState = (next: unknown) => {
        hookState.slots[idx] =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(hookState.slots[idx])
            : next;
      };
      return [hookState.slots[idx], setState];
    },
  };
});

vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useParams: () => ({ monthId: routeMonthIdParam }),
  };
});

vi.mock("@/lib/firebase", () => ({ db: {} }));
vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector: (s: typeof authState) => unknown) =>
    selector(authState),
}));

const { MockMonthClosingSummary } = vi.hoisted(() => ({
  MockMonthClosingSummary: () => null,
}));
vi.mock("@/components/MonthClosingSummary", () => ({
  default: MockMonthClosingSummary,
}));

import CloseMonth from "./CloseMonth";

type AnyElement = ReactElement<Record<string, unknown>>;

function findElement(
  node: ReactNode,
  predicate: (el: AnyElement) => boolean,
): AnyElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const el = node as AnyElement;
  if (predicate(el)) return el;
  return findElement(el.props.children as ReactNode, predicate);
}

function inspectCloseMonth(mount = false) {
  if (mount) {
    hookState.resetMount();
  } else {
    hookState.nextRender();
  }
  const tree = CloseMonth();
  const summaryEl = findElement(
    tree,
    (el) => el.type === MockMonthClosingSummary,
  );
  const prevButton = findElement(
    tree,
    (el) => el.type === "button" && el.props["aria-label"] === "Mes anterior",
  );
  const nextButton = findElement(
    tree,
    (el) => el.type === "button" && el.props["aria-label"] === "Mes siguiente",
  );
  return { summaryEl, prevButton, nextButton };
}

describe("CloseMonth - zona horaria, closingPolicy e historial", () => {
  beforeEach(() => {
    // 2026-12-01 01:30 UTC:
    // - America/Lima (UTC-5, default) => 2026-11-30 20:30 => 2026-11
    // - Europe/Madrid (UTC+1)         => 2026-12-01 02:30 => 2026-12
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T01:30:00.000Z"));
    authState.user = { uid: "u1" };
    authState.userProfile = null;
    routeMonthIdParam = undefined;
    navigateMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("usa userProfile.timeZone cuando la fecha cae en distinto mes que America/Lima", () => {
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const { summaryEl } = inspectCloseMonth(true);

    expect(summaryEl?.props.monthId).toBe("2026-12");
    expect(summaryEl?.key).toBe("u1:2026-12");
  });

  it("actualiza monthId y key conservando el estado del mismo montaje si el perfil carga después", () => {
    // Primer render sin perfil todavía: cae al default America/Lima (2026-11)
    authState.userProfile = null;
    const first = inspectCloseMonth(true);
    expect(first.summaryEl?.props.monthId).toBe("2026-11");
    expect(first.summaryEl?.key).toBe("u1:2026-11");

    // Re-render del MISMO montaje (mismos slots de useState) cuando llega userProfile
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const second = inspectCloseMonth(false);
    expect(second.summaryEl?.props.monthId).toBe("2026-12");
    expect(second.summaryEl?.key).toBe("u1:2026-12");
  });

  it("reenvía userProfile.closingPolicy a MonthClosingSummary", () => {
    const policy: ClosingPolicy = {
      necesidadSurplus: "rollover_capped",
      necesidadRolloverCapCents: 15000,
      ocioSurplus: "rollover_all",
    };
    authState.userProfile = {
      timeZone: "Europe/Madrid",
      closingPolicy: policy,
      savingsTotalCents: 0,
    };

    const { summaryEl } = inspectCloseMonth(true);
    expect(summaryEl?.props.closingPolicy).toEqual(policy);
  });

  it("habilita el botón 'Mes siguiente' al ver el mes previo según userProfile.timeZone", () => {
    routeMonthIdParam = "2026-11";
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const { nextButton } = inspectCloseMonth(true);

    expect(nextButton).not.toBeNull();
    expect(nextButton?.props.disabled).toBe(false);
  });

  it("mantiene America/Lima cuando el perfil no define timeZone o no ha cargado", () => {
    authState.userProfile = null;
    const withoutProfile = inspectCloseMonth(true);
    expect(withoutProfile.summaryEl?.props.monthId).toBe("2026-11");
    expect(withoutProfile.nextButton?.props.disabled).toBe(true);

    authState.userProfile = { savingsTotalCents: 0 };
    const withoutTz = inspectCloseMonth(false);
    expect(withoutTz.summaryEl?.props.monthId).toBe("2026-11");
    expect(withoutTz.nextButton?.props.disabled).toBe(true);
  });

  it("cambia de mes con replace: true para no acumular entradas y permitir Volver directo a Ajustes", async () => {
    routeMonthIdParam = "2026-11";
    authState.userProfile = { timeZone: "Europe/Madrid", savingsTotalCents: 0 };
    const { prevButton, nextButton } = inspectCloseMonth(true);

    (prevButton?.props.onClick as () => void)();
    expect(navigateMock).toHaveBeenLastCalledWith("/close-month/2026-10", {
      replace: true,
    });

    (nextButton?.props.onClick as () => void)();
    expect(navigateMock).toHaveBeenLastCalledWith("/close-month/2026-12", {
      replace: true,
    });

    // Verifica el flujo real de historial con React Router desde /settings
    const router = createMemoryRouter(
      [
        { path: "/settings", element: null },
        { path: "/close-month", element: null },
        { path: "/close-month/:monthId", element: null },
      ],
      {
        initialEntries: ["/settings", "/close-month"],
        initialIndex: 1,
      },
    );

    await router.navigate("/close-month/2026-11", { replace: true });
    await router.navigate("/close-month/2026-10", { replace: true });
    await router.navigate("/close-month/2026-09", { replace: true });
    expect(router.state.location.pathname).toBe("/close-month/2026-09");
    expect(router.state.historyAction).toBe("REPLACE");

    await router.navigate(-1);
    expect(router.state.location.pathname).toBe("/settings");
  });

  it("pasa mode='detailed' a MonthClosingSummary y etiqueta correctamente el ahorro acumulado total", () => {
    authState.userProfile = null;
    const withoutProfile = inspectCloseMonth(true);
    expect(withoutProfile.summaryEl?.props.mode).toBe("detailed");

    const collectText = (node: ReactNode): string => {
      if (node == null || typeof node === "boolean") return "";
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (Array.isArray(node)) return node.map(collectText).join(" ");
      if (isValidElement(node)) {
        return collectText((node as AnyElement).props.children as ReactNode);
      }
      return "";
    };

    const nullProfileText = collectText(
      withoutProfile.summaryEl?.props.children as ReactNode,
    );
    expect(nullProfileText).toContain("Ahorro acumulado total · a hoy");
    expect(nullProfileText).toContain(
      "Saldo actual de todos tus meses (no cambia al ver meses anteriores).",
    );
    expect(nullProfileText).toContain("No disponible");
    expect(nullProfileText).not.toContain("0.00");

    authState.userProfile = { savingsTotalCents: 12345.5 };
    const nonIntProfile = inspectCloseMonth(false);
    const nonIntText = collectText(
      nonIntProfile.summaryEl?.props.children as ReactNode,
    );
    expect(nonIntText).toContain("No disponible");

    authState.userProfile = { savingsTotalCents: 45678 };
    const withProfile = inspectCloseMonth(false);
    const withProfileText = collectText(
      withProfile.summaryEl?.props.children as ReactNode,
    );
    expect(withProfileText).toContain("Ahorro acumulado total · a hoy");
    expect(withProfileText).toContain("456.78");
    expect(withProfileText).not.toContain("No disponible");
  });
});
