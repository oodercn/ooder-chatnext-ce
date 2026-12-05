package net.ooder.aiserver.config;

import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 数据库方言工具类，统一处理 SQLite/MySQL/PostgreSQL 之间的语法差异。
 *
 * <p>核心差异委托给 {@link DatabaseDialect} 枚举处理。
 *
 * <p>用法：
 * <pre>{@code
 * DatabaseDialect dialect = SqlDialectHelper.getDialect(jdbcTemplate);
 * dialect.applyConnectionSettings(connection);
 * if (dialect.isDuplicateColumnError(e)) { ... }
 * }</pre>
 */
public final class SqlDialectHelper {

    private SqlDialectHelper() {}

    // ========== 方言检测 ==========

    /**
     * 从 JDBC URL 获取方言。
     */
    public static DatabaseDialect getDialectFromUrl(String url) {
        return DatabaseDialect.detectFromUrl(url);
    }

    /**
     * 从 Connection 获取方言。
     */
    public static DatabaseDialect getDialectFromConnection(Connection conn) throws SQLException {
        return DatabaseDialect.detectFromConnection(conn);
    }

    /**
     * 从 JdbcTemplate 获取方言。
     *
     * <p><b>检测顺序（2026-08-30 修正）：</b>优先使用 JDBC {@code DatabaseMetaData}
     * 的产品名判定，这是唯一可靠的方式；只有在拿不到连接时才回退到"试查询"探测，
     * 且回退顺序为 SQLite → MySQL → PostgreSQL。</p>
     *
     * <p><b>修正前的缺陷：</b>旧实现用 {@code SELECT COUNT(*) FROM information_schema.tables
     * WHERE table_schema = 'public'} 判定 PostgreSQL。该 SQL 在 <b>MySQL 上同样是合法语句</b>，
     * 只是恒返回 0，于是<b>所有 MySQL 实例都会被误判为 POSTGRESQL</b>。后果：
     * {@code CREATE INDEX IF NOT EXISTS}（MySQL 不支持）执行失败、{@code tableExists()}
     * 走错误的系统表查询导致建表/数据校验全部跳过。</p>
     */
    public static DatabaseDialect getDialect(JdbcTemplate jdbcTemplate) {
        // 1) 优先：JDBC 元数据产品名（最可靠）
        if (jdbcTemplate != null && jdbcTemplate.getDataSource() != null) {
            try (Connection conn = jdbcTemplate.getDataSource().getConnection()) {
                DatabaseDialect d = DatabaseDialect.detectFromConnection(conn);
                if (d != null) {
                    return d;
                }
            } catch (Exception ignore) {
                // 落回探测式判定
            }
        }

        // 2) 回退：试查询探测（顺序 SQLite → MySQL → PostgreSQL）
        try {
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'", Integer.class);
            return DatabaseDialect.SQLITE;
        } catch (Exception e) {
            // 非 SQLite：MySQL 用专有函数 DATABASE()，在 PG 上会报错，可安全区分
            try {
                jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()",
                    Integer.class);
                return DatabaseDialect.MYSQL;
            } catch (Exception ex) {
                try {
                    jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'",
                        Integer.class);
                    return DatabaseDialect.POSTGRESQL;
                } catch (Exception exc) {
                    // 默认 SQLite
                    return DatabaseDialect.SQLITE;
                }
            }
        }
    }

    // ========== DDL 执行（含 MySQL 的 CREATE INDEX IF NOT EXISTS 兼容） ==========

    /** 匹配 {@code CREATE [UNIQUE] INDEX IF NOT EXISTS <index> ON <table>(...)}，组1=索引名，组2=表名 */
    private static final Pattern CREATE_INDEX_IF_NOT_EXISTS = Pattern.compile(
            "^CREATE\\s+(UNIQUE\\s+)?INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+(\\S+)\\s+ON\\s+(\\S+)",
            Pattern.CASE_INSENSITIVE);

    /**
     * 执行单条 DDL，并兼容 MySQL 不支持 {@code CREATE INDEX IF NOT EXISTS} 的问题。
     *
     * <p><b>背景：</b>{@code CREATE INDEX IF NOT EXISTS} 属 SQLite / PostgreSQL 语法，
     * <b>MySQL 不支持</b>，直接执行会抛语法错误。项目多份建表脚本（BPM / ORG / VFS）
     * 都使用了该语法，导致在 MySQL 上建表"部分成功"——表建出来了，索引全部失败，
     * 且因单条失败被吞掉而长期未被发现。本方法在 MySQL 下先查
     * {@code information_schema.statistics} 判重，再去掉 {@code IF NOT EXISTS} 执行，
     * 从而保证幂等且可重复执行。</p>
     *
     * @param jdbcTemplate 目标库的 JdbcTemplate
     * @param dialect      已检测出的方言
     * @param statement    单条 DDL（不含结尾分号）
     * @return true=实际执行了语句；false=语句为空或对象已存在被跳过
     */
    public static boolean executeDdl(JdbcTemplate jdbcTemplate, DatabaseDialect dialect, String statement) {
        String stmt = statement == null ? "" : statement.trim();
        if (stmt.isEmpty()) {
            return false;
        }

        if (dialect == DatabaseDialect.MYSQL) {
            Matcher m = CREATE_INDEX_IF_NOT_EXISTS.matcher(stmt);
            if (m.find()) {
                String indexName = m.group(2);
                String tableName = m.group(3);
                if (mysqlIndexExists(jdbcTemplate, tableName, indexName)) {
                    return false; // 已存在，跳过
                }
                // ★ 2026-09-07 修复：真删除 "IF NOT EXISTS"（保留 UNIQUE）。
                //   原实现用 m.start(2)/m.end(2)（索引名自身边界）做自替换，IF NOT EXISTS
                //   从未被去除，导致 MySQL 上全部 CREATE INDEX IF NOT EXISTS 语法报错。
                stmt = stmt.replaceFirst(
                        "(?i)^(CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+)IF\\s+NOT\\s+EXISTS\\s+", "$1");
            }
        }

        jdbcTemplate.execute(stmt);
        return true;
    }

    /** MySQL 索引存在性判断。 */
    private static boolean mysqlIndexExists(JdbcTemplate jdbcTemplate, String tableName, String indexName) {
        try {
            Integer count = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.statistics " +
                    "WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?",
                    Integer.class, tableName, indexName);
            return count != null && count > 0;
        } catch (Exception e) {
            // 查不到即视为不存在，交由后续 CREATE INDEX 自行报错（调用方会捕获并告警）
            return false;
        }
    }

    /**
     * 检查表是否存在（基于 Connection，跨数据库兼容）。
     */
    public static boolean tableExists(Connection conn, String tableName) throws SQLException {
        DatabaseDialect dialect = getDialectFromConnection(conn);
        try (PreparedStatement ps = conn.prepareStatement(dialect.getTableExistsSql())) {
            ps.setString(1, tableName);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() && rs.getInt(1) > 0;
            }
        }
    }

    /**
     * 检查表是否存在（基于 JdbcTemplate，跨数据库兼容）。
     */
    public static boolean tableExists(JdbcTemplate jdbcTemplate, String tableName) {
        return getDialect(jdbcTemplate).tableExists(jdbcTemplate, tableName);
    }

    /**
     * 将 SQLite 风格的 DDL 转换为目标方言兼容的 DDL。
     * <p>SQLite 的 DDL 作为规范源，仅在目标方言不兼容时做转换：</p>
     * <ul>
     *   <li>MySQL：TEXT/BLOB 列不能作为主键 → 统一转 VARCHAR(512)；BLOB → LONGBLOB</li>
     *   <li>MySQL：保留字 {@code RIGHT} 作为列名需要反引号引用</li>
     *   <li>PostgreSQL：BLOB → BYTEA；保留字 {@code RIGHT} 作为列名需要双引号引用</li>
     * </ul>
     *
     * @param sql     SQLite 风格的 DDL 语句或列定义
     * @param dialect 目标方言
     * @return 转换后的 DDL；SQLite 或 null 时原样返回
     */
    public static String translateDdl(String sql, DatabaseDialect dialect) {
        if (sql == null || dialect == null || dialect == DatabaseDialect.SQLITE) {
            return sql;
        }
        String s = sql;
        switch (dialect) {
            case MYSQL:
                // TEXT/BLOB 列不能作为主键（含复合主键），统一转为 VARCHAR(512)
                s = s.replaceAll("\\bTEXT\\b", "VARCHAR(512)");
                s = s.replaceAll("\\bBLOB\\b", "LONGBLOB");
                // RIGHT 是 MySQL 保留字，列名需反引号引用
                s = s.replaceAll("\\bRIGHT\\b", "`RIGHT`");
                break;
            case POSTGRESQL:
                // PostgreSQL 无 BLOB 类型，使用 BYTEA
                s = s.replaceAll("\\bBLOB\\b", "BYTEA");
                // RIGHT 是 PostgreSQL 保留字，列名需双引号引用
                s = s.replaceAll("\\bRIGHT\\b", "\"RIGHT\"");
                break;
            default:
                break;
        }
        return s;
    }

    /**
     * 判断 ALTER TABLE ADD COLUMN 错误是否为"列已存在"（跨数据库兼容）。
     */
    public static boolean isDuplicateColumnError(Exception e) {
        // 尝试所有方言
        for (DatabaseDialect dialect : DatabaseDialect.values()) {
            if (dialect.isDuplicateColumnError(e)) return true;
        }
        // 兜底关键词匹配
        String msg = e.getMessage();
        if (msg == null) return false;
        String lower = msg.toLowerCase();
        return lower.contains("duplicate column name")
            || lower.contains("column already exists")
            || lower.contains("duplicate column");
    }

    /**
     * 判断 CREATE INDEX / CREATE TABLE 错误是否为"对象已存在"（跨数据库兼容）。
     */
    public static boolean isDuplicateObjectError(Exception e) {
        for (DatabaseDialect dialect : DatabaseDialect.values()) {
            if (dialect.isDuplicateObjectError(e)) return true;
        }
        String msg = e.getMessage();
        if (msg == null) return false;
        String lower = msg.toLowerCase();
        return lower.contains("already exists")
            || lower.contains("duplicate key name")
            || lower.contains("relation already exists");
    }
}