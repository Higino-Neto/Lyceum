# Leitor de PDF mobile: plano para ser o melhor do mercado

Escopo: só o leitor de PDF do app Android. Depois vêm o EPUB e o `.lyceum`, com a mesma casca visual. O trabalho é **uma etapa por vez**: cada etapa é implementada, testada no A20, mostrada ao usuário com capturas e aprovada antes da seguinte. A aparência segue a do app atual, sem redesenho geral.

Concorrentes usados como referência de qualidade:
- Adobe Acrobat
- Xodo
- ReadEra
- Moon+ Reader
- Librera
- KOReader
- Google PDF Viewer
- Apple Books

## O que "melhor do mercado" significa (metas medidas no A20)

| Item | Meta |
|---|---|
| Abrir um livro já lido | página salva nítida em < 1 s; prévia borrada em < 300 ms |
| Abrir um PDF novo de 500 páginas | primeira página em < 1,5 s |
| Rolar e virar página | ≥ 55 qps; nunca página branca (sempre uma prévia) |
| Pinça | 60 qps durante o gesto; nítido < 250 ms ao soltar; a página e o ponto sob os dedos não se movem |
| Zoom alto (400 %) | nítido por blocos, sem estourar memória |
| Memória | < 400 MB em PDF de 1.000 páginas |
| Reabrir depois de o Android matar o app | mesma página, mesmo zoom e mesma posição |

## Etapa 1: motor de renderização (o que faz parecer profissional)

- **Abertura instantânea:** renderiza primeiro a página salva, em baixa resolução, e só depois a nítida. Sumário, miniaturas, busca e modo de idiomas ficam para depois, sem bloquear.
- **Prévias em cache:** miniaturas em baixa resolução guardadas em disco para as páginas vizinhas. Rolar rápido mostra a prévia, nunca branco.
- **Renderização por blocos no zoom alto:** só a parte visível é renderizada em alta resolução, e o resto fica na resolução da página inteira.
- **Pinça perfeita:** transformação CSS durante o gesto e um redesenho ao soltar, com âncora no ponto entre os dedos. Zoom de 50 a 800 %.
- **Duplo toque inteligente:** amplia a coluna ou o parágrafo tocado até a largura da tela. Outro duplo toque volta.
- **Memória controlada:** orçamento de páginas e blocos por RAM do aparelho, com liberação do que sai da tela.
- **Plano B:** se o pdf.js não bater as metas no A20, renderização nativa (PdfRenderer do Android ou PDFium) por baixo da mesma interface.

## Etapa 2: gestos e controles (igual ao EPUB)

- **Toques:** no centro e no topo mostram e escondem os controles; nas bordas viram a página. As zonas são configuráveis e iguais às do EPUB.
- **Deslizar** vira a página no modo página. Rolagem com inércia no modo contínuo.
- **Teclas de volume** viram a página (opcional).
- **Barra inferior:**
  - número da página com o rótulo real do livro (ex.: "xii", "45");
  - capítulo atual;
  - páginas restantes no capítulo.
- **Régua de páginas:** ao arrastar, mostra a miniatura e o capítulo da página de destino, com marcas de capítulo na própria régua.
- **"Voltar para a página X"** depois de seguir um link, sumário ou busca, como no Acrobat e no Apple Books.
- **Pré-visualização de notas de rodapé:** tocar numa referência de nota mostra a nota numa janelinha, sem sair da página.
- **Tela ligada e orientação:** manter a tela ligada enquanto lê e travar a orientação no leitor.

## Etapa 3: modos de leitura e aparência

- **Modos:**
  - contínuo vertical;
  - página a página (deslizando na horizontal);
  - duas páginas lado a lado na horizontal;
  - lembrados por livro.
- **Corte automático de margens:** detecta o conteúdo de cada página e corta as margens brancas, com ajuste manual e opção par/ímpar. É o que mais melhora a leitura de PDF no celular.
- **Modo coluna:** para PDFs de duas colunas, lê uma coluna por vez, descendo e pulando para a próxima (já existe parcialmente; vai ser refeito).
- **Temas de leitura:**
  - claro;
  - sépia;
  - escuro inteligente, que inverte o texto sem inverter fotos e figuras;
  - preto puro (AMOLED).
- **Brilho** no próprio leitor, arrastando na borda esquerda.

## Etapa 4: navegação num painel único

Um painel deslizante com abas:
- Sumário: hierárquico, com o capítulo atual destacado e recolhível.
- Miniaturas: grade rápida, a partir das prévias em cache.
- Marcadores.
- Destaques e notas.
- Busca:
  - lista de resultados com trecho e página;
  - contagem total;
  - navegação entre resultados com destaque na página;
  - busca que ignora acentos ("acao" acha "ação").

## Etapa 5: seleção, destaques e notas

- **Seleção por toque longo** com alças arrastáveis, precisas mesmo entre colunas (reaproveitando o sistema de seleção do desktop).
- **Ações:**
  - destacar, em 4 cores;
  - nota;
  - copiar;
  - dicionário;
  - traduzir;
  - salvar no vocabulário.
- **Destaques e notas no Caderno,** sincronizados com o desktop.
- **Marcadores com nome,** não só "Página 45".

## Etapa 6: modo texto (o diferencial)

- **Botão "Modo texto":** transforma a página ou o livro em texto refluível com o motor de conversão PDF→EPUB que o Lyceum já tem. Mostra fonte, tamanho e margens ajustáveis, como no EPUB. É o que resolve PDF em tela pequena, e poucos concorrentes fazem bem.
- **Integração com o `.lyceum`:** palavras clicáveis para aprender idiomas, a partir do mesmo modo texto, sem a espera longa de hoje e nunca automática em PDF escaneado.
- **Alternar** entre a página original e o modo texto mantendo a posição.

## Etapa 7: casos difíceis e acabamento

- PDFs enormes (1.000+ páginas, 500 MB+), corrompidos ou com senha; formulários; links externos com confirmação.
- PDFs escaneados: aviso claro de que não há texto (OCR fica para outra fase).
- Acessibilidade: leitor de tela e alvos de toque de 48 dp.
- Textos nos 5 idiomas.
- Teste automatizado no aparelho de todos os fluxos, com as metas acima.

## Fora do escopo agora

Anotação à mão livre (caneta), assinatura, edição de PDF, OCR, leitura em voz alta. Podem entrar depois, se houver demanda.

## Decisões do usuário (2026-12-10)

1. PDF novo abre em **contínuo vertical**.
2. O **modo texto** (etapa 6) fica para depois das etapas 1 a 5.

## Pesquisa de concorrentes (2026-12-10): o que aproveitar

| App | O que faz bem | O que entra no Lyceum |
|---|---|---|
| **Adobe Acrobat** | "Liquid Mode" refluí o PDF com tamanho de texto, espaçamento de letras e linhas ajustáveis, e sumário dentro do modo; mas tem limite de 200 páginas, não funciona com tema escuro e depende de nuvem e IA | Etapa 6, sem limite de páginas, offline, com tema escuro e sem IA |
| **Xodo** | Modos de cor (dia, noite, sépia e um modo **personalizado de duas cores**); destaques adaptam a cor ao tema; marcação de texto dentro do modo de leitura | Etapa 3: tema personalizado (cor do texto e do fundo); destaques legíveis em qualquer tema |
| **KOReader** | Zoom "ajustar ao conteúdo", "colunas" e "linhas"; corte automático com ajuste manual fácil; leitura coluna a coluna | Etapa 1: duplo toque com ajuste ao conteúdo. Etapa 3: corte automático com correção manual e modo coluna |
| **ReadEra** | Sem anúncios; corte de margens; **divide páginas duplas escaneadas em duas**; troca rápida de tema tocando num canto; **brilho abaixo do mínimo do sistema** para ler no escuro | Etapa 3: dividir páginas duplas, brilho extra baixo e troca rápida de tema |
| **Moon+ Reader** | Duas páginas no modo paisagem; controle fino da virada de página; rolagem automática | Etapa 3: duas páginas na paisagem. Etapa 2: rolagem automática com velocidade ajustável |
| **Librera** | Rolagem automática "modo músico" (partituras, mãos livres) | Junto com a rolagem automática da etapa 2 |
| **Foxit** | Ler em voz alta a página inteira; modo refluído | Leitura em voz alta fica fora do escopo agora; anotada para depois |
| **Chrome e Android 15** | Visualizador nativo com busca, seleção e caneta | Confirma o que é o básico esperado: busca, seleção e anotação. O motor nativo do Android 15 não serve ao A20 (Android 11); o plano B continua sendo PDFium ou PdfRenderer |

Reclamações mais comuns dos usuários de leitores de PDF no Android: **anúncios**, **permissões demais**, **abrir devagar** e travamentos. O Lyceum não tem anúncios; os outros três viram metas (abertura < 1 s, só as permissões necessárias e explicadas).

Fontes:
- [TechRadar](https://www.techradar.com/news/best-pdf-reader-android)
- [Adobe Liquid Mode](https://helpx.adobe.com/acrobat/mobile/view-manage-files/liquid-mode.html)
- [Xodo, modos de cor](https://feedback.xodo.com/support/solutions/articles/35000202768-enabling-night-reading-mode-and-other-reading-colors)
- [Xodo, modo de leitura](https://feedback.xodo.com/support/solutions/articles/35000202857-reading-mode-reflow-)
- [ReadEra](https://apps.apple.com/us/app/-/id1669188337)
- [KOReader, review](https://blog.the-ebook-reader.com/2017/07/31/kobo-aura-one-koreader-pdf-review-video/)
- [Librera](https://librera.mobi)
- [Moon+ Reader](https://wiki.mobileread.com/wiki/Moon+ Reader)
- [Foxit, ler em voz alta](https://help.foxit.com/manuals/pdf-editor/mobile/en_us/2026.4.0/Read_out_PDF_File.html)
- [Android PDF viewer](https://developer.android.com/develop/ui/views/layout/pdf/pdf-viewer)
- [Android Authority, Chrome PDF](https://www.androidauthority.com/google-chrome-pdf-3547778)
- [unitQ, reclamações](https://unitq.com/unitq-scorecards/pdfreaderpdfviewer)

## Fila de execução P0 e P1 (aprovada para execução em 2026-12-10)

**Sensação que guia tudo:** a leitura mais agradável possível. O que mais conta é a **resposta imediata**: tudo reage ao toque na hora, sem cliques a mais e sem espera. Cada item só é dado como pronto quando é medido no A20 e mostrado ao usuário.

**Regras de resposta, que valem para todos os itens:**
- Qualquer toque tem resposta visual em < 100 ms.
- Nenhuma ação comum de leitura leva mais de 1 toque.
- Nada bloqueia a página que está sendo lida: sumário, miniaturas, busca e sincronização sempre em segundo plano.
- A posição nunca se perde: girar a tela, mudar o zoom, trocar o tema, sair e voltar, ou o Android matar o app.

### P0: o essencial, que tem que ser perfeito

| # | Item | Pronto quando |
|---|---|---|
| P0.1 | **Abertura instantânea** na página salva: prévia em < 300 ms, nítida em < 1 s; o resto carrega depois | Medido em PDF de 19 MB e em PDF de 500+ páginas |
| P0.2 | **Rolagem contínua vertical fluida**, sem páginas brancas (prévias em cache de disco das páginas vizinhas) | ≥ 55 qps; rolagem rápida sempre mostra prévia |
| P0.3 | **Pinça perfeita:** 60 qps durante o gesto, âncora no ponto entre os dedos, nítido em < 250 ms; zoom nunca muda a página | Teste automático da âncora + medição no aparelho |
| P0.4 | **Toques imediatos e iguais ao EPUB:** centro e topo mostram/escondem o menu na hora; o duplo toque não atrasa o toque simples (o menu abre na hora e é desfeito se vier o segundo toque) | Resposta < 100 ms |
| P0.5 | **Leitura deitada (paisagem):** girar mantém exatamente o trecho lido; ajusta à largura; transição sem piscar; botão de travar a orientação em 1 toque, na barra do leitor; lembrado por livro | Giro ida e volta sem perder posição |
| P0.6 | **Brilho abaixo do mínimo do sistema:** camada escura por cima da página, deslizando o dedo na borda esquerda ajusta o brilho na hora; continua o mesmo ao reabrir | Brilho mínimo visivelmente abaixo do mínimo do Android |
| P0.7 | **Temas de leitura:** claro, sépia, escuro inteligente (inverte o texto, não as fotos) e preto puro; trocar é instantâneo e não re-renderiza a página | Troca < 100 ms |
| P0.8 | **Duplo toque inteligente:** amplia o bloco ou a coluna tocada até a largura da tela; outro duplo toque volta | Funciona em PDF de uma e de duas colunas |
| P0.9 | **Corte automático de margens** com ajuste manual simples, ligado por livro | Margens brancas somem em livros comuns sem cortar texto |
| P0.10 | **Tela ligada enquanto lê**; continua de onde parou após o Android matar o app (página, zoom, rolagem, tema, orientação) | Teste matando o processo |
| P0.11 | **Memória sob controle:** páginas fora da tela liberadas; sem travamento nem fechamento em PDF de 1.000 páginas | < 400 MB, sem fechar |

### P1: o que coloca o leitor acima dos concorrentes

| # | Item |
|---|---|
| P1.1 | **Régua de páginas** com miniatura e capítulo da página de destino ao arrastar, e marcas de capítulo |
| P1.2 | **Barra inferior informativa:** página com o rótulo real do livro, capítulo atual e páginas restantes no capítulo |
| P1.3 | **"Voltar para a página X"** depois de seguir um link, o sumário ou a busca |
| P1.4 | **Painel único de navegação:** sumário (capítulo atual destacado), miniaturas, marcadores e destaques |
| P1.5 | **Busca de verdade:** lista de resultados com trecho, contagem total, ignora acentos, destaque na página |
| P1.6 | **Teclas de volume** viram a página (opcional nos ajustes) |
| P1.7 | **Zoom alto nítido por blocos** (até 800 %) sem estourar memória |
| P1.8 | **Duas páginas lado a lado** na paisagem e **modo página a página** opcional (deslizando) |
| P1.9 | **Modo coluna** para PDFs de duas colunas |
| P1.10 | **Dividir páginas duplas escaneadas** em duas |
| P1.11 | **Tema personalizado** (cor do texto e do fundo) e **troca rápida de tema** tocando num canto |
| P1.12 | **Seleção por toque longo** com alças precisas; ações: destacar (4 cores), nota, copiar, dicionário, traduzir, salvar no vocabulário |
| P1.13 | **Destaques e notas no Caderno**, sincronizados com o desktop; **marcadores com nome** |
| P1.14 | **Prévia de nota de rodapé** numa janelinha, sem sair da página |
| P1.15 | **Casos difíceis:** PDF com senha, corrompido, enorme (500 MB+), escaneado (aviso claro, sem modo de idiomas automático), formulários, links externos com confirmação |
| P1.16 | **Acessibilidade** (leitor de tela, alvos de 48 dp) e textos nos 5 idiomas |

### P2: depois, conforme a demanda

Modo texto refluível (etapa 6) e `.lyceum` a partir dele, rolagem automática, leitura em voz alta, OCR, caneta.
