package net.ooder.vfs.right;

import java.util.ArrayList;
import java.util.List;

public enum RightValue {
	//无权限,就是0
	none(0,"禁止访问"),
	//打开,0是2的0次方=1
	open(0,new int[]{1,2,3,4,5,6,7,8,9,10,11,13,14,15,16,17,18},new int[]{13,19},"只读"),
	//创建文件夹
	createFolder(1,new int[]{0},new int[]{},-1,"新建文件夹"),
	//上传
	upload(2,new int[]{0},new int[]{},-1,"上传"),
	//下载
	download(3,new int[]{0},new int[]{},-1,"下载"),
	//编辑
	edit(4,new int[]{0},new int[]{6,7,8,9,10,11,12,24,27},-1,"编辑"),
	//删除
	remove(5,new int[]{0},new int[]{},-1,"删除"),
	//重命名
	rename(6,new int[]{0},new int[]{},-1,"重命名"),
	//移动到
	moveto(7,new int[]{0},new int[]{},-1,"移动到"),
	//复制到
	copyto(8,new int[]{0},new int[]{},-1,"复制到"),
	//锁定
	lock(9,new int[]{0},new int[]{},10,"锁定"),
	//解锁
	unLock(10,new int[]{0},new int[]{},9,"解锁"),
	//订阅
	subscribe(11,new int[]{0},new int[]{},12,"订阅"),
	//取消订阅
	unSubscribe(12,new int[]{0},new int[]{},11,"取消订阅"),
	//属性
	property(13,new int[]{0},new int[]{},-1,"属性"),
	//授权
	authright(14,new int[]{0},new int[]{},-1,"权限设置"),
	//标签
	tag(15,new int[]{0},new int[]{},-1,"标签"),
	//发送
	send(16,new int[]{0},new int[]{},-1,"发送"),
	
	addComment(19,new int[]{0},new int[]{},-1,"评论"),
	//管理员
	admin(17,new int[]{0},new int[]{14},-1,"管理员"),
	//完全控制
	fullcontrol(18,new int[]{0},new int[]{0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,19,20,21,22,23,24,25,26,27},-1,"完全控制"),
	//分享
	share(20,new int[]{0},new int[]{},-1,"分享"),
	//打印
	print(21,new int[]{0},new int[]{},-1,"打印"),
	//协作
	cooperate(22,new int[]{0},new int[]{},-1,"协作"),
	//完成协作
	overCooperate(23,new int[]{0},new int[]{},-1,"完成协作"),
	//还原
	restore(24,new int[]{0},new int[]{},-1,"还原"),
	//协作-更新
	cooperateUpload(25,new int[]{0},new int[]{},-1,"更新"),
	//彻底删除
	shiftDelete(26,new int[]{0},new int[]{},-1,"彻底删除"),
	//还原文件版本
	restoreFileVersion(27,new int[]{0},new int[]{},-1,"还原文件版本");
	
	
	private int rightV;
	
	private String text;
	
	//依赖
	private int[] depends;
	
	//被依赖
	private int[] dependx;
	
	//包含
	private int[] includes;
	
	//互斥
	private int mutex;
	
	RightValue(int rightV,String text){
		this.rightV = rightV;
		this.text = text;
		this.depends = new int[]{};
		this.dependx = new int[]{};
		this.includes = new int[]{};
		this.mutex = -1;
	}
	
	
	RightValue(int rightV,int[] dependx,int[] includes,String text){
		this.rightV = ir(rightV);
		this.dependx = ir(dependx);
		this.includes = ir(includes);
		this.text = text;
		this.mutex = -1;
	}
	
	
	
	/**
	 * 
	 * @param rightV - 自己的权值
	 * @param depends - 依赖的权限
	 * @param includes - 包含的权限
	 * @param mutex - 互斥的权限
	 */
	RightValue(int rightV,int[] depends,int[] includes,int mutex,String text){
		this.rightV = ir(rightV);
		this.depends = ir(depends);
		this.includes = ir(includes);
		this.mutex = ir(mutex);
		this.text =  text;
	}
	
	public int getRightV(){
		return this.rightV;
	}

	
	public int[] getDepends() {
		return depends;
	}
	
	public int[] getDependx() {
		return dependx;
	}

	public int[] getIncludes() {
		return includes;
	}

	public int getMutex() {
		return mutex;
	}

	public String getText() {
		return text;
	}



	/**
	 * 根据总权值计算权限列表
	 * @param rightValue
	 * @return
	 */
	public static List<RightValue> getRightListByRightValue(int rightValue){
		List<RightValue> rights = new ArrayList<RightValue>();
		if(rightValue==0){
			rights.add(RightValue.none);
			return rights;
		}
		RightValue[] thisRights = values();
		for(RightValue right:thisRights){
			if(right==RightValue.none){
				continue;
			}
			if((right.getRightV()&rightValue)==right.getRightV()){
				rights.add(right);
			}
		}
		return rights;
	}
	
	/**
	 * 根据某个权获取权限
	 * @param weight 权
	 * @return
	 */
	public static RightValue getRightValueByWeight(int weight){
		for(RightValue value:values()){
			if(value.getRightV()==weight){
				return value;
			}
		}
		return null;
	}
	
	/**
	 * 根据权限名称获取权限枚举对象
	 * @param weight 权
	 * @return
	 */
	public static RightValue getRightValueByName(String name){
		for(RightValue value:values()){
			if(value.name().equalsIgnoreCase(name)){
				return value;
			}
		}
		return null;
	}
	
	/**
	 * 根据权限名称数组获取权限值数组
	 * @param nameArray 
	 * @return int[]
	 * @author Hongye.Lv
	 */
	public static int[] getIntArrayByNameArray(String[] nameArray){
		RightValue right = null;
		int rightValue[] = new int[nameArray.length];
		// 获取权限数组
		for (int i = 0; i < nameArray.length; i++) {
			right = RightValue.getRightValueByName(nameArray[i]);
			rightValue[i] = right.getRightV();
		}
		return rightValue;
	}
	
	/**
	 * 增加权限
	 * @param oldTotalRightV - 现有的总权值
	 * @param rightv - 增加的
	 * @return
	 */
	public static int addRight(int oldTotalRightV,int[] addRightV){
		for(int v : addRightV){
			RightValue value = getRightValueByWeight(v);
			if(value!=null){
				//如果是禁止访问处理方式
				if(value==RightValue.none){
					oldTotalRightV &= value.getRightV();
					return oldTotalRightV;
				}
				oldTotalRightV |= value.getRightV();
				//依赖关系处理
				int[] depends = value.getDepends();
				if(depends!=null){
					for(int dependV : depends){
						oldTotalRightV |= dependV;
					}
				}
				
				int[] includes = value.getIncludes();
				//包含关系
				if(includes!=null){
					for(int include : includes){
						oldTotalRightV |= include;
					}
				}
				
				
				//互斥
				int metux = value.getMutex();
				if(metux!=-1){
					//如果存在metux
					//if((oldTotalRightV&metux)==metux){
						//oldTotalRightV &= ~metux;
					oldTotalRightV = oldTotalRightV & (~metux);
					//}
				}
				
			}
			
		}
		return oldTotalRightV;
	}
	
	/**
	 * 删除权限
	 * @param oldTotalRightV - 现有的总权值
	 * @param rightv - 增加的
	 * @return
	 */
	public static int deleteRight(int oldTotalRightV,int[] addRightV){
		for(int v : addRightV){
			RightValue value = getRightValueByWeight(v);
			if(value!=null){
				//oldTotalRightV &= ~value.getRightV();
				oldTotalRightV = oldTotalRightV & (~value.getRightV());
				
				int[] dependx = value.getDependx();
				//依赖关系处理
				if(dependx!=null){
					for(int dependX : dependx){
						//oldTotalRightV &= ~dependX;
						oldTotalRightV = oldTotalRightV & (~dependX);
					}
				}
				
				
				//包含关系
				for(int includes : value.getIncludes()){
					oldTotalRightV = oldTotalRightV & (~includes);
				}
				
				//互斥
				int metux = value.getMutex();
				if(metux!=-1){
					oldTotalRightV |= metux;
				}
				
			}
			
		}
		return oldTotalRightV;
	}
	
	
	public int removeRight(){
		return -1;
	}
	
	/**
	 * 计算权值
	 * @param num
	 * @return
	 */
	private static int ir(int num){
		int a = ((Double) Math.pow(2, num)).intValue();
		return a;
	}
	
	private static int[] ir(int num[]){
		int a[] = new int[num.length];
		for(int i=0;i<num.length;i++){
			a[i] = (((Double) Math.pow(2, num[i])).intValue());
		}
		return a;
	}
	
}
