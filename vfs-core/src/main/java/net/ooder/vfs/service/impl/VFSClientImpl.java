package net.ooder.vfs.service.impl;

import com.alibaba.fastjson2.JSONObject;
import net.ooder.client.JDSSessionFactory;
import net.ooder.common.*;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.context.JDSContext;
import net.ooder.engine.ConnectInfo;
import net.ooder.engine.ConnectionHandle;
import net.ooder.engine.JDSSessionHandle;
import net.ooder.org.OrgManager;
import net.ooder.org.conf.OrgConstants;
import net.ooder.server.JDSClientService;
import net.ooder.server.JDSServer;
import net.ooder.server.OrgManagerFactory;
import net.ooder.vfs.*;
import net.ooder.vfs.VFSConstants;
import net.ooder.vfs.engine.DbVFSManager;
import net.ooder.vfs.manager.inner.DBFileVersion;
import net.ooder.vfs.manager.inner.DBFileView;
import net.ooder.vfs.proxy.FileInfoProxy;
import net.ooder.vfs.proxy.FolderProxy;
import net.ooder.vfs.service.VFSClient;

import java.util.List;

public class VFSClientImpl implements VFSClient {

    /**
     * configCode
     */
    private ConfigCode configCode = OrgConstants.VFSCONFIG_KEY;

    /**
     * sessionHandle
     */
    private JDSSessionHandle sessionHandle;

    private JDSServer jdsServer;

    private OrgManager orgManager;

    private JDSClientService client;

    private ConnectInfo connInfo;

    private VFSManager vfsManager;

    public static final Log logger = LogFactory.getLog(JDSConstants.CONFIG_KEY, VFSClient.class);

    public VFSClientImpl() {
        this.vfsManager = new DbVFSManager();
        if (JDSServer.isMockMode()) {
            this.orgManager = null;
        } else {
            try {
                this.jdsServer = JDSServer.getInstance();
            } catch (JDSException e) {
                e.printStackTrace();
            }
            this.orgManager = OrgManagerFactory.getOrgManager();
        }
    }


    public void connect(ConnectInfo connInfo) throws JDSException {
        this.connInfo = connInfo;
        if (JDSServer.isMockMode()) {
            return;
        }
        if (client == null) {
            sessionHandle = JDSSessionFactory.newSessionHandle(connInfo.getUserID());
            client = JDSServer.getInstance().getJDSClientService(sessionHandle, configCode);
            client.connect(connInfo);
        }
        this.jdsServer.connect(this.client);
    }

    public ReturnType disconnect() throws JDSException {
        checkLogin();
        this.jdsServer.disconnect(this.client.getSessionHandle());
        this.connInfo = null;
        return new ReturnType(ReturnType.MAINCODE_SUCCESS);
    }

    public ConnectInfo getConnectInfo() {
        return this.connInfo;
    }

    public OrgManager getOrgManager() {
        return this.orgManager;
    }

    public void setOrgManager(OrgManager orgManager) {
        this.orgManager = orgManager;
    }

    public String getconfigCode() {
        return this.configCode.getType();
    }

    @Override
    public ConfigCode getConfigCode() {
        return null;
    }

    public JDSSessionHandle getSessionHandle() {
        return this.client.getSessionHandle();
    }

    public void setconfigCode(String configCode) {
        this.configCode = ConfigCode.fromType(configCode);
    }

    public void checkLogin() throws JDSException {
        if (getConnectInfo() == null)
            throw new JDSException("用户未登录", JDSException.NOTLOGINEDERROR);
    }

    public void setClientService(JDSClientService client) {
        this.client = client;
    }

    public ConnectionHandle getConnectionHandle() {
        return this.client.getConnectionHandle();
    }

    public JDSContext getContext() {
        return this.client.getContext();
    }

    public void setConnectionHandle(ConnectionHandle handle) {
        this.client.setConnectionHandle(handle);
    }

    public void setContext(JDSContext context) {
        this.client.setContext(context);
    }

    @Override
    public String getSystemCode() {
        return this.getContext().getSystemCode();
    }

    @Override
    public Folder mkDir(String path) throws VFSException {
        return vfsManager.mkDir(path);
    }

    @Override
    public Folder getFolderByPath(String path) throws VFSException {
        return vfsManager.getFolderByPath(path);
    }

    @Override
    public FileInfo getFileByPath(String path) throws VFSException {
        return vfsManager.getFileInfoByPath(path);
    }

    @Override
    public void delete(String path) throws VFSException {
        if (path.endsWith("/")) {
            Folder folder = vfsManager.getFolderByPath(path);
            try {
                vfsManager.deleteFolder(folder.getID());
            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }
        } else if (path.indexOf(VFSConstants.URLVERSION) > -1) {
            FileVersion version = this.getVersionByPath(path);
            vfsManager.deleteFileVersion(version.getVersionID());
        } else {
            FileInfo fileInfo = vfsManager.getFileInfoByID(path);
            vfsManager.deleteFile(fileInfo.getID());
        }
    }

    @Override
    public FileInfo createFile(String path, String name) throws VFSException {
        this.logger.info("creatFile  path=" + path + " name=" + name);
        Folder folder = vfsManager.mkDir(path);
        FileInfo fileInfo = null;
        if (folder != null) {
            String filepath = folder.getPath() + name;
            try {
                fileInfo = this.getFileByPath(filepath);
            } catch (VFSException e) {
                e.printStackTrace();
            }

            if (fileInfo == null) {
                fileInfo = folder.createFile(name, this.getConnectInfo().getUserID());
            }

            this.logger.info("createFile fileInfo id=" + JSONObject.toJSONString(fileInfo));

        }

        return fileInfo;
    }

    @Override
    public void cleanFolder(String path) throws VFSException {

        Folder folder = vfsManager.getFolderByPath(path);
        if (folder != null) {
            vfsManager.cleanFolder(folder.getID());
        } else {
            throw new VFSException("VFSFolderNotFound [" + path + "]");
        }


    }

    @Override
    public void cleanFile(String path) throws VFSException {
        Folder folder = vfsManager.getFolderByPath(path);
        if (folder != null) {
            vfsManager.cleanFile(folder.getID());
        } else {
            throw new VFSException("VFSFolderNotFound [" + path + "]");
        }
    }

    @Override
    public void resotreDeletedFile(String path) throws VFSException {
        FileInfo fileInfo = vfsManager.getFileInfoByPath(path);
        if (fileInfo != null) {
            vfsManager.resotreDeletedFile(fileInfo.getID());
        } else {
            throw new VFSException("VFSFileNotFound [" + path + "]");
        }

    }

    @Override
    public void resotreDeletedFolder(String path) throws VFSException {
        Folder folder = vfsManager.getFolderByPath(path);
        if (folder != null) {
            vfsManager.resotreDeletedFolder(folder.getID());
        } else {
            throw new VFSException("VFSFolderNotFound [" + path + "]");
        }

    }

    @Override
    public void copyFolder(String path, String newpath) throws VFSException {
        copyFolder(path, newpath, true);
    }

    @Override
    public void copyFolder(String path, String newpath, boolean hasSelf) throws VFSException {
        Folder folder = vfsManager.getFolderByPath(path);
        Folder newfolder = this.mkDir(newpath);

        if (folder != null && newfolder != null) {
            if (hasSelf) {
                newfolder = newfolder.createChildFolder(folder.getName(), folder.getDescription(), folder.getPersonId());
            }
            vfsManager.copyFolder(folder.getID(), newfolder.getID());
        } else {
            throw new VFSException("VFSFolderNotFound [spath=" + path + " sfolder=" + folder + ",tfolder=" + newfolder + " tpath=" + newpath + "]");
        }
    }

    @Override
    public void copyFile(String path, String newpath) throws VFSException {
        FileInfo fileInfo = vfsManager.getFileInfoByPath(path);
        Folder newFolder = vfsManager.getFolderByPath(newpath);
        if (fileInfo != null && newFolder != null) {
            vfsManager.copyFile(fileInfo, newFolder);
        } else {
            throw new VFSException("VFSNotFound [" + path + "," + newpath + "]");
        }
    }

    @Override
    public void moveFolder(String path, String newpath) throws VFSException {
        Folder folder = vfsManager.getFolderByPath(path);
        Folder newfolder = vfsManager.getFolderByPath(newpath);
        if (folder != null && newfolder != null) {
            vfsManager.moveFolder(path, newpath);
        } else {
            throw new VFSException("VFSFolderNotFound [" + path + "," + newpath + "]");
        }
    }

    @Override
    public void moveFile(String path, String newpath) throws VFSException {
        FileInfo fileInfo = vfsManager.getFileInfoByPath(path);
        Folder newFolder = vfsManager.getFolderByPath(newpath);
        if (fileInfo != null && newFolder != null) {
            vfsManager.moveFile(path, newpath);
        } else {
            throw new VFSException("VFSNotFound [" + path + "," + newpath + "]");
        }
    }


    @Override
    public Folder getFolderByID(String folderId) {
        return vfsManager.getFolderByID(folderId);
    }

    @Override
    public Folder getDeletedFolder(String folderId) {
        return vfsManager.getDeletedFolder(folderId);
    }

    @Override
    public FileInfo getFileInfoByID(String fileId) {
        return vfsManager.getFileInfoByID(fileId);
    }

    @Override
    public FileObject getFileObjectByHash(String hash) {
        return vfsManager.getFileObjectByHash(hash);
    }

    @Override
    public FileCopy getFileCopyById(String id) {
        return vfsManager.getFileCopyById(id);
    }

    @Override
    public FileVersion getVersionById(String versionId) throws VFSException {
        return vfsManager.getVersionById(versionId);
    }


    @Override
    public void updateFileVersion(FileVersion fileVersion) {
        vfsManager.updateFileVersion(fileVersion);
    }

    @Override
    public void removeFileInfo(String fileId) {
        vfsManager.removeFileInfo(fileId);
    }

    @Override
    public void copyView(List<FileView> views, FileVersion newVersion) {
        vfsManager.copyView(views, newVersion);
    }

    @Override
    public void deleteFolder(String folderId) throws VFSFolderNotFoundException {
        vfsManager.deleteFolder(folderId);
    }

    @Override
    public void deleteFile(List<String> fileIds) throws VFSException {
        this.vfsManager.deleteFile(fileIds.toArray(new String[]{}));

    }

    @Override
    public List<FileInfo> getPersonDeletedFile(String userId) throws VFSException, VFSFolderNotFoundException {
        return this.vfsManager.getPersonDeletedFile(userId);
    }

    @Override
    public List<Folder> getPersonDeletedFolder(String userId) throws VFSException {
        return this.vfsManager.getPersonDeletedFolder(userId);
    }

    @Override
    public FileInfo getDeletedFile(String fileId) {
        return this.vfsManager.getDeletedFile(fileId);
    }


    @Override
    public List<FileVersion> getVersionByHash(String hash) {
        return this.vfsManager.getVersionByHash(hash);
    }

    @Override
    public FileLink getFileLinkByID(String linkId) {
        return this.vfsManager.getFileLinkByID(linkId);
    }

    @Override
    public List<Folder> getChildrenFolderRecursivelyList(String id) {
        return this.vfsManager.getChildrenFolderRecursivelyList(id);
    }

    @Override
    public List<FileInfo> getChiledFileList(String id) {
        return this.vfsManager.getChiledFileList(id);
    }

    @Override
    public List<Folder> getChildrenFolderList(String id) {
        return this.vfsManager.getChildrenFolderList(id);
    }

    @Override
    public void setSystemCode(String systemCode) {

    }


    @Override
    public List<FileInfo> getChiledFileRecursivelyList(String id) {
        return this.vfsManager.getChiledFileRecursivelyList(id);
    }

    @Override
    public FileObject getFileObjectByID(String id) throws VFSException {
        return this.vfsManager.getFileObjectById(id);
    }

    @Override
    public FileView getFileViewByID(String fileViewId) throws VFSException {
        // TODO Auto-generated method stub
        return this.vfsManager.getFileViewByID(fileViewId);
    }

    @Override
    public void updateFileInfo(String path, String name, String descrition) throws VFSException {

        FileInfoProxy fileInfoproxy = (FileInfoProxy) this.vfsManager.getFileInfoByPath(path);
        fileInfoproxy.setName(name);
        fileInfoproxy.setDescription(descrition);

        this.vfsManager.commitFolder(fileInfoproxy.getFolder());
    }

    @Override
    public void updateFolderInfo(String path, String name, String descrition) throws VFSException {
        FolderProxy folderInfoproxy = (FolderProxy) vfsManager.getFolderByPath(path);
        if (folderInfoproxy != null) {
            if (name != null) {
                folderInfoproxy.setName(name);
            }
            folderInfoproxy.setDescription(descrition);
            vfsManager.commitFolder(folderInfoproxy.getParent());
        } else {
            throw new VFSException("folder is null path=" + path);
        }

    }


    @Override
    public void updateFolderInfo(String path, String name, String descrition, FolderType type) throws VFSException {
        FolderProxy folderInfoproxy = (FolderProxy) vfsManager.getFolderByPath(path);
        if (folderInfoproxy != null) {
            if (name != null) {
                folderInfoproxy.setName(name);
            }
            folderInfoproxy.setDescription(descrition);
            if (type == null) {
                type = FolderType.folder;
            }
            folderInfoproxy.setFolderType(type);
            vfsManager.updateFolderInfo(folderInfoproxy);
        } else {
            throw new VFSException("folder is null path=" + path);
        }

    }


    @Override
    public void updateFileVersionInfo(String fileVersionId, String hash) throws VFSException {
        DBFileVersion version = (DBFileVersion) vfsManager.getVersionById(fileVersionId);
        if (version != null) {
            FileObject fileObject = this.vfsManager.getFileObjectByHash(hash);
            version.setFileObjectId(fileObject.getID());
            this.vfsManager.updateFileVersion(version);
        } else {
            throw new VFSException("version is null path=" + version.getPath());
        }

    }

    @Override
    public FileVersion createFileVersion(String path, String filehash) throws VFSException {
        FileVersion fileVersion = null;
        try {
            fileVersion = vfsManager.createFileVersion(path, filehash, this.getConnectInfo().getUserID());

        } catch (VFSException e) {
            throw new VFSException(e);
        }
        return fileVersion;

    }


    @Override
    public FileVersion getVersionByPath(String path) throws VFSException {
        FileVersion currVersion = null;
        if (path.indexOf(VFSConstants.URLVERSION) > -1) {
            String[] filePaths = path.split(VFSConstants.URLVERSION);
            FileInfo fileInfo = this.getFileByPath(filePaths[0]);
            List<FileVersion> versions = fileInfo.getVersionList();

            for (FileVersion version : versions) {
                if (version.getIndex().equals(Integer.valueOf(filePaths[1]))) {
                    return version;
                }
            }
        } else {
            FileInfo fileInfo = this.getFileByPath(path);
            if (fileInfo != null) {
                currVersion = fileInfo.getCurrentVersion();
            }
        }
        return currVersion;
    }

    @Override
    public void updateFolderState(String path, FolderState state) throws VFSException {
        FolderProxy folderInfoproxy = (FolderProxy) vfsManager.getFolderByPath(path);

        if (folderInfoproxy != null) {
            folderInfoproxy.setState(state);
            vfsManager.updateFolderInfo(folderInfoproxy);
        } else {
            throw new VFSException("folder is null path=" + path);
        }
    }

    @Override
    public void updateFileViewInfo(FileView view) throws VFSException {
        DBFileView dbview = (DBFileView) vfsManager.getFileViewByID(view.getID());
        dbview.setName(view.getName());
        dbview.setFileObjectId(view.getFileObjectId());
        dbview.setFileIndex(view.getFileIndex());
        dbview.setFileType(view.getFileType());
        dbview.setVersionId(view.getVersionId());
        vfsManager.updateFileViewInfo(view);
    }

}
