AntV X6 官方插件 · 本地离线发行说明
====================================================

用途：为 X6Fabric 画布（js/x6-fabric.js）提供对齐线、框选与形状面板（stencil 托放）。
全部为上游官方 npm 包的发行产物原样拷贝，未做任何修改；仅更名以表明其为压缩构建。

| 文件 | 上游包 | 版本 | License | 上游文档 |
|---|---|---|---|---|
| x6-plugin-snapline.min.js | @antv/x6-plugin-snapline | 2.1.7 | MIT | https://x6.antv.antgroup.com/tutorial/plugins/snapline |
| x6-plugin-selection.min.js / .css | @antv/x6-plugin-selection | 2.2.2 | MIT | https://x6.antv.antgroup.com/tutorial/plugins/selection |
| x6-plugin-stencil.min.js / .css | @antv/x6-plugin-stencil | 2.1.5 | MIT | https://x6.antv.antgroup.com/tutorial/plugins/stencil |

- 来源镜像：registry.npmmirror.com（本机可直连）；dist/index.js 为自我包含的 UMD 构建
  （仅运行时依赖同目录 ../x6/x6.min.js 提供的 window.X6）。
- 暴露的全局名：window.X6PluginSnapline、window.X6PluginSelection、window.X6PluginStencil。
- @antv/x6-plugin-stencil 内部打包了其依赖 @antv/x6-plugin-dnd（2.x，MIT），无需单独加载。

MIT License（上游三个包相同）：
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

镜像下载命令（可复现）：
  curl -O https://registry.npmmirror.com/@antv/x6-plugin-stencil/-/x6-plugin-stencil-2.1.5.tgz
  curl -O https://registry.npmmirror.com/@antv/x6-plugin-snapline/-/x6-plugin-snapline-2.1.7.tgz
  curl -O https://registry.npmmirror.com/@antv/x6-plugin-selection/-/x6-plugin-selection-2.2.2.tgz
相关调研与选型记录：docs/online-topology-design-research.md 第 5 节。
