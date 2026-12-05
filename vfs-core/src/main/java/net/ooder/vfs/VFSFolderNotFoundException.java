package net.ooder.vfs;

public class VFSFolderNotFoundException extends Exception {

    public VFSFolderNotFoundException() {
        super();
    }

    public VFSFolderNotFoundException(String message) {
        super(message);
    }

    public VFSFolderNotFoundException(String message, Throwable cause) {
        super(message, cause);
    }

    public VFSFolderNotFoundException(Throwable cause) {
        super(cause);
    }
}
