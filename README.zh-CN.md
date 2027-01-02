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
  <a href="#实机演示">实机演示</a> ·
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

## 实机演示

24 秒一镜到底体验 —— `/` 斜杠快捷插块、行内高亮/上下标与 Emoji 补全、选中文字浮动格式条、直接粘贴大模型公式与 `\ce{...}` 化学式、零延迟代码块与键盘边界逃逸、无边框 Mermaid 图表一键复制 PNG、北欧极夜深色自适应与 `Ctrl+/` 源码模式切换：

https://github.com/user-attachments/assets/a59f9b65-dc0a-4298-8895-c267b2194f12

## 核心特性

- **原生轻量流畅**：基于 Tauri 2.0 与 Rust 构建，告别 Electron 内存占用——安装包小、启动快，万行大文档同样流畅编辑。
- **沉浸写作体验**：所见即所得，光标移入格式文字自动显露源码方便微调；支持 `/` 快捷插入、选中文字浮动格式条、括号引号自动补全与 Emoji 表情输入，并提供源码模式、专注模式、打字机模式与自动隐藏的极简多标签页。
- **本地文档管理**：直接读写本地 Markdown 文件，支持自动保存与外部修改提醒；侧边栏支持文件树与文章列表切换、键盘快速浏览、大纲搜索与拖拽调序、文件夹全文搜索，同时兼容静态博客图片路径。
- **技术与学术写作**：简洁美观的代码块（悬停复制、多语言语法高亮）、LaTeX 数学与化学公式（直接粘贴 AI 生成的公式也能正常显示）、Mermaid 图表、提示块、文字高亮、上下标、脚注与自动目录。
- **顺手的表格与图片**：可视化建表、按需展开的表格菜单与行列调整，从 Excel 或网页复制内容自动转为整洁排版；图片支持拖拽缩放、双击放大预览、未引用图片清理，也支持配置常用图床。
- **丰富的导出与分享**：一键复制为公众号、飞书、语雀或 Word 可直接粘贴的富文本；支持导出带页眉页脚与目录书签的 PDF、高清长图、单个图表或公式图片、独立网页，以及通过 Pandoc 导入导出 Word 与电子书。
- **主题外观与个性化**：内置 GitHub（默认）、青金文稿、学术论文、Newsprint、Taut 深色与北欧极夜六套主题，支持跟随系统自动切换明暗模式、自定义字体与行高、自定义样式主题与快捷键，提供中英双语界面与应用内更新。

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

> **说明**：开源版本的安装包暂未附加商业代码签名证书，因此首次运行时 Windows SmartScreen（“Windows 已保护你的电脑”）或 macOS Gatekeeper（“无法打开，因为无法验证开发者”）可能会弹出安全确认提示，这属于未签名开源构建的正常现象。Windows 可在提示中点击 **更多信息 → 仍要运行**；macOS 可在访达中右键点击应用选择 **打开**（或在 **系统设置 → 隐私与安全性** 中点击 **仍要打开**）。自 `v0.1.0` 起支持的应用内自动更新（**帮助 → 检查更新…**）使用独立的 minisign 签名校验。

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-light-zh.png" alt="GitHub 默认主题" /><br />
      <sub><strong>GitHub（默认）</strong> — 多标签页、提示块、流程图与简洁代码块</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-dark-zh.png" alt="北欧极夜 Nord 深色主题" /><br />
      <sub><strong>北欧极夜（Nord）</strong> — 柔和护眼暗色、图表配色联动与代码高亮</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-academic.png" alt="学术论文主题三线表与公式排版" /><br />
      <sub><strong>学术论文（Academic）</strong> — 衬线排版、三线表与数学公式</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/taut-source-en.png" alt="Markdown 源码模式" /><br />
      <sub><strong>源码模式（<code>Ctrl+/</code>）</strong> — 多标签页与纯文本源码编辑</sub>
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
