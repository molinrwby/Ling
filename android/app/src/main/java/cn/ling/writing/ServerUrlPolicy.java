package cn.ling.writing;

import java.net.MalformedURLException;
import java.net.URL;
import java.util.Locale;

/** 服务器地址白名单策略；不依赖 Android API，便于纯 JVM 单元测试。 */
final class ServerUrlPolicy {
    private static final int MAX_LENGTH = 300;

    private ServerUrlPolicy() {}

    /** 返回规范化后的 origin（可带路径），非法地址返回 null。 */
    static String normalize(String raw) {
        if (raw == null) return null;
        String value = raw.trim();
        if (value.isEmpty() || value.length() > MAX_LENGTH) return null;
        try {
            URL parsed = new URL(value);
            String protocol = parsed.getProtocol().toLowerCase(Locale.ROOT);
            if (!protocol.equals("http") && !protocol.equals("https")) return null;
            String host = parsed.getHost();
            if (host == null || host.isEmpty()) return null;
            if (parsed.getUserInfo() != null || parsed.getQuery() != null || parsed.getRef() != null) return null;
            String authority = parsed.getAuthority();
            if (authority == null || authority.isEmpty() || authority.contains("@")) return null;
            String path = parsed.getPath() == null ? "" : parsed.getPath();
            while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
            return protocol + "://" + authority + path;
        } catch (MalformedURLException error) {
            return null;
        }
    }
}
