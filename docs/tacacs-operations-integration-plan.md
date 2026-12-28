# TACACS+ 运维安全集成与部署方案

日期：2026-12-08  
状态：设计待确认；尚未修改业务代码或生产部署。

## 1. 目标与边界

将现有 NetworkFamily 静态 Web 项目扩展为 TACACS+ 运维安全工作区，提供：

- 账号、设备范围、角色、权限和认证来源的统一视图。
- 必要时的凭据安全保管与受控查看，而非公开明文密码表。
- 认证失败、授权拒绝和高危命令的集中查询与审计。
- 与现有 TACACS+ 服务 `10.22.10.27:49` 的日志和账号元数据集成，不在本项目中重新实现 TACACS+ 协议服务。
- 将完整 Web 项目部署到现有服务器，同时保证可验证的代码版本一致性。

不覆盖现有 `nv-config-manager` UI、Gateway、数据库和认证配置。生产发布采用新命名空间、镜像和 hostname，先灰度后切换。

## 2. 已核实的现状

### 2.1 本地项目

- 唯一正式页面入口为 `index.html`，采用原生 HTML/CSS/JavaScript 和全局 IIFE 模块，无前端构建框架。
- 顶部工作区由 `js/workspace-navigation.js` 显式注册；新增工作区需要同步修改入口、导航注册和容器结构。
- 当前没有业务后端、数据库、登录、会话或 RBAC。
- BOM/Rack/Data Hall 持久化主要依赖浏览器 `localStorage`；它不能作为集中凭据库或审计数据库。
- 测试以 Node 原生断言、Python Playwright、axe 和安全回归测试为主；新增导航后需要更新现有导航数量断言。

### 2.2 服务器

- Ubuntu 24.04，已有 TACACS+ `tac_plus-ng` 监听 TCP/49。
- Docker 中存在单节点 Kind/Kubernetes：`nv-config-manager-control-plane`，版本 v1.32.2。
- 宿主 80/443 已映射到 Kind 的 Envoy Gateway，不能再由迁移应用直接占用。
- 当前生产 UI：Deployment `nv-config-manager-ui`，容器端口 3000，入口 hostname `config-manager.local`。
- 当前 UI 镜像标签为 `sha-39ce1323a43c`；它与本地文件的关系尚未得到代码版本证明，因此禁止直接覆盖。
- 现有 Gateway API 服务使用 `nv-config-manager-gateway` 和 HTTPRoute，并已有 cert-manager。

### 2.3 代码版本

本地项目当前不是 Git 仓库。单次 rsync/scp 复制只能搬运文件，不能持续证明本地与服务器一致，也不能提供可靠回滚。必须先建立可复现的版本基线。

## 3. 总体架构

```text
Browser
  │ HTTPS + Secure HttpOnly Session
  ▼
现有 Envoy Gateway ── 新增独立 HTTPRoute，不改现有 UI
  │
  ▼
NetworkFamily Web（静态页面 + 同源 FastAPI）
  ├── PostgreSQL：账号元数据、集中日志、应用用户、会话和审计
  ├── Credential Vault：AES-256-GCM 加密的可选凭据记录
  └── 管理 API：RBAC、二次验证、分页、脱敏和审计
                              ▲
                              │ HTTPS 批量摄入、签名/令牌、幂等游标
                              ▼
                 journal/filelog collector（宿主机 systemd）
                              │只读
                              ▼
              /var/log/tac_plus-ng/{authentication,authorization,accounting}.log
```

后端建议采用 Python FastAPI，与项目现有 Python 测试/工具栈保持一致。开发和生产均用容器及 PostgreSQL；依赖版本锁定，数据库通过迁移管理。生产采用独立 CNPG/PostgreSQL 实例或数据库，不复用现有业务 Schema。

## 4. 前端工作区设计

保留当前 IIFE 和视觉风格，新增一个 `TACACS+` 工作区，内含两个页签：

1. **账号与访问策略**
   - 展示账号、作用设备、角色、privilege、认证来源、状态、最近认证结果。
   - 默认仅显示 `credentialConfigured=true/false`，密码输入框不保存到 localStorage。
   - 管理员查看凭据时调用单独的二次验证接口，短时展示且禁止缓存；普通审计角色无此按钮。
2. **高危操作日志**
   - 时间、账号、设备、客户端地址、风险级别、结果、命令关键词过滤。
   - 服务端分页和排序；支持命令详情及原始日志受控查看。
   - 明确区分 `permit` 与 `deny`，高危成功操作同样纳入审计。
   - 生产/仿真事件分开展示，测试事件不得污染真实运营统计。

初步文件边界：

- 修改 `index.html`：入口、工作区容器、脚本与样式顺序。
- 修改 `js/workspace-navigation.js`：注册独立工作区，不触发 BOM 引擎重算。
- 新增 `js/tacacs-api.js`、`js/tacacs-accounts.js`、`js/tacacs-audit.js` 和 `operations.css`。
- 后端放入独立 `server/`，不把密钥处理混入现有 BOM 模块。

## 5. 账号与凭据安全

### 5.1 TACACS+ 与 Web 的职责

TACACS+ 继续负责真实网络设备认证/授权。Web 提供元数据、审计和可选的受控凭据保险库，不把前端当作另一个权限执行点。

服务器里的 SHA-512 crypt 哈希无法还原密码。现有明文密码若要进入保险库，只能通过一次性、受控的秘密导入完成；不得写入 Git、脚本、HTML、日志或测试夹具。第一阶段不自动下发 `tac_plus-ng` 配置变更，避免“页面修改成功但服务器未生效”的双源漂移。

### 5.2 凭据访问规则

- 列表、导出和错误响应从不返回密码、共享密钥、数据库连接串或加密主密钥。
- 需要保管的密码使用 AES-256-GCM 加密，记录密钥版本；主密钥放在 Kubernetes Secret/外部密钥管理，不放数据库或代码库。
- 查看凭据采用 `POST /api/v1/accounts/{id}/credential:reveal`，要求 `secrets-admin`、二次验证和访问理由，响应设置 `Cache-Control: no-store`。
- 每次创建、修改、轮换、查看均写独立安全审计。
- 共享 TACACS+ 密钥仅用于受控服务器操作，默认没有任何前端读取接口。
- Web 会话使用随机不透明令牌，保存其哈希；Cookie 设置 `Secure; HttpOnly; SameSite=Strict`，写操作启用 CSRF 防护。

建议角色：`auditor` 仅看账号元数据和日志，`operator` 可执行批准的运维操作，`secrets-admin` 才可查看/轮换凭据。每个后端 API 独立校验 RBAC，不能依赖隐藏导航。

## 6. 数据模型与风险分类

核心表：

- `devices`：设备名、管理 IP、TACACS+ 服务、允许来源、状态。
- `tacacs_accounts`：用户名、设备/范围、profile、privilege、认证来源、状态、credentials metadata。
- `audit_events`：事件时间（UTC）、接收时间、设备 IP、客户端地址、账号、NAS port、profile、类别、命令、结果、风险级别、raw line、生产/仿真标志和去重哈希。
- `secret_access_audits`：操作者、账号、动作、理由、来源 IP 和时间。
- `ingest_checkpoints`：日志源、inode/offset 或游标、错误重试及最后成功位置。

日志按 tab 边界优先解析，时间转换到 UTC；原始命令作为文本输出，禁止 HTML 执行和 CSV 公式注入。

建议风险规则：

| 等级 | 例子 |
|---|---|
| `critical` | `bash`/`do bash`、`sudo`、`docker`、账号/角色变更、AAA 变更、netadmin 删除/修改 |
| `critical` | `rollback`、`configure replace/revert`、配置覆盖、`write erase`、`reload` |
| `high` | 被允许执行的高危命令、权限提升、连续认证失败 |
| `warning` | 单次认证失败、普通授权拒绝、异常来源设备 |
| `info` | 普通 `show`、登录成功、常规只读操作 |

所有命令事件都保留结果；不能只采集 deny，否则无法发现已经成功的破坏操作。带 `password`、`secret`、`key` 等参数的命令需要在入库和展示两层脱敏。

已知 `hardening-test`、`explicit-netadmin-deny-check`、`authorization-test` 等来源标记为仿真。建议初始保留周期为 180 天并可配置，在正式确认前不删除任何现有日志。

## 7. 日志采集与可靠性

使用宿主 systemd 管理的独立采集器，而不是让 Web 容器直接读取 root 日志：

1. 通过专用 Unix 用户/组授予日志目录只读权限，不赋予采集器 TACACS+ 配置写权限或 Docker 权限。
2. 采集 authentication、authorization、accounting 三类日志，保留文件路径、inode、offset 和事件哈希。
3. 每批携带接入令牌和幂等 ID，通过 HTTPS 发送到新应用。
4. 仅在服务端事务提交成功后推进 checkpoint；断网或 5xx 时本地重试，重复数据由数据库唯一约束去重。
5. 正确处理 logrotate、截断、乱序时间、超长命令和采集器重启。
6. 暴露最后采集时间、积压量、解析失败率和摄入过期告警。

## 8. API 与安全测试

建议最小 API：

- `GET /api/v1/accounts`、敏感字段白名单序列化。
- 受控账号新增/轮换接口；第一阶段可只开放保险库登记而不直接改 TACACS+。
- `POST /api/v1/accounts/{id}/credential:reveal`。
- `GET /api/v1/audit-events`，强制服务端过滤、排序和分页。
- `POST /api/v1/ingest/batches`，独立 ingestion 权限与幂等键。
- `GET /healthz`、`/readyz` 和不含敏感信息的版本接口。

验收门槛：

- 后端 RBAC、越权、会话过期、CSRF、二次验证和密码响应泄漏测试。
- 日志解析 golden tests、轮转/重复/断点续传与脱敏测试。
- 真实 `bash <cr>`、`no aaa local-user netadmin <cr>` 和允许/拒绝双方向用例。
- 前端 XSS、CSV 注入、默认掩码、无 localStorage 秘密、键盘导航和 axe 测试。
- 普通 BOM/Rack 回归测试及更新后的导航断言。
- 所有测试使用虚构密码/密钥，不把生产凭据放入测试报告和截图。

## 9. 部署与代码一致性

### 9.1 Git 基线

1. 先梳理运行时所需文件并建立 `.gitignore`，排除 `node_modules/`、生成物、真实日志、凭据、临时目录和本地环境配置。
2. 本地建立 Git 基线，提交前扫描密码/密钥和历史临时文件。
3. 使用私有 Git 远端；部署只从明确 commit/tag 构建，不把服务器当双向编辑目录。
4. 构建镜像时同时记录 commit SHA 和 OCI image digest。

### 9.2 生产发布

- 新建独立 namespace、Deployment、Service、Secret、数据库与 NetworkPolicy。
- 镜像包含静态页面和后端，容器以非 root 用户和只读 rootfs 运行。
- 建议入口 `tacacs.config-manager.local`，复用现有 Gateway/cert-manager；跨 namespace 时配置相应 ReferenceGrant，HTTPS 未就绪前不开放公网 HTTP。
- 先用 staging hostname 验证，再发布生产；现有 `config-manager.local` 的 UI 路由保持不变。
- 数据库迁移采用可回滚的扩展式策略；发布前备份，失败时移除新路由或回退镜像，不影响原系统。
- 环境秘密、连接串、日志数据库和本地浏览器数据**不属于 Git 代码同步内容**。

### 9.3 一致性校验

每次部署在响应 `/api/version` 中提供 `commit`、镜像 digest 和构建时间，并在页面 footer 展示 commit。同步检查脚本比较：

```text
本地 HEAD == 部署来源 commit == K8s Deployment annotation == 运行中 /api/version.commit
```

任何一边不一致、存在未提交改动或镜像 digest 不同都判定失败。服务器 hotfix 也必须回流到 Git，禁止直接修改生产容器或双向 rsync。

现有 BOM/Rack/Data Hall 的浏览器 localStorage 与 hostname/origin 绑定，不随后端代码自动迁移；需要单独提供用户主动导出的迁移工具，不能宣称这些数据天然随代码同步。

## 10. 推荐实施顺序

1. **基线阶段**：确认现有生产 UI 与本项目的代码关系；建立 Git、忽略文件、依赖锁和可复现开发环境。
2. **本地垂直切片**：登录/RBAC、账号元数据、加密保险库、样本日志解析、高危规则、前端工作区和安全测试。
3. **服务器 staging**：独立 namespace/数据库/hostname、采集器只读接入、历史日志按生产/仿真分流入库及备份验证。
4. **生产灰度**：版本一致性门禁、真实设备授权日志核验、安全回归、回滚演练后再启用正式 hostname。
5. **后续可选能力**：经审批的 TACACS+ 密码轮换、多节点日志高可用、SSO/LDAP 对接和现有 BOM/Rack 数据迁移。
