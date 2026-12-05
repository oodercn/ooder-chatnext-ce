package net.ooder.aiserver.config;

import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Static holder for JdbcTemplate, used by non-Spring Beans such as legacy ESB
 * persistence classes (DB* managers) and the BPM engine.
 *
 * Injected at Spring startup by net.ooder.bpm.config.DatabaseInitializer.init(),
 * so legacy DB* managers and BPM engine can use JdbcTemplate directly instead of
 * the raw DbManager + manual JDBC approach.
 *
 * Architecture split (2026-08): datasources are separated by domain. aiserver now
 * holds multiple datasources and each legacy stack must access its own database:
 *   - getJdbcTemplate()      : cluster default (CLUSTER_NODE / RO_SYS etc.)
 *   - getOrgJdbcTemplate()   : ooder_org (ORG_* / RO_* organization domain)
 *   - getBpmJdbcTemplate()   : ooder_bpm (BPM_* / RT_* / ADMIN_PROCESSDEF_* etc.)
 * When a domain is not explicitly injected, it falls back to the cluster default
 * for backward compatibility (e.g. org-server / bpm-server single-db scenarios).
 */
public final class JdbcTemplateHolder {

    private static volatile JdbcTemplate jdbcTemplate;
    private static volatile JdbcTemplate orgJdbcTemplate;
    private static volatile JdbcTemplate bpmJdbcTemplate;

    private JdbcTemplateHolder() {}

    /**
     * Get default (cluster) JdbcTemplate instance.
     * @return JdbcTemplate, or null if not injected
     */
    public static JdbcTemplate getJdbcTemplate() {
        return jdbcTemplate;
    }

    public static void setJdbcTemplate(JdbcTemplate jt) {
        jdbcTemplate = jt;
    }

    /**
     * Get organization-domain (ooder_org) JdbcTemplate. Falls back to cluster default if not injected.
     */
    public static JdbcTemplate getOrgJdbcTemplate() {
        return orgJdbcTemplate != null ? orgJdbcTemplate : jdbcTemplate;
    }

    public static void setOrgJdbcTemplate(JdbcTemplate jt) {
        orgJdbcTemplate = jt;
    }

    /**
     * Get BPM-domain (ooder_bpm) JdbcTemplate. Falls back to cluster default if not injected.
     */
    public static JdbcTemplate getBpmJdbcTemplate() {
        return bpmJdbcTemplate != null ? bpmJdbcTemplate : jdbcTemplate;
    }

    public static void setBpmJdbcTemplate(JdbcTemplate jt) {
        bpmJdbcTemplate = jt;
    }

    /**
     * Whether the default JdbcTemplate has been injected.
     */
    public static boolean isAvailable() {
        return jdbcTemplate != null;
    }
}
