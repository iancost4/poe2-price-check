import type { LookupResult, OverlayView, ParsedItem, PriceQuote } from './types';

export function fmt(n: number): string {
  if (n >= 100) return Math.round(n).toLocaleString('pt-BR');
  if (n >= 10) return n.toFixed(1).replace('.', ',');
  if (n >= 1) return n.toFixed(2).replace('.', ',');
  return n.toPrecision(2).replace('.', ',');
}

function ageText(fetchedAt: number, now: number): string {
  const min = Math.max(0, Math.round((now - fetchedAt) / 60000));
  return min < 1 ? 'agora há pouco' : `há ${min} min`;
}

export function buildView(item: ParsedItem, result: LookupResult, now = Date.now()): OverlayView {
  if (!result.found) {
    return {
      kind: 'error',
      title: item.name,
      subtitle: 'Sem preço',
      rows: [],
      footer: result.message,
    };
  }
  const q = result.quote;
  const mult = item.stackSize > 1 ? item.stackSize : 1;
  const subtitle =
    mult > 1 ? `Pilha de ${mult.toLocaleString('pt-BR')}` : item.baseType ?? q.category;

  const rows: OverlayView['rows'] = [];
  const add = (label: string, unitValue: number | undefined, main = false) => {
    if (unitValue === undefined) return;
    if (mult > 1) {
      rows.push({ label: `${label} (total)`, value: fmt(unitValue * mult), main });
      rows.push({ label: `${label} (un.)`, value: fmt(unitValue) });
    } else {
      rows.push({ label, value: fmt(unitValue), main });
    }
  };
  // Mostra primeiro a moeda em que o preço é mais legível.
  const bigUnit = q.divine !== undefined && q.divine >= 1;
  if (bigUnit) {
    add('Divine', q.divine, true);
    add('Exalted', q.exalted);
  } else {
    add('Exalted', q.exalted, true);
    add('Divine', q.divine);
  }
  if (q.chaos !== undefined && q.exalted === undefined) add('Chaos', q.chaos, true);
  if (q.listings !== undefined) rows.push({ label: 'Anúncios', value: fmt(q.listings) });
  else if (q.volume !== undefined) rows.push({ label: 'Volume (Divine)', value: fmt(q.volume) });

  return {
    kind: 'price',
    title: item.name,
    subtitle,
    rows,
    footer: `poe.ninja · ${ageText(q.fetchedAt, now)}${q.stale ? ' · dados antigos (sem rede)' : ''}`,
  };
}
