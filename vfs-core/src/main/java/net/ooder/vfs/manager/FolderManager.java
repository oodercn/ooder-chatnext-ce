package net.ooder.vfs.manager;

import net.ooder.common.JDSException;
import net.ooder.common.Condition;
import net.ooder.common.Filter;
import net.ooder.common.ConfigCode;
import net.ooder.vfs.FileInfo;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.VFSFolderNotFoundException;
import net.ooder.vfs.manager.inner.*;

import java.util.List;

public interface FolderManager {

    /**
     * 获取顶级目录
     * @param sysCode
     * @return
     */
    public List<String> loadTopFolder(ConfigCode sysCode);

    /**
     *
     * @param pageSize
     * @return
     */
    public List<DBFolder> loadAll(Integer pageSize);

    /**
     *
     * @param folder
     * @param hasLoadBase
     * @param hasLoadChiled
     * @param hasLoadFiles
     */
    public void reLoad(DBFolder folder, Boolean hasLoadBase, Boolean hasLoadChiled, Boolean hasLoadFiles);

    /**
     *
     * @param condition
     * @param filter
     * @return
     * @throws JDSException
     */
    public List<EIFolder> searchFolder(Condition condition, Filter filter) throws JDSException;

    /**
     *
     * @param folderId
     * @return
     * @throws VFSFolderNotFoundException
     */
    public EIFolder loadById(String folderId) throws VFSFolderNotFoundException;




    /**
     *
     * @param folder
     * @throws VFSException
     */
    public List<EIFolder> loadChildren(DBFolder folder) throws VFSException;

    /**
     *
     * @param folder
     * @throws VFSException
     */
    public List<EIFileInfo> loadFiles(DBFolder folder) throws VFSException;


    public List<EIFolder> loadByWhere(String where) throws JDSException ;

    /**
     *
     * @param folderId
     * @throws VFSFolderNotFoundException
     */
    public void remove(String folderId) throws VFSFolderNotFoundException;

    /**
     *
     * @param folder
     * @throws VFSException
     */
    public void commit(EIFolder folder) throws VFSException;

    /**
     *
     * @param folderIds
     * @throws VFSException
     */
    public void deleteFolderIds(String... folderIds) throws VFSException;


    /**
     *
     * @param pfolder
     * @param name
     * @param descrition
     * @param personId
     * @return
     * @throws VFSFolderNotFoundException
     */
    public EIFolder createFolder(DBFolder pfolder, String name, String descrition, String personId) throws VFSFolderNotFoundException;


    /**
     *
     * @param pfolder
     * @param name
     * @return
     */
    public EIFileInfo createFile(EIFolder pfolder, String name);

    /**
     *
     * @param folderId
     */
    public void delete(String folderId);

    /**
     *
     * @param folderID
     * @return
     * @throws VFSException
     */
    public List<EIFolder> getDeletedChildrenList(String folderID) throws VFSException;

    /**
     *
     * @param folderID
     * @return
     * @throws VFSException
     */
    public List<EIFileInfo> getDeletedFileList(String folderID) throws VFSException;

  ;

    /**
     *
     * @param folderId
     * @param roleId
     * @throws VFSException
     */
    public void deleteRight(String folderId, String roleId) throws VFSException;


    /**
     *
     * @param right
     * @throws VFSException
     */
    public void addRight(DBFolderRight right) throws VFSException;

    /**
     *
     * @param ids
     */
    public void prepareCache(List ids) ;

    /**
     *
     * @param personId
     * @return
     * @throws VFSException
     */
    public List<EIFolder> getPersonDeletedFolder(String personId) throws VFSException;

}
