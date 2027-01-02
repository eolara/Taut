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
  <a href="#demo">Demo</a> ·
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

## Demo

25-second live walkthrough — `/` slash commands, inline formatting & emoji picker, floating selection bar, AI-pasted LaTeX & `\ce{...}` chemistry, instant TypeScript code blocks, borderless Mermaid diagrams with PNG copy, Nord Dark theme adaptation, and lossless Source Mode (`Ctrl+/`):

https://github.com/user-attachments/assets/2d1755e9-3a83-443e-883d-09c5d4dd9e26

## Features

- **Fast & Lightweight**: Built with Tauri 2.0 and Rust with no bundled Chromium — small installer, fast startup, and smooth editing even on 10,000+ line documents.
- **Distraction-Free Writing**: Live WYSIWYG editing that subtly reveals formatting syntax when you edit it, plus `/` quick-insert commands, a floating selection formatting bar, smart auto-pairing, an emoji picker, instant Source Mode, Focus & Typewriter modes, and minimalist tabs that stay hidden for single documents.
- **Local-First Organization**: Works directly on standard Markdown files with auto-save and external-change protection; includes File Tree and Articles List views, full keyboard navigation, a searchable drag-to-reorder Outline, workspace search, and static-blog image path support.
- **Technical & Academic Writing**: Clean syntax-highlighted code blocks, LaTeX math and chemistry equations (including formulas pasted directly from AI tools), Mermaid diagrams, callouts, highlights, subscript & superscript, footnotes, and auto-generated tables of contents.
- **Effortless Tables & Images**: Visual table picker with quick row/column controls, smart paste from spreadsheets and web pages, drag-to-resize images, fullscreen lightbox zoom, unused-image cleanup, and optional cloud image hosting.
- **Flexible Export & Sharing**: One-click Copy as Rich Text for Word, email, and team docs; export print-ready PDFs (with headers, footers, and bookmarks), high-resolution long images, individual diagram or equation images, standalone HTML, plus Word and EPUB import/export via Pandoc.
- **Themes & Customization**: Six built-in light and dark themes (with automatic system light/dark switching), customizable fonts and line spacing, custom CSS themes, customizable keyboard shortcuts, English & Simplified Chinese UI, and built-in app updates.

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

> **Note**: Open-source installers are not signed with commercial OS code-signing certificates, so Windows SmartScreen ("Windows protected your PC") or macOS Gatekeeper may show a first-launch prompt. This is expected for unsigned open-source builds — on Windows click **More info → Run anyway**, and on macOS right-click the app and choose **Open** (or allow it under **System Settings → Privacy & Security**). In-app auto-updates (`Help → Check for Updates…`) are built in starting from `v0.1.0` and verified with a minisign signature.

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-light-en.png" alt="GitHub Default Theme" /><br />
      <sub><strong>GitHub (Default)</strong> — Multi-Tabs, Callouts, Diagrams &amp; Clean Code Blocks</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-dark-en.png" alt="Nord Dark Theme" /><br />
      <sub><strong>Nord Dark</strong> — Low-Glare Dark Canvas, Adaptive Diagrams &amp; Syntax Highlighting</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-academic.png" alt="Academic Theme with Booktabs Table and Math" /><br />
      <sub><strong>Academic Theme</strong> — Serif Typography, Booktabs Tables &amp; Math Equations</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-source-en.png" alt="Markdown Source Mode" /><br />
      <sub><strong>Source Mode (<code>Ctrl+/</code>)</strong> — Multi-Tabs &amp; Plain Markdown Editing</sub>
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
