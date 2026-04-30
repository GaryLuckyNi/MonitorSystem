<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiGet, monitorContext } from '../lib/api';
import type { DashboardSummary } from '../types/monitor';

const summary = ref<DashboardSummary | null>(null);
const loading = ref(false);

async function refresh() {
  loading.value = true;
  try {
    summary.value = await apiGet<DashboardSummary>('/api/dashboard/summary', {
      projectId: monitorContext.projectId,
      environment: monitorContext.environment,
    });
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <section class="page-grid">
    <article class="panel hero-panel">
      <div class="panel-header">
        <h3>监控总览</h3>
        <button class="ghost compact" @click="refresh">刷新概览</button>
      </div>
      <p class="hero-copy">
        当前版本已经切到 SQLite 存储，支持 issue 聚合、告警通知、release 归档和后续 Playwright 回归。
      </p>

      <div class="metrics-grid" v-if="summary">
        <div class="metric-card">
          <span>问题分组</span>
          <strong>{{ summary.metrics.totalGroups }}</strong>
        </div>
        <div class="metric-card">
          <span>待处理</span>
          <strong>{{ summary.metrics.openGroups }}</strong>
        </div>
        <div class="metric-card">
          <span>Open Alerts</span>
          <strong>{{ summary.metrics.openAlerts }}</strong>
        </div>
        <div class="metric-card critical">
          <span>Critical Alerts</span>
          <strong>{{ summary.metrics.criticalAlerts }}</strong>
        </div>
        <div class="metric-card">
          <span>24h 事件</span>
          <strong>{{ summary.metrics.events24h }}</strong>
        </div>
        <div class="metric-card">
          <span>Release 数量</span>
          <strong>{{ summary.metrics.releases }}</strong>
        </div>
      </div>
    </article>

    <article class="panel">
      <div class="panel-header">
        <h3>最新告警</h3>
      </div>
      <div v-if="!summary && loading" class="empty-state">正在加载概览数据...</div>
      <ul v-else class="event-list">
        <li v-for="alert in summary?.recentAlerts || []" :key="alert.id" class="list-row">
          <strong>{{ alert.level.toUpperCase() }}</strong>
          <span>{{ alert.message }}</span>
          <time>{{ new Date(alert.createdAt).toLocaleString() }}</time>
        </li>
      </ul>
    </article>

    <article class="panel">
      <div class="panel-header">
        <h3>最新问题分组</h3>
      </div>
      <ul class="event-list">
        <li v-for="group in summary?.recentGroups || []" :key="group.id" class="list-row">
          <strong>{{ group.message }}</strong>
          <span>{{ group.status }} · {{ group.alertLevel }}</span>
          <time>{{ new Date(group.lastSeenAt).toLocaleString() }}</time>
        </li>
      </ul>
    </article>

    <article class="panel">
      <div class="panel-header">
        <h3>最近 Release</h3>
      </div>
      <ul class="event-list">
        <li v-for="release in summary?.recentReleases || []" :key="release.releaseKey" class="list-row">
          <strong>{{ release.release }}</strong>
          <span>{{ release.artifactCount }} 个产物</span>
          <time>{{ new Date(release.uploadedAt).toLocaleString() }}</time>
        </li>
      </ul>
    </article>
  </section>
</template>
