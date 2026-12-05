package net.ooder.vfs.business;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.FolderState;
import net.ooder.common.FolderType;
import net.ooder.common.JDSException;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.config.ErrorResultModel;
import net.ooder.config.ResultModel;
import net.ooder.config.UserBean;
import net.ooder.engine.ConnectInfo;
import net.ooder.jds.core.esb.EsbUtil;
import net.ooder.org.Person;
import net.ooder.org.PersonNotFoundException;
import net.ooder.org.conf.OrgConstants;
import net.ooder.server.JDSClientService;
import net.ooder.server.JDSServer;
import net.ooder.server.OrgManagerFactory;
import net.ooder.vfs.FileInfo;
import net.ooder.vfs.FileVersion;
import net.ooder.vfs.Folder;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.engine.VFSServer;
import net.ooder.vfs.event.VfsEventPublisher;
import net.ooder.vfs.event.VfsFileEvent;
import net.ooder.vfs.event.VfsFolderEvent;
import net.ooder.vfs.service.VFSClient;
import net.ooder.vfs.service.VFSDiskService;
import net.ooder.vfs.service.impl.VFSClientImpl;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@EsbBeanAnnotation(id = "VFSDiskService", name = "VFSDiskService服务", expressionArr = "VFSDiskServiceImpl()", desc = "VFSDiskService服务")
public class VFSDiskServiceImpl implements VFSDiskService {

    private static final Logger slfLog = LoggerFactory.getLogger(VFSDiskServiceImpl.class);

    private VFSClient vfsClient;

    protected static Log log = LogFactory.getLog(OrgConstants.VFSCONFIG_KEY.getType(), VFSDiskServiceImpl.class);

    public VFSDiskServiceImpl() {

    }

    private void publishFolderEvent(String path, VfsFolderEvent.FolderAction action) {
        try {
            VfsEventPublisher.getInstance().publishFolderEvent("VFSDiskService", path, path, null, action);
        } catch (Exception e) {
            log.warn("publishFolderEvent failed: " + e.getMessage());
        }
    }

    private void publishFileEvent(String path, VfsFileEvent.FileAction action) {
        try {
            VfsEventPublisher.getInstance().publishFileEvent("VFSDiskService", path, path, null, action);
        } catch (Exception e) {
            log.warn("publishFileEvent failed: " + e.getMessage());
        }
    }


    @Override
    public ResultModel<Folder> mkDir(String path) {
        ResultModel<Folder> userStatusInfo = new ResultModel<Folder>();
        try {
            Folder folder = getVFSClient().mkDir(path);
            // DIAG: log serialized JSON to verify ID field name
            String json = com.alibaba.fastjson2.JSON.toJSONString(folder);
            slfLog.info("[VFSDiskServiceImpl] mkDir DIAG: path={}, folderID={}, json={}", path, folder != null ? folder.getID() : "null", json.substring(0, Math.min(500, json.length())));
            userStatusInfo.setData(folder);
            publishFolderEvent(path, VfsFolderEvent.FolderAction.CREATED);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileInfo> createFile(String path, String name) {
        ResultModel<FileInfo> userStatusInfo = new ResultModel<FileInfo>();

        try {
            FileInfo fileInfo = getVFSClient().createFile(path, name);

            userStatusInfo.setData(fileInfo);
            publishFileEvent(path + name, VfsFileEvent.FileAction.CREATED);

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Folder> getFolderByPath(String path) {
        ResultModel<Folder> userStatusInfo = new ResultModel<Folder>();

        try {
            Folder folder = getVFSClient().getFolderByPath(path);
            if (folder != null) {
                log.debug("[VFS] getFolderByPath: path=" + path + ", id=" + folder.getID() + ", folderType=" + folder.getFolderType());
            }
            userStatusInfo.setData(folder);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileInfo> getFileInfoByPath(String path) {
        ResultModel<FileInfo> userStatusInfo = new ResultModel<FileInfo>();

        try {
            FileInfo fileInfo = getVFSClient().getFileByPath(path);
            userStatusInfo.setData(fileInfo);
        } catch (Throwable e) {
           // e.printStackTrace();
            log.warn(e);
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> delete(String path) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().delete(path);
            if (path.endsWith("/")) {
                publishFolderEvent(path, VfsFolderEvent.FolderAction.DELETED);
            } else {
                publishFileEvent(path, VfsFileEvent.FileAction.DELETED);
            }

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            userStatusInfo.setData(false);
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    @Override
    public ResultModel<Boolean> cloneFolder(String spath, String tpaht) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().copyFolder(spath, tpaht, false);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    @Override
    public ResultModel<Boolean> copyFolder(String spath, String tpaht) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().copyFolder(spath, tpaht);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileVersion> getVersionByPath(String path) {
        ResultModel<FileVersion> userStatusInfo = new ResultModel<FileVersion>();

        try {
            FileVersion version = getVFSClient().getVersionByPath(path);
            userStatusInfo.setData(version);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> updateFileInfo(String path, String name, String descrition) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().updateFileInfo(path, name, descrition);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    @Override
    public ResultModel<Boolean> updateFolderInfo(String path, String name, String descrition, FolderType type) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            log.debug("[VFS-DEBUG] updateFolderInfo: path=" + path + ", name=" + name + ", type=" + type + " (class=" + (type != null ? type.getClass().getName() : "null") + ")");
            getVFSClient().updateFolderInfo(path, name, descrition, type);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> updateFolderState(String path, FolderState state) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().updateFolderState(path, state);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> copyFile(String path, String newpath) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().copyFile(path, newpath);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileInfo> createFile2(String path, String name, String descrition) {
        ResultModel<FileInfo> userStatusInfo = new ResultModel<FileInfo>();

        try {


            FileInfo fileInfo = getVFSClient().createFile(path, name);
            if (descrition != null && !descrition.equals(name)) {
                getVFSClient().updateFileInfo(fileInfo.getPath(), name, descrition);
            }
            userStatusInfo.setData(fileInfo);

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Folder> mkDir2(String path, String descrition, FolderType type) {
        ResultModel<Folder> userStatusInfo = new ResultModel<Folder>();
        try {
            Folder folder = getVFSClient().mkDir(path);
            if (folder == null) {
                userStatusInfo = new ErrorResultModel();
                ((ErrorResultModel) userStatusInfo).setErrdes("VFS mkDir failed for path=" + path + ": mkDir returned null");
                return userStatusInfo;
            }
            FolderType existingType = folder.getFolderType();
            String folderName = folder.getName();
            if ((descrition != null && !descrition.equals(folderName))
                    || (type != null && existingType != null && !existingType.equals(type))
                    || (type != null && existingType == null)) {
                getVFSClient().updateFolderInfo(path, folderName, descrition, type);
                folder = getVFSClient().getFolderByPath(path);
            }

            userStatusInfo.setData(folder);
        } catch (Throwable e) {
            userStatusInfo = new ErrorResultModel();
            String msg = e.getClass().getSimpleName() + " at mkDir2 path=" + path;
            if (e.getMessage() != null) msg = e.getMessage() + " at mkDir2 path=" + path;
            if (e.getCause() != null && e.getCause().getMessage() != null) msg = e.getCause().getMessage() + " at mkDir2 path=" + path;
            ((ErrorResultModel) userStatusInfo).setErrdes(msg);
            log.warn("[mkDir2] Failed: " + msg);
            log.error("[mkDir2] 完整堆栈: path=" + path, e);
        }

        return userStatusInfo;
    }


    @Override
    public ResultModel<FileVersion> createFileVersion(String path, String filehash) {
        ResultModel<FileVersion> userStatusInfo = new ResultModel<FileVersion>();
        try {
            FileVersion fileVersion = getVFSClient().createFileVersion(path, filehash);

            if (fileVersion != null) {
                userStatusInfo.setData(fileVersion);
            }
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel<FileVersion>();
            //   ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    public VFSClient getVFSClient() {

        if (this.vfsClient == null) {
            if (JDSServer.isMockMode()) {
                vfsClient = new VFSClientImpl();
                ConnectInfo connectInfo = new ConnectInfo("mock-user-id", "admin", "");
                try {
                    vfsClient.connect(connectInfo);
                } catch (JDSException e) {
                    e.printStackTrace();
                }
            } else {
                try {
                    JDSClientService client = (JDSClientService) EsbUtil.parExpression(JDSClientService.class);
                    vfsClient = VFSServer.getInstance().getVFSService(client);
                } catch (Throwable e) {
                    e.printStackTrace();
                }

                if (vfsClient == null) {
                    vfsClient = new VFSClientImpl();
                    try {
                        Person person = OrgManagerFactory.getOrgManager().getPersonByAccount(UserBean.getInstance().getUsername());
                        ConnectInfo connectInfo = new ConnectInfo(person.getID(), person.getAccount(), person.getPassword());
                        vfsClient.connect(connectInfo);
                    } catch (JDSException e) {
                        e.printStackTrace();
                    } catch (PersonNotFoundException e) {
                        e.printStackTrace();
                    }
                }
            }
        }
        if (vfsClient == null) {
            this.log.error("vfsClient [" + vfsClient + "]");
        }

        return vfsClient;
    }
}
