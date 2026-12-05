package net.ooder.vfs.store.adapter;

public class SambaUtil {
//
//import jcifs.smb.*;
//
//import java.io.*;
//import java.net.MalformedURLException;
//
//public class SambaUtil {
//
//	public static void delete(String path, NtlmPasswordAuthentication auth) {
//		SmbFile f = null;
//		try {
//			f = new SmbFile(path, auth);
//			try {
//				System.out.println(" SambaUtil delete " + path);
//				if (f.exists() && !f.isDirectory()) {
//					//f.delete();
//				}
//			} catch (SmbException e) {
//				e.printStackTrace();
//			}
//		} catch (MalformedURLException e) {
//			e.printStackTrace();
//		}
//	}
//
//	public static boolean exists(String filepath, String username, String pwd)
//			throws Exception {
//		SmbFile file = new SmbFile("smb://" + username + ":" + pwd + "@"+ filepath);
//		try {
//			return file.exists();
//		} catch (Exception e) {
//			e.printStackTrace();
//			return false;
//		}
//	}
//
//	public static boolean exists(String path, NtlmPasswordAuthentication auth) {
//		try {
//			SmbFile f = new SmbFile(path, auth);
//			return f.exists();
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//		return false;
//	}
//
////	public static boolean filerename(String filepath, String newFilename,
////			String username, String pwd) {
////		try {
////			SmbFile f = new SmbFile("smb://" + username + ":" + pwd + "@"
////					+ filepath);
////			if (f.isFile()) {
////				String str = filepath.substring(0, filepath.lastIndexOf("/"));
////				str = "smb://" + username + ":" + pwd + "@" + str + "/"+ newFilename;
////				f.renameTo(new SmbFile(str));
////			} else if (f.isDirectory()) {
////				String str = filepath.substring(0, filepath.length() - 1);
////				str = filepath.substring(0, str.lastIndexOf("/"));
////				str = "smb://" + username + ":" + pwd + "@" + str + "/"
////						+ newFilename;
////				f.renameTo(new SmbFile(str));
////			}
////			return true;
////		} catch (Exception e) {
////			e.printStackTrace();
////			return false;
////		}
////	}
//
//	public static void mkdirs(String path, NtlmPasswordAuthentication auth) {
//		try {
//			SmbFile f = new SmbFile(path, auth);
//			if (!f.exists()) {
//				f.mkdirs();
//			}
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//	}
//
//
//	public static int listFileSize(String path, NtlmPasswordAuthentication auth) {
//		try {
//			String[] paths =  path.split("/");
//			String dir = "";
//			for (String p : paths) {
//				dir+=p+"/";
//			}
//			SmbFile f = new SmbFile(dir, auth);
//			return f.listFiles().length;
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//		return 0;
//	}
//
//	public static File getSmbFile(String path, String userName, String password) {
//		SmbFileInputStream in = null;
//		FileOutputStream out = null;
//		try {
//			SmbFile file = new SmbFile("smb://" + userName + ":" + password+ "@" + path);
//			int i;
//			File newFile = new File(file.getName());;
//			byte[] buf = new byte[8192];
//			in = new SmbFileInputStream(file);
//			out = new FileOutputStream(newFile);
//			while ((i = in.read(buf)) > 0) {
//				out.write(buf, 0, i);
//			}
//			return newFile;
//		} catch (Exception e) {
//			e.printStackTrace();
//		}finally{
//			if (in != null) {
//				try {
//					in.close();
//				} catch (IOException e) {
//					e.printStackTrace();
//				}
//				in = null;
//			}
//			if (out != null) {
//				try {
//					out.close();
//				} catch (IOException e) {
//					e.printStackTrace();
//				}
//				out = null;
//			}
//		}
//		return null;
//	}
//
//
//	public static InputStream getSmbInputStream(String path, String userName, String password) {
//		SmbFileInputStream in = null;
//		try {
//			SmbFile file = new SmbFile("smb://" + userName + ":" + password+ "@" + path);
//			in = new SmbFileInputStream(file);
//			return in;
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//		return null;
//	}
//
//	public static void wirteSmbFile(InputStream in, String smbPath, NtlmPasswordAuthentication auth) {
//		try {
//
//			SmbFile smbFile = new SmbFile(smbPath, auth);
//			if(smbFile.exists()){
//				return;
//			}
//			int i;
//			byte[] buf = new byte[8192];
//			SmbFileOutputStream out = new SmbFileOutputStream(smbFile);
//			while ((i = in.read(buf)) > 0) {
//				out.write(buf, 0, i);
//			}
//			in.close();
//			out.close();
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//	}
//
//	public static void wirteSmbFile(File file, String smbPath, String userName, String password) {
//		try {
//			SmbFile smbfile = new SmbFile("smb://" + userName + ":" + password+ "@" + smbPath);
//			int i;
//			byte[] buf = new byte[8192];
//			SmbFileOutputStream out = new SmbFileOutputStream(smbfile);
//			FileInputStream in = new FileInputStream(file);
//			while ((i = in.read(buf)) > 0) {
//				out.write(buf, 0, i);
//			}
//			in.close();
//			out.close();
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//	}
//
////	public static void mkfile(String filepath, String username, String pwd) {
////		try {
////			SmbFile f = new SmbFile("smb://" + username + ":" + pwd + "@"+ filepath);
////			if (!f.exists()) {
////				f.createNewFile();
////			}
////		} catch (Exception e) {
////			e.printStackTrace();
////		}
////	}
//
////	public static void mkfile(String filepath, String username, String pwd,
////			String content) {
////		try {
////			SmbFile f = new SmbFile("smb://" + username + ":" + pwd + "@"+ filepath);
////			if (!f.exists())
////				f.createNewFile();
////			writefile(filepath, content, username, pwd);
////		} catch (Exception e) {
////			e.printStackTrace();
////		}
////	}
//
//	public static String readfile(String filepath, String username, String pwd) {
//		StringBuffer sb = new StringBuffer("");
//		try {
//			SmbFile f = new SmbFile("smb://" + username + ":" + pwd + "@"+ filepath);
//			if (f.exists() && f.isFile()) {
//				int length = f.getContentLength();// 得到文件的大小
//				byte buffer[] = new byte[length];
//
//				SmbFileInputStream in = new SmbFileInputStream(f);
//				while ((in.read(buffer)) != -1) {
//					sb.append(new String(buffer));
//				}
//				in.close();
//			}
//		} catch (Exception e) {
//			e.printStackTrace();
//		}
//		return sb.toString();
//	}
//
//	public static boolean isdir(String filepath, String username, String pwd)
//			throws Exception {
//		String dir = "smb://" + username + ":" + pwd + "@" + filepath;
//		SmbFile f = new SmbFile(dir);
//		return f.isDirectory();
//	}
//
////	public static void writefile(String filepath, String content,String username, String pwd) {
////		try {
////			SmbFile to = new SmbFile("smb://" + username + ":" + pwd + "@"+ filepath);
////			SmbFileOutputStream out = new SmbFileOutputStream(to);
////			out.write(content.getBytes());
////			out.close();
////		} catch (Exception e) {
////			e.printStackTrace();
////		}
////
////	}
//
//	public static void main(String[] args) throws FileNotFoundException {
//		// String dir = "172.16.5.247/wangshengli";
//		// String fileName= "/朋友.mp3";
//		// SambaUtil.mkdirs(dir, "wangshengli", "1");
////		File file = new File("D:\\1MyApkTool\\MyApkTool1BZ2\\第1套壁纸\\title.txt");
////		wirteSmbFile(file, "192.168.1.20/root/4.txt");
////
//		//String filePath = "192.168.1.20/root/2013/05/29/云平台多媒体解决方案(初稿).docx";
////
////		String hash = getSmbFileMD5("192.168.1.20/root/2013/06/25/51077ab1-cdca-42ea-baf9-4733fbc1bffe.swf");
////		System.out.println(" hash " + hash);
////
////		String hash2 = getSmbFileMD5("192.168.1.20/root/2013/06/25/26179464-b6b0-495c-9d52-9ea2e9ec4a4e.swf");
////		System.out.println(" hash2 " + hash2);
//
////		String filep= "124.207.143.185/root/2013/06/07/32331452-375e-4321-b1f4-f0e4b11e415e.jpg";
////		File file = new File(filep);
////
////		try {
////			FileOutputStream out = new FileOutputStream(file.getName());
////			out.close();
////		} catch (IOException e) {
////			// TODO Auto-generated catch block
////			e.printStackTrace();
////		}
////
//		//String filePath = "192.168.1.20/root/2013/05/29/4月份研发计划.xlsx";
//
//		File file  = getSmbFile("192.168.0.8/root/test.txt","administrator","dfky116114");
//		System.out.println(file.getAbsolutePath());
//
////		File file2  = getSmbFile(filep);
////		System.out.println(file2);*/
//		// SambaUtil.readfile(dir + fileName, "wangshengli", "wangshengli");
//		// SambaUtil.mkfile(dir + "/test2.txt", "guest", "guest",
//		// "<html></html>中文hello world!");
//		// String tmp = SambaUtil.readfile(dir + "/test2.txt", "guest",
//		// "guest");
//		// System.out.println(tmp);
//		// SambaUtil.delete(dir + "/test2.txt", "guest", "guest");
//	}

}
