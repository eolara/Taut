// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageLightboxModal } from "@/components/editor/ImageLightboxModal";
import { ImageHostSection } from "@/components/settings/ImageHostSection";
import {
  computeDragWidthPercent,
  parseImageWidthPercent,
  setImageWidthPercent,
} from "@/services/asset-url";
import {
  findLocalMarkdownImages,
  replaceLocalMarkdownImages,
} from "@/services/image-upload-actions";
import { getDefaultSettings, mergeSettingsPatch } from "@/stores/settings-schema";
import { useSettingsStore } from "@/stores/settingsStore";

afterEach(() => {
  cleanup();
  useSettingsStore.setState({
    imageHostProvider: "none",
    imageAutoUpload: false,
    picgoEndpoint: "http://127.0.0.1:36677/upload",
    s3Endpoint: "",
    s3Region: "auto",
    s3Bucket: "",
    s3AccessKeyId: "",
    s3PublicBaseUrl: "",
    s3PathTemplate: "taut/{year}/{month}/{hash}.{ext}",
    githubOwner: "",
    githubRepo: "",
    githubBranch: "main",
    githubPathTemplate: "images/{year}/{month}/{hash}.{ext}",
    githubCustomDomain: "",
  });
});

beforeEach(() => {
  useSettingsStore.setState({ localeSetting: "en", locale: "en" });
});

describe("Image drag-to-resize, lightbox & hosting enhancements", () => {
  it("parses, clamps, and computes arbitrary drag widths including Shift snapping", () => {
    expect(parseImageWidthPercent("./assets/shot.png#w=64%")).toBe(64);
    expect(parseImageWidthPercent("./assets/shot.png#w=15%")).toBe(15);
    expect(parseImageWidthPercent("./assets/shot.png#w=100%")).toBeNull();
    expect(parseImageWidthPercent("./assets/shot.png#w=5%")).toBeNull();

    expect(setImageWidthPercent("./assets/shot.png", 62.4)).toBe("./assets/shot.png#w=62%");
    expect(setImageWidthPercent("./assets/shot.png#w=50%", 100)).toBe("./assets/shot.png");
    expect(setImageWidthPercent("./assets/shot.png#w=50%", 10)).toBe("./assets/shot.png#w=15%");

    // Drag calculation & Shift snapping to 25 / 50 / 75 / 100
    expect(computeDragWidthPercent(400, 800, false)).toBe(50);
    expect(computeDragWidthPercent(460, 800, false)).toBe(58);
    expect(computeDragWidthPercent(460, 800, true)).toBe(50);
    expect(computeDragWidthPercent(520, 800, true)).toBe(75);
    expect(computeDragWidthPercent(750, 800, true)).toBe(100);
    expect(computeDragWidthPercent(40, 800, false)).toBe(15);
  });

  it("extracts and replaces local Markdown & Raw HTML images (including parens and nested alt brackets)", () => {
    const md = [
      "# Notes",
      "",
      "![Local 1](./assets/a.png#w=50%)",
      "![Screenshot](./assets/shot(1).png#w=60%)",
      '![badge [v2]](./assets/badge(2).png "Title")',
      "![Remote](https://cdn.example.com/r.png)",
      '<img src="./assets/html(1).png" width="300" />',
      "<img alt='single' src='./assets/single.png'>",
      "",
      "```markdown",
      "![Inside code](./assets/ignored.png)",
      '<img src="./assets/ignored-html.png" />',
      "```",
      "",
      "![Local 2](assets/sub/b.jpg)",
      "![Spaced](<./assets/my shot.png>)",
    ].join("\n");

    const found = findLocalMarkdownImages(md);
    expect(found).toEqual([
      "./assets/a.png#w=50%",
      "./assets/shot(1).png#w=60%",
      "./assets/badge(2).png",
      "./assets/html(1).png",
      "./assets/single.png",
      "assets/sub/b.jpg",
      "./assets/my shot.png",
    ]);

    const replacements = new Map<string, string>([
      ["./assets/a.png#w=50%", "https://cdn.example.com/a.png#w=50%"],
      ["./assets/shot(1).png#w=60%", "https://cdn.example.com/shot-1.png#w=60%"],
      ["./assets/badge(2).png", "https://cdn.example.com/badge-2.png"],
      ["./assets/html(1).png", "https://cdn.example.com/html-1.png"],
      ["./assets/single.png", "https://cdn.example.com/single.png"],
      ["assets/sub/b.jpg", "https://cdn.example.com/b.jpg"],
      ["./assets/my shot.png", "https://cdn.example.com/my-shot.png"],
    ]);
    const next = replaceLocalMarkdownImages(md, replacements);
    expect(next).toContain("![Local 1](https://cdn.example.com/a.png#w=50%)");
    expect(next).toContain("![Screenshot](https://cdn.example.com/shot-1.png#w=60%)");
    expect(next).toContain('![badge [v2]](https://cdn.example.com/badge-2.png "Title")');
    expect(next).toContain('<img src="https://cdn.example.com/html-1.png" width="300" />');
    expect(next).toContain("<img alt='single' src='https://cdn.example.com/single.png'>");
    expect(next).toContain("![Local 2](https://cdn.example.com/b.jpg)");
    expect(next).toContain("![Spaced](https://cdn.example.com/my-shot.png)");
    expect(next).toContain("![Inside code](./assets/ignored.png)");
    expect(next).toContain('<img src="./assets/ignored-html.png" />');
    expect(next).toContain("![Remote](https://cdn.example.com/r.png)");
  });

  it("renders ImageLightboxModal with keyboard zoom controls, focus trap, and Escape dismissal", () => {
    const onClose = vi.fn();
    const bgListener = vi.fn();
    const editorStub = document.createElement("div");
    editorStub.tabIndex = 0;
    document.body.appendChild(editorStub);
    editorStub.focus();
    editorStub.addEventListener("keydown", bgListener);

    try {
      render(
        <ImageLightboxModal
          image={{ src: "data:image/png;base64,AA==", alt: "Architecture" }}
          onClose={onClose}
        />,
      );

      const dialog = screen.getByRole("dialog", { name: "Image preview lightbox" });
      expect(dialog).toBeTruthy();
      expect(document.activeElement).toBe(dialog);
      expect(screen.getByText("100%")).toBeTruthy();
      expect(screen.getByText("Architecture")).toBeTruthy();

      fireEvent.keyDown(editorStub, { key: "+" });
      expect(screen.getByText("125%")).toBeTruthy();

      fireEvent.keyDown(editorStub, { key: "0" });
      expect(screen.getByText("100%")).toBeTruthy();

      fireEvent.keyDown(editorStub, { key: "a" });
      // Lightbox capture listener must stop zoom and printable keys from reaching the editor behind it
      expect(bgListener).not.toHaveBeenCalled();

      // Native non-passive wheel listener cancels default scroll cleanly and adjusts zoom
      const wheelUp = new WheelEvent("wheel", { deltaY: -120, cancelable: true });
      fireEvent(dialog, wheelUp);
      expect(wheelUp.defaultPrevented).toBe(true);
      expect(screen.getByText("125%")).toBeTruthy();

      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      editorStub.removeEventListener("keydown", bgListener);
      editorStub.remove();
    }
  });

  it("validates image host settings schema and renders provider-specific fields in ImageHostSection", async () => {
    const defaults = getDefaultSettings();
    expect(defaults.imageHostProvider).toBe("none");
    expect(defaults.imageAutoUpload).toBe(false);

    const merged = mergeSettingsPatch(defaults, {
      imageHostProvider: "s3",
      imageAutoUpload: true,
      s3Bucket: "taut-bucket",
      s3Region: "auto",
    });
    expect(merged.imageHostProvider).toBe("s3");
    expect(merged.imageAutoUpload).toBe(true);
    expect(merged.s3Bucket).toBe("taut-bucket");

    const invalid = mergeSettingsPatch(defaults, { imageHostProvider: "ftp-invalid" });
    expect(invalid.imageHostProvider).toBe("none");

    render(<ImageHostSection />);
    const select = screen.getByLabelText("Image Hosting (Optional)");
    fireEvent.change(select, { target: { value: "s3" } });

    await waitFor(() => {
      expect(useSettingsStore.getState().imageHostProvider).toBe("s3");
      expect(
        screen.getByPlaceholderText("https://<account>.r2.cloudflarestorage.com"),
      ).toBeTruthy();
    });

    fireEvent.change(select, { target: { value: "github" } });
    await waitFor(() => {
      expect(useSettingsStore.getState().imageHostProvider).toBe("github");
      expect(screen.getByPlaceholderText("image-bed")).toBeTruthy();
    });

    // Text inputs buffer locally and persist on blur instead of writing disk on every keystroke
    const repoInput = screen.getByPlaceholderText("image-bed");
    fireEvent.change(repoInput, { target: { value: "my-images" } });
    expect((repoInput as HTMLInputElement).value).toBe("my-images");
    expect(useSettingsStore.getState().githubRepo).toBe("");
    fireEvent.blur(repoInput);
    await waitFor(() => {
      expect(useSettingsStore.getState().githubRepo).toBe("my-images");
    });
  });
});
