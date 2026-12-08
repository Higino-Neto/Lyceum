import { describe, expect, it } from "vitest";
import {
  classifyLiveNavigation,
  classifyLiveSubframeNavigation,
  isLiveWebUrl,
  isPdfDownload,
  WEB_READER_PARTITION,
} from "./webNavigationPolicy";

describe("webNavigationPolicy", () => {
  it("uses a persistent partition", () => {
    expect(WEB_READER_PARTITION.startsWith("persist:")).toBe(true);
  });

  it("accepts only absolute http(s) URLs with a host", () => {
    expect(isLiveWebUrl("https://d2l.ai/chapter_introduction/index.html")).toBe(true);
    expect(isLiveWebUrl("http://example.org")).toBe(true);
    for (const value of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "lyceum-pdf://x", "about:blank", "https://", "", null, 42, "relative/path"]) {
      expect(isLiveWebUrl(value)).toBe(false);
    }
    expect(isLiveWebUrl(`https://example.org/${"a".repeat(9000)}`)).toBe(false);
  });

  it("classifies main-frame navigations", () => {
    expect(classifyLiveNavigation("https://jupyterbook.org/en/stable/")).toBe("allow");
    expect(classifyLiveNavigation("mailto:someone@example.org")).toBe("external");
    expect(classifyLiveNavigation("tel:+5511999999999")).toBe("external");
    expect(classifyLiveNavigation("file:///home/user/.ssh/id_rsa")).toBe("block");
    expect(classifyLiveNavigation("javascript:void(0)")).toBe("block");
    expect(classifyLiveNavigation("zoommtg://join")).toBe("block");
    expect(classifyLiveNavigation("data:text/html,<script>1</script>")).toBe("block");
  });

  it("lets subframes use about:, data: and blob: documents but never file: or mail links", () => {
    expect(classifyLiveSubframeNavigation("about:blank")).toBe("allow");
    expect(classifyLiveSubframeNavigation("about:srcdoc")).toBe("allow");
    expect(classifyLiveSubframeNavigation("blob:https://example.org/123")).toBe("allow");
    expect(classifyLiveSubframeNavigation("data:text/html,hi")).toBe("allow");
    expect(classifyLiveSubframeNavigation("https://www.youtube.com/embed/x")).toBe("allow");
    expect(classifyLiveSubframeNavigation("file:///etc/hosts")).toBe("block");
    expect(classifyLiveSubframeNavigation("mailto:a@b.c")).toBe("block");
  });

  it("recognizes PDF downloads by type, name or URL", () => {
    expect(isPdfDownload("application/pdf", "x", null)).toBe(true);
    expect(isPdfDownload("application/x-pdf; charset=binary", "", null)).toBe(true);
    expect(isPdfDownload("application/octet-stream", "paper.PDF", null)).toBe(true);
    expect(isPdfDownload("", "", "https://arxiv.org/pdf/2101.00001v1.pdf?download=1")).toBe(true);
    expect(isPdfDownload("application/zip", "notebook.zip", "https://example.org/notebook.zip")).toBe(false);
  });
});
