import { existsSync, readFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function parseJson(value, fallback) {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function formatReleaseKey(projectId, environment, release) {
  return `${projectId}:${environment}:${release}`;
}

function buildFilters(filters, mapping) {
  const conditions = ['1 = 1'];
  const params = [];

  for (const [key, column] of Object.entries(mapping)) {
    if (!filters[key]) {
      continue;
    }

    conditions.push(`${column} = ?`);
    params.push(filters[key]);
  }

  if (filters.search) {
    conditions.push('(message LIKE ? OR type LIKE ? OR release LIKE ?)');
    const keyword = `%${filters.search}%`;
    params.push(keyword, keyword, keyword);
  }

  if (filters.dateFrom) {
    conditions.push(`${filters.dateColumn || 'created_at'} >= ?`);
    params.push(filters.dateFrom);
  }

  if (filters.dateTo) {
    conditions.push(`${filters.dateColumn || 'created_at'} <= ?`);
    params.push(filters.dateTo);
  }

  return {
    where: conditions.join(' AND '),
    params,
  };
}

export class MonitorDatabase {
  constructor(config) {
    this.config = config;
    mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
    this.db = new DatabaseSync(config.sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.importLegacyJsonIfNeeded();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS releases (
        release_key TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        release TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        artifact_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS release_artifacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        release_key TEXT NOT NULL,
        minified_url TEXT NOT NULL,
        file TEXT NOT NULL,
        bundle_path TEXT NOT NULL,
        map_path TEXT NOT NULL,
        UNIQUE(release_key, minified_url)
      );

      CREATE TABLE IF NOT EXISTS error_groups (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        project_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        release TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        owner TEXT NOT NULL DEFAULT '',
        alert_level TEXT NOT NULL DEFAULT 'none',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        occurrence_count INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS error_events (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        release TEXT NOT NULL,
        app_name TEXT,
        page_url TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        stack TEXT,
        stack_frames_json TEXT NOT NULL,
        breadcrumbs_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        level TEXT NOT NULL,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS alert_notifications (
        id TEXT PRIMARY KEY,
        alert_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        status TEXT NOT NULL,
        request_body_json TEXT NOT NULL,
        response_body_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_groups_project_env_seen
      ON error_groups (project_id, environment, last_seen_at DESC);

      CREATE INDEX IF NOT EXISTS idx_events_group_created
      ON error_events (group_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_alerts_project_env_status
      ON alerts (project_id, environment, status, created_at DESC);
    `);
  }

  importLegacyJsonIfNeeded() {
    const count = this.db.prepare('SELECT COUNT(*) AS total FROM error_events').get().total;
    if (count > 0 || !existsSync(this.config.legacyJsonPath)) {
      return;
    }

    const raw = readFileSync(this.config.legacyJsonPath, 'utf8');
    const legacy = parseJson(raw, { errors: [], groups: {}, alerts: [], releases: {} });

    this.transaction(() => {
      for (const [releaseKey, releaseRecord] of Object.entries(legacy.releases || {})) {
        const projectId = releaseRecord.projectId || this.config.defaultProject.projectId;
        const environment = releaseRecord.environment || 'production';
        const release = releaseRecord.release || releaseKey.split(':').pop() || releaseKey;
        const normalizedReleaseKey = formatReleaseKey(projectId, environment, release);

        this.db
          .prepare(
            `
            INSERT OR REPLACE INTO releases
            (release_key, project_id, environment, release, uploaded_at, artifact_count)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            normalizedReleaseKey,
            projectId,
            environment,
            release,
            releaseRecord.uploadedAt || new Date().toISOString(),
            Object.keys(releaseRecord.artifacts || {}).length,
          );

        for (const artifact of Object.values(releaseRecord.artifacts || {})) {
          this.db
            .prepare(
              `
              INSERT OR REPLACE INTO release_artifacts
              (release_key, minified_url, file, bundle_path, map_path)
              VALUES (?, ?, ?, ?, ?)
            `,
            )
            .run(
              normalizedReleaseKey,
              artifact.minifiedUrl,
              artifact.file,
              artifact.bundlePath,
              artifact.mapPath,
            );
        }
      }

      for (const group of Object.values(legacy.groups || {})) {
        this.db
          .prepare(
            `
            INSERT OR REPLACE INTO error_groups
            (id, fingerprint, project_id, environment, type, message, release, status, owner, alert_level, first_seen_at, last_seen_at, occurrence_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            group.id,
            group.fingerprint,
            group.projectId || this.config.defaultProject.projectId,
            group.environment || 'production',
            group.type,
            group.message,
            group.release || 'legacy-release',
            group.status || 'open',
            group.owner || '',
            group.alertLevel || 'none',
            group.firstSeenAt || new Date().toISOString(),
            group.lastSeenAt || new Date().toISOString(),
            group.occurrenceCount || 1,
          );
      }

      for (const event of legacy.errors || []) {
        this.db
          .prepare(
            `
            INSERT OR REPLACE INTO error_events
            (id, group_id, project_id, environment, type, message, release, app_name, page_url, user_agent, created_at, stack, stack_frames_json, breadcrumbs_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            event.id,
            event.groupId || '',
            event.projectId || this.config.defaultProject.projectId,
            event.environment || 'production',
            event.type,
            event.message,
            event.release || 'legacy-release',
            event.appName || '',
            event.pageUrl || '',
            event.userAgent || '',
            event.createdAt || new Date().toISOString(),
            event.stack || '',
            JSON.stringify(event.stackFrames || []),
            JSON.stringify(event.breadcrumbs || []),
          );
      }

      for (const alert of legacy.alerts || []) {
        this.db
          .prepare(
            `
            INSERT OR REPLACE INTO alerts
            (id, group_id, project_id, environment, level, status, message, created_at, resolved_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            alert.id,
            alert.groupId,
            alert.projectId || this.config.defaultProject.projectId,
            alert.environment || 'production',
            alert.level || 'warning',
            alert.status || 'open',
            alert.message,
            alert.createdAt || new Date().toISOString(),
            alert.resolvedAt || null,
          );
      }
    });
  }

  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  saveReleaseArtifacts({ projectId, environment, release, uploadedAt, artifacts }) {
    const releaseKey = formatReleaseKey(projectId, environment, release);

    this.transaction(() => {
      this.db
        .prepare(
          `
          INSERT OR REPLACE INTO releases
          (release_key, project_id, environment, release, uploaded_at, artifact_count)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
        )
        .run(releaseKey, projectId, environment, release, uploadedAt, artifacts.length);

      this.db.prepare('DELETE FROM release_artifacts WHERE release_key = ?').run(releaseKey);

      for (const artifact of artifacts) {
        this.db
          .prepare(
            `
            INSERT INTO release_artifacts
            (release_key, minified_url, file, bundle_path, map_path)
            VALUES (?, ?, ?, ?, ?)
          `,
          )
          .run(releaseKey, artifact.minifiedUrl, artifact.file, artifact.bundlePath, artifact.mapPath);
      }
    });

    return releaseKey;
  }

  getArtifactsForRelease({ projectId, environment, release }) {
    const releaseKey = formatReleaseKey(projectId, environment, release);
    const rows = this.db
      .prepare(
        `
        SELECT minified_url, file, bundle_path, map_path
        FROM release_artifacts
        WHERE release_key = ?
      `,
      )
      .all(releaseKey);

    return Object.fromEntries(
      rows.map((row) => [
        row.minified_url,
        {
          file: row.file,
          minifiedUrl: row.minified_url,
          bundlePath: row.bundle_path,
          mapPath: row.map_path,
        },
      ]),
    );
  }

  ingestEvent({ event, group, createdAlert }) {
    this.transaction(() => {
      const existingGroup = this.db.prepare('SELECT * FROM error_groups WHERE id = ?').get(group.id);

      if (existingGroup) {
        this.db
          .prepare(
            `
            UPDATE error_groups
            SET release = ?, status = ?, first_seen_at = ?, last_seen_at = ?, occurrence_count = ?, alert_level = ?
            WHERE id = ?
          `,
          )
          .run(
            group.release,
            group.status,
            group.firstSeenAt,
            group.lastSeenAt,
            group.occurrenceCount,
            group.alertLevel,
            group.id,
          );
      } else {
        this.db
          .prepare(
            `
            INSERT INTO error_groups
            (id, fingerprint, project_id, environment, type, message, release, status, owner, alert_level, first_seen_at, last_seen_at, occurrence_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            group.id,
            group.fingerprint,
            group.projectId,
            group.environment,
            group.type,
            group.message,
            group.release,
            group.status,
            group.owner,
            group.alertLevel,
            group.firstSeenAt,
            group.lastSeenAt,
            group.occurrenceCount,
          );
      }

      this.db
        .prepare(
          `
          INSERT INTO error_events
          (id, group_id, project_id, environment, type, message, release, app_name, page_url, user_agent, created_at, stack, stack_frames_json, breadcrumbs_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          event.id,
          event.groupId,
          event.projectId,
          event.environment,
          event.type,
          event.message,
          event.release,
          event.appName || '',
          event.pageUrl || '',
          event.userAgent || '',
          event.createdAt,
          event.stack || '',
          JSON.stringify(event.stackFrames || []),
          JSON.stringify(event.breadcrumbs || []),
        );

      if (createdAlert) {
        this.db.prepare('UPDATE alerts SET status = ?, resolved_at = ? WHERE group_id = ? AND status = ?').run(
          'superseded',
          createdAlert.createdAt,
          group.id,
          'open',
        );

        this.db
          .prepare(
            `
            INSERT INTO alerts
            (id, group_id, project_id, environment, level, status, message, created_at, resolved_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            createdAlert.id,
            createdAlert.groupId,
            createdAlert.projectId,
            createdAlert.environment,
            createdAlert.level,
            createdAlert.status,
            createdAlert.message,
            createdAlert.createdAt,
            null,
          );
      }
    });
  }

  getGroup(groupId) {
    const row = this.db.prepare('SELECT * FROM error_groups WHERE id = ?').get(groupId);
    return row ? this.mapGroup(row) : null;
  }

  updateGroupStatus(groupId, { status, owner, updatedAt }) {
    this.transaction(() => {
      if (status) {
        this.db.prepare('UPDATE error_groups SET status = ? WHERE id = ?').run(status, groupId);
      }

      if (owner !== undefined) {
        this.db.prepare('UPDATE error_groups SET owner = ? WHERE id = ?').run(owner, groupId);
      }

      if (status === 'resolved') {
        this.db
          .prepare('UPDATE alerts SET status = ?, resolved_at = ? WHERE group_id = ? AND status = ?')
          .run('closed', updatedAt, groupId, 'open');
      }
    });

    return {
      group: this.getGroup(groupId),
      closedAlerts: this.listAlerts({ groupId, status: 'closed', page: 1, pageSize: 20 }).items,
    };
  }

  getEvent(eventId) {
    const row = this.db.prepare('SELECT * FROM error_events WHERE id = ?').get(eventId);
    return row ? this.mapEvent(row) : null;
  }

  listGroupEvents(groupId, { page = 1, pageSize = 10 } = {}) {
    const offset = (page - 1) * pageSize;
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM error_events WHERE group_id = ?').get(groupId).total;
    const rows = this.db
      .prepare(
        `
        SELECT * FROM error_events
        WHERE group_id = ?
        ORDER BY datetime(created_at) DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(groupId, pageSize, offset);

    return {
      items: rows.map((row) => this.mapEvent(row)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  listGroups(filters = {}) {
    const page = Number(filters.page || 1);
    const pageSize = Number(filters.pageSize || 10);
    const offset = (page - 1) * pageSize;
    const { where, params } = buildFilters(
      { ...filters, dateColumn: 'last_seen_at' },
      {
        projectId: 'project_id',
        environment: 'environment',
        status: 'status',
      },
    );

    const total = this.db.prepare(`SELECT COUNT(*) AS total FROM error_groups WHERE ${where}`).get(...params).total;
    const rows = this.db
      .prepare(
        `
        SELECT * FROM error_groups
        WHERE ${where}
        ORDER BY datetime(last_seen_at) DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map((row) => this.mapGroup(row)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  listErrors(filters = {}) {
    const page = Number(filters.page || 1);
    const pageSize = Number(filters.pageSize || 10);
    const offset = (page - 1) * pageSize;
    const { where, params } = buildFilters(
      { ...filters, dateColumn: 'created_at' },
      {
        projectId: 'project_id',
        environment: 'environment',
        groupId: 'group_id',
      },
    );

    const total = this.db.prepare(`SELECT COUNT(*) AS total FROM error_events WHERE ${where}`).get(...params).total;
    const rows = this.db
      .prepare(
        `
        SELECT * FROM error_events
        WHERE ${where}
        ORDER BY datetime(created_at) DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map((row) => this.mapEvent(row)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  listAlerts(filters = {}) {
    const page = Number(filters.page || 1);
    const pageSize = Number(filters.pageSize || 10);
    const offset = (page - 1) * pageSize;
    const { where, params } = buildFilters(
      { ...filters, dateColumn: 'created_at' },
      {
        projectId: 'project_id',
        environment: 'environment',
        status: 'status',
        groupId: 'group_id',
      },
    );

    const total = this.db.prepare(`SELECT COUNT(*) AS total FROM alerts WHERE ${where}`).get(...params).total;
    const rows = this.db
      .prepare(
        `
        SELECT * FROM alerts
        WHERE ${where}
        ORDER BY datetime(created_at) DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map((row) => ({
        id: row.id,
        groupId: row.group_id,
        projectId: row.project_id,
        environment: row.environment,
        level: row.level,
        status: row.status,
        message: row.message,
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
      })),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  listReleases(filters = {}) {
    const page = Number(filters.page || 1);
    const pageSize = Number(filters.pageSize || 10);
    const offset = (page - 1) * pageSize;
    const { where, params } = buildFilters(
      { ...filters, dateColumn: 'uploaded_at' },
      {
        projectId: 'project_id',
        environment: 'environment',
      },
    );

    const total = this.db.prepare(`SELECT COUNT(*) AS total FROM releases WHERE ${where}`).get(...params).total;
    const rows = this.db
      .prepare(
        `
        SELECT * FROM releases
        WHERE ${where}
        ORDER BY datetime(uploaded_at) DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map((row) => ({
        releaseKey: row.release_key,
        projectId: row.project_id,
        environment: row.environment,
        release: row.release,
        uploadedAt: row.uploaded_at,
        artifactCount: row.artifact_count,
      })),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  getDashboardSummary(filters = {}) {
    const groupFilters = buildFilters(
      { ...filters, dateColumn: 'last_seen_at' },
      { projectId: 'project_id', environment: 'environment' },
    );
    const alertFilters = buildFilters(
      { ...filters, dateColumn: 'created_at', status: 'open' },
      { projectId: 'project_id', environment: 'environment', status: 'status' },
    );
    const releaseFilters = buildFilters(
      { ...filters, dateColumn: 'uploaded_at' },
      { projectId: 'project_id', environment: 'environment' },
    );

    const totalGroups = this.db
      .prepare(`SELECT COUNT(*) AS total FROM error_groups WHERE ${groupFilters.where}`)
      .get(...groupFilters.params).total;
    const openGroups = this.db
      .prepare(`SELECT COUNT(*) AS total FROM error_groups WHERE ${groupFilters.where} AND status = ?`)
      .get(...groupFilters.params, 'open').total;
    const openAlerts = this.db
      .prepare(`SELECT COUNT(*) AS total FROM alerts WHERE ${alertFilters.where}`)
      .get(...alertFilters.params).total;
    const criticalAlerts = this.db
      .prepare(`SELECT COUNT(*) AS total FROM alerts WHERE ${alertFilters.where} AND level = ?`)
      .get(...alertFilters.params, 'critical').total;
    const releases = this.db
      .prepare(`SELECT COUNT(*) AS total FROM releases WHERE ${releaseFilters.where}`)
      .get(...releaseFilters.params).total;
    const events24h = this.db
      .prepare(
        `
        SELECT COUNT(*) AS total
        FROM error_events
        WHERE project_id = ? AND environment = ? AND datetime(created_at) >= datetime('now', '-1 day')
      `,
      )
      .get(filters.projectId, filters.environment).total;

    return {
      metrics: {
        totalGroups,
        openGroups,
        openAlerts,
        criticalAlerts,
        releases,
        events24h,
      },
      recentAlerts: this.listAlerts({ ...filters, status: 'open', page: 1, pageSize: 5 }).items,
      recentGroups: this.listGroups({ ...filters, page: 1, pageSize: 5 }).items,
      recentReleases: this.listReleases({ ...filters, page: 1, pageSize: 5 }).items,
    };
  }

  recordNotification(notification) {
    this.db
      .prepare(
        `
        INSERT INTO alert_notifications
        (id, alert_id, channel, status, request_body_json, response_body_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        notification.id,
        notification.alertId,
        notification.channel,
        notification.status,
        JSON.stringify(notification.requestBody || {}),
        JSON.stringify(notification.responseBody || {}),
        notification.createdAt,
      );
  }

  mapGroup(row) {
    return {
      id: row.id,
      fingerprint: row.fingerprint,
      projectId: row.project_id,
      environment: row.environment,
      type: row.type,
      message: row.message,
      release: row.release,
      status: row.status,
      owner: row.owner,
      alertLevel: row.alert_level,
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      occurrenceCount: row.occurrence_count,
    };
  }

  mapEvent(row) {
    return {
      id: row.id,
      groupId: row.group_id,
      projectId: row.project_id,
      environment: row.environment,
      type: row.type,
      message: row.message,
      release: row.release,
      appName: row.app_name,
      pageUrl: row.page_url,
      userAgent: row.user_agent,
      createdAt: row.created_at,
      stack: row.stack,
      stackFrames: parseJson(row.stack_frames_json, []),
      breadcrumbs: parseJson(row.breadcrumbs_json, []),
    };
  }
}

export { formatReleaseKey };
