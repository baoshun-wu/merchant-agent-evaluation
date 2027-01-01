package com.shop.web.internal;

import com.shop.agent.AgentException;
import com.shop.config.AppConfig;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * 内部接口鉴权：只允许 TS 智能体服务携带 {@code X-Internal-Token} 访问。
 *
 * <p>这些接口不对外暴露，生产环境应在网络层禁止公网访问。
 */
@Component
public class InternalAuthInterceptor implements HandlerInterceptor {

    private final AppConfig config;

    public InternalAuthInterceptor(AppConfig config) {
        this.config = config;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        String token = request.getHeader("X-Internal-Token");
        if (!safeEquals(token, config.getInternalToken())) {
            throw AgentException.unauthorized("内部接口鉴权失败");
        }
        request.setAttribute("catalog.start", System.nanoTime());
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception error) {
        String parent = request.getHeader("traceparent");
        if (parent == null || !parent.matches("00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]")) return;
        long started = (Long) request.getAttribute("catalog.start");
        org.slf4j.LoggerFactory.getLogger(InternalAuthInterceptor.class).info(
            "agent.catalog trace_id={} parent={} status={} duration_us={}",
            parent.substring(3,35),parent.substring(36,52),response.getStatus(),(System.nanoTime()-started)/1000);
    }

    private boolean safeEquals(String actual, String expected) {
        if (actual == null || expected == null) {
            return false;
        }
        return MessageDigest.isEqual(
                actual.getBytes(StandardCharsets.UTF_8),
                expected.getBytes(StandardCharsets.UTF_8));
    }
}
