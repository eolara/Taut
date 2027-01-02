import { expect, test, type Download, type Page } from "@playwright/test";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

async function readDownloadBytes(download: Download): Promise<Uint8Array> {
  const stream = await download.createReadStream();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const arr = chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk));
    chunks.push(arr);
    total += arr.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 8 && PNG_SIGNATURE.every((byte, idx) => bytes[idx] === byte);
}

const BADGE_SVG_DATA_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="24"><rect width="120" height="24" rx="4" fill="#2563eb"/><text x="60" y="16" font-size="12" text-anchor="middle" fill="#ffffff">Taut Badge</text></svg>',
  );

function attachConsoleGuards(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

async function loadMarkdownViaSourceMode(page: Page, markdown: string) {
  // Switch to Source Mode (CodeMirror 6), replace document cleanly, then switch back to WYSIWYG.
  await page.keyboard.press("Control+/");
  const cmContent = page.locator(".cm-content");
  await expect(cmContent).toBeVisible();
  await cmContent.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(markdown);
  await page.keyboard.press("Control+/");
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

test.describe("Taut core editor E2E regressions", () => {
  test("1. loads cleanly with 0 errors, titlebar a11y toggles, and Settings modal", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await expect(editor).toContainText(/Taut/);

    const sourceBtn = page.getByTestId("status-source-toggle");
    const sidebarBtn = page.getByTestId("status-sidebar-toggle");

    await expect(sourceBtn).toHaveAttribute("aria-pressed", "false");
    await expect(sidebarBtn).toHaveAttribute("aria-pressed", /true|false/);

    // Focus Mode and Typewriter Mode remain cleanly accessible via the View menu
    const viewMenuBtn = page.getByRole("menuitem", { name: /^View$|^视图$/i });
    await viewMenuBtn.click();
    await page.getByRole("menuitem", { name: /Focus Mode|专注模式/i }).click();
    await expect(page.locator(".taut-editor")).toHaveClass(/taut-focus-mode/);
    await viewMenuBtn.click();
    await page.getByRole("menuitem", { name: /Exit Focus Mode|退出专注模式/i }).click();
    await expect(page.locator(".taut-editor")).not.toHaveClass(/taut-focus-mode/);

    await viewMenuBtn.click();
    await page.getByRole("menuitem", { name: /Typewriter Mode|打字机模式/i }).click();
    await viewMenuBtn.click();
    await page.getByRole("menuitem", { name: /Exit Typewriter Mode|退出打字机模式/i }).click();

    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    expect(errors).toEqual([]);
  });

  test("2. Source Mode shortcuts do not collide with CodeMirror default keymap", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toBeVisible();
    await cmContent.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("hello world");

    // Select "world" and press Ctrl+I -> wraps *world* instead of CodeMirror selectParentSyntax
    await page.keyboard.press("Control+Shift+ArrowLeft");
    await page.keyboard.press("Control+i");
    await expect(cmContent).toContainText("hello *world*");

    // Move to end and press Ctrl+Shift+K -> inserts fenced code block without deleting current line
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+Shift+K");
    await expect(cmContent).toContainText("hello *world*");
    await expect(cmContent).toContainText("```");

    // Toggle back to WYSIWYG and back to Source -> must NOT inject HTML comments <!-- -->
    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await page.keyboard.press("Control+/");
    await expect(cmContent).toBeVisible();
    const rawSource = await cmContent.innerText();
    expect(rawSource).not.toContain("<!--");

    expect(errors).toEqual([]);
  });

  test("3. renders Markdown & centered HTML badge images and handles ImagePopover SVG clicks", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const doc = [
      "Intro paragraph.",
      "",
      `![Demo Badge](${BADGE_SVG_DATA_URI})`,
      "",
      '<p align="center">',
      `  <img src="${BADGE_SVG_DATA_URI}" alt="B1" />`,
      `  <img src="${BADGE_SVG_DATA_URI}" alt="B2" />`,
      `  <img src="${BADGE_SVG_DATA_URI}" alt="B3" />`,
      "</p>",
      "",
    ].join("\n");

    await loadMarkdownViaSourceMode(page, doc);

    // Wait for all 3 centered HTML SVG badges to finish decoding, then verify they sit on ONE row
    const rawHtmlBadges = page.locator(".taut-raw-html img");
    await expect(rawHtmlBadges).toHaveCount(3);
    await expect
      .poll(async () =>
        rawHtmlBadges.evaluateAll((imgs) =>
          imgs.every((el) => (el as HTMLImageElement).naturalWidth > 0),
        ),
      )
      .toBe(true);

    const badgeBoxes = await rawHtmlBadges.evaluateAll((imgs) =>
      imgs.map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          naturalWidth: (el as HTMLImageElement).naturalWidth,
          top: rect.top,
          width: rect.width,
        };
      }),
    );
    expect(badgeBoxes.length).toBe(3);
    for (const box of badgeBoxes) {
      expect(box.naturalWidth).toBeGreaterThan(0);
      expect(box.width).toBeGreaterThan(0);
    }
    expect(Math.abs(badgeBoxes[0].top - badgeBoxes[2].top)).toBeLessThan(6);

    // Click Markdown image -> width preset 50% -> click Edit SVG -> save Alt -> click Delete SVG -> Ctrl+Z
    const mdImg = page.locator("img.taut-image");
    await expect(mdImg).toBeVisible();
    await mdImg.click();

    const popover = page.locator('[data-taut-image-popover="true"]');
    await expect(popover).toBeVisible();

    await popover.getByRole("button", { name: "50%" }).click();
    await expect(mdImg).toHaveAttribute("data-width-percent", "50");
    expect(
      await page
        .locator(".taut-image-frame")
        .first()
        .evaluate((el) => (el as HTMLElement).style.width),
    ).toBe("50%");

    // Click directly on the Pencil SVG inside Edit button
    await popover.locator('button[aria-label*="Edit"], button[aria-label*="编辑"] svg').click();
    const altInput = popover.locator('input[type="text"]').first();
    await expect(altInput).toBeVisible();
    await altInput.fill("Updated Badge");
    await popover.locator('button[type="submit"]').click();
    await expect(mdImg).toHaveAttribute("alt", "Updated Badge");

    // Click directly on the Trash SVG inside Delete button
    await popover.locator('button[aria-label*="Delete"], button[aria-label*="删除"] svg').click();
    await expect(mdImg).toHaveCount(0);

    // Ctrl+Z restores the deleted image cleanly with its edited Alt and #w=50% intact
    await page.keyboard.press("Control+z");
    await expect(mdImg).toHaveCount(1);
    await expect(mdImg).toHaveAttribute("alt", "Updated Badge");

    // Source roundtrip preserves #w=50%
    await page.keyboard.press("Control+/");
    await expect(page.locator(".cm-content")).toContainText("#w=50%");

    expect(errors).toEqual([]);
  });

  test("4. handles LinkPopover SVG icon clicks, Escape dismissal without keyup bounce, and Unlink/Undo", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await loadMarkdownViaSourceMode(page, "Visit [Taut Docs](https://example.com/docs) today.\n");

    const link = page.locator('.ProseMirror a[href="https://example.com/docs"]');
    await expect(link).toBeVisible();

    // Stress-test rapid click + immediate Escape 10 times: pending rAFs MUST be cancelled
    // and LinkPopover must never bounce back open after Escape.
    const popover = page.locator('[data-taut-link-popover="true"]');
    for (let i = 0; i < 10; i += 1) {
      await link.click();
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
    }
    await page.waitForTimeout(120);
    await expect(popover).toBeHidden();

    // Reopen and click Edit SVG icon
    await link.click();
    await expect(popover).toBeVisible();
    await popover.locator('button[aria-label*="Edit"], button[aria-label*="编辑"] svg').click();

    const inputs = popover.locator('input[type="text"]');
    await expect(inputs).toHaveCount(2);
    await inputs.nth(0).fill("Taut Guide");
    await inputs.nth(1).fill("https://example.com/guide");
    await popover.locator('button[type="submit"]').click();

    const updatedLink = page.locator('.ProseMirror a[href="https://example.com/guide"]');
    await expect(updatedLink).toHaveText("Taut Guide");

    // Click Unlink SVG icon -> removes <a> while keeping text, Ctrl+Z restores it
    await updatedLink.click();
    await expect(popover).toBeVisible();
    await popover.locator('button[aria-label*="Remove"], button[aria-label*="取消"] svg').click();
    await expect(page.locator(".ProseMirror a")).toHaveCount(0);
    await expect(page.locator(".ProseMirror")).toContainText("Taut Guide");

    await page.keyboard.press("Control+z");
    await expect(page.locator('.ProseMirror a[href="https://example.com/guide"]')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test("5. Math Block captures immediate typing after $$ and deletes empty block on immediate Backspace", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await loadMarkdownViaSourceMode(page, "Math test\n\n");

    const editor = page.locator(".ProseMirror");
    await editor.locator("p").last().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");

    // Type "$$ " at the start of an empty paragraph and immediately type formula without waiting
    await page.keyboard.type("$$ a^2 + b^2 = c^2");
    const textarea = page.locator(".taut-math-block-textarea").first();
    await expect(textarea).toHaveValue("a^2 + b^2 = c^2");

    await page.keyboard.press("Escape");
    await expect(page.locator(".taut-math-block .katex-display")).toBeVisible();

    // Insert empty Math Block via Ctrl+Shift+M and immediately press Backspace
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+Shift+M");
    await expect(page.locator(".taut-math-block")).toHaveCount(2);
    await page.keyboard.press("Backspace");
    await expect(page.locator(".taut-math-block")).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test("6. Find & Replace highlights across prose + code block and restores focus on Escape for immediate Ctrl+Z", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const doc = [
      "Prose has targetToken here and uniqueWord once.",
      "",
      "```ts",
      "const value = targetToken;",
      "```",
      "",
    ].join("\n");
    await loadMarkdownViaSourceMode(page, doc);

    // Search "targetToken" -> matches BOTH prose and embedded CodeMirror code block (2 matches)
    await page.keyboard.press("Control+h");
    const findBar = page.getByRole("region", { name: /Find|查找/i });
    await expect(findBar).toBeVisible();

    const inputs = findBar.locator('input[type="text"]');
    await inputs.nth(0).fill("targetToken");
    await expect(findBar).toContainText("1 / 2");
    await expect(page.locator(".taut-search-match")).toHaveCount(1);
    await expect(page.locator(".cm-taut-search-match")).toHaveCount(1);

    // Replace sole occurrence "uniqueWord" -> Replace button becomes disabled -> Escape still closes & focuses editor -> Ctrl+Z undoes immediately
    await inputs.nth(0).fill("uniqueWord");
    await expect(findBar).toContainText("1 / 1");
    await inputs.nth(1).fill("replacedWord");

    const replaceBtn = findBar.getByRole("button", { name: /^(Replace|替换)$/ });
    await replaceBtn.click();
    await expect(page.locator(".ProseMirror")).toContainText("replacedWord");
    await expect(replaceBtn).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(findBar).toBeHidden();

    // Immediately Ctrl+Z without clicking into the editor first
    await page.keyboard.press("Control+z");
    await expect(page.locator(".ProseMirror")).toContainText("uniqueWord");

    expect(errors).toEqual([]);
  });

  test("7. Multi-tab lifecycle and narrow viewport (760x640) stay overflow-free", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.setViewportSize({ width: 760, height: 640 });
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Open second tab -> TabBar appears and fresh empty editor finishes mounting
    await page.keyboard.press("Control+n");
    const tablist = page.getByRole("tablist");
    await expect(tablist).toBeVisible();
    await expect(tablist.getByRole("tab")).toHaveCount(2);
    await expect(page.locator(".ProseMirror")).toHaveText("");

    // Type text in tab 2, cycle with Ctrl+Tab, verify content persists across tab switches
    await page.locator(".ProseMirror").click();
    await page.keyboard.type("Second Tab Note");
    await expect(page.locator(".ProseMirror")).toContainText("Second Tab Note");
    await page.keyboard.press("Control+Tab");
    await expect(page.locator(".ProseMirror")).toContainText(/Taut/);
    await page.keyboard.press("Control+Tab");
    await expect(page.locator(".ProseMirror")).toContainText("Second Tab Note");

    // Check narrow viewport has no horizontal overflow
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);

    // QuickOpen modal stays inside narrow viewport
    await page.keyboard.press("Control+e");
    const quickOpen = page.getByRole("dialog", { name: /Quick Open|快速打开/i });
    await expect(quickOpen).toBeVisible();
    const box = await quickOpen.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(760);
    await page.keyboard.press("Escape");

    expect(errors).toEqual([]);
  });

  test("8. Data-safety: rapid multi-tab switch & immediate WYSIWYG<->Source toggle never drop characters, and Help -> Check for Updates opens standalone UpdateModal", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Open Tab 2 and immediately type + switch to Source Mode (0ms after typing, inside 200ms debounce!)
    await page.keyboard.press("Control+n");
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(page.locator(".ProseMirror")).toHaveText("");

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("ZeroLossRapidSwitch");
    // Immediately switch to Source Mode WITHOUT waiting for debounce
    await page.keyboard.press("Control+/");
    await expect(page.locator(".cm-content")).toContainText("ZeroLossRapidSwitch");

    // Edit in Source Mode, switch back to WYSIWYG, type again, and IMMEDIATELY cycle tabs (Ctrl+Tab)
    await page.locator(".cm-content").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" PlusSource");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror")).toContainText("ZeroLossRapidSwitch PlusSource");

    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" AndBack");
    // Immediately switch to Tab 1 without waiting 200ms, then return to Tab 2
    await page.keyboard.press("Control+Tab");
    await expect(page.locator(".ProseMirror")).toContainText(/Taut/);
    await page.keyboard.press("Control+Tab");
    await expect(page.locator(".ProseMirror")).toContainText(
      "ZeroLossRapidSwitch PlusSource AndBack",
    );

    // Verify Undo (Ctrl+Z) & Redo (Ctrl+Y / Cmd+Shift+Z) work cleanly in Tab 2
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" TempWord");
    await expect(page.locator(".ProseMirror")).toContainText("TempWord");
    await page.keyboard.press("Control+z");
    await expect(page.locator(".ProseMirror")).not.toContainText("TempWord");
    await page.keyboard.press("Control+y");
    await expect(page.locator(".ProseMirror")).toContainText("TempWord");

    // Click Help -> Check for Updates: MUST open standalone Software Updates dialog directly (NOT Preferences!)
    await page.getByRole("menuitem", { name: /^(帮助|Help)$/ }).click();
    await page.getByRole("menuitem", { name: /检查更新|Check for Updates/i }).click();

    const updateDialog = page.getByRole("dialog", { name: /软件更新|Software Updates/i });
    await expect(updateDialog).toBeVisible();
    await expect(page.getByRole("dialog", { name: /偏好设置|Preferences/i })).toHaveCount(0);

    // Result message & actions are immediately visible inside the compact dialog without scrolling
    const releasesLink = updateDialog.getByRole("button", {
      name: /前往 GitHub Releases|Open GitHub Releases/i,
    });
    await expect(releasesLink).toBeVisible();

    const cardBox = await updateDialog.locator("> div").first().boundingBox();
    const linkBox = await releasesLink.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(linkBox).not.toBeNull();
    expect(cardBox!.width).toBeLessThanOrEqual(440);
    expect(linkBox!.y + linkBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height + 2);

    await page.keyboard.press("Escape");
    await expect(updateDialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("9. Multi-tab rapid typing, 0ms switching, WYSIWYG<->Source burst, close, and Ctrl+Shift+T reopen preserve all edits", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Create Tab 2 and Tab 3 (total 3 open tabs)
    await page.keyboard.press("Control+n");
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(page.locator(".ProseMirror")).toHaveText("");
    await page.locator(".ProseMirror").click();
    await page.keyboard.type("TabTwoAlpha");

    // Immediately create Tab 3 WITHOUT waiting 200ms debounce!
    await page.keyboard.press("Control+n");
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(page.locator(".ProseMirror")).toHaveText("");
    await page.locator(".ProseMirror").click();
    await page.keyboard.type("TabThreeGamma");

    // Rapid 0ms cycle back to Tab 2 (Ctrl+Shift+Tab), append in Source Mode, switch back, and cycle to Tab 3
    await page.keyboard.press("Control+Shift+Tab");
    await expect(page.locator(".ProseMirror")).toContainText("TabTwoAlpha");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".cm-content")).toContainText("TabTwoAlpha");
    await page.locator(".cm-content").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" BetaTwo");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror")).toContainText("TabTwoAlpha BetaTwo");

    // Immediately switch to Tab 3 (Ctrl+Tab), verify Tab 3 has ZERO cross-tab contamination
    await page.keyboard.press("Control+Tab");
    await expect(page.locator(".ProseMirror")).toContainText("TabThreeGamma");
    await expect(page.locator(".ProseMirror")).not.toContainText("TabTwoAlpha");

    // Append in Tab 3 and immediately close Tab 3 via Ctrl+W -> confirm via in-app UnsavedChangesModal
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" DeltaThree");
    await page.keyboard.press("Control+w");
    const unsavedModal = page.getByTestId("unsaved-changes-modal");
    await expect(unsavedModal).toBeVisible();
    await unsavedModal.getByTestId("unsaved-dialog-discard").click();
    await expect(unsavedModal).toBeHidden();
    await expect(page.getByRole("tab")).toHaveCount(2);

    // Tab 2 must remain intact after closing Tab 3
    await expect(page.locator(".ProseMirror")).toContainText("TabTwoAlpha BetaTwo");

    // Reopen closed Tab 3 with Ctrl+Shift+T -> must restore its exact flushed text!
    await page.keyboard.press("Control+Shift+T");
    await expect(page.getByRole("tab")).toHaveCount(3);
    await expect(page.locator(".ProseMirror")).toContainText("TabThreeGamma DeltaThree");

    expect(errors).toEqual([]);
  });

  test("10. Audit regressions: modal blocks shortcuts, code block Ctrl+Shift+K keeps line, raw HTML heading does not shift TOC, and lookahead regex replaces", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 1. BUG-009: Modal dialog open blocks global Ctrl+N & Ctrl+/ from mutating background tabs/mode
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await page.keyboard.press("Control+n");
    await page.keyboard.press("Control+/");
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();
    await expect(page.getByRole("tab")).toHaveCount(0); // Still single document (TabBar hidden)
    await expect(page.locator(".ProseMirror")).toBeVisible(); // Still in WYSIWYG mode

    // 2. BUG-006 + BUG-010: Raw HTML <h1> does not shift TOC, and Ctrl+Shift+K in code block does not delete line
    const doc = [
      '<h1 align="center">Raw HTML Banner</h1>',
      "",
      "[TOC]",
      "",
      "## First Heading",
      "",
      "```ts",
      "const line1 = 1;",
      "const line2 = 2;",
      "```",
      "",
      "## Second Heading",
      "",
    ].join("\n");
    await loadMarkdownViaSourceMode(page, doc);

    const tocLinks = page.locator("nav.taut-toc a.taut-toc-link");
    await expect(tocLinks).toHaveCount(2);
    await expect(tocLinks.nth(0)).toHaveText("First Heading");
    await expect(tocLinks.nth(1)).toHaveText("Second Heading");

    // Focus first line inside embedded CodeMirror code block and press Ctrl+Shift+K -> line1 MUST survive!
    const cmFirstLine = page.locator(".taut-code-block .cm-line").first();
    await cmFirstLine.click();
    await page.keyboard.press("Control+Shift+K");
    await expect(page.locator(".taut-code-block")).toContainText("const line1 = 1;");

    // 3. BUG-011: Regex lookahead foo(?=bar) Replace All in Source Mode works accurately
    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toBeVisible();
    await cmContent.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("foobar foobaz foobar");

    await page.keyboard.press("Control+h");
    const findBar = page.getByRole("region", { name: /Find|查找/i });
    await expect(findBar).toBeVisible();
    await findBar.getByRole("button", { name: /Regular Expression|正则/i }).click();
    const inputs = findBar.locator('input[type="text"]');
    await inputs.nth(0).fill("foo(?=bar)");
    await expect(findBar).toContainText("1 / 2");
    await inputs.nth(1).fill("QUX");
    await findBar.getByRole("button", { name: /Replace All|全部替换/i }).click();
    await expect(cmContent).toContainText("QUXbar foobaz QUXbar");

    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });

  test("11. File -> Export PDF opens PdfExportModal, persists layout presets, and closes cleanly on Escape", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.getByRole("menuitem", { name: /^(File|文件)$/ }).click();
    await page.getByTestId("export-submenu-trigger").hover();
    await expect(page.getByTestId("export-submenu-panel")).toBeVisible();
    await page.getByRole("menuitem", { name: /Export PDF|导出 PDF/i }).click();

    const pdfDialog = page.getByRole("dialog", { name: /Export PDF|导出 PDF/i });
    await expect(pdfDialog).toBeVisible();

    const letterBtn = pdfDialog.getByRole("button", { name: /^Letter$/i });
    const landscapeBtn = pdfDialog.getByRole("button", { name: /Landscape|横向/i });
    const wideBtn = pdfDialog.getByRole("button", { name: /Wide|宽边距/i });
    await letterBtn.click();
    await landscapeBtn.click();
    await wideBtn.click();

    await expect(letterBtn).toHaveAttribute("aria-pressed", "true");
    await expect(landscapeBtn).toHaveAttribute("aria-pressed", "true");
    await expect(wideBtn).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(pdfDialog).toBeHidden();

    // Reopen and verify chosen presets persisted cleanly
    await page.getByRole("menuitem", { name: /^(File|文件)$/ }).click();
    await page.getByTestId("export-submenu-trigger").hover();
    await expect(page.getByTestId("export-submenu-panel")).toBeVisible();
    await page.getByRole("menuitem", { name: /Export PDF|导出 PDF/i }).click();
    await expect(pdfDialog).toBeVisible();
    await expect(pdfDialog.getByRole("button", { name: /^Letter$/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(pdfDialog.getByRole("button", { name: /Landscape|横向/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.keyboard.press("Escape");
    await expect(pdfDialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("12. Image drag-to-resize updates width with single-step Ctrl+Z undo, and double-click opens Lightbox", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await loadMarkdownViaSourceMode(page, `![Demo Badge](${BADGE_SVG_DATA_URI})\n`);

    const mdImg = page.locator("img.taut-image").first();
    await expect(mdImg).toBeVisible();

    // Drag the right-edge resize handle horizontally to resize the image, then verify single Ctrl+Z undo
    const handle = page.locator('[data-taut-image-resize="true"]').first();
    await mdImg.hover();
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + 180, box!.y + box!.height / 2, { steps: 5 });
    await page.mouse.up();

    const resizedRawSrc = await mdImg.getAttribute("data-raw-src");
    expect(resizedRawSrc).toMatch(/#w=\d{2}%$/);

    // Single Ctrl+Z reverts the width fragment cleanly
    await page.keyboard.press("Control+z");
    await expect(mdImg).toHaveAttribute("data-raw-src", BADGE_SVG_DATA_URI);

    // Double-click image -> opens fullscreen Lightbox, keyboard +/-/0, wheel zoom, & letters never leak into ProseMirror
    await mdImg.dblclick();
    const lightbox = page.locator('[data-taut-image-lightbox="true"]');
    await expect(lightbox).toBeVisible();
    await page.keyboard.press("+");
    await expect(lightbox).toContainText("125%");
    await lightbox.hover();
    await page.mouse.wheel(0, -120);
    await expect(lightbox).toContainText("150%");
    await page.keyboard.press("0");
    await expect(lightbox).toContainText("100%");
    await page.keyboard.press("x");
    await page.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();
    await expect(page.locator(".ProseMirror")).not.toContainText("+");
    await expect(page.locator(".ProseMirror")).not.toContainText("0");
    await expect(page.locator(".ProseMirror")).not.toContainText("x");

    // Open Preferences -> Images tab and verify Image Hosting provider selector works cleanly
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Images|图片/i }).click();
    const hostSelect = settingsDialog.locator("#taut-image-host-provider");
    await expect(hostSelect).toBeVisible();
    await hostSelect.selectOption("picgo");
    await expect(settingsDialog.locator('input[placeholder*="36677"]')).toBeVisible();
    await hostSelect.selectOption("none");

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("13. Minimalist code block hides overlays at rest, reveals language & copy on hover, uses monospace font, and deletes via right-click", async ({
    page,
    context,
  }) => {
    const errors = attachConsoleGuards(page);
    await context.grantPermissions(["clipboard-write", "clipboard-read"]);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await loadMarkdownViaSourceMode(page, "Lead paragraph\n\n```\n2131213232\n```\n");

    const codeBlock = page.locator(".taut-code-block").first();
    await expect(codeBlock).toBeVisible();
    await expect(codeBlock.locator(".cm-scroller")).toBeVisible();

    // No permanent header bar or abrupt delete button
    await expect(codeBlock.locator(".taut-code-block-header")).toHaveCount(0);
    await expect(codeBlock.locator(".taut-code-block-icon-btn-danger")).toHaveCount(0);

    // Code body uses our custom monospace stack rather than bare browser monospace fallback
    const scrollerFont = await codeBlock
      .locator(".cm-scroller")
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(scrollerFont).toMatch(/JetBrains Mono|Cascadia|Consolas|Menlo|Microsoft YaHei/i);

    // Move mouse & focus away from the code block -> both overlays stay completely hidden
    const leadPara = page.locator(".ProseMirror p").first();
    await leadPara.click();
    await page.mouse.move(10, 10);
    const topOverlay = codeBlock.locator(".taut-code-block-overlay-top");
    const bottomOverlay = codeBlock.locator(".taut-code-block-overlay-bottom");
    await expect(topOverlay).toHaveCSS("opacity", "0");
    await expect(bottomOverlay).toHaveCSS("opacity", "0");

    // Hover code block -> top-right copy icon and bottom-right language selector fade in
    // and stay strictly contained inside the code block (never overlapping the next block)
    await codeBlock.hover();
    await expect(topOverlay).toHaveCSS("opacity", "1");
    await expect(bottomOverlay).toHaveCSS("opacity", "1");
    const blockBox = await codeBlock.boundingBox();
    const langOverlayBox = await bottomOverlay.boundingBox();
    expect(blockBox).not.toBeNull();
    expect(langOverlayBox).not.toBeNull();
    expect(langOverlayBox!.y + langOverlayBox!.height).toBeLessThanOrEqual(
      blockBox!.y + blockBox!.height + 1,
    );

    // Autocomplete a built-in language via bottom-right editable combobox
    const langInput = bottomOverlay.locator(".taut-code-block-lang");
    await langInput.click();
    await langInput.fill("ru");
    const rustOption = bottomOverlay.locator('.taut-code-block-lang-option[data-value="rust"]');
    await expect(rustOption).toBeVisible();
    await rustOption.click();

    await codeBlock.hover();
    const copyBtn = topOverlay.locator(".taut-code-block-icon-btn");
    await copyBtn.click();
    await expect(copyBtn).toHaveAttribute("data-copied", "true");

    // Verify Markdown source updated to ```rust
    await page.keyboard.press("Control+/");
    await expect(page.locator(".cm-content")).toContainText("```rust");
    await page.keyboard.press("Control+/");
    await expect(codeBlock).toBeVisible();

    // Also verify arbitrary custom language input (`zig`) is accepted verbatim with zero errors
    await codeBlock.hover();
    await langInput.click();
    await langInput.fill("zig");
    await langInput.press("Enter");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".cm-content")).toContainText("```zig");
    await page.keyboard.press("Control+/");
    await expect(codeBlock).toBeVisible();

    // Right-click -> Delete Code Block removes block, Ctrl+Z restores it cleanly
    await codeBlock.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Delete Code Block|删除代码块/i }).click();
    await expect(page.locator(".taut-code-block")).toHaveCount(0);

    await page.keyboard.press("Control+z");
    await expect(page.locator(".taut-code-block")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("14. AppearanceTab grouped preview cards switch between GitHub, Academic, and Nord themes and persist across reload", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();

    // Switch to GitHub -> Academic -> Nord and verify real lazy-loaded theme CSS variables apply
    await settingsDialog.locator('[data-theme-card="github"]').click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "github");

    await settingsDialog.locator('[data-theme-card="academic"]').click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "academic");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
      .toBe("rgb(252, 252, 250)");

    await settingsDialog.locator('[data-theme-card="nord"]').click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
      .toBe("rgb(46, 52, 64)");

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    // Reload and verify chosen Nord theme persisted cleanly
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
      .toBe("rgb(46, 52, 64)");

    expect(errors).toEqual([]);
  });

  test("15. Custom shortcuts record, detect & replace conflicts, sync menus, execute live, persist, and reset", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Shortcuts|快捷键/i }).click();

    const resetAllBtn = settingsDialog.getByTestId("shortcuts-reset-all");
    await expect(resetAllBtn).toBeDisabled();

    // H4-H6 are exposed in ShortcutsTab so conflict replacement never strands hidden headings
    await expect(settingsDialog.locator('[data-shortcut-id="heading4"]')).toHaveText("Ctrl+4");
    await expect(settingsDialog.locator('[data-shortcut-id="heading6"]')).toHaveText("Ctrl+6");

    // 1. Esc cancels active recording WITHOUT closing Preferences modal
    const boldBtn = settingsDialog.locator('[data-shortcut-id="bold"]');
    await boldBtn.scrollIntoViewIfNeeded();
    await expect(boldBtn).toHaveText("Ctrl+B");
    await boldBtn.click();
    await expect(boldBtn).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(boldBtn).toHaveAttribute("aria-pressed", "false");
    await expect(settingsDialog).toBeVisible();

    // 2. System-reserved conflict (Ctrl+C) shows warning without Replace action
    await boldBtn.click();
    await page.keyboard.press("Control+c");
    const conflictBanner = settingsDialog.getByTestId("shortcut-conflict-banner");
    await expect(conflictBanner).toBeVisible();
    await expect(settingsDialog.getByTestId("shortcut-conflict-replace")).toHaveCount(0);
    await settingsDialog.getByTestId("shortcut-conflict-cancel").click();
    await expect(conflictBanner).toBeHidden();

    // 3. Rebind Bold -> Ctrl+Alt+B, verify menu sync and live execution in editor
    await boldBtn.click();
    await page.keyboard.press("Control+Alt+b");
    await expect(boldBtn).toHaveText("Ctrl+Alt+B");
    await expect(settingsDialog.locator('[data-shortcut-reset="bold"]')).toBeVisible();
    await expect(resetAllBtn).toBeEnabled();

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    // Titlebar Format menu reflects updated Ctrl+Alt+B immediately
    const formatMenuBtn = page.getByRole("menuitem", { name: /^(Format|格式)$/i });
    await formatMenuBtn.click();
    const boldMenuItem = page.getByRole("menuitem", { name: /Strong|加粗/i });
    await expect(boldMenuItem).toContainText("Ctrl+Alt+B");
    await page.keyboard.press("Escape");

    // In Source Mode, displaced default Ctrl+B does nothing, while new Ctrl+Alt+B bolds selection
    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toBeVisible();
    await cmContent.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("customkey");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+b");
    await expect(cmContent).toHaveText("customkey");
    await page.keyboard.press("Control+Alt+b");
    await expect(cmContent).toHaveText("**customkey**");

    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror strong")).toContainText("customkey");

    // 4. Reload verifies persistence, conflict Replace unbinds previous owner, and Reset All restores defaults
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await page.keyboard.press("Control+,");
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Shortcuts|快捷键/i }).click();

    await expect(settingsDialog.locator('[data-shortcut-id="bold"]')).toHaveText("Ctrl+Alt+B");

    const italicBtn = settingsDialog.locator('[data-shortcut-id="italic"]');
    await italicBtn.scrollIntoViewIfNeeded();
    await italicBtn.click();
    await page.keyboard.press("Control+Alt+b");
    await expect(settingsDialog.getByTestId("shortcut-conflict-banner")).toBeVisible();
    await settingsDialog.getByTestId("shortcut-conflict-replace").click();

    await expect(italicBtn).toHaveText("Ctrl+Alt+B");
    await expect(settingsDialog.locator('[data-shortcut-id="bold"]')).toHaveText(/Unset|未绑定/i);

    // Rebinding sourceMode to bare F2 works in editor but must NOT hijack F2 while Find input is focused
    const sourceBtn = settingsDialog.locator('[data-shortcut-id="sourceMode"]');
    await sourceBtn.scrollIntoViewIfNeeded();
    await sourceBtn.click();
    await page.keyboard.press("F2");
    await expect(sourceBtn).toHaveText("F2");

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    await page.keyboard.press("Control+f");
    const findBar = page.getByRole("region", { name: /Find|查找/i });
    await expect(findBar).toBeVisible();
    await page.keyboard.press("F2");
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(findBar).toBeHidden();

    // Reopen Preferences and Reset All restores every default cleanly
    await page.keyboard.press("Control+,");
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Shortcuts|快捷键/i }).click();
    await settingsDialog.getByTestId("shortcuts-reset-all").click();
    await expect(settingsDialog.locator('[data-shortcut-id="bold"]')).toHaveText("Ctrl+B");
    await expect(settingsDialog.locator('[data-shortcut-id="italic"]')).toHaveText("Ctrl+I");
    await expect(settingsDialog.locator('[data-shortcut-id="sourceMode"]')).toHaveText("Ctrl+/");
    await expect(settingsDialog.getByTestId("shortcuts-reset-all")).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("16. Visual polish: minimalist titlebar, statusbar stats popover, Lapis theme, typography vars, and heading indicator", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 1. Clicking statusbar word/line pill opens detailed Document Statistics popover & closes on Escape
    const statsTrigger = page.getByTestId("status-stats-trigger");
    await statsTrigger.click();
    const statsPopover = page.getByTestId("status-stats-popover");
    await expect(statsPopover).toBeVisible();
    await expect(statsPopover).toContainText(/Paragraphs|段落数/i);
    await expect(statsPopover).toContainText(/Reading Time|预计阅读时长/i);
    await page.keyboard.press("Escape");
    await expect(statsPopover).toBeHidden();

    // 2. Active heading gets .taut-active-block and displays Typora-style h1 margin badge on wide viewport
    const heading = page.locator(".ProseMirror h1").first();
    await heading.click();
    await expect(heading).toHaveClass(/taut-active-block/);
    const badgeContent = await heading.evaluate(
      (el) => window.getComputedStyle(el, "::before").content,
    );
    expect(badgeContent).toMatch(/^"h1"( \/ "")?$/);

    // 3. Switch to Lapis theme, change Body Font / Code Font / Line Height, enable Minimalist Titlebar
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();

    await settingsDialog.locator('[data-theme-card="lapis"]').click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "lapis");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
      .toBe("rgb(253, 253, 254)");

    await settingsDialog.locator("#taut-body-font").selectOption("serif");
    await settingsDialog.locator("#taut-code-font").selectOption("jetbrains");
    await settingsDialog.locator("#taut-compact-titlebar-toggle").click();

    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    // 4. Compact titlebar collapses classic menu bar into corner Menu trigger with full 6-group popover
    const compactTrigger = page.getByTestId("compact-menu-trigger");
    await expect(compactTrigger).toBeVisible();
    await compactTrigger.click();
    const compactPopover = page.getByTestId("compact-menu-popover");
    await expect(compactPopover).toBeVisible();
    await compactPopover.getByRole("menuitem", { name: /^(View|视图)$/i }).click();
    await expect(compactPopover).toContainText(/Source Mode|源代码模式/i);
    await page.keyboard.press("Escape");
    await expect(compactPopover).toBeHidden();

    // 5. Reload confirms Lapis theme, custom typography variables, and Minimalist Titlebar persisted
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "lapis");
    await expect(page.getByTestId("compact-menu-trigger")).toBeVisible();
    const customFontVar = await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--taut-user-font-sans"),
    );
    expect(customFontVar).toMatch(/Source Serif 4|Songti SC/i);

    expect(errors).toEqual([]);
  });

  test("17. Typora-style table UX: top-right corner trigger stays collapsed at rest, expands on click, collapses on typing, and right-click exposes full table actions", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const md = [
      "## 1. Rust 后端与驱动层",
      "",
      "| 模块 | 推荐选型 | 选型理由 |",
      "| :--- | :--- | :--- |",
      "| 桌面框架 | Tauri v2 | 原生 WebView 轻量快速 |",
      "",
    ].join("\n");

    await page.keyboard.press("Control+/");
    const cm = page.locator(".cm-content");
    await expect(cm).toBeVisible();
    await cm.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(md);
    await page.keyboard.press("Control+/");

    const table = page.locator(".ProseMirror table").first();
    await expect(table).toBeVisible();

    // Clicking a cell shows only the tiny top-right trigger (never auto-expands over the heading)
    const firstBodyCell = table.locator("tbody td").first();
    await firstBodyCell.click();

    const trigger = page.getByTestId("table-toolbar-trigger");
    await expect(trigger).toBeVisible();
    await expect(page.getByTestId("table-toolbar")).toHaveCount(0);

    // Trigger sits near the table's right edge, well clear of the left-aligned heading above
    const layout = await page.evaluate(() => {
      const h2 = document.querySelector(".ProseMirror h2")!.getBoundingClientRect();
      const tbl = document.querySelector(".ProseMirror table")!.getBoundingClientRect();
      const btn = document
        .querySelector('[data-testid="table-toolbar-trigger"]')!
        .getBoundingClientRect();
      return { h2Left: h2.left, tblRight: tbl.right, btnLeft: btn.left, btnRight: btn.right };
    });
    expect(layout.btnRight).toBeLessThanOrEqual(layout.tblRight + 4);
    expect(layout.btnLeft).toBeGreaterThan(layout.h2Left + 250);

    // Clicking the trigger expands the toolbar; inserting a row updates the table
    await trigger.click();
    const toolbar = page.getByTestId("table-toolbar");
    await expect(toolbar).toBeVisible();
    await expect(table.locator("tr")).toHaveCount(2);
    await toolbar.getByRole("button", { name: /Insert row below|在下方插入行/i }).click();
    await expect(table.locator("tr")).toHaveCount(3);

    // Resuming typing inside the cell auto-collapses the expanded toolbar back to the corner pill
    await page.keyboard.type("!");
    await expect(toolbar).toHaveCount(0);
    await expect(trigger).toBeVisible();

    // Right-clicking a cell opens full table operations in the context menu
    await firstBodyCell.click({ button: "right" });
    const ctxMenu = page.getByRole("menu");
    await expect(ctxMenu).toBeVisible();
    await ctxMenu.getByRole("menuitem", { name: /Insert column right|在右侧插入列/i }).click();
    await expect(table.locator("th")).toHaveCount(4);

    // Ctrl+Enter inside a table appends a new row below immediately
    await firstBodyCell.click();
    await page.keyboard.press("Control+Enter");
    await expect(table.locator("tr")).toHaveCount(4);

    // Alt+Shift+ArrowRight swaps column 0 with column 1 cleanly
    const secondColBefore = await table.locator("th").nth(1).innerText();
    await firstBodyCell.click();
    await page.keyboard.press("Alt+Shift+ArrowRight");
    await expect(table.locator("th").nth(0)).toHaveText(secondColBefore);

    expect(errors).toEqual([]);
  });

  test("18. Inline syntax reveal shows delimiters on caret entry, escapes trailing inline code with ArrowRight, and slides into inline math via keyboard", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const md = "Hello **bold** and $E=mc^2$ end `code`\n";
    await page.keyboard.press("Control+/");
    const cm = page.locator(".cm-content");
    await expect(cm).toBeVisible();
    await cm.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(md);
    await page.keyboard.press("Control+/");

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Clicking inside **bold** reveals ** delimiters tightly around "bold" only
    await editor.locator("strong").first().click();
    const tokens = editor.locator(".taut-inline-syntax");
    await expect(tokens).toHaveCount(2);
    await expect(tokens.first()).toHaveText("**");
    await expect(tokens.last()).toHaveText("**");
    await expect(editor.locator("p").first()).toContainText("Hello **bold** and");

    // 2. Clicking inside trailing `code`, pressing End then ArrowRight escapes inlineCode cleanly
    await editor.locator("code").first().click();
    await expect(tokens).toHaveCount(2);
    await expect(tokens.first()).toHaveText("`");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowRight");
    await expect(tokens).toHaveCount(0);
    await page.keyboard.type(" plain");
    await expect(editor.locator("code").first()).not.toContainText("plain");

    // 3. Inline math opens $...$ inline editor, exits with ArrowRight, and re-enters on ArrowLeft
    const mathNode = editor.locator(".taut-math-inline").first();
    await mathNode.locator(".taut-math-inline-preview").click();
    const mathInput = mathNode.locator(".taut-math-inline-input");
    await expect(mathInput).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowRight");
    await expect(mathInput).toBeHidden();
    // Caret now sits immediately to the right of the math node; ArrowLeft slides right back in
    await page.keyboard.press("ArrowLeft");
    await expect(mathInput).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mathInput).toBeHidden();

    // 4. AppearanceTab toggle disables inline syntax reveal reactively
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();
    await settingsDialog.locator("#taut-inline-reveal-toggle").click();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    await editor.locator("strong").first().click();
    await expect(editor.locator(".taut-inline-syntax")).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("19. Typora-style sidebar: underline Files/Outline tabs, Ctrl+Shift+1/2/3 shortcuts, Outline search with highlight, and collapsible heading tree", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const md = [
      "# System Architecture",
      "",
      "## Storage Layer",
      "",
      "### Write-Ahead Log",
      "",
      "## Release Workflow",
      "",
      "### GitHub Actions Matrix",
      "",
    ].join("\n");

    await page.keyboard.press("Control+/");
    const cm = page.locator(".cm-content");
    await expect(cm).toBeVisible();
    await cm.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(md);
    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 1. Ctrl+Shift+1 opens sidebar directly to Outline panel with clean underline header
    await page.keyboard.press("Control+Shift+Digit1");
    const aside = page.locator('aside[data-sidebar-open="true"]');
    await expect(aside).toBeVisible();
    await expect(aside.locator('[data-sidebar-tab="outline"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // 2. Collapsing "Storage Layer" (index 1) hides its child "Write-Ahead Log"
    await expect(aside.getByText("Write-Ahead Log")).toBeVisible();
    await aside.locator('[data-outline-toggle="1"]').click();
    await expect(aside.getByText("Write-Ahead Log")).toHaveCount(0);

    // 3. Searching "Write-Ahead" inside Outline reveals it with highlighted mark & ancestor context
    const outlineSearch = aside.getByTestId("outline-search-input");
    await outlineSearch.fill("Write-Ahead");
    await expect(aside.getByTestId("outline-match-count")).toHaveText("1");
    await expect(aside.locator("mark").first()).toHaveText("Write-Ahead");
    await expect(aside.getByText("Storage Layer")).toBeVisible();
    await outlineSearch.press("Enter");

    // Pressing Escape clears the outline filter cleanly
    await outlineSearch.press("Escape");
    await expect(outlineSearch).toHaveValue("");

    // 4. Collapse All / Expand All button toggles nested headings cleanly
    const collapseAllBtn = aside.getByTestId("outline-collapse-all");
    await collapseAllBtn.click();
    await expect(aside.getByText("GitHub Actions Matrix")).toHaveCount(0);
    await collapseAllBtn.click();
    await expect(aside.getByText("GitHub Actions Matrix")).toBeVisible();

    // 5. Right-side search icon switches to Workspace Search; Ctrl+Shift+2 switches back to Files
    await aside.getByTestId("sidebar-search-btn").click();
    await expect(aside.getByTestId("sidebar-search-btn")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+Shift+Digit2");
    await expect(aside.locator('[data-sidebar-tab="files"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(aside.getByTestId("sidebar-workspace-menu")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("20. Follow System Light/Dark theme reacts to OS color scheme and renders AI LaTeX + mhchem chemistry", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Enable Follow System Light / Dark Mode in Preferences -> Appearance
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();
    await settingsDialog.getByTestId("follow-system-theme-toggle").click();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    // Light OS scheme -> paired light theme (`github`)
    await expect(page.locator("html")).toHaveAttribute("data-theme", "github");

    // Dark OS scheme -> automatically switches to paired dark theme (`nord`)
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");

    // Back to Light OS scheme -> returns to `github`
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "github");

    // AI-pasted \(...\) & \[...\] LaTeX + KaTeX \ce{...} chemistry render cleanly with 0 errors
    const aiMathDoc = [
      "Energy \\(E = mc^2\\) and water $\\ce{H2O -> H+ + OH-}$.",
      "",
      "\\[",
      "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
      "\\]",
    ].join("\n");
    await loadMarkdownViaSourceMode(page, aiMathDoc);

    await expect(page.locator(".taut-math-inline .katex")).toHaveCount(2);
    await expect(page.locator(".taut-math-block .katex")).toHaveCount(1);
    await expect(page.locator(".taut-math-error")).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("21. Slash Command Menu (/h1, /usr ignore, /table cancel preserves text) and Selection Format Toolbar", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Open fresh empty tab
    await page.keyboard.press("Control+n");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toHaveText("");
    await editor.click();

    // File path `/usr/local` must NOT open slash menu
    await page.keyboard.type("/usr/local");
    await expect(page.getByTestId("slash-command-menu")).toHaveCount(0);

    // Clear and run `/h1` -> Enter -> inserts H1
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("/h1");
    await expect(page.locator('[data-slash-item="heading1"][aria-selected="true"]')).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("slash-command-menu")).toHaveCount(0);
    await page.keyboard.type("Slash Title");
    await expect(editor.locator("h1")).toHaveText("Slash Title");

    // Clear and test `/table` modal cancel preserves `/table` text in editor
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("/table");
    await expect(page.locator('[data-slash-item="table"][aria-selected="true"]')).toBeVisible();
    await page.keyboard.press("Enter");
    const tableDialog = page.getByRole("dialog", { name: /Insert Table|插入表格/i });
    await expect(tableDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tableDialog).toBeHidden();
    await expect(editor).toContainText("/table");

    // Selection Format Toolbar: bold + highlight + Settings toggle off completely unmounts
    await loadMarkdownViaSourceMode(page, "Highlight target phrase here.\n");
    const para = editor.locator("p").first();
    await expect(para).toContainText("target");
    await page.evaluate(() => {
      const p = document.querySelector(".ProseMirror p");
      const textNode = p?.firstChild;
      if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
      const content = textNode.textContent ?? "";
      const start = content.indexOf("target");
      if (start < 0) return;
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, start + "target".length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });

    const selBar = page.getByTestId("selection-toolbar");
    await expect(selBar).toBeVisible();
    await selBar.getByTestId("sel-btn-bold").click();
    await expect(editor.locator("strong")).toHaveText("target");
    await selBar.getByTestId("sel-btn-highlight").click();
    await expect(editor.locator("mark")).toHaveText("target");

    // Turn off Selection Format Toolbar in Appearance settings -> must not mount on selection
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();
    await settingsDialog.getByTestId("selection-toolbar-toggle").click();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    await page.evaluate(() => {
      const p = document.querySelector(".ProseMirror p");
      if (!p) return;
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await expect(page.getByTestId("selection-toolbar")).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("22. Auto-pair brackets/skip/backspace, :emoji: quick picker, and ~sub~ / ^sup^ / ~~strike~~ coexistence", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+n");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toHaveText("");
    await editor.click();

    // Auto-pair `(` -> `()`, type `a`, type `)` skips closing paren -> `(a)`
    await page.keyboard.type("(");
    await expect(editor).toHaveText("()");
    await page.keyboard.type("a");
    await page.keyboard.type(")");
    await expect(editor).toHaveText("(a)");

    // Paired Backspace on empty `()` removes both characters cleanly
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("(");
    await expect(editor).toHaveText("()");
    await page.keyboard.press("Backspace");
    await expect(editor).toHaveText("");

    // `:ro` triggers Emoji picker -> selecting `rocket` inserts `🚀`
    await page.keyboard.type("Ship :ro");
    const emojiMenu = page.getByTestId("emoji-picker-menu");
    await expect(emojiMenu).toBeVisible();
    await emojiMenu.locator('[data-emoji-item="rocket"]').click();
    await expect(emojiMenu).toHaveCount(0);
    await expect(editor).toContainText("Ship 🚀");

    // Coexistence of ~sub~, ^sup^, and ~~strike~~ across WYSIWYG <-> Source round-trip
    await loadMarkdownViaSourceMode(page, "Water H~2~O, square x^2^, and ~~obsolete~~.\n");
    await expect(editor.locator("sub")).toHaveText("2");
    await expect(editor.locator("sup")).toHaveText("2");
    await expect(editor.locator("del")).toHaveText("obsolete");

    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toContainText("H~2~O");
    await expect(cmContent).toContainText("x^2^");
    await expect(cmContent).toContainText("~~obsolete~~");

    expect(errors).toEqual([]);
  });

  test("23. Long-Image PNG export (with dark-mode light-paper option) and Mermaid block SVG/PNG exports produce valid files", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const exportDoc = [
      "# Export Pipeline Test",
      "",
      "Formula $\\ce{CO2}$ and **bold** text.",
      "",
      "```mermaid",
      "graph LR",
      "  A[Draft] --> B[Export]",
      "```",
    ].join("\n");
    await loadMarkdownViaSourceMode(page, exportDoc);
    const mermaidSvg = page.locator(".taut-mermaid-preview svg").first();
    await expect(mermaidSvg).toBeVisible({ timeout: 10_000 });

    // Switch to Nord Dark and enable pngForceLightPaper in Settings -> Export
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();
    await settingsDialog.locator('[data-theme-card="nord"]').click();
    await settingsDialog.getByRole("button", { name: /Export|导出/i }).click();
    await settingsDialog.getByTestId("png-light-paper-toggle").click();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");

    // 1. Export Long Image (PNG) -> valid PNG signature and restores dark theme afterward
    const pngDownloadPromise = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /^(File|文件)$/ }).click();
    await page.getByTestId("export-submenu-trigger").hover();
    await expect(page.getByTestId("export-submenu-panel")).toBeVisible();
    await page.getByRole("menuitem", { name: /Export Long Image|导出为长图/i }).click();
    const pngDownload = await pngDownloadPromise;
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/i);
    const pngBytes = await readDownloadBytes(pngDownload);
    expect(pngBytes.byteLength).toBeGreaterThan(2000);
    expect(hasPngSignature(pngBytes)).toBe(true);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");

    // 2. Right-click Mermaid block -> Save as SVG produces valid SVG markup
    await mermaidSvg.click({ button: "right" });
    const svgDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("block-save-svg").click();
    const svgDownload = await svgDownloadPromise;
    expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/i);
    const svgBytes = await readDownloadBytes(svgDownload);
    const svgText = new TextDecoder().decode(svgBytes);
    expect(svgText).toContain("<svg");
    expect(svgText).toContain("</svg>");

    // 3. Right-click Mermaid block -> Save as PNG produces valid PNG binary
    await mermaidSvg.click({ button: "right" });
    const blockPngPromise = page.waitForEvent("download");
    await page.getByTestId("block-save-png").click();
    const blockPng = await blockPngPromise;
    expect(blockPng.suggestedFilename()).toMatch(/\.png$/i);
    const blockPngBytes = await readDownloadBytes(blockPng);
    expect(blockPngBytes.byteLength).toBeGreaterThan(1000);
    expect(hasPngSignature(blockPngBytes)).toBe(true);

    expect(errors).toEqual([]);
  });

  test("24. YAML typora-root-url frontmatter round-trips losslessly alongside local assets and sidebar tree shortcuts", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const blogPost = [
      "---",
      "title: Static Blog Post",
      "typora-root-url: ../public",
      "---",
      "",
      "# Static Blog Post",
      "",
      "![Site Banner](/images/banner.png)",
      "",
      "![Local Note](./assets/note.png)",
    ].join("\n");
    await loadMarkdownViaSourceMode(page, blogPost);

    // Frontmatter block renders cleanly and round-trips to Source Mode without altering URLs
    await expect(page.locator('pre[data-type="frontmatter"]')).toBeVisible();
    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toContainText("typora-root-url: ../public");
    await expect(cmContent).toContainText("/images/banner.png");
    await expect(cmContent).toContainText("./assets/note.png");
    await page.keyboard.press("Control+/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Sidebar File Tree (Ctrl+Shift+3) & Outline (Ctrl+Shift+1) lazy-load smoothly with 0 errors
    await page.keyboard.press("Control+Shift+Digit3");
    const aside = page.locator('aside[data-sidebar-open="true"]');
    await expect(aside).toBeVisible();
    await expect(aside.locator('[data-sidebar-tab="files"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.keyboard.press("Control+Shift+Digit1");
    await expect(aside.locator('[data-sidebar-tab="outline"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(aside.getByText("Static Blog Post")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("25. Recent submenu renders unclipped via portal, bottom-left corner controls & tooltip work, and Mermaid preview is frameless", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 1. Open File menu -> hover/click Open Recent -> submenu renders unclipped via portal
    const fileMenuBtn = page.getByRole("menuitem", { name: /^File$|^文件$/i });
    await fileMenuBtn.click();
    const recentTrigger = page.getByTestId("recent-submenu-trigger");
    await expect(recentTrigger).toBeVisible();
    await recentTrigger.hover();
    const recentPanel = page.getByTestId("recent-submenu-panel");
    await expect(recentPanel).toBeVisible();
    const triggerBox = await recentTrigger.boundingBox();
    const panelBox = await recentPanel.boundingBox();
    expect(triggerBox).not.toBeNull();
    expect(panelBox).not.toBeNull();
    expect(panelBox!.width).toBeGreaterThan(150);
    expect(panelBox!.height).toBeGreaterThan(24);
    expect(panelBox!.x).toBeGreaterThanOrEqual(triggerBox!.x + triggerBox!.width - 10);
    await page.keyboard.press("Escape");
    await expect(recentPanel).toBeHidden();

    // 2. Bottom-left sidebar toggle shows custom Tooltip and toggles sidebar
    const sidebarToggle = page.getByTestId("status-sidebar-toggle");
    await expect(sidebarToggle).toBeVisible();
    await sidebarToggle.hover();
    const tooltip = page.getByTestId("taut-tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(/Sidebar|侧边栏/i);
    await sidebarToggle.click();
    await expect(page.locator('aside[data-sidebar-open="true"]')).toBeVisible();

    // 3. Bottom-left source toggle switches between WYSIWYG and Source Mode
    const sourceToggle = page.getByTestId("status-source-toggle");
    await sourceToggle.click();
    await expect(page.locator(".cm-content")).toBeVisible();
    await sourceToggle.click();
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 4. Mermaid preview block has frameless attribute and transparent border at rest
    await loadMarkdownViaSourceMode(
      page,
      ["# Frameless Diagram", "", "```mermaid", "graph LR", "  A[Input] --> B[Paper]", "```"].join(
        "\n",
      ),
    );
    const mermaidBlock = page.locator('.taut-code-block[data-mermaid-preview="true"]').first();
    await expect(mermaidBlock).toBeVisible();
    await expect(mermaidBlock.locator("svg")).toBeVisible();
    await expect
      .poll(() => mermaidBlock.evaluate((el) => window.getComputedStyle(el).borderTopColor))
      .toBe("rgba(0, 0, 0, 0)");

    // 5. Multi-tab mode keeps TabBar functional and hides duplicate center doc title
    await expect(page.getByTestId("titlebar-doc-title")).toBeVisible();
    await page.keyboard.press("Control+n");
    await expect(page.getByRole("tablist")).toBeVisible();
    await expect(page.getByTestId("titlebar-doc-title")).toBeHidden();

    expect(errors).toEqual([]);
  });

  test("26. Multi-page PDF export paginates entire long document without clipping to page 1", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const sections: string[] = [];
    for (let s = 1; s <= 4; s += 1) {
      sections.push(`# Chapter ${s}`);
      sections.push("");
      for (let p = 1; p <= 16; p += 1) {
        sections.push(
          `Chapter ${s} Paragraph ${p}: Multi-page PDF pagination regression check ensuring no outer shell container clips overflow content beyond the first viewport page.`,
        );
        sections.push("");
      }
    }
    await loadMarkdownViaSourceMode(page, sections.join("\n"));

    // Simulate desktop PDF export state + print media and confirm every ancestor is unclipped block flow
    await page.evaluate(() => document.documentElement.classList.add("taut-exporting-pdf"));
    await page.emulateMedia({ media: "print" });

    const ancestorChecks = await page.evaluate(() => {
      const results: Array<{ tag: string; overflowY: string; display: string; height: number }> =
        [];
      let cur: HTMLElement | null = document.querySelector(".taut-editor");
      while (cur) {
        const cs = window.getComputedStyle(cur);
        results.push({
          tag: cur.tagName,
          overflowY: cs.overflowY,
          display: cs.display,
          height: cur.getBoundingClientRect().height,
        });
        cur = cur.parentElement;
      }
      return results;
    });

    for (const node of ancestorChecks) {
      expect(node.overflowY).toBe("visible");
      expect(node.display).toBe("block");
      expect(node.height).toBeGreaterThan(2200);
    }

    // Generate an actual Blink multi-page PDF binary and verify it spans >= 3 pages (not clipped to 1)
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "18mm", right: "16mm", bottom: "18mm", left: "16mm" },
    });
    const pdfLatin1 = new TextDecoder("latin1").decode(pdfBuffer);
    expect(pdfLatin1.startsWith("%PDF-")).toBe(true);
    const pageMatches = pdfLatin1.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
    expect(pageMatches.length).toBeGreaterThanOrEqual(3);

    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => document.documentElement.classList.remove("taut-exporting-pdf"));
    expect(errors).toEqual([]);
  });

  test("27. Keyboard writing flow: code block auto-focus & buffering, code/table/math boundary exits, heading Backspace, and tight nested lists", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Start from a completely clean empty document
    await loadMarkdownViaSourceMode(page, "");
    const editor = page.locator(".ProseMirror");
    await editor.click();

    // 1. Heading start-of-line Backspace converts heading back to normal paragraph
    await page.keyboard.type("# Heading Check");
    await expect(editor.locator("h1")).toHaveCount(1);
    await page.keyboard.press("Home");
    await page.keyboard.press("Backspace");
    await expect(editor.locator("h1")).toHaveCount(0);
    await expect(editor).toContainText("Heading Check");

    // 2. Typing ```ts + Enter auto-focuses the code block immediately without swallowing keys
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("```ts");
    await page.keyboard.press("Enter");
    // Type immediately right after Enter with zero manual click or wait
    await page.keyboard.type("const score = 100;");
    await expect(editor.locator(".taut-code-block").first()).toContainText("const score = 100;");

    // 3. Pressing ArrowDown at the end of a document-tail code block escapes into a new paragraph below
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("AfterCodeBlock");
    await expect(editor.locator("p").filter({ hasText: "AfterCodeBlock" })).toBeVisible();

    // 4. Pressing Ctrl+Enter inside a math block commits preview and escapes into a paragraph below
    await page.keyboard.press("Enter");
    await page.keyboard.type("$$ ");
    await page.keyboard.type("a^2 + b^2 = c^2");
    await page.keyboard.press("Control+Enter");
    await page.keyboard.type("AfterMathBlock");
    await expect(editor.locator(".taut-math-block .katex").first()).toBeVisible();
    await expect(editor.locator("p").filter({ hasText: "AfterMathBlock" })).toBeVisible();

    // 5. Live Tab-indented nested list stays tight (no parent-child blank line) & uses circle bullets
    await loadMarkdownViaSourceMode(page, "");
    await editor.click();
    await page.keyboard.type("- LiveParent");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("LiveChild");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.type("LiveSibling");

    const liveNestedBulletType = await editor
      .locator("ul ul")
      .first()
      .evaluate((el) => window.getComputedStyle(el).listStyleType);
    expect(liveNestedBulletType).toBe("circle");

    await page.keyboard.press("Control+/");
    const liveNestedSource = await page.locator(".cm-content").innerText();
    expect(liveNestedSource).not.toContain("- LiveParent\n\n");
    expect(liveNestedSource).toContain("- LiveParent\n  - LiveChild");
    await page.keyboard.press("Control+/");

    // 6. ArrowDown at the final row of a document-tail table escapes into a fresh paragraph below
    await loadMarkdownViaSourceMode(
      page,
      [
        "# Flow Verified",
        "",
        "- Level 1",
        "  - Level 2",
        "- Back to 1",
        "",
        "```ts",
        "const score = 100;",
        "```",
        "",
        "| Col A | Col B |",
        "| --- | --- |",
        "| 1 | 2 |",
      ].join("\n"),
    );

    // Verify nested list visual bullet hierarchy (ul ul -> circle)
    const nestedBulletType = await editor
      .locator("ul ul")
      .first()
      .evaluate((el) => window.getComputedStyle(el).listStyleType);
    expect(nestedBulletType).toBe("circle");

    // Click last table cell ("2") and press ArrowDown to escape below the table
    const lastCell = editor.locator("td").last();
    await lastCell.click();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("AfterTableParagraph");
    await expect(editor.locator("p").filter({ hasText: "AfterTableParagraph" })).toBeVisible();

    // Switch to Source Mode and verify tight nested list + preserved code + escaped paragraph
    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toContainText("const score = 100;");
    await expect(cmContent).toContainText("AfterTableParagraph");
    const rawSource = await cmContent.innerText();
    expect(rawSource).not.toContain("- Level 1\n\n");
    await page.keyboard.press("Control+/");

    expect(errors).toEqual([]);
  });

  test("28. Floating menus dismiss when global/local modals open, and TabBar hugs last tab wide & pins + right when overflowing", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Editor context menu dismisses immediately when Ctrl+, opens Settings modal
    await editor.click({ button: "right", position: { x: 180, y: 120 } });
    await expect(page.locator('[role="menu"]').first()).toBeVisible();
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator('[role="menu"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 2. Titlebar dropdown dismisses on Ctrl+, AND on local modal Ctrl+T (InsertDialog)
    //    so a SINGLE Escape press immediately closes InsertDialog instead of being swallowed
    const fileMenuBtn = page.locator("header button", { hasText: /^(文件|File)$/ }).first();
    await fileMenuBtn.click();
    await expect(
      page.locator("header [role='menu'], [data-recent-submenu-panel]").first(),
    ).toBeVisible();
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("header [role='menu']")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await fileMenuBtn.click();
    await expect(page.locator("header [role='menu']").first()).toBeVisible();
    await page.keyboard.press("Control+t");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator('[role="menu"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 3. Sidebar FileTree workspace/recent popover dismisses when Ctrl+, opens Settings modal
    await page.getByTestId("status-sidebar-toggle").click();
    const workspaceMenuBtn = page.getByTestId("sidebar-workspace-menu");
    await expect(workspaceMenuBtn).toBeVisible();
    await workspaceMenuBtn.click();
    await expect(page.getByTestId("workspace-switcher-popover")).toBeVisible();
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("workspace-switcher-popover")).toHaveCount(0);
    await expect(page.locator('[role="menu"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByTestId("status-sidebar-toggle").click();

    // 4. Wide viewport (1280px, 2 tabs): + button sits right next to the 2nd tab (no 1000px gap)
    await page.keyboard.press("Control+n");
    const tablist = page.getByRole("tablist");
    await expect(tablist).toBeVisible();
    const newTabBtn = page.getByTestId("tab-new-button");
    await expect(newTabBtn).toBeVisible();

    const secondTabBox = await page.getByRole("tab").nth(1).boundingBox();
    const widePlusBox = await newTabBtn.boundingBox();
    expect(secondTabBox).not.toBeNull();
    expect(widePlusBox).not.toBeNull();
    expect(widePlusBox!.x - (secondTabBox!.x + secondTabBox!.width)).toBeLessThan(40);

    // 5. Narrow viewport (760x640, 10 tabs): active tab stays scrolled in view & + button stays pinned at right edge
    await page.setViewportSize({ width: 760, height: 640 });
    for (let i = 2; i < 10; i++) {
      await newTabBtn.click();
    }
    const allTabs = page.getByRole("tab");
    await expect(allTabs).toHaveCount(10);

    const activeTab = page.locator('[role="tab"][aria-selected="true"]');
    await expect(activeTab).toBeVisible();

    await expect
      .poll(async () => {
        const listBox = await tablist.boundingBox();
        const activeBox = await activeTab.boundingBox();
        const plusBox = await newTabBtn.boundingBox();
        if (!listBox || !activeBox || !plusBox) return false;
        const activeFullyInsideList =
          activeBox.x >= listBox.x - 1 &&
          activeBox.x + activeBox.width <= listBox.x + listBox.width + 1;
        const plusPinnedInsideViewport = plusBox.x >= 0 && plusBox.x + plusBox.width <= 760;
        return activeFullyInsideList && plusPinnedInsideViewport;
      })
      .toBe(true);

    expect(errors).toEqual([]);
  });

  test("29. Inline image placeholder opens via /image and Ctrl+Shift+I without modal, commits URL & local file picker, cancels cleanly on Escape, and works in Source Mode", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.goto("/");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    await loadMarkdownViaSourceMode(page, "");
    await editor.click();

    // 1. Trigger via /image slash command: renders inline pill (NO modal dialog) and auto-focuses src input
    await page.keyboard.type("/image");
    const slashMenu = page.getByTestId("slash-command-menu");
    await expect(slashMenu).toBeVisible();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("dialog")).toHaveCount(0);
    const placeholder = page.getByTestId("inline-image-placeholder");
    const srcInput = page.getByTestId("inline-image-src-input");
    await expect(placeholder).toBeVisible();
    await expect(srcInput).toBeFocused();

    // Wait >500ms (real human typing cadence), enter SVG data URI + Enter -> single Ctrl+Z undoes completely
    await page.waitForTimeout(650);
    const sampleSvgDataUri =
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='32'%3E%3Crect width='64' height='32' fill='%232563eb'/%3E%3C/svg%3E";
    await srcInput.fill(sampleSvgDataUri);
    await srcInput.press("Enter");
    await expect(placeholder).toHaveCount(0);
    await expect(editor.locator("img.taut-image").first()).toBeVisible();

    await page.keyboard.press("Control+z");
    await expect(editor.locator("img.taut-image")).toHaveCount(0);
    await expect(placeholder).toHaveCount(0);

    // 2. Typing `![]()` directly in WYSIWYG triggers inline image placeholder and auto-focuses src input
    await page.keyboard.type("![]()");
    await expect(placeholder).toBeVisible();
    await expect(srcInput).toBeFocused();
    await srcInput.fill(sampleSvgDataUri);
    await srcInput.press("Enter");
    await expect(placeholder).toHaveCount(0);
    await expect(editor.locator("img.taut-image")).toHaveCount(1);

    // 3. Ctrl+Shift+I -> immediate (<16ms) Ctrl+F (Find bar) and Ctrl+E (QuickOpen) keep focus inside their own inputs & single Escape closes
    await page.keyboard.press("Enter");
    // Fire Ctrl+Shift+I and Ctrl+F back-to-back in the same frame so pending focusRafId cannot yank focus back
    await page.keyboard.press("Control+Shift+I");
    await page.keyboard.press("Control+f");
    await expect(placeholder).toHaveCount(0);
    const findInput = page.locator('input[type="text"]').first();
    await expect(findInput).toBeFocused();
    // Wait two frames to ensure no deferred rAF steals focus back
    await page.waitForTimeout(40);
    await expect(findInput).toBeFocused();
    await expect(placeholder).toHaveCount(0);
    await page.keyboard.press("Escape");

    await editor.click();
    await page.keyboard.press("Control+Shift+I");
    await expect(placeholder).toBeVisible();
    await page.keyboard.press("Control+e");
    await expect(placeholder).toHaveCount(0);
    const quickOpenDialog = page.getByRole("dialog");
    await expect(quickOpenDialog).toBeVisible();
    await expect(quickOpenDialog.locator("input").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(quickOpenDialog).toHaveCount(0);

    // 4. Clicking the browse button accepts a local image file and renders it inline
    await editor.click();
    await page.keyboard.press("Control+Shift+I");
    await expect(placeholder).toBeVisible();
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("inline-image-browse-btn").click(),
    ]);
    await fileChooser.setFiles("src-tauri/icons/32x32.png");
    await expect(placeholder).toHaveCount(0);
    await expect(editor.locator("img.taut-image")).toHaveCount(2);

    // 5. Narrow 760x640 3-column table cell: inline image placeholder stays strictly within its cell bounds
    await page.setViewportSize({ width: 760, height: 640 });
    await loadMarkdownViaSourceMode(
      page,
      ["| Col A | Col B | Col C |", "| --- | --- | --- |", "|  | B1 | C1 |"].join("\n"),
    );
    const firstDataCell = editor.locator("tbody td").first();
    await firstDataCell.click();
    await page.keyboard.press("Control+Shift+I");
    await expect(placeholder).toBeVisible();

    const cellBox = await firstDataCell.boundingBox();
    const pillBox = await placeholder.boundingBox();
    const browseBox = await page.getByTestId("inline-image-browse-btn").boundingBox();
    expect(cellBox).not.toBeNull();
    expect(pillBox).not.toBeNull();
    expect(browseBox).not.toBeNull();
    expect(pillBox!.x + pillBox!.width).toBeLessThanOrEqual(cellBox!.x + cellBox!.width + 1);
    expect(browseBox!.x + browseBox!.width).toBeLessThanOrEqual(pillBox!.x + pillBox!.width + 1);
    await page.keyboard.press("Escape");
    await expect(placeholder).toHaveCount(0);

    // 6. Switch to Source Mode: verify no orphan `![]()` and Ctrl+Shift+I puts caret inside `()`
    await page.keyboard.press("Control+/");
    const cmContent = page.locator(".cm-content");
    await expect(cmContent).toBeVisible();
    const beforeSource = await cmContent.innerText();
    expect(beforeSource).not.toContain("![]()");

    await cmContent.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+Shift+I");
    await page.keyboard.type("hero.png");
    await expect(cmContent).toContainText("![](hero.png)");
    await page.keyboard.press("Control+/");

    expect(errors).toEqual([]);
  });

  test("30. Writing craft & UI polish: empty placeholder, CJK spacing/indent, custom task checkboxes, list-level Focus Mode, scroll feather, and Warm Charcoal theme", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Empty document carries `.taut-doc-empty` and clears as soon as typing begins
    await loadMarkdownViaSourceMode(page, "");
    await expect(editor.locator("> p.taut-doc-empty")).toHaveCount(1);
    await editor.click();
    await page.keyboard.type("用Taut写下TypeScript5.8笔记");
    await expect(editor.locator("> p.taut-doc-empty")).toHaveCount(0);

    // 2. CJK autospace enabled by default, disabled on inline code, with zero Markdown mutation
    const sampleDoc = [
      "---",
      "title: Polish Check",
      "---",
      "",
      "# 写作质感测试",
      "",
      "用Taut写下TypeScript5.8文档与 `code123` 示例。",
      "",
      "> 引用内段落不应首行缩进。",
      "",
      "- [ ] 待办任务一",
      "- [x] 已完成任务二",
      "- 列表聚焦条目三",
      "",
      "| 列一 | 列二 |",
      "| --- | --- |",
      "| 单元格段落 | 12345 |",
      "",
      ...Array.from(
        { length: 24 },
        (_, idx) => `第 ${idx + 1} 段用于验证长文滚动羽化遮罩与流畅阅读体验。`,
      ),
    ].join("\n");
    await loadMarkdownViaSourceMode(page, sampleDoc);

    const spacingCheck = await page.evaluate(() => {
      const root = document.documentElement;
      const pm = document.querySelector(".taut-editor .ProseMirror") as HTMLElement;
      const code = pm.querySelector("code") as HTMLElement;
      return {
        attr: root.dataset.cjkAutospace,
        pmAutoSpace: getComputedStyle(pm).getPropertyValue("text-autospace").trim(),
        codeAutoSpace: getComputedStyle(code).getPropertyValue("text-autospace").trim(),
      };
    });
    expect(spacingCheck.attr).toBe("true");
    if (spacingCheck.pmAutoSpace) {
      expect(spacingCheck.pmAutoSpace).toBe("normal");
      expect(spacingCheck.codeAutoSpace).toBe("no-autospace");
    }

    // 3. Custom soft-corner task checkbox toggles state cleanly & syncs to Markdown
    const firstCheckbox = editor.locator("input.milkdown-task-checkbox").first();
    await expect(firstCheckbox).toBeVisible();
    const cbAppearance = await firstCheckbox.evaluate((el) => getComputedStyle(el).appearance);
    expect(cbAppearance).toBe("none");
    await firstCheckbox.click();
    await expect(firstCheckbox).toBeChecked();

    // Verify Markdown source has zero inserted spaces in CJK text & updated `[x]`
    await page.keyboard.press("Control+/");
    const sourceText = await page.locator(".cm-content").innerText();
    expect(sourceText).toContain("用Taut写下TypeScript5.8文档");
    expect(sourceText).toContain("- [x] 待办任务一");
    await page.keyboard.press("Control+/");
    await expect(editor).toBeVisible();

    // 4. Focus Mode dims inactive blocks, hover stays softly dimmed (<0.7), list focuses active `li`, and Statusbar shows active-only exit chip
    await expect(page.getByTestId("status-focus-active")).toHaveCount(0);
    await page.getByRole("menuitem", { name: /视图|View/i }).click();
    await page.getByRole("menuitem", { name: /专注模式|Focus Mode/i }).click();
    const focusChip = page.getByTestId("status-focus-active");
    await expect(focusChip).toBeVisible();

    const thirdListItem = editor.locator("li").nth(2);
    await thirdListItem.click();
    await expect(thirdListItem).toHaveClass(/taut-active-item/);
    const inactiveParagraph = editor.locator("> p").first();
    await inactiveParagraph.hover();
    await page.waitForTimeout(220);
    const hoveredOpacity = await inactiveParagraph.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).opacity),
    );
    expect(hoveredOpacity).toBeGreaterThan(0.45);
    expect(hoveredOpacity).toBeLessThan(0.75);

    // Click quiet statusbar badge to exit Focus Mode
    await focusChip.click();
    await expect(page.getByTestId("status-focus-active")).toHaveCount(0);

    // 5. Scroll feather mask appears when scrolled and vanishes at top
    const feather = page.getByTestId("editor-scroll-feather");
    const scroller = page.locator("main").first();
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(feather).toHaveAttribute("data-visible", "false");
    await scroller.evaluate((el) => {
      el.scrollTop = 260;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(feather).toHaveAttribute("data-visible", "true");
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(feather).toHaveAttribute("data-visible", "false");

    // 6. Narrow 760x640 Appearance settings modal: zero overflow, 2x2 light grid, density preset, first-line indent, and Warm Charcoal theme
    await page.setViewportSize({ width: 760, height: 640 });
    await page.keyboard.press("Control+,");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const modalPanel = dialog.locator("> div").first();
    const modalBox = await modalPanel.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(modalBox!.height).toBeLessThanOrEqual(640);

    await dialog.getByRole("button", { name: /外观|Appearance/i }).click();
    await expect(dialog.locator('[data-theme-card="charcoal"]')).toBeVisible();

    // Density preset + first-line indent toggle + Warm Charcoal theme selection
    await dialog.getByTestId("density-preset-compact").click();
    await dialog.getByTestId("first-line-indent-toggle").click();
    await dialog.locator('[data-theme-card="charcoal"]').click();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "charcoal");
    await expect(page.locator("html")).toHaveAttribute("data-first-line-indent", "true");
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBg).toBe("rgb(28, 27, 25)");

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // Verify first-line indent applies to top-level prose paragraph but NOT blockquote/list/table paragraphs
    const indentCheck = await page.evaluate(() => {
      const topP = document.querySelector(".taut-editor .ProseMirror > p") as HTMLElement;
      const quoteP = document.querySelector(
        ".taut-editor .ProseMirror blockquote p",
      ) as HTMLElement;
      const listP = document.querySelector(".taut-editor .ProseMirror li p") as HTMLElement;
      return {
        topIndent: Number.parseFloat(getComputedStyle(topP).textIndent),
        quoteIndent: Number.parseFloat(getComputedStyle(quoteP).textIndent),
        listIndent: Number.parseFloat(getComputedStyle(listP).textIndent),
      };
    });
    expect(indentCheck.topIndent).toBeGreaterThan(20);
    expect(indentCheck.quoteIndent).toBe(0);
    expect(indentCheck.listIndent).toBe(0);

    expect(errors).toEqual([]);
  });

  test("31. Action/Export UI polish: ExportSubmenu portal, unified Switch controls, zero-shift NoticeToast, and pointer/focus feedback", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // 1. File menu collapses export actions under Export submenu and omits disabled previous-export rows initially
    await page.getByRole("menuitem", { name: /^(File|文件)$/ }).click();
    await expect(page.getByRole("menuitem", { name: /Export PDF|导出 PDF/i })).toHaveCount(0);
    await page.getByTestId("export-submenu-trigger").hover();
    const exportPanel = page.getByTestId("export-submenu-panel");
    await expect(exportPanel).toBeVisible();
    await expect(page.getByTestId("export-previous-settings")).toHaveCount(0);

    // Hovering Recent submenu closes Export submenu cleanly (mutually exclusive)
    await page.getByTestId("recent-submenu-trigger").hover();
    await expect(exportPanel).toHaveCount(0);
    await expect(page.getByTestId("recent-submenu-panel")).toBeVisible();

    // Switch back to Export submenu and open PdfExportModal via portal click
    await page.getByTestId("export-submenu-trigger").hover();
    await expect(exportPanel).toBeVisible();
    await page.getByRole("menuitem", { name: /Export PDF|导出 PDF/i }).click();

    const pdfDialog = page.getByRole("dialog", { name: /Export PDF|导出 PDF/i });
    await expect(pdfDialog).toBeVisible();

    // 2. PdfExportModal uses 5 unified role="switch" controls + pointer cursor on buttons
    const pdfSwitches = pdfDialog.getByRole("switch");
    await expect(pdfSwitches).toHaveCount(5);
    await expect(pdfDialog.locator('input[type="checkbox"]')).toHaveCount(0);

    const exportBtnCursor = await pdfDialog
      .getByRole("button", { name: /Export PDF|导出 PDF/i })
      .evaluate((el) => getComputedStyle(el).cursor);
    expect(exportBtnCursor).toBe("pointer");

    // Toggle header/footer switch and verify template input exposes .taut-input focus feedback
    const headerFooterSwitch = pdfSwitches.nth(4);
    await headerFooterSwitch.click();
    await expect(headerFooterSwitch).toHaveAttribute("aria-checked", "true");
    const headerTemplateInput = pdfDialog.locator("input.taut-input").first();
    await expect(headerTemplateInput).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pdfDialog).toBeHidden();

    // 3. NoticeToast produces 0px layout shift on the editor surface during PNG export
    const topBefore = await editor.evaluate((el) => el.getBoundingClientRect().top);
    const pngDownloadPromise = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /^(File|文件)$/ }).click();
    await page.getByTestId("export-submenu-trigger").hover();
    await page.getByRole("menuitem", { name: /Export Long Image|导出为长图/i }).click();
    await pngDownloadPromise;

    const noticeToast = page.getByTestId("notice-toast");
    await expect(noticeToast).toBeVisible();
    await expect(noticeToast).toHaveAttribute("data-notice-kind", "success");
    const topWithToast = await editor.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(topWithToast - topBefore)).toBe(0);
    await page.getByTestId("notice-toast-close").click();
    await expect(noticeToast).toHaveCount(0);

    // 4. Compact hamburger titlebar mode also opens ExportSubmenu cleanly
    await page.keyboard.press("Control+,");
    const settingsDialog = page.getByRole("dialog", { name: /Preferences|偏好设置/i });
    await settingsDialog.getByRole("button", { name: /Appearance|外观/i }).click();
    await settingsDialog.locator("#taut-compact-titlebar-toggle").click();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();

    await page.getByTestId("compact-menu-trigger").click();
    await page.getByTestId("export-submenu-trigger").click();
    await expect(page.getByTestId("export-submenu-panel")).toBeVisible();
    await page.getByRole("menuitem", { name: /Export PDF|导出 PDF/i }).click();
    await expect(pdfDialog).toBeVisible();
    await page.keyboard.press("Escape");

    expect(errors).toEqual([]);
  });

  test("32. Writing kernel parity: CJK emphasis roundtrip, live ~sub~/~~del~~, codeblock Ctrl+Z, inline mark unwrap, rich table & VS Code Markdown paste", async ({
    page,
  }) => {
    const errors = attachConsoleGuards(page);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // 1. CJK fullwidth punctuation adjacent to bold/italic roundtrips with ZERO &#x entities
    const cjkSample = "测试**「引号」**文本\n\n测试**（说明）**后文\n\n参考*《书名》*一节\n";
    await loadMarkdownViaSourceMode(page, cjkSample);
    await expect(editor.locator("strong", { hasText: "「引号」" })).toBeVisible();
    await expect(editor.locator("strong", { hasText: "（说明）" })).toBeVisible();
    await expect(editor.locator("em", { hasText: "《书名》" })).toBeVisible();

    await page.keyboard.press("Control+/");
    const cjkSource = await page.locator(".cm-content").innerText();
    expect(cjkSource).not.toContain("&#x");
    expect(cjkSource).toContain("测试**「引号」**文本");
    expect(cjkSource).toContain("测试**（说明）**后文");
    expect(cjkSource).toContain("参考*《书名》*一节");

    // Toggle back to WYSIWYG to prove parse -> serialize -> parse closed loop
    await page.keyboard.press("Control+/");
    await expect(editor.locator("strong", { hasText: "「引号」" })).toBeVisible();

    // 2. Live typing H~2~O, x^2^, ~~del~~, and 10 ~ 20 ~ 30
    await loadMarkdownViaSourceMode(page, "\n");
    await editor.click();
    await page.keyboard.type("H~2~O x^2^ ~~del~~ 10 ~ 20 ~ 30");
    await expect(editor.locator("sub", { hasText: "2" })).toBeVisible();
    await expect(editor.locator("sup", { hasText: "2" })).toBeVisible();
    await expect(editor.locator("del", { hasText: "del" })).toBeVisible();
    await expect(editor.locator("del")).toHaveCount(1);

    // 3. Newly created fenced code block (```js + Enter) reverts to ```js on single Ctrl+Z
    await loadMarkdownViaSourceMode(page, "\n");
    await editor.click();
    await page.keyboard.type("```js");
    await page.keyboard.press("Enter");
    await expect(editor.locator(".taut-code-block")).toHaveCount(1);
    // Wait briefly so either fallbackTextarea or CM6 holds focus, then press Ctrl+Z
    await page.waitForTimeout(120);
    await page.keyboard.press("Control+z");
    await expect(editor.locator(".taut-code-block")).toHaveCount(0);
    await expect(editor).toContainText("```js");

    // 4. Inline mark boundary escape (Home -> ArrowLeft, End -> type, End -> Backspace unwrap)
    await loadMarkdownViaSourceMode(page, "**bold** tail\n\nhi **bold**\n");
    const firstPara = editor.locator("> p").nth(0);
    await firstPara.locator("strong").click();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("pre ");
    await expect(firstPara.locator("strong")).toHaveText("bold");
    await expect(firstPara).toContainText("pre ");

    const secondPara = editor.locator("> p").nth(1);
    await secondPara.locator("strong").click();
    await page.keyboard.press("End");
    // Unwrap closing **bold** -> **bold* via Backspace, then single Ctrl+Z restores bold
    await page.keyboard.press("Backspace");
    await expect(secondPara.locator("strong")).toHaveCount(0);
    await expect(secondPara).toHaveText("hi **bold*");
    await page.keyboard.press("Control+z");
    await expect(secondPara.locator("strong")).toHaveText("bold");

    // End -> type " after" stays outside bold
    await secondPara.locator("strong").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" after");
    await expect(secondPara.locator("strong")).toHaveText("bold");
    await expect(secondPara).toHaveText("hi bold after");

    // Verify exact Markdown serialization for both escaped boundary edits
    await page.keyboard.press("Control+/");
    const boundarySource = await page.locator(".cm-content").innerText();
    expect(boundarySource).toContain("pre **bold** tail");
    expect(boundarySource).toContain("hi **bold** after");
    await page.keyboard.press("Control+/");
    await expect(editor).toBeVisible();

    // 5. Rich HTML table paste preserves bold, inline code, and link
    await loadMarkdownViaSourceMode(page, "\n");
    await editor.click();
    await page.evaluate(() => {
      const target = document.querySelector(".ProseMirror");
      if (!target) return;
      const dt = new DataTransfer();
      dt.setData(
        "text/html",
        '<table><tr><th>Col1</th><th>Col2</th></tr><tr><td><strong>BoldCell</strong> and <code>code</code></td><td><a href="https://taut.dev">Taut</a></td></tr></table>',
      );
      dt.setData("text/plain", "Col1\tCol2\nBoldCell and code\tTaut");
      target.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    });
    await expect(editor.locator("table strong", { hasText: "BoldCell" })).toBeVisible();
    await expect(editor.locator("table code", { hasText: "code" })).toBeVisible();
    await expect(
      editor.locator('table a[href="https://taut.dev"]', { hasText: "Taut" }),
    ).toBeVisible();

    // 6. VS Code styled HTML wrapper + Markdown plain text parses cleanly with zero backslash escapes
    await loadMarkdownViaSourceMode(page, "\n");
    await editor.click();
    await page.evaluate(() => {
      const target = document.querySelector(".ProseMirror");
      if (!target) return;
      const dt = new DataTransfer();
      dt.setData(
        "text/html",
        '<div style="font-family: Consolas, monospace; color: #d4d4d4;"><div><span>## Pasted Section</span></div><br><div><span>- **Bold** item and `inline`</span></div><div><span>- Second item</span></div></div>',
      );
      dt.setData("text/plain", "## Pasted Section\n\n- **Bold** item and `inline`\n- Second item");
      target.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    });
    await expect(editor.locator("h2", { hasText: "Pasted Section" })).toBeVisible();
    await expect(editor.locator("ul li strong", { hasText: "Bold" })).toBeVisible();
    await expect(editor.locator("ul li code", { hasText: "inline" })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
