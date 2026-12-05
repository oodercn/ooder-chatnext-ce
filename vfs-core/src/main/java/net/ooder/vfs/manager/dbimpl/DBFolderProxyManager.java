package net.ooder.vfs.manager.dbimpl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.annotation.RoleType;
import net.ooder.common.ConfigCode;
import net.ooder.common.ContextType;
import net.ooder.vfs.Folder;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.ext.FileBrowserRightType;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.manager.FolderProxyManager;
import net.ooder.vfs.manager.inner.EIFolder;
import net.ooder.vfs.proxy.FolderProxy;
import net.ooder.vfs.proxy.VFSListProxy;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
@EsbBeanAnnotation(dataType = ContextType.Static, expressionArr = "DBFolderProxyManager()")
public class DBFolderProxyManager extends DBBaseManager implements FolderProxyManager {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFolderProxyManager.class);

    private static Map<ConfigCode, DBFolderProxyManager> managerMap = new HashMap<ConfigCode, DBFolderProxyManager>();
    private ConfigCode subSystemId;
    private boolean cacheEnabled;

    private static final String SQL_SELECT_FOLDER_RIGHT =
            "SELECT FOLDER_ID AS folderId, ROLE_ID AS roleId, TYPE AS type, COL_RIGHT AS colRight FROM VFS_FOLDER_RIGHT";

    private static final String SQL_SELECT_FOLDER_RIGHT_BY_FOLDER_AND_TYPE =
            SQL_SELECT_FOLDER_RIGHT + " WHERE TYPE = ? AND FOLDER_ID = ?";

    public static DBFolderProxyManager getInstance() {
        return getInstance(ConfigCode.vfs);
    }

    public static DBFolderProxyManager getInstance(ConfigCode sysCode) {
        DBFolderProxyManager manager = managerMap.get(sysCode);
        if (manager == null) {
            manager = new DBFolderProxyManager(sysCode);
            managerMap.put(sysCode, manager);
        }
        return manager;
    }

    public DBFolderProxyManager(ConfigCode subSystemId) {
        this.cacheEnabled = false;
        this.subSystemId = subSystemId;
    }

    public DBFolderProxyManager() {
        this(ConfigCode.vfs);
    }

    public FolderProxy loadFolder(EIFolder folder) {
        FolderProxy proxy = new FolderProxy(folder, subSystemId);
        loadFromDb(proxy);
        return proxy;
    }

    public List<Folder> getFolderProxyList(List<EIFolder> folderList) {
        List<Folder> result = new ArrayList<Folder>();
        for (EIFolder folder : folderList) {
            FolderProxy proxy = loadFolder(folder);
            result.add(proxy);
        }
        return result;
    }

    public void loadFromDb(FolderProxy proxy) {
        try {
            loadRoles(proxy);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        proxy.setRoleIdCache_is_initialized(true);
    }

    public void loadRoles(FolderProxy proxy) throws VFSException {
        ResultSet rs = null;
        Connection c = null;
        PreparedStatement ps = null;
        try {
            c = this.getConnection();
            ps = c.prepareStatement(SQL_SELECT_FOLDER_RIGHT_BY_FOLDER_AND_TYPE);
            ps.setInt(1, FileBrowserRightType.Org.ordinal());
            ps.setString(2, proxy.getID());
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

    public void loadFromCache(FolderProxy proxy) {
        if (cacheEnabled) {
        } else {
            loadFromDb(proxy);
        }
    }

    public void delete(FolderProxy folder) {
    }

    public void commit(FolderProxy folder) throws VFSException {
    }

    public void save(FolderProxy proxy) {
    }

    public int compareTo(DBFolderProxyManager o) {
        return 0;
    }

}
