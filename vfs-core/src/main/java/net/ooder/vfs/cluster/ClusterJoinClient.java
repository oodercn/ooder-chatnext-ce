package net.ooder.vfs.cluster;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;

import net.ooder.cluster.udp.HeardInfo;
import net.ooder.sc.client.registration.AbstractClusterJoinClient;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 轻量集群接入客户端（G7 全节点接入，通道 B）—— **Spring 外壳**。
 *
 * <p>★ 2026-10-13（S4 外壳迁移 2/4）：骨架（令牌解析 配置→文件→三段式引导 / {@code nodeId}
 * 与账号推导 / 节点体与登录体组装 / 心跳调度 / 停机置离线 / 能力串委派
 * {@code PeerTypeRoles.capabilities}）已下沉到 SDK 的 {@link AbstractClusterJoinClient}。
 * 本类只保留 Spring {@code @Value} 装配与 **vfs 特例**：
 * <ul>
 *   <li>{@code VFS_* 优先 → ooder.cluster.* 回退} 的嵌套占位符配置（2026-08-30 修正，勿动）；</li>
 *   <li>节点体额外键 {@code broadcastPort=9001} / {@code hostName=本机名}（登录体不带，与原实现一致）；</li>
 *   <li>UDP 心跳面（GET {@code /api/cluster/udp-server} 发现 + 30s 节点级心跳，2026-08-30 归一），
 *       启动挂在注册成功之后、停机经骨架 {@code onStopping()} 先于置离线。</li>
 * </ul>
 * 迁移前后行为逐字一致：同接入顺序（login → join-link → 直注册）、同请求键集、同 reporter 门控、
 * 同能力串值（原薄委派能力方法已随骨架收口删除）。</p>
 *
 * <p>拆分节点（vfs-store/vfs-namenode 等）通过 aiserver 集群管理面注册/心跳/停机：
 * {@code POST /api/cluster/nodes → PUT /nodes/{nodeId}/heartbeat → PUT /nodes/{nodeId}/status}。</p>
 *
 * <p><b>组合而非继承</b>：本类配置经 {@code @Value} 在构造之后注入，而骨架在构造器即定死
 * {@code nodeId} —— 故在 {@code start()} 时懒建骨架实例（与 lucene-server / im-ai 同姿势；
 * agent-sdk-core 因有独立 Properties bean 可构造器注入，为试点用的继承式）。</p>
 */
@Component("vfsClusterAgent")
public class ClusterJoinClient implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(ClusterJoinClient.class);

    // ★ 2026-08-30: 配置键改为「VFS_* 优先 → ooder.cluster.* 回退」的嵌套占位符。
    //   此前只读 VFS_CLUSTER_*，导致 vfs-namenode / vfs-store / org-server 各自 yml 中
    //   已写好的 ooder.cluster.* 配置全部成为"死配置"（org-server 更因未被
    //   @ComponentScan 覆盖而彻底掉线：cluster_node 表中节点被心跳清理删除）。
    //   回退后：vfs 两服务与 org-server 均可直接用 yml 的 ooder.cluster.* 接入集群。
    @Value("${VFS_CLUSTER_AGENT_ENABLED:${ooder.cluster.agent-enabled:false}}")
    private boolean agentEnabled;

    @Value("${VFS_CLUSTER_BOOTSTRAP_URL:${ooder.cluster.bootstrap-url:http://127.0.0.1:9004}}")
    private String bootstrapUrl;

    @Value("${VFS_CLUSTER_ROLE:${ooder.cluster.role:END_AGENT}}")
    private String role;

    @Value("${VFS_CLUSTER_NODE_NAME:${ooder.cluster.node-name:}}")
    private String nodeName;

    @Value("${VFS_CLUSTER_SERVICE_PORT:${ooder.cluster.service-port:0}}")
    private int servicePort;

    @Value("${server.port:0}")
    private int resolvedPort;

    @Value("${spring.application.name:app}")
    private String applicationName;

    @Value("${VFS_CLUSTER_ADVERTISED_HOST:${ooder.cluster.advertised-host:}}")
    private String advertisedHost;

    // ★ E5-3: join-link 统一接入（FIX-6）。配置了 join-link 则经 POST /api/cluster/join 鉴权接入，
    //   否则回退 POST /api/cluster/nodes 直注册（对齐 lucene-server / agent-sdk 版接入顺序）。
    @Value("${VFS_CLUSTER_JOIN_LINK:${ooder.cluster.join-link:}}")
    private String joinLink;

    @Value("${VFS_CLUSTER_ID:${ooder.cluster.cluster-id:default}}")
    private String clusterId;

    // ===== ★ 2026-10-04（S2）：凭据与三段式引导 =====
    @Value("${VFS_CLUSTER_ADMIN_TOKEN:${ooder.cluster.admin-token:}}")
    private String adminToken;

    @Value("${VFS_CLUSTER_NODE_TOKEN:${ooder.cluster.node-token:}}")
    private String nodeToken;

    @Value("${VFS_CLUSTER_NODE_TOKEN_FILE:${ooder.cluster.node-token-file:}}")
    private String nodeTokenFile;

    @Value("${VFS_CLUSTER_ONBOARDING_TICKET:${ooder.cluster.onboarding-ticket:}}")
    private String onboardingTicket;

    @Value("${VFS_CLUSTER_ACCOUNT:${ooder.cluster.account:}}")
    private String accountConfig;

    // ★ 2026-08-30: 注册成功后从管理面 GET /api/cluster/udp-server 获取独立部署 UDPServer 的
    //   地址+端口，随后发起节点级 UDP 心跳（HeardInfo{sessionId="node:"+nodeId}）。
    //   节点在线状态权威归 ClusterService(HTTP SWIM)；UDP 心跳仅探测通道可达性。
    @Value("${VFS_CLUSTER_UDP_HEARTBEAT_ENABLED:${ooder.cluster.udp.heartbeat-enabled:true}}")
    private boolean udpHeartbeatEnabled;

    private static final long UDP_HEARTBEAT_INTERVAL_MS = 30000;

    private volatile String udpServerHost;
    private volatile int udpServerPort = -1;
    private DatagramSocket udpHeartbeatSocket;
    private ScheduledExecutorService udpHeartbeatScheduler;

    private final RestTemplate restTemplate;

    /** ★ S4：骨架实例（start 时懒建 —— @Value 注入发生在构造之后）。 */
    private AbstractClusterJoinClient join;

    public ClusterJoinClient() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(3000);
        factory.setReadTimeout(3000);
        this.restTemplate = new RestTemplate(factory);
    }

    @Override
    public boolean isAutoStartup() {
        return agentEnabled;
    }

    @Override
    public int getPhase() {
        return Integer.MAX_VALUE;
    }

    @Override
    public boolean isRunning() {
        return join != null && join.isRunning();
    }

    @Override
    public synchronized void start() {
        if (!agentEnabled || (join != null && join.isRunning())) {
            return;
        }
        join().start();
    }

    @Override
    public synchronized void stop() {
        if (join != null) {
            join.stop();
        }
    }

    @Override
    public void stop(Runnable callback) {
        stop();
        callback.run();
    }

    /** 懒建骨架：把 @Value 注入的配置映射为 {@link AbstractClusterJoinClient.Config}，并挂 vfs 特例。 */
    private synchronized AbstractClusterJoinClient join() {
        if (join == null) {
            this.join = new AbstractClusterJoinClient(new AbstractClusterJoinClient.Config()
                    .bootstrapUrl(bootstrapUrl)
                    .joinLink(joinLink)
                    .role(role)
                    .nodeName(nodeName)
                    .applicationName(applicationName)
                    .servicePort(servicePort)
                    .resolvedPort(resolvedPort)
                    .advertisedHost(advertisedHost)
                    .domainId("default")
                    .orgId("ooder")
                    .clusterId(clusterId)
                    .adminToken(adminToken)
                    .nodeToken(nodeToken)
                    .nodeTokenFile(nodeTokenFile)
                    .onboardingTicket(onboardingTicket)
                    .account(accountConfig)) {

                @Override
                protected boolean enabled() {
                    return agentEnabled;
                }

                /** 节点体追加 vfs 特有键（登录体不带，与原实现逐字一致）。 */
                @Override
                protected Map<String, Object> buildNode() {
                    Map<String, Object> node = super.buildNode();
                    node.put("broadcastPort", "9001");
                    node.put("hostName", localHostName());
                    return node;
                }

                /**
                 * 注册后置：骨架默认（心跳 + SC_NODE 台账）之后，发起 UDP 心跳 —— 顺序与原实现一致
                 * （SC 台账先于 UDP 发现）。
                 */
                @Override
                protected void afterRegister() {
                    super.afterRegister();
                    if (udpHeartbeatEnabled) {
                        discoverUdpServer(baseUrl());
                        startUdpHeartbeat();
                    }
                }

                /** 停机前置：先停 UDP 心跳（原实现先 UDP 后 markOffline，骨架 onStopping 先于置离线）。 */
                @Override
                protected void onStopping() {
                    stopUdpHeartbeat();
                }
            };
        }
        return join;
    }

    // ==================== 节点级 UDP 心跳（2026-08-30 归一） ====================

    /**
     * 向 cluster 管理面获取独立部署 UDPServer 的实际地址+端口（GET /api/cluster/udp-server）。
     * enabled=false（未部署独立 UDPServer）时保持 udpServerPort=-1，跳过 UDP 心跳。
     */
    private void discoverUdpServer(String base) {
        try {
            String resp = restTemplate.getForObject(base + "/api/cluster/udp-server", String.class);
            if (resp == null) {
                return;
            }
            JSONObject json = JSON.parseObject(resp);
            JSONObject data = json.getJSONObject("data");
            if (data != null && Boolean.TRUE.equals(data.getBoolean("enabled"))) {
                this.udpServerHost = data.getString("host");
                this.udpServerPort = Integer.parseInt(data.getString("port"));
                log.info("[ClusterAgent] UDPServer discovered host={}, port={}", udpServerHost, udpServerPort);
            } else {
                log.info("[ClusterAgent] 集群未部署独立 UDPServer，跳过节点级 UDP 心跳");
            }
        } catch (Exception e) {
            log.warn("[ClusterAgent] 获取 UDPServer 地址失败（不影响 HTTP 心跳）: {}", e.getMessage());
        }
    }

    /** 节点级 UDP 心跳：HeardInfo{sessionId="node:"+nodeId, userid=nodeId, systemCode=role}，30s 间隔。 */
    private void startUdpHeartbeat() {
        if (udpServerPort <= 0 || udpServerHost == null || udpServerHost.trim().isEmpty()) {
            return;
        }
        try {
            this.udpHeartbeatSocket = new DatagramSocket();
        } catch (Exception e) {
            log.warn("[ClusterAgent] 创建 UDP 心跳 socket 失败: {}", e.getMessage());
            return;
        }
        final String host = udpServerHost.trim();
        final int port = udpServerPort;
        final String nodeId = join().getNodeId();
        udpHeartbeatScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "cluster-agent-udp-heartbeat");
            t.setDaemon(true);
            return t;
        });
        udpHeartbeatScheduler.scheduleAtFixedRate(() -> {
            try {
                HeardInfo info = new HeardInfo();
                info.setSessionId("node:" + nodeId);
                info.setUserid(nodeId);
                info.setSystemCode(role);
                String payload = java.net.URLEncoder.encode(JSON.toJSONString(info), "utf-8");
                byte[] bytes = payload.getBytes();
                DatagramPacket packet = new DatagramPacket(bytes, bytes.length, InetAddress.getByName(host), port);
                if (udpHeartbeatSocket != null && !udpHeartbeatSocket.isClosed()) {
                    udpHeartbeatSocket.send(packet);
                }
            } catch (Exception e) {
                log.debug("[ClusterAgent] UDP 心跳发送失败: {}", e.getMessage());
            }
        }, UDP_HEARTBEAT_INTERVAL_MS, UDP_HEARTBEAT_INTERVAL_MS, TimeUnit.MILLISECONDS);
        log.info("[ClusterAgent] 节点级 UDP 心跳已启动 → {}:{} (每 {}ms)", host, port, UDP_HEARTBEAT_INTERVAL_MS);
    }

    private void stopUdpHeartbeat() {
        if (udpHeartbeatScheduler != null) {
            udpHeartbeatScheduler.shutdownNow();
        }
        if (udpHeartbeatSocket != null && !udpHeartbeatSocket.isClosed()) {
            udpHeartbeatSocket.close();
        }
    }

    private String localHostName() {
        try {
            return InetAddress.getLocalHost().getHostName();
        } catch (Exception e) {
            return "";
        }
    }
}
