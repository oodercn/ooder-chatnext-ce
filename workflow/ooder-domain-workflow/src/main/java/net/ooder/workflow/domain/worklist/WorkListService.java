package net.ooder.workflow.domain.worklist;

import net.ooder.config.ListResultModel;

import java.util.List;

/**
 * B 层：{@link WorkListAPI} 的 {@code @Aggregation(rootClass = ...)} 锚点 —— 服务契约接口。
 *
 * <p>形态对齐 org3 蓝本（{@code @Aggregation(rootClass = DepartmentService.class)}）：
 * 平台按 {@code rootClass} 找到服务实现（C 层 {@code WorkListServiceImpl}），
 * 页面契约 {@link WorkListAPI} 继承本接口并补齐视图/请求注解。</p>
 *
 * <p>本接口只声明业务方法，不放任何视图注解；实现类在 C 层
 * （{@code ooder-biz-workflow}），由 {@code @EsbBeanAnnotation} / MetaCrud 反射执行。</p>
 */
public interface WorkListService {

    /** 工作列表数据入口（页面 {@code ListInstancesV2} 的数据源）。 */
    ListResultModel<List<ProcessInstListView>> listInstancesV2();
}
