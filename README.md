<p align="center">
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Taut Logo" width="88" height="88" />
</p>

<h1 align="center">Taut</h1>

<p align="center">
  <strong>A lightweight, local-first WYSIWYG Markdown editor for Windows, macOS, and Linux.</strong>
</p>

<p align="center">
  <a href="https://github.com/eolara/Taut/actions/workflows/ci.yml"><img src="https://github.com/eolara/Taut/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/eolara/Taut/releases"><img src="https://img.shields.io/github/v/release/eolara/Taut?label=release&color=24C8DB" alt="Release" /></a>
  <a href="LICENSE-MIT"><img src="https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-blue.svg" alt="License: MIT OR Apache-2.0" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-2.0-24C8DB.svg" alt="Tauri 2.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg" alt="Platforms" />
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#download">Download</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/taut-dark-en.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/taut-light-en.png" />
    <img alt="Taut WYSIWYG Markdown Editor" src="assets/screenshots/taut-light-en.png" width="900" />
  </picture>
</p>

---

## Features

- **Lightweight & Native**: Built with Tauri 2.0 and Rust with no bundled Chromium — small installer, fast startup, and smooth editing even on 10,000+ line documents.
- **Distraction-Free Writing**: Live WYSIWYG editing with in-place inline syntax reveal (`**bold**`, `` `code` ``, `$...$`), `/` quick-insert slash menu, optional floating selection format bar, smart auto-pairing & selection wrapping, `:emoji:` quick picker, instant Source Mode toggle (`Ctrl+/`), Focus & Typewriter modes, optional Minimalist Titlebar, subtle heading indicators (`h1`–`h6`), clickable word & reading-time stats, optional Spell Check, and minimalist multi-tabs that stay hidden for single documents.
- **Local-First & Organized**: Edits standard `.md` files directly on disk with Auto-Save and external-edit conflict protection; sidebar offers full-keyboard File Tree & **Articles List** views, hidden-files toggle, drag-and-drop **Outline section reordering**, workspace-wide search, and static-blog `typora-root-url` root-relative image resolution.
- **Built for Technical Writing**: Minimalist code blocks (hover-reveal copy & editable autocomplete picker across 28+ languages), LaTeX math (KaTeX with `\ce{...}` chemistry, AI-pasted `\(...\)` / `\[...\]` support, and keyboard slide-in editing), Mermaid diagrams, GitHub Callouts, inline `==highlight==`, `~subscript~` & `^superscript^`, interactive footnotes, YAML Frontmatter, and `[TOC]`.
- **Power Tables, Smart Paste & Images**: Interactive `6×8` table grid picker, unobtrusive corner table menu, `Ctrl+Enter` row insert & row/column reordering, smart paste from Excel/spreadsheets/web pages (`Ctrl+Shift+V` for plain text); plus drag-to-resize images (`15%–100%`), Lightbox zoom, unused-image cleanup, and optional image hosting (PicGo / S3 / R2 / GitHub with OS keyring).
- **Search, Rich Copy & Publication-Grade Export**: High-contrast Find & Replace (including inside code blocks), one-click **Copy as Rich Text** (WeChat, Feishu, Word, email), native **PDF export** (custom headers/footers/page numbers, automatic PDF bookmark outlines, H1 page breaks, dark-to-light paper), high-DPI `@2x` **Long Image (PNG)** export (with optional dark-mode light paper), single Mermaid / Math block SVG & PNG export, Re-Export / Overwrite Previous, standalone HTML, plus Pandoc `.docx` / `.epub` export and import.
- **Curated Themes, Typography & Auto-Updates**: 6 built-in themes (**GitHub** default, **Lapis**, **Academic**, **Newsprint**, **Taut Dark**, and **Nord**) with preview cards, **Follow System Light / Dark** pairing, theme-adaptive Mermaid palettes, customizable body/code fonts & line height, and custom CSS themes; recordable keyboard shortcuts with conflict replacement; English & Simplified Chinese UI; and one-click in-app updates.

## Download

![Platform](https://img.shields.io/badge/platform-macOS%20Universal%20%7C%20Windows%20x64%20%7C%20Linux%20x64-9e9e9e?style=for-the-badge)

<table>
  <tr>
    <td align="center" width="180">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="assets/icons/macos-dark.svg" />
          <source media="(prefers-color-scheme: light)" srcset="assets/icons/macos-light.svg" />
          <img src="assets/icons/macos-light.svg" alt="macOS" width="48" height="48" />
        </picture>
      </a>
    </td>
    <td align="center" width="180">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="assets/icons/windows.svg" alt="Windows" width="48" height="48" />
      </a>
    </td>
    <td align="center" width="180">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="assets/icons/linux.svg" alt="Linux" width="48" height="48" />
      </a>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="https://img.shields.io/badge/macOS-Download-007ec6?style=flat&labelColor=555555" alt="Download for macOS" />
      </a><br />
      <sub><code>.dmg</code> · Universal</sub>
    </td>
    <td align="center">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="https://img.shields.io/badge/Windows-Download-007ec6?style=flat&labelColor=555555" alt="Download for Windows" />
      </a><br />
      <sub><code>-setup.exe</code> · <code>.msi</code></sub>
    </td>
    <td align="center">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="https://img.shields.io/badge/Linux-Download-007ec6?style=flat&labelColor=555555" alt="Download for Linux" />
      </a><br />
      <sub><code>.AppImage</code> · <code>.deb</code></sub>
    </td>
  </tr>
</table>

Browse all versions and release notes on [GitHub Releases](https://github.com/eolara/Taut/releases).

> **Note**: Open-source installers do not yet carry commercial OS code-signing certificates, so Windows SmartScreen or macOS Gatekeeper may show a first-launch prompt. In-app auto-updates (`Help → Check for Updates…`) are built in starting from `v0.1.0`.

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-light-en.png" alt="GitHub Default Theme" /><br />
      <sub><strong>GitHub (Default)</strong> — Multi-Tabs, Callouts, Mermaid &amp; Minimalist Code Blocks</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-dark-en.png" alt="Nord Dark Theme" /><br />
      <sub><strong>Nord Dark</strong> — Arctic Low-Glare Canvas, Theme-Adaptive Mermaid &amp; Syntax Highlighting</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-academic.png" alt="Academic Theme with Booktabs Table and LaTeX Math" /><br />
      <sub><strong>Academic Theme</strong> — Serif Typography, Booktabs Tables &amp; KaTeX Equations</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-source-en.png" alt="CodeMirror 6 Source Mode" /><br />
      <sub><strong>Source Mode (<code>Ctrl+/</code>)</strong> — Multi-Tabs &amp; CodeMirror 6</sub>
    </td>
  </tr>
</table>

## Documentation

- [Keyboard Shortcuts](guides/SHORTCUTS.md) — Complete shortcut reference for Windows, macOS, and Linux
- [Custom Themes Guide](guides/THEMES.md) — Create and load your own `.css` themes
- [Architecture & Security Model](guides/ARCHITECTURE.md) — Technical deep dive into Taut's internals, file safety, and security design
- [Contributing Guide](CONTRIBUTING.md) — Development standards, test suites, and pull request workflow

## Development

Requires **Node.js 22+**, **pnpm**, **Rust stable (1.77+)**, and OS build dependencies for [Tauri 2](https://v2.tauri.app/start/prerequisites/) (plus optional [Pandoc](https://pandoc.org/) for `.docx` / `.epub` export and import).

```bash
pnpm install
pnpm tauri dev      # Run locally in development mode
pnpm tauri build    # Build desktop installer
```

For full lint, test, coverage, and E2E verification commands, see [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports, themes, translations, and pull requests are always welcome on [GitHub Issues](https://github.com/eolara/Taut/issues).

## Acknowledgements & Trademarks

- Taut's distraction-free, live-preview writing experience is inspired by minimalist Markdown editors such as **Typora**.
- **Disclaimer**: Taut is an independent open-source project and is **not** affiliated with, endorsed by, or sponsored by Typora or its developers. All product names, logos, and trademarks belong to their respective owners.
- Open-source dependency attributions are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

Dual-licensed under either of [Apache-2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option.
