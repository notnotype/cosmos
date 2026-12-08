# SecretStore 静态加密加固（v1）

- 状态：accepted
- 日期：2026-12-08
- 决策者：维护者 Otirik
- 稳定决定：[ADR-0036](../adr/0036-secret-store-encryption-v1.md)
- 部分取代：[ADR-0017](../adr/0017-connection-secret-state-v1.md)（决定 2）、[ADR-0024](../adr/0024-trigger-forms-v1.md)（决定 3）

## 问题、目标与非目标

`FileSecretStore` 先前以 UTF-8 明文将 `ModelProvider` API Key、普通连接凭证与 Webhook 入口凭证写入 `<COSMOS_DATA_ROOT>/secrets/`（仅在 POSIX 下设 `mode: 0o600`，Windows 下不生效）。ADR-0017 决定 2 与 ADR-0024 决定 3 在冻结明文基线时明确约定：将明文-at-rest 升级为静态加密必须通过独立 Proposal 与新 ADR 收口。

本提案的目标是在不改动业务表结构与公开契约的前提下，将 `FileSecretStore` 落盘格式升级为认证加密（AES-256-GCM）：

- 支持环境变量内联主密钥（`COSMOS_SECRET_MASTER_KEY`）、环境变量/配置显式密钥文件路径（`COSMOS_SECRET_MASTER_KEY_FILE`）以及面向本机零配置体验的自动生成本地主密钥文件（`<COSMOS_DATA_ROOT>/secret-master.key`）。
- 读取兼容历史无信封前缀明文文件，写入即写出 `v1` 密文信封（惰性升级）。
- 主密钥校验、信封解析与认证解密全程严格 fail-closed，且 Webhook 校验在解密/密钥异常时返回与不存在一致的 404，防止入口枚举。
- 在独立隔离工作树 `.worktree/secret-store-encryption`（分支 `feat/secret-store-encryption`）中一步到位交付 Proposal、ADR-0036、实现、测试与规格同步。

明确的非目标：

- 不改动 `SecretStorePort`（`put` / `read` / `delete`）签名、Prisma Schema（零数据库迁移）、HTTP 路由、前端界面与 `resolveSecretPath` 的 ref 文件名映射规则（包括 Windows 下的 `secret:...` NTFS ADS 既有路径映射）。
- 不接入 OS 原生凭据库（macOS Keychain / Windows Credential Manager / Linux Secret Service）。
- 不提供离线批量重加密 CLI 或主密钥轮换 CLI（v1 仅在信封中预留 `keyId` 字段以备后续扩展）。
- 不新建 `.agents/tasks/45-*` 目录。

## 当前行为与证据

- [`apps/backend/src/shared/storage/secret-store.ts`](../../apps/backend/src/shared/storage/secret-store.ts)：`FileSecretStore` 直接对 `resolveSecretPath` 返回的路径执行 `writeFile(path, value, { mode: 0o600 })` 与 `readFile(path, "utf8")`；除路径空串与逃逸检查外，无加解密、无信封版本、无主密钥校验。
- [`apps/backend/src/shared/storage/storage-runtime.ts`](../../apps/backend/src/shared/storage/storage-runtime.ts)：`BackendStorageRuntime` 构造 `new FileSecretStore({ root: this.roots.secretRoot })`，未注入 `logger`，`initialize()` 也未在建连前执行密钥配置校验。
- [`apps/backend/src/shared/storage/storage-root.ts`](../../apps/backend/src/shared/storage/storage-root.ts)：`resolveStorageRoots` 将 `secretRoot` 置于 `<dataRoot>/secrets`。
- [`apps/backend/src/modules/system/adapters/system-backup-adapter.ts`](../../apps/backend/src/modules/system/adapters/system-backup-adapter.ts)：`getStorageStats` 递归统计 `secretRoot` 字节数；`createBackup` 仅通过 `VACUUM INTO` 备份 SQLite，不包含 `secrets/` 与主密钥文件。
- [`apps/backend/src/modules/sources/adapters/webhook-entries-adapter.ts`](../../apps/backend/src/modules/sources/adapters/webhook-entries-adapter.ts)：`verifyCollectionPlanWebhookCredential` 直接调用 `await this.secrets.read(secretRef)` 而未捕获异常；一旦 `read` 抛出解密或密钥错误，[`hook.controller.ts`](../../apps/backend/src/modules/sources/controller/hook.controller.ts) 会向上返回 500，从而与「入口不存在/凭证不对返回 404」产生可枚举差异。
- [`scripts/acceptance/story-agent-runner.test.ts`](../../scripts/acceptance/story-agent-runner.test.ts) 与 [`scripts/acceptance/story-body-runner.test.ts`](../../scripts/acceptance/story-body-runner.test.ts)：多处断言清理后 `readdir(data/secrets)` 必须为空数组 `[]`；因此默认本地主密钥文件不可放入 `secrets/` 目录内。
- [`apps/backend/test/modules/provider/model-provider-storage-integration.test.ts`](../../apps/backend/test/modules/provider/model-provider-storage-integration.test.ts)：将 `secret-store.ts` 单独复制为 `file-secrets.ts` 进行严格模式 TypeScript 隔离编译，且仅重写 `./secret-store.port.js` 导入；因此 `secret-store.ts` 必须保持单文件自包含，只允许导入 Node 内置模块及 `./secret-store.port.js` 类型。

## 已接受方案与冻结合同

### 1. 密文信封格式与认证加密

- 算法：AES-256-GCM（96 位随机 IV = 12 字节，128 位认证 Tag = 16 字节）。
- 落盘格式（单行纯 ASCII，无尾换行）：
  `cosmos-secret:v1:<keyId>:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>`
- 常量：
  - `SECRET_ENVELOPE_PREFIX = "cosmos-secret:"`
  - `SECRET_ENVELOPE_VERSION = "v1"`
  - `DEFAULT_MASTER_KEY_FILENAME = "secret-master.key"`
  - `ENV_SECRET_MASTER_KEY = "COSMOS_SECRET_MASTER_KEY"`
  - `ENV_SECRET_MASTER_KEY_FILE = "COSMOS_SECRET_MASTER_KEY_FILE"`
- 附加认证数据（AAD）：`Buffer.from(\`cosmos-secret:v1:${keyId}:${secretRef}\`, "utf8")`，将密文严格绑定到信封版本、`keyId` 与具体 `secretRef`，防止跨 ref 调包密文文件。
- `keyId` 派生：`"k" + sha256("cosmos-secret-key-id:v1:" || keyBytes).hex.slice(0, 12)`，匹配 `/^k[0-9a-f]{12}$/`，作为不可逆非秘密指纹用于密钥匹配与安全日志。
- 空明文 `""` 允许加密：`ciphertext_b64url` 允许为空串；其余段必须满足规范 `base64url` 与固定字节长度校验。

### 2. 主密钥编码、来源优先级与原子创建

- **严格 32 字节（256 位）编码**：禁止对弱口令做任意哈希降级接受。支持 `Uint8Array`（`byteLength === 32`）以及去首尾空白后的：
  1. 64 位 hex（`/^[0-9a-fA-F]{64}$/`）；
  2. 43 位规范无填充 `base64url`（解码为 32 字节且回编码一致）；
  3. 43–44 位标准 `base64`（可选尾 `=`，解码为 32 字节且回编码一致）。
- **四级来源优先级与互斥规则**（环境变量仅空白或空串视为未设置）：
  1. `config.masterKey`（`source = "explicit"`）
  2. `config.masterKeyFile`（`source = "explicit_file"`；必须已存在，缺失不自动生成）
  3. `env.COSMOS_SECRET_MASTER_KEY` / `env.COSMOS_SECRET_MASTER_KEY_FILE`：两者同时非空直接抛 `secret_master_key_conflict`；前者为 `env`，后者为 `explicit_file`（缺失不自动生成）
  4. 默认本地密钥文件 `join(dirname(resolve(config.root)), "secret-master.key")`（`source = "local_file"`，即 `<COSMOS_DATA_ROOT>/secret-master.key`）
- **跨进程并发安全创建（仅 `local_file` 在写入路径按需触发）**：
  - `read()` 遇到 `v1` 密文且本地密钥文件不存在时，**绝不**自动创建新密钥覆写，直接抛 `secret_master_key_missing`。
  - `put()` 遇到 `local_file` 不存在时：写入同目录临时文件 `.secret-master-tmp-<pid>-<uuid>`（`mode: 0o600`），优先用 `fs.promises.link` 原子独占发布至 `secret-master.key`；若文件系统不支持硬链接（`EPERM`/`EXDEV`/`ENOTSUP`/`ENOSYS`/`EACCES`），回退 `writeFile(..., { flag: "wx", mode: 0o600 })` 并对 `EEXIST` 的 0 字节竞争窗口做短重试（最多 5 次、每次 10 ms）；已存在损坏文件时直接抛 `secret_master_key_invalid`，绝不覆盖。仅赢得创建的一方记录 `secret_store.master_key.generated`（`{ source: "local_file", keyId }`）。

### 3. 惰性升级、启动预检与 Windows 写入回退

- **读取兼容性**：若文件内容不以 `cosmos-secret:v` 开头，当 `allowLegacyPlaintext !== false`（默认 `true`）时按旧明文直接返回，且不触发创建 `secret-master.key`；若已配置非法 `masterKey`/双变量冲突，则在 `read()` 入口同步拦截，不静默放过。当 `allowLegacyPlaintext === false` 时拒读旧明文（`secret_plaintext_disallowed`）。后续任意 `put()` 覆盖即写为 `v1` 密文。
- **启动期预检**：`BackendStorageRuntime.initialize()` 在 `prisma.$connect()` 之前对 `FileSecretStore` 调用 `verifyConfiguration()`：校验主密钥配置合法性、显式文件存在性或已存在本地密钥文件完整性；若本地密钥文件尚未生成则不主动创建（`keyId: null`），避免仅启动无写入场景留下冗余密钥。
- **密文原子写与 Windows NTFS ADS 回退**：常规 `put()` 先写同目录 `.secret-tmp-<pid>-<uuid>` 再 `rename` 覆盖目标；当 `process.platform === "win32"` 且目标文件名含 `:`（NTFS Alternate Data Stream 不支持 `rename`）时回退直接 `writeFile(targetPath, envelope, { mode: 0o600 })`。
- **`delete(secretRef)` 独立性**：直接 `unlink`，不依赖主密钥存在与否，确保删除/清理在密钥缺失或轮换错误时仍可完成。

### 4. Fail-closed 错误码与 Webhook 防枚举

| 错误码 | 触发场景 |
| --- | --- |
| `secret_ref_invalid` | `secretRef` 为空、含 `\0` 或逃逸 `secretRoot` |
| `secret_master_key_conflict` | `COSMOS_SECRET_MASTER_KEY` 与 `COSMOS_SECRET_MASTER_KEY_FILE` 同时非空 |
| `secret_master_key_invalid` | 主密钥解码非 32 字节、格式错误或本地密钥文件损坏 |
| `secret_master_key_missing` | 显式密钥文件缺失，或解密 `v1` 密文时本地密钥文件缺失 |
| `secret_envelope_unsupported` | 信封版本不是 `v1`（如 `cosmos-secret:v2:...`） |
| `secret_envelope_invalid` | `v1` 信封段数、正则、IV/Tag 字节长度或规范 base64url 非法 |
| `secret_key_mismatch` | 当前主密钥 `keyId` 与密文信封 `keyId` 不一致 |
| `secret_decrypt_failed` | GCM 认证校验失败（篡改、跨 ref 调包 AAD 不匹配）或解密后非合法 UTF-8 |
| `secret_plaintext_disallowed` | `allowLegacyPlaintext: false` 时读取未加密旧文件 |

所有 `SecretStoreError.message` 与日志事件严禁包含凭证明文、主密钥原值、IV/Tag 或密文片段。`PrismaWebhookEntriesAdapter.verifyCollectionPlanWebhookCredential` 捕获 `secrets.read` 异常，记录告警 `collection_plan.webhook.secret_read_failed`（仅含 `{ secretRef, errorCode }`）并返回 `false`，由 `hook.controller.ts` 统一返回 404 `not_found`。

## 选项与取舍

| 选项 | 对比方 | 决定与理由 |
| --- | --- | --- |
| 存储后端 | OS 凭据库 vs AES-256-GCM 文件 | 采用 AES-256-GCM 文件。三平台 OS 凭据库无法随 Docker/无头服务器通用，也不易与 API/Worker 双进程共享；`FileSecretStore` 保持零迁移且跨平台一致。 |
| 默认密钥位置 | `secrets/` 内 vs `<dataRoot>/secret-master.key` | 采用 `<dataRoot>/secret-master.key`。既使 `dataRoot` 下零配置即用，又不污染 `secrets/`（保持 `storage-stats` 口径与既有 `readdir(secrets) === []` 验收断言）。 |
| 主密钥接收方式 | 任意口令经 KDF 派生 vs 严格 32 字节 | 采用严格 32 字节（64 hex / base64 / base64url）。避免弱口令静默降低安全性，同时消除跨进程加盐协调复杂度。 |
| 历史明文升级 | 启动期全量重加密 vs 惰性升级 | 采用惰性升级（读兼容旧明文，写即加密）。无需解析所有业务表枚举存量 ref，不改动启动路径 DB 访问，也不破坏隔离单文件测试约束。 |

## 数据、接口、安全、迁移、发布与回滚影响

- **数据与接口**：无 Prisma Schema 变更，无 SQL 迁移；`SecretStorePort` 与公开 HTTP DTO 不变；`.env.example` 与 `docker/compose.yml`（`api` 与 `worker` 服务）新增透传 `COSMOS_SECRET_MASTER_KEY` 与 `COSMOS_SECRET_MASTER_KEY_FILE`。
- **诚实威胁模型边界**：默认自动生成的 `<dataRoot>/secret-master.key` 仅防护单独拷贝或意外泄露 `secrets/` 目录的场景；若攻击者已能读取整个 `.cosmos/` 数据目录或以同宿主进程权限运行，仍可同时获取 `secret-master.key` 与密文。高安全部署必须通过环境变量 `COSMOS_SECRET_MASTER_KEY` 或目录外只读 `COSMOS_SECRET_MASTER_KEY_FILE` 注入主密钥。
- **双进程与 Docker**：API 与 Worker 必须共享同一主密钥（均为空时共用挂载卷内 `<dataRoot>/secret-master.key`，或同时注入相同的环境/密钥文件）。
- **备份边界**：`POST /backups` 仅备份 SQLite，不含 `secrets/` 与主密钥；迁移整套数据目录时若使用环境变量密钥，需由部署者自行保留主密钥，丢失将导致已有密文不可解密。
- **回滚警告**：旧版 `FileSecretStore` 将 `v1` 信封视为普通字符读取，**无法解密**新版写出的密文（导致模型/Webhook 认证失败）；若回滚代码，需保留新版本解密能力或重新写入对应凭证。

## 对 requirements / architecture / ADR / spec 的预期改动

- [`docs/adr/0036-secret-store-encryption-v1.md`](../adr/0036-secret-store-encryption-v1.md)：沉淀长期静态加密与密钥来源决策；在 [ADR-0017](../adr/0017-connection-secret-state-v1.md) 与 [ADR-0024](../adr/0024-trigger-forms-v1.md) 顶部追加部分取代注记。
- [`docs/spec/interfaces/0006-webhook-entry-http.md`](../spec/interfaces/0006-webhook-entry-http.md)、[`docs/spec/storage/0001-prisma-repository.md`](../spec/storage/0001-prisma-repository.md)（含 `part-03-persistence.md`）与 [`docs/spec/application/0011-pi-ai-adapter.md`](../spec/application/0011-pi-ai-adapter.md)：同步 ADR-0036 静态加密边界与异常行为。
- 全部验证通过后同步 [`docs/status/README.md`](../status/README.md)；不改写 [`0002-product-requirements.md`](../requirements/0002-product-requirements.md) 与 [`0001-cosmos-foundation.md`](../architecture/0001-cosmos-foundation.md) 既有基线原则（OPS-005/OPS-007 语义延续）。

## 决策记录

- **2026-12-08**：维护者 Otirik 确认按推荐默认值一步到位交付（Proposal `accepted` + ADR-0036 + 加密实现 + 测试 + Spec/Status 同步），在独立工作树 `.worktree/secret-store-encryption`（`feat/secret-store-encryption`）实施，历史明文采用惰性升级，不附带离线批量重加密或密钥轮换 CLI。
