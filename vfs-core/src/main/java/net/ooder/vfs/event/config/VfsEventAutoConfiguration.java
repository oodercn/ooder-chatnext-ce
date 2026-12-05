package net.ooder.vfs.event.config;

import net.ooder.event.UnifiedEventBus;
import net.ooder.vfs.engine.event.VFSEventControl;
import net.ooder.vfs.event.VfsEventPublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class VfsEventAutoConfiguration {

    private static final Logger log = LoggerFactory.getLogger(VfsEventAutoConfiguration.class);

    @Bean
    public VfsEventPublisher vfsEventPublisher(@Autowired(required = false) net.ooder.sdk.api.event.EventBus eventBus,
                                                @Autowired(required = false) UnifiedEventBus unifiedEventBus) {
        log.info("=== VfsEventAutoConfiguration: Initializing VfsEventPublisher ===");
        log.info("EventBus: {}, UnifiedEventBus: {}",
            eventBus != null ? eventBus.getClass().getSimpleName() : "null",
            unifiedEventBus != null ? unifiedEventBus.getClass().getSimpleName() : "null");
        VfsEventPublisher publisher = VfsEventPublisher.initialize(eventBus);
        if (unifiedEventBus != null) {
            publisher.setUnifiedEventBus(unifiedEventBus);
            // ★ 2026-09-03: VFS 引擎事件（VFSEventControl）与业务事件（VfsEventPublisher）共用同一
            //   统一事件总线——旧 UDP 转发通道移除后，引擎事件统一经 MQTT(ooder/event/VFS/*)发布。
            VFSEventControl.setUnifiedEventBus(unifiedEventBus);
        }
        log.info("VfsEventPublisher initialized: hasEventBus={}, hasUnifiedEventBus={}",
            publisher.hasEventBus(), publisher.hasUnifiedEventBus());
        return publisher;
    }
}
