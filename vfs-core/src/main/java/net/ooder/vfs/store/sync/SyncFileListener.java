package net.ooder.vfs.store.sync;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.file.*;
import java.util.List;

public class SyncFileListener {

    private static final Logger log = LoggerFactory.getLogger(SyncFileListener.class);

    static void addListener(String path) {
        Path myDir = Paths.get(path);
        try {
            WatchService watcher = myDir.getFileSystem().newWatchService();
            myDir.register(watcher, StandardWatchEventKinds.ENTRY_CREATE,
                    StandardWatchEventKinds.ENTRY_DELETE, StandardWatchEventKinds.ENTRY_MODIFY);
            WatchKey watckKey = watcher.take();
            List<WatchEvent<?>> events = watckKey.pollEvents();
            for (WatchEvent event : events) {
                if (event.kind() == StandardWatchEventKinds.ENTRY_CREATE) {
                    Path cpath = Paths.get(myDir.toFile().getAbsolutePath() + "/" + event.context().toString());
                    log.info("Created: {}", event.context().toString());
                    // SyncFactory.getLocalService(cpath).execute(new SyncStoreUPLoadTask(new MD5InputStream(new FileInputStream(cpath.toFile()))));
                }

            }
            addListener(path);

        } catch (Exception e) {
            log.error("Error: {}", e.toString());
        }
    }

    public static void main(String[] args) {
        addListener("C:/test1");

    }
}