import { describe, expect, it } from 'vitest';
import { parseGear } from '../src/core/gear';
import { buildTradeQuery, confidenceFor, LEVELS } from '../src/core/trade-query';
import { modWeight } from '../src/core/trade-weights';
import { StatCatalog, variableValues, type StatEntry } from '../src/core/trade-stats';
import * as r from './fixtures/real-items';

const gear = (t: string) => {
  const x = parseGear(t);
  if (!x.ok) throw new Error('parse');
  return x.gear;
};
const texts = (t: string, section?: string) => gear(t).mods.filter((m) => !section || m.section === section).map((m) => m.text);

/**
 * Catálogo sintético: texto de stat do trade escrito como o trade escreve ("#" no lugar do valor).
 * Os textos vêm dos itens reais, então isto valida o parser/normalização, não os ids do trade.
 */
function catalogFor(lines: [string, string][]): StatCatalog {
  const entries: StatEntry[] = lines.map(([type, text], i) => ({ id: `${type}.stat_${i}`, text, type }));
  return new StatCatalog(entries);
}

describe('itens reais (formato detalhado do Ctrl+C)', () => {
  it('cajado: seções por cabeçalho, runas à parte, faixa e valor lidos', () => {
    const g = gear(r.staff);
    expect(g).toMatchObject({ rarity: 'Rare', itemClass: 'Staves', name: 'Eagle Spire', baseType: 'Chiming Staff', itemLevel: 80 });
    expect(texts(r.staff, 'rune')).toEqual(['Can have 1 additional Crafted Modifier', '50% increased Spell Damage']);
    // a linha "43(39-47)% increased Cast Speed" é a 2ª linha do mesmo mod crafted "of the Stars"
    expect(texts(r.staff, 'crafted')).toEqual([
      '75(67-76)% more Spell Damage',
      'Gain 11(11-16)% of Elemental Damage as Extra Cold Damage',
      '43(39-47)% increased Cast Speed',
    ]);
    expect(texts(r.staff, 'fractured')).toEqual(['+27(25-27) to Intelligence']);
    expect(texts(r.staff, 'desecrated')).toEqual(['25(25-35)% chance for Spell Skills to fire 2 additional Projectiles']);
    // sem a linha "Grants Skill: ..." e sem os cabeçalhos { ... }
    expect(g.mods.some((m) => m.text.includes('Grants Skill') || m.text.startsWith('{'))).toBe(false);
    expect(g.mods.find((m) => m.text.includes('Lightning Damage'))!.values).toEqual([60]);
  });

  it('armadura, botas e amuleto: marca corrompido e implícito, ignora "Fractured Item"', () => {
    expect(gear(r.boots).corrupted).toBe(true);
    expect(gear(r.bodyArmour).corrupted).toBe(false);
    expect(texts(r.amulet, 'implicit')).toEqual(['+14(10-15) to Intelligence']);
    expect(gear(r.bodyArmour).mods.some((m) => /Fractured Item/.test(m.text))).toBe(false);
    expect(gear(r.amulet).mods.find((m) => m.text.includes('Regeneration'))!.values).toEqual([1.1]);
  });

  it('amuleto: fracos (accuracy, regen, atributos) e implícito ficam de fora', () => {
    const cat = catalogFor([
      ['implicit', '+# to Intelligence'],
      ['explicit', '+# to Accuracy Rating'], ['explicit', '+# to maximum Life'], ['explicit', '#% increased Evasion Rating'],
      ['explicit', '#% increased Critical Hit Chance'], ['explicit', '+# to Level of all Spell Skills'],
      ['explicit', '# Life Regeneration per second'],
    ]);
    const res = buildTradeQuery(gear(r.amulet), cat);
    if (!res.ok) throw new Error(res.message);
    // ordem de importância: peso (principais primeiro) e depois tier (1 é o melhor)
    expect(res.query.used).toEqual([
      '+3 to Level of all Spell Skills',
      '+114(100-119) to maximum Life',
      '23(20-24)% increased Critical Hit Chance',
      '43(39-44)% increased Evasion Rating',
    ]);
    expect(res.query.skipped).toEqual(expect.arrayContaining(['+379(347-450) to Accuracy Rating', '1.1(1-2) Life Regeneration per second']));
    const group = (res.query.body as any).query.stats[0];
    expect(group.value.min).toBe(3); // ceil(4 * 0.6)
    expect(group.filters.find((f: any) => f.id === 'explicit.stat_2').value.min).toBe(96); // floor(114 * 0.85)
    expect((res.query.body as any).query.type).toBe('Lapis Amulet');
  });

  it('botas corrompidas: filtro corrupted=true; desecrated entra, mod fraco fica de fora', () => {
    const cat = catalogFor([
      ['explicit', '#% increased Movement Speed'], ['desecrated', '+# to maximum Energy Shield'], ['explicit', '+# to maximum Life'],
      ['fractured', '#% reduced Chill Duration on you'], ['explicit', '+#% to Cold Resistance'], ['explicit', '+#% to Fire Resistance'],
    ]);
    const res = buildTradeQuery(gear(r.boots), cat);
    if (!res.ok) throw new Error(res.message);
    expect(res.query.used).toHaveLength(5); // "reduced Chill Duration on you" é fraco
    expect(res.query.skipped).toContain('58(56-60)% reduced Chill Duration on you');
    expect((res.query.body as any).query.filters.misc_filters.filters.corrupted.option).toBe('true');
    const ids = (res.query.body as any).query.stats[0].filters.map((f: any) => f.id);
    expect(ids).toContain('desecrated.stat_1');
  });

  it('mod com número constante no texto do trade usa só o valor variável', () => {
    expect(variableValues([25, 2], '#% chance for Spell Skills to fire 2 additional Projectiles')).toEqual([25]);
    expect(variableValues([5, 9], 'Adds # to # Physical Damage')).toEqual([5, 9]);
    const cat = catalogFor([['desecrated', '#% chance for Spell Skills to fire 2 additional Projectiles']]);
    const res = buildTradeQuery(gear(r.staff), cat);
    if (!res.ok) throw new Error(res.message);
    expect((res.query.body as any).query.stats[0].filters[0]).toMatchObject({ id: 'desecrated.stat_0', value: { min: 21 } }); // floor(25 * 0.85)
    expect((res.query.body as any).query.type).toBe('Chiming Staff');
  });

  it('corpo de armadura: runa e mods de tipos diferentes casam com ids distintos', () => {
    const cat = catalogFor([
      ['explicit', '+# to maximum Energy Shield'], ['desecrated', '+# to Spirit'], ['crafted', '#% increased Energy Shield'],
      ['fractured', '+#% to Lightning Resistance'], ['fractured', '#% increased Energy Shield Recharge Rate'], ['explicit', '+#% to Cold Resistance'],
      ['rune', '#% increased Armour, Evasion and Energy Shield'],
    ]);
    const res = buildTradeQuery(gear(r.bodyArmour), cat);
    if (!res.ok) throw new Error(res.message);
    expect(res.query.used).toHaveLength(5); // runa e mod crafted não entram
    expect(res.query.used).not.toContain('77(68-79)% increased Energy Shield');
  });
});

describe('níveis de relaxamento da busca', () => {
  // Catálogo sintético com todos os mods do cajado real.
  const cat = catalogFor([
    ['explicit', '+# to Level of all Lightning Spell Skills'], ['explicit', 'Gain #% of Damage as Extra Lightning Damage'],
    ['crafted', '#% more Spell Damage'], ['fractured', '+# to Intelligence'],
    ['desecrated', '#% chance for Spell Skills to fire 2 additional Projectiles'],
    ['crafted', 'Gain #% of Elemental Damage as Extra Cold Damage'], ['explicit', '#% increased Cast Speed'],
  ]);
  const build = (level: number) => {
    const res = buildTradeQuery(gear(r.staff), cat, level);
    if (!res.ok) throw new Error(res.message);
    return res.query;
  };
  const group = (q: ReturnType<typeof build>) => (q.body as any).query.stats[0];

  it('cajado do Ian: só os 3 mods que importam; crafted, Intelligence e cast speed ficam de fora', () => {
    const q = build(0);
    expect(q.levelName).toBe('Parecido');
    expect(q.used).toEqual([
      '+5 to Level of all Lightning Spell Skills',
      'Gain 60(55-60)% of Damage as Extra Lightning Damage',
      '25(25-35)% chance for Spell Skills to fire 2 additional Projectiles',
    ]);
    expect(q.skipped).toEqual(['+27(25-27) to Intelligence']); // fraco
    // mods crafted (inclusive o Cast Speed do mesmo bloco) nunca entram
    expect(q.used.some((t) => /Spell Damage|Cold Damage|Cast Speed/.test(t))).toBe(false);
    expect(group(q).value.min).toBe(2); // ceil(3 * 0.6)
    expect(group(q).filters.find((f: any) => f.id === 'explicit.stat_0')).toMatchObject({ value: { min: 4 } }); // floor(5 * 0.85)
  });

  it('cast speed pesa menos que os mods principais e crafted nunca entra', () => {
    expect(modWeight({ text: '43(39-47)% increased Cast Speed' })).toBe(1);
    expect(modWeight({ text: '35% increased Attack Speed' })).toBe(3);
  });

  it('níveis seguintes ficam cada vez mais folgados', () => {
    expect(LEVELS).toHaveLength(6);
    const lv = [0, 1, 2, 3, 4, 5].map(build);
    const mins = lv.slice(0, 4).map((q) => group(q).filters.find((f: any) => f.id === 'explicit.stat_1').value?.min);
    expect(mins).toEqual([51, 45, 42, 36]); // 60 * (0.85, 0.75, 0.7, 0.6)
    expect(lv.map((q) => q.level)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(lv.map((q) => q.confidence)).toEqual(['alta', 'média', 'média', 'baixa', 'baixa', 'baixa']);
  });

  it('último nível é a estimativa: base + 1 melhor mod', () => {
    const q = build(4);
    expect(q.used).toEqual(['+5 to Level of all Lightning Spell Skills']);
    expect(q.levelName).toMatch(/^Estimativa/);
    expect(q.levelDetail).toMatch(/≥1 de 1 mods/);
    expect((q.body as any).query.type).toBe('Chiming Staff');
  });

  it('último nível é o piso: só o tipo-base, sem filtro de mods', () => {
    const q = build(5);
    expect(q.used).toEqual([]);
    expect((q.body as any).query.stats).toEqual([]);
    expect((q.body as any).query.type).toBe('Chiming Staff');
    expect(q.levelDetail).toBe('sem filtro de mods');
    expect(q.note).toMatch(/piso/);
  });

  it('o nível "principais" só usa mods de peso 3', () => {
    expect(build(2).used.every((t) => modWeight({ text: t }) === 3)).toBe(true);
  });

  it('confiança cai um passo quando há menos de 3 anúncios', () => {
    expect(confidenceFor(0, 10)).toBe('alta');
    expect(confidenceFor(0, 2)).toBe('média');
    expect(confidenceFor(1, 1)).toBe('baixa');
    expect(confidenceFor(3, 20)).toBe('baixa');
  });
});

describe('pesos de mods', () => {
  it('classifica fraco, normal e principal', () => {
    expect(modWeight({ text: '+379(347-450) to Accuracy Rating' })).toBe(0);
    expect(modWeight({ text: '+27(25-27) to Intelligence' })).toBe(0);
    expect(modWeight({ text: '1.1(1-2) Life Regeneration per second' })).toBe(0);
    expect(modWeight({ text: '+114(100-119) to maximum Life' })).toBe(3);
    expect(modWeight({ text: '35% increased Movement Speed' })).toBe(3);
    expect(modWeight({ text: '43(39-44)% increased Evasion Rating' })).toBe(1);
  });
});
