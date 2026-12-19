import { describe, expect, it } from 'vitest';
import { parseGear } from '../src/core/gear';
import { buildTradeQuery } from '../src/core/trade-query';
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

  it('amuleto: todos os explícitos casam e o implícito fica de fora', () => {
    const cat = catalogFor([
      ['implicit', '+# to Intelligence'],
      ['explicit', '+# to Accuracy Rating'], ['explicit', '+# to maximum Life'], ['explicit', '#% increased Evasion Rating'],
      ['explicit', '#% increased Critical Hit Chance'], ['explicit', '+# to Level of all Spell Skills'],
      ['explicit', '# Life Regeneration per second'],
    ]);
    const res = buildTradeQuery(gear(r.amulet), cat);
    if (!res.ok) throw new Error(res.message);
    expect(res.query.used).toHaveLength(6);
    expect(res.query.skipped).toEqual([]);
    const group = (res.query.body as any).query.stats[0];
    expect(group.value.min).toBe(4); // ceil(6 * 0.6)
    expect(group.filters.find((f: any) => f.id === 'explicit.stat_2').value.min).toBe(102); // floor(114 * 0.9)
    expect(group.filters.find((f: any) => f.id === 'explicit.stat_6').value.min).toBe(0.9); // 1.1 * 0.9 -> 0.9
    expect((res.query.body as any).query.type).toBe('Lapis Amulet');
  });

  it('botas corrompidas: filtro corrupted=true; mods fractured/desecrated entram, "reduced" casa', () => {
    const cat = catalogFor([
      ['explicit', '#% increased Movement Speed'], ['desecrated', '+# to maximum Energy Shield'], ['explicit', '+# to maximum Life'],
      ['fractured', '#% reduced Chill Duration on you'], ['explicit', '+#% to Cold Resistance'], ['explicit', '+#% to Fire Resistance'],
    ]);
    const res = buildTradeQuery(gear(r.boots), cat);
    if (!res.ok) throw new Error(res.message);
    expect(res.query.used).toHaveLength(6);
    expect((res.query.body as any).query.filters.misc_filters.filters.corrupted.option).toBe('true');
    const ids = (res.query.body as any).query.stats[0].filters.map((f: any) => f.id);
    expect(ids).toContain('desecrated.stat_1');
    expect(ids).toContain('fractured.stat_3');
  });

  it('mod com número constante no texto do trade usa só o valor variável', () => {
    expect(variableValues([25, 2], '#% chance for Spell Skills to fire 2 additional Projectiles')).toEqual([25]);
    expect(variableValues([5, 9], 'Adds # to # Physical Damage')).toEqual([5, 9]);
    const cat = catalogFor([['desecrated', '#% chance for Spell Skills to fire 2 additional Projectiles']]);
    const res = buildTradeQuery(gear(r.staff), cat);
    if (!res.ok) throw new Error(res.message);
    expect((res.query.body as any).query.stats[0].filters[0]).toMatchObject({ id: 'desecrated.stat_0', value: { min: 22 } }); // floor(25 * 0.9)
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
    expect(res.query.used).toHaveLength(6); // a runa não entra
  });
});
