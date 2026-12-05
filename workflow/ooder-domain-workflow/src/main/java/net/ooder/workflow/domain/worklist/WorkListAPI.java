package net.ooder.workflow.domain.worklist;

import net.ooder.annotation.Aggregation;
import net.ooder.annotation.AggregationType;
import net.ooder.annotation.ModuleAnnotation;
import net.ooder.annotation.UserSpace;
import net.ooder.annotation.field.APIEventAnnotation;
import net.ooder.annotation.view.TreeGridViewAnnotation;
import net.ooder.config.ListResultModel;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.ResponseBody;

import java.util.List;

/**
 * B 层：工作列表的**视图契约接口**（不是实体类）。
 *
 * <p><b>形态严格对齐 org3 蓝本</b>（{@code ood-plugs/org3/.../domain/OrgNavAPI.java}）：
 * {@code @Controller} + {@code @RequestMapping} + {@code @Aggregation(rootClass, type, userSpace)}，
 * 方法上放 {@code @RequestMapping} + {@code @APIEventAnnotation} + 视图注解（{@code @TreeGridViewAnnotation}）。
 * 注意 {@code @TreeGridAnnotation} 是 TYPE 级、不能放方法上，方法级用 {@code @TreeGridViewAnnotation}。</p>
 *
 * <p><b>为什么必须是 interface + {@code @Aggregation}：</b>
 * 平台 {@code POST /api/form/buildViewAll} 采集视图类时有两道硬过滤
 * （{@code C2UBuildController:499-560}）：{@code c.isInterface()} 与
 * {@code c.getAnnotation(Aggregation.class) != null}；缺一个 {@code apiClassCount} 恒为 0。</p>
 */
@Controller
@RequestMapping("/net/ooder/workflow/view/worklist/")
@Aggregation(rootClass = WorkListService.class, type = AggregationType.MODULE, userSpace = UserSpace.SYS)
public interface WorkListAPI extends WorkListService {

    /** 工作列表页面入口（行模型见 {@link ProcessInstListView}）。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "listInstancesV2")
    @APIEventAnnotation(autoRun = true)
    @TreeGridViewAnnotation
    @ModuleAnnotation(caption = "Work list", imageClass = "fa-solid fa-list")
    @ResponseBody
    ListResultModel<List<ProcessInstListView>> listInstancesV2();
}
