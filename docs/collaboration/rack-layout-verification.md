# Rack Layout 联合验证

实际执行：

```bash
node tests/layout.test.js
python3 tests/layout-browser.py
```

## 结果

- RoCE 与 IB 的 HAC / GPU / CDU 分组与数量校验通过。
- 拖动改变位置而不改变源对象：浏览器实际拖动生效，表格行列与详细图一致。
- 撤销与重做保持行列连续约束。
- 输入场景、拖拽、撤销/重做、情形校验、存取与恢复均已覆盖。各项操作具备明确域属性和类型区分。
- 机房空间、RU 位、规划功率检查均需重新执行，不能信赖旧缓存。
- 项目保存、重新载入以及新浏览器导入 JSON 均通过。
- SVG 明细输出成功，源结构可被呈现会话读取。

主要成分都在 `js/layout-model.js`、`js/project-store.js`、`js/layout-studio.js` 和 `js/layout-renderer.js`。
