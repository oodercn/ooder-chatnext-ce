package net.ooder.vfs.store.service;

import com.alibaba.fastjson2.JSON;
import net.ooder.common.cache.Cache;
import net.ooder.common.cache.CacheManagerFactory;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.common.md5.MD5InputStream;
import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.jds.core.esb.EsbUtil;
import net.ooder.org.conf.OrgConstants;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.VFSConstants;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.engine.event.FileObjectEvent;
import net.ooder.vfs.engine.event.VFSEventControl;
import net.ooder.vfs.enums.FileObjectEventEnums;
import net.ooder.vfs.store.DBFileObject;
import net.ooder.vfs.store.manager.FileObjectManager;
import net.ooder.vfs.store.spi.VfsStorageHolder;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.commons.io.IOUtils;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.*;
@EsbBeanAnnotation(id = "StoreService",  expressionArr = "StoreServiceImpl()")
public class StoreServiceImpl implements StoreService {
    private Log log = LogFactory.getLog(VFSConstants.CONFIG_KEY, StoreServiceImpl.class);

    private FileObjectManager fileObjectManager;

    private static Cache<String, FileObject> fileObjectCache = CacheManagerFactory.createCache(OrgConstants.VFSCONFIG_KEY.getType(), "fileObjectCache");

    private static Cache<String, String> fileHashCache = CacheManagerFactory.createCache(OrgConstants.VFSCONFIG_KEY_STORE, "fileHashCache");


    public StoreServiceImpl() {
    }


    @Override
    public FileObject createFileObject(MD5InputStream md5InputStream) {

        String hash = "";
        File temp = null;
        FileOutputStream out = null;
        FileInputStream in = null;
        FileObject fileObject = null;
        Map eventmap = new HashMap();
        try {
            temp = File.createTempFile("" + System.currentTimeMillis(), ".temp");
            out = new FileOutputStream(temp);
            IOUtils.copy(md5InputStream, out);
            out.flush();
            out.close();
            out = null;
            in = new FileInputStream(temp);
            hash = DigestUtils.md5Hex(in);
            in.close();
            in = null;
            fileObject = getFileObjectByHash(hash);

            if (fileObject != null) {
                log.info("fileObject hash found: " + fileObject.getHash());
            }
            if (fileObject != null && fileObject.getLength() == 0) {
                deleteFileObject(fileObject.getID());
                fileObject = null;
            } else if (fileObject != null && fileObject.getPath() != null) {
                if (!getFileAdapter().exists(fileObject.getPath())) {
                    String parentPath = fileObject.getPath();
                    if (parentPath.contains("/")) {
                        parentPath = parentPath.substring(0, parentPath.lastIndexOf("/"));
                    }
                    getFileAdapter().mkdirs(parentPath + "/");
                    getFileAdapter().write(fileObject.getPath(), new FileInputStream(temp));
                    fileObject.setLength(getFileAdapter().getLength(fileObject.getPath()));
                    updateFileObject(fileObject);
                }
            }

            if (fileObject == null) {
                String[] paths = createFolderPath(null);
                String rootPath = paths[0];
                String physicalPath = paths[1];
                physicalPath = physicalPath.replaceAll("\\\\", "/");

                log.info(" physicalPath" + getFileAdapter().getRootPath() + physicalPath);
                fileObject = this.createFileObject(hash);
                (fileObject).setHash(hash);
                (fileObject).setPath(physicalPath + hash);

                fireFileObjectEvent(fileObject, FileObjectEventEnums.befaultUpLoad, eventmap);
                getFileAdapter().mkdirs(physicalPath);
                getFileAdapter().write(physicalPath + hash, new FileInputStream(temp));
                ( fileObject).setLength(getFileAdapter().getLength(physicalPath + hash));
                updateFileObject(fileObject);
                fireFileObjectEvent(fileObject, FileObjectEventEnums.upLoadEnd, eventmap);
            } else {
                log.debug("fileObject dedup hit, hash=" + hash);
            }
            log.info(" end delete.... path=" + temp.getPath());
            temp.deleteOnExit();
        } catch (Exception e) {
            e.printStackTrace();
        } finally {
            try {
                if (out != null) {
                    out.close();
                }
                if (in != null) {
                    in.close();
                }
                if (md5InputStream != null) {
                    md5InputStream.close();
                }
            } catch (IOException e) {
                e.printStackTrace();
            }
        }
        return fileObject;


    }

    public FileAdapter getFileAdapter() {
        FileAdapter adapter = VfsStorageHolder.getFileAdapter();
        if (adapter != null) {
            return adapter;
        }
        throw new IllegalStateException("VFS Storage SPI not initialized. VfsStorageHolder.getFileAdapter() returned null.");
    }

    public FileAdapter getFileAdapter(String rootPath) {
        FileAdapter adapter = VfsStorageHolder.getFileAdapter(rootPath);
        if (adapter != null) {
            return adapter;
        }
        throw new IllegalStateException("VFS Storage SPI not initialized. VfsStorageHolder.getFileAdapter(rootPath) returned null for: " + rootPath);
    }


    public FileObject getFileObjectByHash(String hash) {
        long time = System.currentTimeMillis();
        String fileObjId =  fileHashCache.get(hash);
        FileObject fileObject = null;
        if (fileObjId != null) {
            fileObject =this.getFileObjectByID(fileObjId);
        } else {
            fileObject =  getFileObjectManager().loadByHash(hash);
            if (fileObject != null) {
                fileHashCache.put(hash, fileObject.getID());
            }
        }

        if (fileObject != null) {
            FileAdapter fileAdapter = null;
            try {
                fileAdapter = VfsStorageHolder.getFileAdapter(fileObject.getRootPath());
            } catch (Exception e) {
                log.warn("getFileAdapter failed for rootPath: " + fileObject.getRootPath());
            }
            String vfsPath = fileObject.getPath();
            if (vfsPath == null || fileAdapter == null) {
                log.warn("FileObject vfsPath or fileAdapter is null, hash=" + hash + " id=" + fileObject.getID());
            } else if (!fileAdapter.exists(vfsPath)) {
                log.warn("FileObject physical file missing, marking as orphan: hash=" + hash + " id=" + fileObject.getID() + " path=" + vfsPath);
                fileHashCache.remove(hash);
                fileObjectCache.remove(fileObject.getID());
                fileObject = null;
            }
        }

        return fileObject;
    }

    public FileObject getFileObjectByID(String objId) {

        if (objId == null) {
            return null;
        }

        synchronized (objId.intern()) {
            FileObject fileObject = fileObjectCache.get(objId);
            if (fileObject == null) {
                fileObject = getFileObjectManager().loadById(objId);
                fileObjectCache.put(objId, fileObject);
            }
            if (fileObject != null) {
                String hash = fileObject.getHash();
                if (hash != null && fileHashCache.get(hash) == null) {
                    fileHashCache.put(hash, fileObject.getID());
                }
            }
            return fileObject;
        }

    }


    @Override
    public Boolean deleteFileObject(String ID) {
        try {
            FileObject fileObject = this.getFileObjectByID(ID);
            if (fileObject != null) {
                this.fileHashCache.remove(fileObject.getHash());
                this.fileObjectCache.remove(ID);
            }
            getFileObjectManager().delete(ID);


        } catch (VFSException e) {
            e.printStackTrace();
        }
        return true;
    }


    @Override
    public Integer writeLine(String fileObjectId, String json) {
        Integer ln = -1;
        FileObject object = this.getFileObjectByID(fileObjectId);
        FileAdapter fileAdater = getFileAdapter();
        if (object != null) {
            String vfsPath = object.getPath();
            if (vfsPath != null && fileAdater.exists(vfsPath)) {
                ln = fileAdater.writeLine(vfsPath, json);
                DBFileObject fo = (DBFileObject) object;
                fo.setLength(fileAdater.getLength(vfsPath));
                fo.setHash(fileAdater.getMD5Hash(vfsPath));
                updateFileObject(fo);
            }
        }
        return ln;
    }

    @Override
    public List<String> readLine(String fileObjectId, List<Integer> lines) {
        FileAdapter fileAdater = getFileAdapter();
        FileObject object = this.getFileObjectByID(fileObjectId);
        List<String> strings = new ArrayList<>();
        if (object != null) {
            String vfsPath = object.getPath();
            if (vfsPath != null && fileAdater.exists(vfsPath)) {
                strings = fileAdater.readLine(vfsPath, lines);
            }
        }
        return strings;
    }

    public void updateFileObject(FileObject fileObject) {
        fileHashCache.put(fileObject.getHash(), fileObject.getID());
        this.fileObjectCache.put(fileObject.getID(), fileObject);
        getFileObjectManager().save((DBFileObject) fileObject);
    }

    public FileObject createFileObject(String ID) {
        FileObject fileVersion = this.getFileObjectManager().createFileObject(ID);
        return fileVersion;

    }


    private void fireFileObjectEvent(FileObject obj, FileObjectEventEnums eventID, Map eventContext) {
        FileObjectEvent event = new FileObjectEvent(obj.getHash(), eventID, "store");
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    FileObjectManager getFileObjectManager() {
        if (fileObjectManager == null) {
            fileObjectManager = EsbUtil.parExpression(FileObjectManager.class);
        }
        return fileObjectManager;
    }


    private String[] createFolderPath(String path) {
        String temppath = this.getFileAdapter().createFolderPath();
        net.ooder.os.skill.spi.vfs.VfsStorageService storageService = VfsStorageHolder.getInstance();
        List<String> serverList;
        if (storageService != null) {
            serverList = storageService.getServerURLList();
        } else {
            serverList = java.util.Collections.singletonList(temppath);
        }
        String url = serverList.get(0);
        return new String[]{url, temppath};
    }



    private String getUUID() {
        return UUID.randomUUID().toString();
    }
}
