import type {
  FolderChangedPayload,
  FolderInfo,
  LibraryRootInfo,
  WatchFolderInfo,
} from "../../../../types/LibraryTypes";
import type { MouseEvent } from "react";
import type { LibraryDevice } from "../../../../types/DeviceTypes";
import type { DocumentRecord } from "../../../../types/ReadingTypes";
import type { TranslationKey } from "../../../../i18n";

/** "Devices" in the sidebar, with the ones it has inside. */
export interface DeviceFolder {
  list: LibraryDevice[];
  /** The open one; null is the folder itself, and undefined another place. */
  selected: string | null | undefined;
  onSelect: (id: string | null) => void;
  /** Books of the library dropped on a device, or on the folder when it is null. */
  onDrop: (fileHashes: string[], id: string | null) => void;
  onMenu: (event: MouseEvent, device: LibraryDevice) => void;
  /** The one whose name is being changed here. */
  renaming: string | null;
  onStartRename: (id: string) => void;
  onFinishRename: (device: LibraryDevice, name: string | null) => void;
}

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
  /** Left out where there are no devices to show. */
  devices?: DeviceFolder;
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
  | { kind: "devices" }
  | { kind: "device"; device: LibraryDevice }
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
