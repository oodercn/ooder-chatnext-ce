package net.ooder.vfs.store.manager;

import net.ooder.vfs.FileObject;
import net.ooder.vfs.VFSException;

import java.util.List;

public interface FileObjectManager {

    /**
     * 保存
     *
     * @param file
     * @return
     */
    public void save(FileObject file);

    /**
     * 根据HASH 装载
     *
     * @param hash
     * @return
     */
    public FileObject loadByHash(String hash);

    /**
     * @param objId
     * @return
     */
    public FileObject loadById(String objId);


    /**
     * 删除
     *
     * @param ID
     * @throws VFSException
     */
    public void delete(String ID) throws VFSException;

    /**
     * 创建文件对象
     *
     * @return
     */
    public FileObject createFileObject(String ID);

    /**
     * 批量装载分页数据
     *
     * @param pageSize
     * @return
     */
    public Integer loadAll(Integer pageSize);


    /**
     * 提交事务
     *
     * @param file
     * @throws VFSException
     */
    public void commit(FileObject file) throws VFSException;


}
