package net.ooder.vfs.store.adapter;


public class SmbFileAdapter{
//
//import net.ooder.common.logging.Log;
//import net.ooder.common.md5.MD5InputStream;
//import net.ooder.common.md5.MD5OutputStream;
//import net.ooder.vfs.VFSConstants;
//import net.ooder.vfs.adapter.AbstractFileAdapter;
//import jcifs.smb.*;
//import org.apache.commons.codec.digest.DigestUtils;
//
//import java.io.*;
//import java.net.MalformedURLException;
//import java.text.DateFormat;
//import java.text.SimpleDateFormat;
//import java.util.ArrayList;
//import java.util.Date;
//import java.util.List;
//
////@EsbBeanAnnotation(id = "SmbFileAdapter", name = "smb文件适配", expressionArr = "SmbFileAdapter(\"systemCode\")", desc = "smb文件适配", dataType = "action")
//public class SmbFileAdapter extends AbstractFileAdapter {
//
//    NtlmPasswordAuthentication auth;
//    private String authStr;
//    private Log logger = net.ooder.common.logging.LogFactory.getLog(VFSConstants.CONFIG_KEY, SmbFileAdapter.class);
//
//    public SmbFileAdapter(String rootPath) {
//        super(rootPath);
//
//
//        this.authStr = rootPath;
//        if (authStr.startsWith("smb://")) {
//            authStr = authStr.substring("smb://".length());
//        }
//        if (authStr.indexOf("@") > -1) {
//            authStr = authStr.substring(0, authStr.lastIndexOf("@"));
//        }
//
//        auth = new NtlmPasswordAuthentication(authStr);
//    }
//
//    public void mkdirs(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SambaUtil.mkdirs(vfsPath, auth);
//    }
//
//
//    @Override
//    public Long getLength(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//
//        Long length = 0L;
//        SmbFile smbFile = null;
//        try {
//            smbFile = new SmbFile(vfsPath, auth);
//
//            length = smbFile.length();
//
//        } catch (MalformedURLException e) {
//            e.printStackTrace();
//        } catch (SmbException e) {
//            e.printStackTrace();
//        }
//        return length;
//    }
//
//    public void delete(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SambaUtil.delete(vfsPath, auth);
//    }
//
//
//    @Override
//    public String getRootPath() {
//        String path = null;
//        if (rootPath != null) {
//            path = rootPath;
//
//        } else if (config != null) {
//
//            path = (String) config.getFileAdapterMap().get("serverURL");
//        }
//
//        //path=StringUtility.replace(path, authStr, "");
//        return path;
//    }
//
//    ;
//
//
//    @Override
//    public long write(String vfsPath, MD5InputStream md5in) {
//        logger.info("start SmbFileAdapter vfsPath:" + vfsPath);
//
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        logger.info("start SmbFileAdapter after vfsPath:" + vfsPath);
//
//        SmbFile smbFile;
//        long tot = 0;
//        SmbFileOutputStream out = null;
//        try {
//            smbFile = new SmbFile(vfsPath, auth);
//
//            SmbFile parent = new SmbFile(smbFile.getParent(), auth);
//
//            if (!parent.exists()) {
//
//                mkdirs(smbFile.getParent());
//            }
//
//            int i;
//            long t0 = System.currentTimeMillis();
//            byte[] buf = new byte[2048];
//            out = new SmbFileOutputStream(smbFile);
//            while ((i = md5in.read(buf)) > 0) {
//                out.write(buf, 0, i);
//                tot += i;
//            }
//            logger.info("start write vfsPath:" + vfsPath + "  size=" + tot + "  time=" + (System.currentTimeMillis() - t0));
//        } catch (Exception e) {
//            e.printStackTrace();
//        } finally {
//            if (out != null) {
//                try {
//                    out.flush();
//                    out.close();
//                } catch (IOException e) {
//                    e.printStackTrace();
//                }
//            }
//        }
//
//        return tot;
//    }
//
//    public MD5InputStream getMD5InputStream(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SmbFile smbFile;
//        try {
//            logger.info("vfsPath:" + vfsPath);
//            smbFile = new SmbFile(vfsPath, auth);
//            if (!smbFile.exists() || !vfsPath.startsWith("smb:")) {
//                return null;
//            }
//            InputStream in = new SmbFileInputStream(smbFile);
//            return new MD5InputStream(in);
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return null;
//    }
//
//    public Integer writeLine(String vfsPath, String str) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        StringBuilder sb = new StringBuilder();
//        sb.append(str);
//
//        logger.info("vfsPath:" + vfsPath);
//        logger.info("str:" + str);
//        int ln = -1;
//
//        try {
//            SmbFile smbFile = new SmbFile(vfsPath, auth);
//
//            if (smbFile.exists() && vfsPath.startsWith("smb:")) {
//                SmbRandomAccessFile raf = new SmbRandomAccessFile(smbFile, "rw");
//
//                raf.seek(raf.length());
//
//                raf.writeBytes(sb.toString());
//                raf.writeBytes(lineSeparator);
//                raf.close();
//                raf.read();
//                InputStream sbs = new SmbFileInputStream(smbFile);
//                LineNumberReader reader = new LineNumberReader(new InputStreamReader(sbs, charsetName), textBufSize);// 用5M的缓冲读取文本文件
//                reader.skip(raf.length());
//                ln = reader.getLineNumber();
//            }
//
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return ln;
//
//    }
//
//    public InputStream getInputStream(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//
//        SmbFile smbFile;
//        try {
//            smbFile = new SmbFile(vfsPath, auth);
//
//            InputStream in = new SmbFileInputStream(smbFile);
//            return in;
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return null;
//    }
//
//    public String getMD5Hash(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        try {
//            return DigestUtils.md5Hex(getInputStream(vfsPath));
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return null;
//    }
//
//    @Override
//    public long write(String vfsPath, InputStream in) {
//
//        return this.write(vfsPath, new MD5InputStream(in));
//    }
//
//    public NtlmPasswordAuthentication getAuth() {
//        return auth;
//    }
//
//    public void setAuth(NtlmPasswordAuthentication auth) {
//        this.auth = auth;
//    }
//
//    @Override
//    public boolean exists(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SmbFile smbFile = null;
//        boolean exists = false;
//        try {
//
//            smbFile = new SmbFile(vfsPath, auth);
//            exists = smbFile.exists();
//
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        logger.info("rootPaht: " + this.getRootPath() + " vfsPath:" + vfsPath + " exists:" + exists);
//        return exists;
//    }
//
//    @Override
//    public boolean testConnection(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SmbFile smbFile = null;
//        try {
//            smbFile = new SmbFile(vfsPath, auth);
//            if (smbFile.getDiskFreeSpace() < 2.1 * 1024 * 1024 * 1024) {
//                return false;
//            }
//        } catch (SmbException e) {
//            return false;
//        } catch (MalformedURLException e) {
//            return false;
//        }
//
//        return true;
//    }
//
//    @Override
//    public MD5OutputStream getOutputStream(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        SmbFile smbFile;
//        try {
//            logger.info("vfsPath:" + vfsPath);
//            smbFile = new SmbFile(vfsPath, auth);
//            if (!smbFile.exists()) {
//                return null;
//            }
//            SmbFileOutputStream out = new SmbFileOutputStream(smbFile);
//            return new MD5OutputStream(out);
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return null;
//    }
//
//    @Override
//    public List<String> readLine(String vfsPath, List<Integer> lineNums) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        List<String> strs = new ArrayList<String>();
//        try {
//
//            SmbFile smbFile = new SmbFile(vfsPath, auth);
//
//            InputStream sbs = new SmbFileInputStream(smbFile);
//
//            LineNumberReader reader = new LineNumberReader(new InputStreamReader(sbs, charsetName), textBufSize);
//
//            for (Integer num : lineNums) {
//                reader.setLineNumber(num);
//                strs.add(reader.readLine());
//            }
//
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return strs;
//    }
//
//    @Override
//    public String createFolderPath() {
//        Date date = new Date();
//        DateFormat format1 = new SimpleDateFormat(File.separator + "yyyy" + File.separator + "MM" + File.separator + "dd" + File.separator);
//        return format1.format(date);
//    }
//
//    public static void main(String[] args) {
//        String aaa = "smb://;tujiasmart:qaxWS!@1234@10.2.3.163/root";
//        aaa = aaa.substring("smb://".length());
//        System.out.println(aaa);
//        String authPaht = aaa.substring(0, aaa.lastIndexOf("@"));
//        System.out.println(authPaht);
//        System.out.println(authPaht.split(";")[1]);
//    }

}
