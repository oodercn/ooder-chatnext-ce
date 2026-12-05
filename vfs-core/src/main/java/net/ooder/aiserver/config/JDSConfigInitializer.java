package net.ooder.aiserver.config;

import net.ooder.common.CommonConfig;
import net.ooder.common.property.Properties;
import net.ooder.config.JDSConfig;
import net.ooder.server.JDSServer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.ConfigurableEnvironment;

public class JDSConfigInitializer implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    private static final Logger log = LoggerFactory.getLogger(JDSConfigInitializer.class);

    @Override
    public void initialize(ConfigurableApplicationContext applicationContext) {
        ConfigurableEnvironment env = applicationContext.getEnvironment();
        try {
            Properties props = new Properties();
            String jdsHome = env.getProperty("ooder.jds.home", System.getProperty("user.home") + "/.ooder/aiserver");
            String configName = env.getProperty("ooder.jds.config-name", "cluster");
            String serverPort = env.getProperty("ooder.server.port", env.getProperty("server.port", "9004"));
            String serverUrl = env.getProperty("ooder.server.url", "http://127.0.0.1:" + serverPort );

            props.setProperty("JDSHome", jdsHome);
            props.setProperty("jds.home", jdsHome);
            props.setProperty("jds.config-name", configName);
            props.setProperty("configName", configName);
            props.setProperty("server.url", serverUrl);
            props.setProperty("server.port", serverPort);
            props.setProperty("cluster.enabled", env.getProperty("ooder.cluster.enabled", "false"));
            props.setProperty("session.enabled", env.getProperty("ooder.session.enabled", "false"));
            props.setProperty("cache.enabled", env.getProperty("ooder.cache.enabled", "false"));
            props.setProperty("user.server-url", env.getProperty("ooder.user.server-url", serverUrl));
            props.setProperty("user.system-code", env.getProperty("ooder.user.system-code", "aiserver"));
            props.setProperty("user.offline", env.getProperty("ooder.user.offline", "true"));

            // ★ B′1(2026-09-13): 会话层 Redis 化接线（bpm-server 经此类委托初始化）——
            //   门控开启(-Dooder.session.redis.enabled=true) 时 JDSServer 会话四缓存落共享 Redis。
            net.ooder.server.JdsSessionRedisConfig.apply(props);

            CommonConfig.initForTest(props);
            JDSConfig.initForTest(props);

            try {
                JDSServer.setMockMode(true);
            } catch (Exception e) {
                log.error("JDSServer.setMockMode failed (non-critical): {}", e.getMessage());
            }

            log.info("JDSConfig initialized successfully via ApplicationContextInitializer");
        } catch (Exception e) {
            log.error("Failed to initialize JDSConfig: {}", e.getMessage());
            e.printStackTrace();
            throw new RuntimeException("Failed to initialize JDSConfig", e);
        }
    }
}
