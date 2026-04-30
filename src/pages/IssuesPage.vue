<script setup lang="ts">
import { onMounted, ref } from 'vue';
import BrokenWidget from '../components/BrokenWidget.vue';
import { apiGet, apiPatch, monitorContext } from '../lib/api';
import type { ErrorGroup, ErrorReport, PaginationMeta, ResolutionResult } from '../types/monitor';

const groups = ref<ErrorGroup[]>([]);
const reports = ref<ErrorReport[]>([]);
const selected = ref<ResolutionResult | null>(null);
const selectedGroup = ref<ErrorGroup | null>(null);
const renderBrokenWidget = ref(false);
const loading = ref(false);
const owner = ref('frontend-oncall');
const filters = ref({
  search: '',
  status: '',
  dateFrom: '',
  dateTo: '',
  page: 1,
  pageSize: 8,
});
const meta = ref<PaginationMeta>({
  page: 1,
  pageSize: 8,
  total: 0,
  totalPages: 1,
});

async function refreshGroups() {
  loading.value = true;
  try {
    const payload = await apiGet<{ groups: ErrorGroup[]; meta: PaginationMeta }>('/api/error-groups', {
      projectId: monitorContext.projectId,
      environment: monitorContext.environment,
      search: filters.value.search,
      status: filters.value.status,
      dateFrom: filters.value.dateFrom,
      dateTo: filters.value.dateTo,
      page: filters.value.page,
      pageSize: filters.value.pageSize,
    });

    groups.value = payload.groups;
    meta.value = payload.meta;

    if (groups.value.length > 0) {
      await inspectGroup(groups.value[0].id);
    } else {
      selectedGroup.value = null;
      reports.value = [];
      selected.value = null;
    }
  } finally {
    loading.value = false;
  }
}

async function inspectGroup(groupId: string) {
  const payload = await apiGet<{ group: ErrorGroup; events: ErrorReport[] }>('/api/error-groups/' + groupId, {
    page: 1,
    pageSize: 20,
  });
  selectedGroup.value = payload.group;
  owner.value = payload.group.owner || 'frontend-oncall';
  reports.value = payload.events;

  if (payload.events.length > 0) {
    await inspectEvent(payload.events[0].id);
  } else {
    selected.value = null;
  }
}

async function inspectEvent(id: string) {
  selected.value = await apiGet<ResolutionResult>('/api/errors/' + id + '/resolution');
}

async function updateStatus(status: string) {
  if (!selectedGroup.value) {
    return;
  }

  await apiPatch<{ group: ErrorGroup }>('/api/error-groups/' + selectedGroup.value.id, {
    status,
    owner: owner.value,
  });
  await refreshGroups();
}

function triggerRuntimeError() {
  const profile: any = { id: 1, name: 'alice' };
  return profile.account.settings.theme.mode;
}

function triggerAsyncError() {
  Promise.resolve().then(() => {
    throw new Error('异步任务执行失败：payment status is undefined');
  });
}

function triggerVueError() {
  renderBrokenWidget.value = true;
}

function nextPage() {
  if (filters.value.page < meta.value.totalPages) {
    filters.value.page += 1;
    refreshGroups();
  }
}

function prevPage() {
  if (filters.value.page > 1) {
    filters.value.page -= 1;
    refreshGroups();
  }
}

onMounted(refreshGroups);
</script>

<template>
  <section class="page-grid wide">
    <article class="panel wide-panel">
      <div class="panel-header">
        <h3>问题分组</h3>
        <span>{{ loading ? '加载中...' : `共 ${meta.total} 条，当前第 ${meta.page}/${meta.totalPages} 页` }}</span>
      </div>

      <div class="toolbar wrap">
        <input v-model="filters.search" type="text" placeholder="搜索 message / type / release" />
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option value="open">open</option>
          <option value="acknowledged">acknowledged</option>
          <option value="resolved">resolved</option>
          <option value="ignored">ignored</option>
        </select>
        <input v-model="filters.dateFrom" type="date" />
        <input v-model="filters.dateTo" type="date" />
        <button class="ghost compact" @click="filters.page = 1; refreshGroups()">查询</button>
      </div>

      <div class="toolbar wrap">
        <button @click="triggerRuntimeError">制造运行时错误</button>
        <button @click="triggerAsyncError">制造异步错误</button>
        <button @click="triggerVueError">制造 Vue 错误</button>
      </div>

      <BrokenWidget v-if="renderBrokenWidget" />

      <div class="split-grid">
        <div>
          <ul class="event-list">
            <li v-for="group in groups" :key="group.id">
              <button class="event-card" @click="inspectGroup(group.id)">
                <strong>{{ group.message }}</strong>
                <span>{{ group.type }} · {{ group.status }} · {{ group.alertLevel }}</span>
                <span>负责人：{{ group.owner || '未分配' }}</span>
                <span>版本：{{ group.release }}</span>
                <time>{{ new Date(group.lastSeenAt).toLocaleString() }}</time>
              </button>
            </li>
          </ul>

          <div class="pagination">
            <button class="ghost compact" @click="prevPage">上一页</button>
            <button class="ghost compact" @click="nextPage">下一页</button>
          </div>
        </div>

        <div class="detail-column">
          <div v-if="!selectedGroup" class="empty-state">选择左侧分组查看详情。</div>

          <template v-else>
            <article class="sub-panel">
              <h4>{{ selectedGroup.message }}</h4>
              <div class="group-summary">
                <span>状态：{{ selectedGroup.status }}</span>
                <span>等级：{{ selectedGroup.alertLevel }}</span>
                <span>次数：{{ selectedGroup.occurrenceCount }}</span>
                <span>首次出现：{{ new Date(selectedGroup.firstSeenAt).toLocaleString() }}</span>
              </div>
              <div class="toolbar wrap">
                <input v-model="owner" type="text" placeholder="负责人，例如 frontend-oncall" />
                <button class="ghost compact" @click="updateStatus('acknowledged')">处理中</button>
                <button class="ghost compact" @click="updateStatus('resolved')">已解决</button>
                <button class="ghost compact" @click="updateStatus('ignored')">忽略</button>
              </div>
            </article>

            <article class="sub-panel">
              <h4>同组事件</h4>
              <ul class="inline-events">
                <li v-for="report in reports" :key="report.id">
                  <button class="inline-event" @click="inspectEvent(report.id)">
                    <strong>{{ report.release }}</strong>
                    <span>{{ new Date(report.createdAt).toLocaleString() }}</span>
                  </button>
                </li>
              </ul>
            </article>

            <article class="sub-panel" v-if="selected">
              <h4>源码反查</h4>
              <div v-for="(frame, index) in selected.event.stackFrames" :key="`${frame.source}-${index}`" class="frame-card">
                <div class="frame-header">
                  <strong>{{ frame.functionName || 'anonymous' }}</strong>
                  <span>{{ frame.source }}:{{ frame.line }}:{{ frame.column }}</span>
                </div>
                <div v-if="frame.originalSource" class="frame-original">
                  {{ frame.originalSource }}:{{ frame.originalLine }}:{{ frame.originalColumn }}
                </div>
                <pre v-if="frame.snippet?.length" class="code-snippet">{{ frame.snippet.join('\n') }}</pre>
              </div>
            </article>

            <article class="sub-panel" v-if="selected?.event.breadcrumbs?.length">
              <h4>Breadcrumbs</h4>
              <ul class="breadcrumb-list">
                <li v-for="(breadcrumb, index) in selected.event.breadcrumbs" :key="`${breadcrumb.timestamp}-${index}`">
                  <span class="breadcrumb-level">{{ breadcrumb.level }}</span>
                  <strong>{{ breadcrumb.category }}</strong>
                  <span>{{ breadcrumb.message }}</span>
                  <time>{{ new Date(breadcrumb.timestamp).toLocaleString() }}</time>
                </li>
              </ul>
            </article>
          </template>
        </div>
      </div>
    </article>
  </section>
</template>
