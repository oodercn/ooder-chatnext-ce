package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ConfigCode;
import net.ooder.common.ContextType;
import net.ooder.vfs.FileLink;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FileLinkManager;
import net.ooder.vfs.manager.inner.DBFileLink;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileLinkManager()")
public class DBFileLinkManager extends DBBaseManager implements FileLinkManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileLinkManager.class);

    static FileLinkManager manager;
    private static final long serialVersionUID = 1L;
    private ConfigCode subSystemId = ConfigCode.vfs;

    private static final String SQL_SELECT_LINK =
            "SELECT LINK_ID AS linkId, FILE_ID AS fileId, PERSON_ID AS personId, " +
            "CREATE_TIME AS createTime, `RIGHT` AS `right` FROM VFS_FILE_LINK";

    private static final String SQL_SELECT_LINK_BY_ID =
            SQL_SELECT_LINK + " WHERE LINK_ID = ?";

    private static final String SQL_SELECT_LINK_BY_FILE_ID =
            SQL_SELECT_LINK + " WHERE FILE_ID = ?";

    private static final String SQL_INSERT_LINK =
            "INSERT INTO VFS_FILE_LINK (LINK_ID, FILE_ID, PERSON_ID, CREATE_TIME, RIGHT) " +
            "VALUES (?, ?, ?, ?, ?)";

    private static final String SQL_DELETE_LINK_BY_ID =
            "DELETE FROM VFS_FILE_LINK WHERE LINK_ID = ?";

    public static FileLinkManager getInstance() {
        if (manager == null) {
            manager = new DBFileLinkManager();
        }
        return manager;
    }

    public DBFileLinkManager() {
        super();
    }

    public DBFileLink createLink() {
        DBFileLink link = new DBFileLink();
        link.setID(UUID.randomUUID().toString());
        link.setCreateTime(System.currentTimeMillis());
        return link;
    }

    public Integer loadAll(Integer pageSize) {
        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FILE_LINK";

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

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FILE_LINK", LoadAllLink.class);
        while ((start + pageSize) < size) {
            try {
                service.submit(new LoadAllLink(start, start + pageSize)).get();
            } catch (InterruptedException | ExecutionException e) {
                e.printStackTrace();
            }
            start = start + pageSize;

        }
        try {
            service.submit(new LoadAllLink(start, size)).get();
        } catch (InterruptedException | ExecutionException e) {
            e.printStackTrace();
        }
        log.info("initVfs  load FileLink " + (System.currentTimeMillis() - startTime));

        return size;
    }

    class LoadAllLink implements Runnable {

        private Integer start;
        private Integer end;

        public LoadAllLink(Integer start, Integer end) {
            this.start = start;
            this.end = end;
        }

        @Override
        public void run() {
            LoadLink(start, end);
        }

        private void LoadLink(Integer start, Integer end) {

            ResultSet rs = null;
            String strSql;
            PreparedStatement ps = null;
            Connection c = null;
            try {
                strSql = SQL_SELECT_LINK + " LIMIT " + (end - start) + " OFFSET " + start;
                c = getConnection();
                ps = c.prepareStatement(strSql);
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFileLink link = decodeRow(rs, true);
                    VFSRoManager.getInstance().getFileLinkCache().put(link.getID(), link);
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

    public DBFileLink loadById(String linkId) {
        try {
            return this.loadData(linkId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        return null;
    }

    private DBFileLink decodeRow(ResultSet rs, Boolean all) {
        DBFileLink fileLink = new DBFileLink();
        String id = getString(rs, "linkId");
        if (all == null || all) {
            String fileId = getString(rs, "fileId");
            String personId = getString(rs, "personId");
            long createTime = getLong(rs, "createTime");
            String right = getString(rs, "right");
            fileLink.setID(id);
            fileLink.setFileId(fileId);
            fileLink.setPersonId(personId);
            fileLink.setCreateTime(createTime);
            fileLink.setRight(right);
        }
        return fileLink;
    }

    private DBFileLink loadData(String ID) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileLink link = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_LINK_BY_ID);
            ps.setString(1, ID);
            rs = ps.executeQuery();
            if (rs.next()) {
                link = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileLinkCache().put(link.getID(), link);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return link;
    }

    public List<FileLink> loadByFileId(String fileId) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        List<FileLink> fileLinkList = new ArrayList<FileLink>();
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_LINK_BY_FILE_ID);
            ps.setString(1, fileId);
            rs = ps.executeQuery();
            while (rs.next()) {
                DBFileLink link = decodeRow(rs, true);
                fileLinkList.add(link);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return fileLinkList;
    }

    public void commit(DBFileLink link) throws VFSException {
        delete(link.getID());
        insert(link);
    }

    public void save(DBFileLink link) {
    }

    private void insert(DBFileLink link) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_INSERT_LINK);
            int idx = 0;
            ps.setString(++idx, link.getID());
            ps.setString(++idx, link.getFileId());
            ps.setString(++idx, link.getPersonId());
            ps.setLong(++idx, link.getCreateTime());
            ps.setString(++idx, link.getRight());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public void delete(String ID) {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_DELETE_LINK_BY_ID);
            ps.setString(1, ID);
            ps.executeUpdate();
        } catch (SQLException e) {
            e.printStackTrace();
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public int compareTo(DBFileLinkManager o) {
        return 0;
    }

}
