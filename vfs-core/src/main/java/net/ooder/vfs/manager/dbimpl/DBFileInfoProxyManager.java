package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.annotation.RoleType;
import net.ooder.common.ConfigCode;
import net.ooder.common.ContextType;
import net.ooder.vfs.FileInfo;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FileInfoProxyManager;
import net.ooder.vfs.manager.inner.EIFileInfo;
import net.ooder.vfs.proxy.FileInfoProxy;
import net.ooder.vfs.proxy.VFSListProxy;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFileInfoProxyManager()")
public class DBFileInfoProxyManager extends DBBaseManager implements FileInfoProxyManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFileInfoProxyManager.class);

    private static Map<ConfigCode, DBFileInfoProxyManager> managerMap = new HashMap<ConfigCode, DBFileInfoProxyManager>();
    private ConfigCode subSystemId;
    private boolean cacheEnabled;

    private static final String SQL_SELECT_FILE_RIGHT =
            "SELECT FILE_ID AS fileId, ROLE_ID AS roleId, TYPE AS type, COL_RIGHT AS colRight FROM VFS_FILE_RIGHT";

    private static final String SQL_SELECT_FILE_RIGHT_BY_FILE =
            SQL_SELECT_FILE_RIGHT + " WHERE FILE_ID = ?";

    public static DBFileInfoProxyManager getInstance() {
        return getInstance(ConfigCode.vfs);
    }

    public static DBFileInfoProxyManager getInstance(ConfigCode sysCode) {
        DBFileInfoProxyManager manager = managerMap.get(sysCode);
        if (manager == null) {
            manager = new DBFileInfoProxyManager(sysCode);
            managerMap.put(sysCode, manager);
        }
        return manager;
    }

    public DBFileInfoProxyManager(ConfigCode subSystemId) {
        this.cacheEnabled = false;
        this.subSystemId = subSystemId;
    }

    public DBFileInfoProxyManager() {
        this(ConfigCode.vfs);
    }

    public FileInfo loadFileInfo(EIFileInfo fileInfo) {
        FileInfoProxy proxy = new FileInfoProxy(fileInfo, subSystemId);
        loadFromDb(proxy);
        return proxy;
    }

    public List<FileInfo> getFileInfoProxyList(List<EIFileInfo> fileInfoList) {
        List<FileInfo> result = new ArrayList<FileInfo>();
        for (EIFileInfo fileInfo : fileInfoList) {
            FileInfoProxy proxy = (FileInfoProxy) loadFileInfo(fileInfo);
            result.add(proxy);
        }
        return result;
    }

    public void loadFromDb(FileInfoProxy proxy) {
        try {
            loadRoles(proxy);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        proxy.setRoleIdCache_is_initialized(true);
    }

    public void loadRoles(FileInfoProxy proxy) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_FILE_RIGHT_BY_FILE);
            ps.setString(1, proxy.getID());
            rs = ps.executeQuery();
            while (rs.next()) {
                proxy.addRole(RoleType.fromType(this.getString(rs, "type")), getString(rs, "roleId"));
            }
        } catch (SQLException e) {
            throw new VFSException(e);
        } finally {
            getManager().close(ps, rs);
            freeConnection(c);
        }
    }

    public void loadFromCache(FileInfoProxy proxy) {
        if (cacheEnabled) {
        } else {
            loadFromDb(proxy);
        }
    }

    public void delete(FileInfoProxy proxy) {
    }

    public void commit(FileInfoProxy proxy) throws VFSException {
    }

    public void save(FileInfoProxy proxy) {
    }

    public int compareTo(DBFileInfoProxyManager o) {
        return 0;
    }

}
