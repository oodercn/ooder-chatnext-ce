
package net.ooder.vfs.engine;

import com.alibaba.fastjson2.JSON;
import net.ooder.common.CommonConfig;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.common.md5.MD5InputStream;
import net.ooder.common.util.FileUtility;
import net.ooder.context.JDSActionContext;
import net.ooder.context.JDSContext;
import net.ooder.engine.event.EventControl;
import net.ooder.server.OrgManagerFactory;
import net.ooder.thread.JDSThreadFactory;
import net.ooder.vfs.*;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.engine.event.*;
import net.ooder.vfs.enums.FileEventEnums;
import net.ooder.vfs.enums.FileVersionEventEnums;
import net.ooder.vfs.enums.FolderEventEnums;
import net.ooder.vfs.proxy.FileInfoProxy;
import net.ooder.vfs.proxy.FolderProxy;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.commons.io.IOUtils;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * <p>
 * Title: 虚拟文件管理系统
 * </p>
 * <p>
 * Description: 虚拟文件系统核心引擎!
 * </p>
 * <p>
 * Copyright: Copyright (c) 2013
 * </p>
 * <p>
 * Company: www.justdos.net
 * </p>
 *
 * @param
 * @author wenzhangli
 * @version 2.0
 */
public class VFSEngine {
    private Log log = LogFactory.getLog(VFSConstants.CONFIG_KEY, VFSEngine.class);

    public  VFSRoManager vfsManager;

    EventControl eventControl = null;
    public String systemCode;

    private static String SUCCESS = "1";
    private static String FAILED = "-1";

    static ExecutorService pool = Executors.newFixedThreadPool(20, new JDSThreadFactory("upload"));

    private static Map<String, VFSEngine> engineMap = new HashMap<String, VFSEngine>();

    public static VFSEngine getEngine(String systemCode) {

        VFSEngine engine = engineMap.get(systemCode);
        if (engine == null) {
            synchronized (VFSEngine.class) {
                engine = new VFSEngine(systemCode);
                engineMap.put(systemCode, engine);
            }
        }
        return engine;
    }

    protected VFSEngine(String systemCode) {
        this.systemCode = systemCode;
       // this.vfsManager = OrgManagerFactory.getVFSManager(this.systemCode);

        eventControl = EventControl.getInstance();

    }

    public String getSystemCode() {
        return systemCode;
    }

//    public VFSManager getVFSManager() {
//
//        return vfsManager;
//    }
//
//    public boolean checkHash(String hash) {
//        return getVFSManager().getFileObjectByHash(hash) != null;
//    }
//
//    public Future upload(final Map context, final MD5InputStream in, final CountDownLatch latch) {
//        Future<Map> future = pool.submit(new Runnable() {
//            public void run() {
//                JDSActionContext.getActionContext().getSession().put(JDSContext.SYSCODE, systemCode);
//                beforeUpload(in, context);
//                fileUploading(in, context);
//                afterUpload(context);
//                context.clear();
//                latch.countDown();
//
//            }
//        }, context);
//        return future;
//
//    }
//
//    public void upload(String path, MD5InputStream in, String userId) {
//
//        synchronized (path) {
//            final CountDownLatch latch = new CountDownLatch(1);
//            int fileType = FileUtility.getFileType(path);
//            Map context = new HashMap();
//            context.put(VFSConstants.LOGIC_PAHT, path);
//            context.put(VFSConstants.USERID, userId);
//            context.put(VFSConstants.SYSTEM_CODE, systemCode);
//            context.put(VFSConstants.FILE_TYPE, fileType);
//            try {
//                this.upload(context, in, latch).get();
//            } catch (Exception e) {
//                e.printStackTrace();
//                latch.countDown();
//            }
//            try {
//                latch.await();
//            } catch (InterruptedException e1) {
//                e1.printStackTrace();
//            }
//        }
//
//    }
//
//    public MD5InputStream downLoadFile(String path) {
//        FileInfo file = this.getFileByPath(path);
//        FileVersion currentVersion = file.getCurrentVersion();
////	List<FileVersion> versionList=file.getVersionList();
////		if (!versionList.isEmpty()) {
////			Collections.sort(versionList, new Comparator<FileVersion>() {
////				public int compare(FileVersion o1, FileVersion o2) {
////					return o2.getIndex() - o1.getIndex();
////				}
////			});
////		}
////	//避免下载空的版本
////	int k=0;
////	while((currentVersion.getLength()==0 ||currentVersion.getInputStream()==null) && versionList.size()>k){
////		currentVersion=versionList.get(k);
////		k=k+1;
////	}
////	this.log.info(JSONObject.toJSONString(currentVersion)+versionList.size()+currentVersion.getInputStream());
//        return currentVersion.getInputStream();
//    }
//
//    private void fireFileEvent(String path, FileEventEnums eventID, Map eventContext) {
//        FileEvent event = new FileEvent(path, eventID, systemCode);
//        event.setContextMap(eventContext);
//        try {
//            VFSEventControl.getInstance().dispatchFileEvent(event);
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//    }
//
//    private void fireFileVersionEvent(FileVersion version, FileVersionEventEnums eventID, Map eventContext) {
//        FileVersionEvent event = new FileVersionEvent(version, eventID, systemCode);
//        event.setContextMap(eventContext);
//        try {
//            VFSEventControl.getInstance().dispatchFileVersionEvent(event);
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//    }
//
//    private void fireFolederEvent(Folder folder, FolderEventEnums eventID, Map eventContext) {
//
//        FolderEvent event = new FolderEvent(folder, eventID, systemCode);
//        event.setContextMap(eventContext);
//        try {
//            VFSEventControl.getInstance().dispatchFolderEvent(event);
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//    }
//
//    public void beforeUpload(MD5InputStream in, Map context) {
//        String path = "";
//        try {
//            path = (String) context.get(VFSConstants.LOGIC_PAHT);
//
//            int fileType = (Integer) context.get(VFSConstants.FILE_TYPE);
//            String userId = (String) context.get(VFSConstants.USERID);
//            fireFileEvent(path, FileEventEnums.BEFOREUPLOAD, context);
//            // 申请空间
//            String vfsPath;
//            String result = applySpace(userId, path, fileType);
//            // 文件路径不对
//            if (VFSReturnType.FOLDER_PATH_ERROR.equals(result)) {
//                context.put("success", false);
//                fireFileEvent(path, FileEventEnums.UPLOADERROR, context);
//                return;
//            } else // 覆盖产生新版本
//                if (VFSReturnType.FILE_EXIST.equals(result)) {
//                    vfsPath = vfsManager.addFileVersion(userId, path);
//                    FileInfo file = (FileInfo) vfsManager.getFileInfoByPath(path);
//                    fireFileEvent(path, FileEventEnums.ADDFILEVERSION, context);
//                    context.put(VFSConstants.FILE_INFO, file);
//                    context.put(VFSConstants.VFS_PAHT, vfsPath);
//                    // 0不是版本, 1是版本
//                    context.put(VFSConstants.IS_VERSION, "1");
//                    context.put("success", true);
//                    return;
//                }
//            FileInfo file = (FileInfo) vfsManager.getFileInfoByPath(path);
//            if (file == null) {
//                System.out.println("path=" + path);
//                System.out.println("result=" + result);
//            }
//
//            context.put(VFSConstants.FILE_INFO, file);
//            context.put(VFSConstants.VFS_PAHT, result);
//            // 0不是版本, 1是版本
//            context.put(VFSConstants.IS_VERSION, "0");
//            context.put("success", true);
//
//        } catch (VFSFolderNotFoundException e) {
//            context.put("success", false);
//            fireFileEvent(path, FileEventEnums.UPLOADERROR, context);
//            e.printStackTrace();
//        }
//    }
//
//    public void fileUploading(MD5InputStream md5in, Map context) {
//        boolean beforeSuccess = (Boolean) context.get("success");
//        if (!beforeSuccess) {
//            return;
//        }
//        String hash = "";
//        File temp = null;
//        FileOutputStream out = null;
//        FileInputStream in = null;
//        try {
//            temp = File.createTempFile("" + System.currentTimeMillis(), ".temp");
//            out = new FileOutputStream(temp);
//            in = new FileInputStream(temp);
//            IOUtils.copy(md5in, out);
//            hash = DigestUtils.md5Hex(in);
//            FileObject fileObject = vfsManager.getFileObjectByHash(hash);
//
//            if (fileObject != null) {
//                log.info("fileObject =:  " + JSON.toJSONString(fileObject));
//            }
//            if (fileObject != null && fileObject.getLength() == 0) {
//                vfsManager.deleteFileObject(fileObject.getID());
//                fileObject = null;
//            } else if (fileObject != null && fileObject.getPath() != null) {
//                if (!vfsManager.getFileAdapter().exists(fileObject.getPath())) {
//                    vfsManager.deleteFileObject(fileObject.getID());
//                    fileObject = null;
//                }
//            }
//            String debug = CommonConfig.getValue("debug");
//            boolean isDebug = false;
//            if (debug != null && !"".equals(debug)) {
//                isDebug = Boolean.parseBoolean(debug);
//            }
//            if (isDebug) {
//                fileObject = null;
//            }
//
//            if (fileObject == null) {
//                log.info("fileObject is null start write.... temp length is" + temp.length() + "  temp paht=" + temp.getPath());
//                log.info("rootpath...." + this.vfsManager.getFileAdapter().getRootPath());
//
//                long tot = this.vfsManager.getFileAdapter().write((String) context.get(VFSConstants.VFS_PAHT), new FileInputStream(temp));
//                context.put(VFSConstants.FILE_HASH, hash);
//                context.put(VFSConstants.FILE_LENGTH, Long.valueOf(tot));
//                fireFileEvent((String) context.get(VFSConstants.LOGIC_PAHT), FileEventEnums.UPLOADING, context);
//                log.info(" end write.... size=" + tot);
//                context.put("success", true);
//            } else {
//                context.put(VFSConstants.FILE_HASH, hash);
//                context.put(VFSConstants.FILE_LENGTH, fileObject.getLength());
//                FileInfo eFileInfo = (FileInfo) vfsManager.getFileInfoByPath((String) context.get(VFSConstants.LOGIC_PAHT));
//
//                List<FileVersion> versionList = vfsManager.getVersionByHash(hash);
//                if (versionList != null && !versionList.isEmpty()) {
//                    FileVersion version = (FileVersion) versionList.get(0);
//                    copyView(version.getViews(), eFileInfo.getCurrentVersion());
//                }
//                context.put(VFSConstants.FILE_HASH_EXIT, "1");
//                context.put("success", true);
//
//
//            }
//            log.info(" end delete.... path=" + temp.getPath());
//            temp.deleteOnExit();
//
//        } catch (Exception e) {
//            fireFileEvent((String) context.get(VFSConstants.LOGIC_PAHT), FileEventEnums.UPLOADERROR, context);
//            e.printStackTrace();
//
//        } finally {
//            try {
//                if (out != null) {
//                    out.close();
//                }
//                if (in != null) {
//                    in.close();
//                }
//            } catch (IOException e) {
//                e.printStackTrace();
//            }
//        }
//    }
//
//    public void afterUpload(Map context) {
//        try {
//            String path = (String) context.get(VFSConstants.LOGIC_PAHT);
//            if ((Boolean) context.get("success")) {
//                String hash = (String) context.get(VFSConstants.FILE_HASH);
//                long length = 0;
//                if (context.get(VFSConstants.FILE_LENGTH) != null) {
//                    length = (Long) context.get(VFSConstants.FILE_LENGTH);
//                } else {
//
//                }
//                String versionId = vfsManager.commit(VFSConstants.USERID, path, hash, length, context);
//                context.put("versionId", versionId);
//                fireFileEvent(path, FileEventEnums.UPLOADED, context);
//            } else {
//                fireFileEvent(path, FileEventEnums.UPLOADERROR, context);
//            }
//            context.put("success", true);
//        } catch (VFSException e) {
//            context.put("success", false);
//            fireFileEvent((String) context.get(VFSConstants.LOGIC_PAHT), FileEventEnums.UPLOADERROR, context);
//
//        }
//    }
//
//    /**
//     * -1 文件路径不正确 0 文件已经存在
//     *
//     * @param path 文件分配地址
//     * @return
//     * @throws VFSFolderNotFoundException
//     */
//    private String applySpace(String userId, String path, int fileType) throws VFSFolderNotFoundException {
//
//        return this.vfsManager.applySpace(userId, path, fileType);
//    }
//
//    public void resotreDeletedFile(String fileId) throws VFSException {
//        FileInfoProxy file = (FileInfoProxy) vfsManager.getFileInfoByID(fileId);
//        file.resotre();
//        this.vfsManager.commitFolder(((FileInfo) file).getFolder());
//
//        Map map = new HashMap();
//        this.fireFileEvent(file.getPath(), FileEventEnums.RESTORE, map);
//
//    }
//
//    public void resotreDeletedFolder(String folderId) throws VFSException {
//        FolderProxy folder = (FolderProxy) vfsManager.getFolderByID(folderId);
//        folder.resotre();
//
//        List<Folder> childFolder = folder.getChildrenRecursivelyList();
//
//        for (Folder child : childFolder) {
//            FolderProxy echild = (FolderProxy) child;
//            echild.resotre();
//        }
//
//        List<FileInfo> childFile = folder.getFileListRecursively();
//
//        for (FileInfo eFileInfo : childFile) {
//            FileInfoProxy echildFile = (FileInfoProxy) eFileInfo;
//            echildFile.resotre();
//        }
//        this.vfsManager.commitFolder(folder);
//
//
//        Map map = new HashMap();
//        this.fireFolederEvent(folder, FolderEventEnums.RESTORE, map);
//
//    }
//
//    public void copyView(List<FileView> views, FileVersion newVersion) {
//        vfsManager.copyView(views, newVersion);
//    }
//
//    /**
//     * 文件回滚
//     *
//     * @param userId
//     * @param path
//     */
//    public void rollBack(String userId, String path) {
//        // FileInfo file = vfsManager.getFileInfoByPath(path);
//        // if(file!=null){
//        // String filePath = file.getCurrentVersonFilePath();
//        // getFileAdapter().delete(filePath);
//        // file.delete();
//        // }
//    }
//
//    /**
//     * 提交视图
//     *
//     * @param userId
//     * @param physicalFile
//     * @return
//     */
//    public void commitView(String userId, String versionId, String physicalFile, int fileType) {
//        try {
//            this.vfsManager.commitView(userId, versionId, physicalFile, fileType);
//        } catch (VFSException e) {
//            e.printStackTrace();
//        }
//
//    }
//
//    class CheckPath implements Runnable {
//        FileAdapter adpter;
//        String path;
//
//        public FileAdapter getAdpter() {
//            return adpter;
//        }
//
//        public void setAdpter(FileAdapter adpter) {
//            this.adpter = adpter;
//        }
//
//        public String getPath() {
//            return path;
//        }
//
//        public void setPath(String path) {
//            this.path = path;
//        }
//
//        public void run() {
//            if (adpter.testConnection(path)) {
//
//            }
//        }
//    }
//
//    public void setSystemCode(String code) {
//        this.systemCode = code;
//    }
//
//    public void cleanFolder(String folderId) throws VFSException, VFSFolderNotFoundException {
//        Folder folder = (Folder) vfsManager.getFolderByID(folderId);
//        List<Folder> folderList = folder.getChildrenList();
//        String[] childFolderIds = new String[folderList.size()];
//        int i = 0;
//        for (Folder childFolder : folderList) {
//            childFolderIds[i++] = childFolder.getID();
//        }
//        if (childFolderIds.length > 0) {
//            VFSRoManager.getInstance().deleteFolderIds(childFolderIds);
//        }
//        List<FileInfo> fileList = folder.getFileListRecursively();
//        String[] childFileIds = new String[fileList.size()];
//        if (!fileList.isEmpty()) {
//            i = 0;
//            for (FileInfo file : fileList) {
//                childFileIds[i++] = file.getID();
//            }
//            VFSRoManager.getInstance().deleteFileIds(childFileIds);
//        }
//        VFSRoManager.getInstance().deleteFolderIds(folderId);
//    }
//
//    public void cleanFile(String fileId) throws VFSException {
//        FileInfo eFileInfo = vfsManager.getFileInfoByID(fileId);
//        VFSRoManager.getInstance().deleteFileIds(eFileInfo.getID());
//    }
//
//    // 逻辑删除
//    public void deleteFolder(String folderId) throws VFSException, VFSFolderNotFoundException {
//
//        this.vfsManager.deleteFolder(folderId);
//        Folder folder = this.getFolderById(folderId);
//        Map map = new HashMap();
//        fireFolederEvent(folder, FolderEventEnums.DELETED, map);
//
//    }
//
//    // 逻辑删除
//    public void deleteFile(String... fileIds) throws VFSException {
//        this.vfsManager.deleteFile(fileIds);
//
//
//        StringBuffer fileIdStr = new StringBuffer("");
//
//        for (String fileId : fileIds) {
//            FileInfo fileInfo=this.getFileById(fileId);
//            fileIdStr.append(fileInfo.getPath());
//            fileIdStr.append(";");
//        }
//        this.fireFileEvent(fileIdStr.toString(), FileEventEnums.DELETED, map);
//
//    }
//
//    /**
//     * f
//     *
//     * @param fileInfo
//     * @param newFolder
//     * @return
//     * @throws VFSException
//     */
//    public String copyFile(FileInfo fileInfo, Folder newFolder) throws VFSException {
//        String newFileId = this.vfsManager.copyFile(fileInfo, newFolder);
//        Map map = new HashMap();
//
//        //this.fireFileEvent(this.getFileById(newFileId).getPath(), FileEventEnums.CREATE, map);
//
//        this.fireFileEvent(fileInfo.getPath()+";"+this.getFileById(newFileId).getPath(), FileEventEnums.COPY, map);
//
//        return newFileId;
//    }
//    public void copyFolder(Folder pfolder, Folder pNewFolder) throws VFSException {
//        this.vfsManager.copyFolder(pfolder, pNewFolder);
//        Map map = new HashMap();
//        Folder folder = this.getFolderById(pfolder.getID());
//        fireFolederEvent(folder, FolderEventEnums.COPYT, map);
//    }
//
//    /**
//     * 文件夹复制
//     *
//     * @param folderId
//     * @param newFolderId
//     * @throws VFSException
//     * @throws VFSFolderNotFoundException
//     */
//    public void copyFolder(String folderId, String newFolderId) throws VFSException {
//        this.vfsManager.copyFolder(folderId, newFolderId);
//
//        Map map = new HashMap();
//        Folder folder = this.getFolderById(folderId);
//        fireFolederEvent(folder, FolderEventEnums.COPYT, map);
//
//    }
//
//    /**
//     * copy时候排除文件
//     *
//     * @param folderId
//     * @param newFolderId
//     * @param limitFileIds
//     * @throws VFSException
//     * @throws VFSFolderNotFoundException
//     */
//    public void copyFolder(String folderId, String newFolderId, List<String> limitFileIds) throws VFSException {
//        this.vfsManager.copyFolder(folderId, newFolderId, limitFileIds);
//    }
//
//    private void addFolder(Folder folder) throws VFSException {
//        this.vfsManager.commitFolder(folder);
//
//        Map map = new HashMap();
//        fireFolederEvent(folder, FolderEventEnums.ADDED, map);
//
//    }
//
//    private void addFile(FileInfo vfsFile) throws VFSException {
//        // vfsFile.setUpdateTime(System.currentTimeMillis());
//        this.vfsManager.commitFolder(((FileInfo) vfsFile).getFolder());
//        Map map = new HashMap();
//
//        this.fireFileEvent(vfsFile.getPath(), FileEventEnums.CREATE, map);
//
//    }
//
//    public Folder getFolderById(String folderId) {
//        Folder folder = (Folder) vfsManager.getFolderByID(folderId);
//        return folder;
//    }
//
//    public FileInfo getFileById(String fileId) {
//        return (FileInfo) vfsManager.getFileInfoByID(fileId);
//    }
//
//    public FileInfo getFileByPath(String path) {
//        FileInfo eFileInfo = (FileInfo) vfsManager.getFileInfoByPath(path);
//        return eFileInfo;
//    }
//
//    public Folder getFolderByPath(String path) {
//        Folder folder = (Folder) vfsManager.getFolderByPath(path);
//        return folder;
//    }
//
//    public FileVersion getFileVersionById(String versionId) throws VFSException {
//        return vfsManager.getVersionById(versionId);
//    }
//
//    public List<Folder> getChildFolder(String parentId) {
//        Folder pfolder = this.getFolderById(parentId);
//        if (pfolder == null) {
//            return new ArrayList();
//        }
//        return pfolder.getChildrenList();
//    }
//
//    public List<FileInfo> getChildFile(String parentId) {
//        Folder pfolder = this.getFolderById(parentId);
//        if (pfolder == null) {
//            return new ArrayList();
//        }
//        return pfolder.getFileList();
//    }
//
//    public Folder mkDir(String path, String personId) throws VFSException {
//
//        Folder folder = (Folder) vfsManager.mkDir(path, personId);
//
//        Map map = new HashMap();
//
//        fireFolederEvent(folder, FolderEventEnums.ADDED, map);
//        return folder;
//    }
//
//    public Folder mkDir(String path) throws VFSException {
//
//        Folder folder = mkDir(path, null);
//
//        return folder;
//    }
//
//    public String moveFolder(Folder folder, Folder newFolder) throws VFSException {
//
//        if (folder == null || newFolder == null || folder.getParent() == null) {
//            return FAILED;
//        }
//        Map map = new HashMap();
//        ((FolderProxy) folder.getParent()).removeChildFolder(folder);
//        fireFolederEvent(folder, FolderEventEnums.DELETED, map);
//        ((FolderProxy) newFolder).addChildren(folder);
//        this.vfsManager.commitFolder(folder);
//        fireFolederEvent(folder, FolderEventEnums.ADDED, map);
//        fireFolederEvent(folder, FolderEventEnums.MOVE, map);
//
//        return SUCCESS;
//    }
//
//    public String moveFile(FileInfo efileInfo, Folder newFolder) throws VFSException {
//        FolderProxy folder = (FolderProxy) efileInfo.getFolder();
//        folder.removeChildFile(efileInfo);
//        Map map = new HashMap();
//
//        this.fireFileEvent(efileInfo.getPath(), FileEventEnums.DELETED, map);
//        ((FolderProxy) newFolder).addFile(efileInfo);
//        this.fireFileEvent(efileInfo.getPath(), FileEventEnums.CREATE, map);
//
//        this.vfsManager.commitFolder(newFolder);
//        return SUCCESS;
//    }
//
//    public List<FileInfo> getAllFiles(String folderId) throws VFSFolderNotFoundException {
//        Folder folder = getFolderById(folderId);
//        if (folder != null) {
//            return folder.getFileListRecursively();
//        }
//        return null;
//    }
//
//    public String applySpaceForView(String userID, String versionId, String name, int fileType) throws VFSException {
//        return this.vfsManager.applySpaceForView(userID, versionId, name, fileType);
//    }
//
//    public void addVersion(FileVersion fileVersion) {
//        this.vfsManager.updateFileVersion(fileVersion);
//        Map map = new HashMap();
//        this.fireFileVersionEvent(fileVersion, FileVersionEventEnums.ADDFILEVERSION, map);
//
//    }
}
