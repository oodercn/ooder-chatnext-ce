package net.ooder.workflow.domain.form;

import net.ooder.annotation.Aggregation;
import net.ooder.annotation.AggregationType;
import net.ooder.annotation.ModuleAnnotation;
import net.ooder.annotation.UserSpace;
import net.ooder.annotation.field.APIEventAnnotation;
import net.ooder.annotation.view.FormViewAnnotation;
import net.ooder.config.ResultModel;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.ResponseBody;

/**
 * B 层：流程内表单的 oodui 视图契约（form CRUD 的 display / save 两端）。
 *
 * <p>生成页面：{@code POST /api/form/buildViewAll} 对本接口执行 buildView，产出
 * {@code net.ooder.workflow.view.form.ProcessForm}.cls；页面 SAVE 按钮提交到
 * {@link #save(LeaveForm)} 声明的地址，由 C 层
 * {@code net.ooder.workflow.view.form.ProcessFormController} 提供同路径实现。</p>
 */
@Controller
@RequestMapping("/net/ooder/workflow/view/form/")
@Aggregation(rootClass = ProcessFormService.class, type = AggregationType.MODULE, userSpace = UserSpace.SYS)
public interface ProcessFormAPI extends ProcessFormService {

    /** 表单展示（起草 / 办理）。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "display")
    @FormViewAnnotation(saveUrl = "/net/ooder/workflow/view/form/save")
    @APIEventAnnotation(autoRun = true)
    @ModuleAnnotation(caption = "流程表单", imageClass = "fa-solid fa-file-lines")
    @ResponseBody
    ResultModel<LeaveForm> display(String processInstId, String activityInstId);

    /** 表单保存（草稿保存 / 办理前暂存）。 */
    @Override
    @RequestMapping(method = RequestMethod.POST, value = "save")
    @APIEventAnnotation
    @ResponseBody
    ResultModel<Boolean> save(LeaveForm form);
}
