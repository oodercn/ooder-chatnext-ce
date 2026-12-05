package net.ooder.workflow.domain.routeto;

import net.ooder.annotation.Aggregation;
import net.ooder.annotation.AggregationType;
import net.ooder.annotation.ModuleAnnotation;
import net.ooder.annotation.UserSpace;
import net.ooder.annotation.field.APIEventAnnotation;
import net.ooder.annotation.view.TreeGridViewAnnotation;
import net.ooder.config.ListResultModel;
import net.ooder.config.ResultModel;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.ResponseBody;

import java.util.List;

/**
 * B 层：发送（RouteTo）oodui 视图契约。
 *
 * <p>页面 {@code ProcessRouteTo.cls} 由 buildViewAll 生成本契约得到；候选列表与发送执行由 C 层
 * {@code net.ooder.workflow.view.routeto.RouteToController} 提供同路径实现。</p>
 */
@Controller
@RequestMapping("/net/ooder/workflow/view/routeto/")
@Aggregation(rootClass = RouteToService.class, type = AggregationType.MODULE, userSpace = UserSpace.SYS)
public interface RouteToAPI extends RouteToService {

    /** 候选路由列表。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "nextRoutes")
    @APIEventAnnotation(autoRun = true)
    @TreeGridViewAnnotation
    @ModuleAnnotation(caption = "发送路由", imageClass = "fa-solid fa-share-nodes")
    @ResponseBody
    ListResultModel<List<NextRouteView>> nextRoutes(String activityInstId);

    /** 执行发送。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "send")
    @APIEventAnnotation
    @ResponseBody
    ResultModel<Boolean> send(String activityInstId, String nextActivityDefId, String performers, String processInstId);
}
