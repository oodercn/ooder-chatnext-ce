package net.ooder.vfs.store.manager.index;

import net.ooder.annotation.JLuceneIndex;
import net.ooder.common.JDSException;
import net.ooder.common.Condition;
import net.ooder.index.config.IndexConfigFactroy;
import net.ooder.index.service.IndexService;
import net.ooder.jds.core.esb.EsbUtil;

import java.lang.reflect.InvocationTargetException;
import java.util.ArrayList;
import java.util.List;

public class CtFileIndexFactory {
    static CtFileIndexFactory cacheManager;

    public static final String THREAD_LOCK = "Thread Lock";

    private final IndexConfigFactroy configFactory;

    public static CtFileIndexFactory getInstance() {
        if (cacheManager == null) {
            synchronized (THREAD_LOCK) {
                cacheManager = new CtFileIndexFactory();
            }
        }
        return cacheManager;
    }


    public List<FileObjectIndex> searchDataIndex(Condition<FileConditionKey, FileObjectIndex> condition) {
        List<FileObjectIndex> indexs = new ArrayList<>();
        try {
            indexs = getService().search(condition).get();
        } catch (JDSException e) {
            e.printStackTrace();
        }
        return indexs;
    }

    public void addIndex(JLuceneIndex index) {
        try {
            getService().addIndex(configFactory.getJLuceneConfig(index));
        } catch (IllegalAccessException e) {
            e.printStackTrace();
        } catch (InvocationTargetException e) {
            e.printStackTrace();
        } catch (InstantiationException e) {
            e.printStackTrace();
        }
    }

    public void deleteIndex(JLuceneIndex index) {
        try {
            getService().deleteIndex(configFactory.getJLuceneConfig(index));
        } catch (IllegalAccessException e) {
            e.printStackTrace();
        } catch (InvocationTargetException e) {
            e.printStackTrace();
        } catch (InstantiationException e) {
            e.printStackTrace();
        }
    }

    public IndexService getService() {
        IndexService service = EsbUtil.parExpression(IndexService.class);
        return service;
    }

    CtFileIndexFactory() {
        this.configFactory = IndexConfigFactroy.getInstance();
    }
}
