package net.ooder.vfs.store.manager.index;

import net.ooder.common.ConditionKey;
import net.ooder.index.config.type.JFieldType;

public enum FileConditionKey implements ConditionKey {

    eventtime("eventtime"),

    ID("ID"),

    name("name"),

    length("length"),

    hash("hash"),

    adapter("adapter"),

    path("path"),

    rootPath("rootPath"),

    createTime("createTime");


    private FileConditionKey(String conditionKey) {
        this.conditionKey = conditionKey;
    }

    private String conditionKey;

    public String toString() {
        return conditionKey;
    }

    @Override
    public String getValue() {
        return conditionKey;
    }
}
