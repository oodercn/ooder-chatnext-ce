package net.ooder.vfs.client.impl;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.client.GetJDSClient;
import net.ooder.common.JDSException;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.config.*;
import net.ooder.engine.ConnectInfo;
import net.ooder.jds.core.esb.EsbUtil;
import net.ooder.org.Person;
import net.ooder.org.PersonNotFoundException;
import net.ooder.org.conf.OrgConstants;
import net.ooder.server.JDSClientService;
import net.ooder.server.OrgManagerFactory;
import net.ooder.vfs.*;
import net.ooder.vfs.ct.CtFileVersion;
import net.ooder.vfs.engine.VFSServer;
import net.ooder.vfs.service.VFSClient;
import net.ooder.vfs.service.VFSClientService;
import net.ooder.vfs.service.impl.VFSClientImpl;
import net.ooder.web.util.PageUtil;

import java.util.*;

@EsbBeanAnnotation(id = "VFSClientService", name = "VFSClientService服务", expressionArr = "VFSClientServiceImpl()", desc = "VFSClientService服务")
public class VFSClientServiceImpl implements VFSClientService {

    private VFSClient vfsClient;

    protected static Log log = LogFactory.getLog(OrgConstants.VFSCONFIG_KEY.getType(), VFSClientServiceImpl.class);

    public VFSClientServiceImpl() {

    }


    @Override
    public ResultModel<Folder> getFolderByID(String folderId) {
        ResultModel<Folder> userStatusInfo = new ResultModel<Folder>();

        try {
            Folder folder = getVFSClient().getFolderByID(folderId);
            userStatusInfo.setData(folder);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileInfo> getFileInfoByID(String fileId) {
        ResultModel<FileInfo> userStatusInfo = new ResultModel<FileInfo>();

        try {
            FileInfo file = getVFSClient().getFileInfoByID(fileId);
            userStatusInfo.setData(file);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileCopy> getFileCopyById(String id) {
        ResultModel<FileCopy> userStatusInfo = new ResultModel<FileCopy>();

        try {
            FileCopy file = getVFSClient().getFileCopyById(id);
            userStatusInfo.setData(file);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileVersion> getVersionById(String versionId) {
        ResultModel<FileVersion> userStatusInfo = new ResultModel<FileVersion>();

        try {
            FileVersion file = getVFSClient().getVersionById(versionId);
            if (file != null) {
                userStatusInfo.setData(new CtFileVersion(file));
            }

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> deleteFile(String[] fileIds) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().deleteFile(Arrays.asList(fileIds));
        } catch (Throwable e) {
            userStatusInfo = new ErrorResultModel();
            userStatusInfo.setData(false);
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> deleteFolder(String folderId) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().deleteFolder(folderId);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> copyView(List<FileView> views, FileVersion newVersion) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().copyView(views, newVersion);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<FileInfo>> getPersonDeletedFile(String userId) {
        ListResultModel<List<FileInfo>> userStatusInfo = new ListResultModel<List<FileInfo>>();
        try {
            List<FileInfo> files = getVFSClient().getPersonDeletedFile(userId);
            userStatusInfo = PageUtil.getDefaultPageList(files);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();
            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<Folder>> getPersonDeletedFolder(String userId) {
        ListResultModel<List<Folder>> userStatusInfo = new ListResultModel<List<Folder>>();

        try {
            List<Folder> folders = getVFSClient().getPersonDeletedFolder(userId);
            userStatusInfo.setData(folders);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileInfo> getDeletedFile(String fileId) {
        ResultModel<FileInfo> userStatusInfo = new ResultModel<FileInfo>();

        try {
            FileInfo file = getVFSClient().getDeletedFile(fileId);
            userStatusInfo.setData(file);
        } catch (Throwable e) {
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Folder> getDeletedFolder(String folderId) {
        ResultModel<Folder> userStatusInfo = new ResultModel<Folder>();

        try {
            Folder folder = getVFSClient().getDeletedFolder(folderId);
            userStatusInfo.setData(folder);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;

    }


    @Override
    public ListResultModel<Set<String>> getVersionByHash(String hash) {
        ListResultModel<Set<String>> userStatusInfo = new ListResultModel<Set<String>>();
        LinkedHashSet<String> versionIdSet = new LinkedHashSet();

        try {
            List<FileVersion> versoions = getVFSClient().getVersionByHash(hash);

            for (FileVersion version : versoions) {
                versionIdSet.add(version.getVersionID());
            }

            userStatusInfo.setData(versionIdSet);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<Boolean> removeFileInfo(String fileId) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();

        try {
            getVFSClient().removeFileInfo(fileId);
        } catch (Throwable e) {
            userStatusInfo = new ErrorResultModel();
            e.printStackTrace();
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ResultModel<FileLink> getFileLinkByID(String linkId) {
        ResultModel<FileLink> userStatusInfo = new ResultModel<FileLink>();

        try {
            FileLink link = getVFSClient().getFileLinkByID(linkId);
            userStatusInfo.setData(link);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<FileInfo>> getChiledFileList(String id) {
        ListResultModel<List<FileInfo>> userStatusInfo = new ListResultModel<List<FileInfo>>();

        try {
            List<FileInfo> files = getVFSClient().getChiledFileList(id);
            userStatusInfo.setData(files);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<Folder>> getChildrenFolderList(String id) {
        ListResultModel<List<Folder>> userStatusInfo = new ListResultModel<List<Folder>>();

        try {
            List<Folder> folders = getVFSClient().getChildrenFolderList(id);
            userStatusInfo.setData(folders);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<Folder>> loadFolderList(String[] ids) {
        ListResultModel<List<Folder>> userStatusInfo = new ListResultModel<List<Folder>>();
        try {
            List<Folder> folders = new ArrayList<Folder>();

            for (String id : ids) {
                try {
                    Folder folder = getVFSClient().getFolderByID(id);
                    if (folder != null) {
                        folders.add(folder);
                    }

                } catch (Throwable e) {
                    e.printStackTrace();
                }

            }
            userStatusInfo.setData(folders);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;

    }

    @Override
    public ListResultModel<List<FileInfo>> loadFileList(String[] ids) {
        ListResultModel<List<FileInfo>> userStatusInfo = new ListResultModel<List<FileInfo>>();
        List<FileInfo> fileInfos = new ArrayList<FileInfo>();
        try {
            for (String id : ids) {
                FileInfo fileInfo = getVFSClient().getFileInfoByID(id);
                fileInfos.add(fileInfo);

            }
            userStatusInfo.setData(fileInfos);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<FileView>> loadFileViewList(String[] ids) {

        ListResultModel<List<FileView>> userStatusInfo = new ListResultModel<List<FileView>>();
        List<FileView> views = new ArrayList<FileView>();
        try {
            for (String id : ids) {
                FileView fileInfo = getVFSClient().getFileViewByID(id);
                views.add(fileInfo);

            }
            userStatusInfo = PageUtil.getDefaultPageList(views);

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;

    }

    @Override
    public ListResultModel<List<FileVersion>> loadVersionList(String[] ids) {

        ListResultModel<List<FileVersion>> userStatusInfo = new ListResultModel<List<FileVersion>>();
        List<FileVersion> versions = new ArrayList<FileVersion>();
        try {
            for (String id : ids) {
                FileVersion version = getVFSClient().getVersionById(id);
                versions.add(version);
            }
            userStatusInfo.setData(versions);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }

    @Override
    public ListResultModel<List<Folder>> getChildrenFolderRecursivelyList(String id) {
        ListResultModel<List<Folder>> userStatusInfo = new ListResultModel<List<Folder>>();

        try {
            List<Folder> folders = getVFSClient().getChildrenFolderRecursivelyList(id);
            userStatusInfo = PageUtil.getDefaultPageList(folders);

        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();

            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    @Override
    public ResultModel<FileView> getFileViewByID(String fileViewId) {

        ResultModel<FileView> userStatusInfo = new ResultModel<FileView>();

        try {
            FileView fileView = getVFSClient().getFileViewByID(fileViewId);
            userStatusInfo.setData(fileView);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();

            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;

    }

    @Override
    public ResultModel<FileView> createViewByVersionId(String versionId, String objectId, Integer fileIndex) {
        ResultModel<FileView> userStatusInfo = new ResultModel<FileView>();
        FileVersion version;
        try {
            version = getVFSClient().getVersionById(versionId);
            FileView view = version.createView(objectId, fileIndex);
            userStatusInfo.setData(view);

        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    @Override
    public ListResultModel<List<FileInfo>> getChiledFileRecursivelyList(String id) {
        ListResultModel<List<FileInfo>> userStatusInfo = new ListResultModel<List<FileInfo>>();

        try {
            List<FileInfo> files = getVFSClient().getChiledFileRecursivelyList(id);
            userStatusInfo = PageUtil.getDefaultPageList(files);
        } catch (Throwable e) {
            e.printStackTrace();
            userStatusInfo = new ErrorListResultModel();
            ((ErrorListResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;
    }


    public VFSClient getVFSClient() {

        if (this.vfsClient == null) {

            if (net.ooder.server.JDSServer.isMockMode()) {
                vfsClient = new VFSClientImpl();
                net.ooder.engine.ConnectInfo connectInfo = new net.ooder.engine.ConnectInfo("mock-user-id", "admin", "");
                try {
                    vfsClient.connect(connectInfo);
                } catch (net.ooder.common.JDSException e) {
                    e.printStackTrace();
                }
            } else {
                try {
                    JDSClientService client = EsbUtil.parExpression(JDSClientService.class);
                    vfsClient = VFSServer.getInstance().getVFSService(client);
                } catch (Exception e) {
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
        return vfsClient;
    }

    @Override
    public ResultModel<Boolean> updateFileVersionInfo(String fileVersionId, String hash) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().updateFileVersionInfo(fileVersionId, hash);
            userStatusInfo.setData(true);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;


    }


    @Override
    public ResultModel<Boolean> updateFileViewInfo(FileView view) {
        ResultModel<Boolean> userStatusInfo = new ResultModel<Boolean>();
        try {
            getVFSClient().updateFileViewInfo(view);
        } catch (VFSException e) {
            e.printStackTrace();
            userStatusInfo = new ErrorResultModel();
            ((ErrorResultModel) userStatusInfo).setErrcode(e.getErrorCode());
            ((ErrorResultModel) userStatusInfo).setErrdes(e.getMessage());
        }

        return userStatusInfo;

    }

}
