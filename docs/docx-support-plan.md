# Plano: suporte completo a DOCX


> **Status (2026-12-05): implementado na 1.21.0.** Conversão 100% interna
> (motor próprio em `src/lib/lyceum/docx/`); o LibreOffice serve apenas como
> referência de teste. Biblioteca (capa, metadados, páginas, edição de dados),
> leitor/leitor de idiomas, Conversão (DOCX→PDF com layout do Word via
> `electron/services/docx-pdf.ts`; EPUB e demais via pacote .lyceum), PDF
> Builder (`builder-sources.ts`), MIME no Linux e Android (import vira EPUB no
> próprio WebView, `src/mobile/docxToEpub.ts`). Em 10 documentos reais o número
> de páginas bate com o LibreOffice em 8; os outros 2 diferem em 1–4 páginas por
> peculiaridades do LibreOffice. Pendente: exportar para DOCX (Fase 5), .docm/.dotx,
> `.desktop`/metainfo do Flathub (branch `feature/publish-flathub`), clicar no app.

Data: 2026-12-05 · Estado: implementado (ver status acima).

## 1. O que já existe (levantamento)

Ao contrário do que parecia, o DOCX já entra em boa parte do app. O motor existe, mas várias telas o barram ou o ignoram.

| Área | Estado hoje | Onde |
|---|---|---|
| Importador DOCX → pacote `.lyceum` (títulos viram capítulos, parágrafos, negrito/itálico, listas, tabelas, links, imagens, notas de rodapé e de fim, metadados de `core.xml`) | **Pronto e testado** (3 testes passam) | `src/lib/lyceum/importers/docxImporter.ts`, `src/test/documentImporters.test.ts` |
| Tipo `docx` em `BookFormat`/`BookFileType` | Pronto | `src/lib/lyceum/schema/types.ts`, `src/types/LibraryTypes.ts` |
| Varredura da biblioteca e watcher (arquivos `.docx` nas pastas entram) | Pronto | `electron/services/file-service.ts` (`ALL_BOOK_EXTENSIONS`), `watcher-ignores.ts` |
| Abrir no leitor (convertido para um EPUB em cache na primeira abertura) | Pronto | `electron/services/reader-format-service.ts`, `src/features/library/model/readerFormats.ts` |
| Leitor de aprendizado (desktop) | Pronto | `src/core/language-learning/learningFormats.ts` |
| Filtro "DOCX" na biblioteca | Pronto | `src/pages/Library/components/FilterBar.tsx` |
| Kindle (USB converte para AZW3; e-mail envia direto) | Pronto | `src/features/kindle/kindleSendPlan.ts` |
| Google Drive (lista `.docx`) | Pronto | `electron/services/google-drive.ts` |
| **Aba Conversão**: livro DOCX da biblioteca não pode ser escolhido | **Bloqueado** | `src/contexts/conversionOptions.ts:48`: `supportedInputs` = epub, pdf, txt, html, cbz (deixa de fora também mobi, azw3, fb2, cbr) |
| **DOCX → PDF** | **Quebrado**: o PDF textual exige o caminho Chromium, que só é ativado para epub/html/txt; o DOCX cai no `PdfExporter`, que lança erro | `electron/services/conversion-service.ts:229` (`shouldUseChromiumPdf`) |
| **PDF Builder** | **Não aceita** (só PDF e imagens) | `src/pages/PdfBuilder/PdfBuilderPage.tsx:64` (`ACCEPTED`), `:240` (biblioteca só PDF), `electron/handlers/pdf-tools.handler.ts:27` (filtro do diálogo) |
| Capa/miniatura | **Não tem**: `generateThumbnail` só trata epub/cbz/azw3/kfx/pdf | `electron/services/document-processing.ts:362` |
| Metadados embutidos (título, autor, idioma) na biblioteca | **Não lê** | `electron/services/book-file-metadata.ts:552` (`readBookMetadataFromFile`) |
| Número de páginas na biblioteca | Não tem (fica 1) | — |
| Associação de arquivos (Abrir com… / duplo clique) | **Não registrado** | `electron-builder.json5` (`fileAssociations`, `linux.mimeTypes`), `electron/services/linux-file-associations.ts`, `packaging/linux/*.desktop`, `packaging/snap/local/lyceum.desktop` |
| Arquivos de bloqueio do Word (`~$Relatorio.docx`) | **Bug latente**: entram na biblioteca como livro corrompido | `electron/services/watcher-ignores.ts`, `library-service.ts` |
| Sincronização entre dispositivos | Não envia (só epub/pdf) | `src/features/device-sync/transferNames.ts:23` |
| Celular (biblioteca, leitor, leitor de aprendizado) | Não aceita (pdf/epub/txt) e o importador depende de `node:fs` + `jsdom` | `src/mobile/MobileApp.tsx:723`, `src/features/language-learning/browser/prepareInBrowser.ts:12` |
| Exportar **para** DOCX (Conversão, notas do Caderno) | Não existe | `src/lib/lyceum/exporters/` (sem `docxExporter`), `NotebookView.tsx:203` (só Markdown) |

Conclusão: o trabalho é sobretudo **destravar e completar**, não escrever um leitor de DOCX do zero. O único item realmente novo e grande é o exportador DOCX (fase 5).

## 2. Decisões que preciso de você

1. **Fidelidade do DOCX → PDF (PDF Builder e aba Conversão).** O importador lê a *estrutura* (títulos, parágrafos, tabelas), não o *layout* do Word (margens, fontes, cabeçalho/rodapé, numeração de página, colunas, caixas de texto). Opções:
   - **A. Só o pipeline interno** (DOCX → HTML → Chromium). Sem dependência. O PDF sai "relido" com o layout do Lyceum (tamanho de página e margens das opções de PDF). Bom para apostilas e textos; ruim para formulários, provas diagramadas e currículos.
   - **B. Interno + LibreOffice quando instalado** (`soffice --headless --convert-to pdf`). Fiel ao Word quando há LibreOffice; cai em A quando não há. Complica no Flatpak/Snap (sandbox) e é mais um caminho para testar.
   - **Recomendação: A agora, com B como fase opcional (fase 6).** No PDF Builder o que mais importa é escolher páginas, e A já resolve isso para material textual.
2. **Escopo de formatos irmãos.** `.doc` (binário antigo), `.odt` e `.rtf` não têm importador. Recomendo **ficar só em `.docx` (e `.docm`/`.dotx`, que são o mesmo formato)** e deixar os outros para depois.
3. **Exportar para DOCX** (fase 5): entra neste trabalho ou fica para outra versão? É o maior pedaço. Recomendo fazer **depois** das fases 1–4.
4. **DOCX nas pastas monitoradas.** Hoje qualquer `.docx` das pastas de origem já vira "livro". Se suas pastas têm documentos de trabalho, isso enche a biblioteca. Proposta: manter como está (já é o comportamento atual) e só ignorar os arquivos de bloqueio do Word; o status "Não é um livro" já existe para o resto.

## 3. Fases

### Fase 1: biblioteca completa (pequena)

- **Ignorar arquivos temporários do Office**: nomes que começam com `~$` e `.~lock.*#` em `watcher-ignores.ts` e nas varreduras de `library-service.ts`/`file-service.ts`. Teste em `watcher-ignores.test.ts`.
- **Metadados**: novo `docxFieldsFromFile` em `book-file-metadata.ts` lendo `docProps/core.xml` (título, autor, descrição, assunto, idioma, palavras-chave) e `docProps/app.xml`. Reaproveitar `readCoreMetadata` do importador (extrair para um módulo compartilhado em vez de duplicar). Passar pelo filtro de títulos-lixo (`Documento1`, `Microsoft Word - …`, nome de arquivo); `JUNK_PDF_TITLE` já cobre parte disso.
- **Páginas**: `docProps/app.xml` guarda `<Pages>` (contagem do Word na última gravação). Usar como `numPages` quando existir; senão, estimativa pelo texto (o pipeline de paginação já estima).
- **Capa**: em `document-processing.ts`, `generateDocxThumbnail` com esta ordem: `docProps/thumbnail.jpeg|png` (Word grava quando "Salvar miniatura" está ativo) → capa tipográfica padrão dos livros sem capa. Não usar "primeira imagem do documento" (costuma ser logotipo). Renderizar a primeira página no Chromium fica para depois: é caro numa varredura de centenas de arquivos.
- **Editar metadados e gravar no arquivo** (opcional nesta fase): `core.xml` é XML simples dentro do zip; dá para gravar título/autor como já se faz no EPUB. Se ficar de fora, a edição continua salvando só no banco.
- Testes: fixture DOCX com `core.xml`, `app.xml` e miniatura; teste de metadados e de capa.

### Fase 2: aba Conversão (pequena)

- `conversionOptions.ts`: incluir `docx` em `supportedInputs`. Aproveitar para incluir `mobi`, `azw`, `azw3`, `prc`, `fb2` e `cbr`, que têm importador registrado e estão barrados pelo mesmo motivo. Melhor ainda: derivar a lista dos importadores registrados (`createDefaultConversionRegistry().listInputFormats()`) para não dessincronizar de novo. Precisa confirmar que o registro pode ser importado no renderer sem puxar `node:fs`; se não puder, uma constante compartilhada com teste que compara as duas listas.
- `conversion-service.ts`: incluir `docx` (e os demais textuais: mobi, azw3, fb2) em `shouldUseChromiumPdf`. Isso conserta DOCX → PDF.
- `imagePresets.ts`: incluir `docx` em `IMAGE_BEARING_SOURCE_FORMATS` para as opções de imagem aparecerem (DOCX costuma ter imagens grandes).
- Conferir a pré-visualização (`output-preview.ts`) com DOCX de origem.
- Testes: `canConvertBook` para docx; teste de `shouldUseChromiumPdf`; conversão DOCX → EPUB/AZW3/TXT/HTML de ponta a ponta com a fixture.

### Fase 3: PDF Builder (média)

O Builder trabalha com páginas de PDF, então o DOCX entra **convertido para PDF temporário** e depois se comporta como qualquer PDF (miniaturas, rotação, seleção, localizador de exercícios).

- Novo IPC `tools:prepare-builder-source(path)` no main: se for `.docx`, roda `convertTextualToPdfWithChromium` para um PDF em `temp/lyceum-builder/<hash>.pdf` (cache por hash do arquivo, apagado ao sair) e devolve `{ pdfPath, pageCount }`.
- `PdfBuilderPage.tsx`: `ACCEPTED` ganha `docx`; `SourceFile` ganha `originalPath`/`originalKind` para mostrar "Relatório.docx · 12 páginas" e um selo "convertido"; estado de carregamento com progresso (a conversão leva segundos).
- Opções de página do PDF intermediário: usar o padrão da aba Conversão (A4, margens 20 mm) e oferecer, no item da fonte, "Tamanho da página" A4/Carta. Nada além disso para não poluir.
- Seletor da biblioteca: aceitar livros `docx` além de `pdf` (`:240`).
- Diálogo de arquivos (`pdf-tools.handler.ts:27`): "PDF, Word e imagens".
- Arrastar e soltar: `useFileDrop(ACCEPTED, …)` já usa a lista, basta incluir.
- i18n (pt-BR, en, es, fr, de) para os textos novos.
- Testes: unidade do preparo (cache por hash, erro de DOCX corrompido vira toast legível); teste de componente para o selo e o fluxo de adição.

### Fase 4: sistema e sincronização (pequena)

- **Associação de arquivos**: MIME `application/vnd.openxmlformats-officedocument.wordprocessingml.document` em `linux.mimeTypes` e `LYCEUM_MIME_TYPES` (subir `MIME_REVISION` para 3 para re-registrar), nos dois `.desktop` de `packaging/` e no manifesto do Flathub (metainfo). No Windows/Mac, **não** colocar em `fileAssociations`: aparecer em "Abrir com" é bom, mas virar o padrão do `.docx` no Windows seria intrusivo (é o mesmo motivo pelo qual mobi/fb2 são só Linux hoje).
- **Sincronização entre dispositivos**: só vale incluir `docx` em `PORTABLE_BOOK_EXTENSIONS` depois que o celular souber abrir (fase 7). Até lá, nada muda.
- **Kindle por e-mail**: o Send to Kindle aceita DOCX, e já está em `EMAIL_DIRECT_FORMATS`. Só conferir no aparelho.

### Fase 5: exportar para DOCX (grande, opcional, ver decisão 3)

- `src/lib/lyceum/exporters/docxExporter.ts` gerando WordprocessingML com `jszip` (já é dependência; sem biblioteca nova): `document.xml` a partir do HTML dos capítulos (h1–h6 → estilos Título 1–6, p, strong/em/u/s, sup/sub, listas com `numbering.xml`, tabelas, imagens em `word/media`, links, notas de rodapé), `styles.xml` mínimo, `core.xml` com metadados, quebra de página entre capítulos e sumário opcional (campo TOC).
- Registrar em `registry.ts`, adicionar `docx` aos `outputFormats` da aba Conversão com opções simples (tamanho de página, quebra por capítulo).
- **Caderno**: botão "Exportar como Word" ao lado do Markdown, reaproveitando o exportador (notas → HTML → DOCX).
- Testes: ida e volta DOCX → `.lyceum` → DOCX → `.lyceum` preservando capítulos, listas, tabelas, imagens e notas; abrir o resultado no LibreOffice em CI (`soffice --convert-to pdf` só para validar que abre) se o runner tiver.

### Fase 6: LibreOffice opcional para PDF fiel (opcional, ver decisão 1)

- Detectar `soffice` (PATH, `/usr/bin`, `C:\Program Files\LibreOffice`, `/Applications/LibreOffice.app`); nas Configurações › Conversão, "Usar LibreOffice para DOCX → PDF quando disponível".
- Usado pelo PDF Builder e pela aba Conversão; sem LibreOffice, cai no pipeline interno sem erro.
- Flatpak/Snap: não enxergam o `soffice` do sistema; mostrar a opção desativada com explicação.

### Fase 7: celular (média/grande, depois)

- O importador usa `node:fs` e `JSDOM`. No navegador dá para trocar por `DOMParser` + `jszip`, que funcionam igual: isolar a leitura de bytes (`Uint8Array` em vez de caminho) e o parser XML atrás de uma interface pequena e usar o mesmo código nos dois lados.
- Depois: `BrowserLearningFormat` ganha `docx`, `MobileApp.tsx` aceita `.docx`, o leitor do celular abre via EPUB gerado em memória e `PORTABLE_BOOK_EXTENSIONS` inclui `docx`.

## 4. Ordem sugerida e versões

| Versão | Conteúdo |
|---|---|
| 1.21.0 | Fases 1–4 (DOCX completo no desktop: biblioteca, conversão, PDF Builder, "Abrir com") |
| 1.22.0 | Fase 5 (exportar para DOCX) e, se aprovada, fase 6 |
| depois | Fase 7 (celular) |

Cada versão com notas em `releaseNotes.ts` (pt-BR/en), traduções nos 5 idiomas, `npm run check` verde e teste manual no app com 3 arquivos reais: um texto longo com títulos, um com tabelas e imagens, e um sem estilos de título (tudo "Normal": vira um capítulo só, então convém conferir se o leitor e o sumário se comportam bem).

## 5. Riscos

- **DOCX sem estilos de título** vira um único capítulo enorme. O leitor aguenta, mas a navegação fica pobre. Mitigação possível: tratar parágrafos curtos, em negrito e centralizados como título. Avaliar com arquivos reais antes de complicar.
- **Elementos que o importador ignora hoje**: caixas de texto (`txbxContent`), equações (OMML), cabeçalho/rodapé, comentários, controle de alterações (as exclusões já são descartadas, as inserções são mantidas). Equações são o caso mais provável em material de estudo; convertê-las para MathML é possível, mas fica fora deste plano.
- **Arquivos grandes** (dezenas de MB de imagens): a conversão no PDF Builder precisa de progresso e cancelamento. O `convertTextualToPdfWithChromium` já aceita `AbortSignal`.
- **Listas duplicadas de formatos** (pelo menos 8 lugares: `file-service` ×2, `reader-format-service`, `readerFormats`, `file-dialogs.handler`, `conversionOptions`, `learningFormats`, `transferNames`). Foi assim que o DOCX ficou meio suportado. Ao mexer, acrescentar testes que comparam as listas entre si, sem iniciar uma refatoração geral.
