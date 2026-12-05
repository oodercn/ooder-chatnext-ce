package net.ooder.vfs.test;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UnsupportedEncodingException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.apache.http.HttpEntity;
import org.apache.http.client.ClientProtocolException;
import org.apache.http.client.HttpClient;
import org.apache.http.client.fluent.Async;
import org.apache.http.client.fluent.Content;
import org.apache.http.client.fluent.Request;
import org.apache.http.client.methods.CloseableHttpResponse;
import org.apache.http.client.methods.HttpPost;
import org.apache.http.concurrent.FutureCallback;
import org.apache.http.entity.mime.HttpMultipartMode;
import org.apache.http.entity.mime.MultipartEntityBuilder;
import org.apache.http.entity.mime.content.FileBody;
import org.apache.http.impl.client.DefaultHttpClient;
import org.apache.http.util.CharsetUtils;

import net.ooder.common.util.IOUtility;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class DownLoadPageTask {

    private static final Logger log = LoggerFactory.getLogger(DownLoadPageTask.class);

    // 默认并行线程数
    static ExecutorService threadpool = Executors.newFixedThreadPool(50);

    static Async async = Async.newInstance().use(threadpool);

    static DownLoadPageTask task;

    public static DownLoadPageTask getInstance() {
	if (task == null) {
	    task = new DownLoadPageTask();
	}
	return task;
    }

    public void upLoad() {

    }

    public Future<Content> getFuture(final String url, final File file) {
	Request request = Request.Get(url);

	Future<Content> future = async.execute(request, new FutureCallback<Content>() {
	    public void failed(final Exception ex) {
		// 错误处理
	    }

	    public void completed(final Content content) {
		try {
		    // System.out.println("url="+url+" save file" +file.getName());
		    copyStreamToFile(content.asStream(), file);
		} catch (IOException e) {
		    e.printStackTrace();
		}
	    }

	    public void cancelled() {
	    }
	});

	return future;
    }

    public void shutdown() {
	threadpool.shutdown();
    }

    private void copyStreamToFile(InputStream input, File file) throws IOException {
	if (file.getParentFile() != null && !file.getParentFile().exists()) {
	    file.getParentFile().mkdirs();
	}
	if (file.exists() && !file.canWrite()) {
	    final String message = "Unable to open file " + file + " for writing.";
	    throw new IOException(message);
	}
	final FileOutputStream output = new FileOutputStream(file);
	IOUtility.copy(input, output);
	IOUtility.shutdownStream(input);
	IOUtility.shutdownStream(output);
    }

    class Upload implements Runnable {

	private String path;
	private File localFile;

	public Upload(String path, File localFile) {
	    this.path = path;
	    this.localFile = localFile;
	}

	public void run() {
	    HttpClient httpclient = new DefaultHttpClient();
	    CloseableHttpResponse httpResponse = null;

	    // 把文件转换成流对象FileBody

	    FileBody fileBody = new FileBody(localFile);
	    // 以浏览器兼容模式运行，防止文件名乱码。
	    HttpEntity reqEntity;
	    try {
		reqEntity = MultipartEntityBuilder.create().setMode(HttpMultipartMode.BROWSER_COMPATIBLE).addTextBody("path", localFile.getAbsolutePath()).addPart("file", fileBody).setCharset(CharsetUtils.get("UTF-8")).build();
		HttpPost httpPost = new HttpPost("http://127.0.0.1/UploadServlet");
		httpPost.setEntity(reqEntity);
		httpResponse = (CloseableHttpResponse) httpclient.execute(httpPost);
	    } catch (UnsupportedEncodingException e) {
		// TODO Auto-generated catch block
		e.printStackTrace();
	    } catch (ClientProtocolException e) {
		// TODO Auto-generated catch block
		e.printStackTrace();
	    } catch (IOException e) {
		// TODO Auto-generated catch block
		e.printStackTrace();
	    }

	}

    }

    public static void upload(File localFile) {
	Request request = Request.Post("http://127.0.0.1/UploadServlet");

	FileBody fileBody = new FileBody(localFile);
	// 以浏览器兼容模式运行，防止文件名乱码。
	HttpEntity reqEntity = null;

	try {
	    reqEntity = MultipartEntityBuilder.create().setMode(HttpMultipartMode.BROWSER_COMPATIBLE).addTextBody("path", localFile.getParent()).addPart("file", fileBody).setCharset(CharsetUtils.get("UTF-8")).build();
	} catch (UnsupportedEncodingException e) {
	    // TODO Auto-generated catch block
	    e.printStackTrace();
	}

	request.body(reqEntity);

	Future<Content> future = async.execute(request, new FutureCallback<Content>() {
	    public void failed(final Exception ex) {
		// 错误处理
		ex.printStackTrace();
	    }

	    public void completed(final Content content) {

		log.info(content.toString());

	    }

	    public void cancelled() {

	    }
	});
    }

    public static void traverseFolder(String pathstr) throws IOException {

	Path path = Paths.get(pathstr);
	Files.walkFileTree(path, new SimpleFileVisitor<Path>() {
	    @Override
	    public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
		if (file.toString().endsWith(".java")) {
		    log.info("{}", file);
		}
		return FileVisitResult.CONTINUE;
	    }
	});

    }

    public static void main(String[] args) {
	// List<File> fileliset = traverseFolder("D:\\tomcat-huohe");
	// for (File file : fileliset) {
	// if (file.length() > 0) {
	// System.out.println(file.getName() + "size=" + file.length());
	// upload(file);
	// }
	//
	// }

    }

}
