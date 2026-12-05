package net.ooder.vfs.store.adapter;

import net.ooder.common.md5.MD5InputStream;
import net.ooder.common.md5.MD5OutputStream;
import net.ooder.vfs.adapter.AbstractFileAdapter;

import java.io.File;
import java.io.InputStream;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;

//@EsbBeanAnnotation(id = "FTPFileAdapter", name = "Ftp文件适配", expressionArr = "FTPFileAdapter(\"systemCode\")", desc = "Ftp文件适配", dataType = "action")
public class FTPFileAdapter extends AbstractFileAdapter {


    public FTPFileAdapter(String rootPath) {
        super(rootPath);

    }

    public void mkdirs(String path) {

    }

    public void delete(String path) {

    }

    public long write(String path, MD5InputStream in) {





        return 0;
    }

    @Override
    public MD5InputStream getMD5InputStream(String vfsPath) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public InputStream getInputStream(String vfsPath) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public String getMD5Hash(String vfsPath) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public long write(String vfsPath, InputStream in) {
        // TODO Auto-generated method stub
        return 0;
    }

    @Override
    public boolean exists(String vfsPath) {
        // TODO Auto-generated method stub
        return false;
    }

    @Override
    public boolean testConnection(String vfsPath) {
        // TODO Auto-generated method stub
        return true;
    }

    @Override
    public MD5OutputStream getOutputStream(String vfsPath) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public Integer writeLine(String vfsPath, String str) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public Long getLength(String vfsPath) {
        return 0l;
    }

    @Override
    public List<String> readLine(String vfsPath, List<Integer> lineNums) {
        // TODO Auto-generated method stub
        return null;
    }

    @Override
    public String createFolderPath() {
        Date date = new Date();
        DateFormat format1 = new SimpleDateFormat(File.separator + "yyyy" + File.separator + "MM" + File.separator + "dd" + File.separator);
        return getRootPath() + format1.format(date);
    }
}
