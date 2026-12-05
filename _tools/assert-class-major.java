import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.stream.*;

/**
 * 构建期断言：校验输出目录下全部 .class 的主版本号与预期一致。
 * 用法：java assert-class-major.java <classesDir> <expectedMajor>
 * 约定：默认取 jar 内第一个 class 的 major 作为样本，同时全量校验，任一不符即退出码 1。
 */
public class AssertClassMajor {
    public static void main(String[] args) throws IOException {
        if (args.length < 2) {
            System.err.println("用法: java assert-class-major.java <classesDir> <expectedMajor>");
            System.exit(2);
        }
        Path root = Paths.get(args[0]);
        int expected = Integer.parseInt(args[1].trim());
        if (!Files.isDirectory(root)) {
            System.err.println("[assert-class-major] 输出目录不存在: " + root);
            System.exit(2);
        }
        List<Path> classes;
        try (Stream<Path> s = Files.walk(root)) {
            classes = s.filter(p -> p.toString().endsWith(".class")).collect(Collectors.toList());
        }
        if (classes.isEmpty()) {
            System.err.println("[assert-class-major] 未找到任何 .class: " + root);
            System.exit(2);
        }
        Map<Integer, Integer> histogram = new TreeMap<>();
        List<String> bad = new ArrayList<>();
        Path sample = null;
        int sampleMajor = -1;
        Collections.sort(classes);
        for (Path p : classes) {
            byte[] head = new byte[8];
            try (java.io.InputStream in = Files.newInputStream(p)) {
                int n = in.read(head);
                if (n < 8) { bad.add(root.relativize(p) + " (文件过短)"); continue; }
            }
            int major = ((head[6] & 0xFF) << 8) | (head[7] & 0xFF);
            histogram.merge(major, 1, Integer::sum);
            if (sample == null) { sample = p; sampleMajor = major; }
            if (major != expected) bad.add(root.relativize(p) + " major=" + major);
        }
        System.out.println("[assert-class-major] 目录=" + root.getFileName()
                + " 样本=" + (sample == null ? "-" : root.relativize(sample) + " major=" + sampleMajor)
                + " 期望=" + expected + " 全量分布=" + histogram);
        if (!bad.isEmpty()) {
            System.out.println("[assert-class-major] FAIL 共 " + bad.size() + " 个 class 主版本不符：");
            bad.stream().limit(20).forEach(x -> System.out.println("  - " + x));
            System.exit(1);
        }
        System.out.println("[assert-class-major] PASS 共 " + classes.size() + " 个 class 主版本均为 " + expected);
    }
}
