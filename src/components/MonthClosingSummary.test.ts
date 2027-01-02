import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Month } from '@/types/month';
import type { Movement } from '@/types/movement';
import type { ExpenseTransaction } from '@/types/transaction';
import type { ClosingPolicy } from '@/types/user';
import { computeClosingReconciliation } from '@/utils/closingReconciliation';
vi.mock('@/lib/firebase', () => ({ db: 'db' }));
import {
  MonthClosingSummaryContent,
  MonthClosingSummaryDetailedContent,
} from './MonthClosingSummary';

// El fixture base anterior guardaba únicamente `{ ocioToAhorroCents: 25000 }`
// (formato legacy incompleto que antes ocultaba el defecto porque compact
// recalculaba los campos faltantes desde getMonthRemainders). Aquí se incluyen
// todos los campos persistidos de un cierre completo para probar el contrato
// real; los casos legacy incompletos y sin remainder tienen pruebas dedicadas.
const month: Month = {
  totalIncomeCents: 100000,
  distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
  capsCents: { necesidad: 100000, ocio: 80000 },
  spentCents: { necesidad: 60000, ocio: 30000 },
  borrowedCapsCents: { necesidad: 20000, ocio: 40000 },
  loanFundedSpentCents: { necesidad: 10000, ocio: 15000 },
  ahorroContributedCents: 20000,
  incomeCount: 1,
  closed: true,
  remainder: {
    necesidadToNextMonthCents: 30000,
    necesidadSweptToAhorroCents: 0,
    ocioToAhorroCents: 25000,
    ocioToNextMonthCents: 0,
    netDeficitCents: 0,
    borrowedNecesidadCents: 10000,
    borrowedOcioCents: 25000,
    deficitResolution: 'none',
  },
  createdAt: null,
};

const render = (data: Month, monthId = '2026-09', closingPolicy?: ClosingPolicy | null) =>
  renderToStaticMarkup(createElement(MonthClosingSummaryContent, { monthId, month: data, closingPolicy }));

const renderDetailed = (
  data: Month,
  monthId: string,
  options: {
    initialSplit: { necesidad: number; ocio: number; ahorro: number } | null;
    movements: Movement[] | null;
    expenses: ExpenseTransaction[] | null;
    closingPolicy?: ClosingPolicy | null;
  },
) => {
  const reconciliation = computeClosingReconciliation({
    month: data,
    initialSplit: options.initialSplit,
    movements: options.movements,
    expenses: options.expenses,
    closingPolicy: options.closingPolicy,
  });
  return {
    reconciliation,
    html: renderToStaticMarkup(
      createElement(MonthClosingSummaryDetailedContent, {
        monthId,
        month: data,
        reconciliation,
      }),
    ),
  };
};

describe('contenido compartido del resumen de cierre', () => {
  it('separa el saldo propio de Necesidad del prestado con el remainder persistido', () => {
    const html = render(month);
    expect(html).toContain('Necesidad propia no usada');
    expect(html).toContain('Necesidad prestada no usada');
    expect(html).toContain('300.00');
    expect(html).toContain('100.00');
    expect(html).toContain('250.00');
    expect(html).not.toContain('400.00');
  });
  it('un mes pasado abierto sigue siendo proyección', () => {
    const html = render({ ...month, closed: false, remainder: undefined }, '2020-01');
    expect(html).toContain('Así va');
    expect(html).toContain('Proyección');
    expect(html).toContain('se sumaría');
    expect(html).not.toContain('Así quedó');
    expect(html).toContain('250.00');
  });
  it('un mes cerrado utiliza etiquetas definitivas y el remanente registrado', () => {
    const html = render({
      ...month,
      remainder: {
        ...month.remainder!,
        ocioToAhorroCents: 12345,
      },
    });
    expect(html).toContain('Así quedó');
    expect(html).toContain('se sumó');
    expect(html).toContain('123.45');
    expect(html).not.toContain('se sumaría');
    expect(html).not.toContain('Proyección');
  });
  it('un cierre sin remainder muestra No disponible en todas las filas de cierre y aviso legacy sin recalcular', () => {
    const html = render({ ...month, remainder: undefined });
    expect(html).toContain('Mes cerrado con una versión anterior sin detalle completo de cierre.');
    // Hechos directos siguen visibles
    expect(html).toContain('1,000.00');
    expect(html).toContain('600.00');
    expect(html).toContain('300.00');
    // Todas las filas de cierre deben decir No disponible sin recalcular 300.00/250.00/100.00
    const closingCard = html.match(/Qué pasó con el saldo sobrante[\s\S]*$/)?.[0] ?? '';
    expect(closingCard).not.toContain('300.00');
    expect(closingCard).not.toContain('250.00');
    expect(closingCard).not.toContain('100.00');
    expect(closingCard).toContain('Necesidad propia no usada');
    expect(closingCard).toContain('Necesidad prestada no usada');
    expect(closingCard).toContain('Ocio propio sobrante');
    expect(closingCard).toContain('Ocio prestado no usado');
    expect(closingCard).toContain('Déficit neto del mes');
    const noDisponibleMatches = closingCard.match(/No disponible/g) ?? [];
    expect(noDisponibleMatches.length).toBeGreaterThanOrEqual(5);
  });
  it('un cierre con remainder legacy mínimo solo muestra el campo presente y marca los faltantes como No disponible', () => {
    const html = render({ ...month, remainder: { ocioToAhorroCents: 25000 } });
    const closingCard = html.match(/Qué pasó con el saldo sobrante[\s\S]*$/)?.[0] ?? '';
    const ocioRow = closingCard.match(/Ocio propio sobrante[\s\S]*?<\/div>/)?.[0];
    const necOwnRow = closingCard.match(/Necesidad propia no usada[\s\S]*?<\/div>/)?.[0];
    const necBorrowedRow = closingCard.match(/Necesidad prestada no usada[\s\S]*?<\/div>/)?.[0];
    const ocioBorrowedRow = closingCard.match(/Ocio prestado no usado[\s\S]*?<\/div>/)?.[0];
    const deficitRow = closingCard.match(/Déficit neto del mes[\s\S]*?<\/div>/)?.[0];

    expect(ocioRow).toContain('250.00');
    expect(necOwnRow).toContain('No disponible');
    expect(necOwnRow).not.toContain('300.00');
    expect(necBorrowedRow).toContain('No disponible');
    expect(necBorrowedRow).not.toContain('100.00');
    expect(ocioBorrowedRow).toContain('No disponible');
    expect(deficitRow).toContain('No disponible');
  });
  it('un remainder de cero es un dato válido, no un dato faltante', () => {
    const html = render({
      ...month,
      remainder: {
        ...month.remainder!,
        ocioToAhorroCents: 0,
      },
    });
    expect(html).not.toContain('No disponible');
    expect(html).toContain('0.00');
  });
  it('muestra el neteo de déficits y el déficit neto en modo proyección y cerrado', () => {
    const deficitMonth: Month = {
      totalIncomeCents: 100000,
      distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
      capsCents: { necesidad: 50000, ocio: 30000 },
      spentCents: { necesidad: 70000, ocio: 20000 },
      ahorroContributedCents: 20000,
      incomeCount: 1,
      closed: false,
      createdAt: null,
    };
    const projectionHtml = render(deficitMonth, '2026-10');
    expect(projectionHtml).toContain('Déficit neto del mes');
    expect(projectionHtml).toContain('100.00');

    const closedHtml = render({
      ...deficitMonth,
      closed: true,
      remainder: {
        ocioToAhorroCents: 0,
        necesidadToNextMonthCents: 0,
        netDeficitCents: 10000,
      },
    }, '2026-10');
    expect(closedHtml).toContain('Déficit neto del mes');
    expect(closedHtml).toContain('100.00');
  });

  describe('proyección con closingPolicy', () => {
    // Sobrante propio: Necesidad = 300.00 (80000 - 50000), Ocio = 250.00 (40000 - 15000)
    // Prestado sin usar: Necesidad = 100.00 (20000 - 10000), Ocio = 250.00 (40000 - 15000)
    const openMonth: Month = { ...month, closed: false, remainder: undefined };

    it('sin closingPolicy aplica la política por defecto (Necesidad al mes nuevo, Ocio a Ahorro)', () => {
      const html = render(openMonth, '2026-11');
      expect(html).toContain('Necesidad propia no usada → se sumaría al mes nuevo');
      expect(html).toContain('300.00');
      expect(html).not.toContain('Necesidad propia no usada → se sumaría a tu Ahorro');
      expect(html).toContain('Ocio propio sobrante → se sumaría a tu Ahorro');
      expect(html).not.toContain('Ocio propio sobrante → se sumaría al mes nuevo');
      expect(html).toContain('Necesidad prestada no usada → continuaría al mes nuevo');
      expect(html).toContain('100.00');
      expect(html).toContain('Ocio prestado no usado → continuaría al mes nuevo');
      expect(html).toContain('250.00');
    });

    it('con necesidadSurplus=sweep_to_savings proyecta Necesidad propia a Ahorro sin tocar el saldo prestado', () => {
      const html = render(openMonth, '2026-11', {
        necesidadSurplus: 'sweep_to_savings',
        ocioSurplus: 'sweep_to_savings',
      });
      expect(html).toContain('Necesidad propia no usada → se sumaría a tu Ahorro');
      expect(html).toContain('300.00');
      expect(html).not.toContain('Necesidad propia no usada → se sumaría al mes nuevo');
      const borrowedNecRow = html.match(/Necesidad prestada no usada[\s\S]*?<\/div>/)?.[0];
      expect(borrowedNecRow).toContain('continuaría al mes nuevo');
      expect(borrowedNecRow).toContain('100.00');
    });

    it('con necesidadSurplus=rollover_capped divide el sobrante propio entre mes nuevo y Ahorro', () => {
      const html = render(openMonth, '2026-11', {
        necesidadSurplus: 'rollover_capped',
        necesidadRolloverCapCents: 12000,
        ocioSurplus: 'sweep_to_savings',
      });
      const necNextRow = html.match(/Necesidad propia no usada → se sumaría al mes nuevo[\s\S]*?<\/div>/)?.[0];
      const necSavingsRow = html.match(/Necesidad propia no usada → se sumaría a tu Ahorro[\s\S]*?<\/div>/)?.[0];
      expect(necNextRow).toContain('120.00');
      expect(necSavingsRow).toContain('180.00');
      const borrowedNecRow = html.match(/Necesidad prestada no usada[\s\S]*?<\/div>/)?.[0];
      expect(borrowedNecRow).toContain('100.00');
    });

    it('con ocioSurplus=rollover_all proyecta Ocio propio al mes nuevo sin afectar el prestado', () => {
      const html = render(openMonth, '2026-11', {
        necesidadSurplus: 'rollover_all',
        ocioSurplus: 'rollover_all',
      });
      const ocioNextRow = html.match(/Ocio propio sobrante → se sumaría al mes nuevo[\s\S]*?<\/div>/)?.[0];
      expect(ocioNextRow).toContain('250.00');
      expect(html).not.toContain('Ocio propio sobrante → se sumaría a tu Ahorro');
      const borrowedOcioRow = html.match(/Ocio prestado no usado[\s\S]*?<\/div>/)?.[0];
      expect(borrowedOcioRow).toContain('continuaría al mes nuevo');
      expect(borrowedOcioRow).toContain('250.00');
    });

    it('en un mes abierto con déficit neto no inventa sobrante propio ni aplica política al prestado', () => {
      const openDeficitWithLoan: Month = {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 70000, ocio: 40000 }, // propio: 50000 / 30000, prestado: 20000 / 10000
        spentCents: { necesidad: 75000, ocio: 25000 }, // prestado gastado: 5000 / 5000 => propio gastado: 70000 / 20000 => déficit neto 10000
        borrowedCapsCents: { necesidad: 20000, ocio: 10000 },
        loanFundedSpentCents: { necesidad: 5000, ocio: 5000 },
        ahorroContributedCents: 20000,
        incomeCount: 1,
        closed: false,
        createdAt: null,
      };
      const html = render(openDeficitWithLoan, '2026-11', {
        necesidadSurplus: 'sweep_to_savings',
        ocioSurplus: 'rollover_all',
      });
      expect(html).toContain('Déficit neto del mes');
      const deficitRow = html.match(/Déficit neto del mes[\s\S]*?<\/div>/)?.[0];
      expect(deficitRow).toContain('100.00');
      expect(html).not.toContain('Necesidad propia no usada → se sumaría a tu Ahorro');
      expect(html).not.toContain('Ocio propio sobrante → se sumaría al mes nuevo');
      const borrowedNecRow = html.match(/Necesidad prestada no usada[\s\S]*?<\/div>/)?.[0];
      const borrowedOcioRow = html.match(/Ocio prestado no usado[\s\S]*?<\/div>/)?.[0];
      expect(borrowedNecRow).toContain('150.00');
      expect(borrowedOcioRow).toContain('50.00');
    });

    it('un mes cerrado ignora closingPolicy y mantiene el remainder persistido', () => {
      const html = render(month, '2026-09', {
        necesidadSurplus: 'sweep_to_savings',
        ocioSurplus: 'rollover_all',
      });
      expect(html).toContain('Necesidad propia no usada → se sumó al mes nuevo');
      expect(html).toContain('300.00');
      expect(html).not.toContain('Necesidad propia no usada → se sumó a tu Ahorro');
      expect(html).toContain('Ocio propio sobrante → se sumó a tu Ahorro');
      expect(html).toContain('250.00');
      expect(html).not.toContain('Ocio propio sobrante → se sumó al mes nuevo');
    });
  });

  describe('modo detallado (MonthClosingSummaryDetailedContent)', () => {
    const nov2026Month: Month = {
      totalIncomeCents: 29787,
      directSavingsCents: 5000,
      distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
      capsCents: { necesidad: 15540, ocio: 13025 },
      spentCents: { necesidad: 15540, ocio: 11106 },
      ahorroContributedCents: 6222,
      incomeCount: 2,
      distributedIncomeCount: 1,
      closed: true,
      remainder: {
        ocioToAhorroCents: 1919,
        ocioToNextMonthCents: 0,
        necesidadToNextMonthCents: 0,
        necesidadSweptToAhorroCents: 0,
        netDeficitCents: 0,
        borrowedNecesidadCents: 0,
        borrowedOcioCents: 0,
        deficitResolution: 'none',
      },
      createdAt: null,
    };

    const nov2026Movements: Movement[] = [
      {
        userId: 'u1',
        monthId: '2026-11',
        origin: 'ahorro',
        destination: 'necesidad',
        amountCents: 647,
        transactionDate: '2026-11-15',
        serverDate: null,
      },
      {
        userId: 'u1',
        monthId: '2026-11',
        origin: 'ahorro',
        destination: 'ocio',
        amountCents: 4090,
        transactionDate: '2026-11-16',
        serverDate: null,
      },
    ];

    it('cuadra el caso real 2026-11 con 347.87 en ambas tarjetas, Cuadra al centavo y <details> cerrado sin préstamos', () => {
      const { html, reconciliation } = renderDetailed(nov2026Month, '2026-11', {
        initialSplit: { necesidad: 14893, ocio: 8935, ahorro: 5959 },
        movements: nov2026Movements,
        expenses: [],
      });

      expect(reconciliation.isBalanced).toBe(true);
      expect(html).toContain('Así quedó');
      expect(html).toContain('Dinero propio disponible en');
      expect(html).toContain('A dónde fue tu dinero propio');
      expect(html).toContain('Reparto: Necesidad');
      expect(html).toContain('148.93');
      expect(html).toContain('89.35');
      expect(html).toContain('59.59');

      const totalDispRow = html.match(/Total disponible propio[\s\S]*?<\/div>/)?.[0];
      const totalDistRow = html.match(/Total distribuido[\s\S]*?<\/div>/)?.[0];
      expect(totalDispRow).toContain('347.87');
      expect(totalDistRow).toContain('347.87');
      expect(html).toContain('Cuadra al centavo');

      // Detalle plegado cerrado por defecto (sin atributo open)
      expect(html).toMatch(/<details\b(?![^>]*\bopen\b)/);
      expect(html).toContain('Ver detalle de Ahorro y traslados');
      expect(html).not.toContain('Ver detalle de Ahorro, traslados y préstamos');
      expect(html).not.toContain('Dinero de préstamos en');
      expect(html).not.toContain('−S/ 0.00');
      expect(html).not.toContain('-0.00');
      expect(html).not.toContain('proyectado');
    });

    it('muestra el bloque violeta de préstamos dentro del <details> solo cuando borrowed.hasActivity', () => {
      const loanMonth: Month = {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 70000, ocio: 40000 },
        spentCents: { necesidad: 60000, ocio: 25000 },
        borrowedCapsCents: { necesidad: 20000, ocio: 10000 },
        loanFundedSpentCents: { necesidad: 10000, ocio: 5000 },
        ahorroContributedCents: 20000,
        incomeCount: 1,
        closed: true,
        remainder: {
          necesidadToNextMonthCents: 0,
          necesidadSweptToAhorroCents: 0,
          ocioToAhorroCents: 10000,
          ocioToNextMonthCents: 0,
          netDeficitCents: 0,
          borrowedNecesidadCents: 10000,
          borrowedOcioCents: 5000,
          deficitResolution: 'none',
        },
        createdAt: null,
      };
      const { html, reconciliation } = renderDetailed(loanMonth, '2026-10', {
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [],
        expenses: [],
      });

      expect(reconciliation.borrowed.hasActivity).toBe(true);
      expect(html).toContain('Ver detalle de Ahorro, traslados y préstamos');
      const detailsHtml = html.match(/<details\b[\s\S]*<\/details>/)?.[0] ?? '';
      expect(detailsHtml).toMatch(/^<details\b(?![^>]*\bopen\b)/);
      expect(detailsHtml).toContain('Dinero de préstamos en');
      expect(detailsHtml).toContain('El dinero prestado no es ingreso ni se convierte en ahorro.');
      expect(detailsHtml).toContain('300.00');
      expect(detailsHtml).toContain('150.00');
    });

    it('muestra aviso en rojo cuando Ahorro neto es negativo indicando uso de ahorro anterior', () => {
      const negSavingsMonth: Month = {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 50000, ocio: 30000 },
        spentCents: { necesidad: 50000, ocio: 30000 },
        ahorroContributedCents: 20000,
        incomeCount: 1,
        closed: true,
        remainder: {
          necesidadToNextMonthCents: 0,
          necesidadSweptToAhorroCents: 0,
          ocioToAhorroCents: 0,
          ocioToNextMonthCents: 0,
          netDeficitCents: 0,
          borrowedNecesidadCents: 0,
          borrowedOcioCents: 0,
          deficitResolution: 'none',
        },
        createdAt: null,
      };
      const ahorroExpense: ExpenseTransaction = {
        type: 'expense',
        category: 'ahorro',
        subcategory: 'Emergencia',
        paymentMethod: 'Efectivo',
        amountCents: 35000,
        transactionDate: '2026-10-12',
        localDate: '2026-10-12T10:00:00.000Z',
        serverDate: null,
      };
      const { html, reconciliation } = renderDetailed(negSavingsMonth, '2026-10', {
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [],
        expenses: [ahorroExpense],
      });

      expect(reconciliation.allocatedOwn.netSavingsCents).toBe(-15000);
      expect(reconciliation.isBalanced).toBe(true);
      expect(html).toContain('Usaste');
      expect(html).toContain('150.00');
      expect(html).toContain('de tu ahorro de meses anteriores.');
      expect(html).toContain('text-red-600');
    });

    it('no muestra Cuadra al centavo cuando existen brechas compensadas entre sobres y expone la brecha en ámbar', () => {
      const gapMonth: Month = {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 55000, ocio: 25000 }, // +50.00 en Necesidad y -50.00 en Ocio sin traslado registrado
        spentCents: { necesidad: 55000, ocio: 25000 },
        ahorroContributedCents: 20000,
        incomeCount: 1,
        closed: true,
        remainder: {
          necesidadToNextMonthCents: 0,
          necesidadSweptToAhorroCents: 0,
          ocioToAhorroCents: 0,
          ocioToNextMonthCents: 0,
          netDeficitCents: 0,
          borrowedNecesidadCents: 0,
          borrowedOcioCents: 0,
          deficitResolution: 'none',
        },
        createdAt: null,
      };
      const { html, reconciliation } = renderDetailed(gapMonth, '2026-10', {
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [],
        expenses: [],
      });

      expect(reconciliation.differenceCents).toBe(0);
      expect(reconciliation.isBalanced).toBe(false);
      expect(html).not.toContain('Cuadra al centavo');
      expect(html).toContain('Brecha en Necesidad');
      expect(html).toContain('Brecha en Ocio');
      expect(html).toContain('50.00');
    });

    it('un mes cerrado sin remainder muestra No disponible y el aviso de versión anterior', () => {
      const legacyClosed: Month = {
        ...nov2026Month,
        closed: true,
        remainder: undefined,
      };
      const { html, reconciliation } = renderDetailed(legacyClosed, '2026-08', {
        initialSplit: { necesidad: 14893, ocio: 8935, ahorro: 5959 },
        movements: nov2026Movements,
        expenses: [],
      });

      expect(reconciliation.missingDataReasons).toContain('closed_without_remainder');
      expect(html).toContain('Mes cerrado con una versión anterior sin detalle completo de cierre.');
      expect(html).toContain('Cuadre: No disponible');
      expect(html).not.toContain('Cuadra al centavo');
      expect(html).toContain('No disponible');
    });

    it('en un mes abierto respeta closingPolicy en la proyección detallada', () => {
      const openMonth: Month = {
        totalIncomeCents: 100000,
        distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
        capsCents: { necesidad: 50000, ocio: 30000 },
        spentCents: { necesidad: 30000, ocio: 20000 },
        ahorroContributedCents: 20000,
        incomeCount: 1,
        closed: false,
        createdAt: null,
      };
      const { html, reconciliation } = renderDetailed(openMonth, '2026-12', {
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [],
        expenses: [],
        closingPolicy: {
          necesidadSurplus: 'sweep_to_savings',
          ocioSurplus: 'rollover_all',
        },
      });

      expect(reconciliation.isProjection).toBe(true);
      expect(reconciliation.isBalanced).toBe(true);
      expect(html).toContain('Proyección - el mes sigue abierto');
      expect(html).toContain('Ocio propio → pasaría al mes siguiente');
      expect(html).toContain('100.00');
      expect(html).toContain('Sobrante de Necesidad → se sumaría a tu Ahorro');
      expect(html).toContain('200.00');
      expect(html).toContain('= Ahorro neto proyectado de');
      expect(html).toContain('400.00');
      expect(html).toContain('Cuadra al centavo');

      const ocioSweepProjection = renderDetailed(openMonth, '2026-12', {
        initialSplit: { necesidad: 50000, ocio: 30000, ahorro: 20000 },
        movements: [],
        expenses: [],
        closingPolicy: {
          necesidadSurplus: 'sweep_to_savings',
          ocioSurplus: 'sweep_to_savings',
        },
      });
      expect(ocioSweepProjection.html).toContain(
        'Sobrante de Ocio → se sumaría a tu Ahorro',
      );
      expect(ocioSweepProjection.html).toContain(
        'Sobrante de Necesidad → se sumaría a tu Ahorro',
      );
      expect(ocioSweepProjection.html).toContain('= Ahorro neto proyectado de');
    });
  });
});
