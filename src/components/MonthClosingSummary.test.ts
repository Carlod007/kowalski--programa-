import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Month } from '@/types/month';
import type { ClosingPolicy } from '@/types/user';
vi.mock('@/lib/firebase', () => ({ db: 'db' }));
import { MonthClosingSummaryContent } from './MonthClosingSummary';

const month: Month = { totalIncomeCents: 100000, distribution: { necesidad: 50, ocio: 30, ahorro: 20 },
  capsCents: { necesidad: 100000, ocio: 80000 }, spentCents: { necesidad: 60000, ocio: 30000 },
  borrowedCapsCents: { necesidad: 20000, ocio: 40000 }, loanFundedSpentCents: { necesidad: 10000, ocio: 15000 },
  ahorroContributedCents: 20000, incomeCount: 1, closed: true, remainder: { ocioToAhorroCents: 25000 }, createdAt: null };
const render = (data: Month, monthId = '2026-09', closingPolicy?: ClosingPolicy | null) =>
  renderToStaticMarkup(createElement(MonthClosingSummaryContent, { monthId, month: data, closingPolicy }));

describe('contenido compartido del resumen de cierre', () => {
  it('separa el saldo propio de Necesidad del prestado con el cálculo del cierre', () => {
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
    const html = render({ ...month, remainder: { ocioToAhorroCents: 12345 } });
    expect(html).toContain('Así quedó');
    expect(html).toContain('se sumó');
    expect(html).toContain('123.45');
    expect(html).not.toContain('se sumaría');
    expect(html).not.toContain('Proyección');
  });
  it('un cierre sin remainder muestra No disponible sin recalcular o inventar cero', () => {
    const html = render({ ...month, remainder: undefined });
    expect(html).toContain('No disponible');
    const ocioRow = html.match(/Ocio propio sobrante[\s\S]*?<\/div>/)?.[0];
    expect(ocioRow).toContain('No disponible');
    expect(ocioRow).not.toContain('250.00');
  });
  it('un remainder de cero es un dato válido, no un dato faltante', () => {
    const html = render({ ...month, remainder: { ocioToAhorroCents: 0 } });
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
      const closedWithRemainder: Month = {
        ...month,
        closed: true,
        remainder: {
          ocioToAhorroCents: 25000,
          ocioToNextMonthCents: 0,
          necesidadToNextMonthCents: 30000,
          necesidadSweptToAhorroCents: 0,
          netDeficitCents: 0,
        },
      };
      const html = render(closedWithRemainder, '2026-09', {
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
});
