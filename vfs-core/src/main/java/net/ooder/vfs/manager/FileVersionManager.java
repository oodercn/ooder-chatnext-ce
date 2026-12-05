package net.ooder.vfs.manager;

import net.ooder.vfs.FileVersion;
import net.ooder.vfs.FileView;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.manager.inner.DBFileVersion;
import net.ooder.vfs.manager.inner.EIFileInfo;

import java.util.List;

public interface FileVersionManager {


    /**
     * 批量装载分页数据
     * @param pageSize
     * @return
     */
    public List<DBFileVersion> loadAll(Integer pageSize);

    /**
     * 获取数据
     * @param versionId
     * @return
     * @throws VFSException
     */
    public DBFileVersion loadById(String versionId) throws VFSException;

    /**
     * 创建文件新版本
     * @param info
     * @return
     */
    public DBFileVersion createFileVersion(EIFileInfo info);

    /**
     * 提交文件版本
     * @param fileVersion
     * @throws VFSException
     */
    public void commit(DBFileVersion fileVersion) throws VFSException;

    /**
     * 保存数据
     * @param fileVersion
     * @return
     */
    public FileVersion save(DBFileVersion fileVersion);


    /**
     * 根据文件获取数据
     * @param fileObjectId
     * @return
     */
    public List<FileVersion> getVersionByObjectId(String fileObjectId);

    /**
     * 获取指定版本INDEX
     * @param fileId
     * @param index
     * @return
     */
    public FileVersion loadByIndex(String fileId, Integer index);

    /**
     * 获取文件块或文件视图
     * @param version
     * @throws VFSException
     */
    public List<FileView> loadView(DBFileVersion version) throws VFSException ;

    /**
     *删除文件
     * @param ID
     * @return
     */
    public boolean delete(String ID);

}
