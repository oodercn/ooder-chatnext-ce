package net.ooder.vfs.config;

import com.alibaba.fastjson2.JSONReader;
import com.alibaba.fastjson2.JSONWriter;
import com.alibaba.fastjson2.support.config.FastJsonConfig;
import com.alibaba.fastjson2.support.spring.http.converter.FastJsonHttpMessageConverter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/**
 * ★ 统一 JSON 栈：以 fastjson2 替换 Spring MVC 默认的 Jackson 转换器。
 *
 * <p><b>背景：</b>Spring Boot 默认使用 MappingJackson2HttpMessageConverter（Jackson），
 * 而本项目领域对象（VFS / Org / BPM）一律使用
 * {@code com.alibaba.fastjson2.annotation.JSONField} 注解（如
 * {@code DBFolder.getParent()} 的 {@code serialize = false}）。
 * Jackson 不识别 fastjson2 注解，导致：</p>
 * <ul>
 *   <li>DBFolder 的 parent ↔ childrenList 双向引用无法被忽略 → 序列化无限递归
 *       （StackOverflowError）→ GetFolderByPath / MkDir2 等接口返回 500；</li>
 *   <li>其它 fastjson2 注解（日期格式、字段命名、忽略策略）同样失效。</li>
 * </ul>
 *
 * <p>本配置将 FastJsonHttpMessageConverter 置于转换器链首位，使所有服务的
 * HTTP JSON 序列化/反序列化统一走 fastjson2，与 aiserver 的
 * {@code net.ooder.bpm.config.FastJson2Config} 行为保持一致。</p>
 */
@Configuration
public class FastJson2HttpConverterConfig implements WebMvcConfigurer {

    private static final Logger log = LoggerFactory.getLogger(FastJson2HttpConverterConfig.class);

    @Override
    public void configureMessageConverters(List<HttpMessageConverter<?>> converters) {
        FastJsonHttpMessageConverter converter = new FastJsonHttpMessageConverter();
        FastJsonConfig config = new FastJsonConfig();
        config.setDateFormat("yyyy-MM-dd HH:mm:ss");
        config.setReaderFeatures(JSONReader.Feature.FieldBased,
                JSONReader.Feature.SupportArrayToBean,
                JSONReader.Feature.SupportSmartMatch);
        config.setWriterFeatures(
                JSONWriter.Feature.WriteMapNullValue,
                JSONWriter.Feature.PrettyFormat,
                JSONWriter.Feature.WriteNullListAsEmpty,
                JSONWriter.Feature.WriteNullStringAsEmpty,
                JSONWriter.Feature.WriteNullBooleanAsFalse
        );
        converter.setFastJsonConfig(config);
        converter.setDefaultCharset(StandardCharsets.UTF_8);
        converter.setSupportedMediaTypes(Arrays.asList(
                MediaType.APPLICATION_JSON,
                new MediaType("application", "json", StandardCharsets.UTF_8)
        ));
        converters.add(0, converter);
        log.info("[FastJson2] HTTP 消息转换器已切换为 fastjson2（替代默认 Jackson）");
    }
}
