package com.agentsbakery.myequal;

import android.app.ActivityManager;
import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mediapipe.tasks.genai.llminference.LlmInference;
import com.google.mediapipe.tasks.genai.llminference.LlmInferenceSession;
import com.google.mediapipe.tasks.genai.llminference.PromptTemplates;
import com.google.mlkit.genai.common.DownloadCallback;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.common.GenAiException;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.SystemInstruction;
import com.google.mlkit.genai.prompt.TextPart;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Equal's language model on the phone itself. Nothing given to it leaves the phone.
 *
 * Two engines, best first:
 *  1. Gemini Nano, which some phones carry as part of Android (AICore), used through ML Kit's Prompt API.
 *     Android downloads and updates it; nothing to fetch ourselves.
 *  2. Otherwise a small open model (Qwen2.5 1.5B Instruct, Apache 2.0) run on the CPU by MediaPipe. It is
 *     downloaded once, by Android's download manager (Wi-Fi only unless the person says otherwise), from a
 *     fixed revision on Hugging Face, into this app's private storage, and used only after its SHA-256
 *     matches the one written here.
 *
 * The web page asks for a JSON answer in words (see web/app/native.ts); neither engine constrains output.
 */
final class OnDeviceModel {
    /** A downloadable model file. */
    static final class Variant {
        final String id, url, sha256, label;
        final long bytes;
        final int contextTokens;

        Variant(String id, String url, String sha256, long bytes, int contextTokens, String label) {
            this.id = id;
            this.url = url;
            this.sha256 = sha256;
            this.bytes = bytes;
            this.contextTokens = contextTokens;
            this.label = label;
        }
    }

    private static final String HF = "https://huggingface.co/litert-community/";
    static final Variant QWEN_15 = new Variant(
        "qwen2.5-1.5b",
        HF + "Qwen2.5-1.5B-Instruct/resolve/60257f9f1d00ca1f24cc5ce3b829b4139be1ca2b/Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv1280.task",
        "8d867a7c93a6acf2892f08e0174e2f6f351ad256b7e3cfb6d6cd9c89794b42e0",
        1597913616L, 1280, "Qwen2.5 1.5B");
    static final Variant QWEN_05 = new Variant(
        "qwen2.5-0.5b",
        HF + "Qwen2.5-0.5B-Instruct/resolve/49bfd323c25c9dae2118906e1f3ffd16e0729b13/Qwen2.5-0.5B-Instruct_multi-prefill-seq_q8_ekv1280.task",
        "e608953f169aeb1bd7b9155fec2559825e08453fc209b84eda3a781ed0452fd2",
        546660344L, 1280, "Qwen2.5 0.5B");

    private final Context context;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(); // one model call at a time
    private GenerativeModelFutures nano;
    private Integer nanoStatus; // FeatureStatus, once asked
    private LlmInference local;
    private String localId;
    private volatile String verifying; // a variant id while its file is being checked
    private volatile String lastError;

    OnDeviceModel(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences("equal-model", Context.MODE_PRIVATE);
    }

    // ---------- which engine

    private long totalRam() {
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        ((ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(info);
        return info.totalMem;
    }

    private static boolean cpuSupported() {
        for (String abi : Build.SUPPORTED_ABIS) if (abi.equals("arm64-v8a") || abi.equals("x86_64")) return true;
        return false;
    }

    /**
     * The file this phone uses. Only the 1.5B model is offered: on the reading benchmark the 0.5B one found
     * none of the plans (eval/local-bench.mjs --phone), so it stays for tests only.
     */
    Variant chosen() {
        return QWEN_05.id.equals(prefs.getString("variant", null)) ? QWEN_05 : QWEN_15;
    }

    /** The 1.5B model needs about 2 GB while it runs; phones with under ~4 GB cannot spare that. */
    private boolean enoughMemory() {
        return prefs.getString("variant", null) != null || totalRam() >= 3_500_000_000L;
    }

    /** Asks Android whether Gemini Nano is here (or can be). Answers quickly; caches the answer. */
    private int nanoStatus() {
        if (nanoStatus != null && nanoStatus == FeatureStatus.AVAILABLE) return nanoStatus;
        try {
            if (nano == null) nano = GenerativeModelFutures.from(Generation.INSTANCE.getClient());
            nanoStatus = nano.checkStatus().get(5, TimeUnit.SECONDS);
        } catch (Throwable e) {
            nanoStatus = FeatureStatus.UNAVAILABLE; // no AICore on this phone, or it did not answer
        }
        return nanoStatus;
    }

    private File fileFor(Variant v) {
        File dir = new File(context.getExternalFilesDir(null), "models");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, v.id + ".task");
    }

    private File partFor(Variant v) {
        return new File(fileFor(v).getPath() + ".part");
    }

    // ---------- state, as the page sees it

    static final class Info {
        String engine; // "nano" | "file" | "none"
        String state; // "ready" | "downloadable" | "downloading" | "verifying" | "unavailable"
        String label, why;
        long bytes, total;
    }

    /** Where things stand. Safe to call often (the page polls it while downloading). Never on the main thread. */
    Info info() {
        Info i = new Info();
        int nano = nanoStatus();
        if (nano != FeatureStatus.UNAVAILABLE) {
            i.engine = "nano";
            i.label = "Gemini Nano, built into this phone";
            i.state = nano == FeatureStatus.AVAILABLE ? "ready" : nano == FeatureStatus.DOWNLOADING ? "downloading" : "downloadable";
            return i;
        }
        if (!cpuSupported() || !enoughMemory()) {
            i.engine = "none";
            i.state = "unavailable";
            i.why = !cpuSupported() ? "This phone's processor cannot run Equal's model." : "This phone does not have enough memory for Equal's model (it needs about 4 GB).";
            return i;
        }
        Variant v = chosen();
        i.engine = "file";
        i.label = v.label;
        i.total = v.bytes;
        if (fileFor(v).isFile()) {
            i.state = "ready";
            i.bytes = v.bytes;
            return i;
        }
        if (v.id.equals(verifying)) {
            i.state = "verifying";
            i.bytes = v.bytes;
            return i;
        }
        long id = prefs.getLong("download", -1);
        if (id >= 0) {
            DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
                if (c != null && c.moveToFirst()) {
                    int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    long done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                    if (status == DownloadManager.STATUS_SUCCESSFUL) {
                        verify(v);
                        i.state = "verifying";
                        i.bytes = v.bytes;
                        return i;
                    }
                    if (status != DownloadManager.STATUS_FAILED) {
                        i.state = "downloading";
                        i.bytes = done;
                        if (status == DownloadManager.STATUS_PAUSED) {
                            int reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                            i.why = reason == DownloadManager.PAUSED_QUEUED_FOR_WIFI || reason == DownloadManager.PAUSED_WAITING_FOR_NETWORK
                                ? "Waiting for Wi-Fi."
                                : "Paused; Android will carry on.";
                        }
                        return i;
                    }
                    lastError = "The download failed. Try again.";
                }
            }
            prefs.edit().remove("download").apply();
        }
        i.state = "downloadable";
        i.why = lastError;
        return i;
    }

    // ---------- getting it

    /** Start getting the model. Wi-Fi only unless the person allows mobile data. */
    void download(boolean wifiOnly) {
        lastError = null;
        if (nanoStatus() != FeatureStatus.UNAVAILABLE) {
            if (nanoStatus == FeatureStatus.DOWNLOADABLE) {
                nano.download(new DownloadCallback() {
                    @Override
                    public void onDownloadFailed(GenAiException e) {
                        lastError = "Android could not download Gemini Nano: " + e.getMessage();
                        nanoStatus = null;
                    }

                    @Override
                    public void onDownloadCompleted() {
                        nanoStatus = null; // ask again: it should be available now
                    }
                });
                nanoStatus = FeatureStatus.DOWNLOADING;
            }
            return;
        }
        Variant v = chosen();
        if (fileFor(v).isFile() || prefs.getLong("download", -1) >= 0) return;
        //noinspection ResultOfMethodCallIgnored
        partFor(v).delete();
        DownloadManager.Request r = new DownloadManager.Request(Uri.parse(v.url))
            .setTitle("My Equal: on-device model")
            .setDescription(v.label + " for reading private chats on this phone")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setDestinationUri(Uri.fromFile(partFor(v)))
            .setAllowedOverMetered(!wifiOnly)
            .setAllowedOverRoaming(false);
        long id = ((DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
        prefs.edit().putLong("download", id).apply();
    }

    /** Check the downloaded file's size and SHA-256, then move it into place. Runs once, in the background. */
    private synchronized void verify(Variant v) {
        if (v.id.equals(verifying)) return;
        verifying = v.id;
        new Thread(() -> {
            File part = partFor(v);
            try {
                if (part.length() != v.bytes) throw new Exception("size");
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                byte[] buf = new byte[1 << 20];
                try (InputStream in = new FileInputStream(part)) {
                    for (int n; (n = in.read(buf)) > 0; ) sha.update(buf, 0, n);
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : sha.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equals(v.sha256)) throw new Exception("hash");
                if (!part.renameTo(fileFor(v))) throw new Exception("rename");
            } catch (Exception e) {
                lastError = "The downloaded model did not check out, so it was removed. Try again.";
                //noinspection ResultOfMethodCallIgnored
                part.delete();
            } finally {
                prefs.edit().remove("download").apply();
                verifying = null;
            }
        }, "equal-model-verify").start();
    }

    /** Remove the downloaded model and stop any download. Gemini Nano belongs to Android and stays. */
    void delete() {
        worker.execute(() -> {
            if (local != null) {
                local.close();
                local = null;
                localId = null;
            }
        });
        long id = prefs.getLong("download", -1);
        if (id >= 0) ((DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE)).remove(id);
        prefs.edit().remove("download").apply();
        for (Variant v : new Variant[] { QWEN_15, QWEN_05 }) {
            //noinspection ResultOfMethodCallIgnored
            fileFor(v).delete();
            //noinspection ResultOfMethodCallIgnored
            partFor(v).delete();
        }
        lastError = null;
    }

    /** For tests: use this file instead of the one chosen by the phone's memory. Null goes back to automatic. */
    void force(String variantId) {
        if (variantId == null) prefs.edit().remove("variant").apply();
        else prefs.edit().putString("variant", variantId).apply();
    }

    // ---------- using it

    interface Done {
        void ok(String text, String engine, long ms);

        void fail(String why);
    }

    /** One answer, greedy (temperature 0). Calls are queued and run one at a time off the main thread. */
    void generate(String system, String user, int maxTokens, Done done) {
        worker.execute(() -> {
            long t = System.currentTimeMillis();
            try {
                if (nanoStatus() == FeatureStatus.AVAILABLE) {
                    GenerateContentRequest.Builder b = new GenerateContentRequest.Builder(new SystemInstruction(system), new TextPart(user));
                    b.setTemperature(0f);
                    b.setTopK(1);
                    b.setMaxOutputTokens(maxTokens);
                    ListenableFuture<GenerateContentResponse> f = nano.generateContent(b.build());
                    GenerateContentResponse r = f.get(120, TimeUnit.SECONDS);
                    String text = r.getCandidates().isEmpty() ? "" : r.getCandidates().get(0).getText();
                    done.ok(text == null ? "" : text, "nano", System.currentTimeMillis() - t);
                    return;
                }
                Variant v = chosen();
                File f = fileFor(v);
                if (!f.isFile()) throw new IllegalStateException("The model is not downloaded yet.");
                if (local == null || !v.id.equals(localId)) {
                    if (local != null) local.close();
                    local = LlmInference.createFromOptions(context, LlmInference.LlmInferenceOptions.builder()
                        .setModelPath(f.getAbsolutePath())
                        .setMaxTokens(v.contextTokens)
                        .setMaxTopK(1)
                        .setPreferredBackend(LlmInference.Backend.CPU)
                        .build());
                    localId = v.id;
                }
                // The Qwen chat format, written out here so the file's own template cannot wrap it twice.
                PromptTemplates none = PromptTemplates.builder().setUserPrefix("").setUserSuffix("").setModelPrefix("").setModelSuffix("").setSystemPrefix("").setSystemSuffix("").build();
                try (LlmInferenceSession s = LlmInferenceSession.createFromOptions(local, LlmInferenceSession.LlmInferenceSessionOptions.builder()
                        .setTopK(1).setTemperature(0f).setRandomSeed(1).setPromptTemplates(none).build())) {
                    String prompt = "<|im_start|>system\n" + system + "<|im_end|>\n<|im_start|>user\n" + user + "<|im_end|>\n<|im_start|>assistant\n";
                    int room = v.contextTokens - maxTokens;
                    if (s.sizeInTokens(prompt) > room) throw new IllegalStateException("too long for the model (" + s.sizeInTokens(prompt) + " tokens)");
                    s.addQueryChunk(prompt);
                    String out = s.generateResponse();
                    int end = out.indexOf("<|im_end|>");
                    done.ok(end >= 0 ? out.substring(0, end) : out, "file", System.currentTimeMillis() - t);
                }
            } catch (Throwable e) {
                String m = e.getMessage();
                done.fail(m == null ? e.getClass().getSimpleName() : m);
            }
        });
    }
}
