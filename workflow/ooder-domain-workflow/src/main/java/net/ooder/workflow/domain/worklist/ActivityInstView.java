package net.ooder.workflow.domain.worklist;

import net.ooder.annotation.CustomAnnotation;
import net.ooder.annotation.TreeGridAnnotation;
import net.ooder.annotation.TreeGridColItemAnnotation;

/**
 * B 层：活动实例（待办/在办/阅办）行模型。
 *
 * <p>只承载视图元数据（列名/表头）与数据结构，不含业务逻辑 —— 业务实现见 C 层
 * {@code net.ooder.workflow.view.worklist.*}。</p>
 */
@TreeGridAnnotation
public class ActivityInstView {

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "活动实例")
    private String activityInstId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "流程实例")
    private String processInstId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "活动定义")
    private String activityDefId;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "活动名称")
    private String activityName;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "状态")
    private String state;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "到达时间")
    private String arrivedTime;

    /** ★ 2026-11-14（worklist 可读化）：流程标题 / 流程定义名称 / 发起人 / 状态中文 / 办理人姓名。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "流程标题")
    private String processName;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "流程定义")
    private String processDefName;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "发起人")
    private String starterName;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "状态")
    private String stateText;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "办理人")
    private java.util.List<String> performerNames;

    /**
     * ★ 2026-11-16（普通用户工作台）：引擎时间/紧急度字段透出。
     *
     * <p>引擎 {@code ActivityInst} 本就提供 {@code urgency/limitTime/alertTime/startTime/runStatus}，
     * 但旧行模型未声明 ⇒ 前端列表只能显示标题与到达时间。工作台需要「紧急程度 / 到期时间 /
     * 办理时间」三列，故在 B 层补齐声明，值由 C 层从宿主映射透传。</p>
     */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "紧急程度")
    private String urgency;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "到期时间")
    private String limitTime;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "预警时间")
    private String alertTime;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "开始处理时间")
    private String startTime;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "结束时间")
    private String endTime;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "运行状态")
    private String runStatus;

    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "流程启动时间")
    private String processStartTime;

    public String getActivityInstId() { return activityInstId; }
    public void setActivityInstId(String activityInstId) { this.activityInstId = activityInstId; }
    public String getProcessInstId() { return processInstId; }
    public void setProcessInstId(String processInstId) { this.processInstId = processInstId; }
    public String getActivityDefId() { return activityDefId; }
    public void setActivityDefId(String activityDefId) { this.activityDefId = activityDefId; }
    public String getActivityName() { return activityName; }
    public void setActivityName(String activityName) { this.activityName = activityName; }
    public String getState() { return state; }
    public void setState(String state) { this.state = state; }
    public String getArrivedTime() { return arrivedTime; }
    public void setArrivedTime(String arrivedTime) { this.arrivedTime = arrivedTime; }
    public String getProcessName() { return processName; }
    public void setProcessName(String processName) { this.processName = processName; }
    public String getProcessDefName() { return processDefName; }
    public void setProcessDefName(String processDefName) { this.processDefName = processDefName; }
    public String getStarterName() { return starterName; }
    public void setStarterName(String starterName) { this.starterName = starterName; }
    public String getStateText() { return stateText; }
    public void setStateText(String stateText) { this.stateText = stateText; }
    public java.util.List<String> getPerformerNames() { return performerNames; }
    public void setPerformerNames(java.util.List<String> performerNames) { this.performerNames = performerNames; }
    public String getUrgency() { return urgency; }
    public void setUrgency(String urgency) { this.urgency = urgency; }
    public String getLimitTime() { return limitTime; }
    public void setLimitTime(String limitTime) { this.limitTime = limitTime; }
    public String getAlertTime() { return alertTime; }
    public void setAlertTime(String alertTime) { this.alertTime = alertTime; }
    public String getStartTime() { return startTime; }
    public void setStartTime(String startTime) { this.startTime = startTime; }
    public String getEndTime() { return endTime; }
    public void setEndTime(String endTime) { this.endTime = endTime; }
    public String getRunStatus() { return runStatus; }
    public void setRunStatus(String runStatus) { this.runStatus = runStatus; }
    public String getProcessStartTime() { return processStartTime; }
    public void setProcessStartTime(String processStartTime) { this.processStartTime = processStartTime; }
}
