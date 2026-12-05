/**
 * CE 5.1 八步闭环验收（提案 §8.1）
 *
 * 两种模式：
 *   --preflight        静态预检（默认）：只核对源码/契约/部署模板**文件是否存在**，不启动服务、不执行功能断言；
 *                      判 PASS 只代表证据文件齐备，不代表能力可用，禁止据此宣称功能通过
 *   --url=<base>       运行时验收：逐条 HTTP 探测 ce/e2e/endpoints.json 声明的端点
 *
 * 判定口径：本脚本不伪造通过。CE 未部署时，运行时步骤一律 SKIP 并在报告写明原因；
 * 只有 --preflight 的源码证据可以判 PASS。运行时 8 步全 200 才输出 READY=PASS。
 *
 * 用法：node ce/e2e/ce-eight-step.mjs [--preflight] [--url=http://127.0.0.1:8080] [--report=<path>]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const arg = (k, d) => {
  const hit = process.argv.find((a) => a.startsWith('--' + k + '='));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const BASE_URL = arg('url', '');
const PREFLIGHT = process.argv.includes('--preflight') || !BASE_URL;
const REPORT = arg('report', 'ce/reports/ce-eight-step-report.json');
const ENDPOINTS_FILE = 'ce/e2e/endpoints.json';

const STEPS = [
  { id: 1, name: 'docker compose up 成功，三服务健康', files: ['ce/deploy/compose.yaml', 'ce/deploy/docker-compose.template.yml'],
    checks: [{ file: 'ce/deploy/compose.yaml', includes: ['services:', 'vfs:', 'ollama'] }] },
  { id: 2, name: '定义 SkillCard 并注册成功，能力可检索', files: ['agent-sdk/agent-sdk-core/src/main/java/net/ooder/sdk/agentdir/capability/SkillCard.java'],
    checks: [{ file: 'agent-sdk/agent-sdk-core/src/main/java/net/ooder/sdk/agentdir/capability/SkillCard.java', includes: ['class SkillCard'] }] },
  { id: 3, name: '通过 MCP 连接外部工具并成功调用', files: ['agent-sdk/agent-sdk-mcp/pom.xml'],
    checks: [{ file: 'agent-sdk/agent-sdk-mcp/pom.xml', includes: ['agent-sdk-mcp'] }] },
  { id: 4, name: '使用 Tiny 模型完成一轮对话', files: ['scene-engine/src/main/java/net/ooder/scene/driver/tiny/TinyLlmProvider.java'],
    checks: [{ file: 'scene-engine/src/main/java/net/ooder/scene/driver/tiny/TinyLlmProvider.java', includes: ['class TinyLlmProvider'] }] },
  { id: 5, name: '对话产物写入 VFS 并可读回', files: ['vfs-core/pom.xml', 'ce/vfs/vfs-ce-fs/src/main/java/net/ooder/ce/fs/CeFsBackend.java'],
    checks: [{ file: 'ce/vfs/vfs-ce-fs/src/main/java/net/ooder/ce/fs/CeFsBackend.java', includes: ['implements StorageProvider'] }] },
  { id: 6, name: 'Agent B 通过 A2A 调用 Agent A 并拿到结果', files: ['agent-sdk/agent-sdk-core/src/main/java/net/ooder/sdk/agentdir/registry/AgentRegistry.java'],
    checks: [{ file: 'agent-sdk/agent-sdk-core/src/main/java/net/ooder/sdk/agentdir/registry/AgentRegistry.java', includes: ['interface AgentRegistry'] }] },
  { id: 7, name: '发起流程、生成待办、办理并流转结束', files: ['scene-adapter-workflow/src/main/java'],
    checks: [{ file: 'scene-adapter-workflow/src/main/java/net/ooder/scene/workflow/SqlSceneWorkflowManager.java', includes: ['class SqlSceneWorkflowManager'] }] },
  { id: 8, name: 'chatnext-min 页面可见对话/产物/模型切换', files: ['ooder-pro/src/main/resources/static/shared/chatnext-base', 'shared/chatnext-shared/contract/events.contract.json'],
    checks: [{ file: 'shared/chatnext-shared/contract/events.contract.json', includes: ['"channels"', '"flow_completed"'] }] },
];

const results = [];
for (const s of STEPS) {
  const missing = s.files.filter((f) => !fs.existsSync(path.join(ROOT, f)));
  const contentFail = (s.checks || []).filter((c) => {
    const p = path.join(ROOT, c.file);
    if (!fs.existsSync(p)) return true;
    const text = fs.readFileSync(p, 'utf8');
    return (c.includes || []).some((needle) => !text.includes(needle));
  }).map((c) => c.file);
  const failed = missing.length > 0 || contentFail.length > 0;
  results.push({
    step: s.id, name: s.name,
    preflight: failed ? 'FAIL' : 'PASS',
    evidence: failed ? { missing, contentFail } : { files: s.files, checks: (s.checks || []).map((c) => c.file) },
    runtime: 'SKIP', runtimeEvidence: null,
  });
}

if (BASE_URL) {
  let endpoints = {};
  if (fs.existsSync(path.join(ROOT, ENDPOINTS_FILE))) {
    endpoints = JSON.parse(fs.readFileSync(path.join(ROOT, ENDPOINTS_FILE), 'utf8'));
  }
  for (const r of results) {
    const ep = endpoints[String(r.step)];
    if (!ep || !ep.path) {
      r.runtime = 'SKIP';
      r.runtimeEvidence = { reason: `${ENDPOINTS_FILE} 未声明该步端点` };
      continue;
    }
    try {
      const res = await fetch(BASE_URL.replace(/\/$/, '') + ep.path, { signal: AbortSignal.timeout(15000) });
      const text = await res.text();
      r.runtime = res.ok && (!ep.expect || text.includes(ep.expect)) ? 'PASS' : 'FAIL';
      r.runtimeEvidence = { endpoint: ep.path, status: res.status, body: text.slice(0, 200) };
    } catch (e) {
      r.runtime = 'FAIL';
      r.runtimeEvidence = { endpoint: ep.path, error: String(e.message || e) };
    }
  }
}

const counts = {
  preflightPass: results.filter((r) => r.preflight === 'PASS').length,
  preflightFail: results.filter((r) => r.preflight === 'FAIL').length,
  runtimePass: results.filter((r) => r.runtime === 'PASS').length,
  runtimeFail: results.filter((r) => r.runtime === 'FAIL').length,
  runtimeSkip: results.filter((r) => r.runtime === 'SKIP').length,
};
const ready = BASE_URL ? counts.runtimePass === 8 && counts.runtimeFail === 0 : false;
const report = {
  tool: 'ce-eight-step', mode: BASE_URL ? 'runtime' : 'preflight',
  baseUrl: BASE_URL || null, generatedAt: new Date().toISOString(),
  counts, READY: ready ? 'PASS' : 'NOT_READY',
  note: ready ? '八步运行时验收全通' : (BASE_URL ? '运行时未全通，禁止 GA' : '仅静态预检；CE 未部署，运行时八步未执行'),
  steps: results,
};
fs.mkdirSync(path.dirname(path.join(ROOT, REPORT)), { recursive: true });
fs.writeFileSync(path.join(ROOT, REPORT), JSON.stringify(report, null, 2) + '\n');
console.log(`[ce-eight-step] mode=${report.mode} preflight=${counts.preflightPass}/8 runtime=${counts.runtimePass}/8 skip=${counts.runtimeSkip} READY=${report.READY} -> ${REPORT}`);
for (const r of results) {
  console.log(`  ${r.step}. ${r.name}: pre=${r.preflight} runtime=${r.runtime}`);
}
if (counts.preflightFail || counts.runtimeFail) process.exit(1);
