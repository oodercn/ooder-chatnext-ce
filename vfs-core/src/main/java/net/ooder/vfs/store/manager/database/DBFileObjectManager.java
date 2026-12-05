package net.ooder.vfs.store.manager.database;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.cache.Cache;
import net.ooder.common.cache.CacheManagerFactory;
import net.ooder.org.conf.OrgConfig;
import net.ooder.org.conf.OrgConstants;
import net.ooder.thread.JDSThreadFactory;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.store.DBFileObject;
import net.ooder.vfs.store.manager.FileObjectManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.concurrent.*;

@EsbBeanAnnotation(id = "FileObjectManager", name = "文件对象管理", expressionArr = "DBFileObjectManager()", desc = "文件对象数据库管理")
public class DBFileObjectManager extends DBBaseManager implements FileObjectManager {

    private static final Logger log = LoggerFactory.getLogger(DBFileObjectManager.class);

    private static final String FILE_OBJECT_BASIC_SQL =
        "SELECT FILE_OBJECT_ID AS objId, NAME AS name, HASH AS hash, PATH AS path, " +
        "LENGTH AS length, ROOT_PATH AS rootPath, ADAPTER AS adapter, CREATE_TIME AS createTime " +
        "FROM VFS_FILE_OBJECT";

    private static final String FILE_OBJECT_COUNT_SQL =
        "SELECT COUNT(*) AS ROWSIZE FROM VFS_FILE_OBJECT";

    private static final String FILE_OBJECT_INSERT_SQL =
        "INSERT INTO VFS_FILE_OBJECT (FILE_OBJECT_ID, NAME, HASH, PATH, LENGTH, ROOT_PATH, ADAPTER, CREATE_TIME) " +
        "VALUES (?,?,?,?,?,?,?,?)";

    private static final String FILE_OBJECT_DELETE_SQL =
        "DELETE FROM VFS_FILE_OBJECT WHERE FILE_OBJECT_ID = ?";

    private static final String FILE_OBJECT_SELECT_BY_ID_SQL =
        FILE_OBJECT_BASIC_SQL + " WHERE FILE_OBJECT_ID = ?";

    private static final String FILE_OBJECT_SELECT_BY_HASH_SQL =
        FILE_OBJECT_BASIC_SQL + " WHERE HASH = ?";

    private Cache<String, FileObject> fileObjectCache;

    private Cache<String, String> fileHashCache;

    static Map<String, ScheduledExecutorService> pathServiceMap = new HashMap<String, ScheduledExecutorService>();

    private OrgConfig config = OrgConfig.getInstance(OrgConstants.VFSCONFIG_KEY);

    static FileObjectManager manager;

    public static FileObjectManager getInstance() {
        if (manager == null) {
            manager = new DBFileObjectManager();
        }
        return manager;
    }


    public FileObject createFileObject(String ID) {
        FileObject object = new DBFileObject();
        object.setID(ID);
        object.setRootPath((String) config.getFileAdapter().getRootPath());
        object.setAdapter(config.getFileAdapter().getClass().getName());
        object.setCreateTime(System.currentTimeMillis());
        return object;

    }

    public DBFileObjectManager() {
        super();
        fileObjectCache = CacheManagerFactory.createCache(OrgConstants.VFSCONFIG_KEY.getType(), "fileObjectCache");
        fileHashCache = CacheManagerFactory.createCache(OrgConstants.VFSCONFIG_KEY_STORE, "fileHashCache");

    }

    public Integer loadAll(Integer pageSize) {
        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        PreparedStatement ps = null;
        Connection c = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_OBJECT_COUNT_SQL);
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

        ExecutorService service = getInitPoolservice("VFS_OBJ", LoadAllFileObj.class);

        int page = 0;

        while (page * pageSize < size) {
            page++;
        }

        final CountDownLatch latch = new CountDownLatch(page);

        List<LoadAllFileObj<List<DBFileObject>>> tasks = new ArrayList<LoadAllFileObj<List<DBFileObject>>>();


        for (int k = 0; k < page; k++) {

            int end = start + pageSize;
            if (end >= size) {
                end = size;
            }

            tasks.add(new LoadAllFileObj(start, end, latch));
            start = end;
        }

        try {
            List<Future<List<DBFileObject>>> results = service.invokeAll(tasks);

        } catch (InterruptedException e) {
            e.printStackTrace();
        }

        try {
            latch.await();
        } catch (InterruptedException e) {
            e.printStackTrace();
        }


        return size;
    }



    class LoadAllFileObj<T extends List<DBFileObject>> implements Callable<T> {

        private Integer start;
        private Integer end;
        private CountDownLatch latch;

        public LoadAllFileObj(Integer start, Integer end, CountDownLatch latch) {
            this.start = start;
            this.end = end;
            this.latch = latch;

        }

        @Override
        public T call() {
            T objSet = loadObj(start, end);

            for (FileObject object : objSet) {
                if (object != null && object.getPath() != null && object.getRootPath() != null) {
                    String vfsPath = object.getPath();
                }

            }
            log.info("end  check FileObject start{} end={}", start, start + objSet.size());
            return objSet;

        }

        private T loadObj(Integer start, Integer end) {

            ResultSet rs = null;
            PreparedStatement ps = null;
            Connection c = null;
            T objs = (T) new ArrayList<DBFileObject>();
            try {
                String strSql = FILE_OBJECT_BASIC_SQL + " LIMIT " + end + " OFFSET " + start;

                c = getConnection();
                ps = c.prepareStatement(strSql);
                int k = 0;
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFileObject fileObj = decodeRow(rs, true);
                    fileObjectCache.put(fileObj.getID(), fileObj);
                    fileHashCache.put(fileObj.getHash(), fileObj.getID());
                    k++;
                    objs.add(fileObj);
                }
                log.info("initVfs  load FileOBJECT end{}=========end {}  k={}", start, end, k);
            } catch (SQLException e) {
                e.printStackTrace();
            } finally {
                latch.countDown();
                getManager().close(ps, rs);
                freeConnection(c);
            }
            return objs;
        }

    }


    public synchronized DBFileObject decodeRow(ResultSet rs, Boolean all) {
        DBFileObject file = new DBFileObject();

        if (all != null && !all) {
            String id = getString(rs, "objId");
            file.setID(id);
        } else {
            String name = getString(rs, "name");
            String fileId = getString(rs, "objId");
            String path = getString(rs, "path");
            String hash = getString(rs, "hash");
            String rootPath = getString(rs, "rootPath");
            String adapter = getString(rs, "adapter");
            file.setName(name);
            file.setID(fileId);
            file.setPath(path);
            file.setHash(hash);
            file.setRootPath(rootPath);
            file.setAdapter(adapter);
            String lengthStr = getString(rs, "length");
            if (lengthStr == null || "".equals(lengthStr)) {
                lengthStr = "0";
            }
            long length = Long.valueOf(lengthStr);
            file.setLength(length);
            long createTime = getLong(rs, "createTime");
            file.setCreateTime(createTime);

        }
        return file;
    }

    public DBFileObject loadByHash(String hash) {

        if (hash != null) {
            try {
                return this.loadByHashFromDb(hash);
            } catch (VFSException e) {
                e.printStackTrace();
            }
        } else {
            try {
                throw new Exception();
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        return null;
    }

    public DBFileObject loadById(String objId) {

        if (objId != null) {
            try {
                return this.loadData(objId);
            } catch (VFSException e) {
                e.printStackTrace();
            }
        } else {
            try {
                throw new Exception();
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        return null;
    }

    private DBFileObject loadByHashFromDb(String hash) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileObject file = null;
        try {

            c = this.getConnection();
            ps = c.prepareStatement(FILE_OBJECT_SELECT_BY_HASH_SQL);
            ps.setString(1, hash);
            rs = ps.executeQuery();
            if (rs.next()) {
                file = new DBFileObject();
                String name = getString(rs, "name");
                String fileId = getString(rs, "objId");
                String path = getString(rs, "path");
                String rootPath = getString(rs, "rootPath");
                String adapter = getString(rs, "adapter");
                file.setName(name);
                file.setID(fileId);
                file.setPath(path);
                file.setHash(hash);
                file.setRootPath(rootPath);
                file.setAdapter(adapter);
                String lengthStr = getString(rs, "length");
                if (lengthStr == null || "".equals(lengthStr)) {
                    lengthStr = "0";
                }
                long length = Long.valueOf(lengthStr);
                file.setLength(length);
                long createTime = getLong(rs, "createTime");
                file.setCreateTime(createTime);
                fileObjectCache.put(fileId, file);
                fileHashCache.put(fileId, hash);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return file;
    }

    private DBFileObject loadData(String ID) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileObject file = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_OBJECT_SELECT_BY_ID_SQL);
            ps.setString(1, ID);
            rs = ps.executeQuery();
            if (rs.next()) {
                file = new DBFileObject();
                String name = getString(rs, "name");
                String fileId = getString(rs, "objId");
                String path = getString(rs, "path");
                String hash = getString(rs, "hash");
                String rootPath = getString(rs, "rootPath");
                String adapter = getString(rs, "adapter");
                file.setName(name);
                file.setID(fileId);
                file.setPath(path);
                file.setHash(hash);
                file.setRootPath(rootPath);
                file.setAdapter(adapter);
                String lengthStr = getString(rs, "length");
                if (lengthStr == null || "".equals(lengthStr)) {
                    lengthStr = "0";
                }
                long length = Long.valueOf(lengthStr);
                file.setLength(length);
                long createTime = getLong(rs, "createTime");
                file.setCreateTime(createTime);
                fileObjectCache.put(fileId, file);
                fileHashCache.put(fileId, hash);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return file;
    }

    public int getCachedSize() {
        return 0;
    }

    public synchronized void commit(FileObject file) throws VFSException {
        DBFileObject dbfile=(DBFileObject)file;
        if (dbfile.isModified()) {
            if (dbfile.getID() != null) {
                this.deleteFileObject(dbfile.getID());

            } else {
                dbfile.setID(UUID.randomUUID().toString());
            }
            this.insert(dbfile);
            dbfile.setModified(false);
        }
    }

    public synchronized void save(FileObject file) {

        ((DBFileObject)file).setModified(true);
        try {

            FileAdapter fileAdapter = config.getFileAdapter(file.getRootPath());
            if (file.getPath() != null && fileAdapter.exists(file.getPath())) {
                String fileHash = fileAdapter.getMD5Hash(file.getPath());
                if (!fileHash.equals(file.getHash())) {
                    file.setHash(fileHash);
                }
            }
            this.commit(file);
        } catch (VFSException e) {
            e.printStackTrace();
        }

    }


    public void insert(DBFileObject file) throws VFSException {

        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_OBJECT_INSERT_SQL);
            int idx = 0;
            ps.setString(++idx, file.getID());
            ps.setString(++idx, file.getName());
            ps.setString(++idx, file.getHash());
            ps.setString(++idx, file.getPath());
            ps.setString(++idx, file.getLength().toString());
            ps.setString(++idx, file.getRootPath());
            ps.setString(++idx, file.getAdapter());
            ps.setLong(++idx, file.getCreateTime());
            ps.executeUpdate();

        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public void delete(String ID) throws VFSException {
        deleteFileObject(ID);
        fileObjectCache.remove(ID);
    }

    public void deleteFileObject(String ID) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(FILE_OBJECT_DELETE_SQL);
            ps.setString(1, ID);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public ScheduledExecutorService getInitPoolservice(String path, Class clazz) {
        synchronized (path.intern()) {
            String key = clazz.getName() + "[" + path + "]";

            ScheduledExecutorService service = pathServiceMap.get(key);

            if (service == null || service.isShutdown()) {
                service = Executors.newScheduledThreadPool(5, new JDSThreadFactory(key));
                Runnable hook = new AutoShutDown(service);
                service.schedule(hook, 15, TimeUnit.MINUTES);
                pathServiceMap.put(key, service);
            }
            return service;
        }
    }

    public class AutoShutDown implements Runnable {
        private ScheduledExecutorService service;

        public AutoShutDown(ScheduledExecutorService service) {
            this.service = service;
        }

        @Override
        public void run() {
            service.shutdown();
        }

    }

}
