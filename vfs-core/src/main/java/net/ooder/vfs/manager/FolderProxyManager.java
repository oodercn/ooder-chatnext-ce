package net.ooder.vfs.manager;

import net.ooder.vfs.Folder;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.manager.inner.EIFolder;
import net.ooder.vfs.proxy.FolderProxy;

import java.util.List;

public interface FolderProxyManager {


    /**
     * @param folder
     * @return
     */
    public FolderProxy loadFolder(EIFolder folder);

    /**
     * @param folderList
     * @return
     */
    public List<Folder> getFolderProxyList(List<EIFolder> folderList);


    /**
     * @param proxy
     * @throws VFSException
     */
    void loadRoles(FolderProxy proxy) throws VFSException;

    /**
     * @param folder
     */
    public void delete(FolderProxy folder);

    /**
     * d
     *
     * @param folder
     * @throws VFSException
     */
    public void commit(FolderProxy folder) throws VFSException;


}
