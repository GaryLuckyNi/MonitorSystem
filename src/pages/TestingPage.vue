<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiGet } from '../lib/api';

const health = ref<{ ok: boolean; notifier: string; database: string } | null>(null);

onMounted(async () => {
  health.value = await apiGet('/api/health');
});

const commands = [
  'npm run test:e2e',
  'npm run test:e2e:ai',
  'npm run test:e2e:report',
];
</script>

<template>
  <section class="page-grid">
    <article class="panel hero-panel">
      <div class="panel-header">
        <h3>Playwright + AI 自动化测试</h3>
      </div>
      <p class="hero-copy">
        这套测试会先启动监控服务、构建并预览前端，再用 Playwright 走通关键路径。测试结束后，
        AI 分析脚本会读取 JSON 报告，在配置了 `OPENAI_API_KEY` 时生成排障摘要。
      </p>

      <div class="context-card inline">
        <span>服务状态：{{ health?.ok ? 'online' : 'unknown' }}</span>
        <span>通知方式：{{ health?.notifier || 'console' }}</span>
        <span>数据库：{{ health?.database || 'monitor.db' }}</span>
      </div>

      <div class="command-list">
        <code v-for="command in commands" :key="command">{{ command }}</code>
      </div>
    </article>

    <article class="panel">
      <div class="panel-header">
        <h3>覆盖场景</h3>
      </div>
      <ul class="event-list">
        <li class="list-row">
          <strong>概览页</strong>
          <span>验证 dashboard 指标与最新 release 列表渲染</span>
        </li>
        <li class="list-row">
          <strong>问题排查页</strong>
          <span>制造错误、查看分组详情、验证 breadcrumb 与状态流转</span>
        </li>
        <li class="list-row">
          <strong>发布页</strong>
          <span>验证 release 分页、时间筛选与 sourcemap 归档记录</span>
        </li>
      </ul>
    </article>
  </section>
</template>
