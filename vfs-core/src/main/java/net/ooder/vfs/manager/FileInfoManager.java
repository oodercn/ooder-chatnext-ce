package net.ooder.vfs.manager;

import net.ooder.common.JDSException;
import net.ooder.common.Condition;
import net.ooder.common.Filter;
import net.ooder.vfs.FileVersion;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.VFSFileNotFoundException;
import net.ooder.vfs.manager.inner.DBFileInfo;
import net.ooder.vfs.manager.inner.DBFileRight;
import net.ooder.vfs.manager.inner.EIFileInfo;

import java.util.List;

public interface FileInfoManager  {



    /**
     *
     * @param fileId
     * @throws VFSException
     */
    public void delete(String fileId) throws VFSException ;



    /**
     *
     * @param fileInfo
     * @param update
     * @throws VFSException
     */
    public void commit(EIFileInfo fileInfo, boolean update) throws VFSException ;

    /**
     *
     * @param fileInfo
     * @return
     */
    public  EIFileInfo save(EIFileInfo fileInfo) ;


    /**
     * 批量装载
     * @param pageSize
     * @return
     */
    List<DBFileInfo> loadAll(Integer pageSize);

    /**
     *
     * 获取文件信息对象
     * @param fileId
     * @return
     */
    public EIFileInfo loadById(String fileId) ;

    /**
     *
     * @param condition
     * @param filter
     * @return
     */
    public List<EIFileInfo> searchFile(Condition condition, Filter filter) throws JDSException ;

    /**
     * 获取个人删除文件（回收站）
     * @param personId
     * @return
     * @throws VFSException
     * @throws VFSFileNotFoundException
     */
    public List<EIFileInfo> getPersonDeletedFile(String personId) throws VFSException, VFSFileNotFoundException ;

    /**
     * 装载文件链接
     * @param fileInfo
     * @throws VFSException
     */
    public void loadLinks(DBFileInfo fileInfo) throws VFSException ;

    /**
     * 批量删除文件
     * @param fileIds
     * @throws VFSException
     */
    public void deleteFileIds(String... fileIds) throws VFSException;

    /**
     * 装载文件版本
     * @param fileInfo
     * @return
     * @throws VFSException
     */
    public List<FileVersion> loadVersion(EIFileInfo fileInfo) throws VFSException ;

    /**
     *
     * @param right
     * @throws VFSException
     */
    public void addRight(DBFileRight right) throws VFSException;

    /**
     *
     * @param fileId
     * @param roleId
     * @throws VFSException
     */
    public void deleteRight(String fileId, String roleId) throws VFSException ;


    void prepareCache(List v);
}
