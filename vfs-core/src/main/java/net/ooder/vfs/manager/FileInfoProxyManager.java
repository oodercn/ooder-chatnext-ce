package net.ooder.vfs.manager;

import net.ooder.vfs.FileInfo;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.manager.inner.EIFileInfo;
import net.ooder.vfs.proxy.FileInfoProxy;

import java.util.List;


public interface FileInfoProxyManager  {

    /**
     *
     * @param fileInfoList
     * @return
     */
    public List<FileInfo> getFileInfoProxyList(List<EIFileInfo> fileInfoList) ;

    /**
     *
     * @param fileInfo
     * @return
     */
    public FileInfo loadFileInfo(EIFileInfo fileInfo);

    /**
     * @param fileInfo
     * @throws VFSException
     */
    void loadRoles(FileInfoProxy  fileInfo)throws VFSException;
}
