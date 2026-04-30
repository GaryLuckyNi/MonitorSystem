import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const resultsPath = path.join(cwd, 'playwright-report', 'results.json');
const summaryPath = path.join(cwd, 'playwright-report', 'ai-summary.md');

function flattenTests(suite, bucket = []) {
  for (const child of suite.suites || []) {
    flattenTests(child, bucket);
  }

  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      bucket.push({
        title: [...(suite.title ? [suite.title] : []), spec.title, test.projectName].filter(Boolean).join(' / '),
        status: test.results?.[0]?.status || test.status || 'unknown',
        error: test.results?.[0]?.error?.message || '',
      });
    }
  }

  return bucket;
}

function createLocalSummary(results) {
  const total = results.length;
  const failed = results.filter((item) => item.status !== 'passed');
  const passed = total - failed.length;

  return [
    '# Playwright AI Summary',
    '',
    `- Total: ${total}`,
    `- Passed: ${passed}`,
    `- Failed: ${failed.length}`,
    '',
    failed.length === 0
      ? '全部用例通过。若要生成 AI 排障摘要，请设置 `OPENAI_API_KEY` 后执行 `npm run test:e2e:ai`。'
      : '以下是失败用例，建议优先排查页面文案变更、数据准备或接口异常：',
    ...failed.map((item) => `- ${item.title}: ${item.error || item.status}`),
  ].join('\n');
}

async function createAiSummary(results) {
  const prompt = [
    '你是一名资深的 E2E 自动化测试分析工程师。',
    '请根据下面的 Playwright 结果，输出中文排障摘要。',
    '要求：',
    '1. 先给出整体结论。',
    '2. 如果有失败，按优先级列出最可能原因。',
    '3. 给出最多 5 条下一步建议。',
    '',
    JSON.stringify(results, null, 2),
  ].join('\n');

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-5-mini',
      input: prompt,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI Responses API failed: ${response.status}`);
  }

  const data = await response.json();
  return data.output_text || 'AI 未返回可读摘要。';
}

async function main() {
  const report = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const results = flattenTests(report);

  let summary = createLocalSummary(results);

  if (process.env.OPENAI_API_KEY) {
    summary = await createAiSummary(results);
  }

  writeFileSync(summaryPath, summary, 'utf8');
  console.log(`AI summary written to ${summaryPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
