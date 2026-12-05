package net.ooder.workflow.domain.routeto;

import net.ooder.annotation.CustomAnnotation;
import net.ooder.annotation.TreeGridAnnotation;
import net.ooder.annotation.TreeGridColItemAnnotation;

/**
 * B 层：候选路由（发送目标）行模型。
 */
@TreeGridAnnotation
public class NextRouteView {

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "路由")
    private String routeDefId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "名称")
    private String name;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "当前活动")
    private String fromActivityDefId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "目标活动")
    private String toActivityDefId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "条件")
    private String condition;

    public String getRouteDefId() { return routeDefId; }
    public void setRouteDefId(String routeDefId) { this.routeDefId = routeDefId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getFromActivityDefId() { return fromActivityDefId; }
    public void setFromActivityDefId(String fromActivityDefId) { this.fromActivityDefId = fromActivityDefId; }
    public String getToActivityDefId() { return toActivityDefId; }
    public void setToActivityDefId(String toActivityDefId) { this.toActivityDefId = toActivityDefId; }
    public String getCondition() { return condition; }
    public void setCondition(String condition) { this.condition = condition; }
}
