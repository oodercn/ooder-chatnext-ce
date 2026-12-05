
package net.ooder.vfs.manager.inner;

import net.ooder.common.database.DbObjectList;
import net.ooder.vfs.VFSFolderNotFoundException;
import net.ooder.vfs.engine.VFSRoManager;
import net.ooder.vfs.manager.FolderManager;
import net.ooder.vfs.manager.dbimpl.DBFolderManager;

import java.io.Serializable;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * <p>
 * Title: JDS系统管理系统
 * </p>
 * <p>
 * Description: 消息数据List
 * </p>
 * <p>
 * 可以根据需要动态从数据库中读取消息定义对象
 * </p>
 * <p>
 * Copyright: Copyright (c) 2014
 * </p>
 * <p>
 * Company: www.justdos.net
 * </p>
 * 
 * @author wenzhang
 * @version 1.0
 */
public class DBFolderList extends DbObjectList implements Serializable {

	private static int PREFETCH_SIZE = 30;

	int prefetchIndex = 0;

	/**
	 * use default constructor
	 */
	public DBFolderList() {
		super();
	}

	/**
	 * use default constructor
	 * 
	 * @param c
	 */
	public DBFolderList(Collection c) {
		super(c);
	}

	public DBFolderList(EIFolder[] acts) {
		size = acts.length;

		elementData = new Object[size];
		System.arraycopy(acts, 0, elementData, 0, size);
	}

	/*
	 * (non-Javadoc)
	 * 
	 * @see net.ooder.bpm.engine.database.DbWorkflowList#getWorkflowObject(java.lang.Object)
	 */
	protected EIFolder getObject(Object obj) {
		EIFolder info = (EIFolder) obj;
		EIFolder result=null;
		try {
			result =VFSRoManager.getInstance().getFolderByID(info.getID());
				//DBFolderManager.getInstance().loadFolderByKey(info.getID());
		} catch (VFSFolderNotFoundException e) {
			e.printStackTrace();
		}
		return result;
		
	}

	/**
	 * 这里假设读取操作都是从前向后进行的，所以预读方向都是向后的
	 */
	protected void prepareGet(int index) {
		if (index >= prefetchIndex) {
			// the prefetched objects used up , need load more
			prefetch();
		}
	}

	/**
	 * prefetch the object into cache
	 */
	private void prefetch() {
		int length = prefetchIndex + PREFETCH_SIZE;
		List v = new ArrayList();
		for (; prefetchIndex < length; prefetchIndex++) {
			if (prefetchIndex >= size()) {
				break;
			}
			EIFolder folder = (EIFolder) elementData[prefetchIndex];
			String uuid = folder.getID();
			v.add(uuid);
		}
		FolderManager instManager = DBFolderManager.getInstance();
		instManager.prepareCache(v);
	}

	
	
}
