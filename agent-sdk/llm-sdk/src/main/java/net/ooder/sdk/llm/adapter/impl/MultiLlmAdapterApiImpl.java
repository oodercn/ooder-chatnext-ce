package net.ooder.sdk.llm.adapter.impl;

import net.ooder.sdk.llm.adapter.MultiLlmAdapterApi;
import net.ooder.sdk.llm.adapter.model.AdaptedRequest;
import net.ooder.sdk.llm.adapter.model.FallbackRequest;
import net.ooder.sdk.llm.adapter.model.FallbackResult;
import net.ooder.sdk.llm.adapter.model.ModelSelectionCriteria;
import net.ooder.sdk.llm.adapter.model.OriginalRequest;
import net.ooder.sdk.llm.adapter.model.ProviderInfo;
import net.ooder.sdk.llm.adapter.model.RegisterResult;
import net.ooder.sdk.llm.adapter.model.RouteRequest;
import net.ooder.sdk.llm.adapter.model.RouteResult;
import net.ooder.sdk.llm.model.ModelInfo;
import net.ooder.sdk.llm.pool.LlmPoolManager;
import net.ooder.sdk.llm.pool.LlmRouter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 多模型适配默认实现：Provider 注册、模型选路、协议适配与失败降级。
 *
 * <p>模型池与选路策略复用 {@link LlmPoolManager} 与 {@link LlmRouter}，
 * 本类只维护 Provider 维度信息并补足 route/fallback 语义。</p>
 */
public class MultiLlmAdapterApiImpl implements MultiLlmAdapterApi {

    private static final Logger log = LoggerFactory.getLogger(MultiLlmAdapterApiImpl.class);

    private final LlmPoolManager poolManager;
    private final LlmRouter router;
    private final Map<String, ProviderInfo> providers = new ConcurrentHashMap<>();

    public MultiLlmAdapterApiImpl(LlmPoolManager poolManager, LlmRouter router) {
        this.poolManager = poolManager;
        this.router = router;
    }

    @Override
    public RegisterResult registerLLMProvider(ProviderInfo provider) {
        RegisterResult result = new RegisterResult();
        if (provider == null || isBlank(provider.getProviderId())) {
            result.setSuccess(false);
            result.setMessage("providerId is required");
            return result;
        }
        int count = 0;
        List<ModelInfo> models = provider.getSupportedModels();
        if (models != null) {
            for (ModelInfo model : models) {
                if (model == null || isBlank(model.getModelId())) {
                    continue;
                }
                if (isBlank(model.getProvider())) {
                    model.setProvider(provider.getProviderId());
                }
                if (isBlank(model.getEndpoint())) {
                    model.setEndpoint(provider.getEndpoint());
                }
                if (isBlank(model.getApiKey())) {
                    model.setApiKey(provider.getApiKey());
                }
                poolManager.registerModel(model);
                count++;
            }
        }
        providers.put(provider.getProviderId(), provider);
        result.setProviderId(provider.getProviderId());
        result.setSuccess(true);
        result.setRegisteredModelCount(count);
        result.setMessage("registered");
        log.info("llm provider registered: {} models={}", provider.getProviderId(), count);
        return result;
    }

    @Override
    public ModelInfo selectModel(ModelSelectionCriteria criteria) {
        try {
            ModelInfo selected = router.selectModel(criteria);
            if (selected != null) {
                return selected;
            }
        } catch (RuntimeException e) {
            log.debug("router select failed, falling back to pool: {}", e.getMessage());
        }
        List<ModelInfo> healthy = poolManager.getHealthyModels();
        if (healthy != null && !healthy.isEmpty()) {
            return healthy.get(0);
        }
        List<ModelInfo> available = poolManager.getAvailableModels();
        return available == null || available.isEmpty() ? null : available.get(0);
    }

    @Override
    public AdaptedRequest adaptProtocol(OriginalRequest request, String providerId) {
        ProviderInfo provider = providers.get(providerId);
        if (provider == null) {
            throw new IllegalArgumentException("unknown provider: " + providerId);
        }
        AdaptedRequest adapted = new AdaptedRequest();
        adapted.setRequestId(request.getRequestId());
        adapted.setProviderId(providerId);
        ModelInfo model = firstModel(provider);
        adapted.setModelId(model == null ? null : model.getModelId());
        adapted.setAdaptedPrompt(request.getPrompt());
        adapted.setAdaptedParameters(request.getParameters());
        String format = request.getRequestFormat();
        if (isBlank(format)) {
            format = provider.getLlmType() == null ? "openai" : provider.getLlmType().name().toLowerCase(Locale.ROOT);
        }
        adapted.setAdaptedFormat(format);
        adapted.setHeaders(new LinkedHashMap<>());
        return adapted;
    }

    @Override
    public RouteResult routeRequest(RouteRequest request) {
        RouteResult result = new RouteResult();
        result.setRequestId(request.getRequestId());
        String strategy = isBlank(request.getRoutingStrategy()) ? "preferred" : request.getRoutingStrategy();
        result.setRoutingStrategy(strategy);

        for (String providerId : candidateProviders(request.getPreferredProviders())) {
            ModelInfo model = firstHealthyModel(providerId);
            if (model != null) {
                result.setSelectedProviderId(providerId);
                result.setSelectedModelId(model.getModelId());
                result.setStatus("SUCCESS");
                result.setMessage("routed");
                return result;
            }
        }
        result.setStatus("FAILED");
        result.setMessage("no available provider/model");
        return result;
    }

    @Override
    public FallbackResult fallbackModel(FallbackRequest request) {
        FallbackResult result = new FallbackResult();
        result.setRequestId(request.getRequestId());
        Set<String> excluded = new HashSet<>();
        if (request.getExcludeProviders() != null) {
            excluded.addAll(request.getExcludeProviders());
        }
        if (!isBlank(request.getCurrentProviderId())) {
            excluded.add(request.getCurrentProviderId());
        }
        for (String providerId : providers.keySet()) {
            if (excluded.contains(providerId)) {
                continue;
            }
            ModelInfo model = firstHealthyModel(providerId);
            if (model != null) {
                result.setSuccess(true);
                result.setFallbackProviderId(providerId);
                result.setFallbackModelId(model.getModelId());
                result.setMessage("fallback selected");
                return result;
            }
        }
        result.setSuccess(false);
        result.setMessage("no fallback provider available");
        return result;
    }

    private List<String> candidateProviders(List<String> preferred) {
        List<String> order = new ArrayList<>();
        if (preferred != null) {
            for (String providerId : preferred) {
                if (providers.containsKey(providerId)) {
                    order.add(providerId);
                }
            }
        }
        if (order.isEmpty()) {
            order.addAll(providers.keySet());
        }
        return order;
    }

    private ModelInfo firstHealthyModel(String providerId) {
        List<ModelInfo> healthy = poolManager.getHealthyModels();
        if (healthy != null) {
            for (ModelInfo model : healthy) {
                if (providerId.equals(model.getProvider())) {
                    return model;
                }
            }
        }
        ProviderInfo provider = providers.get(providerId);
        return provider == null ? null : firstModel(provider);
    }

    private ModelInfo firstModel(ProviderInfo provider) {
        List<ModelInfo> models = provider.getSupportedModels();
        return models == null || models.isEmpty() ? null : models.get(0);
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
