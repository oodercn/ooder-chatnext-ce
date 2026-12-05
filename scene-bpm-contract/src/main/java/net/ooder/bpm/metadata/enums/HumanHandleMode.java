package net.ooder.bpm.metadata.enums;

/**
 * HUMAN 活动办理模式 —— 面板「办理模式」页签的选项来源。
 *
 * <p>把此前散落在审批配置里的单人/多人/串行/并行语义收敛为一个显式字段
 * {@code activity.config.handleMode}，供设计器配置与后续运行时扩展共用。</p>
 */
public enum HumanHandleMode implements TypedEnum {

    SINGLE("SINGLE", "单人办理", "仅一名办理人办理即完成"),
    MULTI("MULTI", "多人办理", "多名办理人各自办理"),
    SEQUENTIAL("SEQUENTIAL", "串行办理", "按办理人顺序依次办理"),
    PARALLEL("PARALLEL", "并行办理", "多名办理人同时办理");

    private final String code;
    private final String label;
    private final String description;

    HumanHandleMode(String code, String label, String description) {
        this.code = code;
        this.label = label;
        this.description = description;
    }

    @Override
    public String getCode() { return code; }

    @Override
    public String getLabel() { return label; }

    public String getDescription() { return description; }

    public static HumanHandleMode fromCode(String code) {
        if (code == null) return SINGLE;
        for (HumanHandleMode v : values()) {
            if (v.code.equalsIgnoreCase(code)) return v;
        }
        return SINGLE;
    }
}
