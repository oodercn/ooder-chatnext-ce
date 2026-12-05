package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ContextType;
import net.ooder.vfs.FileVersion;
import net.ooder.vfs.FileView;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.IdLocks;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FileViewManager;
import net.ooder.vfs.manager.inner.DBFileVersion;
import net.ooder.vfs.manager.inner.DBFileView;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileViewManager()")
public class DBFileViewManager extends DBBaseManager implements FileViewManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileViewManager.class);

    static FileViewManager manager;

    private static final String SQL_SELECT_VIEW =
            "SELECT VIEW_ID AS viewId, VERSION_ID AS versionId, FILE_OBJECT_ID AS fileObjectId, " +
            "VIEW_TYPE AS type FROM VFS_FILE_VIEW";

    private static final String SQL_SELECT_VIEW_BY_ID =
            SQL_SELECT_VIEW + " WHERE VIEW_ID = ?";

    private static final String SQL_SELECT_VIEW_BY_VERSION_AND_INDEX =
            SQL_SELECT_VIEW + " WHERE VERSION_ID = ? AND FILE_INDEX = ?";

    private static final String SQL_INSERT_VIEW =
            "INSERT INTO VFS_FILE_VIEW (VIEW_ID, VERSION_ID, VIEW_TYPE, FILE_OBJECT_ID) " +
            "VALUES (?, ?, ?, ?)";

    private static final String SQL_DELETE_VIEW_BY_ID =
            "DELETE FROM VFS_FILE_VIEW WHERE VIEW_ID = ?";

    public static FileViewManager getInstance() {
        if (manager == null) {
            manager = new DBFileViewManager();
        }
        return manager;
    }

    public DBFileViewManager() {
        super();
    }

    public DBFileView createView(String versionId, Integer fileIndex) {
        DBFileView view = null;
        try {
            view = loadData(versionId,fileIndex);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        if (view==null){
            view =new DBFileView();
            String viewId = UUID.randomUUID().toString();;
            view.setID(viewId);
            view.setVersionId(versionId);
        }

        return view;

    }

    public Integer loadAll(Integer pageSize) {
        ResultSet rs = null;
        Integer size = 0;
        Integer start = 0;
        String strSql = "select count(*)  AS ROWSIZE from VFS_FILE_VIEW";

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

        ExecutorService service = VFSRoManager.getInstance().getInitPoolservice("VFS_FILE_VIEW", LoadAllView.class);
        while ((start + pageSize) < size) {
            try {
                service.submit(new LoadAllView(start, start + pageSize)).get();
            } catch (InterruptedException | ExecutionException e) {
                e.printStackTrace();
            }
            start = start + pageSize;

        }
        try {
            service.submit(new LoadAllView(start, size)).get();
        } catch (InterruptedException | ExecutionException e) {
            e.printStackTrace();
        }
        log.info("initVfs  load FileView " + (System.currentTimeMillis() - startTime));

        return size;
    }

    class LoadAllView implements Runnable {

        private Integer start;
        private Integer end;

        public LoadAllView(Integer start, Integer end) {
            this.start = start;
            this.end = end;
        }

        @Override
        public void run() {
            LoadView(start, end);
        }

        private void LoadView(Integer start, Integer end) {

            ResultSet rs = null;
            String strSql;
            PreparedStatement ps = null;
            Connection c = null;
            try {
                strSql = SQL_SELECT_VIEW + " LIMIT " + (end - start) + " OFFSET " + start;

                c = getConnection();
                ps = c.prepareStatement(strSql);
                rs = ps.executeQuery();
                while (rs.next()) {
                    DBFileView view = decodeRow(rs, true);
                    VFSRoManager.getInstance().getFileViewCache().put(view.getID(), view);
                    DBFileVersion version = (DBFileVersion) view.getFileVersion();
                    if (version != null) {
                        version.setFileIdViewList_is_initialized(true);
                        version.addFileView(view.getID());
                        VFSRoManager.getInstance().getFileVersionCache().put(version.getVersionID(), version);
                    }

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

    public DBFileView loadById(String viewId) {
        try {
            return this.loadData(viewId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        return null;
    }


    private DBFileView decodeRow(ResultSet rs, Boolean all) {
        DBFileView fileView = new DBFileView();

        String id = getString(rs, "viewId");
        if (all == null || all) {
            String versionId = getString(rs, "versionId");
            String fileObjectId = getString(rs, "fileObjectId");
            int fileType = getInt(rs, "type");
            fileView.setID(id);
            fileView.setVersionId(versionId);
            fileView.setFileObjectId(fileObjectId);
            fileView.setFileType(fileType);

        }
        return fileView;
    }


    private DBFileView loadData(String versionId, Integer index) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileView view=null;

        if (index==null){
            index=0;
        }

        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VIEW_BY_VERSION_AND_INDEX);
            ps.setString(1, versionId);
            ps.setInt(2, index);
            rs = ps.executeQuery();
            if (rs.next()) {
                view = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileViewCache().put(view.getID(), view);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return view;
    }

    private DBFileView loadData(String ID) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        DBFileView view = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_VIEW_BY_ID);
            ps.setString(1, ID);
            rs = ps.executeQuery();
            if (rs.next()) {
                view = decodeRow(rs, true);
                VFSRoManager.getInstance().getFileViewCache().put(view.getID(), view);
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
        return view;
    }


    public void commit(DBFileView view) throws VFSException {
        if (view.isModified()) {
            delete(view.getID());
            insert(view);
            view.setModified(false);
        }

    }

    public FileView save(DBFileView view) {

        // ★ 2026-11-12（P0 死锁修复）：版本锁统一走 IdLocks（原 intern 锁与其它调用点不是同一对象）
        synchronized (IdLocks.version(view.getVersionId())) {

            FileVersion version = view.getFileVersion();
            if (version != null && !version.getViewIds().contains(view.getID())) {
                version.getViewIds().add(view.getID());
            }
        }
        view.setModified(true);
        return view;

    }

    private void insert(FileView view) throws VFSException {
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_INSERT_VIEW);
            int idx = 0;
            ps.setString(++idx, view.getID());
            ps.setString(++idx, view.getVersionId());
            ps.setInt(++idx, view.getFileType());
            ps.setString(++idx, view.getFileObjectId());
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
            ps = c.prepareStatement(SQL_DELETE_VIEW_BY_ID);
            ps.setString(1, ID);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps);
            freeConnection(c);
        }
    }

    public int compareTo(DBFileViewManager o) {
        return 0;
    }

}
