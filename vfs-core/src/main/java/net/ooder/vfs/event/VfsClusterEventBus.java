package net.ooder.vfs.event;

import com.alibaba.fastjson2.JSON;
import net.ooder.event.UnifiedEvent;
import net.ooder.event.UnifiedEventBus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;
import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

/**
 * ★ VFS 节点(MESSAGE_AGENT 域外)轻量集群事件总线 —— 把 VFS 节点产生的 folder/file 事件桥接到 MQTT。
 *
 * <p>拆分部署下 vfs-namenode/vfs-store 会发射 VFS 事件（VfsDiskServiceImpl → VfsEventPublisher），
 * 但进程内无 {@link net.ooder.event.ClusterEventBusImpl}（net.ooder.event 不在 vfs-core 编译范围），
 * 导致 {@code hasUnifiedEventBus=false} —— VFS 事件未入集群总线。</p>
 *
 * <p>本类以 {@code UnifiedEventBus} 实现接入 {@code VfsEventAutoConfiguration}（其 @Autowired(required=false)
 * 自动注入），把 VFS 事件发布到 MQTT（{@code ooder/event/VFS/...}），使跨节点可消费。</p>
 *
 * <p>开关 {@code ooder.event.vfs-bus.enabled=true}（仅 vfs-namenode/vfs-store 开启；
 * aiserver 等已有 ClusterEventBusImpl 的进程不开启，避免同一进程出现两个 UnifiedEventBus bean）。</p>
 */
@Component
@ConditionalOnProperty(name = "ooder.event.vfs-bus.enabled", havingValue = "true")
public class VfsClusterEventBus implements UnifiedEventBus {

    private static final Logger log = LoggerFactory.getLogger(VfsClusterEventBus.class);

    @Value("${ooder.event.mqtt.enabled:false}")
    private boolean mqttEnabled;

    @Value("${ooder.event.mqtt.broker-url:}")
    private String mqttBrokerUrl;

    @Value("${ooder.event.mqtt.username:}")
    private String mqttUsername;

    @Value("${ooder.event.mqtt.password:}")
    private String mqttPassword;

    @Value("${server.port:0}")
    private String serverPort;

    private volatile Object mqttTransport;
    private volatile Method mqttPublishMethod;
    private volatile boolean mqttConnected;

    private final ConcurrentHashMap<String, Consumer<UnifiedEvent>> subscribers = new ConcurrentHashMap<>();

    @PostConstruct
    public void init() {
        if (!mqttEnabled || mqttBrokerUrl == null || mqttBrokerUrl.isEmpty()) {
            log.info("[VfsClusterEventBus] MQTT disabled (ooder.event.mqtt.enabled=false), VFS events not bridged");
            return;
        }
        try {
            Class<?> clazz = Class.forName("net.ooder.msg.mqtt.event.MqttEventTransport");
            mqttTransport = clazz.getDeclaredConstructor().newInstance();
            Method connect = clazz.getMethod("connect", String.class, String.class, String.class, String.class);
            Method subscribe = clazz.getMethod("subscribe", String.class);
            mqttPublishMethod = clazz.getMethod("publish", String.class, String.class);
            Method addHandler = clazz.getMethod("addHandler", BiConsumer.class);
            boolean ok = (Boolean) connect.invoke(mqttTransport, mqttBrokerUrl,
                    getNodeId() + "-vfs", mqttUsername, mqttPassword);
            if (!ok) {
                log.warn("[VfsClusterEventBus] MQTT broker connect failed, VFS events not bridged");
                return;
            }
            addHandler.invoke(mqttTransport, (BiConsumer<String, String>) this::onMqttMessage);
            subscribe.invoke(mqttTransport, "ooder/event/#");
            mqttConnected = true;
            log.info("[VfsClusterEventBus] MQTT bridged: broker={}, nodeId={}-vfs", mqttBrokerUrl, getNodeId());
        } catch (ClassNotFoundException e) {
            log.info("[VfsClusterEventBus] MqttEventTransport not in classpath, VFS events not bridged");
        } catch (Exception e) {
            log.warn("[VfsClusterEventBus] MQTT bridge init failed (non-fatal): {}", e.getMessage());
        }
    }

    private void onMqttMessage(String topic, String payload) {
        try {
            UnifiedEvent event = JSON.parseObject(payload, UnifiedEvent.class);
            if (event == null) {
                return;
            }
            String key = event.getCategory() + ":" + event.getEventType();
            Consumer<UnifiedEvent> sub = subscribers.get(key);
            if (sub == null) {
                sub = subscribers.get(event.getCategory());
            }
            if (sub != null) {
                sub.accept(event);
            }
        } catch (Exception e) {
            log.debug("[VfsClusterEventBus] MQTT message parse failed: {}", e.getMessage());
        }
    }

    @Override
    public void publish(UnifiedEvent event) {
        if (event == null) {
            return;
        }
        publishLocal(event);
        publishCluster(event);
    }

    @Override
    public void publishLocal(UnifiedEvent event) {
        if (event == null) {
            return;
        }
        String key = event.getCategory() + ":" + event.getEventType();
        Consumer<UnifiedEvent> sub = subscribers.get(key);
        if (sub == null) {
            sub = subscribers.get(event.getCategory());
        }
        if (sub != null) {
            try {
                sub.accept(event);
            } catch (Exception e) {
                log.debug("[VfsClusterEventBus] local subscriber error: {}", e.getMessage());
            }
        }
    }

    @Override
    public void publishCluster(UnifiedEvent event) {
        if (event == null || !mqttConnected || mqttTransport == null || mqttPublishMethod == null) {
            return;
        }
        try {
            event.setSourceNodeId(getNodeId());
            String topic = "ooder/event/" + event.getCategory() + "/" + event.getEventType();
            mqttPublishMethod.invoke(mqttTransport, topic, JSON.toJSONString(event));
            log.info("[VfsClusterEventBus] VFS event published to MQTT: topic={}, type={}, path={}, action={}",
                    topic, event.getEventType(), event.getPayload().get("path"), event.getPayload().get("action"));
        } catch (Exception e) {
            log.warn("[VfsClusterEventBus] MQTT publish failed: {}", e.getMessage());
        }
    }

    @Override
    public void subscribe(String category, String eventType, Consumer<UnifiedEvent> subscriber) {
        subscribers.put(category + ":" + eventType, subscriber);
    }

    @Override
    public void subscribe(String category, Consumer<UnifiedEvent> subscriber) {
        subscribers.put(category, subscriber);
    }

    @Override
    public void unsubscribe(String category, String eventType, Consumer<UnifiedEvent> subscriber) {
        subscribers.remove(category + ":" + eventType, subscriber);
    }

    @Override
    public void registerClusterEndpoint(String endpointPath) {
        log.info("[VfsClusterEventBus] endpoint registration ignored: {}", endpointPath);
    }

    @Override
    public String getNodeId() {
        try {
            return java.net.InetAddress.getLocalHost().getHostName() + ":" + serverPort;
        } catch (Exception e) {
            return "vfs-node-" + serverPort;
        }
    }

    @Override
    public boolean isClusterAvailable() {
        return mqttConnected;
    }
}
