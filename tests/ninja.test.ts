import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { NinjaPrices, datasetUrl, type DatasetType } from '../src/core/ninja';
import { parseItem } from '../src/core/parser';
import type { ParsedItem } from '../src/core/types';
import * as f from './fixtures/items';

const LEAGUE = 'Conquerors of Wraeclast';
const fixture = (n: string) => JSON.parse(readFileSync(`tests/fixtures/ninja/${n}.json`, 'utf8'));
const EMPTY = { core: { items: [], rates: {} }, lines: [], items: [] };

/** fetch falso: serve as amostras gravadas; datasets sem amostra vêm vazios. */
function makeFetch(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const type = new URL(url).searchParams.get('type')!;
    const kind = url.includes('/stash/') ? 'stash' : 'exchange';
    if (type in overrides) return overrides[type];
    try {
      return fixture(`${kind}-${type}`);
    } catch {
      return EMPTY;
    }
  });
  return { fn, calls };
}

function item(text: string): ParsedItem {
  const r = parseItem(text);
  if (!r.ok) throw new Error(r.reason);
  return r.item;
}

function make(opts: { now?: () => number; fetchJson?: (u: string) => Promise<unknown> } = {}) {
  const { fn, calls } = makeFetch();
  const prices = new NinjaPrices({ league: LEAGUE, ttlMs: 15 * 60_000, fetchJson: opts.fetchJson ?? fn, now: opts.now });
  return { prices, calls, fn };
}

describe('datasetUrl', () => {
  it('usa o endpoint exchange para currency e stash para únicos, com a liga codificada', () => {
    expect(datasetUrl(LEAGUE, 'Currency')).toBe(
      'https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Conquerors%20of%20Wraeclast&type=Currency',
    );
    expect(datasetUrl(LEAGUE, 'UniqueArmours')).toContain('/stash/current/item/overview?');
  });
});

describe('NinjaPrices.lookup', () => {
  it('converte o preço de currency de Divine para Exalted/Chaos usando as taxas', async () => {
    const { prices } = make();
    const r = await prices.lookup(item(f.exaltedOrb));
    expect(r.found).toBe(true);
    if (!r.found) return;
    expect(r.quote.divine).toBeCloseTo(0.00373, 5);
    expect(r.quote.exalted).toBeCloseTo(0.00373 * 268.1, 4);
    expect(r.quote.chaos).toBeCloseTo(0.00373 * 19.32, 4);
    expect(r.quote.category).toBe('Currency');
  });

  it('acha runas e soul cores no dataset da dica, sem consultar todos', async () => {
    const { prices, calls } = make();
    const rune = await prices.lookup(item(f.ironRune.replace('Iron Rune', 'Adept Rune')));
    expect(rune.found && rune.quote.category).toBe('Runes');
    expect(calls).toHaveLength(1);
    const core = await prices.lookup(item(f.soulCore));
    expect(core.found && core.quote.category).toBe('SoulCores');
  });

  it('escolhe a variante do único pelo tipo-base', async () => {
    const { prices } = make();
    const base = (b: string) => ({ ...item(f.uniqueIdentified), name: 'Temporalis', baseType: b, itemClass: 'Body Armours' });
    const a = await prices.lookup(base('Silk Robe'));
    const b = await prices.lookup(base('Runemastered Silk Robe'));
    expect(a.found && a.quote.divine).toBe(1440);
    expect(b.found && b.quote.divine).toBe(1350);
    expect(a.found && a.quote.listings).toBe(14);
  });

  it('procura únicos em outros datasets quando a classe do item não ajuda', async () => {
    const { prices } = make();
    const r = await prices.lookup({ ...item(f.uniqueIdentified), name: 'Mageblood', baseType: 'Heavy Belt', itemClass: 'Algo Novo' });
    expect(r.found && r.quote.category).toBe('UniqueAccessories');
  });

  it('informa "não listado" para item desconhecido e para gemas comuns', async () => {
    const { prices } = make();
    const unk = await prices.lookup({ ...item(f.exaltedOrb), name: 'Orb Inexistente' });
    expect(unk).toMatchObject({ found: false, reason: 'not-listed' });
    const gem = await prices.lookup(item(f.skillGem));
    expect(gem).toMatchObject({ found: false, reason: 'not-listed' });
    expect(!gem.found && gem.message).toMatch(/gemas/i);
  });

  it('usa cache dentro do TTL e baixa de novo depois dele', async () => {
    let t = 1_000_000;
    const { prices, calls } = make({ now: () => t });
    await prices.lookup(item(f.exaltedOrb));
    await prices.lookup(item(f.exaltedOrb));
    expect(calls).toHaveLength(1);
    t += 16 * 60_000;
    await prices.lookup(item(f.exaltedOrb));
    expect(calls).toHaveLength(2);
  });

  it('junta requisições simultâneas ao mesmo dataset', async () => {
    const { prices, calls } = make();
    await Promise.all([prices.lookup(item(f.exaltedOrb)), prices.lookup(item(f.divineOrbBig))]);
    expect(calls).toHaveLength(1);
  });

  it('serve o cache vencido (stale) quando a rede falha', async () => {
    let t = 1_000_000;
    const good = makeFetch();
    let fail = false;
    const fetchJson = async (u: string) => {
      if (fail) throw new Error('offline');
      return good.fn(u);
    };
    const { prices } = make({ now: () => t, fetchJson });
    await prices.lookup(item(f.exaltedOrb));
    t += 60 * 60_000;
    fail = true;
    const r = await prices.lookup(item(f.exaltedOrb));
    expect(r.found && r.quote.stale).toBe(true);
  });

  it('retorna erro de rede quando não há cache nem conexão', async () => {
    const { prices } = make({ fetchJson: async () => { throw new Error('offline'); } });
    expect(await prices.lookup(item(f.exaltedOrb))).toMatchObject({ found: false, reason: 'network' });
  });

  it('persiste e recarrega do disco', async () => {
    const store = new Map<string, any>();
    const disk = { read: (k: string) => store.get(k) ?? null, write: (k: string, v: any) => void store.set(k, v) };
    const f1 = makeFetch();
    await new NinjaPrices({ league: LEAGUE, ttlMs: 60_000, fetchJson: f1.fn, disk }).lookup(item(f.exaltedOrb));
    const f2 = makeFetch();
    const r = await new NinjaPrices({ league: LEAGUE, ttlMs: 60_000, fetchJson: f2.fn, disk }).lookup(item(f.exaltedOrb));
    expect(r.found).toBe(true);
    expect(f2.calls).toHaveLength(0);
  });
});
