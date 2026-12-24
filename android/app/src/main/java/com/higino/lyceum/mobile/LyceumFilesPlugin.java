package com.higino.lyceum.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.FileObserver;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native file operations for Lyceum Mobile 3.0. Bytes never cross the
 * JavaScript bridge: copies, moves, deletes and hashes are streamed here and
 * JavaScript only receives paths and metadata. Readers open files through
 * Capacitor's local server (convertFileSrc), including content:// URIs.
 *
 * Also owns "All files access" (MANAGE_EXTERNAL_STORAGE): status, request,
 * scanning shared storage for book files and watching the Download folder.
 */
@CapacitorPlugin(
    name = "LyceumFiles",
    permissions = { @com.getcapacitor.annotation.Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "storage") }
)
public class LyceumFilesPlugin extends Plugin {
    private static final Set<String> BOOK_EXTENSIONS = new HashSet<>(Arrays.asList("pdf", "epub", "txt", "docx"));
    private static final Set<String> SKIPPED_DIRECTORIES = new HashSet<>(Arrays.asList(
        ".thumbnails", ".trash", "lost+found", "cache", ".cache", "node_modules"
    ));
    private static final Map<String, AtomicBoolean> CANCELLATIONS = new ConcurrentHashMap<>();
    private final List<FileObserver> observers = new ArrayList<>();

    // ---- paths ---------------------------------------------------------

    private File filesRoot() {
        return getContext().getFilesDir();
    }

    /** Resolves an app-relative path (inside files/) or an absolute path. */
    private File resolveFile(String path) {
        if (path == null) throw new IllegalArgumentException("Missing path");
        if (path.startsWith("file://")) path = Uri.parse(path).getPath();
        File file = path.startsWith("/") ? new File(path) : new File(filesRoot(), path);
        return file;
    }

    private InputStream openInput(String source) throws Exception {
        if (source.startsWith("content://")) {
            InputStream input = getContext().getContentResolver().openInputStream(Uri.parse(source));
            if (input == null) throw new IllegalStateException("UNAVAILABLE");
            return input;
        }
        return new FileInputStream(resolveFile(source));
    }

    private static String hex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format(Locale.ROOT, "%02x", value));
        return builder.toString();
    }

    /** Numbers that fit in an int arrive as one, and `getLong` then gives its default. */
    private static long longOption(PluginCall call, String name) {
        return call.getData().optLong(name, 0L);
    }

    @PluginMethod
    public void getPaths(PluginCall call) {
        JSObject response = new JSObject();
        response.put("files", filesRoot().getAbsolutePath());
        response.put("cache", getContext().getCacheDir().getAbsolutePath());
        response.put("external", Environment.getExternalStorageDirectory().getAbsolutePath());
        response.put("download", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).getAbsolutePath());
        call.resolve(response);
    }

    // ---- streaming copy / hash ------------------------------------------

    /**
     * Streams `source` (content:// URI, file:// URI, absolute or app-relative
     * path) to `destination` (app-relative or absolute), computing SHA-256 on
     * the way. Writes to a temporary file first so a failed copy never leaves
     * a truncated book behind.
     */
    @PluginMethod
    public void copy(PluginCall call) {
        String source = call.getString("source");
        String destination = call.getString("destination");
        String requestId = call.getString("requestId", "");
        if (source == null || destination == null) {
            call.reject("Missing source or destination", "BAD_ARGS");
            return;
        }
        AtomicBoolean cancelled = new AtomicBoolean(false);
        if (!requestId.isEmpty()) CANCELLATIONS.put(requestId, cancelled);
        execute(() -> {
            File target = resolveFile(destination);
            File temp = new File(target.getAbsolutePath() + ".part");
            try {
                File parent = target.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IllegalStateException("MKDIR_FAILED");
                long total = longOption(call, "size");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long copied = 0;
                long lastReport = 0;
                try (InputStream input = openInput(source); OutputStream output = new FileOutputStream(temp)) {
                    byte[] buffer = new byte[256 * 1024];
                    int read;
                    while ((read = input.read(buffer)) >= 0) {
                        if (cancelled.get()) throw new InterruptedException("CANCELLED");
                        output.write(buffer, 0, read);
                        digest.update(buffer, 0, read);
                        copied += read;
                        if (!requestId.isEmpty() && copied - lastReport > 1024 * 1024) {
                            lastReport = copied;
                            JSObject progress = new JSObject();
                            progress.put("requestId", requestId);
                            progress.put("loaded", copied);
                            progress.put("total", total);
                            notifyListeners("copyProgress", progress);
                        }
                    }
                }
                if (target.exists() && !target.delete()) throw new IllegalStateException("REPLACE_FAILED");
                if (!temp.renameTo(target)) throw new IllegalStateException("RENAME_FAILED");
                JSObject response = new JSObject();
                response.put("path", target.getAbsolutePath());
                response.put("size", copied);
                response.put("sha256", hex(digest.digest()));
                call.resolve(response);
            } catch (InterruptedException error) {
                temp.delete();
                call.reject("Cancelled", "CANCELLED");
            } catch (SecurityException error) {
                temp.delete();
                call.reject("Permission denied", "PERMISSION", error);
            } catch (Exception error) {
                temp.delete();
                call.reject(String.valueOf(error.getMessage()), "COPY_FAILED", error);
            } finally {
                if (!requestId.isEmpty()) CANCELLATIONS.remove(requestId);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        AtomicBoolean flag = CANCELLATIONS.get(call.getString("requestId", ""));
        if (flag != null) flag.set(true);
        call.resolve();
    }

    @PluginMethod
    public void hash(PluginCall call) {
        String source = call.getString("source");
        if (source == null) {
            call.reject("Missing source", "BAD_ARGS");
            return;
        }
        execute(() -> {
            try (InputStream input = openInput(source)) {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[256 * 1024];
                long size = 0;
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    digest.update(buffer, 0, read);
                    size += read;
                }
                JSObject response = new JSObject();
                response.put("sha256", hex(digest.digest()));
                response.put("size", size);
                call.resolve(response);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "HASH_FAILED", error);
            }
        });
    }

    /** Writes base64 content (small files only: covers, backups) to a path. */
    @PluginMethod
    public void writeBase64(PluginCall call) {
        String path = call.getString("path");
        String data = call.getString("data", "");
        execute(() -> {
            try {
                File target = resolveFile(path);
                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                byte[] bytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT);
                try (OutputStream output = new FileOutputStream(target)) {
                    output.write(bytes);
                }
                JSObject response = new JSObject();
                response.put("path", target.getAbsolutePath());
                response.put("size", bytes.length);
                call.resolve(response);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "WRITE_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void move(PluginCall call) {
        String from = call.getString("from");
        String to = call.getString("to");
        execute(() -> {
            try {
                File source = resolveFile(from);
                File target = resolveFile(to);
                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                if (!source.renameTo(target)) throw new IllegalStateException("MOVE_FAILED");
                JSObject response = new JSObject();
                response.put("path", target.getAbsolutePath());
                call.resolve(response);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "MOVE_FAILED", error);
            }
        });
    }

    /** Folders the app owns (page previews) are removed with their contents. */
    private static boolean deleteRecursively(File target) {
        File[] children = target.isDirectory() ? target.listFiles() : null;
        if (children != null) for (File child : children) deleteRecursively(child);
        return target.delete();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path");
        execute(() -> {
            try {
                File target = resolveFile(path);
                // Only files the app owns may be deleted from JavaScript.
                if (!target.getCanonicalPath().startsWith(filesRoot().getCanonicalPath())
                    && !target.getCanonicalPath().startsWith(getContext().getCacheDir().getCanonicalPath())) {
                    throw new SecurityException("OUTSIDE_APP_STORAGE");
                }
                boolean removed = !target.exists() || deleteRecursively(target);
                JSObject response = new JSObject();
                response.put("removed", removed);
                call.resolve(response);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "REMOVE_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void stat(PluginCall call) {
        String source = call.getString("source");
        execute(() -> {
            JSObject response = new JSObject();
            try {
                if (source != null && source.startsWith("content://")) {
                    Uri uri = Uri.parse(source);
                    try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            response.put("exists", true);
                            int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                            int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                            int modifiedIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                            if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) response.put("size", cursor.getLong(sizeIndex));
                            if (nameIndex >= 0) response.put("name", cursor.getString(nameIndex));
                            if (modifiedIndex >= 0 && !cursor.isNull(modifiedIndex)) response.put("modifiedAt", cursor.getLong(modifiedIndex));
                        } else {
                            response.put("exists", false);
                        }
                    }
                } else {
                    File file = resolveFile(source);
                    response.put("exists", file.exists());
                    if (file.exists()) {
                        response.put("size", file.length());
                        response.put("modifiedAt", file.lastModified());
                        response.put("name", file.getName());
                        response.put("path", file.getAbsolutePath());
                    }
                }
                call.resolve(response);
            } catch (SecurityException error) {
                response.put("exists", false);
                response.put("denied", true);
                call.resolve(response);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "STAT_FAILED", error);
            }
        });
    }

    // ---- All files access -------------------------------------------------

    private boolean hasAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return Environment.isExternalStorageManager();
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void storageAccess(PluginCall call) {
        JSObject response = new JSObject();
        response.put("granted", hasAllFilesAccess());
        response.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(response);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        if (hasAllFilesAccess()) {
            JSObject response = new JSObject();
            response.put("granted", true);
            call.resolve(response);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            try {
                startActivityForResult(call, intent, "storageAccessResult");
            } catch (Exception error) {
                startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION), "storageAccessResult");
            }
        } else {
            requestPermissionForAlias("storage", call, "legacyStorageResult");
        }
    }

    @ActivityCallback
    private void storageAccessResult(PluginCall call, ActivityResult result) {
        JSObject response = new JSObject();
        response.put("granted", hasAllFilesAccess());
        call.resolve(response);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void legacyStorageResult(PluginCall call) {
        JSObject response = new JSObject();
        response.put("granted", hasAllFilesAccess());
        call.resolve(response);
    }

    // ---- scanning shared storage -------------------------------------------

    private static String extensionOf(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /**
     * Android/data and Android/obb are private to other apps (and unreadable).
     * Android/media is shared: WhatsApp and Telegram keep received documents there.
     */
    private static boolean isSkippedDirectory(File directory) {
        String name = directory.getName().toLowerCase(Locale.ROOT);
        if (SKIPPED_DIRECTORIES.contains(name)) return true;
        File parent = directory.getParentFile();
        return parent != null && "android".equalsIgnoreCase(parent.getName()) && !"media".equals(name);
    }

    /** Internal storage plus any SD card or USB drive that is mounted. */
    private List<File> storageRoots() {
        List<File> roots = new ArrayList<>();
        roots.add(Environment.getExternalStorageDirectory());
        for (File directory : getContext().getExternalFilesDirs(null)) {
            if (directory == null) continue;
            int cut = directory.getAbsolutePath().indexOf("/Android/data/");
            if (cut <= 0) continue;
            File volume = new File(directory.getAbsolutePath().substring(0, cut));
            if (!roots.contains(volume)) roots.add(volume);
        }
        return roots;
    }

    /**
     * Lists book files under `root` (absolute path), breadth first, skipping
     * hidden and system folders. Returns path, size and modification time.
     */
    @PluginMethod
    public void listBooks(PluginCall call) {
        String root = call.getString("root");
        int maxDepth = call.getInt("maxDepth", 12);
        int maxFiles = call.getInt("maxFiles", 20000);
        execute(() -> {
            try {
                if (!hasAllFilesAccess()) throw new SecurityException("NO_ACCESS");
                File base = new File(root);
                JSArray files = new JSArray();
                ArrayDeque<Object[]> queue = new ArrayDeque<>();
                queue.add(new Object[] { base, 0 });
                int count = 0;
                while (!queue.isEmpty() && count < maxFiles) {
                    Object[] item = queue.poll();
                    File directory = (File) item[0];
                    int depth = (Integer) item[1];
                    File[] children = directory.listFiles();
                    if (children == null) continue;
                    for (File child : children) {
                        String name = child.getName();
                        if (name.startsWith(".")) continue;
                        if (child.isDirectory()) {
                            if (depth < maxDepth && !isSkippedDirectory(child)) {
                                queue.add(new Object[] { child, depth + 1 });
                            }
                        } else if (BOOK_EXTENSIONS.contains(extensionOf(name)) && child.length() > 0) {
                            JSObject file = new JSObject();
                            file.put("path", child.getAbsolutePath());
                            file.put("name", name);
                            file.put("size", child.length());
                            file.put("modifiedAt", child.lastModified());
                            files.put(file);
                            count += 1;
                        }
                    }
                }
                JSObject response = new JSObject();
                response.put("files", files);
                response.put("truncated", count >= maxFiles);
                call.resolve(response);
            } catch (SecurityException error) {
                call.reject("No storage access", "NO_ACCESS", error);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "SCAN_FAILED", error);
            }
        });
    }

    /**
     * Finds folders on shared storage that contain books, with counts, for
     * the "recommended folders" list. Download is always reported first.
     */
    @PluginMethod
    public void discoverBookFolders(PluginCall call) {
        int maxDepth = call.getInt("maxDepth", 12);
        execute(() -> {
            try {
                if (!hasAllFilesAccess()) throw new SecurityException("NO_ACCESS");
                File base = Environment.getExternalStorageDirectory();
                Map<String, int[]> counts = new LinkedHashMap<>();
                ArrayDeque<Object[]> queue = new ArrayDeque<>();
                for (File root : storageRoots()) queue.add(new Object[] { root, 0 });
                int visited = 0;
                while (!queue.isEmpty() && visited < 20000) {
                    Object[] item = queue.poll();
                    File directory = (File) item[0];
                    int depth = (Integer) item[1];
                    File[] children = directory.listFiles();
                    visited += 1;
                    if (children == null) continue;
                    int books = 0;
                    for (File child : children) {
                        String name = child.getName();
                        if (name.startsWith(".")) continue;
                        if (child.isDirectory()) {
                            if (depth < maxDepth && !isSkippedDirectory(child)) {
                                queue.add(new Object[] { child, depth + 1 });
                            }
                        } else if (BOOK_EXTENSIONS.contains(extensionOf(name)) && child.length() > 0) {
                            books += 1;
                        }
                    }
                    if (books > 0 && depth > 0) counts.put(directory.getAbsolutePath(), new int[] { books, depth });
                }
                JSArray folders = new JSArray();
                for (Map.Entry<String, int[]> entry : counts.entrySet()) {
                    JSObject folder = new JSObject();
                    folder.put("path", entry.getKey());
                    folder.put("name", new File(entry.getKey()).getName());
                    folder.put("count", entry.getValue()[0]);
                    folder.put("depth", entry.getValue()[1]);
                    folders.put(folder);
                }
                JSObject response = new JSObject();
                response.put("root", base.getAbsolutePath());
                response.put("folders", folders);
                call.resolve(response);
            } catch (SecurityException error) {
                call.reject("No storage access", "NO_ACCESS", error);
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "SCAN_FAILED", error);
            }
        });
    }

    /** Watches folders (absolute paths) while the app runs; emits "folderChanged". */
    @PluginMethod
    public void watch(PluginCall call) {
        JSArray paths = call.getArray("paths", new JSArray());
        stopObservers();
        try {
            for (int index = 0; index < paths.length(); index += 1) {
                String path = paths.getString(index);
                File directory = new File(path);
                if (!directory.isDirectory()) continue;
                FileObserver observer = new FileObserver(path, FileObserver.CLOSE_WRITE | FileObserver.MOVED_TO | FileObserver.DELETE | FileObserver.MOVED_FROM) {
                    @Override
                    public void onEvent(int event, String name) {
                        if (name == null || !BOOK_EXTENSIONS.contains(extensionOf(name))) return;
                        JSObject change = new JSObject();
                        change.put("folder", path);
                        change.put("name", name);
                        change.put("removed", (event & (FileObserver.DELETE | FileObserver.MOVED_FROM)) != 0);
                        notifyListeners("folderChanged", change);
                    }
                };
                observer.startWatching();
                observers.add(observer);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject(String.valueOf(error.getMessage()), "WATCH_FAILED", error);
        }
    }

    private void stopObservers() {
        for (FileObserver observer : observers) observer.stopWatching();
        observers.clear();
    }

    @Override
    protected void handleOnDestroy() {
        stopObservers();
        super.handleOnDestroy();
    }
}
