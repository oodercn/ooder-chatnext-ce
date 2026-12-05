package net.ooder.vfs.manager.inner;

import net.ooder.common.FolderState;
import net.ooder.common.FolderType;
import net.ooder.common.cache.CacheSizes;
import net.ooder.common.cache.Cacheable;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.common.util.CnToSpell;
import net.ooder.common.ConfigCode;
import net.ooder.vfs.VFSException;
import net.ooder.vfs.VFSFolderNotFoundException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.manager.FolderManager;
import net.ooder.vfs.manager.dbimpl.DBFolderManager;

import java.io.Serializable;
import java.util.*;

public class DBFolder implements EIFolder, Cacheable, Serializable, Comparable<EIFolder> {
    private static final Log logger = LogFactory.getLog(ConfigCode.vfs.getType(), DBFolder.class);

    private static final long serialVersionUID = 1L;

    private String ID;

    private String name;

    private String sysid;

    private String path = "";

    private int hit;

    private String parentId;

    private String personId;

    private FolderType folderType = FolderType.folder;

    private long size;

    private int orderNum;

    private int recycle;

    private FolderState state = FolderState.tested;

    private String description;

    private long createTime;

    public boolean initialized = false;

    public int index;

    public long updateTime;

    public String activityInstId;

    public String activityInstHistoryId;


    // 文件
    private Set<String> fileIdList;

    private boolean fileIdList_is_initialized;

    // 子文件夹

    private Set<String> childNameList;

    private Set<String> childIdList;

    private boolean childIdList_is_initialized;

    boolean extProperty_is_initialized;

    boolean isModified = false;

    private FolderManager folderManager;

    public DBFolder() {
        this.ID = this.getUUID();
        this.folderManager = DBFolderManager.getInstance();
        isModified = false;
    }

    public void addFileInfo(String fileId) {
        prepareFiles();
        if (fileIdList == null) {
            fileIdList = new LinkedHashSet<>();
        }
        if (!fileIdList.contains(fileId)) {
            fileIdList.add(fileId);
        }
    }

    public void removeFileInfo(String fileId) {
        prepareFiles();
        if (fileIdList != null && fileIdList.contains(fileId)) {
            fileIdList.remove(fileId);
        }
    }

    public void addChildrenID(String fId) {
        this.prepareChildren();
        if (childIdList == null) {
            childIdList = new LinkedHashSet<>();
        }
        // ★ 修复(2026-08-29): childIdList 并发访问同步, 防止多线程 mkDir 同一目录树时
        //   getChildrenList/getChildIdList 的 addAll 遍历触发 ConcurrentModificationException
        //   (实测 process-inst/{pid}/activities 下多活动并发创建目录时高频触发)。
        synchronized (childIdList) {
            if (!childIdList.contains(fId)) {
                childIdList.add(fId);
            }
        }
    }

    /**
     * ★ S1-d(2026-11-15)：**不触发父目录全量加载**地登记一个已知子目录 id。
     *
     * <p>原 {@link #addChildrenID} / {@link #addChildren} 第一行就是 {@code prepareChildren()}，
     * 新建目录时会把父目录（{@code form/myspace/BPM/} 有 6436 个子目录）全部物化成 DBFolder
     * （N+1），单次 mkDir 即 7~19s。而"新增一个子目录"根本不需要先知道全部兄弟目录。</p>
     *
     * <p>语义不变：不把 {@code childIdList_is_initialized} 置 true，
     * 后续真正调用 {@code getChildrenList()} 时仍会从库全量加载（届时新 id 已在库里）。</p>
     */
    public void addChildrenIDQuietly(String fId) {
        if (fId == null || fId.isEmpty()) {
            return;
        }
        if (childIdList == null) {
            synchronized (this) {
                if (childIdList == null) {
                    childIdList = new LinkedHashSet<String>();
                }
            }
        }
        synchronized (childIdList) {
            childIdList.add(fId);
        }
    }

    synchronized void addChildName(String name) {
        this.prepareChildren();
        if (!this.getChildNameList().contains(name)) {
            this.getChildNameList().add(name);
        }
    }

    public synchronized void addChildren(EIFolder eiFloder) {
        if (eiFloder != null) {
            addChildrenID(eiFloder.getID());
            addChildName(eiFloder.getName());
        }
    }

    public String getName() {
        return name;
    }

    public void setName(String _name) {

        if ((_name != null && this.name == null) || (_name != null && !_name.equals(this.name))) {
            isModified = true;
        }

        this.name = _name;

    }

    public String getPath() {
        if (this.path == null || this.path.equals("")) {

            if (this.getFolderType().equals(FolderType.disk)) {
                return this.name + "/" + path;
            } else if (this.getParent() != null) {
                path = this.getParent().getPath();

            }
            String folderName = this.getName();
            if (folderName == null) {
                folderName = this.getID();
            }

            if (path.endsWith("/")) {
                path = path + folderName;
            } else {
                path = path + "/" + folderName;
            }
            this.path = path + "/";
        }

        path = CnToSpell.getFullSpell(path);
        return path;

    }

    public void setPath(String path) {
        this.path = path;
    }

    public int getHit() {
        return hit;
    }

    public void setHit(int _hit) {
        if (_hit != hit) {
            isModified = true;
        }
        this.hit = _hit;
    }

    public List<EIFolder> getChildrenList() {
        prepareChildren();

        if (childIdList == null) {
            return new ArrayList<EIFolder>();
        }
        // 并发操作时复制数据，避免锁
        List<String> childIds = new ArrayList();
        synchronized (childIdList) {
            childIds.addAll(childIdList);
        }
        List<EIFolder> childList = new ArrayList<EIFolder>();

        for (String childId : childIds) {
            try {
                if (childId != null) {
                    EIFolder folder = VFSRoManager.getInstance().getFolderByID(childId);
                    if (folder != null && !childId.equals(this.getID())) {
                        childList.add(folder);
                    }

                }

            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }
        }
        return childList;
    }

    private void prepareChildren() {
        if (!childIdList_is_initialized) {
            // folderManager.reLoad(this,true,true,false);
            try {
                folderManager.loadChildren(this);
            } catch (VFSException e) {
                // TODO Auto-generated catch block
                e.printStackTrace();
            }

        }
    }

    public List<EIFileInfo> getFileList() {
        prepareFiles();
        if (fileIdList == null) {
            return new ArrayList<EIFileInfo>();
        }
        List<EIFileInfo> fileList = new ArrayList<EIFileInfo>();
        // 避免锁死
        List<String> fileIds = new ArrayList<String>();
        fileIds.addAll(getFileIdList());

        for (int i = 0, n = fileIds.size(); i < n; i++) {
            if (fileIds.get(i) != null) {
                EIFileInfo fileInfo = VFSRoManager.getInstance().getFileInfoByID(fileIds.get(i));

                if (fileInfo != null) {
                    fileList.add(fileInfo);
                }
            }

        }
        return fileList;
    }

    public Set<String> getFileIdList() {
        prepareFiles();
        if (fileIdList == null) {
            fileIdList = new LinkedHashSet<String>();
        }
        return fileIdList;
    }

    private void prepareFiles() {
        //synchronized (this.ID.intern()) {

        try {
            if (!fileIdList_is_initialized) {
                folderManager.loadFiles(this);
            }
        } catch (VFSException e) {
            // TODO Auto-generated catch block
            e.printStackTrace();
        }
        // if (!fileIdList_is_initialized) {
        // folderManager.reLoad(this,false,false,true);
        // }
        //}
    }

    public int compareTo(EIFolder o) {

        return 0;
    }

    public String getUuid() {
        return ID;
    }

    public String getParentId() {
        return parentId;
    }

    public void setParentId(String parentId) {

        this.parentId = parentId;
    }

    public int getCachedSize() {
        int size = 0;
        size += CacheSizes.sizeOfString(name);
        size += CacheSizes.sizeOfString(path);
        size += CacheSizes.sizeOfString(activityInstId);
        size += CacheSizes.sizeOfString(sysid);
        size += CacheSizes.sizeOfString(activityInstHistoryId);
        size += CacheSizes.sizeOfString(this.parentId);
        size += CacheSizes.sizeOfString(this.personId);
        size += CacheSizes.sizeOfString(this.description);
        size += CacheSizes.sizeOfString(this.ID);
        size += CacheSizes.sizeOfObject(this.index);
        size += CacheSizes.sizeOfObject(hit);
        size += CacheSizes.sizeOfObject(fileIdList);
        size += CacheSizes.sizeOfObject(childIdList);
        size += CacheSizes.sizeOfObject(childNameList);
        return size;
    }

    public String getID() {
        return ID;
    }

    public List<EIFolder> getChildrenRecursivelyList() {
        List<String> recursiveChildIdList = new ArrayList<String>();
        recursiveChildIdList = getChildIdsRecursivelyList(recursiveChildIdList, this);

        List<EIFolder> allChildList = new ArrayList<EIFolder>();

        for (int i = 0, n = recursiveChildIdList.size(); i < n; i++) {
            try {
                allChildList.add(VFSRoManager.getInstance().getFolderByID((String) recursiveChildIdList.get(i)));
            } catch (VFSFolderNotFoundException e) {
                // TODO Auto-generated catch block
                e.printStackTrace();
            }
        }
        return allChildList;
    }

    private List<String> getChildIdsRecursivelyList(List<String> recursiveChildIdList, EIFolder folder) {
        if (!folder.getChildIdList().isEmpty()) {
            List<EIFolder> folderList = folder.getChildrenList();
            for (int i = 0; i < folderList.size(); i++) {

                recursiveChildIdList.add(folderList.get(i).getID());
                // 递归子文件夹
                recursiveChildIdList = getChildIdsRecursivelyList(recursiveChildIdList, folderList.get(i));
            }
        }
        return recursiveChildIdList;
    }

    /**
     * ★ 修复 VFS API 500: parent 与 childrenList 双向引用导致序列化无限递归
     * (DBFolder["parent"] -> DBFolder["childrenList"] -> ... -> StackOverflowError)，
     * 表现为 GetFolderByPath / MkDir2 等接口返回 500 且响应体达 2MB。
     * 序列化时忽略父引用，仅输出 children 树形结构。
     * ★ 项目统一使用 fastjson2，不使用 Jackson 注解。
     */
    @com.alibaba.fastjson2.annotation.JSONField(serialize = false)
    public EIFolder getParent() {


        if (this.getFolderType().equals(FolderType.disk)) {
            return null;
        }
        try {
            return VFSRoManager.getInstance().getFolderByID(parentId);
        } catch (Exception ex) {
            return null;
        }
    }

    public List<EIFolder> getAllParent() {
        LinkedList<EIFolder> result = new LinkedList<EIFolder>();
        EIFolder parent = this.getParent();
        if (parent != null) {
            result.addLast(parent);
        }

        while (parent != null) {
            EIFolder p = parent.getParent();
            if (p == null) {
                break;
            }
            if (p != null) {
                result.addFirst(p);
                if (p.getID().equals(p.getParentId())) {
                    break;
                }
                parent = p;
            }
        }
        return result;
    }

    public Set<String> getFileIdListRecursively() {
        Set<String> fileSet = new LinkedHashSet<String>();
        Set<String> fileList = getFileIdList();
        for (String fileId : fileList) {
            fileSet.add(fileId);
        }
        List<EIFolder> folderList = getChildrenRecursivelyList();
        for (int i = 0; i < folderList.size(); i++) {
            EIFolder folder = folderList.get(i);
            if (folder == null) {
                continue;
            }
            Set<String> cfileIdList = folder.getFileIdList();
            for (String cfileId : cfileIdList) {
                fileSet.add(cfileId);
            }
        }
        return fileSet;
    }

    public Set<String> getChildIdList() {
        prepareChildren();

        if (childIdList == null) {
            childIdList = new LinkedHashSet<String>();
        }

        Set<String> childIds = new LinkedHashSet<>();
        synchronized (childIdList) {
            childIds.addAll(childIdList);
        }
        Map<String, String> nameMap = new HashMap<String, String>();
        for (String childId : childIds) {
            try {
                if (VFSRoManager.getInstance().getFolderByID(childId) != null) {
                    String name = null;
                    //过滤重复名称
                    name = VFSRoManager.getInstance().getFolderByID(childId).getName();
                    if (nameMap.containsKey(name)) {
                        nameMap.put(name, childId);
                    } else {
                        synchronized (childIdList) {
                            childIdList.remove(nameMap.get(name));
                        }
                        nameMap.put(name, childId);
                    }
                }
            } catch (VFSFolderNotFoundException e) {
                e.printStackTrace();
            }

        }

        return childIdList;
    }

    public List<EIFileInfo> getFileListRecursively() {
        Set<String> fileIds = getFileIdListRecursively();
        if (fileIds == null) {
            return new ArrayList<EIFileInfo>();
        }
        List<EIFileInfo> fileList = new ArrayList<EIFileInfo>();

        for (String fileId : fileIds) {

            fileList.add(VFSRoManager.getInstance().getFileInfoByID(fileId));

        }
        return fileList;
    }

    public String getPersonId() {
        return personId;
    }

    public FolderType getFolderType() {
        return folderType;
    }

    public void setFolderType(FolderType _folderType) {
        if ((_folderType != null && this.folderType == null) || (_folderType != null && !_folderType.equals(this.folderType))) {
            isModified = true;
        }
        this.folderType = _folderType;
    }

    public void setPersonId(String _personId) {
        if ((_personId != null && this.personId == null) || (_personId != null && !_personId.equals(this.personId))) {
            isModified = true;
        }
        this.personId = _personId;
    }

    public String getActivityInstId() {
        return activityInstId;
    }

    public void setActivityInstId(String _activityInstId) {

        if ((_activityInstId != null && this.activityInstId == null) || (_activityInstId != null && !_activityInstId.equals(this.activityInstId))) {
            isModified = true;
        }
        this.activityInstId = _activityInstId;
    }

    public String getActivityInstHistoryId() {
        return activityInstHistoryId;
    }

    public void setActivityInstHistoryId(String _activityInstHistoryId) {

        if ((_activityInstHistoryId != null && this.activityInstHistoryId == null)
                || (_activityInstHistoryId != null && !_activityInstHistoryId.equals(this.activityInstHistoryId))) {
            isModified = true;
        }
        this.activityInstHistoryId = _activityInstHistoryId;
    }

    public String getSysid() {
        String topPath = this.getPath();
        topPath = topPath.substring(0, topPath.indexOf("/"));
        return topPath;

    }

    public void setSysid(String _sysid) {
        if ((_sysid != null && this.sysid == null) || (_sysid != null && !_sysid.equals(this.sysid))) {
            isModified = true;
        }
        this.sysid = _sysid;
    }


    public void setID(String uid) {
        this.ID = uid;
    }

    public long getFolderSize() {
        return size;
    }

    public void setFolderSize(long size) {

        this.size = size;
    }

    public int getOrderNum() {
        isModified = true;
        return orderNum;
    }

    public void setOrderNum(int orderNum) {
        isModified = true;
        this.orderNum = orderNum;
    }

    public void setRecycle(int recycle) {
        isModified = true;
        this.recycle = recycle;
    }

    public int getRecycle() {
        return recycle;
    }

    public void setState(FolderState state) {
        isModified = true;
        this.state = state;
    }

    public FolderState getState() {
        return state;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String _descrition) {

        if ((_descrition != null && this.description == null) || (_descrition != null && !_descrition.equals(this.description))) {
            isModified = true;
        }

        this.description = _descrition;
    }

    public long getCreateTime() {
        if (createTime == 0L) {
            createTime = System.currentTimeMillis();
        }
        return createTime;
    }

    public void setCreateTime(long createTime) {
        this.createTime = createTime;
    }

    public boolean isInitialized() {
        return initialized;
    }

    public void setInitialized(boolean initialized) {
        this.initialized = initialized;
        this.setModified(false);
    }


    public EIFileInfo createFile(String name, String descrition, String createPersonId) {
        EIFileInfo fileInfo = fileInfo = VFSRoManager.getInstance().createFile(this, name, descrition, createPersonId);

        return fileInfo;
    }

    @Override
    public EIFolder createChildFolder(String name, String descrition, String createPersonId) throws VFSFolderNotFoundException {
        if (createPersonId == null) {
            createPersonId = this.getPersonId();
        }

        EIFolder folder = VFSRoManager.getInstance().createFolder(this, name, descrition, createPersonId);


        return folder;
    }


    public EIFileInfo createFile(String name, String createPersonId) {
        return createFile(name, name, createPersonId);
    }

    public EIFolder createChildFolder(String name, String createPersonId) throws VFSFolderNotFoundException {
        return createChildFolder(name, name, createPersonId);
    }

    public void setIndex(int index) {

        this.index = index;
    }

    public int getIndex() {
        return index;
    }

    public void setUpdateTime(long _updateTime) {

        if (this.updateTime != _updateTime) {
            isModified = true;
        }

        isModified = true;
        this.updateTime = _updateTime;
    }

    public long getUpdateTime() {
        return updateTime;
    }

    public boolean equals(Object object) {
        if (this == object) {
            return true;
        }

        if (object != null && object instanceof EIFileInfo) {
            EIFileInfo _folder = (EIFileInfo) object;
            if (ID.equals(_folder.getID())) {
                return true;
            }
            if (name != null && name.equals(_folder.getName())) {
                return this.getPath().equals(_folder.getPath());
            }
            return false;
        } else {
            return false;
        }
    }

    public boolean isModified() {
        return isModified;
    }

    public void setModified(boolean isModified) {
        this.isModified = isModified;
    }

    public Set<String> getChildNameList() {
        if (childNameList == null) {
            childNameList = new LinkedHashSet<>();
            List<EIFolder> childs = this.getChildrenList();
            for (EIFolder eiFolder : childs) {
                if (!childNameList.contains(eiFolder.getName())) {
                    childNameList.add(eiFolder.getName());
                }

            }
        }

        return childNameList;
    }

    public void setChildNameList(Set<String> childNameList) {

        this.childNameList = childNameList;
    }

    public boolean isChildIdList_is_initialized() {
        return childIdList_is_initialized;
    }

    public void setChildIdList_is_initialized(boolean childIdList_is_initialized) {
        this.childIdList_is_initialized = childIdList_is_initialized;
    }

    public boolean isFileIdList_is_initialized() {
        return fileIdList_is_initialized;
    }

    public void setFileIdList_is_initialized(boolean fileIdList_is_initialized) {
        this.fileIdList_is_initialized = fileIdList_is_initialized;
    }

    private String getUUID() {
        return UUID.randomUUID().toString();
    }

    public void setFileIdList(Set<String> fileIdList) {
        this.fileIdList = fileIdList;
    }

    public void setChildIdList(Set<String> childIdList) {
        this.childIdList = childIdList;
    }

    public DBFolder copy(EIFolder folder) {
        isModified = true;
        this.setName(folder.getName());
        this.setParentId(folder.getParentId());
        this.setDescription(folder.getDescription());

        return this;
    }

    public void addFileInfo(EIFileInfo fileInfo) {
        prepareFiles();
        fileInfo.setFolderId(this.ID);
        this.addFileInfo(fileInfo.getID());

    }

    @Override
    public String toString() {
        return this.getName();
    }

}
