package net.ooder.vfs.adapter;

import net.ooder.common.ConfigCode;
import net.ooder.org.conf.OrgConfig;

public class FileAdapterFactory {

    private static final FileAdapterFactory instance = new FileAdapterFactory();

    private FileAdapterFactory() {
    }

    public static FileAdapterFactory getInstance() {
        return instance;
    }

    public FileAdapter getFileAdapter(ConfigCode subSystemId, String rootPath) {
        if (subSystemId == null) {
            subSystemId = ConfigCode.vfs;
        }
        return OrgConfig.getInstance(subSystemId).getFileAdapter(rootPath);
    }

    public FileAdapter getFileAdapter(ConfigCode subSystemId) {
        return getFileAdapter(subSystemId, null);
    }
}
