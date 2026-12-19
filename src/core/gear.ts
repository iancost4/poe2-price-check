/** Parser de itens equipáveis raros/mágicos/normais (v2) para busca no trade oficial. */

export type ModSection = 'explicit' | 'implicit' | 'rune' | 'enchant' | 'desecrated' | 'fractured' | 'crafted';

/** Seções cujos mods contam como "stats do item" na busca de itens parecidos. */
/** Mods crafted ficam de fora: são escolha de quem criou o item, não valorizam a busca. */
export const SEARCHABLE_SECTIONS: ModSection[] = ['explicit', 'desecrated', 'fractured'];

export interface ParsedMod {
  /** Linha original sem o sufixo "(implicit)" etc. */
  text: string;
  section: ModSection;
  /** Números da linha na ordem em que aparecem (ex.: "+23 to maximum Life" -> [23]). */
  values: number[];
  /** Tier do mod (1 = melhor), lido do cabeçalho "(Tier: N)" do texto detalhado. */
  tier?: number;
}

export interface ParsedGear {
  rarity: 'Rare' | 'Magic' | 'Normal';
  itemClass: string;
  /** Nome gerado (raros) ou nome completo com afixos (mágicos). */
  name: string;
  /** Só raros/normais trazem o tipo-base em linha própria. */
  baseType?: string;
  itemLevel?: number;
  /** Tier (só Waystones): linha "Waystone Tier: N". */
  tier?: number;
  corrupted: boolean;
  mods: ParsedMod[];
}

export type GearParseResult =
  | { ok: true; gear: ParsedGear }
  | { ok: false; reason: 'not-gear'; message: string };

const SEP = /^-{4,}$/;
const SUFFIX = /\s*\((implicit|rune|enchant|desecrated|fractured|crafted)\)\s*$/i;
const HEADER = /^\{.*\}$/;

function headerSection(h: string): ModSection {
  if (/implicit/i.test(h)) return 'implicit';
  if (/desecrated/i.test(h)) return 'desecrated';
  if (/fractured/i.test(h)) return 'fractured';
  if (/crafted/i.test(h)) return 'crafted';
  return 'explicit';
}

const IGNORE = /^(Corrupted|Unidentified|Mirrored|Split|Synthesised|Fractured Item)$/i;

function sections(text: string): string[][] {
  const out: string[][] = [[]];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (SEP.test(l)) out.push([]);
    else if (l) out[out.length - 1].push(l);
  }
  return out.filter((s) => s.length);
}

export function extractNumbers(line: string): number[] {
  // Faixas "(10-20)" em mods ainda não rolados contam como seus dois extremos, ignoradas aqui.
  return [...line.replace(/\(\d+(\.\d+)?-\d+(\.\d+)?\)/g, '').matchAll(/\d+(?:\.\d+)?/g)].map((m) => parseFloat(m[0]));
}

export function parseGear(text: string): GearParseResult {
  const secs = sections(text ?? '');
  const head = secs[0] ?? [];
  const itemClass = head.find((l) => l.startsWith('Item Class:'))?.slice(11).trim();
  const rarity = head.find((l) => l.startsWith('Rarity:'))?.slice(7).trim();
  if (!itemClass || (rarity !== 'Rare' && rarity !== 'Magic' && rarity !== 'Normal')) {
    return { ok: false, reason: 'not-gear', message: 'Não é um item raro, mágico ou normal.' };
  }
  const nameLines = head.slice(head.findIndex((l) => l.startsWith('Rarity:')) + 1);
  if (!nameLines.length) return { ok: false, reason: 'not-gear', message: 'Item sem nome.' };

  const ilvlIdx = secs.findIndex((s) => s.some((l) => l.startsWith('Item Level:')));
  const itemLevel = ilvlIdx >= 0 ? parseInt(secs[ilvlIdx].find((l) => l.startsWith('Item Level:'))!.slice(11), 10) : undefined;
  const tierLine = secs.flat().find((l) => /^(Waystone )?Tier:/i.test(l));
  const tier = tierLine ? parseInt(tierLine.split(':')[1], 10) : undefined;
  // Qualquer linha sem ':' depois do cabeçalho é candidata a mod; as que não casarem com o
  // catálogo do trade (flavour, instruções...) são simplesmente ignoradas na busca.
  const modSecs = secs.slice(1);
  const mods: ParsedMod[] = [];
  for (const s of modSecs) {
    // O texto detalhado traz um cabeçalho antes de cada mod:
    //   { Prefix Modifier "Hale" (Tier: 2) — Life }   /   { Desecrated Suffix Modifier ... }
    //   { Implicit Modifier — Attribute }
    let headerKind: ModSection | undefined;
    let headerTier: number | undefined;
    for (const line of s) {
      if (HEADER.test(line)) {
        headerKind = headerSection(line);
        const t = /\(Tier:\s*(\d+)\)/i.exec(line);
        headerTier = t ? parseInt(t[1], 10) : undefined;
        continue;
      }
      if (IGNORE.test(line) || line.includes(':') || line.startsWith('Note')) continue;
      const m = SUFFIX.exec(line);
      const kind = m?.[1].toLowerCase();
      const section: ModSection =
        kind === 'implicit' ? 'implicit'
        : kind === 'rune' ? 'rune'
        : kind === 'enchant' ? 'enchant'
        : kind === 'desecrated' || kind === 'fractured' || kind === 'crafted' ? kind
        : headerKind ?? 'explicit';
      const clean = line.replace(SUFFIX, '').trim();
      mods.push({ text: clean, section, values: extractNumbers(clean), tier: headerTier });
    }
  }
  return {
    ok: true,
    gear: {
      rarity,
      itemClass,
      name: nameLines[0],
      baseType: nameLines.length > 1 ? nameLines[1] : undefined,
      itemLevel: Number.isFinite(itemLevel) ? itemLevel : undefined,
      tier: Number.isFinite(tier) ? tier : undefined,
      corrupted: secs.some((s) => s.includes('Corrupted')),
      mods,
    },
  };
}
