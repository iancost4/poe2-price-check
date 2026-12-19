import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface AppConfig {
  /** Atalho global (formato do Electron Accelerator). */
  hotkey: string;
  /** Nome exato da liga na poe.ninja. */
  league: string;
  /** Validade do cache de preços, em minutos. */
  cacheTtlMinutes: number;
  /** Quanto tempo o overlay fica visível, em segundos. */
  overlaySeconds: number;
  /** v2: consultar o trade oficial para itens raros/mágicos. */
  tradeEnabled: boolean;
  /** Validade do cache local das buscas do trade, em minutos. */
  tradeCacheMinutes: number;
}

export const DEFAULT_CONFIG: AppConfig = {
  hotkey: 'CommandOrControl+D',
  league: 'Conquerors of Wraeclast',
  cacheTtlMinutes: 15,
  overlaySeconds: 8,
  tradeEnabled: true,
  tradeCacheMinutes: 10,
};

export function loadConfig(path: string): AppConfig {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<AppConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(DEFAULT_CONFIG, null, 2));
    return { ...DEFAULT_CONFIG };
  }
}
