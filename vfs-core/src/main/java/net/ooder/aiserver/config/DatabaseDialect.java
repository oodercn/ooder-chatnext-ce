package net.ooder.aiserver.config;

import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.SQLException;

/**
 * 数据库方言抽象层，统一处理 SQLite/MySQL/PostgreSQL 之间的语法差异。
 *
 * <p>每个方言实现提供：
 * <ul>
 *   <li>DDL 差异（CREATE TABLE 语法、类型映射）</li>
 *   <li>DML 差异（分页、LIMIT/OFFSET）</li>
 *   <li>系统表查询差异（sqlite_master vs information_schema）</li>
 *   <li>错误信息识别差异（重复列、重复对象）</li>
 *   <li>PRAGMA / 特殊配置差异</li>
 * </ul>
 */
public enum DatabaseDialect {

    SQLITE {
        @Override
        public String getTableExistsSql() {
            return "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?";
        }

        @Override
        public String getPaginationSql(String baseSql) {
            // SQLite: LIMIT ? OFFSET ?
            return baseSql + " LIMIT ? OFFSET ?";
        }

        @Override
        public String getBooleanType() {
            return "INTEGER";
        }

        @Override
        public String getTimestampType() {
            return "INTEGER";
        }

        @Override
        public String getClobType() {
            return "TEXT";
        }

        @Override
        public String getBlobType() {
            return "BLOB";
        }

        @Override
        public String getDoubleType() {
            return "REAL";
        }

        @Override
        public String getBigIntType() {
            return "INTEGER";
        }

        @Override
        public String getSmallIntType() {
            return "INTEGER";
        }

        @Override
        public String getBooleanDefaultTrue() {
            return "1";
        }

        @Override
        public String getBooleanDefaultFalse() {
            return "0";
        }

        @Override
        public boolean isDuplicateColumnError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("duplicate column name");
        }

        @Override
        public boolean isDuplicateObjectError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("already exists");
        }

        @Override
        public boolean isSyntaxOrTableError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("sqlite_error") || lower.contains("no such table");
        }

        @Override
        public String getIdentifierQuote() {
            return "\"";
        }

        @Override
        public void applyConnectionSettings(Connection conn) throws SQLException {
            try (var stmt = conn.createStatement()) {
                stmt.executeUpdate("PRAGMA journal_mode=WAL");
                stmt.executeUpdate("PRAGMA synchronous=NORMAL");
                stmt.executeUpdate("PRAGMA busy_timeout=30000");
                stmt.executeUpdate("PRAGMA foreign_keys=ON");
            } catch (SQLException e) {
                // PRAGMA 执行失败不影响主流程
            }
        }
    },

    MYSQL {
        @Override
        public String getTableExistsSql() {
            return "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ? AND table_schema = DATABASE()";
        }

        @Override
        public String getPaginationSql(String baseSql) {
            return baseSql + " LIMIT ? OFFSET ?";
        }

        @Override
        public String getBooleanType() {
            return "TINYINT(1)";
        }

        @Override
        public String getTimestampType() {
            return "BIGINT";
        }

        @Override
        public String getClobType() {
            return "LONGTEXT";
        }

        @Override
        public String getBlobType() {
            return "LONGBLOB";
        }

        @Override
        public String getDoubleType() {
            return "DOUBLE";
        }

        @Override
        public String getBigIntType() {
            return "BIGINT";
        }

        @Override
        public String getSmallIntType() {
            return "SMALLINT";
        }

        @Override
        public String getBooleanDefaultTrue() {
            return "1";
        }

        @Override
        public String getBooleanDefaultFalse() {
            return "0";
        }

        @Override
        public boolean isDuplicateColumnError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("duplicate column") || lower.contains("column already exists");
        }

        @Override
        public boolean isDuplicateObjectError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("already exists") || lower.contains("duplicate key name");
        }

        @Override
        public boolean isSyntaxOrTableError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("syntax error") || lower.contains("doesn't exist") || lower.contains("not found");
        }

        @Override
        public String getIdentifierQuote() {
            return "`";
        }

        @Override
        public void applyConnectionSettings(Connection conn) throws SQLException {
            // MySQL 无需特殊 PRAGMA
        }
    },

    POSTGRESQL {
        @Override
        public String getTableExistsSql() {
            return "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ? AND table_schema = 'public'";
        }

        @Override
        public String getPaginationSql(String baseSql) {
            return baseSql + " LIMIT ? OFFSET ?";
        }

        @Override
        public String getBooleanType() {
            return "BOOLEAN";
        }

        @Override
        public String getTimestampType() {
            return "BIGINT";
        }

        @Override
        public String getClobType() {
            return "TEXT";
        }

        @Override
        public String getBlobType() {
            return "BYTEA";
        }

        @Override
        public String getDoubleType() {
            return "DOUBLE PRECISION";
        }

        @Override
        public String getBigIntType() {
            return "BIGINT";
        }

        @Override
        public String getSmallIntType() {
            return "SMALLINT";
        }

        @Override
        public String getBooleanDefaultTrue() {
            return "TRUE";
        }

        @Override
        public String getBooleanDefaultFalse() {
            return "FALSE";
        }

        @Override
        public boolean isDuplicateColumnError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("already exists") && lower.contains("column");
        }

        @Override
        public boolean isDuplicateObjectError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("already exists") || lower.contains("relation already exists");
        }

        @Override
        public boolean isSyntaxOrTableError(Exception e) {
            String msg = e.getMessage();
            if (msg == null) return false;
            String lower = msg.toLowerCase();
            return lower.contains("syntax error") || lower.contains("does not exist") || lower.contains("not exist");
        }

        @Override
        public String getIdentifierQuote() {
            return "\"";
        }

        @Override
        public void applyConnectionSettings(Connection conn) throws SQLException {
            // PostgreSQL 无需特殊配置
        }
    };

    // ========== 抽象方法 ==========

    /** 检查表是否存在的 SQL */
    public abstract String getTableExistsSql();

    /** 分页 SQL（追加 LIMIT/OFFSET） */
    public abstract String getPaginationSql(String baseSql);

    /** BOOLEAN 类型映射 */
    public abstract String getBooleanType();

    /** TIMESTAMP 类型映射 */
    public abstract String getTimestampType();

    /** CLOB/TEXT 类型映射 */
    public abstract String getClobType();

    /** BLOB 类型映射 */
    public abstract String getBlobType();

    /** DOUBLE 类型映射 */
    public abstract String getDoubleType();

    /** BIGINT 类型映射 */
    public abstract String getBigIntType();

    /** SMALLINT/INT 类型映射 */
    public abstract String getSmallIntType();

    /** BOOLEAN DEFAULT TRUE 的字面值 */
    public abstract String getBooleanDefaultTrue();

    /** BOOLEAN DEFAULT FALSE 的字面值 */
    public abstract String getBooleanDefaultFalse();

    /** 判断 "列已存在" 错误 */
    public abstract boolean isDuplicateColumnError(Exception e);

    /** 判断 "对象已存在" 错误 */
    public abstract boolean isDuplicateObjectError(Exception e);

    /** 判断 "语法错误/表不存在" 错误 */
    public abstract boolean isSyntaxOrTableError(Exception e);

    /** 标识符引用符（如 SQLite/PostgreSQL 用双引号，MySQL 用反引号） */
    public abstract String getIdentifierQuote();

    /** 引用标识符（列名/表名），自动加上方言对应的引用符 */
    public String quoteIdentifier(String name) {
        return getIdentifierQuote() + name + getIdentifierQuote();
    }

    /** 应用连接级别设置（如 SQLite PRAGMA） */
    public abstract void applyConnectionSettings(Connection conn) throws SQLException;

    /**
     * 检查表是否存在（基于 JdbcTemplate）。
     * 默认实现使用 {@link #getTableExistsSql()}。
     */
    public boolean tableExists(JdbcTemplate jdbcTemplate, String tableName) {
        try {
            Integer count = jdbcTemplate.queryForObject(getTableExistsSql(), Integer.class, tableName);
            return count != null && count > 0;
        } catch (Exception e) {
            return false;
        }
    }

    // ========== 静态工厂方法 ==========

    /**
     * 根据 JDBC URL 检测数据库方言。
     */
    public static DatabaseDialect detectFromUrl(String url) {
        if (url == null) return SQLITE;
        String lower = url.toLowerCase();
        if (lower.startsWith("jdbc:sqlite:")) return SQLITE;
        if (lower.startsWith("jdbc:mysql:")) return MYSQL;
        if (lower.startsWith("jdbc:pgsql:") || lower.startsWith("jdbc:postgresql:")) return POSTGRESQL;
        // 默认 SQLite（开发环境）
        return SQLITE;
    }

    /**
     * 根据 Connection 元数据检测数据库方言。
     */
    public static DatabaseDialect detectFromConnection(Connection conn) throws SQLException {
        DatabaseMetaData meta = conn.getMetaData();
        String productName = meta.getDatabaseProductName();
        if (productName == null) return SQLITE;
        String lower = productName.toLowerCase();
        if (lower.contains("sqlite")) return SQLITE;
        if (lower.contains("mysql") || lower.contains("mariadb")) return MYSQL;
        if (lower.contains("postgresql") || lower.contains("pgsql")) return POSTGRESQL;
        return SQLITE;
    }

    /**
     * 将 SQL 中的方言占位符替换为当前方言的具体类型。
     * 占位符格式: ${boolean_type}, ${boolean_default_true}, ${clob_type}, ${timestamp_type} 等
     * 以及 ${quote:xxx} 用于引用标识符，${identifier_quote} 用于引用符本身
     */
    public String resolveSql(String sql) {
        String result = sql
            .replace("${boolean_type}", getBooleanType())
            .replace("${boolean_default_true}", getBooleanDefaultTrue())
            .replace("${boolean_default_false}", getBooleanDefaultFalse())
            .replace("${clob_type}", getClobType())
            .replace("${blob_type}", getBlobType())
            .replace("${timestamp_type}", getTimestampType())
            .replace("${double_type}", getDoubleType())
            .replace("${bigint_type}", getBigIntType())
            .replace("${smallint_type}", getSmallIntType());
        // 替换 ${identifier_quote} 为引用符
        result = result.replace("${identifier_quote}", getIdentifierQuote());
        // 替换 ${quote:xxx} 为引用标识符
        result = result.replaceAll("\\$\\{quote:([^}]+)}", getIdentifierQuote() + "$1" + getIdentifierQuote());
        return result;
    }
}