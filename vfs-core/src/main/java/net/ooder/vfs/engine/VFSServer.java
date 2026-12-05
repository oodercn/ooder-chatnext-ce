
package net.ooder.vfs.engine;

import net.ooder.common.JDSConstants;
import net.ooder.common.JDSException;
import net.ooder.common.logging.Log;
import net.ooder.common.logging.LogFactory;
import net.ooder.common.util.ClassUtility;
import net.ooder.config.CApplication;
import net.ooder.engine.JDSSessionHandle;
import net.ooder.server.JDSClientService;
import net.ooder.server.JDSServer;
import net.ooder.common.ConfigCode;
import net.ooder.vfs.engine.event.VFSEventControl;
import net.ooder.vfs.service.VFSClient;
import net.ooder.vfs.service.impl.VFSClientImpl;

import java.util.HashMap;
import java.util.Map;

/**
 * <p>
 * Title: JDS管理系统
 * </p>
 * <p>
 * Description: JDS服务器。主要用于处理引擎的启动及初始化配置取得存储客户端服务接口实现等方法。
 * </p>
 * <p>
 * Copyright: Copyright (c) 2014
 * </p>
 * <p>
 * Company: www.justdos.net
 * </p>
 *
 * @author wenzhang li
 * @version 2.0
 */
public class VFSServer {

    private static final Log logger = LogFactory.getLog(JDSConstants.CONFIG_KEY, VFSServer.class);

    // 存储服务的单例引用
    private static VFSServer instance;
    //
//    // 应用与数据引擎映射
//    private static Map<String, VFSEngine> vfsEngines = new HashMap<String, VFSEngine>();
//
    // 应用与存储引擎映射
    public static Map<JDSSessionHandle, Map<String, VFSClient>> vfsServiceMap = new HashMap<JDSSessionHandle, Map<String, VFSClient>>();

    private JDSServer jdsServer;

    private Map<ConfigCode, CApplication> applicationMap;

    private VFSRoManager roVfsManager;

    private VFSServer() throws JDSException {
        this.jdsServer = JDSServer.getInstance();
        this.applicationMap = JDSServer.getClusterClient().getApplicationMap();
        this.init();

    }

    /**
     * 取得JDSServer服务器的单例实现
     *
     * @return
     * @throws JDSException
     */
    public static VFSServer getInstance() throws JDSException {

        if (instance == null) {
            if (instance == null) {
                instance = new VFSServer();
            }
        }

        return instance;
    }

    /**
     * 存储引擎服务器初始化方法
     *
     * @throws JDSException
     */
    private void init() throws JDSException {
        logger.info("VFSServer starting ...");
        VFSEventControl ec = VFSEventControl.getInstance();
        this.roVfsManager = VFSRoManager.getInstance();
        roVfsManager.init();
        initSubSystem();
        logger.info("VFSServer end ...");
    }

    public void initSubSystem() throws JDSException {

    }

    public VFSClient getVFSService(JDSSessionHandle sessionHandle, ConfigCode configCode) throws JDSException {
        JDSClientService client = jdsServer.getJDSClientService(sessionHandle, configCode);

        if (client == null) {
            throw new JDSException("Session invalid error!", JDSException.NOTLOGINEDERROR);
        }

        return getVFSService(client);
    }


    public static VFSEventControl getEventControl() throws JDSException {
        if (!JDSServer.started) {
            throw new JDSException("JDSServer not started!", JDSException.SERVERNOTSTARTEDERROR);
        }
        return VFSEventControl.getInstance();
    }

    /**
     * 根据客户端服务取得管理服务对象，该VFSClientService已自动连接（connect），如果未找到该应用相应的AdminService配置，则返回null。
     *
     * @param client 客户端服务
     * @return
     * @throws JDSException
     */
    public VFSClient getVFSService(JDSClientService client) throws JDSException {
        if (client == null) {
            throw new JDSException("Session invalid error!", JDSException.NOTLOGINEDERROR);
        }

        JDSSessionHandle sessionHandle = client.getSessionHandle();
        String systemCode = client.getSystemCode();
        VFSClient vfsService = null;
        Map vfsClients = (Map) vfsServiceMap.get(sessionHandle);
        if (vfsClients == null) {
            vfsClients = new HashMap();
            vfsServiceMap.put(sessionHandle, vfsClients);
        }
        // 如果已经有该AdminService则直接返回之。
        if ((vfsService = (VFSClient) vfsClients.get(systemCode)) != null) {
            return vfsService;
        } else { // 否则，新建一个，然后放入该sessionHandle所对应的adminServiceMap中
            CApplication app = applicationMap.get(systemCode);


            if (app != null) {
                String vfsServiceClassName = null;
                if (app.getVfsService() != null) {
                    vfsServiceClassName = app.getVfsService().getImplementation();
                }
                // 如果没有配置该应用的AdminService，则返回空。
                if (vfsServiceClassName != null && !vfsServiceClassName.equals("")) {
                    try {
                        vfsService = (VFSClient) ClassUtility.loadClass(vfsServiceClassName).newInstance();
                    } catch (ClassNotFoundException cnfe) {
                        throw new JDSException("vfsService class '" + vfsServiceClassName + "' not found.", cnfe, JDSException.LOADADMINSERVICEERROR);
                    } catch (IllegalAccessException iae) {
                        throw new JDSException("", iae, JDSException.LOADADMINSERVICEERROR);
                    } catch (InstantiationException ie) {
                        throw new JDSException("", ie, JDSException.LOADADMINSERVICEERROR);
                    } catch (ClassCastException cce) {
                        throw new JDSException("AdminService must implement net.ooder.bpm.engine.AdminService interface.", cce,
                                JDSException.LOADADMINSERVICEERROR);
                    }
                }
            }


            if (vfsService == null) {
                vfsService = new VFSClientImpl();
            }

            vfsService.setSystemCode(systemCode);
            vfsService.setClientService(client);
            vfsService.connect(client.getConnectInfo());
            vfsClients.put(systemCode, vfsService);

            return vfsService;
        }
    }

}
