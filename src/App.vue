<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import BrokenWidget from './components/BrokenWidget.vue';

type ErrorReport = {
  id: string;
  groupId: string;
  projectId: string;
  environment: string;
  type: string;
  message: string;
  createdAt: string;
  release: string;
  breadcrumbs?: Breadcrumb[];
};

type Breadcrumb = {
  type: string;
  category: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  timestamp: string;
  metadata?: Record<string, string | number | boolean | null>;
};

type ErrorGroup = {
  id: string;
  fingerprint: string;
  projectId: string;
  environment: string;
  type: string;
  message: string;
  release: string;
  status: string;
  owner?: string;
  alertLevel?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  eventCount: number;
};

type AlertItem = {
  id: string;
  groupId: string;
  projectId: string;
  environment: string;
  level: string;
  status: string;
  message: string;
  createdAt: string;
};

type ResolvedFrame = {
  functionName: string;
  source: string;
  line: number;
  column: number;
  originalSource?: string;
  originalLine?: number;
  originalColumn?: number;
  snippet?: string[];
};

type ResolutionResult = {
  event: ErrorReport & {
    stackFrames: ResolvedFrame[];
  };
};

const monitorServer = import.meta.env.VITE_MONITOR_SERVER || 'http://127.0.0.1:3001';
const projectId = import.meta.env.VITE_MONITOR_PROJECT_ID;
const environment = import.meta.env.VITE_MONITOR_ENVIRONMENT;
const groups = ref<ErrorGroup[]>([]);
const reports = ref<ErrorReport[]>([]);
const alerts = ref<AlertItem[]>([]);
const selected = ref<ResolutionResult | null>(null);
const selectedGroup = ref<ErrorGroup | null>(null);
const loading = ref(false);
const renderBrokenWidget = ref(false);
const keyword = ref('');
const owner = ref('frontend-oncall');
const release = computed(() => import.meta.env.VITE_APP_RELEASE);

async function refreshReports() {
  loading.value = true;
  try {
    const params = new URLSearchParams({
      projectId,
      environment,
    });

    if (keyword.value.trim()) {
      params.set('search', keyword.value.trim());
    }

    const response = await fetch(`${monitorServer}/api/error-groups?${params.toString()}`);
    const payload = await response.json();
    groups.value = payload.groups;

    const alertParams = new URLSearchParams({
      projectId,
      environment,
      status: 'open',
    });
    const alertsResponse = await fetch(`${monitorServer}/api/alerts?${alertParams.toString()}`);
    const alertsPayload = await alertsResponse.json();
    alerts.value = alertsPayload.alerts;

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

async function inspect(id: string) {
  const response = await fetch(`${monitorServer}/api/errors/${id}/resolution`);
  selected.value = await response.json();
}

async function inspectGroup(groupId: string) {
  const response = await fetch(`${monitorServer}/api/error-groups/${groupId}`);
  const payload = await response.json();
  selectedGroup.value = payload.group;
  reports.value = payload.events;

  if (payload.events.length > 0) {
    await inspect(payload.events[0].id);
  } else {
    selected.value = null;
  }
}

async function updateGroupStatus(status: string) {
  if (!selectedGroup.value) {
    return;
  }

  await fetch(`${monitorServer}/api/error-groups/${selectedGroup.value.id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      status,
      owner: owner.value,
    }),
  });

  await refreshReports();
}

function triggerJsError() {
  const profile: any = {
    id: 1,
    name: 'alice',
  };

  // Intentionally access a missing nested property to test sourcemap reverse lookup.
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

onMounted(refreshReports);
</script>

<template>
  <div class="page-shell">
    <section class="hero-card">
      <p class="eyebrow">Vite + Vue 3 + Sourcemap Deobfuscation</p>
      <h1>前端错误监控系统</h1>
      <p class="hero-copy">
        方案参考大厂通用的 Sentry 思路：浏览器采集错误，构建产物上传 sourcemap，服务端根据
        release 与堆栈反查源码位置。
      </p>

      <div class="hero-meta">
        <span>项目：{{ projectId }}</span>
        <span>环境：{{ environment }}</span>
        <span>当前 Release：{{ release }}</span>
        <span>监控服务：{{ monitorServer }}</span>
      </div>

      <div class="actions">
        <button @click="triggerJsError">制造运行时错误</button>
        <button @click="triggerAsyncError">制造异步错误</button>
        <button @click="triggerVueError">制造 Vue 错误</button>
        <button class="ghost" @click="refreshReports">刷新错误列表</button>
      </div>

      <div class="alert-strip" v-if="alerts.length">
        <span class="alert-badge">Open Alerts {{ alerts.length }}</span>
        <span v-for="alert in alerts.slice(0, 2)" :key="alert.id">
          {{ alert.level.toUpperCase() }} · {{ alert.message }}
        </span>
      </div>
    </section>

    <BrokenWidget v-if="renderBrokenWidget" />

    <section class="panel-grid">
      <article class="panel">
        <div class="panel-header">
          <h2>错误聚合</h2>
          <span>{{ loading ? '加载中...' : `${groups.length} 个分组` }}</span>
        </div>

        <div class="toolbar">
          <input v-model="keyword" type="text" placeholder="搜索 message / type / release" />
          <button class="ghost compact" @click="refreshReports">查询</button>
        </div>

        <div v-if="groups.length === 0" class="empty-state">
          还没有错误事件。先执行一次打点，再回来刷新查看。
        </div>

        <ul v-else class="event-list">
          <li v-for="group in groups" :key="group.id">
            <button class="event-card" @click="inspectGroup(group.id)">
              <strong>{{ group.message }}</strong>
              <span>{{ group.type }} · {{ group.projectId }} · {{ group.environment }}</span>
              <span>最近版本：{{ group.release }}</span>
              <span>状态：{{ group.status }} · 告警：{{ group.alertLevel }}</span>
              <span>出现次数：{{ group.occurrenceCount }}</span>
              <time>最近出现：{{ new Date(group.lastSeenAt).toLocaleString() }}</time>
            </button>
          </li>
        </ul>
      </article>

      <article class="panel detail-panel">
        <div class="panel-header">
          <h2>源码反查结果</h2>
        </div>

        <div v-if="!selected" class="empty-state">
          点击左侧错误分组，查看 sourcemap 还原后的源码定位结果。
        </div>

        <div v-else class="resolution">
          <h3>{{ selectedGroup?.message || selected.event.message }}</h3>
          <p class="resolution-meta">
            {{ selected.event.type }} · {{ selected.event.projectId }} · {{ selected.event.environment }} ·
            {{ selected.event.release }}
          </p>

          <div v-if="selectedGroup" class="group-summary">
            <span>分组 ID：{{ selectedGroup.id }}</span>
            <span>状态：{{ selectedGroup.status }}</span>
            <span>负责人：{{ selectedGroup.owner || '未分配' }}</span>
            <span>累计出现：{{ selectedGroup.occurrenceCount }}</span>
            <span>首次出现：{{ new Date(selectedGroup.firstSeenAt).toLocaleString() }}</span>
          </div>

          <div class="sub-panel">
            <h4>处理动作</h4>
            <div class="toolbar">
              <input v-model="owner" type="text" placeholder="负责人，例如 frontend-oncall" />
              <button class="ghost compact" @click="updateGroupStatus('acknowledged')">标记处理中</button>
              <button class="ghost compact" @click="updateGroupStatus('resolved')">标记已解决</button>
              <button class="ghost compact" @click="updateGroupStatus('ignored')">忽略</button>
            </div>
          </div>

          <div class="sub-panel">
            <h4>同组事件</h4>
            <ul class="inline-events">
              <li v-for="report in reports" :key="report.id">
                <button class="inline-event" @click="inspect(report.id)">
                  <strong>{{ report.release }}</strong>
                  <span>{{ new Date(report.createdAt).toLocaleString() }}</span>
                </button>
              </li>
            </ul>
          </div>

          <div
            v-for="(frame, index) in selected.event.stackFrames"
            :key="`${frame.source}-${frame.line}-${index}`"
            class="frame-card"
          >
            <div class="frame-header">
              <strong>{{ frame.functionName || 'anonymous' }}</strong>
              <span>{{ frame.source }}:{{ frame.line }}:{{ frame.column }}</span>
            </div>
            <div class="frame-original" v-if="frame.originalSource">
              还原源码：{{ frame.originalSource }}:{{ frame.originalLine }}:{{ frame.originalColumn }}
            </div>
            <pre v-if="frame.snippet?.length" class="code-snippet">{{ frame.snippet.join('\n') }}</pre>
          </div>

          <div class="sub-panel" v-if="selected.event.breadcrumbs?.length">
            <h4>Breadcrumbs</h4>
            <ul class="breadcrumb-list">
              <li v-for="(breadcrumb, index) in selected.event.breadcrumbs" :key="`${breadcrumb.timestamp}-${index}`">
                <span class="breadcrumb-level">{{ breadcrumb.level }}</span>
                <strong>{{ breadcrumb.category }}</strong>
                <span>{{ breadcrumb.message }}</span>
                <time>{{ new Date(breadcrumb.timestamp).toLocaleString() }}</time>
              </li>
            </ul>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>
