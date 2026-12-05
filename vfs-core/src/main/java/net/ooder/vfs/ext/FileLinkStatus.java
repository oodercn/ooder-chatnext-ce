/*
 *@(#)FileLinkStatus.java 2013-7-25
 *
 *Copyright (c) CSS-CA  LTD. All rights reserved. 
 */
package net.ooder.vfs.ext;

/**
 * FileLinkStatus
 * 
 * @Author zhang xu
 * @Date <2013-7-25>
 * @version <1.0>
 * 
 */
public enum FileLinkStatus {

	RUN("文件协作中"), END("文件协作结束");

	/**
	 * FileLinkStatus
	 * 
	 * @param desc
	 */
	private FileLinkStatus(String desc) {
		this.desc = desc;
	}

	/**
	 * 用于描述
	 */
	private String desc;

	public String getDesc() {
		return desc;
	}

	public void setDesc(String desc) {
		this.desc = desc;
	}

}
