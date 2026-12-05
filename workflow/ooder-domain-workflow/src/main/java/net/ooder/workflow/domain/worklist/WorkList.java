package net.ooder.workflow.domain.worklist;

import net.ooder.annotation.DBTable;

/**
 * B 层：工作列表的**实体载体**（DSM 表代理的锚点）。
 *
 * <p><b>作用：</b>平台在调用视图方法前，会按 uiClass 反查该视图对应的实体表代理
 * （{@code DSMFactory.getRepositoryManager().getDSMTableProxy(sourceClassName)}）。
 * 没有实体声明时会报
 * {@code DSMTableProxy not found for: net.ooder.workflow.domain.worklist.WorkList}。
 * 本类用 {@code @DBTable} 提供该实体的表名与主键，使代理可解析。</p>
 *
 * <p>命名必须是 {@code WorkList}：平台按约定从 {@code WorkListAPI} 去掉 {@code API} 后缀推导。</p>
 */
@DBTable(tableName = "wf_work_list", cname = "工作列表", primaryKey = "processInstId")
public class WorkList {

    private String processInstId;

    private String title;

    private String processDefId;

    private String state;

    public String getProcessInstId() {
        return processInstId;
    }

    public void setProcessInstId(String processInstId) {
        this.processInstId = processInstId;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getProcessDefId() {
        return processDefId;
    }

    public void setProcessDefId(String processDefId) {
        this.processDefId = processDefId;
    }

    public String getState() {
        return state;
    }

    public void setState(String state) {
        this.state = state;
    }
}
