# ADR-0036：SecretStore 静态加密加固 v1

- 状态：accepted
- 日期：2026-12-08
- 决策者：维护者 Otirik
- 关联提案：[`secret-store-encryption-v1`](../proposals/secret-store-encryption-v1.md)
- 部分取代：[`ADR-0017`](0017-connection-secret-state-v1.md)（决定 2 的明文-at-rest 边界）、[`ADR-0024`](0024-trigger-forms-v1.md)（决定 3 沿用的明文-at-rest 边界）
- 关联文档：[`0019`](0019-ops-storage-v1.md)（备份不含 Secret）、[`0035`](0035-repo-layout-and-modular-boundaries.md)（双进程与共享存储边界）、[`0002-product-requirements.md`](../requirements/0002-product-requirements.md)（OPS-005/007/009）

## Context

`FileSecretStore` 先前在 `<COSMOS_DATA_ROOT>/secrets/` 下以 UTF-8 明文保存 `ModelProvider` API Key 与 Webhook 入口凭证，仅依赖 POSIX `mode: 0o600`（在 Windows 上无效）。随着 Webhook 入口（ADR-0024）与多模型配置落地，单独备份、同步或泄露 `secrets/` 目录的风险不可接受，且 ADR-0017 与 ADR-0024 均已约定引入静态加密须由新 ADR 收口。同时，Docker 与本机开发要求 API 与 Worker 双进程无缝共享同一密钥配置，并兼容已存在的明文凭证文件与既有的 `secrets/` 空目录清理契约。

## Decision

### 1. 认证加密信封格式（AES-256-GCM v1）

- `FileSecretStore.put(secretRef, value)` 写入单行纯 ASCII 信封（无尾换行）：
  `cosmos-secret:v1:<keyId>:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>`
- 使用 AES-256-GCM、12 字节随机 IV 与 16 字节 Auth Tag；AAD 固定为 UTF-8 编码的 `cosmos-secret:v1:<keyId>:<secretRef>`，防止跨 `secretRef` 替换密文文件。
- `keyId` 为 `"k" + sha256("cosmos-secret-key-id:v1:" || keyBytes).hex.slice(0, 12)`，用于快速识别密钥归属与脱敏排障日志。
- `apps/backend/src/shared/storage/secret-store.ts` 保持单文件自包含（仅依赖 Node 内置模块与 `./secret-store.port.js` 类型），不引入工作区包导入。

### 2. 主密钥编码、四级来源优先级与互斥

- 主密钥必须严格解码为 32 字节（64 hex、43 位规范 `base64url` 或标准 `base64`），禁止对任意口令做哈希降级接受。
- 环境变量空串或纯空白视为未设置；来源按固定优先级解析：
  1. 构造参数 `masterKey`（`explicit`）
  2. 构造参数 `masterKeyFile`（`explicit_file`，缺失不自动创建）
  3. 环境变量 `COSMOS_SECRET_MASTER_KEY`（`env`）或 `COSMOS_SECRET_MASTER_KEY_FILE`（`explicit_file`）；两者同时非空时拒绝配置（`secret_master_key_conflict`）
  4. 默认本地密钥文件 `<COSMOS_DATA_ROOT>/secret-master.key`（`local_file`，位于 `secretRoot` 之外）
- 默认本地密钥文件置于 `<COSMOS_DATA_ROOT>/secret-master.key` 而非 `secrets/` 内，避免污染 `secretBytes` 统计及既有清理后 `secrets/` 为空的验收断言。仅当首次 `put()` 发现本地密钥文件不存在时，使用临时文件 + 硬链接原子发布（不支持硬链接时回退 `wx` 独占写）生成 32 字节密钥；读取不存在的本地密钥或发现文件损坏时绝不覆盖或新建。

### 3. 惰性旧明文兼容与严格 Fail-closed 边界

- `read()` 默认允许透明读取不以 `cosmos-secret:v` 开头的历史明文（可通过 `allowLegacyPlaintext: false` 关闭），且读取旧明文不触发生成 `secret-master.key`；任意 `put()` 覆盖即升级为 `v1` 密文。
- `BackendStorageRuntime.initialize()` 在数据库 `$connect()` 前调用 `verifyConfiguration()`，在主密钥冲突、格式非法、显式文件缺失或已有本地密钥损坏时启动即退出。
- `read()` 在配置非法/冲突、密钥缺失、`keyId` 不匹配、信封损坏/版本不支持或 GCM 校验失败时一律抛出 `SecretStoreError`，禁止静默回退明文；错误信息与日志禁止包含明文、密文片段、IV/Tag 或主密钥原值。
- `delete()` 不依赖主密钥存在，避免因密钥缺失阻断清理或删除 Provider。
- Webhook 凭证校验捕获 `SecretStoreError` 并记录脱敏告警 `collection_plan.webhook.secret_read_failed` 后返回 `false`，由 HTTP 入口统一返回 `404 not_found` 以防止入口枚举。

### 4. Windows 权限与路径映射边界

- 不改变 `resolveSecretPath` 的 ref 映射规则。在 Windows NTFS 上，当 `secretRef` 含 `:`（如 `secret:conn-1`）映射为 NTFS Alternate Data Stream 时，`rename` 不受支持，密文写入回退直接 `writeFile(targetPath, envelope, { mode: 0o600 })`；POSIX 文件系统继续使用同目录临时文件 + `rename` 原子替换。
- Windows 下 `mode: 0o600` 仍不生效；且默认 `local_file` 方案与密文同属 `<COSMOS_DATA_ROOT>`，仅防御单独拷贝 `secrets/` 目录的泄露，不替代目录外密钥或操作系统隔离。

## Consequences

### 正面影响

- `secrets/` 落盘密文受 AES-256-GCM 机密性与完整性保护，满足零数据库迁移与 API/Worker 双进程共享；同时保留对已有本地明文配置的零停机平滑读取。
- 配置错误与密钥不匹配在启动期和读取期确定性 fail-closed，Webhook 入口保持不可枚举契约。

### 代价与约束

- 环境变量/独立文件主密钥由部署者自行保管；`POST /backups`（[ADR-0019](0019-ops-storage-v1.md)）仍仅备份 SQLite，不备份 `secrets/` 或主密钥。
- 一旦写入 `v1` 密文，回滚至无解密能力的旧版本代码将无法使用已加密凭证。
- Windows 下 NTFS ADS 写路径放弃了同目录 `rename` 原子替换，存在极窄窗口的覆写竞争。

## Revisit Gate

满足以下任一条件时应重新评估本 ADR：

1. 引入多用户隔离、远程 Worker 或需要将密钥托管至 OS 原生凭据库 / KMS。
2. 需要提供主密钥在线轮换 CLI 或数据库驱动的存量明文/旧 `keyId` 批量重加密工具。
3. 需要消除 Windows 下 `secretRef` 含 `:` 触发 NTFS ADS 的历史路径映射，迁移至安全编码文件名。

## 已同步规格

- [`docs/spec/interfaces/0006-webhook-entry-http.md`](../spec/interfaces/0006-webhook-entry-http.md)
- [`docs/spec/storage/0001-prisma-repository.md`](../spec/storage/0001-prisma-repository.md)
- [`docs/spec/application/0011-pi-ai-adapter.md`](../spec/application/0011-pi-ai-adapter.md)
