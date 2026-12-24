import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PAGE_LOOK } from "../core/page-reader/look";
import { loadPageLook, savePageLook, saveProfiles } from "../pages/ReadingPage/components/book-pages/pageReaderStorage";

describe("the look of each book", () => {
  beforeEach(() => localStorage.clear());

  it("belongs to that book alone, and goes back to the default", () => {
    savePageLook("a", { ...DEFAULT_PAGE_LOOK, fontSize: 18 });
    expect(loadPageLook("a").fontSize).toBe(18);
    expect(loadPageLook("b")).toEqual(DEFAULT_PAGE_LOOK);
    savePageLook("a", null);
    expect(loadPageLook("a")).toEqual(DEFAULT_PAGE_LOOK);
  });

  it("starts from the profile chosen for new books", () => {
    saveProfiles({ profiles: [{ id: "n", name: "Noite", look: { ...DEFAULT_PAGE_LOOK, paper: "dark" } }], defaultId: "n" });
    expect(loadPageLook("new").paper).toBe("dark");
  });

  it("leaves the books already opened with the look all of them had", () => {
    localStorage.setItem("lyceum:page-reader:look", JSON.stringify({ fontSize: 16, margin: "wide" }));
    localStorage.setItem("lyceum:page-reader:book:read", JSON.stringify({ place: "1:2" }));
    expect(loadPageLook("new")).toEqual(DEFAULT_PAGE_LOOK);
    expect(loadPageLook("read")).toMatchObject({ fontSize: 16, margin: 76 });
  });
});
