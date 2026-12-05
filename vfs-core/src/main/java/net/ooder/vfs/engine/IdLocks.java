package net.ooder.vfs.engine;

/**
 * ★ 2026-11-12（P0 死锁修复）：**按实体 ID 的分片锁**，替代 {@code synchronized(id.intern())}。
 *
 * <h3>为什么替换</h3>
 * <p>2026-11-12 00:54:28 线上 vfs-namenode(5342) 死锁事故：{@code VFSRoManager.getFileInfoByID}
 * 用 {@code synchronized(fileId.intern())}、{@code getFileVersionByID} 用
 * {@code synchronized(versionId.intern())}，而 {@code DBFileVersionManager.save} 是
 * “版本锁 → 文件锁”、{@code enforceVersionRetention} 是“文件锁 → 版本锁”，形成 ABBA 死锁，
 * 200 个 HTTP 线程全被占死。</p>
 *
 * <h3>分片锁口径</h3>
 * <ul>
 *   <li><b>同一命名空间同一 ID ⇒ 同一把锁</b>：{@link #file(String)} / {@link #version(String)}
 *       对相同 ID 恒返回同一监视器，便于多个调用点统一互斥口径（不再出现“raw String 锁”与
 *       “intern 锁”不是同一对象的问题）。</li>
 *   <li><b>文件与版本分属两个命名空间</b>（两个数组），同名 ID 也不会互相串锁。</li>
 *   <li><b>固定 1024 片</b>：内存恒定，不会像 {@code ConcurrentHashMap<String,Object>} 那样随 ID 无界增长；
 *       不同 ID 落在同一片时只是短暂串行，不改变正确性。</li>
 *   <li>可重入：{@code synchronized(IdLocks.file(id))} 内再次获取同一片是同一线程重入，安全。</li>
 * </ul>
 *
 * <p><b>注意</b>：分片锁只解决“锁对象口径不统一”，<b>不解决锁序</b>——调用方仍必须保证
 * 全局“先文件、后版本”的获取顺序（见 {@code DBFileVersionManager.save} 的修复说明）。</p>
 */
public final class IdLocks {

    /** 分片数（2 的幂，便于位掩码取模）。 */
    private static final int STRIPES = 1024;

    private static final Object[] FILE_LOCKS = new Object[STRIPES];
    private static final Object[] VERSION_LOCKS = new Object[STRIPES];

    static {
        for (int i = 0; i < STRIPES; i++) {
            FILE_LOCKS[i] = new Object();
            VERSION_LOCKS[i] = new Object();
        }
    }

    private IdLocks() {
    }

    /** 文件 ID 的锁（{@code VFS_FILE_INFO.FILE_ID}）。 */
    public static Object file(String fileId) {
        return FILE_LOCKS[index(fileId)];
    }

    /** 版本 ID 的锁（{@code VFS_FILE_VERSION.VERSION_ID}）。 */
    public static Object version(String versionId) {
        return VERSION_LOCKS[index(versionId)];
    }

    private static int index(String id) {
        if (id == null) {
            return 0;
        }
        int h = id.hashCode();
        // 扰动高位，避免 UUID 尾部规律导致的集中
        h ^= (h >>> 16);
        return h & (STRIPES - 1);
    }
}
