package net.ooder.vfs.config;

import net.ooder.vfs.jdbc.ConnectionProvider;
import net.ooder.vfs.jdbc.JdbcManager;
import net.ooder.vfs.jdbc.transaction.TransactionManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Configuration;

import jakarta.annotation.PostConstruct;
import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;

/**
 * VFS 数据源桥接（从 aiserver 解耦下沉到 vfs-core）。
 * 把 Spring DataSource 桥接到 JdbcManager，使 VFS 数据访问层使用同一个
 * HikariCP 连接池（生产为远程 MySQL）。
 *
 * <p><b>架构拆分(2026-08)：</b>在 aiserver 中，主数据源已独立为 ooder_cluster，
 * VFS 领域应使用独立的 {@code vfsDataSource}（→ ooder_vfs，与 vfs-store / vfs-namenode 共享）。
 * 本桥接优先注入 {@code vfsDataSource}；若当前应用未定义该 bean（如 vfs-store / vfs-namenode
 * 自身主库即 ooder_vfs），则回退到主数据源，保证通用性。</p>
 */
@Configuration
public class VfsDataSourceBridge {

    private static final Logger log = LoggerFactory.getLogger(VfsDataSourceBridge.class);

    private final DataSource dataSource;

    /** 可选：独立的 VFS 数据源(ooder_vfs)。存在时优先使用。 */
    @Autowired(required = false)
    @Qualifier("vfsDataSource")
    private DataSource vfsDataSource;

    public VfsDataSourceBridge(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @PostConstruct
    public void initJdbcManager() {
        DataSource target = (vfsDataSource != null) ? vfsDataSource : dataSource;
        ConnectionProvider provider = new DataSourceConnectionProvider(target);
        TransactionManager.resetInstance();
        JdbcManager.cleanup();
        JdbcManager.create(provider);
        log.info("[VfsDataSourceBridge] JdbcManager initialized with Spring DataSource: {} (vfsDataSource-present={})",
                target.getClass().getName(), vfsDataSource != null);
    }

    private static class DataSourceConnectionProvider implements ConnectionProvider {
        private final DataSource dataSource;

        DataSourceConnectionProvider(DataSource dataSource) {
            this.dataSource = dataSource;
        }

        @Override
        public Connection getConnection() throws SQLException {
            return dataSource.getConnection();
        }

        @Override
        public void releaseConnection(Connection connection) {
            try {
                if (connection != null && !connection.isClosed()) {
                    connection.close();
                }
            } catch (SQLException e) {
                log.error("[DataSourceConnectionProvider] Failed to release connection: {}", e.getMessage());
            }
        }

        @Override
        public String getDriverClassName() {
            return "com.mysql.cj.jdbc.Driver";
        }
    }
}
