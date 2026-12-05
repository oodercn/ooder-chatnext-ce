package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.*;
import net.ooder.common.cache.Cache;
import net.ooder.vfs.FileVersion;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.VFSFileNotFoundException;
import net.ooder.vfs.VFSFolderNotFoundException;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.manager.FileInfoManager;
import net.ooder.vfs.manager.FileVersionManager;
import net.ooder.vfs.manager.inner.*;
import net.ooder.web.RemoteConnectionManager;

import java.io.FileNotFoundException;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.concurrent.*;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileInfoManager()")
public class DBFileInfoManager extends DBBaseManager implements FileInfoManager {
    static DBFileInfoManager manager;

    private boolean cacheEnabled;

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileInfoManager.class);

    private FileVersionManager versionManager;

    private static final String FILE_BASIC_SQL =
        "SELECT FILE_ID AS fileId, NAME AS name, FOLDER_ID AS folderId, " +
        "PERSON_ID AS personId, CREATE_TIME AS createTime, UPDATE_TIME AS updateTime, " +
        "DESCRIPTION AS description, FILE_TYPE AS fileType, IS_RECYCLED AS isRecycled, " +
        "IS_LOCKED AS isLocked, `RIGHT` AS `right`, ACTIVITY_INST_ID AS activityInstId, " +
        "HASH AS hash, LENGTH AS length, SYSID AS sysid, HISTROY_ID AS histroyId FROM VFS_FILE";

    private static final String FILE_LINK_BASIC_SQL =
        "SELECT LINK_ID AS linkId FROM VFS_FILE_LINK";

    private static final String FILE_VERSION_BASIC_SQL =
        "SELECT VERSION_ID AS versionId FROM VFS_FILE_VERSION";

    private static final String FILE_INSERT_SQL =
        "INSERT INTO VFS_FILE(FILE_ID, NAME, FOLDER_ID, PERSON_ID, FILE_TYPE, " +
        "IS_RECYCLED, IS_LOCKED, DESCRIPTION, CREATE_TIME, `RIGHT`, UPDATE_TIME, " +
        "ACTIVITY_INST_ID, SYSID, HISTROY_ID) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)";

    private static final String FILE_DELETE_BY_ID_SQL = "DELETE FROM VFS_FILE WHERE FILE_ID=?";

    private static final String FILE_BROWSER_RIGHT_INSERT_SQL =
        "INSERT INTO VFS_FILE_BROWSER_RIGHT(FILE_ID, ROLE_ID, TYPE) VALUES (?,?,?)";

    private static final String FILE_BROWSER_RIGHT_DELETE_SQL =
        "DELETE FROM VFS_FILE_BROWSER_RIGHT WHERE FILE_ID=? AND ROLE_ID=?";


    public static FileInfoManager getInstance() {
        if (manager == null) {
            manager = new DBFileInfoManager();
        }
        return manager;
    }


    class CommitFileInfo implements Runnable {
        private boolean update = false;
        EIFileInfo fileInfo;

        CommitFileInfo(EIFileInfo fileInfo, boolean update) {
            this.fileInfo = fileInfo;
            this.update = update;
        }

        public void run() {
            try {
                commitFileInfo(fileInfo, update);
                VFSRoManager.getInstance().getFilePathCache().remove(fileInfo.getPath());
                List<FileVersion> versionList = fileInfo.getVersionList();
                for (int k = 0; k < versionList.size(); k++) {
                    DBFileVersion fileVersion = (DBFileVersion) versionList.get(k);
                    if (fileVersion.isModified()) {
                        versionManager.commit(fileVersion);
                    }
                }
            } catch (VFSException e) {
                e.printStackTrace();
            }
        }
    }

    class LoadFileInfo implements Callable<EIFileInfo> {
        String fileId;

        LoadFileInfo(String fileId) {
            this.fileId = fileId;
        }

        @Override
        public EIFileInfo call() throws Exception {
            return loadFromDb(fileId);
        }
    }

    class LoadVersion implements Callable<EIFileInfo> {
        EIFileInfo fileInfo;

        LoadVersion(EIFileInfo fileInfo) {
            this.fileInfo = fileInfo;
        }

        @Override
        public EIFileInfo call() throws Exception {
            if (!fileInfo.isFileIdVersionList_is_initialized()) {
                fileInfo = loadVersionfromDb(fileInfo);
                fileInfo.setFileIdVersionList_is_initialized(true);
            }
            return fileInfo;
        }
    }


    public List<DBFileInfo> loadAll(Integer pageSize) {
        List<DBFileInfo> dbFileInfos = new ArrayList<DBFileInfo>();

        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FILE";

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

        ExecutorService service = RemoteConnectionManager.getConntctionService("VFS_FILE");
        int page = 0;
        while (page * pageSize < size) {
            page++;
        }

        List<LoadAllFile<List<DBFileInfo>>> tasks = new ArrayList<LoadAllFile<List<DBFileInfo>>>();
        final CountDownLatch latch = new CountDownLatch(page);
        for (int k = 0; k < page; k++) {
            int end = start + pageSize;
            if (end >= size) {
                end = size;
            }
            tasks.add(new LoadAllFile(start, end, latch));
            start = end;
        }


        try {
            List<Future<List<DBFileInfo>>> futures = service.invokeAll(tasks);
            for (Future<List<DBFileInfo>> future : futures) {
                List<DBFileInfo> fileInfos = future.get();
                dbFileInfos.addAll(fileInfos);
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

        log.info("initVfs  load File " + (System.currentTimeMillis() - startTime));

        return dbFileInfos;
    }


    class LoadAllFile<T extends List<DBFileInfo>> implements Callable<T> {


        private Integer start;
        private Integer end;
        private CountDownLatch latch;

        private Map<String, List<String>> folderidMap = new HashMap<>();


        public LoadAllFile(Integer start, Integer end, CountDownLatch latch) {
            this.start = start;
            this.end = end;
            this.latch = latch;

        }

        public T call() {
            return loadFile(start, end);
        }

        private T loadFile(Integer start, Integer end) {
            ResultSet rs = null;
            String strSql;
            PreparedStatement ps = null;
            Connection c = null;

            T objs = (T) new ArrayList<DBFileInfo>();
            try {
                strSql = FILE_BASIC_SQL + " LIMIT " + end + " OFFSET " + start;
                c = getConnection();
                ps = c.prepareStatement(strSql);
                if (ps.execute()) {
                    rs = ps.executeQuery();
                    while (rs.next()) {
                        EIFileInfo fileInfo = null;
                        try {
                            fileInfo = decodeRow(rs, true);
                            objs.add((DBFileInfo) fileInfo);
                            VFSRoManager.getInstance().getFileCache().put(fileInfo.getID(), fileInfo);
                        } catch (VFSFileNotFoundException e) {
                            e.printStackTrace();
                        }
                    }
                    rs.close();
                }


                log.info("end init");
            } catch (SQLException e) {
                e.printStackTrace();
            } finally {
                log.info("initVfs  load FileInfo end" + start + "=========end " + end);
                getManager().close(ps, rs);
                freeConnection(c);
            }

            for (EIFileInfo fileInfo : objs) {
                String path = fileInfo.getPath();
                if (path != null) {
                    VFSRoManager.getInstance().getFilePathCache().put(path, fileInfo.getID());
                }
            }
            latch.countDown();
            return objs;
        }

    }

    public DBFileInfoManager() {
        String enabled = CommonConfig.getValue(ConfigCode.vfs + ".cache.enabled");
        this.versionManager = DBFileVersionManager.getInstance();
        this.cacheEnabled = Boolean.valueOf(enabled).booleanValue();
    }

    public EIFileInfo loadById(String fileId) {
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(fileId, LoadFileInfo.class);
        EIFileInfo file = null;
        try {
            file = service.submit(new LoadFileInfo(fileId)).get();

        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }
        return file;

    }

    public List<EIFileInfo> searchFile(Condition condition, Filter filter) throws JDSException {
        String where = "";
        if (condition != null) {
            String conditionStr = condition.makeConditionString();
            if (conditionStr != null && !conditionStr.equals("")) {
                where = " where " + conditionStr;
            }
        }
        List<EIFileInfo> fileList = this.loadByWhere(where);
        Iterator<EIFileInfo> it = fileList.iterator();
        List result;

        if (filter == null) {
            result = fileList;
        } else {
            result = new ArrayList();
            for (; it.hasNext(); ) {
                EIFileInfo inst = it.next();
                if (filter.filterObject(inst, ConfigCode.vfs.getType())) {
                    result.add(inst);
                }
            }
        }

        List unFileList = new DBFileInfoList(result);

        return Collections.unmodifiableList(unFileList);

    }

    public List<EIFileInfo> getPersonDeletedFile(String personId) throws VFSException, VFSFileNotFoundException {
        ResultSet rs = null;
        String strSql;
        Connection c = null;
        PreparedStatement ps = null;
        List<EIFileInfo> fileList = new ArrayList<EIFileInfo>();
        strSql = FILE_BASIC_SQL + " WHERE PERSON_ID='" + personId + "' AND FOLDER_ID NOT IN (SELECT f.FOLDER_ID FROM VFS_FOLDER f WHERE f.IS_RECYCLED=1) AND IS_RECYCLED=1";
        try {

            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            rs = ps.executeQuery();
            while (rs.next()) {
                EIFileInfo fileInfo = this.decodeRow(rs, false);
                fileList.add(fileInfo);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        List unfileList = new DBFileInfoList(fileList);
        return Collections.unmodifiableList(unfileList);
    }

    public void loadLinks(DBFileInfo fileInfo) throws VFSException {
        ResultSet rs = null;
        String strSql;
        Connection c = null;
        PreparedStatement ps = null;

        strSql = FILE_LINK_BASIC_SQL + " WHERE FILE_ID='" + fileInfo.getID() + "' ORDER BY CREATE_TIME DESC";

        try {

            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            fileInfo.setFileIdLinkList_is_initialized(true);
            fileInfo.getFileIdLinkList().clear();
            rs = ps.executeQuery();
            while (rs.next()) {
                fileInfo.addFileLink(getString(rs, "linkId"));
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

    }


    class DelFileInfoTask implements Callable<Integer> {
        private String[] fileIds;

        public DelFileInfoTask(String[] fileIds) {
            this.fileIds = fileIds;
        }

        @Override
        public Integer call() throws Exception {


            Connection c = null;
            PreparedStatement ps = null;
            try {
                c = DBFileInfoManager.this.getConnection();
                String _sql = "DELETE FROM VFS_FILE WHERE FILE_ID in " + preparePlaceHolders(fileIds);
                ps = c.prepareStatement(_sql);
                ps.executeUpdate();

                for (String id : fileIds) {
                    VFSRoManager.getInstance().getFileCache().remove(id);
                }
            } catch (SQLException e) {
                throw new VFSException(e);
            } finally {
                getManager().close(ps);
                freeConnection(c);
            }

            return fileIds.length;
        }
    }

    public void deleteFileIds(String... fileIds) throws VFSException {
        String[] delfileInfoIds = fileIds;
        String[] otherFileInfoIds = null;
        if (fileIds.length > 999) {
            for (String folederId : fileIds) {
                delfileInfoIds = Arrays.copyOf(fileIds, 999);
                otherFileInfoIds = Arrays.copyOfRange(fileIds, 999, fileIds.length);
            }
        }

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FILE_DELETE", DelFileInfoTask.class);
        service.submit(new DelFileInfoTask(fileIds));

        if (otherFileInfoIds != null) {
            deleteFileIds(otherFileInfoIds);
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

    private DBFileInfo decodeRow(ResultSet rs, Boolean all) throws VFSFileNotFoundException {
        DBFileInfo file = new DBFileInfo();
        String fileId = getString(rs, "fileId");

        if (all != null && all) {
            String folderId = getString(rs, "folderId");
            int fileType = getInt(rs, "fileType");
            String name = getString(rs, "name");
            int isRecycled = getInt(rs, "isRecycled");
            int isLocked = getInt(rs, "isLocked");
            String right = getString(rs, "right");
            String descrition = getString(rs, "description");
            String sysid = getString(rs, "sysid");
            String activityInstId = getString(rs, "activityInstId");
            String histroyId = getString(rs, "histroyId");
            long updateTime = getLong(rs, "updateTime");
            file.setFolderId(folderId);
            file.setIsRecycled(isRecycled);
            file.setIsLocked(isLocked);
            file.setFileId(fileId);
            file.setName(name);
            file.setFileType(fileType);
            file.setRight(right);
            file.setDescription(descrition);
            file.setActivityInstId(activityInstId);
            file.setHistroytId(histroyId);
            file.setUpdateTime(updateTime);
            file.setInitialized(true);

            String personId = getString(rs, "personId");
            personId = getString(rs, "personId");
            file.setPersonId(personId);
            long createTime = getLong(rs, "createTime");
            file.setCreateTime(createTime);
            file.setModified(false);

        }

        return file;
    }

    public List<FileVersion> loadVersion(EIFileInfo fileInfo) throws VFSException {
        EIFileInfo file = null;
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(fileInfo.getPath(), LoadVersion.class);
        try {
            file = service.submit(new LoadVersion(fileInfo)).get();
        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }
        return file.getVersionList();
    }

    private EIFileInfo loadVersionfromDb(EIFileInfo fileInfo) throws VFSException {
        ResultSet rs = null;
        String strSql = null;
        Connection c = null;
        PreparedStatement ps = null;
        strSql = FILE_VERSION_BASIC_SQL + " WHERE FILE_ID='" + fileInfo.getID() + "' ORDER BY CREATE_TIME DESC";

        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            fileInfo.setFileIdVersionList_is_initialized(true);
            fileInfo.getVersionIds().clear();
            fileInfo.getVersionList().clear();

            rs = ps.executeQuery();
            while (rs.next()) {
                fileInfo.addFileVersion(getString(rs, "versionId"));
            }

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return fileInfo;
    }

    private void insert(EIFileInfo fileInfo) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_INSERT_SQL);
            int idx = 0;
            ps.setString(++idx, fileInfo.getID());
            ps.setString(++idx, fileInfo.getName());
            ps.setString(++idx, fileInfo.getFolderId());
            ps.setString(++idx, fileInfo.getPersonId());
            ps.setInt(++idx, fileInfo.getFileType());
            ps.setInt(++idx, fileInfo.getIsRecycled());
            ps.setInt(++idx, fileInfo.getIsLocked());
            ps.setString(++idx, fileInfo.getDescription());
            ps.setLong(++idx, fileInfo.getCreateTime());
            ps.setString(++idx, fileInfo.getRight());
            ps.setLong(++idx, fileInfo.getUpdateTime());
            ps.setString(++idx, fileInfo.getActivityInstId());
            ps.setString(++idx, fileInfo.getSysid());
            ps.setString(++idx, fileInfo.getHistroyId());
            ps.executeUpdate();
        } catch (SQLException e) {
            e.printStackTrace();
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }

    public void delete(String fileId) throws VFSException {
        EIFileInfo fileInfo = VFSRoManager.getInstance().getFileInfoByID(fileId);
        deleteFileRelation(fileInfo);
        VFSRoManager.getInstance().getFileCache().remove(fileId);
    }

    public void deleteFile(String fileId) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_DELETE_BY_ID_SQL);
            ps.setString(1, fileId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    private void deleteFileRelation(EIFileInfo fileInfo) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        List<FileVersion> versionList = fileInfo.getVersionList();
        for (FileVersion fileVersion : versionList) {

            versionManager.delete(fileVersion.getVersionID());
        }
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_DELETE_BY_ID_SQL);
            ps.setString(1, fileInfo.getID());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }

    }

    private void commitFileInfo(EIFileInfo fileInfo, boolean update) throws VFSException {

        if (fileInfo.isModified() || update) {
            deleteFile(fileInfo.getID());
            insert(fileInfo);
            fileInfo.setModified(false);
        }
    }

    public void commit(EIFileInfo fileInfo, boolean update) throws VFSException {
        ExecutorService service = VFSRoManager.getInstance().getPathPoolservice(fileInfo.getPath(), CommitFileInfo.class);
        try {
            service.submit(new CommitFileInfo(fileInfo, update)).get();
        } catch (InterruptedException e) {
            e.printStackTrace();
        } catch (ExecutionException e) {
            e.printStackTrace();
        } finally {
            service.shutdown();
        }


    }

    public synchronized EIFileInfo save(EIFileInfo fileInfo) {
        EIFolder folder = null;

        try {
            folder = VFSRoManager.getInstance().getFolderByID(fileInfo.getFolderId());
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        }


        if (folder != null) {
            if (!folder.getFileIdList().contains(fileInfo.getFolderId())) {
                folder.getFileIdList().add(fileInfo.getFolderId());
            }
        }
        fileInfo.setModified(true);
        return fileInfo;

    }

    private DBFileInfo loadFromDb(String fileId) {

        DBFileInfo fileInfo = null;
        try {
            fileInfo = loadBasic(fileId);
        } catch (VFSException e) {

            e.printStackTrace();
        }

        return fileInfo;
    }

    private List<EIFileInfo> loadByWhere(String where) throws JDSException {
        Connection c = null;
        PreparedStatement ps = null;
        List<EIFileInfo> objList = new ArrayList<EIFileInfo>();
        ResultSet rs = null;

        String strSql = FILE_BASIC_SQL + " " + where;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            rs = ps.executeQuery();
            if (rs.next()) {
                EIFileInfo file = this.decodeRow(rs, false);
                objList.add(file);
            }
        } catch (SQLException e) {
            throw new JDSException(e);
        } catch (VFSFileNotFoundException e) {
            throw new JDSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return objList;

    }

    private DBFileInfo loadBasic(String fileID) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        DBFileInfo file = null;
        ResultSet rs = null;
        String strSql;
        strSql = FILE_BASIC_SQL + " WHERE FILE_ID='" + fileID + "'";

        try {
            c = this.getConnection();
            ps = c.prepareStatement(strSql);
            rs = ps.executeQuery();
            if (rs.next()) {
                file = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileCache().put(file.getID(), file);
            } else {
                throw new FileNotFoundException("file not fount fileID=[" + fileID + "]");
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } catch (FileNotFoundException e) {
            e.printStackTrace();
        } catch (VFSFileNotFoundException e) {
            e.printStackTrace();
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }

        return file;

    }

    public void prepareCache(List ids) {
        StringBuffer sqlWhere = new StringBuffer(" WHERE FILE_ID IN (");
        int andCount = 0;

        Cache<String, EIFileInfo> cache = VFSRoManager.getInstance().getFileCache();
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
            List<EIFileInfo> list = null;
            try {
                list = loadByWhere(sqlWhere.toString());
            } catch (JDSException e) {
                log.error("prefetch the file  fail! Where Sql: " + sqlWhere.toString());
                log.error("SqlException is ", e);
                return;
            }
            for (int i = 0; i < list.size(); i++) {
                EIFileInfo pd = (EIFileInfo) list.get(i);
                putToCache(pd.getID(), pd);
            }
        }
    }

    private void putToCache(String uuid, EIFileInfo msgInst) {
        Cache<String, EIFileInfo> cache = VFSRoManager.getInstance().getFileCache();
        synchronized (uuid.intern()) {
            if (!cache.containsKey(uuid)) {

                cache.put(uuid, msgInst);
            }
        }
    }

    public void addRight(DBFileRight right) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_BROWSER_RIGHT_INSERT_SQL);
            int idx = 0;
            ps.setString(++idx, right.getFileId());
            ps.setString(++idx, right.getRoleId());
            ps.setInt(++idx, right.getType());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }


    public void deleteRight(String fileId, String roleId) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;

        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_BROWSER_RIGHT_DELETE_SQL);
            ps.setString(1, fileId);
            ps.setString(2, roleId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }


}
