package com.shop.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.shop.config.AppConfig;
import com.shop.services.AuthService;
import org.springframework.http.*;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import java.util.Map;
import java.util.UUID;

/** 卖家专用，固定两个目标地址，不能代理任意内网请求。 */
@RestController
@RequestMapping("/api/seller/agent")
public class SellerAgentController {
    private final AuthService auth;
    private final AppConfig config;
    private final ObjectMapper mapper;
    private final RestTemplate rest;

    public SellerAgentController(AuthService auth, AppConfig config, ObjectMapper mapper) {
        this.auth = auth;
        this.config = config;
        this.mapper = mapper;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(4000);
        factory.setReadTimeout(55000);
        rest = new RestTemplate(factory);
    }
    private HttpHeaders headers() {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-Internal-Token",config.getInternalToken());
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    @PostMapping("/manage")
    public ResponseEntity<byte[]> manage(@RequestHeader(value="Authorization",required=false) String authorization,
                                         @RequestBody Map<String,Object> body) {
        auth.requireSeller(authorization);
        try {
            ResponseEntity<byte[]> result = rest.postForEntity(config.getAgentServiceUrl()+"/internal/v1/manage",
                    new HttpEntity<>(body, headers()),byte[].class);
            return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(result.getBody());
        } catch (HttpStatusCodeException e) {
            return ResponseEntity.status(e.getRawStatusCode()).contentType(MediaType.APPLICATION_JSON)
                    .body(e.getResponseBodyAsByteArray());
        }
    }

    @PostMapping(value="/stream", produces="text/event-stream")
    public ResponseEntity<StreamingResponseBody> stream(
            @RequestHeader(value="Authorization",required=false) String authorization,
            @RequestBody Map<String,Object> body) {
        auth.requireSeller(authorization);
        final String traceId = UUID.randomUUID().toString().replace("-", "");
        final String parentId = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        final long started = System.nanoTime();
        StreamingResponseBody stream = output -> {
          try {
            rest.execute(config.getAgentServiceUrl()+"/internal/v1/stream",
                HttpMethod.POST, req -> {
                    req.getHeaders().putAll(headers());
                    req.getHeaders().set("traceparent", "00-" + traceId + "-" + parentId + "-01");
                    mapper.writeValue(req.getBody(), body);
                }, response -> {
                    byte[] buffer = new byte[4096];
                    int count;
                    java.io.InputStream input = response.getBody();
                    while ((count = input.read(buffer)) != -1) {
                        output.write(buffer,0,count);
                        output.flush();
                    }
                    return null;
                });
          } finally {
            org.slf4j.LoggerFactory.getLogger(SellerAgentController.class).info(
                "agent.seller.stream trace_id={} span_id={} duration_ms={}",
                traceId, parentId, (System.nanoTime()-started)/1_000_000);
          }
        };
        return ResponseEntity.ok().header("X-Accel-Buffering","no").header("X-Trace-Id",traceId)
                .cacheControl(CacheControl.noStore()).body(stream);
    }
}
