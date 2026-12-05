package net.ooder.vfs.proxy;

import java.io.File;
import java.util.List;
import java.util.Set;

import net.ooder.annotation.EsbBeanAnnotation;
import net.ooder.org.Person;
import net.ooder.org.PersonNotFoundException;
import net.ooder.server.OrgManagerFactory;
import net.ooder.vfs.Folder;
import net.ooder.vfs.service.VFSClient;

@EsbBeanAnnotation(id = "VFSRightServer", 
				   name = "获取文件权限", 
				   expressionArr = "VFSRightServer($VFSClient)", 
				   desc = "获取文件权限")
public class VFSRightServer {
	private Person person;
	private VFSClient client;
	//构造树结构使用
//	private  Map<String, Set<Folder>> childFolderCache = new HashMap<String, Set<Folder>>(); 
//	private  Map<String, Set<FileInfo>> childFileCache = new HashMap<String, Set<FileInfo>>(); 
//	private  Map<String, Folder> rootFolderCache = new HashMap<String, Folder>(); 
//	
////	Map<String, Set<Folder>> childRightFolderMp = new HashMap<String, Set<Folder>>(); 
////	Map<String, Set<FileInfo>> childRightFileMp = new HashMap<String, Set<FileInfo>>(); 
//	
//	private static String personId1 = "11f2b31-13920a829c8-adc94f618954735af0853262e24d2c85"; //文魁
//	private static String personId2 = "1ccad9c-1357629e232-1b092db13276f95bdded6cd5340f098d"; //贵平
	
	VFSRightServer(){
	    
	}
	
	
	public VFSRightServer(VFSClient client){
		this.client=client;
	}
	
	

	
//	//登录前台调用
//	public void getRightFile() {
//		String userName = EsbUtil.getHttpParamsByName("userName");
//		OrgManager orgManager = OrgManagerFactory.getOrgManager();
//	    try {
//			person = (DbPerson) orgManager.getPersonByAccount(userName);
//		} catch (PersonNotFoundException e) {
//			e.printStackTrace();
//		}
//	    List<FileInfo> allRightFile = person.getAllRightFile(); 
//	    for (FileInfo fileInfo : allRightFile) {
//	    	 person.addRightFile(fileInfo.getID());
//		}
//	   
//	    
//	    System.out.println("rightFile size:===" + allRightFile.size());
//	    for (FileInfo file : allRightFile) {
//		     List<Folder> folders = file.getFolderList();
//		     if (folders.size() == 0) {
//		    	 continue;
//		     }
//		     Folder folder = folders.get(0);
//		     addParentFolder(folder);
//		     addChildFile(folder.getID(), file);
//		}
//	}
	
	//文件下载使用
//	public VFSFolder getRightVFS(String folderId) {
//		OrgManager orgManager = OrgManagerFactory.getOrgManager();
//		try {
//			person = (DbPerson) orgManager.getPersonByAccount(account);
//		} catch (PersonNotFoundException e) {
//		}
//		Folder pfolder = orgManager.getFolderByID(folderId);
//		VFSFolder root = convertFolder(pfolder);
//		List<String> allRightFileIds = person.getAllRightFileList();
//		buildVFS(pfolder, root, allRightFileIds);
//		return root;
//	}
	
	
	
//	private void buildVFS(Folder pfolder, VFSFolder pvfsFolder, List<String> allRightFileIds){
//		List<FileInfo> childFiles = pfolder.getFileList();
//		if (!childFiles.isEmpty()) {
//			for (FileInfo file : childFiles) {
//				for (String rightFileId : allRightFileIds) {
//					if (file.getID().equals(rightFileId)) {
//						pvfsFolder.addFile(convertFile(file));
////						Set<FileInfo> fileSet = childRightFileMp.get(pfolder.getID());
////						if (fileSet == null) {
////							fileSet = new LinkedHashSet<FileInfo>();
////							childRightFileMp.put(pfolder.getID(), fileSet);
////						}
////						fileSet.add(file);
//					}
//				}
//			}
//		}
//		List <Folder> childFolders = pfolder.getChildrenList();
//		if (!childFolders.isEmpty()) {
//			for (Folder childfolder : childFolders) {
//				if (hasRight(childfolder, allRightFileIds)) {
//					VFSFolder vfsFolder = convertFolder(childfolder);
//					pvfsFolder.addChild(vfsFolder);
////					Set<Folder> folderSet = childRightFolderMp.get(pfolder.getID());
////					if (folderSet == null) {
////						folderSet = new LinkedHashSet<Folder>();
////						childRightFolderMp.put(pfolder.getID(), folderSet);
////					}
////					folderSet.add(childfolder);
//					buildVFS(childfolder, vfsFolder, allRightFileIds);
//				}
//			}
//		}
//	}
//	
//	private VFSFile convertFile(FileInfo dbFile){
//		VFSFile vfsFile = new VFSFile();
//		vfsFile.setName(dbFile.getName());
//		vfsFile.setHash(dbFile.getHash());
//		vfsFile.setLength(dbFile.getLength());
//		return vfsFile;
//	}
//	
//	private VFSFolder convertFolder(Folder dbFile){
//		VFSFolder vfsFolder = new VFSFolder();
//		vfsFolder.setName(dbFile.getName());
//		vfsFolder.setPath(dbFile.getPath());
//		return vfsFolder;
//	}
//	
//	
	
	
//	public VFS getVFSTree(List<FileInfo> allRightFile){
//		for (FileInfo file : allRightFile) {
//			List<Folder> folders = file.getFolderList();
//			if (folders.size() == 0) {
//				continue;
//			}
//			Folder folder = folders.get(0);
//			addParentFolder(folder);
//			addChildFile(folder.getID(), file);
//		}
//	    
//	}
//	
//	public Set<Folder> getRightChildFolderById(String folderId) {
//		Set<Folder> hasRightFolderSet = new LinkedHashSet<Folder>();
//		//获取当前用户文件权限列表
//		VFSEngine vfsEngine = VFSEngine.getEngine(client.getSystemCode());
//		person  = getPerson(client.getConnectInfo().getUserID());
//		EFolder pfolder = (EFolder) vfsEngine.getVFSManager().getFolderByID(folderId);
//		if(pfolder==null){
//			return hasRightFolderSet;
//		}
//		//获取当前节点直接下级目录
//		List <Folder> childFolder = pfolder.getChildrenList();
//		//List<String> fileRightList = new ArrayList();
////		if(!childFolder.isEmpty()){
////			//获取当前人有权限文件,用来过虑文件夹
////			fileRightList = person.getAllRightFileList();
////		}
//		List<String> rightFolderIds = person.getRightFolderList();
//		//根据权限筛选目录
//		for (Folder folder : childFolder) {
//			if(rightFolderIds.contains(folder.getID())){
//				hasRightFolderSet.add(folder);
//			}
//			if(client.getConnectInfo().getUserID().equals(folder.getPersonId())){
//				hasRightFolderSet.add(folder);
//			}
//		}
//		return hasRightFolderSet;
//	}
	
//	public Set<Folder> getRightChildFolderByPath(String folderPath) {
//		folderPath = replaceSeparatorChar(folderPath);
//		Set<Folder> hasRightFolderSet = new LinkedHashSet<Folder>();
//		
//		//获取当前用户文件权限列表
//		VFSEngine vfsEngine = VFSEngine.getEngine(client.getSystemCode());
//		person  = getPerson(client.getConnectInfo().getUserID());
//	    List<String> fileRightList = person.getAllRightFileList();
//		EFolder pfolder = (EFolder)vfsEngine.getVFSManager().getFolderByPath(folderPath);
//		
//		if(pfolder==null){
//			return hasRightFolderSet;
//		}
//		
//		//获取当前节点直接下级目录
//		List <Folder> childFolder = pfolder.getChildrenList();
//		
//		//根据权限筛选目录
//		for (Folder folder : childFolder) {
//			if(hasRight(folder, fileRightList)){
//				hasRightFolderSet.add(folder);
//			}
//			hasRightFolderSet.add(folder);
//		}
//		return hasRightFolderSet;
//	}
	
	private boolean hasRight(Folder folder, List<String> fileRightList){
	    //判断目录下所有文件是否有权限
		Set<String> allChildFile = ((FolderProxy)folder).getFileIdListRecursively();
		for (String fileRight : fileRightList) {
			for (String childFileId : allChildFile) {
				if(fileRight.equalsIgnoreCase(childFileId)){
					return true;
				}
			}
		}
		return false;
	}
//	
//	public Set<FileInfo> getRightChildFileById(String folderId) {
//		Set<FileInfo> hasRightFile = new LinkedHashSet<FileInfo>();
//
//		// 获取当前用户文件权限列表
//		VFSEngine vfsEngine = VFSEngine.getEngine(client.getSystemCode());
//		person  = getPerson(client.getConnectInfo().getUserID());
//		List<String> fileRightList = person.getRightFileList();
//		EFolder pfolder = (EFolder)vfsEngine.getVFSManager().getFolderByID(folderId);
//		
//		if(pfolder==null){
//			return hasRightFile;
//		}
//
//		// 获取当前节点下文件
//		List<FileInfo> fileList = pfolder.getFileList();
//
//		// 根据权限筛选文件
//			for (FileInfo file : fileList) {
//			   EFileInfo fileProxy=(EFileInfo) file;
//				if (fileRightList.contains(file.getID())) {
//					hasRightFile.add(file);
//				}
//				if(client.getConnectInfo().getUserID().equals(file.getPersonId())){
//					hasRightFile.add(file);
//				}
//				if(fileProxy.getPersonList().isEmpty()){
//					hasRightFile.add(file);
//				}
//				
//		}
//		
//		/*for (FileInfo file : fileList) {
//			hasRightFile.add(file);
//		}*/
//		return hasRightFile;
//	}
	
//	//根据当前folder获取当前用户有权限子文件
//	public Set<FileInfo> getRightChildFile(String folderPath) {
//		folderPath = replaceSeparatorChar(folderPath);
//		Set<FileInfo> hasRightFile = new LinkedHashSet<FileInfo>();
//
//		// 获取当前用户文件权限列表
//		VFSEngine vfsEngine = VFSEngine.getEngine(client.getSystemCode());
//		person  = getPerson(client.getConnectInfo().getUserID());
//		List<String> fileRightList = person.getAllRightFileList();
//		EFolder pfolder = vfsEngine.getFolderByPath(folderPath);
//		
//		if(pfolder==null){
//			return hasRightFile;
//		}
//
//		// 获取当前节点下文件
//		List<FileInfo> fileList = pfolder.getFileList();
//
//		// 根据权限筛选文件
//		for (String fileRight : fileRightList) {
//			for (FileInfo file : fileList) {
//				if (fileRight.equals(file.getID())) {
//					hasRightFile.add(file);
//				}
//			}
//		}
//		
//		for (FileInfo file : fileList) {
//			hasRightFile.add(file);
//		}
//		return hasRightFile;
//	}
//	
//	private void addChildFile(String id, FileInfo file) {
//		Set<FileInfo> list = (Set<FileInfo>) childFileCache.get(id);
//		if (list == null) {
//			list = new LinkedHashSet<FileInfo>();
//			childFileCache.put(id, list);
//		}
//		list.add(file);
//	}

//	private void addParentFolder(Folder pfolder) {
//		Folder currentFolder = null;
//		while ((currentFolder = pfolder.getParent()) != null) {
//			addChildFolder(currentFolder.getID(), pfolder);
//			pfolder = currentFolder;
//		}
//		rootFolderCache.put(pfolder.getID(), pfolder);
//	}
//	
//	private void addChildFolder(String id, Folder folder) {
//		Set<Folder> list = (Set<Folder>) childFolderCache.get(id);
//		if (list == null) {
//			list = new LinkedHashSet<Folder>();
//			childFolderCache.put(id, list);
//		}
//		list.add(folder);
//	}
	
	public String getRightJosnTree(){
		return null;
    }
	

//	public String getJsonTree(List<FileInfo> allRightFile){
//		for (FileInfo file : allRightFile) {
//			Folder folder = file.getFolder();
//			addParentFolder(folder);
//			addChildFile(folder.getID(), file);
//		}
//	    return "";	
//	}
	
	private Person getPerson(String userName) {
		Person currentPerson = null;
		try {
			currentPerson = (Person) OrgManagerFactory.getOrgManager(client.getConfigCode()).getPersonByID(userName);
		} catch (PersonNotFoundException e) {
			e.printStackTrace();
		}
		return currentPerson;
	}
	
	
	public static String replaceSeparatorChar(String path) {
		path = path.replace('\\', File.separatorChar);
		path = path.replace('/', File.separatorChar);

		return path;
	}
	
}
