package net.ooder.vfs.manager.dbimpl;

import net.ooder.RootEunm;
import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.*;
import net.ooder.common.cache.Cache;
import net.ooder.org.conf.OrgConstants;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.VFSFolderNotFoundException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.manager.FolderManager;
import net.ooder.vfs.manager.inner.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFolderManager()")
public class DBFolderManager extends DBBaseManager implements FolderManager {
    static FolderManager manager;

    private static final Logger log = LoggerFactory.getLogger(DBFolderManager.class);

    public static final String THREAD_LOCK = "Thread Lock";

    private static final String FOLDER_BASIC_SQL =
        "SELECT FOLDER_ID AS folderId, NAME AS name, PARENT_ID AS parentId, " +
        "PERSON_ID AS personId, CREATE_TIME AS createTime, UPDATE_TIME AS updateTime, " +
        "PATH AS path, SIZE AS size, IS_RECYCLED AS isRecycled, FOLDER_TYPE AS folderType, " +
        "FOLDER_STATE AS state, DESCRIPTION AS description, HIT AS hit, " +
        "INDEX_NUM AS indexNum, ORDER_NUM AS orderNum, ACTIVITY_INST_ID AS activityInstId, " +
        "SYSID AS sysid, ACTIVITY_INST_HISTORY_ID AS activityInstHistoryId " +
        "FROM VFS_FOLDER";

    private static final String FOLDER_FILE_SQL =
        "SELECT FILE_ID AS fileId FROM VFS_FILE WHERE FOLDER_ID = ?";

    private static final String FOLDER_TOP_SQL =
        "SELECT FOLDER_ID AS folderId FROM VFS_FOLDER WHERE PARENT_ID = 'root'";

    private static final String FOLDER_DELETE_SQL = "DELETE FROM VFS_FOLDER";

    private static final String FOLDER_INSERT_SQL = "INSERT INTO VFS_FOLDER";

    private static final String FOLDER_INSERT_FULL_SQL =
        "INSERT INTO VFS_FOLDER (FOLDER_ID, NAME, PARENT_ID, HIT, IS_RECYCLED, FOLDER_STATE, " +
        "PERSON_ID, FOLDER_TYPE, DESCRIPTION, CREATE_TIME, ORDER_NUM, ACTIVITY_INST_ID, " +
        "SYSID, ACTIVITY_INST_HISTORY_ID, INDEX_NUM, UPDATE_TIME, PATH, SIZE) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";

    private static final String FOLDER_RIGHT_DELETE_SQL = "DELETE FROM VFS_FOLDER_RIGHT";

    private static final String FOLDER_RIGHT_INSERT_SQL = "INSERT INTO VFS_FOLDER_RIGHT";

    private static final String DELETED_FILE_SQL =
        "SELECT FILE_ID AS fileId, NAME AS name, PERSON_ID AS personId, CREATE_TIME AS createTime, " +
        "UPDATE_TIME AS updateTime, DESCRIPTION AS description, FOLDER_ID AS folderId, " +
        "FILE_TYPE AS fileType, IS_RECYCLED AS isRecycled, IS_LOCKED AS isLocked, `RIGHT` AS `right` " +
        "FROM VFS_FILE WHERE FOLDER_ID = ? AND IS_RECYCLED = 1";

    public static FolderManager getInstance() {
        synchronized (THREAD_LOCK) {
            if (manager == null) {
                manager = new DBFolderManager();
            }
        }

        return manager;
    }

    public DBFolderManager() {
        super();
    }

    public EIFolder loadDiskByDB(String diskName) {
        EIFolder folder = null;
        try {
            List<EIFolder> topFolders = loadByWhere(" WHERE " + "PARENT_ID='" + RootEunm.root.toString() + "' and `NAME` ='" + diskName + "'");
            if (topFolders.size() > 0) {
                folder = topFolders.get(0);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
        return folder;
    }

    public List<String> loadTopFolder(ConfigCode sysCode) {
        List<String> topFolderIds = new ArrayList<String>();
        PreparedStatement ps = null;
        ResultSet rs = null;
        Connection c = null;
        try {
            c = getConnection();
            ps = c.prepareStatement(FOLDER_TOP_SQL);
            rs = ps.executeQuery();
            while (rs.next()) {
                topFolderIds.add(rs.getString("folderId"));
            }
        } catch (Exception e) {
            return new ArrayList<String>();
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return topFolderIds;
    }


    public List<DBFolder> loadAll(Integer pageSize) {

        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FOLDER";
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
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }

        List<DBFolder> dbfolders = new ArrayList<DBFolder>();
        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FOLDER", LoadAllFolder.class);

        int page = 0;

        while (page * pageSize < size) {
            page++;
        }

        final CountDownLatch latch = new CountDownLatch(page);
        for (int k = 0; k < page; k++) {

            int end = start + pageSize;
            if (end >= size) {
                end = size;
            }
            service.submit(new LoadAllFolder(start, start + pageSize, dbfolders, latch));
            start = end;
        }


        try {
            latch.await();
        } catch (InterruptedException e) {
            e.printStackTrace();
        }

        log.info("initVfs  load Folder " + (System.currentTimeMillis() - startTime));
        for (EIFolder folder : dbfolders) {
            DBFolder pfolder = (DBFolder) folder.getParent();
            if (pfolder != null) {
                pfolder.setChildIdList_is_initialized(true);
                pfolder.addChildren(folder);
            }
        }

        for (EIFolder folder : dbfolders) {
            VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
            VFSRoManager.getInstance().getFilePathCache().put(folder.getPath(), folder.getID());
        }
        log.info("initVfs  load Folder size=" + size + " cache size=" + size + "time=" + (System.currentTimeMillis() - startTime));

        return dbfolders;
    }

    class LoadAllFolder implements Callable<List<DBFolder>> {

        private final CountDownLatch latch;
        private final List<DBFolder> dbfolders;
        private Integer start;
        private Integer end;

        public LoadAllFolder(Integer start, Integer end, List<DBFolder> dbfolders, CountDownLatch latch) {
            this.start = start;
            this.end = end;
            this.latch = latch;
            this.dbfolders = dbfolders;

        }

        @Override
        public List<DBFolder> call() throws Exception {
            List<DBFolder> result = loadFolder(start, end);
            return result;
        }

        private List<DBFolder> loadFolder(Integer start, Integer end) {

            List<DBFolder> cachedbfolders = new ArrayList<DBFolder>();
            ResultSet rs = null;
            String strSql = FOLDER_BASIC_SQL + " LIMIT ? OFFSET ?";
            PreparedStatement ps = null;
            Connection c = null;
            try {
                c = getConnection();
                ps = c.prepareStatement(strSql);
                ps.setInt(1, end - start);
                ps.setInt(2, start);
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFolder folder = DBFolderManager.this.decodeRow(rs, true);
                    cachedbfolders.add(folder);
                    VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
                }

            } catch (SQLException e) {
                e.printStackTrace();
                log.error("strSql: " + strSql);
            } finally {
                getManager().close(ps);
                getManager().close(rs);
                freeConnection(c);
            }

            synchronized (dbfolders) {
                dbfolders.addAll(cachedbfolders);
            }
            latch.countDown();
            return cachedbfolders;
        }

    }

    class ReloadFolder implements Runnable {
        DBFolder folder;
        private Boolean hasLoadBase;
        private Boolean hasLoadChiled;
        private Boolean hasLoadFiles;

        ReloadFolder(DBFolder folder, Boolean hasLoadBase, Boolean hasLoadChiled, Boolean hasLoadFiles) {
            this.folder = folder;
            this.hasLoadBase = hasLoadBase;
            this.hasLoadChiled = hasLoadChiled;
            this.hasLoadFiles = hasLoadFiles;
        }

        public void run() {
            try {
                if (hasLoadBase) {
                    folder = loadBasic(folder.getID());
                    log.info("end loadBasic[" + folder.getName() + "]");
                }

                if (hasLoadChiled && folder != null) {
                    loadChildren(folder);
                    log.info("end loadChildren[" + folder.getName() + "]");
                }
                if (hasLoadFiles && folder != null) {
                    loadFiles(folder);
                    List fileList = folder.getFileList();
                    for (int k = 0; k < fileList.size(); k++) {
                        EIFileInfo file = (EIFileInfo) fileList.get(k);
                        if (file != null) {
                            file.setModified(false);
                        }

                    }

                    log.info("end loadFiles[" + folder.getName() + "]");
                }
            } catch (VFSException e) {
                e.printStackTrace();
            }


        }
    }

    class LoadFolder implements Callable<EIFolder> {
        String folderId;

        LoadFolder(String folderId) {
            this.folderId = folderId;

        }

        @Override
        public EIFolder call() throws Exception {
            return loadBasic(folderId);
        }

    }

    class LoadFile implements Callable<EIFolder> {
        DBFolder folder;

        LoadFile(DBFolder folder) {
            this.folder = folder;

        }

        @Override
        public EIFolder call() throws Exception {
            loadFilesFromDb(folder);
            return folder;
        }

    }

    class CommitFolder implements Runnable {
        EIFolder folder;

        CommitFolder(EIFolder folder) {
            this.folder = folder;
        }

        public void run() {
            try {
                deleteFolder(folder.getID());
                VFSRoManager.getInstance().getFilePathCache().remove(folder.getPath());
                insert(folder);


            } catch (VFSException e1) {
                e1.printStackTrace();
            }

        }
    }

    class CreateFileTask implements Callable<EIFileInfo> {

        private EIFolder folder;
        private String name;

        CreateFileTask(EIFolder folder, String name) {
            this.folder = folder;
            this.name = name;
        }


        @Override
        public EIFileInfo call() {

            String path = folder.getPath() + name;

            List<EIFileInfo> childList = folder.getFileList();
            for (EIFileInfo fileInfo : childList) {
                if (fileInfo != null && name.equals(fileInfo.getName())) {
                    VFSRoManager.getInstance().getFileCache().put(fileInfo.getID(), fileInfo);
                    VFSRoManager.getInstance().getFilePathCache().put(fileInfo.getPath(), fileInfo.getID());
                    return fileInfo;
                }
            }

            EIFileInfo file = null;
            try {
                file = VFSRoManager.getInstance().getFileInfoByPath(path);
            } catch (VFSFolderNotFoundException e) {
            }
            if (file == null) {
                file = new DBFileInfo();
                file.setFolderId(folder.getID());
                file.setID(UUID.randomUUID().toString());
                file.setName(name);
                file.setPath(folder.getPath() + file.getName());
                folder.addFileInfo(file);
                file.setModified(true);
                VFSRoManager.getInstance().getFileCache().put(file.getID(), file);
                VFSRoManager.getInstance().getFilePathCache().put(file.getPath(), file.getID());
                file.createFileVersion();

            }


            return file;

        }

    }

    class CreateFolder implements Callable<EIFolder> {
        private final String description;
        private final String personId;
        EIFolder pfolder;
        private String name;

        public CreateFolder(DBFolder pfolder, String name, String descrition, String personId) {
            this.pfolder = pfolder;
            this.name = name;
            this.description = descrition;
            this.personId = personId;
        }

        @Override
        public EIFolder call() {
            DBFolder folder = null;
            try {
                String rawChildPath = pfolder.getPath() + name + "/";
                // ★ 修复(2026-08-29): 缓存 key 归一为无前导斜杠路径, 与 getFolderByPath 规范化一致
                String normChildPath = rawChildPath;
                while (normChildPath.startsWith("/")) {
                    normChildPath = normChildPath.substring(1);
                }
                String id = (String) VFSRoManager.getInstance().getFilePathCache().get(normChildPath);
                if (id == null || VFSRoManager.getInstance().getFolderCache().get(id) == null) {
                    if (name != null && !name.equals("")) {
                        folder = new DBFolder();
                        folder.setName(name);
                        folder.setDescription(description);
                        folder.setCreateTime(System.currentTimeMillis());
                        folder.setIndex(1);
                        folder.setPersonId(personId);
                        save(folder);
                        if (pfolder != null) {
                            folder.setParentId(pfolder.getID());
                            // ★ S1-d(2026-11-15)：原 addChildren() 会先 prepareChildren()
                            //   ⇒ 新建一个流程目录就把 BPM 的 6436 个子目录全量物化一遍。
                            //   新目录只需登记自己的 id，等真正遍历子目录时再从库加载。
                            if (pfolder instanceof DBFolder) {
                                ((DBFolder) pfolder).addChildrenIDQuietly(folder.getID());
                            } else {
                                pfolder.addChildren(folder);
                            }
                        }
                        insert(folder);
                        VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
                        VFSRoManager.getInstance().getFilePathCache().put(normChildPath, folder.getID());

                    }

                } else {
                    folder = (DBFolder) VFSRoManager.getInstance().getFolderByID(id);
                }
            } catch (VFSException e) {
                log.error("[CreateFolder] VFSException: parent=" + (pfolder != null ? pfolder.getPath() : "null") + " name=" + name, e);
            } catch (VFSFolderNotFoundException e) {
                log.error("[CreateFolder] VFSFolderNotFoundException: parent=" + (pfolder != null ? pfolder.getPath() : "null") + " name=" + name, e);
            } catch (Throwable e) {
                // ★ 兜底: 捕获所有其它异常(RuntimeException/SQLException), 输出真实失败原因
                log.error("[CreateFolder] 未知异常: parent=" + (pfolder != null ? pfolder.getPath() : "null") + " name=" + name, e);
            }

            return folder;

        }
    }

    public void reLoad(DBFolder folder, Boolean hasLoadBase, Boolean hasLoadChiled, Boolean hasLoadFiles) {
        String id = folder.getID();

        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(folder.getPath(), ReloadFolder.class);
        try {
            service.submit(new ReloadFolder(folder, hasLoadBase, hasLoadChiled, hasLoadFiles)).get();

        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }

    }

    public List<EIFolder> searchFolder(Condition condition, Filter filter) throws JDSException {
        String where = "";
        if (condition != null) {
            String conditionStr = condition.makeConditionString();
            if (conditionStr != null && !conditionStr.equals("")) {
                where = " where " + conditionStr;
            }
        }
        List<EIFolder> objList = this.loadByWhere(where);
        Iterator<EIFolder> it = objList.iterator();
        List result;

        if (filter == null) {
            result = objList;
        } else {
            result = new ArrayList();
            for (; it.hasNext(); ) {
                EIFolder inst = it.next();
                if (filter.filterObject(inst, OrgConstants.VFSCONFIG_KEY.getType())) {
                    result.add(inst);
                }
            }
        }

        List unObjList = new DBFolderList(result);

        return Collections.unmodifiableList(unObjList);

    }

    public EIFolder loadById(String folderId) throws VFSFolderNotFoundException {
        EIFolder folder = null;
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(folderId, LoadFolder.class);
        try {
            folder = service.submit(new LoadFolder(folderId)).get();
        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }

        return folder;
    }

    public List<EIFolder> loadByWhere(String where) throws JDSException {
        Connection c = null;
        PreparedStatement ps = null;
        List<EIFolder> objList = new ArrayList<EIFolder>();
        ResultSet rs = null;
        String strSql = FOLDER_BASIC_SQL + " " + where;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            rs = ps.executeQuery();
            if (rs.next()) {
                EIFolder folder = this.decodeRow(rs, false);
                objList.add(folder);
            }
        } catch (SQLException e) {
            throw new JDSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }

        return objList;

    }

    /**
     * ★ 2026-11-15 S1-a（路径解析快路径）：按完整路径直查，走 {@code idx_vfs_folder_path}。
     *
     * <p><b>背景</b>：{@code VFSRoManager.getFolderByPath} 在缓存 miss 时只能靠
     * "取父目录 → getChildrenList() → 线性扫描"。父目录是 {@code form/myspace/BPM/} 时，
     * 一次解析要把 6436 个子目录全部物化成 DBFolder（N+1），单次 7~19s，
     * 直接叠加在 {@code newProcess → flow_start} 主链上（线程栈实证）。</p>
     *
     * <p><b>口径</b>：先做一次索引点查；命中即回填 folderCache/filePathCache 并返回；
     * 未命中返回 null（由调用方决定是否走旧兜底），不抛异常。</p>
     */
    public EIFolder getFolderByPathExact(String path) throws VFSException {
        if (path == null || path.isEmpty()) {
            return null;
        }
        PreparedStatement ps = null;
        Connection c = null;
        ResultSet rs = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_BASIC_SQL
                    + " WHERE PATH = ? AND IS_RECYCLED = 0 ORDER BY CREATE_TIME DESC LIMIT 1");
            ps.setString(1, path);
            rs = ps.executeQuery();
            if (rs.next()) {
                DBFolder folder = decodeRow(rs, true);
                VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
                VFSRoManager.getInstance().getFilePathCache().put(path, folder.getID());
                return folder;
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return null;
    }

    /**
     * ★ 2026-11-15 S1-b（子目录点查）：按父目录 + 名称查一行，走 {@code idx_vfs_folder_parent}。
     *
     * <p>用于确认"该子目录是否已存在"，替代"先把父目录全部子节点拉下来再线性比对"。
     * 未命中返回 null。</p>
     */
    public EIFolder getChildByName(String parentId, String name) throws VFSException {
        if (parentId == null || name == null || name.isEmpty()) {
            return null;
        }
        PreparedStatement ps = null;
        Connection c = null;
        ResultSet rs = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_BASIC_SQL
                    + " WHERE PARENT_ID = ? AND NAME = ? AND IS_RECYCLED = 0 ORDER BY CREATE_TIME DESC LIMIT 1");
            ps.setString(1, parentId);
            ps.setString(2, name);
            rs = ps.executeQuery();
            if (rs.next()) {
                DBFolder folder = decodeRow(rs, true);
                VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
                if (folder.getPath() != null) {
                    VFSRoManager.getInstance().getFilePathCache().put(folder.getPath(), folder.getID());
                }
                return folder;
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return null;
    }

    public List<EIFolder> getPersonDeletedFolder(String personId) throws VFSException {

        ResultSet rs = null;
        String strSql = FOLDER_BASIC_SQL + " WHERE PERSON_ID = ? AND PARENT_ID NOT IN (SELECT FOLDER_ID FROM VFS_FOLDER WHERE IS_RECYCLED=1) AND IS_RECYCLED = 1";
        Connection c = null;
        PreparedStatement ps = null;
        List<EIFolder> folderList = new ArrayList<EIFolder>();
        try {

            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, personId);

            rs = ps.executeQuery();
            while (rs.next()) {
                EIFolder folder = this.decodeRow(rs, true);
                folderList.add(folder);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return folderList;
    }

    public void prepareCache(List ids) {
        StringBuffer sqlWhere = new StringBuffer(" WHERE FOLDER_ID IN (");
        int andCount = 0;

        Cache<String, EIFolder> cache = VFSRoManager.getInstance().getFolderCache();
        for (int i = 0; i < ids.size(); i++) {
            String uuid = (String) ids.get(i);
            if (cache.containsKey(uuid) == false) {
                if (andCount > 0) {
                    sqlWhere.append(",");
                }
                sqlWhere.append(" '" + uuid + "'");
                andCount++;
            }
        }
        if (andCount > 0) {
            sqlWhere.append(") ");
            List<EIFolder> list = null;
            try {
                list = loadByWhere(sqlWhere.toString());
            } catch (JDSException e) {
                log.error("prefetch the folder  fail! Where Sql: " + sqlWhere.toString());
                log.error("SqlException is ", e);
                return;
            }
            for (int i = 0; i < list.size(); i++) {
                EIFolder pd = list.get(i);
                putToCache(pd.getID(), pd);
            }
        }
    }

    private void putToCache(String uuid, EIFolder msgInst) {
        Cache<String, EIFolder> cache = VFSRoManager.getInstance().getFolderCache();
        synchronized (uuid.intern()) {
            if (!cache.containsKey(uuid)) {
                cache.put(uuid, msgInst);
            }
        }
    }

    class LoadChild implements Runnable {

        private DBFolder pfolder;

        LoadChild(DBFolder pfolder) {
            this.pfolder = pfolder;
        }

        @Override
        public void run() {
            try {
                loadChildrenFromDb(pfolder);

            } catch (VFSException e) {
                e.printStackTrace();
            }

        }

    }

    public List<EIFolder> loadChildren(DBFolder folder) throws VFSException {
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(folder.getID(), CreateFolder.class);
        try {
            service.submit(new LoadChild(folder)).get();
        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }
        return folder.getChildrenList();
    }

    private void loadChildrenFromDb(DBFolder folder) throws VFSException {

        ResultSet rs = null;
        String strSql = FOLDER_BASIC_SQL + " WHERE PARENT_ID = ? AND PARENT_ID != FOLDER_ID ORDER BY CREATE_TIME DESC";
        PreparedStatement ps = null;
        Connection c = null;

        folder.setChildIdList_is_initialized(true);
        folder.setChildIdList(null);
        Map<String, String> nameMap = new HashMap<String, String>();
        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, folder.getID());
            rs = ps.executeQuery();
            while (rs.next()) {

                String name = getString(rs, "name");
                if (!nameMap.containsKey(name)) {
                    nameMap.put(name, getString(rs, "folderId"));
                    folder.addChildrenID(getString(rs, "folderId"));
                }

            }

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }

    }

    public List<EIFileInfo> loadFiles(DBFolder folder) throws VFSException {

        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(folder.getID(), LoadFile.class);
        try {
            folder = (DBFolder) service.submit(new LoadFile(folder)).get();

        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }
        return folder.getFileList();
    }

    private void loadFilesFromDb(DBFolder folder) throws VFSException {
        folder.setFileIdList_is_initialized(true);
        folder.setFileIdList(null);
        ResultSet rs = null;
        String strSql = FOLDER_FILE_SQL;
        Map<String, String> nameMap = new HashMap<String, String>();
        PreparedStatement ps = null;
        Connection c = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, folder.getID());
            rs = ps.executeQuery();
            while (rs.next()) {
                folder.addFileInfo(getString(rs, "fileId"));

            }

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }

    }

    public DBFolder decodeRow(ResultSet rs, Boolean all) {
        DBFolder folder = new DBFolder();
        String foldeId = getString(rs, "folderId");
        folder.setID(foldeId);

        if (all != null && all) {
            String name = getString(rs, "name");
            String parentId = getString(rs, "parentId");
            String personId = getString(rs, "personId");
            String descrition = getString(rs, "description");
            int index = getInt(rs, "indexNum");
            int recycle = getInt(rs, "isRecycled");

            long updateTime = getLong(rs, "updateTime");
            String folderType = getString(rs, "folderType");
            long createTime = getLong(rs, "createTime");

            folder.setName(name);
            folder.setParentId(parentId);
            FolderType parsedType = FolderType.fromType(folderType);
            log.debug("[VFS-DEBUG] DBFolderManager.decodeRow: folderId={}, folderTypeStr={}, parsedType={}", foldeId, folderType, parsedType);
            folder.setFolderType(parsedType);
            folder.setPersonId(personId);
            folder.setDescription(descrition);
            folder.setIndex(index);
            folder.setRecycle(recycle);
            folder.setUpdateTime(updateTime);
            folder.setCreateTime(createTime);
            int hit = getInt(rs, "hit");
            folder.setHit(hit);

            String activityInstId = getString(rs, "activityInstId");
            folder.setActivityInstId(activityInstId);

            String activityInstHistoryId = getString(rs, "activityInstHistoryId");
            folder.setActivityInstHistoryId(activityInstHistoryId);

            String sysid = getString(rs, "sysid");
            folder.setSysid(sysid);

            int orderNum = getInt(rs, "orderNum");
            folder.setOrderNum(orderNum);
            String state = getString(rs, "state");
            folder.setState(FolderState.fromType(state));

            String path = getString(rs, "path");
            folder.setPath(path);

            folder.setModified(false);
            folder.setInitialized(true);

        }

        return folder;
    }

    private DBFolder loadBasic(String folderId) throws VFSException {
        DBFolder folder = null;
        ResultSet rs = null;
        String strSql = FOLDER_BASIC_SQL + " WHERE FOLDER_ID = ?";

        PreparedStatement ps = null;
        Connection c = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, folderId);

            rs = ps.executeQuery();
            if (rs.next()) {
                folder = decodeRow(rs, true);
                VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
                if (folder.getPath() != null && folder.getRecycle() == 0) {
                    VFSRoManager.getInstance().getFilePathCache().put(folder.getPath(), folder.getID());
                }
            }

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }

        return folder;
    }

    private synchronized DBFolder save(DBFolder folder) throws VFSFolderNotFoundException {
        EIFolder pfolder = null;
        try {
            pfolder = VFSRoManager.getInstance().getFolderByID(folder.getParentId());
        } catch (VFSFolderNotFoundException e) {
            throw new VFSFolderNotFoundException("folder  parentId ont found parentID=[" + folder.getParentId() + "]");
        }

        VFSRoManager.getInstance().getFolderCache().put(folder.getID(), folder);
        if (pfolder != null) {
            synchronized (folder.getParentId().intern()) {
                // ★ S1-d(2026-11-15)：原 getChildIdList() 会先 prepareChildren()（全量加载父目录子节点），
                //   这里只登记 id，不触发加载。
                if (pfolder instanceof DBFolder) {
                    ((DBFolder) pfolder).addChildrenIDQuietly(folder.getID());
                } else if (!pfolder.getChildIdList().contains(folder.getID())) {
                    pfolder.getChildIdList().add(folder.getID());
                }
            }
        }
        folder.setModified(true);
        return folder;
    }

    public void remove(String folderId) throws VFSFolderNotFoundException {
        if (VFSRoManager.getInstance().getFolderCache().containsKey(folderId)) {
            Object obj = VFSRoManager.getInstance().getFolderCache().get(folderId);
            if (obj == null) {
                return;
            }
            if (obj != null && obj instanceof String) {
                VFSRoManager.getInstance().getFolderCache().remove(folderId);
                return;
            }
            EIFolder folder = null;
            try {
                folder = VFSRoManager.getInstance().getFolderByID(folder.getParentId());
            } catch (VFSFolderNotFoundException e) {
                throw new VFSFolderNotFoundException("folder  parentId ont found parentID=[" + folder.getParentId() + "]");
            }
            if (folder.getParent() != null) {
                synchronized (folder.getParent().getID().intern()) {
                    folder.getParent().getChildIdList().remove(folder.getID());
                }
                synchronized (folderId) {
                    VFSRoManager.getInstance().getFolderCache().remove(folderId);
                    VFSRoManager.getInstance().getFilePathCache().remove(folder.getPath());
                }
            }
        }
    }

    private void deleteFolder(String folderId) throws VFSException {
        PreparedStatement ps = null;
        Connection c = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_DELETE_SQL + " WHERE FOLDER_ID = ?");
            ps.setString(1, folderId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }

    private void insert(EIFolder folder) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_INSERT_FULL_SQL);
            int idx = 0;
            ps.setString(++idx, folder.getID());
            ps.setString(++idx, folder.getName());
            ps.setString(++idx, folder.getParentId());
            ps.setInt(++idx, folder.getHit());
            ps.setInt(++idx, folder.getRecycle());
            ps.setString(++idx, folder.getState().getType());
            ps.setString(++idx, folder.getPersonId());
            log.debug("[VFS-DEBUG] DBFolderManager.insert: folderId=" + folder.getID() + ", path=" + folder.getPath() + ", folderType=" + folder.getFolderType() + " (class=" + (folder.getFolderType() != null ? folder.getFolderType().getClass().getName() : "null") + ")");
            ps.setString(++idx, folder.getFolderType().getType());
            ps.setString(++idx, folder.getDescription());
            ps.setLong(++idx, folder.getCreateTime());
            ps.setLong(++idx, folder.getOrderNum());
            ps.setString(++idx, folder.getActivityInstId());
            ps.setString(++idx, folder.getSysid());
            ps.setString(++idx, folder.getActivityInstHistoryId());
            ps.setInt(++idx, folder.getIndex());
            ps.setLong(++idx, folder.getUpdateTime());
            ps.setString(++idx, folder.getPath());
            ps.setLong(++idx, ((DBFolder) folder).getFolderSize());
            ps.executeUpdate();

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }

    public void commit(EIFolder folder) throws VFSException {
        if (folder.isModified()) {
            folder.setModified(false);
            ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(folder.getPath(), CommitFolder.class);
            try {
                service.submit(new CommitFolder(folder)).get();
            } catch (Throwable e) {
                e.printStackTrace();
            } finally {
                service.shutdownNow();
            }


        }

    }

    class DelFolderTask implements Callable<Integer> {
        private String[] folderIds;

        public DelFolderTask(String[] folderIds) {
            this.folderIds = folderIds;
        }

        @Override
        public Integer call() throws Exception {
            String _sql = FOLDER_DELETE_SQL + " WHERE FOLDER_ID IN " + preparePlaceHolders(folderIds);
            Connection c = null;
            PreparedStatement ps = null;
            try {
                c = DBFolderManager.this.getConnection();
                ps = c.prepareStatement(_sql);
                ps.executeUpdate();
                ps.close();
                for (String id : folderIds) {
                    VFSRoManager.getInstance().getFolderCache().remove(id);
                }

            } catch (SQLException e) {
                throw new VFSException(e);
            } finally {
                getManager().close(ps);
                freeConnection(c);
            }
            return folderIds.length;
        }
    }


    public void deleteFolderIds(String... folderIds) throws VFSException {
        String[] delfolderIds = folderIds;
        String[] otherFoleIds = null;
        if (folderIds.length > 999) {
            for (String folederId : folderIds) {
                delfolderIds = Arrays.copyOf(folderIds, 999);
                otherFoleIds = Arrays.copyOfRange(folderIds, 999, folderIds.length);
            }
        }

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FOLDER_DELETE", DelFolderTask.class);
        service.submit(new DelFolderTask(delfolderIds));

        if (otherFoleIds != null) {
            deleteFolderIds(otherFoleIds);
        }
    }

    private String preparePlaceHolders(String... ids) {
        StringBuilder builder = new StringBuilder();
        builder.append("(");
        for (int i = 0; i < ids.length; i++) {
            if (i < ids.length - 1) {
                builder.append("'").append(ids[i]).append("'").append(",");
            } else {
                builder.append("'").append(ids[i]).append("'");
            }
        }
        builder.append(")");
        return builder.toString();
    }

    public EIFolder createFolder(DBFolder pfolder, String name, String descrition, String personId) throws VFSFolderNotFoundException {

        EIFolder folder = null;
        String path = pfolder.getPath() + name + "/";
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(path, CreateFolder.class);
        try {
            folder = service.submit(new CreateFolder(pfolder, name, descrition, personId)).get();
        } catch (InterruptedException e) {
            log.error("[createFolder] InterruptedException: parent=" + (pfolder != null ? pfolder.getPath() : "null") + " name=" + name, e);
        } catch (ExecutionException e) {
            log.error("[createFolder] ExecutionException: parent=" + (pfolder != null ? pfolder.getPath() : "null") + " name=" + name, e);
        } finally {
            service.shutdown();
        }

        return folder;
    }

    public void delete(String folderId) {

        try {
            deleteFolder(folderId);
            synchronized (folderId.intern()) {
                VFSRoManager.getInstance().getFolderCache().remove(folderId);
            }
        } catch (VFSException e) {
            e.printStackTrace();
        }

    }

    public List<EIFolder> getDeletedChildrenList(String folderID) throws VFSException {

        ResultSet rs = null;
        String strSql = FOLDER_BASIC_SQL + " WHERE PARENT_ID = ? AND IS_RECYCLED = 1";
        Connection c = null;
        PreparedStatement ps = null;

        List<EIFolder> folderList = null;
        try {
            c = getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, folderID);

            rs = ps.executeQuery();
            folderList = new ArrayList<EIFolder>();
            while (rs.next()) {
                DBFolder folder = new DBFolder();
                String folderId = getString(rs, "folderId");
                String personId = getString(rs, "personId");
                String name = getString(rs, "name");
                String parentId = getString(rs, "parentId");
                String descrition = getString(rs, "description");
                long updateTime = getLong(rs, "updateTime");
                long createTime = getLong(rs, "createTime");

                folder.setActivityInstId(getString(rs, "activityInstId"));
                folder.setSysid(getString(rs, "sysid"));
                folder.setActivityInstHistoryId(getString(rs, "activityInstHistoryId"));

                folder.setID(folderId);
                folder.setName(name);
                folder.setParentId(parentId);
                folder.setDescription(descrition);
                folder.setPersonId(personId);
                folder.setUpdateTime(updateTime);
                folder.setCreateTime(createTime);
                folderList.add(folder);
                folder.setModified(false);
                folder.setInitialized(true);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return folderList;
    }

    public List<EIFileInfo> getDeletedFileList(String folderID) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        ResultSet rs = null;
        String strSql = DELETED_FILE_SQL;
        List<EIFileInfo> fileList = null;

        try {
            c = getConnection();
            ps = c.prepareStatement(strSql);
            ps.setString(1, folderID);
            rs = ps.executeQuery();
            fileList = new ArrayList<EIFileInfo>();
            while (rs.next()) {
                EIFileInfo file = new DBFileInfo();
                String personId = getString(rs, "personId");
                long createTime = getLong(rs, "createTime");
                String descrition = getString(rs, "description");
                long updateTime = getLong(rs, "updateTime");
                String fileId = getString(rs, "fileId");
                String folderId = getString(rs, "folderId");
                int fileType = getInt(rs, "fileType");
                String name = getString(rs, "name");
                int isRecycled = getInt(rs, "isRecycled");
                int isLocked = getInt(rs, "isLocked");
                String right = getString(rs, "right");

                file.setIsRecycled(isRecycled);
                file.setIsLocked(isLocked);
                file.setFileId(fileId);
                file.setName(name);
                file.setFileType(fileType);
                file.setRight(right);
                file.setFolderId(folderId);
                file.setPersonId(personId);
                file.setUpdateTime(updateTime);
                file.setDescription(descrition);
                file.setCreateTime(createTime);
                file.setModified(false);
                fileList.add(file);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            getManager().close(rs);
            freeConnection(c);
        }
        return fileList;
    }

    public EIFileInfo createFile(EIFolder pfolder, String name) {
        EIFileInfo file = null;
        String path = pfolder.getPath() + name;
        synchronized (path) {
            ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(path, CreateFileTask.class);
            try {
                file = service.submit(new CreateFileTask(pfolder, name)).get();
            } catch (InterruptedException e) {
                e.printStackTrace();
            } catch (ExecutionException e) {
                e.printStackTrace();
            } finally {
                service.shutdown();
            }
        }


        return file;
    }

    public void deleteRight(String folderId, String roleId) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_RIGHT_DELETE_SQL + " WHERE FOLDER_ID = ? AND ROLE_ID = ?");
            ps.setString(1, folderId);
            ps.setString(2, roleId);
            ps.executeUpdate();
            ps.close();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    @Override
    public void addRight(DBFolderRight right) throws VFSException {
        this.deleteRight(right.getFolderId(), right.getRoleId());
        this.insertRight(right);
    }


    private void insertRight(DBFolderRight right) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FOLDER_RIGHT_INSERT_SQL + " (FOLDER_ID, ROLE_ID, TYPE) VALUES (?,?,?)");
            ps.setString(1, right.getFolderId());
            ps.setString(2, right.getRoleId());
            ps.setInt(3, right.getType());
            ps.executeUpdate();

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }


}
