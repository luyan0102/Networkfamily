# NetworkFamily 综合平台总体规划（v1.0 草案）

- 日期：2026-12-18
- 状态：需求基线及待确认项已由业务方确认（2026-12-18 第二轮），进入实施
- 适用范围：Network BOM 计算 → 设备落位 → 资产信息管理 → 网络运维接入
- 相关现有文档：
  - `README.md`（现有 BOM Studio / Rack 布局能力）
  - `docs/tacacs-operations-integration-plan.md`（TACACS+ 集成规划，已按本期范围裁剪）
  - `docs/hot-aisle-planning.md`、`docs/gb300-recommendation-workflow.md`、`docs/data-hall/schema.json`
  - `docs/planning/README.md`（本目录说明）

---

## 0. 结论摘要

1. **形态**：保留现有静态前端（原生 HTML/CSS/JS，无构建链），新增 **FastAPI + PostgreSQL 后端**；以 **Docker Compose + Nginx** 部署到现有服务器 `10.22.10.27`，使用新端口/独立路径，不触碰现有 80/443 入口与 `nv-config-manager`。
2. **用户体系**：本地账号登录 + 角色权限（RBAC），支持多人同时使用；持久化从浏览器 localStorage 迁移到服务端。
3. **四条业务线并行实现**：
   - **BOM 中心**：现有自动计算保留；新增外部 BOM Excel 上传、规则 + 大模型解析、问题追问、规范化文档输出、版本管理（修改即新版本）。
   - **落位中心**：多机房、多方案；支持机柜编号/数量/Data Hall 信息通过 Excel 上传修改；支持自定义机柜与设备；确认后的修改生成新版本；最终生成 Rack Layout 视图（视图不记录版本）。
   - **资产中心**：落位确认后自动生成资产台账；按型号编排编号；含机架位与设备 U 高；支持导出填写回传、页面查询/编辑、变更历史与盘点基础。
   - **运维中心**：只读接入夜莺监控（Nightingale，`10.22.10.29:30017`）API 与 TACACS+（`10.22.10.27:49`）账号/日志；页面展示 + 跳转原系统详情。
4. **推进方式**：M0 基础底座 → M1 四条线并行 MVP → M2 完善与联动 → M3 上线加固；每个阶段有可验收结果。

---

## 1. 目标业务链路

```text
   ┌────────────────────── BOM 输入 ──────────────────────┐
   │  自动计算（GB300/B300/custom）  上传 BOM Excel（LLM） │
   │                     手工录入                         │
   └──────────────────────────┬───────────────────────────┘
                              ▼  解析 · 校验 · 追问 · 确认
                       BOM 版本（不可变，修改→新版本）
                              ▼
   ┌──────────────────── 落位规划 ────────────────────────┐
   │  推荐落位 / Excel 上传（机柜编号·数量·Data Hall）     │
   │  页面编辑 / 自定义机柜·设备 / 多机房 × 多方案         │
   └──────────────────────────┬───────────────────────────┘
                              ▼  校验 · 确认
                 落位版本（修改→新版本）──→ Rack Layout 视图（实时渲染，不记版本）
                              ▼  自动生成 / Excel 回传
               资产台账（机架位 · 型号 · 按型号编号 · U 高 · SN…）
                              ▼  关联
       运维中心（夜莺监控 API 展示/跳转 + TACACS 账号/高危操作审计）
```

---

## 2. 已确认需求基线（2026-12-18）

| 序号 | 主题 | 确认结论 |
|---|---|---|
| 1 | 部署形态 | 引入后端；部署到 `10.22.10.27`（Ubuntu 24.04，Docker 已装，aolani 具 sudo 组） |
| 2 | 用户与权限 | 多人登录；需要登录认证与角色权限（具体角色见 §8） |
| 3 | 推进顺序 | 四条线并行推进，目标整体完成 |
| 4 | 外部 BOM 输入 | 支持上传自定义 BOM（Excel）；用大模型辅助解析；格式尽量统一但存在差异 |
| 5 | 解析异常处理 | 解析不出的内容向用户提问；系统尽量自主规范化/修订外部文档 |
| 6 | BOM 格式 | Excel；业务方会尽量修正为统一格式；参考 `Desktop/02ALN/Project/aicpquata/bom/` |
| 7 | BOM 版本 | 需要版本化；每次修改生成新版本；确认后作为落位/资产唯一来源 |
| 8 | 落位修改 | 可改机柜编号、数量；可增补 Data Hall 信息；希望通过 Excel 上传修改 |
| 9 | 多方案/多机房 | 一个 BOM 可对应多个落位方案、多个机房/Data Hall；需要复制、另存、对比 |
| 10 | 落位确认 | 确认后修改生成新版本，不覆盖历史 |
| 11 | 落位扩展 | 支持非 GB300 标准（自定义机柜 U/宽深/功率、自定义设备角色、恢复 B300 落位）；最终输出 Rack Layout 视图，视图不记录版本 |
| 12 | 资产用途 | 既要 Excel 台账导出，也要系统内长期管理（查询、筛选、变更历史、盘点、运维联动） |
| 13 | 资产字段 | 机架位（机房/行/列/机柜/SU/U 位）、设备型号、编号、设备 U 高；并保留序列号、资产标签、责任人、日期、管理 IP、业务 IP、端口/连线、状态等 |
| 14 | 资产编号 | 按不同型号编排；编号规则可配置（见 §5.3） |
| 15 | 资产录入 | 落位确认自动生成；Excel 导出填写后导入回传；页面编辑/批量导入；预留 CMDB/库存/采购对接 |
| 16 | 资产↔运维 | 运维中按资产/设备查看 IP、监控状态、TACACS 账号权限 |
| 17 | 重点监控 | 已有监控系统，通过 API 接入；展示 + 跳转 |
| 18 | TACACS | 目前只需接入 TACACS+；范围沿用 `docs/tacacs-operations-integration-plan.md` 精简版 |
| 19 | 运维形态 | 以展示为主，更多细节跳转原系统；只读查询为主 |
| 20 | 外部系统信息 | 监控：`http://10.22.10.29:30017`（Nightingale 夜莺）；TACACS+：`10.22.10.27:49`（tac_plus-ng） |
| 21 | 参考文档 | BOM 参考 `Desktop/02ALN/Project/aicpquata/`；资产表暂无模板，先按本规划版本迭代 |
| 22 | 大模型端点 | 使用业务方现有的 OpenAI 兼容端点（`https://token.aolani.com/v1`，模型如 `deepseek-ai/DeepSeek-V4.1-Flash-1214` / `Kimi-K3.1-Pro`）；密钥只放服务器环境变量/密钥管理，不写入仓库 |
| 23 | 夜莺接入排期 | 先用可配置连接器与“跳转入口”占位；真实 API Token 接入放到后续迭代，先把 BOM/落位/资产/运维骨架做完 |
| 24 | TACACS 日志权限 | 已授权直接调整：`aolani` 通过 `sudo` 可读 `/var/log/tac_plus-ng/*.log`，部署时按最小只读权限配置给采集器 |
| 25 | 资产编号 | 确认 `{MODEL_KEY}-{SEQ:4}` 可行（按型号独立流水，如 `SN5610-0001`） |
| 26 | 部署端口 | 确认使用新端口 `18080`（内网访问） |

---

## 3. 范围与非目标

### 3.1 范围内（本期）
1. BOM 自动计算 + 外部 BOM 上传/解析/规范化/追问/版本/确认闭环。
2. 落位方案与版本、Data Hall、Excel 上传与导出、页面编辑、自定义机柜/设备、多方案/多机房、Rack Layout 视图。
3. 资产台账自动生成、按型号编号、Excel 导出/回传、查询编辑、变更历史、基础盘点、运维关联。
4. 运维：夜莺监控只读接入（重点监控 + 跳转）、TACACS 账号/权限/高危操作日志只读接入（展示 + 跳转）。
5. 后端服务、多用户登录、RBAC、操作审计、部署与备份。

### 3.2 非目标（首期）
- 不重写 TACACS+ 服务、不修改 `tac_plus-ng` 配置、不向网络设备下发配置。
- 不做密码自动轮换/下发（凭据保险库为后续可选阶段）。
- 不做完整 CMDB/ERP/采购系统，只预留对接接口。
- 不做施工图级逐 U 上架图/PDU 回路/VCM/消防/布线深化；本期提供设备 U 高与 U 位字段，现场回填。
- 不改动现有 80/443 入口、`nv-config-manager`、Kind 集群及现有服务。

---

## 4. 总体架构

### 4.1 逻辑架构

```text
Browser（现有静态前端 + 新增工作区）
   │  HTTPS / 同源 Session Cookie
   ▼
Nginx（反向代理；静态资源 + /api 转发）
   │
   ▼
FastAPI 应用（/api/v1）
   ├── Auth / RBAC / Audit
   ├── Project / BOM / Placement / Asset / Ops 服务
   ├── BOM 计算 Runner（调用现有 Node 引擎，或接收前端计算结果快照）
   ├── 解析 Worker（规则 + LLM，处理上传 BOM 与问题清单）
   ├── Connectors：Nightingale、TACACS 日志/配置（只读）
   ├── PostgreSQL 16（业务数据、版本、审计）
   └── 文件存储卷（上传的原文件、规范化 Excel、导出文件）
```

### 4.2 技术选型

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 | 现有原生 HTML/CSS/JS（IIFE） | 保留无构建链；新增 `js/asset-*.js`、`js/ops-*.js` 等模块；顶部工作区扩展为 5 个（见 §4.6） |
| 后端 | Python 3.12 + FastAPI + Pydantic v2 | 与项目现有 Python 测试/脚本栈一致；OpenAPI 自动文档 |
| ORM / 迁移 | SQLAlchemy 2 + Alembic | 所有表结构迁移可回滚 |
| 数据库 | PostgreSQL 16（Docker） | 版本、枚举、JSONB（布局/解析结果）、唯一约束 |
| 任务队列 | 首期：独立 Worker 进程 + DB 任务表；可选 Redis + RQ | 上传解析、LLM、导出异步；避免长请求阻塞 |
| 文件存储 | 本地持久化卷 `/data/nf/uploads` | 存原文件、规范化 BOM、导出文件；按 SHA-256 去重；后续可换 MinIO |
| BOM 计算 | 复用现有 `js/engine*.js`、`custom-fabric.js` | 由 Node Runner 调用（服务器已有 Node）；客户端过渡期可继续本地计算 |
| 大模型 | OpenAI 兼容适配层（可切换 base_url / model / api_key） | 规则解析优先，LLM 兜底；无外网时可禁用或改内网模型 |
| 认证 | 本地账号（argon2id）+ 服务端 Session Cookie | HttpOnly + SameSite + 独立 CSRF 策略；后续可接 LDAP/SSO |
| 监控接入 | Nightingale OpenAPI（只读）+ 外部跳转链接 | 需管理员在夜莺创建只读 API Token/服务账号 |
| TACACS 接入 | 只读日志采集 + 账号/设备范围元数据 | 采集 `/var/log/tac_plus-ng/{authentication,authorization,accounting}.log` |
| 部署 | Docker Compose + Nginx | 不依赖 K8s；可后续迁移 |
| 可观测性 | FastAPI /healthz /readyz /version + 结构化日志 | 版本一致性校验（commit/digest/build time） |

### 4.3 部署方案（基于已探测服务器环境）

**服务器现状（2026-12-18 探测）**
- `10.22.10.27` = `prod-server-1027`，Ubuntu 24.04.2 LTS，内核 6.8，内存 251 GB，根盘剩余约 148 GB。
- 已装：docker、containerd、kubectl（当前用户无 kubeconfig）、node、python3。
- 已监听端口：22、80、443、34555、53、49（TACACS+）、9100（node_exporter）。
- 已有 `/opt/nv-config-manager`；aolani 在 `sudo` 组，但当前无法访问 `/var/run/docker.sock`（部署时需 `sudo` 或加入 docker 组）。
- 结论：使用 Docker Compose 最稳妥；不触碰 80/443 与现有 Kind/Envoy。

**目录与端口**
- 部署目录：`/opt/networkfamily`（或 `/home/aolani/networkfamily`），配置、compose、数据卷、日志分离。
- 对外入口：Nginx 监听新端口（建议 `18080/tcp`，如已有域名/证书可再加 HTTPS 子域名）；内网防火墙只放行指定网段。
- 服务：`gateway`（nginx）、`api`（uvicorn）、`worker`、`postgres`；首期可不引入 Redis。
- 数据卷：`pgdata`、`uploads`、`logs`、`backups`。

**备份与恢复**
- 每日 `pg_dump` + `uploads` 增量同步；保留 14 天；每季度一次恢复演练。
- 配置与密钥不进 Git：`.env` 权限 600，存放于服务器。

**发布与版本一致性**
- 本地建立 Git 基线（当前项目不是 Git 仓库），`.gitignore` 排除 `node_modules/`、上传文件、日志、密钥。
- 镜像/代码以 commit + 构建时间标注；`/api/version` 返回 `commit/buildTime`，页面 footer 显示。
- 部署脚本检查本地 HEAD 与服务器版本一致。

### 4.4 代码结构（规划）

```text
NetworkFamily/
├── index.html / styles.css / ...          # 现有静态前端（继续扩展）
├── js/                                    # 现有前端脚本 + 新增 asset/ops/workspace 脚本
├── server/
│   ├── app/
│   │   ├── main.py                        # FastAPI 入口
│   │   ├── api/                           # auth, projects, boms, placements, assets, ops
│   │   ├── models/  schemas/  services/
│   │   ├── connectors/                    # nightingale.py, tacacs.py
│   │   ├── workers/                       # bom_parse.py, tacacs_collector.py
│   │   └── core/                          # config, security, audit
│   ├── migrations/                        # Alembic
│   ├── tests/
│   └── pyproject.toml  requirements.txt
├── deploy/
│   ├── docker-compose.yml
│   ├── nginx.conf
│   ├── .env.example
│   └── systemd/networkfamily.service
├── docs/planning/                         # 本规划与后续设计
└── tests/                                 # 现有回归测试保持不变
```

### 4.5 已有数据迁移
- 现有浏览器 `localStorage`（`aolani.bom-version/v1`、`aolani.bom-rack-project/v1`、`aolani.rack-recommendation.draft.v10` 等）提供一次性导入工具：登录后读取本地数据并提交到后端，生成对应项目/版本。
- 现有静态页面在未连接后端时仍可离线使用（降级），连接后端后以服务端为准。

### 4.6 前端工作区调整
现有顶部 3 个工作区（BOM Studio、Rack 布局、项目）扩展为：

| 工作区 | 对应模块 | 说明 |
|---|---|---|
| 项目管理 | 项目/版本库 | 现有“项目”工作区升级：项目列表、各模块版本入口 |
| BOM Studio | BOM 中心 | 现有 + 外部 BOM 上传/解析/版本 |
| 落位规划 | 落位中心 | 现有 Rack 布局升级：方案/版本、Data Hall、Excel、Rack Layout 视图 |
| 资产管理 | 资产中心 | 新增 |
| 运维中心 | 运维中心 | 新增：重点监控 / TACACS |

---

## 5. 数据模型

### 5.1 核心实体关系（逻辑）

```text
users ──< project_members >── projects
projects ──< bom_versions >── bom_rows
projects ──< data_halls
projects ──< placement_plans >── placement_versions ──> bom_versions
placement_versions ──< placement_racks / placement_slots (JSON 或关系表)
placement_versions ──< assets（生成/同步）──< asset_change_logs
projects ──< ops_bindings（资产 ↔ 监控对象 ↔ TACACS 设备）
tacacs_accounts / tacacs_devices / tacacs_audit_events
audit_logs（全模块操作审计）
```

### 5.2 主要表与字段（摘要）

| 表 | 关键字段 |
|---|---|
| `users` | id, username, password_hash, display_name, roles[], status, last_login_at |
| `projects` | id, name, code, customer, site, description, status, created_by, timestamps |
| `files` | id, sha256, filename, size, mime, kind(upload/normalized/export), path, uploaded_by, created_at |
| `bom_versions` | id, project_id, version_no, parent_id, source_type(engine/upload/manual), engine_profile, status(draft/parsed/confirmed/archived), input_json, normalized_json, file_id, summary, confirmed_by, confirmed_at, created_at |
| `bom_rows` | id, bom_version_id, section, subsection, role, model, opn, mlnx_opn, description, qty, unit, type, u_height, power_w, comment, source_row, confidence |
| `bom_parse_jobs` | id, file_id, status, llm_model, prompt_version, raw_output_json, issues_json, created_at, finished_at |
| `bom_parse_questions` | id, job_id, bom_version_id, field_path, question, options_json, answer, status(open/answered), answered_by |
| `data_halls` | id, project_id, name, hall_id, space_json, rack_spec_json, rows_json, utilities_json, evidence_json, status |
| `placement_plans` | id, project_id, bom_version_id, name, kind(recommended/custom), description, created_by, created_at |
| `placement_versions` | id, plan_id, version_no, parent_id, status(draft/confirmed/archived), data_hall_id, layout_json, settings_json, validation_json, confirmed_by, confirmed_at, notes |
| `placement_racks`（可选关系化） | id, placement_version_id, rack_code, rack_type, room_id, row_id, column, position, power_kw, pdu_kw, ru, components_json |
| `assets` | id(uuid), asset_no, model, model_key, role, u_height, serial_no, asset_tag, owner, status, project_id, hall_id, row_id, rack_code, su, u_start, u_end, mgmt_ip, biz_ip, ports_json, purchase_date, warranty_until, source_placement_version_id, created_at, updated_at |
| `asset_import_batches` | id, file_id, status, matched_count, updated_count, error_count, errors_json, imported_by, created_at |
| `asset_change_logs` | id, asset_id, batch_id, field, old_value, new_value, changed_by, changed_at, reason |
| `ops_monitor_sources` | id, name, base_url, auth_ref, status, last_sync_at, config_json |
| `ops_device_bindings` | id, asset_id, monitor_target, monitor_source_id, tacacs_device_id, updated_at |
| `tacacs_devices` | id, name, ip, tacacs_service, allowed_sources, status |
| `tacacs_accounts` | id, username, device_scope_json, profile, privilege, auth_source, status, last_auth_result, last_auth_at, credential_configured |
| `tacacs_audit_events` | id, event_time, received_at, device_ip, client_ip, username, nas_port, profile, category, command, result, risk_level, raw_line, is_simulation, dedup_hash |
| `audit_logs` | id, user_id, action, entity_type, entity_id, before_json, after_json, ip, created_at |

### 5.3 编号与版本规则

**BOM 版本**
- `v1, v2, ...` 单调递增；确认后的版本不可变；任何修改生成新版本（保留 `parent_id`）。
- 支持版本差异对比（行级：新增/删除/数量变化/型号变化）。

**落位版本**
- 每个方案独立版本 `p1, p2, ...`；确认后不可变；修改生成新版本。
- 一个项目可有多个方案；每个方案可复制为新的方案；每个方案可绑定不同 BOM 版本与 Data Hall。
- Rack Layout 视图只是某个落位版本（或草稿）的渲染结果，不单独产生版本记录。

**资产编号（按型号编排）**
- 规则：`{MODEL_KEY}-{SEQ:4}`，例如 `SN5610-0001`、`SN4700-0001`、`GB300-NVL72-0001`。
- `model_key` 由后台型号字典维护（标准化型号 → 短代码；同一型号不同叫法归一）。
- 序号按型号独立、数据库原子分配、不复用；可选项目前缀 `{PROJECT_CODE}-{MODEL_KEY}-{SEQ:4}`（是否开启由配置决定，默认全局按型号唯一）。
- `asset_no` 为资产编号（业务主键，唯一）；`id` 为 UUID（内部稳定主键，跨版本不变）；`serial_no` 为厂商序列号（现场登记，独立字段，不参与系统编号）。

---

## 6. 模块详细设计

### 6.1 BOM 中心

#### 6.1.1 现有自动计算（保留）
- 保留现有 4 个 RD 引擎 + 自定义拓扑引擎、人工覆盖、Link Calc、参考报价、N9 备件、XLSX/JSON 导出。
- 服务端通过 Node Runner 复用同一套 JS 引擎（输入 `input_json`，输出完整结果）；前端可继续使用本地引擎做即时交互，提交时由服务端重算或校验一致性。

#### 6.1.2 外部 BOM 上传与解析
**输入**：Excel（`.xlsx/.xlsm`），可能多 sheet、表头行不固定、含元信息区与备注区（参考 `aicpquata/bom/` 中的 56GB200、144Rack GB300、DayOne 多 sheet 等样例）。
**输出**：标准 BOM 模型 `nf.bom/v1` + 解析报告 + 规范化 Excel + 待确认问题清单。

解析流水线：
1. **文件识别**：读取全部 sheet（openpyxl）；提取元信息（Customer、Reference Architecture、Compute Node、List Pricing、Discount、BoM Type 等）。
2. **表结构识别**：规则识别常见表头（`Cat1 / Cat2 / OPN / MLNX OPN / Qty / Description / Type / Comment` 及其变体）；识别多块 BOM（一个 sheet 多段表头）。
3. **行抽取**：保留源行号；识别特殊行（如 `border leaf set`、`COMPUTE POD` 数量输入行）和合并单元格；提取数量与单位。
4. **列映射与归一**：将不同来源映射到标准字段；类型归一到 `Switch / Transceiver / Fiber Cable / UTP Cables / Server / Rack / Software / Service / Other`；型号与 OPN 去空格、统一大小写；用现有 `topology-catalog`、`pricing-data`、`reference OPN` 辅助对齐。
5. **置信度评估**：每个字段与行给置信度；低于阈值或缺失必填（数量、型号、类型）的进入**问题清单**。
6. **大模型兜底**：仅在规则无法确定时调用 LLM（OpenAI 兼容接口，输出受 JSON Schema 约束）；保存模型、提示版本、原始输出与 token 用量；不把未脱敏敏感信息发给外部模型（可配置禁用外部 LLM / 改用内网端点）。
7. **人工追问**：UI 显示问题列表（如“该行为何数量为空？”“此型号是否等同 SN5610？”），用户回答后增量重跑对应步骤。
8. **规范化文档生成**：输出标准模板 Excel（`标准化BOM` + `解析报告` + `待确认项` 三个 sheet），系统自动修正列名、拆分合并单元格、补全类型/单位、标注来源与置信度；**不修改用户原文件**，生成新文件供下载/确认。
9. **确认**：解析结果经校验后保存为新的 BOM 版本（状态 `confirmed`）。未通过校验的版本只能保存为草稿。

**标准 BOM 字段（`bom_rows`）**：`section`（原 Cat1 归一）、`subsection`（原 Cat2）、`role`（物理角色：compute/network/spine/leaf/oob/storage/server/module/cable/other）、`model`、`opn`、`mlnx_opn`、`description`、`qty`、`unit`、`type`、`u_height`、`power_w`、`comment`、`source_row`、`confidence`。

#### 6.1.3 从 BOM 到可落位设备清单
- 落位需要的是**物理设备**（机柜、交换机、服务器、防火墙、CDU 等），而外部 BOM 多为物料级清单。规划增加“可落位化”步骤：
  - 依据标准 BOM 的 `type/role` 生成物理设备需求（如 `Switch` 行 × 数量 → 交换机设备；`GB300 NVL72` → 整柜；`OOB Leaf` 等按角色归入机柜类型）。
  - 提供**设备角色映射表**（可在后台维护）：BOM 行角色 → 机柜类型（GPU/Speth/TOR/OOB/HPS/APP/Core/...）、每柜台数、U 高、功率、PDU 规则。
  - 外部 BOM 未提供物理信息时，复用推荐落位引擎，或要求用户补充“机柜数/机柜台数/机房参数”；解析结果中的不确定项进入问题清单。
  - 设备 U 高：设备目录（`device_catalog`）维护默认 U 高（交换机 1U/2U、SN2201 1U、整柜 42U 等），支持 BOM 行显式 U 高覆盖。

#### 6.1.4 版本与差异
- 每次确认或修改生成新版本；提供版本列表、版本差异（行级）、回滚（基于新版本）。
- 版本确认后，绑定到落位方案与资产来源。

#### 6.1.5 验收要点
- 能解析 `aicpquata/bom/` 下 4 个代表文件（56GB200、NCP_144 GB300、YCO_144Rack、DayOne 多 sheet）；能识别各文件的不同列布局与元信息；
- 低置信度/缺失字段生成问题清单，回答后重跑成功；
- 生成规范化 Excel 可再次上传并被无差异解析；
- 修改 BOM 生成新版本，旧版本可查；版本差异正确。

### 6.2 落位中心

#### 6.2.1 方案与版本
- 每个项目可建多个落位方案（`placement_plans`），支持：新建、复制、另存、归档、对比。
- 每个方案绑定一个 BOM 版本；方案内可有多个 Data Hall 绑定或选择不同机房；支持一个 BOM 对应多个方案/机房。
- 方案内版本逐次 `p1, p2...`；确认后不可改；修改自动生成新草稿版本；支持版本差异对比与回退（生成新版本）。

#### 6.2.2 Data Hall 管理
- 页面编辑：机房标识/尺寸/机柜规格（U 数、宽深）/行台账/每排柜数/配电/冷却/证据（勘测人、日期、确认人）。
- 继续使用 `docs/data-hall/schema.json` 及 `js/data-hall.js` 校验规则（模板来源拒绝、重复行、尺寸/数值非法拒绝）。
- 支持通过 Excel 上传 Data Hall 信息（Data Hall sheet 或独立模板），与落位表一起上传。

#### 6.2.3 落位编辑与 Excel 上传
- **页面**：机柜编号、数量、位置、行/列、成员设备、功率、RU、机柜规格可编辑；支持自定义机柜类型与设备角色；拖拽交互与热通道/普通布局视图一致（修复现状：拖拽不驱动排列、推荐态 transaction 守卫、两套坐标模型等）。
- **Excel 上传**（解决当前限制）：
  - 模板 sheet：`DataHall`（机房/空间/配电/冷却/证据）、`RackRows`（行/列/每排柜数）、`Placement`（机柜编号/柜型/行/列/位置/设备组成/功率/PDU/设备清单）；
  - 支持修改机柜编号、数量、增补 Data Hall 信息；上传后校验并展示差异预览，再应用为草稿版本；
  - 保留现有“竖放布局单表四字段换位”能力作为快捷模式；补齐“改名/自定义机柜/U 高/电源”等限制（以新模板为准）。
- **通用化**：机柜规格与设备角色库可配置；B300 落位适配器修复并与通用模型对齐后重新开放；非 GB300 设备支持自定义角色/数量/功率/U 高。

#### 6.2.4 校验
继承并扩展 `layout-model.js` 校验：机柜/GPU 数量对账、行容量、位置冲突、功率/PDU、RU 上限、冷却与 CDU、房间边界、站点功耗（>85% 提醒）、证据门禁；新模型增加 U 高与设备冲突校验。

#### 6.2.5 Rack Layout 视图
- 基于落位版本（或草稿）渲染：HTML 卡片视图 + SVG 导出 + 打印友好视图；展示机柜、设备、功率、U 位。
- 视图是当前数据的派生展示，不记录版本；可在方案页切换“查看版本 / 当前草稿”。
- 参考现有热通道竖放布局与通用布局渲染器；自定义机柜走通用布局渲染。

#### 6.2.6 验收要点
- 上传含 Data Hall 的 Excel 修改机柜编号/数量成功并可回显；
- 一个 BOM 建立 2 个方案/2 个机房，复制/另存/对比可用；
- 确认落位版本后修改生成新版本，历史可查；
- 自定义机柜/设备角色可用；B300 落位重新可用（适配器通过测试）；
- Rack Layout 视图与落位数据一致，可导出 SVG。

### 6.3 资产中心

#### 6.3.1 资产生成与同步
- 落位版本确认后自动生成资产台账：
  - 每个物理设备实例生成一条 `assets`（GPU 整柜按 1 台计，机柜内其他设备按台计；光模块/线缆不进入设备资产表，边界沿用现有设计）；
  - 计算/继承 `u_height`（来自设备目录或 BOM 行），生成 `asset_no`（按型号编号）、`rack` 位置、`hall/row/rack/su`；
  - 生成后可进入“待登记”状态。
- 落位新版本确认时执行资产 diff 同步：保留已有 `asset_id`/`asset_no`/`serial_no`，更新机架位；新增设备分配新编号；移除设备标记移除并写变更历史（不物理删除）。

#### 6.3.2 字段模型（表）

| 字段 | 说明 | 来源 |
|---|---|---|
| 资产编号 asset_no | 按型号编排，唯一 | 系统生成 |
| 设备型号 model | 型号/规格 | BOM/落位 |
| 设备角色 role | GPU/交换机/服务器… | BOM/落位 |
| 设备 U 高 u_height | 设备占高（U） | 设备目录/手工 |
| 机架位 | 机房、行、列、机柜编号、SU、U 起始/结束 | 落位 |
| 序列号 serial_no | 厂商 SN | 导出回填/页面 |
| 资产标签号 asset_tag | 标签/二维码 | 导出回填 |
| 责任人 owner | 责任人 | 导出回填 |
| 状态 status | 待登记/在架/库存/维修/报废 | 系统/人工 |
| 管理 IP / 业务 IP | mgmt_ip / biz_ip | 手工/导入 |
| 端口/连线 | ports_json | 手工/导入 |
| 采购/到货/保修 | dates | 手工/导入 |
| 来源 | BOM 版本、落位版本 | 系统 |
| 变更历史 | 字段级变更记录 | 系统 |

#### 6.3.3 Excel 导出与回传
- **导出**：`资产台账`（全部字段 + 状态下拉说明）+ `机柜位置` + `填写说明`；可筛选导出（按项目/机房/型号）。
- **导入回传**：上传填写后的 Excel；按 `资产编号`（优先）或 `序列号` 匹配；仅允许更新白名单字段（serial_no、asset_tag、owner、status、mgmt_ip、biz_ip、u_start/u_end 等）；禁止修改型号/编号/机架位来源字段（如需修改走落位新版本）；
- 校验：未知编号、重复编号、非法值、重复 SN、缺失必填；生成导入报告（成功/更新/跳过/错误），全部合法才提交或允许部分提交并标记错误行；
- 每次导入 `asset_import_batches` + `asset_change_logs` 留痕。

#### 6.3.4 页面管理
- 资产列表：按项目/机房/行/机柜/型号/角色/状态/责任人筛选、搜索、分页、列导出；
- 资产详情：机架位、U 位、序列号、变更历史时间线、监控状态、TACACS 关联；
- 页面编辑：单字段/批量编辑（白名单字段），写变更历史；
- 盘点（基础版）：按机房/机柜生成盘点清单、导出、导入盘点结果、差异报告。

#### 6.3.5 验收要点
- 确认落位版本一键生成 1014 台级资产，编号按型号分配（如 `SN5610-0001`），U 高正确；
- 导出填写序列号/责任人不存在的资产后被拒绝；合法导入后变更历史可见；
- 同一资产在落位新版本后编号/序列号保持，机架位变更记录可查；
- 资产页可按型号/机柜/状态查询，并显示监控/TACACS 状态。

### 6.4 运维中心

#### 6.4.1 监控接入（Nightingale 夜莺）
- 已探测：`http://10.22.10.29:30017` 为 Nightingale（夜莺监控）前端；`/api/n9e/busi-groups` 返回 `401 unauthorized`，说明 API 存在但需 Token。
- 接入方式：
  - 后台配置 `ops_monitor_sources`：`base_url`、只读 API Token（存密钥管理）、超时、默认仪表盘 ID（用户给出的 `dashboards?ids=1&isLeaf=true`）；
  - 只读 API 适配器：拉取仪表盘/重点监控/活跃告警/监控对象摘要；对每个请求做超时与降级缓存；
  - 页面：`重点监控`（仪表盘缩略/入口 + 活跃告警列表 + 最近更新时间）；点击“详情”跳转到夜莺原页面（可带时间/变量参数）；
  - 资产/设备关联：按资产的管理 IP/主机名匹配监控对象（映射表可手工调整），在资产详情显示该设备的监控状态/告警数/最近心跳；详情跳转夜莺；
  - 数据为只读展示，不在本系统执行告警规则、不写夜莺。
- 待确认：API Token 创建方式与权限、API 版本（v6/v7）、是否允许 iframe 嵌入（若不允许则用外链跳转）。

#### 6.4.2 TACACS 接入
- 已探测：`10.22.10.27` 监听 49（`tac_plus-ng`）。沿用 `docs/tacacs-operations-integration-plan.md` 的数据模型与安全原则，按本期裁剪为“只读展示 + 跳转”：
  - **账号元数据**：账号列表、设备范围、profile/privilege、认证来源、状态、最近认证结果（可从日志聚合，或导入 tac_plus-ng 配置只读解析）；默认不展示密码，凭据保险库标为后续阶段。
  - **日志采集**：独立只读采集器（建议 systemd 服务或 Worker 定时）读取 `/var/log/tac_plus-ng/{authentication,authorization,accounting}.log` 增量；解析、去重、时间 UTC、风险分级（critical/high/warning/info，沿用既有规则表）；入库 `tacacs_audit_events`。
  - **页面**：账号与访问策略（列表/筛选）；高危操作日志（按时间、账号、设备、结果、风险级别过滤；原始日志受控查看）；详情跳转现有运维系统。
  - **权限与安全**：日志脱敏（password/secret/key）、CSV 注入防护、只读、采集器最小权限；不改 TACACS 配置、不做密码轮换。
- 待确认：`/var/log/tac_plus-ng` 读取权限（需 aolani 加入日志组或 sudo 只读）、日志滚动与格式样例、账号元数据来源（tac_plus-ng 配置文件路径）。

#### 6.4.3 资产 ↔ 运维关联
- 资产详情页展示：管理 IP 对应的夜莺监控对象状态/告警；该设备/账号在 TACACS 中的账号与最近认证/高危操作；均可跳转到运维中心对应页面或原系统。
- 预留 `ops_device_bindings` 维护映射（IP、主机名、tacacs 设备名）。

#### 6.4.4 验收要点
- 配置夜莺只读 Token 后，页面可列出重点监控与活跃告警（或可降级展示跳转链接）；
- TACACS 日志增量采集并解析出登录成功/失败、授权拒绝、高危命令记录，可筛选；账号列表可用；
- 任一资产详情可看到监控与 TACACS 关联信息并跳转。

---

## 7. API 概要（`/api/v1`，JSON）

| 模块 | 端点 |
|---|---|
| 认证 | `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`、`POST /auth/change-password` |
| 项目 | `GET/POST /projects`、`GET/PATCH /projects/{id}`、`GET /projects/{id}/overview` |
| BOM | `GET /projects/{id}/boms`、`POST /projects/{id}/boms/generate`、`POST /projects/{id}/boms/upload`、`GET /boms/{id}`、`POST /boms/{id}/confirm`、`GET /boms/{id}/diff?against=`、`POST /boms/{id}/rows/{row}/answer`、`GET /boms/{id}/normalized.xlsx` |
| 落位 | `GET/POST /projects/{id}/placement-plans`、`POST /placement-plans/{id}/copy`、`GET/POST /placement-plans/{id}/versions`、`POST /placement-plans/{id}/versions/upload`、`GET /placement-versions/{id}`、`POST /placement-versions/{id}/confirm`、`GET /placement-versions/{id}/diff`、`GET /placement-versions/{id}/layout.svg` |
| Data Hall | `GET/POST /data-halls`、`GET/PATCH /data-halls/{id}`、`POST /data-halls/import`、`GET /data-halls/template.xlsx` |
| 资产 | `GET /projects/{id}/assets`、`POST /placement-versions/{id}/assets:sync`、`GET /assets/{id}`、`PATCH /assets/{id}`、`GET /assets/export.xlsx`、`POST /assets/import`、`GET /assets/{id}/history`、`POST /assets/inventory-counts`（盘点） |
| 运维 | `GET /ops/monitor/sources`、`POST /ops/monitor/sources`、`GET /ops/monitor/dashboards`、`GET /ops/monitor/alerts`、`GET /ops/tacacs/accounts`、`GET /ops/tacacs/events`、`GET /ops/bindings` |
| 审计 | `GET /audit-logs`（管理员/审计员） |
| 系统 | `GET /healthz`、`GET /readyz`、`GET /api/version` |

---

## 8. 权限矩阵（建议角色）

| 能力 | 管理员 admin | 规划 planner | 资产管理员 asset | 运维 ops | 审计 auditor | 只读 viewer |
|---|---|---|---|---|---|---|
| 用户/角色管理 | ✓ |  |  |  |  |  |
| 项目创建/项目成员 | ✓ | ✓ |  |  |  |  |
| BOM 计算/上传/解析/确认 | ✓ | ✓ |  |  | 只读 | 只读 |
| 落位方案/版本/上传/确认 | ✓ | ✓ |  |  | 只读 | 只读 |
| 资产生成/编辑/导入回传/盘点 | ✓ | 只读 | ✓ | 只读 | 只读 | 只读 |
| 运维中心查看（监控/TACACS） | ✓ | 只读 | 只读 | ✓ | ✓ | 只读 |
| 审计日志 | ✓ |  |  |  | ✓ |  |
| 系统配置/连接器配置 | ✓ |  |  |  |  |  |

- 登录：本地账号（argon2id）+ 服务端 Session；首次部署由管理员初始化账号；后续可接 LDAP/AD/SSO。
- 所有写操作记录 `audit_logs`；敏感值（Token/密码）永不返回前端。

---

## 9. 实施路线（并行工作流）

> 角色并行推进；每个阶段末有评审与验收门。工期为估算，以评审为准。

### M0 基础底座（第 1–2 周）
- 建立 Git 基线、`.gitignore`、部署目录与 Docker Compose 骨架。
- FastAPI + PostgreSQL + Alembic 初始化；用户、项目、文件表；登录/Session/RBAC/审计中间件。
- Nginx 反向代理 + 新端口上线（18080），`/api/version`、健康检查、备份脚本。
- 前端工作区扩展：`项目管理 / BOM / 落位规划 / 资产管理 / 运维中心` 骨架；API 客户端；localStorage 导入工具（可后续）。
- **验收**：服务器上可登录；项目 CRUD；现有静态 BOM/Rack 页面回归通过；后端重启数据不丢。

### M1 四条线并行 MVP（第 2–5 周）
- **BOM 线**：服务端 BOM 版本表 + Node 计算 Runner；外部 BOM 上传 → 规则解析 → 标准 BOM → 规范化 Excel **MVP**（先不接 LLM 或接 1 个 LLM 端点）；问题清单基础 UI。
- **落位线**：Data Hall/方案/版本数据模型；推荐落位结果入库；Excel 模板 v1（DataHall + RackRows + Placement）上传/校验/差异预览；确认落位版本；Rack Layout 视图（复用现有热通道渲染）。
- **资产线**：资产表与编号规则（按型号流水）；确认落位后生成资产；Excel 导出（含 U 高）；资产列表查询。
- **运维线**：夜莺连接器（Token 配置 + 告警/仪表盘摘要 + 跳转）；TACACS 日志采集器与解析（auth/authz/acct、风险分级）+ 事件列表。
- **验收**：四条线各自可演示端到端最小链路。

### M2 完善与联动（第 5–8 周）
- BOM：LLM 兜底解析 + 追问闭环 + 修订前后对比 + 版本 diff；设备清单派生 + 设备角色映射维护；更多外部 BOM 样例验证。
- 落位：多方案复制/对比；自定义机柜/设备；Excel 双向完善（改名、机柜编号/数量、Data Hall）；B300 适配器修复重开；拖拽/推荐态交互修复。
- 资产：Excel 导出→填写→导入回传；变更历史；页面编辑；盘点基础；落位新版本同步 diff。
- 运维：TACACS 账号列表/高危日志筛选/原始日志受控查看；TACACS 与资产绑定；监控关联到资产详情；页面跳转完善。
- **验收**：用户可在系统内完成 “上传 BOM → 确认 → 落位 → 确认 → 生成资产 → 回填 SN → 查看运维状态” 全链路。

### M3 上线加固（第 8–10 周）
- 权限细粒度、审计、备份/恢复演练、性能与分页、错误处理。
- 回归测试：现有 BOM/Rack 测试 + 新增后端 API 测试 + 浏览器 E2E；修复现有失败的 `layout.test.js`、`b300-layout-planning.test.js` 与文档漂移。
- 部署文档、运维手册、版本一致性校验；用户培训/验收。

**并行工作流建议**
- 工作流 A：平台底座/认证/部署（M0 起持续）。
- 工作流 B：BOM 线（M1 起）。
- 工作流 C：落位线（M1 起）。
- 工作流 D：资产线（依赖落位确认模型，M1 起可先建资产模型）。
- 工作流 E：运维线（M1 起，独立于 BOM/落位）。

---

## 10. 测试与验收策略

| 级别 | 内容 |
|---|---|
| 现有回归 | 保留 `tests/` 下全部 Node/Python 测试；修复当前失败的 `tests/layout.test.js`、`tests/b300-layout-planning.test.js`；修复文档数字漂移 |
| 后端单测 | 编号规则、版本状态机、解析器、Excel 导入校验、RBAC、TACACS 解析、Nightingale 适配器（mock） |
| 集成测试 | 上传样例 BOM → 解析 → 确认 → 落位 → 确认 → 生成资产 → 导出回传 → 变更历史 |
| 浏览器 E2E | 登录、五工作区导航、上传/下载、资产导入、运维页面跳转与权限 |
| 安全 | 密码哈希、Session/CSRF、越权测试、上传文件类型/大小限制、CSV/Excel 注入、日志脱敏、Token 不泄漏 |
| 部署验收 | 10.22.10.27 Docker Compose 启停、备份恢复、`/api/version` 一致性 |

---

## 11. 风险与待确认事项

| # | 事项 | 影响 | 状态/结论（2026-12-18 确认） |
|---|---|---|---|
| 1 | 大模型提供方与 API 接入 | BOM 解析与追问 | **已确认**：使用现有本地端点 `https://token.aolani.com/v1`（OpenAI 兼容）；Key 仅服务器环境变量配置 |
| 2 | 夜莺 API Token/服务账号/API 版本 | 监控接入 | **延后**：先保留连接器配置与跳转入口；Token 后续接入 |
| 3 | TACACS 日志目录权限；`tac_plus-ng` 账号配置读取方式 | TACACS 接入 | **已授权**：可直接调整权限；日志路径 `/var/log/tac_plus-ng`（root:root 750），配置 `/usr/local/etc/tac_plus-ng.cfg` |
| 4 | 资产编号格式 | 资产编号 | **已确认**：`{MODEL_KEY}-{SEQ:4}`，按型号独立流水；型号字典后续维护 |
| 5 | 资产参考模板/表格未提供 | 资产字段对齐 | 待后续提供样例；当前按 §6.3.2 字段实现 |
| 6 | 服务器部署端口/域名 | 上线 | **已确认**：占 `18080` 端口，内网直接访问；后续可加域名/HTTPS |
| 7 | 现有 80/443 被 Envoy/Kind 占用，K8s 当前用户不可用 | 部署 | 采用 Docker Compose（服务器 Docker 可拉镜像、Compose v5.3.1 已验证） |
| 8 | 自定义机柜/设备目录（U 高/功率/宽深）来源 | 通用落位/资产 U 高 | 先内置 GB300/SN5610/SN4700/SN2201 等目录，支持后台维护 |
| 9 | 数据保留与账号合规（TACACS 日志保留期、个人信息） | 运维接入 | 沿用文档建议 180 天可配置；不对现有日志做删除 |
| 10 | 当前 BOM 引擎/测试与文档不一致（旧测试失败、陈旧数字） | 质量 | M3 统一清理；不影响新后端设计 |

---

## 12. 参考资料与已探测环境

### 12.1 BOM 参考样例（`/Users/luyan/Desktop/02ALN/Project/aicpquata/`）
- `bom/56Gb200改AICP.xlsx`：`Cat1/Cat2/OPN/MLNX OPN/数量/Description/Type/Comment`，顶部含 `COMPUTE POD` 输入行。
- `bom/NCP_144_GB300_Aolani_MY v1.5.xlsx`：多个 sheet（`16 Rack GB300`、`144 Racks GB300 BOM - IB XDR`），前 5 行元信息，BOM 块含 `Compute Node`、`Converged Eth Network`、`OOB (Core POD)` 等 section。
- `bom/YCO_Aolani -144Rack-BomList-v0.4.xlsx`：单 sheet 同结构。
- `bom/DAYONE 2XGB300 BOMLIST-20260817 v0.4.xlsx`：多业务 sheet（BOM、Servers、Firewall、SW-TO-Firewall、ISP），列结构各不相同。
- `32&140GB300&56GB200_需采购的BomList1130.xlsx`：多 sheet、多项目合并 BOM、带功率列（单机功率/总功率）与汇总 sheet。
- 相关定价与备件：`Aolani_网络物料_独有单价表_20261127.xlsx`（已导入 `js/pricing-data.js`）。

### 12.2 已探测环境
- 应用服务器：`10.22.10.27`（`prod-server-1027`），Ubuntu 24.04.2，4 CPU?（以实际为准），RAM 251 GB，磁盘可用 148 GB；Docker/containerd/Node/Python3 已装；监听 22/80/443/34555/53/49/9100；`/opt/nv-config-manager` 存在。
- 监控：`http://10.22.10.29:30017`（Nightingale 夜莺），`/api/n9e/busi-groups` 返回 401（需 Token）。
- TACACS+：`10.22.10.27:49`（`tac_plus-ng`）。
- 凭据不写入本文档与代码库；部署时由管理员在服务器 `.env` 或密钥管理中配置。

### 12.3 现有相关文档
- `README.md`：现有 BOM Studio / Rack 布局 / 资产导出功能与测试基线。
- `docs/tacacs-operations-integration-plan.md`：TACACS+ 集成详细规划（后端、数据模型、安全、部署）。
- `docs/hot-aisle-planning.md`、`docs/gb300-recommendation-workflow.md`、`docs/data-hall/schema.json`：落位与 Data Hall 规范。
- `docs/planning/README.md`：规划文档索引。

---

## 13. 下一步（评审后立即执行）
1. 评审本规划，确认 §11 待确认项（优先：LLM 端点、夜莺 Token、TACACS 日志权限、部署端口/域名、资产编号规则）。
2. 建立 Git 基线与 `server/` 后端骨架，部署 M0 到 `10.22.10.27`（新端口）。
3. 按 M1 四条线并行启动，第一周交付可演示的垂直切片。
