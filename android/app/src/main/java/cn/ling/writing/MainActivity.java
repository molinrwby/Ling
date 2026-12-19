package cn.ling.writing;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.util.Locale;
import org.json.JSONObject;

/**
 * 翎的 Android 壳：不内嵌 Node 服务，而是连接用户自己的翎服务器。
 *
 * 首次启动读取随包提供的引导页，由用户填写服务地址；确认后把地址保存在本应用私有的
 * SharedPreferences，再重建 Activity，由 Capacitor 的 Bridge 加载该地址。
 * 此后 WebView 仍运行同一套前端与 Yjs 离线缓存，联网时由“翎”服务端完成鉴权与同步。
 */
public class MainActivity extends BridgeActivity {
    static final String PREFS_NAME = "ling_native";
    static final String SERVER_URL_KEY = "server_url";
    // Must remain unset until the official HTTPS host and certificate identity are approved.
    static final String UPDATE_MANIFEST_URL = "";
    static final String EXPECTED_APP_ID = "cn.ling.writing";
    // Populate from the approved APK signer certificate SHA-256 before enabling distribution.
    static final String EXPECTED_SIGNER_SHA256 = "";
    private static final String UPDATE_PREFS = "ling_android_update";
    private static final long CHECK_INTERVAL_MS = 24L * 60L * 60L * 1000L;

    private boolean hasSavedServer = false;
    private volatile boolean updateRunning = false;
    private volatile boolean updateCheckPending = false;
    private boolean waitingForInstallPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        checkForAndroidUpdate();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (waitingForInstallPermission) {
            waitingForInstallPermission = false;
            if (Build.VERSION.SDK_INT >= 26 && getPackageManager().canRequestPackageInstalls()) {
                getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE).edit().remove("last_check").apply();
                checkForAndroidUpdate();
            }
        }
    }

    @Override
    protected void load() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = normalizeServerUrl(prefs.getString(SERVER_URL_KEY, null));
        if (saved != null) {
            hasSavedServer = true;
            // BridgeActivity 的 config 字段会被传给 BridgeBuilder.setConfig(config)。
            // 用 Capacitor 支持的配置入口加载用户自己的服务器，而不是修改打包后的资源。
            config = new CapConfig.Builder(this).setServerUrl(saved).create();
        }
        super.load();
        if (!hasSavedServer && bridge != null && bridge.getWebView() != null) {
            // 只注入随包引导页；连接远程书房后不暴露任何原生写入接口。
            bridge.getWebView().addJavascriptInterface(new OnboardingBridge(this), "LingAndroid");
        }
        if (bridge != null && bridge.getWebView() != null) {
            // The remote writing page can request an update check, but cannot set URLs or install.
            bridge.getWebView().addJavascriptInterface(new UpdateBridge(this), "LingAndroidUpdate");
        }
    }

    private void checkForAndroidUpdate() {
        if (UPDATE_MANIFEST_URL.isEmpty() || EXPECTED_SIGNER_SHA256.isEmpty()) return;
        if (!isOfficialHttpsUrl(UPDATE_MANIFEST_URL)) return;
        runUpdateCheck();
    }

    private synchronized void runUpdateCheck() {
        if (UPDATE_MANIFEST_URL.isEmpty() || EXPECTED_SIGNER_SHA256.isEmpty() || !isOfficialHttpsUrl(UPDATE_MANIFEST_URL)) return;
        if (updateCheckPending) return;
        SharedPreferences prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (now - prefs.getLong("last_check", 0L) < CHECK_INTERVAL_MS) return;
        if (updateRunning) return;
        updateRunning = true;
        updateCheckPending = true;
        prefs.edit().putLong("last_check", now).apply();
        new Thread(() -> {
            try {
                JSONObject manifest = fetchManifest(UPDATE_MANIFEST_URL);
                int latestCode = manifest.getInt("versionCode");
                if (latestCode <= installedVersionCode()) { updateRunning = false; updateCheckPending = false; return; }
                String apkUrl = manifest.getString("apkUrl");
                String sha256 = manifest.getString("sha256").toLowerCase(Locale.ROOT);
                String appId = manifest.getString("applicationId");
                if (!EXPECTED_APP_ID.equals(appId) || !sha256.matches("[0-9a-f]{64}") || !isOfficialHttpsUrl(apkUrl)
                    || !sameOrigin(UPDATE_MANIFEST_URL, apkUrl)) { updateRunning = false; updateCheckPending = false; return; }
                String versionName = manifest.optString("versionName", "");
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    android.app.AlertDialog dialog = new android.app.AlertDialog.Builder(this)
                        .setTitle("发现翎 Android 更新")
                        .setMessage("版本 " + versionName + "（" + latestCode + "）。仅在你确认后下载并交给 Android 系统安装。")
                        .setNegativeButton("暂不", (d, w) -> { updateRunning = false; updateCheckPending = false; })
                        .setPositiveButton("下载", (d, w) -> downloadAndInstall(apkUrl, sha256, latestCode))
                        .create();
                    dialog.setOnCancelListener(d -> { updateRunning = false; updateCheckPending = false; });
                    dialog.show();
                });
            } catch (Exception ignored) {
                // Update failure must not interfere with the writing WebView.
                updateRunning = false;
                updateCheckPending = false;
            }
        }, "ling-android-update-check").start();
    }

    private JSONObject fetchManifest(String manifestUrl) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(manifestUrl).openConnection();
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(8000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/json");
        try {
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) throw new java.io.IOException("Update manifest unavailable");
            try (InputStream input = connection.getInputStream()) {
            java.io.ByteArrayOutputStream body = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (body.size() + count > 64 * 1024) throw new IllegalArgumentException("manifest too large");
                body.write(buffer, 0, count);
            }
            byte[] bytes = body.toByteArray();
            return new JSONObject(new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
            }
        } finally {
            connection.disconnect();
        }
    }

    private void downloadAndInstall(String apkUrl, String expectedSha, int expectedCode) {
        // The pending offer owns updateRunning; only its positive button can hand it to the download.
        if (!updateCheckPending || !isOfficialHttpsUrl(apkUrl) || !sameOrigin(UPDATE_MANIFEST_URL, apkUrl)) return;
        updateCheckPending = false;
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            updateRunning = false;
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
            waitingForInstallPermission = true;
            try { startActivity(settings); }
            catch (android.content.ActivityNotFoundException ignored) {
                waitingForInstallPermission = false;
                Toast.makeText(this, "请在系统设置中允许翎安装未知应用。", Toast.LENGTH_LONG).show();
            }
            return;
        }
        runOnUiThread(() -> Toast.makeText(this, "正在下载更新…", Toast.LENGTH_SHORT).show());
        new Thread(() -> {
            File apk = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "ling-update.apk");
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(apkUrl).openConnection();
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setInstanceFollowRedirects(false);
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try {
                    if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) throw new java.io.IOException("Update APK unavailable");
                    if (connection.getContentLength() > 100 * 1024 * 1024) throw new IllegalArgumentException("APK too large");
                    try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[16 * 1024];
                    long total = 0;
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (total > 100L * 1024L * 1024L) throw new IllegalArgumentException("APK too large");
                        digest.update(buffer, 0, count);
                        output.write(buffer, 0, count);
                    }
                    }
                } finally {
                    connection.disconnect();
                }
                if (!expectedSha.equals(hex(digest.digest()))) throw new SecurityException("SHA-256 mismatch");
                verifyApkIdentityAndSigner(apk, expectedCode);
                Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    try { startActivity(intent); }
                    catch (RuntimeException ignored) { Toast.makeText(this, "无法打开 Android 安装界面。", Toast.LENGTH_LONG).show(); }
                });
            } catch (Exception error) {
                if (apk.exists()) apk.delete();
                runOnUiThread(() -> Toast.makeText(this, "更新校验或下载失败，未安装。", Toast.LENGTH_LONG).show());
            } finally {
                updateRunning = false;
                updateCheckPending = false;
            }
        }, "ling-android-update-download").start();
    }

    private void verifyApkIdentityAndSigner(File apk, int expectedCode) throws Exception {
        android.content.pm.PackageManager pm = getPackageManager();
        int signingFlags = Build.VERSION.SDK_INT >= 28 ? android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES : android.content.pm.PackageManager.GET_SIGNATURES;
        PackageInfo candidate = pm.getPackageArchiveInfo(apk.getAbsolutePath(), signingFlags);
        if (candidate == null || !EXPECTED_APP_ID.equals(candidate.packageName) || candidate.versionCode != expectedCode || candidate.versionCode <= installedVersionCode())
            throw new SecurityException("APK identity/version mismatch");
        android.content.pm.Signature[] signatures = Build.VERSION.SDK_INT >= 28
            ? candidate.signingInfo.getApkContentsSigners() : candidate.signatures;
        if (signatures == null || signatures.length == 0) throw new SecurityException("APK signature missing");
        boolean compatibleSigner = false;
        for (android.content.pm.Signature signature : signatures) {
            byte[] certBytes = signature.toByteArray();
            Certificate cert = CertificateFactory.getInstance("X.509").generateCertificate(new java.io.ByteArrayInputStream(certBytes));
            String signerHash = hex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
            if (EXPECTED_SIGNER_SHA256.equalsIgnoreCase(signerHash)) compatibleSigner = true;
        }
        if (!compatibleSigner) throw new SecurityException("APK signer mismatch");
        if (Build.VERSION.SDK_INT >= 28) {
            PackageInfo current = pm.getPackageInfo(getPackageName(), android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
            android.content.pm.Signature[] currentSigners = current.signingInfo.getApkContentsSigners();
            boolean sameAsInstalled = false;
            for (android.content.pm.Signature signature : currentSigners) {
                String fingerprint = hex(MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()));
                if (EXPECTED_SIGNER_SHA256.equalsIgnoreCase(fingerprint)) sameAsInstalled = true;
            }
            if (!sameAsInstalled) throw new SecurityException("Installed signer is incompatible");
        }
    }

    private int installedVersionCode() throws Exception {
        PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
        return Build.VERSION.SDK_INT >= 28 ? (int) info.getLongVersionCode() : info.versionCode;
    }

    static boolean isOfficialHttpsUrl(String value) {
        try {
            URL url = new URL(value);
            return "https".equalsIgnoreCase(url.getProtocol()) && url.getHost() != null && !url.getHost().isEmpty()
                && url.getUserInfo() == null && url.getQuery() == null && url.getRef() == null
                && url.getPort() <= 65535;
        } catch (Exception error) { return false; }
    }

    private static boolean sameOrigin(String first, String second) {
        try {
            URL a = new URL(first), b = new URL(second);
            int aPort = a.getPort() == -1 ? 443 : a.getPort();
            int bPort = b.getPort() == -1 ? 443 : b.getPort();
            return a.getHost().equalsIgnoreCase(b.getHost()) && aPort == bPort;
        } catch (Exception error) { return false; }
    }

    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) result.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return result.toString();
    }

    static final class UpdateBridge {
        private final MainActivity activity;
        UpdateBridge(MainActivity activity) { this.activity = activity; }
        @JavascriptInterface public void checkForUpdate() { activity.runOnUiThread(activity::checkForAndroidUpdate); }
    }

    /**
     * 原生侧不信任 WebView 输入；规则集中在无 Android 依赖的 ServerUrlPolicy。
     */
    static String normalizeServerUrl(String raw) {
        return ServerUrlPolicy.normalize(raw);
    }

    static final class OnboardingBridge {
        private final MainActivity activity;

        OnboardingBridge(MainActivity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public String saveServerUrl(String raw) {
            String normalized = normalizeServerUrl(raw);
            if (normalized == null) return "请填写有效的 http:// 或 https:// 书房服务地址。";
            boolean stored = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString(SERVER_URL_KEY, normalized).commit();
            if (!stored) return "无法保存服务器地址，请检查设备存储后重试。";
            activity.runOnUiThread(activity::recreate);
            return "ok";
        }
    }
}
