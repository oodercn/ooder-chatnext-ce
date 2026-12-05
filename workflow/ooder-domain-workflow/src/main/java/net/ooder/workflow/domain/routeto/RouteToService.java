package net.ooder.workflow.domain.routeto;

import net.ooder.config.ListResultModel;
import net.ooder.config.ResultModel;

import java.util.List;

/**
 * B 层：发送（RouteTo）服务契约。
 *
 * <p>口径与旧栈 {@code /bpm/view/custom/SelectPerson|MultiSelect|AutoNext} 对齐：
 * 先取候选路由（{@link #nextRoutes}），再携带下一活动 + 办理人执行 {@link #send}。</p>
 */
public interface RouteToService {

    /** 候选路由（当前活动可发送到的下一活动）。 */
    ListResultModel<List<NextRouteView>> nextRoutes(String activityInstId);

    /**
     * 执行发送。
     *
     * @param activityInstId    当前活动实例
     * @param nextActivityDefId 目标活动定义
     * @param performers        下一环节办理人（{@code ;} 分隔，可空）
     * @param processInstId     流程实例（为空时由活动实例反查）
     */
    ResultModel<Boolean> send(String activityInstId, String nextActivityDefId, String performers, String processInstId);
}
