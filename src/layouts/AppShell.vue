<script setup lang="ts">
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { computed } from 'vue';
import { monitorContext } from '../lib/api';

const route = useRoute();
const items = [
  { name: '概览', to: '/' },
  { name: '问题排查', to: '/issues' },
  { name: '发布管理', to: '/releases' },
  { name: '自动化测试', to: '/testing' },
];

const pageTitle = computed(() => items.find((item) => item.to === route.path)?.name || '错误监控系统');
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand-card">
        <p class="eyebrow">Monitoring Control Plane</p>
        <h1>错误监控系统</h1>
        <p class="brand-copy">
          以 Sentry 风格的数据链路为基础，补齐数据库、告警通知、分页筛选与自动化测试。
        </p>
      </div>

      <nav class="nav-list">
        <RouterLink
          v-for="item in items"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :class="{ active: route.path === item.to }"
        >
          {{ item.name }}
        </RouterLink>
      </nav>

      <div class="context-card">
        <span>项目：{{ monitorContext.projectId }}</span>
        <span>环境：{{ monitorContext.environment }}</span>
        <span>Release：{{ monitorContext.release }}</span>
      </div>
    </aside>

    <main class="content-shell">
      <header class="page-header">
        <div>
          <p class="eyebrow">Vite + Vue 3 + SQLite + Playwright</p>
          <h2>{{ pageTitle }}</h2>
        </div>
        <p class="page-copy">监控、告警、源码反查与自动化回归统一在一个控制台里。</p>
      </header>

      <RouterView />
    </main>
  </div>
</template>
