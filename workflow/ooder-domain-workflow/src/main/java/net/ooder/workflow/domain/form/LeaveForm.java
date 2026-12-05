package net.ooder.workflow.domain.form;

import net.ooder.annotation.CustomAnnotation;
import net.ooder.annotation.FormAnnotation;
import net.ooder.annotation.Required;
import net.ooder.annotation.field.ComboBoxAnnotation;
import net.ooder.annotation.field.TextEditorAnnotation;
import net.ooder.annotation.menu.CustomFormMenu;

/**
 * B 层：请假申请单（流程内表单）视图模型 + 表单元数据。
 *
 * <p>这是"起草 / 办理"共用的同一张表单：申请环节可填申请人/类型/起止日期/事由，
 * 审批环节可填审批结论与意见（字段级可编辑性由 C 层按活动定义裁切）。</p>
 *
 * <p>只放元数据与数据结构；读写与权限判定在 C 层
 * {@code net.ooder.workflow.view.form.ProcessFormController}。</p>
 */
@FormAnnotation(customService = {ProcessFormAPI.class},
        bottombarMenu = {CustomFormMenu.SAVE, CustomFormMenu.CLOSE}, col = 2)
public class LeaveForm {

    @CustomAnnotation(caption = "流程实例", hidden = true)
    private String processInstId;

    @CustomAnnotation(caption = "活动实例", hidden = true)
    private String activityInstId;

    @Required
    @CustomAnnotation(caption = "申请人")
    private String applicant;

    @Required
    @ComboBoxAnnotation
    @CustomAnnotation(caption = "请假类型", enums = {"事假", "病假", "年假", "调休"})
    private String leaveType;

    @Required
    @CustomAnnotation(caption = "开始日期")
    private String startDate;

    @Required
    @CustomAnnotation(caption = "结束日期")
    private String endDate;

    @CustomAnnotation(caption = "天数")
    private String days;

    @TextEditorAnnotation
    @CustomAnnotation(caption = "请假事由")
    private String reason;

    @ComboBoxAnnotation
    @CustomAnnotation(caption = "审批结论", enums = {"APPROVED", "REJECTED"})
    private String decision;

    @TextEditorAnnotation
    @CustomAnnotation(caption = "审批意见")
    private String opinion;

    /** 当前活动定义（只读，供前端判断可编辑字段）。 */
    @CustomAnnotation(caption = "当前环节", readonly = true)
    private String activityDefId;

    /** 审批意见留痕（★ 每次审批一条，BPM 侧 wf_form_opinion）。 */
    @CustomAnnotation(caption = "审批意见记录", readonly = true)
    private java.util.List<java.util.Map<String, Object>> opinions;

    /** 流程附件（★ BPM 侧 wf_form_file 元数据 + /form/files 下载）。 */
    @CustomAnnotation(caption = "附件", readonly = true)
    private java.util.List<java.util.Map<String, Object>> attachments;

    /** 本次提交引用的附件 fileId（保存时透传给 BPM 绑定）。 */
    private java.util.List<String> attachmentIds;

    /**
     * ★ 2026-11-13（方案A · 字段级权限）：当前环节**可写字段**（服务端权威口径）。
     *
     * <p>来源：C 层 {@code WorkflowFormStore} —— 配置了 {@code workflow.form.project-id/form-ref} 时
     * 按新真源 {@code fields[].permission}（defaultAccess / activities[activityDefId]）计算；
     * 未配置时退回按活动阶段（{@code *__apply}/{@code *__approve}）计算。</p>
     *
     * <p>前端据此渲染只读/可写，不再自行猜阶段；保存仍由服务端白名单二次裁切。</p>
     */
    @CustomAnnotation(caption = "可写字段", readonly = true)
    private java.util.List<String> editableFields;

    /**
     * ★ P-01（2026-11-14）：当前环节必填字段（字段 key 列表）。
     *
     * <p>真源固定为 {@code .cls} 组件 {@code properties.required}，经 {@code ProjectFormDefinitionPort}
     * 投影后与环节可写字段求交 —— 与 {@code WorkflowSubmitRequiredFilter} 的拦截判定同源同口径。
     * 前端据此渲染必填星号，不再维护页面侧硬编码名单；服务端仍为最终拦截点。</p>
     */
    @CustomAnnotation(caption = "必填字段", readonly = true)
    private java.util.List<String> requiredFields;

    /**
     * ★ 2026-11-14（接线 · W-01 A）：读侧通用字段描述，真源为 {@code .cls}（经
     * {@code ProjectFormDefinitionPort} 投影）。
     *
     * <p>每项含 {@code key/label/type/required/editable/hidden}，可选 {@code options/attachment/value}。
     * 前端据此渲染字段与控件，不再维护第二份字段/标签/类型/选项清单；
     * {@link #editableFields} 与 {@link #requiredFields} 均由同一份投影派生。</p>
     */
    @CustomAnnotation(caption = "表单字段", readonly = true)
    private java.util.List<java.util.Map<String, Object>> formFields;

    /**
     * ★ 2026-11-14：字段描述来源标记 —— {@code cls} 表示来自 {@code .cls} 真源，
     * {@code fallback} 表示真源不可达、前端正在用本地降级字段表。
     * 用于让降级「看得见」，不允许静默冒充正常数据。
     */
    @CustomAnnotation(caption = "字段来源", readonly = true)
    private String schemaSource;

    public String getProcessInstId() { return processInstId; }
    public void setProcessInstId(String processInstId) { this.processInstId = processInstId; }
    public String getActivityInstId() { return activityInstId; }
    public void setActivityInstId(String activityInstId) { this.activityInstId = activityInstId; }
    public String getApplicant() { return applicant; }
    public void setApplicant(String applicant) { this.applicant = applicant; }
    public String getLeaveType() { return leaveType; }
    public void setLeaveType(String leaveType) { this.leaveType = leaveType; }
    public String getStartDate() { return startDate; }
    public void setStartDate(String startDate) { this.startDate = startDate; }
    public String getEndDate() { return endDate; }
    public void setEndDate(String endDate) { this.endDate = endDate; }
    public String getDays() { return days; }
    public void setDays(String days) { this.days = days; }
    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
    public String getDecision() { return decision; }
    public void setDecision(String decision) { this.decision = decision; }
    public String getOpinion() { return opinion; }
    public void setOpinion(String opinion) { this.opinion = opinion; }
    public String getActivityDefId() { return activityDefId; }
    public void setActivityDefId(String activityDefId) { this.activityDefId = activityDefId; }
    public java.util.List<java.util.Map<String, Object>> getOpinions() { return opinions; }
    public void setOpinions(java.util.List<java.util.Map<String, Object>> opinions) { this.opinions = opinions; }
    public java.util.List<java.util.Map<String, Object>> getAttachments() { return attachments; }
    public void setAttachments(java.util.List<java.util.Map<String, Object>> attachments) { this.attachments = attachments; }
    public java.util.List<String> getAttachmentIds() { return attachmentIds; }
    public void setAttachmentIds(java.util.List<String> attachmentIds) { this.attachmentIds = attachmentIds; }
    public java.util.List<String> getEditableFields() { return editableFields; }
    public void setEditableFields(java.util.List<String> editableFields) { this.editableFields = editableFields; }
    public java.util.List<String> getRequiredFields() { return requiredFields; }
    public void setRequiredFields(java.util.List<String> requiredFields) { this.requiredFields = requiredFields; }
    public java.util.List<java.util.Map<String, Object>> getFormFields() { return formFields; }
    public void setFormFields(java.util.List<java.util.Map<String, Object>> formFields) { this.formFields = formFields; }
    public String getSchemaSource() { return schemaSource; }
    public void setSchemaSource(String schemaSource) { this.schemaSource = schemaSource; }
}
