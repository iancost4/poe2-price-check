import { describe, expect, it } from 'vitest';
import { parseGear } from '../src/core/gear';
import { StatCatalog, type StatEntry } from '../src/core/trade-stats';
import { applyMode, buildManualQuery, initialFilters, ago } from '../src/core/trade-manual';
import { PanelSession, type PanelState } from '../src/core/trade-panel';
import type { TradeClient } from '../src/core/trade-client';
import { staff } from './fixtures/real-items';

const g = (() => { const x = parseGear(staff); if (!x.ok) throw new Error('parse'); return x.gear; })();
const catalog = new StatCatalog(
  [
    ['explicit', '#% increased Cast Speed'],
    ['fractured', '+# to Intelligence'],
    ['desecrated', '#% chance for Spell Skills to fire 2 additional Projectiles'],
    ['explicit', 'Adds # to # Lightning Damage'],
  ].map(([type, text], i) => ({ id: `${type}.s${i}`, text, type }) as StatEntry),
);

describe('painel manual (estilo Awakened/Exiled Exchange)', () => {
  it('filtros iniciais: ampla = 90% do valor, exata = valor; mods fracos começam desligados', () => {
    const f = initialFilters(g, catalog, 'broad');
    expect(f.length).toBeGreaterThan(0);
    const proj = f.find((m) => m.text.includes('additional Projectiles'))!;
    expect(proj).toMatchObject({ value: 25, min: 22, enabled: true });
    const int = f.find((m) => m.text.includes('Intelligence'))!;
    expect(int.enabled).toBe(false); // atributo = peso fraco
    expect(applyMode(f, 'exact').find((m) => m.id === proj.id)!.min).toBe(25);
  });

  it('query: só mods ligados, grupo "and", mínimo editado, compra instantânea = securable', () => {
    const f = initialFilters(g, catalog, 'exact').map((m) => ({ ...m, enabled: m.text.includes('Projectiles') }));
    f[f.findIndex((m) => m.enabled)].min = 20;
    const q = buildManualQuery(g, f, { instantBuyout: true });
    if (!q.ok) throw new Error(q.message);
    const body = q.body as any;
    expect(body.query.status.option).toBe('securable');
    expect(body.query.stats).toHaveLength(1);
    expect(body.query.stats[0].type).toBe('and');
    expect(body.query.stats[0].filters).toEqual([{ id: expect.stringContaining('desecrated'), disabled: false, value: { min: 20 } }]);
    expect(body.query.type).toBe('Chiming Staff');
    const off = buildManualQuery(g, f, { instantBuyout: false });
    expect((off as any).body.query.status.option).toBe('online');
  });

  it('ago', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(ago('2026-01-01T11:55:00Z', now)).toBe('há 5 min');
    expect(ago('2026-01-01T09:00:00Z', now)).toBe('há 3 h');
    expect(ago(undefined, now)).toBe('');
  });

  it('sessão: busca ao abrir e a cada edição, sem relaxar sozinha; resposta antiga é descartada', async () => {
    const bodies: any[] = [];
    const trade = {
      search: async (b: any) => {
        bodies.push(b);
        return { searchId: 'x', total: 40, listings: [{ price: { amount: 2, currency: 'divine' }, account: 'a#1', listed: '2026-01-01T11:00:00Z' }] };
      },
    } as unknown as TradeClient;
    const states: PanelState[] = [];
    const s = new PanelSession({
      gear: g, catalog, trade, now: () => Date.parse('2026-01-01T12:00:00Z'),
      toDivine: (a, c) => (c === 'divine' ? a : undefined), exaltedPerDivine: 268,
      onState: (x) => states.push(x),
    });
    await s.search();
    expect(bodies).toHaveLength(1);
    const last = states[states.length - 1];
    expect(last).toMatchObject({ status: 'done', total: 40 });
    expect(last.listings[0]).toEqual({ price: '2 divine', account: 'a#1', listed: 'há 1 h' });
    expect(last.estimate?.median).toBe('2 div');
    await s.setMod(0, { min: 50 });
    await s.setInstant(false);
    await s.setMode('exact');
    expect(bodies).toHaveLength(4); // 1 busca por mudança, nenhuma extra
    expect(bodies[2].query.status.option).toBe('online');
  });

  it('sem anúncios: avisa e não afrouxa por conta própria', async () => {
    const trade = { search: async () => ({ searchId: '', total: 0, listings: [] }) } as unknown as TradeClient;
    const states: PanelState[] = [];
    const s = new PanelSession({ gear: g, catalog, trade, toDivine: () => undefined, onState: (x) => states.push(x) });
    await s.search();
    expect(states[states.length - 1].message).toMatch(/Nenhum anúncio/);
  });
});
