import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MovementWithId } from "@/services/movementService";
import { formatCents } from "@/utils/currency";
import { formatDateLabel, formatMonthLabel } from "@/utils/date";

vi.mock("@/lib/firebase", () => ({ db: "db" }));

import {
  MovementsListSection,
  shouldShowLegacyMovementsNotice,
} from "./Movements";

function makeMovement(
  overrides: Partial<MovementWithId> = {},
): MovementWithId {
  return {
    _id: "mov-1",
    userId: "u1",
    monthId: "2026-12",
    origin: "ahorro",
    destination: "necesidad",
    amountCents: 9639,
    transactionDate: "2026-12-15",
    serverDate: null,
    ...overrides,
  };
}

describe("MovementsListSection", () => {
  it("muestra estado de carga cuando movementsReady es false sin mostrar estado vacío", () => {
    const html = renderToStaticMarkup(
      createElement(MovementsListSection, {
        movements: [],
        movementsReady: false,
      }),
    );

    expect(html).toContain("Historial de movimientos");
    expect(html).toContain("Cargando movimientos...");
    expect(html).not.toContain("No registraste traslados ni ajustes este mes.");
  });

  it("muestra estado vacío cuando movementsReady es true y no hay movimientos", () => {
    const html = renderToStaticMarkup(
      createElement(MovementsListSection, {
        movements: [],
        movementsReady: true,
      }),
    );

    expect(html).toContain("No registraste traslados ni ajustes este mes.");
    expect(html).not.toContain("Cargando movimientos...");
  });

  it("muestra traslado real Ahorro → Necesidad con signo negativo, fecha y motivo", () => {
    const html = renderToStaticMarkup(
      createElement(MovementsListSection, {
        movements: [
          makeMovement({
            _id: "mov-real",
            origin: "ahorro",
            destination: "necesidad",
            amountCents: 9639,
            transactionDate: "2026-12-18",
            reason: "Cubrir compra del mes",
          }),
        ],
        movementsReady: true,
      }),
    );

    expect(html).toContain("Ahorro → Necesidad");
    expect(html).toContain(`−${formatCents(9639)}`);
    expect(html).toContain("text-red-600");
    expect(html).toContain(formatDateLabel("2026-12-18"));
    expect(html).toContain("Cubrir compra del mes");
  });

  it("formatea traslados hacia Ahorro (+), entre Necesidad y Ocio (neutro), ajustes (+/- sin -0) y montos inválidos", () => {
    const html = renderToStaticMarkup(
      createElement(MovementsListSection, {
        movements: [
          makeMovement({
            _id: "m-to-ahorro",
            origin: "necesidad",
            destination: "ahorro",
            amountCents: 2500,
            transactionDate: "2026-12-20",
          }),
          makeMovement({
            _id: "m-nec-ocio",
            origin: "necesidad",
            destination: "ocio",
            amountCents: 1500,
            transactionDate: "2026-12-19",
          }),
          makeMovement({
            _id: "m-adj-pos",
            kind: "closed_month_adjustment",
            referenceMonthId: "2026-11",
            category: "ahorro",
            origin: "ahorro",
            destination: "ahorro",
            amountCents: 3000,
            deltaCents: 3000,
            transactionDate: "2026-12-10",
            reason: "Ajuste positivo",
          }),
          makeMovement({
            _id: "m-adj-neg",
            kind: "closed_month_adjustment",
            referenceMonthId: "2026-10",
            category: "ocio",
            origin: "ocio",
            destination: "ocio",
            amountCents: 1200,
            deltaCents: -1200,
            transactionDate: "2026-12-09",
            reason: "Ajuste negativo",
          }),
          makeMovement({
            _id: "m-adj-zero",
            kind: "closed_month_adjustment",
            referenceMonthId: "2026-09",
            category: "necesidad",
            origin: "necesidad",
            destination: "necesidad",
            amountCents: 0,
            deltaCents: -0,
            transactionDate: "2026-12-08",
          }),
          makeMovement({
            _id: "m-bad-amount",
            origin: "ocio",
            destination: "ahorro",
            amountCents: 12.5,
            transactionDate: "",
          }),
          makeMovement({
            _id: "m-bad-delta",
            kind: "closed_month_adjustment",
            category: "ahorro",
            origin: "ahorro",
            destination: "ahorro",
            amountCents: 100,
            deltaCents: Number.NaN,
            transactionDate: "2026-12-07",
          }),
        ],
        movementsReady: true,
      }),
    );

    // Necesidad → Ahorro (+)
    expect(html).toContain("Necesidad → Ahorro");
    expect(html).toContain(`+${formatCents(2500)}`);
    expect(html).toContain("text-emerald-700");

    // Necesidad → Ocio (neutro, sin + ni −)
    const necOcioItem =
      html.match(/Necesidad → Ocio[\s\S]*?<\/li>/)?.[0] ?? "";
    expect(necOcioItem).toContain(formatCents(1500));
    expect(necOcioItem).not.toContain(`+${formatCents(1500)}`);
    expect(necOcioItem).not.toContain(`−${formatCents(1500)}`);
    expect(necOcioItem).toContain("text-stone-900");

    // Ajuste positivo y negativo
    expect(html).toContain(`Ajuste de ${formatMonthLabel("2026-11")}`);
    expect(html).toContain(`+${formatCents(3000)}`);
    expect(html).toContain("Ajuste positivo");
    expect(html).toContain(`Ajuste de ${formatMonthLabel("2026-10")}`);
    expect(html).toContain(`−${formatCents(1200)}`);
    expect(html).toContain("Ajuste negativo");

    // -0 normalizado a S/ 0.00 sin signo
    expect(html).not.toContain("−S/ 0.00");
    expect(html).not.toContain("-0.00");

    // Montos inválidos y fecha ausente
    expect(html).toContain("Sin fecha");
    expect(html).toContain("Ajuste de mes cerrado");
    const noDisponibleMatches = html.match(/No disponible/g) ?? [];
    expect(noDisponibleMatches).toHaveLength(2);
  });
});

describe("shouldShowLegacyMovementsNotice", () => {
  it("oculta el aviso legacy cuando untrackedCents es 0 y es determinable", () => {
    expect(shouldShowLegacyMovementsNotice(0, true)).toBe(false);
  });

  it("muestra el aviso legacy cuando hay ajustes no registrados o no es determinable", () => {
    expect(shouldShowLegacyMovementsNotice(500, true)).toBe(true);
    expect(shouldShowLegacyMovementsNotice(-200, true)).toBe(true);
    expect(shouldShowLegacyMovementsNotice(0, false)).toBe(true);
    expect(shouldShowLegacyMovementsNotice(100, false)).toBe(true);
  });
});
