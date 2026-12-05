package net.ooder.workflow.domain.form;

import net.ooder.config.ResultModel;

/**
 * B 层：流程内表单的服务契约（{@link ProcessFormAPI} 的 {@code @Aggregation(rootClass)} 锚点）。
 */
public interface ProcessFormService {

    /**
     * 展示流程表单（起草/办理共用）。
     *
     * @param processInstId  流程实例 ID（草稿/在办）
     * @param activityInstId 活动实例 ID（为空时按流程实例取当前待办活动）
     */
    ResultModel<LeaveForm> display(String processInstId, String activityInstId);

    /** 保存表单（草稿保存 / 办理前暂存）。 */
    ResultModel<Boolean> save(LeaveForm form);
}
