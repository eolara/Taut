<p align="center">
  <a href="THEMES.md">English</a> | <strong>简体中文</strong>
</p>

# 自定义主题编写指南

Taut 内置六套精选阅读与写作主题（4 套浅色 + 2 套深色），并支持将自定义 `.css` 文件直接放入本地配置目录实现无限外观扩展。

## 内置主题

| 主题 ID     | 名称                | 明暗 | 风格说明                                             |
| :---------- | :------------------ | :--- | :--------------------------------------------------- |
| `github`    | GitHub 清爽（默认） | 浅色 | 干净利落的技术文档配色与现代无衬线排版               |
| `lapis`     | 青金文稿            | 浅色 | 温润瓷白纸面配沉静青金蓝点缀，专为中文与双语长文打磨 |
| `academic`  | 学术论文            | 浅色 | 典雅衬线排版与出版级三线表（Booktabs）风格           |
| `newsprint` | Newsprint 报刊      | 浅色 | 暖纸色调画布配经典衬线阅读排版                       |
| `taut-dark` | Taut 深色           | 深色 | 低眩光深色画布与柔和平衡的语法高亮对比度             |
| `nord`      | 北欧极夜            | 深色 | 极地灰蓝低疲劳画布与柔和霜蓝点缀                     |

> **全要素配色联动**：界面控件强调色、开关与 Mermaid 图表会自动读取当前生效的 `--taut-*` CSS 变量，无论是内置主题还是你的自定义 `.css` 主题都能呈现浑然一体的视觉风格。

## 安装自定义主题

1. 打开 **偏好设置**（Windows/Linux 按 `Ctrl+,`，macOS 按 `⌘+,`）。
2. 切换到 **外观（Appearance）** → **自定义主题（Custom Themes）**。
3. 点击 **打开主题目录**，系统会自动打开 `<app_config_dir>/themes/` 文件夹。
4. 将任意 `.css` 主题文件放入该目录，并在偏好设置中点击刷新按钮。
5. 点击选中新主题即可即时生效（配置会自动持久化并跨窗口同步）。

### 指定主题显示名称

在 CSS 文件前 12 行内添加可选的 `@name:` 注释，即可自定义偏好设置中展示的主题名称：

```css
/* @name: Solarized 暖纸 */
```

若未填写，Taut 会根据文件名自动生成显示名称（例如 `midnight-ink.css` → `Midnight Ink`）。

## CSS 变量规范（`--taut-*`）

自定义主题会覆盖注入到基础排版样式之上，你可以在 `:root` 中按需覆写以下任意 `--taut-*` 变量：

### 背景、表面与边框

| 变量名                      | 作用说明                         | 默认值（`taut-light`）   |
| :-------------------------- | :------------------------------- | :----------------------- |
| `--taut-bg`                 | 主编辑区与窗口主背景色           | `#ffffff`                |
| `--taut-bg-subtle`          | 侧边栏、标题栏、表头与卡片浅底色 | `#f8f9fb`                |
| `--taut-bg-hover`           | 按钮与文件树条目悬停高亮背景     | `rgba(15, 23, 42, 0.06)` |
| `--taut-border`             | 分割线、输入框与表格边框色       | `#e5e8ee`                |
| `--taut-code-bg`            | 行内代码与代码块底色             | `#f3f5f8`                |
| `--taut-frontmatter-bg`     | YAML Frontmatter 区域背景色      | `#f8fafc`                |
| `--taut-frontmatter-border` | YAML Frontmatter 虚线边框色      | `#e2e8f0`                |
| `--taut-blockquote-border`  | 引用块左侧竖条颜色               | `#d0d7de`                |

### 文字、字体与强调色

| 变量名                      | 作用说明                                     | 默认值（`taut-light`）                              |
| :-------------------------- | :------------------------------------------- | :-------------------------------------------------- |
| `--taut-text`               | 正文主文字颜色                               | `#1f2328`                                           |
| `--taut-text-muted`         | 辅助标签、说明与引用文字颜色                 | `#656d76`                                           |
| `--taut-heading`            | 各级标题（`h1`–`h4`）文字颜色                | `#111827`                                           |
| `--taut-accent`             | 链接、焦点边框、光标与主强调色               | `#2563eb`                                           |
| `--taut-font-sans`          | 正文与界面字体栈                             | 系统无衬线 + 中文字体回退                           |
| `--taut-font-mono`          | 代码块与源码模式等宽字体栈                   | `JetBrains Mono`, `Cascadia Code`, `Fira Code`, ... |
| `--taut-editor-font-size`   | 正文基准字号（也可在偏好设置滑块实时调节）   | `16px`                                              |
| `--taut-editor-max-width`   | 居中写作栏最大宽度（也可在偏好设置滑块调节） | `780px`                                             |
| `--taut-editor-line-height` | 正文行高（也可在偏好设置滑块调节 `1.4–2.1`） | `1.75`                                              |
| `--taut-user-font-sans`     | 偏好设置中用户选择的正文字体覆写（自动注入） | 未设置（跟随 `--taut-font-sans`）                   |
| `--taut-user-font-mono`     | 偏好设置中用户选择的代码字体覆写（自动注入） | 未设置（跟随 `--taut-font-mono`）                   |

### 代码语法高亮（CodeMirror 6）

| 变量名               | 语法类别                                          | 默认值（`taut-light`） |
| :------------------- | :------------------------------------------------ | :--------------------- |
| `--taut-syn-keyword` | 关键字、流程控制、运算符与 Diff 删除行            | `#cf222e`              |
| `--taut-syn-prop`    | YAML/JSON/CSS 键名、HTML/XML 标签名与 Diff 新增行 | `#116329`              |
| `--taut-syn-fn`      | 函数、方法、宏、标签与装饰器                      | `#8250df`              |
| `--taut-syn-const`   | 数字、布尔值、null、HTML 属性名与常量             | `#0550ae`              |
| `--taut-syn-type`    | 类型、类与接口                                    | `#0550ae`              |
| `--taut-syn-string`  | 字符串字面量                                      | `#0a3069`              |
| `--taut-syn-comment` | 注释                                              | `#6e7781`              |

> **深色主题提示**：建议在 `:root` 中加入 `color-scheme: dark;`，使原生滚动条与表单控件同步适配深色外观。

## 起步模板示例

将以下内容保存为 `solarized-warm.css` 并放入 Taut 的 `themes/` 目录即可体验：

```css
/* @name: Solarized Warm */

:root {
  --taut-bg: #fdf6e3;
  --taut-bg-subtle: #eee8d5;
  --taut-bg-hover: rgba(101, 123, 131, 0.12);
  --taut-border: #dcd5c1;
  --taut-text: #586e75;
  --taut-text-muted: #839496;
  --taut-heading: #073642;
  --taut-accent: #268bd2;
  --taut-code-bg: #f3ecda;
  --taut-frontmatter-bg: #f5eedb;
  --taut-frontmatter-border: #d5ceb9;
  --taut-blockquote-border: #2aa198;
  --taut-syn-keyword: #859900;
  --taut-syn-fn: #268bd2;
  --taut-syn-const: #d33682;
  --taut-syn-type: #b58900;
  --taut-syn-string: #2aa198;
  --taut-syn-comment: #93a1a1;
  color-scheme: light;
}

.taut-editor .ProseMirror h1 {
  border-bottom-width: 2px;
}
```

## 打印与 HTML 导出兼容性

- **自包含 HTML 导出**会自动内嵌当前生效主题的 CSS 规则，导出后的 `.html` 外观与编辑器内保持一致。
- **打印 / 导出 PDF** 会加载 [src/themes/print.css](../src/themes/print.css) 内的 `@media print` 规则，自动隐藏菜单与侧边栏，并对代码块、表格、公式与 Mermaid 图表防跨页截断。除非有特殊排版需求，建议自定义主题不要覆写 `@media print` 的显隐规则。
