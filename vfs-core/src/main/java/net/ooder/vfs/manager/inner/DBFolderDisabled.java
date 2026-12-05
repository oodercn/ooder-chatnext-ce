package net.ooder.vfs.manager.inner;

import net.ooder.common.cache.Cacheable;
import net.ooder.common.ConfigCode;
import net.ooder.vfs.jdbc.JdbcManager;

import java.io.Serializable;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

public class DBFolderDisabled implements Cacheable, Serializable, Comparable<DBFolderDisabled> {

    private static final long serialVersionUID = 3645562902002279482L;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DBFolderDisabled.class);
    private String folderId;
    private String personId;
    private ConfigCode subSystemId;

    private static final String SQL_INSERT =
            "INSERT INTO VFS_FOLDER_DISABLED (FOLDER_ID, PERSON_ID, SYSID) VALUES (?, ?, ?)";

    private static final String SQL_DELETE =
            "DELETE FROM VFS_FOLDER_DISABLED WHERE FOLDER_ID = ? AND PERSON_ID = ?";

    public String getFolderId() {
        return folderId;
    }

    public void setFolderId(String folderId) {
        this.folderId = folderId;
    }

    public String getPersonId() {
        return personId;
    }

    public void setPersonId(String personId) {
        this.personId = personId;
    }

    public DBFolderDisabled(ConfigCode subSystemId) {
        if (subSystemId == null) {
            subSystemId = ConfigCode.vfs;
        }
        this.subSystemId = subSystemId;
    }

    public int compareTo(DBFolderDisabled arg0) {
        return 0;
    }

    public int getCachedSize() {
        return 0;
    }

    public boolean save() {
        Connection c = null;
        try {
            c = JdbcManager.getInstance().getConnection();
            c.setAutoCommit(false);
            this.insert(c);
            c.commit();
        } catch (SQLException e) {
            log.error("Error saving DBFolderDisabled", e);
            try {
                if (c != null) {
                    c.rollback();
                }
            } catch (SQLException e1) {
                return false;
            }
        } finally {
            if (c != null) {
                try {
                    c.close();
                } catch (SQLException e) {
                    log.error("Error closing connection", e);
                }
            }
        }
        return true;
    }

    public void insert(Connection c) throws SQLException {
        PreparedStatement ps = null;
        try {
            ps = c.prepareStatement(SQL_INSERT);
            int idx = 0;
            ps.setString(++idx, this.getFolderId());
            ps.setString(++idx, this.getPersonId());
            ps.setString(++idx, subSystemId.getType());
            ps.executeUpdate();
        } finally {
            if (ps != null) {
                ps.close();
            }
        }
    }

    public boolean delete() {
        Connection c = null;
        try {
            c = JdbcManager.getInstance().getConnection();
            c.setAutoCommit(false);
            this.delete(c);
            c.commit();
        } catch (SQLException e) {
            log.error("Error deleting DBFolderDisabled", e);
            try {
                if (c != null) {
                    c.rollback();
                }
            } catch (SQLException e1) {
                return false;
            }
        } finally {
            if (c != null) {
                try {
                    c.close();
                } catch (SQLException e) {
                    log.error("Error closing connection", e);
                }
            }
        }
        return true;
    }

    private void delete(Connection c) throws SQLException {
        PreparedStatement ps = null;
        try {
            ps = c.prepareStatement(SQL_DELETE);
            int idx = 0;
            ps.setString(++idx, this.getFolderId());
            ps.setString(++idx, this.getPersonId());
            ps.executeUpdate();
        } finally {
            if (ps != null) {
                ps.close();
            }
        }
    }
}
