package net.ooder.vfs.manager;

import net.ooder.vfs.FileView;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.manager.inner.DBFileView;

public interface FileViewManager  {

    /**
     * 创建视图
     * @param versionId
     * @param fileIndex
     * @return
     */
    public DBFileView createView(String versionId, Integer fileIndex) ;

    /**
     * 分页预装载
     * @param pageSize
     * @return
     */
    public Integer loadAll(Integer pageSize);

    /**
     * 装载视图
     * @param viewId
     * @return
     */
    public DBFileView loadById(String viewId) ;

    /**
     *
     * @param view
     * @throws VFSException
     */
    public void commit(DBFileView view) throws VFSException;

    /**
     *
     * @param view
     * @return
     */
    public FileView save(DBFileView view) ;

    /**4
     *
     * @param viewId
     * @throws VFSException
     */
    public void delete(String viewId) throws VFSException ;


}
