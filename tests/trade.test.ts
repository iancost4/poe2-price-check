import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseGear } from '../src/core/gear';
import { NinjaPrices } from '../src/core/ninja';
import { RateLimiter, TradeClient, TradeRateLimitError, parseRules, parseStates, type Http } from '../src/core/trade-client';
import { GearPricer } from '../src/core/trade-lookup';
import { median, summarize } from '../src/core/trade-price';
import { buildTradeQuery } from '../src/core/trade-query';
import { StatCatalog, normalizeModText } from '../src/core/trade-stats';
import * as f from './fixtures/items';

const jf = (n: string) => JSON.parse(readFileSync(`tests/fixtures/trade/${n}.json`, 'utf8'));
const gear = (t: string) => {
  const r = parseGear(t);
  if (!r.ok) throw new Error('parse');
  return r.gear;
};

describe('parseGear', () => {
  it('lê raro com mods por seção e tipo-base', () => {
    const g = gear(f.rareRing);
    expect(g).toMatchObject({ rarity: 'Rare', name: 'Doom Loop', baseType: 'Sapphire Ring', itemLevel: 68 });
    expect(g.mods[0]).toMatchObject({ section: 'implicit', text: '+15% to Cold Resistance' });
    const explicit = g.mods.filter((m) => m.section === 'explicit');
    expect(explicit.map((m) => m.values)).toEqual([[73], [31], [22], [5, 9], [5]]);
  });
  it('lê mágico (sem tipo-base) e recusa o que não é equipamento', () => {
    expect(gear(f.magicRingNoBase)).toMatchObject({ rarity: 'Magic', baseType: undefined });
    expect(parseGear(f.exaltedOrb).ok).toBe(false);
    expect(parseGear(f.uniqueIdentified).ok).toBe(false);
  });
});

describe('StatCatalog / buildTradeQuery', () => {
  const catalog = StatCatalog.fromResponse(jf('stats'));
  it('normaliza números e faixas para #', () => {
    expect(normalizeModText('+73 to maximum Life')).toBe('# to maximum life');
    expect(normalizeModText('Adds (3-5) to 9 Fire Damage')).toBe('adds # to # fire damage');
  });
  it('usa o stat do tipo certo (implicit vs explicit)', () => {
    expect(catalog.match({ text: '+40 to maximum Life', section: 'implicit', values: [40] })?.id).toBe('implicit.stat_3299347043');
    expect(catalog.match({ text: '+40 to maximum Life', section: 'explicit', values: [40] })?.id).toBe('explicit.stat_3299347043');
  });
  it('monta a busca: tipo-base, grupo count, mínimo de 85% e mods ignorados', () => {
    const r = buildTradeQuery(gear(f.rareRing), catalog);
    if (!r.ok) throw new Error(r.message);
    const q = (r.query.body as any).query;
    expect(q.type).toBe('Sapphire Ring');
    expect(q.status.option).toBe('online');
    const group = q.stats[0];
    expect(group.type).toBe('count');
    expect(group.filters).toHaveLength(4); // 5 explícitos, 1 sem correspondência
    expect(group.value.min).toBe(3); // ceil(4 * 0.6)
    expect(group.filters[0]).toMatchObject({ id: 'explicit.stat_3299347043', value: { min: 62 } }); // floor(73*0.85)
    expect(group.filters[3].value).toBeUndefined(); // "Adds # to #": só presença
    expect(r.query.skipped).toEqual(['5% increased Mystery Modifier']);
    expect((r.query.body as any).sort).toEqual({ price: 'asc' });
  });
  it('mágico sem tipo-base busca por categoria; classe desconhecida falha com mensagem', () => {
    const r = buildTradeQuery(gear(f.magicRingNoBase), catalog);
    if (!r.ok) throw new Error(r.message);
    expect((r.query.body as any).query.filters.type_filters.filters.category.option).toBe('accessory.ring');
    const unknown = { ...gear(f.magicRingNoBase), itemClass: 'Coisas' };
    expect(buildTradeQuery(unknown, catalog)).toMatchObject({ ok: false });
  });
  it('falha se nenhum mod for reconhecido', () => {
    const g = { ...gear(f.rareRing), mods: [{ text: 'xyz', section: 'explicit' as const, values: [] }] };
    expect(buildTradeQuery(g, catalog)).toMatchObject({ ok: false });
  });
});

describe('RateLimiter', () => {
  it('parseia cabeçalhos X-Rate-Limit', () => {
    expect(parseRules('8:10:60,15:60:120')).toEqual([{ max: 8, periodSec: 10, penaltySec: 60 }, { max: 15, periodSec: 60, penaltySec: 120 }]);
    expect(parseStates('1:10:0')).toEqual([{ current: 1, periodSec: 10, restrictedSec: 0 }]);
  });
  it('espaça requisições e pausa quando a janela está quase cheia', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const lim = new RateLimiter(async (ms) => { sleeps.push(ms); t += ms; }, () => t, 1000);
    await lim.run(async () => 1);
    await lim.run(async () => 2);
    expect(sleeps).toEqual([1000]);
    lim.update({ 'x-rate-limit-ip': '8:10:60', 'x-rate-limit-ip-state': '7:10:0' }, 200);
    await lim.run(async () => 3);
    expect(sleeps[1]).toBeGreaterThanOrEqual(10_000);
  });
  it('respeita Retry-After do 429', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const lim = new RateLimiter(async (ms) => { sleeps.push(ms); t += ms; }, () => t, 0);
    lim.update({ 'retry-after': '30' }, 429);
    await lim.run(async () => 1);
    expect(sleeps).toEqual([30_000]);
  });
});

function fakeHttp(): { http: Http; calls: { method: string; url: string }[] } {
  const calls: { method: string; url: string }[] = [];
  const http: Http = async (req) => {
    calls.push({ method: req.method, url: req.url });
    if (req.url.endsWith('/data/stats')) return { status: 200, headers: {}, json: jf('stats') };
    if (req.url.includes('/search/')) return { status: 200, headers: {}, json: jf('search') };
    return { status: 200, headers: {}, json: jf('fetch') };
  };
  return { http, calls };
}

describe('TradeClient', () => {
  const mk = (http: Http) => new TradeClient({ http, league: 'Conquerors of Wraeclast', limiter: new RateLimiter(async () => {}, Date.now, 0) });
  it('faz 1 busca (POST) + 1 fetch (GET) e cacheia buscas idênticas', async () => {
    const { http, calls } = fakeHttp();
    const c = mk(http);
    const r = await c.search({ query: { a: 1 } });
    expect(calls.map((x) => x.method)).toEqual(['POST', 'GET']);
    expect(calls[0].url).toBe('https://www.pathofexile.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast');
    expect(calls[1].url).toBe('https://www.pathofexile.com/api/trade2/fetch/h1,h2,h3,h4,h5?query=abc123');
    expect(r.total).toBe(57);
    expect(r.listings).toHaveLength(5);
    await c.search({ query: { a: 1 } });
    expect(calls).toHaveLength(2);
  });
  it('lança TradeRateLimitError em 429', async () => {
    const c = mk(async () => ({ status: 429, headers: { 'retry-after': '12' }, json: null }));
    await expect(c.search({})).rejects.toBeInstanceOf(TradeRateLimitError);
  });
});

describe('summarize', () => {
  it('converte para Divine, ignora moedas desconhecidas e calcula mín/mediana/máx', () => {
    const rate: Record<string, number> = { exalted: 0.01, divine: 1 };
    const listings = jf('fetch').result.map((r: any) => r.listing.price).map((price: any) => ({ price }));
    const s = summarize(listings, 57, (a, c) => (rate[c] === undefined ? undefined : a * rate[c]), 100)!;
    expect(s.count).toBe(3);
    expect(s.minDivine).toBeCloseTo(0.02);
    expect(s.medianDivine).toBeCloseTo(0.05);
    expect(s.maxDivine).toBe(1);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(summarize([], 0, () => 1)).toBeNull();
  });
});

describe('GearPricer', () => {
  const ninjaFetch = async (url: string) =>
    JSON.parse(readFileSync(`tests/fixtures/ninja/exchange-${new URL(url).searchParams.get('type')}.json`, 'utf8'));
  it('fluxo completo: catálogo -> busca -> preço, com o catálogo em cache', async () => {
    const { http, calls } = fakeHttp();
    const trade = new TradeClient({ http, league: 'L', limiter: new RateLimiter(async () => {}, Date.now, 0) });
    const ninja = new NinjaPrices({ league: 'L', ttlMs: 1e6, fetchJson: ninjaFetch });
    const store = { v: null as any, read() { return this.v; }, write(x: any) { this.v = x; } };
    const pricer = new GearPricer(trade, ninja, store);
    const view = await pricer.price(gear(f.rareRing));
    expect(view.kind).toBe('price');
    expect(view.rows.map((r) => r.label)).toEqual(['Mediana', 'Menor', 'Maior', 'Confiança']);
    expect(view.footer).toContain('nível 1/5');
    expect(view.rows.find((r) => r.label === 'Confiança')!.value).toBe('Alta'); // nível 1 com 3 anúncios válidos
    expect(calls.filter((c) => c.url.endsWith('/data/stats'))).toHaveLength(1);
    await new GearPricer(trade, ninja, store).price(gear(f.rareRing));
    expect(calls.filter((c) => c.url.endsWith('/data/stats'))).toHaveLength(1);
  });
  it('devolve view de erro (sem lançar) quando o trade falha', async () => {
    const trade = new TradeClient({ http: vi.fn(async () => ({ status: 500, headers: {}, json: null })), league: 'L', limiter: new RateLimiter(async () => {}, Date.now, 0) });
    const pricer = new GearPricer(trade, new NinjaPrices({ league: 'L', ttlMs: 1, fetchJson: ninjaFetch }));
    expect((await pricer.price(gear(f.rareRing))).kind).toBe('error');
  });
});

describe('Waystones', () => {
  const catalog = StatCatalog.fromResponse(jf('stats'));
  it('lê o tier e considera as seções sem Item Level', () => {
    const g = gear(f.waystoneRare);
    expect(g).toMatchObject({ itemClass: 'Waystones', tier: 15 });
    expect(g.mods.some((m) => m.text === '+40 to maximum Life')).toBe(true);
  });
  it('busca por categoria de waystone + tier, sem usar o tipo-base com tier', () => {
    const r = buildTradeQuery(gear(f.waystoneRare), catalog);
    if (!r.ok) throw new Error(r.message);
    const q = (r.query.body as any).query;
    expect(q.type).toBeUndefined();
    expect(q.filters.type_filters.filters.category.option).toBe('map.waystone');
    expect(q.filters.map_filters.filters.map_tier).toEqual({ min: 15, max: 15 });
    expect(q.stats[0].filters).toHaveLength(1);
  });
  it('waystone normal (sem mods) busca só por tier', () => {
    const r = buildTradeQuery(gear(f.waystoneNormal), catalog);
    if (!r.ok) throw new Error(r.message);
    expect((r.query.body as any).query.stats).toEqual([]);
  });
});

describe('casamento de mods mais tolerante', () => {
  const catalog = StatCatalog.fromResponse(jf('stats'));
  it('ignora faixa colada ao valor, "(augmented)" e o sinal', () => {
    expect(normalizeModText('+73(60-80) to maximum Life')).toBe('# to maximum life');
    expect(normalizeModText('-5% to Fire Resistance')).toBe(normalizeModText('+12% to Fire Resistance'));
    expect(catalog.match({ text: '+73(60-80) to maximum Life', section: 'explicit', values: [73] })?.id).toBe('explicit.stat_3299347043');
    expect(catalog.match({ text: '-5% to Fire Resistance', section: 'explicit', values: [5] })?.id).toBe('explicit.stat_3372524247');
  });
  it('cai para outros tipos quando o sufixo do jogo não coincide (ex.: desecrated)', () => {
    const c = new StatCatalog([{ id: 'implicit.stat_1', text: '+# to Spirit', type: 'implicit' }]);
    expect(c.match({ text: '+30 to Spirit', section: 'explicit', values: [30] })?.id).toBe('implicit.stat_1');
  });
  it('lê mods mesmo sem seção "Item Level" no texto', () => {
    const g = gear(`Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring\n--------\n+73 to maximum Life\n+22% to Fire Resistance\n`);
    expect(g.mods.map((m) => m.text)).toEqual(['+73 to maximum Life', '+22% to Fire Resistance']);
    const r = buildTradeQuery(g, catalog);
    expect(r.ok).toBe(true);
  });
  it('lê mods quando o Item Level vem depois (ordem diferente)', () => {
    const g = gear(`Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring\n--------\n+73 to maximum Life\n--------\nItem Level: 80\n`);
    expect(g.mods).toHaveLength(1);
    expect(g.itemLevel).toBe(80);
  });
});

describe('GearPricer: catálogo inválido e diagnóstico', () => {
  const ninjaFetch = async (url: string) =>
    JSON.parse(readFileSync(`tests/fixtures/ninja/exchange-${new URL(url).searchParams.get('type')}.json`, 'utf8'));
  const mkTrade = (statsJson: unknown) => {
    const { http } = fakeHttp();
    const wrapped: Http = async (req) => (req.url.endsWith('/data/stats') ? { status: 200, headers: {}, json: statsJson } : http(req));
    return new TradeClient({ http: wrapped, league: 'L', limiter: new RateLimiter(async () => {}, Date.now, 0) });
  };
  const ninja = () => new NinjaPrices({ league: 'L', ttlMs: 1e6, fetchJson: ninjaFetch });

  it('catálogo vazio vira erro explícito e não é gravado em disco', async () => {
    const store = { v: null as any, read() { return this.v; }, write(x: any) { this.v = x; } };
    const view = await new GearPricer(mkTrade({ result: [] }), ninja(), store).price(gear(f.rareRing));
    expect(view.kind).toBe('error');
    expect(view.footer).toContain('catálogo');
    expect(store.v).toBeNull();
  });
  it('ignora cache em disco vazio e baixa o catálogo de novo', async () => {
    const store = { read: () => ({ fetchedAt: Date.now(), raw: { result: [] } }), write: () => {} };
    const view = await new GearPricer(mkTrade(jf('stats')), ninja(), store).price(gear(f.rareRing));
    expect(view.kind).toBe('price');
  });
  it('quando nada casa, o erro informa linhas lidas e tamanho do catálogo, e o debug recebe os detalhes', async () => {
    const debug: any[] = [];
    const g = { ...gear(f.rareRing), mods: [{ text: 'algo desconhecido', section: 'explicit' as const, values: [] }] };
    const view = await new GearPricer(mkTrade(jf('stats')), ninja(), undefined, Date.now, (d) => debug.push(d)).price(g);
    expect(view.footer).toMatch(/1 linhas lidas, catálogo com \d+ stats/);
    expect(debug[0]).toMatchObject({ used: [], skipped: ['algo desconhecido'] });
  });
});

describe('níveis no overlay', () => {
  const ninjaFetch = async (url: string) =>
    JSON.parse(readFileSync(`tests/fixtures/ninja/exchange-${new URL(url).searchParams.get('type')}.json`, 'utf8'));
  const setup = (searchJson: unknown) => {
    const { http } = fakeHttp();
    const wrapped: Http = async (req) => (req.url.includes('/search/') ? { status: 200, headers: {}, json: searchJson } : http(req));
    const trade = new TradeClient({ http: wrapped, league: 'L', limiter: new RateLimiter(async () => {}, Date.now, 0) });
    return new GearPricer(trade, new NinjaPrices({ league: 'L', ttlMs: 1e6, fetchJson: ninjaFetch }));
  };
  it('sem anúncios: mostra o nível e orienta a apertar de novo', async () => {
    const view = await setup({ id: '', total: 0, result: [] }).price(gear(f.rareRing), 0);
    expect(view.kind).toBe('error');
    expect(view.footer).toMatch(/Nenhum anúncio — nível 1\/5 · Parecido/);
    expect(view.footer).toContain('Aperte o atalho de novo para relaxar a busca');
  });
  it('estimativa: marcada como baixa; sem anúncios nem aí, diz que não há estimativa', async () => {
    const view = await setup(jf('search')).price(gear(f.rareRing), 4);
    expect(view.kind).toBe('price');
    expect(view.footer).toContain('nível 5/5 · Estimativa');
    expect(view.footer).toContain('voltar ao nível mais exato');
    expect(view.rows.find((r) => r.label === 'Confiança')!.value).toBe('Baixa · estimativa');
    const none = await setup({ id: '', total: 0, result: [] }).price(gear(f.rareRing), 4);
    expect(none.footer).toContain('Sem estimativa');
  });
});
