import type {
  FolderChangedPayload,
  FolderInfo,
  LibraryRootInfo,
  WatchFolderInfo,
} from "../../../../types/LibraryTypes";
import type { DocumentRecord } from "../../../../types/ReadingTypes";
import type { TranslationKey } from "../../../../i18n";

export interface FolderTreeProps {
  selectedFolder: string | null;
  onFolderSelect: (folderPath: string | null) => void;
  localDocuments?: DocumentRecord[];
  folderBookCounts?: Record<string, number>;
  folderStructure?: FolderInfo[];
  libraryRoots?: LibraryRootInfo[];
  includeSubfolders?: boolean;
  onFoldersChanged?: () => Promise<void> | void;
  onMoveBook?: (fileHash: string, targetFolder: string | null) => Promise<boolean>;
  onMoveBooks?: (fileHashes: string[], targetFolder: string | null) => Promise<boolean>;
  draggingBookHash?: string | null;
  draggingBookHashes?: string[];
  onImportBook?: (targetFolder: string | null) => Promise<void>;
  /** Books on connected readers and drives. */
  usbCount?: number;
  usbSelected?: boolean;
  onUsbSelect?: () => void;
  /** Books of the library dropped on the devices. */
  onUsbDrop?: (fileHashes: string[]) => void;
  /** Google Drive row under "Source folders" (desktop only). */
  driveSelected?: boolean;
  onDriveSelect?: () => void;
  /** Books of the reading log that are not files here; hidden when there are none. */
  externalBookCount?: number;
  externalSelected?: boolean;
  onExternalSelect?: () => void;
}

export interface ContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  folder: FolderInfo | null;
}

export interface FlatFolderNode {
  folder: FolderInfo;
  depth: number;
  isExpanded: boolean;
  sourcePathLabel?: string;
  readOnly?: boolean;
}

export type FolderTreeListItem =
  | { kind: "root"; totalBooks: number; dropTarget: boolean }
  | { kind: "folder"; node: FlatFolderNode }
  | { kind: "create"; parentPath: string | null; depth: number }
  | {
      kind: "section";
      id: string;
      labelKey: TranslationKey;
      onAdd?: () => void;
    }
  | { kind: "watch"; folder: WatchFolderInfo; count: number | string }
  | { kind: "drive" }
  | { kind: "usb" }
  | { kind: "external" };

export interface FolderTreeData {
  folders: FolderInfo[];
  libraryRoots: LibraryRootInfo[];
  watchFolders: WatchFolderInfo[];
  watchFolderCounts: Record<number, number>;
  isLoading: boolean;
  refreshFolders?: () => Promise<void>;
}

export type LoadFolderChildren = (folderPath: string | null) => Promise<FolderInfo[]>;

export type FolderChangedHandler = (payload: FolderChangedPayload) => void;
