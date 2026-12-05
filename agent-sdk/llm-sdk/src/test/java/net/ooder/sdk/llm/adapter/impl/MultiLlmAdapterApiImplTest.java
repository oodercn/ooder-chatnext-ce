package net.ooder.sdk.llm.adapter.impl;

import net.ooder.sdk.llm.adapter.model.FallbackRequest;
import net.ooder.sdk.llm.adapter.model.FallbackResult;
import net.ooder.sdk.llm.adapter.model.ProviderInfo;
import net.ooder.sdk.llm.adapter.model.RegisterResult;
import net.ooder.sdk.llm.adapter.model.RouteRequest;
import net.ooder.sdk.llm.adapter.model.RouteResult;
import net.ooder.sdk.llm.model.ModelInfo;
import net.ooder.sdk.llm.pool.LlmPoolManager;
import net.ooder.sdk.llm.pool.LlmRouter;
import net.ooder.sdk.llm.pool.impl.LlmPoolManagerImpl;
import net.ooder.sdk.llm.pool.impl.LlmRouterImpl;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class MultiLlmAdapterApiImplTest {

    @Test
    void registersRoutesAndFallsBack() {
        LlmPoolManager pool = new LlmPoolManagerImpl();
        LlmRouter router = new LlmRouterImpl(pool);
        MultiLlmAdapterApiImpl api = new MultiLlmAdapterApiImpl(pool, router);

        RegisterResult registered = api.registerLLMProvider(provider("p1", "m1"));
        assertTrue(registered.isSuccess());
        assertEquals(1, registered.getRegisteredModelCount());

        RouteRequest route = new RouteRequest();
        route.setRequestId("r1");
        route.setPreferredProviders(List.of("p1"));
        RouteResult routed = api.routeRequest(route);
        assertEquals("SUCCESS", routed.getStatus());
        assertEquals("p1", routed.getSelectedProviderId());

        FallbackRequest fallback = new FallbackRequest();
        fallback.setRequestId("r1");
        fallback.setCurrentProviderId("p1");
        FallbackResult noFallback = api.fallbackModel(fallback);
        assertFalse(noFallback.isSuccess());

        api.registerLLMProvider(provider("p2", "m2"));
        FallbackResult fallback2 = api.fallbackModel(fallback);
        assertTrue(fallback2.isSuccess());
        assertEquals("p2", fallback2.getFallbackProviderId());
    }

    private ProviderInfo provider(String providerId, String modelId) {
        ProviderInfo provider = new ProviderInfo();
        provider.setProviderId(providerId);
        provider.setEndpoint("http://localhost/" + providerId);
        provider.setApiKey("test");
        ModelInfo model = new ModelInfo();
        model.setModelId(modelId);
        model.setProvider(providerId);
        provider.setSupportedModels(List.of(model));
        return provider;
    }
}
