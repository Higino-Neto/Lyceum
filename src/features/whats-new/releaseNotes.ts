import type { SupportedLanguageCode } from "../../i18n/config";
import devicesImage from "./images/1.38-devices.webp";
import deviceTransferImage from "./images/1.34-device-transfer.webp";
import filtersImage from "./images/1.34-filters.webp";
import dashboardImage from "./images/1.33-dashboard.webp";
import detailsImage from "./images/1.33-details.webp";
import contextMenuImage from "./images/1.32-context-menu.webp";
import metadataImage from "./images/1.30-metadata.webp";
import metadataBatchImage from "./images/1.30-metadata-batch.webp";
import printImage from "./images/1.29-print.webp";
import readerImage from "./images/1.29-reader.webp";
import saveImage from "./images/1.29-save.webp";
import bookProgressImage from "./images/1.27-book-progress.webp";
import categoriesImage from "./images/1.27-categories.webp";
import lightThemeImage from "./images/1.27-light-theme.webp";
import loggedBooksImage from "./images/1.27-logged-books.webp";

export type ReleaseNoteKind = "new" | "improved" | "fixed" | "removed";

/**
 * English and Portuguese are always written; other languages are optional and
 * fall back to English (see `localizedNote`).
 */
type Localized = { en: string; "pt-BR": string } & Partial<Record<SupportedLanguageCode, string>>;

export function localizedNote(text: Localized, language: SupportedLanguageCode): string {
  return text[language] ?? text.en;
}

export interface ReleaseNoteItem {
  kind: ReleaseNoteKind;
  text: Localized;
  /** Screenshot of the change (`images/<version>-<name>.webp`, at most 1000 px wide). */
  image?: string;
  /** GitHub name of who suggested it. */
  thanks?: string;
}

export interface ReleaseNote {
  version: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  title: Localized;
  items: ReleaseNoteItem[];
}

/**
 * Release history shown by the "What's new" dialog, newest first.
 * Add an entry here whenever `package.json` is bumped; entries newer than the
 * running app version are hidden until that version ships.
 */
export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: "1.40.0",
    date: "2026-12-31",
    title: { en: "Your Kindle words and a new Notes page", "pt-BR": "As palavras do seu Kindle e uma nova aba de Notas", es: "Las palabras de tu Kindle y una nueva página de Notas", fr: "Les mots de votre Kindle et une nouvelle page Notes", de: "Deine Kindle-Wörter und eine neue Notizen-Seite" },
    items: [
      { kind: "new", text: { en: "Beta: the words you looked up on your Kindle, by language, to learn or mastered, by when you looked them up. Open one to see its meaning and every sentence you met it in, mark it as mastered, or copy the list with meanings and sentences. Turn on “New Notes page” in Settings → Beta features, connect the Kindle and open Notes → Vocabulary.", "pt-BR": "Beta: as palavras que você consultou no Kindle, por idioma, a aprender ou já aprendidas, pela data da consulta. Abra uma para ver o significado e todas as frases em que ela apareceu, marque como já sabida ou copie a lista com significados e frases. Ligue “Nova aba de Notas” em Configurações → Recursos beta, conecte o Kindle e abra Notas → Vocabulário.", es: "Beta: las palabras que consultaste en el Kindle, por idioma, por aprender o ya aprendidas, según la fecha de consulta. Abre una para ver su significado y todas las frases en que apareció, márcala como sabida o copia la lista con significados y frases. Activa “Nueva página de Notas” en Ajustes → Funciones beta y conecta el Kindle.", fr: "Bêta : les mots cherchés sur votre Kindle, par langue, à apprendre ou acquis, selon la date de recherche. Ouvrez-en un pour voir son sens et toutes les phrases où il est apparu, marquez-le comme acquis ou copiez la liste avec sens et phrases. Activez « Nouvelle page Notes » dans Paramètres → Fonctionnalités bêta et connectez le Kindle.", de: "Beta: die auf dem Kindle nachgeschlagenen Wörter, nach Sprache, zu lernen oder gelernt, nach dem Datum des Nachschlagens. Öffne eines, um Bedeutung und alle Sätze zu sehen, markiere es als gelernt oder kopiere die Liste mit Bedeutungen und Sätzen. Schalte „Neue Notizen-Seite“ unter Einstellungen → Beta-Funktionen ein und schließe den Kindle an." } },
      { kind: "new", text: { en: "Meanings come in the language of the app, from dictionaries that work without the internet. Portuguese words get definitions in Portuguese.", "pt-BR": "Os significados aparecem no idioma do app, com dicionários que funcionam sem internet. Palavras em português têm definições em português.", es: "Los significados aparecen en el idioma de la aplicación, con diccionarios que funcionan sin internet. Las palabras en portugués tienen definiciones en portugués.", fr: "Les sens apparaissent dans la langue de l’application, avec des dictionnaires utilisables sans internet. Les mots portugais ont des définitions en portugais.", de: "Bedeutungen erscheinen in der Sprache der App, aus Wörterbüchern, die ohne Internet funktionieren. Portugiesische Wörter haben Definitionen auf Portugiesisch." } },
      { kind: "new", text: { en: "Beta: your notes on a wall of sticky notes, by book and chapter. A note opens and is written right there, and can quote passages.", "pt-BR": "Beta: suas notas em um mural de post-its, por livro e capítulo. A nota abre e é escrita ali mesmo, e pode citar trechos.", es: "Beta: tus notas en un mural de post-its, por libro y capítulo. La nota se abre y se escribe ahí mismo, y puede citar pasajes.", fr: "Bêta : vos notes sur un mur de post-it, par livre et chapitre. La note s’ouvre et s’écrit sur place, et peut citer des passages.", de: "Beta: deine Notizen als Haftzettel an einer Wand, nach Buch und Kapitel. Eine Notiz öffnet sich direkt dort, wird dort geschrieben und kann Stellen zitieren." } },
      { kind: "improved", text: { en: "Connecting the Kindle again brings only what is new. What you wrote, deleted or marked as mastered here stays, and a passage marked longer updates its note.", "pt-BR": "Conectar o Kindle de novo traz só o que é novo. O que você escreveu, apagou ou marcou como já sabido aqui continua assim, e um trecho aumentado atualiza a nota dele.", es: "Al volver a conectar el Kindle llega solo lo nuevo. Lo que escribiste, borraste o marcaste como sabido aquí se mantiene, y un pasaje ampliado actualiza su nota.", fr: "Rebrancher le Kindle n’apporte que les nouveautés. Ce que vous avez écrit, supprimé ou marqué comme acquis ici reste, et un passage agrandi met à jour sa note.", de: "Schließt du den Kindle wieder an, kommt nur Neues dazu. Was du hier geschrieben, gelöscht oder als gelernt markiert hast, bleibt, und eine erweiterte Stelle aktualisiert ihre Notiz." } },
    ],
  },
  {
    version: "1.39.0",
    date: "2026-12-30",
    title: { en: "All your devices in one place", "pt-BR": "Todos os seus dispositivos em um lugar", es: "Todos tus dispositivos en un lugar", fr: "Tous vos appareils au même endroit", de: "Alle deine Geräte an einem Ort" },
    items: [
      { kind: "new", image: devicesImage, text: { en: "Devices replaces USB devices in the library. Each Kindle, Kobo or other e-reader has its own page and name, and Lyceum remembers its last books when it is unplugged.", "pt-BR": "Dispositivos entra no lugar de Dispositivos USB na biblioteca. Cada Kindle, Kobo ou outro leitor tem página e nome próprios, e o Lyceum lembra os últimos livros dele quando está desconectado.", es: "Dispositivos sustituye a Dispositivos USB en la biblioteca. Cada Kindle, Kobo u otro lector tiene su página y su nombre, y Lyceum recuerda sus últimos libros cuando está desconectado.", fr: "Appareils remplace Appareils USB dans la bibliothèque. Chaque Kindle, Kobo ou autre liseuse a sa page et son nom, et Lyceum se souvient de ses derniers livres une fois débranchée.", de: "Geräte ersetzt USB-Geräte in der Bibliothek. Jeder Kindle, Kobo oder andere E-Reader hat eine eigene Seite und einen Namen, und Lyceum merkt sich die letzten Bücher, wenn er abgesteckt ist." } },
      { kind: "new", text: { en: "Send to, in the right-click menu, lists your devices. Copy or move is asked there too; choose a default in the settings.", "pt-BR": "Enviar para, no menu do botão direito, lista os seus dispositivos. Copiar ou mover também é perguntado ali; escolha um padrão nas configurações.", es: "Enviar a, en el menú del clic derecho, muestra tus dispositivos. Ahí también se pregunta si copiar o mover; elige una opción predeterminada en los ajustes.", fr: "Envoyer vers, dans le menu du clic droit, liste vos appareils. Copier ou déplacer y est aussi demandé ; choisissez une option par défaut dans les réglages.", de: "Senden an im Kontextmenü zeigt deine Geräte. Auch dort wird gefragt, ob kopiert oder verschoben wird; den Standard wählst du in den Einstellungen." } },
      { kind: "new", text: { en: "Beta: your phone and other computers show their books in Devices. Send books to them or bring books from them, up to 50 MB each; what is asked while a device is off waits for it. Turn on “Phone and other computers” in Settings → Beta features, and Devices in the phone's settings.", "pt-BR": "Beta: o celular e os outros computadores mostram os livros deles em Dispositivos. Envie livros para eles ou traga livros de lá, até 50 MB cada; o que for pedido com o dispositivo desligado espera por ele. Ligue “Celular e outros computadores” em Configurações → Recursos beta, e Dispositivos nos ajustes do celular.", es: "Beta: el teléfono y los otros ordenadores muestran sus libros en Dispositivos. Envíales libros o trae los suyos, hasta 50 MB cada uno; lo que pidas con el dispositivo apagado lo espera. Activa la opción en Ajustes → Funciones beta, y Dispositivos en los ajustes del teléfono.", fr: "Bêta : le téléphone et les autres ordinateurs montrent leurs livres dans Appareils. Envoyez-leur des livres ou récupérez les leurs, jusqu’à 50 Mo chacun ; ce qui est demandé à un appareil éteint l’attend. Activez l’option dans Paramètres → Fonctionnalités bêta, et Appareils dans les réglages du téléphone.", de: "Beta: Das Handy und andere Computer zeigen ihre Bücher unter Geräte. Sende ihnen Bücher oder hole welche von dort, je bis 50 MB; was du von einem ausgeschalteten Gerät anforderst, wartet auf es. Schalte die Option unter Einstellungen → Beta-Funktionen ein, und Geräte in den Einstellungen des Handys." } },
      { kind: "improved", text: { en: "Signing out affects only this computer. Your phone and other computers stay signed in.", "pt-BR": "Sair da conta vale só para este computador. O celular e os outros computadores continuam conectados.", es: "Cerrar sesión afecta solo a este ordenador. El teléfono y los demás ordenadores siguen conectados.", fr: "La déconnexion ne concerne que cet ordinateur. Le téléphone et les autres ordinateurs restent connectés.", de: "Abmelden gilt nur für diesen Computer. Handy und andere Computer bleiben angemeldet." } },
      { kind: "removed", text: { en: "The old folder grid, already marked as deprecated, is gone. Folders stay in the sidebar.", "pt-BR": "A antiga grade de pastas, já marcada como obsoleta, saiu. As pastas continuam na barra lateral.", es: "La antigua cuadrícula de carpetas, ya marcada como obsoleta, se ha eliminado. Las carpetas siguen en la barra lateral.", fr: "L’ancienne grille de dossiers, déjà signalée comme obsolète, a été retirée. Les dossiers restent dans la barre latérale.", de: "Das alte Ordnerraster, schon als veraltet markiert, ist entfernt. Die Ordner bleiben in der Seitenleiste." } },
    ],
  },
  {
    version: "1.37.0",
    date: "2026-12-30",
    title: { en: "One book, all its files", "pt-BR": "Um livro, todos os seus arquivos", es: "Un libro, todos sus archivos", fr: "Un livre, tous ses fichiers", de: "Ein Buch, alle seine Dateien" },
    items: [
      { kind: "new", text: { en: "Find duplicates joins many books at once. The certain groups come chosen, the others say what to check, and one click undoes everything. Your files stay where they are.", "pt-BR": "Encontrar duplicados junta muitos livros de uma vez. Os grupos certos já vêm marcados, os outros dizem o que conferir, e um clique desfaz tudo. Seus arquivos ficam onde estão.", es: "Buscar duplicados une muchos libros a la vez. Los grupos seguros ya vienen marcados, los demás dicen qué revisar, y un clic lo deshace todo. Tus archivos se quedan donde están.", fr: "La recherche de doublons réunit plusieurs livres à la fois. Les groupes certains sont déjà cochés, les autres indiquent quoi vérifier, et un clic annule tout. Vos fichiers restent à leur place.", de: "Die Duplikatsuche führt viele Bücher auf einmal zusammen. Sichere Gruppen sind schon ausgewählt, die anderen sagen, was zu prüfen ist, und ein Klick macht alles rückgängig. Deine Dateien bleiben, wo sie sind." }, thanks: "iirGithub" },
      { kind: "new", text: { en: "A book with several files has one set of details for all of them. Change a field in a single file and only that field goes its own way. A file that is separated gets back its original details.", "pt-BR": "Um livro com vários arquivos tem os mesmos dados para todos eles. Mude um campo em um só arquivo e apenas esse campo fica diferente. Um arquivo separado recupera os dados originais.", es: "Un libro con varios archivos comparte los mismos datos entre todos. Cambia un campo en un solo archivo y únicamente ese campo será distinto. Un archivo separado recupera sus datos originales.", fr: "Un livre à plusieurs fichiers partage les mêmes informations entre tous. Modifiez un champ dans un seul fichier et seul ce champ sera différent. Un fichier séparé retrouve ses informations d’origine.", de: "Ein Buch mit mehreren Dateien hat gemeinsame Angaben für alle. Änderst du ein Feld in nur einer Datei, weicht nur dieses Feld ab. Eine getrennte Datei bekommt ihre ursprünglichen Angaben zurück." } },
      { kind: "new", text: { en: "USB devices: a mark shows which books are already in your library, with a filter for each side.", "pt-BR": "Dispositivos USB: uma marca mostra quais livros já estão na sua biblioteca, com um filtro para cada lado.", es: "Dispositivos USB: una marca muestra qué libros ya están en tu biblioteca, con un filtro para cada lado.", fr: "Appareils USB : une marque indique les livres déjà dans votre bibliothèque, avec un filtre pour chaque côté.", de: "USB-Geräte: Eine Markierung zeigt, welche Bücher schon in deiner Bibliothek sind, mit einem Filter für beide Seiten." } },
      { kind: "new", text: { en: "Table: right-click a column to sort, hide or move it. Column borders are visible, and Type lists every format of the book.", "pt-BR": "Tabela: clique com o botão direito numa coluna para ordenar, esconder ou mover. As bordas das colunas aparecem, e Tipo lista todos os formatos do livro.", es: "Tabla: haz clic derecho en una columna para ordenarla, ocultarla o moverla. Los bordes se ven, y Tipo muestra todos los formatos del libro.", fr: "Tableau : clic droit sur une colonne pour la trier, la masquer ou la déplacer. Les bordures sont visibles, et Type indique tous les formats du livre.", de: "Tabelle: Rechtsklick auf eine Spalte zum Sortieren, Ausblenden oder Verschieben. Die Spaltenränder sind sichtbar, und Typ nennt alle Formate des Buchs." } },
      { kind: "new", text: { en: "Logged books: see and delete each reading entry, edit the details, or delete the whole record.", "pt-BR": "Livros registrados: veja e apague cada registro de leitura, edite os dados ou apague o livro inteiro.", es: "Libros registrados: mira y borra cada registro de lectura, edita los datos o borra el libro entero.", fr: "Livres enregistrés : consultez et supprimez chaque lecture, modifiez les détails ou supprimez la fiche entière.", de: "Erfasste Bücher: Sieh und lösche einzelne Leseeinträge, bearbeite die Angaben oder lösche den ganzen Eintrag." } },
      { kind: "new", text: { en: "Reader: a translate button for a word or phrase that comes to mind.", "pt-BR": "Leitor: um botão de tradução para uma palavra ou frase que vier à cabeça.", es: "Lector: un botón para traducir una palabra o frase que te venga a la mente.", fr: "Lecteur : un bouton pour traduire un mot ou une phrase qui vous vient à l’esprit.", de: "Reader: ein Knopf zum Übersetzen für ein Wort oder einen Satz, der dir gerade einfällt." } },
      { kind: "new", text: { en: "Kindle notes (beta, in Settings → Beta features): bring the highlights, notes and Vocabulary Builder words of a Kindle into Notes, with each book.", "pt-BR": "Notas do Kindle (beta, em Configurações → Recursos beta): traga os destaques, as notas e as palavras do Vocabulary Builder de um Kindle para as Notas, junto de cada livro.", es: "Notas del Kindle (beta, en Configuración → Funciones beta): trae a Notas los subrayados, las notas y las palabras del Vocabulary Builder de un Kindle, junto a cada libro.", fr: "Notes Kindle (bêta, dans Paramètres → Fonctionnalités bêta) : récupérez dans Notes les surlignages, les notes et les mots du Vocabulary Builder d’un Kindle, avec chaque livre.", de: "Kindle-Notizen (Beta, in Einstellungen → Beta-Funktionen): Hole Markierungen, Notizen und Wörter aus dem Vocabulary Builder eines Kindle in die Notizen, beim jeweiligen Buch." } },
      { kind: "improved", text: { en: "PDF editor: drawing is not interrupted by handles, a click puts the cursor inside the text, and unsaved edits come back if you leave the page.", "pt-BR": "Editor de PDF: desenhar não é mais interrompido pelas alças, um clique põe o cursor dentro do texto, e o que não foi salvo volta se você sair da tela.", es: "Editor de PDF: dibujar ya no se interrumpe con los controles, un clic pone el cursor dentro del texto, y lo no guardado vuelve si sales de la página.", fr: "Éditeur PDF : le dessin n’est plus interrompu par les poignées, un clic place le curseur dans le texte, et les modifications non enregistrées reviennent si vous quittez la page.", de: "PDF-Editor: Beim Zeichnen stören keine Griffe mehr, ein Klick setzt den Cursor in den Text, und nicht gespeicherte Änderungen kommen zurück, wenn du die Seite verlässt." } },
      { kind: "improved", text: { en: "The first run starts with your books: drop them in the library, or link a folder. No account is needed.", "pt-BR": "O primeiro uso começa pelos seus livros: solte-os na biblioteca ou vincule uma pasta. Não precisa de conta.", es: "El primer uso empieza por tus libros: suéltalos en la biblioteca o vincula una carpeta. No hace falta una cuenta.", fr: "Le premier lancement commence par vos livres : déposez-les dans la bibliothèque ou liez un dossier. Aucun compte n’est nécessaire.", de: "Der erste Start beginnt mit deinen Büchern: Lege sie in der Bibliothek ab oder verknüpfe einen Ordner. Ein Konto ist nicht nötig." } },
      { kind: "improved", text: { en: "Downloaded books show up in the library by themselves.", "pt-BR": "Livros baixados aparecem sozinhos na biblioteca.", es: "Los libros descargados aparecen solos en la biblioteca.", fr: "Les livres téléchargés apparaissent d’eux-mêmes dans la bibliothèque.", de: "Heruntergeladene Bücher erscheinen von selbst in der Bibliothek." } },
      { kind: "improved", text: { en: "Deleted books go to the system trash. If that is not possible, nothing is deleted.", "pt-BR": "Livros excluídos vão para a lixeira do sistema. Se isso não for possível, nada é apagado.", es: "Los libros eliminados van a la papelera del sistema. Si no es posible, no se borra nada.", fr: "Les livres supprimés vont dans la corbeille du système. Si ce n’est pas possible, rien n’est supprimé.", de: "Gelöschte Bücher landen im Papierkorb des Systems. Ist das nicht möglich, wird nichts gelöscht." } },
      { kind: "improved", text: { en: "The metadata editor searches the web from beside the title, with the name you typed.", "pt-BR": "O editor de metadados busca na web ao lado do título, com o nome que você escreveu.", es: "El editor de metadatos busca en la web junto al título, con el nombre que escribiste.", fr: "L’éditeur de métadonnées cherche sur le web à côté du titre, avec le nom que vous avez saisi.", de: "Der Metadaten-Editor sucht direkt neben dem Titel im Web, mit dem Namen, den du eingegeben hast." } },
      { kind: "fixed", text: { en: "PDFs with JPEG 2000 images no longer open as blank pages.", "pt-BR": "PDFs com imagens JPEG 2000 não abrem mais com páginas em branco.", es: "Los PDF con imágenes JPEG 2000 ya no se abren con páginas en blanco.", fr: "Les PDF contenant des images JPEG 2000 ne s’ouvrent plus avec des pages blanches.", de: "PDFs mit JPEG-2000-Bildern öffnen sich nicht mehr mit leeren Seiten." } },
      { kind: "fixed", text: { en: "A book opened from the file manager no longer gets the cover of another one, and a renamed book keeps its record.", "pt-BR": "Um livro aberto pelo gerenciador de arquivos não fica mais com a capa de outro, e um livro renomeado mantém o seu registro.", es: "Un libro abierto desde el gestor de archivos ya no recibe la portada de otro, y un libro renombrado conserva su registro.", fr: "Un livre ouvert depuis le gestionnaire de fichiers ne prend plus la couverture d’un autre, et un livre renommé garde sa fiche.", de: "Ein aus dem Dateimanager geöffnetes Buch bekommt kein fremdes Cover mehr, und ein umbenanntes Buch behält seinen Eintrag." } },
    ],
  },
  {
    version: "1.36.0",
    date: "2026-12-28",
    title: { en: "Your Kindle, from the library", "pt-BR": "O seu Kindle, pela biblioteca", es: "Tu Kindle, desde la biblioteca", fr: "Votre Kindle, depuis la bibliothèque", de: "Dein Kindle, aus der Bibliothek" },
    items: [
      { kind: "new", text: { en: "A connected Kindle: edit the title, author and cover of the books on it, straight from the library. A book without a cover can get one from the web, and it shows on the lock screen. Books with copy protection stay as they are.", "pt-BR": "Kindle conectado: edite o título, o autor e a capa dos livros que estão nele, direto na biblioteca. Um livro sem capa pode ganhar uma da internet, que aparece na tela de bloqueio. Livros com proteção contra cópia ficam como estão.", es: "Kindle conectado: edita el título, el autor y la portada de sus libros, directamente desde la biblioteca. Un libro sin portada puede recibir una de internet, que aparece en la pantalla de bloqueo. Los libros con protección contra copia quedan como están.", fr: "Kindle connecté : modifiez le titre, l'auteur et la couverture de ses livres, directement depuis la bibliothèque. Un livre sans couverture peut en recevoir une du web, visible sur l'écran de veille. Les livres protégés contre la copie restent tels quels.", de: "Verbundener Kindle: Bearbeite Titel, Autor und Cover der Bücher darauf direkt in der Bibliothek. Ein Buch ohne Cover kann eines aus dem Netz bekommen, das auf dem Sperrbildschirm erscheint. Bücher mit Kopierschutz bleiben unverändert." } },
      { kind: "new", text: { en: "Books with more than one format: click a format to leave it out. Converting, sending and removing act only on the marked ones.", "pt-BR": "Livros com mais de um formato: clique num formato para deixá-lo de fora. Converter, enviar e remover agem só nos marcados.", es: "Libros con más de un formato: haz clic en un formato para dejarlo fuera. Convertir, enviar y quitar actúan solo sobre los marcados.", fr: "Livres en plusieurs formats : cliquez sur un format pour l'écarter. Convertir, envoyer et retirer n'agissent que sur ceux qui sont marqués.", de: "Bücher mit mehreren Formaten: Klicke auf ein Format, um es auszunehmen. Umwandeln, Senden und Entfernen wirken nur auf die markierten." } },
      { kind: "improved", text: { en: "Updates download several times faster: the file now comes in parallel parts.", "pt-BR": "As atualizações baixam várias vezes mais rápido: o arquivo agora vem em partes paralelas.", es: "Las actualizaciones se descargan varias veces más rápido: el archivo ahora llega en partes paralelas.", fr: "Les mises à jour se téléchargent plusieurs fois plus vite : le fichier arrive désormais en parties parallèles.", de: "Updates laden um ein Vielfaches schneller: Die Datei kommt jetzt in parallelen Teilen." } },
      { kind: "improved", text: { en: "Page numbers on the Kindle are now estimated by default, close to those of a printed edition. The count inside the book is only used when it makes sense.", "pt-BR": "Os números de página no Kindle agora são estimados por padrão, próximos aos de uma edição impressa. A contagem que vem no livro só é usada quando faz sentido.", es: "Los números de página en el Kindle ahora se estiman por defecto, cercanos a los de una edición impresa. El recuento del propio libro solo se usa cuando tiene sentido.", fr: "Les numéros de page sur le Kindle sont désormais estimés par défaut, proches de ceux d'une édition imprimée. Le nombre indiqué dans le livre ne sert que s'il est plausible.", de: "Seitenzahlen auf dem Kindle werden jetzt standardmäßig geschätzt, nahe an einer gedruckten Ausgabe. Die Zählung im Buch wird nur verwendet, wenn sie plausibel ist." } },
      { kind: "fixed", text: { en: "Send to Kindle no longer opens a second side panel over the first.", "pt-BR": "Enviar para o Kindle não abre mais um segundo painel lateral por cima do primeiro.", es: "Enviar al Kindle ya no abre un segundo panel lateral sobre el primero.", fr: "Envoyer vers le Kindle n'ouvre plus un second panneau latéral par-dessus le premier.", de: "„An Kindle senden“ öffnet kein zweites Seitenfenster mehr über dem ersten." } },
      { kind: "fixed", text: { en: "In a library without folders, there is a way back from the books of a connected device.", "pt-BR": "Numa biblioteca sem pastas, agora dá para voltar dos livros de um dispositivo conectado.", es: "En una biblioteca sin carpetas, ahora se puede volver desde los libros de un dispositivo conectado.", fr: "Dans une bibliothèque sans dossiers, il est désormais possible de revenir depuis les livres d'un appareil connecté.", de: "In einer Bibliothek ohne Ordner führt jetzt ein Weg von den Büchern eines verbundenen Geräts zurück." } },
      { kind: "fixed", text: { en: "Adding a cover to a Kindle book that had none now works, and keeps its pictures in place.", "pt-BR": "Pôr uma capa num livro do Kindle que não tinha nenhuma agora funciona, e as imagens dele continuam no lugar.", es: "Añadir una portada a un libro de Kindle que no tenía ahora funciona, y sus imágenes siguen en su sitio.", fr: "Ajouter une couverture à un livre Kindle qui n'en avait pas fonctionne désormais, et ses images restent en place.", de: "Ein Cover zu einem Kindle-Buch ohne Cover hinzuzufügen funktioniert jetzt, und die Bilder bleiben an ihrem Platz." } },
    ],
  },
  {
    version: "1.35.0",
    date: "2026-12-27",
    title: { en: "Updates you can follow", "pt-BR": "Atualizações que dá para acompanhar", es: "Actualizaciones que puedes seguir", fr: "Des mises à jour que l'on peut suivre", de: "Updates zum Mitverfolgen" },
    items: [
      { kind: "new", text: { en: "Linux (deb/rpm): the Updates tab shows the installation log live, and Lyceum now asks before restarting in the new version.", "pt-BR": "Linux (deb/rpm): a aba Atualizações mostra o registro da instalação ao vivo, e o Lyceum agora pergunta antes de reiniciar na versão nova.", es: "Linux (deb/rpm): la pestaña Actualizaciones muestra el registro de la instalación en vivo, y Lyceum ahora pregunta antes de reiniciar en la nueva versión.", fr: "Linux (deb/rpm) : l'onglet Mises à jour affiche le journal de l'installation en direct, et Lyceum demande désormais avant de redémarrer dans la nouvelle version.", de: "Linux (deb/rpm): Der Tab „Updates“ zeigt das Installationsprotokoll live, und Lyceum fragt jetzt, bevor es in der neuen Version neu startet." } },
      { kind: "new", text: { en: "For those who work on Lyceum on Linux: update the installed app from the folder with the source code, without the terminal.", "pt-BR": "Para quem mexe no Lyceum no Linux: atualize o app instalado a partir da pasta com o código-fonte, sem o terminal.", es: "Para quien trabaja en Lyceum en Linux: actualiza la aplicación instalada desde la carpeta con el código fuente, sin la terminal.", fr: "Pour celles et ceux qui travaillent sur Lyceum sous Linux : mettez à jour l'application installée depuis le dossier du code source, sans le terminal.", de: "Für alle, die unter Linux an Lyceum arbeiten: Aktualisiere die installierte App aus dem Ordner mit dem Quellcode, ohne Terminal." } },
      { kind: "improved", text: { en: "The library's Filters button is easier to see and no longer sits against the edge.", "pt-BR": "O botão Filtros da biblioteca está mais visível e não fica mais colado na borda.", es: "El botón Filtros de la biblioteca se ve mejor y ya no está pegado al borde.", fr: "Le bouton Filtres de la bibliothèque est plus visible et n'est plus collé au bord.", de: "Der Filter-Knopf der Bibliothek ist besser zu sehen und klebt nicht mehr am Rand." } },
    ],
  },
  {
    version: "1.34.1",
    date: "2026-12-26",
    title: {
      en: "Your e-reader is one drag away",
      "pt-BR": "Seu leitor digital a um arrastar de distância",
      es: "Tu lector, a un arrastre de distancia",
      fr: "Votre liseuse à portée de souris",
      de: "Ihr E-Reader ist nur einen Mausklick entfernt",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Drag books between your folders and a Kindle, a Kobo or another e-reader, both ways and many at once, to copy or move them. What the device does not open is converted on the way.",
          "pt-BR": "Arraste livros entre as suas pastas e um Kindle, um Kobo ou outro leitor, nos dois sentidos e vários de uma vez, para copiar ou mover. O que o dispositivo não abre é convertido no caminho.",
          es: "Arrastra libros entre tus carpetas y un Kindle, un Kobo u otro lector, en ambos sentidos y varios a la vez, para copiarlos o moverlos. Lo que el dispositivo no abre se convierte por el camino.",
          fr: "Faites glisser des livres entre vos dossiers et une Kindle, une Kobo ou une autre liseuse, dans les deux sens et plusieurs à la fois, pour les copier ou les déplacer. Ce que l’appareil n’ouvre pas est converti au passage.",
          de: "Bücher zwischen Ordnern und einem Kindle, Kobo oder anderen E-Reader hin- und herziehen, auch viele auf einmal, zum Kopieren oder Verschieben. Was das Gerät nicht öffnet, wird dabei umgewandelt.",
        },
        image: deviceTransferImage,
      },
      {
        kind: "new",
        text: {
          en: "A Devices tab in the settings, with the transfer options and what each e-reader opens.",
          "pt-BR": "Uma aba Dispositivos nas configurações, com as opções de transferência e o que cada leitor abre.",
          es: "Una pestaña Dispositivos en los ajustes, con las opciones de transferencia y lo que abre cada lector.",
          fr: "Un onglet Appareils dans les paramètres, avec les options de transfert et ce que chaque liseuse ouvre.",
          de: "Ein Bereich „Geräte“ in den Einstellungen mit den Übertragungsoptionen und den Formaten, die jeder E-Reader öffnet.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Searching the books of a device is immediate and forgives accents and typing mistakes. In the library, they come in a group of their own.",
          "pt-BR": "Pesquisar os livros de um dispositivo é imediato e perdoa acentos e erros de digitação. Na biblioteca, eles aparecem em um grupo próprio.",
          es: "Buscar los libros de un dispositivo es inmediato y perdona acentos y erratas. En la biblioteca aparecen en su propio grupo.",
          fr: "La recherche dans les livres d’un appareil est immédiate et tolère les accents et les fautes de frappe. Dans la bibliothèque, ils ont leur propre groupe.",
          de: "Die Suche in den Büchern eines Geräts ist sofort da und verzeiht fehlende Akzente und Tippfehler. In der Bibliothek stehen sie in einer eigenen Gruppe.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "All filters now live in one button, look the same and can be pinned to the bar. With nothing chosen, every book is shown.",
          "pt-BR": "Todos os filtros agora ficam em um só botão, têm a mesma aparência e podem ser fixados na barra. Sem nada escolhido, todos os livros aparecem.",
          es: "Todos los filtros están ahora en un solo botón, tienen el mismo aspecto y se pueden fijar en la barra. Sin nada elegido, se muestran todos los libros.",
          fr: "Tous les filtres sont réunis dans un seul bouton, avec la même apparence, et peuvent être épinglés à la barre. Sans choix, tous les livres s’affichent.",
          de: "Alle Filter stecken jetzt in einer Schaltfläche, sehen gleich aus und lassen sich an die Leiste heften. Ohne Auswahl werden alle Bücher gezeigt.",
        },
        image: filtersImage,
      },
      {
        kind: "improved",
        text: {
          en: "Ctrl and the mouse wheel go through every size, from the table to the largest covers, like a file explorer.",
          "pt-BR": "Ctrl com a roda do mouse passa por todos os tamanhos, da tabela às capas maiores, como em um explorador de arquivos.",
          es: "Ctrl con la rueda del ratón recorre todos los tamaños, de la tabla a las portadas más grandes, como en un explorador de archivos.",
          fr: "Ctrl et la molette parcourent toutes les tailles, du tableau aux plus grandes couvertures, comme dans un explorateur de fichiers.",
          de: "Strg und Mausrad gehen durch alle Größen, von der Tabelle bis zu den größten Covern, wie in einem Dateimanager.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The side panels match the rest of the library, and buttons no longer jump when pressed.",
          "pt-BR": "Os painéis laterais combinam com o resto da biblioteca, e os botões não pulam mais ao serem clicados.",
          es: "Los paneles laterales combinan con el resto de la biblioteca, y los botones ya no saltan al pulsarlos.",
          fr: "Les panneaux latéraux s’accordent au reste de la bibliothèque, et les boutons ne sautent plus au clic.",
          de: "Die Seitenleisten passen zum Rest der Bibliothek, und Schaltflächen springen beim Klicken nicht mehr.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Adjusting a cover changes it everywhere at once, and in the file of the book too.",
          "pt-BR": "Ajustar uma capa muda ela em todos os lugares de uma vez, e no arquivo do livro também.",
          es: "Ajustar una portada la cambia en todas partes a la vez, y también en el archivo del libro.",
          fr: "Ajuster une couverture la change partout à la fois, et aussi dans le fichier du livre.",
          de: "Ein angepasstes Cover ändert sich überall zugleich, auch in der Datei des Buchs.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Giant covers flashed on the screen while searching, and options of the reader disappeared in the side preview.",
          "pt-BR": "Capas gigantes piscavam na tela durante a pesquisa, e opções do leitor sumiam na prévia lateral.",
          es: "Aparecían portadas gigantes al buscar, y opciones del lector desaparecían en la vista lateral.",
          fr: "Des couvertures géantes apparaissaient pendant la recherche, et des options du lecteur disparaissaient dans l’aperçu latéral.",
          de: "Beim Suchen blitzten riesige Cover auf, und in der seitlichen Vorschau verschwanden Optionen des Readers.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Security updates in the libraries the app is built with.",
          "pt-BR": "Atualizações de segurança nas bibliotecas usadas pelo aplicativo.",
          es: "Actualizaciones de seguridad en las bibliotecas que usa la aplicación.",
          fr: "Mises à jour de sécurité des bibliothèques utilisées par l’application.",
          de: "Sicherheitsupdates der Bibliotheken, auf denen die App aufbaut.",
        },
      },
    ],
  },
  {
    version: "1.33.0",
    date: "2026-12-26",
    title: {
      en: "A library that works like an explorer",
      "pt-BR": "Uma biblioteca que funciona como um explorador",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "The details panel was redesigned: a big cover, stars and reading status on top, synopsis, tags and a tab for each file. It stays open like a file explorer, with the folder or the library when nothing is selected.",
          "pt-BR": "O painel de detalhes foi refeito: capa grande, estrelas e etapa de leitura no topo, sinopse, tags e uma aba para cada arquivo. Ele fica aberto como em um explorador de arquivos, com a pasta ou a biblioteca quando nada está selecionado.",
        },
        image: detailsImage,
      },
      {
        kind: "new",
        text: {
          en: "Selecting books works like a file explorer: Ctrl and Shift, dragging a box, arrow keys, copy and paste between folders, and the totals of the selection in the panel.",
          "pt-BR": "Selecionar livros funciona como em um explorador de arquivos: Ctrl e Shift, caixa de seleção com o mouse, setas, copiar e colar entre pastas e os totais da seleção no painel.",
        },
      },
      {
        kind: "new",
        text: {
          en: "The new converter is now the standard one. The classic one can be chosen in the settings and takes over when the new one cannot do a conversion.",
          "pt-BR": "O novo conversor agora é o padrão. O clássico pode ser escolhido nas configurações e entra em ação quando o novo não consegue fazer uma conversão.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Books without a cover get a cloth-bound one with the title and the author.",
          "pt-BR": "Livros sem capa ganham uma encadernação de tecido com o título e o autor.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Comics open without a border, and any book can be read that way from Appearance. Margins now go down to zero.",
          "pt-BR": "Quadrinhos abrem sem borda, e qualquer livro pode ser lido assim pela Aparência. As margens agora vão até zero.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "A friendlier start: every card of the dashboard says what it is for and what to do first, and the sign-in screen offers using the app without an account.",
          "pt-BR": "Um começo mais amigável: cada cartão do painel inicial diz para que serve e qual é o primeiro passo, e a tela de entrada oferece usar o aplicativo sem conta.",
        },
        image: dashboardImage,
      },
      {
        kind: "improved",
        text: {
          en: "The preview of a PDF conversion shows the first pages in seconds while the rest of the book is read.",
          "pt-BR": "A prévia da conversão de um PDF mostra as primeiras páginas em segundos, enquanto o resto do livro é lido.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Converted files keep the name of the book, and every step of the conversion appears in the language of the app.",
          "pt-BR": "Arquivos convertidos mantêm o nome do livro, e cada etapa da conversão aparece no idioma do aplicativo.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "In the reader, chapters start closed, a thin bar shows when a change is being applied, and the three bars that hide come back together.",
          "pt-BR": "No leitor, os capítulos começam fechados, uma barra fina mostra quando uma mudança está sendo aplicada e as três barras que se escondem voltam juntas.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The PDF Builder is now in the beta features, off until you turn it on.",
          "pt-BR": "O PDF Builder agora está nos recursos beta, desligado até você ativar.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Comics whose EPUB did not list its images lost them when converted to AZW3.",
          "pt-BR": "Quadrinhos cujo EPUB não listava as imagens as perdiam na conversão para AZW3.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Tabs of the last session could stay loading forever, and moving a tab made the others jump.",
          "pt-BR": "Abas da última sessão podiam ficar carregando para sempre, e mover uma aba fazia as outras pularem.",
        },
      },
    ],
  },
  {
    version: "1.32.0",
    date: "2026-12-26",
    title: {
      en: "Everything on the right button",
      "pt-BR": "Tudo no botão direito",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Right-click a book, or several selected ones, for a menu with everything that can be done with them: status, rating, cover, conversion, sending, moving to another folder and more.",
          "pt-BR": "Clique com o botão direito em um livro, ou em vários selecionados, para um menu com tudo o que dá para fazer com eles: status, nota, capa, conversão, envio, mudança de pasta e mais.",
        },
        image: contextMenuImage,
      },
      {
        kind: "new",
        text: {
          en: "Shortcuts for selected books: Ctrl+A selects all, F2 edits the metadata, Delete removes and Esc clears the selection.",
          "pt-BR": "Atalhos para os livros selecionados: Ctrl+A seleciona todos, F2 edita os metadados, Delete remove e Esc limpa a seleção.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Books can be sorted by reading progress, also from the table header.",
          "pt-BR": "Os livros podem ser ordenados pelo progresso de leitura, também pelo cabeçalho da tabela.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Selecting books no longer pushes the library down: the count sits in the header.",
          "pt-BR": "Selecionar livros não empurra mais a biblioteca para baixo: a contagem fica no cabeçalho.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The book open in the side panel has an outline in the theme colour.",
          "pt-BR": "O livro aberto no painel lateral tem um contorno na cor do tema.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The library remembers its filters when you leave it.",
          "pt-BR": "A biblioteca lembra os filtros quando você sai dela.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Page edge of the PDF reader: extra room at both ends makes the first pages easy to reach without falling back to page 1.",
          "pt-BR": "Borda de páginas do leitor de PDF: um espaço extra nas duas pontas deixa fácil acertar as primeiras páginas sem voltar para a página 1.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "In the metadata editor, translator and sorting moved to the end, below the file.",
          "pt-BR": "No editor de metadados, tradutor e ordenação foram para o fim, abaixo do arquivo.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Sorting by size puts books with several formats in the right place.",
          "pt-BR": "A ordenação por tamanho coloca os livros com vários formatos no lugar certo.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Some EPUB covers were not found, and the book showed only an icon.",
          "pt-BR": "Algumas capas de EPUB não eram encontradas, e o livro mostrava só um ícone.",
        },
      },
      {
        kind: "removed",
        text: {
          en: "Icons no longer grow under the pointer.",
          "pt-BR": "Os ícones não crescem mais sob o ponteiro.",
        },
      },
    ],
  },
  {
    version: "1.31.0",
    date: "2026-12-25",
    title: {
      en: "Fewer rough edges",
      "pt-BR": "Menos arestas",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Edit cover: adjust the framing, choose an image from the computer, search the web or go back to the cover in the file.",
          "pt-BR": "Editar capa: ajuste o enquadramento, escolha uma imagem do computador, busque na web ou volte à capa do arquivo.",
        },
      },
      {
        kind: "new",
        text: {
          en: "The PDF editor has a selection tool, and text can be resized by its edges.",
          "pt-BR": "O editor de PDF tem uma ferramenta de seleção, e o texto pode ser redimensionado pelas bordas.",
        },
      },
      {
        kind: "new",
        text: {
          en: "The metadata editor also shows your reading, highlights, notes and file details, and opens from About the book in the reader.",
          "pt-BR": "O editor de metadados também mostra sua leitura, destaques, notas e dados do arquivo, e abre pelo Sobre o livro no leitor.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Metadata suggestions appear as each catalog answers, and the file takes the name of the title unless you choose otherwise.",
          "pt-BR": "As sugestões de metadados aparecem conforme cada catálogo responde, e o arquivo recebe o nome do título, a menos que você escolha outro.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Sorting and file types are now inside Filters. Continue reading is off by default, and the unified view is marked as deprecated.",
          "pt-BR": "Ordenação e tipos de arquivo agora ficam dentro de Filtros. Continuar lendo vem desligado por padrão, e a visão unificada foi marcada como obsoleta.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The library table and the format labels fit at every size, including books with many formats.",
          "pt-BR": "A tabela da biblioteca e as etiquetas de formato cabem em todos os tamanhos, inclusive em livros com muitos formatos.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Opening a book's details keeps it on the screen, Shift + click starts from the right book, and a book can no longer be grouped with itself.",
          "pt-BR": "Abrir os detalhes de um livro o mantém na tela, Shift + clique começa do livro certo e um livro não pode mais ser agrupado com ele mesmo.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "AZW3 books show an estimated page count instead of 1.",
          "pt-BR": "Livros AZW3 mostram uma estimativa de páginas em vez de 1.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Save and Print open without a flicker and have a close button.",
          "pt-BR": "Salvar e Imprimir abrem sem piscar e têm um botão de fechar.",
        },
      },
    ],
  },
  {
    version: "1.30.0",
    date: "2026-12-25",
    title: {
      en: "A library in order",
      "pt-BR": "Uma biblioteca em ordem",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "A new metadata editor: search once and every field gets suggestions from several catalogs, with covers on the side.",
          "pt-BR": "Um novo editor de metadados: pesquise uma vez e cada campo recebe sugestões de vários catálogos, com as capas ao lado.",
        },
        image: metadataImage,
      },
      {
        kind: "new",
        text: {
          en: "Edit many books at once: select them in the library, change what they share, or go through them one by one in the same window.",
          "pt-BR": "Edite vários livros de uma vez: selecione-os na biblioteca, mude o que têm em comum ou passe por um de cada vez na mesma janela.",
        },
        image: metadataBatchImage,
      },
      {
        kind: "new",
        text: {
          en: "Fill empty completes only what is missing, and only when the book is surely the same.",
          "pt-BR": "Preencher vazios completa só o que falta, e só quando o livro é com certeza o mesmo.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Filter the library by subject, tag, author, series, language and decade.",
          "pt-BR": "Filtre a biblioteca por assunto, etiqueta, autor, série, idioma e década.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Undo a change of metadata, even one made to many books. Covers are the exception.",
          "pt-BR": "Desfaça uma mudança de metadados, mesmo em vários livros. As capas são a exceção.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Metadata is written inside the book file, with a backup copy. If the book is open, it is written when you close it.",
          "pt-BR": "Os metadados são gravados dentro do arquivo do livro, com cópia de segurança. Se o livro estiver aberto, a gravação espera você fechar.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The rating saved in a book file comes along when you add the book.",
          "pt-BR": "A nota gravada no arquivo vem junto quando você adiciona o livro.",
        },
      },
    ],
  },
  {
    version: "1.29.0",
    date: "2026-12-24",
    title: {
      en: "A reader of its own",
      "pt-BR": "Um leitor com a cara do Lyceum",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "The reader has its own bar: chapters, a page field that previews where it goes, search, highlighter and appearance.",
          "pt-BR": "O leitor tem uma barra própria: capítulos, um campo de página que mostra para onde vai, busca, marca-texto e aparência.",
        },
        image: readerImage,
      },
      {
        kind: "new",
        text: {
          en: "Appearance for each book, with profiles, any paper colour, and paper for PDFs too.",
          "pt-BR": "Aparência por livro, com perfis, qualquer cor de papel, e papel também para PDFs.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Save a book as you read it, with marks, paper and drawings, as a new file or over the original. You see the page before saving.",
          "pt-BR": "Salve o livro como você o lê, com marcas, papel e desenhos, em um novo arquivo ou no lugar do original. A página aparece antes de salvar.",
        },
        image: saveImage,
      },
      {
        kind: "new",
        text: {
          en: "Print with a preview, pages per sheet, both sides, and notes at the foot of the page.",
          "pt-BR": "Imprima com prévia, páginas por folha, frente e verso, e notas no pé da página.",
        },
        image: printImage,
      },
      {
        kind: "new",
        text: {
          en: "Write, draw and place images on a PDF with Lyceum's own tools.",
          "pt-BR": "Escreva, desenhe e coloque imagens em um PDF com as ferramentas do Lyceum.",
        },
      },
      {
        kind: "new",
        text: {
          en: "A side panel about the book, with its details edited in place.",
          "pt-BR": "Um painel lateral sobre o livro, com os dados editados ali mesmo.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The library list is a clean table that shows how far you are in each book.",
          "pt-BR": "A lista da biblioteca é uma tabela limpa que mostra o quanto você leu de cada livro.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Bars that hide on their own come back together, at the top of the window.",
          "pt-BR": "As barras que se escondem voltam juntas, no topo da janela.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Books that are not PDFs no longer fall back to the old reader when a second Lyceum opens.",
          "pt-BR": "Livros que não são PDF não caem mais no leitor antigo quando um segundo Lyceum é aberto.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "White paper is white, even in a PDF saved with another colour.",
          "pt-BR": "O papel branco é branco, mesmo em um PDF salvo com outra cor.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Notes stay with a PDF or EPUB after its details or cover are written to the file.",
          "pt-BR": "As notas continuam no livro depois que os dados ou a capa são gravados no arquivo.",
        },
      },
    ],
  },
  {
    version: "1.28.1",
    date: "2026-12-24",
    title: {
      en: "Updates that are always found",
      "pt-BR": "Atualizações sempre encontradas",
    },
    items: [
      {
        kind: "fixed",
        text: {
          en: "Looking for updates no longer fails with a GitHub 403 error.",
          "pt-BR": "A busca por atualizações não falha mais com o erro 403 do GitHub.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Update errors appear in the language of the app.",
          "pt-BR": "Os erros de atualização aparecem no idioma do aplicativo.",
        },
      },
    ],
  },
  {
    version: "1.28.0",
    date: "2026-12-23",
    title: {
      en: "One reader for every book",
      "pt-BR": "Um leitor para todos os livros",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Books that are not PDFs now open as pages: a page count, zoom, riffle, notes and chapters like a PDF, with the text size, font and margins you choose. The previous EPUB reader is still available in Settings.",
          "pt-BR": "Livros que não são PDF agora abrem em páginas: número de páginas, zoom, riffle, notas e capítulos como em um PDF, com o tamanho do texto, a fonte e as margens que você escolher. O leitor de EPUB anterior continua disponível nas Configurações.",
        },
      },
      {
        kind: "new",
        text: {
          en: "The library indexes MOBI, AZW, AZW4, PRC, FB2, FBZ, CBR, ODT, RTF and HTMLZ where they are, with title, author, cover, pages and search.",
          "pt-BR": "A biblioteca indexa MOBI, AZW, AZW4, PRC, FB2, FBZ, CBR, ODT, RTF e HTMLZ onde eles estão, com título, autor, capa, páginas e busca.",
        },
        thanks: "iirGithub",
      },
      {
        kind: "new",
        text: {
          en: "Drag files from your computer into the library to add them.",
          "pt-BR": "Arraste arquivos do computador para a biblioteca para adicioná-los.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Choose which part of a picture becomes the cover, in the shape of the book's page.",
          "pt-BR": "Escolha qual parte de uma imagem vira a capa, no formato da página do livro.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Library: a cleaner table that fits the window, a new tile view, and books in subfolders shown by default.",
          "pt-BR": "Biblioteca: uma tabela mais limpa que cabe na janela, uma nova visualização em blocos, e livros de subpastas mostrados por padrão.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Covers fill the whole page in converted PDFs and in the reader.",
          "pt-BR": "As capas ocupam a página inteira nos PDFs convertidos e no leitor.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Conversion: text size and spacing come first, and the preview has arrows beside the page.",
          "pt-BR": "Conversão: o tamanho do texto e os espaçamentos vêm primeiro, e a prévia tem setas ao lado da página.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Riffle: the first and last pages are easy to pick at the ends.",
          "pt-BR": "Riffle: ficou fácil escolher a primeira e a última página nas pontas.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Books converted to AZW3 could show broken text or overlapping lines on a Kindle. Convert them again to get the corrected file.",
          "pt-BR": "Livros convertidos para AZW3 podiam mostrar texto quebrado ou linhas sobrepostas no Kindle. Converta-os de novo para ter o arquivo corrigido.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Links in PDFs open in the browser.",
          "pt-BR": "Links em PDFs abrem no navegador.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "EPUB to DOCX works, and Open in Lyceum opens converted books.",
          "pt-BR": "A conversão de EPUB para DOCX funciona, e Abrir no Lyceum abre os livros convertidos.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Android: updating inside the app no longer stops at the APK size. Install this version by hand once.",
          "pt-BR": "Android: a atualização pelo app não para mais no tamanho do APK. Instale esta versão manualmente uma vez.",
        },
      },
      {
        kind: "removed",
        text: {
          en: "KFX is no longer offered as an output, because it needed another program.",
          "pt-BR": "KFX não é mais oferecido como saída, porque dependia de outro programa.",
        },
      },
    ],
  },
  {
    version: "1.27.0",
    date: "2026-12-17",
    title: {
      en: "Book progress, reading categories and a new light theme",
      "pt-BR": "Progresso dos livros, categorias de leitura e novo tema claro",
    },
    items: [
      {
        kind: "new",
        image: bookProgressImage,
        text: {
          en: "Quick log: each book shows its cover and a progress bar, with earlier pages, this week and today in three tones. Set the book's total pages in the log or in the ⋮ menu.",
          "pt-BR": "Registro rápido: cada livro mostra a capa e uma barra de progresso, com o que já foi lido, a semana e hoje em três tons. Informe o total de páginas no registro ou no menu ⋮.",
        },
      },
      {
        kind: "new",
        image: loggedBooksImage,
        text: {
          en: "Logged books (beta, in Settings → Beta features): every book you logged, split into those in the library and those that are not. Lyceum suggests the library book each one probably is, and merging moves its readings there.",
          "pt-BR": "Livros registrados (beta, em Configurações → Recursos beta): todos os livros que você registrou, separados entre os que estão na biblioteca e os que não estão. O Lyceum sugere qual livro da biblioteca cada um deve ser, e juntar leva as leituras para ele.",
        },
      },
      {
        kind: "new",
        image: categoriesImage,
        text: {
          en: "Reading categories: a searchable list by subject, without the old multipliers.",
          "pt-BR": "Categorias de leitura: uma lista por assunto, com busca e sem os antigos multiplicadores.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Library search: results left out by the current filters appear below the others.",
          "pt-BR": "Busca na biblioteca: os resultados que os filtros atuais deixam de fora aparecem abaixo dos outros.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Mobile: e-ink mode in the readers, right below brightness.",
          "pt-BR": "Celular: modo e-ink nos leitores, logo abaixo do brilho.",
        },
      },
      {
        kind: "improved",
        image: lightThemeImage,
        text: {
          en: "Light theme redrawn in several greys, with white kept for text fields.",
          "pt-BR": "Tema claro refeito em vários tons de cinza, com o branco reservado aos campos de texto.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "First steps: the library, PDF Builder and Notes now start by showing what to do. There is one way to add a folder, and new books are no longer hidden.",
          "pt-BR": "Primeiros passos: a biblioteca, o PDF Builder e as Notas agora começam mostrando o que fazer. Há um só jeito de adicionar pasta, e os livros novos não ficam mais ocultos.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Send to Kindle: the panel shows at a glance whether a Kindle is connected, and the estimated size after conversion.",
          "pt-BR": "Enviar ao Kindle: o painel mostra de imediato se há um Kindle conectado e o tamanho estimado depois da conversão.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Google Drive and sending to Kindle by e-mail are now optional betas: turn them on in Settings → Beta features.",
          "pt-BR": "O Google Drive e o envio ao Kindle por e-mail agora são betas opcionais: ative em Configurações → Recursos beta.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Tidier library: the folder panel button is on the left, finding folders with books is one click away, and redoing every cover moved into the ⋯ menu.",
          "pt-BR": "Biblioteca mais arrumada: o botão do painel de pastas fica à esquerda, procurar pastas com livros está a um clique, e refazer todas as capas foi para o menu ⋯.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Shortcuts: Ctrl+number switches sections and Alt+number switches reader tabs. The full list is in Settings and in the side menu.",
          "pt-BR": "Atalhos: Ctrl+número troca de seção e Alt+número troca de aba do leitor. A lista completa está nas Configurações e no menu lateral.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Mobile: folder search finds books kept by other apps, such as WhatsApp documents, and on memory cards.",
          "pt-BR": "Celular: a busca de pastas encontra livros guardados por outros apps, como os documentos do WhatsApp, e em cartões de memória.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Mobile: text selection in PDFs has handles, colours and sharing, and survives rotation. Holding a book selects it, with a clear bar of actions.",
          "pt-BR": "Celular: a seleção de texto em PDF tem alças, cores e compartilhamento, e se mantém ao girar a tela. Segurar um livro o seleciona, com uma barra de ações clara.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Mobile: brightness works again and no longer blocks the phone's own control; EPUB margins make a visible difference; the language reader plays the word you tapped.",
          "pt-BR": "Celular: o brilho voltou a funcionar e não bloqueia mais o controle do aparelho; as margens do EPUB fazem diferença visível; o leitor de idiomas fala a palavra tocada.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "CBZ to AZW3: page numbers for Kindle follow the comic's pages, and chapter titles use your language.",
          "pt-BR": "CBZ para AZW3: os números de página do Kindle acompanham as páginas do quadrinho, e os títulos dos capítulos usam o seu idioma.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Page strip: the back button stays in place so it can be clicked. Auto-hide no longer fights with hidden reader tabs.",
          "pt-BR": "Faixa de páginas: o botão de voltar fica parado para dar para clicar. O auto-ocultar não briga mais com as abas ocultas do leitor.",
        },
      },
    ],
  },
  {
    version: "1.26.0",
    date: "2026-12-16",
    title: {
      en: "Google Drive: back up chosen folders and see every transfer",
      "pt-BR": "Google Drive: backup de pastas escolhidas e progresso visível",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Back up to Drive: back up the whole library or tick the folders and books you want. Lyceum remembers the choice, and a folder ticked as a whole also takes the books you add to it later.",
          "pt-BR": "Backup no Drive: envie a biblioteca inteira ou marque as pastas e livros que quiser. O Lyceum lembra a escolha, e uma pasta marcada inteira também leva os livros que você adicionar a ela depois.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Add from Drive: the books you pick in Google's window are downloaded right away, with a progress bar and a result you can open in the library.",
          "pt-BR": "Adicionar do Drive: os livros escolhidos na janela do Google são baixados na hora, com barra de progresso e um resultado que abre direto na biblioteca.",
        },
      },
    ],
  },
  {
    version: "1.25.0",
    date: "2026-12-16",
    title: {
      en: "Google Drive with Google's own file picker",
      "pt-BR": "Google Drive com o seletor de arquivos do próprio Google",
    },
    items: [
      {
        kind: "improved",
        text: {
          en: "Google Drive: choose the books you want in Google's file picker. Lyceum now sees only those books and its own backup folder.",
          "pt-BR": "Google Drive: escolha os livros no seletor de arquivos do Google. Agora o Lyceum só vê esses livros e a própria pasta de backup.",
        },
      },
    ],
  },
  {
    version: "1.24.0",
    date: "2026-12-14",
    title: {
      en: "A Notes page, Google Translate and cleaner screens",
      "pt-BR": "Página de Notas, Google Tradutor e telas mais limpas",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "A new Notes page to find any note by book, color or text, while the notebook beside the book stays focused on writing.",
          "pt-BR": "Nova página de Notas para achar qualquer nota por livro, cor ou texto, enquanto o caderno ao lado do livro fica só para escrever.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Notes: write the title first, move between title and text with the arrow keys, and link notes from a search card.",
          "pt-BR": "Notas: escreva o título primeiro, passe do título para o texto com as setas e ligue notas por um cartão de busca.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Google Translate in the language reader, on the computer and on the phone.",
          "pt-BR": "Google Tradutor no leitor de idiomas, no computador e no celular.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Web tabs: chapter list, a ⋯ menu for less-used actions, and lookup cards that stay next to the word.",
          "pt-BR": "Abas da web: lista de capítulos, menu ⋯ para as ações menos usadas e cartões de consulta que ficam junto da palavra.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "PDF page strip: hover to preview a page, right-click to flip through the book, bookmarks and highlights as landmarks, and a back button.",
          "pt-BR": "Faixa de páginas do PDF: passe o mouse para ver a página, clique com o botão direito para folhear o livro, marcadores e destaques como referências e botão de voltar.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Cleaner screens across the app: explanations moved into ⓘ hints, and press ? to see every keyboard shortcut.",
          "pt-BR": "Telas mais limpas no app todo: as explicações foram para dicas ⓘ, e a tecla ? mostra todos os atalhos de teclado.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "The phone shows network errors in your language instead of \"Failed to fetch\".",
          "pt-BR": "O celular mostra erros de rede no seu idioma em vez de \"Failed to fetch\".",
        },
      },
    ],
  },
  {
    version: "1.23.0",
    date: "2026-12-11",
    title: {
      en: "A fluid PDF reader on the phone and quicker reading logs",
      "pt-BR": "Leitor de PDF fluido no celular e registro de leitura mais rápido",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "The phone's PDF reader draws pages with Android's own engine: zoom and pan stay smooth while you pinch, move and pinch again, and the page fills the screen when the phone is turned sideways.",
          "pt-BR": "O leitor de PDF do celular desenha as páginas com o motor do próprio Android: o zoom e o movimento continuam fluidos enquanto você faz pinça, arrasta e faz pinça de novo, e a página ocupa a tela toda com o celular deitado.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Logging a reading on the phone is pages, minutes, send: the keyboard's send key saves it, and date, category and page range are folded away.",
          "pt-BR": "Registrar leitura no celular é páginas, minutos e enviar: a tecla de enviar do teclado já salva, e data, categoria e intervalo de páginas ficam recolhidos.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Deleting a reading on the phone is instant, with Undo.",
          "pt-BR": "Excluir uma leitura no celular é instantâneo, com opção de desfazer.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Select several readings in the desktop table and delete them at once.",
          "pt-BR": "Selecione várias leituras na tabela do computador e exclua todas de uma vez.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "The phone app opens without waiting for the network, and the library lists recently opened books first.",
          "pt-BR": "O app do celular abre sem esperar a internet, e a biblioteca mostra primeiro os livros abertos recentemente.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Adding a source folder on the phone suggests folders that have books, including Download.",
          "pt-BR": "Adicionar uma pasta-fonte no celular sugere as pastas que têm livros, incluindo Download.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Faster and more secure desktop app on a newer Electron.",
          "pt-BR": "App do computador mais rápido e seguro, com uma versão mais nova do Electron.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Reading histories with more than 1000 entries show every entry again.",
          "pt-BR": "Históricos com mais de 1000 leituras voltam a mostrar todas as entradas.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "The phone never sends readings you did not type, and never edits or deletes entries in your log by itself.",
          "pt-BR": "O celular nunca envia leituras que você não digitou, nem edita ou apaga sozinho entradas do seu histórico.",
        },
      },
      {
        kind: "removed",
        text: {
          en: "The daily readings copy button.",
          "pt-BR": "O botão de copiar as leituras do dia.",
        },
      },
    ],
  },
  {
    version: "1.22.0",
    date: "2026-12-09",
    title: {
      en: "Sturdier conversions, web pages and a command line",
      "pt-BR": "Conversões mais robustas, páginas web e linha de comando",
    },
    items: [
      {
        kind: "fixed",
        text: {
          en: "Conversions no longer drop text silently, and you are warned if words go missing.",
          "pt-BR": "As conversões não perdem mais texto em silêncio, e você é avisado se faltar alguma palavra.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Damaged EPUBs are repaired instead of failing, and converted books pass validation far more often.",
          "pt-BR": "EPUBs danificados são reparados em vez de falhar, e os livros convertidos passam na validação com muito mais frequência.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "PDF to EPUB and Kindle: bookmarks become the table of contents, paragraphs stay whole across pages, running heads are removed and italics are kept.",
          "pt-BR": "PDF para EPUB e Kindle: os marcadores viram o sumário, os parágrafos não quebram entre páginas, os cabeçalhos repetidos somem e o itálico é mantido.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Plain text files keep all their text, with real paragraphs, Markdown and old encodings recognised.",
          "pt-BR": "Arquivos de texto mantêm todo o conteúdo, com parágrafos de verdade, Markdown e codificações antigas reconhecidos.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Kindle files open in more readers, carry the book's fonts, support right-to-left and vertical books, and coverless books get a cover.",
          "pt-BR": "Arquivos para Kindle abrem em mais leitores, levam as fontes do livro, suportam livros da direita para a esquerda e verticais, e livros sem capa ganham uma.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Large books convert about twice as fast and with much less memory; huge chapters and single-file HTML are split with a nested table of contents.",
          "pt-BR": "Livros grandes convertem cerca de duas vezes mais rápido e com muito menos memória; capítulos enormes e HTML de arquivo único são divididos com sumário em níveis.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Live Page mode for web tabs, with dictionary lookup.",
          "pt-BR": "Modo Página ao vivo nas abas web, com consulta ao dicionário.",
        },
      },
      {
        kind: "improved",
        text: {
          en: "Precise text selection in PDFs, with word, sentence and keyboard gestures, and the same selection look in every reader.",
          "pt-BR": "Seleção de texto precisa nos PDFs, com gestos de palavra, frase e teclado, e o mesmo visual de seleção em todos os leitores.",
        },
      },
      {
        kind: "new",
        text: {
          en: "A `lyceum` command line for converting books and editing metadata (installed with the Linux packages).",
          "pt-BR": "Linha de comando `lyceum` para converter livros e editar metadados (instalada com os pacotes Linux).",
        },
      },
    ],
  },
  {
    version: "1.21.0",
    date: "2026-12-05",
    title: {
      en: "Word documents (.docx)",
      "pt-BR": "Documentos do Word (.docx)",
      es: "Documentos de Word (.docx)",
      fr: "Documents Word (.docx)",
      de: "Word-Dokumente (.docx)",
    },
    items: [
      { kind: "new", text: { en: "Word documents now appear in the library with their cover, title, author and page count, and open in the reader and the learning reader. Their details can be edited like any book's.", "pt-BR": "Documentos do Word agora aparecem na biblioteca com capa, título, autor e número de páginas, e abrem no leitor e no leitor de idiomas. Os dados podem ser editados como os de qualquer livro.", es: "Los documentos de Word ahora aparecen en la biblioteca con portada, título, autor y número de páginas, y se abren en el lector y en el lector de idiomas. Sus datos se pueden editar como los de cualquier libro.", fr: "Les documents Word apparaissent désormais dans la bibliothèque avec leur couverture, leur titre, leur auteur et leur nombre de pages, et s'ouvrent dans la liseuse et la liseuse d'apprentissage. Leurs informations se modifient comme celles de n'importe quel livre.", de: "Word-Dokumente erscheinen jetzt in der Bibliothek mit Cover, Titel, Autor und Seitenzahl und öffnen sich im Reader und im Lernreader. Ihre Angaben lassen sich wie bei jedem Buch bearbeiten." } },
      { kind: "new", text: { en: "Convert Word documents to PDF keeping their own layout: page size, margins, columns, sections, headers and footers, footnotes, tables and images. Conversion to EPUB and the other formats works too. Everything happens inside Lyceum, without Microsoft Word or LibreOffice.", "pt-BR": "Converta documentos do Word para PDF mantendo o layout original: tamanho da página, margens, colunas, seções, cabeçalhos e rodapés, notas de rodapé, tabelas e imagens. A conversão para EPUB e os outros formatos também funciona. Tudo acontece dentro do Lyceum, sem Microsoft Word nem LibreOffice.", es: "Convierte documentos de Word a PDF manteniendo su diseño: tamaño de página, márgenes, columnas, secciones, encabezados y pies de página, notas al pie, tablas e imágenes. La conversión a EPUB y a los demás formatos también funciona. Todo ocurre dentro de Lyceum, sin Microsoft Word ni LibreOffice.", fr: "Convertissez des documents Word en PDF en gardant leur mise en page : format, marges, colonnes, sections, en-têtes et pieds de page, notes, tableaux et images. La conversion en EPUB et dans les autres formats fonctionne aussi. Tout se passe dans Lyceum, sans Microsoft Word ni LibreOffice.", de: "Wandle Word-Dokumente in PDF um und behalte dabei ihr Layout: Seitenformat, Ränder, Spalten, Abschnitte, Kopf- und Fußzeilen, Fußnoten, Tabellen und Bilder. Die Umwandlung in EPUB und die anderen Formate funktioniert ebenfalls. Alles geschieht in Lyceum, ohne Microsoft Word oder LibreOffice." } },
      { kind: "new", text: { en: "The PDF Builder accepts Word documents: they are turned into PDF pages you can pick, reorder and merge with other files.", "pt-BR": "O PDF Builder aceita documentos do Word: eles viram páginas de PDF que você pode escolher, reordenar e juntar com outros arquivos.", es: "El PDF Builder acepta documentos de Word: se convierten en páginas PDF que puedes elegir, reordenar y combinar con otros archivos.", fr: "Le PDF Builder accepte les documents Word : ils deviennent des pages PDF que vous pouvez choisir, réordonner et fusionner avec d'autres fichiers.", de: "Der PDF Builder nimmt Word-Dokumente an: Sie werden zu PDF-Seiten, die du auswählen, neu ordnen und mit anderen Dateien zusammenführen kannst." } },
      { kind: "new", text: { en: "On Android, import Word documents or open them from other apps: they become an e-book you can read and study.", "pt-BR": "No Android, importe documentos do Word ou abra-os de outros apps: eles viram um e-book que você pode ler e estudar.", es: "En Android, importa documentos de Word o ábrelos desde otras apps: se convierten en un libro electrónico que puedes leer y estudiar.", fr: "Sur Android, importez des documents Word ou ouvrez-les depuis d'autres applications : ils deviennent un livre numérique à lire et à étudier.", de: "Unter Android kannst du Word-Dokumente importieren oder aus anderen Apps öffnen: Sie werden zu einem E-Book zum Lesen und Lernen." } },
    ],
  },
  {
    version: "1.20.0",
    date: "2026-12-02",
    title: {
      en: "Lyceum in Spanish, French and German",
      "pt-BR": "Lyceum em espanhol, francês e alemão",
      es: "Lyceum en español, francés y alemán",
      fr: "Lyceum en espagnol, français et allemand",
      de: "Lyceum auf Spanisch, Französisch und Deutsch",
    },
    items: [
      { kind: "new", text: { en: "The whole interface is now available in Spanish, French and German. Lyceum follows your system language, and you can change it anytime in Settings.", "pt-BR": "A interface inteira agora está disponível em espanhol, francês e alemão. O Lyceum segue o idioma do seu sistema, e você pode trocá-lo quando quiser nas Configurações.", es: "Toda la interfaz ahora está disponible en español, francés y alemán. Lyceum sigue el idioma de tu sistema y puedes cambiarlo cuando quieras en Configuración.", fr: "Toute l'interface est désormais disponible en espagnol, français et allemand. Lyceum suit la langue de votre système, et vous pouvez la changer à tout moment dans les Paramètres.", de: "Die gesamte Oberfläche gibt es jetzt auf Spanisch, Französisch und Deutsch. Lyceum folgt deiner Systemsprache, und du kannst sie jederzeit in den Einstellungen ändern." } },
      { kind: "improved", text: { en: "If your system uses a language Lyceum does not have yet, it opens in English instead of Portuguese.", "pt-BR": "Se o seu sistema usa um idioma que o Lyceum ainda não tem, ele abre em inglês em vez de português.", es: "Si tu sistema usa un idioma que Lyceum todavía no tiene, se abre en inglés en lugar de portugués.", fr: "Si votre système utilise une langue que Lyceum ne propose pas encore, il s'ouvre en anglais plutôt qu'en portugais.", de: "Wenn dein System eine Sprache nutzt, die Lyceum noch nicht hat, öffnet es sich auf Englisch statt auf Portugiesisch." } },
      { kind: "fixed", text: { en: "Very large counts (such as 1,000,000 words) no longer show English text in Portuguese.", "pt-BR": "Contagens muito grandes (como 1.000.000 de palavras) não aparecem mais com texto em inglês no português.", es: "Los conteos muy grandes (como 1.000.000 de palabras) ya no muestran texto en inglés.", fr: "Les très grands nombres (comme 1 000 000 de mots) ne s'affichent plus avec du texte en anglais.", de: "Sehr große Zahlen (etwa 1.000.000 Wörter) zeigen keinen englischen Text mehr." } },
    ],
  },
  {
    version: "1.19.1",
    date: "2026-11-30",
    title: {
      en: "Updates install from the app on Linux",
      "pt-BR": "Atualizações instalam pelo app no Linux",
    },
    items: [
      { kind: "fixed", text: { en: "Linux (deb/rpm): \"Install now\" no longer freezes Lyceum or ends with \"pkexec exited with code 1\". The app keeps working while it asks for the administrator password and installs, shows each step, and restarts in the new version by itself.", "pt-BR": "Linux (deb/rpm): \"Instalar agora\" não trava mais o Lyceum nem termina com \"pkexec exited with code 1\". O app continua funcionando enquanto pede a senha de administrador e instala, mostra cada etapa e reinicia sozinho na versão nova." } },
      { kind: "fixed", text: { en: "If you cancel the password prompt, the update stays ready to install, and Lyceum shows the command to install it manually when the system cannot ask for the password.", "pt-BR": "Se você cancelar a janela de senha, a atualização continua pronta para instalar, e o Lyceum mostra o comando para instalar manualmente quando o sistema não consegue pedir a senha." } },
    ],
  },
  {
    version: "1.19.0",
    date: "2026-11-30",
    title: {
      en: "Faster everywhere, lighter on modest computers",
      "pt-BR": "Mais rápido em tudo e mais leve em computadores modestos",
    },
    items: [
      { kind: "fixed", text: { en: "Lyceum no longer gets stuck invisible in the background when it cannot start: it explains what happened (for example, data saved by a newer version) instead of ignoring every later attempt to open it.", "pt-BR": "O Lyceum não fica mais preso invisível em segundo plano quando não consegue iniciar: ele explica o que aconteceu (por exemplo, dados salvos por uma versão mais nova) em vez de ignorar todas as tentativas seguintes de abri-lo." } },
      { kind: "improved", text: { en: "Books opened from the file manager appear much sooner: the book loads while the window opens, and library scanning waits until it is on screen.", "pt-BR": "Livros abertos pelo explorador de arquivos aparecem bem mais rápido: o livro carrega enquanto a janela abre, e a varredura da biblioteca espera ele aparecer." } },
      { kind: "improved", text: { en: "EPUBs are read straight from disk, chapter by chapter, instead of being loaded whole: large books open up to four times faster and use less than half the memory.", "pt-BR": "EPUBs são lidos direto do disco, capítulo por capítulo, em vez de carregados inteiros: livros grandes abrem até quatro vezes mais rápido e usam menos da metade da memória." } },
      { kind: "improved", text: { en: "The library no longer re-reads duplicate or damaged files on every launch, which used to keep the processor busy for a long time after opening Lyceum.", "pt-BR": "A biblioteca não relê mais arquivos duplicados ou danificados a cada abertura, o que deixava o processador ocupado por muito tempo depois de abrir o Lyceum." } },
      { kind: "improved", text: { en: "Reopening a book no longer re-reads the whole file to identify it when it has not changed.", "pt-BR": "Reabrir um livro não relê mais o arquivo inteiro para identificá-lo quando ele não mudou." } },
      { kind: "fixed", text: { en: "Without internet, Lyceum opens right away with your account and keeps your library and vocabulary available, instead of waiting half a minute and asking you to sign in again.", "pt-BR": "Sem internet, o Lyceum abre na hora com a sua conta e mantém sua biblioteca e seu vocabulário disponíveis, em vez de esperar meio minuto e pedir para entrar de novo." } },
      { kind: "new", text: { en: "Performance mode in Settings: Automatic switches to Economy on modest computers (fewer background processes, less memory, no animations); you can also choose Economy or Maximum yourself.", "pt-BR": "Modo de desempenho nas Configurações: o Automático passa para o Econômico em computadores modestos (menos processos em segundo plano, menos memória, sem animações); você também pode escolher Econômico ou Máximo." } },
      { kind: "improved", text: { en: "Reading tabs you leave free their memory and reload when you come back to them; a tab that showed a spinner forever after switching back now reopens correctly.", "pt-BR": "As abas de leitura que você deixa liberam a memória e recarregam quando você volta a elas; uma aba que ficava girando para sempre ao voltar agora reabre corretamente." } },
      { kind: "improved", text: { en: "The app starts lighter: screens load when first opened, and the installed app is about 100 MB smaller.", "pt-BR": "O app inicia mais leve: as telas carregam quando são abertas pela primeira vez, e o app instalado ficou cerca de 100 MB menor." } },
      { kind: "fixed", text: { en: "Linux: the deb/rpm packages set up the app's sandbox and command correctly again, so Lyceum opens on distributions that restrict it, and upgrades no longer report a failed transaction.", "pt-BR": "Linux: os pacotes deb/rpm voltam a configurar corretamente a proteção (sandbox) e o comando do app, então o Lyceum abre nas distribuições que a restringem, e as atualizações não acusam mais transação com falha." } },
    ],
  },
  {
    version: "1.18.1",
    date: "2026-11-29",
    title: {
      en: "Security and reliability update",
      "pt-BR": "Atualização de segurança e confiabilidade",
    },
    items: [
      { kind: "fixed", text: { en: "Updated the components that open ZIP-based books (EPUB, CBZ) and process images, closing known security issues with malicious files.", "pt-BR": "Atualizamos os componentes que abrem livros em ZIP (EPUB, CBZ) e processam imagens, fechando falhas de segurança conhecidas com arquivos maliciosos." } },
      { kind: "improved", text: { en: "Android: app updates are now digitally signed, and the app refuses any update that was not published by Lyceum.", "pt-BR": "Android: as atualizações do app agora são assinadas digitalmente, e o app recusa qualquer atualização que não tenha sido publicada pelo Lyceum." } },
      { kind: "fixed", text: { en: "The library side panel and folder buttons now always use the current language and folder list.", "pt-BR": "O painel lateral da biblioteca e os botões de pasta agora sempre usam o idioma e a lista de pastas atuais." } },
      { kind: "new", text: { en: "Lyceum has a website with a privacy policy and a security policy.", "pt-BR": "O Lyceum ganhou um site com política de privacidade e política de segurança." } },
    ],
  },
  {
    version: "1.18.0",
    date: "2026-11-29",
    title: {
      en: "Send to Kindle by e-mail is paused",
      "pt-BR": "Envio ao Kindle por e-mail pausado",
    },
    items: [
      { kind: "removed", text: { en: "Sending to Kindle by e-mail is paused while Google reviews Lyceum's sign-in. It will come back in an update; sending over USB works as before.", "pt-BR": "O envio ao Kindle por e-mail está pausado enquanto o Google analisa o login do Lyceum. Ele volta numa próxima atualização; o envio por USB continua igual." } },
    ],
  },
  {
    version: "1.17.1",
    date: "2026-11-28",
    title: {
      en: "A cleaner Notebook and easier split view",
      "pt-BR": "Caderno mais limpo e tela dividida mais fácil",
    },
    items: [
      { kind: "improved", text: { en: "The Notebook toolbar fits in one slim row: the title chooses which notes to show, and search, filters, graph and export are one click away instead of always on screen.", "pt-BR": "A barra do Caderno cabe numa linha fina: o título escolhe quais notas mostrar, e busca, filtros, grafo e exportação ficam a um clique em vez de ocupar a tela." } },
      { kind: "new", text: { en: "Drag the divider between the note list and the editor to resize them; the Notebook remembers your width.", "pt-BR": "Arraste a divisória entre a lista de notas e o editor para redimensioná-los; o Caderno lembra a largura escolhida." } },
      { kind: "improved", text: { en: "Clicking a note only opens it, so the book keeps its page. Ctrl+click, or the page chip on the note, shows the passage in the book.", "pt-BR": "Clicar numa nota só a abre, e o livro continua na mesma página. Ctrl+clique, ou o marcador de página da nota, mostra o trecho no livro." } },
      { kind: "new", text: { en: "Split view: a button in the middle of the divider swaps the two sides, and dragging one split tab onto the other in the tab strip swaps them too.", "pt-BR": "Tela dividida: um botão no meio da divisória inverte os dois lados, e arrastar uma aba dividida sobre a outra na barra de abas também os inverte." } },
    ],
  },
  {
    version: "1.17.0",
    date: "2026-11-28",
    title: {
      en: "A new way to take notes while reading: highlights, quick notes and the Notebook",
      "pt-BR": "Um novo jeito de anotar enquanto lê: destaques, notas rápidas e o Caderno",
    },
    items: [
      { kind: "new", text: { en: "Select text in a PDF, EPUB or web article and highlight it in one click (five colors), or press H. Press N to write a note right next to the passage; Enter saves.", "pt-BR": "Selecione um texto em PDF, EPUB ou artigo da web e destaque com um clique (cinco cores), ou aperte H. Aperte N para escrever uma nota ao lado do trecho; Enter salva." } },
      { kind: "new", text: { en: "The Notebook (Ctrl+Shift+N) opens beside the book and follows it: every note in reading order, grouped by chapter, with a map of where in the text you took notes. One click on a note jumps to its passage.", "pt-BR": "O Caderno (Ctrl+Shift+N) abre ao lado do livro e o acompanha: todas as notas na ordem do texto, agrupadas por capítulo, com um mapa de onde você anotou. Um clique na nota leva ao trecho." } },
      { kind: "new", text: { en: "One note can cite several passages, even from different books: with a note open in the Notebook, select more text and press A to add it.", "pt-BR": "Uma nota pode citar vários trechos, até de livros diferentes: com a nota aberta no Caderno, selecione mais texto e aperte A para anexá-lo." } },
      { kind: "new", text: { en: "Click a highlight or the marker in the margin to reopen its note and keep writing. Notes save themselves, and deleting can always be undone.", "pt-BR": "Clique num destaque ou no marcador da margem para reabrir a nota e continuar escrevendo. As notas se salvam sozinhas e excluir sempre pode ser desfeito." } },
      { kind: "new", text: { en: "Graph view: see how your notes connect across books. Link notes with [[Title]] or Shift+click; hover a note to light up its neighbours.", "pt-BR": "Visão em grafo: veja como suas notas se conectam entre livros. Ligue notas com [[Título]] ou Shift+clique; passe o mouse para destacar as vizinhas." } },
      { kind: "new", text: { en: "Search, filter by color or kind, tag notes and export a book's notes to Markdown (Obsidian friendly). The library shows how many notes a book has and opens it with the Notebook.", "pt-BR": "Busque, filtre por cor ou tipo, marque com tags e exporte as notas de um livro em Markdown (compatível com Obsidian). A biblioteca mostra quantas notas um livro tem e o abre com o Caderno." } },
      { kind: "removed", text: { en: "The old Key Concepts side panel of the PDF reader is gone; your existing key concepts and their relations were moved into the Notebook as notes and links.", "pt-BR": "O antigo painel lateral de Key Concepts do leitor de PDF saiu; seus conceitos e relações existentes foram migrados para o Caderno como notas e ligações." } },
    ],
  },
  {
    version: "1.16.1",
    date: "2026-11-28",
    title: {
      en: "Reading tabs: correct focus in split view and browser-like sizing",
      "pt-BR": "Abas de leitura: foco correto na tela dividida e tamanho como no navegador",
    },
    items: [
      { kind: "fixed", text: { en: "In split view, clicking or typing inside a book now makes its tab active right away, without clicking outside the document first.", "pt-BR": "Na tela dividida, clicar ou digitar dentro de um livro agora ativa a aba dele na hora, sem precisar clicar fora do documento." } },
      { kind: "improved", text: { en: "Tabs are slightly larger and shrink evenly as you open more, like in a browser: narrow tabs show only their icon, and the row scrolls once they reach the minimum width.", "pt-BR": "As abas ficaram um pouco maiores e encolhem por igual conforme você abre mais, como no navegador: abas estreitas mostram só o ícone e a linha rola quando chegam à largura mínima." } },
    ],
  },
  {
    version: "1.16.0",
    date: "2026-11-28",
    title: {
      en: "The reader becomes a browser for books: omnibox, split view, focus mode and web articles",
      "pt-BR": "O leitor vira um navegador de livros: barra de pesquisa, tela dividida, modo foco e artigos da web",
    },
    items: [
      { kind: "new", text: { en: "Reading tabs work like a browser: Ctrl+T opens a new tab with a search bar for your library, Ctrl+L focuses it, and each tab has back/forward history (Alt+← / Alt+→).", "pt-BR": "As abas de leitura funcionam como um navegador: Ctrl+T abre uma nova aba com pesquisa na biblioteca, Ctrl+L foca a pesquisa e cada aba tem histórico de voltar/avançar (Alt+← / Alt+→)." } },
      { kind: "new", text: { en: "Split view: drag a tab to the left or right side of the book (or press Ctrl+\\) to read two documents side by side, with a resizable divider. Drop it in the middle to open only that tab.", "pt-BR": "Tela dividida: arraste uma aba para o lado esquerdo ou direito do livro (ou use Ctrl+\\) para ler dois documentos lado a lado, com divisória redimensionável. Solte no meio para abrir só aquela aba." } },
      { kind: "new", text: { en: "Focus mode (F11): only the book stays on screen, in real fullscreen. Move the pointer to the top to peek at the toolbar; Esc leaves.", "pt-BR": "Modo foco (F11): só o livro fica na tela, em tela cheia de verdade. Leve o ponteiro ao topo para ver a barra; Esc sai." } },
      { kind: "new", text: { en: "Paste a link, DOI or arXiv id in the search bar: papers open as PDFs (using the publisher's citation PDF when available) and other pages open as clean, readable articles you can save to your library.", "pt-BR": "Cole um link, DOI ou id do arXiv na pesquisa: artigos científicos abrem como PDF (usando o PDF de citação da editora quando existe) e outras páginas abrem como artigos limpos, que podem ser salvos na biblioteca." } },
      { kind: "improved", text: { en: "Dragging a tab out of the window opens a lean reading window with only the book, instead of a full copy of Lyceum.", "pt-BR": "Arrastar uma aba para fora da janela abre uma janela de leitura enxuta, só com o livro, em vez de uma cópia inteira do Lyceum." } },
      { kind: "improved", text: { en: "New, flat tab strip without shadows or boxed borders; right-click a tab to split, move it to a new window or close other tabs.", "pt-BR": "Nova barra de abas, plana, sem sombras nem bordas em caixa; clique com o botão direito numa aba para dividir, mover para outra janela ou fechar as outras." } },
    ],
  },
  {
    version: "1.15.0",
    date: "2026-11-28",
    title: {
      en: "A cleaner dashboard and library, reorganized settings and a faster PDF Builder",
      "pt-BR": "Dashboard e biblioteca mais limpos, configurações reorganizadas e PDF Builder mais rápido",
    },
    items: [
      { kind: "removed", text: { en: "The dashboard is a single page again: the Reading, Languages, Library, Goals & reviews and Friends tabs were removed.", "pt-BR": "O dashboard voltou a ser uma página só: as abas Leitura, Idiomas, Biblioteca, Metas e revisões e Amigos foram removidas." } },
      { kind: "improved", text: { en: "Opening and closing the sidebar with the menu button is smooth: icons stay in place and labels fade in and out.", "pt-BR": "Abrir e fechar a barra lateral pelo menu ficou suave: os ícones ficam no lugar e os nomes aparecem e somem com transição." } },
      { kind: "improved", text: { en: "The top of the library only shows a compact folder path. The folder grid and the New folder / Add book bar are deprecated and can be turned back on in Settings → Library.", "pt-BR": "O topo da biblioteca mostra só um caminho de pasta compacto. A grade de pastas e a barra Nova pasta / Adicionar livro foram descontinuadas e podem ser reativadas em Configurações → Biblioteca." } },
      { kind: "improved", text: { en: "Settings are grouped like in Obsidian (Options, Account, App). Zoom and visual effects moved into Appearance, library sections into Library, and diagnostics into About & updates.", "pt-BR": "As configurações foram agrupadas como no Obsidian (Opções, Conta, Aplicativo). Zoom e efeitos visuais foram para Aparência, as seções da biblioteca para Biblioteca e o diagnóstico para Sobre e atualizações." } },
      { kind: "improved", text: { en: "EPUB → PDF uses a new standard layout (A4, 20 mm margins, 14 pt, 1.5 line height, 0.5 em paragraphs). Layouts are picked from a list, and the preview now comes right after the format.", "pt-BR": "EPUB → PDF usa um novo layout padrão (A4, margens de 20 mm, 14 pt, entrelinha 1,5, parágrafos de 0,5 em). Os layouts são escolhidos em uma lista e a prévia vem logo depois do formato." } },
      { kind: "fixed", text: { en: "The PDF Builder no longer freezes with very long PDFs (1000+ pages): pages load progressively and the document stays open between thumbnail batches.", "pt-BR": "O PDF Builder não trava mais com PDFs muito longos (1000+ páginas): as páginas carregam aos poucos e o documento fica aberto entre os lotes de miniaturas." } },
      { kind: "new", text: { en: "PDF Builder: the \"Exercise pages only\" switch works for every way of adding a PDF (library, file picker and drag-and-drop), and only the exercise pages are added.", "pt-BR": "PDF Builder: o botão \"Somente páginas de exercícios\" vale para qualquer forma de adicionar um PDF (biblioteca, seletor de arquivos e arrastar e soltar), e só as páginas de exercícios entram." } },
    ],
  },
  {
    version: "1.14.1",
    date: "2026-11-25",
    title: {
      en: "Send to Kindle with your Google account, no app password",
      "pt-BR": "Envie para o Kindle com sua conta Google, sem senha de app",
    },
    items: [
      { kind: "fixed", text: { en: "\"Sign in with Google\" was missing from released builds, so Gmail users had to create an app password. Now you just sign in with your Google account to send books to your Kindle.", "pt-BR": "O \"Entrar com Google\" não aparecia nas versões publicadas, e quem usa Gmail precisava criar uma senha de app. Agora basta entrar com sua conta Google para enviar livros ao Kindle." } },
    ],
  },
  {
    version: "1.14.0",
    date: "2026-11-25",
    title: {
      en: "Gmail sends books up to 25 MB and you name your conversions",
      "pt-BR": "O Gmail envia livros de até 25 MB e você escolhe o nome das conversões",
    },
    items: [
      { kind: "fixed", text: { en: "Send to Kindle by Gmail refused books above 18.75 MB. Gmail's 25 MB limit applies to the file itself, so books up to 25 MB now go through.", "pt-BR": "O envio para o Kindle pelo Gmail recusava livros acima de 18,75 MB. O limite de 25 MB do Gmail vale para o próprio arquivo, então livros de até 25 MB agora passam." } },
      { kind: "new", text: { en: "Conversion: choose the name of the converted file. Leave it empty to keep the default name.", "pt-BR": "Conversão: escolha o nome do arquivo convertido. Deixe vazio para manter o nome padrão." } },
    ],
  },
  {
    version: "1.13.0",
    date: "2026-11-22",
    title: {
      en: "A full word page on the phone and working vocabulary sync",
      "pt-BR": "Página completa da palavra no celular e sincronização de vocabulário funcionando",
    },
    items: [
      { kind: "fixed", text: { en: "Phone: vocabulary sync failed with \"Sync failed: {}\" before the first snapshot existed in the account. It now creates it, and real server errors are shown with their message.", "pt-BR": "Celular: a sincronização do vocabulário falhava com \"Sync failed: {}\" antes de existir o primeiro backup na conta. Agora ela o cria, e erros reais do servidor aparecem com a mensagem." } },
      { kind: "new", text: { en: "Pull the word card up for a full word page: translations you can save with one tap, meanings with examples, synonyms, the word in this book (all forms or only this one, with jumps and sentences), inflections, grammar and expressions, pronunciation recordings, related words and etymology.", "pt-BR": "Puxe o cartão da palavra para cima para abrir a página completa: traduções que você salva com um toque, significados com exemplos, sinônimos, a palavra neste livro (todas as formas ou só esta, com saltos e frases), flexões, gramática e expressões, gravações de pronúncia, palavras relacionadas e etimologia." } },
      { kind: "new", text: { en: "The word card shows how many times the word appears counting every inflection (irregular forms come from the Wiktionary dictionary) and how many times this exact form appears.", "pt-BR": "O cartão mostra quantas vezes a palavra aparece contando todas as flexões (formas irregulares vêm do dicionário Wiktionary) e quantas vezes aparece esta forma exata." } },
      { kind: "new", text: { en: "\"Mark all forms as known\" marks the word and every inflection of it in the book in one tap.", "pt-BR": "\"Marcar as formas como conhecidas\" marca a palavra e todas as flexões dela no livro com um toque." } },
      { kind: "new", text: { en: "New reader setting: play the pronunciation as soon as you tap a word.", "pt-BR": "Nova configuração do leitor: tocar a pronúncia assim que você toca numa palavra." } },
    ],
  },
  {
    version: "1.12.2",
    date: "2026-11-21",
    title: {
      en: "A new word card on the phone and more reliable saving",
      "pt-BR": "Novo cartão de palavra no celular e salvamento mais confiável",
    },
    items: [
      { kind: "new", text: { en: "Phone word card: pull it up to see the details right there — occurrences in the book and chapter with jumps between them, synonyms and antonyms, all translations, meanings with examples, the book's sentences and forms, your translation, then related words, inflections and etymology.", "pt-BR": "Cartão de palavra no celular: puxe para cima para ver os detalhes ali mesmo — ocorrências no livro e no capítulo com saltos entre elas, sinônimos e antônimos, todas as traduções, significados com exemplos, frases e formas do livro, sua tradução e, depois, palavras relacionadas, flexões e etimologia." } },
      { kind: "improved", text: { en: "The pronunciation button plays the native-speaker recording from Wiktionary when there is one.", "pt-BR": "O botão de pronúncia toca a gravação de falante nativo do Wiktionary quando existe." } },
      { kind: "fixed", text: { en: "Phone: \"Could not save your learning data\" after the system closed the app's database in the background; Lyceum now reconnects and saves. A full storage is reported as such.", "pt-BR": "Celular: \"Não foi possível salvar seus dados de aprendizado\" depois que o sistema fechava o banco de dados do app em segundo plano; o Lyceum agora reconecta e salva. Armazenamento cheio é informado como tal." } },
      { kind: "fixed", text: { en: "Phone: the dictionary list no longer goes empty (and the Wiktionary dictionary no longer disappears) when the older dictionaries fail to load.", "pt-BR": "Celular: a lista de dicionários não fica mais vazia (e o dicionário Wiktionary não some mais) quando os dicionários antigos falham ao carregar." } },
    ],
  },
  {
    version: "1.12.1",
    date: "2026-11-21",
    title: {
      en: "Wiktionary dictionaries on the phone",
      "pt-BR": "Dicionários Wiktionary no celular",
    },
    items: [
      { kind: "fixed", text: { en: "Android: the Wiktionary dictionaries now appear in the reader's dictionary list (the native download and database components were not registered in 1.12.0).", "pt-BR": "Android: os dicionários Wiktionary agora aparecem na lista de dicionários do leitor (os componentes nativos de download e banco de dados não estavam registrados na 1.12.0)." } },
    ],
  },
  {
    version: "1.12.0",
    date: "2026-11-21",
    title: {
      en: "Wiktionary dictionaries: meanings, synonyms, pronunciation and translations between five languages",
      "pt-BR": "Dicionários Wiktionary: significados, sinônimos, pronúncia e traduções entre cinco idiomas",
    },
    items: [
      { kind: "new", text: { en: "Wiktionary dictionaries for English, Portuguese, Spanish, French and German, on the computer and on the phone. One download per language you read gives translations into all the others, meanings with examples, IPA and native-speaker audio, synonyms, antonyms, related and derived words, inflections and etymology, offline.", "pt-BR": "Dicionários Wiktionary de inglês, português, espanhol, francês e alemão, no computador e no celular. Um download por idioma que você lê traz traduções para todos os outros, significados com exemplos, IPA e áudio de falantes nativos, sinônimos, antônimos, palavras relacionadas e derivadas, flexões e etimologia, sem internet." } },
      { kind: "improved", text: { en: "Inflected words are found: clicking \"courait\", \"yeux\" or \"chevaux\" opens \"courir\", \"œil\" and \"cheval\" and says which form it is (imperfect, plural…).", "pt-BR": "Palavras flexionadas são encontradas: clicar em \"courait\", \"yeux\" ou \"chevaux\" abre \"courir\", \"œil\" e \"cheval\" e mostra qual é a forma (imperfeito, plural…)." } },
      { kind: "improved", text: { en: "The word inspector has a Dictionary section with the full entry; the phone's word card shows the pronunciation and the dictionary translation.", "pt-BR": "O inspetor de palavras ganhou a seção Dicionário com o verbete completo; o cartão de palavra no celular mostra a pronúncia e a tradução do dicionário." } },
    ],
  },
  {
    version: "1.11.0",
    date: "2026-11-19",
    title: {
      en: "Pick pages while riffling and pull the exercises out of any book",
      "pt-BR": "Selecione páginas ao folhear e separe os exercícios de qualquer livro",
    },
    items: [
      { kind: "new", text: { en: "Riffle through the book: right-click pages to pick them (right-drag picks several, Ctrl+click toggles, Shift+click picks a range, Space picks the inspected page) and export only those pages as a new PDF. Picks are kept per book and shown on the book edge.", "pt-BR": "Folhear o livro: clique com o botão direito nas páginas para selecioná-las (arrastar com o botão direito seleciona várias, Ctrl+clique alterna, Shift+clique seleciona um intervalo, Espaço seleciona a página em destaque) e exporte só essas páginas como um novo PDF. A seleção fica salva por livro e aparece na borda do livro." } },
      { kind: "new", text: { en: "PDF Builder: \"Exercises from a book\" finds the exercise pages of a PDF (by outline, section titles, running headers and the layout of the questions) and keeps only them, or removes them to split theory from practice. Review by chapter, adjust sensitivity, include answer keys or exercises within the text, and leave out single pages.", "pt-BR": "PDF Builder: \"Exercícios de um livro\" encontra as páginas de exercícios de um PDF (pelo sumário, títulos de seção, cabeçalhos e formato das questões) e mantém só elas, ou as remove para separar teoria de prática. Revise por capítulo, ajuste a sensibilidade, inclua gabaritos ou exercícios no meio do texto e deixe páginas avulsas de fora." } },
      { kind: "new", text: { en: "\"Pick exercises\" in the riffle dialog pre-selects the detected exercise pages so you can fine-tune and export them.", "pt-BR": "\"Selecionar exercícios\" no diálogo de folhear pré-seleciona as páginas de exercícios detectadas para você ajustar e exportar." } },
    ],
  },
  {
    version: "1.10.0",
    date: "2026-11-17",
    title: {
      en: "Send books between your devices, vocabulary synced everywhere, and a native phone experience",
      "pt-BR": "Envie livros entre seus aparelhos, vocabulário sincronizado em todos e experiência nativa no celular",
    },
    items: [
      { kind: "new", text: { en: "Send to my devices: select books in the library (or open a book's details on the phone) and send them to your account; they appear in the library of your other devices, computer or phone.", "pt-BR": "Enviar para meus aparelhos: selecione livros na biblioteca (ou abra os detalhes de um livro no celular) e envie para sua conta; eles aparecem na biblioteca dos seus outros aparelhos, computador ou celular." } },
      { kind: "new", text: { en: "Vocabulary sync: words, translations and notes are merged between the computer and the phone automatically, with a \"Sync now\" button in vocabulary backups.", "pt-BR": "Sincronização de vocabulário: palavras, traduções e notas são combinadas entre o computador e o celular automaticamente, com um botão \"Sincronizar agora\" nos backups de vocabulário." } },
      { kind: "new", text: { en: "Conversion preview shows the final page count and an estimated file size (compared with the original), which helps when shrinking comics to PDF.", "pt-BR": "A prévia de conversão mostra o total de páginas final e o tamanho estimado do arquivo (comparado ao original), útil ao reduzir quadrinhos para PDF." } },
      { kind: "new", text: { en: "The enlarged conversion preview has every setting beside the page, so each change is visible right away.", "pt-BR": "A prévia ampliada da conversão traz todas as configurações ao lado da página, para ver cada mudança na hora." } },
      { kind: "new", text: { en: "EPUB → PDF: horizontal and vertical margin sliders, with each side still adjustable in the advanced settings.", "pt-BR": "EPUB → PDF: controles de margem horizontal e vertical, com cada lado ainda ajustável nas configurações avançadas." } },
      { kind: "new", text: { en: ".lyceum reading now opens MOBI, AZW3, FB2 and DOCX books on desktop, and PDF books on the phone.", "pt-BR": "A leitura .lyceum agora abre livros MOBI, AZW3, FB2 e DOCX no computador, e PDF no celular." } },
      { kind: "new", text: { en: "Mobile: a real Settings tab (account, general, reading, updates, data and about) that you browse level by level.", "pt-BR": "Celular: uma aba de Ajustes de verdade (conta, geral, leitura, atualizações, dados e sobre), navegada nível a nível." } },
      { kind: "new", text: { en: "Mobile: switch any book between its own reader and .lyceum from the reader settings; Lyceum remembers the mode per book.", "pt-BR": "Celular: troque qualquer livro entre o leitor original e o .lyceum pelas configurações do leitor; o Lyceum lembra o modo de cada livro." } },
      { kind: "new", text: { en: "Mobile .lyceum reader: adjustable side margins.", "pt-BR": "Leitor .lyceum no celular: margens laterais ajustáveis." } },
      { kind: "improved", text: { en: "Mobile .lyceum reader: the top bar hides while reading and the text takes its place; a short scroll up brings it back. Rotating the phone keeps the layout and position.", "pt-BR": "Leitor .lyceum no celular: a barra superior some durante a leitura e o texto ocupa o espaço; uma rolagem curta para cima a traz de volta. Girar o celular mantém o layout e a posição." } },
      { kind: "improved", text: { en: "Mobile: the Words, Progress, Chapters, Review and Notes panel was rebuilt for touch and opens instantly.", "pt-BR": "Celular: o painel de Palavras, Progresso, Capítulos, Revisão e Notas foi refeito para toque e abre na hora." } },
      { kind: "improved", text: { en: "The folder tree toolbar moves the actions that do not fit into a \"More\" menu when the sidebar is narrow.", "pt-BR": "A barra da árvore de pastas move as ações que não cabem para um menu \"Mais\" quando a barra lateral fica estreita." } },
      { kind: "fixed", text: { en: "Renaming or moving a folder keeps it selected and expanded: its books no longer disappear for a while.", "pt-BR": "Renomear ou mover uma pasta a mantém selecionada e expandida: os livros não somem mais por um tempo." } },
      { kind: "fixed", text: { en: "Ctrl+C copies the selected text instead of the selected book files.", "pt-BR": "Ctrl+C copia o texto selecionado em vez dos arquivos dos livros selecionados." } },
      { kind: "fixed", text: { en: "Mobile EPUB: tapping the top of the page shows the controls instead of opening the .lyceum reader.", "pt-BR": "EPUB no celular: tocar no topo da página mostra os controles em vez de abrir o leitor .lyceum." } },
    ],
  },
  {
    version: "1.9.2",
    date: "2026-11-17",
    title: {
      en: "Language learning on mobile, smarter library",
      "pt-BR": "Aprendizado de idiomas no celular, biblioteca mais inteligente",
    },
    items: [
      { kind: "new", text: { en: "Mobile: the language-learning reader comes to the phone for EPUB and TXT books, with tappable words, translation, offline dictionaries and vocabulary shared by language.", "pt-BR": "Celular: o leitor de aprendizado de idiomas chega ao celular para livros EPUB e TXT, com palavras tocáveis, tradução, dicionários offline e vocabulário por idioma." } },
      { kind: "new", text: { en: "Mobile: double-tap marks a word as known, and the end of each chapter can mark the words you did not tap as known (with undo).", "pt-BR": "Celular: toque duplo marca a palavra como conhecida, e o fim de cada capítulo pode marcar como conhecidas as palavras que você não tocou (com desfazer)." } },
      { kind: "new", text: { en: "Mobile: vocabulary is backed up automatically to Documents/Lyceum/Vocabulario and can be exported/imported in the same format as the desktop app.", "pt-BR": "Celular: o vocabulário é copiado automaticamente para Documentos/Lyceum/Vocabulario e pode ser exportado/importado no mesmo formato do app de computador." } },
      { kind: "new", text: { en: "Mobile: \"Continue reading\" on the Today screen, even when signed out.", "pt-BR": "Celular: \"Continuar lendo\" na tela Hoje, mesmo sem conta conectada." } },
      { kind: "improved", text: { en: "Mobile EPUB reader: swipe or tap the edges to turn pages, tap the center for controls, position slider and chapter jumps; scrolling flows across chapters.", "pt-BR": "Leitor EPUB no celular: deslize ou toque nas bordas para virar a página, toque no centro para os controles, barra de posição e salto de capítulos; a rolagem passa de um capítulo para o outro." } },
      { kind: "improved", text: { en: "Mobile: books open faster and large PDFs no longer exhaust memory.", "pt-BR": "Celular: os livros abrem mais rápido e PDFs grandes não esgotam mais a memória." } },
      { kind: "fixed", text: { en: "Mobile: the Android back gesture closes the open panel or reader instead of leaving the app (new APK).", "pt-BR": "Celular: o gesto de voltar do Android fecha o painel ou leitor aberto em vez de sair do app (novo APK)." } },
      { kind: "fixed", text: { en: "Books whose metadata says \"fre\" or \"French\" are filed under the same language as \"fr\".", "pt-BR": "Livros cujos metadados dizem \"fre\" ou \"French\" são guardados no mesmo idioma que \"fr\"." } },
      { kind: "new", text: { en: "Global search (Ctrl+K): books, folders, pages, settings and actions, tolerant to accents and typos.", "pt-BR": "Pesquisa global (Ctrl+K): livros, pastas, páginas, configurações e ações, tolerante a acentos e erros de digitação." } },
      { kind: "new", text: { en: "This \"What's new\" dialog, with the history of every release.", "pt-BR": "Este diálogo de novidades, com o histórico de todas as versões." } },
      { kind: "new", text: { en: "Plugins tab in Settings to turn beta routes, the folder grid and Continue reading on or off.", "pt-BR": "Aba Plugins nas configurações para ligar ou desligar rotas beta, a grade de pastas e o Continuar lendo." } },
      { kind: "new", text: { en: "Ctrl/Shift multi-selection in the library and in the \"Add from library\" picker, with folder and reading-status filters.", "pt-BR": "Seleção múltipla com Ctrl/Shift na biblioteca e no seletor \"Adicionar da biblioteca\", com filtros por pasta e status de leitura." } },
      { kind: "new", text: { en: "Source folders can be unlinked from the library without deleting anything from disk, and Lyceum can suggest folders that contain books.", "pt-BR": "Pastas fonte podem ser desvinculadas da biblioteca sem apagar nada do disco, e o Lyceum pode sugerir pastas que contêm livros." } },
      { kind: "new", text: { en: "EPUB → PDF layout presets, with the fine-grained spacing controls moved to an advanced section.", "pt-BR": "Predefinições de layout para EPUB → PDF, com os controles finos de espaçamento em uma seção avançada." } },
      { kind: "improved", text: { en: "The PDF output preview now pages through the final PDF page by page.", "pt-BR": "A prévia do PDF final agora navega página a página." } },
      { kind: "improved", text: { en: "Folder tree remembers expanded folders, supports multi-selection and deletes to the trash instantly.", "pt-BR": "A árvore de pastas lembra as pastas expandidas, permite seleção múltipla e exclui para a lixeira na hora." } },
      { kind: "improved", text: { en: "Redesigned list view in the library and a more compact folder carousel.", "pt-BR": "Visualização em lista redesenhada na biblioteca e carrossel de pastas mais compacto." } },
      { kind: "improved", text: { en: "Higher-contrast light theme.", "pt-BR": "Tema claro com mais contraste." } },
      { kind: "improved", text: { en: "Library search ranks title matches first and still finds books with typos.", "pt-BR": "A busca da biblioteca prioriza o título e encontra livros mesmo com erros de digitação." } },
      { kind: "improved", text: { en: "Conversion logs and warnings are translated.", "pt-BR": "Os logs e avisos de conversão agora são traduzidos." } },
      { kind: "fixed", text: { en: "Opening the library folder on Linux no longer freezes the app.", "pt-BR": "Abrir a pasta da biblioteca no Linux não trava mais o aplicativo." } },
      { kind: "fixed", text: { en: "Lyceum is offered as a recommended app for books in Linux file managers.", "pt-BR": "O Lyceum aparece como aplicativo recomendado para livros nos gerenciadores de arquivos do Linux." } },
      { kind: "fixed", text: { en: "Offline FreeDict dictionaries are used by the .lyceum reader before falling back to the web.", "pt-BR": "Os dicionários offline FreeDict são usados no leitor .lyceum antes de recorrer à web." } },
      { kind: "removed", text: { en: "The Atlas and Habit tracker betas were removed.", "pt-BR": "Os betas Atlas e Rastreador de hábitos foram removidos." } },
    ],
  },
  {
    version: "1.9.1",
    date: "2026-11-16",
    title: { en: "Packaging fix", "pt-BR": "Correção de empacotamento" },
    items: [
      { kind: "fixed", text: { en: "Fixed the Linux .deb/.rpm packaging that broke the 1.9.0 release builds.", "pt-BR": "Corrigido o empacotamento .deb/.rpm do Linux que quebrou as builds da versão 1.9.0." } },
    ],
  },
  {
    version: "1.9.0",
    date: "2026-11-16",
    title: { en: "Diagnostics and vocabulary backup", "pt-BR": "Diagnóstico e backup de vocabulário" },
    items: [
      { kind: "new", text: { en: "App logs and a diagnostics report to help track down problems.", "pt-BR": "Logs do aplicativo e relatório de diagnóstico para ajudar a encontrar problemas." } },
      { kind: "new", text: { en: "Vocabulary backup section in Settings.", "pt-BR": "Seção de backup do vocabulário nas configurações." } },
      { kind: "improved", text: { en: "Format chips on the library grid and more reliable merged books.", "pt-BR": "Etiquetas de formato na grade da biblioteca e livros mesclados mais confiáveis." } },
      { kind: "removed", text: { en: "Collections were replaced by per-file control over merged books.", "pt-BR": "As coleções foram substituídas pelo controle por arquivo dos livros mesclados." } },
    ],
  },
  {
    version: "1.8.30",
    date: "2026-11-15",
    title: { en: "More formats and Kindle page numbers", "pt-BR": "Mais formatos e números de página do Kindle" },
    items: [
      { kind: "new", text: { en: "Read MOBI, AZW, AZW3, DOCX, FB2, TXT, HTML, CBZ and CBR files directly in the reader.", "pt-BR": "Leia arquivos MOBI, AZW, AZW3, DOCX, FB2, TXT, HTML, CBZ e CBR diretamente no leitor." } },
      { kind: "new", text: { en: "Kindle page numbers (APNX) when sending books to a Kindle.", "pt-BR": "Números de página do Kindle (APNX) ao enviar livros para o Kindle." } },
      { kind: "new", text: { en: "Duplicate finder and configurable list columns in the library.", "pt-BR": "Localizador de duplicados e colunas configuráveis na lista da biblioteca." } },
      { kind: "new", text: { en: "The Lyceum Reader for language learning: Ctrl+click marks a word as Known.", "pt-BR": "O Lyceum Reader para aprender idiomas: Ctrl+clique marca uma palavra como conhecida." } },
      { kind: "new", text: { en: "PDF Builder to merge PDFs and images into a single document.", "pt-BR": "PDF Builder para juntar PDFs e imagens em um único documento." } },
      { kind: "new", text: { en: "Send to Kindle by e-mail.", "pt-BR": "Enviar para o Kindle por e-mail." } },
    ],
  },
];

function parseVersion(version: string): number[] {
  return version.split(/[.-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Notes for versions already shipped to this install (newest first). */
export function getVisibleReleaseNotes(currentVersion: string | undefined): ReleaseNote[] {
  if (!currentVersion) return RELEASE_NOTES;
  return RELEASE_NOTES.filter((note) => compareVersions(note.version, currentVersion) <= 0);
}

/** Notes released after `lastSeenVersion`, up to and including `currentVersion`. */
export function getUnseenReleaseNotes(
  lastSeenVersion: string | null,
  currentVersion: string | undefined,
): ReleaseNote[] {
  if (!lastSeenVersion) return [];
  return getVisibleReleaseNotes(currentVersion)
    .filter((note) => compareVersions(note.version, lastSeenVersion) > 0);
}
