# PoE2 Price Check

Overlay **gratuito** de *price check* para **Path of Exile 2** (Windows), feito com Electron + TypeScript.
Passe o mouse sobre um item no jogo, aperte o atalho e uma janelinha sempre-no-topo mostra o preço da
[poe.ninja](https://poe.ninja/poe2) para a liga **Conquerors of Wraeclast**.

## Como funciona (e por que é permitido)

1. Você aperta o atalho global (padrão: `Ctrl+D`).
2. O app envia **um único** `Ctrl+C` ao jogo — o próprio PoE2 coloca o texto do item no clipboard.
3. O texto é interpretado e o preço é buscado na poe.ninja (com cache).
4. O overlay mostra o resultado e some sozinho depois de alguns segundos.

Respeita as regras da GGG para ferramentas de terceiros: **não lê a memória do jogo**, não injeta nada
no processo e executa **uma ação por pressão de tecla** (um atalho → um `Ctrl+C` → uma consulta).
Pressões repetidas enquanto uma consulta está em andamento são ignoradas.

## O que a v1 suporta

| Tipo | Fonte na poe.ninja | Observações |
| --- | --- | --- |
| Currency, fragmentos, essences, runas, soul cores, omens, uncut gems etc. | `exchange` | Mostra total da pilha e valor unitário |
| Únicos (armas, armaduras, acessórios, frascos, joias, tablets) | `stash` | Escolhe a variante pelo tipo-base; mostra nº de anúncios |
| Gemas Lineage (support) | `exchange` | Gemas de habilidade comuns **não** têm preço na poe.ninja PoE2 |

**Fora do escopo da v1:** itens raros, mágicos e normais (o app avisa que não são suportados).

## Instalação no Windows

Requisitos: [Node.js](https://nodejs.org/) 20 ou mais novo (LTS) e Git.

```powershell
git clone https://github.com/iancost4/poe2-price-check.git
cd poe2-price-check
npm install
npm start
```

O app abre na **bandeja do sistema** (ícone dourado, perto do relógio). Clique com o botão direito para
abrir o `config.json`, limpar o cache ou sair.

> **Importante:** o PoE2 precisa estar em **Janela sem bordas** (*Windowed Fullscreen*). Overlays não
> aparecem sobre o modo **Tela cheia** exclusivo.

### Gerar um executável (opcional)

```powershell
npm run dist
```

O executável portátil fica em `release/`.

## Configuração

Na primeira execução é criado o arquivo `config.json` em `%APPDATA%\poe2-price-check\`
(use *Abrir config.json* no menu da bandeja). Reinicie o app depois de editar.

```json
{
  "hotkey": "CommandOrControl+D",
  "league": "Conquerors of Wraeclast",
  "cacheTtlMinutes": 15,
  "overlaySeconds": 8
}
```

- `hotkey`: qualquer [Accelerator do Electron](https://www.electronjs.org/docs/latest/api/accelerator), ex.: `Alt+Q`.
- `league`: nome **exato** da liga na poe.ninja.
- `cacheTtlMinutes`: por quanto tempo os preços ficam em cache (memória + disco). Se a rede cair, o app usa o cache antigo e avisa.

## Desenvolvimento

```bash
npm install
npm test          # parser, captura de clipboard, lookup/cache da poe.ninja e formatação
npm run typecheck
npm run build
```

Os testes do lookup usam respostas **reais da poe.ninja gravadas** em `tests/fixtures/ninja/` — não dependem de rede.
Os testes rodam em qualquer sistema; só o envio de teclas (`src/main/keyboard.ts`) é exclusivo do Windows.

Estrutura:

- `src/core/` — lógica pura e testável: `parser.ts`, `ninja.ts` (API + cache), `capture.ts`, `format.ts`.
- `src/main/` — Electron: atalho global, janela do overlay, bandeja, envio do `Ctrl+C`.
- `src/renderer/` — interface do overlay.

## Aviso

Projeto de fã, não afiliado à Grinding Gear Games nem à poe.ninja. Preços são estimativas da poe.ninja.
