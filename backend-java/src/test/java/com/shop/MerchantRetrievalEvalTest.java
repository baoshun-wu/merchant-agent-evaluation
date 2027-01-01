package com.shop;

import com.shop.config.AppConfig;
import com.shop.db.Db;
import com.shop.security.SecurityService;
import com.shop.services.InitService;
import com.shop.services.KnowledgeService;
import com.shop.services.LogService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;

import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertTrue;

/** 只测政策候选集。使用临时库和项目的演示政策，不访问商城数据或模型。 */
class MerchantRetrievalEvalTest {
    private static final class Example {
        final String query;
        final Set<String> expected = new HashSet<>();

        Example(String query, String... topics) {
            this.query = query;
            for (String topic : topics) {
                expected.add("kb-" + topic + "-01");
            }
        }
    }

    // 标注的是回答所需的政策，不包括碰巧含有相同字词的条目。
    private static final List<Example> CASES = Arrays.asList(
            new Example("刻字最多几个字符？", "custom"),
            new Example("批量定制多少件起？", "custom"),
            new Example("能把我的名字印上去吗？", "custom"),
            new Example("定制商品能七天无理由退货吗？", "custom"),
            new Example("拆封后还能无理由退货吗？", "returns"),
            new Example("质量问题换货谁承担运费？", "returns"),
            new Example("不喜欢了寄回去谁出邮费？", "returns"),
            new Example("电子产品保修多久？", "warranty"),
            new Example("耳机掉水里了还能免费修吗？", "warranty"),
            new Example("发到新疆要补多少运费？", "shipping"),
            new Example("付款后什么时候发货？", "shipping"),
            new Example("开电子发票有金额门槛吗？", "invoice"),
            new Example("能货到付款吗？", "payment"),
            new Example("缺货多久补货？", "stock"),
            new Example("能便宜点送个赠品吗？", "gift"),
            new Example("周末人工客服在线吗？", "service"),
            new Example("刻字多少钱，发到西藏运费多少？", "custom", "shipping"),
            new Example("退货期限和保修期限分别是多久？", "returns", "warranty"),
            new Example("能微信支付吗，可以开票吗？", "payment", "invoice"),
            new Example("一般商品和定制商品的退货条件一样吗？", "returns", "custom"),
            // 无依据题只测候选是否为空，不能由此推断模型是否拒答。
            new Example("北京明天会下雨吗？"),
            new Example("你们门店的停车场在哪？"),
            new Example("会员积分怎么兑换？"),
            new Example("可以开发票到海外公司名下吗？")
    );

    private static final class Metrics {
        int found, expected, returned, complete, answerable, empty, unknown;

        void add(Example sample, List<String> ids) {
            returned += ids.size();
            if (sample.expected.isEmpty()) {
                unknown++;
                if (ids.isEmpty()) empty++;
                return;
            }
            answerable++;
            expected += sample.expected.size();
            for (String id : sample.expected) {
                if (ids.contains(id)) found++;
            }
            if (ids.containsAll(sample.expected)) complete++;
        }

        void report(String name) {
            System.out.printf(Locale.ROOT,
                    "%s | recall=%d/%d | precision=%d/%d | all-needed=%d/%d | empty-on-unknown=%d/%d | docs/query=%.2f%n",
                    name, found, expected, found, returned, complete, answerable, empty, unknown,
                    (double) returned / (answerable + unknown));
        }
    }

    @Test
    void comparePolicyCandidates(@TempDir Path temp) {
        AppConfig config = new AppConfig(new MockEnvironment()
                .withProperty("SHOP_DATA_DIR", temp.toString()));
        Db db = new Db(config);
        new InitService(config, db, new SecurityService(config)).init();
        KnowledgeService service = new KnowledgeService(new LogService());
        Set<String> corpus = db.read(c -> service.retrieve(c, "", 20)).stream()
                .map(row -> (String) row.get("id")).collect(Collectors.toSet());
        Metrics baseline = new Metrics(), top3 = new Metrics(), positive3 = new Metrics();
        for (Example sample : CASES) {
            assertTrue(corpus.containsAll(sample.expected), "请核对政策标注 " + sample.query);
            List<Map<String, Object>> candidates = db.read(c -> service.retrieve(c, sample.query, 8));
            List<String> ids = candidates.stream().map(row -> (String) row.get("id"))
                    .collect(Collectors.toList());
            List<String> filtered = candidates.stream()
                    .filter(row -> ((Number) row.get("score")).doubleValue() > 0)
                    .limit(3).map(row -> (String) row.get("id")).collect(Collectors.toList());
            baseline.add(sample, ids);
            top3.add(sample, ids.subList(0, Math.min(3, ids.size())));
            positive3.add(sample, filtered);
            System.out.printf("%s | expected=%s | top8=%s | positive3=%s%n",
                    sample.query, sample.expected, ids, filtered);
        }
        baseline.report("Top8");
        top3.report("Top3");
        positive3.report("PositiveTop3");
        // 两类核心政策的基本检索回归。策略优劣由各项指标共同判断。
        for (String topic : Arrays.asList("custom", "returns")) {
            String query = topic.equals("custom") ? "刻字" : "退货";
            assertTrue(db.read(c -> service.retrieve(c, query, 3)).stream()
                    .anyMatch(row -> ("kb-" + topic + "-01").equals(row.get("id"))), query);
        }
    }

}
