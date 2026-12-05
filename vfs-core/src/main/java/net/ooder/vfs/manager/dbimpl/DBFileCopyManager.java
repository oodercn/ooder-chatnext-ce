package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ContextType;
import net.ooder.vfs.FileCopy;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FileCopyManager;
import net.ooder.vfs.manager.inner.DBFileCopy;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileCopyManager()")
public class DBFileCopyManager extends DBBaseManager implements FileCopyManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileCopyManager.class);

    static FileCopyManager manager;
    private static final long serialVersionUID = 1L;

    private static final String SQL_SELECT_COPY =
            "SELECT COPY_ID AS copyId, FILE_ID AS fileId, PERSON_ID AS personId, " +
            "CREATE_TIME AS createTime, TARGET_FOLDER_ID AS folderId FROM VFS_FILE_COPY";

    private static final String SQL_SELECT_COPY_BY_ID =
            SQL_SELECT_COPY + " WHERE COPY_ID = ?";

    private static final String SQL_SELECT_COPY_BY_FILE_ID =
            SQL_SELECT_COPY + " WHERE FILE_ID = ?";

    private static final String SQL_INSERT_COPY =
            "INSERT INTO VFS_FILE_COPY (COPY_ID, FILE_ID, PERSON_ID, CREATE_TIME, TARGET_FOLDER_ID) " +
            "VALUES (?, ?, ?, ?, ?)";

    private static final String SQL_DELETE_COPY_BY_ID =
            "DELETE FROM VFS_FILE_COPY WHERE COPY_ID = ?";

    public static FileCopyManager getInstance() {
        if (manager == null) {
            manager = new DBFileCopyManager();
        }
        return manager;
    }

    public DBFileCopyManager() {
        super();
    }

    public FileCopy createFileCopy() {
        DBFileCopy copy = new DBFileCopy();
        copy.setID(UUID.randomUUID().toString());
        copy.setCreateTime(System.currentTimeMillis());
        return copy;
    }

    public Integer loadAll(Integer pageSize) {
        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FILE_COPY";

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

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FILE_COPY", LoadAllCopy.class);
        while ((start + pageSize) < size) {
            try {
                service.submit(new LoadAllCopy(start, start + pageSize)).get();
            } catch (InterruptedException | ExecutionException e) {
                e.printStackTrace();
            }
            start = start + pageSize;

        }
        try {
            service.submit(new LoadAllCopy(start, size)).get();
        } catch (InterruptedException | ExecutionException e) {
            e.printStackTrace();
        }
        log.info("initVfs  load FileCopy " + (System.currentTimeMillis() - startTime));

        return size;
    }

    class LoadAllCopy implements Runnable {

        private Integer start;
        private Integer end;

        public LoadAllCopy(Integer start, Integer end) {
            this.start = start;
            this.end = end;
        }

        @Override
        public void run() {
            LoadCopy(start, end);
        }

        private void LoadCopy(Integer start, Integer end) {

            ResultSet rs = null;
            String strSql;
            PreparedStatement ps = null;
            Connection c = null;
            try {
                strSql = SQL_SELECT_COPY + " LIMIT " + (end - start) + " OFFSET " + start;
                c = getConnection();
                ps = c.prepareStatement(strSql);
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFileCopy copy = decodeRow(rs, true);
                    VFSRoManager.getInstance().getFileCopyCache().put(copy.getID(), copy);
                }
                rs.close();
            } catch (SQLException e) {
                e.printStackTrace();
            } finally {
                getManager().close(ps, rs);
                freeConnection(c);
            }
        }

    }

    public FileCopy loadById(String copyId) {
        try {
            return this.loadData(copyId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        return null;
    }

    private DBFileCopy decodeRow(ResultSet rs, Boolean all) {
        DBFileCopy fileCopy = new DBFileCopy();
        String id = getString(rs, "copyId");
        if (all == null || all) {
            String fileId = getString(rs, "fileId");
            String personId = getString(rs, "personId");
            long createTime = getLong(rs, "createTime");
            String folderId = getString(rs, "folderId");
            fileCopy.setID(id);
            fileCopy.setFileId(fileId);
            fileCopy.setPersonId(personId);
            fileCopy.setCreateTime(createTime);
            fileCopy.setFolderId(folderId);
        }
        return fileCopy;
    }

    private DBFileCopy loadData(String ID) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileCopy copy = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_COPY_BY_ID);
            ps.setString(1, ID);
            rs = ps.executeQuery();
            if (rs.next()) {
                copy = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileCopyCache().put(copy.getID(), copy);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return copy;
    }

    public List<FileCopy> loadByFileId(String fileId) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        List<FileCopy> fileCopyList = new ArrayList<FileCopy>();
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_COPY_BY_FILE_ID);
            ps.setString(1, fileId);
            rs = ps.executeQuery();
            while (rs.next()) {
                DBFileCopy copy = decodeRow(rs, true);
                fileCopyList.add(copy);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return fileCopyList;
    }

    public void commit(DBFileCopy copy) throws VFSException {
        delete(copy.getID());
        insert(copy);
    }

    public void save(FileCopy copy) throws VFSException {
    }

    private void insert(DBFileCopy copy) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_INSERT_COPY);
            int idx = 0;
            ps.setString(++idx, copy.getID());
            ps.setString(++idx, copy.getFileId());
            ps.setString(++idx, copy.getPersonId());
            ps.setLong(++idx, copy.getCreateTime());
            ps.setString(++idx, copy.getFolderId());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public void delete(String ID) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_DELETE_COPY_BY_ID);
            ps.setString(1, ID);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public int compareTo(DBFileCopyManager o) {
        return 0;
    }

}
