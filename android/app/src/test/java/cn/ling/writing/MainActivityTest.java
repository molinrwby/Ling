package cn.ling.writing;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class MainActivityTest {
    @Test
    public void normalizesLocalAndHttpsServers() {
        assertEquals("http://192.168.1.20:4317", ServerUrlPolicy.normalize("  http://192.168.1.20:4317/  "));
        assertEquals("https://writing.example.com/ling", ServerUrlPolicy.normalize("https://writing.example.com/ling///"));
        assertEquals("http://[fe80::1]:4317", ServerUrlPolicy.normalize("http://[fe80::1]:4317/"));
        assertEquals("https://[2001:db8::8a2e:370:7334]", ServerUrlPolicy.normalize("https://[2001:db8::8a2e:370:7334]/"));
    }

    @Test
    public void rejectsUnsafeOrAmbiguousAddresses() {
        String[] invalid = {
            null, "", "   ", "192.168.1.20:4317", "ftp://example.com", "javascript:alert(1)",
            "file:///android_asset/public/index.html", "http://", "http://user:secret@example.com",
            "https://example.com/?next=file:///x", "https://example.com/#fragment",
            "http://example.com/" + "a".repeat(300)
        };
        for (String input : invalid) {
            assertNull("应拒绝：" + input, ServerUrlPolicy.normalize(input));
        }
    }
}
