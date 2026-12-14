# Lyceum Mobile 3.0: plano de transformação

Objetivo: na próxima atualização, o app Android deve ficar irreconhecível. Ele deixa de ser um app amador e vira um produto completo e profissional, pensado a partir do fluxo real de quem lê. Este documento cobre diagnóstico, arquitetura de informação, fluxos, design, base técnica, ordem de execução e critérios de aceite.

Aparelho de referência para medição: **Samsung Galaxy A20 (SM-A205G), Android 11, 2,7 GB de RAM**. Se ficar fluido nele, fica fluido em qualquer aparelho.

---

## 1. Diagnóstico (2026-12-10)

| # | Problema | Onde está | Efeito para o usuário |
|---|---|---|---|
| 1 | Arquivos trafegam como base64 entre o JavaScript e o Android, várias vezes por importação | `useMobileImport`, `bookFileStorage.ts`, `sourceFolderBridge.ts`, `PdfPane.dataUrlToUint8Array` | Importação lenta, falhas em arquivos grandes, picos de memória |
| 2 | A biblioteca inteira é um JSON regravado no localStorage e no Preferences a cada mudança, sem debounce, incluindo cada página virada | `useMobileLibrary.ts`, `storage.ts` | Engasgos durante a leitura; piora quanto maior a biblioteca |
| 3 | Pastas fontes copiam os arquivos para dentro do app, em série, comparando duplicatas só por nome e tamanho, sem tratar arquivos apagados ou movidos | `MobileApp.tsx` (sincronização), `SourceFoldersPlugin.java` | A biblioteca diverge da pasta. A pasta Download não pode ser escolhida e pastas do Drive "não têm livros" |
| 4 | O zoom de pinça no PDF pede `updateScale` e `setScale` a cada `touchmove`, com `maxCanvasPixels` de 24M num celular, num componente de 775 linhas | `PdfPane.tsx` | PDF "todo travado" |
| 5 | Registrar leitura é um formulário manual (páginas, minutos, data, categoria obrigatória) que só funciona online, embora o leitor já saiba tudo isso | `MobileReadingEntryScreen.tsx` | "Uma tortura" |
| 6 | A navegação está organizada por funcionalidade, não por fluxo: Painel, Biblioteca, Ranking e Perfil. Ler e registrar ficam escondidos | `MobileApp.tsx` (abas) | Usabilidade estranha |
| 7 | Mensagens de erro técnicas cruas ("Failed to fetch") e componentes sem fundo | updater, aviso de idioma do leitor `.lyceum` | Aparência amadora |
| 8 | Nenhum teste no aparelho: os itens de mobile do FEATURES.md foram marcados como feitos sem rodar num celular | — | Corrigido no código, quebrado na mão do usuário |

### Linha de base medida no A20 (2026-12-10, app 1.13.0 instalado)

| Medição | Resultado |
|---|---|
| Abertura a frio (atividade nativa) | 1,15 s até a janela; o conteúdo web aparece depois |
| Rolagem do PDF de 19 MB | **98,9 % de quadros com atraso**; mediana de 30 ms (cerca de 33 qps); p95 de 117 ms; p99 de 150 ms |
| Rolagem da biblioteca | **98,9 % de quadros com atraso**; mediana de 31 ms; p95 de 125 ms |
| Abrir um PDF escaneado de 11,8 MB lembrado no modo de idiomas | cerca de 15 s na tela "Preparando…" |
| Memória lendo o PDF | cerca de 120 a 140 MB (PSS), aceitável; o gargalo é o processamento, não a memória |

Problemas vistos nas capturas:
- **Títulos com códigos crus:** "(Impress\\343o de foto de p\\341gina inteira)", com escapes octais de PDF não decodificados; autor "Administrador" vindo de metadado lixo; título como nome de arquivo ("pdfcoffee.com statistical decisi…").
- **Início:** o cartão "Registre sua leitura" ocupa o lugar nobre, há um botão de ajustes duplicado (engrenagem no topo e aba Ajustes), e o rótulo da sequência fica cortado.
- **Biblioteca:**
  - cerca de 650 px de cabeçalho antes do primeiro livro;
  - duas buscas (ícone e campo);
  - dois botões de adicionar ("+" e o botão flutuante);
  - jargão nos filtros ("Gerenciados", "Fontes");
  - só 2 livros por tela.
- **Leitor de idiomas:** o aviso de idioma é transparente e fica por cima do título (B4); palavras ficam partidas por hífen ("ofere- cidas"); todas as palavras ganham caixa cinza mesmo num livro na língua nativa; o PDF escaneado foi para o modo de idiomas.
- **PDF:** páginas de tamanhos diferentes desalinhadas na largura; zoom inicial de 62 %.

Bugs abertos no FEATURES.md (todos entram neste plano):
- B1 "Esqueci minha senha" redireciona para `lyceum.app`, um domínio que não é do projeto.
- B2 "Failed to fetch" ao abrir o app e ao tocar em atualizar.
- B3 Pastas fontes: a pasta Download é bloqueada ("para proteger sua privacidade"), pastas do Drive aparecem sem livros, e não existe busca automática de pastas recomendadas.
- B4 Aviso estranho e transparente sobre o idioma das palavras salvas no leitor `.lyceum`.

---

## 2. Princípios do produto

1. **Abrir o app é voltar ao livro.** No máximo um toque entre abrir o Lyceum e estar lendo na página certa.
2. **O app trabalha, o usuário lê.** Progresso, tempo, páginas e sessões são registrados sozinhos. Nada que o app possa inferir é perguntado.
3. **Os livros chegam sozinhos.** A pasta Download, as pastas recomendadas, "Abrir com", compartilhar e o envio do computador põem os livros na biblioteca sem passos manuais.
4. **Offline primeiro.** Tudo funciona sem internet. A sincronização acontece em segundo plano, e o usuário nunca vê erro de rede cru.
5. **Nativo de verdade.** Botão voltar do Android, gestos, folhas que se arrastam, vibração leve, tela de ponta a ponta, 60 quadros por segundo no A20.
6. **Uma linguagem visual só.** Os mesmos componentes, espaçamentos, tipografia e animações em todas as telas, com os tokens de design do Lyceum.

---

## 3. Arquitetura de informação nova

Barra inferior com 4 abas, organizadas por fluxo:

| Aba | Conteúdo | Substitui |
|---|---|---|
| **Início** | Cartão grande "Continuar lendo"; meta do dia e sequência; livros recentes; chegadas novas (Download, computador); atalho para a revisão de vocabulário | Painel |
| **Biblioteca** | Grade e lista com capas; pastas e pastas fontes; busca tolerante; filtros (status, formato, idioma); seleção múltipla | Biblioteca |
| **Aprender** (aparece se o aprendizado de idiomas estiver ativo) | Revisão do dia, vocabulário por idioma, livros recomendados pelo nível | Hub de aprendizado (hoje escondido) |
| **Progresso** | Estatísticas, calendário, sequências, histórico de sessões (editável), ranking com amigos | Ranking e Registrar leituras |

- O **perfil e os ajustes** abrem pelo avatar no topo do Início, em vez de ocupar uma aba.
- O **registro manual** de leitura fica num botão "+" dentro do Progresso, para leituras fora do app, como livros físicos.
- O **leitor** é uma tela cheia por cima das abas, com transição a partir da capa.

---

## 4. Fluxos principais

### 4.1 Primeiro uso (onboarding)
1. Boas-vindas com 3 telas curtas: o que o Lyceum faz, ler em qualquer formato, aprender idiomas lendo.
2. Idioma nativo e idiomas que a pessoa estuda, opcional e pulável.
3. "Encontrar meus livros": pede o acesso a todos os arquivos, com explicação clara do porquê, varre o aparelho só por formatos de livro e mostra as pastas encontradas com contagem, já marcadas. O usuário desmarca o que não quer. Alternativa sem permissão: escolher pastas manualmente.
4. Biblioteca preenchida, com capas extraídas em segundo plano.
5. Conta: oferecida só depois, quando a pessoa usar sincronização ou ranking. **Nunca bloqueia o uso.**

### 4.2 Dia a dia
1. Abrir o app: Início com "Continuar lendo".
2. Um toque abre o livro exatamente onde parou. A meta é abrir em menos de 1 s no A20 para um livro já aberto antes.
3. Ler: a sessão é medida sozinha. Pausas acima de 2 min e a tela desligada não contam.
4. Fechar: uma folha discreta mostra "23 páginas · 18 min · sequência de 6 dias", já salva, com "Desfazer" e "Editar".
5. As sessões sobem para a nuvem quando houver internet e alimentam as estatísticas e o ranking.

### 4.3 Livros chegando
- **Pasta Download vigiada:** um livro baixado aparece na biblioteca com um aviso "Novo livro: X".
- **"Abrir com" e compartilhar para o Lyceum:** abre o livro na hora e o adiciona à biblioteca em segundo plano.
- **Envio do computador:** aparece em "Chegadas" no Início.
- **Google Drive e outros provedores:** escolhidos como pasta fonte, com varredura robusta, incluindo documentos virtuais do Drive.

### 4.4 Leitura (todos os formatos)
Uma única "casca de leitor" para PDF, EPUB, TXT e `.lyceum`, com os mesmos controles:
- toque no centro mostra e esconde os controles; toque nas bordas ou deslizar vira a página; pinça dá zoom;
- uma barra inferior com progresso, capítulo e tempo restante estimado;
- uma folha de ajustes rápida: tema claro, escuro ou sépia, fonte, tamanho, margens e espaçamento; no PDF, modo de leitura e corte de margens;
- sumário, marcadores, destaques e busca no mesmo painel;
- pressionar uma palavra abre o dicionário ou a tradução, e selecionar texto permite destacar ou criar nota;
- alternar para o modo de idiomas (`.lyceum`) a partir de qualquer livro, com a escolha lembrada por livro (já existe; vai ser consolidado).

### 4.5 Aprender
- Revisão diária com meta, uma tela por palavra, gestos de "sei" e "não sei".
- Vocabulário por idioma, com busca e filtro de status.
- Recomendação de livros da biblioteca pelo nível de compreensão.

### 4.6 Progresso
- Resumo de hoje, da semana e do mês; calendário (heatmap); sequência.
- Histórico de sessões com edição e exclusão.
- Registro manual com sugestões: livro recente pré-selecionado, botões de + e − em vez de digitar, categoria lembrada por livro e nunca obrigatória.
- Ranking com amigos, para quem tem conta.

---

## 5. Sistema de design mobile

- **Componentes base**, todos com estados de carregando, vazio e erro:
  - BottomSheet arrastável com pontos de parada;
  - ListItem;
  - SegmentedControl;
  - Stepper (+ e −);
  - Snackbar com ação "Desfazer";
  - Skeleton;
  - EmptyState com ilustração e ação;
  - TopAppBar que encolhe ao rolar;
  - FAB;
  - Chip de filtro;
  - SearchBar;
  - ProgressRing.
- **Interações nativas:**
  - botão voltar do Android integrado à navegação (fecha folha, depois tela, depois sai);
  - puxar para atualizar;
  - vibração leve em ações (plugin Haptics);
  - transições de tela compartilhada (da capa para o leitor);
  - barra de status e de navegação com a cor do tema;
  - respeito ao "reduzir movimento" do sistema.
- **Tipografia e espaçamento:** escala fixa com os tokens do Lyceum, áreas de toque de no mínimo 48 dp e textos em tamanho legível no celular. Nenhum componente "de computador" encolhido.
- **Mensagens:** nunca mostrar texto técnico como "Failed to fetch". Cada erro tem uma frase humana, uma ação ("Tentar de novo") e, quando possível, recuperação automática.
- **Telas de referência** (validadas em captura no A20 antes de seguir): Início, Biblioteca, Leitor, folha de fim de sessão, Progresso e Onboarding.

---

## 6. Base técnica (sem ela, nada da experiência funciona)

### 6.1 Arquivos sem base64
- Plugin nativo de arquivos que copia, move e apaga por fluxo de bytes no próprio Android. O JavaScript recebe só caminhos e metadados.
- Os leitores abrem o arquivo por URL local (`convertFileSrc`), com leitura por partes para PDFs grandes.
- Capas como arquivos JPEG/WebP em cache, nunca como data URL no estado.

### 6.2 Banco local SQLite
- Biblioteca, pastas, progresso, sessões, anotações e fila de sincronização em SQLite (`@capacitor-community/sqlite`, já no projeto).
- Gravações por registro, não do estado inteiro. O progresso de leitura é gravado com espera de alguns segundos e ao pausar ou fechar.
- **Migração segura:** backup completo automático do estado atual (biblioteca, vocabulário, anotações) antes de migrar, migração idempotente e reversível, e verificação de contagens depois. Vocabulário nunca pode ser perdido.

### 6.3 Pastas fontes de verdade
- **Acesso a todos os arquivos** (`MANAGE_EXTERNAL_STORAGE`, com tela explicando por quê), que permite:
  - vigiar a pasta Download;
  - varrer o aparelho só por formatos de livro para recomendar pastas;
  - abrir arquivos no lugar, sem copiar.
- **Sem essa permissão:** SAF com URI persistida e varredura robusta (documentos virtuais e tipos MIME do Drive, subpastas profundas, arquivos grandes).
- **Biblioteca por referência:** o livro aponta para o arquivo na pasta. Copiar para dentro do app vira uma opção ("manter cópia offline"), útil para o Drive.
- **Ressincronização incremental** por data e tamanho, detectando novos, alterados, movidos e apagados, em segundo plano com WorkManager ao abrir o app e periodicamente.
- *Observação:* o acesso a todos os arquivos exige uma declaração especial se o app for para a Play Store. Leitores de e-book costumam ser aceitos, e para o APK do GitHub não há restrição.

### 6.4 Leitor de PDF
- **Pinça com transformação CSS** durante o gesto e um único redesenho ao soltar. O estado React não muda a cada quadro.
- **Limite de pixels por página** calculado pela memória do aparelho (cerca de 4 a 6M no A20), com páginas fora da tela liberadas.
- **Componente dividido:** casca, visualizador e painéis. Reaproveitar o `pdf-reader-core` do desktop onde der.
- **Plano B, se as medições no A20 ainda forem ruins:** renderização nativa (`PdfRenderer` do Android) com a mesma interface por cima.

### 6.5 Sessões de leitura automáticas
- Um rastreador de sessão comum a todos os leitores registra a página inicial e final, o tempo ativo (pausando por inatividade e com a tela desligada) e o livro.
- Fila offline no SQLite; sincroniza com o Supabase ao ter internet, com repetição e sem duplicar.
- O formulário manual reaproveita as mesmas sessões.

### 6.6 Navegação e estado
- Roteador de telas com pilha, integrado ao botão voltar (plugin App), substituindo o `activeTab` atual.
- `MobileApp.tsx` (1.088 linhas) dividido em telas e serviços. Estado da biblioteca vindo do repositório SQLite.

### 6.7 Confiabilidade e rede
- **B2:** o updater trata a falta de rede, os limites da API do GitHub e as falhas de DNS, com repetição silenciosa e cache da última resposta. Nunca mostra "Failed to fetch".
- **B1:** recuperação de senha com `redirectTo` para uma página de redefinição no site do GitHub Pages, que também abre o app por deep link quando instalado. Atualizar as URLs permitidas no Supabase (passo do usuário no painel, se eu não tiver acesso).
- **B4:** o aviso de idioma do vocabulário vira um cartão com fundo correto, texto claro e as ações "Ler como inglês" e "Manter português".

---

## 7. Laço de testes no aparelho (obrigatório em toda fase)

- **Depuração USB do A20:** `adb` para instalar builds de teste, `logcat` para erros nativos e as ferramentas de desenvolvedor do WebView via `adb forward` (memória, quadros por segundo, perfil).
- **Testes automatizados no aparelho:** Playwright conectado ao WebView pelo `adb` para os fluxos principais (abrir o app, abrir um livro, virar páginas, pinça, fechar e ver a sessão salva, importar, sincronizar pasta). Capturas de tela salvas a cada execução.
- **Metas medidas no A20** (cada fase só termina quando as cumpre):

| Métrica | Meta |
|---|---|
| Abertura a frio até o Início | < 2,5 s |
| Abrir livro já lido antes | < 1 s até a primeira página |
| Rolagem e virada de página no PDF | ≥ 50 qps, sem quadros longos > 100 ms |
| Pinça no PDF | fluida durante o gesto; nitidez em < 300 ms ao soltar |
| Importar PDF de 100 MB | sem travar a interface; memória do WebView estável |
| Sincronizar pasta com 200 livros | segundo plano; < 30 s para indexar |
| Memória do app lendo PDF grande | < 450 MB |

- **Regra nova:** um item de mobile no FEATURES.md só é marcado `[x]` depois de testado no aparelho, com captura.

---

## 8. Ordem de execução

| Fase | Entregas | Depende de |
|---|---|---|
| **0. Laço com o aparelho** | Build de teste instalado no A20, ferramentas do WebView, Playwright no aparelho, medição do "antes" de todas as métricas | — |
| **1. Base de dados e arquivos** | Plugin nativo de arquivos, SQLite com migração segura, gravações espaçadas, capas como arquivos | 0 |
| **2. Pastas fontes e chegadas** | Acesso a todos os arquivos, varredura recomendada, Download vigiada, SAF robusto (Drive), biblioteca por referência, ressincronização incremental, "Abrir com" e compartilhar (B3) | 1 |
| **3. Design system e navegação** | Componentes base, roteador com botão voltar, nova arquitetura de 4 abas, perfil pelo avatar, mensagens humanas (B2, B4) | 0 |
| **4. Casca de leitor e PDF** | Leitor unificado, PDF fluido (pinça, limite de pixels, componente dividido), EPUB, TXT e `.lyceum` na mesma casca | 1, 3 |
| **5. Sessões automáticas e Progresso** | Rastreador de sessão, folha de fim de sessão, fila offline, aba Progresso com histórico editável e registro manual com sugestões | 1, 4 |
| **6. Início, Biblioteca e Aprender** | Início com "Continuar lendo" e meta, biblioteca virtualizada com busca tolerante e filtros, aba Aprender | 3, 5 |
| **7. Onboarding e conta** | Boas-vindas, encontrar livros, conta opcional e recuperação de senha funcionando (B1) | 2, 3 |
| **8. Polimento e release** | Animações, vibração, acessibilidade, revisão de textos nos 5 idiomas, passada completa de testes no A20, notas de versão, APK e OTA | todas |

As fases 1 e 3 podem andar em paralelo, porque uma é de dados e a outra de interface. O release sai **uma vez só, no fim**, como uma atualização grande e coerente (Lyceum Mobile 3.0), e não aos pedaços.

---

## 9. Decisões aprovadas pelo usuário (2026-12-10)

1. 4 abas (Início, Biblioteca, Aprender, Progresso), com o perfil no avatar.
2. Fim de sessão salvo sozinho, com folha e "Desfazer".
3. Acesso a todos os arquivos pedido no primeiro uso (pasta Download e busca automática de livros).
4. Migração para SQLite com backup automático antes.
5. Ranking dentro do Progresso.
6. No leitor de PDF, tocar no topo abre o menu, como no EPUB (consistência entre leitores).

Diretriz geral: implementar sempre a partir do fluxo do usuário, com rapidez e fluidez.

## 10. Correção de rumo após teste no aparelho (2026-12-10)

O usuário testou o Lyceum Dev e rejeitou a interface nova. Valem estas decisões, que **substituem** os itens 1, 2 e 5 da seção 9:

1. **Volta a interface antiga** e a navegação antiga: Hoje/Progresso como primeira aba, depois Biblioteca, Ranking e Ajustes por último. Saem a aba Aprender nova e o perfil no avatar. A melhoria passa a ser **incremental sobre a interface antiga**, uma tela por vez, mostrada ao usuário antes de seguir.
2. **O registro de leitura volta a ser manual.** Nada de contar páginas sozinho, porque folhear um livro geraria milhares de páginas falsas. O formulário manual pode ficar mais rápido (livro atual pré-selecionado, página inicial sugerida a partir do último registro), mas quem informa as páginas é sempre o usuário.
3. **Fica a base técnica**, que é invisível: SQLite com backup, arquivos sem base64, pastas fontes de verdade, botão voltar, correções de metadados de PDF, updater sem "Failed to fetch", recuperação de senha e o cartão de idioma opaco.
4. **Correções pedidas:**
   - "Continuar lendo" com vários livros, como antes;
   - etiqueta "Novo" sem cobrir a capa padrão de PDF;
   - capas da biblioteca com a mesma altura, independentemente de o título ter uma ou duas linhas;
   - botão de adicionar livros só com ícone;
   - no PDF, mudar o zoom não pode mudar a página;
   - abrir o livro na página de leitura tem que ser rápido.
