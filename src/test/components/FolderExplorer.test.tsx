import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FolderPathBar } from "../../pages/Library/components/FolderExplorer";
import { getFolderChildren } from "../../pages/Library/utils";
import { FolderInfo } from "../../types/LibraryTypes";

const folders: FolderInfo[] = [
  {
    name: "Computer Science",
    path: "Computer Science",
    fullPath: "C:\\library\\Computer Science",
    bookCount: 17,
    subfolders: [
      {
        name: "Machine Learning",
        path: "Computer Science\\Machine Learning",
        fullPath: "C:\\library\\Computer Science\\Machine Learning",
        bookCount: 2,
        subfolders: [
          {
            name: "Deep Learning",
            path: "Computer Science\\Machine Learning\\Deep Learning",
            fullPath:
              "C:\\library\\Computer Science\\Machine Learning\\Deep Learning",
            bookCount: 8,
            subfolders: [],
          },
        ],
      },
    ],
  },
];

describe("FolderExplorer", () => {
  it("returns folders visible at the selected level", () => {
    expect(getFolderChildren(folders, null).map((folder) => folder.name)).toEqual([
      "Computer Science",
    ]);
    expect(
      getFolderChildren(folders, "Computer Science/Machine Learning").map(
        (folder) => folder.name,
      ),
    ).toEqual(["Deep Learning"]);
  });

  it("navigates through breadcrumbs", () => {
    const onFolderSelect = vi.fn();
    render(
      <FolderPathBar
        folders={folders}
        selectedFolder="Computer Science/Machine Learning"
        onFolderSelect={onFolderSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Computer Science" }));

    expect(onFolderSelect).toHaveBeenCalledWith("Computer Science");
  });

  it("goes back and forward only where there is a place to go", () => {
    const onBack = vi.fn();
    render(<FolderPathBar folders={folders} selectedFolder="Computer Science" onFolderSelect={vi.fn()} onBack={onBack} />);

    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(onBack).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Avançar" })).toBeDisabled();
  });
});
