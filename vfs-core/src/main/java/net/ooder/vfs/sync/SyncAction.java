package net.ooder.vfs.sync;

public enum SyncAction {
    UPLOAD,
    DOWNLOAD,
    CONFLICT,
    SKIP,
    DELETE_LOCAL,
    DELETE_REMOTE,
    /** 备份后上传（覆盖写入前先快照） */
    BACKUP_AND_UPLOAD,
    /** 备份后下载（Pull覆盖本地前先快照） */
    BACKUP_AND_DOWNLOAD
}
