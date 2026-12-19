import { describe, expect, it, vi } from 'vitest';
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
    vi.useFakeTimers();
    // três edições seguidas, dentro da espera: só UMA busca, com o estado final
    void s.setMod(0, { min: 50 });
    void s.setInstant(false);
    const done = s.setMode('exact');
    expect(states[states.length - 1].status).toBe('pending');
    expect(bodies).toHaveLength(1); // nada buscado ainda
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    vi.useRealTimers();
    expect(bodies).toHaveLength(2);
    expect(bodies[1].query.status.option).toBe('online');
  });

  it('padrões: compra instantânea ligada e mods principais ligados (projéteis, dano, etc.)', () => {
    const s = new PanelSession({ gear: g, catalog, trade: {} as TradeClient, toDivine: () => undefined, onState: () => {} });
    const st = s.snapshot();
    expect(st.instantBuyout).toBe(true);
    expect(st.mods.find((m) => m.text.includes('additional Projectiles'))!.enabled).toBe(true);
  });

  it('limite do trade: erro claro com o tempo de espera, sem travar nem tentar sozinho', async () => {
    const { RateLimiter, TradeClient } = await import('../src/core/trade-client');
    let calls = 0;
    const lim = new RateLimiter(async () => {}, Date.now, 0);
    lim.update({ 'retry-after': '45' }, 429);
    const trade = new TradeClient({ http: async () => { calls++; return { status: 200, headers: {}, json: {} }; }, league: 'L', limiter: lim });
    const states: PanelState[] = [];
    const s = new PanelSession({ gear: g, catalog, trade, toDivine: () => undefined, onState: (x) => states.push(x) });
    await s.search();
    const last = states[states.length - 1];
    expect(last.status).toBe('error');
    expect(last.message).toMatch(/45s/);
    expect(calls).toBe(0);
  });

  it('sem anúncios: avisa e não afrouxa por conta própria', async () => {
    const trade = { search: async () => ({ searchId: '', total: 0, listings: [] }) } as unknown as TradeClient;
    const states: PanelState[] = [];
    const s = new PanelSession({ gear: g, catalog, trade, toDivine: () => undefined, onState: (x) => states.push(x) });
    await s.search();
    expect(states[states.length - 1].message).toMatch(/Nenhum anúncio/);
  });
});
