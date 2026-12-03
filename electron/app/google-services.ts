/** Lazily created Google integrations (Kindle e-mail via Gmail, Google Drive). */
import electron from "electron";
import path from "node:path";
import { getAllDocuments, getDocumentByHash } from "../local-database";
import { KindleEmailService } from "../services/kindle-email";
import { getLibraryRoots } from "../services/library-service";
import { GoogleDriveService } from "../services/google-drive";
import fs from "fs";
import { createRequire } from "node:module";
import { LIBRARY_PATH, getUniqueFilePath } from "../services/file-service";

const { app } = electron;
const require = createRequire(import.meta.url);
let kindleEmailService: KindleEmailService | null = null;

export function getKindleEmailService() {
  kindleEmailService ||= new KindleEmailService(
    path.join(app.getPath("userData"), "kindle-email.json"),
    electron.safeStorage,
    {
      // Desktop OAuth client from Google Cloud Console; a runtime env var overrides the build-time value.
      googleClient: {
        clientId: process.env.LYCEUM_GOOGLE_CLIENT_ID || import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || "",
        clientSecret: process.env.LYCEUM_GOOGLE_CLIENT_SECRET || import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_SECRET || undefined,
      },
      openBrowser: (url) => electron.shell.openExternal(url),
    },
  );
  return kindleEmailService;
}

// Google Drive as a library source (browse, download, back up). Its Google
// connection and token are separate from the Kindle e-mail sign-in.
let googleDriveService: GoogleDriveService | null = null;

export function getGoogleDriveService() {
  googleDriveService ||= new GoogleDriveService({
    googleClient: {
      clientId: process.env.LYCEUM_GOOGLE_CLIENT_ID || import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || "",
      clientSecret: process.env.LYCEUM_GOOGLE_CLIENT_SECRET || import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_SECRET || undefined,
    },
    openBrowser: (url) => electron.shell.openExternal(url),
    secrets: electron.safeStorage,
    configPath: path.join(app.getPath("userData"), "google-drive.json"),
    thumbnailCacheDir: path.join(app.getPath("userData"), "drive-thumbnails"),
    libraryPath: LIBRARY_PATH,
    hasLocalHash: (fileHash) => Boolean(getDocumentByHash(fileHash)),
    listLocalBooks: () => getAllDocuments()
      .filter((document) => document.filePath && document.fileHash && fs.existsSync(document.filePath))
      .map((document) => ({
        fileHash: document.fileHash,
        filePath: document.filePath,
        title: document.title,
        author: document.author,
        thumbnailPath: document.thumbnailPath,
      })),
    libraryRoots: () => getLibraryRoots(),
    uniqueFilePath: getUniqueFilePath,
    coverThumbnail: async (imagePath) => {
      const sharp = require("sharp");
      return sharp(imagePath).resize(400, undefined, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    },
  });
  return googleDriveService;
}
