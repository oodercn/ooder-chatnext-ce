package net.ooder.vfs.store.manager.database;

import net.ooder.vfs.jdbc.JdbcManager;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;

/**
 * @deprecated 已废弃，请使用 Spring JdbcTemplate + {@link net.ooder.aiserver.config.DatabaseDialect} 方言层替代。
 * 此类基于旧的 DBBeanBase/DBAgent 架构，使用 TYPE_SCROLL_INSENSITIVE 游标，与 SQLite 不兼容。
 * 替代方案：直接使用 {@code org.springframework.jdbc.core.JdbcTemplate} 进行数据库操作。
 */
@Deprecated
public class DBBaseManager {

    public DBBaseManager() {
        super();
    }

    protected String getString(ResultSet rs, String columnName) {
        try {
            return rs.getString(columnName);
        } catch (SQLException ex) {
            return null;
        }
    }

    protected long getLong(ResultSet rs, String columnName) {
        try {
            return rs.getLong(columnName);
        } catch (SQLException ex) {
            return 0L;
        }
    }

    protected int getInt(ResultSet rs, String columnName) {
        try {
            return rs.getInt(columnName);
        } catch (SQLException ex) {
            return 0;
        }
    }

    public JdbcManager getManager() {
        return JdbcManager.getInstance();
    }

    public void freeConnection(Connection c) {
        getManager().releaseConnection(c);
    }

    public Connection getConnection() throws SQLException {
        return getManager().getConnection();
    }

    public String generationUUID() {
        return UUID.randomUUID().toString().replaceAll("-", "");
    }
}
