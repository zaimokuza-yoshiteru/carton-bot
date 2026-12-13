# Carton Bot 品牌图标

使用内置 GPT Image 生图工具生成透明背景 PNG，原图保存在 [src/avatars/assistant.png](../src/avatars/assistant.png)。顶部品牌标识使用这张插画。工作台中心和对话首页使用墨球。

## 图标资源

更换原图后，在 macOS 上从项目根目录运行 `node scripts/icons.ts`，把生成的 `desktop/icons/` 一同提交。普通构建直接使用已生成的图标。

- 网页标签使用 `favicon.png`（64 × 64），由 Vite 内联到离线 HTML。
- macOS 开发时，Electron Dock 直接使用原图。`carton.icns` 供后续打包为 `.app` 时使用，支持 16 至 1024 像素。
- Windows 免安装目录包含 `carton.ico`，窗口和资源管理器共用 16 至 256 像素的九种分辨率。`npm run portable` 通过系统自带的 Windows PowerShell 编译 `scripts/windows-icon.cs`，将图标写入新复制的 `Carton Bot.exe`。如需签名，请在打包完成后对成品签名。

## 生成提示词

```text
Use case: stylized-concept. A single original high-end 3D mascot cutout for a Chinese desktop developer assistant's empty chat screen. Square icon illustration. A charming, tiny, satin black spherical ink creature with only two parallel warm ivory glowing capsule-shaped vertical eyes, has no mouth, no limbs, and is peeking out of a little open honey-caramel brown corrugated kraft-cardboard shipping box with four flaps, subtle cream paper packing tape on front edge. A tiny warm orange folded paper airplane floats near the upper right, with a brief delicate curved dashed flight trail. Slight 3/4 view from above, relaxed happy personality, substantial toy proportions, art-directed minimal soft tactile materials, warm studio lighting, beautiful crisp silhouette, very subtle ambient occlusion, clean for small sizes. Center the entire composition with a little breathing room on every side. Transparent alpha background, no floor, no base, no border, no text, no lettering, no branding, no UI, no speech bubble, no other objects.
```
