import type { ParsedMod } from './gear';

/** Mods que quase não mexem no preço: ficam de fora da busca de "parecidos". */
const WEAK: RegExp[] = [
  /to (Strength|Dexterity|Intelligence)\b/i,
  /to all Attributes/i,
  /Accuracy Rating/i,
  /Regeneration/i,
  /\bon you\b/i,
  /Stun Threshold/i,
  /Light Radius/i,
  /Rarity of Items/i,
  /Attribute Requirements/i,
  /Flask|Charm/i,
];

/** Mods que definem o valor de um item. */
const STRONG: RegExp[] = [
  /to maximum (Life|Energy Shield)/i,
  /increased Energy Shield$/i,
  /% to .*Resistances?\b/i,
  /Movement Speed/i,
  /to Spirit/i,
  /to Level of all/i,
  /Spell Damage/i,
  /Damage as Extra/i,
  /Attack Speed/i, // Cast Speed pesa menos (peso normal)
  /Critical (Damage Bonus|Hit Chance)/i,
  /additional Projectiles/i,
  /(increased|more) (Physical |Elemental )?Damage/i,
];

/** 0 = fraco (ignorado), 1 = normal, 3 = principal. */
export function modWeight(mod: Pick<ParsedMod, 'text'>): 0 | 1 | 3 {
  if (WEAK.some((r) => r.test(mod.text))) return 0;
  if (STRONG.some((r) => r.test(mod.text))) return 3;
  return 1;
}

/** Ordena do mais importante ao menos: peso desc, depois tier asc (1 é o melhor). */
export function byImportance<T extends Pick<ParsedMod, 'text' | 'tier'>>(mods: T[]): T[] {
  return [...mods].sort(
    (a, b) => modWeight(b) - modWeight(a) || (a.tier ?? 99) - (b.tier ?? 99),
  );
}
