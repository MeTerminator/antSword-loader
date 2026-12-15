# AntSword-Loader (Apple Silicon)

为 [AntSword](https://github.com/AntSwordProject/antSword) 编写的加载器，使用原生 **macOS arm64** Electron，在 M 系列芯片上无需 Rosetta 即可运行，并内置对 AntSword 2.1.x 旧版 Electron API 的兼容层。

## 功能

- 原生 arm64（Apple Silicon），同时支持通过 `PLATFORM`/`ARCH` 环境变量打包其他平台
- 首次启动显示引导界面：选择已有的 AntSword 源码目录，或一键下载并安装最新源码
- 记住工作目录，后续直接启动 AntSword
- 将 AntSword 使用的旧 Electron API 兼容到现代 Electron：
  - `remote` 模块（`@electron/remote`）
  - `protocol.registerStandardSchemes` / `registerFileProtocol`
  - `webContents.on('new-window')`
  - 旧版同步/回调式 `dialog.showOpenDialog` / `showSaveDialog`
  - 回调式 `session.cookies.get`
  - 同步 `clipboard.readText` / `writeText`
  - 兼容 Node.js 24 下失效的 `Module.globalPaths` 解析

## 使用（已打包）

```bash
open dist/AntSword-Loader-darwin-arm64/AntSword-Loader.app
```

也可以直接指定工作目录（AntSword 源码目录，需包含 `package.json` 与 `app.js`）：

```bash
./dist/AntSword-Loader-darwin-arm64/AntSword-Loader.app/Contents/MacOS/AntSword-Loader \
  --workdir /path/to/antSword
```

其他参数：

| 参数 | 说明 |
|:--|:--|
| `--workdir <dir>` / `--workdir=<dir>` | 指定 AntSword 源码/工作目录，跳过引导界面 |
| `--setup` / `--reset` | 强制打开引导界面 |
| 环境变量 `ANTSWORD_WORKDIR` | 指定 AntSword 工作目录 |

配置文件位置：`~/Library/Application Support/AntSword-Loader/config.json`

> 若从网络下载后 macOS 提示应用已损坏，可执行：
> `xattr -dr com.apple.quarantine AntSword-Loader.app`
> 本构建为 ad-hoc 签名，未做 Apple 开发者公证。

## 开发

```bash
npm install
npm start -- --workdir /path/to/antSword   # 开发模式启动
npm run build                              # 打包 macOS arm64 应用到 dist/
```

`npm run build` 默认打包 `darwin-arm64`，生成：

- `dist/AntSword-Loader-darwin-arm64/AntSword-Loader.app`
- `dist/AntSword-Loader-v<version>-darwin-arm64.zip`

需要为其他平台打包时可设置环境变量，例如：

```bash
PLATFORM=linux ARCH=arm64 npm run build
```

## 目录结构

```text
src/
  main.js             加载器主进程：引导界面、配置、启动 AntSword
  compat-main.js      主进程兼容层（Electron API 适配）
  preload-antsword.js 渲染进程兼容层（remote/dialog/clipboard/模块解析）
  installer.js        工作目录检测、源码下载与解压
  setup.html/css/js   首次引导界面
  setup-preload.js    引导界面 IPC 桥
scripts/
  build.mjs           @electron/packager 打包 + ad-hoc 签名 + zip
```
