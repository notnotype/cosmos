import type { BackupSnapshot, HealthResponse, StorageStats, UserDataExport } from "@cosmos/api-views";

export interface SystemOperationsPort {
    health(): Promise<HealthResponse>;
    getStorageStats(): Promise<StorageStats>;
    listBackups(): Promise<readonly BackupSnapshot[]>;
    createBackup(): Promise<BackupSnapshot>;
    restoreBackup(backupId: string): Promise<void>;
    exportUserData(): Promise<UserDataExport>;
}
