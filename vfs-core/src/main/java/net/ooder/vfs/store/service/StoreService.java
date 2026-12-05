package net.ooder.vfs.store.service;

import net.ooder.common.md5.MD5InputStream;
import net.ooder.annotation.MethodChinaName;
import net.ooder.vfs.FileObject;
import net.ooder.vfs.adapter.FileAdapter;

import java.util.List;

public interface StoreService {

    @MethodChinaName(cname = "上传实体")
    public FileObject createFileObject(MD5InputStream inputStream);

    @MethodChinaName(cname = "获取文件实体")
    public FileObject getFileObjectByHash(String hash);

    @MethodChinaName(cname = "获取文件实体")
    public FileObject getFileObjectByID(String id);

    @MethodChinaName(cname = "删除文件实体")
    public Boolean deleteFileObject(String ID);

    @MethodChinaName(cname = "更新文件实体")
    public void updateFileObject(FileObject fileObject);

    @MethodChinaName(cname = "追加数据")
    public Integer writeLine(String fileObjectId, String json);

    @MethodChinaName(cname = "追加数据")
    public List<String> readLine(String fileObjectId, List<Integer> lines);

    public FileAdapter getFileAdapter();
}
