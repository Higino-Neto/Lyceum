package com.higino.lyceum.mobile;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Draws PDF pages with the platform renderer (PDFium) into JPEG files that
 * the WebView loads by URL. The reader shows these images and moves them with
 * GPU transforms, so zooming and panning never wait for a page to be drawn.
 *
 * PdfRenderer is not thread safe: every document operation runs on one
 * render thread. Sharp renders are taken newest first (the page on screen
 * now matters more than one requested a moment ago); previews queue behind
 * them. Requests from an older generation (the reader has zoomed or moved
 * since) are dropped without drawing.
 */
@CapacitorPlugin(name = "LyceumPdf")
public class LyceumPdfPlugin extends Plugin {
    private static final int MAX_PIXELS = 9_000_000;

    private static final class Doc {
        final String key;
        final ParcelFileDescriptor fd;
        final PdfRenderer renderer;
        final float[] widths;
        final float[] heights;
        final AtomicInteger generation = new AtomicInteger();

        Doc(String key, ParcelFileDescriptor fd, PdfRenderer renderer, float[] widths, float[] heights) {
            this.key = key;
            this.fd = fd;
            this.renderer = renderer;
            this.widths = widths;
            this.heights = heights;
        }
    }

    private final Map<String, Doc> docs = new HashMap<>();
    private final LinkedBlockingDeque<Runnable> queue = new LinkedBlockingDeque<>();
    private final AtomicInteger docCounter = new AtomicInteger();
    private Thread worker;

    @Override
    public void load() {
        worker = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) {
                try {
                    queue.takeFirst().run();
                } catch (InterruptedException interrupted) {
                    return;
                } catch (Throwable ignored) {
                    // One failed job must never stop the render thread.
                }
            }
        }, "lyceum-pdf-render");
        worker.setPriority(Thread.NORM_PRIORITY + 1);
        worker.start();
        queue.offerLast(this::warmUp);
    }

    /**
     * The first PdfRenderer of a process pays for loading the PDF engine
     * (hundreds of ms on a slow phone). Doing it at startup, on a tiny file,
     * keeps that cost away from the moment a book is opened.
     */
    private void warmUp() {
        File file = new File(getContext().getCacheDir(), "lyceum-pdf-warmup.pdf");
        try {
            if (!file.exists()) {
                String pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(pdf.getBytes(StandardCharsets.US_ASCII));
                }
            }
            try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)) {
                PdfRenderer renderer = new PdfRenderer(fd);
                if (renderer.getPageCount() > 0) {
                    PdfRenderer.Page page = renderer.openPage(0);
                    Bitmap bitmap = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888);
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    page.close();
                    bitmap.recycle();
                }
                renderer.close();
            }
        } catch (Throwable ignored) {
            // Only a speed-up.
        }
    }

    @Override
    protected void handleOnDestroy() {
        queue.clear();
        queue.offerFirst(() -> {
            for (Doc doc : docs.values()) closeQuietly(doc);
            docs.clear();
        });
        if (worker != null) worker.interrupt();
    }

    /** A Capacitor file-server URL, a file:// URL, an absolute path or a content:// URI. */
    private static String resolveSource(String source) {
        if (source == null) return null;
        int fileMarker = source.indexOf("/_capacitor_file_");
        if (fileMarker >= 0) return decode(source.substring(fileMarker + "/_capacitor_file_".length()));
        int contentMarker = source.indexOf("/_capacitor_content_");
        if (contentMarker >= 0) return "content://" + source.substring(contentMarker + "/_capacitor_content_".length()).replaceFirst("^/", "");
        if (source.startsWith("file://")) return decode(source.substring("file://".length()));
        return source;
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8.name());
        } catch (Exception error) {
            return value;
        }
    }

    private ParcelFileDescriptor openDescriptor(String resolved) throws IOException {
        if (resolved.startsWith("content://")) {
            ParcelFileDescriptor fd = getContext().getContentResolver().openFileDescriptor(Uri.parse(resolved), "r");
            if (fd == null) throw new IOException("Cannot open " + resolved);
            return fd;
        }
        return ParcelFileDescriptor.open(new File(resolved), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static String sha1(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-1");
            byte[] bytes = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < 10; i++) out.append(String.format(Locale.ROOT, "%02x", bytes[i]));
            return out.toString();
        } catch (Exception error) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private File previewDir(String key) {
        return new File(getContext().getFilesDir(), "lyceum-pdf-previews/" + key);
    }

    private File renderDir(String key) {
        return new File(getContext().getCacheDir(), "lyceum-pdf-render/" + key);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String source = call.getString("source");
        String resolved = resolveSource(source);
        if (resolved == null || resolved.isEmpty()) {
            call.reject("Missing source");
            return;
        }
        queue.offerFirst(() -> {
            ParcelFileDescriptor fd = null;
            try {
                fd = openDescriptor(resolved);
                long size = fd.getStatSize();
                long modified = 0;
                if (!resolved.startsWith("content://")) modified = new File(resolved).lastModified();
                String key = sha1(resolved + "|" + size + "|" + modified);
                PdfRenderer renderer = new PdfRenderer(fd);
                int count = renderer.getPageCount();
                float[] widths = new float[count];
                float[] heights = new float[count];
                if (!readSizes(key, widths, heights)) {
                    for (int index = 0; index < count; index++) {
                        PdfRenderer.Page page = renderer.openPage(index);
                        widths[index] = page.getWidth();
                        heights[index] = page.getHeight();
                        page.close();
                    }
                    writeSizes(key, widths, heights);
                }
                String id = "pdf-" + docCounter.incrementAndGet();
                docs.put(id, new Doc(key, fd, renderer, widths, heights));
                JSObject result = new JSObject();
                result.put("id", id);
                result.put("key", key);
                result.put("pageCount", count);
                JSArray sizes = new JSArray();
                for (int index = 0; index < count; index++) {
                    sizes.put(Math.round(widths[index] * 100f) / 100.0);
                    sizes.put(Math.round(heights[index] * 100f) / 100.0);
                }
                result.put("sizes", sizes);
                result.put("previewDir", previewDir(key).getAbsolutePath());
                call.resolve(result);
            } catch (SecurityException protectedFile) {
                if (fd != null) try { fd.close(); } catch (IOException ignored) { }
                call.reject("PASSWORD", "PASSWORD");
            } catch (Throwable error) {
                if (fd != null) try { fd.close(); } catch (IOException ignored) { }
                call.reject(String.valueOf(error.getMessage()), "OPEN_FAILED");
            }
        });
    }

    private boolean readSizes(String key, float[] widths, float[] heights) {
        File file = new File(previewDir(key), "sizes.json");
        if (!file.exists()) return false;
        try {
            byte[] bytes = new byte[(int) file.length()];
            try (java.io.FileInputStream in = new java.io.FileInputStream(file)) {
                int read = 0;
                while (read < bytes.length) {
                    int n = in.read(bytes, read, bytes.length - read);
                    if (n < 0) break;
                    read += n;
                }
            }
            JSONArray array = new JSONArray(new String(bytes, StandardCharsets.UTF_8));
            if (array.length() != widths.length * 2) return false;
            for (int index = 0; index < widths.length; index++) {
                widths[index] = (float) array.getDouble(index * 2);
                heights[index] = (float) array.getDouble(index * 2 + 1);
            }
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    private void writeSizes(String key, float[] widths, float[] heights) {
        File dir = previewDir(key);
        if (!dir.exists() && !dir.mkdirs()) return;
        try {
            JSONArray array = new JSONArray();
            for (int index = 0; index < widths.length; index++) {
                array.put(widths[index]);
                array.put(heights[index]);
            }
            try (FileOutputStream out = new FileOutputStream(new File(dir, "sizes.json"))) {
                out.write(array.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
            // Sizes are a cache; the next open measures again.
        }
    }

    @PluginMethod
    public void setGeneration(PluginCall call) {
        Doc doc = docs.get(call.getString("id", ""));
        if (doc != null) doc.generation.set(call.getInt("generation", 0));
        call.resolve();
    }

    /**
     * Renders a page (or a tile of it) to a JPEG and resolves with its path.
     * `width` is the pixel width of the whole page; a tile is a normalized
     * rectangle of the (rotated) page drawn at that scale.
     */
    @PluginMethod
    public void render(PluginCall call) {
        String id = call.getString("id", "");
        int pageIndex = call.getInt("page", 0);
        int width = Math.max(16, call.getInt("width", 600));
        int rotation = ((call.getInt("rotation", 0) % 360) + 360) % 360;
        boolean preview = Boolean.TRUE.equals(call.getBoolean("preview", false));
        int generation = call.getInt("generation", 0);
        JSObject tile = call.getObject("tile", null);
        double tx = 0, ty = 0, tw = 1, th = 1;
        if (tile != null) {
            tx = tile.optDouble("x", 0);
            ty = tile.optDouble("y", 0);
            tw = tile.optDouble("width", 1);
            th = tile.optDouble("height", 1);
        }
        final double fx = tx, fy = ty, fw = tw, fh = th;
        final boolean isTile = tile != null;
        Runnable job = () -> {
            Doc doc = docs.get(id);
            if (doc == null) {
                call.reject("Closed", "CLOSED");
                return;
            }
            if (pageIndex < 0 || pageIndex >= doc.widths.length) {
                call.reject("Bad page", "BAD_PAGE");
                return;
            }
            if (!preview && generation < doc.generation.get()) {
                call.reject("Stale", "STALE");
                return;
            }
            String name = String.format(Locale.ROOT, isTile ? "p%d_w%d_r%d_t%.4f_%.4f_%.4f_%.4f.jpg" : "p%d_w%d_r%d.jpg", pageIndex + 1, width, rotation, fx, fy, fw, fh);
            File dir = preview ? previewDir(doc.key) : renderDir(doc.key);
            File out = new File(dir, name);
            if (out.exists() && out.length() > 0) {
                resolveFile(call, out, -1, -1);
                return;
            }
            Bitmap bitmap = null;
            PdfRenderer.Page page = null;
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
                page = doc.renderer.openPage(pageIndex);
                float pw = page.getWidth();
                float ph = page.getHeight();
                boolean swap = rotation == 90 || rotation == 270;
                float rw = swap ? ph : pw;
                float rh = swap ? pw : ph;
                float scale = width / rw;
                int fullHeight = Math.max(1, Math.round(rh * scale));
                int outWidth = Math.max(1, (int) Math.round(fw * width));
                int outHeight = Math.max(1, (int) Math.round(fh * fullHeight));
                if ((long) outWidth * outHeight > MAX_PIXELS) {
                    double shrink = Math.sqrt((double) MAX_PIXELS / ((long) outWidth * outHeight));
                    outWidth = Math.max(1, (int) (outWidth * shrink));
                    outHeight = Math.max(1, (int) (outHeight * shrink));
                    scale *= (float) shrink;
                    fullHeight = Math.max(1, Math.round(rh * scale));
                }
                float fullWidth = rw * scale;
                Matrix matrix = new Matrix();
                matrix.postScale(scale, scale);
                if (rotation == 90) { matrix.postRotate(90); matrix.postTranslate(ph * scale, 0); }
                else if (rotation == 180) { matrix.postRotate(180); matrix.postTranslate(pw * scale, ph * scale); }
                else if (rotation == 270) { matrix.postRotate(270); matrix.postTranslate(0, pw * scale); }
                if (isTile) matrix.postTranslate((float) (-fx * fullWidth), (float) (-fy * fullHeight));
                bitmap = Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888);
                bitmap.eraseColor(Color.WHITE);
                page.render(bitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                page.close();
                page = null;
                File temp = new File(dir, name + ".tmp");
                try (FileOutputStream stream = new FileOutputStream(temp)) {
                    bitmap.compress(Bitmap.CompressFormat.JPEG, preview ? 72 : 88, stream);
                }
                if (!temp.renameTo(out)) throw new IOException("Cannot write " + out);
                resolveFile(call, out, outWidth, outHeight);
            } catch (Throwable error) {
                call.reject(String.valueOf(error.getMessage()), "RENDER_FAILED");
            } finally {
                if (page != null) page.close();
                if (bitmap != null) bitmap.recycle();
            }
        };
        if (preview) queue.offerLast(job);
        else queue.offerFirst(job);
    }

    private static void resolveFile(PluginCall call, File file, int width, int height) {
        JSObject result = new JSObject();
        result.put("path", file.getAbsolutePath());
        if (width > 0) result.put("width", width);
        if (height > 0) result.put("height", height);
        call.resolve(result);
    }

    @PluginMethod
    public void close(PluginCall call) {
        String id = call.getString("id", "");
        queue.offerFirst(() -> {
            Doc doc = docs.remove(id);
            if (doc != null) closeQuietly(doc);
            trimRenderCache(getContext(), 160L * 1024 * 1024);
        });
        call.resolve();
    }

    /** Forgets every cached image of a book (previews included), e.g. when it is deleted. */
    @PluginMethod
    public void forget(PluginCall call) {
        String key = call.getString("key", "");
        if (key.isEmpty() || key.contains("/") || key.contains("..")) {
            call.reject("Bad key");
            return;
        }
        queue.offerLast(() -> {
            deleteTree(previewDir(key));
            deleteTree(renderDir(key));
        });
        call.resolve();
    }

    private static void closeQuietly(Doc doc) {
        try { doc.renderer.close(); } catch (Throwable ignored) { }
        try { doc.fd.close(); } catch (Throwable ignored) { }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    /** Keeps the sharp-render cache under a budget, oldest files first. */
    private static void trimRenderCache(Context context, long budget) {
        File root = new File(context.getCacheDir(), "lyceum-pdf-render");
        java.util.List<File> files = new java.util.ArrayList<>();
        File[] books = root.listFiles();
        if (books == null) return;
        long total = 0;
        for (File book : books) {
            File[] images = book.listFiles();
            if (images == null) continue;
            for (File image : images) {
                files.add(image);
                total += image.length();
            }
        }
        if (total <= budget) return;
        files.sort((a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File file : files) {
            if (total <= budget * 3 / 4) break;
            total -= file.length();
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }
}
