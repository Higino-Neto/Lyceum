import { describe, expect, it } from "vitest";
import { describeFolders, normalizeSearch, rankFolders } from "../mobile/sources/folderSearch";
import { selectedText } from "../mobile/reader/pdf/surface/pdfSelection";

describe("folder search on the phone", () => {
  const folders = describeFolders([
    { path: "/storage/emulated/0/Download", name: "Download", count: 2 },
    { path: "/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents", name: "WhatsApp Documents", count: 40 },
    { path: "/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents/Sent", name: "Sent", count: 3 },
    { path: "/storage/1234-ABCD/Ficção", name: "Ficção", count: 5 },
  ]);

  it("counts the books below a folder and hides Android's internal path", () => {
    expect(folders[1]).toMatchObject({ total: 43, trail: "WhatsApp" });
  });

  it("finds folders without accents and puts the fullest first", () => {
    expect(rankFolders(folders, normalizeSearch("ficcao")).map((folder) => folder.name)).toEqual(["Ficção"]);
    expect(rankFolders(folders, "")[0]?.name).toBe("WhatsApp Documents");
  });
});

describe("selected PDF text", () => {
  it("joins lines and closes hyphenated words", () => {
    const text = "uma experi-ência novaem duas linhas";
    expect(selectedText(text, [11, 21], 0, text.length)).toBe("uma experiência nova em duas linhas");
  });
});
