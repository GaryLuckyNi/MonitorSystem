export const reviewConfig = {
  promptVersion: 'v4',
  maxChunkSize: 15000,
  maxFindingsPerChunk: 8,
  failOnSecurityIssues: process.env.AI_REVIEW_FAIL_ON_SECURITY !== 'false',
  commentMarker: '<!-- ai-code-review-comment -->',
  metaPrefix: '<!-- ai-code-review-meta:',
  metaSuffix: ' -->',
  includeRoots: ['src/', 'server/', 'scripts/', '.github/', 'plugins/', 'tests/'],
  ignoredPatterns: [
    /^dist\//,
    /^coverage\//,
    /^playwright-report\//,
    /^test-results\//,
    /\.min\./,
    /\.map$/,
    /\.snap$/,
    /^package-lock\.json$/,
    /^pnpm-lock\.yaml$/,
    /^yarn\.lock$/,
  ],
  reviewFocusByRoot: {
    'src/': ['潜在 Bug', '回归风险', '性能问题', '前端安全'],
    'server/': ['逻辑错误', '异常处理', '性能问题', '敏感数据泄露'],
    'scripts/': ['CI 稳定性', '脚本健壮性', '安全问题'],
    '.github/': ['权限配置', '凭据泄露', 'workflow 安全性'],
    'plugins/': ['构建逻辑', '发布链路', '安全配置'],
    'tests/': ['测试稳定性', '误报风险', '断言有效性'],
  },
  securityRules: [
    {
      id: 'private-key',
      severity: 'critical',
      pattern: /(BEGIN (RSA|DSA|EC|OPENSSH|PRIVATE) KEY)/,
      title: '疑似提交了私钥材料',
      suggestion: '立即移除密钥内容，废弃并轮换已泄露密钥，改用环境变量或密钥管理服务。',
    },
    {
      id: 'aws-access-key',
      severity: 'high',
      pattern: /\bAKIA[0-9A-Z]{16}\b/,
      title: '疑似提交了 AWS Access Key',
      suggestion: '立即移除并轮换对应凭证，改用 Secret 管理或临时凭证。',
    },
    {
      id: 'api-key',
      severity: 'high',
      pattern: /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"\n]{8,}['"]/i,
      title: '疑似硬编码了密钥或口令',
      suggestion: '不要把密钥、token、password 写入仓库，改用环境变量或 CI Secret。',
    },
    {
      id: 'bearer-token',
      severity: 'high',
      pattern: /Bearer\s+[A-Za-z0-9\-_\.=]{16,}/,
      title: '疑似提交了 Bearer Token',
      suggestion: '立即移除并轮换 token，避免任何可直接使用的认证信息进入仓库。',
    },
  ],
};

export function getFocusAreasForFiles(files) {
  const focus = new Set();

  for (const file of files) {
    const matchedRoot = Object.keys(reviewConfig.reviewFocusByRoot).find((root) => file.filename.startsWith(root));
    for (const item of reviewConfig.reviewFocusByRoot[matchedRoot] || []) {
      focus.add(item);
    }
  }

  return [...focus];
}

export function shouldReviewFile(filename) {
  const isAllowedRoot = reviewConfig.includeRoots.some((prefix) => filename.startsWith(prefix));
  if (!isAllowedRoot) {
    return false;
  }

  return !reviewConfig.ignoredPatterns.some((pattern) => pattern.test(filename));
}
