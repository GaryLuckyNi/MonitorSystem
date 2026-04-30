<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiGet, monitorContext } from '../lib/api';
import type { PaginationMeta, ReleaseItem } from '../types/monitor';

const releases = ref<ReleaseItem[]>([]);
const meta = ref<PaginationMeta>({
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 1,
});
const filters = ref({
  page: 1,
  pageSize: 10,
  dateFrom: '',
  dateTo: '',
});

async function refresh() {
  const payload = await apiGet<{ items: ReleaseItem[]; meta: PaginationMeta }>('/api/releases', {
    projectId: monitorContext.projectId,
    environment: monitorContext.environment,
    page: filters.value.page,
    pageSize: filters.value.pageSize,
    dateFrom: filters.value.dateFrom,
    dateTo: filters.value.dateTo,
  });
  releases.value = payload.items;
  meta.value = payload.meta;
}

onMounted(refresh);
</script>

<template>
  <section class="page-grid">
    <article class="panel wide-panel">
      <div class="panel-header">
        <h3>Release 与 Sourcemap 归档</h3>
        <button class="ghost compact" @click="refresh">刷新列表</button>
      </div>

      <div class="toolbar wrap">
        <input v-model="filters.dateFrom" type="date" />
        <input v-model="filters.dateTo" type="date" />
        <button class="ghost compact" @click="filters.page = 1; refresh()">应用筛选</button>
      </div>

      <div class="table-shell">
        <table>
          <thead>
            <tr>
              <th>Release</th>
              <th>项目</th>
              <th>环境</th>
              <th>产物数</th>
              <th>上传时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="release in releases" :key="release.releaseKey">
              <td>{{ release.release }}</td>
              <td>{{ release.projectId }}</td>
              <td>{{ release.environment }}</td>
              <td>{{ release.artifactCount }}</td>
              <td>{{ new Date(release.uploadedAt).toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="pagination">
        <button class="ghost compact" @click="filters.page = Math.max(1, filters.page - 1); refresh()">上一页</button>
        <span>第 {{ meta.page }} / {{ meta.totalPages }} 页</span>
        <button class="ghost compact" @click="filters.page = Math.min(meta.totalPages, filters.page + 1); refresh()">下一页</button>
      </div>
    </article>
  </section>
</template>
