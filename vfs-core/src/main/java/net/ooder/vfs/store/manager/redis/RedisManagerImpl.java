package net.ooder.vfs.store.manager.redis;

import com.alibaba.fastjson2.JSONObject;
import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.common.ContextType;
import net.ooder.common.cache.Cache;
import net.ooder.common.cache.CacheManagerFactory;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.vfs.store.spi.VfsStorageHolder;
import net.ooder.org.conf.OrgConstants;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.VFSConstants;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.ct.CtFileObject;
import net.ooder.vfs.store.DBFileObject;
import net.ooder.vfs.store.manager.FileObjectManager;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Redis 存储实现
 */
@EsbBeanAnnotation(dataType = ContextType.Function)
public class RedisManagerImpl implements FileObjectManager {
    private Log log = LogFactory.getLog(VFSConstants.CONFIG_KEY, RedisManagerImpl.class);

    Cache<String, FileObject> memcache = CacheManagerFactory.createCache(VFSConstants.CONFIG_KEY, "MemFileObject");

    Cache<String, String> cache = CacheManagerFactory.createCache(VFSConstants.CONFIG_STORE_KEY, "FileObjectJSON");

    Cache<String, FileObject> ctFileObjectCache = CacheManagerFactory.createCache(VFSConstants.CONFIG_STORE_KEY, "CTFileObject");

    public RedisManagerImpl() {


    }

    @Override
    public void save(FileObject file) {
        if (file != null) {
            memcache.put(file.getHash(), (DBFileObject) file);
            memcache.put(file.getID(), (DBFileObject) file);
            String json = JSONObject.toJSONString(file);
            cache.put(file.getHash(), json);
            cache.put(file.getID(), json);
        }

    }

    @Override
    public FileObject loadByHash(String hash) {
        FileObject file = memcache.get(hash);
        // log.info("loadHash hash file=" + file);

        if (file == null) {
            String json = cache.get(hash);
            //   log.info("loadHash hash file json=" + json);
            if (json != null && json.startsWith("{") && json.endsWith("}")) {
                file = JSONObject.parseObject(json, DBFileObject.class);
                memcache.put(file.getHash(), (DBFileObject) file);
                memcache.put(file.getID(), (DBFileObject) file);
            }

        }
        // log.info("loadHash hash file file=" + file);
        return file;
    }

    @Override
    public FileObject loadById(String objId) {
        return loadByHash(objId);
    }

    @Override
    public void delete(String ID) throws VFSException {

        FileObject fileObject = loadById(ID);
        if (fileObject != null) {
            cache.remove(ID);
            cache.remove(fileObject.getHash());
            memcache.remove(ID);
            memcache.remove(fileObject.getHash());
        }

    }

    @Override
    public FileObject createFileObject(String ID) {
        FileObject object = new DBFileObject();
        object.setID(ID);
        FileAdapter adapter = VfsStorageHolder.getFileAdapter();
        if (adapter != null) {
            object.setRootPath(adapter.getRootPath());
            object.setAdapter(adapter.getClass().getName());
        }
        object.setCreateTime(System.currentTimeMillis());
        return object;
    }

    public Integer loadAll(Integer pageSize) {
        List<FileObject> objsList = new ArrayList<FileObject>();
        Set<String> keys = cache.keySet();
        // log.info("cache type class=" + cache.getClass() + " load fileObj size=" + cache.size());

        long time = System.currentTimeMillis();
        // log.info("start load class=" + cache.getClass() + " load fileObj size=" + cache.size());

        for (String key : keys) {
            DBFileObject fileObject = null;
            String json = cache.get(key);
            if (json != null && json.startsWith("{") && json.endsWith("}")) {
                fileObject = JSONObject.parseObject(json, DBFileObject.class);
            }

            if (fileObject != null && !objsList.contains(fileObject)) {
                objsList.add(fileObject);
                ctFileObjectCache.put(fileObject.getHash(), new CtFileObject(fileObject));
                ctFileObjectCache.put(fileObject.getID(), new CtFileObject(fileObject));
                memcache.put(fileObject.getHash(), (DBFileObject) fileObject);
                memcache.put(fileObject.getID(), (DBFileObject) fileObject);
            }
        }
        //  log.info("load end useTime " + (System.currentTimeMillis()-time) + "ms load size=" + cache.size());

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
