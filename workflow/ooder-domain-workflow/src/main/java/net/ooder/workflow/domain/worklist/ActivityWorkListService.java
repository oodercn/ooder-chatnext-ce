package net.ooder.workflow.domain.worklist;

import net.ooder.config.ListResultModel;

import java.util.List;

/**
 * B 层：阅办/已办工作列表的服务契约（{@code @Aggregation(rootClass = ...)} 锚点）。
 *
 * <p>与 {@link WorkListService} 分离：WorkListService 面向"流程实例列表"，
 * 本接口面向"活动实例列表（阅办 / 阅闭）"，对应旧栈
 * {@code /bpm/custom/worklist/ReadActivityInstList|EndReadActivityInstList}。</p>
 */
public interface ActivityWorkListService {

    /** 阅办（未阅闭）的活动实例。 */
    ListResultModel<List<ActivityInstView>> readActivityInstList();

    /** 阅闭的活动实例。 */
    ListResultModel<List<ActivityInstView>> endReadActivityInstList();
}
