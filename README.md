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
no processo e envia **um único `Ctrl+C` por pressão de tecla**. Na v2, para itens raros/mágicos, essa mesma pressão pode
disparar até 6 buscas em série no trade oficial (uma larga + refinamentos, com limite e pausa — veja "Regras e limites do trade").
Pressões repetidas enquanto uma consulta está em andamento são ignoradas.

## O que a v1 suporta (poe.ninja)

| Tipo | Fonte na poe.ninja | Observações |
| --- | --- | --- |
| Currency, fragmentos, essences, runas, soul cores, omens, uncut gems etc. | `exchange` | Mostra total da pilha e valor unitário |
| Únicos (armas, armaduras, acessórios, frascos, joias, tablets) | `stash` | Escolhe a variante pelo tipo-base; mostra nº de anúncios |
| Gemas Lineage (support) | `exchange` | Gemas de habilidade comuns **não** têm preço na poe.ninja PoE2 |

## v2: itens raros e mágicos (trade oficial)

Para itens **raros, mágicos e normais** o app lê os mods do texto copiado, procura **itens parecidos** na
[API de trade oficial](https://www.pathofexile.com/trade2) (liga configurada) e mostra **menor / mediana / maior**
preço entre os 10 anúncios mais baratos, em Divine e Exalted (conversão pelos preços da poe.ninja).

Como a busca é montada:

- mesmo tipo-base (raros) ou mesma categoria (mágicos, que não trazem o tipo-base em linha própria);
- **Waystones**: categoria de waystone + o mesmo tier (mods entram quando reconhecidos);
- os mods são **ponderados**: os principais (vida, ES, resistências, velocidade de movimento, Spirit, +nível de skills,
  dano de feitiço, "gain as extra", velocidade de ataque, crítico, projéteis extras...) pesam mais; velocidade de
  conjuração pesa menos; os fracos (atributos, accuracy, regeneração, "on you"...) ficam de fora; mods **crafted** também
  ficam de fora; fractured/desecrated entram; implícitos e runas não;
- grupo `count` do trade: o anúncio precisa ter uma fração dos mods, cada um com valor mínimo folgado;
- mods que o trade não reconhece são ignorados.

**Resposta rápida + refinamento em segundo plano:**

1. **Uma busca larga** (tipo-base/categoria + só os mods principais, mínimos folgados) e o preço aparece na hora.
   Os anúncios recebidos são **pontuados localmente** por semelhança com o seu item (quanto dos mods que importam
   cada um tem, e com que valor) e daí saem o preço e a **confiança**: *alta* = 3+ anúncios muito parecidos,
   *média* = pelo menos 1 muito parecido ou 3+ razoáveis, *baixa* = o resto.
2. Se a confiança não é alta, o overlay mostra **"⟳ buscando mais parecidos…"** e o app tenta, em segundo plano,
   os níveis 1 e 2 da tabela abaixo (mais estritos); se vier um resultado melhor, preço e confiança são atualizados.
   Apertar o atalho de novo cancela o refinamento em andamento.
3. Se a busca larga não achar nada, o app relaxa (níveis 4, 5 e o piso da base) até achar algo. Se nada achar,
   diz que não há preço (não inventa valor).

| Nível | Mods usados | Valor mínimo | Presentes | Confiança |
| --- | --- | --- | --- | --- |
| 1 · Parecido | todos, menos os fracos | 85% | 60% | alta |
| 2 · Amplo | todos, menos os fracos | 75% | 50% | média |
| 3 · Só mods principais | apenas os principais | 70% | 50% | média |
| 4 · Base + 3 melhores mods | os 3 melhores (peso e tier) | 60% | 2 de 3 | baixa |
| 5 · Estimativa | só o melhor mod | 50% | 1 de 1 | baixa · estimativa |
| 6 · Piso | nenhum (só o tipo-base) | — | — | baixa · só o piso da base |

Os níveis da tabela são os usados no refinamento (1–2) e no relaxamento (4–6). O nível 6 mostra só o preço mais baixo
da base, ignorando os mods — é um piso, não uma avaliação do item. Se nem ele achar anúncios, o overlay diz que não há
preço (o app não inventa valor).

Regras e limites do trade: as buscas são feitas **em série**, espaçadas (≥ 1,1 s), respeitam os
cabeçalhos `X-Rate-Limit-*` (sempre sobra 1 de margem) e o `Retry-After` de erros 429. **Se o limite estiver perto
(espera > 4 s), o refinamento para** (o preço já mostrado continua na tela; se ainda não havia preço, o overlay diz em
quanto tempo tentar de novo). Buscas idênticas às já feitas são puladas. No máximo 6 buscas (+1 consulta dos anúncios) por
pressão de tecla.

**Cache local** (memória + disco, em `%APPDATA%\poe2-price-check\cache\trade-searches.json`): buscas idênticas não
são refeitas por `tradeCacheMinutes` (padrão 10 min), mesmo depois de reiniciar o app — apertar o atalho de novo no mesmo
item é instantâneo e não gasta limite. O catálogo de stats do trade fica em cache por 24 h.
Para desligar a v2, use `"tradeEnabled": false` no `config.json`.

## v2: painel de raros e mágicos (estilo Awakened PoE Trade / Exiled Exchange 2)

Ao usar o atalho num raro/mágico, abre um **painel** (janela que recebe o foco; `Esc` ou ✕ fecha) com:

- cada mod do item reconhecido pelo trade, com caixa para **ligar/desligar** e campo de **mínimo editável**;
- **Busca exata** (mínimo = valor do item) ou **Ampla (−10%)**; trocar de modo refaz os mínimos;
- **Compra instantânea** (filtro "securable" do trade);
- estimativa (mediana e faixa) e a **lista dos anúncios reais**: preço, conta e há quanto tempo foi anunciado.

Uma busca por mudança que você faz. O app **não afrouxa a busca sozinho** nem supõe preço: sem anúncios, ele avisa e você decide qual mod desligar. A "confiança" mostrada vem só da quantidade de anúncios (<3 baixa, <10 média, ≥10 alta) e os anúncios vêm do mais barato (só os 10 primeiros), então a mediana é um piso.
Únicos e moedas continuam pela poe.ninja. O fluxo antigo de busca larga + refinamento ficou no código, mas não é mais usado.

> Não verificado contra o trade real (403 no ambiente de desenvolvimento): confira ids de stats, o filtro de compra instantânea e o campo `listing.indexed`.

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
  "overlaySeconds": 8,
  "tradeEnabled": true,
  "tradeCacheMinutes": 10
}
```

- `hotkey`: qualquer [Accelerator do Electron](https://www.electronjs.org/docs/latest/api/accelerator), ex.: `Alt+Q`.
- `league`: nome **exato** da liga na poe.ninja.
- `tradeCacheMinutes`: validade do cache local das buscas do trade.
- `tradeEnabled`: liga/desliga a consulta ao trade oficial para raros/mágicos (v2).
- `cacheTtlMinutes`: por quanto tempo os preços ficam em cache (memória + disco). Se a rede cair, o app usa o cache antigo e avisa.

## Desenvolvimento

```bash
npm install
npm test          # parser, captura de clipboard, poe.ninja (cache), formatação e trade (v2)
npm run typecheck
npm run build
```

Os testes da poe.ninja usam respostas **reais gravadas** em `tests/fixtures/ninja/`; os do trade usam fixtures **escritas à mão** em `tests/fixtures/trade/` (a API de trade não respondeu ao ambiente de desenvolvimento). Nenhum teste usa a rede.
Os testes rodam em qualquer sistema; só o envio de teclas (`src/main/keyboard.ts`) é exclusivo do Windows.

Estrutura:

- `src/core/` — lógica pura e testável: `parser.ts`, `ninja.ts` (API + cache), `capture.ts`, `format.ts`; v2: `gear.ts`, `trade-*.ts`.
- `src/main/` — Electron: atalho global, janela do overlay, bandeja, envio do `Ctrl+C`.
- `src/renderer/` — interface do overlay.

## Aviso

Projeto de fã, não afiliado à Grinding Gear Games nem à poe.ninja. Preços são estimativas da poe.ninja.
