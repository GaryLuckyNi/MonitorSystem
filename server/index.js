import cors from 'cors';
import express from 'express';
import crypto from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceMapConsumer } from 'source-map';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storageRoot = path.join(__dirname, 'storage');
const sourcemapRoot = path.join(storageRoot, 'sourcemaps');
const dbPath = path.join(storageRoot, 'db.json');

const defaultProjectId = process.env.MONITOR_DEFAULT_PROJECT || 'vite-vue3-monitor';
const defaultIngestKey = process.env.MONITOR_INGEST_KEY || 'public_demo_key';
const defaultUploadToken = process.env.MONITOR_UPLOAD_TOKEN || 'upload_demo_token';

const projectRegistry = {
  [defaultProjectId]: {
    projectId: defaultProjectId,
    ingestKey: defaultIngestKey,
    uploadToken: defaultUploadToken,
  },
};

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

async function ensureStorage() {
  await mkdir(sourcemapRoot, { recursive: true });

  try {
    await readFile(dbPath, 'utf8');
  } catch {
    await writeFile(
      dbPath,
      JSON.stringify(
        {
          errors: [],
          groups: {},
          alerts: [],
          releases: {},
        },
        null,
        2,
      ),
    );
  }
}

async function readDb() {
  await ensureStorage();
  const raw = await readFile(dbPath, 'utf8');
  const db = JSON.parse(raw);
  db.errors ||= [];
  db.groups ||= {};
  db.alerts ||= [];
  db.releases ||= {};
  return db;
}

async function writeDb(db) {
  await writeFile(dbPath, JSON.stringify(db, null, 2));
}

function normalizeFileKey(filePath) {
  return filePath.replace(/^\//, '');
}

function getReleaseKey(projectId, environment, release) {
  return `${projectId}:${environment}:${release}`;
}

function getProjectConfig(projectId) {
  return projectRegistry[projectId];
}

function verifyProjectRequest(request, { expectUploadToken = false } = {}) {
  const projectId = request.header('X-Monitor-Project') || request.body.projectId;
  const config = getProjectConfig(projectId);

  if (!projectId || !config) {
    return { ok: false, status: 401, message: 'unknown project' };
  }

  if (expectUploadToken) {
    const token = request.header('X-Monitor-Token');
    if (token !== config.uploadToken) {
      return { ok: false, status: 401, message: 'invalid upload token' };
    }
  } else {
    const key = request.header('X-Monitor-Key');
    if (config.ingestKey && key !== config.ingestKey) {
      return { ok: false, status: 401, message: 'invalid ingest key' };
    }
  }

  return { ok: true, projectId };
}

function getCodeFrame(content, line, column) {
  const lines = content.split('\n');
  const start = Math.max(line - 2, 0);
  const end = Math.min(line + 1, lines.length);

  return lines.slice(start, end).map((codeLine, index) => {
    const lineNumber = start + index + 1;
    const marker = lineNumber === line ? '>' : ' ';
    const pointer = lineNumber === line ? `${' '.repeat(column + String(lineNumber).length + 3)}^` : '';
    return `${marker} ${lineNumber} | ${codeLine}${pointer ? `\n${pointer}` : ''}`;
  });
}

function sanitizeMessage(message = '') {
  return String(message)
    .replace(/\b\d+\b/g, '<num>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\s+/g, ' ')
    .trim();
}

function createGroupFingerprint(event) {
  const topFrame = event.stackFrames?.[0];
  const sourceKey = topFrame?.source ? normalizeFileKey(new URL(topFrame.source, 'http://127.0.0.1').pathname) : 'no-source';
  const base = [
    event.projectId,
    event.environment,
    event.type,
    sanitizeMessage(event.message),
    sourceKey,
    topFrame?.functionName || 'anonymous',
  ].join('|');

  return crypto.createHash('sha1').update(base).digest('hex').slice(0, 16);
}

function buildGroupSummary(group, events) {
  return {
    id: group.id,
    fingerprint: group.fingerprint,
    projectId: group.projectId,
    environment: group.environment,
    type: group.type,
    message: group.message,
    release: group.release,
    status: group.status,
    owner: group.owner,
    alertLevel: group.alertLevel,
    firstSeenAt: group.firstSeenAt,
    lastSeenAt: group.lastSeenAt,
    occurrenceCount: group.occurrenceCount,
    eventCount: events.length,
  };
}

function evaluateAlertLevel(group) {
  if (group.occurrenceCount >= 5) {
    return 'critical';
  }

  if (group.occurrenceCount >= 2) {
    return 'warning';
  }

  return 'none';
}

function appendAlertIfNeeded(db, group, event) {
  const previousLevel = group.alertLevel || 'none';
  const nextLevel = evaluateAlertLevel(group);
  group.alertLevel = nextLevel;

  if (nextLevel === 'none' || nextLevel === previousLevel) {
    return;
  }

  db.alerts.unshift({
    id: `alt_${Date.now()}`,
    groupId: group.id,
    projectId: group.projectId,
    environment: group.environment,
    level: nextLevel,
    status: 'open',
    message: `${group.message} reached ${group.occurrenceCount} occurrences`,
    createdAt: event.createdAt,
  });
}

function listGroups(db, filters) {
  const groups = Object.values(db.groups)
    .filter((group) => {
      if (filters.projectId && group.projectId !== filters.projectId) {
        return false;
      }

      if (filters.environment && group.environment !== filters.environment) {
        return false;
      }

      if (filters.search) {
        const keyword = filters.search.toLowerCase();
        const haystack = `${group.message} ${group.type} ${group.release} ${group.projectId} ${group.environment}`.toLowerCase();
        if (!haystack.includes(keyword)) {
          return false;
        }
      }

      return true;
    })
    .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());

  return groups.map((group) =>
    buildGroupSummary(
      group,
      db.errors.filter((event) => event.groupId === group.id),
    ),
  );
}

app.get('/api/health', (_request, response) => {
  response.json({
    ok: true,
    projects: Object.keys(projectRegistry),
  });
});

app.get('/api/projects', (_request, response) => {
  response.json({
    projects: Object.values(projectRegistry).map((project) => ({
      projectId: project.projectId,
      environments: ['production', 'staging', 'development'],
    })),
  });
});

app.post('/api/releases/:release/artifacts', async (request, response) => {
  const auth = verifyProjectRequest(request, { expectUploadToken: true });
  if (!auth.ok) {
    response.status(auth.status).json({ message: auth.message });
    return;
  }

  const db = await readDb();
  const { release } = request.params;
  const { artifacts = [], environment = 'production' } = request.body;
  const projectId = auth.projectId;
  const releaseKey = getReleaseKey(projectId, environment, release);

  await mkdir(path.join(sourcemapRoot, projectId, environment, release), { recursive: true });

  db.releases[releaseKey] ||= {
    projectId,
    environment,
    release,
    uploadedAt: new Date().toISOString(),
    artifacts: {},
  };

  for (const artifact of artifacts) {
    const bundlePath = path.join(sourcemapRoot, projectId, environment, release, artifact.codeFileName);
    const mapPath = path.join(sourcemapRoot, projectId, environment, release, artifact.mapFileName);

    await mkdir(path.dirname(bundlePath), { recursive: true });
    await mkdir(path.dirname(mapPath), { recursive: true });

    await writeFile(bundlePath, Buffer.from(artifact.bundleBase64, 'base64'));
    await writeFile(mapPath, Buffer.from(artifact.sourcemapBase64, 'base64'));

    db.releases[releaseKey].artifacts[normalizeFileKey(artifact.minifiedUrl)] = {
      file: normalizeFileKey(artifact.file),
      minifiedUrl: normalizeFileKey(artifact.minifiedUrl),
      bundlePath,
      mapPath,
    };
  }

  await writeDb(db);
  response.status(201).json({ ok: true, projectId, environment, release, artifactCount: artifacts.length });
});

app.post('/api/errors/report', async (request, response) => {
  const auth = verifyProjectRequest(request);
  if (!auth.ok) {
    response.status(auth.status).json({ message: auth.message });
    return;
  }

  const db = await readDb();
  const createdAt = request.body.createdAt || new Date().toISOString();
  const event = {
    id: `evt_${Date.now()}`,
    projectId: auth.projectId,
    environment: request.body.environment || 'production',
    ...request.body,
    createdAt,
  };

  const fingerprint = createGroupFingerprint(event);
  const groupId = `grp_${fingerprint}`;
  const existingGroup = db.groups[groupId];

  if (existingGroup) {
    existingGroup.firstSeenAt =
      new Date(createdAt).getTime() < new Date(existingGroup.firstSeenAt).getTime()
        ? createdAt
        : existingGroup.firstSeenAt;
    existingGroup.lastSeenAt =
      new Date(createdAt).getTime() > new Date(existingGroup.lastSeenAt).getTime()
        ? createdAt
        : existingGroup.lastSeenAt;
    existingGroup.release = event.release;
    existingGroup.occurrenceCount += 1;
  } else {
    db.groups[groupId] = {
      id: groupId,
      fingerprint,
      projectId: event.projectId,
      environment: event.environment,
      type: event.type,
      message: event.message,
      release: event.release,
      status: 'open',
      owner: '',
      firstSeenAt: createdAt,
      lastSeenAt: createdAt,
      occurrenceCount: 1,
      alertLevel: 'none',
    };
  }

  appendAlertIfNeeded(db, db.groups[groupId], event);
  event.groupId = groupId;
  db.errors.unshift(event);
  await writeDb(db);
  response.status(201).json({ ok: true, id: event.id, groupId });
});

app.get('/api/errors', async (request, response) => {
  const db = await readDb();
  const { projectId, environment, search, groupId } = request.query;
  const errors = db.errors.filter((item) => {
    if (projectId && item.projectId !== projectId) {
      return false;
    }

    if (environment && item.environment !== environment) {
      return false;
    }

    if (groupId && item.groupId !== groupId) {
      return false;
    }

    if (search) {
      const keyword = String(search).toLowerCase();
      const haystack = `${item.message} ${item.type} ${item.release}`.toLowerCase();
      if (!haystack.includes(keyword)) {
        return false;
      }
    }

    return true;
  });

  response.json(
    errors.map((item) => ({
      id: item.id,
      groupId: item.groupId,
      projectId: item.projectId,
      environment: item.environment,
      type: item.type,
      message: item.message,
      createdAt: item.createdAt,
      release: item.release,
    })),
  );
});

app.get('/api/error-groups', async (request, response) => {
  const db = await readDb();
  response.json({
    groups: listGroups(db, {
      projectId: request.query.projectId,
      environment: request.query.environment,
      search: request.query.search,
    }),
  });
});

app.get('/api/alerts', async (request, response) => {
  const db = await readDb();
  const alerts = db.alerts.filter((item) => {
    if (request.query.projectId && item.projectId !== request.query.projectId) {
      return false;
    }

    if (request.query.environment && item.environment !== request.query.environment) {
      return false;
    }

    if (request.query.status && item.status !== request.query.status) {
      return false;
    }

    return true;
  });

  response.json({ alerts });
});

app.get('/api/error-groups/:groupId', async (request, response) => {
  const db = await readDb();
  const group = db.groups[request.params.groupId];

  if (!group) {
    response.status(404).json({ message: 'group not found' });
    return;
  }

  const events = db.errors
    .filter((item) => item.groupId === group.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  response.json({
    group: buildGroupSummary(group, events),
    events: events.map((item) => ({
      id: item.id,
      groupId: item.groupId,
      projectId: item.projectId,
      environment: item.environment,
      type: item.type,
      message: item.message,
      createdAt: item.createdAt,
      release: item.release,
      breadcrumbs: item.breadcrumbs || [],
    })),
  });
});

app.patch('/api/error-groups/:groupId', async (request, response) => {
  const db = await readDb();
  const group = db.groups[request.params.groupId];

  if (!group) {
    response.status(404).json({ message: 'group not found' });
    return;
  }

  if (request.body.status) {
    group.status = request.body.status;
  }

  if (request.body.owner !== undefined) {
    group.owner = request.body.owner;
  }

  if (group.status === 'resolved') {
    db.alerts.forEach((alert) => {
      if (alert.groupId === group.id && alert.status === 'open') {
        alert.status = 'closed';
      }
    });
  }

  await writeDb(db);
  response.json({
    group: buildGroupSummary(group, db.errors.filter((item) => item.groupId === group.id)),
  });
});

app.get('/api/errors/:id/resolution', async (request, response) => {
  const db = await readDb();
  const event = db.errors.find((item) => item.id === request.params.id);

  if (!event) {
    response.status(404).json({ message: 'event not found' });
    return;
  }

  const releaseArtifacts =
    db.releases[getReleaseKey(event.projectId, event.environment, event.release)]?.artifacts || {};

  const stackFrames = await Promise.all(
    (event.stackFrames || []).map(async (frame) => {
      const frameUrl = new URL(frame.source, 'http://127.0.0.1');
      const artifact = releaseArtifacts[normalizeFileKey(frameUrl.pathname)];

      if (!artifact) {
        return {
          ...frame,
          originalSource: null,
          snippet: ['未找到对应 project/environment/release 下的 sourcemap 文件。'],
        };
      }

      const [rawMap, bundleContent] = await Promise.all([
        readFile(artifact.mapPath, 'utf8'),
        readFile(artifact.bundlePath, 'utf8'),
      ]);

      const consumer = await new SourceMapConsumer(rawMap);
      const originalPosition = consumer.originalPositionFor({
        line: frame.line,
        column: frame.column,
      });

      let snippet = ['无法从 sourcemap 中定位源码。'];

      if (originalPosition.source && originalPosition.line && originalPosition.column !== null) {
        const sourceContent = consumer.sourceContentFor(originalPosition.source, true) || bundleContent;
        snippet = getCodeFrame(sourceContent, originalPosition.line, originalPosition.column);
      }

      consumer.destroy();

      return {
        ...frame,
        originalSource: originalPosition.source,
        originalLine: originalPosition.line,
        originalColumn: originalPosition.column,
        snippet,
      };
    }),
  );

  response.json({
    event: {
      ...event,
      stackFrames,
    },
  });
});

const host = process.env.HOST || '127.0.0.1';
const port = process.env.PORT || 3001;

ensureStorage().then(() => {
  app.listen(port, host, () => {
    console.log(`monitor server running at http://${host}:${port}`);
  });
});
