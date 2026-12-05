package net.ooder.vfs.right;

public class NoRightException extends Exception {
    String objectName;
	public NoRightException(){
		
	}
	
	public NoRightException(String name){
        this(name, null);
	}

    public NoRightException(String name, String objectName){
        super(name);
        this.objectName = objectName;
    }

    public String getObjectName() {
        return objectName;
    }

    public void setObjectName(String objectName) {
        this.objectName = objectName;
    }
}
