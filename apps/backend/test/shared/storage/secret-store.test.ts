import { randomBytes } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { temporaryRoots } from "../../fixtures/storage-index.fixtures.js";
import {
    FileSecretStore,
    SecretStoreError,
    type FileSecretStoreConfig,
    type SecretStoreErrorCode,
    type SecretStoreLogger,
} from "../../../src/shared/storage/secret-store.js";

async function createTempRoot(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "cosmos-secret-store-"));
    temporaryRoots.push(root);
    return root;
}

function createStore(
    root: string,
    overrides: Partial<Omit<FileSecretStoreConfig, "root">> = {},
): FileSecretStore {
    return new FileSecretStore({
        root: join(root, "secrets"),
        env: {},
        ...overrides,
    });
}

function createLoggerSpy(): {
    logger: SecretStoreLogger;
    records: Array<{ level: "info" | "warn"; event: string; fields?: Record<string, unknown> }>;
} {
    const records: Array<{ level: "info" | "warn"; event: string; fields?: Record<string, unknown> }> = [];
    return {
        logger: {
            info: (event, fields) => records.push({ level: "info", event, fields }),
            warn: (event, fields) => records.push({ level: "warn", event, fields }),
        },
        records,
    };
}

async function expectSecretError(
    promise: Promise<unknown>,
    expectedCode: SecretStoreErrorCode,
    messagePattern?: RegExp,
): Promise<SecretStoreError> {
    let caught: unknown;
    try {
        await promise;
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeInstanceOf(SecretStoreError);
    const secretError = caught as SecretStoreError;
    expect(secretError.name).toBe("SecretStoreError");
    expect(secretError.code).toBe(expectedCode);
    if (messagePattern) {
        expect(secretError.message).toMatch(messagePattern);
    }
    return secretError;
}

function flipFirstBase64UrlChar(segment: string): string {
    return (segment.startsWith("A") ? "B" : "A") + segment.slice(1);
}

describe("FileSecretStore", () => {
    it("stores, reads and deletes a secret by opaque ref", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await expect(store.read("missing")).resolves.toBeNull();

        await store.put("secret-1", "token-value");
        await expect(store.read("secret-1")).resolves.toBe("token-value");

        await expect(store.delete("secret-1")).resolves.toBe(true);
        await expect(store.read("secret-1")).resolves.toBeNull();
        await expect(store.delete("secret-1")).resolves.toBe(false);
    });

    it("accepts the product ref shape with a colon", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        // 产品侧写入的 ref 形态就是 `secret:<id>`；冒号是名字的一部分，不是路径分隔。
        await store.put("secret:conn-1", "token-value");
        await expect(store.read("secret:conn-1")).resolves.toBe("token-value");
        await expect(store.delete("secret:conn-1")).resolves.toBe(true);
    });

    it("rejects invalid secret refs including traversal, absolute paths, empty strings, and NUL bytes", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await expectSecretError(store.put("../escape", "x"), "secret_ref_invalid", /escapes/);
        await expectSecretError(store.put(join(root, "absolute"), "x"), "secret_ref_invalid", /escapes/);
        await expectSecretError(store.put("", "x"), "secret_ref_invalid", /must not be empty/);
        await expectSecretError(store.put("secret\0bad", "x"), "secret_ref_invalid");
    });

    it("writes cosmos-secret:v1 envelope to disk without plaintext and stores secret-master.key outside secrets/", async () => {
        const root = await createTempRoot();
        const store = createStore(root);
        const plaintext = "sk-live-test-123";

        await store.put("secret-1", plaintext);

        const onDisk = await readFile(join(root, "secrets", "secret-1"), "utf8");
        expect(onDisk.startsWith("cosmos-secret:v1:k")).toBe(true);
        expect(onDisk).not.toContain(plaintext);
        expect(onDisk.endsWith("\n") || onDisk.endsWith("\r")).toBe(false);

        const parts = onDisk.split(":");
        expect(parts).toHaveLength(6);
        expect(parts[0]).toBe("cosmos-secret");
        expect(parts[1]).toBe("v1");
        expect(parts[2]).toMatch(/^k[0-9a-f]{12}$/);
        expect(parts[3]).toMatch(/^[A-Za-z0-9_-]{16}$/);
        expect(parts[4]).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect(parts[5]).toMatch(/^[A-Za-z0-9_-]+$/);

        await expect(access(join(root, "secret-master.key"))).resolves.toBeUndefined();
        expect(await readdir(join(root, "secrets"))).toEqual(["secret-1"]);
        const rootEntries = await readdir(root);
        expect(rootEntries.some((entry) => entry.startsWith(".secret-master-tmp-"))).toBe(false);
    });

    it("round-trips boundary plaintexts including empty string, unicode, multiline, and cosmos-secret:v1 prefix", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await store.put("empty-secret", "");
        const emptyOnDisk = await readFile(join(root, "secrets", "empty-secret"), "utf8");
        expect(emptyOnDisk.split(":")[5]).toBe("");
        await expect(store.read("empty-secret")).resolves.toBe("");

        const unicodeAndMultiline = "中文密钥 🔐 line1\nline2\r\n\tindented";
        await store.put("unicode-secret", unicodeAndMultiline);
        await expect(store.read("unicode-secret")).resolves.toBe(unicodeAndMultiline);

        const envelopeLookalike = "cosmos-secret:v1:k0123456789ab:fake-iv:fake-tag:fake-ct";
        await store.put("prefix-secret", envelopeLookalike);
        await expect(store.read("prefix-secret")).resolves.toBe(envelopeLookalike);
    });

    it("generates a fresh random IV for repeated writes of the same ref and plaintext", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await store.put("secret-iv", "same-plaintext");
        const firstEnvelope = await readFile(join(root, "secrets", "secret-iv"), "utf8");
        await store.put("secret-iv", "same-plaintext");
        const secondEnvelope = await readFile(join(root, "secrets", "secret-iv"), "utf8");

        expect(firstEnvelope).not.toBe(secondEnvelope);
        expect(firstEnvelope.split(":")[3]).not.toBe(secondEnvelope.split(":")[3]);
    });

    it("binds AAD to secretRef so copying encrypted bytes to another ref fails decryption", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await store.put("secret-a", "bound-value");
        await copyFile(join(root, "secrets", "secret-a"), join(root, "secrets", "secret-b"));

        await expectSecretError(store.read("secret-b"), "secret_decrypt_failed");
    });

    it("fails closed on tampered envelopes, malformed envelopes, and unsupported versions", async () => {
        const root = await createTempRoot();
        const store = createStore(root);

        await store.put("secret-tamper", "tamper-target-secret");
        const validEnvelope = await readFile(join(root, "secrets", "secret-tamper"), "utf8");
        const [prefix, version, keyId, ivB64, tagB64, ctB64] = validEnvelope.split(":");

        const writeEnvelope = (parts: string[]) =>
            writeFile(join(root, "secrets", "secret-tamper"), parts.join(":"), "utf8");

        await writeEnvelope([prefix, version, keyId, flipFirstBase64UrlChar(ivB64), tagB64, ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_decrypt_failed");

        await writeEnvelope([prefix, version, keyId, ivB64, flipFirstBase64UrlChar(tagB64), ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_decrypt_failed");

        await writeEnvelope([prefix, version, keyId, ivB64, tagB64, flipFirstBase64UrlChar(ctB64)]);
        await expectSecretError(store.read("secret-tamper"), "secret_decrypt_failed");

        await writeFile(join(root, "secrets", "secret-tamper"), `${prefix}:${version}:${keyId}:abc`, "utf8");
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_invalid");

        await writeEnvelope([prefix, version, "badkeyid", ivB64, tagB64, ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_invalid");

        await writeEnvelope([prefix, version, keyId, ivB64.slice(0, 15), tagB64, ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_invalid");

        await writeEnvelope([prefix, version, keyId, ivB64, `${tagB64.slice(0, 21)}B`, ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_invalid");

        await writeEnvelope([prefix, version, keyId, ivB64, tagB64, "AB"]);
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_invalid");

        await writeEnvelope([prefix, "v2", keyId, ivB64, tagB64, ctB64]);
        await expectSecretError(store.read("secret-tamper"), "secret_envelope_unsupported");
    });

    it("accepts all canonical 32-byte master key encodings identically and rejects invalid encodings", async () => {
        const root = await createTempRoot();
        const rawKey = Buffer.from("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "hex");
        const hexLower = rawKey.toString("hex");
        const base64WithPad = rawKey.toString("base64");
        const base64NoPad = base64WithPad.slice(0, 43);
        const base64Url = rawKey.toString("base64url");

        const writer = createStore(root, { masterKey: new Uint8Array(rawKey) });
        const writerConfig = await writer.verifyConfiguration();
        expect(writerConfig.source).toBe("explicit");
        expect(writerConfig.keyId).toMatch(/^k[0-9a-f]{12}$/);
        expect(writerConfig.keyFilePath).toBeNull();

        await writer.put("multi-format", "secret-across-encodings");

        const candidates = [
            hexLower,
            `\n  ${hexLower.toUpperCase()}\r\n `,
            base64WithPad,
            base64NoPad,
            ` ${base64Url}\n`,
        ];
        for (const encoded of candidates) {
            const reader = createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: encoded } });
            const summary = await reader.verifyConfiguration();
            expect(summary.source).toBe("env");
            expect(summary.keyId).toBe(writerConfig.keyId);
            await expect(reader.read("multi-format")).resolves.toBe("secret-across-encodings");
        }

        const nonCanonicalBase64Url = `${Buffer.alloc(32, 0).toString("base64url").slice(0, 42)}B`;
        const nonCanonicalBase64 = `${Buffer.alloc(32, 0).toString("base64").slice(0, 42)}B=`;
        const invalidEncodings: Array<Uint8Array | string> = [
            "password123",
            rawKey.subarray(0, 31),
            Buffer.concat([rawKey, Buffer.from([1])]),
            nonCanonicalBase64Url,
            nonCanonicalBase64,
        ];
        for (const badKey of invalidEncodings) {
            const invalidStore = typeof badKey === "string"
                ? createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: badKey } })
                : createStore(root, { masterKey: badKey });
            await expectSecretError(invalidStore.verifyConfiguration(), "secret_master_key_invalid");
        }
        await expectSecretError(
            createStore(root, { masterKeyFile: "   " }).verifyConfiguration(),
            "secret_master_key_invalid",
        );
    });

    it("enforces key source precedence, mutual exclusion conflict, and treats blank env values as unset", async () => {
        const root = await createTempRoot();
        const keyA = randomBytes(32).toString("base64url");
        const keyB = randomBytes(32).toString("base64url");
        const keyC = randomBytes(32).toString("base64url");
        const keyFilePath = join(root, "explicit.key");
        await writeFile(keyFilePath, `${keyB}\n`, "utf8");

        // Conflict when both env vars are non-empty
        const conflictStore = createStore(root, {
            env: {
                COSMOS_SECRET_MASTER_KEY: keyA,
                COSMOS_SECRET_MASTER_KEY_FILE: keyFilePath,
            },
        });
        await expectSecretError(conflictStore.verifyConfiguration(), "secret_master_key_conflict");
        await expectSecretError(conflictStore.put("k", "v"), "secret_master_key_conflict");
        await expectSecretError(conflictStore.read("k"), "secret_master_key_conflict");

        // Blank env values fall back to local_file without creating it on verifyConfiguration()
        const blankEnvStore = createStore(root, {
            env: {
                COSMOS_SECRET_MASTER_KEY: "   ",
                COSMOS_SECRET_MASTER_KEY_FILE: "",
            },
        });
        const blankSummary = await blankEnvStore.verifyConfiguration();
        expect(blankSummary).toEqual({
            source: "local_file",
            keyId: null,
            keyFilePath: join(root, "secret-master.key"),
        });

        // Create local secret-master.key, then verify env overrides local_file
        await blankEnvStore.put("local-secret", "local-val");
        const localSummary = await blankEnvStore.verifyConfiguration();
        expect(localSummary.keyId).toMatch(/^k[0-9a-f]{12}$/);

        const envStore = createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: keyA } });
        const envSummary = await envStore.verifyConfiguration();
        expect(envSummary.source).toBe("env");
        expect(envSummary.keyId).not.toBe(localSummary.keyId);

        // config.masterKeyFile overrides env, and config.masterKey overrides masterKeyFile
        const fileConfigStore = createStore(root, {
            masterKeyFile: keyFilePath,
            env: { COSMOS_SECRET_MASTER_KEY: keyA },
        });
        expect((await fileConfigStore.verifyConfiguration()).source).toBe("explicit_file");

        const explicitConfigStore = createStore(root, {
            masterKey: keyC,
            masterKeyFile: keyFilePath,
            env: { COSMOS_SECRET_MASTER_KEY: keyA },
        });
        const explicitSummary = await explicitConfigStore.verifyConfiguration();
        expect(explicitSummary.source).toBe("explicit");
        expect(explicitSummary.keyId).not.toBe((await fileConfigStore.verifyConfiguration()).keyId);
    });

    it("fails closed when explicit masterKeyFile is missing or local secret-master.key is corrupt", async () => {
        const root = await createTempRoot();
        const missingKeyFile = join(root, "does-not-exist.key");
        const explicitFileStore = createStore(root, {
            env: { COSMOS_SECRET_MASTER_KEY_FILE: missingKeyFile },
        });

        await expectSecretError(explicitFileStore.verifyConfiguration(), "secret_master_key_missing");
        await expectSecretError(explicitFileStore.put("s1", "val"), "secret_master_key_missing");
        await expect(access(missingKeyFile)).rejects.toThrow();

        const localKeyPath = join(root, "secret-master.key");
        await writeFile(localKeyPath, "corrupted-not-a-32-byte-key", "utf8");
        const localStore = createStore(root);

        await expectSecretError(localStore.verifyConfiguration(), "secret_master_key_invalid");
        await expectSecretError(localStore.put("s1", "val"), "secret_master_key_invalid");
        await expect(readFile(localKeyPath, "utf8")).resolves.toBe("corrupted-not-a-32-byte-key");
    });

    it("fails closed on missing or mismatched master key while allowing delete without a key", async () => {
        const root = await createTempRoot();
        const store = createStore(root);
        await store.put("secret-1", "sensitive-token");

        // Mismatched 32-byte key
        const otherStore = createStore(root, { masterKey: randomBytes(32) });
        await expectSecretError(otherStore.read("secret-1"), "secret_key_mismatch");

        // Missing local secret-master.key must not auto-generate a new wrong key on read
        const localKeyPath = join(root, "secret-master.key");
        await rm(localKeyPath);
        await expectSecretError(createStore(root).read("secret-1"), "secret_master_key_missing");
        await expect(access(localKeyPath)).rejects.toThrow();

        // delete() still succeeds when master key is missing
        await expect(createStore(root).delete("secret-1")).resolves.toBe(true);
        await expect(createStore(root).read("secret-1")).resolves.toBeNull();
    });

    it("supports legacy plaintext read compatibility with lazy encryption on write", async () => {
        const root = await createTempRoot();
        await mkdir(join(root, "secrets"), { recursive: true });
        await writeFile(join(root, "secrets", "legacy-1"), "legacy-plain-token", "utf8");

        const store = createStore(root);
        await expect(store.read("legacy-1")).resolves.toBe("legacy-plain-token");
        await expect(access(join(root, "secret-master.key"))).rejects.toThrow();

        // Invalid explicit master key must fail even before reading legacy plaintext
        const invalidKeyStore = createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: "bad-key" } });
        await expectSecretError(invalidKeyStore.read("legacy-1"), "secret_master_key_invalid");

        // Disallowing legacy plaintext rejects unencrypted files
        const strictStore = createStore(root, { allowLegacyPlaintext: false });
        await expectSecretError(strictStore.read("legacy-1"), "secret_plaintext_disallowed");

        // Lazy upgrade: put() encrypts to v1 envelope on disk
        await store.put("legacy-1", "legacy-plain-token");
        const upgraded = await readFile(join(root, "secrets", "legacy-1"), "utf8");
        expect(upgraded.startsWith("cosmos-secret:v1:k")).toBe(true);
        await expect(strictStore.read("legacy-1")).resolves.toBe("legacy-plain-token");
    });

    it("creates local secret-master.key safely across concurrent writers", async () => {
        const root = await createTempRoot();
        const stores = Array.from({ length: 10 }, () => createStore(root));

        await Promise.all(
            stores.map((instance, index) => instance.put(`concurrent-${index}`, `value-${index}`)),
        );

        const summaries = await Promise.all(stores.map((instance) => instance.verifyConfiguration()));
        const keyIds = new Set(summaries.map((summary) => summary.keyId));
        expect(keyIds.size).toBe(1);

        const reader = createStore(root);
        for (let index = 0; index < 10; index += 1) {
            await expect(reader.read(`concurrent-${index}`)).resolves.toBe(`value-${index}`);
        }

        const rootEntries = await readdir(root);
        expect(rootEntries.sort()).toEqual(["secret-master.key", "secrets"]);
        const secretEntries = await readdir(join(root, "secrets"));
        expect(secretEntries.some((entry) => entry.startsWith(".secret-tmp-"))).toBe(false);
    });

    it("never exposes plaintext secrets or raw master keys in errors or logger output", async () => {
        const root = await createTempRoot();
        const { logger, records } = createLoggerSpy();
        const plaintext = "super-secret-plaintext-leak-check";
        const rawMasterKeyHex = randomBytes(32).toString("hex");
        const wrongMasterKeyHex = randomBytes(32).toString("hex");
        const badMasterKey = "invalid-secret-key-leak-check";

        // Trigger secret_store.master_key.generated
        const localStore = createStore(root, { logger });
        await localStore.put("local-log-test", plaintext);

        // Trigger secret_master_key_invalid
        const invalidErr = await expectSecretError(
            createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: badMasterKey }, logger }).verifyConfiguration(),
            "secret_master_key_invalid",
        );
        expect(invalidErr.message).not.toContain(badMasterKey);

        // Trigger secret_key_mismatch
        const envWriter = createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: rawMasterKeyHex }, logger });
        await envWriter.put("env-secret", plaintext);
        const mismatchErr = await expectSecretError(
            createStore(root, { env: { COSMOS_SECRET_MASTER_KEY: wrongMasterKeyHex }, logger }).read("env-secret"),
            "secret_key_mismatch",
        );
        expect(mismatchErr.message).not.toContain(plaintext);
        expect(mismatchErr.message).not.toContain(rawMasterKeyHex);
        expect(mismatchErr.message).not.toContain(wrongMasterKeyHex);

        // Trigger secret_decrypt_failed
        const diskPath = join(root, "secrets", "env-secret");
        const envelope = await readFile(diskPath, "utf8");
        const parts = envelope.split(":");
        parts[5] = flipFirstBase64UrlChar(parts[5]);
        await writeFile(diskPath, parts.join(":"), "utf8");
        const decryptErr = await expectSecretError(envWriter.read("env-secret"), "secret_decrypt_failed");
        expect(decryptErr.message).not.toContain(plaintext);
        expect(decryptErr.message).not.toContain(rawMasterKeyHex);

        const serializedLogs = JSON.stringify(records);
        expect(serializedLogs).not.toContain(plaintext);
        expect(serializedLogs).not.toContain(rawMasterKeyHex);
        expect(serializedLogs).not.toContain(wrongMasterKeyHex);
        expect(serializedLogs).not.toContain(badMasterKey);
        expect(records).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    level: "info",
                    event: "secret_store.master_key.generated",
                    fields: expect.objectContaining({
                        source: "local_file",
                        keyId: expect.stringMatching(/^k[0-9a-f]{12}$/),
                    }),
                }),
            ]),
        );
    });
});
