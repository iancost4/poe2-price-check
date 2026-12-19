import type { CurrencyHint, ParseResult, ParsedItem } from './types';

const SEPARATOR = /^-{4,}$/;

/** Divide o texto do item em seções separadas por "--------". */
function splitSections(text: string): string[][] {
  const sections: string[][] = [[]];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (SEPARATOR.test(line)) {
      sections.push([]);
    } else if (line !== '') {
      sections[sections.length - 1].push(line);
    }
  }
  return sections.filter((s) => s.length > 0);
}

function field(lines: string[], key: string): string | undefined {
  const prefix = `${key}:`;
  const line = lines.find((l) => l.startsWith(prefix));
  return line?.slice(prefix.length).trim();
}

function parseInteger(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /^[\d.,\s]+/.exec(value);
  if (!m) return undefined;
  const n = parseInt(m[0].replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : undefined;
}

/** "Stack Size: 1,234/5,000" -> 1234 */
function parseStack(sections: string[][]): number {
  for (const s of sections) {
    const v = field(s, 'Stack Size');
    if (v) return parseInteger(v.split('/')[0]) ?? 1;
  }
  return 1;
}

export function currencyHint(name: string, itemClass: string): CurrencyHint {
  const cls = itemClass.toLowerCase();
  if (/\brune\b/i.test(name) || /\bRune$/.test(name)) return 'rune';
  if (/soul core/i.test(name)) return 'soul-core';
  if (/^omen of/i.test(name)) return 'omen';
  if (/essence/i.test(name)) return 'essence';
  if (/talisman/i.test(name)) return 'talisman';
  if (/^uncut /i.test(name)) return 'uncut-gem';
  if (cls.includes('fragment') || /splinter|breachstone|tablet|key$/i.test(name)) return 'fragment';
  if (cls.includes('currency')) return 'currency';
  return 'other';
}

/**
 * Interpreta o texto copiado com Ctrl+C sobre um item do Path of Exile 2.
 * Suporta: currency (e afins: runas, soul cores, omens, essences...), únicos e gemas.
 * Raros e itens mágicos/normais estão fora do escopo da v1.
 */
export function parseItem(text: string): ParseResult {
  if (!text || !text.trim()) {
    return { ok: false, reason: 'empty', message: 'Clipboard vazio.' };
  }
  const sections = splitSections(text);
  const header = sections[0] ?? [];
  const itemClass = field(header, 'Item Class');
  const rarity = field(header, 'Rarity');
  if (!itemClass || !rarity) {
    return { ok: false, reason: 'not-an-item', message: 'O texto copiado não parece ser um item do PoE2.' };
  }

  // Linhas depois de "Rarity:" no cabeçalho: nome (e tipo-base para únicos/raros).
  const rarityIdx = header.findIndex((l) => l.startsWith('Rarity:'));
  const nameLines = header.slice(rarityIdx + 1);
  const rest = sections.slice(1);
  const corrupted = sections.some((s) => s.includes('Corrupted'));
  const itemLevel = rest.map((s) => parseInteger(field(s, 'Item Level'))).find((v) => v !== undefined);

  const base = { itemClass, rarity, corrupted, itemLevel } as const;

  switch (rarity) {
    case 'Currency': {
      const name = nameLines[0];
      if (!name) return { ok: false, reason: 'not-an-item', message: 'Item sem nome.' };
      const item: ParsedItem = {
        ...base,
        kind: 'currency',
        name,
        hint: currencyHint(name, itemClass),
        stackSize: parseStack(rest),
      };
      return { ok: true, item };
    }
    case 'Unique': {
      if (nameLines.length < 2) {
        return {
          ok: false,
          reason: 'unidentified',
          message: 'Único não identificado: identifique o item para ver o preço.',
        };
      }
      const item: ParsedItem = {
        ...base,
        kind: 'unique',
        name: nameLines[0],
        baseType: nameLines[1],
        hint: 'other',
        stackSize: 1,
      };
      return { ok: true, item };
    }
    case 'Gem': {
      const name = nameLines[0];
      if (!name) return { ok: false, reason: 'not-an-item', message: 'Gema sem nome.' };
      const gemLevel = rest.map((s) => parseInteger(field(s, 'Level'))).find((v) => v !== undefined);
      const item: ParsedItem = {
        ...base,
        kind: 'gem',
        name,
        hint: 'other',
        stackSize: 1,
        gemLevel,
      };
      return { ok: true, item };
    }
    case 'Rare':
      return { ok: false, reason: 'rare', message: 'Itens raros não são suportados na v1.' };
    default:
      return {
        ok: false,
        reason: 'unsupported',
        message: `Raridade "${rarity}" não é suportada na v1.`,
      };
  }
}
