import { app, BrowserWindow, clipboard, globalShortcut, Menu, nativeImage, screen, shell, Tray } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureItemText } from '../core/capture';
import { buildView } from '../core/format';
import { NinjaPrices, type DiskStore } from '../core/ninja';
import { parseGear } from '../core/gear';
import { parseItem } from '../core/parser';
import { RateLimiter, TradeClient, type Http, type SearchStore } from '../core/trade-client';
import { GearPricer } from '../core/trade-lookup';
import type { OverlayView } from '../core/types';
import { loadConfig } from './config';
import { sendCtrlC } from './keyboard';
import { TRAY_ICON_PNG_BASE64 } from './tray-icon';

const WIDTH = 340;
const HEIGHT = 300;

if (!app.requestSingleInstanceLock()) app.quit();

let overlay: BrowserWindow | null = null;
let tray: Tray | null = null;
let hideTimer: NodeJS.Timeout | undefined;
let busy = false;
let lastRawText = '';
// Refinamento em segundo plano do preço de raros/mágicos; um novo atalho cancela o anterior.
let refineToken = { cancelled: false };

function diskStore(dir: string): DiskStore {
  mkdirSync(dir, { recursive: true });
  const file = (key: string) => join(dir, `${key.replace(/[^a-z0-9]+/gi, '_')}.json`);
  return {
    read: (key) => {
      try {
        return JSON.parse(readFileSync(file(key), 'utf8'));
      } catch {
        return null;
      }
    },
    write: (key, value) => {
      try {
        writeFileSync(file(key), JSON.stringify(value));
      } catch {
        /* cache em disco é opcional */
      }
    },
  };
}

/** Cache local (disco) das buscas do trade: o mesmo item/consulta não repete a busca. */
function searchStore(file: string): SearchStore {
  return {
    load: () => {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        return {};
      }
    },
    save: (entries) => {
      try {
        writeFileSync(file, JSON.stringify(entries));
      } catch {
        /* cache em disco é opcional */
      }
    },
  };
}

function createOverlay(): BrowserWindow {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false, // nunca rouba o foco do jogo
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true); // clique passa direto para o jogo
  void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

function showView(view: OverlayView, seconds: number): void {
  if (!overlay) return;
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const x = Math.min(Math.max(cursor.x + 20, area.x), area.x + area.width - WIDTH);
  const y = Math.min(Math.max(cursor.y + 20, area.y), area.y + area.height - HEIGHT);
  overlay.setBounds({ x, y, width: WIDTH, height: HEIGHT });
  overlay.webContents.send('overlay:view', view);
  overlay.showInactive();
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => hideOverlay(), seconds * 1000);
}

function hideOverlay(): void {
  clearTimeout(hideTimer);
  overlay?.webContents.send('overlay:view', null);
  overlay?.hide();
}

const errorView = (title: string, footer: string): OverlayView => ({
  kind: 'error',
  title,
  subtitle: '',
  rows: [],
  footer,
});

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  const configPath = join(userData, 'config.json');
  const config = loadConfig(configPath);

  const prices = new NinjaPrices({
    league: config.league,
    ttlMs: config.cacheTtlMinutes * 60_000,
    disk: diskStore(join(userData, 'cache')),
    fetchJson: async (url) => {
      const res = await fetch(url, {
        headers: { 'User-Agent': `poe2-price-check/${app.getVersion()}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const http: Http = async (req) => {
    const res = await fetch(req.url, {
      method: req.method,
      body: req.body,
      headers: { 'User-Agent': `poe2-price-check/${app.getVersion()}`, Accept: 'application/json', ...req.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* corpo vazio/inválido */
    }
    return { status: res.status, headers, json };
  };
  const statsFile = join(userData, 'cache', 'trade-stats.json');
  const gearPricer = new GearPricer(
    new TradeClient({
      http,
      league: config.league,
      limiter: new RateLimiter(sleep),
      cacheMs: config.tradeCacheMinutes * 60_000,
      store: searchStore(join(userData, 'cache', 'trade-searches.json')),
    }),
    prices,
    {
      read: () => {
        try {
          return JSON.parse(readFileSync(statsFile, 'utf8'));
        } catch {
          return null;
        }
      },
      write: (v) => {
        try {
          writeFileSync(statsFile, JSON.stringify(v));
        } catch {
          /* opcional */
        }
      },
    },
    Date.now,
    (info) => {
      // Diagnóstico: o que foi lido do item e o que casou com o trade (abra pelo menu da bandeja).
      try {
        writeFileSync(join(userData, 'last-item.json'), JSON.stringify({ rawText: lastRawText, ...info }, null, 2));
      } catch {
        /* opcional */
      }
    },
  );

  overlay = createOverlay();

  // Uma pressão do atalho = uma cópia (Ctrl+C) = uma consulta. Repetições enquanto ocupado são ignoradas.
  const onHotkey = async () => {
    if (busy) return;
    busy = true;
    refineToken.cancelled = true;
    try {
      const text = await captureItemText({
        clipboard,
        sendCopy: sendCtrlC,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
      if (text === null) {
        showView(errorView('Nenhum item', 'Passe o mouse sobre um item no jogo e use o atalho.'), 3);
        return;
      }
      lastRawText = text;
      const parsed = parseItem(text);
      if (!parsed.ok && config.tradeEnabled && (parsed.reason === 'rare' || parsed.reason === 'unsupported')) {
        // v2: raros/mágicos/normais -> busca no trade oficial (1 busca por pressão de tecla).
        const gear = parseGear(text);
        if (gear.ok) {
          // Mostra o primeiro preço assim que chegar e deixa o refinamento correr em segundo plano.
          const token = { cancelled: false };
          refineToken = token;
          let release!: () => void;
          const firstShown = new Promise<void>((r) => (release = r));
          void gearPricer
            .price(gear.gear, {
              token,
              onUpdate: (v) => {
                if (token.cancelled) return;
                showView(v, 30);
                if (v.kind !== 'info') release(); // já há resposta (preço ou erro): libera o atalho
              },
            })
            .then((final) => {
              if (!token.cancelled) showView(final, config.overlaySeconds);
            })
            .catch((err) => showView(errorView('Erro', String(err instanceof Error ? err.message : err)), 5))
            .finally(release);
          await firstShown;
          return;
        }
      }
      if (!parsed.ok) {
        showView(errorView('Item não suportado', parsed.message), 4);
        return;
      }
      const result = await prices.lookup(parsed.item);
      showView(buildView(parsed.item, result), config.overlaySeconds);
    } catch (err) {
      showView(errorView('Erro', String(err instanceof Error ? err.message : err)), 5);
    } finally {
      busy = false;
    }
  };

  const registered = globalShortcut.register(config.hotkey, () => void onHotkey());
  if (!registered) {
    showView(errorView('Atalho indisponível', `Não foi possível registrar "${config.hotkey}". Edite config.json.`), 10);
  }

  tray = new Tray(nativeImage.createFromBuffer(Buffer.from(TRAY_ICON_PNG_BASE64, 'base64')));
  tray.setToolTip(`PoE2 Price Check — ${config.hotkey} (${config.league})`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Atalho: ${config.hotkey}`, enabled: false },
      { label: 'Abrir config.json', click: () => void shell.openPath(configPath) },
      { label: 'Limpar cache de preços', click: () => prices.clearCache() },
      { label: 'Abrir último item lido (diagnóstico)', click: () => void shell.openPath(join(userData, 'last-item.json')) },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() },
    ]),
  );
});

app.on('will-quit', () => globalShortcut.unregisterAll());
// App de bandeja: não encerra ao fechar janelas.
app.on('window-all-closed', () => {});
