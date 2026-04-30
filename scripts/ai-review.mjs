	import { Octokit } from "@actions/github";
	import OpenAI from "openai"; // DeepSeek API 兼容 OpenAI SDK，无需替换依赖库
	import { context } from "@actions/github";
	// 初始化 GitHub 客户端
	const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
	// 初始化 DeepSeek 客户端（通过 OpenAI SDK 指向 DeepSeek 接口）
	const deepseek = new OpenAI({
	  apiKey: process.env.DEEPSEEK_API_KEY,
	  baseURL: "https://api.deepseek.com", // DeepSeek 的 API Base URL
	});
	// 定义单次审查的最大 Diff 长度阈值
	const MAX_CHUNK_SIZE = 15000;
	async function run() {
	  try {
	    let prNumber;
	    // 判断触发事件，获取 PR 号
	    if (context.eventName === "pull_request") {
	      prNumber = context.payload.pull_request.number;
	    } else if (context.eventName === "issue_comment") {
	      prNumber = context.payload.issue.number;
	    }
	    if (!prNumber) {
	      console.log("无法获取 PR 号，跳过审查。");
	      return;
	    }
	    // 如果是评论触发，先留个言表示正在审查
	    if (context.eventName === "issue_comment") {
	      await octokit.rest.issues.createComment({
	        owner: context.repo.owner,
	        repo: context.repo.repo,
	        issue_number: prNumber,
	        body: "⏳ AI 正在审查代码中，请稍候...",
	      });
	    }
	    // 获取 PR 的文件列表（自带按文件拆分的 Diff，比 pulls.get 更易处理）
	    const { data: files } = await octokit.rest.pulls.listFiles({
	      owner: context.repo.owner,
	      repo: context.repo.repo,
	      pull_number: prNumber,
	    });
	    // 过滤掉没有 patch 的文件（如二进制文件、删除的空文件等）
	    const diffFiles = files.filter((f) => f.patch).map((f) => ({
	      filename: f.filename,
	      patch: f.patch,
	    }));
	    if (diffFiles.length === 0) {
	      await octokit.rest.issues.createComment({
	        owner: context.repo.owner,
	        repo: context.repo.repo,
	        issue_number: prNumber,
	        body: "### 🤖 AI Code Review 结果\n\n没有发现可审查的代码变更。",
	      });
	      return;
	    }
	    const totalDiffSize = diffFiles.reduce((sum, f) => sum + f.patch.length, 0);
	    const chunks = [];
	    // 核心优化：根据 Diff 大小动态决定是否拆分
	    if (totalDiffSize <= MAX_CHUNK_SIZE) {
	      // 小 PR：合并为一个整体上下文，让大模型拥有全局视野
	      const fullDiff = diffFiles
	        .map((f) => `--- File: ${f.filename} ---\n${f.patch}`)
	        .join("\n\n");
	      chunks.push(fullDiff);
	    } else {
	      // 大 PR：按文件拆分并组装分块，避免超过上下文窗口
	      let currentChunk = "";
	      for (const file of diffFiles) {
	        // 单个文件过大时进行截断，防止单文件撑爆上下文
	        const fileContent =
	          file.patch.length > MAX_CHUNK_SIZE / 2
	            ? `--- File: ${file.filename} ---\n${file.patch.substring(0, MAX_CHUNK_SIZE / 2)}\n... [该文件 Diff 过长，已截断]`
	            : `--- File: ${file.filename} ---\n${file.patch}`;
	        if (currentChunk.length + fileContent.length > MAX_CHUNK_SIZE) {
	          chunks.push(currentChunk);
	          currentChunk = fileContent;
	        } else {
	          currentChunk += "\n\n" + fileContent;
	        }
	      }
	      if (currentChunk) {
	        chunks.push(currentChunk);
	      }
	    }
	    // 收集所有分块的审查结果
	    const reviewResults = [];
	    for (const chunk of chunks) {
	      const prompt = `
	你是一位资深的前端架构师，正在进行 Code Review。请审查以下 Git Diff 代码变更。
	重点关注以下方面：
	1. 潜在的 Bug 或逻辑错误
	2. 性能问题
	3. 安全漏洞
	4. 代码规范与可读性
	请用中文输出审查意见，按文件或模块分类列出。如果代码很优秀，没有问题，请说"代码看起来很棒！"。
	Git Diff:
	${chunk}
	`;
	      // 调用 DeepSeek 模型
	      const completion = await deepseek.chat.completions.create({
	        model: "deepseek-coder", // DeepSeek 专门针对代码优化的模型
	        messages: [{ role: "user", content: prompt }],
	        temperature: 0.2,
	      });
	      reviewResults.push(completion.choices[0].message.content || "该部分审查无返回结果。");
	    }
	    // 合并审查结果并评论到 PR
	    const finalReview = reviewResults.join("\n\n---\n\n");
	    await octokit.rest.issues.createComment({
	      owner: context.repo.owner,
	      repo: context.repo.repo,
	      issue_number: prNumber,
	      body: `### 🤖 AI Code Review 结果\n\n${finalReview}`,
	    });
	  } catch (error) {
	    console.error("审查失败:", error);
	  }
	}
	run();