package net.ooder.vfs.test;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardWatchEventKinds;
import java.nio.file.WatchEvent;
import java.nio.file.WatchKey;
import java.nio.file.WatchService;
import java.util.List;
public class FileListener {

    private static final Logger log = LoggerFactory.getLogger(FileListener.class);

    static void addListener(String path){
	 Path myDir = Paths.get(path);       
	        try {
	           WatchService watcher = myDir.getFileSystem().newWatchService();
	           myDir.register(watcher, StandardWatchEventKinds.ENTRY_CREATE, 
	           StandardWatchEventKinds.ENTRY_DELETE, StandardWatchEventKinds.ENTRY_MODIFY);
	           WatchKey watckKey = watcher.take();
	           List<WatchEvent<?>> events = watckKey.pollEvents();
	           for (WatchEvent event : events) {
	                if (event.kind() == StandardWatchEventKinds.ENTRY_CREATE) {
	                    log.info("Created: {}", event.context().toString());
	                }
	                if (event.kind() == StandardWatchEventKinds.ENTRY_DELETE) {
	                    log.info("Delete: {}", event.context().toString());
	                }
	                if (event.kind() == StandardWatchEventKinds.ENTRY_MODIFY) {
	                    log.info("Modify: {}", event.context().toString());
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