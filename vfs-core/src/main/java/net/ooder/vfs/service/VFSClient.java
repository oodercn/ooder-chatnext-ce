package net.ooder.vfs.service;

import net.ooder.common.FolderState;
import net.ooder.common.FolderType;
import net.ooder.server.JDSClientService;
import net.ooder.vfs.*;

import java.util.List;

public interface VFSClient extends JDSClientService {

    /**
     * 创建文件夹
     *
     * @param path
     * @return
     */
    public Folder mkDir(String path) throws VFSException;


    /**
     * 创建文件
     *
     * @param path
     * @return
     */
    public FileInfo createFile(String path, String name) throws VFSException;

    /**
     * 获取文件夹地址
     *
     * @param path
     * @return
     */
    public Folder getFolderByPath(String path) throws VFSException;

    /**
     * 获取文件
     *
     * @param path
     * @return
     */
    public FileInfo getFileByPath(String path) throws VFSException;

    /**
     * 删除文件
     *
     * @param path
     * @return
     */
    public void delete(String path) throws VFSException;


    /**
     * 物理清空(不可恢复)
     *
     * @param path
     * @throws VFSException
     */
    public void cleanFolder(String path) throws VFSException;

    /**
     * 物理(不可恢复)
     *
     * @param path
     * @throws VFSException
     */
    public void cleanFile(String path) throws VFSException;

    /**
     * 恢复文件
     *
     * @param path
     * @throws VFSException
     */
    public void resotreDeletedFile(String path) throws VFSException;

    /**
     * 恢复文件夹
     *
     * @param path
     * @throws VFSException
     */
    public void resotreDeletedFolder(String path) throws VFSException;

    /**
     * 文件夹复制
     *
     * @param path
     * @param newpath
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public void copyFolder(String path, String newpath) throws VFSException;

    /**
     * 文件夹复制
     *
     * @param path
     * @param newpath
     * @param hasSelf 是否包含自己
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public void copyFolder(String path, String newpath, boolean hasSelf) throws VFSException;

    /**
     * 拷贝文件
     *
     * @param path
     * @param newpath
     * @throws VFSException
     */
    public void copyFile(String path, String newpath) throws VFSException;

    /**
     * 移动文件夹
     *
     * @param path
     * @param newpath
     * @return
     * @throws VFSException
     */
    public void moveFolder(String path, String newpath) throws VFSException;

    /**
     * 移动文件
     *
     * @param path
     * @param newpath
     * @return
     * @throws VFSException
     */
    public void moveFile(String path, String newpath) throws VFSException;

    /**
     * 获取Folder
     *
     * @param folderId
     * @return
     */
    public Folder getFolderByID(String folderId);

    /**
     * @param folderId
     * @return
     */
    public Folder getDeletedFolder(String folderId);

    /**
     * @param fileId
     * @return
     */
    public FileInfo getFileInfoByID(String fileId);

    /**
     * @param hash
     * @return
     */
    public FileObject getFileObjectByHash(String hash);

    /**
     * @param id
     * @return
     */
    public FileCopy getFileCopyById(String id);

    /**
     * @param versionId
     * @return
     * @throws VFSException
     */
    public FileVersion getVersionById(String versionId) throws VFSException;


    /**
     * @param fileVersion
     */
    public void updateFileVersion(FileVersion fileVersion);

    /**
     * @param fileId
     */
    public void removeFileInfo(String fileId);

    /**
     * @param views
     * @param newVersion
     */
    public void copyView(List<FileView> views, FileVersion newVersion);

    /**
     * @param folderId
     * @throws VFSFolderNotFoundException
     */
    public void deleteFolder(String folderId) throws VFSFolderNotFoundException;

    /**
     * @param fileIds
     * @throws VFSException
     */
    public void deleteFile(List<String> fileIds) throws VFSException;

    /**
     * @param userId
     * @return
     * @throws VFSException
     * @throws VFSFolderNotFoundException
     */
    public List<FileInfo> getPersonDeletedFile(String userId) throws VFSException, VFSFolderNotFoundException;

    /**
     * @param userId
     * @return
     * @throws VFSException
     */
    public List<Folder> getPersonDeletedFolder(String userId) throws VFSException;

    /**
     * @param fileId
     * @return
     */
    public FileInfo getDeletedFile(String fileId);


    /**
     * @param hash
     * @return
     */
    public List<FileVersion> getVersionByHash(String hash);

    /**
     * @param linkId
     * @return
     */
    public FileLink getFileLinkByID(String linkId);

    /**
     * @param id
     * @return
     */
    public List<Folder> getChildrenFolderRecursivelyList(String id);

    /**
     * @param id
     * @return
     */
    public List<FileInfo> getChiledFileList(String id);

    /**
     * @param id
     * @return
     */
    public List<Folder> getChildrenFolderList(String id);


    /**
     * @param systemCode
     */
    public void setSystemCode(String systemCode);

    /**
     * @param client
     */
    public void setClientService(JDSClientService client);

    public List<FileInfo> getChiledFileRecursivelyList(String id);


    public FileObject getFileObjectByID(String id) throws VFSException;

    public FileView getFileViewByID(String fileViewId) throws VFSException;

    public void updateFileInfo(String path, String name, String descrition) throws VFSException;

    public void updateFolderInfo(String path, String name, String descrition) throws VFSException;


    public void updateFolderInfo(String path, String name, String descrition, FolderType type) throws VFSException;


    public void updateFileViewInfo(FileView view) throws VFSException;

    public void updateFileVersionInfo(String fileVersionId, String hash) throws VFSException;

    public FileVersion createFileVersion(String path, String filehash) throws VFSException;

    public FileVersion getVersionByPath(String path) throws VFSException;

    public void updateFolderState(String path, FolderState state) throws VFSException;

    ;
}
