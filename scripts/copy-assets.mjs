// Copia os arquivos estáticos do renderer (HTML/CSS) para dist/.
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('dist/renderer', { recursive: true });
cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('src/renderer/style.css', 'dist/renderer/style.css');
cpSync('src/renderer/renderer.js', 'dist/renderer/renderer.js');
for (const f of ['panel.html', 'panel.css', 'panel.js']) cpSync(`src/renderer/${f}`, `dist/renderer/${f}`);
