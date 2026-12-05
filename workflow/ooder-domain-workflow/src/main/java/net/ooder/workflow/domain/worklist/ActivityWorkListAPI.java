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
 * B 层：阅办 / 阅闭工作列表的视图契约（接口 + {@code @Aggregation}）。
 *
 * <p>形态与 {@link WorkListAPI} 一致，保证 {@code POST /api/form/buildViewAll} 能把本契约
 * 生成为 oodui 页面（{@code .cls}）。数据由 C 层
 * {@code net.ooder.workflow.view.worklist.WorkListController} 同路径提供。</p>
 */
@Controller
@RequestMapping("/net/ooder/workflow/view/readlist/")
@Aggregation(rootClass = ActivityWorkListService.class, type = AggregationType.MODULE, userSpace = UserSpace.SYS)
public interface ActivityWorkListAPI extends ActivityWorkListService {

    /** 阅办（未阅闭）。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "readActivityInstList")
    @APIEventAnnotation(autoRun = true)
    @TreeGridViewAnnotation
    @ModuleAnnotation(caption = "阅办工作", imageClass = "fa-solid fa-eye")
    @ResponseBody
    ListResultModel<List<ActivityInstView>> readActivityInstList();

    /** 阅闭。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "endReadActivityInstList")
    @APIEventAnnotation(autoRun = true)
    @TreeGridViewAnnotation
    @ModuleAnnotation(caption = "阅闭工作", imageClass = "fa-solid fa-check-square")
    @ResponseBody
    ListResultModel<List<ActivityInstView>> endReadActivityInstList();
}
