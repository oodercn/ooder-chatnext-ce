package net.ooder.vfs.store.manager.index;

import com.alibaba.fastjson2.annotation.JSONField;
import net.ooder.annotation.JLuceneIndex;
import net.ooder.common.JDSException;
import net.ooder.common.md5.MD5InputStream;
import net.ooder.index.config.type.*;
import net.ooder.vfs.store.spi.VfsStorageHolder;
import net.ooder.org.conf.OrgConstants;
import net.ooder.common.ConfigCode;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.adapter.FileAdapter;
import org.apache.lucene.document.Field.Store;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@JDocumentType(name = "FileObjectIndex", vfsJson = @VFSJsonType(vfsPath = "vfs/json/"), fsDirectory = @FSDirectoryType(id = "fsStoreIndex"), indexWriter = @JIndexWriterType(id = "iwStoreIndex"))
public class FileObjectIndex implements JLuceneIndex, FileObject {

    @JFieldType(store = Store.YES)
    Long eventtime;
    @JFieldType(store = Store.NO)
    String userId;
    String uuid;

    @JFieldType(store = Store.YES)
    private String ID;
    @JFieldType(store = Store.YES)
    private String hash;
    @JFieldType(store = Store.YES)
    private String name;

    @JFieldType(store = Store.YES)
    private long length;
    @JFieldType(store = Store.YES)
    private String adapter;
    @JFieldType(store = Store.YES)
    private String rootPath;
    @JFieldType(store = Store.NO)
    private String path;
    @JFieldType(store = Store.NO)
    private long createTime;

    private ConfigCode subSystemId = OrgConstants.VFSCONFIG_KEY;

    public String getID() {
        return ID;
    }

    public void setID(String ID) {
        this.ID = ID;
    }

    public String getHash() {
        return hash;
    }

    public void setHash(String hash) {
        this.hash = hash;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }


    @Override
    public void setLength(Long length) {

    }

    public void setLength(long length) {
        this.length = length;
    }

    public String getAdapter() {
        return adapter;
    }

    public void setAdapter(String adapter) {
        this.adapter = adapter;
    }

    @Override
    public Long getLength() {
        return this.length;
    }

    public String getRootPath() {
        return rootPath;
    }

    public void setRootPath(String rootPath) {
        this.rootPath = rootPath;
    }


    @Override
    public void setCreateTime(Long createTime) {

        this.createTime = createTime;
    }


    @Override
    public MD5InputStream downLoad() throws JDSException {
        MD5InputStream input = null;
        String vfsPath = getPath();
        FileAdapter fileAdapter = this.getFileAdapter();
        if (vfsPath != null && fileAdapter.exists(vfsPath)) {
            input = fileAdapter.getMD5InputStream(vfsPath);
        }
        return input;
    }


    @JSONField(serialize = false)
    public Integer writeLine(String str) {
        Integer ln = -1;
        FileAdapter fileAdater = getFileAdapter();
        String vfsPath = getPath();
        if (vfsPath != null && fileAdater.exists(vfsPath)) {
            ln = fileAdater.writeLine(vfsPath, str);
            setLength(fileAdater.getLength(vfsPath));
            setHash(fileAdater.getMD5Hash(vfsPath));

        }
        return ln;
    }


    @JSONField(serialize = false)
    public List<String> readLine(List<Integer> lineNums) {
        List<String> dataArr = new ArrayList<String>();
        String vfsPath = getPath();
        if (vfsPath != null && getFileAdapter().exists(vfsPath)) {
            dataArr = getFileAdapter().readLine(vfsPath, lineNums);
        }
        return dataArr;
    }

    public void setCreateTime(long createTime) {
        this.createTime = createTime;
    }
    public FileObjectIndex() {
        this.ID = UUID.randomUUID().toString();

    }

    public FileObjectIndex(FileObject fileObject) {
        this.adapter = fileObject.getAdapter();
        this.createTime = fileObject.getCreateTime();
        this.length = fileObject.getLength();
        this.hash = fileObject.getHash();
        this.name = fileObject.getName();
        this.ID = fileObject.getID();
        this.rootPath = fileObject.getRootPath();
        this.path = fileObject.getPath();

    }

    public FileObjectIndex(String path) {
        this.path = path;
    }


    public Long getEventtime() {
        return eventtime;
    }

    public void setEventtime(Long eventtime) {
        this.eventtime = eventtime;
    }

    public void setPath(String path) {
        this.path = path;
    }

    @Override
    public Long getCreateTime() {
        return this.createTime;
    }


    @Override
    public String getUserId() {
        return userId;
    }

    @Override
    public String getUuid() {
        return uuid;
    }

    @Override
    public void setUuid(String uuid) {

        this.uuid = uuid;
    }

    @Override
    public void setUserId(String userId) {
        this.userId = userId;
    }

    @Override
    public String getPath() {
        return path;
    }


    @JSONField(serialize = false)
    private FileAdapter getFileAdapter() {
        FileAdapter fileAdapter = VfsStorageHolder.getFileAdapter(getRootPath());
        return fileAdapter;

    }
}
