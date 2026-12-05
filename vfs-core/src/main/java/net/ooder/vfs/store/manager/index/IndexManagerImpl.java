package net.ooder.vfs.store.manager.index;

import com.alibaba.fastjson2.annotation.JSONField;
import net.ooder.annotation.Operator;
import net.ooder.common.JDSConstants;
import net.ooder.common.cache.Cache;
import net.ooder.common.cache.CacheManagerFactory;
import net.ooder.common.Condition;
import net.ooder.vfs.store.spi.VfsStorageHolder;
import net.ooder.org.conf.OrgConstants;
import net.ooder.vfs.FileInfo;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.store.DBFileObject;
import net.ooder.vfs.store.manager.FileObjectManager;

import java.util.List;
import java.util.UUID;

/**
 * lucenes 存储实现
 */
public class IndexManagerImpl implements FileObjectManager {

    Cache<String, FileObject> cache;

    public IndexManagerImpl() {
        cache = CacheManagerFactory.createCache(JDSConstants.ORGCONFIG_KEY, "FileObject");
    }

    @Override
    public void save(FileObject fileObject) {
        if (fileObject!=null){
            CtFileIndexFactory.getInstance().addIndex(new FileObjectIndex(fileObject));
            cache.put(fileObject.getHash(),fileObject);
            cache.put(fileObject.getID(),fileObject);
        }

    }

    @Override
    public FileObject loadByHash(String hash) {
        FileObject fileObject= cache.get(hash);
        if (fileObject==null){
            Condition<FileConditionKey, FileObjectIndex> condition = new Condition<FileConditionKey, FileObjectIndex>(FileConditionKey.hash, Operator.EQUALS, hash);
            List<FileObjectIndex> fileObjects = CtFileIndexFactory.getInstance().searchDataIndex(condition);
            if (fileObjects != null && fileObjects.size() > 0) {
                fileObject = fileObjects.get(0);
            }
            cache.put(hash,fileObject);
            cache.put(fileObject.getID(),fileObject);
        }

        return fileObject;
    }

    @Override
    public FileObject loadById(String objId) {

        FileObject fileObject= cache.get(objId);
        if (fileObject==null) {
            Condition<FileConditionKey, FileObjectIndex> condition = new Condition<FileConditionKey, FileObjectIndex>(FileConditionKey.ID, Operator.EQUALS, objId);
            List<FileObjectIndex> fileObjects = CtFileIndexFactory.getInstance().searchDataIndex(condition);
            if (fileObjects != null && fileObjects.size() > 0) {
                fileObject = fileObjects.get(0);
            }
            cache.put(fileObject.getHash(),fileObject);
            cache.put(fileObject.getID(),fileObject);
        }
        return fileObject;
    }

    @Override
    public void delete(String ID) throws VFSException {
        FileObjectIndex fileObject = (FileObjectIndex) loadById(ID);
        if (fileObject != null) {
            CtFileIndexFactory.getInstance().deleteIndex(fileObject);
            cache.remove(fileObject.getHash());
            cache.remove(fileObject.getID());
        }
    }

    @Override
    public FileObject createFileObject(String ID) {
        FileObjectIndex object = new FileObjectIndex();
        object.setID(ID);
        FileAdapter adapter = VfsStorageHolder.getFileAdapter();
        if (adapter != null) {
            object.setRootPath(adapter.getRootPath());
            object.setAdapter(adapter.getClass().getName());
        }
        object.setCreateTime(System.currentTimeMillis());
        return object;
    }

    @Override
    public Integer loadAll(Integer pageSize) {
        return cache.size();
    }

    @Override
    public void commit(FileObject file) throws VFSException {
        this.save(file);
    }

    public String generationUUID() {
        String _uuid = UUID.randomUUID().toString();
        return _uuid.replaceAll("-", "");
    }


}
