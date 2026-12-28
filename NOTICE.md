# Third-party notices

## fflate 0.8.3

`js/fflate.js` contains the unmodified fflate 0.8.3 UMD distribution, bundled locally so BOM Studio can create native XLSX downloads offline in the browser.

- Source: https://cdn.jsdelivr.net/npm/fflate@0.8.3/umd/index.js
- Project: https://github.com/101arrowz/fflate
- License: MIT, Copyright (c) 2026 Arjun Barrett.
- The complete license is retained in `tests/vendor/FFLATE-LICENSE.txt`.

## axe-core 4.14.1

`tests/vendor/axe.min.js` is the unmodified axe-core 4.14.1 browser distribution, used only for local accessibility regression tests; it is not loaded by the application UI.

- Source: https://cdn.jsdelivr.net/npm/axe-core@4.14.1/axe.min.js
- Project: https://github.com/dequelabs/axe-core
- Copyright (c) 2015 - 2026 Deque Systems, Inc.
- License: Mozilla Public License 2.0. The complete license and bundled third-party notices are retained in `tests/vendor/AXE-LICENSE.txt` and `tests/vendor/AXE-LICENSE-3RD-PARTY.txt`.

## AntV X6 官方插件（@antv/x6-plugin-stencil 2.1.5 / snapline 2.1.7 / selection 2.2.2）

`js/vendor/x6-plugins/` 保存了三个 @antv/x6-plugin 官方 npm 包的**未修改 UMD 发行文件**（dist/index.js 及配套 CSS），用于自定义拓扑画布的模板面板、对齐线与框选；`@antv/x6-plugin-stencil` 内部打包了其依赖 `@antv/x6-plugin-dnd`。全部为 MIT License 的原样发行物。

- 来源（可复现）：https://registry.npmmirror.com/@antv/x6-plugin-stencil/-/x6-plugin-stencil-2.1.5.tgz 及同前缀的 snapline 2.1.7、selection 2.2.2
- 项目主页：https://x6.antv.antgroup.com/tutorial/plugins/stencil
- 版本、License 与镜像下载命令的完整清单见 `js/vendor/x6-plugins/README.txt`。
