import * as github from '@actions/github';
import OpenAI from 'openai';
import crypto from 'node:crypto';
import { getFocusAreasForFiles, reviewConfig, shouldReviewFile } from './ai-review.config.mjs';

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const MODEL_API_KEY = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY;
const MODEL_BASE_URL = process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com' : undefined;
const MODEL_NAME = process.env.AI_REVIEW_MODEL || (process.env.DEEPSEEK_API_KEY ? 'deepseek-v4-flash' : 'gpt-4.1-mini');
const MAX_CHUNK_SIZE = reviewConfig.maxChunkSize;
const COMMENT_MARKER = reviewConfig.commentMarker;
const META_PREFIX = reviewConfig.metaPrefix;
const META_SUFFIX = reviewConfig.metaSuffix;
const PROMPT_VERSION = reviewConfig.promptVersion;
const MAX_FINDINGS_PER_CHUNK = reviewConfig.maxFindingsPerChunk;
const FAIL_ON_SECURITY_ISSUES = reviewConfig.failOnSecurityIssues;

if (!GITHUB_TOKEN) {
  throw new Error('Missing GITHUB_TOKEN');
}

if (!MODEL_API_KEY) {
  throw new Error('Missing DEEPSEEK_API_KEY or OPENAI_API_KEY');
}

const octokit = github.getOctokit(GITHUB_TOKEN);
const context = github.context;
const client = new OpenAI({
  apiKey: MODEL_API_KEY,
  ...(MODEL_BASE_URL ? { baseURL: MODEL_BASE_URL } : {}),
});

function getPullRequestNumber() {
  if (context.eventName === 'pull_request') {
    return context.payload.pull_request?.number;
  }

  if (context.eventName === 'issue_comment' && context.payload.issue?.pull_request) {
    return context.payload.issue.number;
  }

  return undefined;
}

function splitDiffIntoChunks(diffFiles) {
  const totalDiffSize = diffFiles.reduce((sum, file) => sum + file.patch.length, 0);

  if (totalDiffSize <= MAX_CHUNK_SIZE) {
    return [diffFiles.map((file) => `--- File: ${file.filename} ---\n${file.patch}`).join('\n\n')];
  }

  const chunks = [];
  let currentChunk = '';

  for (const file of diffFiles) {
    const fileContent =
      file.patch.length > MAX_CHUNK_SIZE / 2
        ? `--- File: ${file.filename} ---\n${file.patch.slice(0, MAX_CHUNK_SIZE / 2)}\n... [该文件 Diff 过长，已截断]`
        : `--- File: ${file.filename} ---\n${file.patch}`;

    if (currentChunk && currentChunk.length + fileContent.length > MAX_CHUNK_SIZE) {
      chunks.push(currentChunk);
      currentChunk = fileContent;
      continue;
    }

    currentChunk = currentChunk ? `${currentChunk}\n\n${fileContent}` : fileContent;
  }

  if (currentChunk) {
    chunks.push(currentChunk);
  }

  return chunks;
}

function detectLocalSecurityFindings(diffFiles) {
  const findings = [];

  for (const file of diffFiles) {
    for (const rule of reviewConfig.securityRules) {
      if (!rule.pattern.test(file.patch)) {
        continue;
      }

      findings.push({
        severity: rule.severity,
        file: file.filename,
        title: rule.title,
        reason: `本地规则命中：${rule.id}`,
        suggestion: rule.suggestion,
        category: 'security',
      });
    }
  }

  return findings;
}

function formatFindings(findings) {
  if (findings.length === 0) {
    return '未发现需要评论的问题。';
  }

  return findings
    .map(
      (finding, index) =>
        `${index + 1}. [${finding.severity}] ${finding.file}\n标题：${finding.title}\n原因：${finding.reason}\n建议：${finding.suggestion}`,
    )
    .join('\n\n');
}

function parseAiFindings(content) {
  const trimmed = content.trim();

  if (!trimmed || trimmed === '未发现需要评论的问题。') {
    return [];
  }

  return trimmed
    .split(/\n(?=\d+\.\s|\[\w+\])/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => ({
      severity: item.match(/\[(critical|high|medium|low)\]/i)?.[1]?.toLowerCase() || 'medium',
      file: item.match(/文件[：:]\s*(.+)/)?.[1] || 'unknown',
      title: item.match(/标题[：:]\s*(.+)/)?.[1] || item.split('\n')[0],
      reason: item.match(/原因[：:]\s*(.+)/)?.[1] || '模型建议关注此变更',
      suggestion: item.match(/建议[：:]\s*(.+)/)?.[1] || '请结合上下文进一步检查并修复。',
      category: 'quality',
    }));
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((finding) => {
    const key = `${finding.file}|${finding.title}|${finding.reason}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function buildDiffFingerprint(diffFiles) {
  const digest = crypto.createHash('sha256');
  digest.update(MODEL_NAME);
  digest.update(PROMPT_VERSION);

  for (const file of diffFiles) {
    digest.update(file.filename);
    digest.update('\n');
    digest.update(file.patch);
    digest.update('\n---\n');
  }

  return digest.digest('hex');
}

async function reviewChunk(chunk) {
  const focusAreas = getFocusAreasForFiles(
    chunk
      .split('\n')
      .filter((line) => line.startsWith('--- File: '))
      .map((line) => ({ filename: line.replace('--- File: ', '').replace(' ---', '').trim() })),
  );
  const prompt = `
你是一位严格、务实的资深代码审查工程师。你的目标不是“尽量多说”，而是“只在真正有价值时提出问题”。

审查规则：
1. 只输出明确、可执行、能提升代码质量的发现。
2. 如果没有足够确定的问题，必须只返回：未发现需要评论的问题。
3. 不要为了覆盖每个文件而强行评论。
4. 重点关注：
   - 潜在 Bug、边界条件、回归风险
   - 性能问题
   - 安全问题，尤其是 secret、token、password、private key、敏感配置泄露
   - 本次变更优先关注：${focusAreas.join('、') || '通用代码质量与安全'}
5. 对纯样式微调、文案调整、无风险重构，不要提出低价值建议。
6. 不要输出表扬、寒暄、总结性废话。

输出格式：
- 如果没有问题，只输出：未发现需要评论的问题。
- 如果有问题，最多输出 ${MAX_FINDINGS_PER_CHUNK} 条，每条严格按下面格式：
1. [high]
文件: path/to/file.ts
标题: 简短问题标题
原因: 为什么这里有风险
建议: 如何修改更好

Git Diff:
${chunk}
`;

  const completion = await client.chat.completions.create({
    model: MODEL_NAME,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.2,
  });

  return completion.choices[0]?.message?.content || '该部分审查无返回结果。';
}

async function findExistingReviewComment(issueNumber) {
  const { data: comments } = await octokit.rest.issues.listComments({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: issueNumber,
    per_page: 100,
  });

  return comments.find((comment) => {
    const isBotUser = comment.user?.type === 'Bot' || comment.user?.login?.includes('[bot]');
    return isBotUser && comment.body?.includes(COMMENT_MARKER);
  });
}

function parseCommentMeta(body = '') {
  const matched = body.match(/<!-- ai-code-review-meta:(.+?) -->/s);
  if (!matched) {
    return null;
  }

  try {
    return JSON.parse(matched[1]);
  } catch {
    return null;
  }
}

function buildCommentPayload(body, meta) {
  return `${COMMENT_MARKER}\n${META_PREFIX}${JSON.stringify(meta)}${META_SUFFIX}\n${body}`;
}

async function upsertReviewComment(issueNumber, body, meta) {
  const commentBody = buildCommentPayload(body, meta);
  const existing = await findExistingReviewComment(issueNumber);

  if (existing) {
    await octokit.rest.issues.updateComment({
      owner: context.repo.owner,
      repo: context.repo.repo,
      comment_id: existing.id,
      body: commentBody,
    });
    return existing.id;
  }

  const { data } = await octokit.rest.issues.createComment({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: issueNumber,
    body: commentBody,
  });

  return data.id;
}

function buildCommentBody({ title, status, content, extraLines = [] }) {
  const lines = [
    `### 🤖 ${title}`,
    '',
    `- 状态：${status}`,
    `- 模型：${MODEL_NAME}`,
    `- 触发方式：${context.eventName}`,
    ...extraLines.map((line) => `- ${line}`),
    '',
    content,
  ];

  return lines.join('\n');
}

async function run() {
  const prNumber = getPullRequestNumber();

  if (!prNumber) {
    console.log('无法获取 PR 号，跳过审查。');
    return;
  }

  try {
    const { data: files } = await octokit.rest.pulls.listFiles({
      owner: context.repo.owner,
      repo: context.repo.repo,
      pull_number: prNumber,
    });

    const diffFiles = files
      .filter((file) => Boolean(file.patch))
      .map((file) => ({
        filename: file.filename,
        patch: file.patch,
      }));

    const reviewableFiles = diffFiles.filter((file) => shouldReviewFile(file.filename));
    const skippedFilesCount = diffFiles.length - reviewableFiles.length;

    if (diffFiles.length === 0) {
      await upsertReviewComment(
        prNumber,
        buildCommentBody({
          title: 'AI Code Review 结果',
          status: 'completed',
          content: '没有发现可审查的代码变更。',
        }),
        {
          status: 'completed',
          model: MODEL_NAME,
          promptVersion: PROMPT_VERSION,
          fingerprint: 'empty-diff',
        },
      );
      return;
    }

    if (reviewableFiles.length === 0) {
      await upsertReviewComment(
        prNumber,
        buildCommentBody({
          title: 'AI Code Review 结果',
          status: 'completed',
          content: '本次变更未包含需要 AI 审查的代码文件，已跳过模型调用。',
          extraLines: [`Diff 文件数：${diffFiles.length}`, `跳过文件：${skippedFilesCount}`, '策略：仅审查白名单目录'],
        }),
        {
          status: 'completed',
          model: MODEL_NAME,
          promptVersion: PROMPT_VERSION,
          fingerprint: 'skipped-only',
        },
      );
      return;
    }

    const fingerprint = buildDiffFingerprint(reviewableFiles);
    const existingComment = await findExistingReviewComment(prNumber);
    const existingMeta = parseCommentMeta(existingComment?.body);
    const isSameCompletedReview =
      existingMeta?.status === 'completed' &&
      existingMeta?.fingerprint === fingerprint &&
      existingMeta?.model === MODEL_NAME &&
      existingMeta?.promptVersion === PROMPT_VERSION;

    if (isSameCompletedReview) {
      console.log(`Diff unchanged, skip AI review. fingerprint=${fingerprint}`);
      return;
    }

    await upsertReviewComment(
      prNumber,
      buildCommentBody({
        title: 'AI Code Review 进行中',
        status: 'running',
        content: '正在拉取 PR Diff 并调用模型进行审查，请稍候...',
        extraLines: [
          `Diff 指纹：${fingerprint.slice(0, 12)}`,
          `待审查文件：${reviewableFiles.length}`,
          `跳过文件：${skippedFilesCount}`,
        ],
      }),
      {
        status: 'running',
        model: MODEL_NAME,
        promptVersion: PROMPT_VERSION,
        fingerprint,
      },
    );

    const chunks = splitDiffIntoChunks(reviewableFiles);
    const localSecurityFindings = detectLocalSecurityFindings(reviewableFiles);
    const aiFindings = [];

    for (const chunk of chunks) {
      aiFindings.push(...parseAiFindings(await reviewChunk(chunk)));
    }

    const mergedFindings = dedupeFindings([...localSecurityFindings, ...aiFindings]);
    const blockingSecurityFindings = mergedFindings.filter(
      (finding) =>
        finding.category === 'security' && (finding.severity === 'critical' || finding.severity === 'high'),
    );
    const finalReview = formatFindings(mergedFindings);
    await upsertReviewComment(
      prNumber,
      buildCommentBody({
        title: 'AI Code Review 结果',
        status: 'completed',
        content: finalReview,
        extraLines: [
          `Diff 文件数：${diffFiles.length}`,
          `实际审查文件：${reviewableFiles.length}`,
          `跳过文件：${skippedFilesCount}`,
          `分块数：${chunks.length}`,
          `发现数：${mergedFindings.length}`,
          `阻断级安全问题：${blockingSecurityFindings.length}`,
          `Diff 指纹：${fingerprint.slice(0, 12)}`,
        ],
      }),
      {
        status: 'completed',
        model: MODEL_NAME,
        promptVersion: PROMPT_VERSION,
        fingerprint,
      },
    );

    if (FAIL_ON_SECURITY_ISSUES && blockingSecurityFindings.length > 0) {
      throw new Error(`发现 ${blockingSecurityFindings.length} 个阻断级安全问题，已中止通过。`);
    }
  } catch (error) {
    console.error('审查失败:', error);
    const message = error instanceof Error ? error.message : String(error);
    await upsertReviewComment(
      prNumber,
      buildCommentBody({
        title: 'AI Code Review 执行失败',
        status: 'failed',
        content: '本次 AI 审查未完成，请检查 GitHub Actions 日志。',
        extraLines: [`错误信息：${message}`],
      }),
      {
        status: 'failed',
        model: MODEL_NAME,
        promptVersion: PROMPT_VERSION,
        fingerprint: 'unknown',
      },
    );
    process.exitCode = 1;
  }
}

run();
