<p align="center">
  <a href="README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Taut 图标" width="88" height="88" />
</p>

<h1 align="center">Taut</h1>

<p align="center">
  <strong>轻量、本地优先的所见即所得 Markdown 桌面编辑器，支持 Windows、macOS 与 Linux。</strong>
</p>

<p align="center">
  <a href="https://github.com/eolara/Taut/actions/workflows/ci.yml"><img src="https://github.com/eolara/Taut/actions/workflows/ci.yml/badge.svg" alt="CI 状态" /></a>
  <a href="https://github.com/eolara/Taut/releases"><img src="https://img.shields.io/github/v/release/eolara/Taut?label=release&color=24C8DB" alt="最新版本" /></a>
  <a href="LICENSE-MIT"><img src="https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-blue.svg" alt="MIT / Apache-2.0 双协议" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-2.0-24C8DB.svg" alt="Tauri 2.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg" alt="支持平台" />
</p>

<p align="center">
  <a href="#核心特性">核心特性</a> ·
  <a href="#下载安装">下载安装</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#文档指南">文档指南</a> ·
  <a href="#本地开发">本地开发</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/taut-dark-zh.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/taut-light-zh.png" />
    <img alt="Taut Markdown 编辑器实机界面" src="assets/screenshots/taut-light-zh.png" width="900" />
  </picture>
</p>

---

## 核心特性

- **原生轻量流畅**：基于 Tauri 2.0 与 Rust 构建，告别 Electron 内存占用——安装包小、启动快，万行大文档同样流畅编辑。
- **纯粹沉浸写作**：所见即所得支持**行内语法原地展开**（光标进入加粗/代码/公式平滑浮现定界符，右箭一键逃逸）、空行 `/` 斜杠快插、选中文本浮动格式条、符号自动配对与选区包裹、`:emoji:` 快捷补全、源码模式秒切（`Ctrl+/`）、专注与打字机模式、可选一体化极简顶栏、轻量 `h1`–`h6` 角标、字数与阅读时长统计、可选拼写检查，以及单文档自动隐藏的轻量多标签页。
- **本地优先，井井有条**：直接读写标准 `.md` 文件，支持自动保存与外部修改冲突保护；侧边栏支持全键盘目录树 / **文章摘要列表**双视图、隐藏文件切换、**大纲拖拽重排章节**、工作区全文搜索，以及兼容 Hexo / Hugo / VitePress 的 `typora-root-url` 站点根路径图片解析。
- **开箱即用的技术写作**：极简代码块（悬停复制与 28+ 语言可编辑补全选择）、支持键盘无缝滑入编辑的 LaTeX 数学公式（KaTeX 内置 `\ce{...}` 化学式与 AI 粘贴 `\(...\)` / `\[...\]` 兼容）、Mermaid 图表、GitHub Callouts 提示块、行内 `==高亮==`、`~下标~` 与 `^上标^`、交互式脚注、YAML Frontmatter 与 `[TOC]` 自动目录。
- **顺手的重度表格、智能粘贴与图片**：`6×8` 网格可视化建表、右上角按需展开的表格菜单、`Ctrl+Enter` 快捷插行与行列交换，以及 Excel / 网页富文本智能粘贴转 Markdown（`Ctrl+Shift+V` 纯文本粘贴）；支持图片拖拽缩放（`15%–100%`）、灯箱预览、未引用图片清理及 PicGo / S3 / R2 / GitHub 图床。
- **全能搜索与出版级导出**：高对比文档内查找替换（覆盖代码块内部）、一键 **复制为富文本**（适配微信公众号 / 飞书 / 语雀 / Word / 邮件）、静默原生 **PDF 导出**（自定义页眉页脚与页码、跨平台原生 PDF 书签目录、一级标题分页与深色自动切浅色纸面）、高清 `@2x` **长图 (PNG)** 导出（可选深色主题自动浅色纸面）、单个 Mermaid / 公式块导出 SVG/PNG 或复制图片、复用上次设置/覆盖重导出、独立 HTML，以及基于 Pandoc 的 `.docx` / `.epub` 导出与导入。
- **精品主题、排版定制与自动更新**：内置 **GitHub（默认）**、**青金文稿（Lapis）**、**学术论文**、**Newsprint**、**Taut 深色** 与 **北欧极夜（Nord）** 六套主题预览卡片，支持**跟随系统自动切换浅/深色主题**与主题联动 Mermaid 配色、正文字体/代码字体/行高调节及自定义 CSS；支持点击录制与冲突替换的自定义快捷键、中英双语界面及应用内一键更新。

## 下载安装

![支持平台](https://img.shields.io/badge/platform-macOS%20Universal%20%7C%20Windows%20x64%20%7C%20Linux%20x64-9e9e9e?style=for-the-badge)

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
        <img src="https://img.shields.io/badge/macOS-%E4%B8%8B%E8%BD%BD-007ec6?style=flat&labelColor=555555" alt="下载 macOS 版" />
      </a><br />
      <sub><code>.dmg</code> · Apple Silicon &amp; Intel 通用</sub>
    </td>
    <td align="center">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="https://img.shields.io/badge/Windows-%E4%B8%8B%E8%BD%BD-007ec6?style=flat&labelColor=555555" alt="下载 Windows 版" />
      </a><br />
      <sub><code>-setup.exe</code> · <code>.msi</code></sub>
    </td>
    <td align="center">
      <a href="https://github.com/eolara/Taut/releases/latest">
        <img src="https://img.shields.io/badge/Linux-%E4%B8%8B%E8%BD%BD-007ec6?style=flat&labelColor=555555" alt="下载 Linux 版" />
      </a><br />
      <sub><code>.AppImage</code> · <code>.deb</code></sub>
    </td>
  </tr>
</table>

查看全部历史版本与更新日志请前往 [GitHub Releases](https://github.com/eolara/Taut/releases)。

> **说明**：开源版本的安装包暂未附加商业代码签名证书，首次安装时 Windows SmartScreen 或 macOS Gatekeeper 可能会弹出常规安全确认提示。从 `v0.1.0` 起已支持应用内安全签名自动更新（**帮助 → 检查更新…**）。

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-light-zh.png" alt="GitHub 默认主题" /><br />
      <sub><strong>GitHub（默认）</strong> — 多标签页、Callout 提示块、Mermaid 与极简代码块</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-dark-zh.png" alt="北欧极夜 Nord 深色主题" /><br />
      <sub><strong>北欧极夜（Nord）</strong> — 暗色低眩光画布、主题联动 Mermaid 与语法高亮</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-academic.png" alt="学术论文主题三线表与公式排版" /><br />
      <sub><strong>学术论文（Academic）</strong> — 衬线排版、三线表与 KaTeX 公式展示</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-source-en.png" alt="CodeMirror 6 源码模式" /><br />
      <sub><strong>源码模式（<code>Ctrl+/</code>）</strong> — 多标签页与 CodeMirror 6</sub>
    </td>
  </tr>
</table>

## 文档指南

- [快捷键一览](guides/SHORTCUTS.zh-CN.md) — Windows、macOS 与 Linux 全平台快捷键参考
- [自定义主题编写规范](guides/THEMES.zh-CN.md) — 编写并加载自定义 `.css` 主题
- [架构与安全设计](guides/ARCHITECTURE.zh-CN.md) — 了解底层架构、数据安全机制与最小权限设计
- [贡献指南](CONTRIBUTING.zh-CN.md) — 代码规范、测试套件与参与贡献流程

## 本地开发

需准备 **Node.js 22+**、**pnpm**、**Rust stable（1.77+）** 及 [Tauri 2 系统构建依赖](https://v2.tauri.app/start/prerequisites/)（如需导出/导入 `.docx`、`.epub` 可选安装 [Pandoc](https://pandoc.org/)）。

```bash
pnpm install
pnpm tauri dev      # 启动本地开发模式
pnpm tauri build    # 打包桌面安装包
```

完整的检查与测试命令请参阅 [贡献指南](CONTRIBUTING.zh-CN.md)。欢迎通过 [GitHub Issues](https://github.com/eolara/Taut/issues) 提交反馈、主题、翻译或 Pull Request。

## 致谢与商标声明

- Taut 无分栏、沉浸式的所见即所得写作交互理念，受 **Typora** 等经典极简 Markdown 编辑器启发。
- **免责声明**：Taut 为完全独立的开源项目，与 Typora 及其开发者**无任何关联、合作或背书关系**。文中提及的产品名称及商标均归其各自权利人所有。
- 第三方开源组件及其许可证清单请参阅 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 开源协议

本项目采用 [Apache-2.0](LICENSE-APACHE) / [MIT](LICENSE-MIT) 双协议开源，你可任选其一使用。
