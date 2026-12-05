package net.ooder.vfs.manager;

import net.ooder.vfs.FileCopy;
import net.ooder.vfs.VFSException;

public interface FileCopyManager {


    /**
     * 创建文件COPY
     * @return
     */
    public FileCopy createFileCopy();

    /**
     * 删除
     * @param copyId
     * @throws VFSException
     */
    void delete(String copyId) throws VFSException;

    /**
     * 保存
     * @param copy
     * @throws VFSException
     */
    void save(FileCopy copy) throws VFSException;

    /**
     * 批量装载
     * @param pageSize
     * @return
     */
    public Integer loadAll(Integer pageSize);

    /**
     * 获取COPY 对象
     * @param copyId
     * @return
     */
    FileCopy loadById(String copyId);


}
