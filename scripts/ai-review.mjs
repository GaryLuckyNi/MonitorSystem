import * as github from '@actions/github';
import OpenAI from 'openai';

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const MODEL_API_KEY = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY;
const MODEL_BASE_URL = process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com' : undefined;
const MODEL_NAME = process.env.AI_REVIEW_MODEL || (process.env.DEEPSEEK_API_KEY ? 'deepseek-v4-flash' : 'gpt-4.1-mini');
const MAX_CHUNK_SIZE = 15000;
const COMMENT_MARKER = '<!-- ai-code-review-comment -->';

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

async function reviewChunk(chunk) {
  const prompt = `
你是一位资深的前端架构师，正在进行 Code Review。请审查以下 Git Diff 代码变更。
重点关注以下方面：
1. 潜在的 Bug 或逻辑错误
2. 性能问题
3. 安全漏洞
4. 代码规范与可读性
请用中文输出审查意见，按文件或模块分类列出。如果代码很优秀，没有问题，请说“代码看起来很棒！”。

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

async function postComment(issueNumber, body) {
  await octokit.rest.issues.createComment({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: issueNumber,
    body,
  });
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

async function upsertReviewComment(issueNumber, body) {
  const commentBody = `${COMMENT_MARKER}\n${body}`;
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
    await upsertReviewComment(
      prNumber,
      buildCommentBody({
        title: 'AI Code Review 进行中',
        status: 'running',
        content: '正在拉取 PR Diff 并调用模型进行审查，请稍候...',
      }),
    );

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

    if (diffFiles.length === 0) {
      await upsertReviewComment(
        prNumber,
        buildCommentBody({
          title: 'AI Code Review 结果',
          status: 'completed',
          content: '没有发现可审查的代码变更。',
        }),
      );
      return;
    }

    const chunks = splitDiffIntoChunks(diffFiles);
    const reviewResults = [];

    for (const chunk of chunks) {
      reviewResults.push(await reviewChunk(chunk));
    }

    const finalReview = reviewResults.join('\n\n---\n\n');
    await upsertReviewComment(
      prNumber,
      buildCommentBody({
        title: 'AI Code Review 结果',
        status: 'completed',
        content: finalReview,
        extraLines: [`Diff 文件数：${diffFiles.length}`, `分块数：${chunks.length}`],
      }),
    );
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
    );
    process.exitCode = 1;
  }
}

run();
