package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ContextType;
import net.ooder.vfs.FileVersion;
import net.ooder.vfs.FileView;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.IdLocks;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FileVersionManager;
import net.ooder.vfs.manager.FileViewManager;
import net.ooder.vfs.manager.inner.DBFileVersion;
import net.ooder.vfs.manager.inner.DBFileView;
import net.ooder.vfs.manager.inner.EIFileInfo;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileVersionManager()")
public class DBFileVersionManager extends DBBaseManager implements FileVersionManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileVersionManager.class);

    static FileVersionManager manager;
    private FileViewManager fileViewManager;

    private static final String SQL_SELECT_VERSION =
            "SELECT VERSION_ID AS versionId, FILE_ID AS fileId, NAME AS versionName, " +
            "PERSON_ID AS personId, CREATE_TIME AS createTime, FILE_OBJECT_ID AS fileObjectId, " +
            "HASH AS sourceId, INDEX_NUM AS versionIndex FROM VFS_FILE_VERSION";

    private static final String SQL_SELECT_VERSION_BY_ID =
            SQL_SELECT_VERSION + " WHERE VERSION_ID = ?";

    private static final String SQL_SELECT_VERSION_BY_OBJECT_ID =
            SQL_SELECT_VERSION + " WHERE FILE_OBJECT_ID = ?";

    private static final String SQL_SELECT_VERSION_BY_FILE_AND_INDEX =
            SQL_SELECT_VERSION + " WHERE FILE_ID = ? AND HASH = ?";

    private static final String SQL_SELECT_VIEW_BY_VERSION =
            "SELECT VIEW_ID AS viewId FROM VFS_FILE_VIEW WHERE VERSION_ID = ?";

    private static final String SQL_INSERT_VERSION =
            "INSERT INTO VFS_FILE_VERSION (VERSION_ID, NAME, FILE_ID, PERSON_ID, FILE_OBJECT_ID, CREATE_TIME, HASH, INDEX_NUM) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)";

    private static final String SQL_DELETE_VERSION_BY_ID =
            "DELETE FROM VFS_FILE_VERSION WHERE VERSION_ID = ?";

    /**
     * 查询某文件所有版本（按 INDEX_NUM 升序，便于保留最后一个 / 末 N 个）。
     */
    private static final String SQL_SELECT_VERSIONS_BY_FILE_ORDERED =
            SQL_SELECT_VERSION + " WHERE FILE_ID = ? ORDER BY INDEX_NUM ASC";

    /**
     * 版本保留策略开关（呼应清理冗余数据需求：版本仅保留最后一个）。
     * 开启后，每次提交新版本会自动清理同文件下多余的旧版本。
     */
    private static final boolean VERSION_RETENTION_ENABLED = true;

    /**
     * 每个文件保留的版本数量上限（默认 1 = 仅保留最后一个版本）。
     */
    private static final int VERSION_RETENTION_KEEP_COUNT = 1;

    public static FileVersionManager getInstance() {
        if (manager == null) {
            manager = new DBFileVersionManager();
        }
        return manager;
    }

    public DBFileVersionManager() {
        super();
        this.fileViewManager = DBFileViewManager.getInstance();
    }

    public List<DBFileVersion> loadAll(Integer pageSize) {
        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FILE_VERSION";
        Long startTime = System.currentTimeMillis();
        PreparedStatement ps = null;
        Connection c = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            rs = ps.executeQuery();
            if (rs.next()) {
                size = rs.getInt("ROWSIZE");
            }
        } catch (SQLException e) {
            e.printStackTrace();
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FILE_VERSION", LoadAllVersion.class);

        int page = 0;

        while (page * pageSize < size) {
            page++;
        }

        final CountDownLatch latch = new CountDownLatch(page);

        List<DBFileVersion> allVersions = new ArrayList<DBFileVersion>();

        List<LoadAllVersion<List<DBFileVersion>>> tasks = new ArrayList<LoadAllVersion<List<DBFileVersion>>>();

        for (int k = 0; k < page; k++) {

            int end = start + pageSize;
            if (end >= size) {
                end = size;
            }
            tasks.add(new LoadAllVersion<List<DBFileVersion>>(start, end, latch));
            start = end;
        }


        try {
            List<Future<List<DBFileVersion>>> futures = service.invokeAll(tasks);
            for (Future<List<DBFileVersion>> future : futures) {
                List<DBFileVersion> versions = future.get();
                allVersions.addAll(versions);
            }


        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        }


        try {
            latch.await();
        } catch (InterruptedException e) {
            e.printStackTrace();
        }

        return allVersions;
    }

    class LoadAllVersion<T extends List<DBFileVersion>> implements Callable<T> {


        private Integer start;
        private Integer end;
        private CountDownLatch latch;

        public LoadAllVersion(Integer start, Integer end, CountDownLatch latch) {
            this.start = start;
            this.end = end;
            this.latch = latch;

        }

        public T call() {
            return loadVersion(start, end);
        }


        private T loadVersion(Integer start, Integer end) {
            List<DBFileVersion> versions = new ArrayList<DBFileVersion>();
            ResultSet rs = null;
            String strSql;
            PreparedStatement ps = null;
            Connection c = null;
            try {
                strSql = SQL_SELECT_VERSION + " LIMIT " + (end - start) + " OFFSET " + start;
                c = getConnection();
                ps = c.prepareStatement(strSql);
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFileVersion fileVersion = decodeRow(rs, true);
                    versions.add(fileVersion);

                }
                rs.close();
            } catch (Throwable e) {
                e.printStackTrace();
            } finally {

                getManager().close(ps, rs);
                freeConnection(c);
                latch.countDown();
            }


            log.info("initVfs  load FileVersion end" + start + "=========end " + end);
            return (T) versions;
        }


    }

    class LoadVersion implements Callable<DBFileVersion> {
        String versionId;

        LoadVersion(String versionId) {
            this.versionId = versionId;
        }

        @Override
        public DBFileVersion call() throws Exception {
            return loadVersionByKeyFromDb(versionId);
        }
    }


    public DBFileVersion loadById(String versionId) throws VFSException {

        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(versionId, DBFileVersion.class);
        DBFileVersion version = null;
        try {
            version = service.submit(new LoadVersion(versionId)).get();
        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }
        return version;
    }

    private DBFileVersion loadVersionByKeyFromDb(String versionId) throws VFSException {
        return this.loadData(versionId);
    }

    private DBFileVersion decodeRow(ResultSet rs, Boolean all) {
        DBFileVersion fileVersion = new DBFileVersion();
        String versionFileId = getString(rs, "versionId");
        if (all != null && all) {

            String fileId = getString(rs, "fileId");
            String versionName = getString(rs, "versionName");
            String personId = getString(rs, "personId");
            String fileObjectId = getString(rs, "fileObjectId");
            String sourceId = getString(rs, "sourceId");
            long createTime = getLong(rs, "createTime");
            int versionIndex = getInt(rs, "versionIndex");
            fileVersion.setVersionID(versionFileId);
            fileVersion.setFileId(fileId);
            fileVersion.setVersionName(versionName);
            fileVersion.setPersonId(personId);
            fileVersion.setFileObjectId(fileObjectId);
            fileVersion.setCreateTime(createTime);
            fileVersion.setIndex(versionIndex);
        }

        return fileVersion;
    }

    public DBFileVersion createFileVersion(EIFileInfo info) {
        DBFileVersion fileVersion = new DBFileVersion();
        String versonId = this.generationUUID();
        // 修复(2026-08-26): INDEX_NUM 已持久化到 VFS_FILE_VERSION.INDEX_NUM 列 (见 EarlyJDSConfigInitializer),
        // 此处从版本列表取最大 index 再 +1, 得到连续递增的版本号; 不再因 index 写库丢失而恒为 1。
        int versonIndex = 1;
        if (info.getVersionList() != null && !info.getVersionList().isEmpty()) {
            int maxIdx = 0;
            for (FileVersion v : info.getVersionList()) {
                if (v != null && v.getIndex() != null && v.getIndex() > maxIdx) {
                    maxIdx = v.getIndex();
                }
            }
            if (maxIdx > 0) versonIndex = maxIdx + 1;
        }

        fileVersion.setVersionName(info.getName());
        fileVersion.setCreateTime(System.currentTimeMillis());

        fileVersion.setIndex(versonIndex);
        fileVersion.setVersionID(versonId);
        fileVersion.setFileId(info.getID());
        this.save(fileVersion);
        info.addFileVersion(versonId);
        VFSRoManager.getInstance().getFileVersionCache().put(versonId, fileVersion);

        return fileVersion;
    }

    private DBFileVersion loadData(String versionID) throws VFSException {
        ResultSet rs = null;
        DBFileVersion version = null;
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VERSION_BY_ID);
            ps.setString(1, versionID);
            rs = ps.executeQuery();
            if (rs.next()) {
                version = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileVersionCache().put(versionID, version);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return version;

    }


    public List<FileView> loadView(DBFileVersion fileVersion) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VIEW_BY_VERSION);
            ps.setString(1, fileVersion.getVersionID());
            fileVersion.setFileIdViewList_is_initialized(true);
            fileVersion.setFileIdViewList(null);
            rs = ps.executeQuery();
            while (rs.next()) {
                fileVersion.addFileView(getString(rs, "viewId"));
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return fileVersion.getViews();

    }

    private void commitVresion(DBFileVersion fileVersion) throws VFSException {
        // ★ 2026-11-12（P0 死锁修复）：版本锁统一走 IdLocks，与 VFSRoManager.getFileVersionByID 同一对象
        synchronized (IdLocks.version(fileVersion.getVersionID())) {
            if (fileVersion.isModified()) {
                deleteVersion(fileVersion.getVersionID());
                insert(fileVersion);
                fileVersion.setModified(false);
            }
        }
        // 落库后执行版本保留策略：仅保留最后一个（或末 N 个）版本，清理冗余旧版本
        if (VERSION_RETENTION_ENABLED) {
            enforceVersionRetention(fileVersion.getFileId(), fileVersion.getVersionID());
        }
    }

    /**
     * 版本保留策略：删除指定文件下除 keepVersionId 之外多余的旧版本，仅保留最后一个（或末 N 个）。
     *
     * <p>旧模型每次保存都会 {@code createFileVersion} 追加一条新版本，长期运行会导致
     * {@code VFS_FILE_VERSION} / {@code VFS_FILE_OBJECT} 无限增长。此方法在提交新版本后清理冗余旧版本，
     * 并级联清理被删版本的内容对象，避免孤儿 BLOB；同时同步清理内存缓存，保证库表与内存一致。</p>
     *
     * <p><b>注意：</b>清理会移除旧版本，旧模型 {@code DBFileInfo.getCurrentVersonInputStream/OutputStream}
     * 的“回滚上一版本”逻辑因此不再可用，相关调用处已同步修复为不依赖已删除的旧版本。</p>
     *
     * @param fileId        文件 ID
     * @param keepVersionId 必须保留的版本（刚创建的新版本）
     */
    private void enforceVersionRetention(String fileId, String keepVersionId) throws VFSException {
        if (fileId == null || keepVersionId == null) {
            return;
        }
        List<String> toDelete = new ArrayList<>();
        Connection c = null;
        PreparedStatement ps = null;
        ResultSet rs = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VERSIONS_BY_FILE_ORDERED);
            ps.setString(1, fileId);
            rs = ps.executeQuery();
            while (rs.next()) {
                String vid = rs.getString("versionId");
                if (vid != null && !vid.equals(keepVersionId)) {
                    toDelete.add(vid);
                }
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        // 仅保留最后 KEEP_COUNT 个：toDelete 已按 INDEX_NUM 升序，去掉末尾 KEEP_COUNT 个待删项
        int keep = Math.max(1, VERSION_RETENTION_KEEP_COUNT);
        int removable = toDelete.size() - keep + 1; // 末 keep 个里最新的一个就是 keepVersionId 本身，其余待删
        if (removable <= 0) {
            return;
        }
        // 去掉末尾 keep-1 个（它们是需要保留的“次新”版本附近的旧版本之外的末 keep 个）
        List<String> finalDelete = toDelete.subList(0, toDelete.size() - (keep - 1));

        // ★ 2026-11-12（P0 死锁修复）：与 VFSRoManager.getFileInfoByID 统一为同一分片锁对象
        synchronized (IdLocks.file(fileId)) {
            for (String vid : finalDelete) {
                // 复用 deleteVersion(String) 的级联清理（VFS_FILE_VERSION + VFS_FILE_OBJECT），避免孤儿数据
                deleteVersion(vid);
                // 同步清理版本缓存
                VFSRoManager.getInstance().getFileVersionCache().remove(vid);
            }
            // 同步 EIFileInfo 内存态的版本列表 / ID 列表，避免指向已删除的版本
            EIFileInfo fileInfo = VFSRoManager.getInstance().getFileInfoByID(fileId);
            if (fileInfo != null) {
                fileInfo.getVersionIds().removeAll(finalDelete);
                List<FileVersion> versionList = fileInfo.getVersionList();
                if (versionList != null) {
                    versionList.removeIf(v -> finalDelete.contains(v.getVersionID()));
                }
            }
        }
        if (!finalDelete.isEmpty()) {
            log.info("[VFS-Retention] fileId={} 清理冗余旧版本 {} 个，保留版本 {}", fileId, finalDelete.size(), keepVersionId);
        }
    }

    public void commit(DBFileVersion fileVersion) throws VFSException {

        this.commitVresion(fileVersion);

        List<FileView> viewList = fileVersion.getViews();
        for (int k = 0; k < viewList.size(); k++) {
            DBFileView fielView = (DBFileView) viewList.get(k);
            if (fielView.isModified()) {
                fileViewManager.commit(fielView);
            }
        }

    }

    public FileVersion save(DBFileVersion fileVersion) {
        // ★ 2026-11-12（P0 死锁修复 · ABBA）：
        //   原实现是 synchronized(versionId) 内再调 getFileInfoByID(fileId)（版本锁 → 文件锁），
        //   而 enforceVersionRetention 是 synchronized(fileId) 内再调 getFileVersionByID(versionId)
        //   （文件锁 → 版本锁），两条路径并发即构成 ABBA 死锁（2026-11-12 00:54 线上 200 线程全阻塞）。
        //   现把文件信息查询移到版本锁**之外**，全局只保留“文件锁 → 版本锁”单向顺序。
        EIFileInfo file = VFSRoManager.getInstance().getFileInfoByID(fileVersion.getFileId());
        synchronized (IdLocks.version(fileVersion.getVersionID())) {
            if (file != null && !file.getVersionIds().contains(fileVersion.getVersionID())) {
                file.getVersionIds().add(fileVersion.getVersionID());
            }
            if (file != null) {
                file.setUpdateTime(System.currentTimeMillis());
            }
            fileVersion.setModified(true);
        }

        return fileVersion;

    }

    private void deleteVersion(String ID) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        String fileObjectId = null;
        try {
            c = this.getConnection();
            // 先读出版本关联的 FILE_OBJECT_ID (应用层外键 FK_FILE_VERSION_OBJECT 等价)
            // ★ 2026-09-09 修复: 原 try-with-resources 中 executeQuery() 先于 setString 执行,
            // 导致 "No value specified for parameter 1", createFileVersion 全链路落库失败(VFS 假持久化根因)
            try (PreparedStatement q = c.prepareStatement(SQL_SELECT_VERSION_BY_ID)) {
                q.setString(1, ID);
                try (ResultSet rq = q.executeQuery()) {
                    if (rq.next()) fileObjectId = getString(rq, "fileObjectId");
                }
            }
            ps = c.prepareStatement(SQL_DELETE_VERSION_BY_ID);
            ps.setString(1, ID);
            ps.executeUpdate();
            // 级联清理: 若该文件对象不再被任何版本引用, 则删除其 BLOB (等价于 ON DELETE CASCADE)
            if (fileObjectId != null) {
                try (PreparedStatement cnt = c.prepareStatement(
                        "SELECT COUNT(*) FROM VFS_FILE_VERSION WHERE FILE_OBJECT_ID = ?")) {
                    cnt.setString(1, fileObjectId);
                    try (ResultSet rc = cnt.executeQuery()) {
                        if (rc.next() && rc.getInt(1) == 0) {
                            try (PreparedStatement del = c.prepareStatement(
                                    "DELETE FROM VFS_FILE_OBJECT WHERE FILE_OBJECT_ID = ?")) {
                                del.setString(1, fileObjectId);
                                del.executeUpdate();
                            }
                        }
                    }
                }
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }

    public void insert(DBFileVersion fileVersion) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_INSERT_VERSION);
            int idx = 0;
            ps.setString(++idx, fileVersion.getVersionID());
            ps.setString(++idx, fileVersion.getVersionName());
            ps.setString(++idx, fileVersion.getFileId());
            ps.setString(++idx, fileVersion.getPersonId());
            ps.setString(++idx, fileVersion.getFileObjectId());
            ps.setLong(++idx, fileVersion.getCreateTime());
            ps.setString(++idx, fileVersion.getSourceId());
            Integer indexNum = fileVersion.getIndex();
            ps.setInt(++idx, indexNum != null ? indexNum : 0);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }


    public List<FileVersion> getVersionByObjectId(String fileObjectId) {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        List<FileVersion> fileVersionList = new ArrayList<FileVersion>();

        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VERSION_BY_OBJECT_ID);
            ps.setString(1, fileObjectId);
            rs = ps.executeQuery();
            while (rs.next()) {
                DBFileVersion version = this.decodeRow(rs, true);
                fileVersionList.add(version);
            }
        } catch (SQLException e) {
            e.printStackTrace();
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return fileVersionList;
    }


    public FileVersion loadByIndex(String fileId, Integer index) {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        List<FileVersion> fileVersionList = new ArrayList<FileVersion>();

        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VERSION_BY_FILE_AND_INDEX);
            ps.setString(1, fileId);
            ps.setInt(2, index);
            rs = ps.executeQuery();
            while (rs.next()) {
                DBFileVersion version = this.decodeRow(rs, true);
                fileVersionList.add(version);
            }
        } catch (SQLException e) {
            e.printStackTrace();
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return fileVersionList.get(0);
    }

    public boolean delete(String ID) {
        try {
            deleteVersion(ID);
        } catch (VFSException e) {
            e.printStackTrace();
            return false;
        }
        return true;

    }

}
