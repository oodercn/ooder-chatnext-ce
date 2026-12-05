package net.ooder.vfs.engine;

import net.ooder.RootEunm;
import net.ooder.common.CommonConfig;
import net.ooder.common.ConfigCode;
import net.ooder.common.JDSException;
import net.ooder.common.cache.Cache;
import net.ooder.common.cache.CacheManagerFactory;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.common.util.CnToSpell;
import net.ooder.common.util.FileUtility;
import net.ooder.common.util.StringUtility;
import net.ooder.jds.core.esb.EsbUtil;
import net.ooder.thread.JDSThreadFactory;
import net.ooder.vfs.*;
import net.ooder.vfs.ct.CtVfsFactory;
import net.ooder.vfs.engine.event.FileEvent;
import net.ooder.vfs.engine.event.FileVersionEvent;
import net.ooder.vfs.engine.event.FolderEvent;
import net.ooder.vfs.engine.event.VFSEventControl;
import net.ooder.vfs.enums.FileEventEnums;
import net.ooder.vfs.enums.FileVersionEventEnums;
import net.ooder.vfs.enums.FolderEventEnums;
import net.ooder.vfs.manager.*;
import net.ooder.vfs.manager.dbimpl.*;
import net.ooder.vfs.manager.inner.*;
import net.ooder.vfs.store.manager.FileObjectManager;

import java.util.*;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class VFSRoManager {

    private static ConfigCode configKey = ConfigCode.vfs;

    protected static Log log = LogFactory.getLog(configKey.getType(), VFSRoManager.class);

    public static final String THREAD_LOCK = "Thread Lock";


    private boolean supportVFS = true;

    private Cache<String, EIFileInfo> fileCache; // 文件副本

    private Cache<String, EIFolder> folderCache; // 文件夹

    private Cache<String, FileVersion> fileVersionCache; // 版本

    private Cache<String, FileView> fileViewCache; // 视图

    private Cache<String, FileLink> fileLinkCache; // 链接

    private Cache<String, FileCopy> fileCopyCache; // 副本

    private Cache<String, String> filePathCache; // 文件副本

    //集群CACHE
    // Cache<String, FileObject> fileObjectCache;


    Cache<String, FileObject> ctFileObjectCache;


    // name caches

    private boolean cacheEnabled = true;

    private boolean cacheLoad = false;

    private boolean initialized = false;

    private FileInfoManager fileInfoManager;

    private FolderManager folderManager;

    private FileVersionManager fileVersonManager;

    private FileViewManager fileViewManager;

    //private  FileObjectManager fileObjectManager;

    private FileLinkManager fileLinkManager;

    private FileCopyManager fileCopyManager;

    private FileObjectManager fileObjectManager;

    // 动态属性

    private static final String ORGID = "vfs";

    private static VFSRoManager vfsRoManager;


    private List<String> topFolderIds = new ArrayList<String>();

    // ExecutorService updateService = Executors.newFixedThreadPool(150);

    public synchronized void init() {
        if (initialized) {
            // log.info("VFSRoManager init() already initialized, skipping");
            return;
        }

        log.info("VFSRoManager init() starting...");
        String enabled = CommonConfig.getValue(ORGID + ".cache.enabled");
        if (enabled != null) {
            cacheEnabled = Boolean.valueOf(enabled).booleanValue();
        }

        String enableddb = CommonConfig.getValue(ORGID + ".cache.enableddb");

        initCache();
        log.info("VFSRoManager initCache() done, enableddb=" + enableddb + ", supportVFS=" + supportVFS);
        if (enableddb == null || Boolean.valueOf(enableddb).booleanValue()) {
            try {
                loadData();
            } catch (Exception e) {
                log.error("VFSRoManager loadData() FAILED: " + e.getMessage(), e);
                initialized = false;
                return;
            }
        }

        initialized = true;

        if (cacheEnabled) {
            // restore the flag.

            long interval = 3600000; // 1小时
            String lifeTime = CommonConfig.getValue(ORGID + ".cache.lifeTime");
            try {
                interval = Long.parseLong(lifeTime);
            } catch (Exception e) {
            }
            // 定时更新cache(除person, org外)
            // TaskEngine.scheduleTask(new ReloadCacheTask(), interval,
            // interval);
        }

    }

    /**
     * Creates a new cache manager.
     */
    VFSRoManager() {
        String supportVFSConfig = CommonConfig.getValue(ORGID + ".supportVFS");
        if (supportVFSConfig != null) {
            supportVFS = Boolean.parseBoolean(supportVFSConfig);
        }

        try {
            this.fileInfoManager = EsbUtil.parExpression(FileInfoManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.fileInfoManager == null) {
            this.fileInfoManager = new DBFileInfoManager();
        }

        try {
            this.folderManager = EsbUtil.parExpression(FolderManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.folderManager == null) {
            this.folderManager = new DBFolderManager();
        }

        try {
            this.fileVersonManager = EsbUtil.parExpression(FileVersionManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.fileVersonManager == null) {
            this.fileVersonManager = new DBFileVersionManager();
        }

        try {
            this.fileViewManager = EsbUtil.parExpression(FileViewManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.fileViewManager == null) {
            this.fileViewManager = new DBFileViewManager();
        }

        try {
            this.fileLinkManager = EsbUtil.parExpression(FileLinkManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.fileLinkManager == null) {
            this.fileLinkManager = new DBFileLinkManager();
        }

        try {
            this.fileCopyManager = EsbUtil.parExpression(FileCopyManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }
        if (this.fileCopyManager == null) {
            this.fileCopyManager = new DBFileCopyManager();
        }

        try {
            this.fileObjectManager = EsbUtil.parExpression(FileObjectManager.class);
        } catch (Throwable e) {
            e.printStackTrace();
        }

    }

    public static VFSRoManager getInstance() {
        if (vfsRoManager == null) {
            synchronized (THREAD_LOCK) {
                if (vfsRoManager == null) {
                    vfsRoManager = new VFSRoManager();
                }
            }
        }
        return vfsRoManager;
    }

    static Map<String, ScheduledExecutorService> pathServiceMap = new HashMap<String, ScheduledExecutorService>();

    public ScheduledExecutorService getPathPoolservice(String path, Class clazz) {
        String key = clazz.getName() + "[" + path + "]";
        synchronized (key.intern()) {
            ScheduledExecutorService service = pathServiceMap.get(key);
            if (service == null || service.isShutdown()) {
                service = Executors.newSingleThreadScheduledExecutor(new JDSThreadFactory(key));
                pathServiceMap.put(key, service);
            }

            return service;
        }


    }


    public ScheduledExecutorService getInitPoolservice(String path, Class clazz) {
        synchronized (path.intern()) {
            String key = clazz.getName() + "[" + path + "]";

            ScheduledExecutorService service = pathServiceMap.get(key);

            if (service == null || service.isShutdown()) {
                service = Executors.newScheduledThreadPool(5, new JDSThreadFactory(key));
                Runnable hook = new AutoShutDown(service);
                service.schedule(hook, 15, TimeUnit.MINUTES);
                pathServiceMap.put(key, service);
            }
            return service;
        }
    }


    public List<String> getTopFolder(ConfigCode configCode) {
        return this.folderManager.loadTopFolder(configCode);
    }

    public FileCopy getFileCopyById(String id) {
        FileCopy copy = fileCopyCache.get(id);
        if (copy == null) {
            copy = this.fileCopyManager.loadById(id);
            fileCopyCache.put(id, copy);
        }
        return copy;

    }

    public class AutoShutDown implements Runnable {
        private ScheduledExecutorService service;

        public AutoShutDown(ScheduledExecutorService service) {
            this.service = service;
        }

        @Override
        public void run() {
            service.shutdown();
        }

    }

    /**
     * Initializes all caches with the correct size and expiration time.
     */
    private void initCache() {

        folderCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "folderCache", -1, -1);
        fileCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "fileCache", -1, -1);
        fileVersionCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "fileVersionCache", -1, -1);
        fileViewCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "fileViewCache");
        fileCopyCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "fileCopyCache");
        fileLinkCache = CacheManagerFactory.createCache(ConfigCode.vfs.getType(), "fileLinkCache");
        filePathCache = CacheManagerFactory.createCache("disk", "filePathCache", -1, -1);

        ctFileObjectCache = CacheManagerFactory.createCache(VFSConstants.CONFIG_STORE_KEY, "CTFileObject");
        // fileObjectCache = CacheManagerFactory.createCache(VFSConstants.CONFIG_STORE_KEY, "FileObject");

    }

    // 从数据库中加载数据
    private void loadData() {
        long start = System.currentTimeMillis();

        log.info(ORGID + " loadData start ");

        if (supportVFS && !cacheLoad) {
            Integer pageSize = 5000;

            List<DBFolder> allFolders = folderManager.loadAll(pageSize);
            log.info(ORGID + " loadFile start ");
            List<DBFileInfo> dbFileInfos = this.fileInfoManager.loadAll(pageSize);
            //初始化文件文件夹关系，减小运行期
            HashMap<String, Set<String>> folderMap = new HashMap<String, Set<String>>();
            for (DBFileInfo fileInfo : dbFileInfos) {
                String folderId = fileInfo.getFolderId();
                Set<String> fileInfoIds = folderMap.get(folderId);
                if (fileInfoIds == null) {
                    fileInfoIds = new LinkedHashSet<String>();
                    folderMap.put(folderId, fileInfoIds);
                }
                fileInfoIds.add(fileInfo.getID());
            }

            HashMap<String, Set<String>> childFolderMap = new HashMap<String, Set<String>>();
            for (DBFolder folder : allFolders) {
                String parentId = folder.getParentId();
                if (parentId != null) {
                    Set<String> childIds = childFolderMap.get(parentId);
                    if (childIds == null) {
                        childIds = new LinkedHashSet<String>();
                        childFolderMap.put(parentId, childIds);
                    }
                    childIds.add(folder.getID());
                }
            }

            for (DBFolder folder : allFolders) {
                if (folder != null) {
                    Set<String> fileids = folderMap.get(folder.getID());
                    folder.setFileIdList(fileids);
                    folder.setFileIdList_is_initialized(true);
                    Set<String> childIds = childFolderMap.get(folder.getID());
                    folder.setChildIdList(childIds);
                    folder.setChildIdList_is_initialized(true);
                }
            }
            List<DBFileVersion> allVersions = this.fileVersonManager.loadAll(pageSize);

            //预装载文件版本
            HashMap<String, Set<String>> fileVersionIdsMap = new HashMap<String, Set<String>>();
            for (DBFileVersion version : allVersions) {
                String fileId = version.getFileId();
                Set<String> versionIds = fileVersionIdsMap.get(fileId);
                if (versionIds == null) {
                    versionIds = new LinkedHashSet<String>();
                    fileVersionIdsMap.put(fileId, versionIds);
                }
                versionIds.add(version.getVersionID());
            }
            for (DBFileInfo fileInfo : dbFileInfos) {
                String fileId = fileInfo.getID();
                Set<String> versionIds = fileVersionIdsMap.get(fileId);
                if (versionIds != null) {
                    fileInfo.setFileIdVersionList(new ArrayList<>(versionIds));
                    fileInfo.setFileIdLinkList_is_initialized(true);
                }

            }


            this.fileViewManager.loadAll(pageSize);
            this.fileLinkManager.loadAll(pageSize);

            loadFileObjectCache(pageSize);

            cacheLoad = true;

        }

        log.info("VFS tooks " + (System.currentTimeMillis() - start));
    }

    private void loadFileObjectCache(Integer pageSize) {
        if (fileObjectManager == null) {
            log.info("VFSRoManager fileObjectManager is null, skip FileObject cache preload");
            return;
        }
        long start = System.currentTimeMillis();
        try {
            Integer count = fileObjectManager.loadAll(pageSize);
            log.info("VFSRoManager loadFileObjectCache done, count=" + count + " time=" + (System.currentTimeMillis() - start));
        } catch (Exception e) {
            log.info("VFSRoManager loadFileObjectCache failed: " + e.getMessage());
        }
    }


    public EIFileInfo getFileInfoByID(String fileId) {

        if (fileId == null) {
            return null;
        }

        // ★ 2026-11-12（P0 死锁修复）：字符串 intern 锁改为按 ID 分片锁（与 save/保留清理统一口径）
        synchronized (IdLocks.file(fileId)) {

            if (!cacheEnabled) {
                return fileInfoManager.loadById(fileId);
            }
            if (fileId == null) {
                return null;
            }
            // Cache is enabled.
            EIFileInfo fileInfo = (EIFileInfo) fileCache.get(fileId);

            if (fileInfo == null) {
                fileInfo = fileInfoManager.loadById(fileId);
                if (fileInfo != null && fileInfo.isInitialized()) {
                    fileCache.put(fileId, fileInfo);
                } else {
                    fileInfo = null;
                }
            }
            if (fileInfo != null && fileInfo.getFolder() != null && fileInfo.getPath() != null) {
                filePathCache.put(fileInfo.getPath(), fileInfo.getID());
            }

            return fileInfo;
        }
    }


    public List<EIFolder> getAllDiskFolder() {
        DBFolder rootFolder = null;
        try {
            rootFolder = (DBFolder) this.getFolderByID(RootEunm.root.toString());
        } catch (VFSFolderNotFoundException e) {
            e.printStackTrace();
        }
        if (rootFolder == null) {
            return new ArrayList<EIFolder>();
        }
        List<EIFolder> diskfolders = rootFolder.getChildrenList();
        return diskfolders;
    }


    public EIFolder getFolderByDiskName(String diskname) throws VFSFolderNotFoundException {
        if (diskname == null || "".equals(diskname)) {
            throw new VFSFolderNotFoundException("diskname : " + diskname + " is null");
        }
        EIFolder diskFolder = null;
        List<EIFolder> diskfolders = getAllDiskFolder();
        for (EIFolder eiFolder : diskfolders) {
            if (eiFolder.getName().equals(diskname)) {
                diskFolder = eiFolder;
            }
        }

        if (diskFolder == null) {
            diskFolder = ((DBFolderManager) folderManager).loadDiskByDB(diskname);
            folderManager.loadById(diskFolder.getID());
        }


        if (diskFolder == null) {
            throw new VFSFolderNotFoundException("diskname :" + diskname + "not fround!");
        }


        return diskFolder;


    }


    public EIFolder getFolderByID(String folderId) throws VFSFolderNotFoundException {
        if (folderId == null) {
            return null;
        }

        synchronized (folderId.intern()) {
            if (!cacheEnabled) {
                return folderManager.loadById(folderId);
            }
            if (folderId == null || "".equals(folderId)) {
                return null;
            }
            DBFolder folder = (DBFolder) this.getFolderCache().get(folderId);
            if (folder == null) {
                folder = (DBFolder) folderManager.loadById(folderId);
                if (folder != null && folder.isInitialized()) {
                    this.getFolderCache().put(folderId, folder);
                    if (folder.getPath() != null) {
                        this.getFilePathCache().put(folder.getPath(), folder.getID());
                    }
                }
            }
            return folder;
        }

    }

    public FileObject getFileObjectByID(String objId) {

        if (objId == null) {
            return null;
        }

        synchronized (objId.intern()) {
            FileObject fileObject = ctFileObjectCache.get(objId);
            if (fileObject == null) {
                try {
                    fileObject = CtVfsFactory.getCtVfsService().getFileObjectById(objId);
                } catch (JDSException e) {
                    e.printStackTrace();
                }
            }

            return fileObject;
        }

    }

    public DBFileLink getFileLinkByID(String linkId) {
        if (!cacheEnabled) {
            return this.fileLinkManager.loadById(linkId);
        }
        if (linkId == null) {
            return null;
        }
        // Cache is enabled.
        DBFileLink fileLink = (DBFileLink) fileLinkCache.get(linkId);
        if (fileLink == null) {
            fileLink = this.fileLinkManager.loadById(linkId);
            fileLinkCache.put(linkId, fileLink);
        }
        return fileLink;
    }

    public DBFileView getFileViewByID(String viewId) {
        if (!cacheEnabled) {
            return fileViewManager.loadById(viewId);
        }
        if (viewId == null) {
            return null;
        }
        // Cache is enabled.
        DBFileView fileview = (DBFileView) fileViewCache.get(viewId);
        if (fileview == null) {
            fileview = fileViewManager.loadById(viewId);
            fileViewCache.put(viewId, fileview);
        }
        return fileview;
    }

    public FileVersion getFileVersionByPath(String path) throws VFSException {
        if (path.indexOf(VFSConstants.URLVERSION) > -1) {
            String[] filePaths = path.split(VFSConstants.URLVERSION);
            EIFileInfo fileInfo = null;
            try {
                fileInfo = this.getFileInfoByPath(filePaths[0]);
            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }
            fileVersonManager.loadByIndex(fileInfo.getID(), Integer.valueOf(filePaths[1]));

        } else {
            EIFileInfo fileInfo = null;
            try {
                fileInfo = this.getFileInfoByPath(path);
            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }
            return fileInfo.getCurrentVersion();
        }
        return null;
    }


    public DBFileVersion getFileVersionByID(String versionId) throws VFSException {
        if (versionId == null) {
            return null;
        }
        // ★ 2026-11-12（P0 死锁修复）：与 DBFileVersionManager 的版本锁统一为同一分片锁对象
        synchronized (IdLocks.version(versionId)) {
            if (!cacheEnabled) {
                return fileVersonManager.loadById(versionId);
            }
            if (versionId == null) {
                return null;
            }
            // Cache is enabled.
            DBFileVersion fileVersion = (DBFileVersion) fileVersionCache.get(versionId);
            if (fileVersion == null) {
                fileVersion = fileVersonManager.loadById(versionId);
                fileVersionCache.put(versionId, fileVersion);
            }
            return fileVersion;
        }
    }

    public EIFileInfo createFile(EIFolder folder, String name, String descrition, String createPersonId) {
        String path = folder.getPath() + name;
        EIFileInfo fileInfo = null;
        try {
            fileInfo = this.getFileInfoByPath(path);
        } catch (VFSFolderNotFoundException e1) {
            // e1.printStackTrace();
        }
        try {
            if (fileInfo == null) {
                String enname = CnToSpell.getFullSpell(name);
                fileInfo = folderManager.createFile(folder, enname);
                fileInfo.setFolderId(folder.getID());
                fileInfo.setName(enname);
                if (descrition != null) {
                    fileInfo.setDescription(descrition);
                } else {
                    fileInfo.setDescription(name);
                }
                int type = FileUtility.getFileType(enname);
                fileInfo.setFileType(type);
                fileInfo.setIsRecycled(0);
                fileInfo.setCreateTime(System.currentTimeMillis());
                fileInfo.setPersonId(createPersonId);

            } else {
                if (descrition != null) {
                    fileInfo.setDescription(descrition);
                } else {
                    fileInfo.setDescription(name);
                }
                fileInfo.setUpdateTime(System.currentTimeMillis());
            }
            this.commitFolder(folder);

        } catch (VFSException e) {
            e.printStackTrace();
        }

        return fileInfo;
    }


    public void removeVersion(String versionId) throws VFSException {
        // if (fileVersionCache.containsKey(versionId)) {
        synchronized (versionId) {
            DBFileVersion version = this.getFileVersionByID(versionId);

            EIFileInfo fileInfo = this.getFileInfoByID(version.getFileId());

            if (fileInfo.getVersionIds().contains(versionId)) {
                fileInfo.getVersionIds().remove(versionId);
            }
            // 清除视图
            if (version.fileIdViewList_is_initialized) {
                List<FileView> viewList = getFileVersionByID(version.getVersionID()).getViews();
                for (FileView fileView : viewList) {
                    fileViewCache.remove(fileView.getID());
                }
            }
            fileVersionCache.remove(versionId);

        }

        // }
    }

    public void removeFileInfo(String fileId) throws VFSException {
        if (fileCache.containsKey(fileId)) {
            synchronized (fileId) {
                EIFileInfo fileinfo = getFileInfoByID(fileId);

                EIFolder folder = fileinfo.getFolder();
                if (folder != null && folder.getFileIdList().contains(fileId)) {
                    folder.getFileIdList().remove(fileId);
                }
                // 清除版本
                if (fileinfo.isFileIdVersionList_is_initialized()) {
                    List<FileVersion> versionList = fileinfo.getVersionList();
                    for (FileVersion fileVersion : versionList) {
                        DBFileVersion version = (DBFileVersion) fileVersion;
                        // 清除视图
                        if (version.fileIdViewList_is_initialized) {
                            List<FileView> viewList = getFileVersionByID(fileVersion.getVersionID()).getViews();
                            for (FileView fileView : viewList) {
                                fileViewCache.remove(fileView.getID());
                            }
                        }
                        fileVersionCache.remove(fileVersion.getVersionID());
                    }
                }
                fileCache.remove(fileId);
                filePathCache.remove(fileinfo.getPath());
            }
        }
    }

    public void removeFolder(String folderId) throws VFSFolderNotFoundException {
        if (this.getFolderCache().containsKey(folderId)) {
            Object obj = this.getFolderCache().get(folderId);
            if (obj == null) {
                return;
            }
            if (obj != null && obj instanceof String) {

                EIFolder folder = getFolderByID(folderId);
                if (folder != null) {
                    synchronized (folderId) {
                        this.getFolderCache().remove(folderId);
                        filePathCache.remove(folder.getPath());
                    }
                    if (folder.getParent() != null) {
                        synchronized (folder.getParent().getID().intern()) {
                            folder.getParent().getChildIdList().remove(folder.getID());
                        }

                    }
                }

            }

        }
    }


    public void reloadAll() {
        this.loadData();
    }

    public void removeFileView(String viewId) {
        if (fileViewCache.containsKey(viewId)) {
            synchronized (viewId) {
                fileViewCache.remove(viewId);
            }
        }
    }


    public EIFolder reloadPath(EIFolder pfolder, String path) throws VFSFolderNotFoundException {
        // log.info("start reloadPath= [" + path + "]");
        if (pfolder == null) {
            return null;
        }
        // ★ S1-c(2026-11-15)：**先刷新再扫描**。
        //   原实现"先 getChildrenList() 扫描 → 未命中才 reLoad"，而 reLoad 之后不再扫描
        //   ⇒ 当次必然 miss、要等下一次调用才命中，等于把父目录全量加载（BPM 6436 个子目录，
        //   物化数千个 DBFolder 的 N+1）翻倍。这里改为先刷一次再扫。
        //   同时 hasLoadFiles 由 true 改 false：解析路径只需要子目录清单，文件清单无意义，
        //   原实现每次还多查一次 VFS_FILE。
        folderManager.reLoad((DBFolder) pfolder, true, true, false);

        List<EIFolder> childList = pfolder.getChildrenList();

        for (int k = 0; k < childList.size(); k++) {

            EIFolder _folder = childList.get(k);

            if (_folder == null || _folder.getID().equals(_folder.getParentId())) {
                continue;
            }
            String _path = _folder.getPath();
            if (_path == null) {
                continue;
            }
            // ★ 修复(2026-08-29): 路径前缀规范化(去前导斜杠)。
            //   root 子目录补建的磁盘(process-inst/process-def)及其子孙目录 PATH 带前导斜杠
            //   (/process-inst/{pid}/), 而 getFolderByPath 规范化后的 path 无前导斜杠
            //   (process-inst/{pid}/) → 此处 _path.equals(path) 与 filePathCache key 全部失配,
            //   导致深层目录(activities/archive 等)永远解析不到 → mkDir 返回 null → DbVFSManager NPE。
            String normPath = _path;
            while (normPath.startsWith("/")) {
                normPath = normPath.substring(1);
            }
            filePathCache.put(normPath, _folder.getID());
            if (normPath.equals(path)) {
                return this.getFolderByID(_folder.getID());
            } else if (path.startsWith(normPath)) {
                EIFolder deeper = reloadPath((EIFolder) _folder, path);
                if (deeper != null) {
                    return deeper;
                }
            }
        }

        // 未命中即"确实不存在"（新目录），返回 null；原实现返回 pfolder 易被误当成目标目录
        return null;
    }

    public EIFolder mkDir(String path) throws VFSFolderNotFoundException, VFSException {
        EIFolder folder = mkDir(path, null);
        return folder;
    }

    class CreatFolderTask implements Callable<EIFolder> {

        private String path;
        private String name;
        private String personId;

        CreatFolderTask(String path, String name, String personId) {
            this.path = path;
            this.personId = personId;
            this.name = name;
        }

        public EIFolder call() throws Exception {
            EIFolder pfolder = getFolderByPath(path);
            EIFolder subfolder = null;

            if (pfolder != null) {
                subfolder = pfolder.createChildFolder(name, personId);
            }

            return subfolder;
        }

        ;


    }

    EIFolder createFolder(String path, String name, String personId) {
        path = CnToSpell.getFullSpell(path);

        path = StringUtility.replace(path, "\\\\", "/");
        path = StringUtility.replace(path, "//", "/");
        path = StringUtility.replace(path, "\\", "/");
        if (!path.endsWith("/")) {
            path = path + "/";
        }
        synchronized (path) {
            EIFolder folder = null;
            try {
                folder = this.getFolderByPath(path);
            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }
            if (folder != null) {
                ScheduledExecutorService service = getPathPoolservice(path, CreatFolderTask.class);

                try {
                    folder = service.submit(new CreatFolderTask(path, name, personId)).get();
                } catch (Exception e) {
                    e.printStackTrace();
                } finally {
                    service.shutdown();
                }

                if (folder != null) {
                    this.fireFolederEvent(folder.getPath(), FolderEventEnums.create, new HashMap<>());
                }


            }
            return folder;
        }
    }

    class MarkDirTask implements Callable<EIFolder> {

        private String path;

        private String personId;

        MarkDirTask(String path, String personId) {
            this.path = path;
            this.personId = personId;


        }

        public EIFolder call() throws Exception {

            log.info("start folder mark  [" + path + "]");
            String[] paths = StringUtility.split(path, "/");
            log.info(" paths=  [" + paths + "]");
            String subpath = paths[0];

            // ★ 修复(2026-08-29): 顶层磁盘不存在时自动创建(根因修复)。
            //   此前 MarkDirTask 假定首段磁盘已存在, 当 VFS 库表缺盘(如 process-def)时
            //   getFolderByPath 抛 "disk is not found" 导致整条创建链失败,
            //   Studio 流程定义 seed 导入全部失败 → SkillFlowEngine 0 注册 → 意图分发失败。
            //   修复: 创建前先探测首段磁盘, 缺失则以 root 子目录补建(类型 disk)。
            EIFolder diskFolder = null;
            try {
                diskFolder = getFolderByPath(subpath);
            } catch (VFSFolderNotFoundException e) {
                diskFolder = null;
            }
            if (diskFolder == null) {
                EIFolder rootFolder = getFolderByID(RootEunm.root.toString());
                if (rootFolder != null) {
                    diskFolder = rootFolder.createChildFolder(subpath, personId);
                    log.info("[VFSRoManager] 自动创建缺失磁盘: " + subpath);
                }
            }

            EIFolder subfolder = diskFolder;

            for (int k = 1; k < paths.length; k++) {
                String name = paths[k];
                subfolder = getFolderByPath(subpath + "/" + name);
                if (subfolder == null) {
                    EIFolder pfolder = getFolderByPath(subpath);
                    int f = 0;
                    // 如果出现多线程并发则进入等待流程，最长等待时间100ms
                    while (pfolder == null && f < 5) {
                        try {
                            Thread.sleep(50);
                        } catch (InterruptedException e) {
                            e.printStackTrace();
                        }
                        f++;
                        pfolder = getFolderByPath(subpath);
                    }

                    subfolder = createFolder(subpath, name, personId);

                }
                subpath = subpath + "/" + name;

            }


            EIFolder folder = subfolder;

            log.info(" folder=  [" + folder + "]");
            if (folder == null) {
                int index = 0;
                // 如果出现多线程并发则进入等待流程，最长等待时间100ms
                while (folder == null && index < 20) {
                    try {
                        Thread.sleep(50);
                    } catch (InterruptedException e) {
                        e.printStackTrace();
                    }
                    index++;
                    folder = getFolderByPath(path);
                }

            }

            return folder;

        }
    }

    public EIFolder mkDir(String path, String personId) throws VFSException {
        path = CnToSpell.getFullSpell(path);
        path = StringUtility.replace(path, "\\\\", "/");
        path = StringUtility.replace(path, "//", "/");
        path = StringUtility.replace(path, "\\", "/");
        if (!path.endsWith("/")) {
            path = path + "/";
        }

        EIFolder folder = null;
        try {
            folder = this.getFolderByPath(path);
        } catch (VFSFolderNotFoundException e) {
            // ★ 修复(2026-08-29): 顶层磁盘缺失("disk is not found")时不再中断,
            //   继续走 MarkDirTask 创建分支(内部会自动补建缺失磁盘)。
            //   其他 VFSFolderNotFoundException(path为空/root系统目录)仍向上抛出。
            if (e.getMessage() == null || !e.getMessage().contains("disk is not found")) {
                throw new VFSException(e);
            }
        }

        if (folder == null) {
            // ★ 修复(2026-08-29): 路径锁使用 intern, 保证同一路径的 mkDir 全局串行。
            //   此前 synchronized(path) 锁的是调用方传入的 String 对象(每次 new), 并发线程
            //   各持不同锁对象 → 同一目录(如 process-inst/{pid}/archive)被多线程并发创建
            //   → CreateFolder 竞态/失败 → mkDir 返回 null → DbVFSManager NPE → 子流程 VFS 写入失败。
            synchronized (path.intern()) {
                ScheduledExecutorService service = getPathPoolservice(path, MarkDirTask.class);
                try {
                    folder = service.submit(new MarkDirTask(path, personId)).get();
                } catch (Exception e) {
                    log.error("[VFSRoManager] mkDir MarkDirTask 失败: path=" + path, e);
                } finally {
                    service.shutdown();
                }
            }

        }

        return folder;

    }

    public EIFolder getFolderByPath(String path) throws VFSFolderNotFoundException {
        if (path == null || path.trim().isEmpty()) {
            throw new VFSFolderNotFoundException("path is null or empty!");
        }
        path = CnToSpell.getFullSpell(path);
        path = StringUtility.replace(path, "\\\\", "/");
        path = StringUtility.replace(path, "//", "/");
        path = StringUtility.replace(path, "\\", "/");

        while (path.startsWith("/")) {
            path = path.substring(1);
        }
        if (path.equals(RootEunm.root.toString()) || path.equals(RootEunm.root.toString() + "/")) {
            throw new VFSFolderNotFoundException("root is system folder!");
        }

        //兼容绝对 路径 访问
        if (path.startsWith(RootEunm.root.toString())) {
            path = path.substring(RootEunm.root.toString().length() + 1, path.length());
        }

        if (!path.endsWith("/")) {
            path = path + "/";
        }
        if (path.startsWith("/")) {
            path = path.substring(1, path.length());
        }


        String diskName = null;
        List<EIFolder> disks = getAllDiskFolder();
        for (EIFolder folder : disks) {
            String folderPath = folder.getPath();
            String folderName = folder.getName();
            // ★ 修复(2026-08-29): 归一化磁盘路径前缀, 兼容 root 子目录补建的磁盘 PATH 带前导斜杠
            //   (如 /process-inst/)。此前 getFolderByPath 规范化后 path 为 process-inst/... (无前导斜杠),
            //   与 folderPath=/process-inst/ 前缀匹配失败 → diskName=null → "disk is not found" → 子流程 VFS 写入失败。
            String normPath = folderPath;
            if (normPath != null) {
                while (normPath.startsWith("/")) {
                    normPath = normPath.substring(1);
                }
            }
            if (path.equals(folderPath) || path.equals(normPath) || path.equals(folderName)
                    || (folderName != null && path.equals(folderName + "/"))) {
                return this.getFolderByDiskName(folderName);
            }
            if (normPath != null && path.startsWith(normPath)) {
                diskName = folderName;
            }
        }


        if (diskName == null) {
            throw new VFSFolderNotFoundException("disk is not found! PATH:[" + path + "]");
        }


        EIFolder folder = null;
        if (filePathCache.get(path) != null) {
            String folderId = filePathCache.get(path);
            folder = this.getFolderByID(folderId);
            if (folder == null) {
                EIFolder pfolder = getParentPath(path);
                folder = reloadPath(pfolder, path);
            }

        } else {
            // ★ S1-a(2026-11-15)：**按完整路径直查**（idx_vfs_folder_path），取代
            //   "取父目录 → getChildrenList() → 线性扫描"。后者在父目录为 form/myspace/BPM/
            //   时每次要把 6436 个子目录物化成 DBFolder（N+1），单次 7~19s，
            //   且全部压在 newProcess → flow_start 主链上（线程栈实证）。
            folder = exactFolderByPath(path);

            if (folder == null) {
                // ★ S1-b：父目录 + 名称点查（idx_vfs_folder_parent），确认目标是否已存在
                String parentPath = parentPathOf(path);
                EIFolder parent = parentPath == null ? null : exactFolderByPath(parentPath);
                if (parent != null) {
                    // 父目录存在而子目录不存在 ⇒ 这就是"新建目录"，直接返回 null；
                    // 不再降级到父目录 children 全量扫描（mkDir 会据此创建）。
                    return childFolderByName(parent.getID(), nameOf(path));
                }
            }

            // 兜底：仅当路径格式漂移（历史带前导斜杠 / 拼写转换不一致）导致直查落空时，
            // 才走旧的"父目录刷新 + 扫描"路径。
            if (folder == null) {
                EIFolder pfolder = getParentPath(path);
                folder = reloadPath(pfolder, path);
            }
        }

        String folderId = filePathCache.get(path);
        if (folderId != null) {
            folder = this.getFolderByID(folderId);
            if (folder != null && !folder.getPath().equals(path)) {
                // ★ 修复(2026-08-29): 缓存 key 归一为无前导斜杠路径(与 getFolderByPath 规范化一致),
                //   避免 root 补建磁盘(/process-inst/...)的带前导斜杠 PATH 导致缓存写回后再次失配。
                String folderNormPath = folder.getPath();
                while (folderNormPath.startsWith("/")) {
                    folderNormPath = folderNormPath.substring(1);
                }
                if (!folderNormPath.equals(path)) {
                    filePathCache.remove(path);
                    filePathCache.put(folderNormPath, folder.getID());
                    return null;
                }
            }

        } else {
            folder = null;
        }
        if (folder != null && !folder.getPath().equals(path)) {
            // ★ 2026-10-04：补分隔符与标签。原为 log.info("path=" + folder + "getPath=" + folder.getPath())
            //   ⇒ 拼出无法解析的畸形行「path=202610getPath=/audit/...」（audit 曾据此误判为路径格式缺陷）。
            log.info("[VFSRoManager] path 不一致: 请求 path=" + path + ", 实际 path=" + folder.getPath());
        }


        return folder;
    }

    /**
     * ★ S1-a(2026-11-15)：按完整路径直查（走 idx_vfs_folder_path），失败/不存在返回 null。
     * 不抛异常：直查只是加速路径，任何异常都应降级到原有兜底逻辑。
     */
    private EIFolder exactFolderByPath(String path) {
        if (!(folderManager instanceof DBFolderManager)) {
            return null;
        }
        try {
            return ((DBFolderManager) folderManager).getFolderByPathExact(path);
        } catch (Exception e) {
            log.warn("[VFSRoManager] 路径直查失败(降级旧路径): path=" + path + ", err=" + e.getMessage());
            return null;
        }
    }

    /** ★ S1-b(2026-11-15)：父目录 + 名称点查，失败/不存在返回 null。 */
    private EIFolder childFolderByName(String parentId, String name) {
        if (name == null || name.isEmpty() || !(folderManager instanceof DBFolderManager)) {
            return null;
        }
        try {
            return ((DBFolderManager) folderManager).getChildByName(parentId, name);
        } catch (Exception e) {
            log.warn("[VFSRoManager] 子目录点查失败: parentId=" + parentId + ", name=" + name
                    + ", err=" + e.getMessage());
            return null;
        }
    }

    /** "a/b/c/" → "a/b/"；已是顶层盘（"form/"）时返回 null。 */
    private String parentPathOf(String path) {
        if (path == null || path.length() < 2) {
            return null;
        }
        String p = path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
        int idx = p.lastIndexOf('/');
        if (idx <= 0) {
            return null;
        }
        return p.substring(0, idx + 1);
    }

    /** "a/b/c/" → "c"。 */
    private String nameOf(String path) {
        if (path == null || path.length() < 2) {
            return null;
        }
        String p = path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
        int idx = p.lastIndexOf('/');
        if (idx < 0 || idx == p.length() - 1) {
            return p;
        }
        return p.substring(idx + 1);
    }

    private EIFolder getParentPath(String path) throws VFSFolderNotFoundException {
        path = StringUtility.replace(path, "\\", "/");
        // 过滤绝对地址
        if (path.startsWith("/")) {
            path = path.substring(1, path.length());
        }

        String folderId = (String) filePathCache.get(path);
        if (folderId != null && this.getFolderByID(folderId) != null) {
            return (EIFolder) this.getFolderByID(folderId);
        } else {

            if (path.endsWith("/")) {
                path = path.substring(0, path.length() - 1);
            }
            if (path.indexOf("/") > -1) {
                path = path.substring(0, path.lastIndexOf("/"));
            } else {
                // 跟目录直接加载id
                return (EIFolder) this.getFolderByDiskName(path);
            }

            return getParentPath(path + "/");
        }
    }

    public EIFileInfo getFileInfoByPath(String path) throws VFSFolderNotFoundException {
        path = CnToSpell.getFullSpell(path);
        path = StringUtility.replace(path, "\\\\", "/");
        path = StringUtility.replace(path, "//", "/");
        path = StringUtility.replace(path, "\\", "/");
        if (path.startsWith("/")) {
            path = path.substring(1, path.length());
        }

        if (path.indexOf(VFSConstants.URLVERSION) > -1) {
            path = path.split(VFSConstants.URLVERSION)[0];
        }


        String fileInfoId = (String) filePathCache.get(path);

        EIFileInfo fileInfo = null;
        if (fileInfoId == null) {
            String folderPath = path.substring(0, path.lastIndexOf("/"));

            DBFolder parentFolder = (DBFolder) this.getFolderByPath(folderPath);
            if (parentFolder == null) {
                throw new VFSFolderNotFoundException(folderPath + " not found!");
            }
            String fileName = path.substring(path.lastIndexOf("/") + 1, path.length());
            List<EIFileInfo> fileInfos = parentFolder.getFileList();
            for (EIFileInfo child : fileInfos) {
                if (fileName.equals(child.getName())) {
                    return child;
                }

            }
        } else {
            fileInfo = this.getFileInfoByID(fileInfoId);
        }

        if (fileInfo == null) {
            filePathCache.remove(path);

        } else if (fileInfo.getPath() == null || !fileInfo.getPath().equals(path)) {
            filePathCache.remove(path);
            filePathCache.put(fileInfo.getPath(), fileInfo.getID());
            fileInfo = null;
        }

        return fileInfo;
    }

    public Cache<String, EIFileInfo> getFileCache() {
        return fileCache;
    }

    public void setFileCache(Cache<String, EIFileInfo> fileCache) {
        this.fileCache = fileCache;
    }

    public Cache<String, EIFolder> getFolderCache() {
        return folderCache;
    }

    public void setFolderCache(Cache<String, EIFolder> folderCache) {
        this.folderCache = folderCache;
    }

    public Cache<String, FileCopy> getFileCopyCache() {
        return fileCopyCache;
    }

    public void setFileCopyCache(Cache fileCopyCache) {
        this.fileCopyCache = fileCopyCache;
    }

    public Cache<String, FileLink> getFileLinkCache() {
        return fileLinkCache;
    }

    public void setFileLinkCache(Cache fileLinkCache) {
        this.fileLinkCache = fileLinkCache;
    }

    public Cache<String, FileVersion> getFileVersionCache() {
        return fileVersionCache;
    }

    public void setFileVersionCache(Cache fileVersionCache) {
        this.fileVersionCache = fileVersionCache;
    }

    public Cache<String, FileView> getFileViewCache() {
        return fileViewCache;
    }

    public void setFileViewCache(Cache fileViewCache) {
        this.fileViewCache = fileViewCache;
    }

    public Cache getFilePathCache() {
        return filePathCache;
    }

    public void setFilePathCache(Cache filePathCache) {
        this.filePathCache = filePathCache;
    }

    public boolean isCacheEnabled() {
        return cacheEnabled;
    }

    public boolean isInitialized() {
        return initialized;
    }

    public boolean isCacheLoad() {
        return cacheLoad;
    }

    public void setCacheEnabled(boolean cacheEnabled) {
        this.cacheEnabled = cacheEnabled;
    }


    public FileObject getFileObjectByHash(String hash) {
        if (hash == null) {
            return null;
        }
        synchronized (hash.intern()) {
            FileObject fileObject = ctFileObjectCache.get(hash);
            if (fileObject == null) {
                fileObject = CtVfsFactory.getCtVfsService().getFileObjectByHash(hash);
                ;
            }

            return fileObject;
        }
    }


    public List<FileVersion> getVersionByHash(String hashCode) {
        FileObject fileObject = this.getFileObjectByHash(hashCode);
        List<FileVersion> versionList = this.fileVersonManager.getVersionByObjectId(fileObject.getID());
        return versionList;
    }

    public void updateFolderInfo(EIFolder folder) throws VFSException {
        folderManager.commit(folder);
    }

    public void commitFolder(EIFolder folder) throws VFSException {
        // synchronized (folder.getID()) {
        List<EIFolder> folderList = folder.getChildrenRecursivelyList();
        List<EIFileInfo> fileList = folder.getFileListRecursively();

        for (int k = 0; k < folderList.size(); k++) {
            EIFolder cfolder = (EIFolder) folderList.get(k);
            if (cfolder != null && cfolder.isModified()) {
                this.getFilePathCache().remove(cfolder.getPath());
                this.getFolderCache().remove(cfolder.getID());
                cfolder.setUpdateTime(System.currentTimeMillis());
                folderManager.commit((DBFolder) cfolder);
                cfolder.setModified(false);
            }

        }
        for (int k = 0; k < fileList.size(); k++) {
            EIFileInfo fileInfo = (EIFileInfo) fileList.get(k);
            if (fileInfo != null && fileInfo.isModified()) {
                fileInfo.setUpdateTime(System.currentTimeMillis());
                fileInfoManager.commit(fileInfo, true);
                fileInfo.setModified(false);
            }
        }
        folderManager.commit((DBFolder) folder);
        // }

    }

    public DBFileVersion createFileVersion(EIFileInfo info) {
        DBFileVersion fileVersion = fileVersonManager.createFileVersion(info);
        return fileVersion;
    }


    public EIFolder createFolder(EIFolder pfolder, String name, String descrition, String personId) throws VFSFolderNotFoundException {
        EIFolder folder = null;

        // ★ S1-d(2026-11-15)：同名判重改为"父目录 + 名称点查"。
        //   原 pfolder.getChildNameList() 会先物化父目录全部子节点（form/myspace/BPM 6436 个，N+1），
        //   单次 mkDir 就是秒级；点查走 idx_vfs_folder_parent，为 O(1)。
        if (pfolder != null) {
            folder = childFolderByName(pfolder.getID(), name);
        }

        if (folder == null) {
            folder = folderManager.createFolder((DBFolder) pfolder, name, descrition, personId);

        }

        return folder;
    }

    public FileObject createFileObject() {
        return CtVfsFactory.getCtVfsService().createFileObject();

    }

    public FileView createFileView(FileVersion fileVersion) {
        DBFileView view = this.fileViewManager.createView(fileVersion.getVersionID(), null);
        return view;
    }

    public FileView createFileView(FileVersion fileVersion, String objectId, Integer fileIndex) {
        DBFileView view = this.fileViewManager.createView(fileVersion.getVersionID(), fileIndex);
        view.setFileObjectId(fileVersion.getFileObject().getID());
        view.setFileIndex(fileIndex);
        view.setFileObjectId(objectId);
        ((DBFileVersion) fileVersion).addFileView(view.getID());
        fileViewManager.save((DBFileView) view);
        this.getFileViewCache().put(view.getID(), view);
        return view;
    }

    public void deleteFolderIds(String... folderIds) throws VFSFolderNotFoundException, VFSException {
        folderManager.deleteFolderIds(folderIds);
    }

    public void deleteFileIds(String... fileIds) throws VFSException {
        this.fileInfoManager.deleteFileIds(fileIds);

    }

    private String getUUID() {
        return UUID.randomUUID().toString();
    }

    private String preparePlaceHolders(String... ids) {
        StringBuilder builder = new StringBuilder();
        builder.append("(");
        for (int i = 0; i < ids.length; i++) {
            if (i < ids.length - 1) {
                builder.append("'").append(ids[i]).append("'").append(",");
            } else {
                builder.append("'").append(ids[i]).append("'");
            }
        }
        builder.append(")");
        return builder.toString();
    }

    public FileCopy createFileCopy(FileVersion fileVersion) {
        FileCopy fileCopy = new DBFileCopy();
        String uid = UUID.randomUUID().toString();
        fileCopy.setID(uid);
        fileCopy.setVersionId(fileVersion.getVersionID());
        fileCopy.setFileId(fileVersion.getFileId());
        EIFileInfo fileInfo = this.getFileInfoByID(fileVersion.getFileId());

        fileCopy.setFolderId(fileInfo.getFolderId());
        this.getFileCopyCache().put(fileCopy.getID(), fileCopy);
        return fileCopy;
    }

    public FileLink createFileLink(EIFileInfo file) {
        DBFileLink fileLink = fileLinkManager.createLink();
        fileLink.setFileId(file.getID());
        fileLink.setPersonId(file.getPersonId());
        fileLink.setID(getUUID());
        fileLink.setCreateTime(System.currentTimeMillis());

        fileLinkManager.save(fileLink);

        this.getFileLinkCache().put(fileLink.getID(), fileLink);
        return fileLink;
    }

    public void deleteFileObject(String ID) {

        CtVfsFactory.getCtVfsService().deleteFileObject(ID);

    }

    public void updateFileObject(FileObject fileObject) {
        CtVfsFactory.getCtVfsService().updateFileObject(fileObject);
    }

    public void deleteFileVersion(String ID) {

        this.fileVersonManager.delete(ID);

    }

    public FileVersion updateVersion(FileVersion fileVersion) {
        fileVersonManager.save((DBFileVersion) fileVersion);
        try {
            fileVersonManager.commit((DBFileVersion) fileVersion);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        return fileVersion;
    }

    public FileVersion creatFileVersion(EIFileInfo eiFileInfo) {
        return this.fileVersonManager.createFileVersion(eiFileInfo);
    }

    public void deleteFileView(String ID) {
        try {
            this.fileViewManager.delete(ID);
        } catch (VFSException e) {
            e.printStackTrace();
        }

    }

    public FileView updateView(FileView fileView) {
        fileViewManager.save((DBFileView) fileView);
        try {
            fileViewManager.commit((DBFileView) fileView);
        } catch (VFSException e) {
            e.printStackTrace();
        }
        return fileView;
    }

    public List<EIFileInfo> getPersonDeletedFile(String userId) throws VFSException, VFSFileNotFoundException {

        return this.fileInfoManager.getPersonDeletedFile(userId);
    }

    public List<EIFolder> getPersonDeletedFolder(String userId) throws VFSException {
        return this.folderManager.getPersonDeletedFolder(userId);
    }

    public boolean updateFileLink(FileLink link) {
        this.fileLinkManager.delete(link.getID());
        this.fileLinkManager.save((DBFileLink) link);
        this.getFileLinkCache().put(link.getID(), link);
        return true;
    }

    public void reloadCache() {
        // TODO Auto-generated method stub

    }


    public List<String> getTopFolderIds() {
        return topFolderIds;
    }

    private void fireFileEvent(String path, FileEventEnums eventID, Map eventContext) {
        FileEvent event = new FileEvent(path, eventID, VFSConstants.CONFIG_KEY);
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void fireFileVersionEvent(FileVersion version, FileVersionEventEnums eventID, Map eventContext) {
        FileVersionEvent event = new FileVersionEvent(version.getPath(), eventID, VFSConstants.CONFIG_KEY);
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void fireFolederEvent(String folderPath, FolderEventEnums eventID, Map eventContext) {

        FolderEvent event = new FolderEvent(folderPath, eventID, VFSConstants.CONFIG_KEY);
        event.setContextMap(eventContext);
        try {
            VFSEventControl.getInstance().dispatchEvent(event);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }
}
