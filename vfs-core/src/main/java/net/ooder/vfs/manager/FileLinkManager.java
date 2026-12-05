package net.ooder.vfs.manager;


import net.ooder.vfs.manager.inner.DBFileLink;

public interface FileLinkManager {

    /**
     * 保存
     * @param link
     */
    public  void  save(DBFileLink link);

    /**
     * 删除
     * @param linkId
     */
    public void delete(String linkId);

    /**
     * 创建链接
     * @return
     */
    public DBFileLink createLink();

    /**
     * 批量分批加载
     * @param pageSize
     * @return
     */
    public Integer loadAll(Integer pageSize);

    /**
     * 获取对象
     * @param objId
     * @returns
     */
    DBFileLink loadById(String objId);




}
