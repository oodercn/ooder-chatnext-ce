package net.ooder.vfs.store.adapter;
//
//import net.ooder.common.md5.MD5InputStream;
//import net.ooder.common.md5.MD5OutputStream;
//import net.ooder.common.util.IOUtility;
//import net.ooder.vfs.adapter.AbstractFileAdapter;
//import org.apache.commons.codec.digest.DigestUtils;
//import org.apache.commons.logging.Log;
//import org.apache.commons.logging.LogFactory;
//import org.apache.hadoop.conf.Configuration;
//import org.apache.hadoop.fs.*;
//import org.apache.hadoop.fs.FileSystem;
//import org.apache.hadoop.io.IOUtils;
//
//import java.io.*;
//import java.net.URI;
//import java.net.URISyntaxException;
//import java.text.DateFormat;
//import java.text.SimpleDateFormat;
//import java.util.ArrayList;
//import java.util.Date;
//import java.util.List;
//

import net.ooder.vfs.adapter.AbstractFileAdapter;

public class HdfsFileAdapter {

//public class HdfsFileAdapter extends AbstractFileAdapter {
//    private static final Log logger = LogFactory.getLog(HdfsFileAdapter.class);
//    public HdfsFileAdapter(String rootPath) {
//        super(rootPath);
//    }
//
//    @Override
//    public String createFolderPath() {
//        Date date = new Date();
//        DateFormat format1 = new SimpleDateFormat(File.separator + "yyyy" + File.separator + "MM" + File.separator + "dd" + File.separator);
//        return format1.format(date);
//    }
//
//    @Override
//    public void mkdirs(String vfsPath) {
//
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        try {
//            Configuration conf = new Configuration();
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem fs = FileSystem.get(URI.create(vfsPath), conf);
//
//            if (!fs.exists(new Path(vfsPath))) {
//                fs.mkdirs(new Path(vfsPath));
//            }
//            fs.close();
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//
//    }
//
//    @Override
//    public void delete(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//
//        try {
//            Configuration conf = new Configuration();
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem fs = FileSystem.get(URI.create(vfsPath), conf);
//            fs.delete(new Path(vfsPath), true);
//            fs.close();
//
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//
//
//    }
//
//    @Override
//    public boolean exists(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        Configuration conf = new Configuration();
//        try {
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem fs = FileSystem.get(URI.create(vfsPath), conf);
//
//            boolean ex= fs.exists(new Path(vfsPath));
//            fs.close();
//            return ex;
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return false;
//
//    }
//
//    @Override
//    public boolean testConnection(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//
//        return true;
//    }
//
//    @Override
//    public long write(String vfsPath, MD5InputStream input) {
//
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        long length = 0;
//        logger.info("vfsPath:" + vfsPath);
//        try {
//            //String path = this.getRootPath() + vfsPath;
//            Configuration config = new Configuration();
//            config.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem hdfs = FileSystem.get(URI.create(vfsPath), config);
//            FSDataOutputStream output = hdfs.create(new Path(vfsPath));
//
//            IOUtility.copy(input, output);
//            IOUtility.shutdownStream(input);
//            IOUtility.shutdownStream(output);
//
//            hdfs.close();
//            length=  this.getLength(vfsPath);
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//
//        return length;
//    }
//
//
//    @Override
//    public long write(String vfsPath, InputStream input) {
//
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        long length = 0;
//        logger.info("vfsPath:" + vfsPath);
//        try {
//            //String path = this.getRootPath() + vfsPath;
//            Configuration config = new Configuration();
//            config.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem hdfs = FileSystem.get(URI.create(vfsPath), config);
//            FSDataOutputStream output = hdfs.create(new Path(vfsPath));
//
//            IOUtility.copy(input, output);
//            IOUtility.shutdownStream(input);
//            IOUtility.shutdownStream(output);
//
//            hdfs.close();
//            length=  this.getLength(vfsPath);
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//
//        return length;
//
//    }
//
//    @Override
//    public MD5InputStream getMD5InputStream(String vfsPath) {
//        MD5InputStream st = null;
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        try {
//            Configuration conf = new Configuration();
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//
//
//            FileSystem fs = FileSystem.get(URI.create(vfsPath), conf);
//            // check if the file exists
//            Path path = new Path(vfsPath);
//            if (fs.exists(path)) {
//                FSDataInputStream is = fs.open(path);
//                FileStatus stat = fs.getFileStatus(path);
//                st = new MD5InputStream(is);
//                //fs.close();
//            }
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return st;
//    }
//
//    @Override
//    public InputStream getInputStream(String vfsPath) {
//        InputStream st = null;
//        FileSystem fs = null;
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        try {
//            Configuration conf = new Configuration();
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//
//            fs = FileSystem.get(URI.create(vfsPath), conf);
//            // check if the file exists
//            Path path = new Path(vfsPath);
//            if (fs.exists(path)) {
//                st = fs.open(path);
//                FileStatus stat = fs.getFileStatus(path);
//            }
//        } catch (Exception e) {
//            e.printStackTrace();
//        }
//        return st;
//    }
//
//    @Override
//    public Integer writeLine(String vfsPath, String content) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        int ln = -1;
//        Configuration conf = new Configuration();
//        // solve the problem when appending at single datanode hadoop env
//        conf.set("dfs.client.block.write.replace-datanode-on-failure.policy", "NEVER");
//        conf.set("dfs.client.block.write.replace-datanode-on-failure.enable", "true");
//        conf.set("fs.hdfs.impl.disable.cache", "true");
//        FileSystem fs = null;
//        try {
//            fs = FileSystem.get(URI.create(vfsPath), conf);
//            // check if the file exists
//            Path path = new Path(vfsPath);
//            if (fs.exists(path)) {
//                try {
//                    content = lineSeparator + content;
//                    InputStream in = new ByteArrayInputStream(content.getBytes());
//                    OutputStream out = fs.append(new Path(vfsPath));
//                    org.apache.zookeeper.common.IOUtils.copyBytes(in, out, 4096, true);
//
//                    InputStream sbs = fs.open(new Path(vfsPath));
//                    LineNumberReader reader = new LineNumberReader(new InputStreamReader(sbs, charsetName), textBufSize);// 用5M的缓冲读取文本文件
//                    reader.skip(fs.getFileStatus(path).getLen());
//                    ln = reader.getLineNumber();
//                    out.close();
//                    in.close();
//                    fs.close();
//                } catch (Exception ex) {
//                    fs.close();
//                    throw ex;
//                }
//            } else {
//                HdfsUtils.createNewHDFSFile(vfsPath, content + lineSeparator);
//            }
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return ln;
////        return true;
//    }
//
//    @Override
//    public Long getLength(String vfsPath) {
//
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        Long length = 0l;
//        Configuration conf = new Configuration();
//        try {
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            FileSystem fs = FileSystem.newInstance(URI.create(vfsPath), conf);
//            length = fs.getFileStatus(new Path(vfsPath)).getLen();
//            fs.close();
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return length;
//    }
//
//    @Override
//    public List<String> readLine(String vfsPath, List<Integer> lineNums) {
//        List<String> strs = new ArrayList<String>();
//        Configuration conf = new Configuration();
//        FileSystem fs = null;
//        try {
//            if (!vfsPath.startsWith(this.getRootPath())) {
//                vfsPath = this.getRootPath() + vfsPath;
//            }
//
//            fs = FileSystem.get(URI.create(vfsPath), conf);
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            InputStream sbs = fs.open(new Path(vfsPath));
//            LineNumberReader reader = new LineNumberReader(new InputStreamReader(sbs, charsetName), textBufSize);
//            for (Integer num : lineNums) {
//                reader.setLineNumber(num);
//                strs.add(reader.readLine());
//            }
//
//        } catch (Exception e) {
//            e.printStackTrace();
//        } finally {
//            if (fs != null) {
//                try {
//                    fs.close();
//                } catch (IOException e) {
//                    e.printStackTrace();
//                }
//            }
//
//        }
//        return strs;
//    }
//
//    @Override
//    public String getMD5Hash(String vfsPath) {
//        String hash = null;
//        try {
//            if (!vfsPath.startsWith(this.getRootPath())) {
//                vfsPath = this.getRootPath() + vfsPath;
//            }
//            hash = DigestUtils.md5Hex(getInputStream(vfsPath));
//
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return hash;
//    }
//
//    @Override
//    public MD5OutputStream getOutputStream(String vfsPath) {
//        if (!vfsPath.startsWith(this.getRootPath())) {
//            vfsPath = this.getRootPath() + vfsPath;
//        }
//        FileSystem fs = null;
//        FSDataOutputStream output = null;
//        Configuration conf = new Configuration();
//        try {
//            conf.set("fs.hdfs.impl.disable.cache", "true");
//            fs = FileSystem.get(URI.create(vfsPath), conf);
//            output = fs.create(new Path(vfsPath));
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        return new MD5OutputStream(output);
//    }
//
//    public static void main(String[] args) throws FileNotFoundException {
//
//
//        String source = "e:/ruanjian/android-ndk-r16b-windows-x86_64.zip";//linux中的文件路徑,demo存在一定数据
//        String destination = "hdfs://ns1/android-ndk-r16b-windows-x86_6411.zip";//HDFS的路徑
//        InputStream in = null;
//        try {
//            in = new BufferedInputStream(new FileInputStream(source));
//        } catch (FileNotFoundException e) {
//            e.printStackTrace();
//        }
//        //HDFS读写的配置文件
//        Configuration conf = new Configuration();
//
//        conf.set("fs.defaultFS", "hdfs://ns1");
//        conf.set("dfs.nameservices", "ns1");
//        conf.set("dfs.ha.namenodes.ns1", "nn1,nn2");
//        conf.set("dfs.namenode.rpc-address.ns1.nn1", "hdfs://192.168.5.41:9000");
//        conf.set("dfs.namenode.rpc-address.ns1.nn2", "hdfs://192.168.5.42:9000");
//
//
//        conf.set("dfs.client.failover.proxy.provider.ns1", "org.apache.hadoop.hdfs.server.namenode.ha.ConfiguredFailoverProxyProvider");
//        //调用Filesystem的create方法返回的是FSDataOutputStream对象
//        //该对象不允许在文件中定位，因为HDFS只允许一个已打开的文件顺序写入或追加
//        Path path = new Path(destination);
//        FileSystem fs = null;
//            try {
//
//                try {
//                    fs = FileSystem.get(new URI("hdfs://ns1"), conf, "hadoop");
//                } catch (InterruptedException e) {
//                    e.printStackTrace();
//                } catch (URISyntaxException e) {
//                    e.printStackTrace();
//                }
//                fs = FileSystem.get(URI.create(destination), conf);
//
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        OutputStream out = null;
//        try {
//            out = fs.create(new Path(destination));
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//        try {
//            IOUtils.copyBytes(in, out, 4096, true);
//        } catch (IOException e) {
//            e.printStackTrace();
//        }
//    }
}
