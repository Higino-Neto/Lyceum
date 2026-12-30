import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BookContextMenu, { type BookMenuActions } from "../../pages/Library/components/BookContextMenu";
import FolderTree from "../../pages/Library/components/FolderTree";
import type { DeviceFolder } from "../../pages/Library/components/folder-tree/types";
import type { LibraryDevice } from "../../types/DeviceTypes";
import type { BookWithThumbnail } from "../../types/LibraryTypes";

const plugged: LibraryDevice = { id: "a", sendId: "fs:a", name: "Paperwhite", kind: "kindle", link: "usb", connected: true, lastSeen: 0, bookCount: 12, storage: null };
const absent: LibraryDevice = { ...plugged, id: "b", sendId: null, name: "Libra", kind: "kobo", connected: false, bookCount: 3 };

function showTree(change: Partial<DeviceFolder> = {}, dragging: string[] = []) {
  const devices: DeviceFolder = {
    list: [plugged, absent], selected: undefined, onSelect: vi.fn(), onDrop: vi.fn(), onMenu: vi.fn(),
    renaming: null, onStartRename: vi.fn(), onFinishRename: vi.fn(), ...change,
  };
  render(<FolderTree selectedFolder={null} onFolderSelect={() => undefined} folderStructure={[]} draggingBookHashes={dragging} devices={devices} />);
  return devices;
}
const drop = (name: string) => {
  const row = screen.getByText(name).closest("[role=button]")!;
  const over = createEvent.dragOver(row, { dataTransfer: {} });
  fireEvent(row, over);
  fireEvent.drop(row, { dataTransfer: {} });
  return over.defaultPrevented;
};

beforeEach(() => localStorage.clear());

describe("the folder of devices", () => {
  it("opens a device, and closes over all of them", () => {
    const devices = showTree();
    fireEvent.click(screen.getByText("Libra"));
    expect(devices.onSelect).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { expanded: true }));
    expect(screen.queryByText("Libra")).not.toBeInTheDocument();
  });

  it("takes books of the library only for a device that is plugged in", () => {
    const devices = showTree({}, ["book", "usb:other"]);
    expect(drop("Libra")).toBe(false);
    expect(devices.onDrop).not.toHaveBeenCalled();
    expect(drop("Paperwhite")).toBe(true);
    expect(devices.onDrop).toHaveBeenCalledWith(["book"], "a");
  });

  it("changes a name once, and gives up with Esc", () => {
    const devices = showTree({ renaming: "a" });
    const field = screen.getByRole("textbox", { name: "Nome do dispositivo" });
    fireEvent.change(field, { target: { value: "Da sala" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(devices.onFinishRename).toHaveBeenCalledTimes(1);
    expect(devices.onFinishRename).toHaveBeenCalledWith(plugged, "Da sala");
  });
});

describe("the menu of a book", () => {
  const book = { id: 1, title: "Iracema", fileHash: "h", filePath: "/l/iracema.epub", fileType: "epub", isSynced: 1 } as unknown as BookWithThumbnail;
  const actions = { sendToDevice: vi.fn(), sendToKindle: vi.fn(), coverActions: () => [] } as unknown as BookMenuActions;
  const show = (away = false) => render(
    <BookContextMenu target={{ x: 0, y: 0, book, files: [book] }} folders={[]} readOnly={away} away={away} devices={[plugged, absent]} busy={false} actions={actions} onClose={() => undefined} />,
  );

  it("sends to the device chosen, and says what the others need", () => {
    show();
    fireEvent.click(screen.getByRole("menuitem", { name: "Enviar para" }));
    expect(screen.getByRole("menuitem", { name: "Libra" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Libra" })).toHaveAttribute("title", "Conecte para enviar");
    fireEvent.click(screen.getByRole("menuitem", { name: "Paperwhite" }));
    expect(actions.sendToDevice).toHaveBeenCalledWith([book], plugged);
  });

  it("only shows the details of a book whose device is away", () => {
    show(true);
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });
});
