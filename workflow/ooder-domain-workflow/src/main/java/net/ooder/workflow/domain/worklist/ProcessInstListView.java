package net.ooder.workflow.domain.worklist;

import net.ooder.annotation.CustomAnnotation;
import net.ooder.annotation.TreeGridAnnotation;
import net.ooder.annotation.TreeGridColItemAnnotation;
import net.ooder.annotation.field.APIEventAnnotation;

/**
 * B layer: annotation carrier for the demo work list view.
 *
 * <p>Only metadata belongs here (view mapping + action entry).
 * No assembly code (that is A layer) and no business code (that is C layer).</p>
 *
 * <p>Note on annotation targets: {@code @TreeGridAnnotation} targets TYPE, while
 * {@code @CustomAnnotation} / {@code @TreeGridColItemAnnotation} target FIELD.
 * Mixing them up fails compilation, so they are applied at their own level only.</p>
 */
@TreeGridAnnotation
public class ProcessInstListView {

    @TreeGridColItemAnnotation
    @CustomAnnotation
    private String processInstId;

    @TreeGridColItemAnnotation
    @CustomAnnotation
    private String title;

    @TreeGridColItemAnnotation
    @CustomAnnotation
    private String processDefId;

    @TreeGridColItemAnnotation
    @CustomAnnotation
    private String state;

    /** ★ 2026-11-14（worklist 可读化）：流程定义名称（服务端一次补齐，前端不再拿 ID 拼）。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "流程定义")
    private String processDefName;

    /** 当前环节名称。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "当前环节")
    private String currentActivityName;

    /** 发起人姓名。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "发起人")
    private String starterName;

    /** 状态中文（ProcessStatus.label）。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "状态")
    private String stateText;

    /** 发起时间（可读字符串）。 */
    @TreeGridColItemAnnotation
    @CustomAnnotation(caption = "发起时间")
    private String startTime;

    @APIEventAnnotation
    public String openInstance() {
        return processInstId;
    }

    public String getProcessInstId() { return processInstId; }
    public void setProcessInstId(String processInstId) { this.processInstId = processInstId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getProcessDefId() { return processDefId; }
    public void setProcessDefId(String processDefId) { this.processDefId = processDefId; }
    public String getState() { return state; }
    public void setState(String state) { this.state = state; }
    public String getProcessDefName() { return processDefName; }
    public void setProcessDefName(String processDefName) { this.processDefName = processDefName; }
    public String getCurrentActivityName() { return currentActivityName; }
    public void setCurrentActivityName(String currentActivityName) { this.currentActivityName = currentActivityName; }
    public String getStarterName() { return starterName; }
    public void setStarterName(String starterName) { this.starterName = starterName; }
    public String getStateText() { return stateText; }
    public void setStateText(String stateText) { this.stateText = stateText; }
    public String getStartTime() { return startTime; }
    public void setStartTime(String startTime) { this.startTime = startTime; }
}
