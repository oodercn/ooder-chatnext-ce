package net.ooder.vfs.engine;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ConfigCode;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.context.JDSActionContext;
import net.ooder.context.JDSContext;
import net.ooder.server.JDSServer;
import net.ooder.server.OrgManagerFactory;
import net.ooder.server.SubSystem;
import net.ooder.thread.JDSThreadFactory;
import net.ooder.vfs.*;
import net.ooder.vfs.engine.event.FileEvent;
import net.ooder.vfs.engine.event.FileVersionEvent;
import net.ooder.vfs.engine.event.FolderEvent;
import net.ooder.vfs.engine.event.VFSEventControl;
import net.ooder.vfs.enums.FileEventEnums;
import net.ooder.vfs.enums.FileVersionEventEnums;
import net.ooder.vfs.enums.FolderEventEnums;
import net.ooder.vfs.manager.dbimpl.DBFileInfoManager;
import net.ooder.vfs.manager.dbimpl.DBFolderManager;
import net.ooder.vfs.manager.inner.*;
import net.ooder.vfs.proxy.FileInfoProxy;
import net.ooder.vfs.proxy.FolderProxy;

import java.io.Serializable;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * <p>
 * Title: VFS中间件
 * </p>
 * <p>
 * Description:
 * </p>
 * <p>
 * Copyright: jds Copyright (c) 2012-2014
 * </p>
 * <p>
 * Company: www.justdos.net
 * </p>
 *
 * @author wenzhangli
 * @version 3.0
 */

@EsbBeanAnnotation(id = "VFSManager", name = "VFS文件管理", expressionArr = "DbVFSManager()", desc = "VFS文件管理")
/**
 * ★ Phase 1 (2026-08-13): 废弃标记 — 旧式数据库VFS。
 *
 * <p><b>状态: 已废弃 (DEPRECATED)</b></p>
 * <p>本类基于 VFS_FOLDER/VFS_FILE/VFS_FILE_VERSION/VFS_FILE_OBJECT/VFS_FILE_VIEW 数据库表，
 * 属于旧式ESB VFS体系。新代码应使用 SkillFlow VFS (data/skillflow-vfs/ 文件系统)，
 * 通过 {@code SkillFlowVfsController} (REST API) 或 {@code UnifiedVFSManager} 访问。</p>
 *
 * <p><b>迁移路径:</b></p>
 * <ul>
 *   <li>旧式数据库VFS: DbVFSManager → VFS_FOLDER/VFS_FILE 表</li>
 *   <li>新式SkillFlow VFS: SkillFlowVfsController → data/skillflow-vfs/ 文件系统</li>
 *   <li>桥接: 可通过 {@code VfsMigrationUtil} 迁移旧数据到新VFS</li>
 * </ul>
 *
 * <p><b>保留原因:</b> 兼容遗留BPM流程中使用的旧VFS路径引用，在完全迁移前不能删除。</p>
 *
 * @deprecated 使用新式 SkillFlow VFS 替代 (data/skillflow-vfs/)
 */
@Deprecated
public class DbVFSManager implements VFSManager, Serializable {
    // 缓冲管理器

    private ConfigCode subSystemId;
    private static ConfigCode configKey = ConfigCode.vfs;


    private VFSRoManager roManager;
    private Log log = LogFactory.getLog(VFSConstants.CONFIG_KEY, DbVFSManager.class);

    private static String SUCCESS = "1";
    private static String FAILED = "-1";

    static ExecutorService pool = Executors.newFixedThreadPool(20, new JDSThreadFactory("upload"));


    public DbVFSManager() {

        this.init(ConfigCode.vfs);
    }

    public void init(ConfigCode subSystemId) {
        try {
            if (subSystemId == null) {
                JDSContext ctx = JDSActionContext.getActionContext();
                if (ctx != null) {
                    Object paramVal = ctx.getParams("subSystemId");
                    if (paramVal != null) {
                        subSystemId = ConfigCode.fromType((String) paramVal);
                    }
                }
            }
        } catch (Exception e) {
            subSystemId = configKey;
        }

        if (subSystemId == null) {
            subSystemId = ConfigCode.vfs;
        }

        if (!JDSServer.isMockMode()) {
            SubSystem system = OrgManagerFactory.getInstance().getSystemMap().get(subSystemId);
            if (system != null) {
                subSystemId = system.getConfigname();
            } else {
                subSystemId = ConfigCode.vfs;
            }
        }

        if (subSystemId == null) {
            subSystemId = ConfigCode.vfs;
        }

        this.subSystemId = subSystemId;

        this.roManager = VFSRoManager.getInstance();
        // log.debug("[DbVFSManager] Before init(), initialized=" + roManager.isInitialized());
        roManager.init();
        log.debug("[DbVFSManager] After init(), cacheEnabled=" + roManager.isCacheEnabled() + ", cacheLoad=" + roManager.isCacheLoad());
        if (!roManager.isCacheEnabled()) {
            roManager.reloadCache();
        }
    }

    @Override
    public List<Folder> getTopFolder() {

        List<Folder> folders = new ArrayList<Folder>();
        List<String> folderIds = roManager.getTopFolder(subSystemId);
        for (String folderId : folderIds) {
            folders.add(this.getFolderByID(folderId));
        }
        return folders;
    }


    public FileInfo getDeletedFile(String fileId) {
        FileInfo FileInfo = this.getFileInfoByID(fileId);
        return FileInfo;

    }

    public boolean fileIsAlreayExit(String hash) {
        return roManager.getFileObjectByHash(hash) == null;
    }

    public Folder getFolderByPath(String path) {
        try {
            EIFolder eiFolder = roManager.getFolderByPath(path);
            if (eiFolder != null) {
                return this.getFolderByID(eiFolder.getID());
            }
        } catch (VFSFolderNotFoundException e) {
            log.debug("[DbVFSManager] getFolderByPath VFSFolderNotFound: " + e.getMessage());
        } catch (Exception e) {
            log.error("[DbVFSManager] getFolderByPath Exception: " + e.getMessage());
            e.printStackTrace();
        }
        return null;
    }

    public Folder getFolderByID(String folderId) {
        try {
            EIFolder eiFolder = roManager.getFolderByID(folderId);
            FolderProxy folder = null;
            if (eiFolder != null) {
                folder = new FolderProxy(eiFolder, this.subSystemId);
            }
            return folder;
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        }
        return null;
    }

    public FileInfo getFileInfoByID(String fileId) {
        EIFileInfo eifile = roManager.getFileInfoByID(fileId);
        FileInfoProxy file = null;
        if (eifile != null) {
            file = new FileInfoProxy(eifile, this.subSystemId);
        }

        return file;
    }


    /**
     * f
     *
     * @param eFileInfo
     * @param newFolder
     * @return
     * @throws VFSException
     */
    public String copyFile(FileInfo eFileInfo, Folder newFolder) throws VFSException {
        return copyFile(eFileInfo, newFolder, true);
    }

    public String copyFile(FileInfo eFileInfo, Folder newFolder, boolean commit) throws VFSException {
        Map map = new HashMap();
        this.fireFileEvent(eFileInfo.getPath(), FileEventEnums.beforeCopy, map);
        DBFileInfo copyFileInfo = null;
        try {
            EIFolder dbfolder = VFSRoManager.getInstance().getFolderByID(newFolder.getID());
            copyFileInfo = (DBFileInfo) dbfolder.createFile(eFileInfo.getName(), eFileInfo.getPersonId());
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        }


        copyFileInfo.setDescription(eFileInfo.getDescription());
        copyFileInfo.setRight(eFileInfo.getRight());

        // 拷贝版本
        FileVersion version = (FileVersion) eFileInfo.getCurrentVersion();
        if (version == null || version.getFileObject() == null) {
            return copyFileInfo.getID();
        }

        DBFileVersion copyVerson = (DBFileVersion) copyFileInfo.getCurrentVersion();
        if (copyVerson == null) {
            copyVerson = (DBFileVersion) copyFileInfo.createFileVersion();
        }

        copyVerson.setFileObjectId(version.getFileObject().getID());
        copyVerson.setSourceId(version.getVersionID());
        copyVerson.setCreateTime(System.currentTimeMillis());
        copyVerson.setPersonId(newFolder.getPersonId());
        roManager.updateVersion(copyVerson);
        // copyVerson.save();
        // 拷贝视图
        copyView(version.getViews(), copyVerson);
        if (commit) {
            commitFolder(newFolder);
        }

        this.fireFileEvent(copyFileInfo.getPath(), FileEventEnums.copyEnd, map);
        return copyFileInfo.getID();
    }

    private void copyChildFolder(Folder pfolder, Folder pNewFolder) throws VFSException {
        Map map = new HashMap();
        fireFolederEvent(pfolder.getPath(), FolderEventEnums.beforeCopy, map);
        if (pfolder == null || pNewFolder == null) {
            return;
        }
        List<FileInfo> childFileList = ((Folder) pfolder).getFileList();
        for (FileInfo eFileInfo : childFileList) {
            copyFile(eFileInfo, pNewFolder, false);
        }
        // 拷贝文件夹
        List<Folder> childFolderList = ((Folder) pfolder).getChildrenList();
        for (Folder childFolder : childFolderList) {
            Folder copyFolder = ((Folder) pNewFolder).createChildFolder(childFolder.getName(), pNewFolder.getPersonId());
            copyFolder.setDescription(childFolder.getDescription());
            // 递归子文件夹
            copyChildFolder(childFolder, copyFolder);


        }

    }

    public void copyFolder(Folder pfolder, Folder pNewFolder) throws VFSException {
        Map map = new HashMap();
        fireFolederEvent(pfolder.getPath(), FolderEventEnums.beforeCopy, map);
        copyChildFolder(pfolder, pNewFolder);
        commitFolder(pNewFolder);
        fireFolederEvent(pNewFolder.getPath(), FolderEventEnums.copyEnd, map);
    }

    /**
     * 文件夹复制
     *
     * @param folderId
     * @param newFolderId
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public void copyFolder(String folderId, String newFolderId) throws VFSException {
        Folder pfolder = getFolderByID(folderId);
        Folder newFolder = getFolderByID(newFolderId);
        if (pfolder == null || newFolder == null) {
            return;
        }
        copyFolder(pfolder, newFolder);

    }

    /**
     * copy时候排除文件
     *
     * @param folderId
     * @param newFolderId
     * @param limitFileIds
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public void copyFolder(String folderId, String newFolderId, List<String> limitFileIds) throws VFSException {
        Folder pfolder = getFolderByID(folderId);
        Folder newFolder = getFolderByID(newFolderId);
        if (pfolder == null || newFolder == null) {
            return;
        }
        // 拷贝文件
        List<FileInfo> childFileList = pfolder.getFileList();
        for (FileInfo FileInfo : childFileList) {
            if (!limitFileIds.contains(FileInfo.getID())) {
                copyFile(FileInfo, newFolder);
            }
        }
        // 拷贝文件夹
        List<Folder> childFolderList = pfolder.getChildrenList();

        for (Folder childFolder : childFolderList) {
            String childCopyFolderId = childFolder.getID();

            Folder childCopyFolder = newFolder.createChildFolder(childFolder.getName(), childFolder.getPersonId());
            childCopyFolder.setDescription(childFolder.getDescription());
            // 递归子文件夹
            copyFolder(childCopyFolderId, childFolder.getID());
        }
    }
//
//    public void addFolder(Folder folder) throws VFSException {
//
//        commitFolder(folder);
//
//    }
//
//    public void addFile(FileInfo vfsFile) throws VFSException {
//
//        // vfsFile.setUpdateTime(System.currentTimeMillis());
//        commitFolder(((FileInfo) vfsFile).getFolder());
//
//    }

    public void commitFolder(Folder folder) {
        // synchronized (folder.getPath().intern()) {
        EIFolder eiFolder = null;
        try {
            eiFolder = this.roManager.getFolderByID(folder.getID());
            roManager.commitFolder(eiFolder);
            this.roManager.getFolderCache().remove(folder.getID());

            Map map = new HashMap();
            // fireFolederEvent(folder.getPath(), FolderEventEnums.save, map);
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        } catch (VFSException e) {
            e.printStackTrace();
        }
        // }

    }

    public void updateFolderInfo(Folder folder) {
        EIFolder eiFolder = null;
        try {
            eiFolder = this.roManager.getFolderByID(folder.getID());
            roManager.updateFolderInfo(eiFolder);
            List<Folder> folderList = folder.getChildrenRecursivelyList();
            List<FileInfo> fileList = folder.getFileListRecursively();
            for (Folder childFolder : folderList) {
                if (childFolder != null) {
                    this.roManager.getFilePathCache().remove(childFolder.getPath());
                    this.roManager.getFolderCache().remove(childFolder.getID());
                }

            }

            for (FileInfo fileInfo : fileList) {
                if (fileInfo != null) {
                    this.roManager.getFilePathCache().remove(fileInfo.getPath());
                    this.roManager.getFileCache().remove(fileInfo.getID());
                }
            }

            this.roManager.getFilePathCache().remove(folder.getPath());
            this.roManager.getFolderCache().remove(folder.getID());
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        } catch (VFSException e) {
            e.printStackTrace();
        }

    }

    /**
     * @param userId
     * @param path
     * @param hash
     * @param length
     * @return
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public String commit(String userId, String path, String hash, long length, Map context) throws VFSException {
        FileInfo file = this.getFileInfoByPath(path);
        if (file == null) {
            return "-1";
        }
        log.info(" commit fileObject.... size=" + length);
        FileObject fileObject = (FileObject) getFileObjectByHash(hash);
        if (fileObject == null) {
            log.info(" fileObject is null ");
            fileObject = file.getCurrentVersion().getFileObject();
            fileObject.setHash(hash);
            fileObject.setLength(length);
            roManager.updateFileObject(fileObject);
        } else {
            FileObject fileObjectInit = file.getCurrentVersion().getFileObject();
            // 删除多余关联关系
            if (fileObjectInit != null && fileObjectInit.getID() != null) {
                roManager.deleteFileObject(fileObjectInit.getID());
            }
            DBFileVersion version = (DBFileVersion) file.getCurrentVersion();
            version.setFileObjectId(fileObject.getID());
            roManager.updateVersion(version);

            context.put(VFSConstants.VFS_PAHT, fileObject.getPath());

        }
        // logger.info("commit:" + path + " hash is " + hash + " fileObject Id " + file.getCurrentVersonId() + " length
        // "+ file.getCurrentVersonFileLength());
        // 文件存在创建版本

        EIFolder eiFolder = null;
        try {
            eiFolder = this.roManager.getFolderByID(file.getFolderId());
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        }

        roManager.commitFolder(eiFolder);

        return file.getCurrentVersion().getVersionID();
    }

    private boolean addFileVersion(String versionFileId, String fileId, String fileObjectId, String personId) {
        EIFileInfo info = this.roManager.getFileInfoByID(fileId);

        DBFileVersion dbVerson = (DBFileVersion) roManager.creatFileVersion(info);
        String versonName = info.getName() + "_" + dbVerson.getIndex();
        dbVerson.setVersionID(versionFileId);
        dbVerson.setVersionName(versonName);
        dbVerson.setFileId(fileId);
        dbVerson.setFileObjectId(fileObjectId);
        dbVerson.setPersonId(personId);
        dbVerson.setCreateTime(System.currentTimeMillis());
        roManager.updateVersion(dbVerson);
        Map map = new HashMap();
        fireFileVersionEvent(dbVerson, FileVersionEventEnums.addFileVersion, map);
        return true;
    }

    public FileInfo getFileInfoByPath(String path) {
        try {
            EIFileInfo eiFileInfo = roManager.getFileInfoByPath(path);

            if (eiFileInfo != null) {
                return this.getFileInfoByID(eiFileInfo.getID());
            }

        } catch (VFSFolderNotFoundException e) {
            //this.log.error(e);
        }
        return null;
    }


    @Override
    public void cleanFolder(String folderId) {
        try {
            Map map = new HashMap();
            Folder folder = (Folder) getFolderByID(folderId);
            this.fireFolederEvent(folder.getPath(), FolderEventEnums.beforeClean, map);
            List<Folder> folderList = folder.getChildrenList();
            String[] childFolderIds = new String[folderList.size()];
            int i = 0;
            for (Folder childFolder : folderList) {
                childFolderIds[i++] = childFolder.getID();
            }
            if (childFolderIds.length > 0) {

                VFSRoManager.getInstance().deleteFolderIds(childFolderIds);

            }
            List<FileInfo> fileList = folder.getFileListRecursively();
            String[] childFileIds = new String[fileList.size()];
            if (!fileList.isEmpty()) {
                i = 0;
                for (FileInfo file : fileList) {
                    childFileIds[i++] = file.getID();
                }
                VFSRoManager.getInstance().deleteFileIds(childFileIds);
            }
            VFSRoManager.getInstance().deleteFolderIds(folderId);


            this.fireFolederEvent(folder.getPath(), FolderEventEnums.cleanEnd, map);

        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        } catch (VFSException e) {
            e.printStackTrace();
        }

    }

    @Override
    public void cleanFile(String fileId) {
        FileInfo eFileInfo = getFileInfoByID(fileId);
        try {
            VFSRoManager.getInstance().deleteFileIds(eFileInfo.getID());
        } catch (VFSException e) {
            e.printStackTrace();
        }

        Map map = new HashMap();

        this.fireFileEvent(fileId, FileEventEnums.clear, map);
    }

    @Override
    public void resotreDeletedFile(String path) {
        FileInfoProxy file = (FileInfoProxy) this.getFileInfoByPath(path);
        file.resotre();
        commitFolder(((FileInfo) file).getFolder());

        Map map = new HashMap();
        this.fireFileEvent(file.getPath(), FileEventEnums.reStore, map);
    }

    @Override
    public void resotreDeletedFolder(String folderId) {
        FolderProxy folder = (FolderProxy) getFolderByID(folderId);
        folder.resotre();

        List<Folder> childFolder = folder.getChildrenRecursivelyList();

        for (Folder child : childFolder) {
            FolderProxy echild = (FolderProxy) child;
            echild.resotre();
        }

        List<FileInfo> childFile = folder.getFileListRecursively();

        for (FileInfo eFileInfo : childFile) {
            FileInfoProxy echildFile = (FileInfoProxy) eFileInfo;
            echildFile.resotre();
        }
        commitFolder(folder);


        Map map = new HashMap();
        this.fireFolederEvent(folder.getPath(), FolderEventEnums.reStore, map);
    }

    @Override
    public void moveFolder(String path, String newpath) {
        Map map = new HashMap();
        fireFolederEvent(path, FolderEventEnums.beforeMove, map);
        Folder folder = this.getFolderByPath(path);
        Folder newFolder = this.getFolderByPath(path);
        ((FolderProxy) folder.getParent()).removeChildFolder(folder);
        ((FolderProxy) newFolder).addChildren(folder);
        commitFolder(folder);

        fireFolederEvent(path, FolderEventEnums.moveEnd, map);


    }

    @Override
    public void moveFile(String path, String newpath) {
        Map map = new HashMap();
        this.fireFileEvent(path, FileEventEnums.beforeMove, map);
        FileInfo efileInfo = this.getFileInfoByPath(path);

        Folder newFolder = this.getFolderByPath(path);

        FolderProxy folder = (FolderProxy) efileInfo.getFolder();
        folder.removeChildFile(efileInfo);
        ((FolderProxy) newFolder).addFile(efileInfo);
        this.fireFileEvent(efileInfo.getPath(), FileEventEnums.moveEnd, map);

        commitFolder(newFolder);

    }

    public void copyView(List<FileView> views, FileVersion newVersion) {
        if (views != null && !views.isEmpty()) {
            for (FileView fileView : views) {
                FileView newView = ((FileVersion) newVersion).createView(fileView.getFileObjectId(), fileView.getFileIndex());
                newView.setFileObjectId(fileView.getFileObjectId());
                newView.setFileType(fileView.getFileType());
                roManager.updateView(newView);

            }
        }
    }

    public boolean addFileLink(String linkId, String personId, String fileId) {
        EIFileInfo FileInfo = roManager.getFileInfoByID(fileId);
        DBFileLink link = (DBFileLink) roManager.createFileLink(FileInfo);
        link.setFileId(fileId);
        link.setID(linkId);
        link.setPersonId(personId);
        link.setCreateTime(System.currentTimeMillis());

        return roManager.updateFileLink(link);
    }

    public FileObject getFileObjectByHash(String hash) {

        FileObject object = roManager.getFileObjectByHash(hash);

//        if (object != null) {
//            FileAdapter fileAdapter = OrgConfig.getInstance(subSystemId).getFileAdapter(object.getRootPath());
//            String vfsPath = object.getPath();
//            if (vfsPath == null || !fileAdapter.exists(vfsPath)) {
//                this.deleteFileObject(object.getID());
//                object = null;
//            }
//        }


        return object;
    }

    public boolean addFileRight(String fileId, String ids, int type) {
        String[] roleIds = ids.split(",");

        for (String roleId : roleIds) {
            DBFileRight fileRight = new DBFileRight(subSystemId);
            fileRight.setFileId(fileId);
            fileRight.setRoleId(roleId);
            fileRight.setType(type);
            try {
                DBFileInfoManager.getInstance().deleteRight(fileId, roleId);
                DBFileInfoManager.getInstance().addRight(fileRight);
            } catch (VFSException e) {
                e.printStackTrace();
            }

        }
        return true;
    }

    public void deleteFileRight(String fileId, String roleId, int type) {
        DBFileRight fileRight = new DBFileRight(subSystemId);
        fileRight.setFileId(fileId);
        fileRight.setRoleId(roleId);
        fileRight.setType(type);
        try {
            DBFileInfoManager.getInstance().deleteRight(fileId, roleId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
    }

    public boolean addFolderRight(String folderId, String ids, int type) {
        String[] roleIds = ids.split(",");
        for (String roleId : roleIds) {
            DBFolderRight folderRight = new DBFolderRight(subSystemId);
            folderRight.setFolderId(folderId);
            folderRight.setRoleId(roleId);
            folderRight.setType(type);
            try {
                DBFolderManager.getInstance().addRight(folderRight);
            } catch (VFSException e) {
                e.printStackTrace();
            }
        }
        return true;
    }

    public void deleteFolderRight(String folderId, String roleId, int type) {
        DBFolderRight folderRight = new DBFolderRight(subSystemId);
        folderRight.setFolderId(folderId);
        folderRight.setRoleId(roleId);
        folderRight.setType(type);
        try {
            DBFolderManager.getInstance().deleteRight(folderId, roleId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
    }

    public boolean addFileDiabled(String fileId, String personId) {
        return true;
    }

    public boolean addFolderDiabled(String folderId, String personId, String fileId) {
        return true;
    }

    public FileVersion getVersionById(String versionId) throws VFSException {
        return this.roManager.getFileVersionByID(versionId);
    }


    public void deleteFile(String... fileIds) throws VFSException {
        Map map = new HashMap();

        StringBuffer fileIdStr = new StringBuffer("");

        for (String fileId : fileIds) {
            FileInfo fileInfo = this.getFileInfoByID(fileId);
            fileIdStr.append(fileInfo.getPath());
            fileIdStr.append(";");
        }
        this.fireFileEvent(fileIdStr.toString(), FileEventEnums.beforeDelete, map);
        for (String id : fileIds) {
            this.roManager.removeFileInfo(id);
        }
        roManager.deleteFileIds(fileIds);

        this.fireFileEvent(fileIdStr.toString(), FileEventEnums.deleteEnd, map);


    }


    public void deleteFileVersion(String fileVersionId) throws VFSException {
        FileVersion fileVersion = this.getVersionById(fileVersionId);
        FileInfo fileInfo = this.getFileInfoByID(fileVersion.getFileId());

        roManager.removeVersion(fileVersion.getVersionID());

        roManager.deleteFileVersion(fileVersion.getVersionID());


        Map map = new HashMap();

        this.fireFileVersionEvent(fileVersion, FileVersionEventEnums.deleteFileVersion, map);


    }

    public void deleteFolder(String folderId) throws VFSFolderNotFoundException {
        Map map = new HashMap();

        Folder folder = this.getFolderByID(folderId);
        this.fireFolederEvent(folder.getPath(), FolderEventEnums.beforeDelete, map);
        // 删除所有文件夹
        List<Folder> allChildFolders = folder.getChildrenRecursivelyList();
        String[] folerIds = new String[allChildFolders.size()];
        int i = 0;
        for (Folder child : allChildFolders) {
            folerIds[i++] = child.getID();
            this.roManager.removeFolder(child.getID());
        }
        if (folerIds.length > 0) {

            try {
                roManager.deleteFolderIds(folerIds);
            } catch (VFSException e) {
                e.printStackTrace();
            }
        }
        // 删除所有文件
        i = 0;
        List<FileInfo> allChildFiles = folder.getFileListRecursively();
        String[] fileIds = new String[allChildFiles.size()];
        for (FileInfo eFileInfo : allChildFiles) {
            fileIds[i++] = eFileInfo.getID();
        }
        if (fileIds.length > 0) {
            try {
                this.deleteFile(fileIds);
            } catch (VFSException e) {
                e.printStackTrace();
            }
        }
        this.roManager.removeFolder(folderId);
        // 删除自己
        try {
            roManager.deleteFolderIds(folderId);
        } catch (VFSException e) {
            e.printStackTrace();
        }

        this.fireFolederEvent(folder.getPath(), FolderEventEnums.deleteEnd, map);
    }

    public Folder getDeletedFolder(String folderId) {
        return this.getFolderByID(folderId);
    }

    public FileInfo createFile(String path, String createPersonId) throws VFSException {
        FileInfo eFileInfo = this.getFileInfoByPath(path);
        if (eFileInfo == null) {
            if (path.indexOf(VFSConstants.URLVERSION) > -1) {
                path = path.split(VFSConstants.URLVERSION)[0];
            }
            String folderPath = path.substring(0, path.lastIndexOf("/") + 1);
            String fileName = path.substring(path.lastIndexOf("/") + 1, path.length());
            Folder folder = (Folder) mkDir(folderPath, createPersonId);
            eFileInfo = folder.createFile(fileName, createPersonId);
        }

        return eFileInfo;
    }

    @Override
    public FileVersion createFileVersion(String path, String hash, String personId) throws VFSException {
        DBFileVersion version = null;
        FileObject fileObject = getFileObjectByHash(hash);
        if (fileObject == null) {
            throw new VFSException("path [" + path + "]  fileObject [" + hash + "] not found!");
        }
        EIFileInfo eiFileInfo = null;
        try {
            eiFileInfo = roManager.getFileInfoByPath(path);
        } catch (VFSFolderNotFoundException e) {
            //e.printStackTrace();
        }

        if (eiFileInfo == null) {
            FileInfo fileInfo = this.createFile(path, personId);
            eiFileInfo = roManager.getFileInfoByID(fileInfo.getID());
        }

        version = (DBFileVersion) eiFileInfo.createFileVersion();
        version.setFileObjectId(fileObject.getID());
        version.setPersonId(personId);
        eiFileInfo.addFileVersion(version.getVersionID());
        roManager.updateVersion(version);
        this.fireFileVersionEvent(version, FileVersionEventEnums.addFileVersion, new HashMap());

        return version;
    }

    public Folder mkDir(String path) throws VFSException {

        return mkDir(path, null);
    }

    public Folder mkDir(String path, String personId) throws VFSException {
        Folder folder = null;
        // EIFolder eifolder = null;
        if (path != null && !path.equals("")) {
            folder = this.getFolderByPath(path);
            if (folder == null) {
                EIFolder eifolder = roManager.mkDir(path, personId);
                folder = this.getFolderByID(eifolder.getID());
                Map map = new HashMap();
                this.fireFolederEvent(path, FolderEventEnums.create, map);
            }

        }


        return folder;
    }

    /**
     * 解析path 获取文件名称
     *
     * @param path
     * @return
     */
    public String getFileName(String path) {
        path = path.replaceAll("\\\\", "/");
        path = path.replaceAll("/", "/");
        String[] paths = path.split("/");
        return paths[paths.length - 1];
    }

    /**
     * 解析path 获取文件夹路径
     *
     * @param path
     * @return
     */
    public String getFolderPath(String path) {
        path = path.replaceAll("\\\\", "/");
        path = path.replaceAll("//", "/");
        String[] paths = path.split("/");
        String folderPath = "";
        for (int i = 0; i < paths.length - 1; i++) {
            folderPath += paths[i] + "/";
        }
        return folderPath;
    }


    public List<FileVersion> getVersionByHash(String hashCode) {
        return this.roManager.getVersionByHash(hashCode);
    }

    public void deleteFileObject(String ID) {
        roManager.deleteFileObject(ID);

    }

    public List<FileInfo> getPersonDeletedFile(String userId) throws VFSException {
        List<EIFileInfo> eifiles = null;
        try {
            eifiles = this.roManager.getPersonDeletedFile(userId);
        } catch (VFSFileNotFoundException e) {
            e.printStackTrace();
        }
        List<FileInfo> files = new ArrayList<FileInfo>();
        for (EIFileInfo eiFile : eifiles) {
            FileInfo file = this.getFileInfoByID(eiFile.getID());
            files.add(file);
        }

        return files;
    }

    public List<Folder> getPersonDeletedFolder(String userId) throws VFSException {
        List<EIFolder> eifolders = this.roManager.getPersonDeletedFolder(userId);
        List<Folder> folders = new ArrayList<Folder>();
        for (EIFolder eifolder : eifolders) {
            folders.add(this.getFolderByID(eifolder.getID()));
        }
        return folders;
    }

    public void updateFileVersion(FileVersion fileVersion) {
        this.roManager.updateVersion(fileVersion);
        FileInfo fileInfo = this.getFileInfoByID(fileVersion.getFileId());
        this.fireFileVersionEvent(fileVersion, FileVersionEventEnums.updateFileVersion, new HashMap());
    }

    public FileLink getFileLinkByID(String linkId) {
        return roManager.getFileLinkByID(linkId);
    }

    public void removeFileInfo(String fileId) {
        try {
            roManager.removeFileInfo(fileId);
        } catch (VFSException e) {
            e.printStackTrace();
        }
    }

    @Override
    public List<FileInfo> getChiledFileList(String folderId) {
        Folder folder = this.getFolderByID(folderId);
        return folder.getFileList();
    }

    @Override
    public List<Folder> getChildrenFolderRecursivelyList(String folderId) {
        Folder folder = this.getFolderByID(folderId);
        return folder.getChildrenRecursivelyList();
    }

    @Override
    public List<Folder> getChildrenFolderList(String folderId) {
        Folder folder = this.getFolderByID(folderId);
        return folder.getChildrenList();
    }


    @Override
    public List<FileInfo> getChiledFileRecursivelyList(String id) {
        Folder folder = this.getFolderByID(id);
        return folder.getFileListRecursively();
    }

    @Override
    public FileObject getFileObjectById(String objId) {
        return roManager.getFileObjectByID(objId);
    }

    @Override
    public FileCopy getFileCopyById(String id) {

        return roManager.getFileCopyById(id);
    }

    @Override
    public FileView getFileViewByID(String fileViewId) {
        return roManager.getFileViewByID(fileViewId);
    }


    @Override
    public void updateFileViewInfo(FileView view) {
        roManager.updateView(view);
    }


    private void fireFileEvent(String path, FileEventEnums eventID, Map eventContext) {
        FileEvent event = new FileEvent(path, eventID, subSystemId.getType());
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }


    private void fireFileVersionEvent(FileVersion version, FileVersionEventEnums eventID, Map eventContext) {
        FileVersionEvent event = new FileVersionEvent(version.getPath(), eventID, subSystemId.getType());
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void fireFolederEvent(String folderPath, FolderEventEnums eventID, Map eventContext) {

        FolderEvent event = new FolderEvent(folderPath, eventID, subSystemId.getType());
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    public String getSubSystemId() {
        return subSystemId.getType();
    }

    public void setSubSystemId(String subSystemId) {
        this.subSystemId = ConfigCode.fromType(subSystemId);
    }


}