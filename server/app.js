import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { SourceMapConsumer } from 'source-map';
import { formatReleaseKey } from './db.js';

function normalizeFileKey(filePath) {
  return filePath.replace(/^\//, '');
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

function verifyProjectRequest(request, registry, { expectUploadToken = false } = {}) {
  const projectId = request.header('X-Monitor-Project') || request.body.projectId;
  const config = registry[projectId];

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

function evaluateAlertLevel(occurrenceCount) {
  if (occurrenceCount >= 5) {
    return 'critical';
  }

  if (occurrenceCount >= 2) {
    return 'warning';
  }

  return 'none';
}

function toPaginatedResponse(result) {
  return {
    items: result.items,
    meta: result.meta,
  };
}

export function createServerApp({ config, database, notifier }) {
  const registry = {
    [config.defaultProject.projectId]: config.defaultProject,
  };

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_request, response) => {
    response.json({
      ok: true,
      projects: Object.keys(registry),
      notifier: notifier.provider,
      database: path.basename(config.sqlitePath),
    });
  });

  app.get('/api/projects', (_request, response) => {
    response.json({
      projects: Object.values(registry).map((project) => ({
        projectId: project.projectId,
        environments: ['production', 'staging', 'development'],
      })),
    });
  });

  app.get('/api/dashboard/summary', (request, response) => {
    const filters = {
      projectId: request.query.projectId,
      environment: request.query.environment,
      dateFrom: request.query.dateFrom,
      dateTo: request.query.dateTo,
    };

    response.json(database.getDashboardSummary(filters));
  });

  app.get('/api/releases', (request, response) => {
    const result = database.listReleases({
      projectId: request.query.projectId,
      environment: request.query.environment,
      page: request.query.page,
      pageSize: request.query.pageSize,
      dateFrom: request.query.dateFrom,
      dateTo: request.query.dateTo,
    });

    response.json(toPaginatedResponse(result));
  });

  app.post('/api/releases/:release/artifacts', async (request, response) => {
    const auth = verifyProjectRequest(request, registry, { expectUploadToken: true });
    if (!auth.ok) {
      response.status(auth.status).json({ message: auth.message });
      return;
    }

    const { release } = request.params;
    const { artifacts = [], environment = 'production' } = request.body;
    const projectId = auth.projectId;
    const uploadedAt = new Date().toISOString();

    const normalizedArtifacts = artifacts.map((artifact) => {
      const bundlePath = path.join(config.sourcemapRoot, projectId, environment, release, artifact.codeFileName);
      const mapPath = path.join(config.sourcemapRoot, projectId, environment, release, artifact.mapFileName);
      return {
        file: normalizeFileKey(artifact.file),
        minifiedUrl: normalizeFileKey(artifact.minifiedUrl),
        bundlePath,
        mapPath,
      };
    });

    await Promise.all(
      artifacts.map(async (artifact, index) => {
        const normalized = normalizedArtifacts[index];
        await Promise.all([
          import('node:fs/promises').then(({ mkdir, writeFile }) =>
            mkdir(path.dirname(normalized.bundlePath), { recursive: true }).then(() =>
              writeFile(normalized.bundlePath, Buffer.from(artifact.bundleBase64, 'base64')),
            ),
          ),
          import('node:fs/promises').then(({ mkdir, writeFile }) =>
            mkdir(path.dirname(normalized.mapPath), { recursive: true }).then(() =>
              writeFile(normalized.mapPath, Buffer.from(artifact.sourcemapBase64, 'base64')),
            ),
          ),
        ]);
      }),
    );

    database.saveReleaseArtifacts({
      projectId,
      environment,
      release,
      uploadedAt,
      artifacts: normalizedArtifacts,
    });

    response.status(201).json({
      ok: true,
      projectId,
      environment,
      release,
      artifactCount: normalizedArtifacts.length,
    });
  });

  app.post('/api/errors/report', async (request, response) => {
    const auth = verifyProjectRequest(request, registry);
    if (!auth.ok) {
      response.status(auth.status).json({ message: auth.message });
      return;
    }

    const createdAt = request.body.createdAt || new Date().toISOString();
    const event = {
      id: `evt_${crypto.randomUUID()}`,
      projectId: auth.projectId,
      environment: request.body.environment || 'production',
      type: request.body.type,
      message: request.body.message,
      release: request.body.release,
      appName: request.body.appName || '',
      pageUrl: request.body.pageUrl || '',
      userAgent: request.body.userAgent || '',
      createdAt,
      stack: request.body.stack || '',
      stackFrames: request.body.stackFrames || [],
      breadcrumbs: request.body.breadcrumbs || [],
    };

    const fingerprint = createGroupFingerprint(event);
    const groupId = `grp_${fingerprint}`;
    const existingGroup = database.getGroup(groupId);
    const occurrenceCount = existingGroup ? existingGroup.occurrenceCount + 1 : 1;
    const alertLevel = evaluateAlertLevel(occurrenceCount);
    const group = {
      id: groupId,
      fingerprint,
      projectId: event.projectId,
      environment: event.environment,
      type: event.type,
      message: existingGroup?.message || event.message,
      release: event.release,
      status: existingGroup?.status === 'resolved' ? 'open' : existingGroup?.status || 'open',
      owner: existingGroup?.owner || '',
      alertLevel,
      firstSeenAt:
        existingGroup && new Date(existingGroup.firstSeenAt).getTime() < new Date(createdAt).getTime()
          ? existingGroup.firstSeenAt
          : createdAt,
      lastSeenAt:
        existingGroup && new Date(existingGroup.lastSeenAt).getTime() > new Date(createdAt).getTime()
          ? existingGroup.lastSeenAt
          : createdAt,
      occurrenceCount,
    };

    event.groupId = groupId;
    const previousAlertLevel = existingGroup?.alertLevel || 'none';
    const createdAlert =
      alertLevel !== 'none' && alertLevel !== previousAlertLevel
        ? {
            id: `alt_${crypto.randomUUID()}`,
            groupId,
            projectId: group.projectId,
            environment: group.environment,
            level: alertLevel,
            status: 'open',
            message: `${group.message} reached ${occurrenceCount} occurrences`,
            createdAt,
          }
        : null;

    database.ingestEvent({ event, group, createdAlert });

    if (createdAlert) {
      await notifier.notifyOpened(createdAlert, group);
    }

    response.status(201).json({
      ok: true,
      id: event.id,
      groupId,
    });
  });

  app.get('/api/error-groups', (request, response) => {
    const result = database.listGroups({
      projectId: request.query.projectId,
      environment: request.query.environment,
      search: request.query.search,
      status: request.query.status,
      dateFrom: request.query.dateFrom,
      dateTo: request.query.dateTo,
      page: request.query.page,
      pageSize: request.query.pageSize,
    });

    response.json({
      groups: result.items,
      meta: result.meta,
    });
  });

  app.get('/api/error-groups/:groupId', (request, response) => {
    const group = database.getGroup(request.params.groupId);
    if (!group) {
      response.status(404).json({ message: 'group not found' });
      return;
    }

    const result = database.listGroupEvents(request.params.groupId, {
      page: request.query.page,
      pageSize: request.query.pageSize,
    });

    response.json({
      group,
      events: result.items,
      meta: result.meta,
    });
  });

  app.patch('/api/error-groups/:groupId', async (request, response) => {
    const { group, closedAlerts } = database.updateGroupStatus(request.params.groupId, {
      status: request.body.status,
      owner: request.body.owner,
      updatedAt: new Date().toISOString(),
    });

    if (!group) {
      response.status(404).json({ message: 'group not found' });
      return;
    }

    if (request.body.status === 'resolved') {
      for (const alert of closedAlerts) {
        await notifier.notifyResolved(alert, group);
      }
    }

    response.json({ group });
  });

  app.get('/api/errors', (request, response) => {
    const result = database.listErrors({
      projectId: request.query.projectId,
      environment: request.query.environment,
      groupId: request.query.groupId,
      search: request.query.search,
      dateFrom: request.query.dateFrom,
      dateTo: request.query.dateTo,
      page: request.query.page,
      pageSize: request.query.pageSize,
    });

    response.json({
      errors: result.items,
      meta: result.meta,
    });
  });

  app.get('/api/alerts', (request, response) => {
    const result = database.listAlerts({
      projectId: request.query.projectId,
      environment: request.query.environment,
      status: request.query.status,
      groupId: request.query.groupId,
      dateFrom: request.query.dateFrom,
      dateTo: request.query.dateTo,
      page: request.query.page,
      pageSize: request.query.pageSize,
    });

    response.json({
      alerts: result.items,
      meta: result.meta,
    });
  });

  app.get('/api/errors/:id/resolution', async (request, response) => {
    const event = database.getEvent(request.params.id);
    if (!event) {
      response.status(404).json({ message: 'event not found' });
      return;
    }

    const releaseArtifacts = database.getArtifactsForRelease({
      projectId: event.projectId,
      environment: event.environment,
      release: event.release,
    });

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

  return app;
}
