# Gemini Chat Mobile (Web & Android APK)

基于 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT License）修改而成的移动端适配版 Gemini 聊天网页与 Android APK 工程。

## 主要特性

- **左上角模型与推理强度选择器**：顶栏左上角展示当前模型简称与推理强度（如 `Hydrogen 中 ∨`），点击弹出分组菜单，可快速切换 Gemini / Gemma 模型及对应推理强度。
- **移动端 & APK WebView 适配**：支持刘海屏与底部手势条安全区（`env(safe-area-inset-*)`）、软键盘弹出自适应（`adjustResize`）、PWA `manifest.json` 及本地 `https` Capacitor 运行环境。
- **云端自动打包 APK**：内置 GitHub Actions 工作流（`.github/workflows/build-apk.yml`），推送代码到 `main` 分支或在 Actions 页面手动触发即可自动编译并下载 `GeminiChat-debug.apk`。

## 使用说明

首次打开应用后，在「设置 → 数据管理」中填入你自己的 Gemini API Key 即可开始对话（Key 仅保存在本地 `localStorage`，不会上传到第三方服务器）。

## 本地开发与构建

```bash
cd _src
npm install
npm run dev      # 本地开发预览
npm run build    # 构建静态网页到 _src/dist
npx cap sync android  # 同步构建产物到 Capacitor Android 工程
```

## 开源协议与致谢

本项目修改自 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)，继续遵循 [MIT License](./LICENSE) 开源协议，原版权归 DeepSeek 所有。
