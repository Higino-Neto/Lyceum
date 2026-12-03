# Plano: biblioteca de componentes, acessibilidade e consistência de UI

Escrito em 2026-12-02, depois da refatoração de `electron/main.ts` e `src/pages/Library/Library.tsx`.

## Onde estamos

- `src/components/ui/` tem só 4 peças: `AnimatedModal`, `Dialog` (nova), `Select` (Radix) e `PanelResizeHandle`.
- O renderer tem cerca de 714 `<button>` escritos à mão. Cada um repete a sua própria combinação de classes: o botão primário `bg-primary px-4 py-2…` aparece copiado pelo menos 15 vezes.
- `aria-label` aparece em 279 lugares, mas cerca de 150 botões usam só `title`. Um leitor de tela não anuncia `title` de forma confiável, então botões só com ícone ficam mudos.
- Ainda há modais feitos à mão com `fixed inset-0`, sem foco preso nem Escape: `EditReadingDialog`, `SetThumbnailDialog`, `BookMetadataSearchDialog`, `ReadingSessionCompletedModal`, `AnnotationComposer`, `ConversionPreview`, o modal do `ConversionPage`, `ReaderToolbar` e `ReaderStage`. As telas mobile ficam de fora: já usam `MobileSheet`.
- Há cerca de 22 menus e popovers caseiros (`menuOpen`, `ContextMenu`…), cada um com o seu próprio fechamento por clique fora e quase nenhum suporte a setas.
- `ConfirmDialog` (10 usos) e o `Dialog` novo resolvem o mesmo problema com visuais diferentes.
- `:focus-visible` existe em `src/index.css`. `prefers-reduced-motion` é respeitado no mobile e pelo `AnimatedModal`, mas não no resto do CSS do desktop.
- Não há `eslint-plugin-jsx-a11y`: nada impede que novos problemas entrem.

Já foi resolvido nesta rodada:

- `AnimatedModal`: o foco entra no diálogo ao abrir, Tab fica preso dentro, Escape fecha sem disparar os atalhos da página e o foco volta para o elemento de antes. Isso vale para todos os 14 usos.
- Os cinco diálogos da Biblioteca agora usam `Dialog` e `DialogActions`.
- Os botões de ícone da barra da Biblioteca e da barra de seleção ganharam `aria-label` e `aria-pressed`.
- Testes: `src/test/components/Dialog.test.tsx` e `src/test/hooks/useLibrarySelection.test.tsx`.

## Princípios

1. **Um componente por padrão visual.** Se o mesmo conjunto de classes aparece três vezes, vira componente ou variante.
2. **A acessibilidade vem do componente, não de quem o usa.** O `IconButton` exige `label` no tipo e o `Dialog` exige `title`. Quem usa não precisa lembrar.
3. **Comportamento complexo vem do Radix** (foco, setas, portal, colisão com a borda), que já está no projeto por causa do `Select`. O visual continua nosso, com os tokens de `src/theme`.
4. **Variantes com nome, não classes soltas.** `variant="primary" | "secondary" | "ghost" | "danger"` e `size="sm" | "md"`. Classes extras ficam só para layout (`className` para margem e largura).
5. **Migração aos poucos.** Cada fase deixa o app funcionando. Nada de "big bang".

## Fase 1: primitivos (base de tudo)

Arquivos em `src/components/ui/`, exportados por um `index.ts`:

| Componente | O que resolve | Notas |
|---|---|---|
| `Button` | Botões de texto (primário, secundário, ghost, perigo) | `variant`, `size`, `loading` (spinner + `aria-busy`), `icon` opcional à esquerda; `type="button"` por padrão |
| `IconButton` | Botões só com ícone | `label: string` **obrigatório** (vira `aria-label` e tooltip), `pressed?` → `aria-pressed`; mesmo `variant`/`size` do `Button` |
| `SegmentedControl` | Grade/lista, densidade P/M/G, abas pequenas | `role="radiogroup"`, setas trocam a opção; substitui os `SegmentButton` locais do `LibraryToolbar` |
| `Field` + `TextInput` + `Textarea` | Campo com rótulo, dica e erro | Liga `label`/`aria-describedby`/`aria-invalid` sozinho; 139 `<input>` hoje |
| `Checkbox` / `Switch` | Caixas e interruptores com rótulo clicável | Substitui os `<input type="checkbox" className="accent-primary">` |
| `Spinner` | Estados de carregamento | `role="status"` + texto para leitor de tela |
| `VisuallyHidden` | Texto só para leitor de tela | Para contadores e ícones de status |

Também nesta fase:

- Tokens de espaçamento e raio já existem. Falta formalizar as **alturas de controle** (`h-8` para sm, `h-10` para md), para botões, inputs e selects alinharem.
- `Button` e `IconButton` passam a ser usados primeiro no `Dialog`/`DialogActions`, `LibraryToolbar` e `SelectionToolbar`, que acabaram de ser extraídos.

## Fase 2: sobreposições (overlays)

| Componente | Base | Substitui |
|---|---|---|
| `Dialog` (já existe) + `ConfirmDialog` reescrito sobre ele | `AnimatedModal` | Os 10 usos do `ConfirmDialog` antigo e os modais `fixed inset-0` listados acima |
| `Sheet` / `Drawer` | `AnimatedModal` com animação lateral | Os painéis-gaveta da Biblioteca (pastas e detalhes em telas estreitas), que hoje não prendem o foco |
| `DropdownMenu` | `@radix-ui/react-dropdown-menu` | Menus "⋯" do `BookCard`, `FolderContextMenu`, menus da árvore de pastas, `DropActionMenu` |
| `ContextMenu` | `@radix-ui/react-context-menu` | Clique direito em livros e pastas |
| `Popover` | `@radix-ui/react-popover` | Filtros, seletores de cor, painéis pequenos do leitor |
| `Tooltip` | `@radix-ui/react-tooltip` | O `title=` nativo (lento, sem estilo e ignorado no toque); o `IconButton` usa este internamente |

Ordem sugerida para migrar os modais, do mais usado ao menos usado: `EditReadingDialog`, `SetThumbnailDialog`, `BookMetadataSearchDialog`, `ReadingSessionCompletedModal`, `AnnotationComposer`, `ConversionPreview`/`ConversionPage` e, por último, os overlays do leitor.

## Fase 3: navegação e listas

- `Tabs` (`@radix-ui/react-tabs`) para os 7 `role="tablist"` feitos à mão (Configurações, `SectionTabs`, abas do dashboard e do leitor). Setas e `aria-controls` corretos de graça.
- **Grade de livros navegável por teclado:** setas movem o foco entre cartões (roving tabindex), Enter abre, Espaço seleciona e Shift+setas estende a seleção. Hoje a grade só funciona com mouse. É a maior lacuna de acessibilidade da Biblioteca.
- **Árvore de pastas:** `role="tree"`/`treeitem` com setas para expandir e recolher.
- `EmptyState` e `ErrorState` padronizados (ícone, título, texto, ação).

## Fase 4: acabamento global

- **Foco visível em tudo:** auditar componentes com `outline-none` sem substituto. O `Select` tem `focus-visible:outline-none focus-visible:ring-0`, o que esconde o foco: corrigir.
- **Movimento reduzido:** uma regra global `@media (prefers-reduced-motion: reduce)` no CSS do desktop, mais `MotionConfig reducedMotion="user"` na raiz, para todas as animações `motion` respeitarem a preferência do sistema e a opção "efeitos reduzidos" sem código por componente.
- **Contraste:** checar `text-foreground-subtle` sobre `bg-surface` nos temas claro e escuro (alvo WCAG AA 4,5:1 para texto pequeno). O `check:tokens` pode ganhar essa verificação.
- **Rótulos em português, espanhol, francês e alemão:** todo `label` e `aria-label` passa pelo i18n. Ainda há rótulos fixos (ex.: "Kindle", densidades "P/M/G").
- **Alvos de toque:** mínimo de 32×32 px no desktop e 44×44 px no mobile.

## Fase 5: proteção contra regressão

- `eslint-plugin-jsx-a11y`, começando por `recommended` com as regras mais barulhentas em `warn`, e depois `error` conforme a migração avançar.
- Regra de lint (ou um check em `scripts/`) que proíbe `fixed inset-0` fora de `src/components/ui/` e `src/mobile/`, e `<button` sem `type`.
- Testes com `@testing-library` para cada primitivo: papel ARIA, teclado e foco. O `Dialog.test.tsx` serve de modelo.
- `vitest-axe` (axe-core) em testes de fumaça das páginas principais: Biblioteca, Configurações, Dashboard e diálogos.
- Opcional: uma página interna `/dev/ui` (só em dev) mostrando todos os componentes em todos os temas, como catálogo vivo.

## Como medir

| Métrica | Hoje | Meta |
|---|---|---|
| Modais `fixed inset-0` fora de `ui/` e `mobile/` | ~9 | 0 |
| Botões só com `title` (sem `aria-label`) | ~150 | 0 |
| Menus caseiros | ~22 | 0 (todos Radix) |
| Violações do axe nas páginas principais | não medido | 0 sérias ou críticas |
| Grade de livros utilizável só com teclado | não | sim |

## Ordem recomendada

1. Fase 1 (`Button`, `IconButton`, `Field`): dá o maior ganho de consistência e destrava o resto.
2. Fase 2, começando por `DropdownMenu` e pela migração dos modais.
3. Fase 5 (lint jsx-a11y em `warn`) ligado cedo, para medir o progresso.
4. Fases 3 e 4.

Cada fase vira uma ou mais versões menores (1.21.x…), com notas de versão em linguagem de usuário: "navegação por teclado na Biblioteca", "menus acessíveis", etc.
