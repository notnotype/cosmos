import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { SecretStorePort } from "./secret-store.port.js";

export const SECRET_ENVELOPE_PREFIX = "cosmos-secret:";
export const SECRET_ENVELOPE_VERSION = "v1";
export const DEFAULT_MASTER_KEY_FILENAME = "secret-master.key";
export const ENV_SECRET_MASTER_KEY = "COSMOS_SECRET_MASTER_KEY";
export const ENV_SECRET_MASTER_KEY_FILE = "COSMOS_SECRET_MASTER_KEY_FILE";

const ENVELOPE_VERSION_PREFIX = `${SECRET_ENVELOPE_PREFIX}v`;
const ENVELOPE_VERSION_PATTERN = /^cosmos-secret:v([1-9][0-9]*):/;
const KEY_ID_PATTERN = /^k[0-9a-f]{12}$/;
const HEX_32_BYTES_PATTERN = /^[0-9a-fA-F]{64}$/;
const BASE64URL_32_BYTES_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const BASE64_32_BYTES_PATTERN = /^[A-Za-z0-9+/]{43}=?$/;
const BASE64URL_IV_PATTERN = /^[A-Za-z0-9_-]{16}$/;
const BASE64URL_TAG_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const UTF8_STRICT_DECODER = new TextDecoder("utf-8", { fatal: true });
const LINK_UNSUPPORTED_CODES: Record<string, true> = {
    EPERM: true,
    EXDEV: true,
    ENOTSUP: true,
    ENOSYS: true,
    EACCES: true,
};
const MASTER_KEY_READ_RETRY_LIMIT = 5;
const MASTER_KEY_READ_RETRY_DELAY_MS = 10;

export type SecretMasterKeySource = "explicit" | "env" | "explicit_file" | "local_file";

export type SecretStoreErrorCode =
    | "secret_ref_invalid"
    | "secret_master_key_conflict"
    | "secret_master_key_invalid"
    | "secret_master_key_missing"
    | "secret_envelope_unsupported"
    | "secret_envelope_invalid"
    | "secret_key_mismatch"
    | "secret_decrypt_failed"
    | "secret_plaintext_disallowed";

export class SecretStoreError extends Error {
    readonly code: SecretStoreErrorCode;

    constructor(code: SecretStoreErrorCode, message: string) {
        super(message);
        this.name = "SecretStoreError";
        this.code = code;
    }
}

/** 结构兼容 `@cosmos/plugin-sdk` 的 `LoggerPort`，避免引入工作区包导入破坏隔离单文件编译测试。 */
export interface SecretStoreLogger {
    info(event: string, fields?: Record<string, unknown>): void;
    warn(event: string, fields?: Record<string, unknown>): void;
}

export interface FileSecretStoreConfig {
    root: string;
    /** 显式 32 字节原始密钥或合法编码串（优先于 env 与文件，不落盘）。 */
    masterKey?: Uint8Array | string;
    /** 显式主密钥文件路径（必须已存在且可读，缺失时 fail-closed 不自动生成）。 */
    masterKeyFile?: string;
    /** 未传 `masterKey`/`masterKeyFile` 时读取的环境变量表，默认 `process.env`。 */
    env?: Readonly<Record<string, string | undefined>>;
    /** 是否允许透明读取无 `cosmos-secret:v*:` 前缀的旧明文文件，默认 `true`。 */
    allowLegacyPlaintext?: boolean;
    /** 可选结构化日志器；仅记录非秘密元信息（`source`、`keyId`），严禁传密钥或明文。 */
    logger?: SecretStoreLogger;
}

export interface SecretStoreConfigurationSummary {
    source: SecretMasterKeySource;
    keyId: string | null;
    keyFilePath: string | null;
}

interface ResolvedMasterKey {
    bytes: Buffer;
    keyId: string;
}

type MasterKeyDescriptor =
    | { kind: "inline"; source: "explicit" | "env"; key: ResolvedMasterKey }
    | { kind: "file"; source: "explicit_file" | "local_file"; path: string; autoCreate: boolean };

interface ParsedEnvelopeV1 {
    keyId: string;
    iv: Buffer;
    tag: Buffer;
    ciphertext: Buffer;
}

function readNodeErrorCode(error: unknown): string | undefined {
    if (error instanceof Error && "code" in error && typeof error.code === "string") {
        return error.code;
    }
    return undefined;
}

function readTrimmedEnv(
    env: Readonly<Record<string, string | undefined>>,
    key: string,
): string | null {
    const raw = env[key];
    if (typeof raw !== "string") {
        return null;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function deriveKeyId(keyBytes: Buffer): string {
    const digest = createHash("sha256")
        .update("cosmos-secret-key-id:v1:")
        .update(keyBytes)
        .digest("hex")
        .slice(0, 12);
    return `k${digest}`;
}

function parseMasterKeyBytes(input: Uint8Array | string): Buffer {
    if (input instanceof Uint8Array) {
        if (input.byteLength !== 32) {
            throw new SecretStoreError(
                "secret_master_key_invalid",
                "SecretStore master key must be exactly 32 bytes.",
            );
        }
        return Buffer.from(input);
    }

    const trimmed = input.trim();
    if (trimmed.length === 0) {
        throw new SecretStoreError(
            "secret_master_key_invalid",
            "SecretStore master key must decode to exactly 32 bytes (64 hex chars or base64/base64url).",
        );
    }

    if (HEX_32_BYTES_PATTERN.test(trimmed)) {
        return Buffer.from(trimmed, "hex");
    }

    if (BASE64URL_32_BYTES_PATTERN.test(trimmed)) {
        const buf = Buffer.from(trimmed, "base64url");
        if (buf.length === 32 && buf.toString("base64url") === trimmed) {
            return buf;
        }
    }

    if (BASE64_32_BYTES_PATTERN.test(trimmed)) {
        const normalized = trimmed.endsWith("=") ? trimmed : `${trimmed}=`;
        const buf = Buffer.from(normalized, "base64");
        if (buf.length === 32 && buf.toString("base64") === normalized) {
            return buf;
        }
    }

    throw new SecretStoreError(
        "secret_master_key_invalid",
        "SecretStore master key must decode to exactly 32 bytes (64 hex chars or base64/base64url).",
    );
}

function buildEnvelopeAad(keyId: string, secretRef: string): Buffer {
    return Buffer.from(`${SECRET_ENVELOPE_PREFIX}${SECRET_ENVELOPE_VERSION}:${keyId}:${secretRef}`, "utf8");
}

function encryptSecret(secretRef: string, plaintext: string, key: ResolvedMasterKey): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key.bytes, iv, { authTagLength: 16 });
    cipher.setAAD(buildEnvelopeAad(key.keyId, secretRef));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${SECRET_ENVELOPE_PREFIX}${SECRET_ENVELOPE_VERSION}:${key.keyId}:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

function parseEnvelopeV1(raw: string): ParsedEnvelopeV1 {
    const versionMatch = ENVELOPE_VERSION_PATTERN.exec(raw);
    if (!versionMatch) {
        throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
    }
    if (versionMatch[1] !== "1") {
        throw new SecretStoreError("secret_envelope_unsupported", "Unsupported secret envelope version.");
    }

    const parts = raw.split(":");
    if (parts.length !== 6 || parts[0] !== "cosmos-secret" || parts[1] !== SECRET_ENVELOPE_VERSION) {
        throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
    }

    const [, , keyId, ivB64, tagB64, ctB64] = parts;
    if (!KEY_ID_PATTERN.test(keyId) || !BASE64URL_IV_PATTERN.test(ivB64) || !BASE64URL_TAG_PATTERN.test(tagB64)) {
        throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
    }

    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    if (
        iv.length !== 12
        || iv.toString("base64url") !== ivB64
        || tag.length !== 16
        || tag.toString("base64url") !== tagB64
    ) {
        throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
    }

    let ciphertext: Buffer;
    if (ctB64.length === 0) {
        ciphertext = Buffer.alloc(0);
    } else {
        if (!BASE64URL_SEGMENT_PATTERN.test(ctB64)) {
            throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
        }
        ciphertext = Buffer.from(ctB64, "base64url");
        if (ciphertext.toString("base64url") !== ctB64) {
            throw new SecretStoreError("secret_envelope_invalid", "Stored secret envelope is malformed.");
        }
    }

    return { keyId, iv, tag, ciphertext };
}

function decryptEnvelopeV1(secretRef: string, envelope: ParsedEnvelopeV1, key: ResolvedMasterKey): string {
    if (key.keyId !== envelope.keyId) {
        throw new SecretStoreError(
            "secret_key_mismatch",
            "Configured SecretStore master key does not match the stored secret keyId.",
        );
    }

    try {
        const decipher = createDecipheriv("aes-256-gcm", key.bytes, envelope.iv, { authTagLength: 16 });
        decipher.setAAD(buildEnvelopeAad(envelope.keyId, secretRef));
        decipher.setAuthTag(envelope.tag);
        const plaintextBytes = Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]);
        return UTF8_STRICT_DECODER.decode(plaintextBytes);
    } catch {
        throw new SecretStoreError(
            "secret_decrypt_failed",
            "Stored secret failed integrity verification or decryption.",
        );
    }
}

async function readMasterKeyFile(
    keyPath: string,
    source: "explicit_file" | "local_file",
): Promise<ResolvedMasterKey> {
    let raw: string;
    try {
        raw = await readFile(keyPath, "utf8");
    } catch (error) {
        if (readNodeErrorCode(error) === "ENOENT") {
            const message = source === "explicit_file"
                ? "Configured SecretStore master key file does not exist."
                : "Local SecretStore master key file is missing; cannot decrypt stored secret.";
            throw new SecretStoreError("secret_master_key_missing", message);
        }
        throw error;
    }

    const bytes = parseMasterKeyBytes(raw);
    return { bytes, keyId: deriveKeyId(bytes) };
}

async function readLocalMasterKeyAfterRace(keyPath: string): Promise<ResolvedMasterKey> {
    for (let attempt = 0; attempt <= MASTER_KEY_READ_RETRY_LIMIT; attempt += 1) {
        const raw = await readFile(keyPath, "utf8");
        if (raw.trim().length > 0 || attempt === MASTER_KEY_READ_RETRY_LIMIT) {
            const bytes = parseMasterKeyBytes(raw);
            return { bytes, keyId: deriveKeyId(bytes) };
        }
        await delay(MASTER_KEY_READ_RETRY_DELAY_MS);
    }

    throw new SecretStoreError(
        "secret_master_key_invalid",
        "SecretStore master key must decode to exactly 32 bytes (64 hex chars or base64/base64url).",
    );
}

/**
 * 解析不透明 SecretRef 对应的文件路径，并拒绝逃出 SecretStore 根的引用。
 *
 * 不能用「含 `:` 就拒绝」来判断逃逸：产品侧写入的 ref 形态是 `secret:conn-1`
 * （API 与仓储测试都用这个形态），冒号只是名字的一部分。逃逸改由 `isAbsolute`
 * 与「解析后仍在根内」判断——它同时覆盖 `../` 与 Windows 盘符绝对路径。
 */
export function resolveSecretPath(config: FileSecretStoreConfig, secretRef: string): string {
    if (secretRef.length === 0) {
        throw new SecretStoreError("secret_ref_invalid", "Secret ref must not be empty.");
    }
    if (secretRef.includes("\0")) {
        throw new SecretStoreError("secret_ref_invalid", "Secret ref must not contain NUL bytes.");
    }
    const resolvedRoot = resolve(config.root);
    const resolvedPath = resolve(resolvedRoot, secretRef);
    const relativePath = relative(resolvedRoot, resolvedPath);

    if (
        isAbsolute(secretRef)
        || relativePath === ""
        || relativePath.startsWith("..")
        || isAbsolute(relativePath)
    ) {
        throw new SecretStoreError("secret_ref_invalid", "Secret ref escapes the configured SecretStore root.");
    }

    return resolvedPath;
}

/**
 * SecretStore 静态加密实现（ADR-0036）：写入采用 AES-256-GCM（`cosmos-secret:v1` 信封），
 * 读取默认兼容旧明文文件并惰性升级；主密钥缺失/冲突/损坏或密文篡改时严格 fail-closed。
 * `mode: 0o600` 在 POSIX 生效，Windows 下为 best-effort no-op。
 */
export class FileSecretStore implements SecretStorePort {
    private cachedKey: ResolvedMasterKey | null = null;
    private pendingKeyCreate: Promise<ResolvedMasterKey> | null = null;

    constructor(private readonly config: FileSecretStoreConfig) {}

    private resolveKeyDescriptor(): MasterKeyDescriptor {
        if (this.config.masterKey !== undefined) {
            const bytes = parseMasterKeyBytes(this.config.masterKey);
            return {
                kind: "inline",
                source: "explicit",
                key: { bytes, keyId: deriveKeyId(bytes) },
            };
        }

        if (this.config.masterKeyFile !== undefined) {
            const trimmed = this.config.masterKeyFile.trim();
            if (trimmed.length === 0) {
                throw new SecretStoreError(
                    "secret_master_key_invalid",
                    "Configured SecretStore master key file path must not be empty.",
                );
            }
            return {
                kind: "file",
                source: "explicit_file",
                path: resolve(trimmed),
                autoCreate: false,
            };
        }

        const env = this.config.env ?? process.env;
        const envKey = readTrimmedEnv(env, ENV_SECRET_MASTER_KEY);
        const envKeyFile = readTrimmedEnv(env, ENV_SECRET_MASTER_KEY_FILE);

        if (envKey !== null && envKeyFile !== null) {
            throw new SecretStoreError(
                "secret_master_key_conflict",
                "Configure either COSMOS_SECRET_MASTER_KEY or COSMOS_SECRET_MASTER_KEY_FILE, not both.",
            );
        }
        if (envKey !== null) {
            const bytes = parseMasterKeyBytes(envKey);
            return {
                kind: "inline",
                source: "env",
                key: { bytes, keyId: deriveKeyId(bytes) },
            };
        }
        if (envKeyFile !== null) {
            return {
                kind: "file",
                source: "explicit_file",
                path: resolve(envKeyFile),
                autoCreate: false,
            };
        }

        // 位于 secretRoot 之外（<dataRoot>/secret-master.key），避免污染 secrets/ 空目录契约与字节统计。
        return {
            kind: "file",
            source: "local_file",
            path: join(dirname(resolve(this.config.root)), DEFAULT_MASTER_KEY_FILENAME),
            autoCreate: true,
        };
    }

    private async loadOrCreateLocalMasterKey(keyPath: string): Promise<ResolvedMasterKey> {
        try {
            return await readMasterKeyFile(keyPath, "local_file");
        } catch (error) {
            if (!(error instanceof SecretStoreError) || error.code !== "secret_master_key_missing") {
                throw error;
            }
        }

        await mkdir(dirname(keyPath), { recursive: true });
        const keyBytes = randomBytes(32);
        const encoded = `${keyBytes.toString("base64url")}\n`;
        const tmpPath = join(dirname(keyPath), `.secret-master-tmp-${process.pid}-${randomUUID()}`);
        let createdByUs = false;

        try {
            await writeFile(tmpPath, encoded, { mode: 0o600 });
            try {
                await link(tmpPath, keyPath);
                createdByUs = true;
            } catch (linkError) {
                const code = readNodeErrorCode(linkError);
                if (code === "EEXIST") {
                    createdByUs = false;
                } else if (code !== undefined && LINK_UNSUPPORTED_CODES[code] === true) {
                    try {
                        await writeFile(keyPath, encoded, { flag: "wx", mode: 0o600 });
                        createdByUs = true;
                    } catch (wxError) {
                        if (readNodeErrorCode(wxError) === "EEXIST") {
                            createdByUs = false;
                        } else {
                            throw wxError;
                        }
                    }
                } else {
                    throw linkError;
                }
            }
        } finally {
            await unlink(tmpPath).catch(() => {});
        }

        if (createdByUs) {
            const key: ResolvedMasterKey = { bytes: keyBytes, keyId: deriveKeyId(keyBytes) };
            this.config.logger?.info("secret_store.master_key.generated", {
                source: "local_file",
                keyId: key.keyId,
            });
            return key;
        }

        return await readLocalMasterKeyAfterRace(keyPath);
    }

    private async resolveMasterKey(createIfMissing: boolean): Promise<ResolvedMasterKey> {
        const descriptor = this.resolveKeyDescriptor();
        if (descriptor.kind === "inline") {
            this.cachedKey = descriptor.key;
            return descriptor.key;
        }

        if (this.cachedKey !== null) {
            return this.cachedKey;
        }

        if (!createIfMissing || !descriptor.autoCreate) {
            const key = await readMasterKeyFile(descriptor.path, descriptor.source);
            this.cachedKey = key;
            return key;
        }

        if (this.pendingKeyCreate !== null) {
            return await this.pendingKeyCreate;
        }

        const promise = this.loadOrCreateLocalMasterKey(descriptor.path);
        this.pendingKeyCreate = promise;
        try {
            const key = await promise;
            this.cachedKey = key;
            return key;
        } finally {
            if (this.pendingKeyCreate === promise) {
                this.pendingKeyCreate = null;
            }
        }
    }

    async verifyConfiguration(): Promise<SecretStoreConfigurationSummary> {
        const descriptor = this.resolveKeyDescriptor();
        if (descriptor.kind === "inline") {
            this.cachedKey = descriptor.key;
            return {
                source: descriptor.source,
                keyId: descriptor.key.keyId,
                keyFilePath: null,
            };
        }

        if (descriptor.source === "explicit_file") {
            const key = await readMasterKeyFile(descriptor.path, "explicit_file");
            this.cachedKey = key;
            return {
                source: "explicit_file",
                keyId: key.keyId,
                keyFilePath: descriptor.path,
            };
        }

        try {
            const key = await readMasterKeyFile(descriptor.path, "local_file");
            this.cachedKey = key;
            return {
                source: "local_file",
                keyId: key.keyId,
                keyFilePath: descriptor.path,
            };
        } catch (error) {
            if (error instanceof SecretStoreError && error.code === "secret_master_key_missing") {
                return {
                    source: "local_file",
                    keyId: null,
                    keyFilePath: descriptor.path,
                };
            }
            throw error;
        }
    }

    async put(secretRef: string, value: string): Promise<void> {
        const targetPath = resolveSecretPath(this.config, secretRef);
        const key = await this.resolveMasterKey(true);
        const envelope = encryptSecret(secretRef, value, key);
        await mkdir(dirname(targetPath), { recursive: true });

        // Windows NTFS Alternate Data Stream 路径（basename 含 `:`）不支持原子 rename，回退直写。
        if (process.platform === "win32" && basename(targetPath).includes(":")) {
            await writeFile(targetPath, envelope, { mode: 0o600 });
            return;
        }

        const tmpPath = join(dirname(targetPath), `.secret-tmp-${process.pid}-${randomUUID()}`);
        try {
            await writeFile(tmpPath, envelope, { mode: 0o600 });
            await rename(tmpPath, targetPath);
        } catch (error) {
            await unlink(tmpPath).catch(() => {});
            throw error;
        }
    }

    async read(secretRef: string): Promise<string | null> {
        this.resolveKeyDescriptor();
        const targetPath = resolveSecretPath(this.config, secretRef);
        let raw: string;
        try {
            raw = await readFile(targetPath, "utf8");
        } catch (error) {
            if (readNodeErrorCode(error) === "ENOENT") {
                return null;
            }
            throw error;
        }

        if (!raw.startsWith(ENVELOPE_VERSION_PREFIX)) {
            if (this.config.allowLegacyPlaintext === false) {
                throw new SecretStoreError(
                    "secret_plaintext_disallowed",
                    "Unencrypted legacy secret file is disallowed by configuration.",
                );
            }
            return raw;
        }

        const envelope = parseEnvelopeV1(raw);
        const key = await this.resolveMasterKey(false);
        return decryptEnvelopeV1(secretRef, envelope, key);
    }

    async delete(secretRef: string): Promise<boolean> {
        try {
            await unlink(resolveSecretPath(this.config, secretRef));
            return true;
        } catch (error) {
            if (readNodeErrorCode(error) === "ENOENT") {
                return false;
            }
            throw error;
        }
    }
}
